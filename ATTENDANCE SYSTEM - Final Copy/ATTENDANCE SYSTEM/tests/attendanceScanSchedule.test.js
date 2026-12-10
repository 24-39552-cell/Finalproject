'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const supabaseConfigPath = require.resolve('../backend/config/supabase');
const supabaseServicePath = require.resolve('../backend/services/supabaseService');
const attendanceServicePath = require.resolve('../backend/services/attendanceService');
const attendanceControllerPath = require.resolve('../controllers/attendanceController');
const fingerprintServicePath = require.resolve('../backend/services/fingerprintService');
const fingerprintControllerPath = require.resolve('../controllers/fingerprintController');

const state = {
  assignments: [],
  schedules: [],
  attendanceRecords: [],
  logs: [],
  student: {
    id: 1,
    student_id: '24-3445',
    full_name: 'Juan Dela Cruz',
    section_id: 10,
    is_active: true,
    sections: { name: 'Grade 10 - Einstein', grade_level: '10' },
  },
  device: { id: 99, device_code: 'ESP32-FP-01', device_key: 'test-key' },
  scanEventFinishCalls: [],
};

function resetState() {
  state.assignments = [];
  state.schedules = [];
  state.attendanceRecords = [];
  state.logs = [];
  state.scanEventFinishCalls = [];
}

// Stub supabase.js before loading services
require.cache[supabaseConfigPath] = {
  id: supabaseConfigPath,
  filename: supabaseConfigPath,
  loaded: true,
  exports: {
    supabase: {
      from(table) {
        if (table === 'teacher_sections') {
          let sectionFilter = null;
          let activeFilter = null;
          const chain = {
            select() { return chain; },
            eq(col, val) {
              if (col === 'section_id') sectionFilter = val;
              if (col === 'is_active') activeFilter = val;
              return chain;
            },
            then(resolve, reject) {
              try {
                const data = state.assignments.filter((a) => {
                  if (sectionFilter !== null && String(a.section_id) !== String(sectionFilter)) return false;
                  if (activeFilter !== null && a.is_active !== activeFilter) return false;
                  return true;
                });
                resolve({ data, error: null });
              } catch (err) {
                reject(err);
              }
            },
          };
          return chain;
        }
        throw new Error(`Unexpected supabase table query in test: ${table}`);
      },
    },
  },
};

// Stub supabaseService.js
require.cache[supabaseServicePath] = {
  id: supabaseServicePath,
  filename: supabaseServicePath,
  loaded: true,
  exports: {
    async getDeviceByKey(key) {
      return key === state.device.device_key ? state.device : null;
    },
    async getStudentByExternalId(extId) {
      return extId === state.student.student_id ? state.student : null;
    },
    async getSchedules(sectionId) {
      return state.schedules.filter((s) => String(s.section_id) === String(sectionId));
    },
    async checkDuplicateAttendance(studentId, dateStr, assignmentId) {
      return state.attendanceRecords.find(
        (r) =>
          String(r.student_id) === String(studentId) &&
          r.date === dateStr &&
          String(r.assignment_id) === String(assignmentId)
      ) || null;
    },
    async recordAttendance(payload) {
      const record = { id: state.attendanceRecords.length + 1, ...payload };
      state.attendanceRecords.push(record);
      return record;
    },
    async createLog(logData) {
      state.logs.push(logData);
      return logData;
    },
  },
};

// Stub fingerprintService.js for controller error-handling test
require.cache[fingerprintServicePath] = {
  id: fingerprintServicePath,
  filename: fingerprintServicePath,
  loaded: true,
  exports: {
    maxSensorSlots: 127,
    async getStudentForSlot() {
      return {
        student_id: state.student.id,
        fingerprint_id: 5,
        sensor_slot: 5,
        student: state.student,
      };
    },
    async beginScanEvent() {
      return { created: true, event: null };
    },
    async finishScanEvent(payload) {
      state.scanEventFinishCalls.push(payload);
      return payload;
    },
    async removeScanEvent() {},
  },
};

const attendanceService = require(attendanceServicePath);
const attendanceController = require(attendanceControllerPath);
const fingerprintController = require(fingerprintControllerPath);

// 2026-12-07 is a Monday in PHT (+08:00), 2026-12-08 is a Tuesday in PHT (+08:00)
const MONDAY_08_10 = '2026-12-07T08:10:00+08:00';
const MONDAY_08_25 = '2026-12-07T08:25:00+08:00';
const MONDAY_07_55 = '2026-12-07T07:55:00+08:00';
const MONDAY_09_05 = '2026-12-07T09:05:00+08:00';
const MONDAY_09_15 = '2026-12-07T09:15:00+08:00';
const MONDAY_09_40 = '2026-12-07T09:40:00+08:00';
const MONDAY_08_40 = '2026-12-07T08:40:00+08:00';
const TUESDAY_08_10 = '2026-12-08T08:10:00+08:00';

