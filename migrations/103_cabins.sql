create table if not exists cabins (
  id text primary key,
  name text not null,
  description text not null,
  icon text not null,
  sort_order integer not null
);
insert into cabins (id,name,description,icon,sort_order) values
 ('canadian-politics','Canadian Politics','Debate Canadian politics and public affairs. Keep it respectful.','🇨🇦',1),
 ('hockey','Hockey','Talk hockey, your teams, games and the league.','🏒',2),
 ('gaming','Gaming','Share games, tips, highlights and recommendations.','🎮',3),
 ('cooking','Cooking','Recipes, kitchen wins and food from across Canada.','🍳',4),
 ('local-news','Local News','Share and discuss news from your community.','📍',5)
on conflict (id) do nothing;
create table if not exists cabin_members (
  cabin_id text not null references cabins(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (cabin_id,user_id)
);
create index if not exists cabin_members_user_idx on cabin_members(user_id,cabin_id);
alter table posts add column if not exists cabin_id text references cabins(id) on delete set null;
create index if not exists posts_cabin_created_idx on posts(cabin_id,created_at desc) where reply_to_id is null and not removed and not hidden;
