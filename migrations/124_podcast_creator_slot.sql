-- Exactly one optional ordinary creator, empty by default. Permission follows
-- immutable account identity, not a handle or role change. No production enrollment.
create table podcast_creator_slot (
 slot smallint primary key default 1 check(slot=1),
 user_id uuid not null unique references users(id) on delete cascade,
 enrollment_id uuid not null unique default gen_random_uuid()
);
