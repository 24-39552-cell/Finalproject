const test = require('node:test');
const assert = require('node:assert/strict');

const state = {
  tables: {},
  logs: [],
};

function matches(row, filter) {
  const actual = row[filter.key];
  if (filter.type === 'in') return filter.value.map(String).includes(String(actual));
  if (filter.type === 'ilike') return String(actual || '').toLowerCase() === String(filter.value).toLowerCase();
  if (filter.type === 'eq') {
    if (typeof filter.value === 'boolean') return Boolean(actual) === filter.value;
    return String(actual) === String(filter.value);
  }
  return true;
}

class Query {
  constructor(table) {
    this.table = table;
    this.operation = 'select';
    this.filters = [];
    this.values = null;
  }

  select() { return this; }
  eq(key, value) { this.filters.push({ type: 'eq', key, value }); return this; }
  ilike(key, value) { this.filters.push({ type: 'ilike', key, value }); return this; }
  in(key, value) { this.filters.push({ type: 'in', key, value }); return this; }
  limit() { return this; }
  maybeSingle() { return this.execute(true); }
  single() { return this.execute(true); }
  insert(values) { this.operation = 'insert'; this.values = values; return this; }
  update(values) { this.operation = 'update'; this.values = values; return this; }
  delete() { this.operation = 'delete'; return this; }

  then(resolve, reject) {
    return this.execute().then(resolve, reject);
  }

  async execute(single) {
    const tableRows = state.tables[this.table] || [];
    const selected = tableRows.filter((row) => this.filters.every((filter) => matches(row, filter)));

    if (this.operation === 'insert') {
      const rows = Array.isArray(this.values) ? this.values : [this.values];
      const inserted = rows.map((row) => ({ ...row }));
      state.tables[this.table] = tableRows.concat(inserted);
      return { data: inserted, error: null };
    }
    if (this.operation === 'update') {
      selected.forEach((row) => Object.assign(row, this.values));
      return { data: selected, error: null };
    }
    if (this.operation === 'delete') {
      state.tables[this.table] = tableRows.filter((row) => !selected.includes(row));
      return { data: null, error: null };
    }
    return { data: single ? (selected[0] || null) : selected, error: null };
  }
}

const supabase = { from: (table) => new Query(table) };
const service = {
  getStudentById: async (id, opts = {}) => {
    const row = (state.tables.students || []).find((s) => String(s.id) === String(id)) || null;
    if (row) {
      if (!opts.includeArchived && row.is_archived === true) return null;
      return row;
    }
    if (opts.includeArchived) {
      const arch = (state.tables.archived_students || []).find((s) => String(s.id) === String(id)) || null;
      return arch ? { ...arch, is_archived: true } : null;
    }
    return null;
  },
  deleteStudent: async (id, archivedBy) => {
    const idx = (state.tables.students || []).findIndex((s) => String(s.id) === String(id));
    if (idx >= 0) {
      const [row] = state.tables.students.splice(idx, 1);
      state.tables.archived_students.push({
        ...row,
        is_archived: true,
        archived_at: '2026-12-02T12:00:00.000Z',
        archived_by: archivedBy || 'Administrator',
      });
    }
    return true;
  },
  permanentlyDeleteStudent: async (id) => {
    state.tables.attendance = (state.tables.attendance || []).filter((a) => String(a.student_id) !== String(id));
    state.tables.archived_students = (state.tables.archived_students || []).filter((s) => String(s.id) !== String(id));
    state.tables.students = (state.tables.students || []).filter((s) => String(s.id) !== String(id));
    return true;
  },
  createLog: async (log) => {
    state.logs.push(log);
    return [log];
  },
};

require.cache[require.resolve('../config/supabase')] = {
  id: require.resolve('../config/supabase'),
  filename: require.resolve('../config/supabase'),
  loaded: true,
  exports: { supabase, getAuthenticatedClient: () => supabase },
};
require.cache[require.resolve('../services/supabaseService')] = {
  id: require.resolve('../services/supabaseService'),
  filename: require.resolve('../services/supabaseService'),
  loaded: true,
  exports: service,
};

const studentController = require('../controllers/studentController');
const userController = require('../controllers/userController');
const archiveController = require('../controllers/archiveController');

function runController(handler, req) {
  return new Promise((resolve, reject) => {
    const res = {
      statusCode: 200,
      status(code) { this.statusCode = code; return this; },
      json(payload) { resolve({ status: this.statusCode, body: payload }); },
    };
    Promise.resolve(handler(req, res, reject)).catch(reject);
  });
}

function resetState() {
  state.logs = [];
  state.tables = {
    students: [
      { id: 1, student_id: '2026-0001', full_name: 'Juan Dela Cruz', section_id: 10, is_active: true, is_archived: false, sections: { id: 10, name: 'Rizal', grade_level: 'Grade 10' } },
    ],
    archived_students: [],
    attendance: [
      { id: 50, student_id: 1, date: '2026-12-01', status: 'Present' },
    ],
    users: [
      { id: 2, full_name: 'Admin User', email: 'admin@binhs.edu.ph', role: 'Administrator', is_active: true, is_archived: false },
      { id: 3, full_name: 'Maria Santos', email: 'maria@binhs.edu.ph', role: 'Teacher', is_active: true, is_archived: false },
    ],
    archived_users: [],
    teacher_sections: [
      { id: 11, user_id: 3, section_id: 10, subject_name: 'Math', is_active: true, is_archived: false },
    ],
    archived_teacher_sections: [],
    sessions: [{ id: 99, user_id: 3 }],
    sections: [
      { id: 10, name: 'Rizal', grade_level: 'Grade 10', school_year: '2026-2027', subject_name: 'Math', is_archived: false },
    ],
    archived_sections: [],
    section_subjects: [],
    grade_subjects: [],
    devices: [],
  };
}

