-- External spoken-podcast objects: additive metadata, canonical reservations, durable
-- purge outbox. Existing DB bytes stay in place; nothing here activates remote hosting.
alter table media add column podcast_remote_object_id uuid unique;
alter table media add column podcast_remote_length integer;
alter table media add column podcast_remote_sha256 text;
alter table media drop constraint podcast_audio_format;
alter table media add constraint podcast_audio_format check(
 (podcast_remote_object_id is null and podcast_remote_length is null and podcast_remote_sha256 is null and
    (not podcast_audio or (not community_gif and mime='audio/mpeg' and metadata_stripped and octet_length(bytes) between 1 and 8388608)))
 or
 (podcast_remote_object_id is not null and podcast_audio and not community_gif and mime='audio/mpeg' and metadata_stripped
    and octet_length(bytes)=0 and podcast_remote_length is not null and podcast_remote_length between 1 and 25165824
    and podcast_remote_sha256 is not null and podcast_remote_sha256 ~ '^[0-9a-f]{64}$')
);
alter table podcast_episodes drop constraint podcast_episodes_duration_ms_check;
alter table podcast_episodes add constraint podcast_episodes_duration_ms_check check(duration_ms between 100 and 3600100);

-- The member/session links exist only in the canonical database. The worker receives
-- the opaque object UUID and random, time-bounded capability; no identity or metadata.
create table podcast_worker_jobs (
 object_id uuid primary key,
 episode_id uuid not null unique references podcast_episodes(id) on delete cascade,
 user_id uuid not null references users(id) on delete cascade,
 session_id uuid references sessions(id) on delete set null,
 state text not null default 'reserved' check(state in ('reserved','receiving','queued','processing','ready','committed','failed','purge_pending')),
 capability_hash text not null unique check(capability_hash ~ '^[0-9a-f]{64}$'),
 input_length integer not null check(input_length between 1 and 41943040),
 remote_length integer,
 remote_sha256 text,
 duration_ms integer,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 expires_at timestamptz not null check(expires_at>created_at and expires_at<=created_at+interval '30 minutes'),
 check((remote_length is null and remote_sha256 is null and duration_ms is null) or
       (remote_length is not null and remote_length between 1 and 25165824 and remote_sha256 is not null and remote_sha256 ~ '^[0-9a-f]{64}$' and duration_ms is not null and duration_ms between 100 and 3600100)),
 check(state not in ('ready','committed') or remote_length is not null)
);
create index podcast_worker_jobs_expiry on podcast_worker_jobs(expires_at) where state not in ('committed','failed','purge_pending');

-- Canonical read permissions are disposable, exact range scoped and rechecked twice.
create table podcast_worker_reads (
 capability_hash text primary key check(capability_hash ~ '^[0-9a-f]{64}$'),
 object_id uuid not null,
 episode_id uuid not null references podcast_episodes(id) on delete cascade,
 user_id uuid not null references users(id) on delete cascade,
 session_id uuid not null references sessions(id) on delete cascade,
 mode text not null check(mode in ('ordinary','own','review','report')),
 report_id uuid,
 range_start integer,
 range_end integer,
 head boolean not null,
 created_at timestamptz not null default now(),
 expires_at timestamptz not null check(expires_at>created_at and expires_at<=created_at+interval '30 seconds'),
 checks integer not null default 0 check(checks between 0 and 2),
 check((head and range_start is null and range_end is null) or
       (not head and range_start is not null and range_end is not null and range_start>=0 and range_end>=range_start and range_end<25165824 and range_end-range_start+1<=1048576)),
 check((mode='report' and report_id is not null) or (mode<>'report' and report_id is null))
);
create index podcast_worker_reads_expiry on podcast_worker_reads(expires_at);
create table podcast_worker_nonces (
 nonce text primary key check(nonce ~ '^[0-9a-f]{32}$'),
 created_at timestamptz not null default now(),
 expires_at timestamptz not null check(expires_at>created_at and expires_at<=created_at+interval '60 seconds')
);
create index podcast_worker_nonces_expiry on podcast_worker_nonces(expires_at);

-- No user IDs, URLs, media bytes or descriptions are stored in the deletion outbox.
-- A purged row is a minimal durable tombstone: object IDs cannot be reused or
-- resurrected during retries/restore. No status/receipt is inferred from a 404.
create table podcast_remote_purges (
 object_id uuid primary key,
 state text not null default 'pending' check(state in ('pending','purged')),
 receipt text,
 capability_hash text unique,
 capability_expires_at timestamptz,
 attempts integer not null default 0 check(attempts>=0),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 purged_at timestamptz,
 check((capability_hash is null and capability_expires_at is null) or
       (capability_hash is not null and capability_hash ~ '^[0-9a-f]{64}$' and capability_expires_at is not null and capability_expires_at<=updated_at+interval '30 seconds')),
 check((state='pending' and receipt is null and purged_at is null) or
       (state='purged' and receipt is not null and receipt ~ '^[0-9a-f]{64}$' and purged_at is not null and capability_hash is null and capability_expires_at is null))
);
create index podcast_remote_pending_purges on podcast_remote_purges(updated_at) where state='pending';

-- Both media and preparation cancellation/cascade paths enqueue transactionally.
-- A surviving media row (particularly selected quarantined evidence) always
-- wins: deleting its listing/job on a hold must not erase the sole object.
create function podcast_remote_enqueue(p_object uuid) returns void language plpgsql as $$
begin
 if p_object is null then return; end if;
 if exists(select 1 from media where podcast_remote_object_id=p_object) then return; end if;
 insert into podcast_remote_purges(object_id) values(p_object) on conflict(object_id) do nothing;
