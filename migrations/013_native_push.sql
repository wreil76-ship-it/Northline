-- Device registration is opt-in, bound to an authenticated session, and removed
-- when that session is revoked or deleted (including reset and suspension).
create table native_push_devices (
  session_id uuid primary key references sessions(id) on delete cascade,
  token text not null unique check (token ~ '^[a-f0-9]+
  environment text not null check (environment in ('production', 'sandbox')),
  dm boolean not null,
  reply boolean not null,
  follower boolean not null,
  updated_at timestamptz not null default now(),
  last_attempt_at timestamptz,
  check (dm or reply or follower)
);
create function native_push_revoke_session() returns trigger language plpgsql as $$
begin
  if new.revoked_at is not null then
    delete from native_push_devices where session_id = new.id;
  end if;
  return new;
end;
$$;
create trigger native_push_session_revoked after update of revoked_at on sessions
  for each row execute function native_push_revoke_session();
 and length(token) between 32 and 512 and length(token) % 2 = 0),
  environment text not null check (environment in ('production', 'sandbox')),
  dm boolean not null,
  reply boolean not null,
  follower boolean not null,
  updated_at timestamptz not null default now(),
  last_attempt_at timestamptz,
  check (dm or reply or follower)
);
create function native_push_revoke_session() returns trigger language plpgsql as $$
begin
  if new.revoked_at is not null then
    delete from native_push_devices where session_id = new.id;
  end if;
  return new;
end;
$$;
create trigger native_push_session_revoked after update of revoked_at on sessions
  for each row execute function native_push_revoke_session();
