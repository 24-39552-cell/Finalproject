/**
 * server/controllers/authController.js
 * User authentication and session verification using Express + Supabase.
 * Secured with bcrypt hashing and HMAC signed session tokens.
 */
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { supabase, createAuthClient } = require('../config/supabase');
const supabaseService = require('../services/supabaseService');
const mfaService = require('../services/mfaService');
const { signSessionToken, revokeSessionToken, extractToken } = require('../middleware/auth');

function normalizeRole(role) {
  const value = String(role || '').trim().toLowerCase();
  if (value === 'administrator' || value === 'admin') return 'Administrator';
  if (value === 'teacher') return 'Teacher';
  return null;
}

function normalizeLoginRole(role) {
  const value = String(role || '').trim().toLowerCase();
  if (value === 'admin') return 'Administrator';
  if (value === 'teacher') return 'Teacher';
  return null;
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
  const fallbackEmail = stripSurroundingQuotes(
    process.env.ADMIN_OTP_EMAIL || process.env.ADMIN_EMAIL || ''
  );
  const email = configuredEmail || fallbackEmail;
  return email.includes('@') ? email : null;
}

function logAuthentication({ user, identifier, role, action, result, details, req }) {
  return supabaseService.createLog({
    user_id: user ? user.id : null,
    user_name: user ? (user.full_name || user.email || identifier) : 'Unrecognized account',
    role: (user && normalizeRole(user.role)) || role || 'Unknown',
    action,
    category: 'Authentication',
    details,
    result,
    ip_address: req.ip,
  });
}

// --- Account Lockout Tracker (Server-side) ---
// Exactly 5 consecutive failed attempts locks for exactly 60 seconds
const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_DURATION_MS = 60 * 1000; // Exactly 60 seconds

const loginLockouts = new Map();

function getLockoutKey(identifier, req) {
  const user = String(identifier || '').trim().toLowerCase();
  if (user) return `user:${user}`;
  const ip = String(req && (req.headers['x-forwarded-for'] || req.socket?.remoteAddress || req.ip || '')).trim();
  return ip ? `ip:${ip}` : 'unknown';
}

function checkLockout(identifier, req) {
  const key = getLockoutKey(identifier, req);
  const now = Date.now();
  const record = loginLockouts.get(key);
  if (!record) return { locked: false, attempts: 0, remainingSeconds: 0 };

  if (record.lockedUntil && record.lockedUntil > now) {
    const remainingSeconds = Math.max(1, Math.ceil((record.lockedUntil - now) / 1000));
    return { locked: true, attempts: MAX_FAILED_ATTEMPTS, remainingSeconds };
  }

  if (record.lockedUntil && record.lockedUntil <= now) {
    // 60-second cooldown expired -> automatically unlock & reset
    loginLockouts.delete(key);
    return { locked: false, attempts: 0, remainingSeconds: 0 };
  }

  return { locked: false, attempts: record.attempts || 0, remainingSeconds: 0 };
}

function recordFailedLogin(identifier, req) {
  const key = getLockoutKey(identifier, req);
  const now = Date.now();
  let record = loginLockouts.get(key);
  if (!record || (record.lockedUntil && record.lockedUntil <= now)) {
    record = { attempts: 0, lockedUntil: null };
  }

  record.attempts = (record.attempts || 0) + 1;
  if (record.attempts >= MAX_FAILED_ATTEMPTS) {
    record.attempts = MAX_FAILED_ATTEMPTS;
    record.lockedUntil = now + LOCKOUT_DURATION_MS; // Exactly 60 seconds
    loginLockouts.set(key, record);
    return { locked: true, attempts: MAX_FAILED_ATTEMPTS, remainingSeconds: 60 };
  }

  loginLockouts.set(key, record);
  return { locked: false, attempts: record.attempts, remainingAttempts: Math.max(0, MAX_FAILED_ATTEMPTS - record.attempts) };
}

function clearLoginLockout(identifier, req) {
  const key = getLockoutKey(identifier, req);
  loginLockouts.delete(key);
}

