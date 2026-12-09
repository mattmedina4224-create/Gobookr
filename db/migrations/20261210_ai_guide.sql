-- Tovara AI Guide: onboarding walkthroughs, setup checklists and the help assistant.
-- Additive, forward-safe and idempotent (every statement can run twice). Touches no existing table except
-- widening the ai_usage feature list so guide answers are tracked with the other AI features.
-- Nothing here is public: RLS on, no grants to anon/authenticated; the app's server role is the only reader/writer.

-- One row per account: which walkthrough they get and how far they are. Stored server-side so progress follows
-- the account across devices and sessions.
CREATE TABLE IF NOT EXISTS public.ai_guide_progress (
  user_id BIGINT PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  audience TEXT NOT NULL CHECK (audience IN ('customer', 'professional', 'business')),
  audience_source TEXT NOT NULL DEFAULT 'derived' CHECK (audience_source IN ('derived', 'chosen')),
  status TEXT NOT NULL DEFAULT 'not_started' CHECK (status IN ('not_started', 'active', 'paused', 'skipped', 'completed')),
  current_step TEXT NOT NULL DEFAULT '' CHECK (char_length(current_step) <= 60),
  completed_steps TEXT[] NOT NULL DEFAULT '{}',
  dismissed TEXT[] NOT NULL DEFAULT '{}',
  preferences JSONB NOT NULL DEFAULT '{}'::jsonb,
  tour_version INTEGER NOT NULL DEFAULT 1,
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_ai_guide_progress_audience_status ON public.ai_guide_progress (audience, status);

-- Funnel events for completion and abandonment reporting. Codes only: no free text, no page content.
CREATE TABLE IF NOT EXISTS public.ai_guide_events (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT REFERENCES public.users(id) ON DELETE SET NULL,
  audience TEXT NOT NULL CHECK (audience IN ('customer', 'professional', 'business')),
  event TEXT NOT NULL CHECK (event IN ('start', 'step_view', 'step_done', 'skip', 'pause', 'resume', 'replay', 'complete', 'dismiss', 'ask', 'helpful', 'not_helpful')),
  step_key TEXT NOT NULL DEFAULT '' CHECK (char_length(step_key) <= 60),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_ai_guide_events_created ON public.ai_guide_events (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_guide_events_user_event ON public.ai_guide_events (user_id, event, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_guide_events_event_step ON public.ai_guide_events (event, audience, step_key);

-- Questions people ask, for the admin "common questions" view. Deliberately NOT linked to an account, and the text
-- is redacted (emails, phone numbers, links and long numbers removed) and capped before it is stored.
CREATE TABLE IF NOT EXISTS public.ai_guide_questions (
  id BIGSERIAL PRIMARY KEY,
  audience TEXT NOT NULL CHECK (audience IN ('customer', 'professional', 'business')),
  intent TEXT NOT NULL DEFAULT '' CHECK (char_length(intent) <= 60),
  source TEXT NOT NULL CHECK (source IN ('faq', 'ai', 'cache', 'fallback', 'blocked')),
  question_redacted TEXT NOT NULL DEFAULT '' CHECK (char_length(question_redacted) <= 200),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_ai_guide_questions_created ON public.ai_guide_questions (created_at DESC);

-- Administrator edits to walkthrough wording. The built-in text is used for any step without a row here.
CREATE TABLE IF NOT EXISTS public.ai_guide_content (
  audience TEXT NOT NULL CHECK (audience IN ('customer', 'professional', 'business')),
  step_key TEXT NOT NULL CHECK (char_length(step_key) <= 60),
  title TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 80),
  body TEXT NOT NULL CHECK (char_length(body) BETWEEN 1 AND 400),
  updated_by BIGINT REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (audience, step_key)
);

-- Admin switches for the guide. Missing keys mean "off".
CREATE TABLE IF NOT EXISTS public.ai_guide_settings (
  key TEXT PRIMARY KEY CHECK (key IN ('guide_enabled', 'ai_answers_enabled')),
  value BOOLEAN NOT NULL DEFAULT FALSE,
  updated_by BIGINT REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Short-lived cache of AI answers to general questions, keyed by a hash of audience + normalized question +
-- the account's remaining setup steps. Holds no names, emails or listing content.
CREATE TABLE IF NOT EXISTS public.ai_guide_answer_cache (
  cache_key TEXT PRIMARY KEY CHECK (char_length(cache_key) = 64),
  answer_json JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ai_guide_answer_cache_expires ON public.ai_guide_answer_cache (expires_at);

-- ai_usage normally exists already (20261208). Create it if not, then allow the guide's feature name alongside
-- every feature name used so far, so this migration is order-independent with the AI Profile Builder (20261203).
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
ALTER TABLE public.ai_usage ADD CONSTRAINT ai_usage_feature_check CHECK (feature IN ('profile_builder', 'portfolio_organizer', 'beauty_match', 'business_assistant', 'ai_guide'));
ALTER TABLE public.ai_usage ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['ai_guide_progress', 'ai_guide_events', 'ai_guide_questions', 'ai_guide_content', 'ai_guide_settings', 'ai_guide_answer_cache'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon', t); END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN EXECUTE format('REVOKE ALL ON TABLE public.%I FROM authenticated', t); END IF;
  END LOOP;
END $$;
