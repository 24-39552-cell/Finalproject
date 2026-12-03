-- Restore Foreign Key Relationships for PostgREST & Preserve Attendance on Archive
BEGIN;

-- 1. Create archived_attendance so student attendance history is preserved when students are moved to archived_students
CREATE TABLE IF NOT EXISTS public.archived_attendance (LIKE public.attendance INCLUDING DEFAULTS);
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.archived_attendance'::regclass AND contype = 'p'
  ) THEN
    ALTER TABLE public.archived_attendance ADD PRIMARY KEY (id);
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS idx_archived_attendance_student_id ON public.archived_attendance(student_id);

-- Move any attendance rows whose student is already in archived_students into archived_attendance
INSERT INTO public.archived_attendance
SELECT a.*
FROM public.attendance a
WHERE a.student_id IN (SELECT id FROM public.archived_students)
ON CONFLICT (id) DO NOTHING;

DELETE FROM public.attendance
WHERE id IN (SELECT id FROM public.archived_attendance);

-- Clean up any dangling assignment_id references before re-adding FK
UPDATE public.attendance
SET assignment_id = NULL
WHERE assignment_id IS NOT NULL
  AND assignment_id NOT IN (SELECT id FROM public.teacher_sections);

-- Clean up any dangling student.section_id references before re-adding FK
UPDATE public.students
SET section_id = NULL
WHERE section_id IS NOT NULL
  AND section_id NOT IN (SELECT id FROM public.sections);

-- Create archived_section_subjects to preserve subject links of archived sections
CREATE TABLE IF NOT EXISTS public.archived_section_subjects (LIKE public.section_subjects INCLUDING DEFAULTS);

INSERT INTO public.archived_section_subjects
SELECT ss.*
FROM public.section_subjects ss
WHERE ss.section_id NOT IN (SELECT id FROM public.sections);

DELETE FROM public.section_subjects
WHERE section_id NOT IN (SELECT id FROM public.sections);

-- Clean up any dangling attendance_schedules or fingerprint_* rows referencing archived/deleted records
DELETE FROM public.attendance_schedules
WHERE section_id IS NOT NULL
  AND section_id NOT IN (SELECT id FROM public.sections);

DELETE FROM public.fingerprint_templates
WHERE student_id IS NOT NULL
  AND student_id NOT IN (SELECT id FROM public.students);

DELETE FROM public.fingerprint_enrollments
WHERE student_id IS NOT NULL
  AND student_id NOT IN (SELECT id FROM public.students);

UPDATE public.fingerprint_scan_events
SET student_id = NULL
WHERE student_id IS NOT NULL
  AND student_id NOT IN (SELECT id FROM public.students);

-- 2. Re-add Foreign Keys so PostgREST embedded joins (.select('*, sections(...)'), .select('*, students(...)'), .select('*, users(...)')) work
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.students'::regclass AND conname = 'students_section_id_fkey') THEN
    ALTER TABLE public.students
      ADD CONSTRAINT students_section_id_fkey
      FOREIGN KEY (section_id) REFERENCES public.sections(id) ON DELETE SET NULL;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.teacher_sections'::regclass AND conname = 'teacher_sections_user_id_fkey') THEN
    ALTER TABLE public.teacher_sections
      ADD CONSTRAINT teacher_sections_user_id_fkey
      FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.teacher_sections'::regclass AND conname = 'teacher_sections_section_id_fkey') THEN
    ALTER TABLE public.teacher_sections
      ADD CONSTRAINT teacher_sections_section_id_fkey
      FOREIGN KEY (section_id) REFERENCES public.sections(id) ON DELETE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.section_subjects'::regclass AND conname = 'section_subjects_section_id_fkey') THEN
    ALTER TABLE public.section_subjects
      ADD CONSTRAINT section_subjects_section_id_fkey
      FOREIGN KEY (section_id) REFERENCES public.sections(id) ON DELETE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.attendance_schedules'::regclass AND conname = 'attendance_schedules_section_id_fkey') THEN
    ALTER TABLE public.attendance_schedules
      ADD CONSTRAINT attendance_schedules_section_id_fkey
      FOREIGN KEY (section_id) REFERENCES public.sections(id) ON DELETE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.attendance'::regclass AND conname = 'attendance_student_id_fkey') THEN
    ALTER TABLE public.attendance
      ADD CONSTRAINT attendance_student_id_fkey
      FOREIGN KEY (student_id) REFERENCES public.students(id) ON DELETE NO ACTION;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.attendance'::regclass AND conname = 'attendance_assignment_id_fkey') THEN
    ALTER TABLE public.attendance
      ADD CONSTRAINT attendance_assignment_id_fkey
      FOREIGN KEY (assignment_id) REFERENCES public.teacher_sections(id) ON DELETE SET NULL;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.fingerprint_templates'::regclass AND conname = 'fingerprint_templates_student_id_fkey') THEN
    ALTER TABLE public.fingerprint_templates
      ADD CONSTRAINT fingerprint_templates_student_id_fkey
      FOREIGN KEY (student_id) REFERENCES public.students(id) ON DELETE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.fingerprint_enrollments'::regclass AND conname = 'fingerprint_enrollments_student_id_fkey') THEN
    ALTER TABLE public.fingerprint_enrollments
      ADD CONSTRAINT fingerprint_enrollments_student_id_fkey
      FOREIGN KEY (student_id) REFERENCES public.students(id) ON DELETE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.fingerprint_scan_events'::regclass AND conname = 'fingerprint_scan_events_student_id_fkey') THEN
    ALTER TABLE public.fingerprint_scan_events
      ADD CONSTRAINT fingerprint_scan_events_student_id_fkey
      FOREIGN KEY (student_id) REFERENCES public.students(id) ON DELETE SET NULL;
  END IF;
