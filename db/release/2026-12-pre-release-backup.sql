-- Pre-release snapshot for the December 2026 release (admin console + My Business 2.0 + AI Profile Builder).
-- Run in production immediately BEFORE the four migrations, after confirming today's Supabase daily backup exists.
-- Copies every public table (except short-lived sessions and reset tokens) into a private schema inside the same
-- database: no data leaves Supabase, no egress, about the current database size (~86 MB) of extra storage.
-- Safe to re-run: it refuses if the snapshot already exists. Drop it 14 days after a stable release:
--   DROP SCHEMA release_backup_20261207 CASCADE;
DO $$
DECLARE t text; n bigint;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'release_backup_20261207') THEN
    RAISE EXCEPTION 'Snapshot release_backup_20261207 already exists; not overwriting it.';
  END IF;
  CREATE SCHEMA release_backup_20261207;
  REVOKE ALL ON SCHEMA release_backup_20261207 FROM PUBLIC;
  CREATE TABLE release_backup_20261207._manifest (table_name text PRIMARY KEY, row_count bigint NOT NULL, copied_at timestamptz NOT NULL DEFAULT now());
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename NOT IN ('sessions', 'password_reset_tokens', 'password_reset_requests') ORDER BY 1 LOOP
    EXECUTE format('CREATE TABLE release_backup_20261207.%I AS TABLE public.%I', t, t);
    EXECUTE format('SELECT count(*) FROM release_backup_20261207.%I', t) INTO n;
    INSERT INTO release_backup_20261207._manifest (table_name, row_count) VALUES (t, n);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN REVOKE ALL ON SCHEMA release_backup_20261207 FROM anon; END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN REVOKE ALL ON SCHEMA release_backup_20261207 FROM authenticated; END IF;
END $$;
-- Verify: every copy matches the live row count at the time of the snapshot.
SELECT m.table_name, m.row_count FROM release_backup_20261207._manifest m ORDER BY 1;
