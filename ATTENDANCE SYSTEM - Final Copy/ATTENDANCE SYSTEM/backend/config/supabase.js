 /**
 * server/config/supabase.js
 * Supabase client initialization for server-side operations in Node.js.
 */
const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../../../.env') });
const { createClient } = require('@supabase/supabase-js');

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_KEY;
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

function decodeJwtPayload(token) {
  if (typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    return JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
  } catch (_err) {
    return null;
  }
}

function isPrivilegedSupabaseKey(key, serviceRoleKey = SUPABASE_SERVICE_ROLE_KEY) {
  const value = String(key || '').trim();
  if (!value) return false;
  if (value.startsWith('sb_secret_')) return true;
  if (serviceRoleKey && value === String(serviceRoleKey).trim()) return true;
  const payload = decodeJwtPayload(value);
  return Boolean(payload && String(payload.role || '').toLowerCase() === 'service_role');
}

if (!SUPABASE_URL || !SUPABASE_KEY) {
  throw new Error('[Supabase Config Error] Missing SUPABASE_URL or SUPABASE_KEY in environment variables. Please check your .env file.');
}

if (isPrivilegedSupabaseKey(SUPABASE_KEY)) {
  throw new Error('[Supabase Config Error] SUPABASE_KEY must be a public/publishable key, not a secret or service-role key.');
}

function getPublicSupabaseConfig() {
  if (!SUPABASE_URL || !SUPABASE_KEY || isPrivilegedSupabaseKey(SUPABASE_KEY)) {
    throw new Error('Public Supabase configuration is unavailable or misconfigured.');
  }
  return {
    url: SUPABASE_URL,
    key: SUPABASE_KEY,
  };
}

if (process.env.NODE_ENV === 'production') {
  let parsedUrl;
  try {
    parsedUrl = new URL(SUPABASE_URL);
  } catch (_err) {
    throw new Error('[Supabase Config Error] SUPABASE_URL must be a valid HTTPS URL in production.');
  }
  if (parsedUrl.protocol !== 'https:') {
    throw new Error('[Supabase Config Error] SUPABASE_URL must use HTTPS in production.');
  }
  if (!SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error('[Supabase Config Error] SUPABASE_SERVICE_ROLE_KEY is required in production.');
  }
}

// Server-side client uses service role key when configured so backend routes work with RLS enabled
const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY || SUPABASE_KEY, {
  auth: {
    persistSession: false,
    autoRefreshToken: false,
  },
});

/**
 * Helper to get a Supabase client authenticated on behalf of a specific user token.
 * This preserves Supabase Row Level Security (RLS) policies seamlessly.
 */
function getAuthenticatedClient(accessToken) {
  if (!accessToken) return supabase;
  return createClient(SUPABASE_URL, SUPABASE_KEY, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
    global: {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
  });
}

function createAuthClient() {
  return createClient(SUPABASE_URL, SUPABASE_KEY, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}

module.exports = {
  supabase,
  getAuthenticatedClient,
  createAuthClient,
  getPublicSupabaseConfig,
  isPrivilegedSupabaseKey,
  SUPABASE_URL,
  SUPABASE_KEY,
};
