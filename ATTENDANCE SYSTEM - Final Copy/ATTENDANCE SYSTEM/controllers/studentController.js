/**
 * server/controllers/studentController.js
 * Student management controller (including gender and biometric statuses).
 */
const { supabase } = require('../backend/config/supabase');
const supabaseService = require('../backend/services/supabaseService');
const { toTitleCase } = require('../backend/utils/text');
const { extractFaceImageUrl } = require('../backend/services/faceRecognitionService');
const { getArchivedByLabel, isArchivedRow } = require('../backend/utils/archiveHelpers');

function normalizeStudent(student) {
  const section = student && student.sections;
  const rawGender = String(student.gender || student.sex || '').trim().toLowerCase();
  const gender = rawGender === 'm' || rawGender === 'male'
    ? 'Male'
    : rawGender === 'f' || rawGender === 'female'
      ? 'Female'
      : null;
  const faceImageUrl = extractFaceImageUrl(student);
  return {
    ...student,
    face_template_id: student && student.face_registered ? 'registered' : null,
    face_image_url: faceImageUrl,
    photo_url: faceImageUrl,
    gender,
    section_name: section ? section.name : '',
    grade_level: section ? (section.grade_level || '') : '',
  };
}

function normalizeGender(value) {
  const rawGender = String(value == null ? '' : value).trim().toLowerCase();
  if (!rawGender) return null;
  if (rawGender === 'm' || rawGender === 'male') return 'Male';
  if (rawGender === 'f' || rawGender === 'female') return 'Female';
  return undefined;
}

async function getTeacherAssignments(req) {
  if (!req.user || req.user.role !== 'Teacher') return null;
  return supabaseService.getTeacherAssignments(req.user.id || req.user.user_id);
}

function isInTeacherScope(student, assignments) {
  return assignments.some((assignment) =>
    String(assignment.section_id) === String(student.section_id)
  );
}

