alter table users add column if not exists pinned_post_id uuid references posts(id) on delete set null;
