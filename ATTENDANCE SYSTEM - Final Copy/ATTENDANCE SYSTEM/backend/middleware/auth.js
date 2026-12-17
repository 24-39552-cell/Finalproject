/**
 * server/middleware/auth.js
 * Cryptographic Authentication & Role-Based Access Control (RBAC) middleware.
 * Uses HMAC-SHA256 tokens and Supabase JWT verification.
 */
const crypto = require('crypto');
const { supabase } = require('../config/supabase');
const authStateService = require('../services/authStateService');

function resolveJwtSecret() {
  const configured = String(process.env.JWT_SECRET || '').trim();
  if (configured) {
    if (process.env.NODE_ENV === 'production' && Buffer.byteLength(configured, 'utf8') < 32) {
      throw new Error('[Auth Config Error] JWT_SECRET must contain at least 32 characters in production.');
    }
    return configured;
  }
  if (process.env.NODE_ENV === 'test') {
    return crypto.randomBytes(32).toString('hex');
  }
  throw new Error('[Auth Config Error] JWT_SECRET environment variable is required and must not be empty.');
}

const JWT_SECRET = resolveJwtSecret();

function normalizeRole(role) {
  const value = String(role || '').trim().toLowerCase();
  if (value === 'administrator' || value === 'admin') return 'Administrator';
  if (value === 'teacher') return 'Teacher';
  return null;
}

async function revokeSessionToken(token) {
  if (typeof token === 'string' && token) {
    await authStateService.revokeSessionToken(token);
  }
}

/**
 * Creates a cryptographically signed HMAC-SHA256 session token.
 */
function signSessionToken(payload, expiresInMs = 24 * 60 * 60 * 1000) {
  const issuedAt = Date.now();
  const tokenData = {
    ...payload,
    session_id: payload.session_id || crypto.randomBytes(24).toString('hex'),
    exp: issuedAt + expiresInMs,
    iat: issuedAt,
  };
  const encodedData = Buffer.from(JSON.stringify(tokenData)).toString('base64url');
  const signature = crypto.createHmac('sha256', JWT_SECRET).update(encodedData).digest('base64url');
  return `${encodedData}.${signature}`;
}

/**
 * Verifies a signed HMAC-SHA256 session token with timing-safe comparison.
 */
function verifySessionToken(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;

  const [encodedData, signature] = parts;
  const expectedSig = crypto.createHmac('sha256', JWT_SECRET).update(encodedData).digest('base64url');

  try {
    const sigBuf = Buffer.from(signature);
    const expBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }

    const payload = JSON.parse(Buffer.from(encodedData, 'base64url').toString('utf8'));
    if (payload.purpose === 'camera_stream') {
      return null; // Stream capability tokens cannot be used as general session tokens
    }
    if (payload.exp && Date.now() >= payload.exp) {
      return null; // Expired token
    }
    return payload;
  } catch (err) {
    return null;
  }
}

function getSupabaseSessionId(token) {
  try {
    const payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
    return typeof payload.session_id === 'string' && payload.session_id
      ? payload.session_id
      : null;
  } catch (_err) {
    return null;
  }
}

/**
 * Creates a short-lived, stream-scoped capability token for MJPEG/frame viewing.
 */
function signStreamToken({ user_id, role, deviceId }, expiresInMs = 60 * 1000) {
  const tokenData = {
    purpose: 'camera_stream',
    user_id,
    role,
    deviceId: deviceId || null,
    exp: Date.now() + expiresInMs,
    iat: Date.now(),
  };
  const encodedData = Buffer.from(JSON.stringify(tokenData)).toString('base64url');
  const signature = crypto.createHmac('sha256', JWT_SECRET).update(encodedData).digest('base64url');
  return `${encodedData}.${signature}`;
}

/**
 * Verifies a short-lived camera stream capability token.
 */
