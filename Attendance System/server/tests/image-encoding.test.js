process.env.NODE_ENV = 'test';
process.env.SUPABASE_URL = process.env.SUPABASE_URL || 'https://example.supabase.co';
process.env.SUPABASE_KEY = process.env.SUPABASE_KEY || 'test-anon-key';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-for-unit-tests-only';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  MIN_JPEG_BYTES,
  DEFAULT_MAX_JPEG_BYTES,
  encodeJpegToBase64,
  decodeBase64ToJpeg,
  resolveJpegBuffer,
} = require('../utils/imageEncoding');
const faceRecognitionService = require('../services/faceRecognitionService');
const supabaseService = require('../services/supabaseService');
const attendanceService = require('../services/attendanceService');

function makeSyntheticJpeg(size = 1024) {
  const buf = Buffer.alloc(size, 0x2a);
  buf[0] = 0xFF;
  buf[1] = 0xD8;
  buf[2] = 0xFF;
  buf[3] = 0xE0;
  buf[size - 2] = 0xFF;
  buf[size - 1] = 0xD9;
  return buf;
}

function createMockRes() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(k, v) {
      this.headers[k.toLowerCase()] = v;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
    send(payload) {
      this.body = payload;
      return this;
    },
  };
}

test('encodeJpegToBase64 and decodeBase64ToJpeg preserve exact JPEG bytes', () => {
  const original = makeSyntheticJpeg(2048);
  const b64 = encodeJpegToBase64(original);
  const decoded = decodeBase64ToJpeg(b64);
  assert.equal(Buffer.compare(original, decoded), 0);

  const dataUrl = encodeJpegToBase64(original, { dataUrl: true });
  assert.match(dataUrl, /^data:image\/jpeg;base64,/);
  const decodedFromUrl = decodeBase64ToJpeg(dataUrl);
  assert.equal(Buffer.compare(original, decodedFromUrl), 0);
});

test('imageEncoding rejects empty, non-JPEG, malformed Base64, and oversized inputs', () => {
  assert.throws(() => encodeJpegToBase64(Buffer.alloc(0)), (e) => e.status === 400);
  assert.throws(() => encodeJpegToBase64(Buffer.alloc(600, 0x00)), (e) => e.status === 400);
  assert.throws(() => encodeJpegToBase64(makeSyntheticJpeg(DEFAULT_MAX_JPEG_BYTES + 1)), (e) => e.status === 413);

  assert.throws(() => decodeBase64ToJpeg(''), (e) => e.status === 400);
  assert.throws(() => decodeBase64ToJpeg('not-valid-base64!!!'), (e) => e.status === 400);
  assert.throws(
    () => decodeBase64ToJpeg('data:image/png;base64,' + Buffer.alloc(600, 0x89).toString('base64')),
    (e) => e.status === 400
  );
  assert.throws(
    () => decodeBase64ToJpeg(makeSyntheticJpeg(DEFAULT_MAX_JPEG_BYTES + 1).toString('base64')),
    (e) => e.status === 413
  );
  assert.throws(() => resolveJpegBuffer(12345), (e) => e.status === 400);
  assert.throws(() => resolveJpegBuffer(makeSyntheticJpeg(MIN_JPEG_BYTES - 1)), (e) => e.status === 400);
});

test('faceRecognitionService.extractFaceDescriptor rejects invalid Base64 without invoking models', async () => {
  await assert.rejects(
    () => faceRecognitionService.extractFaceDescriptor('data:image/png;base64,AAAA'),
    (e) => e.status === 400
  );
});

