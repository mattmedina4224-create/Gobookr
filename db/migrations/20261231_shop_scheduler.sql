-- Shared appointment scheduler (Dec 2026 preview, Novo Barbers pilot).
-- Additive only: new tables plus two defaulted columns. Nothing existing is rewritten or deleted.
-- The feature stays off for every business unless its id is listed in SCHEDULER_PILOT_SHOP_IDS.
--
-- Rollback:
--   DROP TABLE IF EXISTS schedule_entries, schedule_member_services, schedule_breaks, schedule_hours, schedule_staff;
--   ALTER TABLE shops DROP COLUMN IF EXISTS timezone;
--   ALTER TABLE shop_team_members DROP COLUMN IF EXISTS schedule_role;

-- Exclusion constraints on (staff member, time range) need btree_gist. Supabase ships it.
CREATE EXTENSION IF NOT EXISTS btree_gist;

-- IANA time zone of the location ("America/Denver"). NULL = derive from the state.
ALTER TABLE shops ADD COLUMN IF NOT EXISTS timezone TEXT;

-- Calendar permissions for team members. Owners are shops.owner_user_id and always manage.
--   staff    sees their own schedule
--   manager  runs the whole shop calendar and staff hours (like the owner, without business settings)
ALTER TABLE shop_team_members ADD COLUMN IF NOT EXISTS schedule_role TEXT NOT NULL DEFAULT 'staff';
DO $$ BEGIN
  ALTER TABLE shop_team_members ADD CONSTRAINT shop_team_members_schedule_role CHECK (schedule_role IN ('staff', 'manager'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Per-member calendar settings. A member without a row is bookable with no hours (nothing to book).
CREATE TABLE IF NOT EXISTS schedule_staff (
  member_id BIGINT PRIMARY KEY REFERENCES shop_team_members(id) ON DELETE CASCADE,
  shop_id BIGINT NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  online_booking BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_schedule_staff_shop ON schedule_staff (shop_id);

-- Weekly working hours in the location's local time. weekday 0 = Sunday. Minutes from local midnight.
-- A weekday with no row is a day off.
CREATE TABLE IF NOT EXISTS schedule_hours (
  member_id BIGINT NOT NULL REFERENCES shop_team_members(id) ON DELETE CASCADE,
  shop_id BIGINT NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  weekday SMALLINT NOT NULL CHECK (weekday BETWEEN 0 AND 6),
  start_min SMALLINT NOT NULL CHECK (start_min BETWEEN 0 AND 1439),
  end_min SMALLINT NOT NULL CHECK (end_min BETWEEN 1 AND 1440),
  CHECK (end_min > start_min),
  PRIMARY KEY (member_id, weekday, start_min)
);
CREATE INDEX IF NOT EXISTS idx_schedule_hours_shop ON schedule_hours (shop_id);

-- Recurring breaks (lunch) inside working hours, same units.
CREATE TABLE IF NOT EXISTS schedule_breaks (
  member_id BIGINT NOT NULL REFERENCES shop_team_members(id) ON DELETE CASCADE,
  shop_id BIGINT NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  weekday SMALLINT NOT NULL CHECK (weekday BETWEEN 0 AND 6),
  start_min SMALLINT NOT NULL CHECK (start_min BETWEEN 0 AND 1439),
  end_min SMALLINT NOT NULL CHECK (end_min BETWEEN 1 AND 1440),
  label TEXT NOT NULL DEFAULT 'Break' CHECK (char_length(label) <= 40),
  CHECK (end_min > start_min),
  PRIMARY KEY (member_id, weekday, start_min)
);
CREATE INDEX IF NOT EXISTS idx_schedule_breaks_shop ON schedule_breaks (shop_id);

-- Which of the location's services each member performs.
CREATE TABLE IF NOT EXISTS schedule_member_services (
  member_id BIGINT NOT NULL REFERENCES shop_team_members(id) ON DELETE CASCADE,
  service_id BIGINT NOT NULL REFERENCES shop_services(id) ON DELETE CASCADE,
  shop_id BIGINT NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  PRIMARY KEY (member_id, service_id)
);
CREATE INDEX IF NOT EXISTS idx_schedule_member_services_shop ON schedule_member_services (shop_id);

-- Everything that occupies a member's time: customer appointments, walk-ins and blocked time.
-- One table so one constraint covers all of them: two live entries for the same member can never overlap,
-- whichever path (online, staff, walk-in, block) and however many requests arrive at once.
CREATE TABLE IF NOT EXISTS schedule_entries (
  id BIGSERIAL PRIMARY KEY,
  shop_id BIGINT NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  member_id BIGINT NOT NULL REFERENCES shop_team_members(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('appointment', 'walk_in', 'block')),
  status TEXT NOT NULL DEFAULT 'booked' CHECK (status IN ('booked', 'cancelled')),
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL,
  period TSTZRANGE GENERATED ALWAYS AS (tstzrange(starts_at, ends_at, '[)')) STORED,
  service_id BIGINT REFERENCES shop_services(id) ON DELETE SET NULL,
  service_name TEXT NOT NULL DEFAULT '' CHECK (char_length(service_name) <= 120),
  price_cents INTEGER,
  customer_name TEXT NOT NULL DEFAULT '' CHECK (char_length(customer_name) <= 80),
  customer_phone TEXT NOT NULL DEFAULT '' CHECK (char_length(customer_phone) <= 30),
  customer_email TEXT NOT NULL DEFAULT '' CHECK (char_length(customer_email) <= 254),
  customer_user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
  notes TEXT NOT NULL DEFAULT '' CHECK (char_length(notes) <= 500),
  block_reason TEXT NOT NULL DEFAULT '' CHECK (char_length(block_reason) <= 40),
  source TEXT NOT NULL DEFAULT 'staff' CHECK (source IN ('online', 'staff', 'walk_in')),
  -- Pilot: every entry is a test appointment until the business switches over from its current calendar.
  is_test BOOLEAN NOT NULL DEFAULT TRUE,
  created_by_user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_by_user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
  cancelled_at TIMESTAMPTZ,
  cancelled_by_user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
  version INTEGER NOT NULL DEFAULT 1,
  CHECK (ends_at > starts_at AND ends_at <= starts_at + INTERVAL '24 hours'),
  CONSTRAINT schedule_entries_no_overlap EXCLUDE USING gist (member_id WITH =, period WITH &&) WHERE (status = 'booked')
);
CREATE INDEX IF NOT EXISTS idx_schedule_entries_shop_time ON schedule_entries (shop_id, starts_at);

-- Server-side access only, like the other business tables.
ALTER TABLE schedule_staff ENABLE ROW LEVEL SECURITY;
ALTER TABLE schedule_hours ENABLE ROW LEVEL SECURITY;
ALTER TABLE schedule_breaks ENABLE ROW LEVEL SECURITY;
ALTER TABLE schedule_member_services ENABLE ROW LEVEL SECURITY;
ALTER TABLE schedule_entries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON schedule_staff, schedule_hours, schedule_breaks, schedule_member_services, schedule_entries FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON schedule_staff, schedule_hours, schedule_breaks, schedule_member_services, schedule_entries FROM anon, authenticated;
  END IF;
END $$;
