-- Optional ordinary direct playback only. No activation or raw worker path is exposed.
-- Canonical sessions and episode references never leave this database.
create table podcast_direct_grants (
  play_id uuid primary key,
  episode_id uuid not null references podcast_episodes(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  session_id uuid not null references sessions(id) on delete cascade,
  object_id uuid not null,
  media_id uuid not null references media(id) on delete cascade,
  remote_length integer not null check(remote_length between 1 and 25165824),
  bootstrap_hash text unique check(bootstrap_hash ~ '^[0-9a-f]{64}$'),
  cookie_hash text check(cookie_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  absolute_expires_at timestamptz not null,
  check((bootstrap_hash is not null and cookie_hash is null) or (bootstrap_hash is null and cookie_hash is not null)),
  check(expires_at>created_at and expires_at<=absolute_expires_at and absolute_expires_at<=created_at+interval '65 minutes')
);
create index podcast_direct_grants_expiry on podcast_direct_grants(expires_at);
create index podcast_direct_grants_session on podcast_direct_grants(session_id);
-- An admitted request can only read its exact response in sequential bounded chunks.
-- Keep completed/expired IDs until grant deletion so a fresh nonce cannot replay an open.
create table podcast_direct_requests (
  request_id uuid primary key,
  play_id uuid not null references podcast_direct_grants(play_id) on delete cascade,
  method text not null check(method in ('GET','HEAD')),
  response_status integer not null check(response_status in (200,206)),
  length integer not null check(length between 1 and 25165824),
  range_start integer,
  range_end integer,
  next_start integer,
  count integer not null,
  phase integer not null default 0 check(phase in (0,1)),
  completed boolean not null default false,
  expires_at timestamptz not null,
  check((method='HEAD' and response_status=200 and count=0 and range_start is null and range_end is null and next_start is null)
     or (method='GET' and range_start is not null and range_end is not null and next_start is not null
       and range_start>=0 and range_end>=range_start and range_end<length and count=range_end-range_start+1
       and next_start>=range_start and next_start<=range_end+1
       and (response_status=206 or (range_start=0 and range_end=length-1))
       and completed=(next_start=range_end+1))),
  check(not completed or phase=0)
);
create index podcast_direct_requests_grant on podcast_direct_requests(play_id);
create index podcast_direct_requests_active on podcast_direct_requests(expires_at) where not completed;
