-- Referral attribution is optional and only created during a new account's
-- existing eligibility-checked signup transaction. No click/device history.
create table if not exists member_invite_links (
  user_id uuid primary key references users(id) on delete cascade,
  code text not null unique check (length(code) = 43 and code ~ '^[A-Za-z0-9_-]{43}$')
);

create table if not exists member_invite_credits (
  invitee_id uuid primary key references users(id) on delete cascade,
  inviter_id uuid not null references member_invite_links(user_id) on delete cascade,
  check (invitee_id <> inviter_id)
);
create index if not exists member_invite_credits_inviter_idx on member_invite_credits(inviter_id);
