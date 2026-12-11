'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

process.env.NODE_ENV = 'test';

const state = {
  user: null,
  blockedScope: null,
  lookupCount: 0,
  tokenError: null,
  emailError: null,
  emailSentCount: 0,
};

function stubModule(modulePath, exports) {
  const resolvedPath = require.resolve(modulePath);
  require.cache[resolvedPath] = {
    id: resolvedPath,
    filename: resolvedPath,
    loaded: true,
    exports,
  };
}

stubModule('../backend/config/supabase', {
  supabase: {},
  createAuthClient() {},
});
stubModule('../backend/services/supabaseService', {
  async getUserByUsernameOrEmail() {
    state.lookupCount += 1;
    return state.user;
  },
});
stubModule('../backend/services/authStateService', {
  async consumeRateLimit(scope) {
    return { allowed: scope !== state.blockedScope, retry_after: 45 };
  },
  async createPasswordResetToken() {
    if (state.tokenError) throw state.tokenError;
  },
});
stubModule('../backend/services/mfaService', {
  async sendPasswordResetEmail() {
    if (state.emailError) throw state.emailError;
    state.emailSentCount += 1;
    return { provider: 'relay' };
  },
});
stubModule('../backend/middleware/auth', {
  signSessionToken() {},
  revokeSessionToken() {},
  extractToken() {},
});

const authController = require('../controllers/authController');
const requestEmail = 'teacher.private@gmail.com';
const genericMessage = 'If an active teacher account matches that email, a password reset link will be sent.';

function activeTeacher(overrides = {}) {
  return {
    id: 17,
    email: requestEmail,
    full_name: 'Test Teacher',
    role: 'Teacher',
    is_active: true,
    is_archived: null,
    ...overrides,
  };
}

async function invokeForgotPassword() {
  let statusCode = 200;
  let body;
  let nextError;
  const req = {
    body: { email: requestEmail },
    ip: '127.0.0.1',
    protocol: 'https',
    get(name) {
      return name === 'host' ? 'attendance.example.test' : '';
    },
  };
  const res = {
    status(code) {
      statusCode = code;
      return this;
    },
    json(value) {
      body = value;
      return this;
    },
  };
  await authController.forgotPassword(req, res, (error) => {
    nextError = error;
  });
  return { statusCode, body, nextError };
}

async function captureLogs(action) {
  const originalInfo = console.info;
  const originalError = console.error;
  const logs = [];
  console.info = (message, details) => logs.push({ level: 'info', message, details });
  console.error = (message, details) => logs.push({ level: 'error', message, details });
  try {
    const result = await action();
    return { result, logs };
  } finally {
    console.info = originalInfo;
    console.error = originalError;
  }
}

test.beforeEach(() => {
  state.user = activeTeacher();
  state.blockedScope = null;
  state.lookupCount = 0;
  state.tokenError = null;
  state.emailError = null;
  state.emailSentCount = 0;
});

test('successful reset logs masked recipient and actual provider with generic response', async () => {
  const { result, logs } = await captureLogs(invokeForgotPassword);
  const output = JSON.stringify(logs);

  assert.equal(result.statusCode, 200);
  assert.deepEqual(result.body, { ok: true, message: genericMessage });
  assert.equal(state.emailSentCount, 1);
  assert.match(output, /t\*\*\*@gmail\.com/);
  assert.match(output, /email sent OK/);
  assert.match(output, /"provider":"relay"/);
  assert.doesNotMatch(output, /teacher\.private@gmail\.com|resetLink|https:\/\/attendance/);
});

test('missing user logs the skip reason and returns the same generic response', async () => {
  state.user = null;
  const { result, logs } = await captureLogs(invokeForgotPassword);

  assert.deepEqual(result.body, { ok: true, message: genericMessage });
  assert.equal(state.emailSentCount, 0);
  assert.ok(logs.some((entry) => entry.details.reason === 'user_not_found'));
});

test('account rate limit logs scope and masked recipient without looking up or sending', async () => {
  state.blockedScope = 'forgot-password-account';
  const { result, logs } = await captureLogs(invokeForgotPassword);

  assert.deepEqual(result.body, { ok: true, message: genericMessage });
  assert.equal(state.lookupCount, 0);
  assert.equal(state.emailSentCount, 0);
  assert.ok(logs.some((entry) =>
    entry.details.scope === 'account' &&
    entry.details.recipient === 't***@gmail.com' &&
    entry.details.retryAfter === 45
  ));
});

test('email failure logs safe provider details and retains the generic response', async () => {
  state.emailError = Object.assign(new Error('private diagnostic'), {
    code: 'EMAIL_REJECTED',
    provider: 'relay',
    responseCode: 401,
    reason: 'relay returned HTTP 401',
  });
  const { result, logs } = await captureLogs(invokeForgotPassword);
  const output = JSON.stringify(logs);

  assert.deepEqual(result.body, { ok: true, message: genericMessage });
  assert.match(output, /"provider":"relay"/);
  assert.match(output, /"responseCode":401/);
  assert.match(output, /relay returned HTTP 401/);
  assert.match(output, /t\*\*\*@gmail\.com/);
  assert.doesNotMatch(output, /teacher\.private@gmail\.com|private diagnostic|resetLink|https:\/\/attendance/);
});

test('token persistence failure is logged without exposing the error message or reset link', async () => {
  state.tokenError = Object.assign(new Error('private database detail'), { code: 'DB_ERROR' });
  const { result, logs } = await captureLogs(invokeForgotPassword);
  const output = JSON.stringify(logs);

  assert.equal(result.nextError.message, 'Password reset request could not be completed.');
  assert.match(output, /token creation failed/);
  assert.match(output, /"code":"DB_ERROR"/);
  assert.match(output, /t\*\*\*@gmail\.com/);
  assert.doesNotMatch(output, /teacher\.private@gmail\.com|private database detail|resetLink|https:\/\/attendance/);
  assert.equal(state.emailSentCount, 0);
});
