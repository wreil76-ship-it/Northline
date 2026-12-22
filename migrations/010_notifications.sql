alter table users add column notifications_seen_at timestamptz not null default now();

create index if not exists mentions_recipient_idx on mentions (mentioned_user_id, post_id);
create index if not exists boosts_post_id_idx on boosts (post_id);
