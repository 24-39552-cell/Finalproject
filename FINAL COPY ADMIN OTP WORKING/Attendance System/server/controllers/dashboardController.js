/**
 * server/controllers/dashboardController.js
 * Summarizes statistics and metrics for Admin and Teacher dashboards.
 */
const { supabase } = require('../config/supabase');
const supabaseService = require('../services/supabaseService');
const { addDays, getPhilippineDate, getWeekday, isValidDate } = require('../utils/time');
const { excludeArchived } = require('../utils/archiveHelpers');

const dashboardController = {
  async getSummary(req, res, next) {
    try {
      const today = getPhilippineDate();
      if (req.query.date && !isValidDate(req.query.date)) {
        return res.status(400).json({ error: 'date must be a valid YYYY-MM-DD date.' });
      }
      const targetDate = req.query.date || today;
      const isFuture = targetDate > today;
      const isTeacher = req.user && req.user.role === 'Teacher';
      const assignments = isTeacher
        ? await supabaseService.getTeacherAssignments(req.user.id || req.user.user_id)
        : null;
      const sectionIds = assignments && Array.from(new Set(assignments.map((a) => String(a.section_id))));
      const assignmentIds = assignments && assignments.map((a) => String(a.id));

      let studentQuery = supabase
        .from('students')
        .select('*, sections(name, grade_level)')
        .eq('is_active', true)
        .order('full_name')
        .order('id');
      if (sectionIds) {
        if (!sectionIds.length) return res.json({
          today,
          target_date: targetDate,
          is_today: targetDate === today,
          is_future: isFuture,
          total_students: 0,
          total_teachers: 0,
          total_sections: 0,
          present_today: 0,
          late_today: 0,
          absent_today: 0,
          excused_today: 0,
          not_scanned_today: 0,
          face_registered: 0,
          fp_registered: 0,
          roll: [],
          attendance_chart: [],
          recent_attendance: [],
          recent_logs: [],
        });
        studentQuery = studentQuery.in('section_id', sectionIds);
      }

      const schoolDays = [];
      let chartDate = targetDate;
      while (schoolDays.length < 7) {
        schoolDays.push(chartDate);
        chartDate = addDays(chartDate, -1);
      }
      schoolDays.reverse();

      const attendanceQuery = isFuture
        ? null
        : supabase.from('attendance')
          .select('id, student_id, device_id, assignment_id, date, time_in, status, method, students(id, student_id, full_name, section_id, sections(name)), teacher_sections(subject_name)')
          .gte('date', schoolDays[0])
          .lte('date', targetDate)
          .order('time_in', { ascending: false })
          .order('id', { ascending: false });

      const [studentsRaw, teachersRes, sectionsRes, attendanceRows, logsRes] = await Promise.all([
        supabaseService.getAllRows(studentQuery),
        supabase.from('users').select('*').eq('role', 'Teacher').eq('is_active', true),
        supabase.from('sections').select('*'),
        attendanceQuery ? supabaseService.getAllRows(attendanceQuery) : Promise.resolve([]),
        supabase.from('activity_logs').select('*')
          .order('created_at', { ascending: false })
          .limit(30),
      ]);

      for (const result of [teachersRes, sectionsRes, logsRes]) {
        if (result.error) throw result.error;
      }

      const students = excludeArchived(studentsRaw);
      const nonArchivedTeachers = excludeArchived(teachersRes.data);
      const nonArchivedSections = excludeArchived(sectionsRes.data);
      const attendance = await supabaseService.attachAttendanceDeviceDetails(attendanceRows);
      const activeSections = sectionIds
        ? nonArchivedSections.filter((section) => sectionIds.indexOf(String(section.id)) >= 0)
        : nonArchivedSections;
      const scopedAttendance = attendance.filter((record) =>
        !assignmentIds || assignmentIds.indexOf(String(record.assignment_id)) >= 0
      );
      const todayRecords = scopedAttendance.filter((record) => record.date === targetDate);
      const counts = { Present: 0, Late: 0, Absent: 0, Excused: 0 };
      const statusByStudent = new Map();
      todayRecords.forEach((record) => {
        if (Object.prototype.hasOwnProperty.call(counts, record.status)) counts[record.status]++;
        statusByStudent.set(
          isTeacher ? `${record.assignment_id}|${record.student_id}` : String(record.student_id),
          record.status
        );
      });

      const roll = isTeacher
        ? assignments.reduce((items, assignment) => {
          students.filter((student) => String(student.section_id) === String(assignment.section_id))
            .forEach((student) => items.push({
              id: student.id,
              full_name: student.full_name,
              section_name: student.sections ? student.sections.name : '',
              subject_name: assignment.subject_name || '',
              status: statusByStudent.get(`${assignment.id}|${student.id}`) || null,
            }));
          return items;
        }, [])
        : students.map((student) => ({
          id: student.id,
          full_name: student.full_name,
          section_name: student.sections ? student.sections.name : '',
          status: statusByStudent.get(String(student.id)) || null,
        }));

      const dailyByDate = {};
      scopedAttendance.forEach((record) => {
        const d = record.date;
        if (!dailyByDate[d]) {
          dailyByDate[d] = {
            present: new Set(),
            late: new Set(),
            absent: new Set(),
            excused: new Set(),
            attended: new Set(),
          };
        }
        const sid = String(record.student_id);
        if (record.status === 'Present') {
          dailyByDate[d].present.add(sid);
          dailyByDate[d].attended.add(sid);
        } else if (record.status === 'Late') {
          dailyByDate[d].late.add(sid);
          dailyByDate[d].attended.add(sid);
        } else if (record.status === 'Absent') {
          dailyByDate[d].absent.add(sid);
        } else if (record.status === 'Excused') {
          dailyByDate[d].excused.add(sid);
        }
      });
      const attendanceChart = schoolDays.map((date) => {
        const bucket = dailyByDate[date];
        const count = bucket ? bucket.attended.size : 0;
        const presentCount = bucket ? bucket.present.size : 0;
        const lateCount = bucket ? bucket.late.size : 0;
        const absentCount = bucket ? bucket.absent.size : 0;
        const excusedCount = bucket ? bucket.excused.size : 0;
        return {
          date,
          label: date.slice(5),
          rate: students.length ? Math.round((count / students.length) * 100) : 0,
          present: presentCount,
          late: lateCount,
          absent: absentCount,
          excused: excusedCount,
          absent_excused: absentCount + excusedCount,
          total: students.length,
          has_data: count > 0 || absentCount > 0 || excusedCount > 0,
          is_example: false,
        };
      });

      const recentAttendance = todayRecords.slice(0, 8).map((record) => ({
        time_in: record.time_in,
        status: record.status,
        method: record.method,
        device_code: (record.devices && record.devices.device_code) ||
          (record.method === 'Manual' ? 'Manual Entry' : record.method === 'Fingerprint' ? 'IoT Sensor' : 'IoT Device'),
        student_name: record.students ? record.students.full_name : 'Student',
        subject_name: (record.teacher_sections && record.teacher_sections.subject_name) || '',
      }));
      const recentLogs = isTeacher
        ? (logsRes.data || []).filter((log) => String(log.user_id) === String(req.user.id || req.user.user_id))
        : (logsRes.data || []);

      return res.json({
        today,
        target_date: targetDate,
        is_today: targetDate === today,
        is_future: isFuture,
        total_students: students.length,
        total_teachers: nonArchivedTeachers.length,
        total_sections: activeSections.length,
        attendance_rate: students.length
          ? Math.round(((counts.Present + counts.Late) / students.length) * 100)
          : 0,
        today_breakdown: {
          present: counts.Present,
          late: counts.Late,
          absent: counts.Absent,
          excused: counts.Excused,
          total_marked: todayRecords.length,
        },
        present_today: counts.Present,
        late_today: counts.Late,
        absent_today: counts.Absent,
        excused_today: counts.Excused,
        not_scanned_today: Math.max(0, students.length - todayRecords.length),
        face_registered: students.filter((student) => student.face_registered).length,
        fp_registered: students.filter((student) => student.fingerprint_registered).length,
        roll,
        attendance_chart: attendanceChart,
        recent_attendance: recentAttendance,
        recent_logs: recentLogs,
        sections: activeSections,
      });
    } catch (err) {
      next(err);
    }
  },
};

module.exports = dashboardController;
