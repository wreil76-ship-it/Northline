-- Live discussion is not a Home post, quote, DM, media upload, or persistent
-- listener history. No migration creates actual messages/reports or enables live.
create table if not exists go_live_chat_messages (
 id uuid primary key default gen_random_uuid(),
 room_id uuid not null references go_live_rooms(id) on delete cascade,
 author_id uuid not null references users(id) on delete cascade,
 body text not null check(char_length(body) between 1 and 500),
 hidden boolean not null default false,
 safety_quarantined boolean not null default false,
 created_at timestamptz not null default now()
);
create index if not exists go_live_chat_room_order on go_live_chat_messages(room_id,created_at,id);
create index if not exists go_live_chat_sender_rate on go_live_chat_messages(room_id,author_id,created_at);
-- Reuse the existing report queue, category, assigned reviewer, and status.
-- No copied chat transcript, stream recording, technical connection info,
-- or evidence attachment. Target_key is an opaque per-room id, not account ID.
create table if not exists go_live_report_links (
 report_id uuid primary key references reports(id) on delete cascade,
 room_id uuid references go_live_rooms(id) on delete set null,
 target_kind text not null check(target_kind in ('message','publisher')),
 target_key uuid not null,
 message_id uuid references go_live_chat_messages(id) on delete set null,
 stop_requested_at timestamptz,
 check(target_kind='message' or message_id is null)
);
create index if not exists go_live_report_room_target on go_live_report_links(room_id,target_key,target_kind);
