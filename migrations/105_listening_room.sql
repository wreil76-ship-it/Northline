-- New room intentionally disabled until separately approved. Do not migrate link tracks into audio.
create table if not exists listening_lock (id integer primary key check(id=1));
insert into listening_lock(id) values(1) on conflict do nothing;
create table if not exists listening_tracks (
 id uuid primary key default gen_random_uuid(),
 owner_id uuid not null references users(id) on delete cascade,
 post_id uuid references posts(id) on delete cascade,
 title text not null, artist text not null, note text not null default '',
 name_key text not null, digest text not null,
 rights_attested_at timestamptz not null default now(),
 review_status text not null default 'pending' check(review_status in ('pending','approved','rejected','withdrawn')),
 reviewer_id uuid references users(id) on delete set null,
 reviewed_at timestamptz,
 duration_ms integer not null check(duration_ms between 3000 and 300500),
 bytes bytea,
 created_at timestamptz not null default now(),
 starts_at timestamptz, ends_at timestamptz,
 check((starts_at is null and ends_at is null) or (starts_at is not null and ends_at>starts_at)),
 check(bytes is null or octet_length(bytes)<=4194304)
);
create index if not exists listening_tracks_schedule_idx on listening_tracks(starts_at,ends_at);
create index if not exists listening_tracks_owner_idx on listening_tracks(owner_id,created_at);
create table if not exists listening_seats (
 user_id uuid primary key references users(id) on delete cascade,
 expires_at timestamptz not null
);
create table if not exists listening_bandwidth (
 month_key text primary key, served_bytes bigint not null default 0 check(served_bytes>=0)
);