test('1. One active assignment with a valid scheduled day and time records Present and Late with assignment_id', async () => {
  resetState();
  state.assignments = [
    {
      id: 101,
      section_id: 10,
      subject_name: 'Mathematics',
      day: 'Monday, Wednesday, Friday',
      start_time: '08:00:00',
      late_after: '08:15:00',
      end_time: '09:00:00',
      is_active: true,
    },
  ];

  const presentRes = await attendanceService.processDeviceScan({
    student_id: '24-3445',
    method: 'Fingerprint',
    timestamp: MONDAY_08_10,
    device_key: 'test-key',
  });

  assert.equal(presentRes.success, true);
  assert.equal(presentRes.status, 'Present');
  assert.equal(presentRes.assignment_id, 101);
  assert.equal(presentRes.subject_name, 'Mathematics');
  assert.equal(state.attendanceRecords.length, 1);
  assert.equal(state.attendanceRecords[0].assignment_id, 101);

  // Clear records to test Late cutoff
  state.attendanceRecords = [];
  const lateRes = await attendanceService.processDeviceScan({
    student_id: '24-3445',
    method: 'Fingerprint',
    timestamp: MONDAY_08_25,
    device_key: 'test-key',
  });

  assert.equal(lateRes.success, true);
  assert.equal(lateRes.status, 'Late');
  assert.equal(lateRes.assignment_id, 101);
  assert.equal(state.attendanceRecords.length, 1);
});

test('2. One active assignment scanned outside class hours is rejected without creating a record', async () => {
  resetState();
  state.assignments = [
    {
      id: 101,
      section_id: 10,
      subject_name: 'Mathematics',
      day: 'Monday - Friday',
      start_time: '08:00:00',
      late_after: '08:15:00',
      end_time: '09:00:00',
      is_active: true,
    },
  ];

  await assert.rejects(
    () => attendanceService.processDeviceScan({
      student_id: '24-3445',
      method: 'Fingerprint',
      timestamp: MONDAY_09_15,
      device_key: 'test-key',
    }),
    (err) => {
      assert.equal(err.status, 422);
      assert.match(err.message, /outside|scheduled class hours/i);
      return true;
    }
  );
  assert.equal(state.attendanceRecords.length, 0);
});

test('3. Multiple assignments with only one matching schedule attaches the matching assignment_id', async () => {
  resetState();
  state.assignments = [
    {
      id: 201,
      section_id: 10,
      subject_name: 'Mathematics',
      day: 'Monday - Friday',
      start_time: '08:00:00',
      late_after: '08:15:00',
      end_time: '09:00:00',
      is_active: true,
    },
    {
      id: 202,
      section_id: 10,
      subject_name: 'Science',
      day: 'Monday - Friday',
      start_time: '09:30:00',
      late_after: '09:45:00',
      end_time: '10:30:00',
      is_active: true,
    },
  ];

  const res = await attendanceService.processDeviceScan({
    student_id: '24-3445',
    method: 'Facial Recognition',
    timestamp: MONDAY_09_40,
    device_key: 'test-key',
  });

  assert.equal(res.success, true);
  assert.equal(res.assignment_id, 202);
  assert.equal(res.subject_name, 'Science');
  assert.equal(res.status, 'Present');
  assert.equal(state.attendanceRecords.length, 1);
  assert.equal(state.attendanceRecords[0].assignment_id, 202);
});

test('4. Multiple assignments with overlapping schedules rejects with 409 and creates no record', async () => {
  resetState();
  state.assignments = [
    {
      id: 301,
      section_id: 10,
      subject_name: 'Mathematics',
      day: 'Monday - Friday',
      start_time: '08:00:00',
      late_after: '08:15:00',
      end_time: '09:00:00',
      is_active: true,
    },
    {
      id: 302,
      section_id: 10,
      subject_name: 'English',
      day: 'Monday - Friday',
      start_time: '08:30:00',
      late_after: '08:45:00',
      end_time: '09:30:00',
      is_active: true,
    },
  ];

  await assert.rejects(
    () => attendanceService.processDeviceScan({
      student_id: '24-3445',
      method: 'Fingerprint',
      timestamp: MONDAY_08_40,
      device_key: 'test-key',
    }),
    (err) => {
      assert.equal(err.status, 409);
      assert.match(err.message, /Overlapping class schedules/i);
      return true;
    }
  );
  assert.equal(state.attendanceRecords.length, 0);
});

