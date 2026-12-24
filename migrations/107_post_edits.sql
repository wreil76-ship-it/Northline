alter table posts add column if not exists edited_at timestamptz;

-- Old text is private safety evidence, not a second public feed.
create table if not exists post_edit_history (
  id bigint generated always as identity primary key,
  post_id uuid not null references posts(id) on delete cascade,
  body text not null,
  replaced_at timestamptz not null
);
create index if not exists post_edit_history_post_idx on post_edit_history(post_id, replaced_at);
create index if not exists post_edit_history_expiry_idx on post_edit_history(replaced_at);
