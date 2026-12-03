process.env.NODE_ENV = 'test';
process.env.SUPABASE_URL = process.env.SUPABASE_URL || 'https://example.supabase.co';
process.env.SUPABASE_KEY = process.env.SUPABASE_KEY || 'test-anon-key';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-for-unit-tests-only';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  signSessionToken,
  verifySessionToken,
  signStreamToken,
  verifyStreamToken,
  extractToken,
} = require('../middleware/auth');
const attendanceService = require('../services/attendanceService');
const attendanceController = require('../controllers/attendanceController');
const cameraController = require('../controllers/cameraController');
const supabaseService = require('../services/supabaseService');
const { errorHandler } = require('../middleware/errorHandler');
const logController = require('../controllers/logController');

function createMockRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
}

test('auth middleware rejects query-string bearer tokens', () => {
  const token = signSessionToken({ user_id: 1, role: 'Teacher' });
  assert.equal(extractToken({ headers: {}, query: { token } }), null);
  assert.equal(extractToken({ headers: { authorization: `Bearer ${token}` }, query: {} }), token);
});

test('stream capability token is scoped to camera stream and deviceId', () => {
  const streamToken = signStreamToken({ user_id: 7, role: 'Teacher', deviceId: 'ESP32-CAM-01' }, 60000);
  assert.equal(verifySessionToken(streamToken), null);
  assert.ok(verifyStreamToken(streamToken, 'ESP32-CAM-01'));
  assert.equal(verifyStreamToken(streamToken, 'ESP32-CAM-02'), null);
});

test('auth middleware fails closed in production when JWT_SECRET is missing', () => {
  const authPath = require.resolve('../middleware/auth');
  const prevNodeEnv = process.env.NODE_ENV;
  const prevSecret = process.env.JWT_SECRET;
  const cached = require.cache[authPath];

  try {
    delete require.cache[authPath];
    process.env.NODE_ENV = 'production';
    delete process.env.JWT_SECRET;
    assert.throws(() => require('../middleware/auth'), /JWT_SECRET/);
  } finally {
    process.env.NODE_ENV = prevNodeEnv;
    process.env.JWT_SECRET = prevSecret;
    if (cached) require.cache[authPath] = cached;
  }
});

test('attendanceService rejects hardcoded fallback device keys when IOT_DEVICE_KEYS is unset', async () => {
  const prevKeys = process.env.IOT_DEVICE_KEYS;
  const origGetDeviceByKey = supabaseService.getDeviceByKey;
  process.env.IOT_DEVICE_KEYS = '';
  supabaseService.getDeviceByKey = async () => null;

  try {
    await assert.rejects(
      () => attendanceService.processDeviceScan({
        student_id: '24-0001',
        method: 'Fingerprint',
        device_key: 'BINHS-DEVICE-ESP32-01',
      }),
      (err) => err && err.status === 401
    );
  } finally {
    process.env.IOT_DEVICE_KEYS = prevKeys;
    supabaseService.getDeviceByKey = origGetDeviceByKey;
  }
});

test('attendanceController.deviceScan ignores device_key in URL query string', async () => {
  const origProcess = attendanceService.processDeviceScan;
  let capturedKey;
  attendanceService.processDeviceScan = async (arg) => {
    capturedKey = arg.device_key;
    return { ok: true };
  };

  try {
    const req = {
      body: { student_id: '24-0001' },
      headers: {},
      query: { device_key: 'query-secret-key' },
    };
    const res = createMockRes();
    await attendanceController.deviceScan(req, res, (err) => { throw err; });
    assert.equal(capturedKey, undefined);
    assert.equal(res.statusCode, 200);
  } finally {
    attendanceService.processDeviceScan = origProcess;
  }
});

test('cameraController.uploadRegistrationFrame rejects uninitiated registration without active teacher command', async () => {
  const prevKeys = process.env.IOT_DEVICE_KEYS;
  process.env.IOT_DEVICE_KEYS = 'test-cam-key';
  const cameraPath = require.resolve('../controllers/cameraController');
  delete require.cache[cameraPath];
  const freshCameraController = require('../controllers/cameraController');

  try {
    const req = {
      params: { deviceId: 'ESP32-CAM-01' },
      headers: { 'x-device-key': 'test-cam-key' },
      query: { student_id: '42' },
      body: Buffer.from([0xFF, 0xD8, ...new Array(600).fill(0x00)]),
    };
    const res = createMockRes();
    await freshCameraController.uploadRegistrationFrame(req, res, (err) => { throw err; });
    assert.equal(res.statusCode, 403);
    assert.match(res.body.error, /teacher-authorized/i);
  } finally {
    process.env.IOT_DEVICE_KEYS = prevKeys;
  }
});

test('cameraController.requireStreamAccess enforces stream_token device binding', () => {
  const token = signStreamToken({ user_id: 5, role: 'Teacher', deviceId: 'ESP32-CAM-01' }, 60000);

  const deniedRes = createMockRes();
  let nextCalled = false;
  cameraController.requireStreamAccess(
    { params: { deviceId: 'ESP32-CAM-02' }, query: { stream_token: token } },
    deniedRes,
    () => { nextCalled = true; }
  );
  assert.equal(nextCalled, false);
  assert.equal(deniedRes.statusCode, 401);

  const okRes = createMockRes();
  cameraController.requireStreamAccess(
    { params: { deviceId: 'ESP32-CAM-01' }, query: { stream_token: token } },
    okRes,
    () => { nextCalled = true; }
  );
  assert.equal(nextCalled, true);
});

