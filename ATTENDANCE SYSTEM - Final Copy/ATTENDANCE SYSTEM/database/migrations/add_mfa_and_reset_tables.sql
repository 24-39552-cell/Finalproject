CREATE TABLE IF NOT EXISTS public.mfa_tickets (
  ticket_hash text PRIMARY KEY,
  user_id text,
  role text NOT NULL CHECK (role IN ('Administrator', 'Teacher')),
  email text NOT NULL,
  full_name text,
  otp_hash text NOT NULL,
  session_payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  ticket_expires_at timestamptz NOT NULL,
  resend_available_at timestamptz NOT NULL,
  resend_in_progress boolean NOT NULL DEFAULT false,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
  used_at timestamptz
);

CREATE INDEX IF NOT EXISTS mfa_tickets_ticket_expires_at_idx
  ON public.mfa_tickets (ticket_expires_at);

CREATE TABLE IF NOT EXISTS public.password_reset_tokens (
  token_hash text PRIMARY KEY,
  user_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  used_at timestamptz
);

CREATE INDEX IF NOT EXISTS password_reset_tokens_user_id_idx
  ON public.password_reset_tokens (user_id);
CREATE INDEX IF NOT EXISTS password_reset_tokens_expires_at_idx
  ON public.password_reset_tokens (expires_at);

CREATE TABLE IF NOT EXISTS public.auth_rate_limits (
  scope text NOT NULL,
  subject_hash text NOT NULL,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  window_started_at timestamptz NOT NULL DEFAULT now(),
  locked_until timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (scope, subject_hash)
);

CREATE INDEX IF NOT EXISTS auth_rate_limits_updated_at_idx
  ON public.auth_rate_limits (updated_at);

CREATE TABLE IF NOT EXISTS public.revoked_session_tokens (
  token_hash text PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);

CREATE INDEX IF NOT EXISTS revoked_session_tokens_expires_at_idx
  ON public.revoked_session_tokens (expires_at);

