alter table users add column dm_policy text not null default 'following'
  check (dm_policy in ('following', 'everyone', 'off'));

create table direct_messages (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid not null references users(id) on delete cascade,
  recipient_id uuid not null references users(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 2000),
  created_at timestamptz not null default now(),
  check (sender_id <> recipient_id)
);
create index direct_messages_sender on direct_messages(sender_id, recipient_id, created_at desc, id desc);
create index direct_messages_recipient on direct_messages(recipient_id, sender_id, created_at desc, id desc);

alter table reports drop constraint reports_target_type_check;
alter table reports add constraint reports_target_type_check check (target_type in ('post', 'profile', 'message'));
alter table reports add column message_id uuid references direct_messages(id) on delete set null;
alter table reports add column message_evidence text check (char_length(message_evidence) <= 2000);
create unique index reports_one_per_message on reports(reporter_id, message_id) where message_id is not null;