end; $$;
create function podcast_remote_media_deleted() returns trigger language plpgsql as $$
begin
 perform podcast_remote_enqueue(old.podcast_remote_object_id);
 return old;
end; $$;
create trigger podcast_remote_media_delete after delete on media for each row
 when (old.podcast_remote_object_id is not null) execute function podcast_remote_media_deleted();
create function podcast_worker_job_disposed() returns trigger language plpgsql as $$
begin
 if tg_op='DELETE' then
  perform podcast_remote_enqueue(old.object_id);
  return old;
 end if;
 if new.state in ('failed','purge_pending') then perform podcast_remote_enqueue(new.object_id); end if;
 return new;
end; $$;
create trigger podcast_worker_job_delete after delete on podcast_worker_jobs for each row execute function podcast_worker_job_disposed();
create trigger podcast_worker_job_failed after update of state on podcast_worker_jobs for each row
 when (new.state in ('failed','purge_pending')) execute function podcast_worker_job_disposed();

-- Reject a new reference to a removed/retired object, including pending purges;
-- immutable receipt metadata prevents silent replacement/orphaning of existing media.
create function podcast_remote_media_guard() returns trigger language plpgsql as $$
begin
 if tg_op='UPDATE' and
    (new.podcast_remote_object_id is distinct from old.podcast_remote_object_id or new.podcast_remote_length is distinct from old.podcast_remote_length or new.podcast_remote_sha256 is distinct from old.podcast_remote_sha256)
  then raise exception 'Remote recording receipt is immutable'; end if;
 if new.podcast_remote_object_id is not null and exists(select 1 from podcast_remote_purges where object_id=new.podcast_remote_object_id)
  then raise exception 'Remote recording object ID is retired'; end if;
 return new;
end; $$;
create trigger podcast_remote_media_guard_row before insert or update of podcast_remote_object_id,podcast_remote_length,podcast_remote_sha256 on media for each row execute function podcast_remote_media_guard();
create function podcast_remote_job_guard() returns trigger language plpgsql as $$
begin
 if tg_op='UPDATE' and new.object_id is distinct from old.object_id then raise exception 'Remote recording job ID is immutable'; end if;
 if tg_op='UPDATE' and old.state in ('failed','purge_pending','committed') and new.state is distinct from old.state and not (old.state='failed' and new.state='purge_pending') then raise exception 'Remote recording job is terminal'; end if;
 if tg_op='INSERT' and (exists(select 1 from podcast_remote_purges where object_id=new.object_id) or exists(select 1 from media where podcast_remote_object_id=new.object_id))
  then raise exception 'Remote recording object ID is retired or in use'; end if;
 return new;
end; $$;
create trigger podcast_remote_job_guard_row before insert or update of object_id,state on podcast_worker_jobs for each row execute function podcast_remote_job_guard();

-- Existing local upload references stay exactly as before. A remote reference
-- can leave purge_pending only after the canonical outbox confirms its exact receipt.
alter table child_safety_hold_media add column purge_kind text not null default 'local_upload' check(purge_kind in ('local_upload','podcast_remote'));
alter table child_safety_hold_media add constraint child_safety_remote_purge_kind check(purge_kind='local_upload' or (mime='audio/mpeg' and state<>'active'));
create function child_safety_remote_purge_guard() returns trigger language plpgsql as $$
begin
 if old.state='purge_pending' and old.purge_kind='podcast_remote' then
  if new.purge_kind<>'podcast_remote' or (new.state='purge_pending' and new.purge_ref is distinct from old.purge_ref) then raise exception 'Remote evidence purge identity is immutable'; end if;
  if new.state='released' and not exists(select 1 from podcast_remote_purges where object_id=old.purge_ref and state='purged' and receipt is not null) then raise exception 'Remote evidence purge receipt required'; end if;
 end if;
 return new;
end; $$;
create trigger child_safety_remote_purge_guard_row before update of state,purge_kind,purge_ref on child_safety_hold_media for each row execute function child_safety_remote_purge_guard();

create function child_safety_remote_case_release_guard() returns trigger language plpgsql as $$
begin
 if new.state='released' and (exists(select 1 from child_safety_hold_media where hold_id=new.id and purge_kind='podcast_remote' and state='purge_pending') or exists(select 1 from child_safety_hold_media h join media m on m.id=h.media_id where h.hold_id=new.id and h.state='active' and m.podcast_remote_object_id is not null))
  then raise exception 'Remote evidence purge still pending'; end if;
 return new;
end; $$;
create trigger child_safety_remote_case_release_guard_row before update of state on child_safety_holds for each row execute function child_safety_remote_case_release_guard();

-- Durable minimal retirement records are not normal GC targets. Any policy
-- changing this must be a separately reviewed maintenance migration.
create function podcast_remote_tombstone_guard() returns trigger language plpgsql as $$
begin
 if tg_op='DELETE' then raise exception 'Remote deletion outbox records must be retained'; end if;
 if new.object_id is distinct from old.object_id or (old.state='purged' and new is distinct from old) then raise exception 'Remote deletion tombstone is immutable'; end if;
 return new;
end; $$;
create trigger podcast_remote_tombstone_guard_row before update or delete on podcast_remote_purges for each row execute function podcast_remote_tombstone_guard();
