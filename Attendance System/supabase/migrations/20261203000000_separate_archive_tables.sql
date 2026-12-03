-- Separate Archive Tables Migration (Safe & Idempotent)
-- Works whether active tables still have is_archived or have already had archive columns removed.

BEGIN;

-- 1. Ensure dedicated archive tables exist with archive metadata columns
CREATE TABLE IF NOT EXISTS public.archived_users (LIKE public.users INCLUDING DEFAULTS);
ALTER TABLE public.archived_users ADD COLUMN IF NOT EXISTS is_archived BOOLEAN DEFAULT TRUE;
ALTER TABLE public.archived_users ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ DEFAULT NOW();
ALTER TABLE public.archived_users ADD COLUMN IF NOT EXISTS archived_by TEXT;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.archived_users'::regclass AND contype = 'p'
  ) THEN
    ALTER TABLE public.archived_users ADD PRIMARY KEY (id);
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.archived_sections (LIKE public.sections INCLUDING DEFAULTS);
ALTER TABLE public.archived_sections ADD COLUMN IF NOT EXISTS is_archived BOOLEAN DEFAULT TRUE;
ALTER TABLE public.archived_sections ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ DEFAULT NOW();
ALTER TABLE public.archived_sections ADD COLUMN IF NOT EXISTS archived_by TEXT;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.archived_sections'::regclass AND contype = 'p'
  ) THEN
    ALTER TABLE public.archived_sections ADD PRIMARY KEY (id);
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.archived_students (LIKE public.students INCLUDING DEFAULTS);
ALTER TABLE public.archived_students ADD COLUMN IF NOT EXISTS is_archived BOOLEAN DEFAULT TRUE;
ALTER TABLE public.archived_students ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ DEFAULT NOW();
ALTER TABLE public.archived_students ADD COLUMN IF NOT EXISTS archived_by TEXT;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.archived_students'::regclass AND contype = 'p'
  ) THEN
    ALTER TABLE public.archived_students ADD PRIMARY KEY (id);
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.archived_teacher_sections (LIKE public.teacher_sections INCLUDING DEFAULTS);
ALTER TABLE public.archived_teacher_sections ADD COLUMN IF NOT EXISTS is_archived BOOLEAN DEFAULT TRUE;
ALTER TABLE public.archived_teacher_sections ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ DEFAULT NOW();
ALTER TABLE public.archived_teacher_sections ADD COLUMN IF NOT EXISTS archived_by TEXT;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.archived_teacher_sections'::regclass AND contype = 'p'
  ) THEN
    ALTER TABLE public.archived_teacher_sections ADD PRIMARY KEY (id);
  END IF;
END $$;

-- 2. Drop cross-table foreign keys that would block moving archived rows out of active tables
--    or cascade-delete attendance history; keep indexes intact for fast lookups & restores.
DO $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN
    SELECT c.conrelid::regclass AS tbl, c.conname
    FROM pg_constraint c
    WHERE c.contype = 'f'
      AND (
        (c.conrelid = 'public.attendance'::regclass AND c.confrelid IN ('public.students'::regclass, 'public.teacher_sections'::regclass))
        OR (c.conrelid = 'public.students'::regclass AND c.confrelid = 'public.sections'::regclass)
        OR (c.conrelid = 'public.teacher_sections'::regclass AND c.confrelid IN ('public.users'::regclass, 'public.sections'::regclass))
        OR (c.conrelid = 'public.section_subjects'::regclass AND c.confrelid = 'public.sections'::regclass)
        OR (c.conrelid = 'public.attendance_schedules'::regclass AND c.confrelid = 'public.sections'::regclass)
        OR (c.conrelid = 'public.fingerprint_templates'::regclass AND c.confrelid = 'public.students'::regclass)
        OR (c.conrelid = 'public.fingerprint_enrollments'::regclass AND c.confrelid = 'public.students'::regclass)
        OR (c.conrelid = 'public.fingerprint_scan_events'::regclass AND c.confrelid = 'public.students'::regclass)
      )
  LOOP
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT IF EXISTS %I', r.tbl, r.conname);
  END LOOP;
