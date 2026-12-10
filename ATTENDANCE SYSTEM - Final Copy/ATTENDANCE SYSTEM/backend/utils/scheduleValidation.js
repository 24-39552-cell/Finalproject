const {
  expandScheduleDays,
  isScheduledOnDate,
  timeToSeconds,
  timesOverlap,
} = require('./time');

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function validateSchedule(schedule) {
  const day = String(schedule.day || '').trim();
  if (!day || expandScheduleDays(day).size === 0) {
    return 'Select at least one scheduled day.';
  }

  const start = timeToSeconds(String(schedule.start_time || '').slice(0, 8));
  const cutoff = timeToSeconds(String(schedule.late_after || '').slice(0, 8));
  const end = timeToSeconds(String(schedule.end_time || '').slice(0, 8));
  if (start === null || cutoff === null || end === null) {
    return 'Enter valid class start, late cutoff, and end times.';
  }
  if (start >= end) {
    return 'Class start time must be before the class end time.';
  }
  if (cutoff < start || cutoff >= end) {
    return 'Late cutoff time must be at or after the class start and before the class end.';
  }

  return null;
}

function findScheduleConflict(schedule, existingSchedules, excludedIds = []) {
  const excluded = new Set(excludedIds.map((item) =>
    item && typeof item === 'object'
      ? `${item.source || ''}:${item.id}`
      : String(item)
  ));
  const newDays = expandScheduleDays(schedule.day);
  const start = String(schedule.start_time || '').slice(0, 8);
  const end = String(schedule.end_time || '').slice(0, 8);
  const newSubject = String(schedule.subject_name || '').trim().toLowerCase();

  for (const existing of existingSchedules || []) {
    if (existing.is_active === false || existing.is_active === 0) continue;
    if (String(existing.section_id) !== String(schedule.section_id)) continue;
    const source = existing.schedule_source || existing.source || '';
    if (excluded.has(String(existing.id)) || excluded.has(`${source}:${existing.id}`)) continue;
    if (!existing.start_time || !existing.end_time) continue;

    if (!timesOverlap(start, end, existing.start_time, existing.end_time)) continue;

    if (!existing.day || !String(existing.day).trim()) continue;
    const existingDays = expandScheduleDays(existing.day);
    const overlappingDays = Array.from(newDays)
      .filter((dayNumber) => existingDays.has(dayNumber))
      .sort((a, b) => a - b);
    if (!overlappingDays.length) continue;

    const existingSubject = String(existing.subject_name || '').trim().toLowerCase();
    return {
      type: newSubject && newSubject === existingSubject ? 'duplicate_subject' : 'section_time_overlap',
      subject_name: existing.subject_name || '',
      days: overlappingDays.map((dayNumber) => DAY_NAMES[dayNumber]),
      start_time: String(existing.start_time).slice(0, 5),
      end_time: String(existing.end_time).slice(0, 5),
    };
  }

  return null;
}

function findTeacherConflict(schedule, existingSchedules, excludedIds = []) {
  const teacherId = schedule.teacher_id ? String(schedule.teacher_id).trim() : '';
  if (!teacherId) return null;

  const excluded = new Set(excludedIds.map((item) =>
    item && typeof item === 'object'
      ? `${item.source || ''}:${item.id}`
      : String(item)
  ));
  const newDays = expandScheduleDays(schedule.day);
  const start = String(schedule.start_time || '').slice(0, 8);
  const end = String(schedule.end_time || '').slice(0, 8);

  for (const existing of existingSchedules || []) {
    if (existing.is_active === false || existing.is_active === 0) continue;
    if (String(existing.user_id || existing.teacher_id || '') !== teacherId) continue;
    const source = existing.schedule_source || existing.source || 'teacher_sections';
    if (excluded.has(String(existing.id)) || excluded.has(`${source}:${existing.id}`)) continue;
    if (!existing.start_time || !existing.end_time) continue;
    if (!timesOverlap(start, end, existing.start_time, existing.end_time)) continue;

    if (!existing.day || !String(existing.day).trim()) continue;
    const existingDays = expandScheduleDays(existing.day);
    const overlappingDays = Array.from(newDays)
      .filter((dayNumber) => existingDays.has(dayNumber))
      .sort((a, b) => a - b);
    if (!overlappingDays.length) continue;

    return {
      type: 'teacher_time_overlap',
      section_name: existing.section_name || (existing.sections && existing.sections.name) || `Section #${existing.section_id}`,
      subject_name: existing.subject_name || '',
      days: overlappingDays.map((dayNumber) => DAY_NAMES[dayNumber]),
      start_time: String(existing.start_time).slice(0, 5),
      end_time: String(existing.end_time).slice(0, 5),
    };
  }

  return null;
}

