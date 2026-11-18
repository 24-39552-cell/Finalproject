/**
 * server/controllers/reportController.js
 * Generates aggregated attendance reports and CSV/Excel exports.
 */
const { supabase } = require('../config/supabase');

const reportController = {
  async generate(req, res, next) {
    try {
      const { type, section_id, date_from, date_to, format } = req.query;

      const startDate = date_from || new Date().toISOString().slice(0, 10);
      const endDate = date_to || startDate;

      let query = supabase
        .from('attendance')
        .select('*, students(id, student_id, full_name, section_id, sections(name, grade_level))')
        .gte('date', startDate)
        .lte('date', endDate)
        .order('date', { ascending: false });

      if (section_id) {
        query = query.eq('section_id', section_id);
      }

      const { data: records, error } = await query;
      if (error) throw error;

      // Group and aggregate by student
      const studentMap = {};
      (records || []).forEach((r) => {
        const sid = r.student_id;
        if (!studentMap[sid]) {
          studentMap[sid] = {
            student_id: r.students ? r.students.student_id : 'N/A',
            full_name: r.students ? r.students.full_name : 'Unknown',
            section_name: r.students && r.students.sections ? r.students.sections.name : 'Unassigned',
            present: 0,
            late: 0,
            absent: 0,
            excused: 0,
          };
        }
        if (r.status === 'Present') studentMap[sid].present++;
        else if (r.status === 'Late') studentMap[sid].late++;
        else if (r.status === 'Absent') studentMap[sid].absent++;
        else if (r.status === 'Excused') studentMap[sid].excused++;
      });

      const rows = Object.values(studentMap).map((s) => {
        const total = s.present + s.late + s.absent + s.excused;
        const rate = total > 0 ? Math.round(((s.present + s.late) / total) * 100) + '%' : '0%';
        return { ...s, rate };
      });

      // If user requested CSV/Excel export
      if (format === 'csv' || req.query.export === '1' || req.query.export === 'excel') {
        let csv = '\uFEFF"Student ID","Full Name","Section","Present","Late","Absent","Excused","Attendance Rate"\n';
        rows.forEach((r) => {
          csv += `"${r.student_id}","${r.full_name}","${r.section_name}",${r.present},${r.late},${r.absent},${r.excused},"${r.rate}"\n`;
        });

        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="attendance_report_${startDate}_to_${endDate}.csv"`);
        return res.send(csv);
      }

      return res.json({
        type: type || 'custom',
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