test('5. Multiple assignments with no matching schedule rejects with 422 and creates no record', async () => {
  resetState();
  state.assignments = [
    {
      id: 401,
      section_id: 10,
      subject_name: 'Mathematics',
      day: 'Monday - Friday',
      start_time: '08:00:00',
      late_after: '08:15:00',
      end_time: '09:00:00',
      is_active: true,
    },
    {
      id: 402,
      section_id: 10,
      subject_name: 'Science',
      day: 'Monday - Friday',
      start_time: '09:30:00',
      late_after: '09:45:00',
      end_time: '10:30:00',
      is_active: true,
    },
  ];

  await assert.rejects(
    () => attendanceService.processDeviceScan({
      student_id: '24-3445',
      method: 'Fingerprint',
      timestamp: MONDAY_09_15,
      device_key: 'test-key',
    }),
    (err) => {
      assert.equal(err.status, 422);
      assert.match(err.message, /No scheduled class is active|scheduled class hours/i);
      return true;
    }
  );
  assert.equal(state.attendanceRecords.length, 0);
});

test('6. Scanning on an incorrect scheduled day is rejected without creating a record', async () => {
  resetState();
  state.assignments = [
    {
      id: 501,
      section_id: 10,
      subject_name: 'Mathematics',
      day: 'Monday, Wednesday, Friday',
      start_time: '08:00:00',
      late_after: '08:15:00',
      end_time: '09:00:00',
      is_active: true,
    },
  ];

  await assert.rejects(
    () => attendanceService.processDeviceScan({
      student_id: '24-3445',
      method: 'Fingerprint',
      timestamp: TUESDAY_08_10,
      device_key: 'test-key',
    }),
    (err) => {
      assert.equal(err.status, 422);
      assert.match(err.message, /No scheduled class is active|scheduled/i);
      return true;
    }
  );
  assert.equal(state.attendanceRecords.length, 0);
});

test('7. Scanning before class starts or after class ends is rejected without creating a record', async () => {
  resetState();
  state.assignments = [
    {
      id: 601,
      section_id: 10,
      subject_name: 'Mathematics',
      day: 'Monday - Friday',
      start_time: '08:00:00',
      late_after: '08:15:00',
      end_time: '09:00:00',
      is_active: true,
    },
  ];

  // Before start
  await assert.rejects(
    () => attendanceService.processDeviceScan({
      student_id: '24-3445',
      method: 'Fingerprint',
      timestamp: MONDAY_07_55,
      device_key: 'test-key',
    }),
    (err) => err.status === 422
  );

  // After end
  await assert.rejects(
    () => attendanceService.processDeviceScan({
      student_id: '24-3445',
      method: 'Fingerprint',
      timestamp: MONDAY_09_05,
      device_key: 'test-key',
    }),
    (err) => err.status === 422
  );

  assert.equal(state.attendanceRecords.length, 0);
});

test('8. Duplicate attendance prevention for same student, subject, and period', async () => {
  resetState();
  state.assignments = [
    {
      id: 701,
      section_id: 10,
      subject_name: 'Mathematics',
      day: 'Monday - Friday',
      start_time: '08:00:00',
      late_after: '08:15:00',
      end_time: '09:00:00',
      is_active: true,
    },
  ];

  const first = await attendanceService.processDeviceScan({
    student_id: '24-3445',
    method: 'Fingerprint',
    timestamp: MONDAY_08_10,
    device_key: 'test-key',
  });
  assert.equal(first.success, true);
  assert.equal(state.attendanceRecords.length, 1);

  const second = await attendanceService.processDeviceScan({
    student_id: '24-3445',
    method: 'Fingerprint',
    timestamp: MONDAY_08_25,
    device_key: 'test-key',
  });
  assert.equal(second.already_recorded, true);
  assert.equal(second.assignment_id, 701);
  assert.equal(state.attendanceRecords.length, 1);
});

test('9. fingerprintController.attendanceScan returns 422/409 JSON cleanly on schedule rejection', async () => {
  resetState();
  state.assignments = [
    {
      id: 801,
      section_id: 10,
      subject_name: 'Mathematics',
      day: 'Monday - Friday',
      start_time: '08:00:00',
      late_after: '08:15:00',
      end_time: '09:00:00',
      is_active: true,
    },
  ];

  let statusCode = null;
  let jsonBody = null;
  const req = {
    fingerprintDevice: { deviceId: 'FP-01', deviceKey: 'test-key' },
    body: {
      event_id: 'evt-1',
      sensor_slot: 5,
      scan_status: 'matched',
      scanned_at: MONDAY_09_15,
    },
  };
  const res = {
    status(code) {
      statusCode = code;
      return res;
    },
    json(body) {
      jsonBody = body;
      return res;
    },
  };

  await fingerprintController.attendanceScan(req, res, (err) => {
    throw err;
  });

  assert.equal(statusCode, 422);
  assert.equal(jsonBody.allowed, false);
  assert.match(jsonBody.error, /scheduled class hours/i);
  assert.equal(state.scanEventFinishCalls.length, 1);
  assert.equal(state.scanEventFinishCalls[0].httpStatus, 422);
});