function findClassroomConflict(schedule, existingSchedules, excludedIds = []) {
  const classroom = String(schedule.classroom || '').trim();
  if (!classroom) return null;

  const excluded = new Set(excludedIds.map((item) =>
    item && typeof item === 'object'
      ? `${item.source || ''}:${item.id}`
      : String(item)
  ));
  const newDays = expandScheduleDays(schedule.day);
  const start = String(schedule.start_time || '').slice(0, 8);
  const end = String(schedule.end_time || '').slice(0, 8);
  const classroomKey = classroom.toLowerCase();

  for (const existing of existingSchedules || []) {
    if (existing.is_active === false || existing.is_active === 0) continue;
    const existingClassroom = String(existing.classroom || '').trim().toLowerCase();
    if (!existingClassroom || existingClassroom !== classroomKey) continue;
    const source = existing.schedule_source || existing.source || '';
    if (excluded.has(String(existing.id)) || excluded.has(`${source}:${existing.id}`)) continue;
    if (!existing.start_time || !existing.end_time) continue;
    if (!timesOverlap(start, end, existing.start_time, existing.end_time)) continue;

    if (!existing.day || !String(existing.day).trim()) continue;
    const existingDays = expandScheduleDays(existing.day);
    const overlappingDays = Array.from(newDays)
      .filter((dayNumber) => existingDays.has(dayNumber))
      .sort((a, b) => a - b);
    if (!overlappingDays.length) continue;

    return {
      type: 'classroom_time_overlap',
      classroom,
      section_name: existing.section_name || (existing.sections && existing.sections.name) || `Section #${existing.section_id}`,
      subject_name: existing.subject_name || '',
      days: overlappingDays.map((dayNumber) => DAY_NAMES[dayNumber]),
      start_time: String(existing.start_time).slice(0, 5),
      end_time: String(existing.end_time).slice(0, 5),
    };
  }

  return null;
}

function formatScheduleConflict(conflict, schedule) {
  const days = conflict.days.join(', ');
  const proposed = `${String(schedule.start_time).slice(0, 5)}-${String(schedule.end_time).slice(0, 5)}`;
  const existing = `${conflict.start_time}-${conflict.end_time}`;
  if (conflict.type === 'teacher_time_overlap') {
    const classLabel = conflict.subject_name ? `${conflict.subject_name} (${conflict.section_name})` : conflict.section_name;
    return `Teacher schedule conflict on ${days}: proposed ${proposed} overlaps ${classLabel} at ${existing}.`;
  }
  if (conflict.type === 'classroom_time_overlap') {
    const classLabel = conflict.subject_name ? `${conflict.subject_name} (${conflict.section_name})` : conflict.section_name;
    return `Classroom conflict for ${conflict.classroom} on ${days}: proposed ${proposed} overlaps ${classLabel} at ${existing}.`;
  }
  if (conflict.type === 'duplicate_subject') {
    return `Duplicate subject schedule for ${schedule.subject_name} on ${days}: proposed ${proposed} overlaps existing ${existing}.`;
  }
  return `Section time overlap on ${days}: proposed ${proposed} overlaps ${conflict.subject_name || 'an existing class'} at ${existing}.`;
}

function classifyAttendanceTime(checkIn, schedule) {
  const checkInSeconds = timeToSeconds(String(checkIn || '').slice(0, 8));
  const cutoffSeconds = timeToSeconds(String(schedule.late_after || '').slice(0, 8));
  const endSeconds = schedule.end_time
    ? timeToSeconds(String(schedule.end_time).slice(0, 8))
    : null;
  if (checkInSeconds === null || cutoffSeconds === null ||
      (schedule.end_time && endSeconds === null) ||
      (endSeconds !== null && checkInSeconds > endSeconds)) {
    return 'Absent';
  }
  return checkInSeconds <= cutoffSeconds ? 'Present' : 'Late';
}

function mapScheduleDatabaseError(error) {
  if (error && error.code === 'P0001') {
    error.status = 409;
  } else if (error && (error.code === '22023' || error.code === '23514')) {
    error.status = 422;
  }
  return error;
}

function formatTime12(timeStr) {
  const match = /^([01]?\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?/.exec(String(timeStr || '').trim());
  if (!match) return String(timeStr || '');
  const hour24 = Number(match[1]);
  const minute = match[2];
  const period = hour24 >= 12 ? 'PM' : 'AM';
  const hour12 = (hour24 % 12) || 12;
  return `${hour12}:${minute} ${period}`;
}

function validateManualAttendanceSchedule({ date, timeIn, schedule, subjectName }) {
  if (!schedule) return null;
  const subjectLabel = subjectName ? `"${subjectName}"` : 'this class';

  if (schedule.day && date && !isScheduledOnDate(schedule.day, date)) {
    return `Attendance date (${date}) is outside the allowed class schedule (scheduled days: ${schedule.day}) for ${subjectLabel}.`;
  }

  if (schedule.end_time && timeIn) {
    const checkInSeconds = timeToSeconds(String(timeIn).slice(0, 8));
    const endSeconds = timeToSeconds(String(schedule.end_time).slice(0, 8));
    if (checkInSeconds !== null && endSeconds !== null && checkInSeconds > endSeconds) {
      return `Entered Time-In (${formatTime12(timeIn)}) is outside the allowed class schedule — it is later than the class end time (${formatTime12(schedule.end_time)}) for ${subjectLabel}.`;
    }
  }

  return null;
}

module.exports = {
  validateSchedule,
  findScheduleConflict,
  findTeacherConflict,
  findClassroomConflict,
  formatScheduleConflict,
  classifyAttendanceTime,
  validateManualAttendanceSchedule,
  mapScheduleDatabaseError,
};
