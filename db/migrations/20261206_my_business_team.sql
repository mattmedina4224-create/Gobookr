-- My Business 2.0, Phase 1: team titles and invitations to existing Tovara professionals.
-- Additive only. No existing row changes meaning; no data is rewritten.

-- The title a business shows for a member on its own page (e.g. "Senior stylist"). It belongs to the
-- membership, not to the professional's profile, and is removed with the membership.
ALTER TABLE public.shop_team_members ADD COLUMN IF NOT EXISTS title text NOT NULL DEFAULT '';
ALTER TABLE public.shop_team_members DROP CONSTRAINT IF EXISTS shop_team_members_title_len;
ALTER TABLE public.shop_team_members ADD CONSTRAINT shop_team_members_title_len CHECK (char_length(title) <= 40);

-- When an owner invites an existing professional by profile (not by typing an email), we remember which
-- profile was invited so the owner sees a name, never that professional's private account email.
ALTER TABLE public.shop_team_members ADD COLUMN IF NOT EXISTS invited_pro_id bigint REFERENCES public.pro_profiles(id) ON DELETE SET NULL;

-- "Professionals listed at your business": imported profiles that name this business as their workplace.
CREATE INDEX IF NOT EXISTS idx_pro_profiles_workplace_lower ON public.pro_profiles (lower(workplace_name), lower(city));
