-- Age declarations are self-attested, never proof of identity or exact birth date.
-- Legacy accounts remain unknown until a feature-gated eligibility screen is used.
ALTER TABLE users ADD COLUMN age_band text NOT NULL DEFAULT 'unknown'
  CHECK (age_band IN ('unknown', 'teen', 'adult', 'ineligible'));
ALTER TABLE users ADD COLUMN adult_eligible_on date;
ALTER TABLE users ADD CONSTRAINT youth_age_transition_check CHECK (
  (age_band = 'teen' AND adult_eligible_on IS NOT NULL) OR
  (age_band <> 'teen' AND adult_eligible_on IS NULL)
);
-- Approval is specific to the exact reviewed text. No duplicate content, age
-- attributes of posters, or public reviewer identity are stored in this table.
CREATE TABLE youth_safe_posts (
  post_id uuid PRIMARY KEY REFERENCES posts(id) ON DELETE CASCADE,
  body_hash text NOT NULL,
  approved_by uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  approved_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX youth_safe_posts_approved_idx ON youth_safe_posts (approved_at DESC);

-- Permanent rollout latch prevents accidental age-unchecked enrollment on pause.
CREATE TABLE youth_policy_latch (id integer PRIMARY KEY CHECK (id=1), activated_at timestamptz NOT NULL DEFAULT now());
