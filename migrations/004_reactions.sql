alter table likes
  add column reaction text not null default 'like'
  check (reaction in ('like', 'love', 'laugh', 'wow', 'sad', 'cheer'));

create index if not exists likes_post_id_idx on likes (post_id);
