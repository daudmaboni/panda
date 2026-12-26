-- A private trial: known people, personal codes instead of SMS, and trips that nobody pays for.
ALTER TABLE zones ADD COLUMN free_trial boolean NOT NULL DEFAULT false;

ALTER TABLE payments DROP CONSTRAINT payments_status_check;
ALTER TABLE payments ADD CONSTRAINT payments_status_check CHECK (status IN ('PENDING', 'PAID', 'DISPUTED', 'WAIVED'));

CREATE TABLE personal_codes (
  user_id uuid PRIMARY KEY REFERENCES users,
  code_hash text NOT NULL,
  failed int NOT NULL DEFAULT 0,
  locked_until timestamptz,
  created_by uuid REFERENCES users,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Prices that arrive with a zone file have no proposer; a named person still approves them.
ALTER TABLE fare_rules ALTER COLUMN proposed_by DROP NOT NULL;
