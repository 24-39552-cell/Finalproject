const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const supabaseConfigPath = path.resolve(__dirname, '../backend/config/supabase.js');

function makeJwt(payload) {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${header}.${body}.signature`;
}

test('getPublicSupabaseConfig returns only url and publishable key', () => {
  const { getPublicSupabaseConfig, isPrivilegedSupabaseKey } = require(supabaseConfigPath);
  const cfg = getPublicSupabaseConfig();

  assert.deepEqual(Object.keys(cfg).sort(), ['key', 'url']);
  assert.equal(isPrivilegedSupabaseKey(cfg.key), false);
});

test('isPrivilegedSupabaseKey detects secret and service_role keys while allowing publishable/anon keys', () => {
  const { isPrivilegedSupabaseKey } = require(supabaseConfigPath);

  assert.equal(isPrivilegedSupabaseKey('sb_secret_example_key'), true);
  assert.equal(isPrivilegedSupabaseKey(makeJwt({ role: 'service_role' })), true);
  assert.equal(isPrivilegedSupabaseKey('matching-secret', 'matching-secret'), true);

  assert.equal(isPrivilegedSupabaseKey('sb_publishable_example_key'), false);
  assert.equal(isPrivilegedSupabaseKey(makeJwt({ role: 'anon' })), false);
});
