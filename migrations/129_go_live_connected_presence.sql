-- Current opaque provider-confirmed membership only, no attendance history.
-- Worker replaces this snapshot after every verified inspection and removes it
-- on stop; stale/in-flight worker health always denies chat/watch discovery.
create table if not exists go_live_connected_presence (
 room_id uuid not null references go_live_rooms(id) on delete cascade,
 participant_id uuid not null references go_live_admissions(id) on delete cascade,
 confirmed_at timestamptz not null,
 has_media boolean not null default false,
 primary key(room_id,participant_id)
);
