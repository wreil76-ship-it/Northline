-- Dedicated control-plane rehearsal. No provider identifiers, media, or payments.
create table if not exists live_gate (
  id smallint primary key check (id = 1)
);
insert into live_gate(id) values (1) on conflict do nothing;

create table if not exists live_approvals (
  broadcaster_id uuid primary key references users(id) on delete cascade,
  approved_by uuid references users(id) on delete set null,
  created_at timestamptz not null default clock_timestamp()
);

create table if not exists live_streams (
  id uuid primary key default gen_random_uuid(),
  broadcaster_id uuid not null references users(id) on delete cascade,
  title text not null,
  started_at timestamptz not null,
  expires_at timestamptz not null,
  ended_at timestamptz,
  ended_by uuid references users(id) on delete set null,
  end_reason text check (end_reason in ('expired','owner','moderator','revoked','ineligible')),
  viewer_limit integer not null check (viewer_limit between 1 and 10),
  check (expires_at > started_at),
  check ((ended_at is null) = (end_reason is null))
);
create index if not exists live_streams_open_idx on live_streams(expires_at) where ended_at is null;

-- Not tied to accounts or streams by FK: deletion or stopping never refunds
-- reserved minutes, thus cannot be used to circumvent a spending guard.
create table if not exists live_reservations (
  stream_id uuid primary key,
  day text not null,
  month text not null,
  delivery_minutes integer not null check (delivery_minutes > 0),
  recording_minutes integer not null check (recording_minutes > 0)
);
create index if not exists live_reservations_day on live_reservations(day);
create index if not exists live_reservations_month on live_reservations(month);

-- Ephemeral leases are nontransferable, renew only with active session, and
-- may never extend beyond the stream's own expiry.
create table if not exists live_leases (
  stream_id uuid not null references live_streams(id) on delete cascade,
  viewer_id uuid not null references users(id) on delete cascade,
  session_id uuid not null references sessions(id) on delete cascade,
  expires_at timestamptz not null,
  primary key (stream_id, viewer_id)
);
create index if not exists live_leases_expiry on live_leases(expires_at);

create table if not exists live_reports (
  stream_id uuid not null references live_streams(id) on delete cascade,
  reporter_id uuid not null references users(id) on delete cascade,
  category text not null check (category in ('doxxing','harassment','threats','impersonation','spam','other')),
  created_at timestamptz not null default clock_timestamp(),
  primary key(stream_id, reporter_id)
);