async function checkLockoutShared(identifier, req) {
  const local = checkLockout(identifier, req);
  if (local.locked || local.attempts > 0) return local;

  if (process.env.NODE_ENV !== 'test' && supabase && typeof supabase.from === 'function') {
    try {
      const keyHash = crypto.createHash('sha256').update(getLockoutKey(identifier, req)).digest('hex');
      const sinceIso = new Date(Date.now() - LOCKOUT_DURATION_MS).toISOString();
      const { data } = await supabase
        .from('system_logs')
        .select('action, created_at')
        .eq('category', 'Authentication')
        .eq('details', `lockout:${keyHash}`)
        .gte('created_at', sinceIso)
        .order('created_at', { ascending: false })
        .limit(MAX_FAILED_ATTEMPTS);

      if (Array.isArray(data) && data.length > 0) {
        let consecutiveFails = 0;
        let latestFailMs = 0;
        for (const row of data) {
          if (row.action === 'LOGIN_CLEARED') break;
          if (row.action === 'LOGIN_FAILED') {
            if (!latestFailMs && row.created_at) latestFailMs = Date.parse(row.created_at) || 0;
            consecutiveFails += 1;
          }
        }
        if (consecutiveFails >= MAX_FAILED_ATTEMPTS && latestFailMs) {
          const lockedUntil = latestFailMs + LOCKOUT_DURATION_MS;
          if (lockedUntil > Date.now()) {
            const remainingSeconds = Math.max(1, Math.ceil((lockedUntil - Date.now()) / 1000));
            loginLockouts.set(getLockoutKey(identifier, req), { attempts: MAX_FAILED_ATTEMPTS, lockedUntil });
            return { locked: true, attempts: MAX_FAILED_ATTEMPTS, remainingSeconds };
          }
        } else if (consecutiveFails > 0) {
          loginLockouts.set(getLockoutKey(identifier, req), { attempts: consecutiveFails, lockedUntil: null });
          return { locked: false, attempts: consecutiveFails, remainingSeconds: 0 };
        }
      }
    } catch (_err) {}
  }
  return local;
}

function persistLockoutEvent(identifier, req, action) {
  if (process.env.NODE_ENV === 'test' || !supabase || typeof supabase.from !== 'function') return;
  const keyHash = crypto.createHash('sha256').update(getLockoutKey(identifier, req)).digest('hex');
  Promise.resolve(
    supabase.from('system_logs').insert([{
      user_id: null,
      user_name: 'Auth Rate Control',
      role: 'System',
      action,
      category: 'Authentication',
      details: `lockout:${keyHash}`,
      result: action === 'LOGIN_CLEARED' ? 'Success' : 'Failure',
    }])
  ).catch(() => {});
}

const forgotCooldowns = new Map();
const FORGOT_COOLDOWN_MS = 60 * 1000;

async function getForgotCooldownRemaining(email) {
  const now = Date.now();
  const lastSentAt = forgotCooldowns.get(email) || 0;
  if (lastSentAt && (now - lastSentAt) < FORGOT_COOLDOWN_MS) {
    return Math.max(1, Math.ceil((FORGOT_COOLDOWN_MS - (now - lastSentAt)) / 1000));
  }
  if (process.env.NODE_ENV !== 'test' && supabase && typeof supabase.from === 'function') {
    try {
      const emailHash = crypto.createHash('sha256').update(email).digest('hex');
      const sinceIso = new Date(now - FORGOT_COOLDOWN_MS).toISOString();
      const { data } = await supabase
        .from('system_logs')
        .select('created_at')
        .eq('action', 'FORGOT_PASSWORD_COOLDOWN')
        .eq('details', emailHash)
        .gte('created_at', sinceIso)
        .order('created_at', { ascending: false })
        .limit(1);
      if (Array.isArray(data) && data[0] && data[0].created_at) {
        const ts = Date.parse(data[0].created_at);
        if (Number.isFinite(ts) && (now - ts) < FORGOT_COOLDOWN_MS) {
          forgotCooldowns.set(email, ts);
          return Math.max(1, Math.ceil((FORGOT_COOLDOWN_MS - (now - ts)) / 1000));
        }
      }
    } catch (_err) {}
  }
  return 0;
}