END $$;

CREATE INDEX IF NOT EXISTS idx_archived_students_section_id ON public.archived_students(section_id);
CREATE INDEX IF NOT EXISTS idx_archived_teacher_sections_user_id ON public.archived_teacher_sections(user_id);
CREATE INDEX IF NOT EXISTS idx_archived_teacher_sections_section_id ON public.archived_teacher_sections(section_id);

-- 3. Safely migrate any remaining is_archived = TRUE records only if is_archived column still exists
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='users' AND column_name='is_archived') THEN
    EXECUTE '
      INSERT INTO public.archived_users (id, username, email, password_hash, role, full_name, is_active, created_at, updated_at, is_archived, archived_at, archived_by)
      SELECT id, username, email, password_hash, role, full_name, is_active, created_at, updated_at, TRUE, COALESCE(archived_at, NOW()), archived_by
      FROM public.users WHERE COALESCE(is_archived, FALSE) = TRUE
      ON CONFLICT (id) DO NOTHING
    ';
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='sections' AND column_name='is_archived') THEN
    EXECUTE '
      INSERT INTO public.archived_sections (id, name, grade_level, school_year, created_at, subject_name, grade_subject_id, is_archived, archived_at, archived_by)
      SELECT id, name, grade_level, school_year, created_at, subject_name, grade_subject_id, TRUE, COALESCE(archived_at, NOW()), archived_by
      FROM public.sections WHERE COALESCE(is_archived, FALSE) = TRUE
      ON CONFLICT (id) DO NOTHING
    ';
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='students' AND column_name='is_archived') THEN
    EXECUTE '
      INSERT INTO public.archived_students (id, student_id, full_name, section_id, school_year, is_active, face_registered, fingerprint_registered, fingerprint_template_id, created_at, updated_at, finger_id, face_template_id, fingerprint_id, gender, is_archived, archived_at, archived_by)
      SELECT id, student_id, full_name, section_id, school_year, is_active, face_registered, fingerprint_registered, fingerprint_template_id, created_at, updated_at, finger_id, face_template_id, fingerprint_id, gender, TRUE, COALESCE(archived_at, NOW()), archived_by
      FROM public.students WHERE COALESCE(is_archived, FALSE) = TRUE
      ON CONFLICT (id) DO NOTHING
    ';
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='teacher_sections' AND column_name='is_archived') THEN
    EXECUTE '
      INSERT INTO public.archived_teacher_sections (id, user_id, section_id, subject_name, start_time, late_after, is_active, day, end_time, is_archived, archived_at, archived_by)
      SELECT id, user_id, section_id, subject_name, start_time, late_after, FALSE, day, end_time, TRUE, COALESCE(archived_at, NOW()), archived_by
      FROM public.teacher_sections
      WHERE COALESCE(is_archived, FALSE) = TRUE
         OR user_id IN (SELECT id FROM public.archived_users)
         OR section_id IN (SELECT id FROM public.archived_sections)
      ON CONFLICT (id) DO NOTHING
    ';
  ELSE
    INSERT INTO public.archived_teacher_sections (id, user_id, section_id, subject_name, start_time, late_after, is_active, day, end_time, is_archived, archived_at, archived_by)
    SELECT id, user_id, section_id, subject_name, start_time, late_after, FALSE, day, end_time, TRUE, NOW(), 'System Administrator'
    FROM public.teacher_sections
    WHERE user_id IN (SELECT id FROM public.archived_users)
       OR section_id IN (SELECT id FROM public.archived_sections)
    ON CONFLICT (id) DO NOTHING;
  END IF;
END $$;

-- Remove any migrated archived records from active tables
DELETE FROM public.teacher_sections WHERE id IN (SELECT id FROM public.archived_teacher_sections);
DELETE FROM public.students WHERE id IN (SELECT id FROM public.archived_students);
DELETE FROM public.sections WHERE id IN (SELECT id FROM public.archived_sections);
DELETE FROM public.users WHERE id IN (SELECT id FROM public.archived_users);

