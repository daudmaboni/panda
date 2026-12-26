CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE FUNCTION forbid_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = 'restrict_violation'; END $$;

-- People and access ---------------------------------------------------------
CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  phone_e164 text NOT NULL UNIQUE CHECK (phone_e164 ~ '^\+255[67][0-9]{8}$'),
  name text CHECK (length(name) BETWEEN 2 AND 60),
  locale text NOT NULL DEFAULT 'sw',
  status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'SUSPENDED')),
  verified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE user_roles (
  user_id uuid NOT NULL REFERENCES users,
  role text NOT NULL CHECK (role IN ('RIDER', 'DRIVER', 'OWNER', 'OPS', 'REVIEWER', 'DISPATCHER', 'ACCOUNTANT')),
  PRIMARY KEY (user_id, role)
);

CREATE TABLE admin_credentials (
  user_id uuid PRIMARY KEY REFERENCES users,
  totp_secret_enc text NOT NULL,
  last_used_step bigint NOT NULL DEFAULT 0
);

CREATE TABLE otp_challenges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  phone_e164 text NOT NULL,
  app text NOT NULL CHECK (app IN ('rider', 'driver', 'admin')),
  code_hash text NOT NULL,
  attempts int NOT NULL DEFAULT 0,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX ON otp_challenges (phone_e164, created_at DESC);

CREATE TABLE sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash text NOT NULL UNIQUE,
  user_id uuid NOT NULL REFERENCES users,
  app text NOT NULL CHECK (app IN ('rider', 'driver', 'admin')),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz
);
CREATE INDEX ON sessions (user_id);

-- Places. Every region is data: a new town needs rows here, not new code. ----
CREATE TABLE zones (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE,
  name text NOT NULL,
  city text NOT NULL,
  boundary geography(Polygon, 4326) NOT NULL,
  is_active boolean NOT NULL DEFAULT false,
  require_shift_plan boolean NOT NULL DEFAULT false,
  search_radii_m int[] NOT NULL DEFAULT '{1500,3000,5000}' CHECK (cardinality(search_radii_m) > 0),
  offer_batch int NOT NULL DEFAULT 2 CHECK (offer_batch BETWEEN 1 AND 10),
  offer_ttl_s int NOT NULL DEFAULT 15 CHECK (offer_ttl_s BETWEEN 5 AND 120),
  search_ttl_s int NOT NULL DEFAULT 60 CHECK (search_ttl_s BETWEEN 10 AND 600),
  gps_stale_s int NOT NULL DEFAULT 45 CHECK (gps_stale_s BETWEEN 10 AND 300),
  arrive_radius_m int NOT NULL DEFAULT 150 CHECK (arrive_radius_m BETWEEN 20 AND 1000),
  support_phone text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON zones USING gist (boundary);

CREATE TABLE road_networks (
  zone_id uuid PRIMARY KEY REFERENCES zones,
  graph jsonb NOT NULL,
  source text NOT NULL
);

CREATE TABLE places (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  zone_id uuid NOT NULL REFERENCES zones,
  name text NOT NULL,
  aliases text[] NOT NULL DEFAULT '{}',
  point geography(Point, 4326) NOT NULL,
  pickup_hint text,
  verified_at timestamptz,
  UNIQUE (zone_id, name)
);
CREATE INDEX ON places USING gist (point);

-- Drivers, vehicles, documents ----------------------------------------------
CREATE TABLE drivers (
  user_id uuid PRIMARY KEY REFERENCES users,
  zone_id uuid REFERENCES zones,
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED')),
  status_reason text,
  licence_no text,
  approved_at timestamptz,
  idle_since timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE vehicles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plate text NOT NULL UNIQUE CHECK (plate = upper(plate)),
  class text NOT NULL CHECK (class IN ('BODA', 'BAJAJI')),
  seats int NOT NULL CHECK (seats BETWEEN 1 AND 3 AND (class <> 'BODA' OR seats = 1)),
  colour text NOT NULL,
  model text NOT NULL,
  helmets int NOT NULL DEFAULT 0 CHECK (helmets >= 0),
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED')),
  status_reason text,
  check_status text CHECK (check_status IN ('VALID', 'INVALID', 'UNAVAILABLE')),
  checked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE driver_vehicles (
  driver_id uuid NOT NULL REFERENCES drivers,
  vehicle_id uuid NOT NULL REFERENCES vehicles,
  owner_consent boolean NOT NULL DEFAULT false,
  PRIMARY KEY (driver_id, vehicle_id)
);

-- A shift is time actually spent online; a plan is the published roster.
CREATE TABLE shifts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  driver_id uuid NOT NULL REFERENCES drivers,
  vehicle_id uuid NOT NULL REFERENCES vehicles,
  zone_id uuid NOT NULL REFERENCES zones,
  online_at timestamptz NOT NULL DEFAULT now(),
  offline_at timestamptz,
  CHECK (offline_at IS NULL OR offline_at >= online_at)
);
CREATE UNIQUE INDEX one_open_shift_per_driver ON shifts (driver_id) WHERE offline_at IS NULL;
CREATE UNIQUE INDEX one_open_shift_per_vehicle ON shifts (vehicle_id) WHERE offline_at IS NULL;

CREATE TABLE shift_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  driver_id uuid NOT NULL REFERENCES drivers,
  zone_id uuid NOT NULL REFERENCES zones,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL CHECK (ends_at > starts_at),
  created_by uuid NOT NULL REFERENCES users,
  CONSTRAINT shift_plans_no_overlap EXCLUDE USING gist (driver_id WITH =, tstzrange(starts_at, ends_at) WITH &&)
);

