const { getFingerprintSupabase } = require('../config/fingerprintSupabase');
const { excludeArchived } = require('../utils/archiveHelpers');
const MAX_SENSOR_SLOTS = 127;
const DEVICE_ONLINE_WINDOW_MS = 5 * 60 * 1000;
const FINGERPRINT_LOOKUP_TTL_MS = 60 * 1000;

let fingerprintLookup = null;
let fingerprintStudentsBySection = null;
let fingerprintLookupLoadedAt = 0;
let fingerprintLookupPromise = null;
let fingerprintLookupGeneration = 0;
const teacherSectionCache = new Map();
const TEACHER_SECTION_CACHE_TTL_MS = 30 * 1000;

function fingerprintSlotKey(deviceId, sensorSlot) {
  return String(deviceId) + ':' + String(sensorSlot);
}

async function loadAllRows(query) {
  const rows = [];
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await query.range(offset, offset + 499);
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < 500) return rows;
  }
}

async function loadFingerprintLookup() {
  if (fingerprintLookup &&
      Date.now() - fingerprintLookupLoadedAt < FINGERPRINT_LOOKUP_TTL_MS) {
    return fingerprintLookup;
  }
  if (fingerprintLookupPromise) return fingerprintLookupPromise;

  const generation = fingerprintLookupGeneration;
  const pendingLookup = (async function () {
    const supabase = getFingerprintSupabase();
    const [templates, studentsRaw] = await Promise.all([
      loadAllRows(supabase
        .from('fingerprint_templates')
        .select('id, device_id, student_id, sensor_slot')
        .order('device_id', { ascending: true })
        .order('sensor_slot', { ascending: true })),
      loadAllRows(supabase
        .from('students')
        .select('*, sections(id, name, grade_level)')
        .order('id', { ascending: true })),
    ]);
    const students = excludeArchived(studentsRaw);

    const studentsById = new Map((students || []).map((student) => [String(student.id), student]));
    const nextLookup = new Map();
    const nextStudentsBySection = new Map();
    (students || []).forEach((student) => {
      const sectionId = String(student.section_id || '');
      if (!sectionId) return;
      if (!nextStudentsBySection.has(sectionId)) nextStudentsBySection.set(sectionId, []);
      nextStudentsBySection.get(sectionId).push(student.id);
    });

    (templates || []).forEach((template) => {
      const student = studentsById.get(String(template.student_id));
      nextLookup.set(fingerprintSlotKey(template.device_id, template.sensor_slot), {
        fingerprint_id: template.id,
        device_id: template.device_id,
        student_id: template.student_id,
        sensor_slot: Number(template.sensor_slot),
        student: student || null,
      });
    });
    if (generation !== fingerprintLookupGeneration) return loadFingerprintLookup();
    fingerprintLookup = nextLookup;
    fingerprintStudentsBySection = nextStudentsBySection;
    fingerprintLookupLoadedAt = Date.now();
    return fingerprintLookup;
  })();
  fingerprintLookupPromise = pendingLookup;

  try {
    return await pendingLookup;
  } finally {
    if (fingerprintLookupPromise === pendingLookup) fingerprintLookupPromise = null;
  }
}

function invalidateFingerprintLookup() {
  fingerprintLookupGeneration++;
  fingerprintLookup = null;
  fingerprintStudentsBySection = null;
  fingerprintLookupLoadedAt = 0;
  fingerprintLookupPromise = null;
}

function isDeviceOnline(lastSeenAt, now = Date.now()) {
  const lastSeen = Date.parse(lastSeenAt);
  return Number.isFinite(lastSeen) && now - lastSeen >= 0 && now - lastSeen <= DEVICE_ONLINE_WINDOW_MS;
}

function httpError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

