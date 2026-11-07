/**
 * supabase-adapter.js — Complete Serverless Backend Adapter for Supabase.
 * Bridges all frontend API calls directly to Supabase PostgREST cloud database.
 * No PHP, Apache, or XAMPP required!
 */
(function (global) {
  'use strict';

  var SB = global.supabaseFetch;
  if (!SB) {
    console.warn('Supabase client not loaded.');
    return;
  }

  function p2(n) { return ('0' + n).slice(-2); }
  function dstr(d) {
    return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate());
  }
  var TODAY = dstr(new Date());

  function parseQuery(url) {
    var q = {};
    var idx = url.indexOf('?');
    if (idx < 0) return q;
    var pairs = url.slice(idx + 1).split('&');
    pairs.forEach(function (p) {
      var parts = p.split('=');
      if (parts[0]) q[decodeURIComponent(parts[0])] = decodeURIComponent(parts[1] || '');
    });
    return q;
  }

  function getBaseUrl(url) {
    var idx = url.indexOf('?');
    return idx >= 0 ? url.slice(0, idx) : url;
  }

  function buildSectionSubjects(links, gradeSubjects) {
    var subjectsById = {};
    var subjectsBySection = {};

    (gradeSubjects || []).forEach(function (subject) {
      subjectsById[String(subject.id)] = subject;
    });

    function addSubject(sectionId, name) {
      name = String(name || '').trim();
      if (!name) return;
      var subjects = subjectsBySection[String(sectionId)] || [];
      if (name && !subjects.some(function (existing) {
        return existing.toLowerCase() === name.toLowerCase();
      })) subjects.push(name);
      subjectsBySection[String(sectionId)] = subjects;
    }

    (links || []).forEach(function (link) {
      var subject = subjectsById[String(link.grade_subject_id)];
      addSubject(link.section_id, subject ? subject.subject_name : link.subject_key);
    });

    return subjectsBySection;
  }

  function getTeacherSchedule(assignments) {
    return Promise.resolve(assignments || []);
  }

  function getLocalSubjectSchedules() {
    try {
      return JSON.parse(localStorage.getItem('att_subject_schedules') || '{}');
    } catch (e) {
      return {};
    }
  }

  function setLocalSubjectSchedule(sectionId, subjectName, startTime, lateTime, endTime, day) {
    try {
      var schedules = getLocalSubjectSchedules();
      var key = String(sectionId) + '|' + String(subjectName).trim().toLowerCase();
      schedules[key] = {
        start_time: startTime,
        late_after: lateTime,
        end_time: endTime || null,
        day: day || 'Monday - Friday'
      };
      localStorage.setItem('att_subject_schedules', JSON.stringify(schedules));
    } catch (e) {}
  }

  function deleteLocalSubjectSchedule(sectionId, subjectName) {
    try {
      var schedules = getLocalSubjectSchedules();
      var key = String(sectionId) + '|' + String(subjectName).trim().toLowerCase();
      delete schedules[key];
      localStorage.setItem('att_subject_schedules', JSON.stringify(schedules));
    } catch (e) {}
  }

  function persistSubjectSchedule(sectionId, subjectName, startTime, lateTime, endTime, day) {
    if (!sectionId || !subjectName || !startTime || !lateTime) return Promise.resolve();
    var sId = parseInt(sectionId, 10);
    var subName = String(subjectName).trim();
    var startVal = startTime.length === 5 ? startTime + ':00' : startTime;
    var lateVal = lateTime.length === 5 ? lateTime + ':00' : lateTime;
    var endVal = endTime ? (endTime.length === 5 ? endTime + ':00' : endTime) : null;
    var dayVal = day || 'Monday - Friday';

    setLocalSubjectSchedule(sId, subName, startVal, lateVal, endVal, dayVal);

    var patchBody = { start_time: startVal, late_after: lateVal, is_active: true };
    if (endVal) patchBody.end_time = endVal;
    if (dayVal) patchBody.day = dayVal;

    var legacyPatch = { start_time: startVal, late_after: lateVal, is_active: true };

    return SB('teacher_sections?section_id=eq.' + sId + '&subject_name=ilike.' + encodeURIComponent(subName)).then(function (existing) {
      if (existing && existing.length > 0) {
        return Promise.all(existing.map(function (row) {
          return SB('teacher_sections?id=eq.' + row.id, {
            method: 'PATCH',
            body: patchBody
          }).catch(function (err) {
            if (/Could not find.*column|column.*does not exist/i.test(err.message || '')) {
              return SB('teacher_sections?id=eq.' + row.id, { method: 'PATCH', body: legacyPatch });
            }
            throw err;
          });
        }));
      } else {
        var postBody = Object.assign({ user_id: 1, section_id: sId, subject_name: subName }, patchBody);
        var legacyPost = Object.assign({ user_id: 1, section_id: sId, subject_name: subName }, legacyPatch);
        return SB('teacher_sections', {
          method: 'POST',
          body: postBody
        }).catch(function (err) {
          if (/Could not find.*column|column.*does not exist/i.test(err.message || '')) {
            return SB('teacher_sections', { method: 'POST', body: legacyPost });
          }
          throw err;
        });
      }
    }).catch(function (err) {
      console.warn('Could not persist schedule to teacher_sections:', err);
    });
  }

  function removeSubjectSchedule(sectionId, subjectName) {
    if (!sectionId || !subjectName) return Promise.resolve();
    var sId = parseInt(sectionId, 10);
    var subName = String(subjectName).trim();
    deleteLocalSubjectSchedule(sId, subName);

    return SB('teacher_sections?section_id=eq.' + sId + '&subject_name=ilike.' + encodeURIComponent(subName)).then(function (existing) {
      if (existing && existing.length > 0) {
        return Promise.all(existing.map(function (row) {
          if (row.user_id === 1) {
            return SB('teacher_sections?id=eq.' + row.id, { method: 'DELETE' });
          } else {
            return SB('teacher_sections?id=eq.' + row.id, {
              method: 'PATCH',
              body: { start_time: null, late_after: null }
            });
          }
        }));
      }
    }).catch(function (err) {
      console.warn('Could not remove schedule from teacher_sections:', err);
    });
  }

  // Activity logger helper
  function logAction(action, details, result) {
    var user = null;
    try { user = JSON.parse(sessionStorage.getItem('att_user')); } catch (e) {}
    var userLabel = user ? user.full_name : 'System';
    var userId = user ? user.user_id : null;
    return SB('activity_logs', {
      method: 'POST',
      body: {
        user_id: userId,
        user_label: userLabel,
        action: action,
        details: details || '',
        result: result || 'Success'
      }
    }).catch(function () {});
  }

  function saveSupabaseAssignments(userId, assignments) {
    assignments = assignments || [];
    var seen = {};
    assignments.forEach(function (assignment) {
      var subject = String(assignment.subject_name || '').trim();
      var start = String(assignment.start_time || '');
      var late = String(assignment.late_after || '');
      var end = String(assignment.end_time || '');
      var key = String(assignment.section_id) + '|' + subject.toLowerCase();
      if (!assignment.section_id) {
        throw new Error('Select a section for each teacher assignment.');
      }
      if (!subject) {
        throw new Error('Select an added subject before saving this teacher assignment.');
      }
      if (subject.length > 120 ||
          !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(start) ||
          !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(late) || late <= start) {
        throw new Error('Each assignment needs a section, subject, and valid schedule with the late time after the start time.');
      }
      if (end && !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(end)) {
        throw new Error('End time must be a valid 24-hour time (HH:MM).');
      }
      if (end && end <= late) {
        throw new Error('End time must be after the late cutoff time.');
      }
      if (seen[key]) throw new Error('Duplicate section and subject assignments are not allowed.');
      seen[key] = true;
    });

    // Pairwise overlap check among the teacher's assignments
    for (var i = 0; i < assignments.length; i++) {
      var a1 = assignments[i];
      var s1 = String(a1.start_time || '').slice(0, 5);
      var e1 = String(a1.late_after || '').slice(0, 5);
      for (var j = i + 1; j < assignments.length; j++) {
        var a2 = assignments[j];
        var s2 = String(a2.start_time || '').slice(0, 5);
        var e2 = String(a2.late_after || '').slice(0, 5);
        if (s1 < e2 && s2 < e1) {
          if (String(a1.section_id) === String(a2.section_id)) {
            throw new Error('Schedule conflict! ' + a1.subject_name + ' (' + s1 + ' – ' + e1 + ') overlaps with ' + a2.subject_name + ' (' + s2 + ' – ' + e2 + '). Please choose different time slots.');
          } else {
            throw new Error('Teacher schedule conflict! ' + a1.subject_name + ' (' + s1 + ' – ' + e1 + ') overlaps with ' + a2.subject_name + ' (' + s2 + ' – ' + e2 + '). A teacher cannot be scheduled for multiple classes at the same time.');
          }
        }
      }
    }

    var sectionIds = assignments.map(function (assignment) { return assignment.section_id; })
      .filter(function (id, index, ids) { return ids.indexOf(id) === index; });
    var subjectLookups = assignments.length
      ? Promise.all([
        SB('sections?id=in.(' + sectionIds.map(encodeURIComponent).join(',') + ')&select=id,name,grade_level'),
        SB('section_subjects?section_id=in.(' + sectionIds.map(encodeURIComponent).join(',') +
          ')&select=section_id,grade_subjects(grade_level,subject_name)'),
        SB('teacher_sections?section_id=in.(' + sectionIds.map(encodeURIComponent).join(',') +
          ')&is_active=eq.true&user_id=neq.' + encodeURIComponent(userId) +
          '&select=section_id,subject_name,start_time,late_after')
      ])
      : Promise.resolve([[], [], []]);
    return subjectLookups.then(function (results) {
      var sectionDetails = {};
      (results[0] || []).forEach(function (section) {
        sectionDetails[String(section.id)] = {
          name: String(section.name || ''),
          grade: String(section.grade_level || '').trim()
        };
      });
      var allowed = {};
      (results[1] || []).forEach(function (item) {
        var gradeSubject = item.grade_subjects || {};
        var section = sectionDetails[String(item.section_id)];
        if (section && section.grade.toLowerCase() ===
            String(gradeSubject.grade_level || '').trim().toLowerCase()) {
          allowed[String(item.section_id) + '|' +
            String(gradeSubject.subject_name || '').trim().toLowerCase()] = true;
        }
      });
      assignments.forEach(function (assignment) {
        var section = sectionDetails[String(assignment.section_id)];
        if (!section || !section.grade) throw new Error('The selected section has no grade level.');
        if (!allowed[String(assignment.section_id) + '|' +
            String(assignment.subject_name || '').trim().toLowerCase()]) {
          throw new Error('Choose a subject that is added to the assigned section.');
        }

        // Check for conflicts with other subjects/teachers in this section
        var otherSchedules = results[2] || [];
        var aStart = String(assignment.start_time || '').slice(0, 5);
        var aLate  = String(assignment.late_after || '').slice(0, 5);
        for (var os = 0; os < otherSchedules.length; os++) {
          var oRow = otherSchedules[os];
          if (String(oRow.section_id) === String(assignment.section_id) &&
              String(oRow.subject_name || '').toLowerCase() !== String(assignment.subject_name || '').toLowerCase() &&
              oRow.start_time && oRow.late_after) {
            var oStart = String(oRow.start_time).slice(0, 5);
            var oLate  = String(oRow.late_after).slice(0, 5);
            if (aStart < oLate && oStart < aLate) {
              throw new Error('Schedule conflict in ' + (section.name || 'this section') + '! ' +
                assignment.subject_name + ' (' + aStart + ' – ' + aLate + ') overlaps with the existing schedule for ' +
                oRow.subject_name + ' (' + oStart + ' – ' + oLate + '). Please choose a different time slot.');
            }
          }
        }
      });

      return SB('teacher_sections?user_id=eq.' + encodeURIComponent(userId) +
          '&select=id,section_id,subject_name,is_active').then(function (existing) {
          existing = existing || [];
          return SB('teacher_sections?user_id=eq.' + encodeURIComponent(userId), {
            method: 'PATCH',
            body: { is_active: false }
          }).then(function () {
            return assignments.reduce(function (chain, assignment) {
              return chain.then(function () {
                var subjectName = String(assignment.subject_name).trim();
                var prior = existing.filter(function (row) {
                  return String(row.section_id) === String(assignment.section_id) &&
                    String(row.subject_name || '').toLowerCase() === subjectName.toLowerCase();
                })[0];
                var values = {
                  user_id: parseInt(userId, 10),
                  section_id: parseInt(assignment.section_id, 10),
                  subject_name: subjectName,
                  start_time: assignment.start_time,
                  late_after: assignment.late_after,
                  end_time: assignment.end_time || null,
                  day: assignment.day || 'Monday - Friday',
                  is_active: true
                };
                var legacyValues = {
                  user_id: parseInt(userId, 10),
                  section_id: parseInt(assignment.section_id, 10),
                  subject_name: subjectName,
                  start_time: assignment.start_time,
                  late_after: assignment.late_after,
                  is_active: true
                };
                if (prior) {
                  return SB('teacher_sections?id=eq.' + prior.id, {
                    method: 'PATCH',
                    body: values
                  }).catch(function (err) {
                    if (/Could not find.*column|column.*does not exist/i.test(err.message || '')) {
                      return SB('teacher_sections?id=eq.' + prior.id, { method: 'PATCH', body: legacyValues });
                    }
                    throw err;
                  });
                }
                return SB('teacher_sections', { method: 'POST', body: values }).catch(function (err) {
                  if (/Could not find.*column|column.*does not exist/i.test(err.message || '')) {
                    return SB('teacher_sections', { method: 'POST', body: legacyValues });
                  }
                  throw err;
                });
              });
            }, Promise.resolve());
          });
      });
    });
  }

  /**
   * Router for mock/serverless endpoints mapping to Supabase
   */
  global.supabaseApiRouter = function (path, opts) {
    opts = opts || {};
    var method = (opts.method || 'GET').toUpperCase();
    var base = getBaseUrl(path).replace(/^api\//, '');
    var query = parseQuery(path);
    var body = null;
    if (opts.body) {
      body = typeof opts.body === 'string' ? JSON.parse(opts.body) : opts.body;
    }

    var currentUser = null;
    try { currentUser = JSON.parse(sessionStorage.getItem('att_user')); } catch (e) {}

    // 1. AUTH
    if (base === 'auth.php') {
      if (query.action === 'me') {
        if (!currentUser) return Promise.reject(new Error('Unauthorized'));
        if (currentUser.role === 'Teacher') {
          return SB('teacher_sections?user_id=eq.' + encodeURIComponent(currentUser.user_id) +
            '&is_active=eq.true&select=*,sections(name)&order=section_id')
            .then(function (rows) {
              var localSchedules = getLocalSubjectSchedules();
              currentUser.assignments = (rows || []).map(function (assignment) {
                var cacheKey = String(assignment.section_id) + '|' + String(assignment.subject_name || '').trim().toLowerCase();
                var cached = localSchedules[cacheKey] || {};
                return {
                  id: assignment.id,
                  section_id: assignment.section_id,
                  section_name: assignment.sections ? assignment.sections.name : '',
                  subject_name: assignment.subject_name || '',
                  day: assignment.day || assignment.days || cached.day || 'Monday - Friday',
                  start_time: assignment.start_time || cached.start_time,
                  late_after: assignment.late_after || cached.late_after,
                  end_time: assignment.end_time || cached.end_time || null
                };
              });
              var primary = currentUser.assignments[0] || {};
              currentUser.section_id = primary.section_id || null;
              currentUser.section_name = primary.section_name || null;
              currentUser.subject_name = primary.subject_name || '';
              currentUser.assignment_id = primary.id || null;
              sessionStorage.setItem('att_user', JSON.stringify(currentUser));
              return currentUser;
            });
        }
        return Promise.resolve(currentUser);
      }
      if (query.action === 'logout') {
        sessionStorage.clear();
        return Promise.resolve({ ok: true });
      }
    }

    // 2. DASHBOARD
    if (base === 'dashboard.php') {
      var isTeacher = currentUser && currentUser.role === 'Teacher';
      var teacherAssignments = isTeacher ? (currentUser.assignments || []) : [];
      var teacherAssignmentIds = teacherAssignments.map(function (assignment) { return assignment.id; });
      var teacherSectionIds = teacherAssignments.map(function (assignment) { return assignment.section_id; });
      teacherSectionIds = teacherSectionIds.filter(function (sectionId, index) {
        return teacherSectionIds.indexOf(sectionId) === index;
      });

      var stuQuery = 'students?is_active=eq.true&select=id,student_id,full_name,section_id,face_registered,fingerprint_registered,sections(name)';
      if (isTeacher) {
        stuQuery += teacherSectionIds.length
          ? '&section_id=in.(' + teacherSectionIds.join(',') + ')'
          : '&id=eq.0';
      }

      var attQuery = 'attendance?date=eq.' + TODAY + '&select=*,students(full_name,student_id),devices(device_code),teacher_sections(subject_name)&order=time_in.desc';
      var devQuery = 'devices?select=*&order=name';
      var logQuery = 'activity_logs?select=*&order=created_at.desc&limit=8';
      var schRequest = isTeacher
        ? getTeacherSchedule(teacherAssignments)
        : SB('attendance_schedules?select=*').catch(function () { return []; });

      return Promise.all([
        SB(stuQuery).catch(function () { return []; }),
        SB(attQuery).catch(function () { return []; }),
        SB(devQuery).catch(function () { return []; }),
        SB(logQuery).catch(function () { return []; }),
        schRequest,
        SB('users?role=eq.Teacher&is_active=eq.true&select=id').catch(function () { return []; })
      ]).then(function (results) {
        var students = results[0] || [];
        var attendanceToday = results[1] || [];
        var devices = results[2] || [];
        var logs = results[3] || [];
        var schedules = results[4] || [];
        var teachers = results[5] || [];

        if (isTeacher) {
          attendanceToday = attendanceToday.filter(function (a) {
            return teacherAssignmentIds.some(function (assignmentId) {
              return String(assignmentId) === String(a.assignment_id);
            });
          });
        }

        var present = 0, late = 0, absent = 0, excused = 0;
        var attByStudent = {};
        attendanceToday.forEach(function (a) {
          var attendanceKey = isTeacher
            ? a.assignment_id + '|' + a.student_id
            : a.student_id;
          attByStudent[attendanceKey] = a.status;
          if (a.status === 'Present') present++;
          else if (a.status === 'Late') late++;
          else if (a.status === 'Absent') absent++;
          else if (a.status === 'Excused') excused++;
        });

        var faceCount = 0, fpCount = 0;
        var roll = isTeacher ? teacherAssignments.reduce(function (items, assignment) {
          students.filter(function (student) {
            return String(student.section_id) === String(assignment.section_id);
          }).forEach(function (student) {
            items.push({
              id: student.id,
              full_name: student.full_name,
              section_name: student.sections ? student.sections.name : assignment.section_name,
              subject_name: assignment.subject_name,
              status: attByStudent[assignment.id + '|' + student.id] || null
            });
          });
          return items;
        }, []) : students.map(function (s) {
          if (s.face_registered) faceCount++;
          if (s.fingerprint_registered) fpCount++;
          return {
            id: s.id,
            full_name: s.full_name,
            section_name: s.sections ? s.sections.name : '',
            status: attByStudent[s.id] || null
          };
        });

        if (isTeacher) {
          students.forEach(function (s) {
            if (s.face_registered) faceCount++;
            if (s.fingerprint_registered) fpCount++;
          });
        }
        var totalStu = isTeacher
          ? teacherAssignments.reduce(function (total, assignment) {
            return total + students.filter(function (student) {
              return String(student.section_id) === String(assignment.section_id);
            }).length;
          }, 0)
          : students.length;
        var notScanned = Math.max(0, totalStu - present - late - absent - excused);

        var recentAtt = attendanceToday.slice(0, 8).map(function (a) {
          return {
            time_in: a.time_in,
            status: a.status,
            method: a.method,
            device_code: a.devices ? a.devices.device_code : 'IoT',
            student_name: a.students ? a.students.full_name : 'Student',
            subject_name: a.teacher_sections ? a.teacher_sections.subject_name : ''
          };
        });

        var sched = isTeacher ? null : (schedules[0] || null);
        if (isTeacher) schedules = schedules.map(function (assignment) {
          assignment.active_student_count = students.filter(function (student) {
            return String(student.section_id) === String(assignment.section_id);
          }).length;
          return assignment;
        });

        // 7-day chart mockup
        var chartData = [
          { date: TODAY, present: present, late: late, total: totalStu }
        ];

        return {
          total_students: totalStu,
          unique_students: students.length,
          total_teachers: teachers.length,
          present_today: present,
          late_today: late,
          absent_today: absent,
          excused_today: excused,
          not_scanned_today: notScanned,
          face_registered: faceCount,
          fp_registered: fpCount,
          recent_attendance: recentAtt,
          recent_logs: logs,
          attendance_chart: chartData,
          devices: devices,
          schedule: sched,
          assignments: isTeacher ? schedules : [],
          roll: roll
        };
      });
    }

    // 3. STUDENTS
    if (base === 'students.php') {
      var stuId = query.id;

      if (method === 'GET' && !stuId) {
        var qStr = 'students?select=*,sections(name,grade_level)&order=full_name';
        if (query.section_id) qStr += '&section_id=eq.' + query.section_id;
        if (query.status === 'Active') qStr += '&is_active=eq.true';
        if (query.status === 'Inactive') qStr += '&is_active=eq.false';
        if (currentUser && currentUser.role === 'Teacher') {
          var teacherSections = (currentUser.assignments || []).map(function (assignment) {
            return String(assignment.section_id);
          }).filter(function (sectionId, index, sections) {
            return sections.indexOf(sectionId) === index;
          });
          qStr += teacherSections.length
            ? '&section_id=in.(' + teacherSections.join(',') + ')'
            : '&id=eq.0';
        }
        return SB(qStr).then(function (rows) {
          return (rows || []).map(function (r) {
            r.section_name = r.sections ? r.sections.name : '';
            return r;
          });
        });
      }

      if (method === 'GET' && stuId) {
        return SB('students?id=eq.' + stuId + '&select=*,sections(name,grade_level)&limit=1').then(function (rows) {
          var r = rows && rows[0];
          if (!r) throw new Error('Student not found');
          if (currentUser && currentUser.role === 'Teacher' &&
              !(currentUser.assignments || []).some(function (assignment) {
                return String(assignment.section_id) === String(r.section_id);
              })) {
            throw new Error('Access denied.');
          }
          r.section_name = r.sections ? r.sections.name : '';
          return r;
        });
      }

      if (method === 'POST') {
        var teacherAssignment = currentUser && currentUser.role === 'Teacher';
        var teacherSectionIds = teacherAssignment
          ? (currentUser.assignments || []).map(function (assignment) { return String(assignment.section_id); })
          : [];
        var selectedSectionId = body.section_id || (teacherAssignment && currentUser.section_id) || null;
        if (teacherAssignment && teacherSectionIds.indexOf(String(selectedSectionId)) < 0) {
          return Promise.reject(new Error('You may only add students to your assigned sections.'));
        }
        var newStu = {
          student_id: body.student_id,
          full_name: body.full_name,
          section_id: selectedSectionId,
          school_year: body.school_year || '2026-2027',
          is_active: true
        };
        return SB('students', { method: 'POST', body: newStu }).then(function (res) {
          logAction('STUDENT_CREATED', newStu.full_name + ' (' + newStu.student_id + ')');
          return res && res[0] ? res[0] : { ok: true };
        });
      }

      if (method === 'PUT' && stuId) {
        var upStu = {
          student_id: body.student_id,
          full_name: body.full_name,
          school_year: body.school_year
        };
        if (body.section_id !== undefined) upStu.section_id = body.section_id;
        var studentQuery = 'students?id=eq.' + stuId + '&select=id,section_id';
        return SB(studentQuery).then(function (studentRows) {
          var currentStudent = studentRows && studentRows[0];
          if (!currentStudent) throw new Error('Student not found.');
          if (currentUser && currentUser.role === 'Teacher' &&
              !(currentUser.assignments || []).some(function (assignment) {
                return String(assignment.section_id) === String(currentStudent.section_id);
              })) {
            throw new Error('Access denied.');
          }
          if (currentUser && currentUser.role === 'Teacher' && body.section_id !== undefined &&
              !(currentUser.assignments || []).some(function (assignment) {
                return String(assignment.section_id) === String(body.section_id);
              })) {
            throw new Error('You may only move a student to one of your assigned sections.');
          }
          return SB('students?id=eq.' + stuId, { method: 'PATCH', body: upStu });
        }).then(function () {
          logAction('STUDENT_UPDATED', upStu.full_name);
          return { ok: true };
        });
      }

      if (method === 'PATCH' && stuId) {
        var act = query.action;
        if (act === 'toggle_status') {
          return SB('students?id=eq.' + stuId + '&select=is_active,full_name&limit=1').then(function (rows) {
            var curr = rows[0];
            var next = !curr.is_active;
            return SB('students?id=eq.' + stuId, { method: 'PATCH', body: { is_active: next } }).then(function () {
              logAction(next ? 'STUDENT_ACTIVATED' : 'STUDENT_DEACTIVATED', curr.full_name);
              return { ok: true, is_active: next };
            });
          });
        }
        if (act === 'register_face') {
          return SB('students?id=eq.' + stuId, { method: 'PATCH', body: { face_registered: true } }).then(function () {
            logAction('REGISTER_FACIAL', 'Student ID ' + stuId);
            return { ok: true };
          });
        }
        if (act === 'register_fingerprint') {
          var tpl = body.template_id || ('FP-' + stuId);
          return SB('students?id=eq.' + stuId, {
            method: 'PATCH',
            body: { fingerprint_registered: true, fingerprint_template_id: tpl }
          }).then(function () {
            logAction('REGISTER_FINGERPRINT', 'Student ID ' + stuId + ' - Template: ' + tpl);
            return { ok: true };
          });
        }
      }
    }

    // 4. ATTENDANCE
    if (base === 'attendance.php') {
      var attId = query.id;

      if (method === 'POST' && query.action === 'device_scan') {
        var scannedMethod = body.method === 'Fingerprint' ? 'Fingerprint' : 'Facial Recognition';
        var scanTimestamp = String(body.timestamp || new Date().toISOString());
        var scanDate = scanTimestamp.slice(0, 10);
        var scanTime = scanTimestamp.slice(11, 19) || new Date().toTimeString().slice(0, 8);
        if (!body.device_key || !body.student_id) {
          return Promise.reject(new Error('device_key and student_id are required.'));
        }
        return SB('devices?device_key=eq.' + encodeURIComponent(body.device_key) +
          '&select=id,device_code&limit=1').then(function (deviceRows) {
          var device = deviceRows && deviceRows[0];
          if (!device) throw new Error('Device not authorized.');
          return SB('devices?id=eq.' + device.id, {
            method: 'PATCH',
            body: { status: 'Online', last_seen: new Date().toISOString() }
          }).then(function () {
            return SB('students?student_id=eq.' + encodeURIComponent(body.student_id) +
              '&select=id,student_id,full_name,section_id,is_active&limit=1').then(function (studentRows) {
              var student = studentRows && studentRows[0];
              if (!student) throw new Error('Student not found.');
              if (!student.is_active) throw new Error('Student is inactive.');
              return SB('teacher_sections?section_id=eq.' + encodeURIComponent(student.section_id) +
                '&is_active=eq.true&select=*').then(function (assignments) {
                assignments = assignments || [];
                var assignmentId = body.assignment_id ? String(body.assignment_id) : '';
                var assignment = assignmentId
                  ? assignments.filter(function (row) { return String(row.id) === assignmentId; })[0]
                  : (assignments.length === 1 ? assignments[0] : null);
                if (assignmentId && !assignment) {
                  throw new Error('Assignment does not belong to this student’s section.');
                }
                if (!assignment && assignments.length > 1) {
                  throw new Error('This section has multiple subject assignments. Send assignment_id with the device scan.');
                }
                var scheduleRequest = assignment
                  ? Promise.resolve([{ late_after: assignment.late_after, end_time: assignment.end_time, day: assignment.day, assignment_id: assignment.id }])
                  : SB('attendance_schedules?section_id=eq.' + encodeURIComponent(student.section_id) +
                    '&select=*&limit=1');
                return scheduleRequest.then(function (scheduleRows) {
                  var schedule = scheduleRows && scheduleRows[0];
                  var localSchedules = getLocalSubjectSchedules();
                  var subKey = String(student.section_id) + '|' + String(assignment ? assignment.subject_name : '').trim().toLowerCase();
                  var cached = localSchedules[subKey] || {};
                  var lateThreshold = schedule && schedule.late_after ? schedule.late_after : cached.late_after;
                  var endThreshold = schedule && schedule.end_time ? schedule.end_time : cached.end_time;

                  if (!lateThreshold) {
                    throw new Error('Attendance schedule is not configured for this assignment.');
                  }
                  var assignmentValue = assignment ? assignment.id : null;
                  var duplicateUrl = 'attendance?student_id=eq.' + student.id +
                    '&date=eq.' + encodeURIComponent(scanDate) +
                    '&assignment_id=' + (assignmentValue ? 'eq.' + assignmentValue : 'is.null') +
                    '&select=id&limit=1';
                  return SB(duplicateUrl).then(function (duplicateRows) {
                    if (duplicateRows && duplicateRows.length) {
                      throw new Error('Attendance already recorded for ' + student.full_name + ' today.');
                    }
                    var lateCutoff = String(lateThreshold).slice(0, 8);
                    var endCutoff = endThreshold ? String(endThreshold).slice(0, 8) : null;
                    var status = 'Present';
                    if (endCutoff && scanTime > endCutoff) {
                      status = 'Absent';
                    } else if (scanTime > lateCutoff) {
                      status = 'Late';
                    } else {
                      status = 'Present';
                    }
                    var record = {
                      student_id: student.id,
                      assignment_id: assignmentValue,
                      date: scanDate,
                      time_in: scanTime,
                      status: status,
                      method: scannedMethod,
                      device_id: device.id
                    };
                    return SB('attendance', { method: 'POST', body: record }).then(function (createdRows) {
                      logAction('ATTENDANCE_RECORDED', student.full_name + ' via ' + scannedMethod + ' — ' + status);
                      return {
                        ok: true,
                        attendance_id: createdRows && createdRows[0] ? createdRows[0].id : null,
                        assignment_id: assignmentValue,
                        student_name: student.full_name,
                        student_id: student.student_id,
                        date: scanDate,
                        time: scanTime,
                        status: status,
                        method: scannedMethod,
                        message: 'Attendance Recorded'
                      };
                    });
                  });
                });
              });
            });
          });
        });
      }

      if (method === 'GET') {
        if (query.assignments === '1') {
          var assignmentUrl = 'teacher_sections?is_active=eq.true&select=id,user_id,section_id,subject_name,start_time,late_after,sections(name),users(full_name)&order=section_id';
          if (currentUser && currentUser.role === 'Teacher') {
            assignmentUrl += '&user_id=eq.' + encodeURIComponent(currentUser.user_id);
          }
          return SB(assignmentUrl).then(function (rows) {
            return (rows || []).map(function (assignment) {
              return {
                id: assignment.id,
                user_id: assignment.user_id,
                section_id: assignment.section_id,
                section_name: assignment.sections ? assignment.sections.name : '',
                subject_name: assignment.subject_name,
                start_time: assignment.start_time,
                late_after: assignment.late_after,
                teacher_name: assignment.users ? assignment.users.full_name : ''
              };
            });
          });
        }

        var attUrl = 'attendance?select=*,students(id,student_id,full_name,section_id,sections(name,grade_level)),devices(device_code),users!attendance_corrected_by_fkey(full_name),teacher_sections(subject_name)&order=date.desc,time_in.desc';
        if (query.date) attUrl += '&date=eq.' + query.date;
        if (query.status) attUrl += '&status=eq.' + query.status;
        if (query.method) attUrl += '&method=eq.' + query.method;

        return SB(attUrl).then(function (rows) {
          var formatted = (rows || []).map(function (a) {
            var s = a.students || {};
            var sec = s.sections || {};
            var dev = a.devices || {};
            var corr = a.users || {};
            return {
              id: a.id,
              date: a.date,
              time_in: a.time_in,
              status: a.status,
              method: a.method,
              assignment_id: a.assignment_id,
              student_db_id: s.id,
              student_ext_id: s.student_id,
              student_name: s.full_name,
              section_id: s.section_id,
              section_name: sec.name || '',
              subject_name: a.teacher_sections ? a.teacher_sections.subject_name || '' : '',
              grade_level: sec.grade_level || '',
              device_code: dev.device_code || '',
              corrected_by_name: corr.full_name || '',
              corrected_at: a.corrected_at
            };
          });

          if (currentUser && currentUser.role === 'Teacher') {
            var teacherAssignments = currentUser.assignments || [];
            var assignmentIds = teacherAssignments.map(function (assignment) { return String(assignment.id); });
            var sectionIds = teacherAssignments.map(function (assignment) { return String(assignment.section_id); });
            formatted = formatted.filter(function (x) {
              return assignmentIds.indexOf(String(x.assignment_id)) >= 0 ||
                (!x.assignment_id && sectionIds.indexOf(String(x.section_id)) >= 0);
            });
          }
          if (query.section_id) {
            formatted = formatted.filter(function (x) {
              return String(x.section_id) === String(query.section_id);
            });
          }
          if (query.assignment_id) {
            formatted = formatted.filter(function (x) {
              return String(x.assignment_id) === String(query.assignment_id);
            });
          }
          return formatted;
        });
      }

      if (method === 'POST') {
        if (!currentUser || !currentUser.user_id) {
          return Promise.reject(new Error('Your session has expired. Sign in again before recording attendance.'));
        }
        if (!body.assignment_id || !body.section_id || !body.subject_name || !body.student_id) {
          return Promise.reject(new Error('Select a valid assigned subject, section, and student.'));
        }
        return SB('rpc/record_teacher_attendance', {
          method: 'POST',
          body: {
            p_user_id: parseInt(currentUser.user_id, 10),
            p_assignment_id: parseInt(body.assignment_id, 10),
            p_student_id: parseInt(body.student_id, 10),
            p_section_id: parseInt(body.section_id, 10),
            p_subject_name: String(body.subject_name),
            p_attendance_date: body.date || TODAY,
            p_time_in: body.time_in || null,
            p_status: body.status || 'Present'
          }
        }).then(function (res) {
          logAction('ATTENDANCE_MARKED', 'Student ID ' + body.student_id + ' marked as ' + (body.status || 'Present'));
          return { ok: true, id: res && res[0] ? res[0].attendance_id : null };
        });
      }

      if (method === 'PATCH' && attId) {
        var patchData = {
          status: body.status,
          corrected_at: new Date().toISOString()
        };
        if (['Present', 'Late', 'Absent', 'Excused'].indexOf(body.status) < 0) {
          return Promise.reject(new Error('Invalid attendance status.'));
        }
        if (currentUser) patchData.corrected_by = currentUser.user_id;

        var correction = Promise.resolve();
        if (currentUser && currentUser.role === 'Teacher') {
          if (['Absent', 'Excused'].indexOf(body.status) < 0) {
            return Promise.reject(new Error('Teachers may only change attendance to Absent or Excused.'));
          }
          correction = SB('attendance?id=eq.' + attId + '&select=id,assignment_id,student_id').then(function (rows) {
            var attendance = rows && rows[0];
            if (!attendance) throw new Error('Attendance record not found.');
            var allowedAssignments = (currentUser.assignments || []);
            if (attendance.assignment_id) {
              if (!allowedAssignments.some(function (assignment) {
                return String(assignment.id) === String(attendance.assignment_id);
              })) throw new Error('Access denied.');
              return;
            }
            return SB('students?id=eq.' + attendance.student_id + '&select=section_id').then(function (students) {
              var student = students && students[0];
              if (!student || !allowedAssignments.some(function (assignment) {
                return String(assignment.section_id) === String(student.section_id);
              })) throw new Error('Access denied.');
            });
          });
        }
        return correction.then(function () {
          return SB('attendance?id=eq.' + attId, { method: 'PATCH', body: patchData });
        }).then(function () {
          logAction('ATTENDANCE_CORRECTED', 'Attendance ID ' + attId + ' changed to ' + body.status);
          return { ok: true };
        });
      }
    }

    // 5. USERS (TEACHERS & ADMINS)
    if (base === 'users.php') {
      var userId = query.id;

      if (method === 'GET' && !userId) {
        return SB('users?role=eq.Teacher&select=*,teacher_sections(id,section_id,subject_name,start_time,late_after,is_active,sections(name))&order=full_name').then(function (rows) {
          return (rows || []).map(function (u) {
            var assignments = (u.teacher_sections || []).filter(function (assignment) {
              return assignment.is_active && assignment.sections;
            });
            var secName = assignments.map(function (assignment) {
              return assignment.sections.name;
            }).join(', ');
            var subjectName = assignments.map(function (assignment) {
              return assignment.subject_name || '';
            }).filter(Boolean).join(', ');
            var secId = assignments[0]
              ? assignments[0].section_id
              : null;
            return {
              id: u.id,
              username: u.username,
              email: u.email,
              full_name: u.full_name,
              role: u.role,
              is_active: u.is_active,
              created_at: u.created_at,
              section_id: secId,
              sections: secName,
              subjects: subjectName,
              assignments: assignments.map(function (assignment) {
                return {
                  id: assignment.id,
                  section_id: assignment.section_id,
                  section_name: assignment.sections.name,
                  subject_name: assignment.subject_name,
                  start_time: assignment.start_time,
                  late_after: assignment.late_after
                };
              })
            };
          });
        });
      }

      if (method === 'GET' && userId) {
        return SB('users?id=eq.' + userId + '&role=eq.Teacher&select=*,teacher_sections(id,section_id,subject_name,start_time,late_after,is_active,sections(name))&limit=1').then(function (rows) {
          var u = rows[0];
          if (!u) throw new Error('Teacher account not found.');
          var assignments = (u.teacher_sections || []).filter(function (assignment) { return assignment.is_active; });
          u.assignments = assignments.map(function (assignment) {
            return {
              id: assignment.id,
              section_id: assignment.section_id,
              section_name: assignment.sections ? assignment.sections.name : '',
              subject_name: assignment.subject_name || '',
              start_time: assignment.start_time,
              late_after: assignment.late_after
            };
          });
          var ts = assignments[0];
          u.section_id = ts ? ts.section_id : null;
          u.section_name = ts && ts.sections ? ts.sections.name : '';
          u.subject_name = ts ? ts.subject_name || '' : '';
          return u;
        });
      }

      if (method === 'POST') {
        var newUser = {
          full_name: body.full_name,
          username: body.username,
          email: body.email,
          password_hash: body.password,
          role: body.role || 'Teacher',
          is_active: true
        };
        return SB('users', { method: 'POST', body: newUser }).then(function (res) {
          var created = res && res[0];
          if (!created) throw new Error('Teacher account could not be created.');
          var saveAssignments = newUser.role === 'Teacher'
            ? saveSupabaseAssignments(created.id, body.assignments || [])
            : Promise.resolve();
          return saveAssignments.then(function () {
            logAction('ACCOUNT_CREATED', newUser.full_name + ' (' + newUser.role + ')');
            return { ok: true, id: created.id };
          });
        });
      }

      if (method === 'PUT' && userId) {
        var upUser = {
          full_name: body.full_name,
          email: body.email
        };
        return SB('users?id=eq.' + userId + '&role=eq.Teacher', { method: 'PATCH', body: upUser }).then(function (rows) {
          if (!rows || !rows.length) throw new Error('Teacher account not found.');
          var saveAssignments = body.assignments !== undefined
            ? saveSupabaseAssignments(userId, body.assignments)
            : Promise.resolve();
          return saveAssignments.then(function () {
            logAction('ACCOUNT_UPDATED', upUser.full_name);
            return { ok: true };
          });
        });
      }

      if (method === 'PATCH' && userId) {
        if (query.action === 'toggle_status') {
          return SB('users?id=eq.' + userId + '&role=eq.Teacher&select=is_active,full_name,role&limit=1').then(function (rows) {
            var curr = rows[0];
            if (!curr) throw new Error('Teacher account not found.');
            var next = !curr.is_active;
            return SB('users?id=eq.' + userId + '&role=eq.Teacher', { method: 'PATCH', body: { is_active: next } }).then(function () {
              logAction(next ? 'ACCOUNT_ACTIVATED' : 'ACCOUNT_DEACTIVATED', curr.full_name);
              return { ok: true, is_active: next };
            });
          });
        }
        if (query.action === 'reset_password') {
          return SB('users?id=eq.' + userId + '&role=eq.Teacher&select=id&limit=1').then(function (rows) {
            if (!rows || !rows.length) throw new Error('Teacher account not found.');
            return SB('users?id=eq.' + userId + '&role=eq.Teacher', { method: 'PATCH', body: { password_hash: body.password } }).then(function () {
              logAction('PASSWORD_RESET', 'User ID ' + userId);
              return { ok: true };
            });
          });
        }
      }
    }

    // 6. GRADE SUBJECTS
    if (base === 'subjects.php') {
      var subjectId = query.id;
      if (method === 'GET') {
        return SB('grade_subjects?select=id,grade_level,subject_name&order=grade_level,subject_name');
      }
      if (method === 'POST') {
        var catalogGrade = String(body.grade_level || '').trim();
        var catalogSubject = String(body.subject_name || '').trim();
        if (!catalogGrade || catalogGrade.length > 50) {
          return Promise.reject(new Error('Enter a grade level of up to 50 characters.'));
        }
        if (!catalogSubject || catalogSubject.length > 120) {
          return Promise.reject(new Error('Enter a subject name of up to 120 characters.'));
        }
        return SB('rpc/admin_create_grade_subject', {
          method: 'POST',
          body: { p_grade_level: catalogGrade, p_subject_name: catalogSubject }
        }).then(function (rows) {
          var created = rows && rows[0];
          if (!created || !created.id) throw new Error('The subject was not saved.');
          logAction('SUBJECT_ADDED', catalogSubject + ' (' + catalogGrade + ')');
          return {
            ok: true,
            id: created.id,
            grade_level: created.grade_level,
            subject_name: created.subject_name
          };
        });
      }
      if (method === 'DELETE' && subjectId) {
        return SB('grade_subjects?id=eq.' + encodeURIComponent(subjectId), {
          method: 'DELETE'
        }).then(function () {
          logAction('SUBJECT_REMOVED', 'Grade subject ID ' + subjectId);
          return { ok: true };
        }).catch(function (error) {
          if (/grade subject is used by a teacher assignment/i.test(error.message || '')) {
            throw new Error('This grade subject is used by a teacher assignment. Update that assignment first.');
          }
          if (/foreign key|violates.*constraint/i.test(error.message || '')) {
            throw new Error('This grade subject is used by a section. Update or remove that section first.');
          }
          throw error;
        });
      }
    }

    // 7. SECTIONS
    if (base === 'sections.php') {
      var secId = query.id;

      if (method === 'GET') {
        return Promise.all([
          SB('sections?select=*&order=name'),
          SB('section_subjects?select=section_id,grade_subject_id,subject_key'),
          SB('grade_subjects?select=id,grade_level,subject_name&order=subject_name'),
          SB('students?is_active=eq.true&select=section_id').catch(function () { return []; }),
          SB('teacher_sections?is_active=eq.true&select=id,user_id,section_id,subject_name,start_time,late_after,is_active,users(id,full_name,role)').catch(function () { return []; }),
          SB('attendance_schedules?select=*').catch(function () { return []; })
        ]).then(function (res) {
          var secs = res[0] || [];
          var sectionSubjects = buildSectionSubjects(res[1], res[2]);
          var stus = res[3] || [];
          var ts = res[4] || [];
          var schs = res[5] || [];
          var localSchedules = getLocalSubjectSchedules();

          return secs.map(function (s) {
            var activeCount = stus.filter(function (st) { return st.section_id === s.id; }).length;
            var subjects = sectionSubjects[String(s.id)] || [];
            if (!subjects.length && s.subject_name) subjects.push(s.subject_name);

            var defaultSched = schs.filter(function (sc) { return sc.section_id === s.id; })[0];
            var subSchedules = {};
            var subTeachers = {};

            subjects.forEach(function (sub) {
              var subKey = String(s.id) + '|' + sub.toLowerCase();

              // Find teacher assigned to this subject
              var assignedTeacherRow = ts.filter(function (t) {
                return String(t.section_id) === String(s.id) &&
                  String(t.subject_name || '').toLowerCase() === sub.toLowerCase() &&
                  t.users && t.users.role === 'Teacher';
              })[0];
              subTeachers[sub] = assignedTeacherRow && assignedTeacherRow.users ? assignedTeacherRow.users.full_name : 'Unassigned';

              // Find schedule for this subject
              var schedRow = ts.filter(function (t) {
                return String(t.section_id) === String(s.id) &&
                  String(t.subject_name || '').toLowerCase() === sub.toLowerCase() &&
                  t.start_time && t.late_after;
              })[0];

              if (schedRow) {
                subSchedules[sub] = { start_time: schedRow.start_time, late_after: schedRow.late_after };
              } else if (localSchedules[subKey]) {
                subSchedules[sub] = localSchedules[subKey];
              } else if (defaultSched && (sub.toLowerCase() === (s.subject_name || '').toLowerCase() || subjects.length === 1)) {
                subSchedules[sub] = { start_time: defaultSched.start_time, late_after: defaultSched.late_after };
              } else {
                subSchedules[sub] = null;
              }
            });

            var teacherList = ts.filter(function (t) {
              return String(t.section_id) === String(s.id) && t.users && t.users.role === 'Teacher';
            })
              .map(function (t) { return t.users.full_name; })
              .filter(function (name, index, names) { return names.indexOf(name) === index; })
              .join(', ');

            return {
              id: s.id,
              name: s.name,
              subject_name: s.subject_name || '',
              subject_names: subjects.join(', '),
              subjects: subjects,
              subject_schedules: subSchedules,
              subject_teachers: subTeachers,
              grade_level: s.grade_level,
              grade_subject_id: s.grade_subject_id || null,
              school_year: s.school_year,
              active_students: activeCount,
              teachers: teacherList || 'Unassigned',
              start_time: defaultSched ? defaultSched.start_time : null,
              late_after: defaultSched ? defaultSched.late_after : null
            };
          });
        });
      }

      if (method === 'POST') {
        var sectionName = String(body.name || '').trim();
        var subjectName = String(body.subject_name || '').trim();
        var gradeLevel = String(body.grade_level || '').trim();
        var schoolYear = String(body.school_year || '').trim();
        if (!sectionName || sectionName.length > 100) {
          return Promise.reject(new Error('Enter a section name of up to 100 characters.'));
        }
        if (schoolYear.length > 20) {
          return Promise.reject(new Error('School year must be 20 characters or fewer.'));
        }
        if (!gradeLevel || gradeLevel.length > 50) {
          return Promise.reject(new Error('Enter a grade level of up to 50 characters.'));
        }
        if (!subjectName || subjectName.length > 120) {
          return Promise.reject(new Error('Enter a subject name of up to 120 characters.'));
        }
        var startTime = body.start_time;
        var lateTime = body.late_after;
        if (startTime || lateTime) {
          var timePattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
          if (!timePattern.test(startTime || '') || !timePattern.test(lateTime || '')) {
            return Promise.reject(new Error('Enter valid start and late cutoff times.'));
          }
          if (lateTime <= startTime) {
            return Promise.reject(new Error('Late cutoff time must be after the class start time.'));
          }
        }

        function ensureGradeSubject(grade, subject) {
          if (!grade || !subject) return Promise.resolve(null);
          return SB('grade_subjects?grade_level=ilike.' + encodeURIComponent(grade) +
            '&subject_name=ilike.' + encodeURIComponent(subject) + '&select=id')
            .then(function (existing) {
              if (existing && existing.length > 0) return existing[0].id;
              return SB('rpc/admin_create_grade_subject', {
                method: 'POST',
                body: { p_grade_level: grade, p_subject_name: subject }
              }).then(function (rows) {
                return rows && rows[0] ? rows[0].id : null;
              }).catch(function () {
                return null;
              });
            }).catch(function () {
              return null;
            });
        }

        var checkConflict = (startTime && lateTime)
          ? SB('sections?name=ilike.' + encodeURIComponent(sectionName) +
               '&grade_level=ilike.' + encodeURIComponent(gradeLevel) +
               '&school_year=eq.' + encodeURIComponent(schoolYear) + '&select=id,name').then(function (secs) {
              if (secs && secs.length > 0) {
                var sId = secs[0].id;
                return SB('teacher_sections?section_id=eq.' + sId + '&is_active=eq.true&select=subject_name,start_time,late_after').then(function (ts) {
                  ts = ts || [];
                  var nStart = startTime.slice(0, 5);
                  var nLate  = lateTime.slice(0, 5);
                  for (var i = 0; i < ts.length; i++) {
                    var r = ts[i];
                    if (String(r.subject_name || '').toLowerCase() === subjectName.toLowerCase()) continue;
                    if (!r.start_time || !r.late_after) continue;
                    var exStart = String(r.start_time).slice(0, 5);
                    var exEnd   = String(r.late_after).slice(0, 5);
                    if (nStart < exEnd && exStart < nLate) {
                      throw new Error('Schedule conflict in ' + secs[0].name + '! The time ' + nStart + ' – ' + nLate + ' overlaps with the existing schedule for ' + r.subject_name + ' (' + exStart + ' – ' + exEnd + '). Please choose a different time slot.');
                    }
                  }
                  // Check local cache
                  var local = getLocalSubjectSchedules();
                  var prefix = String(sId) + '|';
                  var keys = Object.keys(local);
                  for (var k = 0; k < keys.length; k++) {
                    var lKey = keys[k];
                    if (lKey.indexOf(prefix) === 0) {
                      var sub = lKey.slice(prefix.length);
                      if (sub.toLowerCase() === subjectName.toLowerCase()) continue;
                      var lSched = local[lKey];
                      if (lSched && lSched.start_time && lSched.late_after) {
                        var lStart = String(lSched.start_time).slice(0, 5);
                        var lLate  = String(lSched.late_after).slice(0, 5);
                        if (nStart < lLate && lStart < nLate) {
                          throw new Error('Schedule conflict in ' + secs[0].name + '! The time ' + nStart + ' – ' + nLate + ' overlaps with the existing schedule for ' + sub + ' (' + lStart + ' – ' + lLate + '). Please choose a different time slot.');
                        }
                      }
                    }
                  }
                });
              }
            })
          : Promise.resolve();

        return checkConflict.then(function () {
          return ensureGradeSubject(gradeLevel, subjectName);
        }).then(function () {
          return SB('rpc/admin_add_section_subject', {
            method: 'POST',
            body: {
              p_name: sectionName,
              p_grade_level: gradeLevel,
              p_subject_name: subjectName,
              p_school_year: schoolYear,
              p_start_time: startTime || null,
              p_late_after: lateTime || null
            }
          });
        }).then(function (rows) {
          var result = rows && rows[0];
          if (!result || !result.section_id) throw new Error('Section subject could not be saved.');
          if (result.section_created || result.subject_added) {
            logAction(result.section_created ? 'SECTION_CREATED' : 'SUBJECT_ADDED',
              result.section_created ? body.name + ' (' + subjectName + ')' :
                subjectName + ' added to ' + body.name + ' (' + gradeLevel + ')');
          }
          var sId = result.section_id;
          if (startTime && lateTime) {
            persistSubjectSchedule(sId, subjectName, startTime, lateTime);
          }
          return {
            ok: true,
            id: sId,
            section_created: result.section_created,
            subject_added: result.subject_added
          };
        }).catch(function (error) {
          if (!/already added to this section|duplicate key value/i.test(error.message || '')) {
            throw error;
          }

          return SB('sections?select=id,name,grade_level,school_year').then(function (sections) {
            var section = (sections || []).filter(function (item) {
              return String(item.name || '').trim().toLowerCase() === String(body.name || '').trim().toLowerCase() &&
                String(item.grade_level || '').trim().toLowerCase() === gradeLevel.toLowerCase() &&
                String(item.school_year || '').trim().toLowerCase() === String(body.school_year || '').trim().toLowerCase();
            })[0];
            if (!section) throw error;

            return SB('section_subjects?section_id=eq.' + encodeURIComponent(section.id) +
              '&select=section_id,subject_key').then(function (links) {
              var subjectKey = subjectName.toLowerCase();
              var alreadyLinked = (links || []).some(function (link) {
                return String(link.subject_key || '').trim().toLowerCase() === subjectKey;
              });
              if (!alreadyLinked) throw error;

              if (startTime && lateTime) {
                persistSubjectSchedule(section.id, subjectName, startTime, lateTime);
              }

              return {
                ok: true,
                id: section.id,
                section_created: false,
                subject_added: false
              };
            });
          });
        });
      }

      if (method === 'PUT' && secId) {
        var updatedSectionName = String(body.name || '').trim();
        var updatedSubjectName = String(body.subject_name || '').trim();
        var oldSubjectName = String(body.old_subject_name || query.old_subject || '').trim();
        var updatedGradeLevel = String(body.grade_level || '').trim();
        var updatedSchoolYear = String(body.school_year || '').trim();
        if (!updatedSectionName || updatedSectionName.length > 100) {
          return Promise.reject(new Error('Enter a section name of up to 100 characters.'));
        }
        if (updatedSchoolYear.length > 20) {
          return Promise.reject(new Error('School year must be 20 characters or fewer.'));
        }
        if (!updatedGradeLevel || updatedGradeLevel.length > 50) {
          return Promise.reject(new Error('Enter a grade level of up to 50 characters.'));
        }
        if (!updatedSubjectName || updatedSubjectName.length > 120) {
          return Promise.reject(new Error('Enter a subject name of up to 120 characters.'));
        }
        return ensureGradeSubject(updatedGradeLevel, updatedSubjectName).then(function (gradeSubjectId) {
          if (oldSubjectName && oldSubjectName.toLowerCase() !== updatedSubjectName.toLowerCase()) {
            var oldKey = oldSubjectName.toLowerCase();
            return SB('section_subjects?section_id=eq.' + encodeURIComponent(secId) + '&subject_key=eq.' + encodeURIComponent(oldKey), {
              method: 'PATCH',
              body: { grade_subject_id: gradeSubjectId, subject_key: updatedSubjectName.toLowerCase() }
            }).then(function () {
              return SB('teacher_sections?section_id=eq.' + encodeURIComponent(secId) + '&subject_name=ilike.' + encodeURIComponent(oldSubjectName), {
                method: 'PATCH',
                body: { subject_name: updatedSubjectName }
              }).catch(function () {});
            });
          }
        }).then(function () {
          return SB('sections?id=eq.' + encodeURIComponent(secId), {
            method: 'PATCH',
            body: {
              name: updatedSectionName,
              grade_level: updatedGradeLevel,
              school_year: updatedSchoolYear
            }
          });
        }).then(function () {
          logAction('SECTION_UPDATED', body.name);
          return { ok: true };
        });
      }

      if (method === 'DELETE' && secId) {
        var removeSubject = query.subject_name ? String(query.subject_name).trim() : '';
        if (removeSubject) {
          deleteLocalSubjectSchedule(secId, removeSubject);
          var subKey = removeSubject.toLowerCase();
          return SB('section_subjects?section_id=eq.' + encodeURIComponent(secId) + '&subject_key=eq.' + encodeURIComponent(subKey), { method: 'DELETE' })
            .then(function () {
              return SB('teacher_sections?section_id=eq.' + encodeURIComponent(secId) + '&subject_name=ilike.' + encodeURIComponent(removeSubject), { method: 'DELETE' }).catch(function () {});
            })
            .then(function () {
              logAction('SUBJECT_REMOVED', removeSubject + ' removed from Section ' + secId);
              return { ok: true };
            });
        }

        return SB('sections?id=eq.' + secId, { method: 'DELETE' }).then(function () {
          logAction('SECTION_DELETED', 'Section ID ' + secId);
          return { ok: true };
        });
      }
    }

    // 7. DEVICES
    if (base === 'devices.php') {
      var devId = query.id;

      if (method === 'GET') {
        return SB('devices?select=*&order=name').then(function (devs) {
          return (devs || []).map(function (d) {
            // Check auto offline
            var isOffline = false;
            if (d.status === 'Online' && d.last_seen) {
              var diffSec = (Date.now() - new Date(d.last_seen).getTime()) / 1000;
              if (diffSec > 300) isOffline = true;
            }
            if (isOffline) d.status = 'Offline';
            return d;
          });
        });
      }

      if (method === 'POST') {
        var newDev = {
          device_code: body.device_code,
          name: body.name,
          location: body.location || '',
          device_key: 'devkey_' + Math.random().toString(36).substring(2) + Date.now().toString(36),
          status: 'Offline'
        };
        return SB('devices', { method: 'POST', body: newDev }).then(function (res) {
          logAction('DEVICE_REGISTERED', newDev.name + ' (' + newDev.device_code + ')');
          return { ok: true, id: res && res[0] ? res[0].id : 1, device_key: newDev.device_key };
        });
      }

      if (method === 'PUT' && devId) {
        var upDev = { name: body.name, location: body.location, status: body.status };
        return SB('devices?id=eq.' + devId, { method: 'PATCH', body: upDev }).then(function () {
          logAction('DEVICE_UPDATED', 'Device ID ' + devId);
          return { ok: true };
        });
      }

      if (method === 'DELETE' && devId) {
        return SB('devices?id=eq.' + devId, { method: 'DELETE' }).then(function () {
          logAction('DEVICE_REMOVED', 'Device ID ' + devId);
          return { ok: true };
        });
      }
    }

    // 8. SCHEDULE
    if (base === 'schedule.php') {
      if (method === 'GET') {
        if (currentUser && currentUser.role === 'Teacher') {
          return getTeacherSchedule(currentUser.assignments);
        }
        if (!currentUser || currentUser.role !== 'Administrator') {
          return Promise.reject(new Error('Unauthorized'));
        }
        return Promise.all([
          SB('sections?select=*&order=name'),
          SB('section_subjects?select=section_id,grade_subject_id,subject_key'),
          SB('grade_subjects?select=id,grade_level,subject_name&order=subject_name'),
          SB('teacher_sections?is_active=eq.true&select=*'),
          SB('attendance_schedules?select=*')
        ]).then(function (results) {
          var secs = results[0] || [];
          var sectionSubjects = buildSectionSubjects(results[1], results[2]);
          var ts = results[3] || [];
          var schs = results[4] || [];
          var localSchedules = getLocalSubjectSchedules();

          var scheduleList = [];
          secs.forEach(function (s) {
            var subjects = sectionSubjects[String(s.id)] || [];
            if (!subjects.length && s.subject_name) subjects.push(s.subject_name);
            var defaultSched = schs.filter(function (sc) { return sc.section_id === s.id; })[0];

            if (!subjects.length) {
              scheduleList.push({
                section_id: s.id,
                section_name: s.name,
                subject_name: '—',
                grade_level: s.grade_level,
                day: defaultSched ? (defaultSched.day || defaultSched.days || 'Monday - Friday') : 'Monday - Friday',
                start_time: defaultSched ? defaultSched.start_time : null,
                late_after: defaultSched ? defaultSched.late_after : null,
                end_time: defaultSched ? defaultSched.end_time : null
              });
            } else {
              subjects.forEach(function (sub) {
                var subKey = String(s.id) + '|' + sub.toLowerCase();
                var schedRow = ts.filter(function (t) {
                  return String(t.section_id) === String(s.id) &&
                    String(t.subject_name || '').toLowerCase() === sub.toLowerCase() &&
                    t.start_time && t.late_after;
                })[0];

                var cached = localSchedules[subKey] || {};
                var start = schedRow ? schedRow.start_time :
                  (cached.start_time ? cached.start_time :
                    (defaultSched && (sub.toLowerCase() === (s.subject_name || '').toLowerCase() || subjects.length === 1) ? defaultSched.start_time : null));
                var late = schedRow ? schedRow.late_after :
                  (cached.late_after ? cached.late_after :
                    (defaultSched && (sub.toLowerCase() === (s.subject_name || '').toLowerCase() || subjects.length === 1) ? defaultSched.late_after : null));
                var end = schedRow ? schedRow.end_time :
                  (cached.end_time ? cached.end_time :
                    (defaultSched && (sub.toLowerCase() === (s.subject_name || '').toLowerCase() || subjects.length === 1) ? defaultSched.end_time : null));
                var day = schedRow ? (schedRow.day || schedRow.days) :
                  (cached.day ? cached.day :
                    (defaultSched && (sub.toLowerCase() === (s.subject_name || '').toLowerCase() || subjects.length === 1) ? (defaultSched.day || defaultSched.days) : 'Monday - Friday'));

                scheduleList.push({
                  section_id: s.id,
                  section_name: s.name,
                  subject_name: sub,
                  grade_level: s.grade_level,
                  day: day || 'Monday - Friday',
                  start_time: start,
                  late_after: late,
                  end_time: end
                });
              });
            }
          });
          return scheduleList;
        });
      }

      if (method === 'PUT') {
        if (!currentUser || currentUser.role !== 'Administrator') {
          return Promise.reject(new Error('Only administrators can change schedules.'));
        }
        var sId = body.section_id || null;
        if (!sId) {
          return Promise.reject(new Error('A section-specific schedule is required.'));
        }
        var subjectName = String(body.subject_name || '').trim();
        var startT = body.start_time;
        var lateT = body.late_after;
        var endT = body.end_time;
        var dayVal = body.day || body.days || 'Monday - Friday';

        if (!startT || !lateT || !endT) {
          return Promise.reject(new Error('Day, start time, late cutoff time, and end time are required.'));
        }
        var timePattern = /^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/;
        if (!timePattern.test(startT) || !timePattern.test(lateT) || !timePattern.test(endT)) {
          return Promise.reject(new Error('Enter valid times in 24-hour format (HH:MM).'));
        }
        if (lateT.slice(0, 5) <= startT.slice(0, 5)) {
          return Promise.reject(new Error('Late cutoff time must be after the class start time.'));
        }
        if (endT.slice(0, 5) <= lateT.slice(0, 5)) {
          return Promise.reject(new Error('Class end time must be after the late cutoff time.'));
        }

        var startVal = startT.length === 5 ? startT + ':00' : startT;
        var lateVal = lateT.length === 5 ? lateT + ':00' : lateT;
        var endVal = endT.length === 5 ? endT + ':00' : endT;
        var nStart = startT.slice(0, 5);
        var nEnd   = endT.slice(0, 5);

        // Check for conflicts with other subjects in the section and assigned teacher's other classes
        var conflictCheck = Promise.all([
          SB('teacher_sections?section_id=eq.' + sId + '&is_active=eq.true&select=*'),
          SB('sections?id=eq.' + sId + '&select=name')
        ]).then(function (results) {
          var otherTs = results[0] || [];
          var secName = results[1] && results[1][0] ? results[1][0].name : 'this section';
          var teacherId = null;

          for (var i = 0; i < otherTs.length; i++) {
            var r = otherTs[i];
            var rSub = String(r.subject_name || '').trim();
            if (subjectName && rSub.toLowerCase() === subjectName.toLowerCase()) {
              teacherId = r.user_id;
              continue;
            }
            if (!r.start_time || !r.late_after) continue;
            var exStart = String(r.start_time).slice(0, 5);
            var exEnd   = r.end_time ? String(r.end_time).slice(0, 5) : String(r.late_after).slice(0, 5);
            if (nStart < exEnd && exStart < nEnd) {
              throw new Error('Schedule conflict in ' + secName + '! The time ' + nStart + ' – ' + nEnd + ' overlaps with the existing schedule for ' + rSub + ' (' + exStart + ' – ' + exEnd + '). Please choose a different time slot.');
            }
          }

          // Also check local storage schedules
          var local = getLocalSubjectSchedules();
          var prefix = String(sId) + '|';
          var keys = Object.keys(local);
          for (var k = 0; k < keys.length; k++) {
            var lKey = keys[k];
            if (lKey.indexOf(prefix) === 0) {
              var sub = lKey.slice(prefix.length);
              if (subjectName && sub.toLowerCase() === subjectName.toLowerCase()) continue;
              var lSched = local[lKey];
              if (lSched && lSched.start_time && lSched.late_after) {
                var lStart = String(lSched.start_time).slice(0, 5);
                var lEnd   = lSched.end_time ? String(lSched.end_time).slice(0, 5) : String(lSched.late_after).slice(0, 5);
                if (nStart < lEnd && lStart < nEnd) {
                  throw new Error('Schedule conflict in ' + secName + '! The time ' + nStart + ' – ' + nEnd + ' overlaps with the existing schedule for ' + sub + ' (' + lStart + ' – ' + lEnd + '). Please choose a different time slot.');
                }
              }
            }
          }

          if (teacherId) {
            return SB('teacher_sections?user_id=eq.' + encodeURIComponent(teacherId) + '&is_active=eq.true&select=*,sections(name),users(full_name)').then(function (tRows) {
              tRows = tRows || [];
              for (var t = 0; t < tRows.length; t++) {
                var tr = tRows[t];
                if (String(tr.section_id) === String(sId) && String(tr.subject_name || '').toLowerCase() === subjectName.toLowerCase()) continue;
                if (!tr.start_time || !tr.late_after) continue;
                var tStart = String(tr.start_time).slice(0, 5);
                var tEnd   = tr.end_time ? String(tr.end_time).slice(0, 5) : String(tr.late_after).slice(0, 5);
                if (nStart < tEnd && tStart < nEnd) {
                  var tTeacher = tr.users ? tr.users.full_name : 'The assigned teacher';
                  var tSec = tr.sections ? tr.sections.name : 'another section';
                  throw new Error('Teacher schedule conflict! Teacher ' + tTeacher + ' is already scheduled for ' + tr.subject_name + ' in ' + tSec + ' (' + tStart + ' – ' + tEnd + '). A teacher cannot teach multiple classes at the same time.');
                }
              }
            });
          }
        });

        return conflictCheck.then(function () {
          var tasks = [];
          if (subjectName) {
            tasks.push(persistSubjectSchedule(sId, subjectName, startVal, lateVal, endVal, dayVal));
          }

          var filter = 'attendance_schedules?section_id=eq.' + sId;
          tasks.push(SB(filter).then(function (existing) {
            var schedBody = { start_time: startVal, late_after: lateVal, end_time: endVal, day: dayVal };
            var legacySchedBody = { start_time: startVal, late_after: lateVal };
            if (existing && existing.length) {
              if (!subjectName) {
                return SB(filter, { method: 'PATCH', body: schedBody }).catch(function (err) {
                  if (/Could not find.*column|column.*does not exist/i.test(err.message || '')) {
                    return SB(filter, { method: 'PATCH', body: legacySchedBody });
                  }
                  throw err;
                });
              }
            } else {
              var postSched = Object.assign({ section_id: sId }, schedBody);
              var legacyPostSched = Object.assign({ section_id: sId }, legacySchedBody);
              return SB('attendance_schedules', { method: 'POST', body: postSched }).catch(function (err) {
                if (/Could not find.*column|column.*does not exist/i.test(err.message || '')) {
                  return SB('attendance_schedules', { method: 'POST', body: legacyPostSched });
                }
                throw err;
              });
            }
          }));

          return Promise.all(tasks).then(function () {
            logAction('SETTINGS_UPDATED', 'Schedule for section ' + sId + (subjectName ? ' (' + subjectName + ')' : '') + ': day=' + dayVal + ', start=' + startT + ', late=' + lateT + ', end=' + endT);
            return { ok: true };
          });
        });
      }

      if (method === 'DELETE') {
        if (!currentUser || currentUser.role !== 'Administrator') {
          return Promise.reject(new Error('Only administrators can remove schedules.'));
        }
        var sectionId = query.section_id;
        var subjectName = query.subject_name ? String(query.subject_name).trim() : '';
        if (!sectionId || sectionId === 'null') {
          return Promise.reject(new Error('A section-specific schedule is required.'));
        }

        if (subjectName) {
          return removeSubjectSchedule(sectionId, subjectName).then(function () {
            logAction('SETTINGS_UPDATED', 'Removed schedule for section ' + sectionId + ' (' + subjectName + ')');
            return { ok: true };
          });
        }

        var sectionFilter = 'attendance_schedules?section_id=eq.' + encodeURIComponent(sectionId);
        return SB(sectionFilter, { method: 'DELETE' }).then(function () {
          logAction('SETTINGS_UPDATED', 'Removed schedule override for section ' + sectionId);
          return { ok: true };
        });
      }
    }

    // 9. LOGS
    if (base === 'logs.php') {
      var lQuery = 'activity_logs?select=*&order=created_at.desc&limit=150';
      if (currentUser && currentUser.role === 'Teacher') {
        lQuery += '&user_id=eq.' + currentUser.user_id;
      }
      return SB(lQuery);
    }

    // 10. REPORTS
    if (base === 'reports.php') {
      var repType = query.type || 'Daily';
      var repDate = query.date || TODAY;
      var isReportTeacher = currentUser && currentUser.role === 'Teacher';
      var reportAssignments = isReportTeacher ? (currentUser.assignments || []) : [];
      var reportAssignmentId = query.assignment_id || '';
      if (isReportTeacher && reportAssignmentId &&
          !reportAssignments.some(function (assignment) {
            return String(assignment.id) === String(reportAssignmentId);
          })) {
        return Promise.reject(new Error('Access denied.'));
      }
      var reportSectionIds = reportAssignments.map(function (assignment) {
        return String(assignment.section_id);
      }).filter(function (sectionId, index, sections) {
        return sections.indexOf(sectionId) === index;
      });
      var secF = query.section_id || '';
      var exportExcel = query.export === 'excel';

      var dateA = repDate, dateB = repDate;
      if (repType === 'Weekly') {
        var d1 = new Date(repDate);
        d1.setDate(d1.getDate() - 6);
        dateA = dstr(d1);
      } else if (repType === 'Monthly') {
        dateA = repDate.slice(0, 8) + '01';
        var d2 = new Date(repDate.slice(0, 4), parseInt(repDate.slice(5, 7), 10), 0);
        dateB = repDate.slice(0, 8) + p2(d2.getDate());
      }

      var stuUrl = 'students?is_active=eq.true&select=id,student_id,full_name,sections(name)&order=full_name';
      if (isReportTeacher) {
        if (reportAssignmentId) {
          var selectedReportAssignment = reportAssignments.filter(function (assignment) {
            return String(assignment.id) === String(reportAssignmentId);
          })[0];
          stuUrl += '&section_id=eq.' + selectedReportAssignment.section_id;
        } else {
          stuUrl += reportSectionIds.length
            ? '&section_id=in.(' + reportSectionIds.join(',') + ')'
            : '&id=eq.0';
        }
      } else if (secF) {
        stuUrl += '&section_id=eq.' + secF;
      }
      if (query.student_id) stuUrl += '&id=eq.' + query.student_id;

      return Promise.all([
        SB(stuUrl),
        SB('attendance?date=gte.' + dateA + '&date=lte.' + dateB + '&select=student_id,status,assignment_id')
      ]).then(function (results) {
        var students = results[0] || [];
        var att = results[1] || [];
        if (isReportTeacher) {
          var reportAssignmentIds = reportAssignmentId
            ? [String(reportAssignmentId)]
            : reportAssignments.map(function (assignment) { return String(assignment.id); });
          att = att.filter(function (row) {
            return reportAssignmentIds.indexOf(String(row.assignment_id)) >= 0;
          });
        } else if (reportAssignmentId) {
          att = att.filter(function (row) {
            return String(row.assignment_id) === String(reportAssignmentId);
          });
        }

        var attMap = {};
        att.forEach(function (a) {
          if (!attMap[a.student_id]) attMap[a.student_id] = { Present: 0, Late: 0, Absent: 0, Excused: 0 };
          attMap[a.student_id][a.status] = (attMap[a.student_id][a.status] || 0) + 1;
        });

        var rows = students.map(function (s) {
          var c = attMap[s.id] || { Present: 0, Late: 0, Absent: 0, Excused: 0 };
          var total = c.Present + c.Late + c.Absent + c.Excused;
          var rate = total ? Math.round(((c.Present + c.Late) / total) * 100) + '%' : '—';
          return {
            student_id: s.student_id,
            full_name: s.full_name,
            section_name: s.sections ? s.sections.name : 'Unassigned',
            present: c.Present,
            late: c.Late,
            absent: c.Absent,
            excused: c.Excused,
            rate: rate
          };
        });

        if (exportExcel) {
          var csv = '\uFEFF"Attendance Report","' + repType + '","' + dateA + ' to ' + dateB + '"\n';
          csv += '"Student ID","Full Name","Section","Present","Late","Absent","Excused","Attendance Rate"\n';
          rows.forEach(function (r) {
            csv += '"' + r.student_id + '","' + r.full_name + '","' + r.section_name + '",' +
              r.present + ',' + r.late + ',' + r.absent + ',' + r.excused + ',"' + r.rate + '"\n';
          });
          var blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
          var link = document.createElement('a');
          link.href = URL.createObjectURL(blob);
          link.download = 'attendance_report_' + TODAY + '.csv';
          link.click();
          return { ok: true };
        }

        return {
          type: repType,
          date_from: dateA,
          date_to: dateB,
          rows: rows
        };
      });
    }

    // Default: forward to native fetch
    return fetch(path, opts);
  };

  console.log('✓ Supabase API Router ready (100% Serverless)');
})(window);