-- Keep serial sequences ahead of any archived or active IDs
SELECT setval(pg_get_serial_sequence('public.users', 'id'),
  GREATEST(COALESCE((SELECT MAX(id) FROM public.users), 1), COALESCE((SELECT MAX(id) FROM public.archived_users), 1)));
SELECT setval(pg_get_serial_sequence('public.sections', 'id'),
  GREATEST(COALESCE((SELECT MAX(id) FROM public.sections), 1), COALESCE((SELECT MAX(id) FROM public.archived_sections), 1)));
SELECT setval(pg_get_serial_sequence('public.students', 'id'),
  GREATEST(COALESCE((SELECT MAX(id) FROM public.students), 1), COALESCE((SELECT MAX(id) FROM public.archived_students), 1)));
SELECT setval(pg_get_serial_sequence('public.teacher_sections', 'id'),
  GREATEST(COALESCE((SELECT MAX(id) FROM public.teacher_sections), 1), COALESCE((SELECT MAX(id) FROM public.archived_teacher_sections), 1)));

-- 4. Transactional Archive & Restore RPC Functions (explicit column lists; safe without is_archived on active tables)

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
    v_row.id, v_row.student_id, v_row.full_name, v_row.section_id, v_row.school_year, COALESCE(v_row.is_active, TRUE),
    v_row.face_registered, v_row.fingerprint_registered, v_row.fingerprint_template_id,
    v_row.created_at, NOW(), v_row.finger_id, v_row.face_template_id, v_row.fingerprint_id, v_row.gender
  );

  DELETE FROM public.archived_students WHERE id = p_id;
  RETURN jsonb_build_object('id', v_row.id, 'restored', TRUE);
END;
$$;

CREATE OR REPLACE FUNCTION public.archive_teacher_tx(p_id BIGINT, p_archived_by TEXT DEFAULT 'System Administrator')
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_user public.users%ROWTYPE;
  v_actor TEXT := COALESCE(NULLIF(BTRIM(p_archived_by), ''), 'System Administrator');
  v_now TIMESTAMPTZ := NOW();
BEGIN
  SELECT * INTO v_user FROM public.users WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'User account not found in active table.' USING ERRCODE = 'P0002';
  END IF;
  IF LOWER(COALESCE(v_user.role::text, '')) = 'administrator' THEN
    RAISE EXCEPTION 'Administrator accounts cannot be archived.' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.archived_teacher_sections (
    id, user_id, section_id, subject_name, start_time, late_after,
    is_active, day, end_time, is_archived, archived_at, archived_by
  )
  SELECT
    ts.id, ts.user_id, ts.section_id, ts.subject_name, ts.start_time, ts.late_after,
    FALSE, ts.day, ts.end_time, TRUE, v_now, v_actor
  FROM public.teacher_sections ts
  WHERE ts.user_id = p_id
  ON CONFLICT (id) DO UPDATE SET
    is_active = FALSE,
    is_archived = TRUE,
    archived_at = v_now,
    archived_by = v_actor;

  DELETE FROM public.teacher_sections WHERE user_id = p_id;

  INSERT INTO public.archived_users (
    id, username, email, password_hash, role, full_name,
    is_active, created_at, updated_at, is_archived, archived_at, archived_by
  ) VALUES (
    v_user.id, v_user.username, v_user.email, v_user.password_hash, v_user.role, v_user.full_name,
    FALSE, v_user.created_at, v_user.updated_at, TRUE, v_now, v_actor
  )
  ON CONFLICT (id) DO UPDATE SET
    is_active = FALSE,
    is_archived = TRUE,
    archived_at = v_now,
    archived_by = v_actor;

  DELETE FROM public.users WHERE id = p_id;
  RETURN jsonb_build_object('id', v_user.id, 'archived_at', v_now, 'archived_by', v_actor);
END;
$$;

