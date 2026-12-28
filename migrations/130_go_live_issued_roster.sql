-- Immutable opaque possible-issuance roster. Never depend on account/session or
-- transient admission rows when closing a room; no names, handles or user IDs.
alter table go_live_room_control add column sentinel_lease_id uuid not null default gen_random_uuid();
alter table go_live_room_control add column sentinel_generation_id uuid not null default gen_random_uuid();
alter table go_live_room_control add column sentinel_arm_started_at timestamptz;
alter table go_live_room_control add column sentinel_created_ack_at timestamptz;
alter table go_live_room_control add column sentinel_heartbeat_until timestamptz;
alter table go_live_room_control add column stop_roster_digest text check(stop_roster_digest ~ '^[0-9a-f]{64}$');
alter table go_live_room_control add column stop_revocations_proven_at timestamptz;
alter table go_live_room_control add column stop_delete_ack_at timestamptz;
alter table go_live_room_control add column stop_first_absence_at timestamptz;
alter table go_live_room_control add column stop_proof_invalidated_at timestamptz;
alter table go_live_room_control add column sentinel_close_ack_at timestamptz;
alter table go_live_room_control add column sentinel_no_arm_proven_at timestamptz;
alter table go_live_provider_revocations add column cutoff_epoch bigint check(cutoff_epoch > 0);

create table go_live_issued_participants (
 room_id uuid not null references go_live_rooms(id) on delete restrict,
 participant_id uuid not null,
 registered_at timestamptz not null,
 pending_attempt_id uuid,
 pending_until timestamptz,
 last_minted_nbf bigint check(last_minted_nbf > 0),
 primary key(room_id,participant_id),
 check((pending_attempt_id is null)=(pending_until is null))
);
-- Earlier builds were hard disabled. Still conservatively seed all potentially
-- issued opaque identities of any unfinished fixture/current room.
insert into go_live_issued_participants(room_id,participant_id,registered_at)
 select a.room_id,a.id,r.created_at from go_live_admissions a join go_live_rooms r on r.id=a.room_id where r.status<>'closed'
 on conflict do nothing;

create function go_live_keep_issued_roster() returns trigger language plpgsql as $$
begin
 if TG_OP='INSERT' then
  if not exists(select 1 from go_live_rooms where id=NEW.room_id and status in ('running','stopping')) then raise exception 'Live issued roster is not open'; end if;
  return NEW;
 end if;
 if TG_OP='UPDATE' then
  if not exists(select 1 from go_live_rooms where id=OLD.room_id and status='running') then raise exception 'Live issuance fence is closed'; end if;
  if NEW.room_id<>OLD.room_id or NEW.participant_id<>OLD.participant_id or NEW.registered_at<>OLD.registered_at
    or (OLD.last_minted_nbf is not null and (NEW.last_minted_nbf is null or NEW.last_minted_nbf<OLD.last_minted_nbf)) then
   raise exception 'Live issued identity and issuance fence are immutable';
  end if;
  return NEW;
 end if;
 if not exists(select 1 from go_live_rooms r join go_live_room_control c on c.room_id=r.id
   where r.id=OLD.room_id and r.status='closed' and c.phase='closed' and c.close_verified_at is not null
   and c.stop_roster_digest is not null and c.stop_revocations_proven_at is not null and c.stop_delete_ack_at is not null
   and c.stop_first_absence_at is not null) then
  raise exception 'Live issued identity retained until verified closure';
 end if;
 return OLD;
end $$;
create trigger go_live_issued_roster_guard before insert or update or delete on go_live_issued_participants for each row execute function go_live_keep_issued_roster();

create function go_live_keep_sentinel_generation() returns trigger language plpgsql as $$
begin
 if NEW.sentinel_lease_id<>OLD.sentinel_lease_id or NEW.sentinel_generation_id<>OLD.sentinel_generation_id then
  raise exception 'Live sentinel descriptor is immutable';
 end if;
 return NEW;
end $$;
create trigger go_live_sentinel_descriptor_guard before update on go_live_room_control for each row execute function go_live_keep_sentinel_generation();
