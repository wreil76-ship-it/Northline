-- This is a self-attested eligibility status, not verified age.
ALTER TABLE users ADD COLUMN age_band text NOT NULL DEFAULT 'unknown' CHECK (age_band IN ('unknown','adult','ineligible'));
ALTER TABLE users ADD COLUMN age_declared_at timestamptz;
ALTER TABLE users ADD CONSTRAINT adult_declaration_check CHECK ((age_band = 'unknown') = (age_declared_at IS NULL));
CREATE TABLE adult_policy_latch (id integer PRIMARY KEY CHECK(id=1), activated_at timestamptz NOT NULL DEFAULT now());
