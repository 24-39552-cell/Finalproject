'use strict';

const crypto = require('crypto');
const { supabase } = require('../config/supabase');

const CLEANUP_INTERVAL_MS = 5 * 60 * 1000;
const SESSION_IDLE_TIMEOUT_MS = 7 * 60 * 1000;
const RATE_LIMIT_SECRET = String(process.env.JWT_SECRET || '');
let lastCleanupAt = 0;

function hashOpaqueToken(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

function hashRateSubject(scope, subject) {
  if (!RATE_LIMIT_SECRET) {
    throw new Error('JWT_SECRET is required for persistent authentication rate limits.');
  }
  return crypto.createHmac('sha256', RATE_LIMIT_SECRET)
    .update(`${scope}:${String(subject || '').trim().toLowerCase()}`)
    .digest('hex');
}

function throwOnError(result) {
  if (result.error) throw result.error;
  return result.data;
}

async function opportunisticCleanup() {
  const nowMs = Date.now();
  if (nowMs - lastCleanupAt < CLEANUP_INTERVAL_MS) return;
  const now = new Date(nowMs).toISOString();
  const oldRateLimitCutoff = new Date(nowMs - 24 * 60 * 60 * 1000).toISOString();
  const results = await Promise.all([
    supabase.from('mfa_tickets').delete().lt('ticket_expires_at', now),
    supabase.from('password_reset_tokens').delete().lt('expires_at', now),
    supabase.from('revoked_session_tokens').delete().lt('expires_at', now),
    supabase.from('auth_rate_limits').delete().lt('updated_at', oldRateLimitCutoff),
  ]);
  results.forEach(throwOnError);
  lastCleanupAt = nowMs;
}

async function insertMfaTicket(ticket, ticketData) {
  await opportunisticCleanup();
  const result = await supabase.rpc('create_mfa_ticket', {
    p_ticket: {
      ticket_hash: hashOpaqueToken(ticket),
      user_id: ticketData.user_id == null ? null : String(ticketData.user_id),
      role: ticketData.role,
      email: ticketData.email,
      full_name: ticketData.full_name || null,
      otp_hash: ticketData.otp_hash,
      session_payload: ticketData.session_payload,
      created_at: ticketData.created_at,
      expires_at: ticketData.expires_at,
      ticket_expires_at: ticketData.ticket_expires_at,
      resend_available_at: ticketData.resend_available_at,
    },
  });
  throwOnError(result);
}

async function getMfaTicket(ticket) {
  const { data, error } = await supabase
    .from('mfa_tickets')
    .select('*')
    .eq('ticket_hash', hashOpaqueToken(ticket))
    .maybeSingle();
  if (error) throw error;
  return data || null;
}

async function consumeMfaAttempt(ticket, expectedAttempts, valid) {
  const result = await supabase.rpc('consume_mfa_ticket_attempt', {
    p_ticket_hash: hashOpaqueToken(ticket),
    p_expected_attempts: expectedAttempts,
    p_valid: Boolean(valid),
  });
  return throwOnError(result);
}

async function reserveMfaResend(ticket) {
  const result = await supabase.rpc('reserve_mfa_resend', {
    p_ticket_hash: hashOpaqueToken(ticket),
  });
  return throwOnError(result);
}

async function releaseMfaResend(ticket, previousResendAvailableAt) {
  const result = await supabase.rpc('release_mfa_resend', {
    p_ticket_hash: hashOpaqueToken(ticket),
    p_previous_resend_available_at: previousResendAvailableAt,
  });
  return throwOnError(result);
}

async function completeMfaResend(ticket, otpHash) {
  const result = await supabase.rpc('complete_mfa_resend', {
    p_ticket_hash: hashOpaqueToken(ticket),
    p_otp_hash: otpHash,
  });
  return throwOnError(result);
}

async function invalidateMfaTicket(ticket) {
  const { error } = await supabase
    .from('mfa_tickets')
    .update({ used_at: new Date().toISOString(), resend_in_progress: false })
    .eq('ticket_hash', hashOpaqueToken(ticket))
    .is('used_at', null);
  if (error) throw error;
}

async function createPasswordResetToken(userId, token, expiresAt) {
  await opportunisticCleanup();
  const result = await supabase.rpc('create_teacher_password_reset_token', {
    p_user_id: String(userId),
    p_token_hash: hashOpaqueToken(token),
    p_expires_at: expiresAt,
  });
  return throwOnError(result);
}

async function getPasswordResetToken(token) {
  const { data, error } = await supabase
    .from('password_reset_tokens')
    .select('token_hash, user_id, created_at, expires_at, used_at')
    .eq('token_hash', hashOpaqueToken(token))
    .maybeSingle();
  if (error) throw error;
  return data || null;
}

async function consumePasswordResetToken(token) {
  const result = await supabase.rpc('consume_teacher_password_reset_token', {
    p_token_hash: hashOpaqueToken(token),
  });
  return throwOnError(result);
}

async function getPasswordHistory(userId) {
  if (userId == null) throw new Error('A user ID is required to read password history.');
  const { data, error } = await supabase
    .from('password_history')
    .select('password_hash, hash_scheme, changed_at')
    .eq('user_id', String(userId))
    .order('changed_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(5);
  if (error) throw error;
  return data || [];
}

async function completePasswordReset(token, passwordHash, expectedOldHash, legacyHistoryHash) {
  const result = await supabase.rpc('complete_teacher_password_reset', {
    p_token_hash: hashOpaqueToken(token),
    p_password_hash: passwordHash,
    p_expected_old_password_hash: expectedOldHash,
    p_legacy_history_hash: legacyHistoryHash,
  });
  return throwOnError(result);
}

async function changeUserPassword(userId, passwordHash, expectedOldHash, legacyHistoryHash) {
  const result = await supabase.rpc('change_user_password_with_history', {
    p_user_id: String(userId),
    p_password_hash: passwordHash,
    p_expected_old_password_hash: expectedOldHash,
    p_legacy_history_hash: legacyHistoryHash,
  });
  return throwOnError(result);
}

async function updateSupabaseAuthPasswordByEmail(email, password) {
  const normalizedEmail = String(email || '').trim().toLowerCase();
  if (!normalizedEmail) throw new Error('An email address is required to synchronize authentication.');

  const perPage = 1000;
  for (let page = 1; ; page += 1) {
    const { data, error } = await supabase.auth.admin.listUsers({ page, perPage });
    if (error) throw error;
    const users = data && Array.isArray(data.users) ? data.users : [];
    const authUser = users.find((user) =>
      String(user.email || '').trim().toLowerCase() === normalizedEmail
    );
    if (authUser) {
      const { error: updateError } = await supabase.auth.admin.updateUserById(
        authUser.id,
        { password }
      );
      if (updateError) throw updateError;
      return { found: true };
    }
    if (users.length < perPage) return { found: false };
  }
}

async function revokeSessionToken(token, expiresAt) {
  if (!token) return;
  const { error } = await supabase.from('revoked_session_tokens').upsert({
    token_hash: hashOpaqueToken(token),
    created_at: new Date().toISOString(),
    expires_at: expiresAt || new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
  }, { onConflict: 'token_hash' });
  if (error) throw error;
}

async function isSessionTokenRevoked(token) {
  if (!token) return false;
  const { data, error } = await supabase
    .from('revoked_session_tokens')
    .select('token_hash')
    .eq('token_hash', hashOpaqueToken(token))
    .gt('expires_at', new Date().toISOString())
    .maybeSingle();
  if (error) throw error;
  return Boolean(data);
}

function getSessionActivityKey(sessionId) {
  if (typeof sessionId !== 'string' || !sessionId.trim()) {
    throw new Error('A session ID is required to track session activity.');
  }
  return hashOpaqueToken(`session-activity:${sessionId}`);
}

async function recordSessionActivity(sessionId) {
  const now = Date.now();
  const { error } = await supabase.from('revoked_session_tokens').upsert({
    token_hash: getSessionActivityKey(sessionId),
    created_at: new Date(now).toISOString(),
    expires_at: new Date(now + SESSION_IDLE_TIMEOUT_MS).toISOString(),
  }, { onConflict: 'token_hash' });
  if (error) throw error;
}

async function isSessionActivityActive(sessionId) {
  const { data, error } = await supabase
    .from('revoked_session_tokens')
    .select('expires_at')
    .eq('token_hash', getSessionActivityKey(sessionId))
    .maybeSingle();
  if (error) throw error;
  return Boolean(data && Date.parse(data.expires_at) > Date.now());
}

async function expireSessionActivity(sessionId) {
  const { error } = await supabase
    .from('revoked_session_tokens')
    .delete()
    .eq('token_hash', getSessionActivityKey(sessionId));
  if (error) throw error;
}

async function revokeUserSessions(userId, revokedBefore = new Date()) {
  if (userId == null) return;
  const timestamp = revokedBefore instanceof Date
    ? revokedBefore.toISOString()
    : new Date(revokedBefore).toISOString();
  const { error } = await supabase.from('user_session_revocations').upsert({
    user_id: String(userId),
    revoked_before: timestamp,
    updated_at: new Date().toISOString(),
  }, { onConflict: 'user_id' });
  if (error) throw error;
}

async function isUserSessionRevoked(userId, issuedAtMs) {
  if (userId == null || !Number.isFinite(Number(issuedAtMs))) return false;
  const { data, error } = await supabase
    .from('user_session_revocations')
    .select('revoked_before')
    .eq('user_id', String(userId))
    .maybeSingle();
  if (error) throw error;
  if (!data) return false;
  return Number(issuedAtMs) < Date.parse(data.revoked_before);
}

async function consumeRateLimit(scope, subject, limit, windowSeconds) {
  const result = await supabase.rpc('consume_auth_rate_limit', {
    p_scope: String(scope),
    p_subject_hash: hashRateSubject(scope, subject),
    p_limit: limit,
    p_window_seconds: windowSeconds,
  });
  return throwOnError(result);
}

async function getRateLimitStatus(scope, subject, limit, windowSeconds) {
  const { data, error } = await supabase
    .from('auth_rate_limits')
    .select('attempts, window_started_at')
    .eq('scope', String(scope))
    .eq('subject_hash', hashRateSubject(scope, subject))
    .maybeSingle();
  if (error) throw error;
  if (!data) return { locked: false, attempts: 0, remaining_seconds: 0 };

  const elapsedSeconds = (Date.now() - Date.parse(data.window_started_at)) / 1000;
  if (elapsedSeconds >= windowSeconds) {
    return { locked: false, attempts: 0, remaining_seconds: 0 };
  }
  return {
    locked: Number(data.attempts) >= limit,
    attempts: Number(data.attempts) || 0,
    remaining_seconds: Math.max(1, Math.ceil(windowSeconds - elapsedSeconds)),
  };
}

async function clearRateLimit(scope, subject) {
  const { error } = await supabase
    .from('auth_rate_limits')
    .delete()
    .eq('scope', String(scope))
    .eq('subject_hash', hashRateSubject(scope, subject));
  if (error) throw error;
}

module.exports = {
  changeUserPassword,
  clearRateLimit,
  completePasswordReset,
  completeMfaResend,
  consumeMfaAttempt,
  consumePasswordResetToken,
  consumeRateLimit,
  createPasswordResetToken,
  getMfaTicket,
  getPasswordHistory,
  getRateLimitStatus,
  getPasswordResetToken,
  hashOpaqueToken,
  insertMfaTicket,
  invalidateMfaTicket,
  isSessionTokenRevoked,
  isSessionActivityActive,
  isUserSessionRevoked,
  expireSessionActivity,
  recordSessionActivity,
  releaseMfaResend,
  reserveMfaResend,
  revokeSessionToken,
  revokeUserSessions,
  SESSION_IDLE_TIMEOUT_MS,
  updateSupabaseAuthPasswordByEmail,
};
