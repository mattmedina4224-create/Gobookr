-- Administrator two-step sign-in (TOTP authenticator + single-use recovery codes). Additive and idempotent.
-- Nothing here changes who is an administrator; enforcement is switched on separately (ADMIN_MFA_REQUIRED=1).

-- The authenticator secret is stored encrypted (AES-256-GCM, key in the app's ADMIN_MFA_KEY), never in plain text.
CREATE TABLE IF NOT EXISTS public.admin_mfa (
  user_id BIGINT PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  secret_enc TEXT NOT NULL CHECK (char_length(secret_enc) BETWEEN 20 AND 400),
  enrolled_at TIMESTAMPTZ,              -- NULL while setup is pending (secret shown, first code not yet confirmed)
  last_used_step BIGINT,                -- last accepted 30-second step: a code can be used only once
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Recovery codes are stored only as keyed hashes; each works once.
CREATE TABLE IF NOT EXISTS public.admin_mfa_recovery_codes (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES public.admin_mfa(user_id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL CHECK (char_length(code_hash) = 64),
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (user_id, code_hash)
);

-- Append-only record of enrollment, verification, failures, recovery-code use, resets and session revocation.
CREATE TABLE IF NOT EXISTS public.admin_mfa_audit (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL,
  event TEXT NOT NULL CHECK (event IN ('enrollment_started', 'enrolled', 'verified', 'code_rejected', 'recovery_used',
    'recovery_rejected', 'recovery_regenerated', 'reset', 'sessions_revoked', 'locked')),
  detail JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_admin_mfa_audit_user_created ON public.admin_mfa_audit (user_id, created_at DESC);

CREATE OR REPLACE FUNCTION public.admin_mfa_audit_immutable() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN RAISE EXCEPTION 'admin_mfa_audit is append-only'; END $$;
DROP TRIGGER IF EXISTS admin_mfa_audit_no_change ON public.admin_mfa_audit;
CREATE TRIGGER admin_mfa_audit_no_change BEFORE UPDATE OR DELETE ON public.admin_mfa_audit FOR EACH ROW EXECUTE FUNCTION public.admin_mfa_audit_immutable();

-- When this sign-in session last passed the second step (NULL = never). Admin pages require a recent value.
ALTER TABLE public.sessions ADD COLUMN IF NOT EXISTS mfa_verified_at TIMESTAMPTZ;

ALTER TABLE public.admin_mfa ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_mfa_recovery_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_mfa_audit ENABLE ROW LEVEL SECURITY;
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['admin_mfa', 'admin_mfa_recovery_codes', 'admin_mfa_audit'] LOOP
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon', t); END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN EXECUTE format('REVOKE ALL ON TABLE public.%I FROM authenticated', t); END IF;
  END LOOP;
END $$;