END $$;

-- 3. Update archive_student_tx & restore_student_tx to preserve attendance in archived_attendance
CREATE OR REPLACE FUNCTION public.archive_student_tx(p_id BIGINT, p_archived_by TEXT DEFAULT 'System Administrator')
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_row public.students%ROWTYPE;
  v_actor TEXT := COALESCE(NULLIF(BTRIM(p_archived_by), ''), 'System Administrator');
  v_now TIMESTAMPTZ := NOW();
BEGIN
  SELECT * INTO v_row FROM public.students WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Student record not found in active table.' USING ERRCODE = 'P0002';
  END IF;

  -- Preserve student's attendance history in archived_attendance
  INSERT INTO public.archived_attendance
  SELECT * FROM public.attendance WHERE student_id = p_id
  ON CONFLICT (id) DO NOTHING;

  DELETE FROM public.attendance WHERE student_id = p_id;

  INSERT INTO public.archived_students (
    id, student_id, full_name, section_id, school_year, is_active,
    face_registered, fingerprint_registered, fingerprint_template_id,
    created_at, updated_at, finger_id, face_template_id, fingerprint_id, gender,
    is_archived, archived_at, archived_by
  ) VALUES (
    v_row.id, v_row.student_id, v_row.full_name, v_row.section_id, v_row.school_year, v_row.is_active,
    v_row.face_registered, v_row.fingerprint_registered, v_row.fingerprint_template_id,
    v_row.created_at, v_row.updated_at, v_row.finger_id, v_row.face_template_id, v_row.fingerprint_id, v_row.gender,
    TRUE, v_now, v_actor
  )
  ON CONFLICT (id) DO UPDATE SET
    is_archived = TRUE,
    archived_at = v_now,
    archived_by = v_actor;

  DELETE FROM public.students WHERE id = p_id;
  RETURN jsonb_build_object('id', v_row.id, 'archived_at', v_now, 'archived_by', v_actor);
END;
$$;

