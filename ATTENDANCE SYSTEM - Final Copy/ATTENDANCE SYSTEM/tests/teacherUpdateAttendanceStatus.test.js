'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

process.env.NODE_ENV = 'test';
process.env.SUPABASE_URL = process.env.SUPABASE_URL || 'https://example.supabase.co';
process.env.SUPABASE_KEY = process.env.SUPABASE_KEY || 'sb_publishable_test_key';
process.env.JWT_SECRET = process.env.JWT_SECRET || '0123456789abcdef0123456789abcdef';

const supabaseConfigPath = require.resolve('../backend/config/supabase');
const supabaseServicePath = require.resolve('../backend/services/supabaseService');
const attendanceControllerPath = require.resolve('../controllers/attendanceController');

const state = {
  record: {
    id: 55,
    status: 'Late',
    date: '2026-12-17',
    time_in: '22:50:00',
    assignment_id: 101,
    student_id: 7,
    students: {
      full_name: 'Mico Lazo',
      student_id: '2026-7897',
      section_id: 10,
    },
  },
  assignmentsByTeacher: new Map([
    ['10', [{ id: 101, section_id: 10 }]],
    ['20', [{ id: 202, section_id: 20 }]],
  ]),
  logs: [],
};

require.cache[supabaseConfigPath] = {
  id: supabaseConfigPath,
  filename: supabaseConfigPath,
  loaded: true,
  exports: {
    supabase: {
      from(table) {
        if (table !== 'attendance') throw new Error(`Unexpected table: ${table}`);
        return {
          select() {
            return {
              eq() {
                return {
                  async maybeSingle() {
                    return { data: state.record, error: null };
                  },
                };
              },
            };
          },
          update(patch) {
            return {
              eq() {
                return {
                  select() {
                    return {
                      async single() {
                        state.record = { ...state.record, ...patch };
                        return { data: state.record, error: null };
                      },
                    };
                  },
                };
              },
            };
          },
        };
      },
    },
  },
};

require.cache[supabaseServicePath] = {
  id: supabaseServicePath,
  filename: supabaseServicePath,
  loaded: true,
  exports: {
    async getTeacherAssignments(userId) {
      return state.assignmentsByTeacher.get(String(userId)) || [];
    },
    async createLog(entry) {
      state.logs.push(entry);
    },
  },
};

delete require.cache[attendanceControllerPath];
const attendanceController = require(attendanceControllerPath);

function mockRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
  };
}

test('Teacher can update status for assigned class and Activity Log records previous/new status, teacher, and time', async () => {
  state.logs = [];
  state.record.status = 'Late';

  // Unassigned teacher 20 -> 403
  const forbiddenRes = mockRes();
  await attendanceController.update(
    { params: { id: '55' }, query: {}, body: { status: 'Excused' }, user: { id: 20, role: 'Teacher', full_name: 'Other Teacher' }, ip: '127.0.0.1' },
    forbiddenRes,
    (err) => { throw err; }
  );
  assert.equal(forbiddenRes.statusCode, 403);
  assert.equal(state.record.status, 'Late');
  assert.equal(state.logs.length, 0);

  // Invalid status -> 400
  const invalidRes = mockRes();
  await attendanceController.update(
    { params: { id: '55' }, query: {}, body: { status: 'Invalid' }, user: { id: 10, role: 'Teacher', full_name: 'King' }, ip: '127.0.0.1' },
    invalidRes,
    (err) => { throw err; }
  );
  assert.equal(invalidRes.statusCode, 400);

  // Assigned teacher 10 updates Late -> Excused -> 200 + audit log
  const okRes = mockRes();
  await attendanceController.update(
    {
      params: { id: '55' },
      query: {},
      body: { status: 'Excused' },
      user: { id: 10, role: 'Teacher', full_name: 'King', email: 'king@school.edu' },
      ip: '127.0.0.1',
    },
    okRes,
    (err) => { throw err; }
  );
  assert.equal(okRes.statusCode, 200);
  assert.equal(okRes.body.ok, true);
  assert.equal(okRes.body.previous_status, 'Late');
  assert.equal(okRes.body.status, 'Excused');
  assert.equal(state.record.status, 'Excused');
  assert.equal(state.logs.length, 1);
  assert.equal(state.logs[0].action, 'Attendance Status Updated');
  assert.match(state.logs[0].details, /Previous Status: Late/);
  assert.match(state.logs[0].details, /New Status: Excused/);
  assert.match(state.logs[0].details, /Teacher: King \(king@school\.edu\)/);
  assert.match(state.logs[0].details, /PHT/);

  // Excused record can be changed to Absent via Update Status -> 200 + audit log
  const excusedToAbsentRes = mockRes();
  await attendanceController.update(
    {
      params: { id: '55' },
      query: {},
      body: { status: 'Absent' },
      user: { id: 10, role: 'Teacher', full_name: 'King', email: 'king@school.edu' },
      ip: '127.0.0.1',
    },
    excusedToAbsentRes,
    (err) => { throw err; }
  );
  assert.equal(excusedToAbsentRes.statusCode, 200);
  assert.equal(excusedToAbsentRes.body.previous_status, 'Excused');
  assert.equal(excusedToAbsentRes.body.status, 'Absent');
  assert.equal(state.record.status, 'Absent');
  assert.equal(state.logs.length, 2);
  assert.match(state.logs[1].details, /Previous Status: Excused/);
  assert.match(state.logs[1].details, /New Status: Absent/);
});
