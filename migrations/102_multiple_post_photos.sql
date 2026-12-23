create table if not exists post_photos (
  post_id uuid not null references posts(id) on delete cascade,
  media_id uuid not null references media(id) on delete cascade,
  position smallint not null check(position between 2 and 4),
  primary key(post_id, position),
  unique(post_id, media_id)
);
create index if not exists post_photos_media_id_idx on post_photos(media_id);