CREATE TABLE documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_type text NOT NULL CHECK (subject_type IN ('DRIVER', 'VEHICLE')),
  subject_id uuid NOT NULL,
  type text NOT NULL,
  private_object_key text NOT NULL,
  expires_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'REPLACED')),
  submitted_by uuid NOT NULL REFERENCES users,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX one_pending_document ON documents (subject_id, type) WHERE status = 'PENDING';
CREATE UNIQUE INDEX one_approved_document ON documents (subject_id, type) WHERE status = 'APPROVED';

CREATE TABLE reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_type text NOT NULL CHECK (subject_type IN ('DRIVER', 'VEHICLE', 'DOCUMENT')),
  subject_id uuid NOT NULL,
  decision text NOT NULL,
  reason text NOT NULL,
  reviewer_id uuid NOT NULL REFERENCES users,
  reviewed_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE document_notices (
  document_id uuid NOT NULL REFERENCES documents,
  days_before int NOT NULL,
  sent_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (document_id, days_before)
);

CREATE TABLE driver_positions (
  driver_id uuid PRIMARY KEY REFERENCES drivers,
  point geography(Point, 4326) NOT NULL,
  accuracy_m int NOT NULL,
  recorded_at timestamptz NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  seq bigint NOT NULL
);
CREATE INDEX ON driver_positions USING gist (point);

-- Pricing -------------------------------------------------------------------
CREATE TABLE fare_caps (
  zone_id uuid NOT NULL REFERENCES zones,
  class text NOT NULL CHECK (class IN ('BODA', 'BAJAJI')),
  caps jsonb NOT NULL,
  source text NOT NULL,
  PRIMARY KEY (zone_id, class)
);

CREATE TABLE fare_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  zone_id uuid NOT NULL REFERENCES zones,
  class text NOT NULL CHECK (class IN ('BODA', 'BAJAJI')),
  version int NOT NULL,
  min_fare_tzs int NOT NULL CHECK (min_fare_tzs >= 0),
  base_tzs int NOT NULL CHECK (base_tzs >= 0),
  per_km_tzs int NOT NULL CHECK (per_km_tzs >= 0),
  per_min_tzs int NOT NULL CHECK (per_min_tzs >= 0),
  short_trip_m int NOT NULL DEFAULT 1000 CHECK (short_trip_m >= 0),
  commission_bps int NOT NULL CHECK (commission_bps BETWEEN 0 AND 10000),
  levy_bps int NOT NULL CHECK (levy_bps BETWEEN 0 AND 10000),
  status text NOT NULL DEFAULT 'PROPOSED' CHECK (status IN ('PROPOSED', 'APPROVED', 'REJECTED')),
  valid_from timestamptz NOT NULL,
  reason text NOT NULL,
  proposed_by uuid NOT NULL REFERENCES users,
  decided_by uuid REFERENCES users,
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (zone_id, class, version),
  CONSTRAINT second_person_decides CHECK (decided_by IS NULL OR decided_by <> proposed_by),
  CHECK ((status = 'PROPOSED') = (decided_by IS NULL))
);

CREATE TABLE quotes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  rider_id uuid NOT NULL REFERENCES users,
  zone_id uuid NOT NULL REFERENCES zones,
  class text NOT NULL,
  seats int NOT NULL CHECK (seats >= 1),
  from_point geography(Point, 4326) NOT NULL,
  from_label text NOT NULL,
  from_area text NOT NULL,
  to_point geography(Point, 4326) NOT NULL,
  to_label text NOT NULL,
  to_area text NOT NULL,
  path jsonb NOT NULL,
  metres int NOT NULL CHECK (metres >= 0),
  seconds int NOT NULL CHECK (seconds >= 0),
  amount_tzs int NOT NULL CHECK (amount_tzs >= 0),
  breakdown jsonb NOT NULL,
  fare_rule_id uuid NOT NULL REFERENCES fare_rules,
  rule_snapshot jsonb NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Rides ---------------------------------------------------------------------
