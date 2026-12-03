CREATE OR REPLACE FUNCTION public.attendance_schedule_day_numbers(p_day text)
RETURNS integer[]
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  day_value text := lower(btrim(coalesce(p_day, '')));
  day_range text[];
  day_names text[] := ARRAY['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
  day_abbreviations text[] := ARRAY['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
  result_days integer[] := ARRAY[]::integer[];
  start_day integer;
  end_day integer;
  current_day integer;
  day_index integer;
BEGIN
  IF day_value ~ '(^|[^a-z])all([^a-z]|$)' THEN
    RETURN ARRAY[0, 1, 2, 3, 4, 5, 6];
  END IF;

  FOR day_range IN
    SELECT regexp_matches(
      day_value,
      '(sunday|sun|monday|mon|tuesday|tue|wednesday|wed|thursday|thu|friday|fri|saturday|sat)\s*(?:-|–|to)\s*(sunday|sun|monday|mon|tuesday|tue|wednesday|wed|thursday|thu|friday|fri|saturday|sat)',
      'g'
    )
  LOOP
    start_day := -1;
    end_day := -1;
    FOR day_index IN 1..7 LOOP
      IF day_range[1] = day_names[day_index] OR day_range[1] = day_abbreviations[day_index] THEN
        start_day := day_index - 1;
      END IF;
      IF day_range[2] = day_names[day_index] OR day_range[2] = day_abbreviations[day_index] THEN
        end_day := day_index - 1;
      END IF;
    END LOOP;

    IF start_day >= 0 AND end_day >= 0 THEN
      current_day := start_day;
      FOR day_index IN 0..6 LOOP
        result_days := array_append(result_days, current_day);
        EXIT WHEN current_day = end_day;
        current_day := (current_day + 1) % 7;
      END LOOP;
    END IF;
  END LOOP;

  IF day_value ~ '(^|[^a-z])(sunday|sun)([^a-z]|$)' THEN result_days := array_append(result_days, 0); END IF;
  IF day_value ~ '(^|[^a-z])(monday|mon)([^a-z]|$)' THEN result_days := array_append(result_days, 1); END IF;
  IF day_value ~ '(^|[^a-z])(tuesday|tue)([^a-z]|$)' THEN result_days := array_append(result_days, 2); END IF;
  IF day_value ~ '(^|[^a-z])(wednesday|wed)([^a-z]|$)' THEN result_days := array_append(result_days, 3); END IF;
  IF day_value ~ '(^|[^a-z])(thursday|thu)([^a-z]|$)' THEN result_days := array_append(result_days, 4); END IF;
  IF day_value ~ '(^|[^a-z])(friday|fri)([^a-z]|$)' THEN result_days := array_append(result_days, 5); END IF;
  IF day_value ~ '(^|[^a-z])(saturday|sat)([^a-z]|$)' THEN result_days := array_append(result_days, 6); END IF;

  SELECT coalesce(array_agg(DISTINCT value ORDER BY value), ARRAY[]::integer[])
  INTO result_days
  FROM unnest(result_days) AS value;

  RETURN result_days;
END;
$$;

CREATE OR REPLACE FUNCTION public.enforce_teacher_section_schedule_conflicts()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  new_days integer[];
  existing_record record;
  existing_days integer[];
  overlapping_days integer[];
  overlap_labels text;
  day_labels text[] := ARRAY['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  existing_end time;
  section_subject_name text;
BEGIN
  IF NEW.is_active IS NOT TRUE THEN
    RETURN NEW;
  END IF;

  IF NEW.start_time IS NULL AND NEW.late_after IS NULL AND NEW.end_time IS NULL THEN
    RETURN NEW;
  END IF;

  IF NEW.start_time IS NULL OR NEW.late_after IS NULL OR NEW.end_time IS NULL THEN
    RAISE EXCEPTION USING
      ERRCODE = '22023',
      MESSAGE = 'A scheduled class requires start time, late cutoff, and end time.';
  END IF;

  IF NEW.day IS NULL OR cardinality(public.attendance_schedule_day_numbers(NEW.day)) = 0 THEN
    RAISE EXCEPTION USING
      ERRCODE = '22023',
      MESSAGE = 'Select at least one scheduled day.';
  END IF;

  IF NEW.start_time >= NEW.end_time THEN
    RAISE EXCEPTION USING
      ERRCODE = '22023',
      MESSAGE = 'Class start time must be before the class end time.';
  END IF;

  IF NEW.late_after < NEW.start_time OR NEW.late_after >= NEW.end_time THEN
    RAISE EXCEPTION USING
      ERRCODE = '22023',
      MESSAGE = 'Late cutoff time must be at or after the class start and before the class end.';
  END IF;

  SELECT subject_name
  INTO section_subject_name
  FROM public.sections
  WHERE id = NEW.section_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING
      ERRCODE = '22023',
      MESSAGE = 'The selected section does not exist.';
  END IF;

  new_days := public.attendance_schedule_day_numbers(NEW.day);

  FOR existing_record IN
    SELECT id, subject_name, day, start_time, late_after, end_time
    FROM public.teacher_sections
    WHERE section_id = NEW.section_id
      AND is_active IS TRUE
      AND id IS DISTINCT FROM NEW.id
      AND start_time IS NOT NULL
      AND late_after IS NOT NULL
      AND end_time IS NOT NULL
  LOOP
    existing_end := existing_record.end_time;
    IF NEW.start_time >= existing_end OR NEW.end_time <= existing_record.start_time THEN
      CONTINUE;
    END IF;

    existing_days := public.attendance_schedule_day_numbers(
      coalesce(existing_record.day, 'Monday - Friday')
    );
    SELECT array_agg(day_number ORDER BY day_number)
    INTO overlapping_days
    FROM unnest(new_days) AS new_day(day_number)
    WHERE day_number = ANY(existing_days);

    IF coalesce(cardinality(overlapping_days), 0) = 0 THEN
      CONTINUE;
    END IF;

    SELECT string_agg(day_labels[day_number + 1], ', ' ORDER BY day_number)
    INTO overlap_labels
    FROM unnest(overlapping_days) AS overlap_day(day_number);

    IF lower(btrim(coalesce(existing_record.subject_name, ''))) =
       lower(btrim(coalesce(NEW.subject_name, ''))) THEN
      RAISE EXCEPTION USING
        ERRCODE = 'P0001',
        MESSAGE = format(
          'Duplicate subject schedule for %s on %s: proposed %s-%s overlaps existing %s-%s.',
          coalesce(NEW.subject_name, 'this subject'),
          overlap_labels,
          to_char(NEW.start_time, 'HH24:MI'),
          to_char(NEW.end_time, 'HH24:MI'),
          to_char(existing_record.start_time, 'HH24:MI'),
          to_char(existing_end, 'HH24:MI')
        );
    ELSE
      RAISE EXCEPTION USING
        ERRCODE = 'P0001',
        MESSAGE = format(
          'Section time overlap on %s: proposed %s-%s overlaps %s at %s-%s.',
          overlap_labels,
          to_char(NEW.start_time, 'HH24:MI'),
          to_char(NEW.end_time, 'HH24:MI'),
          coalesce(existing_record.subject_name, 'an existing class'),
          to_char(existing_record.start_time, 'HH24:MI'),
          to_char(existing_end, 'HH24:MI')
        );
    END IF;
  END LOOP;

  IF lower(btrim(coalesce(NEW.subject_name, ''))) <>
     lower(btrim(coalesce(section_subject_name, ''))) THEN
    FOR existing_record IN
      SELECT day, start_time, late_after, end_time
      FROM public.attendance_schedules
      WHERE section_id = NEW.section_id
        AND start_time IS NOT NULL
        AND late_after IS NOT NULL
    LOOP
      existing_end := coalesce(existing_record.end_time, existing_record.late_after);
      IF NEW.start_time >= existing_end OR NEW.end_time <= existing_record.start_time THEN
        CONTINUE;
      END IF;

      existing_days := public.attendance_schedule_day_numbers(
        coalesce(existing_record.day, 'Monday - Friday')
      );
      SELECT array_agg(day_number ORDER BY day_number)
      INTO overlapping_days
      FROM unnest(new_days) AS new_day(day_number)
      WHERE day_number = ANY(existing_days);

      IF coalesce(cardinality(overlapping_days), 0) = 0 THEN
        CONTINUE;
      END IF;

      SELECT string_agg(day_labels[day_number + 1], ', ' ORDER BY day_number)
      INTO overlap_labels
      FROM unnest(overlapping_days) AS overlap_day(day_number);

      RAISE EXCEPTION USING
        ERRCODE = 'P0001',
        MESSAGE = format(
          'Section time overlap on %s: proposed %s-%s overlaps the section fallback schedule at %s-%s.',
          overlap_labels,
          to_char(NEW.start_time, 'HH24:MI'),
          to_char(NEW.end_time, 'HH24:MI'),
          to_char(existing_record.start_time, 'HH24:MI'),
          to_char(existing_end, 'HH24:MI')
        );
    END LOOP;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS teacher_sections_schedule_conflict_guard ON public.teacher_sections;
CREATE TRIGGER teacher_sections_schedule_conflict_guard
BEFORE INSERT OR UPDATE OF section_id, subject_name, day, start_time, late_after, end_time, is_active
ON public.teacher_sections
FOR EACH ROW
EXECUTE FUNCTION public.enforce_teacher_section_schedule_conflicts();

CREATE OR REPLACE FUNCTION public.enforce_attendance_schedule_conflicts()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  new_days integer[];
  existing_record record;
  existing_days integer[];
  overlapping_days integer[];
  overlap_labels text;
  day_labels text[] := ARRAY['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  existing_end time;
  section_subject_name text;
BEGIN
  IF NEW.start_time IS NULL AND NEW.late_after IS NULL AND NEW.end_time IS NULL THEN
    RETURN NEW;
  END IF;

  IF NEW.start_time IS NULL OR NEW.late_after IS NULL OR NEW.end_time IS NULL THEN
    RAISE EXCEPTION USING
      ERRCODE = '22023',
      MESSAGE = 'A scheduled class requires start time, late cutoff, and end time.';
  END IF;

  IF NEW.day IS NULL OR cardinality(public.attendance_schedule_day_numbers(NEW.day)) = 0 THEN
    RAISE EXCEPTION USING
      ERRCODE = '22023',
      MESSAGE = 'Select at least one scheduled day.';
  END IF;

  IF NEW.start_time >= NEW.end_time THEN
    RAISE EXCEPTION USING
      ERRCODE = '22023',
      MESSAGE = 'Class start time must be before the class end time.';
  END IF;

  IF NEW.late_after < NEW.start_time OR NEW.late_after >= NEW.end_time THEN
    RAISE EXCEPTION USING
      ERRCODE = '22023',
      MESSAGE = 'Late cutoff time must be at or after the class start and before the class end.';
  END IF;

  SELECT subject_name
  INTO section_subject_name
  FROM public.sections
  WHERE id = NEW.section_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING
      ERRCODE = '22023',
      MESSAGE = 'The selected section does not exist.';
  END IF;

  new_days := public.attendance_schedule_day_numbers(NEW.day);

  FOR existing_record IN
    SELECT subject_name, day, start_time, late_after, end_time
    FROM public.teacher_sections
    WHERE section_id = NEW.section_id
      AND is_active IS TRUE
      AND start_time IS NOT NULL
      AND late_after IS NOT NULL
      AND end_time IS NOT NULL
  LOOP
    IF lower(btrim(coalesce(existing_record.subject_name, ''))) =
       lower(btrim(coalesce(section_subject_name, ''))) THEN
      CONTINUE;
    END IF;

    existing_end := existing_record.end_time;
    IF NEW.start_time >= existing_end OR NEW.end_time <= existing_record.start_time THEN
      CONTINUE;
    END IF;

    existing_days := public.attendance_schedule_day_numbers(
      coalesce(existing_record.day, 'Monday - Friday')
    );
    SELECT array_agg(day_number ORDER BY day_number)
    INTO overlapping_days
    FROM unnest(new_days) AS new_day(day_number)
    WHERE day_number = ANY(existing_days);

    IF coalesce(cardinality(overlapping_days), 0) = 0 THEN
      CONTINUE;
    END IF;

    SELECT string_agg(day_labels[day_number + 1], ', ' ORDER BY day_number)
    INTO overlap_labels
    FROM unnest(overlapping_days) AS overlap_day(day_number);

    RAISE EXCEPTION USING
      ERRCODE = 'P0001',
      MESSAGE = format(
        'Section time overlap on %s: proposed %s-%s overlaps %s at %s-%s.',
        overlap_labels,
        to_char(NEW.start_time, 'HH24:MI'),
        to_char(NEW.end_time, 'HH24:MI'),
        coalesce(existing_record.subject_name, 'an existing class'),
        to_char(existing_record.start_time, 'HH24:MI'),
        to_char(existing_end, 'HH24:MI')
      );
  END LOOP;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS attendance_schedules_conflict_guard ON public.attendance_schedules;
CREATE TRIGGER attendance_schedules_conflict_guard
BEFORE INSERT OR UPDATE OF section_id, day, start_time, late_after, end_time
ON public.attendance_schedules
FOR EACH ROW
EXECUTE FUNCTION public.enforce_attendance_schedule_conflicts();
