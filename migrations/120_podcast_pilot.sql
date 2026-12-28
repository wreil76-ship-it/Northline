-- Disabled-by-default creator-owned spoken audio pilot. No new storage service.
alter table media add column podcast_audio boolean not null default false;
alter table media add constraint podcast_audio_format check(not podcast_audio or (not community_gif and mime='audio/mpeg' and metadata_stripped and octet_length(bytes) between 1 and 8388608));
create table podcast_shows (
 id uuid primary key default gen_random_uuid(), owner_id uuid not null references users(id) on delete cascade unique,
 title text not null check(char_length(title) between 1 and 80), description text not null check(char_length(description)<=500),
 listed boolean not null default true, created_at timestamptz not null default now()
);
create table podcast_episodes (
 id uuid primary key default gen_random_uuid(), show_id uuid not null references podcast_shows(id) on delete cascade,
 media_id uuid unique references media(id) on delete cascade,
 title text not null check(char_length(title) between 1 and 100), description text not null check(char_length(description)<=500),
 rights_confirmed_at timestamptz not null default now(), duration_ms integer check(duration_ms between 100 and 1200100),
 safety_reported boolean not null default false, created_at timestamptz not null default now(),
 check((media_id is null and duration_ms is null) or (media_id is not null and duration_ms is not null))
);
create unique index podcast_one_draft_per_show on podcast_episodes(show_id) where media_id is null;
create index podcast_episodes_show on podcast_episodes(show_id,created_at desc);
create table podcast_saved_shows (
 user_id uuid not null references users(id) on delete cascade, show_id uuid not null references podcast_shows(id) on delete cascade,
 primary key(user_id,show_id)
);
-- Only aggregate admission bytes. No episode IDs, play histories, IPs or per-listen events.
create table podcast_bandwidth_month (
 month text primary key check(month ~ '^[0-9]{4}-[0-9]{2}$'), bytes bigint not null default 0 check(bytes>=0)
);
create table podcast_bandwidth_member (
 month text not null references podcast_bandwidth_month(month) on delete cascade,
 member_hash text not null check(member_hash ~ '^[0-9a-f]{64}$'), bytes bigint not null default 0 check(bytes>=0),
 primary key(month,member_hash)
);
alter table reports drop constraint reports_target_type_check;
alter table reports add constraint reports_target_type_check check(target_type in ('post','profile','message','community_gif','podcast_episode'));
alter table reports add column podcast_media_id uuid references media(id) on delete set null;
create unique index reports_one_normal_per_podcast on reports(reporter_id,podcast_media_id) where podcast_media_id is not null and category<>'child_safety';
create unique index reports_one_child_per_podcast on reports(reporter_id,podcast_media_id) where podcast_media_id is not null and category='child_safety';
alter table child_safety_holds drop constraint child_safety_holds_target_type_check;
alter table child_safety_holds add constraint child_safety_holds_target_type_check check(target_type in ('post','profile','message','community_gif','podcast_episode'));
