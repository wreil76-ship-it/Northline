insert into cabins(id,name,description,icon,sort_order) values
 ('music','Music','Discover new artists and songs, share favourites and talk music.','🎵',6)
on conflict (id) do nothing;
create table if not exists jukebox_lock (id integer primary key check(id=1));
insert into jukebox_lock(id) values(1) on conflict do nothing;
create table if not exists jukebox_tracks (
 post_id uuid primary key references posts(id) on delete cascade,
 member_id uuid not null references users(id) on delete cascade,
 title text not null,
 artist text not null,
 link text not null,
 track_key text not null,
 name_key text not null,
 provider text not null,
 starts_at timestamptz not null,
 ends_at timestamptz not null,
 check(ends_at>starts_at)
);
create index if not exists jukebox_schedule_idx on jukebox_tracks(starts_at,ends_at);
create index if not exists jukebox_member_idx on jukebox_tracks(member_id,ends_at);
create index if not exists jukebox_track_idx on jukebox_tracks(track_key,ends_at);
create index if not exists jukebox_name_idx on jukebox_tracks(name_key,ends_at);
