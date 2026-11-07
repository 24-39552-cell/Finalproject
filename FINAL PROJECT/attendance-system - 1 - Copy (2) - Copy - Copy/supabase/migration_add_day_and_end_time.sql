-- Migration: Add Day and End Time to attendance schedules and teacher sections
-- Run this script in your Supabase SQL Editor:
-- https://supabase.com/dashboard/project/gkrpmhltitswdwcpjyem/sql/4bd95f81-b899-4b87-818a-2c5924523b51

-- 1. Add columns to attendance_schedules
ALTER TABLE attendance_schedules
  ADD COLUMN IF NOT EXISTS day TEXT DEFAULT 'Monday - Friday',
  ADD COLUMN IF NOT EXISTS end_time TIME DEFAULT '09:30:00';

-- 2. Add columns to teacher_sections
ALTER TABLE teacher_sections
  ADD COLUMN IF NOT EXISTS day TEXT DEFAULT 'Monday - Friday',
  ADD COLUMN IF NOT EXISTS end_time TIME DEFAULT '09:30:00';

-- 3. Populate existing rows with default values if null
UPDATE attendance_schedules
  SET day = COALESCE(day, 'Monday - Friday'),
      end_time = COALESCE(end_time, '09:30:00')
  WHERE day IS NULL OR end_time IS NULL;

UPDATE teacher_sections
  SET day = COALESCE(day, 'Monday - Friday'),
      end_time = COALESCE(end_time, '09:30:00')
  WHERE day IS NULL OR end_time IS NULL;

-- 4. Reload PostgREST schema cache
NOTIFY pgrst, 'reload schema';

