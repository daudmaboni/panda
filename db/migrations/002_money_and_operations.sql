CREATE TABLE payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ride_id uuid NOT NULL UNIQUE REFERENCES rides,
  method text NOT NULL CHECK (method IN ('CASH', 'MOBILE')),
  amount_tzs int CHECK (amount_tzs >= 0),
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'PAID', 'DISPUTED')),
  review_reason text,
  provider_ref text UNIQUE,
  paid_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (status <> 'PAID' OR (paid_at IS NOT NULL AND amount_tzs IS NOT NULL))
);

CREATE TABLE provider_events (
  provider text NOT NULL,
  provider_event_id text NOT NULL,
  payment_id uuid REFERENCES payments,
  outcome text NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (provider, provider_event_id)
);

CREATE TABLE ledger_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('RIDE_SETTLEMENT', 'REFUND', 'COMMISSION_PAID', 'DRIVER_PAYOUT')),
  reference text NOT NULL UNIQUE,
  ride_id uuid REFERENCES rides,
  corrects_id uuid REFERENCES ledger_transactions,
  reason text,
  created_by uuid REFERENCES users,
  approved_by uuid REFERENCES users,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (kind <> 'REFUND' OR (corrects_id IS NOT NULL AND reason IS NOT NULL AND approved_by IS NOT NULL))
);
CREATE UNIQUE INDEX one_settlement_per_ride ON ledger_transactions (ride_id) WHERE kind = 'RIDE_SETTLEMENT';

CREATE TABLE ledger_entries (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  transaction_id uuid NOT NULL REFERENCES ledger_transactions,
  account text NOT NULL,
  driver_id uuid REFERENCES drivers,
  debit bigint NOT NULL CHECK (debit >= 0),
  credit bigint NOT NULL CHECK (credit >= 0),
  CHECK ((debit = 0) <> (credit = 0))
);
CREATE INDEX ON ledger_entries (transaction_id);
CREATE INDEX ON ledger_entries (driver_id, account);
CREATE TRIGGER ledger_transactions_append_only BEFORE UPDATE OR DELETE ON ledger_transactions FOR EACH ROW EXECUTE FUNCTION forbid_change();
CREATE TRIGGER ledger_entries_append_only BEFORE UPDATE OR DELETE ON ledger_entries FOR EACH ROW EXECUTE FUNCTION forbid_change();

CREATE FUNCTION check_ledger_balance() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (SELECT sum(debit) <> sum(credit) FROM ledger_entries WHERE transaction_id = NEW.transaction_id) THEN
    RAISE EXCEPTION 'ledger transaction % is not balanced', NEW.transaction_id USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER ledger_balanced AFTER INSERT ON ledger_entries
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_ledger_balance();

CREATE TABLE adjustments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ride_id uuid NOT NULL REFERENCES rides,
  amount_tzs int NOT NULL CHECK (amount_tzs > 0),
  reason text NOT NULL,
  status text NOT NULL DEFAULT 'PROPOSED' CHECK (status IN ('PROPOSED', 'APPROVED', 'REJECTED')),
  requested_by uuid NOT NULL REFERENCES users,
  decided_by uuid REFERENCES users,
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT adjustment_second_person CHECK (decided_by IS NULL OR decided_by <> requested_by)
);

CREATE SEQUENCE receipt_number_seq;
CREATE TABLE receipts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number text NOT NULL UNIQUE,
  ride_id uuid NOT NULL UNIQUE REFERENCES rides,
  issued_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE cases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ride_id uuid REFERENCES rides,
  reporter_id uuid REFERENCES users,
  category text NOT NULL CHECK (category IN ('EMERGENCY', 'PLATE_MISMATCH', 'SAFETY', 'LOST_ITEM', 'FARE', 'PAYMENT', 'PRIVACY', 'OPERATIONS', 'OTHER')),
  severity text NOT NULL CHECK (severity IN ('CRITICAL', 'HIGH', 'NORMAL')),
  description text NOT NULL CHECK (length(description) <= 1000),
  status text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'ACKNOWLEDGED', 'CLOSED')),
  assigned_to uuid REFERENCES users,
  acknowledged_at timestamptz,
  escalated_at timestamptz,
  resolution text,
  closed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (status <> 'CLOSED' OR (resolution IS NOT NULL AND closed_at IS NOT NULL))
);
CREATE INDEX ON cases (status, created_at);

CREATE TABLE case_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id uuid NOT NULL REFERENCES cases,
  author_id uuid REFERENCES users,
  body text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE audit_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_id uuid REFERENCES users,
  actor_role text NOT NULL,
  action text NOT NULL,
  subject_type text NOT NULL,
  subject_id text,
  reason text,
  before jsonb,
  after jsonb,
  request_id text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX ON audit_log (subject_type, subject_id);
CREATE TRIGGER audit_log_append_only BEFORE UPDATE OR DELETE ON audit_log FOR EACH ROW EXECUTE FUNCTION forbid_change();

CREATE TABLE outbox (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  topic text NOT NULL,
  payload jsonb NOT NULL,
  attempts int NOT NULL DEFAULT 0,
  next_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON outbox (next_at) WHERE sent_at IS NULL;

CREATE TABLE idempotency_keys (
  scope text NOT NULL,
  key text NOT NULL,
  body_hash text NOT NULL,
  status int,
  response jsonb,
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (scope, key)
);

CREATE TABLE regulator_reports (
  ride_id uuid PRIMARY KEY REFERENCES rides,
  ack_ref text NOT NULL,
  reported_at timestamptz NOT NULL DEFAULT now()
);
