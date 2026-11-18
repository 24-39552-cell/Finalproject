/**
 * server/controllers/studentController.js
 * Student management controller (including gender and biometric statuses).
 */
const { supabase } = require('../config/supabase');
const supabaseService = require('../services/supabaseService');

const studentController = {
  async list(req, res, next) {
    try {
      const { section_id, search, gender } = req.query;
      let students = await supabaseService.getStudents({
        section_id: section_id ? parseInt(section_id, 10) : undefined,
        search,
      });

      // Ensure gender property is always defined on student objects
      students = (students || []).map((s) => ({
        ...s,
        gender: s.gender || null,
      }));

      if (gender && gender !== 'all') {
        students = students.filter(
          (s) => (s.gender || '').toLowerCase() === gender.toLowerCase()
        );
      }

      return res.json(students);
    } catch (err) {
      next(err);
    }
  },

  async getById(req, res, next) {
    try {
      const id = req.params.id;
      const { data, error } = await supabase
        .from('students')
        .select('*, sections(id, name, grade_level)')
        .eq('id', id)
        .single();

      if (error) throw error;
      return res.json(data);
    } catch (err) {
      next(err);
    }
  },

  async create(req, res, next) {
    try {
      const { student_id, full_name, gender, section_id, school_year, is_active } = req.body;

      if (!student_id || !full_name) {
        return res.status(400).json({ error: 'Student ID and Full Name are required.' });
      }

      // Check if student ID already exists
      const existing = await supabaseService.getStudentByExternalId(student_id);
      if (existing) {
        return res.status(409).json({ error: `Student with ID "${student_id}" already exists.` });
      }

      const payload = {
        student_id: String(student_id).trim(),
        full_name: String(full_name).trim(),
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
      const id = req.params.id || req.body.id;
      if (!id) {
        return res.status(400).json({ error: 'Student ID is required.' });
      }

      const { student_id, full_name, gender, section_id, school_year, is_active } = req.body;
      const updateData = {};

      if (student_id !== undefined) updateData.student_id = String(student_id).trim();
      if (full_name !== undefined) updateData.full_name = String(full_name).trim();
      if (gender !== undefined) updateData.gender = gender;
      if (section_id !== undefined) updateData.section_id = section_id ? parseInt(section_id, 10) : null;
      if (school_year !== undefined) updateData.school_year = school_year;
      if (is_active !== undefined) updateData.is_active = Boolean(is_active);

      const updated = await supabaseService.updateStudent(id, updateData);

      await supabaseService.createLog({
        user_id: req.user ? req.user.id : null,
        user_name: req.user ? req.user.full_name : 'Staff',
        role: req.user ? req.user.role : 'Staff',
        action: 'Update Student',
        category: 'Students',
        details: `Updated details for student #${id} (${updated.full_name}).`,
        ip_address: req.ip,
      });

      return res.json({ ok: true, data: updated });
    } catch (err) {
      next(err);
    }
  },

  async delete(req, res, next) {
    try {
      const id = req.params.id;
      if (!id) {
        return res.status(400).json({ error: 'Student ID is required.' });
      }

      await supabaseService.deleteStudent(id);

      await supabaseService.createLog({
        user_id: req.user ? req.user.id : null,
        user_name: req.user ? req.user.full_name : 'Staff',
        role: req.user ? req.user.role : 'Staff',
        action: 'Delete Student',
        category: 'Students',
        details: `Deleted student record #${id}.`,
        ip_address: req.ip,
      });

      return res.json({ ok: true, message: 'Student deleted successfully.' });
    } catch (err) {
      next(err);
    }
  },

  /**
   * Update Biometric template (Face or Fingerprint)
   */
  async updateBiometrics(req, res, next) {
    try {
      const id = req.params.id;
      const { type, template } = req.body;

      if (!id || !type) {
        return res.status(400).json({ error: 'Student ID and biometric type are required.' });
      }

      const updatePayload = {};
      if (type === 'face') {
        updatePayload.face_registered = true;
        updatePayload.face_template = template || null;
      } else if (type === 'fingerprint') {
        updatePayload.fingerprint_registered = true;
        updatePayload.fingerprint_template = template || null;
      }

      const updated = await supabaseService.updateStudent(id, updatePayload);

      return res.json({ ok: true, data: updated, message: `${type} biometrics registered.` });
    } catch (err) {
      next(err);
    }
  },
};

module.exports = studentController;
