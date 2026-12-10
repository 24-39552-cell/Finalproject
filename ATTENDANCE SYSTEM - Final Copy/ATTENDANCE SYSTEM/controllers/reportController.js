/**
 * server/controllers/reportController.js
 * Generates aggregated attendance reports and CSV/Excel exports.
 */
const { supabase } = require('../backend/config/supabase');
const supabaseService = require('../backend/services/supabaseService');
const { addDays, daysInMonth, getPhilippineDate, isValidDate } = require('../backend/utils/time');
const { buildAttendanceReportDescription } = require('../backend/utils/attendanceReportLog');
const { excludeArchived } = require('../backend/utils/archiveHelpers');

async function logReportAction(req, action) {
  await supabaseService.createLog({
    user_id: req.user.id || req.user.user_id,
    user_name: req.user.full_name || req.user.email || 'Authenticated User',
    role: req.user.role,
    action,
    category: 'Attendance Report Generation',
    details: buildAttendanceReportDescription(action),
    ip_address: req.ip,
  });
}

function sanitizeCsv(val) {
  if (val == null) return '';
  let str = String(val).replace(/"/g, '""');
  if (/^[=\+\-@\t\r]/.test(str)) {
    str = "'" + str;
  }
  return str;
}

function getDateRange(query) {
  const reportType = query.type || 'Daily';
  const reportDate = query.date || query.date_to || query.date_from || getPhilippineDate();
  if (!isValidDate(reportDate) ||
      (query.date_from && !isValidDate(query.date_from)) ||
      (query.date_to && !isValidDate(query.date_to))) {
    const error = new Error('Report dates must be valid YYYY-MM-DD dates.');
    error.status = 400;
    throw error;
  }

  let startDate = query.date_from || reportDate;
  let endDate = query.date_to || reportDate;
  if (!query.date_from && !query.date_to && reportType === 'Weekly') {
    startDate = addDays(reportDate, -6);
  } else if (!query.date_from && !query.date_to && reportType === 'Monthly') {
    startDate = `${reportDate.slice(0, 7)}-01`;
    const [year, month] = reportDate.split('-').map(Number);
    endDate = `${reportDate.slice(0, 7)}-${String(daysInMonth(year, month)).padStart(2, '0')}`;
  }
  if (startDate > endDate) {
    const error = new Error('date_from must not be later than date_to.');
    error.status = 400;
    throw error;
  }
  return { reportType, startDate, endDate };
}

const reportController = {
  sanitizeCsv,
  getDateRange,
  async generate(req, res, next) {
    try {
      const { section_id, format, student_id, assignment_id, subject_name } = req.query;
      const { reportType, startDate, endDate } = getDateRange(req.query);

      const isTeacher = req.user && req.user.role === 'Teacher';
      const assignments = isTeacher
        ? await supabaseService.getTeacherAssignments(req.user.id || req.user.user_id)
        : null;
      if (assignments && section_id &&
          !assignments.some((assignment) => String(assignment.section_id) === String(section_id))) {
        return res.status(403).json({ error: 'You do not have access to this section.' });
      }
      if (assignments && assignment_id &&
          !assignments.some((assignment) => String(assignment.id) === String(assignment_id))) {
        return res.status(403).json({ error: 'You do not have access to this assignment.' });
      }

      let studentQuery = supabase
        .from('students')
        .select('*, sections(name, grade_level)')
        .eq('is_active', true)
        .order('full_name')
        .order('id');
      if (section_id) studentQuery = studentQuery.eq('section_id', section_id);
      if (student_id) studentQuery = studentQuery.eq('id', student_id);
      if (assignments) {
        const sectionIds = Array.from(new Set(assignments.map((assignment) => assignment.section_id)));
        studentQuery = sectionIds.length
          ? studentQuery.in('section_id', sectionIds)
          : null;
      }

      let attendanceQuery = supabase
        .from('attendance')
        .select('student_id, status, assignment_id, date')
        .gte('date', startDate)
        .lte('date', endDate)
        .order('date')
        .order('student_id')
        .order('id');
      if (assignment_id) attendanceQuery = attendanceQuery.eq('assignment_id', assignment_id);

      let subjectAssignmentIds = null;
      if (subject_name && !assignment_id) {
        let subjectAssignQuery = supabase
          .from('teacher_sections')
          .select('id')
          .eq('is_active', true)
          .ilike('subject_name', String(subject_name).trim());
        if (section_id) subjectAssignQuery = subjectAssignQuery.eq('section_id', section_id);
        const { data: subjectAssignRows, error: subjectAssignErr } = await subjectAssignQuery;
        if (subjectAssignErr) throw subjectAssignErr;
        subjectAssignmentIds = (subjectAssignRows || []).map((row) => String(row.id));
      }

      const [studentsRaw, attendanceRecords] = await Promise.all([
        studentQuery ? supabaseService.getAllRows(studentQuery) : Promise.resolve([]),
        supabaseService.getAllRows(attendanceQuery),
      ]);
      const students = excludeArchived(studentsRaw);
      const assignmentIds = assignments && assignments.map((assignment) => String(assignment.id));
      const records = attendanceRecords.filter((record) => {
        if (assignmentIds && assignmentIds.indexOf(String(record.assignment_id)) < 0) return false;
        if (subjectAssignmentIds !== null && subjectAssignmentIds.indexOf(String(record.assignment_id)) < 0) return false;
        return true;
      });
      const studentMap = {};
      students.forEach((student) => {
        studentMap[String(student.id)] = {
          student_id: student.student_id,
          full_name: student.full_name,
          section_name: student.sections ? student.sections.name : 'Unassigned',
          grade_level: student.sections ? student.sections.grade_level : '',
          present: 0,
          late: 0,
          absent: 0,
          excused: 0,
        };
      });
      records.forEach((record) => {
        const student = studentMap[String(record.student_id)];
        if (!student) return;
        if (record.status === 'Present') student.present++;
        else if (record.status === 'Late') student.late++;
        else if (record.status === 'Absent') student.absent++;
        else if (record.status === 'Excused') student.excused++;
      });

      const rows = Object.values(studentMap).map((s) => {
        const total = s.present + s.late + s.absent + s.excused;
        const rate = total > 0 ? Math.round(((s.present + s.late) / total) * 100) + '%' : '0%';
        return { ...s, rate };
      });

      const isExportRequest = req.query.export === 'excel' || req.query.export === '1' || format === 'csv';
      const logAction = isExportRequest
        ? (req.query.activity === 'exported' ? 'Exported Excel' : '')
        : (req.query.activity === 'generated' ? 'Generated Report' : '');

      // If user requested CSV/Excel export
      if (format === 'csv' || req.query.export === '1' || req.query.export === 'excel') {
        let csv = '\uFEFF';
        if (isTeacher) {
          const selectedAssignment = assignment_id
            ? (assignments || []).find((a) => String(a.id) === String(assignment_id))
            : null;
          const relevantAssignments = selectedAssignment
            ? [selectedAssignment]
            : (section_id
              ? (assignments || []).filter((a) => String(a.section_id) === String(section_id))
              : (assignments || []));
          const subjectNames = Array.from(new Set(
            relevantAssignments.map((a) => String(a.subject_name || '').trim()).filter(Boolean)
          ));
          const sectionNames = Array.from(new Set(
            relevantAssignments.map((a) => String((a.sections && a.sections.name) || '').trim()).filter(Boolean)
          ));
          const subjectLabel = subjectNames.length ? subjectNames.join(', ') : 'All Assigned Subjects';
          const sectionLabel = sectionNames.length ? sectionNames.join(', ') : 'All Assigned Sections';
          csv += `"Subject Name","${sanitizeCsv(subjectLabel)}"\n`;
          csv += `"Section Name","${sanitizeCsv(sectionLabel)}"\n\n`;
        } else {
          let sectionRow = null;
          if (section_id) {
            const { data: secData } = await supabase
              .from('sections')
              .select('id, name, grade_level, subject_name')
              .eq('id', section_id)
              .maybeSingle();
            sectionRow = secData || null;
          }
          const secName = sectionRow ? String(sectionRow.name || '').trim() : '';
          const gradeLevel = sectionRow ? String(sectionRow.grade_level || '').trim() : '';
          const cleanSubject = String(subject_name || '').trim();
          const baseSectionLabel = secName
            ? (secName + (gradeLevel ? ` (${gradeLevel})` : ''))
            : 'All Classes';
          const classLabel = cleanSubject && secName
            ? `${baseSectionLabel} - ${cleanSubject}`
            : (cleanSubject || baseSectionLabel);

          csv += `"Class","${sanitizeCsv(classLabel)}"\n`;
          csv += `"Section Name","${sanitizeCsv(secName || 'All Sections')}"\n`;
          csv += `"Grade Level","${sanitizeCsv(gradeLevel || 'All Grade Levels')}"\n`;
          csv += `"Subject Name","${sanitizeCsv(cleanSubject || 'All Subjects')}"\n\n`;
        }
        csv += '"Student ID","Full Name","Section","Present","Late","Absent","Excused","Attendance Rate"\n';
        rows.forEach((r) => {
          csv += `"${sanitizeCsv(r.student_id)}","${sanitizeCsv(r.full_name)}","${sanitizeCsv(r.section_name)}",${r.present},${r.late},${r.absent},${r.excused},"${sanitizeCsv(r.rate)}"\n`;
        });

        if (logAction) {
          await logReportAction(req, logAction);
        }
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="attendance_report_${startDate}_to_${endDate}.csv"`);
        return res.send(csv);
      }

      if (logAction) {
        await logReportAction(req, logAction);
      }
      return res.json({
        type: reportType,
        date_from: startDate,
        date_to: endDate,
        total_records: records ? records.length : 0,
        rows,
      });
    } catch (err) {
      next(err);
    }
  },
};

module.exports = reportController;
