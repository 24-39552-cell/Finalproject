'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const authStateServicePath = require.resolve('../backend/services/authStateService');
require.cache[authStateServicePath] = {
  id: authStateServicePath,
  filename: authStateServicePath,
  loaded: true,
  exports: {
    async insertMfaTicket() {},
    async invalidateMfaTicket() {},
  },
};

const mfaService = require('../backend/services/mfaService');

test('OTP email uses the BINHS HTML layout, escaped account name, and a code-free subject', async () => {
  const previousEnvironment = {
    EMAIL_PROVIDER: process.env.EMAIL_PROVIDER,
    GMAIL_RELAY_URL: process.env.GMAIL_RELAY_URL,
    GMAIL_RELAY_SECRET: process.env.GMAIL_RELAY_SECRET,
  };
  const originalFetch = global.fetch;
  let relayPayload;

  process.env.EMAIL_PROVIDER = 'relay';
  process.env.GMAIL_RELAY_URL = 'https://relay.example.test/';
  process.env.GMAIL_RELAY_SECRET = 'test-only-relay-secret';
  global.fetch = async (_url, options) => {
    relayPayload = JSON.parse(options.body);
    return {
      ok: true,
      async text() {
        return JSON.stringify({ ok: true });
      },
    };
  };

  try {
    await mfaService.createMfaSession({
      user: {
        id: null,
        role: 'Administrator',
        full_name: 'Admin & <Staff>',
      },
      role: 'Administrator',
      email: 'admin@example.invalid',
      fullName: 'Admin & <Staff>',
    });
  } finally {
    global.fetch = originalFetch;
    Object.keys(previousEnvironment).forEach((key) => {
      if (previousEnvironment[key] === undefined) delete process.env[key];
      else process.env[key] = previousEnvironment[key];
    });
  }

  assert.ok(relayPayload);
  assert.equal(relayPayload.subject, 'Your BINHS Attendance Portal Verification Code');
  assert.equal(/\d{6}/.test(relayPayload.subject), false);
  assert.match(relayPayload.body, /6-digit verification code is: \d{6}/);
  assert.match(relayPayload.html, /BULACNIN INTEGRATED NATIONAL HIGH SCHOOL/);
  assert.match(relayPayload.html, /Attendance Portal &mdash; Multi-Factor Authentication/);
  assert.match(relayPayload.html, /Admin &amp; &lt;Staff&gt;/);
  assert.match(relayPayload.html, /valid for 5 minutes/);
  assert.match(relayPayload.html, /Never share it with anyone/);
  assert.match(relayPayload.html, /\d{6}/);
});
