-- Additive sitewide post-body word list. No historical content is read or mutated.
-- The singleton row serializes changes against in-flight post body writes.
create table if not exists platform_word_filter_gate (
  id integer primary key check (id = 1)
);
create table if not exists platform_blocked_words (
  phrase text primary key check (char_length(phrase) between 1 and 80 and octet_length(phrase) <= 320),
  created_at timestamptz not null default clock_timestamp(),
  created_by uuid references users(id) on delete set null
);
create table if not exists platform_word_filter_audit (
  id uuid primary key default gen_random_uuid(),
  action text not null check(action in ('seed','add','remove')),
  phrase text not null check(char_length(phrase) between 1 and 80 and octet_length(phrase) <= 320),
  actor_id uuid references users(id) on delete set null,
  created_at timestamptz not null default clock_timestamp()
);
-- Seed exactly once, never re-add a term voluntarily removed by the owner.
with initialized as (
  insert into platform_word_filter_gate(id) values(1)
  on conflict do nothing returning id
), seeded as (
  insert into platform_blocked_words(phrase)
    select 'retard' from initialized on conflict do nothing returning phrase
)
insert into platform_word_filter_audit(action,phrase) select 'seed',phrase from seeded;
