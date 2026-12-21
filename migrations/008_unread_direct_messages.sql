-- Existing conversations are not retroactively marked unread.
alter table direct_messages add column unread boolean not null default false;
alter table direct_messages alter column unread set default true;
create index direct_messages_unread on direct_messages(recipient_id, sender_id) where unread;
