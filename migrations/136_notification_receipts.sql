-- Individual read receipts do not advance the existing bulk-read cursors.
alter table users add column if not exists moderation_notifications_seen_at timestamptz not null default 'epoch';
create table if not exists notification_read_receipts (
  user_id uuid not null references users(id) on delete cascade,
  event_key text not null check (event_key ~ '^[0-9a-f]{64}$'),
  event_at timestamptz not null,
  primary key(user_id,event_key)
);
create index if not exists notification_receipts_expiry_idx on notification_read_receipts(user_id,event_at);
-- Only internal event identifiers, recorded with the original transition.
-- No moderator identity, post body, asset title, or source URL is copied.
create table if not exists moderation_notification_events (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references users(id) on delete cascade,
  item_type text not null check(item_type in ('gif','meme','context_note')),
  item_id uuid not null,
  event_kind text not null check(event_kind in ('approval','review_needed')),
  created_at timestamptz not null default now(),
  unique(item_type,item_id,event_kind)
);
create index if not exists moderation_notifications_owner_idx on moderation_notification_events(owner_id,created_at);
create index if not exists moderation_notifications_created_idx on moderation_notification_events(event_kind,created_at);
