'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');

process.env.NODE_ENV = 'test';
process.env.ADMIN_IDENTIFIERS = 'root-admin';
process.env.ADMIN_PASSWORD = 'test-only-password';
process.env.ADMIN_OTP_EMAIL = 'admin@example.invalid';

const state = {
  mfaTicket: 'opaque-test-ticket',
  databaseLookups: 0,
  authClientCalls: 0,
  activeSessionIds: [],
  sessionActivityActive: true,
  verificationOverrides: null,
  passwordHistory: {
    '10': [{
      password_hash: bcrypt.hashSync('old-teacher-password', 4),
      hash_scheme: 'bcrypt',
    }],
    '11': [{
      password_hash: bcrypt.hashSync('old-admin-password', 4),
      hash_scheme: 'bcrypt',
    }],
  },
  profile: {
    id: 7,
    email: 'admin@example.invalid',
    full_name: 'Test Administrator',
    role: 'Administrator',
    is_active: true,
  },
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
  supabase: {
    auth: {
      async getUser() {
        return {
          data: { user: { id: 'auth-user-id', email: state.profile.email } },
          error: null,
        };
      },
    },
    from() {
      return {
        select() { return this; },
        ilike() { return this; },
        async maybeSingle() { return { data: state.profile, error: null }; },
      };
    },
  },
  createAuthClient() {
    state.authClientCalls += 1;
    throw new Error('Configured-admin authentication should not create a Supabase auth client.');
  },
});

stubModule('../backend/services/authStateService', {
  SESSION_IDLE_TIMEOUT_MS: 7 * 60 * 1000,
  async consumeRateLimit() {
    return { allowed: true, attempts: 1, retry_after: 0 };
  },
  async clearRateLimit() {},
  async getPasswordHistory(userId) {
    return state.passwordHistory[String(userId)] || [];
  },
  async getMfaTicket() {
    return { email: state.profile.email };
  },
  async isSessionTokenRevoked() {
    return false;
  },
  async recordSessionActivity(sessionId) {
    state.activeSessionIds.push(sessionId);
  },
  async isSessionActivityActive() {
    return state.sessionActivityActive;
  },
  async expireSessionActivity() {},
  async isUserSessionRevoked() {
    return false;
  },
});

stubModule('../backend/services/supabaseService', {
  async createLog() {},
  async getUserByUsernameOrEmail(identifier) {
    state.databaseLookups += 1;
    const accounts = {
      'db-admin': {
        id: 8,
        username: 'db-admin',
        email: 'database-admin@example.invalid',
        full_name: 'Database Administrator',
        role: 'Administrator',
        is_active: true,
        password_hash: bcrypt.hashSync('database-test-password', 4),
      },
      'db-teacher': {
        id: 9,
        username: 'db-teacher',
        email: 'teacher@example.invalid',
        full_name: 'Test Teacher',
        role: 'Teacher',
        is_active: true,
        password_hash: bcrypt.hashSync('teacher-test-password', 4),
      },
      'previous-teacher': {
        id: 10,
        username: 'previous-teacher',
        email: 'previous-teacher@example.invalid',
        full_name: 'Previous Password Teacher',
        role: 'Teacher',
        is_active: true,
        password_hash: bcrypt.hashSync('current-teacher-password', 4),
      },
      'previous-admin': {
        id: 11,
        username: 'previous-admin',
        email: 'previous-admin@example.invalid',
        full_name: 'Previous Password Administrator',
        role: 'Administrator',
        is_active: true,
        password_hash: bcrypt.hashSync('current-admin-password', 4),
      },
    };
    return accounts[identifier] || null;
  },
  async getTeacherAssignments() { return []; },
});

stubModule('../backend/services/mfaService', {
  async createMfaSession(params) {
    return {
      mfa_required: true,
      requiresOtp: true,
      mfa_ticket: state.mfaTicket,
      masked_email: 'a***@example.invalid',
      role: params.role,
      full_name: params.fullName,
      expires_at: Date.now() + 5 * 60 * 1000,
      expires_in: 300,
      cooldown_remaining: 60,
    };
  },
  async verifyOtp(ticket, otp) {
    if (ticket !== state.mfaTicket || otp !== '123456') {
      return { ok: false, error: 'Incorrect verification code.', attempts: 1 };
    }
    return {
      ok: true,
      user_id: state.profile.id,
      role: 'Administrator',
      full_name: state.profile.full_name,
      email: state.profile.email,
      auth_access_token: 'must-not-be-returned-for-admin',
      auth_refresh_token: 'must-not-be-returned-for-admin',
      ...(state.verificationOverrides || {}),
    };
  },
});

