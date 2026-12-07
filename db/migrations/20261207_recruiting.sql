-- My Business 2.0, Phase 2: Recruiting Center, applications, application messages and professional resumes.
-- New tables only. Server-side access only (RLS on, no policies): every read and write goes through the
-- app, which checks shop ownership or applicant identity first.

CREATE TABLE IF NOT EXISTS public.shop_job_posts (
  id bigserial PRIMARY KEY,
  shop_id bigint NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (char_length(title) BETWEEN 3 AND 100),
  specialties text[] NOT NULL DEFAULT '{}',
  employment_type text NOT NULL CHECK (employment_type IN ('commission', 'booth_rental', 'hourly', 'salary', 'hourly_plus_commission', 'independent_contractor', 'apprenticeship', 'other')),
  compensation text NOT NULL DEFAULT '' CHECK (char_length(compensation) <= 200),
  location text NOT NULL DEFAULT '' CHECK (char_length(location) <= 160),
  schedule text NOT NULL DEFAULT '' CHECK (char_length(schedule) <= 200),
  qualifications text NOT NULL DEFAULT '' CHECK (char_length(qualifications) <= 2000),
  description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 4000),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('draft', 'open', 'closed')),
  created_by bigint REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz
);
CREATE INDEX IF NOT EXISTS idx_job_posts_shop ON public.shop_job_posts (shop_id, status);
CREATE INDEX IF NOT EXISTS idx_job_posts_open ON public.shop_job_posts (status, created_at DESC) WHERE status = 'open';

-- A professional's optional resume: their verified Tovara profile plus what they choose to add.
CREATE TABLE IF NOT EXISTS public.pro_resumes (
  pro_id bigint PRIMARY KEY REFERENCES public.pro_profiles(id) ON DELETE CASCADE,
  headline text NOT NULL DEFAULT '' CHECK (char_length(headline) <= 120),
  summary text NOT NULL DEFAULT '' CHECK (char_length(summary) <= 1500),
  experience jsonb NOT NULL DEFAULT '[]',
  education text NOT NULL DEFAULT '' CHECK (char_length(education) <= 1000),
  certifications text NOT NULL DEFAULT '' CHECK (char_length(certifications) <= 1000),
  skills text NOT NULL DEFAULT '' CHECK (char_length(skills) <= 600),
  share_token_hash text UNIQUE,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.job_applications (
  id bigserial PRIMARY KEY,
  post_id bigint NOT NULL REFERENCES public.shop_job_posts(id) ON DELETE CASCADE,
  shop_id bigint NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  pro_id bigint NOT NULL REFERENCES public.pro_profiles(id) ON DELETE CASCADE,
  applicant_user_id bigint NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'reviewing', 'interviewing', 'offered', 'closed')),
  withdrawn_at timestamptz,
  cover_note text NOT NULL DEFAULT '' CHECK (char_length(cover_note) <= 2000),
  resume_snapshot jsonb NOT NULL DEFAULT '{}',
  owner_unread boolean NOT NULL DEFAULT true,
  applicant_unread boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (post_id, pro_id)
);
CREATE INDEX IF NOT EXISTS idx_job_applications_shop ON public.job_applications (shop_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_job_applications_applicant ON public.job_applications (applicant_user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.application_messages (
  id bigserial PRIMARY KEY,
  application_id bigint NOT NULL REFERENCES public.job_applications(id) ON DELETE CASCADE,
  sender_user_id bigint REFERENCES public.users(id) ON DELETE SET NULL,
  sender_role text NOT NULL CHECK (sender_role IN ('shop', 'applicant')),
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 4000),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_application_messages_app ON public.application_messages (application_id, created_at);
CREATE INDEX IF NOT EXISTS idx_application_messages_sender ON public.application_messages (sender_user_id, created_at DESC);

ALTER TABLE public.shop_job_posts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pro_resumes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.job_applications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.application_messages ENABLE ROW LEVEL SECURITY;

-- No direct API access: the app's server role is the only reader/writer.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['shop_job_posts', 'pro_resumes', 'job_applications', 'application_messages'] LOOP
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon', t); END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN EXECUTE format('REVOKE ALL ON TABLE public.%I FROM authenticated', t); END IF;
  END LOOP;
END $$;
