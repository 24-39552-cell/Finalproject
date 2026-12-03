const { getFingerprintSupabase } = require('../config/fingerprintSupabase');
const fingerprintService = require('../services/fingerprintService');
const attendanceService = require('../services/attendanceService');
const supabaseService = require('../services/supabaseService');
const { isValidDate } = require('../utils/time');

function httpError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function canManageStudent(req) {
  return req.user && (req.user.role === 'Administrator' || req.user.role === 'Teacher');
}

async function assertTeacherStudentScope(req, student) {
  if (req.user.role === 'Administrator') return;
  const section = Array.isArray(student.sections) ? student.sections[0] : student.sections;
  const sectionId = student.section_id || (section && section.id);
  const assignments = await supabaseService.getTeacherAssignments(req.user.id);
  if (!sectionId || !assignments.some((assignment) => String(assignment.section_id) === String(sectionId))) {
    throw httpError(403, 'Teachers can only manage students in their assigned sections.');
  }
}

function validEnrollmentId(value) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(value || ''));
}

async function getAuthorizedEnrollment(req) {
  if (!validEnrollmentId(req.params.enrollmentId)) {
    throw httpError(400, 'A valid enrollment ID is required.');
  }
  const enrollment = await fingerprintService.getEnrollment(req.params.enrollmentId);
  if (!enrollment) throw httpError(404, 'Fingerprint enrollment not found.');
  const student = await supabaseService.getStudentById(enrollment.student_id);
  if (!student) throw httpError(404, 'Student not found.');
  if (!canManageStudent(req)) {
    throw httpError(403, 'Teacher or Administrator access is required.');
  }
  await assertTeacherStudentScope(req, student);
  return { enrollment, student };
}

