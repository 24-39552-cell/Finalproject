/**
 * server/config/supabase.js
 * Supabase client initialization for server-side operations in Node.js.
 */
require('dotenv').config();
const { createClient } = require('@supabase/supabase-js');

const SUPABASE_URL = process.env.SUPABASE_URL || 'https://gkrpmhltitswdwcpjyem.supabase.co';
const SUPABASE_KEY = process.env.SUPABASE_KEY || 'sb_publishable_-iNrmwr-Ze4ey9qqsS11AQ_dh0QJDOk';

if (!SUPABASE_URL || !SUPABASE_KEY) {
  console.warn('[Supabase Config] Missing SUPABASE_URL or SUPABASE_KEY in environment variables.');
}

// Default client using anon / publishable key
const supabase = createClient(SUPABASE_URL, SUPABASE_KEY, {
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

module.exports = {
  supabase,
  getAuthenticatedClient,
  SUPABASE_URL,
  SUPABASE_KEY,
};
