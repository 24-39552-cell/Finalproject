'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');

const state = { history: [] };
const servicePath = require.resolve('../backend/services/authStateService');
require.cache[servicePath] = {
  id: servicePath,
  filename: servicePath,
  loaded: true,
  exports: {
    async getPasswordHistory() {
      return state.history;
    },
  },
};

const passwordHistory = require('../backend/services/passwordHistoryService');

test('password reuse checks current bcrypt hashes and retained history', async () => {
  const currentHash = await bcrypt.hash('current-password', 4);
  state.history = [{
    password_hash: await bcrypt.hash('previous-password', 4),
    hash_scheme: 'bcrypt',
  }];

  assert.equal(await passwordHistory.isPasswordReused('current-password', '1', currentHash), true);
  assert.equal(await passwordHistory.isPasswordReused('previous-password', '1', currentHash), true);
  assert.equal(await passwordHistory.isPasswordReused('unrelated-password', '1', currentHash), false);
});

test('legacy SHA-256 passwords are represented in history only as bcrypt-wrapped digests', async () => {
  const previousPassword = 'legacy-previous-password';
  const legacyDigest = crypto.createHash('sha256').update(previousPassword, 'utf8').digest('hex');
  const wrappedDigest = await bcrypt.hash(legacyDigest, 4);
  state.history = [{
    password_hash: wrappedDigest,
    hash_scheme: 'sha256-bcrypt',
  }];

  assert.equal(await passwordHistory.isPasswordReused(previousPassword, '2', null), true);
  assert.equal(await passwordHistory.isPasswordReused('not-the-legacy-password', '2', null), false);
  assert.equal(passwordHistory.isBcryptHash(wrappedDigest), true);
});