const fingerprintController = {
  async listDevices(req, res, next) {
    try {
      return res.json({ devices: await fingerprintService.listActiveDevices() });
    } catch (err) {
      return next(err);
    }
  },

  async listDeviceStatuses(req, res, next) {
    try {
      return res.json({ devices: await fingerprintService.listDeviceStatuses() });
    } catch (err) {
      return next(err);
    }
  },

  async listFingerprintRoster(req, res, next) {
    try {
      const sectionId = String(req.query.section_id || '').trim();
      if (!/^[A-Za-z0-9._:-]{1,100}$/.test(sectionId)) {
        return res.status(400).json({ error: 'section_id is required and must be a valid identifier.' });
      }

      if (req.user.role === 'Teacher') {
        const sectionIds = await fingerprintService.getTeacherSectionIds(req.user.id);
        if (!sectionIds.includes(sectionId)) {
          return res.status(403).json({ error: 'Teachers can only load fingerprint rosters for their assigned sections.' });
        }
      }

      return res.json({ roster: await fingerprintService.listFingerprintRoster([sectionId]) });
    } catch (err) {
      return next(err);
    }
  },

  async createEnrollment(req, res, next) {
    try {
      const body = req.body || {};
      const studentId = Number(body.student_id);
      const deviceId = body.device_id === undefined ? undefined : String(body.device_id).trim();
      if (!Number.isSafeInteger(studentId) || studentId < 1 || (deviceId !== undefined && !deviceId)) {
        return res.status(400).json({ error: 'A valid student_id is required.' });
      }

      const student = await supabaseService.getStudentById(studentId);
      if (!student) return res.status(404).json({ error: 'Student not found.' });
      if (student.is_active === false || student.is_active === 0) {
        return res.status(422).json({ error: 'Cannot enroll an inactive student.' });
      }
      if (!canManageStudent(req)) {
        return res.status(403).json({ error: 'Teacher or Administrator access is required.' });
      }
      await assertTeacherStudentScope(req, student);

      const enrollment = await fingerprintService.createEnrollment({
        studentId,
        deviceId,
        requestedBy: req.user.id,
      });
      return res.status(202).json({
        enrollment_id: enrollment.id,
        status: enrollment.status,
        device_id: enrollment.device_id,
        sensor_slot: enrollment.sensor_slot,
        expires_at: enrollment.expires_at,
      });
    } catch (err) {
      if (err.status) return res.status(err.status).json({ error: err.message });
      return next(err);
    }
  },

  async getEnrollmentStatus(req, res, next) {
    try {
      const { enrollment, student } = await getAuthorizedEnrollment(req);
      if (enrollment.status === 'pending' && Date.parse(enrollment.expires_at) <= Date.now()) {
        const { error } = await getFingerprintSupabase()
          .from('fingerprint_enrollments')
          .update({ status: 'expired', updated_at: new Date().toISOString() })
          .eq('id', enrollment.id)
          .eq('status', 'pending');
        if (error) throw error;
        enrollment.status = 'expired';
      }
      return res.json({
        enrollment_id: enrollment.id,
        status: enrollment.status,
        sensor_slot: enrollment.sensor_slot,
        error: enrollment.error_message,
        progress_stage: enrollment.progress_stage,
        progress_message: enrollment.progress_message,
        student_name: student.full_name,
        expires_at: enrollment.expires_at,
      });
    } catch (err) {
      if (err.status) return res.status(err.status).json({ error: err.message });
      return next(err);
    }
  },

  async cancelEnrollment(req, res, next) {
    try {
      const { enrollment } = await getAuthorizedEnrollment(req);
      if (enrollment.status !== 'pending') {
        return res.status(409).json({ error: 'Only a pending enrollment can be cancelled.' });
      }
      const { error } = await getFingerprintSupabase()
        .from('fingerprint_enrollments')
        .update({ status: 'expired', error_message: 'Cancelled by staff', updated_at: new Date().toISOString() })
        .eq('id', enrollment.id)
        .eq('status', 'pending');
      if (error) throw error;
      return res.json({ enrollment_id: enrollment.id, status: 'expired' });
    } catch (err) {
      if (err.status) return res.status(err.status).json({ error: err.message });
      return next(err);
    }
  },

  async getDeviceCommand(req, res, next) {
    try {
      const result = await fingerprintService.getPendingCommand(req.fingerprintDevice.deviceId);
      return res.json(result);
    } catch (err) {
      return next(err);
    }
  },

  async updateEnrollmentProgress(req, res, next) {
    try {
      if (!validEnrollmentId(req.params.enrollmentId)) {
        return res.status(400).json({ error: 'A valid enrollment ID is required.' });
      }
      const body = req.body || {};
      const allowedStages = [
        'awaiting_first_scan',
        'awaiting_finger_lift',
        'awaiting_second_scan',
        'awaiting_final_lift',
        'saving_template',
      ];
      if (!allowedStages.includes(body.stage) || typeof body.message !== 'string' || !body.message.trim()) {
        return res.status(400).json({ error: 'A supported enrollment stage and message are required.' });
      }
      await fingerprintService.updateEnrollmentProgress({
        enrollmentId: req.params.enrollmentId,
        deviceId: req.fingerprintDevice.deviceId,
        stage: body.stage,
        message: body.message,
      });
      return res.json({ enrollment_id: req.params.enrollmentId, status: 'pending', progress_stage: body.stage });
    } catch (err) {
      if (err.status) return res.status(err.status).json({ error: err.message });
      return next(err);
    }
  },

  async completeEnrollment(req, res, next) {
    try {
      if (!validEnrollmentId(req.params.enrollmentId)) {
        return res.status(400).json({ error: 'A valid enrollment ID is required.' });
      }
      const body = req.body || {};
      const status = body.status;
      if (status !== 'succeeded' && status !== 'failed') {
        return res.status(400).json({ error: 'status must be succeeded or failed.' });
      }
      const result = await fingerprintService.completeEnrollment({
        enrollmentId: req.params.enrollmentId,
        deviceId: req.fingerprintDevice.deviceId,
        status: status === 'succeeded' ? 'completed' : 'failed',
        sensorSlot: Number(body.sensor_slot),
        errorMessage: body.error,
      });

      // Log fingerprint enrollment result
      try {
        const enrollment = await fingerprintService.getEnrollment(req.params.enrollmentId);
        const student = enrollment ? await supabaseService.getStudentById(enrollment.student_id) : null;
        const studentLabel = student ? `${student.full_name} (${student.student_id})` : `Student #${enrollment ? enrollment.student_id : 'unknown'}`;
        await supabaseService.createLog({
          user_id: null,
          user_name: 'System',
          role: 'System',
          action: 'REGISTER_FINGERPRINT',
          category: 'Facial and Fingerprint Registration',
          details: status === 'succeeded'
            ? `Updated a student's registered fingerprint data: ${studentLabel}.`
            : `Failed to update a student's registered fingerprint data: ${studentLabel}.`,
          result: status === 'succeeded' ? 'Success' : 'Failed',
        });
      } catch (_logErr) { /* best-effort logging */ }

      return res.json({
        enrollment_id: result.id,
        status: result.status,
        sensor_slot: result.sensor_slot,
        error: result.error_message,
      });
    } catch (err) {
      if (err.status) return res.status(err.status).json({ error: err.message });
      return next(err);
    }
  },

  async completeDeviceCommand(req, res, next) {
    try {
      if (!validEnrollmentId(req.params.commandId)) {
        return res.status(400).json({ error: 'A valid command ID is required.' });
      }
      const body = req.body || {};
      if (body.status !== 'completed' && body.status !== 'failed') {
        return res.status(400).json({ error: 'status must be completed or failed.' });
      }
      const result = await fingerprintService.completeDeviceCommand({
        commandId: req.params.commandId,
        deviceId: req.fingerprintDevice.deviceId,
        succeeded: body.status === 'completed',
        errorMessage: body.error,
      });
      return res.json({ command_id: result.id, status: result.status, error: result.error_message });
    } catch (err) {
      if (err.status) return res.status(err.status).json({ error: err.message });
      return next(err);
    }
  },

  async listScanEvents(req, res, next) {
    try {
      const since = req.query.since ? new Date(req.query.since) : new Date(Date.now() - 15000);
      if (!Number.isFinite(since.getTime())) {
        return res.status(400).json({ error: 'since must be a valid timestamp.' });
      }

      const hasRequestedSection = req.query.section_id !== undefined;
      const requestedSectionId = hasRequestedSection ? String(req.query.section_id).trim() : '';
      if (hasRequestedSection && !/^[A-Za-z0-9._:-]{1,100}$/.test(requestedSectionId)) {
        return res.status(400).json({ error: 'section_id must be a valid section identifier.' });
      }

      let events = await fingerprintService.listRecentScanEvents(since.toISOString());
      if (req.user.role === 'Teacher') {
        const assignedSectionIds = [...new Set(await fingerprintService.getTeacherSectionIds(req.user.id))];
        if (hasRequestedSection && !assignedSectionIds.includes(requestedSectionId)) {
          return res.status(403).json({ error: 'Teachers can only view scan events from their assigned sections.' });
        }
        if (!assignedSectionIds.length) return res.json({ events: [] });

        const studentIds = new Set(
          (await fingerprintService.getStudentIdsBySections(
            hasRequestedSection ? [requestedSectionId] : assignedSectionIds
          )).map(String)
        );
        events = events.filter((event) => {
          if (event.student_id && studentIds.has(String(event.student_id))) return true;
          return !event.student_id && (
            event.scan_status === 'failed' ||
            (event.response && event.response.unregistered_fingerprint === true)
          );
        });
        return res.json({ events });
      }

      if (hasRequestedSection) {
        const studentIds = new Set(
          (await fingerprintService.getStudentIdsBySections([requestedSectionId])).map(String)
        );
        events = events.filter((event) => !event.student_id || studentIds.has(String(event.student_id)));
      }
      return res.json({ events });
    } catch (err) {
      if (err.status) return res.status(err.status).json({ error: err.message });
      return next(err);
    }
  },

  async attendanceScan(req, res, next) {
    const deviceId = req.fingerprintDevice.deviceId;
    const body = req.body || {};
    const eventId = String(body.event_id || '').trim();
    const sensorSlot = Number(body.sensor_slot);
    const scanStatus = body.scan_status || 'matched';
    const scanReason = body.scan_reason || null;
    const suppliedTimestamp = body.scanned_at;

    if (!/^[A-Za-z0-9._:-]{1,100}$/.test(eventId)) {
      return res.status(400).json({ error: 'event_id is required and must be 1-100 safe characters.' });
    }
    if (scanStatus !== 'matched' && scanStatus !== 'failed') {
      return res.status(400).json({ error: 'scan_status must be matched or failed.' });
    }
    if (scanReason !== null && scanReason !== 'unmatched' && scanReason !== 'sensor_error') {
      return res.status(400).json({ error: 'scan_reason must be unmatched or sensor_error.' });
    }
    if (scanReason && scanStatus !== 'failed') {
      return res.status(400).json({ error: 'scan_reason is only valid for failed scans.' });
    }
    if (scanStatus === 'matched' &&
        (!Number.isInteger(sensorSlot) || sensorSlot < 1 || sensorSlot > fingerprintService.maxSensorSlots)) {
      return res.status(400).json({
        error: `sensor_slot must be an integer from 1 to ${fingerprintService.maxSensorSlots} for matched scans.`,
      });
    }
    if (suppliedTimestamp && (
      typeof suppliedTimestamp !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}T.+(?:Z|[+-]\d{2}:\d{2})$/i.test(suppliedTimestamp) ||
      !isValidDate(suppliedTimestamp.slice(0, 10)) ||
      !Number.isFinite(Date.parse(suppliedTimestamp))
    )) {
      return res.status(400).json({ error: 'scanned_at must be ISO-8601 with an explicit timezone when provided.' });
    }
    if (body.assignment_id !== undefined &&
        (!/^\d+$/.test(String(body.assignment_id)) || !Number.isSafeInteger(Number(body.assignment_id)) || Number(body.assignment_id) < 1)) {
      return res.status(400).json({ error: 'assignment_id must be a positive integer.' });
    }

    let mappedStudentId = null;
    let mapping = null;
    let student = null;
    let eventScanStatus = scanStatus;
    try {
      if (scanStatus === 'matched') {
        mapping = await fingerprintService.getStudentForSlot(deviceId, sensorSlot);
        if (!mapping) eventScanStatus = 'failed';
        else {
          mappedStudentId = mapping.student_id;
          student = mapping.student || await supabaseService.getStudentById(mapping.student_id);
        }
      } else {
        eventScanStatus = 'failed';
      }

      const studentSection = student && (Array.isArray(student.sections) ? student.sections[0] : student.sections);
      const isSensorError = scanStatus === 'failed' && scanReason === 'sensor_error';
      const isUnregistered = !isSensorError && (!mapping || scanStatus === 'failed');
      const initialResponse = isUnregistered
        ? {
            scan_failed: true,
            unregistered_fingerprint: true,
            error: String(body.error || 'No registered fingerprint matched this scan.').trim().slice(0, 200),
          }
        : isSensorError
          ? {
              scan_failed: true,
              scan_reason: 'sensor_error',
              error: String(body.error || 'Fingerprint scan failed. Please try again.').trim().slice(0, 200),
            }
        : {
            processing: true,
            fingerprint_id: mapping.fingerprint_id === undefined ? null : String(mapping.fingerprint_id),
            sensor_slot: mapping.sensor_slot || sensorSlot,
            student_name: student && student.full_name,
            student_id: student && student.student_id,
            section_id: student && student.section_id,
            section_name: studentSection && studentSection.name ? studentSection.name : null,
            grade_level: studentSection && studentSection.grade_level ? studentSection.grade_level : null,
            assignment_id: body.assignment_id || null,
            status: 'Processing',
            method: 'Fingerprint',
            scanned_at: suppliedTimestamp || new Date().toISOString(),
          };

      const event = await fingerprintService.beginScanEvent({
        deviceId,
        eventId,
        sensorSlot: eventScanStatus === 'matched' ? sensorSlot : null,
        scanStatus: eventScanStatus,
        studentId: mappedStudentId,
        response: initialResponse,
      });
      if (!event.created) {
        if (event.event.status === 'completed') {
          return res.status(event.event.http_status || 200).json(event.event.response);
        }
        return res.status(202).json({ status: 'processing', event_id: eventId, retry: true });
      }

      if (isUnregistered) {
        const message = String(body.error || 'Scan failed. Try again.').trim().slice(0, 200);
        const response = {
          scan_failed: true,
          unregistered_fingerprint: true,
          error: message,
        };
        await fingerprintService.finishScanEvent({
          deviceId,
          eventId,
          httpStatus: scanStatus === 'failed' ? 200 : 404,
          response,
          studentId: mappedStudentId,
          scanStatus: eventScanStatus,
        });
        return res.status(scanStatus === 'failed' ? 200 : 404).json(response);
      }
      if (isSensorError) {
        const response = {
          scan_failed: true,
          scan_reason: 'sensor_error',
          error: String(body.error || 'Fingerprint scan failed. Please try again.').trim().slice(0, 200),
        };
        await fingerprintService.finishScanEvent({
          deviceId,
          eventId,
          httpStatus: 200,
          response,
          studentId: null,
          scanStatus: eventScanStatus,
        });
        return res.status(200).json(response);
      }

      if (!student || student.is_active === false || student.is_active === 0) {
        throw httpError(422, 'Student is unavailable or inactive.');
      }

      let result;
      let statusCode = 200;
      try {
        result = await attendanceService.processDeviceScan({
          student_id: student.student_id,
          method: 'Fingerprint',
          timestamp: suppliedTimestamp || new Date().toISOString(),
          assignment_id: body.assignment_id,
          device_key: req.fingerprintDevice.deviceKey,
          device_authenticated: true,
          preloadedStudent: student,
        });
        if (result.already_recorded) statusCode = 409;
      } catch (err) {
        if (err.code === '23505') {
          result = {
            already_recorded: true,
            message: 'Attendance already recorded for this student.',
            student_id: student.student_id,
          };
          statusCode = 409;
        } else {
          throw err;
        }
      }

      const section = Array.isArray(student.sections) ? student.sections[0] : student.sections;
      result = Object.assign({}, result, {
        student_name: student.full_name,
        student_id: student.student_id,
        section_id: student.section_id || (section && section.id) || null,
        section_name: section && section.name ? section.name : null,
        grade_level: section && section.grade_level ? section.grade_level : null,
        sensor_slot: mapping.sensor_slot || sensorSlot,
        method: 'Fingerprint',
      });
      if (mapping.fingerprint_id !== undefined && mapping.fingerprint_id !== null) {
        result.fingerprint_id = String(mapping.fingerprint_id);
      }

      await fingerprintService.finishScanEvent({
        deviceId,
        eventId,
        httpStatus: statusCode,
        response: result,
        studentId: mapping.student_id,
        scanStatus: eventScanStatus,
      });
      return res.status(statusCode).json(result);
    } catch (err) {
      if (err.status) {
        try {
          const response = { error: err.message, allowed: false };
          await fingerprintService.finishScanEvent({
            deviceId,
            eventId,
            httpStatus: err.status,
            response,
            studentId: mappedStudentId,
            scanStatus: eventScanStatus,
          });
        } catch (saveError) {
          return next(saveError);
        }
        return res.status(err.status).json(response);
      }
      try {
        await fingerprintService.removeScanEvent({ deviceId, eventId });
      } catch (removeError) {
        return next(removeError);
      }
      return next(err);
    }
  },
};

module.exports = fingerprintController;