function recordForgotCooldown(email) {
  forgotCooldowns.set(email, Date.now());
  if (process.env.NODE_ENV !== 'test' && supabase || typeof supabase?.from === 'function') {
    if (process.env.NODE_ENV !== 'test' && supabase && typeof supabase.from === 'function') {
      const emailHash = crypto.createHash('sha256').update(email).digest('hex');
      Promise.resolve(
        supabase.from('system_logs').insert([{
          user_id: null,
          user_name: 'Password Reset Cooldown',
          role: 'System',
          action: 'FORGOT_PASSWORD_COOLDOWN',
          category: 'Authentication',
          details: emailHash,
          result: 'Success',
        }])
      ).catch(() => {});
    }
  }
}

function resolveAllowedResetOrigins() {
  const allowedOrigins = (process.env.ALLOWED_ORIGINS || 'http://localhost:3000,http://127.0.0.1:3000,http://localhost:5500,http://127.0.0.1:5500')
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean);

  const prioritizedOrigins = [
    stripSurroundingQuotes(process.env.PUBLIC_APP_URL || process.env.APP_ORIGIN || ''),
    process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : '',
    process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : '',
  ].filter(Boolean);

  for (let i = prioritizedOrigins.length - 1; i >= 0; i--) {
    try {
      const parsed = new URL(prioritizedOrigins[i]);
      if (!allowedOrigins.includes(parsed.origin)) {
        allowedOrigins.unshift(parsed.origin);
      }
    } catch (_err) {}
  }

  const defaultOrigin = allowedOrigins[0] || 'http://localhost:3000';
  return { defaultOrigin, allowedOrigins };
}

