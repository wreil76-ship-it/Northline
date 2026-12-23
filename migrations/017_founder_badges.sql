-- Cohort remains inactive until the owner explicitly approves a one-time initialization.
ALTER TABLE users ADD COLUMN founder_badge boolean NOT NULL DEFAULT false;
CREATE TABLE founder_badge_state (
  singleton boolean PRIMARY KEY CHECK (singleton),
  initialized boolean NOT NULL DEFAULT false,
  slots_claimed integer NOT NULL DEFAULT 0 CHECK (slots_claimed BETWEEN 0 AND 100)
);
INSERT INTO founder_badge_state(singleton) VALUES (true);
