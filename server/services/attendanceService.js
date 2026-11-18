/**
 * server/services/attendanceService.js
 * Business logic for attendance recording, duplicate prevention, and late cutoff evaluation.
 */
const supabaseService = require('./supabaseService');

const attendanceService = {
  /**
   * Process a scan event coming from IoT devices (ESP32 / ESP32-CAM) or the web kiosk.
   */
  async processDeviceScan({ student_id, method, timestamp, assignment_id, device_key }) {
    if (!student_id) {
      throw { status: 400, message: 'student_id is required.' };
    }

    const validMethods = ['Facial Recognition', 'Fingerprint', 'Manual'];
    const resolvedMethod = validMethods.includes(method) ? method : 'Fingerprint';

    // 1. Resolve student by external string student_id (e.g., '24-3445')
    const student = await supabaseService.getStudentByExternalId(student_id);
    if (!student) {
      throw { status: 404, message: `Student with ID "${student_id}" was not found.` };
    }

    if (student.is_active === false || student.is_active === 0) {
      throw { status: 422, message: `Student "${student.full_name}" is currently inactive.` };
    }

    const scanDate = timestamp ? timestamp.slice(0, 10) : new Date().toISOString().slice(0, 10);
    const scanTime = timestamp && timestamp.length >= 19
      ? timestamp.slice(11, 19)
      : new Date().toTimeString().slice(0, 8);

    // 2. Duplicate Attendance Check
    const existing = await supabaseService.checkDuplicateAttendance(
      student.id,
      scanDate,
      assignment_id || null
    );

    if (existing) {
      return {
        already_recorded: true,
        message: `Attendance already recorded for ${student.full_name} today at ${existing.time_in || existing.time} (${existing.status}).`,
        student_name: student.full_name,
        student_id: student.student_id,
        status: existing.status,
        time: existing.time_in || existing.time,
      };
    }

    // 3. Resolve Schedule and determine Present vs Late vs End-Time cutoff
    let status = 'Present';
    let scheduleInfo = null;

    if (student.section_id) {
      const schedules = await supabaseService.getSchedules(student.section_id);
      if (schedules && schedules.length > 0) {
        scheduleInfo = schedules[0];
        const lateAfter = scheduleInfo.late_after || '07:30:00';
        const endTime = scheduleInfo.end_time || null;

        // Check if scan is past the end-time cutoff
        if (endTime && scanTime > endTime) {
          throw {
            status: 422,
            message: `Attendance window for today has ended (Cutoff was ${endTime}).`,
          };
        }

        // Compare with late threshold
        if (scanTime > lateAfter) {
          status = 'Late';
        }
      }
    }

    // 4. Record attendance to Supabase
    const recordPayload = {
      student_id: student.id,
      assignment_id: assignment_id || null,
      date: scanDate,
      time_in: scanTime,
      status: status,
      method: resolvedMethod,
      device_id: null,
    };

    const recorded = await supabaseService.recordAttendance(recordPayload);

    // 5. Create activity log
    await supabaseService.createLog({
      action: 'Biometric Attendance',
      category: 'Attendance',
      details: `${student.full_name} (${student.student_id}) marked ${status} via ${resolvedMethod}`,
    });

    return {
      success: true,
      already_recorded: false,
      message: `Attendance recorded: ${student.full_name} is ${status}`,
      student_name: student.full_name,
      student_id: student.student_id,
      status: status,
      time: scanTime,
      method: resolvedMethod,
      record: recorded,
    };
  },
};

module.exports = attendanceService;
