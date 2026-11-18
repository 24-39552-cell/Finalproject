/**
 * server/services/supabaseService.js
 * Encapsulated queries to Supabase database.
 */
const { supabase } = require('../config/supabase');

const supabaseService = {
  // --- USERS / PROFILES ---
  async getUserByUsernameOrEmail(identifier) {
    let query = supabase.from('users').select('*');
    if (identifier.includes('@')) {
      query = query.ilike('email', identifier);
    } else {
      query = query.or(`username.eq.${identifier},email.eq.${identifier}`);
    }
    const { data, error } = await query.limit(1);

    if (error) throw error;
    return data && data.length ? data[0] : null;
  },

  async getAllUsers(roleFilter) {
    let query = supabase.from('users').select('*').order('id', { ascending: false });
    if (roleFilter) {
      query = query.eq('role', roleFilter);
    }
    const { data, error } = await query;
    if (error) throw error;
    return data || [];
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

    const { data, error } = await query;
    if (error) throw error;
    return data || [];
  },

  async getStudentByExternalId(studentId) {
    const { data, error } = await supabase
      .from('students')
      .select('*, sections(id, name, grade_level)')
      .eq('student_id', studentId)
      .limit(1);

    if (error) throw error;
    return data && data.length ? data[0] : null;
  },

  async createStudent(studentData) {
    const { data, error } = await supabase
      .from('students')
      .insert([studentData])
      .select()
      .single();

    if (error) throw error;
    return data;
  },

  async updateStudent(id, studentData) {
    const { data, error } = await supabase
      .from('students')
      .update(studentData)
      .eq('id', id)
      .select()
      .single();

    if (error) throw error;
    return data;
  },

  async deleteStudent(id) {
    const { error } = await supabase
      .from('students')
      .delete()
      .eq('id', id);

    if (error) throw error;
    return true;
  },

  // --- SECTIONS & SUBJECTS ---
  async getSections() {
    const { data, error } = await supabase
      .from('sections')
      .select('*')
      .order('grade_level', { ascending: true });

    if (error) throw error;
    return data || [];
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
  async getAttendanceRecords(filters = {}) {
    let query = supabase
      .from('attendance')
      .select('*, students(id, student_id, full_name, section_id, sections(name, grade_level))')
      .order('date', { ascending: false })
      .order('time_in', { ascending: false });

    if (filters.date) {
      query = query.eq('date', filters.date);
    }
    if (filters.section_id) {
      query = query.eq('section_id', filters.section_id);
    }
    if (filters.status) {
      query = query.eq('status', filters.status);
    }
    if (filters.limit) {
      query = query.limit(filters.limit);
    }

    const { data, error } = await query;
    if (error) throw error;
    return data || [];
  },

  async checkDuplicateAttendance(studentId, dateStr, assignmentId = null) {
    let query = supabase
      .from('attendance')
      .select('id, status, time_in')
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
      const { data, error } = await supabase
        .from('activity_logs')
        .insert([{
          user_id: logData.user_id || null,
          user_name: logData.user_name || 'System',
          role: logData.role || 'System',
          action: logData.action || 'Action',
          category: logData.category || 'System',
          details: logData.details || '',
          ip_address: logData.ip_address || '127.0.0.1',
          created_at: new Date().toISOString(),
        }]);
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
      query = query.ilike('category', `%${category}%`);
    }

    const { data, error } = await query;
    if (error) throw error;
    return data || [];
  },
};

module.exports = supabaseService;
