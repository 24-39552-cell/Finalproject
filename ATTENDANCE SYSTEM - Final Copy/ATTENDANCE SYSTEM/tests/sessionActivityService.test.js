'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');

process.env.NODE_ENV = 'test';

const state = {
  upsert: null,
  selectedHash: null,
  deletedHash: null,
  record: null,
};

function createQuery() {
  return {
    upsert(value, options) {
      state.upsert = { value, options };
      return Promise.resolve({ error: null });
    },
    select() {
      return this;
    },
    eq(field, value) {
      assert.equal(field, 'token_hash');
      state.selectedHash = value;
      state.deletedHash = value;
      return this;
    },
    async maybeSingle() {
      return { data: state.record, error: null };
    },
    delete() {
      return {
        eq: async (field, value) => {
          assert.equal(field, 'token_hash');
          state.deletedHash = value;
          return { error: null };
        },
      };
    },
  };
}

const configPath = require.resolve('../backend/config/supabase');
require.cache[configPath] = {
  id: configPath,
  filename: configPath,
  loaded: true,
  exports: {
    supabase: {
      from(table) {
        assert.equal(table, 'revoked_session_tokens');
        return createQuery();
      },
    },
  },
};

const authStateService = require('../backend/services/authStateService');

function expectedActivityHash(sessionId) {
  return crypto.createHash('sha256')
    .update(`session-activity:${sessionId}`)
    .digest('hex');
}

test('session activity records an exactly seven-minute hashed lease', async () => {
  const originalNow = Date.now;
  const now = 1_800_000_000_000;
  Date.now = () => now;
  try {
    await authStateService.recordSessionActivity('teacher-session-1');
  } finally {
    Date.now = originalNow;
  }

  const stored = state.upsert.value;
  assert.equal(authStateService.SESSION_IDLE_TIMEOUT_MS, 420_000);
  assert.equal(stored.token_hash, expectedActivityHash('teacher-session-1'));
  assert.equal(Date.parse(stored.expires_at) - Date.parse(stored.created_at), 420_000);
  assert.deepEqual(state.upsert.options, { onConflict: 'token_hash' });
});

test('lease checks distinguish active from expired sessions and delete only their hash', async () => {
  const sessionId = 'admin-session-2';
  const hash = expectedActivityHash(sessionId);
  state.record = { expires_at: new Date(Date.now() + 1_000).toISOString() };

  assert.equal(await authStateService.isSessionActivityActive(sessionId), true);
  assert.equal(state.selectedHash, hash);

  state.record = { expires_at: new Date(Date.now() - 1_000).toISOString() };
  assert.equal(await authStateService.isSessionActivityActive(sessionId), false);

  await authStateService.expireSessionActivity(sessionId);
  assert.equal(state.deletedHash, hash);
});
