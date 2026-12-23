-- Per-bucket transaction locks prevent concurrent requests bypassing rolling limits.
-- Store only a digest, not another copy of an account, IP, or message.
create table if not exists rate_limit_locks (
  bucket_hash text primary key,
  touched_at timestamptz not null default clock_timestamp()
);
create index if not exists rate_limit_locks_touched_idx on rate_limit_locks (touched_at);
