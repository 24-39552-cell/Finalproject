/**
 * server/middleware/auth.js
 * Cryptographic Authentication & Role-Based Access Control (RBAC) middleware.
 * Uses HMAC-SHA256 tokens and Supabase JWT verification.
 */
const crypto = require('crypto');
const { supabase } = require('../config/supabase');

function resolveJwtSecret() {
  const configured = String(process.env.JWT_SECRET || '').trim();
  if (configured) {
    return configured;
  }
  if (process.env.NODE_ENV === 'test') {
    return crypto.randomBytes(32).toString('hex');
  }
  throw new Error('[Auth Config Error] JWT_SECRET environment variable is required and must not be empty.');
}

const JWT_SECRET = resolveJwtSecret();

const revokedSessionTokens = new Set();
const MAX_LOCAL_REVOCATIONS = 5000;

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

function normalizeRole(role) {
  const value = String(role || '').trim().toLowerCase();
  if (value === 'administrator' || value === 'admin') return 'Administrator';
  if (value === 'teacher') return 'Teacher';
  return null;
}

function revokeSessionToken(token) {
  if (typeof token !== 'string' || !token) return;
  const tokenHash = hashToken(token);
  if (revokedSessionTokens.size >= MAX_LOCAL_REVOCATIONS) {
    revokedSessionTokens.clear();
  }
  revokedSessionTokens.add(tokenHash);

  if (process.env.NODE_ENV !== 'test' && supabase && typeof supabase.from === 'function') {
    Promise.resolve(
      supabase.from('system_logs').insert([{
        user_id: null,
        user_name: 'Session Revocation',
        role: 'System',
        action: 'TOKEN_REVOKED',
        category: 'Authentication',
        details: tokenHash,
        result: 'Success',
      }])
    ).catch(() => {});
  }
}

async function isTokenRevoked(token) {
  const tokenHash = hashToken(token);
  if (revokedSessionTokens.has(tokenHash)) {
    return true;
  }
  if (process.env.NODE_ENV !== 'test' && supabase && typeof supabase.from === 'function') {
    try {
      const { data } = await supabase
        .from('system_logs')
        .select('id')
        .eq('action', 'TOKEN_REVOKED')
        .eq('details', tokenHash)
        .limit(1);
      if (Array.isArray(data) && data.length > 0) {
        revokedSessionTokens.add(tokenHash);
        return true;
      }
    } catch (_err) {}
  }
  return false;
}

/**
 * Creates a cryptographically signed HMAC-SHA256 session token.
 */
function signSessionToken(payload, expiresInMs = 24 * 60 * 60 * 1000) {
  const tokenData = {
    ...payload,
    exp: Date.now() + expiresInMs,
    iat: Date.now(),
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
    if (payload.exp && Date.now() > payload.exp) {
      return null; // Expired token
    }
    return payload;
  } catch (err) {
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

/**
 * Validates request authentication.
 * Handles HMAC signed tokens, Supabase JWT tokens, and legacy tokens.
 */
async function authenticateToken(req, res, next) {
  const token = extractToken(req);

  if (!token) {
    req.user = null;
    return next();
  }

  try {
    if (await isTokenRevoked(token)) {
      req.user = null;
      return next();
    }

    // 1. Check if token is our HMAC signed session token (encoded.signature)
    const localPayload = verifySessionToken(token);
    if (localPayload) {
      const uid = localPayload.user_id || localPayload.id || null;
      let resolvedRole = normalizeRole(localPayload.role);
      let resolvedEmail = localPayload.email;
      let resolvedFullName = localPayload.full_name;

      if (uid) {
        const { data: userProfile, error: profileErr } = await supabase
          .from('users')
          .select('id, email, full_name, role, is_active, updated_at')
          .eq('id', uid)
          .maybeSingle();

        if (profileErr || !userProfile || userProfile.is_active === false || userProfile.is_active === 0) {
          req.user = null;
          return next();
        }
        if (userProfile.updated_at && localPayload.iat) {
          const updatedAtMs = Date.parse(userProfile.updated_at);
          if (Number.isFinite(updatedAtMs) && updatedAtMs > localPayload.iat) {
            req.user = null;
            return next();
          }
        }
        resolvedRole = normalizeRole(userProfile.role);
        resolvedEmail = userProfile.email || resolvedEmail;
        resolvedFullName = userProfile.full_name || resolvedFullName;
      }

      if (!resolvedRole) {
        req.user = null;
        return next();
      }
      req.user = {
        id: uid,
        user_id: uid,
        email: resolvedEmail,
        full_name: resolvedFullName,
        role: resolvedRole,
        assignments: localPayload.assignments || [],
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
        const role = normalizeRole(userProfile.role);
        if (!role) {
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
    return next();
  }
}

/**
 * Strict authentication guard: rejects unauthenticated requests with 401
 */
function requireAuth(req, res, next) {
  if (!req.user) {
    return res.status(401).json({ error: 'Unauthorized: Authentication required.' });
  }
  next();
}

/**
 * Strict role guard: requires Administrator role
 */
function requireAdmin(req, res, next) {
  if (!req.user) {
    return res.status(401).json({ error: 'Unauthorized: Authentication required.' });
  }
  if (req.user.role !== 'Administrator') {
    return res.status(403).json({ error: 'Forbidden: Administrator privileges required.' });
  }
  next();
}

/**
 * Strict role guard: requires Teacher or Administrator role
 */
function requireTeacher(req, res, next) {
  if (!req.user) {
    return res.status(401).json({ error: 'Unauthorized: Authentication required.' });
  }
  if (req.user.role !== 'Teacher' && req.user.role !== 'Administrator') {
    return res.status(403).json({ error: 'Forbidden: Teacher privileges required.' });
  }
  next();
}

function requireTeacherOnly(req, res, next) {
  if (!req.user) {
    return res.status(401).json({ error: 'Unauthorized: Authentication required.' });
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
};
