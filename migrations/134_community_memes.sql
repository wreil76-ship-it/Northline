-- Add a disjoint static image variant within the existing shared community
-- allocation. All existing rows default to GIF; no byte or metadata rewrite.
alter table media add column community_kind text not null default 'gif'
 check(community_kind in ('gif','meme') and (community_kind='gif' or community_gif));
alter table media add constraint media_community_kind_ref unique(id,community_kind);
alter table media drop constraint community_gif_format,
 add constraint community_gif_format check (not community_gif or
   (mime='image/webp' and octet_length(bytes)<=262144 and metadata_stripped and
    ((community_kind='gif' and width between 1 and 320 and height between 1 and 320) or
     (community_kind='meme' and octet_length(bytes)>0 and width between 1 and 640 and height between 1 and 640))));
alter table community_gifs add column kind text not null default 'gif';
alter table community_gifs drop constraint community_gifs_frames_check,
 drop constraint community_gifs_duration_ms_check,
 add constraint community_gifs_kind_bounds check(
   (kind='gif' and frames between 2 and 64 and duration_ms between 80 and 8000) or
   (kind='meme' and frames=1 and duration_ms=0)),
 add constraint community_gifs_kind_ref foreign key(media_id,kind) references media(id,community_kind) on delete cascade;
