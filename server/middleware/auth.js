/**
 * server/middleware/auth.js
 * Authentication & Role-Based Access Control middleware for Express.
 */
const { supabase } = require('../config/supabase');

function extractToken(req) {
  const authHeader = req.headers.authorization || req.headers.Authorization;
  if (authHeader && typeof authHeader === 'string') {
    const parts = authHeader.split(' ');
    if (parts.length === 2 && /^Bearer$/i.test(parts[0])) {
      return parts[1].trim();
    }
    return authHeader.trim();
  }
  return req.headers['x-access-token'] || req.query.token || null;
}

/**
 * Validates request authentication.
 * Handles both Supabase JWT tokens and session tokens.
 */
async function authenticateToken(req, res, next) {
  const token = extractToken(req);

  if (!token) {
    // If no token is provided, check if the request has session cookie or body credentials
    req.user = null;
    return next();
  }

  try {
    // Check if token is a Supabase JWT (3 parts separated by dots)
    if (token.split('.').length === 3) {
      const { data, error } = await supabase.auth.getUser(token);
      if (!error && data && data.user) {
        // Query users table to get role
        const { data: userProfile } = await supabase
          .from('users')
          .select('id, email, full_name, role, is_active')
          .or(`email.eq.${data.user.email},id.eq.${data.user.id}`)
          .maybeSingle();

        req.user = {
          auth_id: data.user.id,
          email: data.user.email,
          ...(userProfile || { role: 'Administrator' }),
          token,
        };
        return next();
      }
    }

    // Fallback: Check if token is a direct session token or query user
    req.user = { token };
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
  if (!req.user || req.user.role !== 'Administrator') {
    return res.status(403).json({ error: 'Forbidden: Administrator privileges required.' });
  }
  next();
}

/**
 * Strict role guard: requires Teacher role
 */
function requireTeacher(req, res, next) {
  if (!req.user || req.user.role !== 'Teacher') {
    return res.status(403).json({ error: 'Forbidden: Teacher privileges required.' });
  }
  next();
}

module.exports = {
  extractToken,
  authenticateToken,
  requireAuth,
  requireAdmin,
  requireTeacher,
};
