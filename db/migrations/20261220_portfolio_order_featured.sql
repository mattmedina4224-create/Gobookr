-- Premium profiles (Dec 2026): professionals choose the order of their portfolio and one featured photo.
-- Additive and idempotent. Existing photos keep their current order (newest first) until a professional reorders.
ALTER TABLE portfolio_items ADD COLUMN IF NOT EXISTS sort_order INTEGER;
ALTER TABLE portfolio_items ADD COLUMN IF NOT EXISTS is_featured BOOLEAN NOT NULL DEFAULT FALSE;
CREATE INDEX IF NOT EXISTS idx_portfolio_items_pro_order ON portfolio_items (pro_id, sort_order, id DESC);
-- At most one featured photo per professional.
CREATE UNIQUE INDEX IF NOT EXISTS idx_portfolio_items_one_featured ON portfolio_items (pro_id) WHERE is_featured;
