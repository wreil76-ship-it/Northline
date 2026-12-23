-- No content is removed or auto-approved. Enforcement remains off unless explicitly enabled.
alter table media add column if not exists review_status text not null default 'unreviewed'
  check (review_status in ('unreviewed','pending','approved','rejected'));
alter table media add column if not exists reviewed_at timestamptz;
alter table media add column if not exists reviewed_by uuid references users(id) on delete set null;
alter table media add column if not exists review_note text;
create index if not exists media_pending_review_idx on media(created_at,id) where review_status in ('unreviewed','pending');
