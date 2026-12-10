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
    throw new Error('Configured-admin authentication should not create a Supabase auth client.');
  },
});

stubModule('../backend/services/authStateService', {
  async consumeRateLimit() {
    return { allowed: true, attempts: 1, retry_after: 0 };
  },
  async clearRateLimit() {},
  async getMfaTicket() {
    return { email: state.profile.email };
  },
  async isSessionTokenRevoked() {
    return false;
  },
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
