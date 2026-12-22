-- Premium business pages (Dec 2026).
-- Forward-safe: one defaulted column and one new table. Nothing here touches billing, claims or existing rows' meaning.
--
-- 1. shop_team_members.show_on_page: owners can hide an accepted team member from the public page without removing
--    them from the team. Default TRUE, so every existing page renders exactly as before.
-- 2. customer_shop_favorites: customers can save businesses, like they save professionals (customer_favorites).
--
-- Rollback:
--   DROP TABLE IF EXISTS customer_shop_favorites;
--   ALTER TABLE shop_team_members DROP COLUMN IF EXISTS show_on_page;

ALTER TABLE shop_team_members ADD COLUMN IF NOT EXISTS show_on_page BOOLEAN NOT NULL DEFAULT TRUE;

CREATE TABLE IF NOT EXISTS customer_shop_favorites (
  customer_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  shop_id BIGINT NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (customer_id, shop_id)
);
CREATE INDEX IF NOT EXISTS idx_customer_shop_favorites_shop ON customer_shop_favorites (shop_id);

-- Server-side access only, like the other business-profile tables.
ALTER TABLE customer_shop_favorites ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON customer_shop_favorites FROM PUBLIC, anon, authenticated;
