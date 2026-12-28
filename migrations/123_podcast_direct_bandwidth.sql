-- Optional direct listening bandwidth only; legacy proxy ledger is unchanged.
-- Totals are conservative admission counts, never refunded for failed/disconnected
-- delivery. Neither object identities nor listening history enter these tables.
create table podcast_direct_bandwidth_month (
  month text primary key check(month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  bytes bigint not null default 0 check(bytes between 0 and 21474836480)
);
create table podcast_direct_bandwidth_member (
  month text not null references podcast_direct_bandwidth_month(month) on delete cascade,
  member_hash text not null check(member_hash ~ '^[0-9a-f]{64}$'),
  bytes bigint not null default 0 check(bytes between 0 and 1073741824),
  primary key(month,member_hash)
);