test('student delete moves record to archived_students and preserves attendance history', async () => {
  resetState();
  const res = await runController(studentController.delete, {
    params: { id: 1 },
    query: {},
    user: { id: 2, full_name: 'Admin User', role: 'Administrator' },
    ip: '127.0.0.1',
  });
  assert.equal(res.status, 200);
  assert.equal(res.body.archived, true);
  assert.equal(state.tables.students.length, 0);
  assert.equal(state.tables.archived_students.length, 1);
  assert.equal(state.tables.archived_students[0].id, 1);
  assert.equal(state.tables.archived_students[0].archived_by, 'Admin User');
  assert.equal(state.tables.attendance.length, 1);
});

test('archive list filters by type and search query from dedicated archive tables', async () => {
  resetState();
  const stu = state.tables.students.pop();
  state.tables.archived_students.push({ ...stu, is_archived: true, archived_at: '2026-12-02T10:00:00.000Z' });
  const teacher = state.tables.users.pop();
  state.tables.archived_users.push({ ...teacher, is_archived: true, archived_at: '2026-12-02T11:00:00.000Z' });
  const ts = state.tables.teacher_sections.pop();
  state.tables.archived_teacher_sections.push({ ...ts, user_id: 2, is_archived: true, archived_at: '2026-12-02T12:00:00.000Z' });

  const allRes = await runController(archiveController.list, { query: {} });
  assert.equal(allRes.status, 200);
  assert.equal(allRes.body.total, 3);
  assert.equal(allRes.body.rows[0].record_type, 'Teacher Assignments');

  const stuOnly = await runController(archiveController.list, { query: { type: 'Students', q: 'Juan' } });
  assert.equal(stuOnly.body.total, 1);
  assert.equal(stuOnly.body.rows[0].entity, 'student');
});

test('restoring a student moves it back to students with original ID and rejects active restore', async () => {
  resetState();
  const stu = state.tables.students.pop();
  state.tables.archived_students.push({
    ...stu,
    is_archived: true,
    archived_at: '2026-12-02T10:00:00.000Z',
    archived_by: 'Admin User',
  });

  const restoreRes = await runController(archiveController.restore, {
    params: { entity: 'student', id: '1' },
    query: {},
    body: {},
    user: { id: 2, full_name: 'Admin User', role: 'Administrator' },
    ip: '127.0.0.1',
  });
  assert.equal(restoreRes.status, 200);
  assert.equal(state.tables.archived_students.length, 0);
  assert.equal(state.tables.students.length, 1);
  assert.equal(state.tables.students[0].id, 1);
  assert.equal(state.tables.students[0].is_archived, false);
  assert.equal(state.tables.students[0].archived_at, null);
  assert.equal(state.tables.students[0].archived_by, null);

  const dupRestore = await runController(archiveController.restore, {
    params: { entity: 'student', id: '1' },
    query: {},
    body: {},
    user: { id: 2, full_name: 'Admin User', role: 'Administrator' },
    ip: '127.0.0.1',
  });
  assert.equal(dupRestore.status, 409);
});

test('archiving and restoring teacher moves user and teacher_sections between active and archive tables', async () => {
  resetState();
  const adminBlock = await runController(userController.delete, {
    params: { id: 2 },
    query: {},
    user: { id: 2, full_name: 'Admin User', role: 'Administrator' },
    ip: '127.0.0.1',
  });
  assert.equal(adminBlock.status, 403);

  const archiveTeacher = await runController(userController.delete, {
    params: { id: 3 },
    query: {},
    user: { id: 2, full_name: 'Admin User', role: 'Administrator' },
    ip: '127.0.0.1',
  });
  assert.equal(archiveTeacher.status, 200);
  assert.equal(state.tables.users.length, 1);
  assert.equal(state.tables.archived_users.length, 1);
  assert.equal(state.tables.archived_users[0].id, 3);
  assert.equal(state.tables.teacher_sections.length, 0);
  assert.equal(state.tables.archived_teacher_sections.length, 1);
  assert.equal(state.tables.archived_teacher_sections[0].id, 11);

  const restoreTeacher = await runController(archiveController.restore, {
    params: { entity: 'teacher', id: '3' },
    query: {},
    body: {},
    user: { id: 2, full_name: 'Admin User', role: 'Administrator' },
    ip: '127.0.0.1',
  });
  assert.equal(restoreTeacher.status, 200);
  assert.equal(state.tables.archived_users.length, 0);
  assert.equal(state.tables.users.length, 2);
  assert.equal(state.tables.archived_teacher_sections.length, 0);
  assert.equal(state.tables.teacher_sections.length, 1);
  assert.equal(state.tables.teacher_sections[0].id, 11);
  assert.equal(state.tables.teacher_sections[0].is_active, true);
});

test('permanent delete rejects active records and permanently removes archived records', async () => {
  resetState();
  const activeRes = await runController(archiveController.permanentDelete, {
    params: { entity: 'student', id: '1' },
    query: {},
    body: {},
    user: { id: 2, full_name: 'Admin User', role: 'Administrator' },
    ip: '127.0.0.1',
  });
  assert.equal(activeRes.status, 409);

  const stu = state.tables.students.pop();
  state.tables.archived_students.push({ ...stu, is_archived: true });
  const permRes = await runController(archiveController.permanentDelete, {
    params: { entity: 'student', id: '1' },
    query: {},
    body: {},
    user: { id: 2, full_name: 'Admin User', role: 'Administrator' },
    ip: '127.0.0.1',
  });
  assert.equal(permRes.status, 200);
  assert.equal(state.tables.archived_students.length, 0);
  assert.equal(state.tables.students.length, 0);
  assert.equal(state.tables.attendance.length, 0);
});
