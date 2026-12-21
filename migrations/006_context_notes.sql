create table context_notes (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references posts(id) on delete cascade,
  author_id uuid not null references users(id) on delete cascade,
  body text not null check (char_length(body) between 20 and 500),
  source_url text not null check (char_length(source_url) between 9 and 1000),
  status text not null default 'pending' check (status in ('pending', 'published', 'declined', 'withdrawn')),
  created_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewer_id uuid references users(id) on delete set null
);
create unique index context_notes_active_contributor on context_notes(post_id, author_id)
  where status in ('pending', 'published');
create unique index context_notes_one_published on context_notes(post_id) where status = 'published';
create index context_notes_queue on context_notes(status, created_at, id);
create index context_notes_author on context_notes(author_id, created_at desc);

create table moderator_role_changes (
  id uuid primary key default gen_random_uuid(),
  changed_by uuid references users(id) on delete set null,
  member_id uuid references users(id) on delete set null,
  new_role text not null check (new_role in ('user', 'moderator')),
  created_at timestamptz not null default now()
);
