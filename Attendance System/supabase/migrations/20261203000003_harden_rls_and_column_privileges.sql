-- Harden Row Level Security (RLS) Policies, Column Privileges, and Role Escalation Protections
-- Addresses Findings 1 & 2 from the API Endpoint Security Audit:
--   1. Prevents teachers from updating their own role/privileges in public.users
--   2. Prevents teachers from reading password_hash or device_key via PostgREST
--   3. Scopes fingerprint_templates, fingerprint_enrollments, and fingerprint_scan_events
--      to students in the teacher's assigned sections

BEGIN;

-- 1. Restrict blanket table privileges granted in 20261203000002_fix_rls_policies.sql
REVOKE INSERT, UPDATE, DELETE ON public.devices FROM authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.sections FROM authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.grade_subjects FROM authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.section_subjects FROM authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.attendance_schedules FROM authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.teacher_sections FROM authenticated;

-- 2. Protect sensitive columns on public.users and public.devices from direct PostgREST reads/writes.
--    Note: PostgreSQL requires revoking table-level SELECT/UPDATE first before granting safe columns,
--    because REVOKE SELECT (col) alone does not override a table-level GRANT SELECT ON ALL TABLES.
REVOKE SELECT, UPDATE ON public.users FROM authenticated, anon;
REVOKE SELECT, UPDATE ON public.devices FROM authenticated, anon;

DO $$
DECLARE
  safe_user_select_cols TEXT;
  safe_user_update_cols TEXT;
  safe_device_select_cols TEXT;
BEGIN
  SELECT string_agg(quote_ident(column_name), ', ')
  INTO safe_user_select_cols
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name = 'users'
    AND column_name NOT IN ('password_hash', 'password', 'otp_code', 'mfa_secret');

  IF safe_user_select_cols IS NOT NULL THEN
    EXECUTE format('GRANT SELECT (%s) ON public.users TO authenticated', safe_user_select_cols);
  END IF;

  SELECT string_agg(quote_ident(column_name), ', ')
  INTO safe_user_update_cols
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name = 'users'
    AND column_name IN ('full_name', 'updated_at');

  IF safe_user_update_cols IS NOT NULL THEN
    EXECUTE format('GRANT UPDATE (%s) ON public.users TO authenticated', safe_user_update_cols);
  END IF;

  SELECT string_agg(quote_ident(column_name), ', ')
  INTO safe_device_select_cols
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name = 'devices'
    AND column_name NOT IN ('device_key');

  IF safe_device_select_cols IS NOT NULL THEN
    EXECUTE format('GRANT SELECT (%s) ON public.devices TO authenticated', safe_device_select_cols);
  END IF;
END $$;

-- 3. Trigger defense-in-depth: prevent non-admin authenticated users from escalating role/status
CREATE OR REPLACE FUNCTION public.prevent_non_admin_user_escalation()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.role() = 'authenticated' AND NOT COALESCE(public.is_admin_staff(), FALSE) THEN
    IF NEW.role IS DISTINCT FROM OLD.role THEN
      RAISE EXCEPTION 'Forbidden: cannot modify user role';
    END IF;
    IF NEW.is_active IS DISTINCT FROM OLD.is_active THEN
      RAISE EXCEPTION 'Forbidden: cannot modify account active status';
    END IF;
    IF NEW.password_hash IS DISTINCT FROM OLD.password_hash THEN
      RAISE EXCEPTION 'Forbidden: cannot modify password hash directly';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_non_admin_user_escalation ON public.users;
CREATE TRIGGER trg_prevent_non_admin_user_escalation
  BEFORE UPDATE ON public.users
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_non_admin_user_escalation();

-- 4. Tighten users teacher policies (only own profile for SELECT/UPDATE, role must remain Teacher)
DROP POLICY IF EXISTS users_teacher_select ON public.users;
CREATE POLICY users_teacher_select ON public.users
  FOR SELECT TO authenticated
  USING (public.is_teacher_staff() AND id = public.current_staff_id());

DROP POLICY IF EXISTS users_teacher_update_self ON public.users;
CREATE POLICY users_teacher_update_self ON public.users
  FOR UPDATE TO authenticated
  USING (public.is_teacher_staff() AND id = public.current_staff_id())
  WITH CHECK (
    public.is_teacher_staff()
    AND id = public.current_staff_id()
    AND LOWER(COALESCE(role::text, '')) = 'teacher'
    AND COALESCE(is_active, TRUE) = TRUE
  );

-- 5. Remove broad teacher SELECT access on devices and scope fingerprint tables to assigned sections
DROP POLICY IF EXISTS devices_teacher_select ON public.devices;

DO $$
BEGIN
  IF to_regclass('public.fingerprint_templates') IS NOT NULL THEN
    DROP POLICY IF EXISTS fingerprint_templates_teacher_select ON public.fingerprint_templates;
    CREATE POLICY fingerprint_templates_teacher_select ON public.fingerprint_templates
      FOR SELECT TO authenticated
      USING (
        public.is_teacher_staff()
        AND student_id IN (
          SELECT s.id FROM public.students s
          WHERE s.section_id IN (
            SELECT ts.section_id FROM public.teacher_sections ts
            WHERE ts.user_id = public.current_staff_id() AND COALESCE(ts.is_active, TRUE) = TRUE
          )
        )
      );
  END IF;

  IF to_regclass('public.fingerprint_enrollments') IS NOT NULL THEN
    DROP POLICY IF EXISTS fingerprint_enrollments_teacher_select ON public.fingerprint_enrollments;
    CREATE POLICY fingerprint_enrollments_teacher_select ON public.fingerprint_enrollments
      FOR SELECT TO authenticated
      USING (
        public.is_teacher_staff()
        AND student_id IN (
          SELECT s.id FROM public.students s
          WHERE s.section_id IN (
            SELECT ts.section_id FROM public.teacher_sections ts
            WHERE ts.user_id = public.current_staff_id() AND COALESCE(ts.is_active, TRUE) = TRUE
          )
        )
      );
  END IF;

  IF to_regclass('public.fingerprint_scan_events') IS NOT NULL THEN
    DROP POLICY IF EXISTS fingerprint_scan_events_teacher_select ON public.fingerprint_scan_events;
    CREATE POLICY fingerprint_scan_events_teacher_select ON public.fingerprint_scan_events
      FOR SELECT TO authenticated
      USING (
        public.is_teacher_staff()
        AND student_id IN (
          SELECT s.id FROM public.students s
          WHERE s.section_id IN (
            SELECT ts.section_id FROM public.teacher_sections ts
            WHERE ts.user_id = public.current_staff_id() AND COALESCE(ts.is_active, TRUE) = TRUE
          )
        )
      );
  END IF;
END $$;

COMMIT;
