-- Increase only per-asset GIF format bounds; retain existing total admission caps and all rows.
alter table media drop constraint community_gif_format,
 add constraint community_gif_format check (not community_gif or (mime='image/webp' and octet_length(bytes)<=262144 and width between 1 and 320 and height between 1 and 320 and metadata_stripped));
alter table community_gifs drop constraint community_gifs_frames_check,
 drop constraint community_gifs_duration_ms_check,
 add constraint community_gifs_frames_check check(frames between 2 and 64),
 add constraint community_gifs_duration_ms_check check(duration_ms between 80 and 8000);
