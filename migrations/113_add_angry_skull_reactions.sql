-- Preserve all existing reactions and their original timestamps.
-- The migration runner applies this in one transaction.
alter table likes
  drop constraint likes_reaction_check,
  add constraint likes_reaction_check
    check (reaction in ('like', 'love', 'laugh', 'wow', 'sad', 'cheer', 'angry', 'skull'));
