-- OPTIONAL schema rollback for the December 2026 release. NOT needed to roll back the code:
-- the previous production build (7c5975d) never reads these tables/columns, so a code rollback alone is safe
-- and keeps any data created after release. Run this only if the owner decides to remove the new features'
-- data entirely. It deletes job posts, applications, messages, resumes, AI drafts/usage logs and team titles.
-- Take a fresh copy first (see 2026-12-pre-release-backup.sql) if any of that data should be kept.
BEGIN;
DROP TABLE IF EXISTS public.application_messages;
DROP TABLE IF EXISTS public.job_applications;
DROP TABLE IF EXISTS public.pro_resumes;
DROP TABLE IF EXISTS public.shop_job_posts;
DROP TABLE IF EXISTS public.business_ai_drafts;
DROP TABLE IF EXISTS public.ai_profile_suggestions;
DROP TABLE IF EXISTS public.ai_usage;
ALTER TABLE public.shop_team_members DROP CONSTRAINT IF EXISTS shop_team_members_title_len;
ALTER TABLE public.shop_team_members DROP COLUMN IF EXISTS title;
ALTER TABLE public.shop_team_members DROP COLUMN IF EXISTS invited_pro_id;
DROP INDEX IF EXISTS public.idx_pro_profiles_workplace_lower;
ALTER TABLE public.services DROP CONSTRAINT IF EXISTS services_description_length;
ALTER TABLE public.services DROP COLUMN IF EXISTS description;
DROP INDEX IF EXISTS public.pro_specialties_pro_specialty_key;
COMMIT;