function verifyStreamToken(token, expectedDeviceId = null) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;

  const [encodedData, signature] = parts;
  const expectedSig = crypto.createHmac('sha256', JWT_SECRET).update(encodedData).digest('base64url');

  try {
    const sigBuf = Buffer.from(signature);
    const expBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }

    const payload = JSON.parse(Buffer.from(encodedData, 'base64url').toString('utf8'));
    if (payload.purpose !== 'camera_stream') {
      return null;
    }
    if (payload.exp && Date.now() > payload.exp) {
      return null;
    }
    if (expectedDeviceId && payload.deviceId && payload.deviceId !== expectedDeviceId) {
      return null;
    }
    const role = normalizeRole(payload.role);
    if (role !== 'Teacher' && role !== 'Administrator') {
      return null;
    }
    return { ...payload, role };
  } catch (err) {
    return null;
  }
}

/**
 * Extracts authentication token from request headers.
 * Supports Authorization Bearer, X-Session-Token, and X-Access-Token.
 * Query-string bearer tokens are intentionally rejected.
 */
function extractToken(req) {
  const headers = req.headers || {};
  const authHeader = headers.authorization || headers.Authorization;
  if (authHeader && typeof authHeader === 'string') {
    const parts = authHeader.split(' ');
    if (parts.length === 2 && /^Bearer$/i.test(parts[0])) {
      return parts[1].trim();
    }
    return authHeader.trim();
  }
  return headers['x-session-token'] || headers['x-access-token'] || null;
}

function getJwtIssuedAtMs(token) {
  try {
    const payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
    if (Number.isFinite(Number(payload.auth_time))) {
      return Number(payload.auth_time) * 1000;
    }
    return Number.isFinite(Number(payload.iat)) ? Number(payload.iat) * 1000 : NaN;
  } catch (_error) {
    return NaN;
  }
}

/**
 * Validates request authentication.
 * Handles HMAC signed tokens, Supabase JWT tokens, and legacy tokens.
 */
async function authenticateToken(req, res, next) {
  req.authFailureCode = null;
  const token = extractToken(req);

  if (!token) {
    req.user = null;
    return next();
  }

  try {
    if (await authStateService.isSessionTokenRevoked(token)) {
      req.user = null;
      return next();
    }

    // 1. Check if token is our HMAC signed session token (encoded.signature)
    const localPayload = verifySessionToken(token);
    if (localPayload) {
      const role = normalizeRole(localPayload.role);
      if (!role) {
        req.user = null;
        return next();
      }
      if (role === 'Administrator' && localPayload.mfa !== true) {
        req.user = null;
        return next();
      }
      if (!localPayload.session_id) {
        req.user = null;
        req.authFailureCode = 'SESSION_REAUTH_REQUIRED';
        return next();
      }
      if (await authStateService.isUserSessionRevoked(
        localPayload.user_id || localPayload.id,
        localPayload.iat
      )) {
        req.user = null;
        return next();
      }
      if (!await authStateService.isSessionActivityActive(localPayload.session_id)) {
        req.user = null;
        req.authFailureCode = 'SESSION_TIMEOUT';
        return next();
      }
      req.user = {
        id: localPayload.user_id || localPayload.id,
        user_id: localPayload.user_id || localPayload.id,
        email: localPayload.email,
        full_name: localPayload.full_name,
        role,
        mfa: localPayload.mfa === true,
        assignments: localPayload.assignments || [],
        session_id: localPayload.session_id,
        linked_session_id: localPayload.linked_session_id || null,
        token,
      };
      return next();
    }

    // 2. Check if token is a 3-part Supabase JWT (header.payload.signature)
    if (token.split('.').length === 3) {
      const { data, error } = await supabase.auth.getUser(token);
      if (!error && data && data.user && data.user.email) {
        const { data: userProfile } = await supabase
          .from('users')
          .select('id, email, full_name, role, is_active')
          .ilike('email', data.user.email)
          .maybeSingle();

        if (!userProfile) {
          req.user = null;
          return next();
        }
        if (userProfile.is_active === false || userProfile.is_active === 0) {
          req.user = null;
          return next();
        }
        if (await authStateService.isUserSessionRevoked(
          userProfile.id,
          getJwtIssuedAtMs(token)
        )) {
          req.user = null;
          return next();
        }
        const sessionId = getSupabaseSessionId(token);
        if (!sessionId) {
          req.user = null;
          req.authFailureCode = 'SESSION_REAUTH_REQUIRED';
          return next();
        }
        if (!await authStateService.isSessionActivityActive(sessionId)) {
          req.user = null;
          req.authFailureCode = 'SESSION_TIMEOUT';
          return next();
        }
        const role = normalizeRole(userProfile.role);
        if (!role || role === 'Administrator') {
          req.user = null;
          return next();
        }
        req.user = {
          id: userProfile.id,
          user_id: userProfile.id,
          auth_id: data.user.id,
          email: data.user.email,
          ...userProfile,
          role,
          session_id: sessionId,
          linked_session_id: sessionId,
          token,
        };
        return next();
      }
    }

    req.user = null;
    return next();
  } catch (err) {
    console.warn('[Auth Middleware] Verification warning:', err.message);
    req.user = null;
    req.authFailureCode = 'AUTH_SERVICE_UNAVAILABLE';
    return next();
  }
}

