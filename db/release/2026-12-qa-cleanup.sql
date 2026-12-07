-- Remove the Dec 3, 2026 production QA records. RUN ONLY AFTER THE OWNER APPROVES.
-- Users 23, 24, 25, 26 (example.com test logins) and profiles 17062*, 17063, 17064, 17065.
-- *17062 ("Tovara QA Claim Test", source "Tovara QA") is the profile user 26 test-claimed; it was not in the
--  original list, so remove it from @pros below if the owner does not approve it.
-- Read-only audit (Dec 6): no Stripe customer or subscription ids, no bookings, clicks, favorites, follows,
-- reviews, reports, admin rights, shops, team memberships, email confirmations or password resets.
-- One transaction: every affected row is first copied to qa_cleanup_backup_2026_12, then deleted.
-- Restore, if ever needed: INSERT INTO public.<table> SELECT * FROM qa_cleanup_backup_2026_12.<table>;
-- (users first, then pro_profiles, then the rest). Keep the backup schema 30 days, then DROP SCHEMA ... CASCADE.
BEGIN;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'qa_cleanup_backup_2026_12') THEN
    RAISE EXCEPTION 'qa_cleanup_backup_2026_12 already exists; not overwriting it.';
  END IF;
  -- Refuse if anything looks real: a non-test email domain, a Stripe id, or activity we did not expect.
  IF EXISTS (SELECT 1 FROM users WHERE id IN (23, 24, 25, 26) AND split_part(email, '@', 2) <> 'example.com') THEN
    RAISE EXCEPTION 'A listed user is not an example.com test account.';
  END IF;
  IF EXISTS (SELECT 1 FROM subscriptions WHERE pro_id IN (17062, 17063, 17064, 17065) AND (coalesce(stripe_customer_id, '') <> '' OR coalesce(stripe_subscription_id, '') <> '')) THEN
    RAISE EXCEPTION 'A listed profile has Stripe billing; stop.';
  END IF;
  IF EXISTS (SELECT 1 FROM booking_clicks WHERE pro_id IN (17062, 17063, 17064, 17065) OR customer_user_id IN (23, 24, 25, 26))
     OR EXISTS (SELECT 1 FROM reviews WHERE pro_id IN (17062, 17063, 17064, 17065) OR customer_id IN (23, 24, 25, 26))
     OR EXISTS (SELECT 1 FROM customer_favorites WHERE pro_id IN (17062, 17063, 17064, 17065))
     OR EXISTS (SELECT 1 FROM shops WHERE owner_user_id IN (23, 24, 25, 26))
     OR EXISTS (SELECT 1 FROM shop_team_members WHERE pro_id IN (17062, 17063, 17064, 17065)) THEN
    RAISE EXCEPTION 'Unexpected activity on a listed record; stop and review.';
  END IF;
END $$;
CREATE SCHEMA qa_cleanup_backup_2026_12;
REVOKE ALL ON SCHEMA qa_cleanup_backup_2026_12 FROM PUBLIC;
CREATE TABLE qa_cleanup_backup_2026_12.users AS SELECT * FROM public.users WHERE id IN (23, 24, 25, 26);
CREATE TABLE qa_cleanup_backup_2026_12.pro_profiles AS SELECT * FROM public.pro_profiles WHERE id IN (17062, 17063, 17064, 17065);
CREATE TABLE qa_cleanup_backup_2026_12.subscriptions AS SELECT * FROM public.subscriptions WHERE pro_id IN (17062, 17063, 17064, 17065);
CREATE TABLE qa_cleanup_backup_2026_12.services AS SELECT * FROM public.services WHERE pro_id IN (17062, 17063, 17064, 17065);
CREATE TABLE qa_cleanup_backup_2026_12.portfolio_items AS SELECT * FROM public.portfolio_items WHERE pro_id IN (17062, 17063, 17064, 17065);
CREATE TABLE qa_cleanup_backup_2026_12.pro_categories AS SELECT * FROM public.pro_categories WHERE pro_id IN (17062, 17063, 17064, 17065);
CREATE TABLE qa_cleanup_backup_2026_12.pro_specialties AS SELECT * FROM public.pro_specialties WHERE pro_id IN (17062, 17063, 17064, 17065);
CREATE TABLE qa_cleanup_backup_2026_12.pro_events AS SELECT * FROM public.pro_events WHERE pro_id IN (17062, 17063, 17064, 17065);
CREATE TABLE qa_cleanup_backup_2026_12.profile_claims AS SELECT * FROM public.profile_claims WHERE pro_id IN (17062, 17063, 17064, 17065) OR claimant_user_id IN (23, 24, 25, 26);
-- Profiles first (their child rows cascade), then the accounts (sessions cascade: the test logins end).
DELETE FROM public.pro_profiles WHERE id IN (17062, 17063, 17064, 17065);
DELETE FROM public.users WHERE id IN (23, 24, 25, 26);
SELECT (SELECT count(*) FROM public.users WHERE id IN (23, 24, 25, 26)) AS users_left,
       (SELECT count(*) FROM public.pro_profiles WHERE id IN (17062, 17063, 17064, 17065)) AS profiles_left,
       (SELECT count(*) FROM qa_cleanup_backup_2026_12.users) AS users_backed_up,
       (SELECT count(*) FROM qa_cleanup_backup_2026_12.pro_profiles) AS profiles_backed_up;
COMMIT;
-- Afterwards (separately): remove the 3 test images in Storage (portfolio/17064, portfolio/17065,
-- profile-photos/17065; ~410 kB) from the Supabase dashboard.
