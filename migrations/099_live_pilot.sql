-- Actual media pilot control plane; production flag remains locked.
create table if not exists live_pilot_gate(
 id smallint primary key check(id=1),
 heartbeat timestamptz,
 emergency boolean not null default false
);
insert into live_pilot_gate(id) values(1) on conflict do nothing;
-- Explicit adult eligibility is granted by owner; member separately attests and
-- agrees to pilot disclosure. No birthday or proof document collected.
create table if not exists live_pilot_members(
 user_id uuid primary key references users(id) on delete cascade,
 approved_by uuid references users(id) on delete set null,
 host_allowed boolean not null,
 accepted_at timestamptz,
 approved_at timestamptz not null default clock_timestamp()
);
create table if not exists live_pilot_rooms(
 id uuid primary key default gen_random_uuid(),
 provider_room text not null unique check(provider_room ~ '^giver-live-[a-f0-9]{32}$'),
 broadcaster uuid references users(id) on delete set null,
 broadcaster_session uuid references sessions(id) on delete set null,
 created_at timestamptz not null,
 expires_at timestamptz not null,
 claim_id uuid,
 claimed_at timestamptz,
 state text not null check(state in ('queued','creating','open','stopping','quarantined','closed')),
 closed_at timestamptz,
 reason text,
 viewer_limit integer not null check(viewer_limit between 1 and 5),
 check(expires_at > created_at)
);
-- Unique partial index protects against multiple nonclosed rooms even if gate
-- admission is accidentally bypassed.
create unique index if not exists live_pilot_one_room on live_pilot_rooms((1)) where state <> 'closed';
create table if not exists live_pilot_reservations(
 room_id uuid primary key,
 day text not null,
 month text not null,
 participant_minutes integer not null check(participant_minutes > 0)
);
create index if not exists live_pilot_reservations_month on live_pilot_reservations(month);
create table if not exists live_pilot_seats(
 id uuid primary key default gen_random_uuid(),
 room_id uuid not null references live_pilot_rooms(id) on delete cascade,
 user_id uuid references users(id) on delete set null,
 session_id uuid references sessions(id) on delete set null,
 role text not null check(role in ('host','viewer')),
 expires_at timestamptz not null,
 state text not null check(state in ('active','leaving','removed')),
 unique(room_id,user_id)
);
create table if not exists live_pilot_reports(
 room_id uuid not null references live_pilot_rooms(id) on delete cascade,
 reporter_id uuid not null references users(id) on delete cascade,
 category text not null check(category in ('doxxing','harassment','threats','impersonation','spam','other')),
 created_at timestamptz not null default clock_timestamp(),
 primary key(room_id,reporter_id)
);
