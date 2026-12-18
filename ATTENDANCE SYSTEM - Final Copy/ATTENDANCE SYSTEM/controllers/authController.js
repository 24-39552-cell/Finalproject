/**
 * server/controllers/authController.js
 * User authentication and session verification using Express + Supabase.
 * Secured with bcrypt hashing and HMAC signed session tokens.
 */
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { supabase, createAuthClient } = require('../backend/config/supabase');
const supabaseService = require('../backend/services/supabaseService');
const authStateService = require('../backend/services/authStateService');
const attendanceSessionService = require('../backend/services/attendanceSessionService');
const mfaService = require('../backend/services/mfaService');
const passwordHistoryService = require('../backend/services/passwordHistoryService');
const {
  signSessionToken,
  revokeSessionToken,
  extractToken,
  getSupabaseSessionId,
} = require('../backend/middleware/auth');
const { SESSION_IDLE_TIMEOUT_MS } = authStateService;

function normalizeRole(role) {
  const value = String(role || '').trim().toLowerCase();
  if (value === 'administrator' || value === 'admin') return 'Administrator';
  if (value === 'teacher') return 'Teacher';
  return null;
}

function mfaChallengeResponse(challenge, role) {
  if (role === 'Administrator') {
    return {
      ok: true,
      mfa_required: true,
      mfa_ticket: challenge.mfa_ticket,
    };
  }
  return { ok: true, ...challenge };
}

function stripSurroundingQuotes(value) {
  const cleanValue = String(value || '').trim();
  if (cleanValue.length >= 2 &&
      ((cleanValue[0] === '"' && cleanValue[cleanValue.length - 1] === '"') ||
       (cleanValue[0] === "'" && cleanValue[cleanValue.length - 1] === "'"))) {
    return cleanValue.slice(1, -1).trim();
  }
  return cleanValue;
}