const auth = require('../backend/middleware/auth');
const authController = require('../controllers/authController');

function invoke(handler, req) {
  let statusCode = 200;
  let body;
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
  return Promise.resolve(handler(req, res, (error) => {
    if (error) throw error;
  })).then(() => ({ statusCode, body }));
}

async function authenticate(token) {
  const req = { headers: { authorization: `Bearer ${token}` } };
  await auth.authenticateToken(req, {}, () => {});
  return req;
}

test('admin password success returns only the pending MFA ticket, not a session token', async () => {
  const result = await invoke(authController.login, {
    body: {
      username: 'root-admin',
      password: 'test-only-password',
      loginRole: 'teacher',
    },
    ip: '127.0.0.1',
  });

  assert.equal(result.statusCode, 200);
  assert.deepEqual(result.body, {
    ok: true,
    mfa_required: true,
    mfa_ticket: state.mfaTicket,
  });
});

test('database-backed admin password success also returns only an MFA ticket', async () => {
  const result = await invoke(authController.login, {
    body: {
      username: 'db-admin',
      password: 'database-test-password',
    },
    ip: '127.0.0.1',
  });

  assert.equal(result.statusCode, 200);
  assert.deepEqual(result.body, {
    ok: true,
    mfa_required: true,
    mfa_ticket: state.mfaTicket,
  });
});

test('database role controls routing even when a client supplies a different role', async () => {
  const result = await invoke(authController.login, {
    body: {
      username: 'db-teacher',
      password: 'teacher-test-password',
      loginRole: 'admin',
    },
    ip: '127.0.0.1',
  });

  assert.equal(result.statusCode, 200);
  assert.equal(result.body.role, 'Teacher');
  assert.equal(result.body.mfa_required, true);
  assert.equal(result.body.mfa_ticket, state.mfaTicket);
  assert.equal(Object.prototype.hasOwnProperty.call(result.body, 'token'), false);
});

test('a configured admin with a wrong password is not checked as a database account', async () => {
  const lookupsBeforeLogin = state.databaseLookups;
  const result = await invoke(authController.login, {
    body: {
      username: 'root-admin',
      password: 'wrong-password',
    },
    ip: '127.0.0.1',
  });

  assert.equal(result.statusCode, 401);
  assert.equal(state.databaseLookups, lookupsBeforeLogin);
});

test('a previous teacher password is rejected before Supabase Auth can accept it', async () => {
  const authCallsBeforeLogin = state.authClientCalls;
  const result = await invoke(authController.login, {
    body: {
      username: 'previous-teacher',
      password: 'old-teacher-password',
    },
    ip: '127.0.0.1',
  });

  assert.equal(result.statusCode, 401);
  assert.equal(result.body.code, 'PASSWORD_ALREADY_CHANGED');
  assert.equal(
    result.body.error,
    'This password was already changed. You can no longer log in with it. Please use your new password, or use Forgot password to reset it.'
  );
  assert.equal(result.body.attempts, 1);
  assert.equal(state.authClientCalls, authCallsBeforeLogin);
});

test('an unrelated wrong password keeps the existing generic login error', async () => {
  const result = await invoke(authController.login, {
    body: {
      username: 'previous-teacher',
      password: 'unrelated-wrong-password',
    },
    ip: '127.0.0.1',
  });

  assert.equal(result.statusCode, 401);
  assert.equal(result.body.error, 'Invalid email or password.');
  assert.equal(result.body.code, undefined);
});

test('database-backed administrator previous passwords are rejected before MFA', async () => {
  const authCallsBeforeLogin = state.authClientCalls;
  const result = await invoke(authController.login, {
    body: {
      username: 'previous-admin',
      password: 'old-admin-password',
    },
    ip: '127.0.0.1',
  });

  assert.equal(result.statusCode, 401);
  assert.equal(result.body.code, 'PASSWORD_ALREADY_CHANGED');
  assert.equal(state.authClientCalls, authCallsBeforeLogin);
});