const studentController = {
  async list(req, res, next) {
    try {
      const { section_id, search, gender, q, status } = req.query;
      const assignments = await getTeacherAssignments(req);
      const teacherSectionIds = assignments && assignments.map((a) => String(a.section_id));
      if (assignments && section_id &&
        teacherSectionIds.indexOf(String(section_id)) === -1) {
        return res.status(403).json({ error: 'You do not have access to this section.' });
      }
      let students = await supabaseService.getStudents({
        section_id: section_id ? parseInt(section_id, 10) : undefined,
        search: search || q,
        is_active: status === 'Active' ? true : status === 'Inactive' ? false : undefined,
      });

      if (assignments) {
        students = students.filter((student) => isInTeacherScope(student, assignments));
      }

      if (gender && gender !== 'all') {
        students = students.filter(
          (s) => String(s.gender || s.sex || '').toLowerCase() === gender.toLowerCase()
        );
      }

      if (req.query.grade_level) {
        students = students.filter((student) =>
          String(student.sections && student.sections.grade_level || '').toLowerCase() ===
          String(req.query.grade_level).toLowerCase()
        );
      }

      await supabaseService.attachFreshFaceImageUrls(students);
      return res.json(students.map(normalizeStudent));
    } catch (err) {
      next(err);
    }
  },

  async getById(req, res, next) {
    try {
      const id = req.params.id || req.query.id;
      const { data, error } = await supabase
        .from('students')
        .select('*, sections(id, name, grade_level)')
        .eq('id', id)
        .maybeSingle();

      if (error) throw error;
      if (!data || isArchivedRow(data)) return res.status(404).json({ error: 'Student not found.' });
      const assignments = await getTeacherAssignments(req);
      if (assignments && !isInTeacherScope(data, assignments)) {
        return res.status(403).json({ error: 'You do not have access to this student.' });
      }
      await supabaseService.attachFreshFaceImageUrls([data]);
      return res.json(normalizeStudent(data));
    } catch (err) {
      next(err);
    }
  },

  async create(req, res, next) {
    try {
      const { student_id, full_name, gender, section_id, school_year, is_active } = req.body;
      const assignments = await getTeacherAssignments(req);
      if (assignments && !assignments.some((assignment) =>
        String(assignment.section_id) === String(section_id)
      )) {
        return res.status(403).json({ error: 'You can only add students to an assigned section.' });
      }

      // Validate Student ID
      const sid = String(student_id || '').trim();
      if (!sid) {
        return res.status(400).json({ error: 'Student ID is required. Please enter a Student ID.' });
      }
      if (!sid.startsWith('2026-')) {
        return res.status(400).json({ error: 'Student ID must start with 2026-.' });
      }
      if (!/^2026-[A-Za-z0-9]{4}$/.test(sid)) {
        return res.status(400).json({ error: 'Invalid Student ID. Student IDs must follow the format 2026-XXXX.' });
      }
      // Validate Student Name
      let studentName = toTitleCase(full_name);
      if (!studentName) {
        return res.status(400).json({ error: 'Student name is required.' });
      }
      if (/\d/.test(studentName)) {
        return res.status(400).json({ error: 'Student name must not contain numbers.' });
      }
      if (!/^[A-Za-z\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u00FF\u0100-\u024F\s'\-]+$/.test(studentName)) {
        return res.status(400).json({ error: 'Please enter a valid student name. Only letters, spaces, hyphens, and apostrophes are allowed.' });
      }
      // Fake name detection
      const keyboardPatterns = ['asdf', 'asdfg', 'asdfgh', 'qwerty', 'qwert', 'zxcv', 'zxcvb', 'wasd', 'asd', 'dsd', 'fgh', 'jkl', 'hjkl', 'sdfg', 'dfgh', 'cvbn', 'vbnm'];
      const placeholders = ['test', 'testing', 'abc', 'abcd', 'abcde', 'abcdef', 'xyz', 'hello', 'world', 'sample', 'name', 'student', 'admin', 'user', 'foo', 'bar', 'baz', 'password', 'null', 'undefined', 'none', 'blank', 'empty', 'unknown', 'anonymous', 'fake', 'dummy', 'placeholder', 'lorem', 'ipsum', 'example', 'default'];
      const nameParticles = ['de', 'del', 'dela', 'di', 'da', 'la', 'le', 'el', 'van', 'von', 'dos', 'das', 'ng', 'ii', 'iii', 'iv', 'jr', 'sr'];
      const nameWords = studentName.toLowerCase().split(' ');
      for (const nw of nameWords) {
        const w = nw.replace(/['\-]/g, '');
        if (nameParticles.includes(w)) continue;
        if (keyboardPatterns.includes(w)) {
          return res.status(400).json({ error: "Please enter a valid student's full name. Fake, random, or meaningless names are not allowed." });
        }
        if (/(.)\1{2,}/i.test(w)) {
          return res.status(400).json({ error: "Please enter a valid student's full name. Fake, random, or meaningless names are not allowed." });
        }
        if (w.length >= 4 && !/[aeiouàáâãäåèéêëìíîïòóôõöùúûüýÿ]/i.test(w)) {
          return res.status(400).json({ error: "Please enter a valid student's full name. Fake, random, or meaningless names are not allowed." });
        }
        if (w.length >= 6) {
          const pair = w.substring(0, 2);
          let rep = '';
          while (rep.length < w.length) rep += pair;
          if (rep.substring(0, w.length) === w) {
            return res.status(400).json({ error: "Please enter a valid student's full name. Fake, random, or meaningless names are not allowed." });
          }
        }
        if (w.length > 20) {
          return res.status(400).json({ error: "Please enter a valid student's full name. Fake, random, or meaningless names are not allowed." });
        }
        if (w.length >= 8) {
          const vc = (w.match(/[aeiouàáâãäåèéêëìíîïòóôõöùúûüýÿ]/gi) || []).length;
          if (vc / w.length < 0.15) {
            return res.status(400).json({ error: "Please enter a valid student's full name. Fake, random, or meaningless names are not allowed." });
          }
        }
      }
      if (nameWords.every(w => placeholders.includes(w.replace(/['\-]/g, '')))) {
        return res.status(400).json({ error: "Please enter a valid student's full name. Fake, random, or meaningless names are not allowed." });
      }
      // Format to Title Case
      studentName = studentName.toLowerCase().split(' ').map(word => {
        if (word.includes('-')) return word.split('-').map(p => p ? p.charAt(0).toUpperCase() + p.slice(1) : p).join('-');
        if (word.includes("'")) return word.split("'").map(p => p ? p.charAt(0).toUpperCase() + p.slice(1) : p).join("'");
        return word ? word.charAt(0).toUpperCase() + word.slice(1) : word;
      }).join(' ');

      // Check if student ID already exists (including archived/inactive)
      const existing = await supabaseService.getStudentByExternalId(sid);
      if (existing) {
        return res.status(409).json({ error: 'This Student ID already exists. Please use a unique Student ID.' });
      }

      const payload = {
        student_id: String(student_id).trim(),
        full_name: studentName,
        gender: gender || null,
        section_id: section_id ? parseInt(section_id, 10) : null,
        school_year: school_year || '2026-2027',
        is_active: is_active !== undefined ? Boolean(is_active) : true,
      };

      const newStudent = await supabaseService.createStudent(payload);

      await supabaseService.createLog({
        user_id: req.user ? req.user.id : null,
        user_name: req.user ? req.user.full_name : 'Staff',
        role: req.user ? req.user.role : 'Staff',
        action: 'Add Student',
        category: 'Students',
        details: `Registered student ${newStudent.full_name} (${newStudent.student_id}).`,
        ip_address: req.ip,
      });

      return res.status(201).json({ ok: true, data: newStudent });
    } catch (err) {
      next(err);
    }
  },

  async update(req, res, next) {
    try {
      const id = req.params.id || req.query.id || req.body.id;
      if (!id) {
        return res.status(400).json({ error: 'Student ID is required.' });
      }
      if (req.body.face_registered !== undefined ||
        req.body.fingerprint_registered !== undefined ||
        req.body.fingerprint_id !== undefined ||
        req.body.fingerprint_template_id !== undefined) {
        return res.status(409).json({
          error: 'Biometric status can only be updated through the authorized enrollment flow.',
        });
      }
      const assignments = await getTeacherAssignments(req);
      const existingStudent = assignments
        ? await supabaseService.getStudentById(id)
        : null;
      if (assignments && (!existingStudent || !isInTeacherScope(existingStudent, assignments))) {
        return res.status(403).json({ error: 'You do not have access to this student.' });
      }

      // ---- register_face action (must come from verified real ESP32-CAM frames) ----
      if (req.query.action === 'register_face') {
        const student = existingStudent || await supabaseService.getStudentById(id);
        if (!student) {
          return res.status(404).json({ error: 'Student not found.' });
        }
        const cameraController = require('./cameraController');
        if (!cameraController.hasVerifiedRegistrationFrames(id)) {
          return res.status(409).json({
            error: 'Real ESP32-CAM sensor frames are required to register facial biometrics.',
          });
        }
        const updated = await supabaseService.updateStudent(id, { face_registered: true });
        await supabaseService.createLog({
        user_id: req.user ? req.user.id : null,
        user_name: req.user ? req.user.full_name : 'Staff',
        role: req.user ? req.user.role : 'Staff',
        action: 'FACE_REGISTERED',
        category: 'Facial and Fingerprint Registration',
        details: `Updated a student's registered face data: ${student.full_name} (${student.student_id}).`,
        ip_address: req.ip,
      });
        return res.json({ ok: true, data: updated });
      }

      if (req.query.action === 'toggle_status' || req.body.action === 'toggle_status') {
        const student = existingStudent || await supabaseService.getStudentById(id);
        if (!student) {
          return res.status(404).json({ error: 'Student not found.' });
        }
        const nextStatus = !student.is_active;
        const updated = await supabaseService.updateStudent(id, { is_active: nextStatus });
        const actionLabel = nextStatus ? 'STUDENT_ACTIVATED' : 'STUDENT_DEACTIVATED';
        await supabaseService.createLog({
          user_id: req.user ? req.user.id : null,
          user_name: req.user ? req.user.full_name : 'Staff',
          role: req.user ? req.user.role : 'Staff',
          action: actionLabel,
          category: 'Student Registration and Modification',
          details: `${nextStatus ? 'Activated a student account: ' : 'Deactivated a student account: '}${student.full_name} (${student.student_id}).`,
          ip_address: req.ip,
        });
        return res.json({ ok: true, is_active: nextStatus, data: updated });
      }

      const { student_id, full_name, gender, section_id, school_year, is_active } = req.body;
      const updateData = {};

      if (student_id !== undefined) updateData.student_id = String(student_id).trim();
      if (full_name !== undefined) updateData.full_name = toTitleCase(full_name);
      if (gender !== undefined) {
        const normalizedGender = normalizeGender(gender);
        if (normalizedGender === undefined) {
          return res.status(400).json({ error: 'Gender must be Male or Female.' });
        }
        updateData.gender = normalizedGender;
      }
      if (section_id !== undefined) updateData.section_id = section_id ? parseInt(section_id, 10) : null;
      if (school_year !== undefined) updateData.school_year = school_year;
      if (is_active !== undefined) updateData.is_active = Boolean(is_active);
      if (req.body.face_registered !== undefined) updateData.face_registered = Boolean(req.body.face_registered);

      if (assignments && section_id !== undefined &&
        !assignments.some((assignment) => String(assignment.section_id) === String(updateData.section_id))) {
        return res.status(403).json({ error: 'You can only move students to an assigned section.' });
      }

      const updated = await supabaseService.updateStudent(id, updateData);

      await supabaseService.createLog({
        user_id: req.user ? req.user.id : null,
        user_name: req.user ? req.user.full_name : 'Staff',
        role: req.user ? req.user.role : 'Staff',
        action: 'Update Student',
        category: 'Student Registration and Modification',
        details: `Edited student information: ${updated.full_name}.`,
        ip_address: req.ip,
      });

      return res.json({ ok: true, data: updated });
    } catch (err) {
      next(err);
    }
  },

  async delete(req, res, next) {
    try {
      const id = req.params.id || req.query.id;
      if (!id) {
        return res.status(400).json({ error: 'Student ID is required.' });
      }

      let student = null;
      try {
        student = await supabaseService.getStudentById(id);
      } catch (e) { }

      await supabaseService.deleteStudent(id, getArchivedByLabel(req));

      const studentLabel = student ? `${student.full_name} (${student.student_id})` : `#${id}`;

      await supabaseService.createLog({
        user_id: req.user ? req.user.id : null,
        user_name: req.user ? req.user.full_name : 'Staff',
        role: req.user ? req.user.role : 'Staff',
        action: 'ARCHIVE_STUDENT',
        category: 'Student Registration and Modification',
        details: `Moved student record to Archive: ${studentLabel}.`,
        ip_address: req.ip,
      });

      return res.json({ ok: true, archived: true, message: 'Student moved to Archive.' });
    } catch (err) {
      next(err);
    }
  },

  /**
   * Update a facial template. Fingerprints must be enrolled on their sensor.
   */
  async updateBiometrics(req, res, next) {
    try {
      if (!req.user) {
        return res.status(401).json({ error: 'Unauthorized: Authentication required.' });
      }
      if (req.user.role !== 'Teacher') {
        return res.status(403).json({ error: 'Only Teachers can update student biometrics.' });
      }

      const id = req.params.id || req.query.id;
      const { type, template } = req.body;

      if (!id || !type) {
        return res.status(400).json({ error: 'Student ID and biometric type are required.' });
      }
      if (type === 'fingerprint') {
        return res.status(409).json({
          error: 'Fingerprint enrollment must use the connected sensor so its device slot is registered.',
        });
      }
      if (type !== 'face') {
        return res.status(400).json({ error: 'Biometric type must be face or fingerprint.' });
      }
      const assignments = await getTeacherAssignments(req);
      if (assignments) {
        const student = await supabaseService.getStudentById(id);
        if (!student || !isInTeacherScope(student, assignments)) {
          return res.status(403).json({ error: 'You do not have access to this student.' });
        }
      }

      const updatePayload = {};
      if (type === 'face') {
        updatePayload.face_registered = true;
        updatePayload.face_template_id = template || null;
      }

      const updated = await supabaseService.updateStudent(id, updatePayload);

      await supabaseService.attachFreshFaceImageUrls([updated]);
      return res.json({ ok: true, data: normalizeStudent(updated), message: `${type} biometrics registered.` });
    } catch (err) {
      next(err);
    }
  },
};

module.exports = studentController;
