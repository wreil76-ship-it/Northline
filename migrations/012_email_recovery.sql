-- Tie the token to the exact saved email at issuance. Legacy reserved tokens
-- without this binding cannot be consumed; existing accounts are unchanged.
alter table password_reset_tokens add column if not exists email_hash text;
