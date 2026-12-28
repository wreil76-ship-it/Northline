-- Durable Go Live worker/fencing. No enabled worker or provider configuration.
create table if not exists go_live_worker_lease (
  singleton boolean primary key default true check(singleton),
  lease_id uuid,
  worker_id uuid,
  lease_until timestamptz,
  healthy_until timestamptz,
  verified_policy boolean not null default false,
  check((lease_id is null) = (lease_until is null)),
  check((lease_id is null) = (worker_id is null))
);
insert into go_live_worker_lease(singleton) values(true) on conflict do nothing;
-- Creating is deliberately sticky if the create RPC outcome is unknown.
-- No second create or slot release after timeout/crash until independently proven
-- that the in-flight create cannot arrive later. No generic room-name reuse.
create table if not exists go_live_room_control (
  room_id uuid primary key references go_live_rooms(id) on delete cascade,
  phase text not null default 'new' check(phase in ('new','creating','open','closed')),
  create_attempt_id uuid,
  created_at timestamptz,
  stopping_at timestamptz,
  retry_after timestamptz,
  stop_reason text check(stop_reason in ('requested','deadline','worker_stale','authorization','provider_unknown','provider_policy','host_absent')),
  close_verified_at timestamptz,
  check((phase='new' and create_attempt_id is null and created_at is null)
     or (phase='creating' and create_attempt_id is not null and created_at is null)
     or (phase='open' and create_attempt_id is not null and created_at is not null)
     or phase='closed')
);
-- Keep only opaque admitted identity IDs while reconciling. An error/timeout
-- is never confirmation. The whole ledger is scrubbed when closure is proven.
create table if not exists go_live_provider_revocations (
  room_id uuid not null references go_live_rooms(id) on delete cascade,
  participant_id uuid not null,
  confirmed_at timestamptz not null,
  primary key(room_id,participant_id)
);
-- A deliberate audience/guest leave is never an invitation to recycle a seat.
-- Keep the intent for the current immutable room only until closure.
create table if not exists go_live_participant_leave_intents (
  room_id uuid not null references go_live_rooms(id) on delete cascade,
  participant_id uuid not null references go_live_admissions(id) on delete cascade,
  requested_at timestamptz not null,
  confirmed_at timestamptz,
  primary key(room_id,participant_id)
);