function getConfiguredAdminIdentifiers() {
  return String(process.env.ADMIN_IDENTIFIERS || '')
    .trim()
    .split(',')
    .map((identifier) => identifier.trim().replace(/^["']+|["']+$/g, '').trim())
    .filter(Boolean);
}

function isConfiguredAdminIdentifier(identifier) {
  const normalizedIdentifier = String(identifier || '').trim().toLowerCase();
  return getConfiguredAdminIdentifiers()
    .some((configuredIdentifier) => configuredIdentifier.toLowerCase() === normalizedIdentifier);
}

function hasConfiguredAdminPassword(password) {
  const configuredPassword = stripSurroundingQuotes(process.env.ADMIN_PASSWORD || '');
  if (!configuredPassword || typeof password !== 'string') return false;
  const submitted = Buffer.from(password, 'utf8');
  const expected = Buffer.from(configuredPassword, 'utf8');
  return submitted.length === expected.length && crypto.timingSafeEqual(submitted, expected);
}

function resolveConfiguredAdminEmail(identifier) {
  const normalizedIdentifier = String(identifier || '').trim().toLowerCase();
  const configuredIdentifiers = getConfiguredAdminIdentifiers();
  const configuredEmail = configuredIdentifiers.find((value) =>
    value.includes('@') && value.toLowerCase() === normalizedIdentifier
  ) || configuredIdentifiers.find((value) => value.includes('@'));
  const explicitEmail = stripSurroundingQuotes(process.env.ADMIN_OTP_EMAIL || '');
  const email = explicitEmail || configuredEmail ||
    stripSurroundingQuotes(process.env.ADMIN_EMAIL || '');
  return email.includes('@') ? email : null;
}

function logAuthentication({ user, identifier, role, action, result, details, req }) {
  const displayName = user && String(user.full_name || '').trim();
  const fallbackIdentifier = String(identifier || '').includes('@')
    ? maskEmailForLog(identifier)
    : identifier;
  return supabaseService.createLog({
    user_id: user ? user.id : null,
    user_name: user
      ? (displayName && !displayName.includes('@')
        ? displayName
        : (user.email ? maskEmailForLog(user.email) : fallbackIdentifier))
      : 'Unrecognized account',
    role: (user && normalizeRole(user.role)) || role || 'Unknown',
    action,
    category: 'Authentication',
    details,
    result,
    ip_address: req.ip,
  });
}

const MAX_FAILED_ATTEMPTS = 5;
const LOGIN_WINDOW_SECONDS = 60;
const PREVIOUS_PASSWORD_ERROR =
  'This password was already changed. You can no longer log in with it. Please use your new password, or use Forgot password to reset it.';

function getClientIp(req) {
  return String(req.ip || req.socket && req.socket.remoteAddress || 'unknown');
}

async function consumeLoginRateLimits(identifier, req) {
  const ipResult = await authStateService.consumeRateLimit(
    'login-ip',
    getClientIp(req),
    MAX_FAILED_ATTEMPTS,
    LOGIN_WINDOW_SECONDS
  );
  if (!ipResult.allowed) {
    return { ...ipResult, locked: true };
  }
  const accountResult = await authStateService.consumeRateLimit(
    'login-account',
    identifier,
    MAX_FAILED_ATTEMPTS,
    LOGIN_WINDOW_SECONDS
  );
  return {
    ...accountResult,
    locked: !accountResult.allowed,
    attempts: accountResult.attempts,
  };
}

async function clearLoginLockouts(identifier, user) {
  const subjects = new Set([
    identifier,
    user && user.email,
    user && user.username,
    user && user.id,
  ].map((value) => String(value || '').trim()).filter(Boolean));
  await Promise.all(Array.from(subjects, (subject) => Promise.all([
    authStateService.clearRateLimit('login-account', subject),
    authStateService.clearRateLimit('login-user', subject),
  ])));
}

async function applyAuthRateLimits(action, req, accountSubject, limits) {
  const ipResult = await authStateService.consumeRateLimit(
    `${action}-ip`,
    getClientIp(req),
    limits.ipLimit,
    limits.windowSeconds
  );
  if (!ipResult.allowed) {
    return { allowed: false, retryAfter: ipResult.retry_after };
  }

  const accountResult = await authStateService.consumeRateLimit(
    `${action}-account`,
    accountSubject,
    limits.accountLimit,
    limits.windowSeconds
  );
  return {
    allowed: accountResult.allowed,
    retryAfter: accountResult.retry_after,
  };
}

function getSafeEmailErrorCode(error) {
  const allowedCodes = new Set([
    'EMAIL_NOT_CONFIGURED',
    'EMAIL_UNREACHABLE',
    'EMAIL_REJECTED',
    'EMAIL_INVALID_CONFIGURATION',
  ]);
  return allowedCodes.has(String(error && error.code || ''))
    ? error.code
    : 'EMAIL_DELIVERY_FAILED';
}

function maskEmailForLog(email) {
  const value = String(email || '').trim();
  const atIndex = value.lastIndexOf('@');
  if (atIndex <= 0 || atIndex === value.length - 1) return 'unknown';
  return `${value.charAt(0)}***@${value.slice(atIndex + 1)}`;
}

function getSafeErrorCode(error) {
  const code = String(error && error.code || '').toUpperCase();
  return /^[A-Z0-9_]{1,40}$/.test(code) ? code : 'unknown';
}

function logPasswordResetStage(stage, email, details = {}) {
  console.info(`[Auth] Password reset ${stage}.`, {
    recipient: maskEmailForLog(email),
    ...details,
  });
}

function logEmailFailure(context, error, recipient) {
  const cause = error && error.cause;
  const allowedCommands = new Set([
    'AUTH PLAIN',
    'AUTH LOGIN',
    'CONN',
    'DATA',
    'EHLO',
    'HELO',
    'MAIL FROM',
    'QUIT',
    'RCPT TO',
    'STARTTLS',
  ]);
  const command = [error && error.command, cause && cause.command]
    .map((value) => String(value || '').toUpperCase().trim())
    .find((value) => allowedCommands.has(value));
  const responseCode = [error && error.responseCode, cause && cause.responseCode]
    .find((value) => /^\d{3}$/.test(String(value || '')));
  const allowedVariables = new Set([
    'GMAIL_RELAY_URL',
    'GMAIL_RELAY_SECRET',
    'SMTP_USER',
    'SMTP_PASS',
    'SMTP_FROM',
  ]);
  const missingVariables = Array.isArray(error && error.missingVariables)
    ? error.missingVariables.filter((name) => allowedVariables.has(name))
    : [];
  const safeReason = String(error && error.reason || '');
  console.error(`[Auth] ${context} email delivery failed.`, {
    code: getSafeEmailErrorCode(error),
    provider: error && ['smtp', 'relay'].includes(error.provider) ? error.provider : 'unknown',
    ...(recipient ? { recipient: maskEmailForLog(recipient) } : {}),
    causeCode: cause && /^[A-Z0-9_]{1,40}$/i.test(String(cause.code || ''))
      ? String(cause.code).toUpperCase()
      : 'unknown',
    responseCode: responseCode || 'none',
    command: command || 'none',
    missingVariables,
    reason: /^[A-Za-z0-9 ,().:_-]{1,160}$/.test(safeReason) ? safeReason : 'unknown',
  });
}

function isActiveTeacher(user) {
  return Boolean(user) &&
    normalizeRole(user.role) === 'Teacher' &&
    user.is_archived !== true &&
    user.is_archived !== 1 &&
    user.is_active !== false &&
    user.is_active !== 0;
}

function buildResetLink(req, token) {
  const configuredBaseUrl = String(process.env.PUBLIC_BASE_URL || '').trim();
  const fallbackOrigin = `${req.protocol}://${req.get('host')}`;
  let base;
  try {
    base = new URL(configuredBaseUrl || fallbackOrigin);
  } catch (_error) {
    throw new Error('PUBLIC_BASE_URL or request origin must be a valid URL.');
  }
  if (process.env.NODE_ENV === 'production') {
    base.protocol = 'https:';
  }
  return `${base.origin}/reset-password?token=${encodeURIComponent(token)}`;
}

const authController = {
  /**
   * Status check for account lockout (prevents bypass on refresh / new tab)
   */
  async lockoutStatus(req, res, next) {
    try {
      const { identifier } = req.query;
      const ipStatus = await authStateService.getRateLimitStatus(
        'login-ip',
        getClientIp(req),
        MAX_FAILED_ATTEMPTS,
        LOGIN_WINDOW_SECONDS
      );
      const accountStatus = identifier
        ? await authStateService.getRateLimitStatus(
          'login-account',
          identifier,
          MAX_FAILED_ATTEMPTS,
          LOGIN_WINDOW_SECONDS
        )
        : { locked: false, attempts: 0, remaining_seconds: 0 };
      return res.json({
        ok: true,
        locked: ipStatus.locked || accountStatus.locked,
        attempts: Math.max(ipStatus.attempts, accountStatus.attempts),
        remainingSeconds: Math.max(ipStatus.remaining_seconds, accountStatus.remaining_seconds),
      });
    } catch (error) {
      next(error);
    }
  },

  /**
   * User login handler (supports username or email)
   */
  async login(req, res, next) {
    try {
      const { username, password, email } = req.body || {};
      const rawIdentifier = email || username || '';
      const identifier = typeof rawIdentifier === 'string' ? rawIdentifier.trim() : '';
      const configuredAdminIdentifier = isConfiguredAdminIdentifier(identifier);

      if (!identifier || typeof password !== 'string' || !password) {
        return res.status(400).json({ ok: false, error: 'Email or username and password are required.' });
      }

      const rateStatus = await consumeLoginRateLimits(identifier, req);
      if (rateStatus.locked) {
        return res.status(429).json({
          ok: false,
          locked: true,
          attempts: MAX_FAILED_ATTEMPTS,
          retryAfter: rateStatus.retry_after,
          remainingSeconds: rateStatus.retry_after,
          error: `Account temporarily locked due to 5 failed login attempts. Please wait ${rateStatus.retry_after} seconds.`
        });
      }

      const handleFailedAuth = async (errMsg, user, code) => {
        const remainingAttempts = Math.max(0, MAX_FAILED_ATTEMPTS - rateStatus.attempts);
        const role = normalizeRole(user && user.role) ||
          (configuredAdminIdentifier ? 'Administrator' : 'Unknown');
        await logAuthentication({
          user,
          identifier,
          role,
          action: 'LOGIN_FAILED',
          result: 'Failed',
          details: 'Account login failed.',
          req
        });
        return res.status(401).json({
          ok: false,
          error: errMsg || 'Invalid email or password.',
          ...(code ? { code } : {}),
          attempts: rateStatus.attempts,
          remainingAttempts
        });
      };

      if (configuredAdminIdentifier) {
        if (!hasConfiguredAdminPassword(password)) {
          return handleFailedAuth('Invalid email or password.');
        }
        const targetEmail = resolveConfiguredAdminEmail(identifier);
        const adminUser = {
          id: null,
          role: 'Administrator',
          full_name: 'System Administrator',
          email: targetEmail,
          auth_access_token: null,
          auth_refresh_token: null,
          assignments: [],
          section_name: null,
          section_id: null,
          subject_name: null,
          assignment_id: null
        };
        await clearLoginLockouts(identifier, adminUser);
        try {
          const challenge = await mfaService.createMfaSession({
            user: adminUser,
            role: 'Administrator',
            email: targetEmail,
            fullName: adminUser.full_name,
          });
          await logAuthentication({
            user: adminUser,
            identifier,
            role: 'Administrator',
            action: 'ADMIN_MFA_CHALLENGE',
            result: 'Success',
            details: 'Administrator password accepted; email verification required.',
            req
          });
          return res.json(mfaChallengeResponse(challenge, 'Administrator'));
        } catch (error) {
          logEmailFailure('Administrator OTP', error);
          return res.status(503).json({
            ok: false,
            error: 'Unable to send a verification code right now. Please try again later.',
          });
        }
      }

      const user = await supabaseService.getUserByUsernameOrEmail(identifier);
      if (!user) {
        return handleFailedAuth('Invalid email or password.');
      }

      const userRateStatus = await authStateService.consumeRateLimit(
        'login-user',
        user.id == null ? (user.email || identifier) : String(user.id),
        MAX_FAILED_ATTEMPTS,
        LOGIN_WINDOW_SECONDS
      );
      if (!userRateStatus.allowed) {
        return res.status(429).json({
          ok: false,
          locked: true,
          attempts: MAX_FAILED_ATTEMPTS,
          retryAfter: userRateStatus.retry_after,
          remainingSeconds: userRateStatus.retry_after,
          error: `Account temporarily locked due to 5 failed login attempts. Please wait ${userRateStatus.retry_after} seconds.`
        });
      }

      if (user.is_archived === true) {
        await logAuthentication({
          user,
          identifier,
          role: normalizeRole(user.role) || 'Unknown',
          action: 'LOGIN_FAILED',
          result: 'Failed',
          details: 'Login failed for an archived account.',
          req
        });
        return res.status(403).json({ ok: false, error: 'Your account has been archived. Please contact the administrator.' });
      }

      if (user.is_active === false || user.is_active === 0) {
        await logAuthentication({
          user,
          identifier,
          role: normalizeRole(user.role) || 'Unknown',
          action: 'LOGIN_FAILED',
          result: 'Failed',
          details: 'Login failed for an inactive account.',
          req
        });
        return res.status(403).json({ ok: false, error: 'Your account has been deactivated. Please contact the administrator.' });
      }

      const role = normalizeRole(user.role);
      if (!role) {
        await logAuthentication({
          user,
          identifier,
          role: 'Unknown',
          action: 'LOGIN_FAILED',
          result: 'Failed',
          details: 'Login failed for an unauthorized account role.',
          req
        });
        return res.status(403).json({ ok: false, error: 'Your account role is not authorized to sign in.' });
      }

      const authenticated = await passwordHistoryService.matchesPasswordHash(
        password,
        user.password_hash
      );
      if (!authenticated) {
        const previouslyUsed = user.id != null &&
          await passwordHistoryService.matchesPasswordHistory(password, user.id);
        if (previouslyUsed) {
          return handleFailedAuth(
            PREVIOUS_PASSWORD_ERROR,
            user,
            'PASSWORD_ALREADY_CHANGED'
          );
        }
        return handleFailedAuth('Invalid email or password.', user);
      }

      if (passwordHistoryService.isSha256Hash(user.password_hash)) {
        try {
          const upgradedHash = await bcrypt.hash(password, 10);
          const { data: upgradedRows, error: upgradeError } = await supabase
            .from('users')
            .update({ password_hash: upgradedHash })
            .eq('id', user.id)
            .select('id');
          if (upgradeError) throw upgradeError;
          if (!upgradedRows || !upgradedRows.length) {
            throw new Error('Legacy password hash upgrade did not update a user.');
          }
          user.password_hash = upgradedHash;
        } catch (upgradeError) {
          console.warn('[Auth] Legacy password hash upgrade failed.', {
            user_id: String(user.id),
            code: getSafeErrorCode(upgradeError),
          });
        }
      }

      let authAccessToken = null;
      let authRefreshToken = null;
      if (user.email) {
        try {
          const authClient = createAuthClient();
          const { data, error } = await authClient.auth.signInWithPassword({
            email: user.email,
            password
          });
          if (!error && data && data.session) {
            authAccessToken = data.session.access_token || null;
            authRefreshToken = data.session.refresh_token || null;
          }
        } catch (_authError) {
          // The verified profile hash remains authoritative when Auth is not synchronized.
        }
      }

      await clearLoginLockouts(identifier, user);

      let teacherAssignments = [];
      let primaryAssignment = null;
      if (role === 'Teacher') {
        try {
          teacherAssignments = await supabaseService.getTeacherAssignments(user.id);
          primaryAssignment = teacherAssignments && teacherAssignments[0];
        } catch (_err) {}
      }

      const sessionUser = {
        id: user.id,
        role,
        full_name: user.full_name,
        email: user.email,
        auth_access_token: authAccessToken,
        auth_refresh_token: authRefreshToken,
        assignments: teacherAssignments || [],
        section_name: primaryAssignment ? primaryAssignment.section_name : null,
        section_id: primaryAssignment ? primaryAssignment.section_id : null,
        subject_name: primaryAssignment ? primaryAssignment.subject_name : null,
        assignment_id: primaryAssignment ? primaryAssignment.id : null,
      };

      try {
        const challenge = await mfaService.createMfaSession({
          user: sessionUser,
          role,
          email: user.email,
          fullName: user.full_name,
          auth_access_token: authAccessToken,
          auth_refresh_token: authRefreshToken,
        });
        await logAuthentication({
          user,
          identifier,
          role,
          action: role === 'Administrator' ? 'ADMIN_MFA_CHALLENGE' : 'LOGIN_MFA_CHALLENGE',
          result: 'Success',
          details: `${role} password accepted; email verification required.`,
          req
        });
        return res.json(mfaChallengeResponse(challenge, role));
      } catch (error) {
        logEmailFailure(`${role} OTP`, error);
        return res.status(503).json({
          ok: false,
          error: 'Unable to send a verification code right now. Please try again later.',
        });
      }
    } catch (err) {
      next(err);
    }
  },

  async verifyOtp(req, res, next) {
    try {
      const { mfa_ticket: ticket, otp } = req.body || {};
      if (typeof ticket !== 'string' || typeof otp !== 'string') {
        return res.status(400).json({ ok: false, error: 'A verification ticket and 6-digit code are required.' });
      }

      const ticketState = await authStateService.getMfaTicket(ticket);
      const accountSubject = ticketState ? ticketState.email : ticket;
      const rateStatus = await applyAuthRateLimits('otp-verify', req, accountSubject, {
        ipLimit: 20,
        accountLimit: 10,
        windowSeconds: 300,
      });
      if (!rateStatus.allowed) {
        return res.status(429).json({
          ok: false,
          locked: true,
          retryAfter: rateStatus.retryAfter,
          error: 'Too many verification attempts. Please wait before trying again.',
        });
      }

      const verification = await mfaService.verifyOtp(ticket, otp);
      if (!verification.ok) {
        const status = verification.locked ? 429 : verification.expired ? 410 : 400;
        return res.status(status).json(verification);
      }

      const tokenPayload = {
        user_id: verification.user_id,
        role: verification.role,
        full_name: verification.full_name,
        email: verification.email,
        session_id: crypto.randomBytes(24).toString('hex'),
      };
      const supabaseSessionId = getSupabaseSessionId(verification.auth_access_token);
      if (supabaseSessionId) tokenPayload.linked_session_id = supabaseSessionId;
      if (verification.role === 'Administrator') {
        tokenPayload.mfa = true;
      }
      if (verification.role === 'Teacher') {
        tokenPayload.assignments = verification.assignments || [];
      }
      await authStateService.recordSessionActivity(tokenPayload.session_id);
      if (tokenPayload.linked_session_id &&
          tokenPayload.linked_session_id !== tokenPayload.session_id) {
        await authStateService.recordSessionActivity(tokenPayload.linked_session_id);
      }
      const sessionToken = signSessionToken(tokenPayload);

      return res.json({
        ok: true,
        user_id: verification.user_id,
        email: verification.email,
        full_name: verification.full_name,
        role: verification.role,
        token: sessionToken,
        auth_access_token: verification.role === 'Administrator'
          ? null
          : verification.auth_access_token || null,
        auth_refresh_token: verification.role === 'Administrator'
          ? null
          : verification.auth_refresh_token || null,
        assignments: verification.assignments || [],
        section_name: verification.section_name || null,
        section_id: verification.section_id || null,
        subject_name: verification.subject_name || null,
        assignment_id: verification.assignment_id || null,
      });
    } catch (error) {
      next(error);
    }
  },

  async resendOtp(req, res, next) {
    try {
      const { mfa_ticket: ticket } = req.body || {};
      if (typeof ticket !== 'string' || !ticket) {
        return res.status(400).json({ ok: false, error: 'A verification session ticket is required.' });
      }

      const ticketState = await authStateService.getMfaTicket(ticket);
      const accountSubject = ticketState ? ticketState.email : ticket;
      const rateStatus = await applyAuthRateLimits('otp-resend', req, accountSubject, {
        ipLimit: 10,
        accountLimit: 5,
        windowSeconds: 3600,
      });
      if (!rateStatus.allowed) {
        return res.status(429).json({
          ok: false,
          error: 'Too many resend requests. Please wait before requesting another code.',
          retryAfter: rateStatus.retryAfter,
        });
      }

      const result = await mfaService.resendOtp(ticket, getClientIp(req));
      if (!result.ok) {
        const status = result.cooldown || result.locked ? 429 : result.expired ? 410 : 400;
        return res.status(status).json(result);
      }
      return res.json(result);
    } catch (error) {
      next(error);
    }
  },

  async forgotPassword(req, res, next) {
    const genericResponse = {
      ok: true,
      message: 'If an active teacher account matches that email, a password reset link will be sent.',
    };
    try {
      const email = String(req.body && req.body.email || '').trim().toLowerCase();
      logPasswordResetStage('request received', email);
      const ipLimit = await authStateService.consumeRateLimit(
        'forgot-password-ip',
        getClientIp(req),
        10,
        3600
      );
      if (!ipLimit.allowed) {
        logPasswordResetStage('rate limit hit', email, {
          scope: 'ip',
          retryAfter: Number.isFinite(Number(ipLimit.retry_after))
            ? Number(ipLimit.retry_after)
            : null,
        });
        return res.status(429).json(genericResponse);
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        logPasswordResetStage('request skipped', email, { reason: 'invalid_email_format' });
        return res.json(genericResponse);
      }

      const accountLimit = await authStateService.consumeRateLimit(
        'forgot-password-account',
        email,
        5,
        3600
      );
      if (!accountLimit.allowed) {
        logPasswordResetStage('rate limit hit', email, {
          scope: 'account',
          retryAfter: Number.isFinite(Number(accountLimit.retry_after))
            ? Number(accountLimit.retry_after)
            : null,
        });
        return res.json(genericResponse);
      }

      let user;
      try {
        user = await supabaseService.getUserByUsernameOrEmail(email);
      } catch (error) {
        logPasswordResetStage('account lookup failed', email, { code: getSafeErrorCode(error) });
        return next(new Error('Password reset request could not be completed.'));
      }
      if (!user) {
        logPasswordResetStage('account not eligible', email, { reason: 'user_not_found' });
        return res.json(genericResponse);
      }
      if (!isActiveTeacher(user)) {
        const reason = normalizeRole(user.role) !== 'Teacher'
          ? 'role_not_teacher'
          : user.is_archived === true || user.is_archived === 1
            ? 'account_archived'
            : 'account_inactive';
        logPasswordResetStage('account not eligible', email, { reason });
        return res.json(genericResponse);
      }
      if (String(user.email || '').trim().toLowerCase() !== email) {
        logPasswordResetStage('account not eligible', email, { reason: 'email_mismatch' });
        return res.json(genericResponse);
      }

      let resetToken;
      let resetLink;
      try {
        resetToken = crypto.randomBytes(32).toString('hex');
        const expiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();
        resetLink = buildResetLink(req, resetToken);
        await authStateService.createPasswordResetToken(user.id, resetToken, expiresAt);
      } catch (error) {
        logPasswordResetStage('token creation failed', email, { code: getSafeErrorCode(error) });
        return next(new Error('Password reset request could not be completed.'));
      }
      try {
        const delivery = await mfaService.sendPasswordResetEmail({
          to: email,
          fullName: user.full_name,
          resetLink,
        });
        logPasswordResetStage('email sent OK', email, {
          provider: delivery && ['smtp', 'relay'].includes(delivery.provider)
            ? delivery.provider
            : 'unknown',
        });
      } catch (error) {
        logEmailFailure('Password reset', error, email);
      }
      return res.json(genericResponse);
    } catch (error) {
      next(error);
    }
  },

  async validateResetToken(req, res, next) {
    try {
      const token = String(req.body && req.body.token || '');
      if (!token) {
        return res.status(400).json({ ok: false, valid: false, error: 'This reset link is invalid or expired.' });
      }
      const record = await authStateService.getPasswordResetToken(token);
      if (!record || record.used_at || Date.parse(record.expires_at) <= Date.now()) {
        return res.status(400).json({ ok: false, valid: false, error: 'This reset link is invalid or expired.' });
      }
      const { data: user, error } = await supabase
        .from('users')
        .select('id, role, is_active, is_archived')
        .eq('id', record.user_id)
        .maybeSingle();
      if (error) throw error;
      if (!isActiveTeacher(user)) {
        return res.status(400).json({ ok: false, valid: false, error: 'This reset link is invalid or expired.' });
      }
      return res.json({ ok: true, valid: true });
    } catch (error) {
      next(error);
    }
  },

  /**
   * Get current authenticated user profile and class assignments
   */
  async me(req, res, next) {
    try {
      if (!req.user) {
        return res.status(401).json({ error: 'Not authenticated' });
      }

      let assignments = [];
      const uid = req.user.id || req.user.user_id;
      if (req.user.role === 'Teacher' && uid) {
        const { data: rows, error } = await supabase
          .from('teacher_sections')
          .select('id, section_id, subject_name, day, start_time, late_after, end_time, is_active, sections(id, name, grade_level)')
          .eq('user_id', uid)
          .eq('is_active', true)
          .order('section_id');
        if (error) throw error;

        assignments = (rows || []).map((assignment) => ({
          id: assignment.id,
          assignment_id: assignment.id,
          section_id: assignment.section_id,
          section_name: assignment.sections ? assignment.sections.name : '',
          grade_level: assignment.sections ? assignment.sections.grade_level : '',
          subject_name: assignment.subject_name || '',
          day: assignment.day || 'Monday - Friday',
          start_time: assignment.start_time,
          late_after: assignment.late_after,
          end_time: assignment.end_time || null,
        }));
      }

      const primary = assignments[0] || {};
      return res.json({
        ok: true,
        user: { ...req.user, assignments },
        role: req.user.role,
        full_name: req.user.full_name,
        user_id: uid,
        assignments,
        assignment_id: primary.id || null,
        section_name: primary.section_name || null,
        subject_name: primary.subject_name || null,
        section_id: primary.section_id || null,
      });
    } catch (err) {
      next(err);
    }
  },

  /**
   * Logout handler
   */
  async logout(req, res, next) {
    try {
      const token = extractToken(req);
      if (token) await revokeSessionToken(token);
      if (req.user && req.user.session_id) {
        await authStateService.expireSessionActivity(req.user.session_id);
      }
      if (req.user && req.user.linked_session_id &&
          req.user.linked_session_id !== req.user.session_id) {
        await authStateService.expireSessionActivity(req.user.linked_session_id);
      }
      if (req.user && req.user.role === 'Teacher') {
        attendanceSessionService.endSessionsForTeacher(req.user.id || req.user.user_id);
      }
      return res.json({ ok: true, message: 'Logged out successfully.' });
    } catch (err) {
      next(err);
    }
  },

  async activity(req, res, next) {
    try {
      if (!req.user || !req.user.session_id) {
        return res.status(401).json({ error: 'A valid session is required.' });
      }
      await authStateService.recordSessionActivity(req.user.session_id);
      if (req.user.linked_session_id &&
          req.user.linked_session_id !== req.user.session_id) {
        await authStateService.recordSessionActivity(req.user.linked_session_id);
      }
      return res.json({ ok: true, expires_in: SESSION_IDLE_TIMEOUT_MS / 1000 });
    } catch (err) {
      next(err);
    }
  },

  /**
   * Secure password reset with bcrypt hashing (Teacher-only)
   */
  async resetPassword(req, res, next) {
    try {
      const { token, password } = req.body || {};
      if (typeof token !== 'string' || !token) {
        return res.status(400).json({ ok: false, error: 'This reset link is invalid or expired.' });
      }
      if (!password || typeof password !== 'string' || password.length < 8) {
        return res.status(400).json({ ok: false, error: 'Password must be at least 8 characters.' });
      }

      const resetRecord = await authStateService.getPasswordResetToken(token);
      if (!resetRecord || resetRecord.used_at || Date.parse(resetRecord.expires_at) <= Date.now()) {
        return res.status(400).json({ ok: false, error: 'This reset link is invalid or expired.' });
      }

      const { data: user, error: userError } = await supabase
        .from('users')
        .select('id, email, username, full_name, role, is_active, is_archived, password_hash')
        .eq('id', resetRecord.user_id)
        .maybeSingle();
      if (userError) throw userError;
      if (!isActiveTeacher(user)) {
        return res.status(400).json({ ok: false, error: 'This reset link is invalid or expired.' });
      }

      const rateStatus = await applyAuthRateLimits('password-reset', req, user.email || user.id, {
        ipLimit: 10,
        accountLimit: 5,
        windowSeconds: 3600,
      });
      if (!rateStatus.allowed) {
        return res.status(429).json({
          ok: false,
          error: 'Too many password reset attempts. Please wait before trying again.',
          retryAfter: rateStatus.retryAfter,
        });
      }

      if (await passwordHistoryService.isPasswordReused(password, user.id, user.password_hash)) {
        return res.status(400).json({
          ok: false,
          code: 'PASSWORD_REUSE',
          error: "You can't reuse your current password or any of your last 5 passwords. Please choose a different password.",
        });
      }

      const previousHash = await passwordHistoryService.preparePreviousPasswordHash(user.password_hash);
      const hash = await bcrypt.hash(password, 10);
      const completion = await authStateService.completePasswordReset(
        token,
        hash,
        previousHash.expectedHash,
        previousHash.legacyHistoryHash
      );
      if (completion && completion.status === 'conflict') {
        return res.status(409).json({
          ok: false,
          error: 'The account password changed while this reset was being processed. Please request a new reset link.',
        });
      }
      if (!completion || completion.status !== 'consumed' || String(completion.user_id) !== String(user.id)) {
        return res.status(400).json({ ok: false, error: 'This reset link is invalid or expired.' });
      }

      await clearLoginLockouts(user.email, user);

      let authPasswordSynced = null;
      try {
        const syncResult = await authStateService.updateSupabaseAuthPasswordByEmail(
          user.email,
          password
        );
        if (syncResult.found) authPasswordSynced = true;
      } catch (syncError) {
        authPasswordSynced = false;
        console.error('[Auth] Supabase password synchronization failed.', {
          user_id: String(user.id),
          code: getSafeErrorCode(syncError),
        });
      }

      await supabaseService.createLog({
        user_id: user.id,
        user_name: user.full_name || maskEmailForLog(user.email),
        role: user.role || 'Teacher',
        action: 'PASSWORD_RESET',
        category: 'Account Creation and Modification',
        details: 'Teacher password reset completed using an email link.',
        ip_address: req.ip,
      });

      let notificationSent = true;
      try {
        await mfaService.sendPasswordChangedEmail({
          to: user.email,
          fullName: user.full_name,
        });
      } catch (error) {
        notificationSent = false;
        logEmailFailure('Password changed notification', error);
      }

      return res.json({
        ok: true,
        notification_sent: notificationSent,
        auth_password_synced: authPasswordSynced,
        message: !notificationSent && authPasswordSynced === false
          ? 'Password reset successfully, but the notification email could not be sent and the sign-in provider could not be updated. Please contact the administrator if you cannot sign in.'
          : !notificationSent
            ? 'Password reset successfully, but the notification email could not be sent.'
            : authPasswordSynced === false
              ? 'Password reset successfully, but the sign-in provider could not be updated. Please contact the administrator if you cannot sign in.'
              : 'Password reset successfully.',
      });
    } catch (err) {
      next(err);
    }
  },
};

module.exports = authController;
