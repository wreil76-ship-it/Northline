-- Draft migration only. Never apply in production until complete combined approval.
alter table media add column community_gif boolean not null default false;
alter table media add constraint community_gif_format check (not community_gif or (mime='image/webp' and octet_length(bytes)<=131072 and width between 1 and 320 and height between 1 and 320 and metadata_stripped));
create table community_gifs (
 media_id uuid primary key references media(id) on delete cascade,
 listed boolean not null default false,
 credit boolean not null default false,
 title text not null default '' check (char_length(title)<=45),
 tags text[] not null default '{}' check(cardinality(tags)<=5),
 sha256 text not null check(sha256 ~ '^[0-9a-f]{64}$'),
 frames smallint not null check(frames between 2 and 48),
 duration_ms integer not null check(duration_ms between 80 and 6000),
 rights_confirmed_at timestamptz not null default now(),
 safety_reported boolean not null default false,
 created_at timestamptz not null default now(),
 check(not listed or title<>'')
);
create index community_gif_listed_idx on community_gifs(created_at desc,media_id desc) where listed and not safety_reported;
alter table posts add column community_gif_id uuid references community_gifs(media_id) on delete set null;
alter table posts add constraint one_community_gif check(community_gif_id is null or (media_id is null and giphy_id is null));
create index posts_community_gif_idx on posts(community_gif_id) where community_gif_id is not null;
alter table reports drop constraint reports_target_type_check;
alter table reports add constraint reports_target_type_check check(target_type in ('post','profile','message','community_gif'));
alter table reports add column community_gif_media_id uuid references media(id) on delete set null;
-- Optional exact context pointer, not a copy or retention of post contents.
alter table reports add column community_gif_post_id uuid references posts(id) on delete set null;
create unique index reports_one_normal_per_gif on reports(reporter_id,community_gif_media_id) where community_gif_media_id is not null and category<>'child_safety';
create unique index reports_one_child_per_gif on reports(reporter_id,community_gif_media_id) where community_gif_media_id is not null and category='child_safety';
alter table child_safety_holds drop constraint child_safety_holds_target_type_check;
alter table child_safety_holds add constraint child_safety_holds_target_type_check check(target_type in ('post','profile','message','community_gif'));
