-- Tovara AI Profile Builder (additive, idempotent).
-- ai_usage: one row per AI request (or blocked attempt) for limits, monitoring and cost tracking.
-- ai_profile_suggestions: AI drafts waiting for the professional to edit and approve. Nothing here is public.
-- services.description: optional short description shown under a service on the public profile.
-- pro_specialties: existing table; a unique index lets approved specialties be added safely.
-- Rollback: DROP TABLE IF EXISTS public.ai_profile_suggestions; DROP TABLE IF EXISTS public.ai_usage;
--           ALTER TABLE public.services DROP COLUMN IF EXISTS description;
--           DROP INDEX IF EXISTS public.pro_specialties_pro_specialty_key;

CREATE TABLE IF NOT EXISTS public.ai_usage (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT REFERENCES public.users(id) ON DELETE SET NULL,
  pro_id BIGINT,
  feature TEXT NOT NULL CHECK (feature IN ('profile_builder', 'portfolio_organizer', 'beauty_match')),
  model TEXT NOT NULL DEFAULT '' CHECK (char_length(model) <= 80),
  status TEXT NOT NULL CHECK (status IN ('ok', 'error', 'timeout', 'blocked', 'invalid_output')),
  detail TEXT NOT NULL DEFAULT '' CHECK (char_length(detail) <= 300),
  input_tokens INTEGER NOT NULL DEFAULT 0 CHECK (input_tokens >= 0),
  output_tokens INTEGER NOT NULL DEFAULT 0 CHECK (output_tokens >= 0),
  cost_microusd BIGINT NOT NULL DEFAULT 0 CHECK (cost_microusd >= 0),
  latency_ms INTEGER NOT NULL DEFAULT 0 CHECK (latency_ms >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_ai_usage_user_feature_created ON public.ai_usage (user_id, feature, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_usage_created ON public.ai_usage (created_at DESC);

CREATE TABLE IF NOT EXISTS public.ai_profile_suggestions (
  id BIGSERIAL PRIMARY KEY,
  pro_id BIGINT NOT NULL REFERENCES public.pro_profiles(id) ON DELETE CASCADE,
  user_id BIGINT REFERENCES public.users(id) ON DELETE SET NULL,
  source_kind TEXT NOT NULL DEFAULT 'profile' CHECK (source_kind IN ('profile', 'website', 'pasted')),
  source_url TEXT NOT NULL DEFAULT '' CHECK (char_length(source_url) <= 500),
  payload_json TEXT NOT NULL CHECK (char_length(payload_json) <= 60000),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'applied', 'dismissed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  decided_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_ai_profile_suggestions_pro ON public.ai_profile_suggestions (pro_id, created_at DESC);

ALTER TABLE public.services ADD COLUMN IF NOT EXISTS description TEXT NOT NULL DEFAULT '';
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'services_description_length') THEN
    ALTER TABLE public.services ADD CONSTRAINT services_description_length CHECK (char_length(description) <= 300);
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS pro_specialties_pro_specialty_key ON public.pro_specialties (pro_id, lower(specialty));

ALTER TABLE public.ai_usage ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_profile_suggestions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.ai_usage FROM PUBLIC;
REVOKE ALL ON TABLE public.ai_profile_suggestions FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON TABLE public.ai_usage FROM anon; REVOKE ALL ON TABLE public.ai_profile_suggestions FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON TABLE public.ai_usage FROM authenticated; REVOKE ALL ON TABLE public.ai_profile_suggestions FROM authenticated;
  END IF;
END $$;
