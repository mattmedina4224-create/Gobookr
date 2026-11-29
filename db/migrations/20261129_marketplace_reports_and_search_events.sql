-- Marketplace trust and measurement (additive, idempotent).
-- listing_reports: visitors flag inaccurate or inappropriate professional/business listings for admin review.
-- search_events: one row per search, with no visitor identity (no user id, IP, user agent or free-text query).
-- Rollback: DROP TABLE IF EXISTS public.listing_reports; DROP TABLE IF EXISTS public.search_events;

CREATE TABLE IF NOT EXISTS public.listing_reports (
  id BIGSERIAL PRIMARY KEY,
  listing_type TEXT NOT NULL CHECK (listing_type IN ('pro', 'shop')),
  listing_id BIGINT NOT NULL,
  reason TEXT NOT NULL CHECK (reason IN ('wrong_info', 'closed', 'booking_link', 'not_their_work', 'duplicate', 'inappropriate', 'impersonation', 'other')),
  details TEXT NOT NULL DEFAULT '' CHECK (char_length(details) <= 1000),
  reporter_user_id BIGINT REFERENCES public.users(id) ON DELETE SET NULL,
  reporter_email TEXT NOT NULL DEFAULT '' CHECK (char_length(reporter_email) <= 200),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved', 'dismissed')),
  admin_note TEXT NOT NULL DEFAULT '' CHECK (char_length(admin_note) <= 1000),
  reviewed_by BIGINT REFERENCES public.users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_listing_reports_status_created ON public.listing_reports (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_listing_reports_listing ON public.listing_reports (listing_type, listing_id);

CREATE TABLE IF NOT EXISTS public.search_events (
  id BIGSERIAL PRIMARY KEY,
  category TEXT NOT NULL DEFAULT '' CHECK (char_length(category) <= 40),
  place TEXT NOT NULL DEFAULT '' CHECK (char_length(place) <= 100),
  has_query BOOLEAN NOT NULL DEFAULT FALSE,
  result_count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_search_events_created ON public.search_events (created_at DESC);

ALTER TABLE public.listing_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.search_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.listing_reports FROM PUBLIC;
REVOKE ALL ON TABLE public.search_events FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON TABLE public.listing_reports FROM anon; REVOKE ALL ON TABLE public.search_events FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON TABLE public.listing_reports FROM authenticated; REVOKE ALL ON TABLE public.search_events FROM authenticated;
  END IF;
END $$;
