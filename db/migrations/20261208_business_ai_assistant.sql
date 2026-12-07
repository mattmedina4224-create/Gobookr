-- My Business 2.0, Phase 4: AI Business Assistant. Additive and order-independent with the AI Profile Builder
-- migration (20261203): creates ai_usage if it isn't there yet, then allows the new feature name.

CREATE TABLE IF NOT EXISTS public.ai_usage (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT REFERENCES public.users(id) ON DELETE SET NULL,
  pro_id BIGINT,
  feature TEXT NOT NULL,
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
CREATE INDEX IF NOT EXISTS idx_ai_usage_feature_detail ON public.ai_usage (feature, detail text_pattern_ops, created_at DESC);
ALTER TABLE public.ai_usage DROP CONSTRAINT IF EXISTS ai_usage_feature_check;
ALTER TABLE public.ai_usage ADD CONSTRAINT ai_usage_feature_check CHECK (feature IN ('profile_builder', 'portfolio_organizer', 'beauty_match', 'business_assistant'));
ALTER TABLE public.ai_usage ENABLE ROW LEVEL SECURITY;

-- Assistant output waiting for the owner. Nothing here is public, and nothing changes a page until applied.
CREATE TABLE IF NOT EXISTS public.business_ai_drafts (
  id BIGSERIAL PRIMARY KEY,
  shop_id BIGINT NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  user_id BIGINT REFERENCES public.users(id) ON DELETE SET NULL,
  kind TEXT NOT NULL CHECK (kind IN ('description', 'listing_tips', 'captions', 'analytics', 'discovery')),
  provider TEXT NOT NULL CHECK (provider IN ('live', 'demo')),
  input_topic TEXT NOT NULL DEFAULT '' CHECK (char_length(input_topic) <= 300),
  output_json JSONB NOT NULL,
  flagged TEXT NOT NULL DEFAULT '' CHECK (char_length(flagged) <= 300),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'applied', 'dismissed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  decided_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_business_ai_drafts_shop ON public.business_ai_drafts (shop_id, created_at DESC);
ALTER TABLE public.business_ai_drafts ENABLE ROW LEVEL SECURITY;

-- No direct API access: the app's server role is the only reader/writer.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['ai_usage', 'business_ai_drafts'] LOOP
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon', t); END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN EXECUTE format('REVOKE ALL ON TABLE public.%I FROM authenticated', t); END IF;
  END LOOP;
END $$;
