const test = require('node:test');
const assert = require('node:assert/strict');
const {
  validateSchedule,
  findScheduleConflict,
  formatScheduleConflict,
} = require('../utils/scheduleValidation');

test('schedule validation accepts cutoff at start and HH:mm:ss input', () => {
  assert.equal(validateSchedule({
    day: 'Monday, Wednesday',
    start_time: '08:00:00',
    late_after: '08:00',
    end_time: '09:00:00',
  }), null);
});

test('schedule validation rejects an end time outside the class window', () => {
  assert.equal(validateSchedule({
    day: 'Monday',
    start_time: '08:00',
    late_after: '09:00',
    end_time: '09:00',
  }), 'Late cutoff time must be at or after the class start and before the class end.');
});

test('overlap detection allows adjacent schedules and rejects same-day overlap', () => {
  const proposed = {
    section_id: 7,
    subject_name: 'Ap',
    day: 'Monday',
    start_time: '09:00',
    end_time: '10:00',
  };
  const existing = [{
    id: 11,
    section_id: 7,
    subject_name: 'Math',
    day: 'Monday',
    start_time: '08:00',
    end_time: '09:00',
  }];
  assert.equal(findScheduleConflict(proposed, existing), null);

  existing[0].end_time = '09:15';
  const conflict = findScheduleConflict(proposed, existing);
  assert.equal(conflict.subject_name, 'Math');
  assert.deepEqual(conflict.days, ['Monday']);
  assert.match(formatScheduleConflict(conflict, proposed), /Monday.*Math/);
});

test('conflict exclusion uses schedule source and id without colliding across tables', () => {
  const proposed = {
    section_id: 7,
    subject_name: 'Ap',
    day: 'Monday',
    start_time: '08:30',
    end_time: '09:30',
  };
  const existing = [
    { id: 11, section_id: 7, subject_name: 'Ap', day: 'Monday', start_time: '08:00', end_time: '09:00', schedule_source: 'teacher_sections' },
    { id: 11, section_id: 7, subject_name: 'Math', day: 'Monday', start_time: '08:00', end_time: '09:00', schedule_source: 'attendance_schedules' },
  ];

  const conflict = findScheduleConflict(proposed, existing, [
    { source: 'teacher_sections', id: 11 },
  ]);
  assert.equal(conflict.subject_name, 'Math');
});
