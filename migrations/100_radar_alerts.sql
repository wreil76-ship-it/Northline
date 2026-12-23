-- Private, opt-in post alerts. No backfill or historical notification flood.
alter table follows add column if not exists radar_since timestamptz;
alter table users add column if not exists radar_notifications_seen_at timestamptz not null default now();
alter table native_push_devices add column if not exists radar boolean not null default false;
create index if not exists follows_radar_idx on follows (followee_id, follower_id) where status = 'accepted' and radar_since is not null;
-- Replace only the original table-level any-category check.
alter table native_push_devices drop constraint if exists native_push_devices_check;
alter table native_push_devices add constraint native_push_devices_any_category check (dm or reply or follower or radar);