CREATE TABLE IF NOT EXISTS public.user_session_revocations (
  user_id text PRIMARY KEY,
  revoked_before timestamptz NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.mfa_tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.password_reset_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.auth_rate_limits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.revoked_session_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_session_revocations ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.mfa_tickets FROM anon, authenticated;
REVOKE ALL ON TABLE public.password_reset_tokens FROM anon, authenticated;
REVOKE ALL ON TABLE public.auth_rate_limits FROM anon, authenticated;
REVOKE ALL ON TABLE public.revoked_session_tokens FROM anon, authenticated;
REVOKE ALL ON TABLE public.user_session_revocations FROM anon, authenticated;

GRANT ALL ON TABLE public.mfa_tickets TO service_role;
GRANT ALL ON TABLE public.password_reset_tokens TO service_role;
GRANT ALL ON TABLE public.auth_rate_limits TO service_role;
GRANT ALL ON TABLE public.revoked_session_tokens TO service_role;
GRANT ALL ON TABLE public.user_session_revocations TO service_role;

CREATE OR REPLACE FUNCTION public.create_mfa_ticket(
  p_ticket jsonb
) RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_role text := p_ticket->>'role';
  v_email text := lower(trim(p_ticket->>'email'));
BEGIN
  IF v_role NOT IN ('Administrator', 'Teacher')
     OR v_email = ''
     OR p_ticket->>'ticket_hash' IS NULL
     OR p_ticket->>'otp_hash' IS NULL
     OR p_ticket->'session_payload' IS NULL THEN
    RAISE EXCEPTION 'Invalid MFA ticket.';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext(v_role), hashtext(v_email));

  UPDATE public.mfa_tickets
  SET used_at = now(),
      resend_in_progress = false
  WHERE role = v_role
    AND lower(email) = v_email
    AND used_at IS NULL;

  INSERT INTO public.mfa_tickets (
    ticket_hash, user_id, role, email, full_name, otp_hash, session_payload,
    created_at, expires_at, ticket_expires_at, resend_available_at
  ) VALUES (
    p_ticket->>'ticket_hash',
    NULLIF(p_ticket->>'user_id', ''),
    v_role,
    v_email,
    NULLIF(p_ticket->>'full_name', ''),
    p_ticket->>'otp_hash',
    p_ticket->'session_payload',
    (p_ticket->>'created_at')::timestamptz,
    (p_ticket->>'expires_at')::timestamptz,
    (p_ticket->>'ticket_expires_at')::timestamptz,
    (p_ticket->>'resend_available_at')::timestamptz
  );
  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.consume_mfa_ticket_attempt(
  p_ticket_hash text,
  p_expected_attempts integer,
  p_valid boolean
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_ticket public.mfa_tickets%ROWTYPE;
  v_attempts integer;
BEGIN
  SELECT * INTO v_ticket
  FROM public.mfa_tickets
  WHERE ticket_hash = p_ticket_hash
  FOR UPDATE;

  IF NOT FOUND OR v_ticket.used_at IS NOT NULL THEN
    RETURN jsonb_build_object('status', 'invalid');
  END IF;
  IF v_ticket.resend_in_progress THEN
    RETURN jsonb_build_object('status', 'retry');
  END IF;
  IF v_ticket.ticket_expires_at <= now() THEN
    RETURN jsonb_build_object('status', 'invalid');
  END IF;
  IF v_ticket.expires_at <= now() THEN
    RETURN jsonb_build_object('status', 'expired');
  END IF;
  IF v_ticket.attempts >= 5 THEN
    RETURN jsonb_build_object('status', 'locked', 'attempts', v_ticket.attempts);
  END IF;
  IF v_ticket.attempts <> p_expected_attempts THEN
    RETURN jsonb_build_object('status', 'retry');
  END IF;

  IF p_valid THEN
    UPDATE public.mfa_tickets
    SET used_at = now()
    WHERE ticket_hash = p_ticket_hash;
    RETURN jsonb_build_object(
      'status', 'verified',
      'session_payload', v_ticket.session_payload
    );
  END IF;

  v_attempts := v_ticket.attempts + 1;
  UPDATE public.mfa_tickets
  SET attempts = v_attempts
  WHERE ticket_hash = p_ticket_hash;

  IF v_attempts >= 5 THEN
    RETURN jsonb_build_object('status', 'locked', 'attempts', v_attempts);
  END IF;
  RETURN jsonb_build_object('status', 'incorrect', 'attempts', v_attempts);
END;
$$;

CREATE OR REPLACE FUNCTION public.reserve_mfa_resend(
  p_ticket_hash text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_ticket public.mfa_tickets%ROWTYPE;
  v_wait integer;
BEGIN
  SELECT * INTO v_ticket
  FROM public.mfa_tickets
  WHERE ticket_hash = p_ticket_hash
  FOR UPDATE;

  IF NOT FOUND OR v_ticket.used_at IS NOT NULL THEN
    RETURN jsonb_build_object('status', 'invalid');
  END IF;
  IF v_ticket.ticket_expires_at <= now() THEN
    RETURN jsonb_build_object('status', 'expired');
  END IF;
  IF v_ticket.attempts >= 5 THEN
    RETURN jsonb_build_object('status', 'locked');
  END IF;
  IF v_ticket.resend_in_progress THEN
    RETURN jsonb_build_object('status', 'cooldown', 'remaining_seconds', 60);
  END IF;

  v_wait := GREATEST(0, CEIL(EXTRACT(EPOCH FROM (v_ticket.resend_available_at - now())))::integer);
  IF v_wait > 0 THEN
    RETURN jsonb_build_object('status', 'cooldown', 'remaining_seconds', v_wait);
  END IF;

  UPDATE public.mfa_tickets
  SET resend_in_progress = true,
      resend_available_at = now() + interval '60 seconds'
  WHERE ticket_hash = p_ticket_hash;
  RETURN jsonb_build_object(
    'status', 'reserved',
    'previous_resend_available_at', v_ticket.resend_available_at
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.release_mfa_resend(
  p_ticket_hash text,
  p_previous_resend_available_at timestamptz
) RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  UPDATE public.mfa_tickets
  SET resend_in_progress = false,
      resend_available_at = p_previous_resend_available_at
  WHERE ticket_hash = p_ticket_hash
    AND used_at IS NULL
    AND resend_in_progress = true;
  RETURN FOUND;
END;
$$;

CREATE OR REPLACE FUNCTION public.complete_mfa_resend(
  p_ticket_hash text,
  p_otp_hash text
) RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  UPDATE public.mfa_tickets
  SET otp_hash = p_otp_hash,
      expires_at = now() + interval '5 minutes',
      resend_available_at = now() + interval '60 seconds',
      resend_in_progress = false,
      attempts = 0
  WHERE ticket_hash = p_ticket_hash
    AND used_at IS NULL
    AND ticket_expires_at > now()
    AND resend_in_progress = true;
  RETURN FOUND;
END;
$$;

CREATE OR REPLACE FUNCTION public.create_teacher_password_reset_token(
  p_user_id text,
  p_token_hash text,
  p_expires_at timestamptz
) RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  UPDATE public.password_reset_tokens
  SET used_at = now()
  WHERE user_id = p_user_id
    AND used_at IS NULL;

  INSERT INTO public.password_reset_tokens (token_hash, user_id, expires_at)
  VALUES (p_token_hash, p_user_id, p_expires_at);
  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.consume_teacher_password_reset_token(
  p_token_hash text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id text;
BEGIN
  UPDATE public.password_reset_tokens
  SET used_at = now()
  WHERE token_hash = p_token_hash
    AND used_at IS NULL
    AND expires_at > now()
  RETURNING user_id INTO v_user_id;

  IF FOUND THEN
    RETURN jsonb_build_object('status', 'consumed', 'user_id', v_user_id);
  END IF;
  RETURN jsonb_build_object('status', 'invalid');
END;
$$;

CREATE OR REPLACE FUNCTION public.complete_teacher_password_reset(
  p_token_hash text,
  p_password_hash text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id text;
BEGIN
  SELECT user_id INTO v_user_id
  FROM public.password_reset_tokens
  WHERE token_hash = p_token_hash
    AND used_at IS NULL
    AND expires_at > now()
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'invalid');
  END IF;

  UPDATE public.users
  SET password_hash = p_password_hash,
      updated_at = now()
  WHERE id::text = v_user_id
    AND lower(role::text) = 'teacher'
    AND COALESCE(is_active::text, 'true') NOT IN ('false', '0')
    AND COALESCE(is_archived::text, 'false') NOT IN ('true', '1');

  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'invalid');
  END IF;

  UPDATE public.password_reset_tokens
  SET used_at = now()
  WHERE token_hash = p_token_hash;

  UPDATE public.mfa_tickets
  SET used_at = now(),
      resend_in_progress = false
  WHERE user_id = v_user_id
    AND used_at IS NULL;

  INSERT INTO public.user_session_revocations (user_id, revoked_before, updated_at)
  VALUES (v_user_id, now(), now())
  ON CONFLICT (user_id) DO UPDATE
  SET revoked_before = EXCLUDED.revoked_before,
      updated_at = EXCLUDED.updated_at;

  RETURN jsonb_build_object('status', 'consumed', 'user_id', v_user_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.consume_auth_rate_limit(
  p_scope text,
  p_subject_hash text,
  p_limit integer,
  p_window_seconds integer
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_attempts integer;
  v_window_started_at timestamptz;
  v_retry_after integer;
BEGIN
  INSERT INTO public.auth_rate_limits (
    scope, subject_hash, attempts, window_started_at, updated_at
  )
  VALUES (p_scope, p_subject_hash, 1, now(), now())
  ON CONFLICT (scope, subject_hash) DO UPDATE
  SET attempts = CASE
        WHEN public.auth_rate_limits.window_started_at
             + make_interval(secs => p_window_seconds) <= now()
          THEN 1
        ELSE public.auth_rate_limits.attempts + 1
      END,
      window_started_at = CASE
        WHEN public.auth_rate_limits.window_started_at
             + make_interval(secs => p_window_seconds) <= now()
          THEN now()
        ELSE public.auth_rate_limits.window_started_at
      END,
      locked_until = NULL,
      updated_at = now()
  RETURNING attempts, window_started_at
  INTO v_attempts, v_window_started_at;

  v_retry_after := GREATEST(
    1,
    CEIL(EXTRACT(EPOCH FROM (
      v_window_started_at + make_interval(secs => p_window_seconds) - now()
    )))::integer
  );
  RETURN jsonb_build_object(
    'allowed', v_attempts <= p_limit,
    'attempts', v_attempts,
    'retry_after', v_retry_after
  );
END;
$$;

REVOKE ALL ON FUNCTION public.consume_mfa_ticket_attempt(text, integer, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.create_mfa_ticket(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.reserve_mfa_resend(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.release_mfa_resend(text, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.complete_mfa_resend(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.create_teacher_password_reset_token(text, text, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.consume_teacher_password_reset_token(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.complete_teacher_password_reset(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.consume_auth_rate_limit(text, text, integer, integer) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.consume_mfa_ticket_attempt(text, integer, boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.create_mfa_ticket(jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.reserve_mfa_resend(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.release_mfa_resend(text, timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.complete_mfa_resend(text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.create_teacher_password_reset_token(text, text, timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.consume_teacher_password_reset_token(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.complete_teacher_password_reset(text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.consume_auth_rate_limit(text, text, integer, integer) TO service_role;