const fingerprintService = {
  maxSensorSlots: MAX_SENSOR_SLOTS,

  async createEnrollment({ studentId, deviceId, requestedBy }) {
    const supabase = getFingerprintSupabase();
    const now = new Date().toISOString();
    if (!deviceId) {
      const { data: existingMapping, error: mappingError } = await supabase
        .from('fingerprint_templates')
        .select('device_id')
        .eq('student_id', studentId)
        .order('updated_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (mappingError) throw mappingError;

      if (existingMapping) {
        deviceId = existingMapping.device_id;
      } else {
        const devices = await this.listActiveDevices();
        const availableDevices = devices.filter((device) => device.available_slots > 0);
        const selectedDevice = availableDevices.find((device) => device.device_id === 'ESP32-FP-01')
          || availableDevices[0];
        if (!selectedDevice) {
          if (!devices.length) throw httpError(404, 'Fingerprint device is unavailable.');
          throw httpError(409, `All ${MAX_SENSOR_SLOTS} fingerprint slots are assigned on active devices.`);
        }
        deviceId = selectedDevice.device_id;
      }
    }

    const { error: expireError } = await supabase
      .from('fingerprint_enrollments')
      .update({ status: 'expired', updated_at: now })
      .eq('device_id', deviceId)
      .eq('status', 'pending')
      .lt('expires_at', now);
    if (expireError) throw expireError;

    const { data: device, error: deviceError } = await supabase
      .from('fingerprint_devices')
      .select('device_id, is_active')
      .eq('device_id', deviceId)
      .maybeSingle();
    if (deviceError) throw deviceError;
    if (!device || !device.is_active) throw httpError(404, 'Fingerprint device is unavailable.');

    const { data: existingTemplate, error: templateError } = await supabase
      .from('fingerprint_templates')
      .select('sensor_slot')
      .eq('device_id', deviceId)
      .eq('student_id', studentId)
      .maybeSingle();
    if (templateError) throw templateError;
    if (!existingTemplate) {
      const { count, error: capacityError } = await supabase
        .from('fingerprint_templates')
        .select('sensor_slot', { count: 'exact', head: true })
        .eq('device_id', deviceId);
      if (capacityError) throw capacityError;
      if (count >= MAX_SENSOR_SLOTS) throw httpError(409, `All ${MAX_SENSOR_SLOTS} fingerprint slots are assigned on this device.`);
    }

    const { data, error } = await supabase
      .from('fingerprint_enrollments')
      .insert([{
        device_id: deviceId,
        student_id: studentId,
        sensor_slot: existingTemplate ? existingTemplate.sensor_slot : null,
        requested_by: String(requestedBy || ''),
        expires_at: new Date(Date.now() + 5 * 60 * 1000).toISOString(),
      }])
      .select('id, device_id, student_id, sensor_slot, status, expires_at')
      .single();
    if (error) {
      if (error.code === '23505') {
        const { data: existingPending, error: pendingError } = await supabase
          .from('fingerprint_enrollments')
          .select('id, device_id, student_id, sensor_slot, status, expires_at')
          .eq('device_id', deviceId)
          .eq('status', 'pending')
          .gt('expires_at', now)
          .maybeSingle();
        if (pendingError) throw pendingError;
        if (existingPending && Number(existingPending.student_id) === Number(studentId)) {
          const { error: modeError } = await supabase
            .from('fingerprint_devices')
            .update({ current_mode: 'enrollment', updated_at: now })
            .eq('device_id', deviceId);
          if (modeError) throw modeError;
          return existingPending;
        }
        throw httpError(409, 'This device already has a pending fingerprint enrollment.');
      }
      throw error;
    }

    const { error: modeError } = await supabase
      .from('fingerprint_devices')
      .update({ current_mode: 'enrollment', updated_at: now })
      .eq('device_id', deviceId);
    if (modeError) throw modeError;
    return data;
  },

  async getEnrollment(enrollmentId) {
    const { data, error } = await getFingerprintSupabase()
      .from('fingerprint_enrollments')
      .select('id, device_id, student_id, sensor_slot, status, error_message, progress_stage, progress_message, expires_at, created_at, updated_at')
      .eq('id', enrollmentId)
      .maybeSingle();
    if (error) throw error;
    return data;
  },

  async getTeacherSectionIds(userId) {
    const cacheKey = String(userId);
    const cached = teacherSectionCache.get(cacheKey);
    if (cached && Date.now() - cached.loadedAt < TEACHER_SECTION_CACHE_TTL_MS) {
      return cached.sectionIds.slice();
    }
    const { data, error } = await getFingerprintSupabase()
      .from('teacher_sections')
      .select('*')
      .eq('user_id', userId)
      .eq('is_active', true);
    if (error) throw error;
    const sectionIds = excludeArchived(data).map((assignment) => String(assignment.section_id));
    teacherSectionCache.set(cacheKey, { sectionIds, loadedAt: Date.now() });
    return sectionIds.slice();
  },

  async listActiveDevices() {
    const supabase = getFingerprintSupabase();
    const { data, error } = await supabase
      .from('fingerprint_devices')
      .select('device_id, name')
      .eq('is_active', true)
      .order('device_id', { ascending: true });
    if (error) throw error;

    return Promise.all((data || []).map(async (device) => {
      const { count, error: countError } = await supabase
        .from('fingerprint_templates')
        .select('sensor_slot', { count: 'exact', head: true })
        .eq('device_id', device.device_id);
      if (countError) throw countError;
      const usedSlots = count || 0;
      return {
        ...device,
        used_slots: usedSlots,
        available_slots: Math.max(0, MAX_SENSOR_SLOTS - usedSlots),
      };
    }));
  },

  async listDeviceStatuses() {
    const { data, error } = await getFingerprintSupabase()
      .from('fingerprint_devices')
      .select('device_id, name, is_active, current_mode, last_seen_at')
      .order('device_id', { ascending: true });
    if (error) throw error;

    return (data || []).map((device) => ({
      ...device,
      online: Boolean(device.is_active) && isDeviceOnline(device.last_seen_at),
    }));
  },

  async getStudentIdsBySections(sectionIds) {
    if (!Array.isArray(sectionIds) || !sectionIds.length) return [];
    if (fingerprintStudentsBySection &&
        Date.now() - fingerprintLookupLoadedAt < FINGERPRINT_LOOKUP_TTL_MS) {
      const ids = new Set();
      sectionIds.forEach((sectionId) => {
        (fingerprintStudentsBySection.get(String(sectionId)) || []).forEach((studentId) => ids.add(studentId));
      });
      return Array.from(ids);
    }
    const pageSize = 500;
    const studentIds = [];
    for (let offset = 0; ; offset += pageSize) {
      const { data, error } = await getFingerprintSupabase()
        .from('students')
        .select('id')
        .in('section_id', sectionIds)
        .order('id', { ascending: true })
        .range(offset, offset + pageSize - 1);
      if (error) throw error;
      studentIds.push(...(data || []).map((student) => student.id));
      if (!data || data.length < pageSize) break;
    }
    return studentIds;
  },

  async listFingerprintRoster(sectionIds) {
    const sectionSet = new Set((sectionIds || []).map(String));
    const lookup = await loadFingerprintLookup();
    const roster = [];
    lookup.forEach((mapping) => {
      const student = mapping.student;
      if (!student || !sectionSet.has(String(student.section_id))) return;
      const section = Array.isArray(student.sections) ? student.sections[0] : student.sections;
      roster.push({
        fingerprint_id: String(mapping.fingerprint_id),
        device_id: mapping.device_id,
        sensor_slot: mapping.sensor_slot,
        student_id: student.id,
        student_ext_id: student.student_id,
        student_name: student.full_name,
        section_id: student.section_id,
        section_name: section && section.name ? section.name : '',
        grade_level: section && section.grade_level ? section.grade_level : '',
        is_active: student.is_active !== false && student.is_active !== 0,
      });
    });
    return roster;
  },

  async getPendingCommand(deviceId) {
    const supabase = getFingerprintSupabase();
    const now = new Date().toISOString();
    const { error: expireError } = await supabase
      .from('fingerprint_enrollments')
      .update({ status: 'expired', updated_at: now })
      .eq('device_id', deviceId)
      .eq('status', 'pending')
      .lt('expires_at', now);
    if (expireError) throw expireError;

    const { data: deleteCommand, error: deleteError } = await supabase
      .from('fingerprint_device_commands')
      .select('id, command, sensor_slot')
      .eq('device_id', deviceId)
      .eq('status', 'pending')
      .order('created_at', { ascending: true })
      .limit(1)
      .maybeSingle();
    if (deleteError) throw deleteError;
    if (deleteCommand) {
      const { error: seenError } = await supabase
        .from('fingerprint_device_commands')
        .update({ updated_at: now })
        .eq('id', deleteCommand.id)
        .eq('status', 'pending');
      if (seenError) throw seenError;
      return {
        command: deleteCommand.command,
        command_id: deleteCommand.id,
        sensor_slot: deleteCommand.sensor_slot,
      };
    }

    const { data, error } = await supabase
      .from('fingerprint_enrollments')
      .select('id, sensor_slot, expires_at')
      .eq('device_id', deviceId)
      .eq('status', 'pending')
      .gt('expires_at', now)
      .order('created_at', { ascending: true })
      .limit(1)
      .maybeSingle();
    if (error) throw error;

    const { error: modeError } = await supabase
      .from('fingerprint_devices')
      .update({ current_mode: data ? 'enrollment' : 'attendance', updated_at: now })
      .eq('device_id', deviceId);
    if (modeError) throw modeError;

    return data ? {
      command: 'enroll',
      enrollment_id: data.id,
      sensor_slot: data.sensor_slot,
      expires_at: data.expires_at,
    } : { command: null };
  },

  async updateEnrollmentProgress({ enrollmentId, deviceId, stage, message }) {
    const supabase = getFingerprintSupabase();
    const { data: enrollment, error: readError } = await supabase
      .from('fingerprint_enrollments')
      .select('id, status, expires_at')
      .eq('id', enrollmentId)
      .eq('device_id', deviceId)
      .maybeSingle();
    if (readError) throw readError;
    if (!enrollment || enrollment.status !== 'pending') throw httpError(404, 'Pending enrollment not found.');
    if (Date.parse(enrollment.expires_at) <= Date.now()) throw httpError(410, 'Fingerprint enrollment has expired.');

    const { error } = await supabase
      .from('fingerprint_enrollments')
      .update({
        progress_stage: stage,
        progress_message: String(message).slice(0, 200),
        updated_at: new Date().toISOString(),
      })
      .eq('id', enrollmentId)
      .eq('device_id', deviceId)
      .eq('status', 'pending');
    if (error) throw error;
    return true;
  },

  async completeEnrollment({ enrollmentId, deviceId, status, sensorSlot, errorMessage }) {
    const supabase = getFingerprintSupabase();
    const { data: enrollment, error: enrollmentError } = await supabase
      .from('fingerprint_enrollments')
      .select('id, device_id, student_id, sensor_slot, status, expires_at')
      .eq('id', enrollmentId)
      .eq('device_id', deviceId)
      .maybeSingle();
    if (enrollmentError) throw enrollmentError;
    if (!enrollment) throw httpError(404, 'Pending enrollment not found.');
    if (enrollment.status !== 'pending') {
      if (enrollment.status === status &&
          (status === 'failed' || enrollment.sensor_slot === sensorSlot)) {
        return enrollment;
      }
      throw httpError(409, 'Enrollment has already been completed or cancelled.');
    }
    if (Date.parse(enrollment.expires_at) <= Date.now()) {
      const { error: expireError } = await supabase.from('fingerprint_enrollments')
        .update({ status: 'expired', updated_at: new Date().toISOString() })
        .eq('id', enrollmentId);
      if (expireError) throw expireError;
      throw httpError(410, 'Fingerprint enrollment has expired.');
    }

    const now = new Date().toISOString();
    if (status === 'failed') {
      const { error } = await supabase
        .from('fingerprint_enrollments')
        .update({
          status: 'failed',
          error_message: String(errorMessage || 'Sensor enrollment failed').slice(0, 300),
          progress_stage: 'failed',
          progress_message: String(errorMessage || 'Scan failed. Try again.').slice(0, 200),
          updated_at: now,
        })
        .eq('id', enrollmentId);
      if (error) throw error;
    } else {
      if (!Number.isInteger(sensorSlot) || sensorSlot < 1 || sensorSlot > MAX_SENSOR_SLOTS) {
        throw httpError(400, `sensor_slot must be an integer from 1 to ${MAX_SENSOR_SLOTS}.`);
      }

      const { data: student, error: studentError } = await supabase
        .from('students')
        .select('id, is_active')
        .eq('id', enrollment.student_id)
        .maybeSingle();
      if (studentError) throw studentError;
      if (!student || student.is_active === false) throw httpError(422, 'Student is unavailable or inactive.');

      const { data: template, error: mappingError } = await supabase
        .from('fingerprint_templates')
        .upsert([{
          device_id: deviceId,
          student_id: enrollment.student_id,
          sensor_slot: sensorSlot,
          updated_at: now,
        }], { onConflict: 'device_id,student_id' })
        .select('id')
        .single();
      if (mappingError) {
        if (mappingError.code === '23505') {
          const message = 'That sensor slot is already assigned to another student.';
          const { error: enrollmentUpdateError } = await supabase
            .from('fingerprint_enrollments')
            .update({
              status: 'failed',
              error_message: message,
              progress_stage: 'failed',
              progress_message: message,
              updated_at: now,
            })
            .eq('id', enrollmentId);
          if (enrollmentUpdateError) throw enrollmentUpdateError;
          const { error: modeUpdateError } = await supabase
            .from('fingerprint_devices')
            .update({ current_mode: 'attendance', updated_at: now })
            .eq('device_id', deviceId);
          if (modeUpdateError) throw modeUpdateError;
          return this.getEnrollment(enrollmentId);
        }
        throw mappingError;
      }
      invalidateFingerprintLookup();

      const { error: studentUpdateError } = await supabase
        .from('students')
        .update({
          fingerprint_registered: true,
          fingerprint_id: String(template.id),
          fingerprint_template_id: String(sensorSlot),
        })
        .eq('id', enrollment.student_id);
      if (studentUpdateError) throw studentUpdateError;

      const { error } = await supabase
        .from('fingerprint_enrollments')
        .update({
          status: 'completed',
          sensor_slot: sensorSlot,
          error_message: null,
          progress_stage: 'completed',
          progress_message: 'Enrollment complete.',
          updated_at: now,
        })
        .eq('id', enrollmentId);
      if (error) throw error;
    }

    const { error: modeError } = await supabase
      .from('fingerprint_devices')
      .update({ current_mode: 'attendance', updated_at: now })
      .eq('device_id', deviceId);
    if (modeError) throw modeError;
    return this.getEnrollment(enrollmentId);
  },

  async completeDeviceCommand({ commandId, deviceId, succeeded, errorMessage }) {
    const supabase = getFingerprintSupabase();
    const { data: command, error: readError } = await supabase
      .from('fingerprint_device_commands')
      .select('id, status')
      .eq('id', commandId)
      .eq('device_id', deviceId)
      .maybeSingle();
    if (readError) throw readError;
    if (!command) throw httpError(404, 'Device command not found.');
    if (command.status === 'completed') return command;

    const update = succeeded
      ? { status: 'completed', error_message: null, updated_at: new Date().toISOString() }
      : { error_message: String(errorMessage || 'Sensor could not delete template.').slice(0, 300), updated_at: new Date().toISOString() };
    const { error } = await supabase
      .from('fingerprint_device_commands')
      .update(update)
      .eq('id', commandId)
      .eq('device_id', deviceId)
      .eq('status', 'pending');
    if (error) throw error;
    return { ...command, status: succeeded ? 'completed' : 'pending' };
  },

  async getStudentForSlot(deviceId, sensorSlot) {
    try {
      const lookup = await loadFingerprintLookup();
      const mapping = lookup.get(fingerprintSlotKey(deviceId, sensorSlot));
      return mapping && mapping.student ? mapping : null;
    } catch (cacheError) {
      console.warn('[Fingerprint] Roster cache refresh failed; using direct slot lookup:', cacheError.message);
      const { data, error } = await getFingerprintSupabase()
        .from('fingerprint_templates')
        .select('id, device_id, student_id, sensor_slot')
        .eq('device_id', deviceId)
        .eq('sensor_slot', sensorSlot)
        .maybeSingle();
      if (error) throw error;
      if (!data) return null;
      const { data: student, error: studentError } = await getFingerprintSupabase()
        .from('students')
        .select('id, student_id, full_name, section_id, is_active, sections(id, name, grade_level)')
        .eq('id', data.student_id)
        .maybeSingle();
      if (studentError) throw studentError;
      return student ? { ...data, student } : null;
    }
  },

  invalidateFingerprintLookup,

  async listRecentScanEvents(since) {
    const pageSize = 500;
    const events = [];
    for (let offset = 0; ; offset += pageSize) {
      const { data, error } = await getFingerprintSupabase()
        .from('fingerprint_scan_events')
        .select('id, event_id, device_id, sensor_slot, student_id, scan_status, status, response, http_status, created_at')
        .in('status', ['processing', 'completed'])
        .gte('created_at', since)
        .order('created_at', { ascending: true })
        .order('id', { ascending: true })
        .range(offset, offset + pageSize - 1);
      if (error) throw error;
      events.push(...(data || []));
      if (!data || data.length < pageSize) break;
    }
    return events.map(({ id, ...event }) => event);
  },

  async beginScanEvent({
    deviceId,
    eventId,
    sensorSlot,
    scanStatus = 'matched',
    studentId = null,
    response = null,
  }) {
    const supabase = getFingerprintSupabase();
    const { data, error } = await supabase
      .from('fingerprint_scan_events')
      .insert([{
        device_id: deviceId,
        event_id: eventId,
        sensor_slot: sensorSlot,
        student_id: studentId,
        scan_status: scanStatus,
        response,
      }])
      .select('status, scan_status, http_status, response, created_at, updated_at, device_id, sensor_slot, student_id')
      .single();
    if (!error) return { created: true, event: data };
    if (error.code !== '23505') throw error;

    const { data: existing, error: readError } = await supabase
      .from('fingerprint_scan_events')
      .select('status, scan_status, http_status, response, created_at, updated_at, device_id, sensor_slot, student_id')
      .eq('device_id', deviceId)
      .eq('event_id', eventId)
      .single();
    if (readError) throw readError;
    if (existing.status === 'completed') return { created: false, event: existing };
    if (Date.now() - Date.parse(existing.updated_at || existing.created_at) < 30000) {
      return { created: false, event: existing };
    }

    const { error: retryError } = await supabase
      .from('fingerprint_scan_events')
      .update({
        sensor_slot: sensorSlot,
        student_id: studentId,
        scan_status: scanStatus,
        response,
        updated_at: new Date().toISOString(),
      })
      .eq('device_id', deviceId)
      .eq('event_id', eventId);
    if (retryError) throw retryError;
    return { created: true, event: existing };
  },

  async finishScanEvent({ deviceId, eventId, httpStatus, response, studentId = null, scanStatus = 'matched' }) {
    const { error } = await getFingerprintSupabase()
      .from('fingerprint_scan_events')
      .update({
        status: 'completed',
        student_id: studentId,
        scan_status: scanStatus,
        http_status: httpStatus,
        response,
        updated_at: new Date().toISOString(),
      })
      .eq('device_id', deviceId)
      .eq('event_id', eventId);
    if (error) throw error;
  },

  async removeScanEvent({ deviceId, eventId }) {
    const { error } = await getFingerprintSupabase()
      .from('fingerprint_scan_events')
      .delete()
      .eq('device_id', deviceId)
      .eq('event_id', eventId)
      .eq('status', 'processing');
    if (error) throw error;
  },
};

module.exports = fingerprintService;
