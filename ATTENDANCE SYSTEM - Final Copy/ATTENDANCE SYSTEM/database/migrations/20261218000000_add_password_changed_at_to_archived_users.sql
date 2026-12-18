-- Align public.archived_users with public.users by adding password_changed_at
-- so archived teacher accounts preserve password_changed_at across archive/restore.

BEGIN;

ALTER TABLE public.archived_users
  ADD COLUMN IF NOT EXISTS password_changed_at TIMESTAMPTZ;

COMMIT;
