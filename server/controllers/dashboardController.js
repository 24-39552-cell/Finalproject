/**
 * server/controllers/dashboardController.js
 * Summarizes statistics and metrics for Admin and Teacher dashboards.
 */
const { supabase } = require('../config/supabase');
const supabaseService = require('../services/supabaseService');

const dashboardController = {
  async getSummary(req, res, next) {
    try {
      const today = new Date().toISOString().slice(0, 10);
      const targetDate = (req.query.date && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)) ? req.query.date : today;
      const isTeacher = req.user && req.user.role === 'Teacher';
      const teacherId = isTeacher ? req.user.id : null;
      const isFuture = targetDate > today;

      // 1. Fetch total counts
      const [studentsRes, teachersRes, sectionsRes, attRes] = await Promise.all([
        supabase.from('students').select('id, section_id, is_active', { count: 'exact' }),
        supabase.from('users').select('id, is_active', { count: 'exact' }).eq('role', 'Teacher'),
        supabase.from('sections').select('id, name, grade_level'),
        isFuture ? Promise.resolve({ data: [] }) : supabase.from('attendance').select('id, student_id, status, section_id, time_in, method').eq('date', targetDate),
      ]);

      const totalStudents = studentsRes.count || (studentsRes.data ? studentsRes.data.length : 0);
      const totalTeachers = teachersRes.count || (teachersRes.data ? teachersRes.data.length : 0);
      const sections = sectionsRes.data || [];
      const attendanceRecords = attRes.data || [];

      // Calculate attendance status breakdown
      let presentCount = 0;
      let lateCount = 0;
      let absentCount = 0;

      attendanceRecords.forEach((rec) => {
        if (rec.status === 'Present') presentCount++;
        else if (rec.status === 'Late') lateCount++;
        else if (rec.status === 'Absent') absentCount++;
      });

      const totalMarked = presentCount + lateCount + absentCount;
      const attendanceRate = totalStudents > 0
        ? Math.round(((presentCount + lateCount) / totalStudents) * 100)
        : 0;

      // Recent activity
      const recentLogs = await supabaseService.getLogs(null, 10);

      return res.json({
        today,
        target_date: targetDate,
        is_today: (targetDate === today),
        is_future: isFuture,
        total_students: totalStudents,
        total_teachers: totalTeachers,
        total_sections: sections.length,
        attendance_rate: attendanceRate,
        today_breakdown: {
          present: presentCount,
          late: lateCount,
          absent: absentCount,
          total_marked: totalMarked,
        },
        sections: sections,
        recent_logs: recentLogs,
      });
    } catch (err) {
      next(err);
    }
  },
};

module.exports = dashboardController;