const authController = {
  /**
   * Status check for account lockout (prevents bypass on refresh / new tab)
   */
  async lockoutStatus(req, res) {
    const { identifier } = req.query;
    const lockStatus = await checkLockoutShared(identifier, req);
    return res.json({
      ok: true,
      locked: lockStatus.locked,
      attempts: lockStatus.attempts,
      remainingSeconds: lockStatus.remainingSeconds
    });
  },

  /**
   * User login handler (supports username or email)
   */
  async login(req, res, next) {
    try {
      const { username, password, email, loginRole: requestedRole } = req.body || {};
      const loginRole = normalizeLoginRole(requestedRole);
      const rawIdentifier = email || username || '';
      const identifier = typeof rawIdentifier === 'string' ? rawIdentifier.trim() : '';
      const configuredAdminIdentifier = isConfiguredAdminIdentifier(identifier);

      if (!loginRole) {
        return res.status(400).json({ ok: false, error: 'A valid loginRole ("teacher" or "admin") is required.' });
      }
      if (!identifier || typeof password !== 'string' || !password) {
        return res.status(400).json({ ok: false, error: 'Email or username and password are required.' });
      }

      // Check server-side account lockout (60-second cooldown)
      const lockStatus = await checkLockoutShared(identifier, req);
      if (lockStatus.locked) {
        return res.status(429).json({
          ok: false,
          locked: true,
          attempts: MAX_FAILED_ATTEMPTS,
          retryAfter: lockStatus.remainingSeconds,
          remainingSeconds: lockStatus.remainingSeconds,
          error: `Account temporarily locked due to 5 failed login attempts. Please wait ${lockStatus.remainingSeconds} seconds.`
        });
      }

      const handleFailedAuth = async (errMsg, user) => {
        const failStatus = recordFailedLogin(identifier, req);
        persistLockoutEvent(identifier, req, 'LOGIN_FAILED');
        await logAuthentication({
          user,
          identifier,
          role: loginRole,
          action: 'LOGIN_FAILED',
          result: 'Failure',
          details: `${loginRole} login failed.`,
          req
        });
        if (failStatus.locked) {
          return res.status(429).json({
            ok: false,
            locked: true,
            attempts: MAX_FAILED_ATTEMPTS,
            retryAfter: 60,
            remainingSeconds: 60,
            error: 'Account temporarily locked due to 5 failed login attempts. Please wait 60 seconds.'
          });
        }
        return res.status(401).json({
          ok: false,
          error: errMsg || 'Invalid email or password.',
          attempts: failStatus.attempts,
          remainingAttempts: failStatus.remainingAttempts
        });
      };

      if (loginRole === 'Teacher' && configuredAdminIdentifier) {
        await logAuthentication({
          user: {
            id: null,
            role: 'Administrator',
            full_name: 'System Administrator'
          },
          identifier,
          role: 'Administrator',
          action: 'LOGIN_FAILED',
          result: 'Failure',
          details: 'Administrator account rejected from Teacher login.',
          req
        });
        return res.status(403).json({
          ok: false,
          roleMismatch: true,
          error: "Please use 'Log in as admin?' to sign in with an administrator account."
        });
      }

      if (loginRole === 'Administrator' &&
          configuredAdminIdentifier &&
          hasConfiguredAdminPassword(password)) {
        const targetEmail = resolveConfiguredAdminEmail(identifier);
        if (!targetEmail) {
          await logAuthentication({
            user: {
              id: null,
              role: 'Administrator',
              full_name: 'System Administrator'
            },
            identifier,
            role: 'Administrator',
            action: 'LOGIN_FAILED',
            result: 'Failure',
            details: 'Administrator login failed because no OTP email address is configured.',
            req
          });
          return res.status(503).json({
            ok: false,
            error: 'Administrator verification email address is not configured.'
          });
        }

        clearLoginLockout(identifier, req);
        persistLockoutEvent(identifier, req, 'LOGIN_CLEARED');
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
        try {
          const mfaSession = await mfaService.createMfaSession({
            user: adminUser,
            role: 'Administrator',
            email: targetEmail,
            fullName: adminUser.full_name,
            clientIp: req.ip
          });
          return res.json({ ok: true, ...mfaSession });
        } catch (emailError) {
          console.error('[MFA Error] Configured administrator OTP delivery failed:', {
            code: emailError.code || emailError.name
          });
          await logAuthentication({
            user: adminUser,
            identifier,
            role: 'Administrator',
            action: 'LOGIN_FAILED',
            result: 'Failure',
            details: 'Administrator login failed because verification email delivery was unavailable.',
            req
          });
          return res.status(503).json({
            ok: false,
            error: 'Administrator verification email could not be sent. Check the Resend SMTP configuration and verified sender address.'
          });
        }
      }

      const user = await supabaseService.getUserByUsernameOrEmail(identifier);
      if (!user) {
        return handleFailedAuth('Invalid email or password.');
      }

      if (user.is_archived === true) {
        await logAuthentication({
          user,
          identifier,
          role: loginRole,
          action: 'LOGIN_FAILED',
          result: 'Failure',
          details: `${loginRole} login failed for an archived account.`,
          req
        });
        return res.status(403).json({ ok: false, error: 'Your account has been archived. Please contact the administrator.' });
      }

      if (user.is_active === false || user.is_active === 0) {
        await logAuthentication({
          user,
          identifier,
          role: loginRole,
          action: 'LOGIN_FAILED',
          result: 'Failure',
          details: `${loginRole} login failed for an inactive account.`,
          req
        });
        return res.status(403).json({ ok: false, error: 'Your account has been deactivated. Please contact the administrator.' });
      }

      const role = normalizeRole(user.role);
      if (!role) {
        await logAuthentication({
          user,
          identifier,
          role: loginRole,
          action: 'LOGIN_FAILED',
          result: 'Failure',
          details: `${loginRole} login failed for an unauthorized account role.`,
          req
        });
        return res.status(403).json({ ok: false, error: 'Your account role is not authorized to sign in.' });
      }

      let authenticated = false;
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
            authenticated = true;
            authAccessToken = data.session.access_token || null;
            authRefreshToken = data.session.refresh_token || null;
          }
        } catch (_authError) {
          // Check the Supabase profile hash below when Auth has not been synchronized.
        }
      }

      if (!authenticated && user.password_hash) {
        if (user.password_hash.startsWith('$2a$') || user.password_hash.startsWith('$2b$')) {
          authenticated = bcrypt.compareSync(password, user.password_hash);
        } else {
          const sha256 = crypto.createHash('sha256').update(password).digest('hex');
          authenticated = user.password_hash === sha256;
          if (authenticated) {
            try {
              const upgradedHash = bcrypt.hashSync(password, 10);
              await supabase.from('users').update({ password_hash: upgradedHash }).eq('id', user.id);
            } catch (upgradeError) {
              console.warn('[Auth] Legacy password hash upgrade failed:', upgradeError.message);
            }
          }
        }
      }

      if (!authenticated) {
        return handleFailedAuth('Invalid email or password.', user);
      }

      if (role !== loginRole) {
        await logAuthentication({
          user,
          identifier,
          role: loginRole,
          action: 'LOGIN_FAILED',
          result: 'Failure',
          details: `${loginRole} login rejected because the account has a different role.`,
          req
        });
        const error = role === 'Administrator'
          ? "Please use 'Log in as admin?' to sign in with an administrator account."
          : 'This account does not have administrator privileges.';
        return res.status(403).json({ ok: false, roleMismatch: true, error });
      }

      clearLoginLockout(identifier, req);
      persistLockoutEvent(identifier, req, 'LOGIN_CLEARED');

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

      if (role === 'Administrator') {
        try {
          const mfaSession = await mfaService.createMfaSession({
            user: sessionUser,
            role,
            email: user.email,
            fullName: user.full_name,
            clientIp: req.ip
          });
          return res.json({ ok: true, ...mfaSession });
        } catch (emailError) {
          console.error('[MFA Error] Administrator OTP delivery failed:', {
            code: emailError.code || emailError.name
          });
          await logAuthentication({
            user,
            identifier,
            role,
            action: 'LOGIN_FAILED',
            result: 'Failure',
            details: 'Administrator login failed because verification email delivery was unavailable.',
            req
          });
          return res.status(503).json({
            ok: false,
            error: 'Administrator verification email could not be sent. Check the Resend SMTP configuration and verified sender address.'
          });
        }
      }

      const sessionToken = signSessionToken({
        user_id: user.id,
        role,
        full_name: user.full_name,
        email: user.email,
        assignments: teacherAssignments || []
      });
      await logAuthentication({
        user,
        identifier,
        role,
        action: 'LOGIN_SUCCESS',
        result: 'Success',
        details: 'Teacher signed in successfully.',
        req
      });

      return res.json({
        ok: true,
        user_id: user.id,
        email: user.email,
        full_name: user.full_name,
        role,
        token: sessionToken,
        auth_access_token: authAccessToken,
        auth_refresh_token: authRefreshToken,
        assignments: teacherAssignments || [],
        section_name: sessionUser.section_name,
        section_id: sessionUser.section_id,
        subject_name: sessionUser.subject_name,
        assignment_id: sessionUser.assignment_id,
      });
    } catch (err) {
      next(err);
    }
  },

  /**
   * Verify 6-digit OTP code submitted on OTP Verification Page
   */
  async verifyOtp(req, res, next) {
    try {
      const { mfa_ticket, otp } = req.body || {};
      if (!mfa_ticket || !otp) {
        return res.status(400).json({ ok: false, error: 'Verification ticket and 6-digit OTP code are required.' });
      }

      const result = await mfaService.verifyOtp(mfa_ticket, otp);
      if (!result.ok) {
        const statusCode = result.locked ? 429 : 400;
        return res.status(statusCode).json(result);
      }

      const { user, role, email, fullName } = result;
      if (role !== 'Administrator' || !user || normalizeRole(user.role) !== 'Administrator') {
        return res.status(403).json({ ok: false, error: 'OTP verification is restricted to administrator accounts.' });
      }

      const sessionToken = signSessionToken({
        user_id: user.id,
        role,
        full_name: fullName || user.full_name,
        email: email || user.email,
      });

      await logAuthentication({
        user,
        identifier: email || user.email,
        role,
        action: 'ADMIN_LOGIN_SUCCESS',
        result: 'Success',
        details: 'Administrator sign-in verified successfully.',
        req
      });

      return res.json({
        ok: true,
        user_id: user.id,
        email: email || user.email,
        full_name: fullName || user.full_name,
        role,
        token: sessionToken,
        auth_access_token: user.auth_access_token || null,
        auth_refresh_token: user.auth_refresh_token || null,
        assignments: user.assignments || [],
        section_name: user.section_name || null,
        section_id: user.section_id || null,
        subject_name: user.subject_name || null,
        assignment_id: user.assignment_id || null,
      });
    } catch (err) {
      next(err);
    }
  },

  /**
   * Resend 6-digit OTP with strict 60-second cooldown
   */
  async resendOtp(req, res, next) {
    try {
      const { mfa_ticket } = req.body || {};
      if (!mfa_ticket) {
        return res.status(400).json({ ok: false, error: 'Verification ticket is required.' });
      }

      let result;
      try {
        result = await mfaService.resendOtp(mfa_ticket, req.ip);
      } catch (emailError) {
        console.error('[MFA Error] Administrator OTP resend failed:', {
          code: emailError.code || emailError.name
        });
        return res.status(503).json({
          ok: false,
          error: 'Administrator verification email could not be sent. Check the Resend SMTP configuration and verified sender address.'
        });
      }
      if (!result.ok) {
        const statusCode = result.cooldown ? 429 : 400;
        return res.status(statusCode).json(result);
      }

      return res.json(result);
    } catch (err) {
      next(err);
    }
  },

  /**
   * Retrieve active MFA session info (masked email, remaining seconds, remaining attempts)
   */
  async mfaStatus(req, res, next) {
    try {
      const ticket = req.query.ticket || (req.body && req.body.mfa_ticket);
      const status = mfaService.getSessionStatus(ticket);
      if (!status) {
        return res.status(404).json({ ok: false, error: 'Verification session not found or expired.' });
      }
      return res.json({ ok: true, status });
    } catch (err) {
      next(err);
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
      if (token) revokeSessionToken(token);
      return res.json({ ok: true, message: 'Logged out successfully.' });
    } catch (err) {
      next(err);
    }
  },

  /**
   * Password reset request
   */
  async forgotPassword(req, res, next) {
    try {
      const { email, redirect_to: redirectToInput } = req.body || {};
      const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
      if (!cleanEmail || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(cleanEmail)) {
        return res.status(400).json({ error: 'Please enter a valid email address.' });
      }

      const remainingCooldown = await getForgotCooldownRemaining(cleanEmail);
      if (remainingCooldown > 0) {
        return res.status(429).json({
          error: `Please wait ${remainingCooldown} seconds before requesting another password reset email.`,
          retryAfter: remainingCooldown,
        });
      }

      const genericSuccessPayload = {
        ok: true,
        message: 'If an account with that email exists, a password reset link has been sent. Please check your Gmail (including spam folder).'
      };

      const user = await supabaseService.getUserByUsernameOrEmail(cleanEmail);
      if (!user || user.is_active === false || user.is_active === 0 || user.is_archived === true) {
        recordForgotCooldown(cleanEmail);
        return res.json(genericSuccessPayload);
      }

      const targetEmail = String(user.email || cleanEmail).trim().toLowerCase();

      const { defaultOrigin, allowedOrigins } = resolveAllowedResetOrigins();
      let redirectTo = `${defaultOrigin}/reset-password.html`;
      if (typeof redirectToInput === 'string' && /^https?:\/\//i.test(redirectToInput.trim())) {
        try {
          const parsedRedirect = new URL(redirectToInput.trim());
          if (allowedOrigins.includes(parsedRedirect.origin) && parsedRedirect.pathname.endsWith('/reset-password.html')) {
            redirectTo = `${parsedRedirect.origin}${parsedRedirect.pathname}`;
          }
        } catch (_urlErr) {}
      }

      const db = typeof supabaseService.getAdminClient === 'function' ? supabaseService.getAdminClient() : supabase;

      // Ensure user exists in Supabase Auth without creating duplicate public.users rows
      try {
        const { error: createAuthErr } = await db.auth.admin.createUser({
          email: targetEmail,
          password: crypto.randomBytes(16).toString('hex') + 'A1!',
          email_confirm: true,
          user_metadata: {
            full_name: user.full_name || '',
            role: user.role || 'Teacher',
          },
        });
        if (createAuthErr && !/already.*registered|already.*exists/i.test(createAuthErr.message || '')) {
          console.warn('[ForgotPassword] Auth sync warning:', createAuthErr.message);
        }
      } catch (_syncErr) {}

      let sent = false;
      let deliveryError = null;

      try {
        const { data: linkData, error: linkErr } = await db.auth.admin.generateLink({
          type: 'recovery',
          email: targetEmail,
          options: { redirectTo },
        });
        const actionLink = linkData && linkData.properties && linkData.properties.action_link;
        if (!linkErr && actionLink) {
          await mfaService.sendPasswordResetEmail({
            to: targetEmail,
            fullName: user.full_name,
            resetLink: actionLink,
          });
          sent = true;
        } else if (linkErr) {
          deliveryError = linkErr;
        }
      } catch (smtpErr) {
        deliveryError = smtpErr;
        console.warn('[ForgotPassword] Custom SMTP delivery failed, falling back to Supabase mailer:', smtpErr.message);
      }

      if (!sent) {
        const authClient = createAuthClient();
        const { error: recoverErr } = await authClient.auth.resetPasswordForEmail(targetEmail, { redirectTo });
        if (recoverErr) {
          if (recoverErr.status === 429 || /rate limit|once every 60/i.test(recoverErr.message || '')) {
            return res.status(429).json({
              error: 'For security, you can only request a password reset once every 60 seconds. Please check your inbox or wait before trying again.',
              retryAfter: 60,
            });
          }
          console.error('[ForgotPassword] Recovery email delivery failed:', {
            smtpError: deliveryError ? deliveryError.message : null,
            supabaseError: recoverErr.message || null,
          });
          return res.status(503).json({
            error: 'Unable to send password reset email right now. Please try again later or contact the school administrator.'
          });
        }
      }

      recordForgotCooldown(cleanEmail);
      if (targetEmail !== cleanEmail) {
        recordForgotCooldown(targetEmail);
      }
      return res.json(genericSuccessPayload);
    } catch (err) {
      next(err);
    }
  },

  /**
   * Secure password reset with bcrypt hashing
   */
  async resetPassword(req, res, next) {
    try {
      const { email, password } = req.body;
      if (!email || typeof email !== 'string') {
        return res.status(400).json({ error: 'Valid email required.' });
      }
      if (!password || typeof password !== 'string' || password.length < 8) {
        return res.status(400).json({ error: 'Password must be at least 8 characters.' });
      }

      const recoveryToken = extractToken(req);
      if (!recoveryToken || recoveryToken.split('.').length !== 3) {
        return res.status(401).json({ error: 'A valid password recovery session is required.' });
      }
      const { data: recoveryUser, error: recoveryError } = await supabase.auth.getUser(recoveryToken);
      if (recoveryError || !recoveryUser || !recoveryUser.user ||
        String(recoveryUser.user.email || '').toLowerCase() !== email.trim().toLowerCase()) {
        return res.status(401).json({ error: 'Password recovery session is invalid or expired.' });
      }

      const user = await supabaseService.getUserByUsernameOrEmail(email.trim());
      if (!user) {
        return res.status(404).json({ error: 'Staff account not found.' });
      }

      const db = typeof supabaseService.getAdminClient === 'function' ? supabaseService.getAdminClient() : supabase;
      const hash = bcrypt.hashSync(password, 10);
      const { error: updateErr } = await db
        .from('users')
        .update({ password_hash: hash, updated_at: new Date().toISOString() })
        .eq('id', user.id);

      if (updateErr) throw updateErr;

      await supabaseService.createLog({
        user_id: user.id,
        user_name: user.full_name || email,
        role: user.role || 'Staff',
        action: 'PASSWORD_RESET',
        category: 'Account Creation and Modification',
        details: `Password reset for ${user.full_name || email}.`,
        ip_address: req.ip,
      });

      return res.json({ ok: true, message: 'Password reset successfully.' });
    } catch (err) {
      next(err);
    }
  },
};

module.exports = authController;
