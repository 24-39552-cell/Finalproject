-- Fix Row Level Security (RLS) Policies & Helper Functions for Admin and Teacher Access
-- Safe & Idempotent: preserves all existing data and enables authenticated Admin/Teacher
-- queries as well as Express service-role access.

BEGIN;

-- 1. Helper functions (SECURITY DEFINER so RLS policies can resolve BIGINT staff ID & role
--    from the Supabase Auth JWT email without recursive RLS evaluation on public.users)
CREATE OR REPLACE FUNCTION public.current_staff_id()
RETURNS BIGINT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT u.id
  FROM public.users u
  WHERE LOWER(u.email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
    AND COALESCE(u.is_active, TRUE) = TRUE
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.current_staff_role()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT CASE
    WHEN LOWER(COALESCE(u.role::text, '')) IN ('administrator', 'admin') THEN 'Administrator'
    WHEN LOWER(COALESCE(u.role::text, '')) = 'teacher' THEN 'Teacher'
    ELSE NULL
  END
  FROM public.users u
  WHERE LOWER(u.email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
    AND COALESCE(u.is_active, TRUE) = TRUE
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.is_admin_staff()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.current_staff_role() = 'Administrator';
$$;

CREATE OR REPLACE FUNCTION public.is_teacher_staff()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.current_staff_role() = 'Teacher';
$$;

-- 2. Grant schema, table, sequence, and function privileges to authenticated role
GRANT USAGE ON SCHEMA public TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO authenticated;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated;
GRANT EXECUTE ON FUNCTION public.current_staff_id() TO authenticated;
GRANT EXECUTE ON FUNCTION public.current_staff_role() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_admin_staff() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_teacher_staff() TO authenticated;

-- 3. Drop any stale/conflicting policies on active and archived tables and recreate clean ones
DO $$
DECLARE
  pol RECORD;
  tbl TEXT;
  target_tables TEXT[] := ARRAY[
    'users', 'sections', 'students', 'teacher_sections', 'attendance',
    'section_subjects', 'attendance_schedules', 'grade_subjects',
    'devices', 'activity_logs',
    'fingerprint_devices', 'fingerprint_templates', 'fingerprint_enrollments', 'fingerprint_scan_events',
    'archived_users', 'archived_sections', 'archived_students',
    'archived_teacher_sections', 'archived_attendance', 'archived_section_subjects'
  ];
BEGIN
  FOREACH tbl IN ARRAY target_tables LOOP
    IF to_regclass('public.' || tbl) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);
      FOR pol IN
        SELECT policyname
        FROM pg_policies
        WHERE schemaname = 'public' AND tablename = tbl
      LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', pol.policyname, tbl);
      END LOOP;
    END IF;
  END LOOP;
END $$;

-- 4. Administrator full-access policies across all active & archived tables
DO $$
DECLARE
  tbl TEXT;
  all_tables TEXT[] := ARRAY[
    'users', 'sections', 'students', 'teacher_sections', 'attendance',
    'section_subjects', 'attendance_schedules', 'grade_subjects',
    'devices', 'activity_logs',
    'fingerprint_devices', 'fingerprint_templates', 'fingerprint_enrollments', 'fingerprint_scan_events',
    'archived_users', 'archived_sections', 'archived_students',
    'archived_teacher_sections', 'archived_attendance', 'archived_section_subjects'
  ];
BEGIN
  FOREACH tbl IN ARRAY all_tables LOOP
    IF to_regclass('public.' || tbl) IS NOT NULL THEN
      EXECUTE format(
        'CREATE POLICY %I ON public.%I FOR ALL TO authenticated USING (public.is_admin_staff()) WITH CHECK (public.is_admin_staff())',
        tbl || '_admin_all', tbl
      );
    END IF;
  END LOOP;
END $$;

-- 5. Teacher policies (scoped to their assigned sections & records)
-- users: teachers can read own profile (and teacher names) and update own profile
CREATE POLICY users_teacher_select ON public.users
  FOR SELECT TO authenticated
  USING (public.is_teacher_staff() AND (id = public.current_staff_id() OR LOWER(COALESCE(role::text, '')) = 'teacher'));

CREATE POLICY users_teacher_update_self ON public.users
  FOR UPDATE TO authenticated
  USING (public.is_teacher_staff() AND id = public.current_staff_id())
  WITH CHECK (public.is_teacher_staff() AND id = public.current_staff_id());

-- sections, grade_subjects, section_subjects, attendance_schedules: teachers can read
CREATE POLICY sections_teacher_select ON public.sections
  FOR SELECT TO authenticated
  USING (public.is_teacher_staff());

CREATE POLICY grade_subjects_teacher_select ON public.grade_subjects
  FOR SELECT TO authenticated
  USING (public.is_teacher_staff());

CREATE POLICY section_subjects_teacher_select ON public.section_subjects
  FOR SELECT TO authenticated
  USING (public.is_teacher_staff());

CREATE POLICY attendance_schedules_teacher_select ON public.attendance_schedules
  FOR SELECT TO authenticated
  USING (public.is_teacher_staff());

-- teacher_sections: teachers can read their own assignments
CREATE POLICY teacher_sections_teacher_select ON public.teacher_sections
  FOR SELECT TO authenticated
  USING (public.is_teacher_staff() AND user_id = public.current_staff_id());

-- students: teachers can read, add, and update students in their assigned sections
CREATE POLICY students_teacher_select ON public.students
  FOR SELECT TO authenticated
  USING (
    public.is_teacher_staff()
    AND section_id IN (
      SELECT ts.section_id FROM public.teacher_sections ts
      WHERE ts.user_id = public.current_staff_id() AND COALESCE(ts.is_active, TRUE) = TRUE
    )
  );

CREATE POLICY students_teacher_insert ON public.students
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_teacher_staff()
    AND section_id IN (
      SELECT ts.section_id FROM public.teacher_sections ts
      WHERE ts.user_id = public.current_staff_id() AND COALESCE(ts.is_active, TRUE) = TRUE
    )
  );

