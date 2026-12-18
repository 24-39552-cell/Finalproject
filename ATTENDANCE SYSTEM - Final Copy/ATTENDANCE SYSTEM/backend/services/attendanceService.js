/**
 * server/services/attendanceService.js
 * Business logic for attendance recording, duplicate prevention, and late cutoff evaluation.
 */
const crypto = require('crypto');
const { supabase } = require('../config/supabase');
const supabaseService = require('./supabaseService');
const attendanceSessionService = require('./attendanceSessionService');
const {
  getPhilippineDateTime,
  getPhilippineDateTimeFromISO,
  isScheduledOnDate,
  timeToSeconds,
} = require('../utils/time');
const { classifyAttendanceTime } = require('../utils/scheduleValidation');
const { excludeArchived } = require('../utils/archiveHelpers');

function normalizeTimeString(value) {
  return String(value || '').trim().slice(0, 8);
}

const attendanceService = {
  /**
   * Process a scan event coming from IoT devices (ESP32 / ESP32-CAM) or the web kiosk.
   */
  async processDeviceScan({
    student_id,
    method,
    timestamp,
    assignment_id,
    device_key,
    device_authenticated = false,
    preloadedStudent,
  }) {
    // 0. Validate IoT Device Key for hardware and kiosk scanners
    const providedKey = (device_key || '').trim();
    let matchedDevice = null;

    if (!device_authenticated) {
      const configuredKeys = (process.env.IOT_DEVICE_KEYS || '')
        .split(',')
        .map((k) => k.trim())
        .filter(Boolean);

      if (!providedKey) {
        throw {
          status: 401,
          message: 'Unauthorized: IoT device_key is required for attendance scan.',
          buzzer: 'error',
          allowed: false,
        };
      }

      const providedBuf = Buffer.from(providedKey);
      let isAuthorized = configuredKeys.some((configuredKey) => {
        const expectedBuf = Buffer.from(configuredKey);
        return providedBuf.length === expectedBuf.length && crypto.timingSafeEqual(providedBuf, expectedBuf);
      });
      if (typeof supabaseService.getDeviceByKey === 'function') {
        try {
          matchedDevice = await supabaseService.getDeviceByKey(providedKey);
          if (matchedDevice) isAuthorized = true;
        } catch (e) { }
      } else if (!isAuthorized) {
        try {
          const { data: dbDev } = await supabase
            .from('devices')
            .select('id, device_code, device_key')
            .eq('device_key', providedKey)
            .limit(1);
          if (dbDev && dbDev.length > 0) {
            matchedDevice = dbDev[0];
            isAuthorized = true;
          }
        } catch (e) { }
      }

      if (!isAuthorized) {
        throw {
          status: 401,
          message: 'Unauthorized IoT device: Invalid device_key provided.',
          buzzer: 'error',
          allowed: false,
        };
      }
    } else if (providedKey && typeof supabaseService.getDeviceByKey === 'function') {
      try {
        matchedDevice = await supabaseService.getDeviceByKey(providedKey);
      } catch (e) { }
    }

    if (!student_id) {
      throw { status: 400, message: 'student_id is required.' };
    }

    const validMethods = ['Facial Recognition', 'Fingerprint', 'Manual'];
    if (method !== undefined && !validMethods.includes(method)) {
      throw { status: 400, message: 'method must be Facial Recognition, Fingerprint, or Manual.' };
    }
    const resolvedMethod = method || 'Fingerprint';

    // 1. Resolve student by external string student_id (e.g., '24-3445')
    const student = preloadedStudent || await supabaseService.getStudentByExternalId(student_id);
    if (!student) {
      throw { status: 404, message: `Student with ID "${student_id}" was not found.` };
    }

    if (student.is_active === false || student.is_active === 0) {
      throw {
        status: 422,
        message: 'Attendance denied. Student account is inactive. Please contact your teacher.',
        buzzer: 'error',
        allowed: false
      };
    }

    let scanDateTime;
    try {
      scanDateTime = timestamp === undefined || timestamp === null || timestamp === ''
        ? getPhilippineDateTime()
        : getPhilippineDateTimeFromISO(timestamp);
    } catch (error) {
      throw { status: 400, message: error.message };
    }
    const scanDate = scanDateTime.date;
    const scanTime = scanDateTime.time;

    // 2. Resolve Subject Assignment from teacher_sections if not explicitly provided
    const hasAssignmentId = assignment_id !== undefined && assignment_id !== null && String(assignment_id).trim() !== '';
    const requestedAssignmentId = hasAssignmentId ? Number(assignment_id) : null;
    if (hasAssignmentId && (!Number.isSafeInteger(requestedAssignmentId) || requestedAssignmentId < 1)) {
      throw { status: 400, message: 'assignment_id must be a positive integer.' };
    }
    let resolvedAssignmentId = requestedAssignmentId;
    let assignmentRecord = null;
    if (student.section_id) {
      const { data: rawAssignments, error: assignmentError } = await supabase
        .from('teacher_sections')
        .select('*')
        .eq('section_id', student.section_id)
        .eq('is_active', true);
      if (assignmentError) throw assignmentError;
      const assignments = excludeArchived(rawAssignments);

      if (hasAssignmentId) {
        assignmentRecord = assignments.find((assignment) =>
          String(assignment.id) === String(requestedAssignmentId)
        );
        if (!assignmentRecord) {
          throw { status: 403, message: 'assignment_id does not belong to an active assignment for this student’s section.' };
        }
      } else if (assignments.length > 0) {
        const scanSeconds = timeToSeconds(scanTime);
        let fallbackSectionSchedule = null;
        if (assignments.some((a) => !a.day || !a.start_time || !a.late_after || !a.end_time)) {
          const schedules = await supabaseService.getSchedules(student.section_id);
          if (schedules && schedules.length > 0) {
            fallbackSectionSchedule = schedules[0];
          }
        }

        let hasCompleteSchedule = false;
        const matchingAssignments = assignments.filter((assignment) => {
          const effDay = assignment.day || (fallbackSectionSchedule && fallbackSectionSchedule.day) || null;
          const effStart = assignment.start_time || (fallbackSectionSchedule && fallbackSectionSchedule.start_time) || null;
          const effLate = assignment.late_after || (fallbackSectionSchedule && fallbackSectionSchedule.late_after) || null;
          const effEnd = assignment.end_time || (fallbackSectionSchedule && fallbackSectionSchedule.end_time) || null;
          if (!effDay || !effStart || !effLate || !effEnd) {
            return false;
          }
          const startSeconds = timeToSeconds(normalizeTimeString(effStart));
          const lateSeconds = timeToSeconds(normalizeTimeString(effLate));
          const endSeconds = timeToSeconds(normalizeTimeString(effEnd));
          if (startSeconds === null || lateSeconds === null || endSeconds === null || startSeconds >= endSeconds) {
            return false;
          }
          hasCompleteSchedule = true;
          if (!isScheduledOnDate(effDay, scanDate) || scanSeconds === null) {
            return false;
          }
          return scanSeconds >= startSeconds && scanSeconds <= endSeconds;
        });

        if (matchingAssignments.length === 0) {
          if (!hasCompleteSchedule) {
            throw {
              status: 422,
              message: 'No complete class schedule (day, start time, late cutoff, and end time) is configured in the database for this class.',
              buzzer: 'error',
              allowed: false,
            };
          }
          throw {
            status: 422,
            message: 'No scheduled class is active for this student’s section at the current scan time. Attendance scans are only accepted during scheduled class hours.',
            buzzer: 'error',
            allowed: false,
          };
        }
        if (matchingAssignments.length > 1) {
          throw {
            status: 409,
            message: 'Overlapping class schedules were detected for this section at the current scan time. Please ask an administrator to fix the overlapping schedules.',
            buzzer: 'error',
            allowed: false,
          };
        }
        assignmentRecord = matchingAssignments[0];
        resolvedAssignmentId = assignmentRecord.id;
      } else {
        throw {
          status: 422,
          message: 'No active attendance assignment exists for this student’s section.',
          buzzer: 'error',
          allowed: false,
        };
      }
    } else {
      throw {
        status: 422,
        message: 'Student is not assigned to a section.',
        buzzer: 'error',
        allowed: false,
      };
    }

    // 2b. Verify the assigned teacher has started an active attendance session for this assignment
    if (!attendanceSessionService.isSessionActive(resolvedAssignmentId, assignmentRecord)) {
      throw {
        status: 403,
        code: 'ATTENDANCE_SESSION_INACTIVE',
        message: 'Attendance session has not been started by the assigned teacher or has already ended.',
        buzzer: 'error',
        allowed: false,
      };
    }

    // 3. Resolve Schedule from teacher_sections / attendance_schedules and validate day, start, late cutoff, and end time
    let status = 'Present';
    let sectionSchedule = null;

    if (student.section_id && (
      !assignmentRecord || !assignmentRecord.day || !assignmentRecord.start_time ||
      !assignmentRecord.late_after || !assignmentRecord.end_time
    )) {
      const schedules = await supabaseService.getSchedules(student.section_id);
      if (schedules && schedules.length > 0) {
        sectionSchedule = schedules[0];
      }
    }

    const scheduleInfo = (assignmentRecord || sectionSchedule) ? {
      day: (assignmentRecord && assignmentRecord.day) || (sectionSchedule && sectionSchedule.day) || null,
      start_time: (assignmentRecord && assignmentRecord.start_time) || (sectionSchedule && sectionSchedule.start_time) || null,
      late_after: (assignmentRecord && assignmentRecord.late_after) || (sectionSchedule && sectionSchedule.late_after) || null,
      end_time: (assignmentRecord && assignmentRecord.end_time) || (sectionSchedule && sectionSchedule.end_time) || null,
    } : null;

    if (!scheduleInfo || !scheduleInfo.day || !scheduleInfo.start_time || !scheduleInfo.late_after || !scheduleInfo.end_time) {
      throw {
        status: 422,
        message: 'No complete class schedule (day, start time, late cutoff, and end time) is configured in the database for this class.',
        buzzer: 'error',
        allowed: false,
      };
    }

    if (!isScheduledOnDate(scheduleInfo.day, scanDate)) {
      throw {
        status: 422,
        message: 'Attendance is not scheduled for this class on the scan date.',
        buzzer: 'error',
        allowed: false,
      };
    }

    const startTime = normalizeTimeString(scheduleInfo.start_time);
    const lateAfter = normalizeTimeString(scheduleInfo.late_after);
    const endTime = normalizeTimeString(scheduleInfo.end_time);
    const scanSeconds = timeToSeconds(scanTime);
    const startSeconds = timeToSeconds(startTime);
    const lateSeconds = timeToSeconds(lateAfter);
    const endSeconds = timeToSeconds(endTime);

    if (scanSeconds === null || startSeconds === null || lateSeconds === null || endSeconds === null ||
        startSeconds >= endSeconds || lateSeconds < startSeconds || lateSeconds > endSeconds) {
      throw {
        status: 500,
        message: 'Attendance schedule contains an invalid time.',
        buzzer: 'error',
        allowed: false,
      };
    }

    if (scanSeconds < startSeconds || scanSeconds > endSeconds) {
      throw {
        status: 422,
        message: 'Scan time is outside the scheduled class hours for this subject.',
        buzzer: 'error',
        allowed: false,
      };
    }

    // 4. Duplicate Attendance Check (after schedule validation)
    const existing = await supabaseService.checkDuplicateAttendance(
      student.id,
      scanDate,
      resolvedAssignmentId
    );

    if (existing) {
      return {
        already_recorded: true,
        message: `Attendance already recorded for ${student.full_name} today at ${existing.time_in || existing.time} (${existing.status}).`,
        student_name: student.full_name,
        student_id: student.student_id,
        status: existing.status,
        time: existing.time_in || existing.time,
        date: existing.date || scanDate,
        method: existing.method || resolvedMethod,
        assignment_id: resolvedAssignmentId,
        subject_name: (assignmentRecord && assignmentRecord.subject_name) || '',
      };
    }

    status = classifyAttendanceTime(scanTime, scheduleInfo);

    // 5. Record attendance to Supabase
    const recordPayload = {
      student_id: student.id,
      assignment_id: resolvedAssignmentId,
      date: scanDate,
      time_in: scanTime,
      status: status,
      method: resolvedMethod,
      device_id: matchedDevice ? matchedDevice.id : null,
    };

    let recorded;
    try {
      recorded = await supabaseService.recordAttendance(recordPayload);
    } catch (err) {
      if (err && err.code === '23505') {
        const dup = await supabaseService.checkDuplicateAttendance(
          student.id,
          scanDate,
          resolvedAssignmentId
        );
        if (dup) {
          return {
            already_recorded: true,
            message: `Attendance already recorded for ${student.full_name} today at ${dup.time_in || dup.time} (${dup.status}).`,
            student_name: student.full_name,
            student_id: student.student_id,
            status: dup.status,
            time: dup.time_in || dup.time,
            date: dup.date || scanDate,
            method: dup.method || resolvedMethod,
            assignment_id: resolvedAssignmentId,
            subject_name: (assignmentRecord && assignmentRecord.subject_name) || '',
          };
        }
      }
      throw err;
    }

    // 5. Create activity log
    await supabaseService.createLog({
      action: 'Biometric Attendance',
      category: 'Attendance',
      details: `Attendance recorded for ${student.full_name} (${student.student_id}) via ${resolvedMethod}: ${status}.`,
    });

    const section = Array.isArray(student.sections) ? student.sections[0] || {} : student.sections || {};

    return {
      success: true,
      already_recorded: false,
      message: `Attendance recorded: ${student.full_name} is ${status}`,
      student_name: student.full_name,
      student_id: student.student_id,
      student_db_id: student.id,
      section_id: student.section_id || null,
      section_name: section.name || '',
      grade_level: section.grade_level || '',
      status: status,
      time: scanTime,
      date: scanDate,
      method: resolvedMethod,
      device_code: (matchedDevice && matchedDevice.device_code) ||
        (resolvedMethod === 'Facial Recognition' ? 'ESP32-CAM' : 'IoT Device'),
      assignment_id: resolvedAssignmentId,
      subject_name: (assignmentRecord && assignmentRecord.subject_name) || '',
      record: recorded,
    };
  },
};

module.exports = attendanceService;