CREATE OR REPLACE FUNCTION public.restore_student_tx(p_id BIGINT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_row public.archived_students%ROWTYPE;
  v_exists BOOLEAN;
BEGIN
  SELECT * INTO v_row FROM public.archived_students WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Archived student not found.' USING ERRCODE = 'P0002';
  END IF;

  SELECT EXISTS(SELECT 1 FROM public.students WHERE id = p_id OR student_id = v_row.student_id) INTO v_exists;
  IF v_exists THEN
    RAISE EXCEPTION 'An active student with this ID or Student ID already exists.' USING ERRCODE = '23505';
  END IF;

  INSERT INTO public.students (
    id, student_id, full_name, section_id, school_year, is_active,
    face_registered, fingerprint_registered, fingerprint_template_id,
    created_at, updated_at, finger_id, face_template_id, fingerprint_id, gender
  ) VALUES (
    v_row.id, v_row.student_id, v_row.full_name,
    CASE WHEN v_row.section_id IS NOT NULL AND EXISTS(SELECT 1 FROM public.sections WHERE id = v_row.section_id) THEN v_row.section_id ELSE NULL END,
    v_row.school_year, COALESCE(v_row.is_active, TRUE),
    v_row.face_registered, v_row.fingerprint_registered, v_row.fingerprint_template_id,
    v_row.created_at, NOW(), v_row.finger_id, v_row.face_template_id, v_row.fingerprint_id, v_row.gender
  );

  -- Restore preserved attendance history
  INSERT INTO public.attendance (
    id, student_id, date, time_in, status, method, device_id, corrected_by, corrected_at, created_at, assignment_id
  )
  SELECT
    a.id, a.student_id, a.date, a.time_in, a.status, a.method, a.device_id, a.corrected_by, a.corrected_at, a.created_at,
    CASE WHEN a.assignment_id IS NOT NULL AND EXISTS(SELECT 1 FROM public.teacher_sections WHERE id = a.assignment_id) THEN a.assignment_id ELSE NULL END
  FROM public.archived_attendance a
  WHERE a.student_id = p_id
  ON CONFLICT (id) DO NOTHING;

  DELETE FROM public.archived_attendance WHERE student_id = p_id;
  DELETE FROM public.archived_students WHERE id = p_id;
  RETURN jsonb_build_object('id', v_row.id, 'restored', TRUE);
END;
$$;

-- 4. Update archive_section_tx & restore_section_tx to also move section_subjects to/from archived_section_subjects
CREATE OR REPLACE FUNCTION public.archive_section_tx(p_id BIGINT, p_archived_by TEXT DEFAULT 'System Administrator')
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_sec public.sections%ROWTYPE;
  v_actor TEXT := COALESCE(NULLIF(BTRIM(p_archived_by), ''), 'System Administrator');
  v_now TIMESTAMPTZ := NOW();
BEGIN
  SELECT * INTO v_sec FROM public.sections WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Section not found in active table.' USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO public.archived_section_subjects
  SELECT ss.section_id, ss.grade_subject_id, ss.subject_key, TRUE, v_now, v_actor
  FROM public.section_subjects ss
  WHERE ss.section_id = p_id;

  DELETE FROM public.section_subjects WHERE section_id = p_id;

  INSERT INTO public.archived_teacher_sections (
    id, user_id, section_id, subject_name, start_time, late_after,
    is_active, day, end_time, is_archived, archived_at, archived_by
  )
  SELECT
    ts.id, ts.user_id, ts.section_id, ts.subject_name, ts.start_time, ts.late_after,
    FALSE, ts.day, ts.end_time, TRUE, v_now, v_actor
  FROM public.teacher_sections ts
  WHERE ts.section_id = p_id
  ON CONFLICT (id) DO UPDATE SET
    is_active = FALSE,
    is_archived = TRUE,
    archived_at = v_now,
    archived_by = v_actor;

  DELETE FROM public.teacher_sections WHERE section_id = p_id;

  INSERT INTO public.archived_sections (
    id, name, grade_level, school_year, created_at, subject_name, grade_subject_id,
    is_archived, archived_at, archived_by
  ) VALUES (
    v_sec.id, v_sec.name, v_sec.grade_level, v_sec.school_year, v_sec.created_at, v_sec.subject_name, v_sec.grade_subject_id,
    TRUE, v_now, v_actor
  )
  ON CONFLICT (id) DO UPDATE SET
    is_archived = TRUE,
    archived_at = v_now,
    archived_by = v_actor;

  DELETE FROM public.sections WHERE id = p_id;
  RETURN jsonb_build_object('id', v_sec.id, 'archived_at', v_now, 'archived_by', v_actor);
END;
$$;

CREATE OR REPLACE FUNCTION public.restore_section_tx(p_id BIGINT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_sec public.archived_sections%ROWTYPE;
  v_exists BOOLEAN;
BEGIN
  SELECT * INTO v_sec FROM public.archived_sections WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Archived section not found.' USING ERRCODE = 'P0002';
  END IF;

  SELECT EXISTS(SELECT 1 FROM public.sections WHERE id = p_id) INTO v_exists;
  IF v_exists THEN
    RAISE EXCEPTION 'An active section with this ID already exists.' USING ERRCODE = '23505';
  END IF;

  INSERT INTO public.sections (
    id, name, grade_level, school_year, created_at, subject_name, grade_subject_id
  ) VALUES (
    v_sec.id, v_sec.name, v_sec.grade_level, v_sec.school_year, v_sec.created_at, v_sec.subject_name, v_sec.grade_subject_id
  );

  INSERT INTO public.section_subjects (section_id, grade_subject_id, subject_key, is_archived, archived_at, archived_by)
  SELECT ass.section_id, ass.grade_subject_id, ass.subject_key, FALSE, NULL, NULL
  FROM public.archived_section_subjects ass
  WHERE ass.section_id = p_id;

  DELETE FROM public.archived_section_subjects WHERE section_id = p_id;

  UPDATE public.section_subjects
  SET is_archived = FALSE, archived_at = NULL, archived_by = NULL
  WHERE section_id = p_id AND COALESCE(is_archived, FALSE) = TRUE;

  INSERT INTO public.teacher_sections (
    id, user_id, section_id, subject_name, start_time, late_after, is_active, day, end_time
  )
  SELECT
    ts.id, ts.user_id, ts.section_id, ts.subject_name, ts.start_time, ts.late_after,
    TRUE, ts.day, ts.end_time
  FROM public.archived_teacher_sections ts
  WHERE ts.section_id = p_id
  ON CONFLICT (id) DO NOTHING;

  DELETE FROM public.archived_teacher_sections WHERE section_id = p_id;
  DELETE FROM public.archived_sections WHERE id = p_id;
  RETURN jsonb_build_object('id', v_sec.id, 'restored', TRUE);
END;
$$;

-- Reload PostgREST schema cache immediately
NOTIFY pgrst, 'reload schema';

COMMIT;
