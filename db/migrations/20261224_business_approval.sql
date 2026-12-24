-- Admin approval for businesses created at sign-up (Dec 2026).
-- Forward-safe: defaulted columns only. Every existing row becomes 'approved', so no public page changes.
-- Imported listings never use this: they arrive approved and change hands through shop_claims.
-- Nothing here touches subscriptions, prices or Stripe.
--
-- APPLY THIS BEFORE DEPLOYING THE CODE. Until the columns exist, the code shows existing pages as before and refuses
-- new business sign-ups instead of publishing them unreviewed.
--
-- Rollback (deploy the previous code first; pending pages would otherwise become public):
--   DROP INDEX IF EXISTS idx_shops_approval_waiting;
--   ALTER TABLE shops DROP COLUMN IF EXISTS approval_status, DROP COLUMN IF EXISTS approval_evidence,
--     DROP COLUMN IF EXISTS approval_requested_at, DROP COLUMN IF EXISTS approval_reviewed_at,
--     DROP COLUMN IF EXISTS approval_reviewed_by, DROP COLUMN IF EXISTS approval_note;

ALTER TABLE shops ADD COLUMN IF NOT EXISTS approval_status TEXT NOT NULL DEFAULT 'approved' CHECK (approval_status IN ('pending', 'approved', 'rejected'));
ALTER TABLE shops ADD COLUMN IF NOT EXISTS approval_evidence TEXT;            -- how the owner says we can verify them
ALTER TABLE shops ADD COLUMN IF NOT EXISTS approval_requested_at TIMESTAMPTZ;
ALTER TABLE shops ADD COLUMN IF NOT EXISTS approval_reviewed_at TIMESTAMPTZ;
ALTER TABLE shops ADD COLUMN IF NOT EXISTS approval_reviewed_by BIGINT REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE shops ADD COLUMN IF NOT EXISTS approval_note TEXT;                -- reason shown to the owner when not approved

CREATE INDEX IF NOT EXISTS idx_shops_approval_waiting ON shops (approval_requested_at) WHERE approval_status <> 'approved';

-- Business sign-up was repaired on Dec 24, 2026. Anything created through it before this release still needs review.
UPDATE shops s SET approval_status = 'pending', approval_requested_at = s.created_at
WHERE s.owner_user_id IS NOT NULL AND COALESCE(s.source_name, '') = '' AND s.created_at >= '2026-12-24'
  AND s.approval_status = 'approved' AND s.approval_reviewed_at IS NULL
  AND NOT EXISTS (SELECT 1 FROM shop_claims c WHERE c.shop_id = s.id AND c.status = 'approved');
