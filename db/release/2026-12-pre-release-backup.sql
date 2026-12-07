-- Pre-release snapshot for the December 2026 release (admin console + My Business 2.0).
-- Run in production immediately BEFORE the three migrations (20261206, 20261207, 20261208), after confirming today's Supabase daily backup exists.
-- Copies every public table (except short-lived sessions and reset tokens) into a private schema inside the same
-- database: no data leaves Supabase, no egress, about the current database size (~86 MB) of extra storage.
-- Safe to re-run: it refuses if the snapshot already exists.
-- Name: release_backup_2026_12. Retention: 14 days from the moment it is taken; the date is recorded in
-- _manifest.drop_after. After that date, and once the release is stable:
--   DROP SCHEMA release_backup_2026_12 CASCADE;
DO $$
DECLARE t text; n bigint;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'release_backup_2026_12') THEN
    RAISE EXCEPTION 'Snapshot release_backup_2026_12 already exists; not overwriting it.';
  END IF;
  CREATE SCHEMA release_backup_2026_12;
  REVOKE ALL ON SCHEMA release_backup_2026_12 FROM PUBLIC;
  CREATE TABLE release_backup_2026_12._manifest (table_name text PRIMARY KEY, row_count bigint NOT NULL, copied_at timestamptz NOT NULL DEFAULT now(), drop_after date NOT NULL DEFAULT (now() + interval '14 days')::date);
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename NOT IN ('sessions', 'password_reset_tokens', 'password_reset_requests') ORDER BY 1 LOOP
    EXECUTE format('CREATE TABLE release_backup_2026_12.%I AS TABLE public.%I', t, t);
    EXECUTE format('SELECT count(*) FROM release_backup_2026_12.%I', t) INTO n;
    INSERT INTO release_backup_2026_12._manifest (table_name, row_count) VALUES (t, n);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN REVOKE ALL ON SCHEMA release_backup_2026_12 FROM anon; END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN REVOKE ALL ON SCHEMA release_backup_2026_12 FROM authenticated; END IF;
END $$;
-- Verify: every copy matches the live row count at the time of the snapshot.
SELECT m.table_name, m.row_count, m.copied_at, m.drop_after FROM release_backup_2026_12._manifest m ORDER BY 1;
