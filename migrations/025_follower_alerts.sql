-- No retroactive alert flood: accepted relationships existing before this
-- migration have no alert timestamp. Record only newly accepted follows.
alter table follows add column if not exists alerted_at timestamptz;
alter table follows add column if not exists alert_id uuid;
alter table users add column if not exists follower_notifications_seen_at timestamptz not null default now();

create index if not exists follows_follower_alert_idx on follows (followee_id, alerted_at desc)
  where status = 'accepted' and alerted_at is not null;
