/**
 * server/controllers/attendanceController.js
 * Controller for attendance records and IoT device scans (ESP32/ESP32-CAM).
 */
const { supabase } = require('../backend/config/supabase');
const attendanceService = require('../backend/services/attendanceService');
const attendanceSessionService = require('../backend/services/attendanceSessionService');
const supabaseService = require('../backend/services/supabaseService');
const { extractFaceImageUrl } = require('../backend/services/faceRecognitionService');
const {
  getPhilippineDateTime,
  formatPHT,
  isValidDate,
} = require('../backend/utils/time');
const { validateManualAttendanceSchedule } = require('../backend/utils/scheduleValidation');

async function getTeacherAssignments(req) {
  if (!req.user || req.user.role !== 'Teacher') return null;
  return supabaseService.getTeacherAssignments(req.user.id || req.user.user_id);
}

function mapAttendanceRecord(record) {
  const student = record.students || {};
  const section = Array.isArray(student.sections) ? student.sections[0] || {} : student.sections || {};
  const assignment = record.teacher_sections || {};
  const device = record.devices || {};
  const faceImageUrl = extractFaceImageUrl(student);
  return {
    ...record,
    student_db_id: record.student_id,
    student_ext_id: student.student_id || '',
    student_name: student.full_name || 'Student',
    gender: student.gender || null,
    face_registered: Boolean(student.face_registered),
    fingerprint_registered: Boolean(student.fingerprint_registered),
    face_image_url: faceImageUrl,
    photo_url: faceImageUrl,
    section_id: student.section_id || assignment.section_id || record.section_id || null,
    section_name: section.name || '',
    grade_level: section.grade_level || '',
    subject_name: assignment.subject_name || section.subject_name || '',
    device_code: device.device_code ||
      (record.method === 'Manual'
        ? 'Manual Entry'
        : record.method === 'Facial Recognition'
          ? 'ESP32-CAM'
          : record.method === 'Fingerprint'
            ? 'IoT Sensor'
            : 'IoT Device'),
  };
}