CREATE POLICY students_teacher_update ON public.students
  FOR UPDATE TO authenticated
  USING (
    public.is_teacher_staff()
    AND section_id IN (
      SELECT ts.section_id FROM public.teacher_sections ts
      WHERE ts.user_id = public.current_staff_id() AND COALESCE(ts.is_active, TRUE) = TRUE
    )
  )
  WITH CHECK (
    public.is_teacher_staff()
    AND section_id IN (
      SELECT ts.section_id FROM public.teacher_sections ts
      WHERE ts.user_id = public.current_staff_id() AND COALESCE(ts.is_active, TRUE) = TRUE
    )
  );

-- attendance: teachers can read, insert, and update attendance for students in their assigned sections
CREATE POLICY attendance_teacher_select ON public.attendance
  FOR SELECT TO authenticated
  USING (
    public.is_teacher_staff()
    AND (
      assignment_id IN (
        SELECT ts.id FROM public.teacher_sections ts
        WHERE ts.user_id = public.current_staff_id() AND COALESCE(ts.is_active, TRUE) = TRUE
      )
      OR student_id IN (
        SELECT s.id FROM public.students s
        WHERE s.section_id IN (
          SELECT ts.section_id FROM public.teacher_sections ts
          WHERE ts.user_id = public.current_staff_id() AND COALESCE(ts.is_active, TRUE) = TRUE
        )
      )
    )
  );

CREATE POLICY attendance_teacher_insert ON public.attendance
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_teacher_staff()
    AND student_id IN (
      SELECT s.id FROM public.students s
      WHERE s.section_id IN (
        SELECT ts.section_id FROM public.teacher_sections ts
        WHERE ts.user_id = public.current_staff_id() AND COALESCE(ts.is_active, TRUE) = TRUE
      )
    )
  );

CREATE POLICY attendance_teacher_update ON public.attendance
  FOR UPDATE TO authenticated
  USING (
    public.is_teacher_staff()
    AND student_id IN (
      SELECT s.id FROM public.students s
      WHERE s.section_id IN (
        SELECT ts.section_id FROM public.teacher_sections ts
        WHERE ts.user_id = public.current_staff_id() AND COALESCE(ts.is_active, TRUE) = TRUE
      )
    )
  )
  WITH CHECK (
    public.is_teacher_staff()
    AND student_id IN (
      SELECT s.id FROM public.students s
      WHERE s.section_id IN (
        SELECT ts.section_id FROM public.teacher_sections ts
        WHERE ts.user_id = public.current_staff_id() AND COALESCE(ts.is_active, TRUE) = TRUE
      )
    )
  );

-- devices & fingerprint_* tables: teachers can read devices/templates/enrollments/events
DO $$
BEGIN
  IF to_regclass('public.devices') IS NOT NULL THEN
    CREATE POLICY devices_teacher_select ON public.devices
      FOR SELECT TO authenticated USING (public.is_teacher_staff());
  END IF;
  IF to_regclass('public.fingerprint_devices') IS NOT NULL THEN
    CREATE POLICY fingerprint_devices_teacher_select ON public.fingerprint_devices
      FOR SELECT TO authenticated USING (public.is_teacher_staff());
  END IF;
  IF to_regclass('public.fingerprint_templates') IS NOT NULL THEN
    CREATE POLICY fingerprint_templates_teacher_select ON public.fingerprint_templates
      FOR SELECT TO authenticated USING (public.is_teacher_staff());
  END IF;
  IF to_regclass('public.fingerprint_enrollments') IS NOT NULL THEN
    CREATE POLICY fingerprint_enrollments_teacher_select ON public.fingerprint_enrollments
      FOR SELECT TO authenticated USING (public.is_teacher_staff());
  END IF;
  IF to_regclass('public.fingerprint_scan_events') IS NOT NULL THEN
    CREATE POLICY fingerprint_scan_events_teacher_select ON public.fingerprint_scan_events
      FOR SELECT TO authenticated USING (public.is_teacher_staff());
  END IF;
END $$;

-- activity_logs: teachers can insert their own activity logs and read their own logs
CREATE POLICY activity_logs_teacher_select ON public.activity_logs
  FOR SELECT TO authenticated
  USING (public.is_teacher_staff() AND user_id = public.current_staff_id());

CREATE POLICY activity_logs_teacher_insert ON public.activity_logs
  FOR INSERT TO authenticated
  WITH CHECK (public.is_teacher_staff());

COMMIT;