CREATE TABLE rides (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  quote_id uuid NOT NULL UNIQUE REFERENCES quotes,
  zone_id uuid NOT NULL REFERENCES zones,
  rider_id uuid NOT NULL REFERENCES users,
  driver_id uuid REFERENCES drivers,
  vehicle_id uuid REFERENCES vehicles,
  state text NOT NULL DEFAULT 'SEARCHING' CHECK (state IN ('SEARCHING', 'ACCEPTED', 'ARRIVED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED', 'NO_DRIVER')),
  version int NOT NULL DEFAULT 1,
  pin_hash text NOT NULL,
  pin_attempts int NOT NULL DEFAULT 0,
  pin_locked_at timestamptz,
  payment_method text NOT NULL CHECK (payment_method IN ('CASH', 'MOBILE')),
  pickup_note text CHECK (length(pickup_note) <= 140),
  dispatch_round int NOT NULL DEFAULT 0,
  search_expires_at timestamptz NOT NULL,
  requested_at timestamptz NOT NULL DEFAULT now(),
  accepted_at timestamptz,
  arrived_at timestamptz,
  started_at timestamptz,
  completed_at timestamptz,
  closed_at timestamptz,
  closed_by text CHECK (closed_by IN ('RIDER', 'DRIVER', 'OPS', 'SYSTEM')),
  close_reason text,
  end_point geography(Point, 4326),
  end_reason text CHECK (end_reason IN ('DESTINATION', 'RIDER_REQUEST', 'SAFETY')),
  measured_metres int,
  measured_seconds int,
  measurement jsonb,
  final_fare_tzs int CHECK (final_fare_tzs >= 0),
  fare_status text NOT NULL DEFAULT 'ESTIMATE' CHECK (fare_status IN ('ESTIMATE', 'FINAL', 'REVIEW')),
  fare_basis text,
  CHECK (state IN ('SEARCHING', 'NO_DRIVER', 'CANCELLED') OR (driver_id IS NOT NULL AND vehicle_id IS NOT NULL)),
  CHECK (fare_status <> 'FINAL' OR final_fare_tzs IS NOT NULL)
);
CREATE UNIQUE INDEX one_active_ride_per_rider ON rides (rider_id) WHERE state IN ('SEARCHING', 'ACCEPTED', 'ARRIVED', 'IN_PROGRESS');
CREATE UNIQUE INDEX one_active_ride_per_driver ON rides (driver_id) WHERE state IN ('ACCEPTED', 'ARRIVED', 'IN_PROGRESS');
CREATE INDEX ON rides (rider_id, requested_at DESC);
CREATE INDEX ON rides (driver_id, requested_at DESC);
CREATE INDEX ON rides (requested_at DESC);
CREATE INDEX ON rides (search_expires_at) WHERE state = 'SEARCHING';

CREATE TABLE position_history (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  driver_id uuid NOT NULL REFERENCES drivers,
  ride_id uuid REFERENCES rides,
  point geography(Point, 4326) NOT NULL,
  accuracy_m int NOT NULL,
  recorded_at timestamptz NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  seq bigint NOT NULL,
  UNIQUE (driver_id, seq)
);
CREATE INDEX ON position_history (ride_id, recorded_at);

CREATE TABLE offers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ride_id uuid NOT NULL REFERENCES rides,
  driver_id uuid NOT NULL REFERENCES drivers,
  vehicle_id uuid NOT NULL REFERENCES vehicles,
  round int NOT NULL,
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'ACCEPTED', 'DECLINED', 'EXPIRED', 'CLOSED')),
  pickup_metres int NOT NULL,
  pickup_seconds int NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  responded_at timestamptz,
  decline_reason text,
  UNIQUE (ride_id, driver_id)
);
CREATE UNIQUE INDEX one_accepted_offer ON offers (ride_id) WHERE status = 'ACCEPTED';
CREATE INDEX ON offers (driver_id) WHERE status = 'PENDING';

CREATE TABLE ride_events (
  event_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ride_id uuid NOT NULL REFERENCES rides,
  seq int NOT NULL,
  type text NOT NULL,
  from_state text,
  to_state text,
  actor_id uuid REFERENCES users,
  actor_role text NOT NULL CHECK (actor_role IN ('RIDER', 'DRIVER', 'OPS', 'SYSTEM')),
  data jsonb NOT NULL DEFAULT '{}',
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (ride_id, seq)
);
CREATE TRIGGER ride_events_append_only BEFORE UPDATE OR DELETE ON ride_events FOR EACH ROW EXECUTE FUNCTION forbid_change();

CREATE TABLE ride_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ride_id uuid NOT NULL REFERENCES rides,
  author_id uuid NOT NULL REFERENCES users,
  body text NOT NULL CHECK (length(body) BETWEEN 1 AND 200),
  sent_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX ON ride_messages (ride_id, sent_at);

CREATE TABLE trip_shares (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ride_id uuid NOT NULL REFERENCES rides,
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz
);

CREATE TABLE ratings (
  ride_id uuid NOT NULL REFERENCES rides,
  author_id uuid NOT NULL REFERENCES users,
  subject_id uuid NOT NULL REFERENCES users,
  stars int NOT NULL CHECK (stars BETWEEN 1 AND 5),
  comment text CHECK (length(comment) <= 300),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (ride_id, author_id)
);
CREATE INDEX ON ratings (subject_id);