test('cameraController.getLatestFrame supports raw JPEG and ?format=base64', () => {
  const prevKeys = process.env.IOT_DEVICE_KEYS;
  process.env.IOT_DEVICE_KEYS = 'test-cam-key';
  const cameraPath = require.resolve('../controllers/cameraController');
  delete require.cache[cameraPath];
  const cameraController = require('../controllers/cameraController');

  try {
    const jpeg = makeSyntheticJpeg(1200);
    const previewRes = createMockRes();
    cameraController.uploadPreviewFrame(
      {
        params: { deviceId: 'ESP32-CAM-01' },
        headers: { 'x-device-key': 'test-cam-key' },
        body: jpeg,
      },
      previewRes,
      (err) => { throw err; }
    );
    assert.equal(previewRes.statusCode, 200);

    const rawRes = createMockRes();
    cameraController.getLatestFrame(
      { params: { deviceId: 'ESP32-CAM-01' }, query: {} },
      rawRes,
      (err) => { throw err; }
    );
    assert.equal(rawRes.headers['content-type'], 'image/jpeg');
    assert.equal(Buffer.compare(rawRes.body, jpeg), 0);

    const b64Res = createMockRes();
    cameraController.getLatestFrame(
      { params: { deviceId: 'ESP32-CAM-01' }, query: { format: 'base64' } },
      b64Res,
      (err) => { throw err; }
    );
    assert.equal(b64Res.statusCode, 200);
    assert.equal(b64Res.body.mime_type, 'image/jpeg');
    assert.equal(Buffer.compare(decodeBase64ToJpeg(b64Res.body.image_base64), jpeg), 0);
    assert.equal(Buffer.compare(decodeBase64ToJpeg(b64Res.body.data_url), jpeg), 0);
  } finally {
    process.env.IOT_DEVICE_KEYS = prevKeys;
  }
});

test('cameraController.attendanceScan accepts Base64-encoded JPEG, preserves bytes, and records attendance', async () => {
  const prevKeys = process.env.IOT_DEVICE_KEYS;
  process.env.IOT_DEVICE_KEYS = 'test-cam-key';
  const cameraPath = require.resolve('../controllers/cameraController');
  delete require.cache[cameraPath];
  const cameraController = require('../controllers/cameraController');

  const origMatch = supabaseService.matchFaceTemplate;
  const origProcessScan = attendanceService.processDeviceScan;
  let matchedBuffer = null;
  let scanRecorded = null;

  supabaseService.matchFaceTemplate = async (buf) => {
    matchedBuffer = buf;
    return {
      matched: true,
      student_id: '2026-2024',
      student_db_id: 190,
      student_name: 'Eric',
      section_name: 'Rose',
      grade_level: 'Grade 12',
      confidence: 0.92,
      student: { id: 190, student_id: '2026-2024', full_name: 'Eric', gender: 'Male' },
    };
  };
  attendanceService.processDeviceScan = async (payload) => {
    scanRecorded = payload;
    return {
      success: true,
      already_recorded: false,
      student_id: payload.student_id,
      student_name: 'Eric',
      status: 'Present',
      date: '2026-12-04',
      time: '04:00:00',
    };
  };

  try {
    const jpeg = makeSyntheticJpeg(1500);
    const dataUrl = encodeJpegToBase64(jpeg, { dataUrl: true });

    // Invalid Base64 must fail cleanly without calling matchFaceTemplate or recording attendance
    const badRes = createMockRes();
    await cameraController.attendanceScan(
      {
        params: { deviceId: 'ESP32-CAM-01' },
        headers: { 'x-device-key': 'test-cam-key' },
        query: {},
        body: { image_base64: 'invalid-base64' },
      },
      badRes,
      (err) => { throw err; }
    );
    assert.equal(badRes.statusCode, 400);
    assert.equal(matchedBuffer, null);
    assert.equal(scanRecorded, null);

    // Valid Base64 data URL decodes to exact JPEG bytes and records attendance
    const okRes = createMockRes();
    await cameraController.attendanceScan(
      {
        params: { deviceId: 'ESP32-CAM-01' },
        headers: { 'x-device-key': 'test-cam-key' },
        query: {},
        body: { image_base64: dataUrl },
      },
      okRes,
      (err) => { throw err; }
    );
    assert.equal(okRes.statusCode, 200);
    assert.equal(okRes.body.ok, true);
    assert.equal(Buffer.compare(matchedBuffer, jpeg), 0);
    assert.equal(scanRecorded.student_id, '2026-2024');
    assert.equal(scanRecorded.method, 'Facial Recognition');
  } finally {
    process.env.IOT_DEVICE_KEYS = prevKeys;
    supabaseService.matchFaceTemplate = origMatch;
    attendanceService.processDeviceScan = origProcessScan;
  }
});