test('supabaseService.uploadFile creates private bucket and returns signed URL', async () => {
  const { supabase } = require('../config/supabase');
  const origStorage = supabase.storage;
  const prevServiceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  let createdBucketOptions = null;
  let uploadAttempt = 0;

  supabase.storage = {
    from() {
      return {
        async upload() {
          uploadAttempt++;
          if (uploadAttempt === 1) {
            return { error: { message: 'Bucket not found' } };
          }
          return { error: null };
        },
        async createSignedUrl(filePath, expiresIn) {
          return {
            data: { signedUrl: `https://example.supabase.co/storage/v1/object/sign/face-frames/${filePath}?token=signed&exp=${expiresIn}` },
            error: null,
          };
        },
      };
    },
    async createBucket(name, opts) {
      createdBucketOptions = { name, ...opts };
      return { data: { name }, error: null };
    },
  };

  try {
    const result = await supabaseService.uploadFile('face-frames', 'students/1/face.jpg', Buffer.from('jpg'), 'image/jpeg');
    assert.equal(createdBucketOptions.public, false);
    assert.match(result.signedUrl, /\/object\/sign\//);
    assert.equal(result.publicUrl, result.signedUrl);
  } finally {
    supabase.storage = origStorage;
    if (prevServiceRoleKey !== undefined) {
      process.env.SUPABASE_SERVICE_ROLE_KEY = prevServiceRoleKey;
    }
  }
});

test('errorHandler hides internal 500 error details in production', () => {
  const prevNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  const origConsoleError = console.error;
  let loggedUrl = '';
  console.error = (_tag, payload) => { loggedUrl = payload.url; };

  try {
    const res = createMockRes();
    errorHandler(
      new Error('password authentication failed for user postgres'),
      { originalUrl: '/api/camera/stream?token=secret123', method: 'GET' },
      res,
      () => {}
    );
    assert.equal(res.statusCode, 500);
    assert.equal(res.body.error, 'Internal server error occurred.');
    assert.equal(loggedUrl, '/api/camera/stream?token=[REDACTED]');
  } finally {
    process.env.NODE_ENV = prevNodeEnv;
    console.error = origConsoleError;
  }
});

test('logController.create derives actor from req.user and validates action', async () => {
  const origCreateLog = supabaseService.createLog;
  let capturedLog = null;
  supabaseService.createLog = async (entry) => {
    capturedLog = entry;
    return entry;
  };

  try {
    const req = {
      user: { id: 9, full_name: 'Teacher One', role: 'Teacher' },
      body: { user_id: 1, role: 'Administrator', action: 'VIEW_REPORT', category: 'Reports', result: 'InvalidResult' },
      ip: '127.0.0.1',
    };
    const res = createMockRes();
    await logController.create(req, res, (err) => { throw err; });
    assert.equal(res.statusCode, 201);
    assert.equal(capturedLog.user_id, 9);
    assert.equal(capturedLog.role, 'Teacher');
    assert.equal(capturedLog.result, 'Success');
  } finally {
    supabaseService.createLog = origCreateLog;
  }
});

test('authenticateToken rechecks DB active status, role, and revocation for local HMAC tokens', async () => {
  const supabaseConfig = require('../config/supabase');
  const origFrom = supabaseConfig.supabase.from;
  const { authenticateToken, revokeSessionToken } = require('../middleware/auth');

  let mockUserRow = {
    id: 42,
    email: 'teacher42@gmail.com',
    full_name: 'Teacher 42',
    role: 'Teacher',
    is_active: true,
    updated_at: new Date(Date.now() - 60000).toISOString(),
  };

  supabaseConfig.supabase.from = () => ({
    select() { return this; },
    eq() { return this; },
    async maybeSingle() { return { data: mockUserRow, error: null }; },
  });

  try {
    const token = signSessionToken({ user_id: 42, role: 'Administrator', email: 'teacher42@gmail.com' });
    const req = { headers: { authorization: `Bearer ${token}` }, query: {} };
    await new Promise((resolve) => authenticateToken(req, {}, resolve));
    // Role must come from DB (Teacher), not stale token claim (Administrator)
    assert.equal(req.user.role, 'Teacher');

    // Deactivated account must be rejected
    mockUserRow = { ...mockUserRow, is_active: false };
    const reqInactive = { headers: { authorization: `Bearer ${token}` }, query: {} };
    await new Promise((resolve) => authenticateToken(reqInactive, {}, resolve));
    assert.equal(reqInactive.user, null);

    // Revoked token must be rejected even if user is active again
    mockUserRow = { ...mockUserRow, is_active: true };
    revokeSessionToken(token);
    const reqRevoked = { headers: { authorization: `Bearer ${token}` }, query: {} };
    await new Promise((resolve) => authenticateToken(reqRevoked, {}, resolve));
    assert.equal(reqRevoked.user, null);
  } finally {
    supabaseConfig.supabase.from = origFrom;
  }
});