const attendanceController = {
  async startSession(req, res, next) {
    try {
      const assignmentId = Number(req.body && req.body.assignment_id);
      if (!Number.isSafeInteger(assignmentId) || assignmentId < 1) {
        return res.status(400).json({ error: 'assignment_id must be a positive integer.' });
      }
      const teacherId = req.user && (req.user.id || req.user.user_id);
      const assignments = await getTeacherAssignments(req);
      const matched = (assignments || []).find((a) => String(a.id) === String(assignmentId));
      if (!matched) {
        return res.status(403).json({ error: 'Forbidden: You are not assigned to this class or section.' });
      }

      const session = attendanceSessionService.startSession({
        assignment_id: matched.id,
        teacher_id: teacherId,
        section_id: matched.section_id || null,
      });
      return res.json({ ok: true, active: true, session });
    } catch (err) {
      return next(err);
    }
  },

  async endSession(req, res, next) {
    try {
      const assignmentId = Number(req.body && req.body.assignment_id);
      if (!Number.isSafeInteger(assignmentId) || assignmentId < 1) {
        return res.status(400).json({ error: 'assignment_id must be a positive integer.' });
      }
      const assignments = await getTeacherAssignments(req);
      const matched = (assignments || []).find((a) => String(a.id) === String(assignmentId));
      if (!matched) {
        return res.status(403).json({ error: 'Forbidden: You are not assigned to this class or section.' });
      }

      const ended = attendanceSessionService.endSession({ assignment_id: matched.id });
      return res.json({ ok: true, active: false, ended });
    } catch (err) {
      return next(err);
    }
  },

  async getSessionStatus(req, res, next) {
    try {
      const assignmentId = Number(req.query && req.query.assignment_id);
      if (!Number.isSafeInteger(assignmentId) || assignmentId < 1) {
        return res.status(400).json({ error: 'assignment_id must be a positive integer.' });
      }
      const assignments = await getTeacherAssignments(req);
      const matched = (assignments || []).find((a) => String(a.id) === String(assignmentId));
      if (!matched) {
        return res.status(403).json({ error: 'Forbidden: You are not assigned to this class or section.' });
      }

      const session = attendanceSessionService.getSession(matched.id);
      return res.json({ ok: true, active: Boolean(session), session });
    } catch (err) {
      return next(err);
    }
  },

  /**
   * IoT Device Scan endpoint for ESP32 and ESP32-CAM
   * Accepts { student_id, method, timestamp, assignment_id, device_key }
   */
  async deviceScan(req, res, next) {
    try {
      const payload = req.body || {};
      const scanPayload = { ...payload };
      delete scanPayload.preloadedStudent;
      const device_key = req.headers['x-device-key'] || payload.device_key;
      const result = await attendanceService.processDeviceScan({
        ...scanPayload,
        device_key,
        device_authenticated: false,
      });

      if (result.already_recorded) {
        return res.status(409).json(result);
      }
      return res.status(200).json(result);
    } catch (err) {
      if (err.status) {
        return res.status(err.status).json({
          error: err.message,
          message: err.message,
          buzzer: err.buzzer || 'error',
          allowed: false,
        });
      }
      next(err);
    }
  },

  /**
   * List attendance records with optional filters (date, section_id, status)
   */
  async list(req, res, next) {
    try {
      // Check if this is a query-based device_scan from legacy code (e.g. ?action=device_scan)
      if (req.query && req.query.action === 'device_scan' && req.method === 'POST') {
        return attendanceController.deviceScan(req, res, next);
      }

      if (req.query.assignments === '1') {
        let query = supabase
          .from('teacher_sections')
          .select('id, user_id, section_id, subject_name, day, start_time, late_after, end_time, sections(name), users(full_name)')
          .eq('is_active', true)
          .not('user_id', 'is', null)
          .order('section_id');
        if (req.user.role === 'Teacher') query = query.eq('user_id', req.user.id || req.user.user_id);
        const { data, error } = await query;
        if (error) throw error;
        return res.json((data || [])
          .filter((assignment) => assignment && assignment.user_id && !assignment.is_archived)
          .map((assignment) => ({
            ...assignment,
            section_name: assignment.sections ? assignment.sections.name : '',
            teacher_name: assignment.users ? assignment.users.full_name : '',
          })));
      }

      const { date, section_id, status, limit, assignment_id, q, method, subject_name } = req.query;
      if (date !== undefined && !isValidDate(date)) {
        return res.status(400).json({ error: 'date must be a valid YYYY-MM-DD date.' });
      }
      const assignments = await getTeacherAssignments(req);
      if (limit !== undefined && (!/^\d+$/.test(String(limit)) || Number(limit) < 1)) {
        return res.status(400).json({ error: 'limit must be a positive integer.' });
      }
      if (assignment_id !== undefined &&
        (!/^\d+$/.test(String(assignment_id)) || !Number.isSafeInteger(Number(assignment_id)) || Number(assignment_id) < 1)) {
        return res.status(400).json({ error: 'assignment_id must be a positive integer.' });
      }
      if (assignments && section_id &&
        !assignments.some((assignment) => String(assignment.section_id) === String(section_id))) {
        return res.status(403).json({ error: 'You do not have access to this section.' });
      }
      if (assignments && assignment_id &&
        !assignments.some((assignment) => String(assignment.id) === String(assignment_id))) {
        return res.status(403).json({ error: 'You do not have access to this assignment.' });
      }

      let records = await supabaseService.getAttendanceRecords({
        date: date || undefined,
        section_id: section_id ? parseInt(section_id, 10) : undefined,
        assignment_id: assignment_id ? Number(assignment_id) : undefined,
        status,
        limit: limit ? parseInt(limit, 10) : undefined,
      });
      if (assignments) {
        const assignmentIds = assignments.map((assignment) => String(assignment.id));
        records = records.filter((record) => assignmentIds.indexOf(String(record.assignment_id)) >= 0);
      }
      if (assignment_id) {
        records = records.filter((record) => String(record.assignment_id) === String(assignment_id));
      }
      if (method) {
        records = records.filter((record) => String(record.method || '').toLowerCase() === String(method).toLowerCase());
      }
      if (q) {
        const search = String(q).toLowerCase();
        records = records.filter((record) => {
          const student = record.students || {};
          return String(student.full_name || '').toLowerCase().includes(search) ||
            String(student.student_id || '').toLowerCase().includes(search);
        });
      }
      await supabaseService.attachFreshFaceImageUrls(
        records.map((record) => record && record.students).filter(Boolean)
      );
      let mappedRecords = records.map(mapAttendanceRecord);
      if (subject_name) {
        const targetSubject = String(subject_name).trim().toLowerCase();
        mappedRecords = mappedRecords.filter((record) =>
          String(record.subject_name || '').trim().toLowerCase() === targetSubject
        );
      }
      return res.json(mappedRecords);
    } catch (err) {
      next(err);
    }
  },

  /**
   * Manual attendance creation (from Teacher or Admin portal)
   */
  async create(req, res, next) {
    try {
      const { student_id, section_id, date, status, method, notes, assignment_id, time_in } = req.body;

      if (!student_id || !status) {
        return res.status(400).json({ error: 'student_id and status are required.' });
      }
      if (!['Present', 'Late', 'Absent', 'Excused'].includes(status)) {
        return res.status(400).json({ error: 'status must be Present, Late, Absent, or Excused.' });
      }

      // Check if student is active
      const student = await supabaseService.getStudentById(student_id);
      if (!student) return res.status(404).json({ error: 'Student not found.' });
      if (section_id && String(section_id) !== String(student.section_id)) {
        return res.status(400).json({ error: 'section_id does not match the selected student.' });
      }
      const assignments = await getTeacherAssignments(req);
      let selectedAssignmentId = assignment_id || null;
      let assignmentRecord = null;
      if (assignments) {
        const studentAssignments = assignments.filter((assignment) =>
          String(assignment.section_id) === String(student && student.section_id)
        );
        if (!studentAssignments.length) {
          return res.status(403).json({ error: 'You can only mark attendance for students in your assigned sections.' });
        }
        if (selectedAssignmentId) {
          assignmentRecord = studentAssignments.find((assignment) =>
            String(assignment.id) === String(selectedAssignmentId)
          ) || null;
          if (!assignmentRecord) {
            return res.status(403).json({ error: 'You do not have access to this attendance assignment.' });
          }
        } else if (studentAssignments.length === 1) {
          assignmentRecord = studentAssignments[0];
          selectedAssignmentId = assignmentRecord.id;
        } else {
          return res.status(400).json({ error: 'assignment_id is required when the section has multiple teacher assignments.' });
        }
      }
      if (selectedAssignmentId && !assignments) {
        const { data: assignment, error: assignmentError } = await supabase
          .from('teacher_sections')
          .select('id, section_id, subject_name, day, start_time, late_after, end_time, is_active')
          .eq('id', selectedAssignmentId)
          .maybeSingle();
        if (assignmentError) throw assignmentError;
        if (!assignment || assignment.is_active === false ||
          String(assignment.section_id) !== String(student.section_id)) {
          return res.status(400).json({ error: 'assignment_id does not match the selected student section.' });
        }
        assignmentRecord = assignment;
      }
      if (student && (student.is_active === false || student.is_active === 0)) {
        return res.status(422).json({
          error: 'Attendance denied. Student account is inactive. Please contact your teacher.',
          allowed: false,
        });
      }

      const currentPht = getPhilippineDateTime();
      const scanDate = date || currentPht.date;
      if (!isValidDate(scanDate)) {
        return res.status(400).json({ error: 'date must use YYYY-MM-DD format.' });
      }
      const hasExplicitTimeIn = time_in !== undefined && time_in !== null && String(time_in).trim() !== '';
      const scanTime = hasExplicitTimeIn ? String(time_in).trim() : currentPht.time;
      if (!/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(scanTime)) {
        return res.status(400).json({ error: 'time_in must use HH:MM or HH:MM:SS format.' });
      }
      const attendanceMethod = method || 'Manual';
      if (!['Manual', 'Facial Recognition', 'Fingerprint'].includes(attendanceMethod)) {
        return res.status(400).json({ error: 'Invalid attendance method.' });
      }

      if (attendanceMethod === 'Manual' && (hasExplicitTimeIn || status === 'Present' || status === 'Late')) {
        let sectionSchedule = null;
        if (student.section_id && (
          !assignmentRecord || !assignmentRecord.day || !assignmentRecord.end_time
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

        const scheduleError = validateManualAttendanceSchedule({
          date: scanDate,
          timeIn: scanTime,
          schedule: scheduleInfo,
          subjectName: (assignmentRecord && assignmentRecord.subject_name) || req.body.subject_name || '',
        });
        if (scheduleError) {
          return res.status(422).json({ error: scheduleError });
        }
      }

      // Check duplicate
      const duplicate = await supabaseService.checkDuplicateAttendance(student_id, scanDate, selectedAssignmentId);
      if (duplicate) {
        return res.status(409).json({
          error: 'Attendance already recorded for this student today.',
          already_recorded: true,
        });
      }

      const newRecord = await supabaseService.recordAttendance({
        student_id,
        assignment_id: selectedAssignmentId,
        date: scanDate,
        time_in: scanTime,
        status,
        method: attendanceMethod,
        device_id: null,
      });

      await supabaseService.createLog({
        user_id: req.user ? req.user.id : null,
        user_name: req.user ? req.user.full_name : 'Staff',
        role: req.user ? req.user.role : 'Staff',
        action: 'Manual Attendance',
        category: 'Manual Attendance Modification',
        details: `Manually recorded a student's attendance: student #${student_id} (${status}).`,
        ip_address: req.ip,
      });

      return res.status(201).json({ ok: true, data: newRecord });
    } catch (err) {
      next(err);
    }
  },

  /**
   * Correct or update existing attendance status
   */
  async update(req, res, next) {
    try {
      const id = req.params.id || req.query.id;
      const { status, notes } = req.body;

      if (!id) {
        return res.status(400).json({ error: 'Attendance ID is required.' });
      }

      const allowedStatuses = ['Present', 'Late', 'Absent', 'Excused'];
      if (status !== undefined && !allowedStatuses.includes(status)) {
        return res.status(400).json({ error: 'status must be Present, Late, Absent, or Excused.' });
      }

      const { data: existing, error: existingError } = await supabase
        .from('attendance')
        .select('id, status, date, time_in, assignment_id, student_id, students(full_name, student_id, section_id)')
        .eq('id', id)
        .maybeSingle();
      if (existingError) throw existingError;
      if (!existing) {
        return res.status(404).json({ error: 'Attendance record not found.' });
      }

      if (existing.status === 'Excused' && status === 'Absent') {
        return res.status(403).json({ error: 'Excused attendance records cannot be changed to Absent.' });
      }

      const assignments = await getTeacherAssignments(req);
      if (assignments) {
        if (!assignments.some((assignment) =>
          String(assignment.id) === String(existing.assignment_id) &&
          String(assignment.section_id) === String(existing.students && existing.students.section_id)
        )) {
          return res.status(403).json({ error: 'You do not have access to this attendance record.' });
        }
      }

      const { data, error } = await supabase
        .from('attendance')
        .update({
          ...(status && { status }),
          ...(notes !== undefined && { notes }),
        })
        .eq('id', id)
        .select()
        .single();

      if (error) throw error;

      const previousStatus = existing.status || 'Unknown';
      const nextStatus = (data && data.status) || status || previousStatus;
      const studentObj = existing.students || {};
      const studentLabel = studentObj.full_name
        ? `${studentObj.full_name}${studentObj.student_id ? ` (${studentObj.student_id})` : ''}`
        : `Attendance #${id}`;
      const actorName = req.user ? (req.user.full_name || req.user.email || req.user.username || 'Staff') : 'Staff';
      const actorAccount = req.user && req.user.email ? `${actorName} (${req.user.email})` : actorName;
      const updatedAtPht = formatPHT(new Date());

      await supabaseService.createLog({
        user_id: req.user ? req.user.id : null,
        user_name: actorName,
        user_label: actorAccount,
        role: req.user ? req.user.role : 'Staff',
        action: 'Attendance Status Updated',
        category: 'Manual Attendance Modification',
        details: `Attendance Status Updated — Student: ${studentLabel} | Previous Status: ${previousStatus} | New Status: ${nextStatus} | Teacher: ${actorAccount} | Date & Time: ${updatedAtPht} PHT.`,
        ip_address: req.ip,
      });

      return res.json({ ok: true, data, previous_status: previousStatus, status: nextStatus });
    } catch (err) {
      next(err);
    }
  },

  /**
   * Delete attendance record
   */
  async delete(req, res, next) {
    try {
      const id = req.params.id || req.query.id;
      if (!id) {
        return res.status(400).json({ error: 'Attendance ID is required.' });
      }

      const { error } = await supabase.from('attendance').delete().eq('id', id);
      if (error) throw error;

      return res.json({ ok: true, message: 'Attendance record deleted.' });
    } catch (err) {
      next(err);
    }
  },
};

module.exports = attendanceController;
