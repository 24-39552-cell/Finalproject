/**
 * server/controllers/dashboardController.js
 * Summarizes statistics and metrics for Admin and Teacher dashboards.
 */
const { supabase } = require('../backend/config/supabase');
const supabaseService = require('../backend/services/supabaseService');
const { addDays, getPhilippineDate, getWeekday, isScheduledOnDate, isValidDate } = require('../backend/utils/time');
const { excludeArchived } = require('../backend/utils/archiveHelpers');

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
      const formattedAssignments = isTeacher
        ? (assignments || []).map((assignment) => ({
          id: assignment.id,
          assignment_id: assignment.id,
          section_id: assignment.section_id,
          section_name: (assignment.sections && assignment.sections.name) || assignment.section_name || '',
          grade_level: (assignment.sections && assignment.sections.grade_level) || assignment.grade_level || '',
          subject_name: assignment.subject_name || '',
          day: assignment.day || 'Monday - Friday',
          start_time: assignment.start_time || null,
          late_after: assignment.late_after || null,
          end_time: assignment.end_time || null,
        }))
        : undefined;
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
          assignments: formattedAssignments,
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

      const [studentsRaw, teachersRes, sectionsRes, attendanceRows, logsRes, sectionSubjectsRes, gradeSubjectsRes, teacherSectionsRes, schedulesRes] = await Promise.all([
        supabaseService.getAllRows(studentQuery),
        supabase.from('users').select('*').eq('role', 'Teacher').eq('is_active', true),
        supabase.from('sections').select('*'),
        attendanceQuery ? supabaseService.getAllRows(attendanceQuery) : Promise.resolve([]),
        supabase.from('activity_logs').select('*')
          .order('created_at', { ascending: false })
          .limit(30),
        !isTeacher ? supabase.from('section_subjects').select('section_id, grade_subject_id, subject_key, is_archived') : Promise.resolve({ data: [] }),
        !isTeacher ? supabase.from('grade_subjects').select('id, grade_level, subject_name') : Promise.resolve({ data: [] }),
        !isTeacher ? supabase.from('teacher_sections').select('id, section_id, subject_name, day, start_time, end_time').eq('is_active', true) : Promise.resolve({ data: [] }),
        !isTeacher ? supabase.from('attendance_schedules').select('*') : Promise.resolve({ data: [] }),
      ]);

      for (const result of [teachersRes, sectionsRes, logsRes, sectionSubjectsRes, gradeSubjectsRes, teacherSectionsRes, schedulesRes]) {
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
              assignment_id: assignment.id,
              section_id: assignment.section_id,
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

      const isBiometricScan = (record) => {
        const m = String((record && record.method) || '').trim().toLowerCase();
        return m === 'facial recognition' || m === 'face recognition' || m === 'fingerprint';
      };

      const recentAttendance = (!isTeacher ? todayRecords.filter(isBiometricScan) : todayRecords).slice(0, 8).map((record) => ({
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

      let subjectRanking = [];
      if (!isTeacher) {
        const activeSectionMap = new Map();
        nonArchivedSections.forEach((sec) => {
          activeSectionMap.set(String(sec.id), sec);
        });
        const gradeSubjectMap = new Map();
        (gradeSubjectsRes.data || []).forEach((gs) => {
          gradeSubjectMap.set(String(gs.id), gs.subject_name);
        });
        const defaultSchedMap = new Map();
        let globalDefaultSchedDay = 'Monday - Friday';
        (schedulesRes.data || []).forEach((sc) => {
          if (sc && sc.is_archived) return;
          if (sc && sc.section_id) {
            if (!defaultSchedMap.has(String(sc.section_id)) && sc.day) {
              defaultSchedMap.set(String(sc.section_id), sc.day);
            }
          } else if (sc && sc.day && globalDefaultSchedDay === 'Monday - Friday') {
            globalDefaultSchedDay = sc.day;
          }
        });

        const subjectsBySection = new Map();
        const subjectStatsMap = new Map();
        const registerRankingSubject = (name, sectionId) => {
          const clean = String(name || '').trim();
          if (!clean) return;
          const key = clean.toLowerCase();
          if (!subjectStatsMap.has(key)) {
            subjectStatsMap.set(key, {
              subject_name: clean,
              sectionIds: new Set(),
              presentStudents: new Set(),
              lateStudents: new Set(),
              absentStudents: new Set(),
              excusedStudents: new Set(),
              attendedStudents: new Set(),
              recordedStudents: new Set(),
            });
          }
          if (sectionId) subjectStatsMap.get(key).sectionIds.add(String(sectionId));
        };

        excludeArchived(sectionSubjectsRes.data || []).forEach((ss) => {
          const secId = String(ss.section_id);
          if (!activeSectionMap.has(secId)) return;
          const name = gradeSubjectMap.get(String(ss.grade_subject_id)) || ss.subject_key;
          if (!name) return;
          const list = subjectsBySection.get(secId) || [];
          if (!list.some((existing) => existing.toLowerCase() === String(name).trim().toLowerCase())) {
            list.push(String(name).trim());
          }
          subjectsBySection.set(secId, list);
        });

        const teacherSectionSubjectMap = new Map();
        const tsBySectionSubject = new Map();
        (teacherSectionsRes.data || []).forEach((ts) => {
          if (ts && ts.id && ts.subject_name) {
            teacherSectionSubjectMap.set(String(ts.id), ts.subject_name);
          }
          if (ts && activeSectionMap.has(String(ts.section_id)) && ts.subject_name) {
            const secId = String(ts.section_id);
            const subClean = String(ts.subject_name).trim();
            const pairKey = `${secId}|${subClean.toLowerCase()}`;
            const pairList = tsBySectionSubject.get(pairKey) || [];
            pairList.push(ts);
            tsBySectionSubject.set(pairKey, pairList);

            const list = subjectsBySection.get(secId) || [];
            if (!list.some((existing) => existing.toLowerCase() === subClean.toLowerCase())) {
              list.push(subClean);
              subjectsBySection.set(secId, list);
            }
          }
        });

        const toSeconds = (t) => {
          if (!t) return null;
          const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(String(t).trim());
          if (!m) return null;
          return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3] || 0);
        };

        const scheduledTsBySection = new Map();
        nonArchivedSections.forEach((sec) => {
          const secId = String(sec.id);
          let secSubs = subjectsBySection.get(secId) || [];
          if (!secSubs.length && sec.subject_name) {
            secSubs = [String(sec.subject_name).trim()];
            subjectsBySection.set(secId, secSubs);
          }
          const fallbackDay = defaultSchedMap.get(secId) || globalDefaultSchedDay;
          secSubs.forEach((subName) => {
            const pairKey = `${secId}|${String(subName || '').trim().toLowerCase()}`;
            const matchingTs = tsBySectionSubject.get(pairKey) || [];
            const isScheduledToday = matchingTs.length
              ? matchingTs.some((ts) => isScheduledOnDate(ts.day || fallbackDay, targetDate))
              : isScheduledOnDate(fallbackDay, targetDate);
            if (isScheduledToday) {
              registerRankingSubject(subName, sec.id);
              matchingTs.forEach((ts) => {
                if (isScheduledOnDate(ts.day || fallbackDay, targetDate)) {
                  const list = scheduledTsBySection.get(secId) || [];
                  list.push(ts);
                  scheduledTsBySection.set(secId, list);
                }
              });
            }
          });
        });

        const studentsBySection = new Map();
        students.forEach((st) => {
          if (!st.section_id) return;
          const secId = String(st.section_id);
          const list = studentsBySection.get(secId) || [];
          list.push(String(st.id));
          studentsBySection.set(secId, list);
        });

        (todayRecords || []).forEach((a) => {
          const st = a.students || {};
          const sec = st.sections || {};
          let rawSubj = (a.teacher_sections && a.teacher_sections.subject_name) ||
            (a.assignment_id ? teacherSectionSubjectMap.get(String(a.assignment_id)) : '') ||
            '';
          if (!rawSubj && st.section_id) {
            const secIdStr = String(st.section_id);
            const secScheduledTs = scheduledTsBySection.get(secIdStr) || [];
            const timeInSec = toSeconds(a.time_in);
            if (timeInSec !== null && secScheduledTs.length) {
              const timeMatched = secScheduledTs.find((ts) => {
                const sSec = toSeconds(ts.start_time);
                const eSec = toSeconds(ts.end_time);
                return sSec !== null && eSec !== null && timeInSec >= sSec && timeInSec <= eSec;
              });
              if (timeMatched && timeMatched.subject_name) {
                rawSubj = timeMatched.subject_name;
              }
            }
            if (!rawSubj) {
              const secList = subjectsBySection.get(secIdStr) || [];
              if (secList.length === 1) rawSubj = secList[0];
              else if (sec && sec.subject_name && subjectStatsMap.has(String(sec.subject_name).trim().toLowerCase())) {
                rawSubj = sec.subject_name;
              }
            }
          }
          const key = String(rawSubj || '').trim().toLowerCase();
          if (!key || !subjectStatsMap.has(key)) return;
          const sid = String(a.student_id || a.id);
          const entry = subjectStatsMap.get(key);
          if (a.status === 'Present') {
            entry.presentStudents.add(sid);
            entry.attendedStudents.add(sid);
            entry.recordedStudents.add(sid);
          } else if (a.status === 'Late') {
            entry.lateStudents.add(sid);
            entry.attendedStudents.add(sid);
            entry.recordedStudents.add(sid);
          } else if (a.status === 'Absent') {
            entry.absentStudents.add(sid);
            entry.recordedStudents.add(sid);
          } else if (a.status === 'Excused') {
            entry.excusedStudents.add(sid);
            entry.recordedStudents.add(sid);
          }
        });

        subjectRanking = Array.from(subjectStatsMap.values()).map((item) => {
          const enrolledSet = new Set();
          item.sectionIds.forEach((secId) => {
            (studentsBySection.get(secId) || []).forEach((stuId) => enrolledSet.add(stuId));
          });
          const enrolledCount = enrolledSet.size;
          const recordedCount = item.recordedStudents.size;
          const attendedCount = item.attendedStudents.size;
          const denominator = enrolledCount > 0 ? Math.max(enrolledCount, recordedCount) : recordedCount;
          const rate = denominator > 0 ? Math.round((attendedCount / denominator) * 100) : 0;
          return {
            subject_name: item.subject_name,
            rate,
            present: item.presentStudents.size,
            late: item.lateStudents.size,
            absent: item.absentStudents.size,
            excused: item.excusedStudents.size,
            absent_excused: item.absentStudents.size + item.excusedStudents.size,
            recorded: recordedCount,
            total: denominator,
          };
        }).sort((a, b) => {
          if (b.rate !== a.rate) return b.rate - a.rate;
          if (b.recorded !== a.recorded) return b.recorded - a.recorded;
          if (b.total !== a.total) return b.total - a.total;
          return a.subject_name.localeCompare(b.subject_name);
        });
      }

      let menCount = 0;
      let womenCount = 0;
      let unspecifiedGenderCount = 0;
      students.forEach((s) => {
        const g = String(s.gender || '').trim().toLowerCase();
        if (g === 'male' || g === 'm' || g === 'men' || g === 'man' || g === 'boy') {
          menCount++;
        } else if (g === 'female' || g === 'f' || g === 'women' || g === 'woman' || g === 'girl') {
          womenCount++;
        } else {
          unspecifiedGenderCount++;
        }
      });
      const totalStuCount = students.length;
      const menPct = totalStuCount > 0 ? Math.round((menCount / totalStuCount) * 100) : 0;
      const womenPct = totalStuCount > 0
        ? (unspecifiedGenderCount === 0 && (menCount + womenCount) > 0 ? (100 - menPct) : Math.round((womenCount / totalStuCount) * 100))
        : 0;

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
        subject_ranking: subjectRanking,
        gender_distribution: {
          men: menCount,
          women: womenCount,
          unspecified: unspecifiedGenderCount,
          total: totalStuCount,
          men_pct: menPct,
          women_pct: womenPct,
        },
        recent_attendance: recentAttendance,
        recent_logs: recentLogs,
        sections: activeSections,
        ...(isTeacher ? { assignments: formattedAssignments } : {}),
      });
    } catch (err) {
      next(err);
    }
  },
};

module.exports = dashboardController;
