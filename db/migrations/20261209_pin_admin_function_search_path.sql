-- Pin search_path on the five administrator-grant functions flagged by the Supabase security advisor
-- (lint 0011_function_search_path_mutable). Their bodies already schema-qualify every table (public.*) and only use
-- built-in functions (pg_catalog is always searched), so an empty search_path changes nothing about how they run —
-- it only stops a caller-controlled search_path from substituting objects. Bodies, grants and owners are untouched.
-- Idempotent: ALTER FUNCTION ... SET can run any number of times.
ALTER FUNCTION public.admin_grant_audit_immutable() SET search_path = '';
ALTER FUNCTION public.admin_grant_authorize(BIGINT, TEXT, TEXT, TEXT) SET search_path = '';
ALTER FUNCTION public.admin_grant_set_code(BIGINT, BIGINT, TEXT, TEXT) SET search_path = '';
ALTER FUNCTION public.admin_grant_verify(BIGINT, BIGINT, TEXT, TEXT) SET search_path = '';
ALTER FUNCTION public.admin_grant_cancel(BIGINT, TEXT) SET search_path = '';
