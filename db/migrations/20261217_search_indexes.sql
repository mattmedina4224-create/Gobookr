-- Customer search upgrade (Dec 2026). Index-only, forward-safe, idempotent. Search works without these;
-- they keep it fast as listings grow.
--
-- 1. Radius search narrows professionals by state and city first (businesses already have this index).
--    Measured on production Dec 17: Denver browse read all 16.9k professional rows (~21 ms); with this index it
--    reads only Colorado rows.
CREATE INDEX IF NOT EXISTS idx_pro_profiles_state_city ON pro_profiles (UPPER(state), LOWER(city));

-- 2. Name suggestions while typing ("stead" -> Steadyhand Barber) match inside names with ILIKE '%word%', which a
--    b-tree cannot answer: on production that read all 73.7k business rows (~300 ms). The code already limits
--    those matches to the customer's state; trigram indexes make them a few milliseconds everywhere.
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE INDEX IF NOT EXISTS idx_shops_name_trgm ON shops USING gin (name gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_pro_profiles_business_name_trgm ON pro_profiles USING gin (business_name gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_pro_profiles_workplace_trgm ON pro_profiles USING gin (workplace_name gin_trgm_ops);
