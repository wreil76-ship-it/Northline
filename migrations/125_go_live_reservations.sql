-- Go Live foundation. No enabled flag, provider access, enrollment, or live rows
-- are created by this migration. The initial paused gate is intentionally not
-- editable from any deployed route. Keep capacity state after creator deletion.
create table if not exists go_live_pilot_guard (
  singleton boolean primary key default true check(singleton),
  paused boolean not null default true
);
insert into go_live_pilot_guard(singleton,paused) values(true,true) on conflict do nothing;
create table if not exists go_live_month_budget (
  month text primary key check(month ~ '^[0-9]{4}-[0-9]{2}$'),
  reserved_minutes integer not null default 0 check(reserved_minutes between 0 and 4320),
  reserved_bytes bigint not null default 0 check(reserved_bytes between 0 and 40000000000),
  rooms_started integer not null default 0 check(rooms_started between 0 and 4)
);
create table if not exists go_live_rooms (
  id uuid primary key default gen_random_uuid(),
  host_id uuid references users(id) on delete set null,
  host_session_id uuid references sessions(id) on delete set null,
  creator_generation uuid,
  -- no stream URLs, tokens, media, IPs, names, or message payloads here
  topic text not null check(char_length(topic) between 1 and 80),
  month text not null references go_live_month_budget(month),
  created_at timestamptz not null,
  deadline_at timestamptz not null,
  status text not null default 'reserved' check(status in ('reserved','running','stopping','closed')),
  check(deadline_at > created_at and deadline_at - created_at <= interval '30 minutes')
);
-- Expiry alone never frees a slot. A crashed/revoked room remains blocking.
create unique index if not exists go_live_one_unclosed on go_live_rooms ((true)) where status <> 'closed';
-- Temporary admission ledger used for future provider reconciliation. Local
-- account/session IDs never enter provider grants; deletion nulls them while
-- preserving an opaque identity until confirmed disconnection, not history.
create table if not exists go_live_guest_grant (
  room_id uuid primary key references go_live_rooms(id) on delete cascade,
  guest_id uuid references users(id) on delete set null
);
create table if not exists go_live_admissions (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references go_live_rooms(id) on delete cascade,
  user_id uuid references users(id) on delete set null,
  session_id uuid references sessions(id) on delete set null,
  role text not null check(role in ('host','guest','audience')),
  unique(room_id,user_id)
);
create unique index if not exists go_live_one_host_admission on go_live_admissions(room_id) where role='host';
create unique index if not exists go_live_one_guest_admission on go_live_admissions(room_id) where role='guest';
