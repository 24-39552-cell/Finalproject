/**
 * server/services/supabaseService.js
 * Encapsulated queries to Supabase database.
 */
const { supabase } = require('../config/supabase');
const { getFingerprintSupabase } = require('../config/fingerprintSupabase');
const faceRecognitionService = require('./faceRecognitionService');
const {
  buildArchivePatch,
  excludeArchived,
  isArchivedRow,
  mapArchiveSchemaError,
} = require('../utils/archiveHelpers');

const MANUAL_ATTENDANCE_MODULE = 'Manual Attendance Modification';
const LEGACY_MANUAL_ATTENDANCE_MODULE = 'Attendance Correction or Manual Modification';
const FACE_STUDENTS_CACHE_TTL_MS = 20000;
const faceStudentsCache = new Map();
const FRESH_FACE_URL_TTL_MS = 45 * 60 * 1000;
const freshFaceUrlCache = new Map();

function invalidateFaceStudentsCache() {
  faceStudentsCache.clear();
}

function extractStorageObjectRef(student) {
  if (!student || typeof student !== 'object') return null;
  const parsed = faceRecognitionService.parseFaceTemplateRecord(student.face_template_id);
  if (parsed && parsed.photo_path) {
    return {
      bucket: parsed.photo_bucket || 'face-frames',
      path: String(parsed.photo_path).replace(/^\/+/, ''),
    };
  }
  const rawUrl = faceRecognitionService.extractFaceImageUrl(student);
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return null;
  const match = /\/storage\/v1\/object\/(?:sign|public|authenticated)\/([^/]+)\/([^?#]+)/i.exec(rawUrl.trim());
  if (!match) return null;
  try {
    return {
      bucket: decodeURIComponent(match[1]),
      path: decodeURIComponent(match[2]).replace(/^\/+/, ''),
    };
  } catch (_err) {
    return {
      bucket: match[1],
      path: match[2].replace(/^\/+/, ''),
    };
  }
}

function isManualAttendanceModule(category) {
  const normalized = String(category || '').trim().toLowerCase();
  return normalized === MANUAL_ATTENDANCE_MODULE.toLowerCase() ||
    normalized === LEGACY_MANUAL_ATTENDANCE_MODULE.toLowerCase();
}

function getPrivilegedSupabase() {
  if (process.env.SUPABASE_SERVICE_ROLE_KEY) {
    try {
      return getFingerprintSupabase();
    } catch (_err) {}
  }
  return supabase;
}

let lastServerLoggedAction = { key: '', time: 0 };

const supabaseService = {
  getAdminClient() {
    return getPrivilegedSupabase();
  },

  async getAllRows(query, pageSize = 500) {
    const rows = [];
    for (let offset = 0; ; offset += pageSize) {
      const { data, error } = await query.range(offset, offset + pageSize - 1);
      if (error) throw error;
      rows.push(...(data || []));
      if (!data || data.length < pageSize) break;
    }
    return rows;
  },

  // --- USERS / PROFILES ---
  async getUserByUsernameOrEmail(identifier) {
    let query = supabase.from('users').select('*');
    if (identifier.includes('@')) {
      query = query.ilike('email', identifier);
    } else {
      query = query.or(`username.eq.${identifier},email.eq.${identifier}`);
    }
    const { data, error } = await query.limit(5);

    if (error) throw error;
    const active = excludeArchived(data);
    return active.length ? active[0] : (data && data.length ? data[0] : null);
  },

  async getAllUsers(roleFilter) {
    let query = supabase.from('users').select('*').order('id', { ascending: false });
    if (roleFilter) {
      query = query.eq('role', roleFilter);
    }
    const { data, error } = await query;
    if (error) throw error;
    return excludeArchived(data);
  },

  // --- STUDENTS ---
  async getStudents(filters = {}) {
    let query = supabase
      .from('students')
      .select('*, sections(id, name, grade_level)')
      .order('id', { ascending: false });

    if (filters.section_id) {
      query = query.eq('section_id', filters.section_id);
    }
    if (filters.is_active !== undefined) {
      query = query.eq('is_active', filters.is_active);
    }
    if (filters.search) {
      query = query.or(`full_name.ilike.%${filters.search}%,student_id.ilike.%${filters.search}%`);
    }

    const pageSize = 500;
    const students = [];
    for (let offset = 0; ; offset += pageSize) {
      const { data, error } = await query.range(offset, offset + pageSize - 1);
      if (error) throw error;
      students.push(...(data || []));
      if (!data || data.length < pageSize) break;
    }
    return excludeArchived(students);
  },

  async getTeacherAssignments(userId) {
    const { data, error } = await supabase
      .from('teacher_sections')
      .select('*, sections(id, name, grade_level), users(full_name)')
      .eq('user_id', userId)
      .eq('is_active', true)
      .order('section_id');

    if (error) throw error;
    return excludeArchived(data).filter((a) => !a.sections || !isArchivedRow(a.sections));
  },

  async getStudentByExternalId(studentId) {
    const { data, error } = await supabase
      .from('students')
      .select('*, sections(id, name, grade_level)')
      .eq('student_id', studentId)
      .limit(5);

    if (error) throw error;
    const active = excludeArchived(data);
    return active.length ? active[0] : null;
  },

  async getStudentById(id, options = {}) {
    const client = getPrivilegedSupabase();
    const { data, error } = await client
      .from('students')
      .select('*, sections(id, name, grade_level)')
      .eq('id', id)
      .limit(1);

    if (error) throw error;
    const row = data && data.length ? data[0] : null;
    if (row) {
      if (!options.includeArchived && isArchivedRow(row)) return null;
      return row;
    }

    if (options.includeArchived) {
      const { data: archData, error: archErr } = await client
        .from('archived_students')
        .select('*')
        .eq('id', id)
        .limit(1);
      if (!archErr && archData && archData.length) {
        return { ...archData[0], is_archived: true };
      }
    }
    return null;
  },

  async createStudent(studentData) {
    try {
      const { data, error } = await supabase
        .from('students')
        .insert([studentData])
        .select()
        .single();

      if (error) throw error;
      invalidateFaceStudentsCache();
      return data;
    } catch (err) {
      if (err.code === '23505' || String(err.message || '').includes('students_student_id_key') || String(err.message || '').includes('duplicate key')) {
        const dupErr = new Error('This Student ID already exists. Please use a unique Student ID.');
        dupErr.status = 409;
        throw dupErr;
      }
      throw err;
    }
  },

  async updateStudent(id, studentData) {
    const client = getPrivilegedSupabase();
    const { data, error } = await client
      .from('students')
      .update(studentData)
      .eq('id', id)
      .select('*, sections(id, name, grade_level)')
      .single();

    if (error) throw error;
    invalidateFaceStudentsCache();
    return data;
  },

  async deleteStudent(id, archivedBy = null) {
    const client = getPrivilegedSupabase();
    const patch = buildArchivePatch(archivedBy);

    if (typeof client.rpc === 'function') {
      const { data: rpcData, error: rpcErr } = await client.rpc('archive_student_tx', {
        p_id: Number(id),
        p_archived_by: patch.archived_by,
      });
      if (!rpcErr) {
        invalidateFaceStudentsCache();
        return rpcData;
      }
      if (rpcErr.code === 'P0002') {
        const notFound = new Error('Student record was not found or could not be archived.');
        notFound.status = 404;
        throw notFound;
      }
      if (rpcErr.code !== 'PGRST202') throw mapArchiveSchemaError(rpcErr);
    }

    // Fallback (e.g. unit tests or direct table move)
    const { data: existing, error: readErr } = await client
      .from('students')
      .select('*')
      .eq('id', id)
      .limit(1);
    if (readErr) throw mapArchiveSchemaError(readErr);
    const row = existing && existing[0];
    if (!row) {
      const notFound = new Error('Student record was not found or could not be archived.');
      notFound.status = 404;
      throw notFound;
    }

    const archivedRow = { ...row, ...patch };
    const { error: insertErr } = await client.from('archived_students').insert([archivedRow]);
    if (insertErr) throw mapArchiveSchemaError(insertErr);

    const { error: delErr } = await client.from('students').delete().eq('id', id);
    if (delErr) {
      try { await client.from('archived_students').delete().eq('id', id); } catch (_e) {}
      throw mapArchiveSchemaError(delErr);
    }
    invalidateFaceStudentsCache();
    return archivedRow;
  },

  async permanentlyDeleteStudent(id, studentRecord = null) {
    const client = getPrivilegedSupabase();
    const faceImage = extractStorageObjectRef(studentRecord);

    if (faceImage) {
      const { error: storageError } = await client.storage
        .from(faceImage.bucket)
        .remove([faceImage.path]);

      if (storageError) throw storageError;
      freshFaceUrlCache.delete(`${faceImage.bucket}/${faceImage.path}`);
    }

    const { error: attError } = await client
      .from('attendance')
      .delete()
      .eq('student_id', id);

    if (attError) {
      console.warn('[Attendance Delete Warning]', attError.message);
    }

    try {
      await client.from('archived_attendance').delete().eq('student_id', id);
    } catch (_archAttErr) {}

    const { error: archErr } = await client
      .from('archived_students')
      .delete()
      .eq('id', id);
    if (archErr && archErr.code !== 'PGRST205') throw archErr;

    const { error } = await client
      .from('students')
      .delete()
      .eq('id', id);

    if (error) throw error;
    invalidateFaceStudentsCache();
    return true;
  },

  // --- SECTIONS & SUBJECTS ---
  async getSections() {
    const { data, error } = await supabase
      .from('sections')
      .select('*')
      .order('grade_level', { ascending: true });

    if (error) throw error;
    return excludeArchived(data);
  },

  async getSubjects() {
    const { data, error } = await supabase
      .from('grade_subjects')
      .select('*')
      .order('grade_level', { ascending: true });

    if (error) throw error;
    return data || [];
  },

  // --- ATTENDANCE ---
  async attachAttendanceDeviceDetails(records) {
    const deviceIds = [...new Set((records || [])
      .map((record) => record.device_id)
      .filter((deviceId) => deviceId !== null && deviceId !== undefined)
      .map(String))];
    if (!deviceIds.length) return (records || []).map((record) => ({ ...record, devices: null }));

    const { data, error } = await supabase
      .from('devices')
      .select('id, device_code')
      .in('id', deviceIds);
    if (error) throw error;

    const devicesById = new Map((data || []).map((device) => [String(device.id), device]));
    return (records || []).map((record) => ({
      ...record,
      devices: devicesById.get(String(record.device_id)) || null,
    }));
  },

  async getAttendanceRecords(filters = {}) {
    const studentSelect = filters.section_id
      ? 'students!inner(id, student_id, full_name, gender, section_id, face_registered, fingerprint_registered, face_template_id, sections(name, grade_level, subject_name))'
      : 'students(id, student_id, full_name, gender, section_id, face_registered, fingerprint_registered, face_template_id, sections(name, grade_level, subject_name))';
    let query = supabase
      .from('attendance')
      .select(`*, ${studentSelect}, teacher_sections(id, section_id, subject_name)`)
      .order('date', { ascending: false })
      .order('time_in', { ascending: false });

    if (filters.date) {
      query = query.eq('date', filters.date);
    }
    if (filters.section_id) {
      query = query.eq('students.section_id', filters.section_id);
    }
    if (filters.assignment_id) {
      query = query.eq('assignment_id', filters.assignment_id);
    }
    if (filters.status) {
      query = query.eq('status', filters.status);
    }
    if (filters.limit) {
      query = query.limit(filters.limit);
    }

    let rows;
    if (filters.limit) {
      const { data, error } = await query;
      if (error) throw error;
      rows = data || [];
    } else {
      rows = await this.getAllRows(query);
    }

    rows = await this.attachAttendanceDeviceDetails(rows);
    return rows.map((r) => {
      const subject = r.teacher_sections?.subject_name ||
                      r.students?.sections?.subject_name ||
                      '';
      return {
        ...r,
        subject_name: subject,
      };
    });
  },

  async checkDuplicateAttendance(studentId, dateStr, assignmentId = null) {
    let query = supabase
      .from('attendance')
      .select('id, status, time_in, date, method, assignment_id')
      .eq('student_id', studentId)
      .eq('date', dateStr);

    if (assignmentId) {
      query = query.eq('assignment_id', assignmentId);
    }

    const { data, error } = await query;
    if (error) throw error;
    return data && data.length > 0 ? data[0] : null;
  },

  async recordAttendance(record) {
    const { data, error } = await supabase
      .from('attendance')
      .insert([record])
      .select()
      .single();

    if (error) throw error;
    invalidateFaceStudentsCache();
    return data;
  },

  // --- SCHEDULES ---
  async getSchedules(sectionId = null) {
    let query = supabase.from('attendance_schedules').select('*');
    if (sectionId) {
      query = query.eq('section_id', sectionId);
    }
    const { data, error } = await query;
    if (error) throw error;
    return data || [];
  },

  // --- ACTIVITY LOGS ---
  async createLog(logData) {
    try {
      if (!logData) return null;

      const isAuthenticationLog = String(logData.category || '').trim().toLowerCase() === 'authentication';

      // Prevent duplicate non-authentication activity events within 4 seconds.
      if (!isAuthenticationLog) {
        const now = Date.now();
        const dedupKey = `${String(logData.action)}|${String(logData.details)}|${String(logData.user_id || logData.user_name)}|${String(logData.result || 'Success')}`;
        if (lastServerLoggedAction.key === dedupKey && (now - lastServerLoggedAction.time) < 4000) {
          return null;
        }
        lastServerLoggedAction = { key: dedupKey, time: now };
      }

      // Canonicalize category to match dropdown standards
      const rawCat = String(logData.category || '').toLowerCase();
      const rawAct = String(logData.action || '').toLowerCase();
      const rawDet = String(logData.details || '').toLowerCase();
      let canonicalCat = logData.category || 'Account Creation and Modification';

      if (rawCat.trim() === 'authentication') {
        canonicalCat = 'Authentication';
      } else if (isManualAttendanceModule(rawCat) || rawCat.trim() === 'attendance') {
        canonicalCat = MANUAL_ATTENDANCE_MODULE;
      } else if (rawCat.includes('report') || rawAct.includes('report') || rawDet.includes('report')) {
        canonicalCat = 'Attendance Report Generation';
      } else if (rawCat.includes('student') || rawAct.includes('student') || rawDet.includes('student')) {
        canonicalCat = 'Student Registration and Modification';
      } else if (rawCat.includes('account') || rawCat.includes('teacher') || rawCat.includes('staff') || rawCat.includes('user') || rawAct.includes('teacher') || rawDet.includes('teacher') || rawAct.includes('admin') || rawDet.includes('admin')) {
        canonicalCat = 'Account Creation and Modification';
      } else if (rawCat.includes('fingerprint') || rawCat.includes('facial') || rawCat.includes('biometric') || rawAct.includes('fingerprint') || rawAct.includes('face') || rawDet.includes('fingerprint') || rawDet.includes('face')) {
        canonicalCat = 'Facial and Fingerprint Registration';
      } else if (rawCat.includes('schedule') || rawCat.includes('class') || rawCat.includes('section') || rawCat.includes('subject') || rawAct.includes('schedule') || rawAct.includes('section') || rawAct.includes('subject') || rawDet.includes('schedule') || rawDet.includes('section') || rawDet.includes('subject')) {
        canonicalCat = 'Schedule Creation and Modification';
      } else if (rawCat.includes('device') || rawAct.includes('device') || rawDet.includes('device')) {
        canonicalCat = 'Device Connection and Disconnection';
      } else if (rawCat.includes('attendance') || rawAct.includes('attendance') || rawDet.includes('attendance')) {
        canonicalCat = MANUAL_ATTENDANCE_MODULE;
      }

      const { data, error } = await supabase
        .from('activity_logs')
        .insert([{
          user_id: logData.user_id || null,
          user_label: logData.user_label || logData.user_name || 'System',
          role: logData.role || 'System',
          action: logData.action || 'Action',
          category: canonicalCat,
          details: logData.details || '',
          result: logData.result || 'Success',
          ip_address: logData.ip_address || null,
        }])
        .select();
      if (error) {
        console.warn('[Log Error]', error.message);
        return null;
      }
      return data;
    } catch (e) {
      console.warn('[Log Error]', e.message);
      return null;
    }
  },

  async getLogs(category = null, limit = 50) {
    let query = supabase
      .from('activity_logs')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(limit);

    if (category && category !== 'all') {
      if (isManualAttendanceModule(category)) {
        query = query.in('category', [MANUAL_ATTENDANCE_MODULE, LEGACY_MANUAL_ATTENDANCE_MODULE]);
      } else {
        query = query.ilike('category', `%${category}%`);
      }
    }

    const { data, error } = await query;
    if (error) throw error;
    return data || [];
  },

  // --- CAMERA / FACE BIOMETRICS ---

  async getDeviceByKey(deviceKey) {
    const key = String(deviceKey || '').trim();
    if (!key) return null;
    const { data, error } = await supabase
      .from('devices')
      .select('id, device_code, device_key, name')
      .eq('device_key', key)
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    return data || null;
  },

  invalidateFaceStudentsCache,

  async getRegisteredFaceStudents(sectionId = null) {
    const cacheKey = sectionId ? String(sectionId) : '__all__';
    const cached = faceStudentsCache.get(cacheKey);
    if (cached && Date.now() < cached.expiresAt) {
      return cached.rows;
    }

    const client = getPrivilegedSupabase();
    let query = client
      .from('students')
      .select('*, sections(id, name, grade_level)')
      .eq('is_active', true)
      .eq('face_registered', true);
    if (sectionId) {
      query = query.eq('section_id', sectionId);
    }
    const rows = excludeArchived(await this.getAllRows(query));
    faceStudentsCache.set(cacheKey, {
      rows,
      expiresAt: Date.now() + FACE_STUDENTS_CACHE_TTL_MS,
    });
    return rows;
  },

  /**
   * Upload a file buffer to a private Supabase Storage bucket (creating the private
   * bucket if needed via the service-role client) and return a short-lived signed URL.
   */
  async uploadFile(bucket, filePath, buffer, contentType) {
    const client = getPrivilegedSupabase();
    let { error } = await client.storage
      .from(bucket)
      .upload(filePath, buffer, { contentType, upsert: true });

    if (error && /bucket not found/i.test(String(error.message || ''))) {
      await client.storage.createBucket(bucket, {
        public: false,
        fileSizeLimit: 2 * 1024 * 1024,
      });
      const retry = await client.storage
        .from(bucket)
        .upload(filePath, buffer, { contentType, upsert: true });
      error = retry.error;
    }

    if (error) throw error;

    const { data: signedData, error: signedError } = await client.storage
      .from(bucket)
      .createSignedUrl(filePath, 60 * 60);
    if (signedError) throw signedError;

    const signedUrl = signedData && signedData.signedUrl ? signedData.signedUrl : null;
    if (signedUrl) {
      freshFaceUrlCache.set(`${bucket}/${filePath}`, {
        url: signedUrl,
        expiresAt: Date.now() + FRESH_FACE_URL_TTL_MS,
      });
    }
    return {
      path: filePath,
      signedUrl,
      publicUrl: signedUrl,
    };
  },

  /**
   * Resolves a fresh, non-expired Supabase Storage signed URL for a student's
   * registered face photo when the stored URL is a Supabase Storage object.
   */
  async resolveFreshFaceImageUrl(student) {
    if (!student || typeof student !== 'object') return null;
    const fallbackUrl = faceRecognitionService.extractFaceImageUrl(student);
    const ref = extractStorageObjectRef(student);
    if (!ref || !ref.bucket || !ref.path) {
      return fallbackUrl;
    }

    const cacheKey = `${ref.bucket}/${ref.path}`;
    const cached = freshFaceUrlCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now() && cached.url) {
      return cached.url;
    }

    try {
      const client = getPrivilegedSupabase();
      const { data: signedData, error: signedError } = await client.storage
        .from(ref.bucket)
        .createSignedUrl(ref.path, 60 * 60);
      if (!signedError && signedData && signedData.signedUrl) {
        freshFaceUrlCache.set(cacheKey, {
          url: signedData.signedUrl,
          expiresAt: Date.now() + FRESH_FACE_URL_TTL_MS,
        });
        return signedData.signedUrl;
      }
    } catch (_err) {}

    return fallbackUrl;
  },

  /**
   * Attaches fresh face_image_url / photo_url values onto an array of student objects.
   */
  async attachFreshFaceImageUrls(students) {
    const list = (students || []).filter((s) => s && typeof s === 'object');
    if (!list.length) return;

    const byStorageKey = new Map();
    const resolveTasks = [];
    list.forEach((student) => {
      const ref = extractStorageObjectRef(student);
      const key = ref ? `${ref.bucket}/${ref.path}` : null;
      if (key && byStorageKey.has(key)) {
        return;
      }
      const promise = this.resolveFreshFaceImageUrl(student).then((url) => ({ student, url }));
      if (key) byStorageKey.set(key, promise);
      resolveTasks.push(promise);
    });

    await Promise.all(resolveTasks);

    await Promise.all(
      list.map(async (student) => {
        const ref = extractStorageObjectRef(student);
        const key = ref ? `${ref.bucket}/${ref.path}` : null;
        let freshUrl = null;
        if (key && byStorageKey.has(key)) {
          const resolved = await byStorageKey.get(key);
          freshUrl = resolved ? resolved.url : null;
        } else {
          freshUrl = faceRecognitionService.extractFaceImageUrl(student);
        }
        if (freshUrl) {
          student.face_image_url = freshUrl;
          student.photo_url = freshUrl;
        }
      })
    );
  },

  /**
   * Matches an incoming JPEG frame against active registered students' stored
   * 128-D face descriptors in Supabase.
   */
  async matchFaceTemplate(jpegBuffer, options = {}) {
    const students = await this.getRegisteredFaceStudents(options.sectionId || null);
    const result = await faceRecognitionService.matchFrameAgainstStudents(jpegBuffer, students, options);
    if (result.matched && result.student) {
      const student = result.student;
      const section = Array.isArray(student.sections) ? student.sections[0] || {} : student.sections || {};
      const freshFaceUrl = await this.resolveFreshFaceImageUrl(student);
      return {
        matched: true,
        student_id: student.student_id,
        student_db_id: student.id,
        student_name: student.full_name,
        section_id: student.section_id,
        section_name: section.name || '',
        grade_level: section.grade_level || '',
        face_image_url: freshFaceUrl,
        confidence: result.confidence,
        distance: result.distance,
        student,
      };
    }

    return {
      matched: false,
      reason: result.reason || 'unrecognized',
      message: result.message || null,
      bestDistance: result.bestDistance ?? null,
    };
  },
};

module.exports = supabaseService;
