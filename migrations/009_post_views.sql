-- One view per account per post. No timestamps, IPs or user agents.
create table post_views (
  post_id uuid not null references posts(id) on delete cascade,
  viewer_id uuid not null references users(id) on delete cascade,
  primary key (post_id, viewer_id)
);
create index post_views_viewer on post_views(viewer_id);
