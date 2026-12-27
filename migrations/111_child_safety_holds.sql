-- Quarantine existing selected evidence in place. No content is copied to this registry.
alter table media add column safety_quarantined boolean not null default false;
alter table posts add column safety_quarantined boolean not null default false;
alter table direct_messages add column safety_quarantined boolean not null default false;
alter table media alter column owner_id drop not null;
alter table posts alter column author_id drop not null;
alter table direct_messages alter column sender_id drop not null;
alter table direct_messages alter column recipient_id drop not null;
alter table reports alter column reporter_id drop not null;
alter table media add constraint media_owner_or_quarantine check (owner_id is not null or safety_quarantined);
alter table posts add constraint post_author_or_quarantine check (author_id is not null or safety_quarantined);
alter table direct_messages add constraint dm_participants_or_quarantine check ((sender_id is not null and recipient_id is not null) or safety_quarantined);
alter table reports add constraint report_reporter_or_child_case check (reporter_id is not null or category='child_safety');

create table child_safety_hold_gate (id integer primary key check(id=1));
insert into child_safety_hold_gate(id) values(1);

create table child_safety_holds (
  id uuid primary key default gen_random_uuid(),
  report_ref uuid not null unique,
  target_type text not null check(target_type in ('post','profile','message')),
  report_id uuid references reports(id) on delete restrict,
  post_id uuid references posts(id) on delete restrict,
  message_id uuid references direct_messages(id) on delete restrict,
  attribution jsonb,
  revision_id bigint references post_edit_history(id) on delete restrict,
  evidence_version text not null check(evidence_version in ('report_time_current','report_time_revision','version_unavailable','not_applicable')),
  state text not null default 'active' check(state in ('active','purge_pending','released')),
  authority text not null check(char_length(authority) between 3 and 240),
  rationale text not null check(char_length(rationale) between 3 and 240),
  lawful_until date not null,
  review_on date not null check(review_on<=lawful_until),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  released_at timestamptz,
  check ((state='active' and report_id is not null) or (state<>'active' and report_id is null and post_id is null and message_id is null and revision_id is null and attribution is null))
);
create unique index child_safety_active_post on child_safety_holds(post_id) where post_id is not null;
create table child_safety_hold_media (
 id uuid primary key default gen_random_uuid(),
 hold_id uuid not null references child_safety_holds(id) on delete restrict,
 media_id uuid references media(id) on delete restrict,
 mime text not null,
 original_position smallint not null check(original_position between 1 and 4),
 purge_ref uuid,
 state text not null default 'active' check(state in ('active','purge_pending','released')),
 check ((state='active' and media_id is not null and purge_ref is null) or
 (state='purge_pending' and media_id is null and purge_ref is not null) or
 (state='released' and media_id is null and purge_ref is null))
);
create unique index child_safety_active_media on child_safety_hold_media(media_id) where media_id is not null;
create table child_safety_no_hold_decisions (
 report_ref uuid primary key,
 actor_ref uuid not null,
 reason text not null check(char_length(reason) between 3 and 240),
 created_at timestamptz not null default now()
);
create unique index child_safety_active_message on child_safety_holds(message_id) where message_id is not null;

create table child_safety_hold_events (
  id uuid primary key default gen_random_uuid(),
  hold_id uuid not null references child_safety_holds(id) on delete restrict,
  actor_ref uuid not null,
  action text not null check(action in ('create','extend','disposition','purge_retry','purge_complete')),
  lawful_until date not null,
  review_on date not null,
  early_release_basis text,
  authority text not null check(char_length(authority) between 3 and 240),
  rationale text not null check(char_length(rationale) between 3 and 240),
  created_at timestamptz not null default now()
);
create index child_safety_hold_events_case on child_safety_hold_events(hold_id,created_at);

-- Permit one child-safety referral even if the same participant previously reported the DM under an ordinary reason.
drop index reports_one_per_message;
create unique index reports_one_normal_per_message on reports(reporter_id,message_id) where message_id is not null and category<>'child_safety';
create unique index reports_one_child_per_message on reports(reporter_id,message_id) where message_id is not null and category='child_safety';