test('OTP verification issues an MFA-verified admin token and admin auth rejects unverified tokens', async () => {
  const verification = await invoke(authController.verifyOtp, {
    body: { mfa_ticket: state.mfaTicket, otp: '123456' },
    ip: '127.0.0.1',
  });

  assert.equal(verification.statusCode, 200);
  assert.equal(verification.body.auth_access_token, null);
  assert.equal(verification.body.auth_refresh_token, null);

  const payload = auth.verifySessionToken(verification.body.token);
  assert.equal(payload.role, 'Administrator');
  assert.equal(payload.mfa, true);
  assert.equal(typeof payload.session_id, 'string');
  assert.ok(payload.exp - payload.iat > 7 * 60 * 1000);
  assert.ok(state.activeSessionIds.includes(payload.session_id));

  const verifiedRequest = await authenticate(verification.body.token);
  let adminPassed = false;
  auth.requireAdmin(verifiedRequest, {}, () => { adminPassed = true; });
  assert.equal(adminPassed, true);

  const unverifiedRequest = await authenticate(auth.signSessionToken({
    user_id: state.profile.id,
    role: 'Administrator',
  }));
  assert.equal(unverifiedRequest.user, null);

  const denied = await invoke(auth.requireAdmin, unverifiedRequest);
  assert.equal(denied.statusCode, 401);
  assert.deepEqual(denied.body, { error: 'Unauthorized.' });
});

test('an expired inactivity lease rejects protected requests with a timeout reason', async () => {
  state.sessionActivityActive = false;
  const token = auth.signSessionToken({
    user_id: 8,
    role: 'Teacher',
    session_id: 'idle-teacher-session',
  });
  const request = await authenticate(token);
  const result = await invoke(auth.requireAuth, request);
  state.sessionActivityActive = true;

  assert.equal(result.statusCode, 401);
  assert.equal(result.body.code, 'SESSION_TIMEOUT');
});

test('ordinary protected requests do not renew the inactivity lease', async () => {
  state.activeSessionIds = [];
  const token = auth.signSessionToken({
    user_id: 8,
    role: 'Teacher',
    session_id: 'active-api-session',
  });
  const request = await authenticate(token);
  const result = await invoke(auth.requireAuth, request);

  assert.equal(result.statusCode, 200);
  assert.deepEqual(state.activeSessionIds, []);
});

test('explicit session activity renews the lease without changing the user or role', async () => {
  state.activeSessionIds = [];
  const sessionId = 'active-teacher-session';
  const result = await invoke(authController.activity, {
    user: {
      id: 8,
      role: 'Teacher',
      session_id: sessionId,
    },
  });

  assert.equal(result.statusCode, 200);
  assert.deepEqual(state.activeSessionIds, [sessionId]);
  assert.equal(result.body.expires_in, 420);
});

test('Teacher OTP binds the app session to Supabase and renews the linked lease', async () => {
  const previousRole = state.profile.role;
  state.profile.role = 'Teacher';
  state.activeSessionIds = [];
  const supabaseSessionId = 'supabase-teacher-session';
  const supabasePayload = Buffer.from(JSON.stringify({
    session_id: supabaseSessionId,
    iat: Math.floor(Date.now() / 1000),
  })).toString('base64url');
  state.verificationOverrides = {
    role: 'Teacher',
    auth_access_token: `header.${supabasePayload}.signature`,
    auth_refresh_token: 'refresh-token',
  };

  const verification = await invoke(authController.verifyOtp, {
    body: { mfa_ticket: state.mfaTicket, otp: '123456' },
    ip: '127.0.0.1',
  });
  state.verificationOverrides = null;
  state.profile.role = previousRole;

  assert.equal(verification.statusCode, 200);
  const appPayload = auth.verifySessionToken(verification.body.token);
  assert.equal(appPayload.linked_session_id, supabaseSessionId);
  assert.ok(state.activeSessionIds.includes(appPayload.session_id));
  assert.ok(state.activeSessionIds.includes(supabaseSessionId));

  const activity = await invoke(authController.activity, {
    user: {
      session_id: appPayload.session_id,
      linked_session_id: appPayload.linked_session_id,
    },
  });
  assert.equal(activity.statusCode, 200);
  assert.deepEqual(state.activeSessionIds.slice(-2), [
    appPayload.session_id,
    supabaseSessionId,
  ]);
});

test('Supabase admin tokens without the app MFA claim are rejected, while teacher tokens remain accepted', async () => {
  const supabasePayload = Buffer.from(JSON.stringify({
    iat: Math.floor(Date.now() / 1000),
  })).toString('base64url');
  const supabaseAdminRequest = await authenticate(`header.${supabasePayload}.signature`);
  assert.equal(supabaseAdminRequest.user, null);

  const teacherToken = auth.signSessionToken({
    user_id: 8,
    role: 'Teacher',
  });
  const teacherRequest = await authenticate(teacherToken);
  let teacherPassed = false;
  auth.requireTeacher(teacherRequest, {}, () => { teacherPassed = true; });
  assert.equal(teacherPassed, true);
});
