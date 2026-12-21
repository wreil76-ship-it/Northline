alter table users add column if not exists avatar_id uuid references media(id) on delete set null;

create index if not exists users_avatar_idx on users (avatar_id);