function rejectUnauthorized(req, res, message) {
  if (req.authFailureCode === 'SESSION_TIMEOUT') {
    return res.status(401).json({
      code: 'SESSION_TIMEOUT',
      error: 'Your session expired due to inactivity.',
    });
  }
  if (req.authFailureCode === 'SESSION_REAUTH_REQUIRED') {
    return res.status(401).json({
      code: 'SESSION_REAUTH_REQUIRED',
      error: 'Please sign in again to continue.',
    });
  }
  if (req.authFailureCode === 'AUTH_SERVICE_UNAVAILABLE') {
    return res.status(503).json({
      code: 'AUTH_SERVICE_UNAVAILABLE',
      error: 'Authentication could not be verified. Please try again.',
    });
  }
  return res.status(401).json({ error: message });
}

/**
 * Strict authentication guard: rejects unauthenticated requests with 401
 */
function requireAuth(req, res, next) {
  if (!req.user) {
    return rejectUnauthorized(req, res, 'Unauthorized: Authentication required.');
  }
  next();
}

/**
 * Strict role guard: requires Administrator role
 */
function requireAdmin(req, res, next) {
  if (!req.user) {
    return rejectUnauthorized(req, res, 'Unauthorized.');
  }
  if (req.user.role !== 'Administrator') {
    return res.status(403).json({ error: 'Forbidden.' });
  }
  if (req.user.mfa !== true) {
    return res.status(401).json({ error: 'Unauthorized.' });
  }
  next();
}

/**
 * Strict role guard: requires Teacher or Administrator role
 */
function requireTeacher(req, res, next) {
  if (!req.user) {
    return rejectUnauthorized(req, res, 'Unauthorized: Authentication required.');
  }
  if (req.user.role !== 'Teacher' && req.user.role !== 'Administrator') {
    return res.status(403).json({ error: 'Forbidden: Teacher privileges required.' });
  }
  next();
}

function requireTeacherOnly(req, res, next) {
  if (!req.user) {
    return rejectUnauthorized(req, res, 'Unauthorized: Authentication required.');
  }
  if (req.user.role !== 'Teacher') {
    return res.status(403).json({ error: 'Forbidden: Teacher privileges required.' });
  }
  next();
}

module.exports = {
  signSessionToken,
  verifySessionToken,
  signStreamToken,
  verifyStreamToken,
  extractToken,
  authenticateToken,
  requireAuth,
  requireAdmin,
  requireTeacher,
  requireTeacherOnly,
  revokeSessionToken,
  getSupabaseSessionId,
};
