create table signup_browser_links (
  token_hash text not null,
  user_id uuid not null references users(id) on delete cascade,
  expires_at timestamptz not null,
  primary key (token_hash, user_id)
);

create index signup_browser_links_user_idx on signup_browser_links (user_id);
create index signup_browser_links_expiry_idx on signup_browser_links (expires_at);