CREATE OR REPLACE FUNCTION public.restore_teacher_tx(p_id BIGINT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_user public.archived_users%ROWTYPE;
  v_exists BOOLEAN;
BEGIN
  SELECT * INTO v_user FROM public.archived_users WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Archived teacher not found.' USING ERRCODE = 'P0002';
  END IF;

  SELECT EXISTS(
    SELECT 1 FROM public.users
    WHERE id = p_id OR LOWER(email) = LOWER(v_user.email)
       OR (v_user.username IS NOT NULL AND LOWER(username) = LOWER(v_user.username))
  ) INTO v_exists;
  IF v_exists THEN
    RAISE EXCEPTION 'An active user with this ID, email, or username already exists.' USING ERRCODE = '23505';
  END IF;

  INSERT INTO public.users (
    id, username, email, password_hash, role, full_name, is_active, created_at, updated_at
  ) VALUES (
    v_user.id, v_user.username, v_user.email, v_user.password_hash, v_user.role, v_user.full_name,
    TRUE, v_user.created_at, NOW()
  );

  INSERT INTO public.teacher_sections (
    id, user_id, section_id, subject_name, start_time, late_after, is_active, day, end_time
  )
  SELECT
    ts.id, ts.user_id, ts.section_id, ts.subject_name, ts.start_time, ts.late_after,
    TRUE, ts.day, ts.end_time
  FROM public.archived_teacher_sections ts
  WHERE ts.user_id = p_id
  ON CONFLICT (id) DO NOTHING;

  DELETE FROM public.archived_teacher_sections WHERE user_id = p_id;
  DELETE FROM public.archived_users WHERE id = p_id;
  RETURN jsonb_build_object('id', v_user.id, 'restored', TRUE);
END;
$$;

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

  UPDATE public.section_subjects
  SET is_archived = TRUE, archived_at = v_now, archived_by = v_actor
  WHERE section_id = p_id;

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

CREATE OR REPLACE FUNCTION public.archive_teacher_section_tx(p_id BIGINT, p_archived_by TEXT DEFAULT 'System Administrator')
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_ts public.teacher_sections%ROWTYPE;
  v_actor TEXT := COALESCE(NULLIF(BTRIM(p_archived_by), ''), 'System Administrator');
  v_now TIMESTAMPTZ := NOW();
BEGIN
  SELECT * INTO v_ts FROM public.teacher_sections WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Teacher-section assignment not found in active table.' USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO public.archived_teacher_sections (
    id, user_id, section_id, subject_name, start_time, late_after,
    is_active, day, end_time, is_archived, archived_at, archived_by
  ) VALUES (
    v_ts.id, v_ts.user_id, v_ts.section_id, v_ts.subject_name, v_ts.start_time, v_ts.late_after,
    FALSE, v_ts.day, v_ts.end_time, TRUE, v_now, v_actor
  )
  ON CONFLICT (id) DO UPDATE SET
    is_active = FALSE,
    is_archived = TRUE,
    archived_at = v_now,
    archived_by = v_actor;

  DELETE FROM public.teacher_sections WHERE id = p_id;
  RETURN jsonb_build_object('id', v_ts.id, 'archived_at', v_now, 'archived_by', v_actor);
END;
$$;

CREATE OR REPLACE FUNCTION public.restore_teacher_section_tx(p_id BIGINT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_ts public.archived_teacher_sections%ROWTYPE;
  v_exists BOOLEAN;
BEGIN
  SELECT * INTO v_ts FROM public.archived_teacher_sections WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Archived teacher-section assignment not found.' USING ERRCODE = 'P0002';
  END IF;

  SELECT EXISTS(SELECT 1 FROM public.teacher_sections WHERE id = p_id) INTO v_exists;
  IF v_exists THEN
    RAISE EXCEPTION 'An active teacher-section assignment with this ID already exists.' USING ERRCODE = '23505';
  END IF;

  INSERT INTO public.teacher_sections (
    id, user_id, section_id, subject_name, start_time, late_after, is_active, day, end_time
  ) VALUES (
    v_ts.id, v_ts.user_id, v_ts.section_id, v_ts.subject_name, v_ts.start_time, v_ts.late_after,
    TRUE, v_ts.day, v_ts.end_time
  );

  DELETE FROM public.archived_teacher_sections WHERE id = p_id;
  RETURN jsonb_build_object('id', v_ts.id, 'restored', TRUE);
END;
$$;

COMMIT;
