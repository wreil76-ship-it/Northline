-- First-party, opt-in website estimates. The only member-linked value is an
-- ephemeral daily HMAC used for duplicate suppression; no feature is stored
-- alongside it. Expiring the daily salt cascades to all temporary tokens.
create table if not exists engagement_salts (
  day date primary key,
  salt text not null
);
create table if not exists engagement_presence (
  day date not null references engagement_salts(day) on delete cascade,
  token text not null,
  last_minute integer not null default -1 check (last_minute between -1 and 1439),
  primary key(day, token)
);
create table if not exists engagement_daily (
  day date primary key,
  members integer not null default 0 check (members >= 0),
  returned_yesterday integer not null default 0 check (returned_yesterday >= 0),
  visits integer not null default 0 check (visits >= 0),
  active_minutes integer not null default 0 check (active_minutes >= 0)
);
create table if not exists engagement_features (
  day date not null references engagement_daily(day) on delete cascade,
  feature text not null check (feature in ('home','search','cabins','jukebox','news')),
  active_minutes integer not null default 0 check (active_minutes >= 0),
  primary key(day, feature)
);
