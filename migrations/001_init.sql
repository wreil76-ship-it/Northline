create table if not exists users (
  id uuid primary key default gen_random_uuid(),
  handle text not null unique,
  display_name text not null,
  email text not null unique,
  password_hash text not null,
  bio text not null default '',
  province text,
  role text not null default 'user' check (role in ('user', 'moderator')),
  avatar_color text not null default '#3d4a5c',
  visibility text not null default 'public' check (visibility in ('public', 'approved')),
  hide_follow_lists boolean not null default false,
  search_indexable boolean not null default true,
  mention_policy text not null default 'everyone' check (mention_policy in ('everyone', 'following', 'mentioned')),
  reply_policy text not null default 'everyone' check (reply_policy in ('everyone', 'following', 'mentioned')),
  suspended boolean not null default false,
  warning_note text,
  created_at timestamptz not null default now()
);

create table if not exists sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  token_hash text not null unique,
  user_agent text not null default '',
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  revoked_at timestamptz
);

create table if not exists media (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references users(id) on delete cascade,
  mime text not null,
  bytes bytea not null,
  width integer not null,
  height integer not null,
  metadata_stripped boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists posts (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null references users(id) on delete cascade,
  body text not null,
  reply_to_id uuid references posts(id) on delete cascade,
  quote_of_id uuid references posts(id) on delete set null,
  reply_control text not null default 'everyone' check (reply_control in ('everyone', 'following', 'mentioned')),
  province text,
  media_id uuid references media(id) on delete set null,
  hidden boolean not null default false,
  removed boolean not null default false,
  pii_flags text[] not null default '{}',
  created_at timestamptz not null default now()
);

create table if not exists likes (
  user_id uuid not null references users(id) on delete cascade,
  post_id uuid not null references posts(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, post_id)
);

create table if not exists boosts (
  user_id uuid not null references users(id) on delete cascade,
  post_id uuid not null references posts(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, post_id)
);

create table if not exists bookmarks (
  user_id uuid not null references users(id) on delete cascade,
  post_id uuid not null references posts(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, post_id)
);

create table if not exists follows (
  follower_id uuid not null references users(id) on delete cascade,
  followee_id uuid not null references users(id) on delete cascade,
  status text not null default 'accepted' check (status in ('pending', 'accepted')),
  created_at timestamptz not null default now(),
  primary key (follower_id, followee_id),
  check (follower_id <> followee_id)
);

create table if not exists blocks (
  blocker_id uuid not null references users(id) on delete cascade,
  blocked_id uuid not null references users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  check (blocker_id <> blocked_id)
);

create table if not exists mutes (
  muter_id uuid not null references users(id) on delete cascade,
  muted_id uuid not null references users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (muter_id, muted_id),
  check (muter_id <> muted_id)
);

create table if not exists muted_keywords (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  phrase text not null,
  created_at timestamptz not null default now(),
  unique (user_id, phrase)
);

create table if not exists reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references users(id) on delete cascade,
  target_type text not null check (target_type in ('post', 'profile')),
  target_post_id uuid references posts(id) on delete set null,
  target_user_id uuid references users(id) on delete set null,
  category text not null check (category in ('doxxing', 'harassment', 'threats', 'impersonation', 'spam')),
  details text not null default '',
  status text not null default 'open' check (status in ('open', 'reviewing', 'resolved', 'dismissed')),
  outcome text,
  moderator_id uuid references users(id) on delete set null,
  moderator_note text,
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);

create table if not exists hashtags (
  tag text primary key,
  created_at timestamptz not null default now()
);

create table if not exists post_hashtags (
  post_id uuid not null references posts(id) on delete cascade,
  tag text not null references hashtags(tag) on delete cascade,
  primary key (post_id, tag)
);

create table if not exists mentions (
  post_id uuid not null references posts(id) on delete cascade,
  mentioned_user_id uuid not null references users(id) on delete cascade,
  primary key (post_id, mentioned_user_id)
);

create table if not exists rate_events (
  id bigserial primary key,
  bucket text not null,
  created_at timestamptz not null default now()
);

create index if not exists posts_created_idx on posts (created_at desc);
create index if not exists posts_author_idx on posts (author_id, created_at desc);
create index if not exists posts_reply_idx on posts (reply_to_id, created_at);
create index if not exists posts_province_idx on posts (province, created_at desc);
create index if not exists sessions_user_idx on sessions (user_id);
create index if not exists follows_followee_idx on follows (followee_id, status);
create index if not exists reports_status_idx on reports (status, created_at desc);
create index if not exists rate_events_bucket_idx on rate_events (bucket, created_at desc);
create index if not exists post_hashtags_tag_idx on post_hashtags (tag);
