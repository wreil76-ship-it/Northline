alter table posts add column if not exists giphy_id text;
alter table posts add constraint posts_giphy_attachment_check
  check (giphy_id is null or (giphy_id ~ '^[A-Za-z0-9]{4,32}$' and media_id is null));
