const test = require('node:test');
const assert = require('node:assert/strict');

const state = {
  tables: {},
  calls: [],
  logs: [],
};

function matches(row, filter) {
  const actual = row[filter.key];
  if (filter.type === 'in') return filter.value.map(String).includes(String(actual));
  if (filter.type === 'ilike') return String(actual || '').toLowerCase() === String(filter.value).toLowerCase();
  return String(actual) === String(filter.value);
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
  update(values) { this.operation = 'update'; this.values = values; return this; }
  insert(values) { this.operation = 'insert'; this.values = values; return this; }
  delete() { this.operation = 'delete'; return this; }

  then(resolve, reject) {
    return this.execute().then(resolve, reject);
  }

  async execute(single) {
    const tableRows = state.tables[this.table] || [];
    const selected = tableRows.filter((row) => this.filters.every((filter) => matches(row, filter)));
    state.calls.push({ table: this.table, operation: this.operation });

    if (this.operation === 'update') {
      selected.forEach((row) => Object.assign(row, this.values));
      return { data: selected, error: null };
    }
    if (this.operation === 'insert') {
      const rows = Array.isArray(this.values) ? this.values : [this.values];
      rows.forEach((row) => {
        if (row.id === undefined) row.id = tableRows.length + 1;
        tableRows.push(row);
      });
      state.tables[this.table] = tableRows;
      return { data: rows, error: null };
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
  getSchedules: async (sectionId) => (state.tables.attendance_schedules || [])
    .filter((row) => String(row.section_id) === String(sectionId)),
  createLog: async (log) => { state.logs.push(log); return [log]; },
};

const configPath = require.resolve('../config/supabase');
const servicePath = require.resolve('../services/supabaseService');
require.cache[configPath] = {
  id: configPath,
  filename: configPath,
  loaded: true,
  exports: { supabase },
};
require.cache[servicePath] = {
  id: servicePath,
  filename: servicePath,
  loaded: true,
  exports: service,
};
const scheduleController = require('../controllers/scheduleController');

function resetState({ assignments = [], fallback = [] } = {}) {
  state.tables = {
    sections: [{ id: 1, name: 'Rizal', subject_name: 'Math' }],
    section_subjects: [
      { section_id: 1, grade_subject_id: 2, subject_key: 'math' },
      { section_id: 1, grade_subject_id: 3, subject_key: 'ap' },
    ],
    grade_subjects: [
      { id: 2, subject_name: 'Math' },
      { id: 3, subject_name: 'Ap' },
    ],
    teacher_sections: assignments,
    attendance_schedules: fallback,
  };
  state.calls = [];
  state.logs = [];
}

function response() {
  return {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
}

function run(controller, req) {
  const res = response();
  return controller(req, res, (error) => { throw error; }).then(() => res);
}

function scheduleBody(overrides) {
  return {
    section_id: 1,
    subject_name: 'Ap',
    day: 'Monday',
    start_time: '08:30',
    late_after: '08:45',
    end_time: '09:30',
    assignment_ids: [10],
    is_create: true,
    ...overrides,
  };
}

test('schedule creation rejects a subject that is not linked to the section', async () => {
  resetState({ assignments: [{ id: 10, section_id: 1, subject_name: 'Ap', is_active: true }] });
  const res = await run(scheduleController.update, { body: scheduleBody({ subject_name: 'Science' }) });

  assert.equal(res.statusCode, 400);
  assert.match(res.body.error, /does not belong to this section/);
  assert.equal(state.calls.some((call) => call.operation === 'update' || call.operation === 'insert'), false);
});

test('schedule creation blocks overlap with a section-level fallback schedule', async () => {
  resetState({
    assignments: [{ id: 10, section_id: 1, subject_name: 'Ap', is_active: true }],
    fallback: [{
      id: 20,
      section_id: 1,
      day: 'Monday',
      start_time: '08:00',
      late_after: '08:15',
      end_time: '09:00',
    }],
  });
  const res = await run(scheduleController.update, { body: scheduleBody() });

  assert.equal(res.statusCode, 409);
  assert.match(res.body.error, /Monday/);
  assert.match(res.body.error, /Math/);
  assert.equal(state.calls.some((call) => call.operation === 'update'), false);
});

test('editing excludes only its own assignment and permits a back-to-back slot', async () => {
  resetState({
    assignments: [{
      id: 10,
      section_id: 1,
      subject_name: 'Ap',
      is_active: true,
      day: 'Monday',
      start_time: '08:00',
      late_after: '08:15',
      end_time: '09:00',
    }],
  });
  const res = await run(scheduleController.update, {
    body: scheduleBody({
      start_time: '09:00',
      late_after: '09:15',
      end_time: '10:00',
      is_create: false,
    }),
  });

  assert.equal(res.statusCode, 200);
  assert.equal(state.tables.teacher_sections[0].start_time, '09:00');
  assert.equal(state.logs[0].category, 'Schedule Creation and Modification');
});

test('adding a schedule logs a concise Section and Subject creation entry', async () => {
  resetState({
    assignments: [{
      id: 10,
      section_id: 1,
      subject_name: 'Ap',
      is_active: true,
      day: null,
      start_time: null,
      late_after: null,
      end_time: null,
    }],
  });
  const res = await run(scheduleController.update, { body: scheduleBody() });

  assert.equal(res.statusCode, 200);
  assert.equal(state.logs[0].action, 'Add Schedule');
  assert.equal(state.logs[0].details, 'Added schedule for Rizal — Ap.');
  assert.equal(state.logs[0].category, 'Schedule Creation and Modification');
});

test('editing a fallback schedule uses its own table identity instead of blank assignments', async () => {
  resetState({
    assignments: [{
      id: 10,
      section_id: 1,
      subject_name: 'Ap',
      is_active: true,
      day: null,
      start_time: null,
      late_after: null,
      end_time: null,
    }],
    fallback: [{
      id: 20,
      section_id: 1,
      day: 'Monday',
      start_time: '08:00',
      late_after: '08:15',
      end_time: '09:00',
    }],
  });
  state.tables.sections[0].subject_name = 'Ap';
  const res = await run(scheduleController.update, {
    body: scheduleBody({
      schedule_source: 'attendance_schedules',
      schedule_id: 20,
      assignment_ids: [],
      original_day: 'Monday',
      is_create: false,
    }),
  });

  assert.equal(res.statusCode, 200);
  assert.equal(state.tables.attendance_schedules[0].start_time, '08:30');
  assert.equal(state.tables.teacher_sections[0].start_time, null);
});

test('removing a secondary subject schedule preserves the primary fallback schedule', async () => {
  resetState({
    assignments: [{
      id: 10,
      section_id: 1,
      subject_name: 'Ap',
      is_active: true,
      day: 'Monday',
      start_time: '09:00',
      late_after: '09:15',
      end_time: '10:00',
    }],
    fallback: [{
      id: 20,
      section_id: 1,
      day: 'Monday',
      start_time: '08:00',
      late_after: '08:15',
      end_time: '09:00',
    }],
  });
  const res = await run(scheduleController.delete, {
    query: { section_id: 1, subject_name: 'Ap' },
    body: {},
  });

  assert.equal(res.statusCode, 200);
  assert.equal(state.tables.sections.length, 1);
  assert.equal(state.tables.attendance_schedules.length, 1);
  assert.equal(state.tables.teacher_sections[0].start_time, null);
});

test('editing an existing schedule updates subject, teacher, day, times, and classroom without duplicating', async () => {
  resetState({
    assignments: [{
      id: 10,
      user_id: 5,
      section_id: 1,
      subject_name: 'Filipino',
      classroom: 'Room 101',
      is_active: true,
      day: 'Monday',
      start_time: '08:00',
      late_after: '08:15',
      end_time: '09:00',
    }],
  });
  state.tables.section_subjects.push({ section_id: 1, grade_subject_id: 2, subject_key: 'ap' });
  state.tables.grade_subjects.push({ id: 2, subject_name: 'Ap' });

  const res = await run(scheduleController.update, {
    body: scheduleBody({
      subject_name: 'Ap',
      original_subject_name: 'Filipino',
      teacher_id: 9,
      classroom: 'Room 202',
      day: 'Wednesday',
      start_time: '10:00',
      late_after: '10:15',
      end_time: '11:00',
      assignment_ids: [10],
      schedule_source: 'teacher_sections',
      is_create: false,
    }),
  });

  assert.equal(res.statusCode, 200);
  assert.equal(state.tables.teacher_sections.length, 1);
  assert.equal(state.tables.teacher_sections[0].id, 10);
  assert.equal(state.tables.teacher_sections[0].user_id, 9);
  assert.equal(state.tables.teacher_sections[0].subject_name, 'Ap');
  assert.equal(state.tables.teacher_sections[0].classroom, 'Room 202');
  assert.equal(state.tables.teacher_sections[0].day, 'Wednesday');
  assert.equal(state.tables.teacher_sections[0].start_time, '10:00');
});

test('schedule update rejects teacher and classroom conflicts across sections', async () => {
  resetState({
    assignments: [
      {
        id: 10,
        user_id: 5,
        section_id: 1,
        subject_name: 'Filipino',
        classroom: 'Room 101',
        is_active: true,
        day: 'Monday',
        start_time: '08:00',
        late_after: '08:15',
        end_time: '09:00',
      },
      {
        id: 11,
        user_id: 7,
        section_id: 2,
        subject_name: 'Ap',
        classroom: 'Room 102',
        is_active: true,
        day: 'Monday',
        start_time: '08:30',
        late_after: '08:45',
        end_time: '09:30',
      },
    ],
  });

  const teacherConflictRes = await run(scheduleController.update, {
    body: scheduleBody({
      section_id: 1,
      subject_name: 'Filipino',
      teacher_id: 7,
      classroom: 'Room 101',
      day: 'Monday',
      start_time: '08:30',
      late_after: '08:45',
      end_time: '09:30',
      assignment_ids: [10],
      schedule_source: 'teacher_sections',
      is_create: false,
    }),
  });
  assert.equal(teacherConflictRes.statusCode, 409);
  assert.match(teacherConflictRes.body.error, /Teacher schedule conflict/i);

  const classroomConflictRes = await run(scheduleController.update, {
    body: scheduleBody({
      section_id: 1,
      subject_name: 'Filipino',
      teacher_id: 5,
      classroom: 'Room 102',
      day: 'Monday',
      start_time: '08:30',
      late_after: '08:45',
      end_time: '09:30',
      assignment_ids: [10],
      schedule_source: 'teacher_sections',
      is_create: false,
    }),
  });
  assert.equal(classroomConflictRes.statusCode, 409);
  assert.match(classroomConflictRes.body.error, /Classroom conflict/i);
});
