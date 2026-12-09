-- Tovara Guide: onboarding progress, guide analytics, admin-editable content and settings, and the optional
-- AI answers. Additive, idempotent and order-independent: safe to run twice, touches no existing rows.
-- Nothing here is readable through the Supabase API; the app's server role is the only reader/writer.

-- One row per account: where the person is in their guide, synced across devices and sessions.
CREATE TABLE IF NOT EXISTS public.onboarding_progress (
  user_id BIGINT PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  account_type TEXT NOT NULL CHECK (account_type IN ('customer', 'pro', 'business')),
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'active', 'paused', 'skipped', 'completed')),
  current_step TEXT NOT NULL DEFAULT '' CHECK (char_length(current_step) <= 40),
  completed_steps TEXT[] NOT NULL DEFAULT '{}',
  dismissed_steps TEXT[] NOT NULL DEFAULT '{}',
  checklist_hidden BOOLEAN NOT NULL DEFAULT FALSE,
  preferences JSONB NOT NULL DEFAULT '{}'::jsonb,
  replay_count INTEGER NOT NULL DEFAULT 0 CHECK (replay_count >= 0),
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
ALTER TABLE public.onboarding_progress ENABLE ROW LEVEL SECURITY;

-- Guide events for completion and drop-off reporting. No free text, no page content.
CREATE TABLE IF NOT EXISTS public.guide_events (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT REFERENCES public.users(id) ON DELETE SET NULL,
  account_type TEXT NOT NULL CHECK (account_type IN ('customer', 'pro', 'business')),
  event TEXT NOT NULL CHECK (event IN ('welcome_shown', 'started', 'step_viewed', 'step_done', 'skipped', 'paused', 'resumed', 'replayed', 'completed', 'dismissed', 'question')),
  step TEXT NOT NULL DEFAULT '' CHECK (char_length(step) <= 40),
  device TEXT NOT NULL DEFAULT '' CHECK (device IN ('', 'mobile', 'desktop')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_guide_events_created ON public.guide_events (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_guide_events_type_step ON public.guide_events (account_type, event, step);
ALTER TABLE public.guide_events ENABLE ROW LEVEL SECURITY;

-- Admin edits to step titles and text. Step order, links and completion rules stay in code.
CREATE TABLE IF NOT EXISTS public.guide_content (
  account_type TEXT NOT NULL CHECK (account_type IN ('customer', 'pro', 'business')),
  step TEXT NOT NULL CHECK (char_length(step) <= 40),
  title TEXT NOT NULL DEFAULT '' CHECK (char_length(title) <= 80),
  body TEXT NOT NULL DEFAULT '' CHECK (char_length(body) <= 600),
  hidden BOOLEAN NOT NULL DEFAULT FALSE,
  updated_by BIGINT REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (account_type, step)
);
ALTER TABLE public.guide_content ENABLE ROW LEVEL SECURITY;

-- Admin switches. Environment variables stay the hard ceiling (AI also needs GUIDE_AI_ENABLED=1 and a key).
CREATE TABLE IF NOT EXISTS public.guide_settings (
  key TEXT PRIMARY KEY CHECK (key IN ('guide_enabled', 'ai_enabled')),
  value BOOLEAN NOT NULL,
  updated_by BIGINT REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
INSERT INTO public.guide_settings (key, value) VALUES ('guide_enabled', TRUE), ('ai_enabled', FALSE) ON CONFLICT (key) DO NOTHING;
ALTER TABLE public.guide_settings ENABLE ROW LEVEL SECURITY;

-- Questions people ask the guide, after emails, phone numbers and links are removed. Used for the
-- "common questions" report; kept 90 days by the app.
CREATE TABLE IF NOT EXISTS public.guide_questions (
  id BIGSERIAL PRIMARY KEY,
  account_type TEXT NOT NULL CHECK (account_type IN ('customer', 'pro', 'business')),
  intent TEXT NOT NULL DEFAULT '' CHECK (char_length(intent) <= 40),
  question TEXT NOT NULL CHECK (char_length(question) <= 300),
  answered_by TEXT NOT NULL CHECK (answered_by IN ('faq', 'ai', 'fallback')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_guide_questions_created ON public.guide_questions (created_at DESC);
ALTER TABLE public.guide_questions ENABLE ROW LEVEL SECURITY;

-- Shared AI usage log: create if missing (order-independent), then allow the guide's feature name.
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
ALTER TABLE public.ai_usage DROP CONSTRAINT IF EXISTS ai_usage_feature_check;
ALTER TABLE public.ai_usage ADD CONSTRAINT ai_usage_feature_check CHECK (feature IN ('profile_builder', 'portfolio_organizer', 'beauty_match', 'business_assistant', 'guide_assistant'));
ALTER TABLE public.ai_usage ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['onboarding_progress', 'guide_events', 'guide_content', 'guide_settings', 'guide_questions', 'ai_usage'] LOOP
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon', t); END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN EXECUTE format('REVOKE ALL ON TABLE public.%I FROM authenticated', t); END IF;
  END LOOP;
END $$;
