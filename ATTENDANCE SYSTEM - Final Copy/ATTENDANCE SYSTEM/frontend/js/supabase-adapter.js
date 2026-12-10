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

  function SBAll(endpoint, pageSize) {
    pageSize = pageSize || 500;
    var rows = [];

    function fetchPage(offset) {
      var separator = endpoint.indexOf('?') >= 0 ? '&' : '?';
      return SB(endpoint + separator + 'limit=' + pageSize + '&offset=' + offset).then(function (page) {
        page = page || [];
        rows = rows.concat(page);
        return page.length === pageSize ? fetchPage(offset + pageSize) : rows;
      });
    }

    return fetchPage(0);
  }

  function extractAdapterFacePhotoUrl(student) {
    if (!student || typeof student !== 'object') return null;
    if (student.face_image_url) return student.face_image_url;
    if (student.photo_url) return student.photo_url;
    var raw = student.face_template_id;
    if (typeof raw === 'string' && raw.trim().charAt(0) === '{') {
      try {
        var parsed = JSON.parse(raw);
        return (parsed && parsed.photo_url) || null;
      } catch (_e) {}
    }
    return null;
  }

  function p2(n) { return ('0' + n).slice(-2); }
  function dstr(d) { return PHT.getPhilippineDate(d); }
  function todayPHT() { return PHT.getPhilippineDate(); }
  function isValidDateString(value) {
    return Boolean(PHT.parseDateString(value));
  }

  /* ---- School Year Helper (Dynamic Academic Year) ---- */
  var getCurrentSchoolYear = function (d) {
    var date = PHT.getPhilippineDate(d || new Date()).split('-');
    var year = parseInt(date[0], 10);
    var month = parseInt(date[1], 10) - 1; // 0 = Jan, 4 = May, 5 = June
    return (month >= 5) ? (year + '-' + (year + 1)) : ((year - 1) + '-' + year);
  };

  /* ---- Time Formatting Helpers (12-Hour Format) ---- */
  var formatTime12 = function (timeStr) {
    if (!timeStr || typeof timeStr !== 'string') return timeStr || '';
    var s = timeStr.trim();
    if (!s || s.toLowerCase() === 'not set' || s === '—') return timeStr;
    if (/am|pm/i.test(s)) return s;
    var match = s.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?/);
    if (!match) return timeStr;
    var h = parseInt(match[1], 10);
    var m = match[2];
    if (isNaN(h)) return timeStr;
    var ampm = h >= 12 ? 'PM' : 'AM';
    var h12 = (h % 12) || 12;
    return h12 + ':' + m + ' ' + ampm;
  };

  var timeTo24 = function (timeStr) {
    if (!timeStr) return '';
    var s = String(timeStr).trim();
    var match = s.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm)?$/i);
    if (!match) return s;
    var h = parseInt(match[1], 10);
    var m = match[2];
    var ampm = match[4] ? match[4].toUpperCase() : null;
    if (ampm) {
      if (ampm === 'PM' && h < 12) h += 12;
      if (ampm === 'AM' && h === 12) h = 0;
    }
    return (h < 10 ? '0' : '') + h + ':' + m;
  };

  /* ---- Email Validation Helper ---- */
  function validateEmailFormat(email) {
    if (!email || typeof email !== 'string') {
      return { valid: false, error: 'Email Address is required.' };
    }
    var cleaned = email.trim();
    if (!cleaned) {
      return { valid: false, error: 'Email Address is required.' };
    }
    if (/\s/.test(cleaned)) {
      return { valid: false, error: 'Email address cannot contain spaces.' };
    }
    if (cleaned.indexOf('@') === -1) {
      return { valid: false, error: 'Email address must contain an "@" symbol (e.g., juan.delacruz@gmail.com).' };
    }
    var atParts = cleaned.split('@');
    if (atParts.length !== 2) {
      return { valid: false, error: 'Email address must contain exactly one "@" symbol.' };
    }
    var local = atParts[0];
    var domain = atParts[1];

    if (!local) {
      return { valid: false, error: 'Email address is missing a username before the "@" (e.g., juan.delacruz@gmail.com).' };
    }
    if (/^\.|\.$|\.{2,}/.test(local)) {
      return { valid: false, error: 'Email username cannot start, end, or contain consecutive dots.' };
    }
    var localRegex = /^[a-zA-Z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-zA-Z0-9!#$%&'*+/=?^_`{|}~-]+)*$/;
    if (!localRegex.test(local)) {
      return { valid: false, error: 'Email username contains invalid characters.' };
    }

    if (!domain) {
      return { valid: false, error: 'Email address is missing a domain name after the "@" (e.g., gmail.com).' };
    }
    if (domain.indexOf('.') === -1) {
      return { valid: false, error: 'Email address domain must include an extension (e.g., .com, .ph, .edu.ph).' };
    }
    if (/^\.|\.$|\.{2,}/.test(domain)) {
      return { valid: false, error: 'Email domain cannot start, end, or contain consecutive dots.' };
    }

    var domainParts = domain.split('.');
    var tld = domainParts[domainParts.length - 1];
    if (!/^[a-zA-Z]{2,24}$/.test(tld)) {
      return { valid: false, error: 'Email domain extension ".' + tld + '" is invalid. It must contain at least 2 letters (e.g., .com, .ph).' };
    }

    for (var i = 0; i < domainParts.length; i++) {
      var part = domainParts[i];
      if (!part || !/^[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?$/.test(part)) {
        return { valid: false, error: 'Email domain contains invalid characters or hyphens.' };
      }
    }

    var comprehensiveRegex = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*\.[a-zA-Z]{2,}$/;
    if (!comprehensiveRegex.test(cleaned)) {
      return { valid: false, error: 'Please enter a valid email address (e.g., juan.delacruz@gmail.com).' };
    }

    return { valid: true, email: cleaned.toLowerCase() };
  }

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

  function getTeacherSchedule(userId, fallbackAssignments) {
    if (!userId) {
      if (Array.isArray(fallbackAssignments)) return Promise.resolve(fallbackAssignments);
      var user = null;
      try { user = JSON.parse(sessionStorage.getItem('att_user')); } catch (e) {}
      if (user && user.user_id) userId = user.user_id;
      else return Promise.resolve(fallbackAssignments || []);
    }
    return Promise.all([
      SB('teacher_sections?user_id=eq.' + encodeURIComponent(userId) +
        '&is_active=eq.true&select=*,sections(name,grade_level)&order=section_id'),
      SB('attendance_schedules?select=*')
    ]).then(function (results) {
      var rows = results[0] || [];
      var schs = results[1] || [];
      var localSchedules = getLocalSubjectSchedules();
      var assignments = rows.map(function (assignment) {
        var defaultSched = schs.filter(function (sc) { return sc.section_id === assignment.section_id; })[0];
        var cacheKey = String(assignment.section_id) + '|' + String(assignment.subject_name || '').trim().toLowerCase();
        var cached = localSchedules[cacheKey] || {};
        return {
          id: assignment.id,
          assignment_id: assignment.id,
          section_id: assignment.section_id,
          section_name: assignment.sections ? assignment.sections.name : 'Assigned Section',
          grade_level: assignment.sections ? assignment.sections.grade_level : '',
          subject_name: assignment.subject_name || '',
          day: assignment.day || (defaultSched ? (defaultSched.day || defaultSched.days) : null) || cached.day || 'Monday - Friday',
          start_time: assignment.start_time || (defaultSched ? defaultSched.start_time : null) || cached.start_time || null,
          late_after: assignment.late_after || (defaultSched ? defaultSched.late_after : null) || cached.late_after || null,
          end_time: assignment.end_time || (defaultSched ? defaultSched.end_time : null) || cached.end_time || null
        };
      });
      if (assignments.length) {
        try {
          var u = JSON.parse(sessionStorage.getItem('att_user') || '{}');
          if (u && u.role === 'Teacher') {
            u.assignments = assignments;
            sessionStorage.setItem('att_user', JSON.stringify(u));
          }
        } catch (e) {}
      }
      return assignments;
    }).catch(function (error) {
      console.error('Failed to load teacher assignments and schedules from Supabase:', error);
      throw error;
    });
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
              body: { start_time: null, late_after: null, end_time: null }
            });
          }
        }));
      }
    }).catch(function (err) {
      console.warn('Could not remove schedule from teacher_sections:', err);
    });
  }

  function getPreservedAttendanceRecords() {
    try {
      var raw = localStorage.getItem('preserved_attendance_history');
      return raw ? JSON.parse(raw) : [];
    } catch (e) {
      return [];
    }
  }

  function savePreservedAttendanceRecords(records) {
    try {
      localStorage.setItem('preserved_attendance_history', JSON.stringify(records || []));
    } catch (e) {}
  }

  function getLocalStudentGenders() {
    try {
      return JSON.parse(localStorage.getItem('att_student_genders') || '{}');
    } catch (e) {
      return {};
    }
  }

  function setLocalStudentGender(studentIdOrCode, gender) {
    if (!studentIdOrCode || !gender) return;
    try {
      var genders = getLocalStudentGenders();
      genders[String(studentIdOrCode)] = gender;
      localStorage.setItem('att_student_genders', JSON.stringify(genders));
    } catch (e) {}
  }

  function normalizeStudentGender(value) {
    var gender = String(value || '').trim().toLowerCase();
    if (gender === 'm' || gender === 'male') return 'Male';
    if (gender === 'f' || gender === 'female') return 'Female';
    return '';
  }

  // Maps an action string to one of the 7 approved log categories.
  // Returns null for excluded actions (login, logout, navigation, system).
  function getLogCategory(action, storedCategory) {
    var existingCategory = String(storedCategory || '').trim().toLowerCase();
    if (existingCategory === 'attendance correction or manual modification' ||
        existingCategory === 'manual attendance modification') {
      return 'Manual Attendance Modification';
    }
    if (existingCategory === 'student registration and modification') {
      return 'Student Registration and Modification';
    }
    if (existingCategory === 'account creation and modification') {
      return 'Account Creation and Modification';
    }
    if (existingCategory === 'facial and fingerprint registration') {
      return 'Facial and Fingerprint Registration';
    }
    if (existingCategory === 'schedule creation and modification') {
      return 'Schedule Creation and Modification';
    }
    if (existingCategory === 'device connection and disconnection') {
      return 'Device Connection and Disconnection';
    }
    if (existingCategory === 'attendance report generation') {
      return 'Attendance Report Generation';
    }

    if (!action) return null;
    var a = String(action).toUpperCase();
    // Account Creation and Modification
    if (/^ACCOUNT_/.test(a) || a === 'PASSWORD_RESET' || a === 'ASSIGNMENTS_UPDATED' || a.indexOf('TEACHER') >= 0) {
      return 'Account Creation and Modification';
    }
    // Student Registration and Modification
    if (/^STUDENT_/.test(a)) {
      return 'Student Registration and Modification';
    }
    // Facial and Fingerprint Registration
    if (a === 'REGISTER_FACIAL' || a === 'REGISTER_FINGERPRINT' ||
        a === 'FACE_REGISTERED' || a === 'FINGERPRINT_REGISTERED' ||
        a === 'REGISTER_FACE' || a === 'REGISTER_FP' ||
        a.indexOf('FACIAL') >= 0 || a.indexOf('FINGERPRINT') >= 0 || a.indexOf('BIOMETRIC') >= 0) {
      return 'Facial and Fingerprint Registration';
    }
    // Manual Attendance Modification
    if (/^ATTENDANCE_/.test(a)) {
      return 'Manual Attendance Modification';
    }
    // Schedule Creation and Modification
    if (/^SCHEDULE_/.test(a) || /^SETTINGS_/.test(a) ||
        /^SECTION_/.test(a) || /^SUBJECT_/.test(a)) {
      return 'Schedule Creation and Modification';
    }
    // Device Connection and Disconnection
    if (/^DEVICE_/.test(a)) {
      return 'Device Connection and Disconnection';
    }
    // Attendance Report Generation
    if (/^REPORT_/.test(a) ||
        a === 'EXPORTED EXCEL' ||
        a === 'GENERATED REPORT' ||
        a === 'COPIED EXCEL DATA') {
      return 'Attendance Report Generation';
    }
    // Exclude everything else (login, logout, navigation, system)
    return null;
  }

  // Activity logger helper with deduplication
  var lastLoggedAction = { key: '', time: 0 };
  function logAction(action, details, result, explicitCat) {
    var user = null;
    try { user = JSON.parse(sessionStorage.getItem('att_user')); } catch (e) {}
    var userLabel = user ? (user.full_name || user.username) : 'System Administrator';
    var userId = user ? (user.user_id || user.id) : null;
    var userRole = user ? (user.role || 'Administrator') : 'Administrator';
    var cat = explicitCat || getLogCategory(action);
    var resStatus = result || 'Success';

    // Prevent duplicate activity log entries within 4 seconds
    var now = Date.now();
    var dedupKey = String(action) + '|' + String(details) + '|' + String(userId) + '|' + String(resStatus);
    if (lastLoggedAction.key === dedupKey && (now - lastLoggedAction.time) < 4000) {
      return Promise.resolve();
    }
    lastLoggedAction = { key: dedupKey, time: now };

    return SB('activity_logs', {
      method: 'POST',
      body: {
        user_id: userId,
        user_label: userLabel,
        role: userRole,
        action: action,
        category: cat || 'Account Creation and Modification',
        details: details || '',
        result: resStatus
      }
    }).catch(function (err) {
      console.warn('[Activity Log Insert Warning]', err);
    });
  }

  global.logAction = logAction;

  global.logAttendanceReportActivity = function (action) {
    var user = null;
    try { user = JSON.parse(sessionStorage.getItem('att_user')); } catch (e) {}
    var token = user && (user.auth_access_token || user.token);
    var headers = { 'Content-Type': 'application/json' };
    if (token) {
      headers.Authorization = 'Bearer ' + token;
      headers['X-Session-Token'] = token;
    }

    return fetch('/api/activity-logs/attendance-report', {
      method: 'POST',
      credentials: 'include',
      headers: headers,
      body: JSON.stringify({ action: action })
    }).then(function (response) {
      return response.text().then(function (text) {
        var data = null;
        if (text) {
          try { data = JSON.parse(text); } catch (error) {
            throw new Error('The activity log endpoint returned an invalid response.');
          }
        }
        if (!response.ok) {
          throw new Error(data && data.error
            ? data.error
            : 'Unable to record the attendance report activity (' + response.status + ').');
        }
        return data;
      });
    });
  };

  function recordLocalReportActivity(action) {
    return global.logAttendanceReportActivity(action).catch(function (error) {
      console.warn('[Activity Log] Attendance report logging failed:', error.message);
    });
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
          !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(late) || late < start) {
        throw new Error('Each assignment needs a section, subject, and valid schedule with the late time at or after the start time.');
      }
      if (end && !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(end)) {
        throw new Error('End time must be a valid time.');
      }
      if (end && end <= late) {
        throw new Error('End time must be after the late cutoff time.');
      }
      if (seen[key]) throw new Error('Duplicate section and subject assignments are not allowed.');
      seen[key] = true;
    });

    // Helper: parse days string into array
    function parseDays(val) {
      if (!val) return ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];
      if (Array.isArray(val)) return val;
      var str = String(val).toLowerCase();
      if (str.indexOf('monday - sunday') >= 0 || str.indexOf('monday to sunday') >= 0) {
        return ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
      }
      if (str.indexOf('monday - friday') >= 0 || str.indexOf('monday to friday') >= 0) {
        return ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];
      }
      var all = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
      var found = [];
      all.forEach(function (day) { if (str.indexOf(day.toLowerCase()) >= 0) found.push(day); });
      return found.length ? found : ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];
    }
    function daysOverlap(d1, d2) {
      if (!d1 || !d2) return true;
      var a = parseDays(d1), b = parseDays(d2);
      return a.some(function (day) { return b.indexOf(day) >= 0; });
    }

    // Pairwise overlap check among the teacher's assignments
    for (var i = 0; i < assignments.length; i++) {
      var a1 = assignments[i];
      var s1 = String(a1.start_time || '').slice(0, 5);
      var e1 = String(a1.end_time || a1.late_after || '').slice(0, 5);
      for (var j = i + 1; j < assignments.length; j++) {
        var a2 = assignments[j];
        var s2 = String(a2.start_time || '').slice(0, 5);
        var e2 = String(a2.end_time || a2.late_after || '').slice(0, 5);
        if (!daysOverlap(a1.day, a2.day)) continue;
        if (s1 < e2 && s2 < e1) {
          if (String(a1.section_id) === String(a2.section_id)) {
            throw new Error('Schedule conflict! ' + a1.subject_name + ' (' + formatTime12(s1) + ' – ' + formatTime12(e1) + ') overlaps with ' + a2.subject_name + ' (' + formatTime12(s2) + ' – ' + formatTime12(e2) + '). Please choose different time slots.');
          } else {
            throw new Error('Teacher schedule conflict! ' + a1.subject_name + ' (' + formatTime12(s1) + ' – ' + formatTime12(e1) + ') overlaps with ' + a2.subject_name + ' (' + formatTime12(s2) + ' – ' + formatTime12(e2) + '). A teacher cannot be scheduled for multiple classes at the same time.');
          }
        }
      }
    }

    var sectionIds = assignments.map(function (assignment) { return assignment.section_id; })
      .filter(function (id, index, ids) { return ids.indexOf(id) === index; });
    // Build a set of subject names being submitted so we can skip them in conflict checks
    var submittedSubjectKeys = {};
    assignments.forEach(function (a) {
      submittedSubjectKeys[String(a.section_id) + '|' + String(a.subject_name || '').trim().toLowerCase()] = true;
    });
    var subjectLookups = assignments.length
      ? Promise.all([
        SB('sections?id=in.(' + sectionIds.map(encodeURIComponent).join(',') + ')&select=id,name,grade_level'),
        SB('section_subjects?section_id=in.(' + sectionIds.map(encodeURIComponent).join(',') +
          ')&select=section_id,grade_subjects(grade_level,subject_name)'),
        SB('teacher_sections?section_id=in.(' + sectionIds.map(encodeURIComponent).join(',') +
          ')&is_active=eq.true&user_id=neq.' + encodeURIComponent(userId) +
          '&select=section_id,subject_name,start_time,late_after,end_time,day,user_id')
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
        var aEnd   = String(assignment.end_time || assignment.late_after || '').slice(0, 5);
        for (var os = 0; os < otherSchedules.length; os++) {
          var oRow = otherSchedules[os];
          // Skip placeholder rows (user_id=1)
          if (String(oRow.user_id) === '1') continue;
          // Skip subjects that are being submitted in this save (we already checked pairwise above)
          var oKey = String(oRow.section_id) + '|' + String(oRow.subject_name || '').trim().toLowerCase();
          if (submittedSubjectKeys[oKey]) continue;
          if (String(oRow.section_id) === String(assignment.section_id) &&
              String(oRow.subject_name || '').toLowerCase() !== String(assignment.subject_name || '').toLowerCase() &&
              oRow.start_time && oRow.late_after) {
            var oStart = String(oRow.start_time).slice(0, 5);
            var oEnd   = String(oRow.end_time || oRow.late_after).slice(0, 5);
            if (!daysOverlap(assignment.day, oRow.day)) continue;
            if (aStart < oEnd && oStart < aEnd) {
              throw new Error('Schedule conflict in ' + (section.name || 'this section') + '! ' +
                assignment.subject_name + ' (' + formatTime12(aStart) + ' – ' + formatTime12(aEnd) + ') overlaps with the existing schedule for ' +
                oRow.subject_name + ' (' + formatTime12(oStart) + ' – ' + formatTime12(oEnd) + '). Please choose a different time slot.');
            }
          }
        }
      });

      return SB('teacher_sections?user_id=eq.' + encodeURIComponent(userId) +
          '&select=id,section_id,subject_name,is_active').then(function (existing) {
          existing = existing || [];
          // Deactivate all current assignments for this teacher first
          return SB('teacher_sections?user_id=eq.' + encodeURIComponent(userId), {
            method: 'PATCH',
            body: { is_active: false }
          }).then(function () {
            // Also clean up any user_id=1 placeholder rows for the sections/subjects being assigned
            var cleanupPromises = assignments.map(function (assignment) {
              var subjectName = String(assignment.subject_name).trim();
              return SB('teacher_sections?user_id=eq.1&section_id=eq.' + encodeURIComponent(assignment.section_id) +
                '&subject_name=eq.' + encodeURIComponent(subjectName), { method: 'DELETE' }).catch(function () { /* ignore */ });
            });
            return Promise.all(cleanupPromises).then(function () {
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
            }); // end Promise.all cleanup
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

    var sessionAccessToken = currentUser && (currentUser.auth_access_token || currentUser.token);
    var hasExpressSession = Boolean(
      currentUser &&
      typeof currentUser.token === 'string' &&
      currentUser.token.split('.').length === 2
    );
    var isHttpOrigin = typeof global.location === 'object' &&
      /^https?:$/i.test(global.location.protocol || '');
    var apiBase = (typeof global.location === 'object' &&
      (global.location.port === '5500' || global.location.port === '5501'))
      ? 'http://localhost:3000'
      : '';
    var scheduleWrite = base === 'schedule.php' && method !== 'GET';
    var sectionCreate = base === 'sections.php' && method !== 'GET';
    var archiveRequest = base === 'archive' || base === 'archive.php' || base.indexOf('archive/') === 0;
    var adminSoftDelete = method === 'DELETE' && (base === 'students.php' || base === 'users.php' || base === 'sections.php' || base === 'devices.php');
    var assignmentScheduleWrite = base === 'users.php' &&
      ['POST', 'PUT', 'PATCH'].indexOf(method) >= 0 &&
      body && Array.isArray(body.assignments);
    var useBackendApi = scheduleWrite || sectionCreate || archiveRequest || adminSoftDelete || assignmentScheduleWrite ||
      (hasExpressSession && isHttpOrigin) ||
      (currentUser && currentUser.token &&
        !(typeof sessionAccessToken === 'string' && sessionAccessToken.split('.').length === 3));

    function handleSupabaseArchive() {
      var isAdmin = currentUser && String(currentUser.role || '').toLowerCase() === 'administrator';
      if (!isAdmin) return Promise.reject(new Error('Forbidden: Administrator access required.'));
      var actorLabel = (currentUser && (currentUser.full_name || currentUser.username || currentUser.email)) || 'System Administrator';

      if (method === 'GET' && (base === 'archive' || base === 'archive.php')) {
        var typeFilter = String(query.type || 'All').trim();
        var searchQ = String(query.q || '').trim().toLowerCase();
        return Promise.all([
          SB('archived_students?select=*').catch(function () { return []; }),
          SB('archived_users?select=*').catch(function () { return []; }),
          SB('archived_sections?select=*').catch(function () { return []; }),
          SB('section_subjects?select=*&is_archived=eq.true').catch(function () { return []; }),
          SB('grade_subjects?select=id,subject_name,grade_level').catch(function () { return []; }),
          SB('devices?select=*&is_archived=eq.true').catch(function () { return []; }),
          SB('sections?select=id,name,grade_level,school_year').catch(function () { return []; })
        ]).then(function (res) {
          var students = res[0] || [];
          var users = res[1] || [];
          var sections = res[2] || [];
          var secSubjects = res[3] || [];
          var gradeSubjects = res[4] || [];
          var devices = res[5] || [];
          var allSections = res[6] || [];

          var sectionById = {};
          allSections.forEach(function (s) { sectionById[String(s.id)] = s; });
          sections.forEach(function (s) { sectionById[String(s.id)] = s; });
          var archivedSecIds = {};
          sections.forEach(function (s) { archivedSecIds[String(s.id)] = true; });
          var gsById = {};
          gradeSubjects.forEach(function (gs) { gsById[String(gs.id)] = gs; });

          var items = [];
          students.forEach(function (stu) {
            var sec = stu.section_id ? sectionById[String(stu.section_id)] : null;
            var secLabel = sec ? (sec.name + (sec.grade_level ? ' (' + sec.grade_level + ')' : '')) : 'Unassigned';
            items.push({
              id: 'student:' + stu.id,
              entity: 'student',
              record_id: stu.id,
              record_type: 'Students',
              record_name: (stu.full_name || 'Student') + (stu.student_id ? ' (' + stu.student_id + ')' : ''),
              details: 'Section: ' + secLabel,
              archived_at: stu.archived_at || stu.updated_at || stu.created_at || null,
              archived_by: stu.archived_by || 'Administrator'
            });
          });
          users.forEach(function (u) {
            if (String(u.role || '').toLowerCase() === 'administrator') return;
            items.push({
              id: 'teacher:' + u.id,
              entity: 'teacher',
              record_id: u.id,
              record_type: 'Teachers',
              record_name: (u.full_name || u.username || 'Teacher') + (u.email ? ' (' + u.email + ')' : ''),
              details: 'Role: ' + (u.role || 'Teacher'),
              archived_at: u.archived_at || u.updated_at || u.created_at || null,
              archived_by: u.archived_by || 'Administrator'
            });
          });
          sections.forEach(function (sec) {
            items.push({
              id: 'section:' + sec.id,
              entity: 'section',
              record_id: sec.id,
              record_type: 'Classes',
              record_name: sec.name + (sec.subject_name ? ' — ' + sec.subject_name : ''),
              details: (sec.grade_level || 'Class') + (sec.school_year ? ' (' + sec.school_year + ')' : ''),
              archived_at: sec.archived_at || sec.created_at || null,
              archived_by: sec.archived_by || 'Administrator'
            });
          });
          secSubjects.forEach(function (link) {
            if (archivedSecIds[String(link.section_id)]) return;
            var parentSec = sectionById[String(link.section_id)];
            var gs = gsById[String(link.grade_subject_id)];
            var subLabel = (gs && gs.subject_name) || link.subject_key || 'Subject';
            var secLabel = parentSec ? parentSec.name : ('Section #' + link.section_id);
            var compositeId = link.section_id + '::' + encodeURIComponent(String(link.subject_key || ''));
            items.push({
              id: 'section_subject:' + compositeId,
              entity: 'section_subject',
              record_id: compositeId,
              record_type: 'Classes',
              record_name: secLabel + ' — ' + subLabel,
              details: parentSec && parentSec.grade_level ? (parentSec.grade_level + (parentSec.school_year ? ' (' + parentSec.school_year + ')' : '')) : 'Class Subject',
              archived_at: link.archived_at || null,
              archived_by: link.archived_by || 'Administrator'
            });
          });
          devices.forEach(function (dev) {
            items.push({
              id: 'device:' + dev.id,
              entity: 'device',
              record_id: dev.id,
              record_type: 'Devices',
              record_name: (dev.name || 'IoT Device') + (dev.device_code ? ' (' + dev.device_code + ')' : ''),
              details: dev.location ? ('Location: ' + dev.location) : 'IoT Device',
              archived_at: dev.archived_at || dev.created_at || null,
              archived_by: dev.archived_by || 'Administrator'
            });
          });

          var filtered = items.filter(function (item) {
            if (typeFilter && typeFilter.toLowerCase() !== 'all' && item.record_type.toLowerCase() !== typeFilter.toLowerCase()) {
              return false;
            }
            if (searchQ) {
              var hay = [item.record_name, item.record_type, item.details, item.archived_by].join(' ').toLowerCase();
              if (hay.indexOf(searchQ) < 0) return false;
            }
            return true;
          });
          filtered.sort(function (a, b) {
            return (b.archived_at ? Date.parse(b.archived_at) : 0) - (a.archived_at ? Date.parse(a.archived_at) : 0);
          });
          return { rows: filtered, total: filtered.length };
        });
      }

      var restoreMatch = base.match(/^archive\/([^/]+)\/([^/]+)\/restore$/);
      var deleteMatch = base.match(/^archive\/([^/]+)\/([^/]+)$/);
      var entity = restoreMatch ? decodeURIComponent(restoreMatch[1]) : (deleteMatch ? decodeURIComponent(deleteMatch[1]) : (query.entity || ''));
      var rawId = restoreMatch ? decodeURIComponent(restoreMatch[2]) : (deleteMatch ? decodeURIComponent(deleteMatch[2]) : (query.id || ''));
      var restorePatch = { is_archived: false, archived_at: null, archived_by: null };

      if (restoreMatch || (method === 'POST' && query.action === 'restore')) {
        if (entity === 'student') {
          return SB('rpc/restore_student_tx', { method: 'POST', body: { p_id: Number(rawId) } })
            .then(function () { return recordActivity('RESTORE_STUDENT', 'Restored student record #' + rawId + ' from Archive.', 'Student Registration and Modification', actorLabel); })
            .then(function () { return { ok: true, message: 'Student restored successfully.' }; });
        }
        if (entity === 'teacher') {
          return SB('rpc/restore_teacher_tx', { method: 'POST', body: { p_id: Number(rawId) } })
            .then(function () { return recordActivity('RESTORE_TEACHER', 'Restored teacher account #' + rawId + ' from Archive.', 'Account Creation and Modification', actorLabel); })
            .then(function () { return { ok: true, message: 'Teacher account restored successfully.' }; });
        }
        if (entity === 'section') {
          return SB('rpc/restore_section_tx', { method: 'POST', body: { p_id: Number(rawId) } })
            .then(function () { return recordActivity('RESTORE_CLASS', 'Restored class #' + rawId + ' from Archive.', 'Schedule Creation and Modification', actorLabel); })
            .then(function () { return { ok: true, message: 'Class restored successfully.' }; });
        }
        if (entity === 'section_subject') {
          var sep = rawId.indexOf('::');
          var secId = sep > 0 ? rawId.slice(0, sep) : rawId;
          var subKey = sep > 0 ? decodeURIComponent(rawId.slice(sep + 2)) : '';
          return SB('section_subjects?section_id=eq.' + encodeURIComponent(secId) + '&subject_key=eq.' + encodeURIComponent(subKey), { method: 'PATCH', body: restorePatch })
            .then(function () { return { ok: true, message: 'Class subject restored successfully.' }; });
        }
        if (entity === 'device') {
          return SB('devices?id=eq.' + encodeURIComponent(rawId), { method: 'PATCH', body: restorePatch })
            .then(function () { return { ok: true, message: 'Device restored successfully.' }; });
        }
      }

      if (method === 'DELETE' && (deleteMatch || base === 'archive.php' || base === 'archive')) {
        if (entity === 'student') {
          return SB('archived_attendance?student_id=eq.' + encodeURIComponent(rawId), { method: 'DELETE' }).catch(function () {})
            .then(function () { return SB('archived_students?id=eq.' + encodeURIComponent(rawId), { method: 'DELETE' }); })
            .then(function () { return { ok: true, message: 'Student permanently deleted.' }; });
        }
        if (entity === 'teacher') {
          return SB('archived_teacher_sections?user_id=eq.' + encodeURIComponent(rawId), { method: 'DELETE' }).catch(function () {})
            .then(function () { return SB('archived_users?id=eq.' + encodeURIComponent(rawId), { method: 'DELETE' }); })
            .then(function () { return { ok: true, message: 'Teacher account permanently deleted.' }; });
        }
        if (entity === 'section') {
          return SB('archived_section_subjects?section_id=eq.' + encodeURIComponent(rawId), { method: 'DELETE' }).catch(function () {})
            .then(function () { return SB('archived_teacher_sections?section_id=eq.' + encodeURIComponent(rawId), { method: 'DELETE' }).catch(function () {}); })
            .then(function () { return SB('archived_sections?id=eq.' + encodeURIComponent(rawId), { method: 'DELETE' }); })
            .then(function () { return { ok: true, message: 'Class permanently deleted.' }; });
        }
        if (entity === 'section_subject') {
          var sepD = rawId.indexOf('::');
          var secIdD = sepD > 0 ? rawId.slice(0, sepD) : rawId;
          var subKeyD = sepD > 0 ? decodeURIComponent(rawId.slice(sepD + 2)) : '';
          return SB('section_subjects?section_id=eq.' + encodeURIComponent(secIdD) + '&subject_key=eq.' + encodeURIComponent(subKeyD) + '&is_archived=eq.true', { method: 'DELETE' })
            .then(function () { return { ok: true, message: 'Class subject permanently deleted.' }; });
        }
        if (entity === 'device') {
          return SB('devices?id=eq.' + encodeURIComponent(rawId) + '&is_archived=eq.true', { method: 'DELETE' })
            .then(function () { return { ok: true, message: 'Device permanently deleted.' }; });
        }
      }

      return Promise.reject(new Error('Unsupported archive operation.'));
    }

    if (useBackendApi) {
      var apiToken = (currentUser && currentUser.token) || sessionAccessToken;
      if (!apiToken) return Promise.reject(new Error('Unauthorized'));
      var apiPath = String(path || '').replace(/^\/?api\//, '').replace(/^\//, '');
      var headers = Object.assign({}, opts.headers || {}, {
        Authorization: 'Bearer ' + apiToken,
        'X-Session-Token': apiToken
      });
      if (opts.body && !headers['Content-Type'] && !headers['content-type']) {
        headers['Content-Type'] = 'application/json';
      }
      var requestBody = opts.body;
      if (requestBody && typeof requestBody !== 'string') {
        requestBody = JSON.stringify(requestBody);
      }
      return fetch(apiBase + '/api/' + apiPath, {
        method: method,
        headers: headers,
        body: requestBody
      }).then(function (response) {
        return response.text().then(function (text) {
          var data = text;
          var contentType = response.headers && response.headers.get
            ? response.headers.get('content-type') || ''
            : '';
          if (text && contentType.indexOf('json') >= 0) {
            try { data = JSON.parse(text); } catch (error) {
              throw new Error('The server returned an invalid JSON response.');
            }
          }
          if (!response.ok) {
            if (response.status === 404 && archiveRequest) {
              return handleSupabaseArchive();
            }
            var message = data && typeof data === 'object'
              ? (data.error || data.message)
              : '';
            if (response.status === 401) {
              sessionStorage.clear();
              global.location.href = 'login.html';
            }
            throw new Error(message || 'Server request failed (' + response.status + ').');
          }
          if (base === 'reports.php' && query.export === 'excel' && typeof data === 'string') {
            var reportBlob = new Blob([data], { type: 'text/csv;charset=utf-8;' });
            var reportLink = document.createElement('a');
            reportLink.href = URL.createObjectURL(reportBlob);
            reportLink.download = 'attendance_report_' + todayPHT() + '.csv';
            reportLink.click();
            URL.revokeObjectURL(reportLink.href);
            return { ok: true };
          }
          return data;
        });
      });
    }

    if (archiveRequest) {
      return handleSupabaseArchive();
    }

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
      if (query.date && !isValidDateString(query.date)) {
        return Promise.reject(new Error('date must be a valid YYYY-MM-DD date.'));
      }
      var isTeacher = currentUser && currentUser.role === 'Teacher';
      var teacherId = currentUser ? (currentUser.user_id || currentUser.id) : null;
      var teacherAssignmentsPromise = (isTeacher && teacherId)
        ? SB('teacher_sections?user_id=eq.' + encodeURIComponent(teacherId) +
            '&is_active=eq.true&select=id,section_id,subject_name,day,start_time,late_after,end_time,sections(id,name,grade_level)&order=id')
            .then(function (rows) {
              if (rows && rows.length) {
                return rows.map(function (ts) {
                  return {
                    id: ts.id,
                    section_id: ts.section_id,
                    section_name: ts.sections ? ts.sections.name : '',
                    subject_name: ts.subject_name || '',
                    day: ts.day || 'Monday - Friday',
                    start_time: ts.start_time,
                    late_after: ts.late_after,
                    end_time: ts.end_time || null
                  };
                });
              }
              return currentUser.assignments || [];
            })
        : Promise.resolve(currentUser ? (currentUser.assignments || []) : []);

      return teacherAssignmentsPromise.then(function (teacherAssignments) {
        teacherAssignments = teacherAssignments || [];
        var teacherAssignmentIds = teacherAssignments.map(function (assignment) { return assignment.id; });
        var teacherSectionIds = teacherAssignments.map(function (assignment) { return assignment.section_id; });
        teacherSectionIds = teacherSectionIds.filter(function (sectionId, index) {
          return sectionId && teacherSectionIds.indexOf(sectionId) === index;
        });

        var stuQuery = 'students?is_active=eq.true&select=id,student_id,full_name,gender,section_id,face_registered,fingerprint_registered,fingerprint_id,fingerprint_template_id,sections(name)&order=full_name,id';
        if (isTeacher) {
          stuQuery += teacherSectionIds.length
            ? '&section_id=in.(' + teacherSectionIds.join(',') + ')'
            : '&id=eq.0';
        }

        var today = todayPHT();
        var targetDate = query.date || today;
        var isTargetToday = (targetDate === today);
        var isFuture = targetDate > today;

        var sevenDays = [];
        var curDate = targetDate;
        while (sevenDays.length < 7) {
          sevenDays.unshift(curDate);
          curDate = PHT.addDays(curDate, -1);
        }
        var earliestDate = sevenDays[0];
        var weekAttQuery = 'attendance?date=gte.' + earliestDate + '&date=lte.' + targetDate + '&select=id,student_id,assignment_id,date,status&order=id';
        if (isTeacher && teacherAssignmentIds.length) {
          weekAttQuery += '&assignment_id=in.(' + teacherAssignmentIds.join(',') + ')';
        }

        var attQuery = isFuture
          ? Promise.resolve([])
          : SBAll('attendance?date=eq.' + targetDate + '&select=*,students(full_name,student_id,section_id,sections(name,subject_name)),teacher_sections(subject_name)&order=time_in.desc,id.desc');
        var devQuery = 'devices?select=*&order=name';
        var logQuery = 'activity_logs?select=*&order=created_at.desc&limit=30';
        var schRequest = isTeacher
          ? getTeacherSchedule(currentUser ? (currentUser.user_id || currentUser.id) : null, teacherAssignments)
          : SB('attendance_schedules?select=*');

        return Promise.all([
          SBAll(stuQuery),
          attQuery,
          SB(devQuery),
          SB(logQuery),
          schRequest,
          SB('users?role=eq.Teacher&is_active=eq.true&select=id'),
          isFuture ? Promise.resolve([]) : SBAll(weekAttQuery),
          !isTeacher ? SB('sections?select=id,name,subject_name&order=name') : Promise.resolve([]),
          !isTeacher ? SB('section_subjects?select=section_id,grade_subject_id,subject_key,is_archived') : Promise.resolve([]),
          !isTeacher ? SB('grade_subjects?select=id,grade_level,subject_name&order=subject_name') : Promise.resolve([]),
          !isTeacher ? SB('teacher_sections?is_active=eq.true&select=id,section_id,subject_name,day,start_time,end_time') : Promise.resolve([])
        ]).then(function (results) {
          var students = results[0] || [];
          var attendanceToday = results[1] || [];
          var devices = results[2] || [];
          var logs = results[3] || [];
          var schedules = results[4] || [];
          var teachers = results[5] || [];
          var weekAttendance = results[6] || [];
          var allSections = results[7] || [];
          var allSectionSubjects = results[8] || [];
          var allGradeSubjects = results[9] || [];
          var allTeacherSections = results[10] || [];

          // Deduplicate students so each unique student assigned to the teacher is counted only once
          var uniqueStudentsMap = {};
          var uniqueStudents = [];
          students.forEach(function (s) {
            var sKey = String(s.id || s.student_id);
            if (sKey && !uniqueStudentsMap[sKey]) {
              uniqueStudentsMap[sKey] = true;
              uniqueStudents.push(s);
            }
          });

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
                assignment_id: assignment.id,
                section_id: assignment.section_id,
                full_name: student.full_name,
                section_name: student.sections ? student.sections.name : assignment.section_name,
                subject_name: assignment.subject_name,
                status: attByStudent[assignment.id + '|' + student.id] || null
              });
            });
            return items;
          }, []) : students.map(function (s) {
            return {
              id: s.id,
              full_name: s.full_name,
              section_name: s.sections ? s.sections.name : '',
              status: attByStudent[s.id] || null
            };
          });

          (isTeacher ? uniqueStudents : students).forEach(function (s) {
            if (s.face_registered) faceCount++;
            if (s.fingerprint_registered) fpCount++;
          });

          // Unique active students assigned to the logged-in teacher
          var totalStu = isTeacher ? uniqueStudents.length : students.length;

          var scannedStudentIds = {};
          attendanceToday.forEach(function (a) {
            if (a.student_id) scannedStudentIds[String(a.student_id)] = true;
          });
          var notScanned = isTeacher
            ? uniqueStudents.filter(function (s) { return !scannedStudentIds[String(s.id)]; }).length
            : Math.max(0, totalStu - present - late - absent - excused);

          var isBiometricScan = function (a) {
            var m = String((a && a.method) || '').trim().toLowerCase();
            return m === 'facial recognition' || m === 'face recognition' || m === 'fingerprint';
          };

          var recentAtt = (!isTeacher ? attendanceToday.filter(isBiometricScan) : attendanceToday).slice(0, 8).map(function (a) {
            var st = a.students || {};
            var sec = st.sections || {};
            var subj = (a.teacher_sections && a.teacher_sections.subject_name) ||
                       (sec && sec.subject_name) ||
                       '';
            return {
              time_in: a.time_in,
              status: a.status,
              method: a.method,
              device_code: (a.devices && a.devices.device_code) ||
                (a.method === 'Manual' ? 'Manual Entry' : a.method === 'Fingerprint' ? 'IoT Sensor' : 'IoT Device'),
              student_name: st.full_name || 'Student',
              subject_name: subj
            };
          });

          var sched = isTeacher ? null : (schedules[0] || null);
          if (isTeacher) schedules = schedules.map(function (assignment) {
            assignment.active_student_count = students.filter(function (student) {
              return String(student.section_id) === String(assignment.section_id);
            }).length;
            return assignment;
          });

        // 7-day attendance chart calculation based purely on database records
        var chartData = sevenDays.map(function (dateStr) {
          var isCurrent = (dateStr === targetDate);
          var dayRecords = weekAttendance.filter(function (a) { return a.date === dateStr; });
          var presentMap = {};
          var lateMap = {};
          var absentMap = {};
          var excusedMap = {};
          var attendedMap = {};
          dayRecords.forEach(function (a) {
            var sid = String(a.student_id);
            if (a.status === 'Present') {
              presentMap[sid] = true;
              attendedMap[sid] = true;
            } else if (a.status === 'Late') {
              lateMap[sid] = true;
              attendedMap[sid] = true;
            } else if (a.status === 'Absent') {
              absentMap[sid] = true;
            } else if (a.status === 'Excused') {
              excusedMap[sid] = true;
            }
          });
          var presentCount = Object.keys(presentMap).length;
          var lateCount = Object.keys(lateMap).length;
          var absentCount = Object.keys(absentMap).length;
          var excusedCount = Object.keys(excusedMap).length;
          var attendedCount = Object.keys(attendedMap).length;
          if (isCurrent && !isFuture) {
            presentCount = present;
            lateCount = late;
            absentCount = absent;
            excusedCount = excused;
            attendedCount = (present + late);
          }
          var rate = totalStu > 0 ? Math.round((attendedCount / totalStu) * 100) : 0;
          return {
            date: dateStr,
            label: dateStr.slice(5),
            rate: rate,
            present: presentCount,
            late: lateCount,
            absent: absentCount,
            excused: excusedCount,
            absent_excused: absentCount + excusedCount,
            total: totalStu,
            has_data: attendedCount > 0 || absentCount > 0 || excusedCount > 0,
            is_example: false
          };
        });

        // Subject Attendance Ranking for subjects scheduled on targetDate (past, present, or future)
        var subjectRanking = [];
        if (!isTeacher) {
          var activeSectionMap = {};
          var activeSectionsList = (allSections || []).filter(function (s) {
            return !s.is_archived;
          });
          activeSectionsList.forEach(function (s) {
            activeSectionMap[String(s.id)] = s;
          });

          var activeLinks = (allSectionSubjects || []).filter(function (ss) {
            return !ss.is_archived && activeSectionMap[String(ss.section_id)];
          });
          var subjectsBySection = buildSectionSubjects(activeLinks, allGradeSubjects || []);

          var defaultSchedMap = {};
          var globalDefaultSchedDay = 'Monday - Friday';
          (schedules || []).forEach(function (sc) {
            if (sc && sc.is_archived) return;
            if (sc && sc.section_id) {
              if (!defaultSchedMap[String(sc.section_id)] && sc.day) {
                defaultSchedMap[String(sc.section_id)] = sc.day;
              }
            } else if (sc && sc.day && globalDefaultSchedDay === 'Monday - Friday') {
              globalDefaultSchedDay = sc.day;
            }
          });

          var teacherSectionSubjectMap = {};
          var tsBySectionSubject = {};
          (allTeacherSections || []).forEach(function (ts) {
            if (ts && ts.id && ts.subject_name) {
              teacherSectionSubjectMap[String(ts.id)] = ts.subject_name;
            }
            if (ts && activeSectionMap[String(ts.section_id)] && ts.subject_name) {
              var secKey = String(ts.section_id);
              var subClean = String(ts.subject_name).trim();
              var pairKey = secKey + '|' + subClean.toLowerCase();
              if (!tsBySectionSubject[pairKey]) tsBySectionSubject[pairKey] = [];
              tsBySectionSubject[pairKey].push(ts);

              var secSubs = subjectsBySection[secKey] || [];
              if (!secSubs.some(function (existing) {
                return existing.toLowerCase() === subClean.toLowerCase();
              })) {
                secSubs.push(subClean);
                subjectsBySection[secKey] = secSubs;
              }
            }
          });

          var subjectStatsMap = {};
          function registerRankingSubject(name, sectionId) {
            var clean = String(name || '').trim();
            if (!clean) return;
            var key = clean.toLowerCase();
            if (!subjectStatsMap[key]) {
              subjectStatsMap[key] = {
                subject_name: clean,
                sectionIds: {},
                presentStudents: {},
                lateStudents: {},
                absentStudents: {},
                excusedStudents: {},
                attendedStudents: {},
                recordedStudents: {}
              };
            }
            if (sectionId) {
              subjectStatsMap[key].sectionIds[String(sectionId)] = true;
            }
          }

          var toSeconds = function (t) {
            if (!t) return null;
            var m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(String(t).trim());
            if (!m) return null;
            return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3] || 0);
          };

          var scheduledTsBySection = {};
          activeSectionsList.forEach(function (s) {
            var secId = String(s.id);
            var secSubs = subjectsBySection[secId] || [];
            if (!secSubs.length && s.subject_name) {
              secSubs = [s.subject_name];
              subjectsBySection[secId] = secSubs;
            }
            var fallbackDay = defaultSchedMap[secId] || globalDefaultSchedDay;
            secSubs.forEach(function (subName) {
              var pairKey = secId + '|' + String(subName || '').trim().toLowerCase();
              var matchingTs = tsBySectionSubject[pairKey] || [];
              var isScheduledToday = matchingTs.length
                ? matchingTs.some(function (ts) {
                  return PHT.isScheduledOnDate(ts.day || fallbackDay, targetDate);
                })
                : PHT.isScheduledOnDate(fallbackDay, targetDate);
              if (isScheduledToday) {
                registerRankingSubject(subName, s.id);
                matchingTs.forEach(function (ts) {
                  if (PHT.isScheduledOnDate(ts.day || fallbackDay, targetDate)) {
                    if (!scheduledTsBySection[secId]) scheduledTsBySection[secId] = [];
                    scheduledTsBySection[secId].push(ts);
                  }
                });
              }
            });
          });

          var studentsBySection = {};
          students.forEach(function (st) {
            if (!st.section_id) return;
            var secKey = String(st.section_id);
            if (!studentsBySection[secKey]) studentsBySection[secKey] = [];
            studentsBySection[secKey].push(String(st.id));
          });

          (attendanceToday || []).forEach(function (a) {
            var st = a.students || {};
            var sec = st.sections || {};
            var rawSubj = (a.teacher_sections && a.teacher_sections.subject_name) ||
              (a.assignment_id ? teacherSectionSubjectMap[String(a.assignment_id)] : '') ||
              '';
            if (!rawSubj && st.section_id) {
              var secIdStr = String(st.section_id);
              var secScheduledTs = scheduledTsBySection[secIdStr] || [];
              var timeInSec = toSeconds(a.time_in);
              if (timeInSec !== null && secScheduledTs.length) {
                var timeMatched = secScheduledTs.filter(function (ts) {
                  var sSec = toSeconds(ts.start_time);
                  var eSec = toSeconds(ts.end_time);
                  return sSec !== null && eSec !== null && timeInSec >= sSec && timeInSec <= eSec;
                })[0];
                if (timeMatched && timeMatched.subject_name) {
                  rawSubj = timeMatched.subject_name;
                }
              }
              if (!rawSubj) {
                var secList = subjectsBySection[secIdStr] || [];
                if (secList.length === 1) rawSubj = secList[0];
                else if (sec && sec.subject_name && subjectStatsMap[String(sec.subject_name).trim().toLowerCase()]) {
                  rawSubj = sec.subject_name;
                }
              }
            }
            var key = String(rawSubj || '').trim().toLowerCase();
            if (!key || !subjectStatsMap[key]) return;

            var sid = String(a.student_id || a.id);
            var entry = subjectStatsMap[key];
            if (a.status === 'Present') {
              entry.presentStudents[sid] = true;
              entry.attendedStudents[sid] = true;
              entry.recordedStudents[sid] = true;
            } else if (a.status === 'Late') {
              entry.lateStudents[sid] = true;
              entry.attendedStudents[sid] = true;
              entry.recordedStudents[sid] = true;
            } else if (a.status === 'Absent') {
              entry.absentStudents[sid] = true;
              entry.recordedStudents[sid] = true;
            } else if (a.status === 'Excused') {
              entry.excusedStudents[sid] = true;
              entry.recordedStudents[sid] = true;
            }
          });

          subjectRanking = Object.keys(subjectStatsMap).map(function (key) {
            var item = subjectStatsMap[key];
            var enrolledMap = {};
            Object.keys(item.sectionIds).forEach(function (secId) {
              (studentsBySection[secId] || []).forEach(function (stuId) {
                enrolledMap[stuId] = true;
              });
            });
            var enrolledCount = Object.keys(enrolledMap).length;
            var presentCount = Object.keys(item.presentStudents).length;
            var lateCount = Object.keys(item.lateStudents).length;
            var absentCount = Object.keys(item.absentStudents).length;
            var excusedCount = Object.keys(item.excusedStudents).length;
            var attendedCount = Object.keys(item.attendedStudents).length;
            var recordedCount = Object.keys(item.recordedStudents).length;
            var denominator = enrolledCount > 0 ? Math.max(enrolledCount, recordedCount) : recordedCount;
            var rate = denominator > 0 ? Math.round((attendedCount / denominator) * 100) : 0;
            return {
              subject_name: item.subject_name,
              rate: rate,
              present: presentCount,
              late: lateCount,
              absent: absentCount,
              excused: excusedCount,
              absent_excused: absentCount + excusedCount,
              recorded: recordedCount,
              total: denominator
            };
          }).sort(function (a, b) {
            if (b.rate !== a.rate) return b.rate - a.rate;
            if (b.recorded !== a.recorded) return b.recorded - a.recorded;
            if (b.total !== a.total) return b.total - a.total;
            return a.subject_name.localeCompare(b.subject_name);
          });
        }

        var menCount = 0;
        var womenCount = 0;
        var unspecifiedGenderCount = 0;
        (isTeacher ? uniqueStudents : students).forEach(function (s) {
          var g = String(s.gender || '').trim().toLowerCase();
          if (g === 'male' || g === 'm' || g === 'men' || g === 'man' || g === 'boy') {
            menCount++;
          } else if (g === 'female' || g === 'f' || g === 'women' || g === 'woman' || g === 'girl') {
            womenCount++;
          } else {
            unspecifiedGenderCount++;
          }
        });
        var genderKnownTotal = menCount + womenCount;
        var menPct = totalStu > 0 ? Math.round((menCount / totalStu) * 100) : 0;
        var womenPct = totalStu > 0
          ? (unspecifiedGenderCount === 0 && genderKnownTotal > 0 ? (100 - menPct) : Math.round((womenCount / totalStu) * 100))
          : 0;
        var genderDistribution = {
          men: menCount,
          women: womenCount,
          unspecified: unspecifiedGenderCount,
          total: totalStu,
          men_pct: menPct,
          women_pct: womenPct
        };

        return {
          target_date: targetDate,
          is_today: isTargetToday,
          is_future: isFuture,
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
          recent_logs: (logs || []).filter(function (l) {
            var cat = getLogCategory(l.action);
            if (!cat) return false;
            if (!isTargetToday && l.created_at) {
              return l.created_at.slice(0, 10) === targetDate;
            }
            return true;
          }).slice(0, 8),
          attendance_chart: chartData,
          subject_ranking: subjectRanking,
          gender_distribution: genderDistribution,
          devices: devices,
          schedule: sched,
          assignments: isTeacher ? schedules : [],
          roll: roll
        };
      }); // end Promise.all.then
      }); // end teacherAssignmentsPromise.then
    }

    // 3. STUDENTS
    if (base === 'students.php') {
      var stuId = query.id;

      if (method === 'GET' && !stuId) {
        var qStr = 'students?select=*,sections(name,grade_level)&order=full_name,id';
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
        return SBAll(qStr).then(function (rows) {
          var localGenders = getLocalStudentGenders();
          var res = (rows || []).map(function (r) {
            r.section_name = r.sections ? r.sections.name : '';
            r.grade_level = r.sections ? (r.sections.grade_level || '') : '';
            var photoUrl = extractAdapterFacePhotoUrl(r);
            r.face_image_url = photoUrl;
            r.photo_url = photoUrl;
            r.face_template_id = r.face_registered ? 'registered' : null;
            r.gender = normalizeStudentGender(
              r.gender || r.sex || localGenders[String(r.id)] || localGenders[String(r.student_id)]
            );
            return r;
          });
          if (query.grade_level) {
            res = res.filter(function (r) {
              return String(r.grade_level || '').toLowerCase() === String(query.grade_level).toLowerCase();
            });
          }
          if (query.gender) {
            res = res.filter(function (r) {
              return String(r.gender || '').toLowerCase() === String(query.gender).toLowerCase();
            });
          }
          return res;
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
          var localGenders = getLocalStudentGenders();
          r.section_name = r.sections ? r.sections.name : '';
          r.grade_level = r.sections ? (r.sections.grade_level || '') : '';
          r.gender = normalizeStudentGender(
            r.gender || r.sex || localGenders[String(r.id)] || localGenders[String(r.student_id)]
          );
          return r;
        });
      }

      if (method === 'POST') {
        var sid = String(body.student_id || '').trim();
        if (!sid) {
          return Promise.reject(new Error('Student ID is required. Please enter a Student ID.'));
        }
        if (sid.indexOf('2026-') !== 0) {
          return Promise.reject(new Error('Student ID must start with 2026-.'));
        }
        if (!/^2026-[A-Za-z0-9]{4}$/.test(sid)) {
          return Promise.reject(new Error('Invalid Student ID. Student IDs must follow the format 2026-XXXX.'));
        }

        // Validate and format student name
        var fullName = String(body.full_name || '').trim().replace(/\s+/g, ' ');
        if (!fullName) {
          return Promise.reject(new Error('Student name is required.'));
        }
        if (/\d/.test(fullName)) {
          return Promise.reject(new Error('Student name must not contain numbers.'));
        }
        if (!/^[A-Za-z\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u00FF\u0100-\u024F\s'\-]+$/.test(fullName)) {
          return Promise.reject(new Error('Please enter a valid student name. Only letters, spaces, hyphens, and apostrophes are allowed.'));
        }
        (function () {
          var keyboardPatterns = ['asdf','asdfg','asdfgh','qwerty','qwert','zxcv','zxcvb','wasd','asd','dsd','fgh','jkl','hjkl','sdfg','dfgh','cvbn','vbnm'];
          var placeholders = ['test','testing','abc','abcd','abcde','abcdef','xyz','hello','world','sample','name','student','admin','user','foo','bar','baz','password','null','undefined','none','blank','empty','unknown','anonymous','fake','dummy','placeholder','lorem','ipsum','example','default'];
          var particles = ['de','del','dela','di','da','la','le','el','van','von','dos','das','ng','ii','iii','iv','jr','sr'];
          var words = fullName.toLowerCase().split(' ');
          for (var i = 0; i < words.length; i++) {
            var w = words[i].replace(/['\-]/g, '');
            if (particles.indexOf(w) >= 0) continue;
            if (keyboardPatterns.indexOf(w) >= 0) throw new Error("Please enter a valid student's full name. Fake, random, or meaningless names are not allowed.");
            if (/(.)\1{2,}/i.test(w)) throw new Error("Please enter a valid student's full name. Fake, random, or meaningless names are not allowed.");
            if (w.length >= 4 && !/[aeiou\u00e0-\u00e6\u00e8-\u00ef\u00f2-\u00f6\u00f9-\u00fc\u00fd\u00ff]/i.test(w)) throw new Error("Please enter a valid student's full name. Fake, random, or meaningless names are not allowed.");
            if (w.length >= 6) {
              var pair = w.substring(0, 2); var rep = '';
              while (rep.length < w.length) rep += pair;
              if (rep.substring(0, w.length) === w) throw new Error("Please enter a valid student's full name. Fake, random, or meaningless names are not allowed.");
            }
            if (w.length > 20) throw new Error("Please enter a valid student's full name. Fake, random, or meaningless names are not allowed.");
            if (w.length >= 8) {
              var vc = (w.match(/[aeiou\u00e0-\u00e6\u00e8-\u00ef\u00f2-\u00f6\u00f9-\u00fc\u00fd\u00ff]/gi) || []).length;
              if (vc / w.length < 0.15) throw new Error("Please enter a valid student's full name. Fake, random, or meaningless names are not allowed.");
            }
          }
          var allPlaceholder = words.every(function (w) { return placeholders.indexOf(w.replace(/['\-]/g, '')) >= 0; });
          if (allPlaceholder) throw new Error("Please enter a valid student's full name. Fake, random, or meaningless names are not allowed.");
        })();
        // Format name to Title Case
        fullName = fullName.toLowerCase().split(' ').map(function (word) {
          if (word.indexOf('-') >= 0) return word.split('-').map(function (p) { return p ? p.charAt(0).toUpperCase() + p.slice(1) : p; }).join('-');
          if (word.indexOf("'") >= 0) return word.split("'").map(function (p) { return p ? p.charAt(0).toUpperCase() + p.slice(1) : p; }).join("'");
          return word ? word.charAt(0).toUpperCase() + word.slice(1) : word;
        }).join(' ');
        body.full_name = fullName;

        var teacherAssignment = currentUser && currentUser.role === 'Teacher';
        var teacherSectionIds = teacherAssignment
          ? (currentUser.assignments || []).map(function (assignment) { return String(assignment.section_id); })
          : [];
        var selectedSectionId = body.section_id || (teacherAssignment && currentUser.section_id) || null;
        if (teacherAssignment && teacherSectionIds.indexOf(String(selectedSectionId)) < 0) {
          return Promise.reject(new Error('You may only add students to your assigned sections.'));
        }

        // Check for duplicate student ID across all records (including inactive/archived)
        return SB('students?student_id=eq.' + encodeURIComponent(sid) + '&select=id&limit=1')
          .then(function (existingRows) {
            if (existingRows && existingRows.length > 0) {
              throw new Error('This Student ID already exists. Please use a unique Student ID.');
            }

            var newStu = {
              student_id: sid,
              full_name: body.full_name,
              section_id: selectedSectionId,
              school_year: body.school_year || getCurrentSchoolYear(),
              is_active: true
            };
            if (body.gender) {
              newStu.gender = normalizeStudentGender(body.gender);
            }
            return SB('students', { method: 'POST', body: newStu }).catch(function (err) {
              // Catch duplicate constraint from race condition
              if (err && (err.code === '23505' || String(err.message || '').indexOf('students_student_id_key') >= 0 || String(err.message || '').indexOf('duplicate key') >= 0)) {
                throw new Error('This Student ID already exists. Please use a unique Student ID.');
              }
              throw err;
            }).then(function (res) {
              var created = res && res[0] ? res[0] : { ok: true };
              if (created && created.id && body.gender) {
                setLocalStudentGender(created.id, body.gender);
                created.gender = body.gender;
              }
              logAction('STUDENT_CREATED', newStu.full_name + ' (' + newStu.student_id + ')');
              return created;
            });
          });
      }

      if (method === 'PUT' && stuId) {
        if (['face_registered', 'fingerprint_registered', 'fingerprint_id', 'fingerprint_template_id']
          .some(function (field) { return body[field] !== undefined; })) {
          return Promise.reject(new Error('Biometric status can only be updated through the authorized enrollment flow.'));
        }
        var upStu = {
          student_id: body.student_id,
          full_name: body.full_name,
          school_year: body.school_year
        };
        if (body.gender !== undefined) {
          upStu.gender = normalizeStudentGender(body.gender);
        }
        if (body.section_id !== undefined) upStu.section_id = body.section_id;
        var studentQuery = 'students?id=eq.' + stuId + '&select=id,section_id,full_name,student_id';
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
          return SB('students?id=eq.' + stuId, { method: 'PATCH', body: upStu }).then(function (result) {
            if (body.gender !== undefined) {
              setLocalStudentGender(stuId, body.gender);
              if (body.student_id) setLocalStudentGender(body.student_id, body.gender);
            }
            return result;
          });
        }).then(function () {
          logAction(
            'STUDENT_UPDATED',
            'Edited student information: ' + (upStu.full_name || 'Student') +
              ' (' + (upStu.student_id || 'ID ' + stuId) + ').',
            'Success',
            'Student Registration and Modification'
          );
          return { ok: true };
        });
      }

      if (method === 'PATCH' && stuId) {
        var act = query.action;
        if (act === 'toggle_status') {
          return SB('students?id=eq.' + stuId + '&select=id,student_id,is_active,full_name,section_id&limit=1').then(function (rows) {
            var curr = rows && rows[0];
            if (!curr) throw new Error('Student not found.');
            if (currentUser && currentUser.role === 'Teacher') {
              var teacherSections = (currentUser.assignments || []).map(function (a) { return String(a.section_id); });
              if (teacherSections.indexOf(String(curr.section_id)) < 0) {
                throw new Error('You may only manage students in your assigned sections.');
              }
            }
            var next = !curr.is_active;
            return SB('students?id=eq.' + stuId, { method: 'PATCH', body: { is_active: next } }).then(function () {
              logAction(
                next ? 'STUDENT_ACTIVATED' : 'STUDENT_DEACTIVATED',
                (next ? 'Activated a student account: ' : 'Deactivated a student account: ') +
                  curr.full_name + ' (' + curr.student_id + ').',
                'Success',
                'Student Registration and Modification'
              );
              return { ok: true, is_active: next };
            });
          });
        }
        if (act === 'register_face') {
          if (!currentUser || currentUser.role !== 'Teacher') {
            return Promise.reject(new Error('Only Teachers can register or update student biometrics.'));
          }
          return SB('students?id=eq.' + stuId + '&select=id,section_id,full_name,student_id&limit=1').then(function (rows) {
            var student = rows && rows[0];
            if (!student) throw new Error('Student not found.');
            if (!(currentUser.assignments || []).some(function (assignment) {
              return String(assignment.section_id) === String(student.section_id);
            })) {
              throw new Error('You may only manage students in your assigned sections.');
            }
            return SB('students?id=eq.' + stuId, {
              method: 'PATCH',
              body: { face_registered: true }
            }).then(function () {
              return student;
            });
          }).then(function (registeredStudent) {
            logAction(
              'REGISTER_FACIAL',
              "Updated a student's registered face data: " +
                (registeredStudent.full_name || ('student #' + stuId)) +
                (registeredStudent.student_id ? ' (' + registeredStudent.student_id + ')' : '') + '.',
              'Success',
              'Facial and Fingerprint Registration'
            );
            return { ok: true };
          });
        }
      }

      if (method === 'DELETE' && stuId) {
        if (!currentUser || currentUser.role !== 'Administrator') {
          return Promise.reject(new Error('Only administrators can delete student records.'));
        }
        return SB('students?id=eq.' + encodeURIComponent(stuId) + '&select=*,sections(name,grade_level)&limit=1').then(function (rows) {
          var targetStudent = rows && rows[0];
          if (!targetStudent) throw new Error('Student not found.');

          // 1. Delete all attendance records associated with this student from Supabase database
          var deleteAttendancePromise = SB('attendance?student_id=eq.' + encodeURIComponent(stuId), { method: 'DELETE' }).catch(function (err) {
            console.warn('[Attendance Delete Warning]', err);
          });

          // 2. Clean up any linked user accounts in users table (if student has user account)
          var cleanUsersPromise = targetStudent.student_id
            ? SB('users?username=eq.' + encodeURIComponent(targetStudent.student_id) + '&select=id').then(function (uRows) {
                if (uRows && uRows.length > 0) {
                  return SB('users?id=eq.' + uRows[0].id, { method: 'DELETE' }).catch(function () {});
                }
              }).catch(function () {})
            : Promise.resolve();

          return Promise.all([deleteAttendancePromise, cleanUsersPromise]).then(function () {
            // 3. Delete the student directly from Supabase database
            return SB('students?id=eq.' + encodeURIComponent(stuId), { method: 'DELETE' });
          }).then(function () {
            // 4. Remove all local storage caches for this student across modules
            try {
              var preserved = getPreservedAttendanceRecords().filter(function (p) {
                return String(p.student_db_id) !== String(targetStudent.id) &&
                       String(p.student_ext_id) !== String(targetStudent.student_id) &&
                       String(p.student_id) !== String(targetStudent.student_id);
              });
              savePreservedAttendanceRecords(preserved);
            } catch (e) {}

            try {
              var genders = getLocalStudentGenders();
              delete genders[String(targetStudent.id)];
              delete genders[String(targetStudent.student_id)];
              localStorage.setItem('att_student_genders', JSON.stringify(genders));
            } catch (e) {}

            // 5. Log activity
            logAction(
              'STUDENT_DELETED',
              'Deleted a student record: ' + targetStudent.full_name + ' (' + targetStudent.student_id + ').',
              'Success',
              'Student Registration and Modification'
            );
            return { ok: true };
          });
        });
      }
    }

    // 4. ATTENDANCE
    if (base === 'attendance.php') {
      var attId = query.id;

      if (method === 'POST' && query.action === 'device_scan') {
        var scannedMethod = body.method === 'Fingerprint' ? 'Fingerprint' : 'Facial Recognition';
        var scanTimestamp = body.timestamp || new Date().toISOString();
        if (typeof scanTimestamp !== 'string' ||
            !/^\d{4}-\d{2}-\d{2}T.+(?:Z|[+-]\d{2}:\d{2})$/i.test(scanTimestamp) ||
            !PHT.parseDateString(scanTimestamp.slice(0, 10)) ||
            !Number.isFinite(Date.parse(scanTimestamp))) {
          return Promise.reject(new Error('timestamp must be ISO-8601 with an explicit timezone.'));
        }
        var scanDate = PHT.getPhilippineDate(scanTimestamp);
        var scanTime = PHT.getPhilippineTime(scanTimestamp);
        if (!body.device_key || !body.student_id) {
          return Promise.reject(new Error('device_key and student_id are required.'));
        }
        return SB('devices?device_key=eq.' + encodeURIComponent(body.device_key) +
          '&select=id,device_code&limit=1').then(function (deviceRows) {
          var device = deviceRows && deviceRows[0];
          if (!device) throw new Error('Device not authorized.');
          return SB('devices?id=eq.' + device.id, {
            method: 'PATCH',
            body: { last_seen: new Date().toISOString() }
          }).catch(function () { return {}; }).then(function () {
            return SB('students?student_id=eq.' + encodeURIComponent(body.student_id) +
              '&select=id,student_id,full_name,section_id,is_active&limit=1').then(function (studentRows) {
              var student = studentRows && studentRows[0];
              if (!student) throw new Error('Student not found.');
              if (!student.is_active) throw new Error('Attendance denied. Student account is inactive. Please contact your teacher.');
              return SB('teacher_sections?section_id=eq.' + encodeURIComponent(student.section_id) +
                '&is_active=eq.true&select=*').then(function (assignments) {
                assignments = (assignments || []).filter(function (row) { return row && row.is_archived !== true; });
                var assignmentId = body.assignment_id ? String(body.assignment_id) : '';
                var toSec = function (t) {
                  if (!t) return null;
                  var m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(String(t).trim());
                  return m ? (Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3] || 0)) : null;
                };
                var scanSecs = toSec(scanTime);
                var assignment = null;
                if (assignmentId) {
                  assignment = assignments.filter(function (row) { return String(row.id) === assignmentId; })[0];
                  if (!assignment) {
                    throw new Error('Assignment does not belong to this student’s section.');
                  }
                } else {
                  if (!assignments.length) {
                    throw new Error('No active attendance assignment exists for this student’s section.');
                  }
                  var hasCompleteSchedule = false;
                  var matching = assignments.filter(function (row) {
                    if (!row.day || !row.start_time || !row.late_after || !row.end_time) {
                      return false;
                    }
                    var sSec = toSec(row.start_time);
                    var lSec = toSec(row.late_after);
                    var eSec = toSec(row.end_time);
                    if (sSec === null || lSec === null || eSec === null || sSec >= eSec) {
                      return false;
                    }
                    hasCompleteSchedule = true;
                    if (!PHT.isScheduledOnDate(row.day, scanDate) || scanSecs === null) {
                      return false;
                    }
                    return scanSecs >= sSec && scanSecs <= eSec;
                  });
                  if (matching.length === 0) {
                    if (!hasCompleteSchedule) {
                      throw new Error('No complete class schedule (day, start time, late cutoff, and end time) is configured for this assignment.');
                    }
                    throw new Error('No scheduled class is active for this student’s section at the current scan time. Attendance scans are only accepted during scheduled class hours.');
                  }
                  if (matching.length > 1) {
                    throw new Error('Overlapping class schedules were detected for this section at the current scan time. Please ask an administrator to fix the overlapping schedules.');
                  }
                  assignment = matching[0];
                }
                var scheduleRequest = assignment
                  ? Promise.resolve([{ day: assignment.day, start_time: assignment.start_time, late_after: assignment.late_after, end_time: assignment.end_time, assignment_id: assignment.id }])
                  : SB('attendance_schedules?section_id=eq.' + encodeURIComponent(student.section_id) +
                    '&select=*&limit=1');
                return scheduleRequest.then(function (scheduleRows) {
                  var schedule = scheduleRows && scheduleRows[0];
                  var localSchedules = getLocalSubjectSchedules();
                  var subKey = String(student.section_id) + '|' + String(assignment ? assignment.subject_name : '').trim().toLowerCase();
                  var cached = localSchedules[subKey] || {};
                  var schedDay = (schedule && schedule.day) || cached.day || null;
                  var startThreshold = (schedule && schedule.start_time) || cached.start_time || null;
                  var lateThreshold = schedule && schedule.late_after ? schedule.late_after : cached.late_after;
                  var endThreshold = schedule && schedule.end_time ? schedule.end_time : cached.end_time;

                  if (!schedDay || !startThreshold || !lateThreshold || !endThreshold) {
                    throw new Error('No complete class schedule (day, start time, late cutoff, and end time) is configured for this assignment.');
                  }
                  if (!PHT.isScheduledOnDate(schedDay, scanDate)) {
                    throw new Error('Attendance is not scheduled for this class on the scan date.');
                  }
                  var startSecs = toSec(startThreshold);
                  var lateSecs = toSec(lateThreshold);
                  var endSecs = toSec(endThreshold);
                  if (scanSecs === null || startSecs === null || lateSecs === null || endSecs === null ||
                      startSecs >= endSecs || lateSecs < startSecs || lateSecs > endSecs) {
                    throw new Error('Attendance schedule contains an invalid time.');
                  }
                  if (scanSecs < startSecs || scanSecs > endSecs) {
                    throw new Error('Scan time is outside the scheduled class hours for this subject.');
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
                      logAction(
                        'ATTENDANCE_RECORDED',
                        'Attendance recorded for ' + student.full_name + ' (' + student.student_id +
                          ') via ' + scannedMethod + ': ' + status + '.'
                      );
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
          var assignmentUrl = 'teacher_sections?is_active=eq.true&user_id=not.is.null&select=id,user_id,section_id,subject_name,day,start_time,late_after,end_time,sections(name),users(full_name)&order=section_id';
          if (currentUser && currentUser.role === 'Teacher') {
            assignmentUrl += '&user_id=eq.' + encodeURIComponent(currentUser.user_id);
          }
          return SB(assignmentUrl).then(function (rows) {
            return (rows || []).filter(function (assignment) {
              return assignment && assignment.user_id && !assignment.is_archived;
            }).map(function (assignment) {
              return {
                id: assignment.id,
                user_id: assignment.user_id,
                section_id: assignment.section_id,
                section_name: assignment.sections ? assignment.sections.name : '',
                subject_name: assignment.subject_name,
                day: assignment.day || 'Monday - Friday',
                start_time: assignment.start_time,
                late_after: assignment.late_after,
                end_time: assignment.end_time || null,
                teacher_name: assignment.users ? assignment.users.full_name : ''
              };
            });
          });
        }

        var attUrl = 'attendance?select=*,students(id,student_id,full_name,section_id,face_registered,face_template_id,sections(name,grade_level,subject_name)),users!attendance_corrected_by_fkey(full_name),teacher_sections(subject_name)&order=date.desc,time_in.desc,id.desc';
        if (query.date && !isValidDateString(query.date)) {
          return Promise.reject(new Error('Attendance date must be a valid YYYY-MM-DD date.'));
        }
        if (query.date) attUrl += '&date=eq.' + encodeURIComponent(query.date);
        if (query.status) attUrl += '&status=eq.' + query.status;
        if (query.method) attUrl += '&method=eq.' + query.method;
        if (query.assignment_id) attUrl += '&assignment_id=eq.' + encodeURIComponent(query.assignment_id);
        if (query.limit && /^\d+$/.test(String(query.limit)) && Number(query.limit) > 0) {
          attUrl += '&limit=' + encodeURIComponent(query.limit);
        }

        return (query.limit ? SB(attUrl) : SBAll(attUrl)).then(function (rows) {
          // Collect section IDs that need subject resolution (records with no assignment and no direct section subject)
          var sectionIdsNeedingSubject = {};
          (rows || []).forEach(function (a) {
            var s = a.students || {};
            var sec = s.sections || {};
            var hasDirectSubject = (a.teacher_sections && a.teacher_sections.subject_name) || (sec && sec.subject_name);
            if (!hasDirectSubject && s.section_id) {
              sectionIdsNeedingSubject[String(s.section_id)] = true;
            }
          });
          var sectionIdList = Object.keys(sectionIdsNeedingSubject);
          var sectionSubjectMap = {};
          var deviceIds = [];
          (rows || []).forEach(function (record) {
            var deviceId = record.device_id;
            if (deviceId !== null && deviceId !== undefined &&
                /^\d+$/.test(String(deviceId)) && deviceIds.indexOf(String(deviceId)) < 0) {
              deviceIds.push(String(deviceId));
            }
          });
          var deviceCodesById = {};
          var deviceLookup = deviceIds.length
            ? SB('devices?id=in.(' + deviceIds.join(',') + ')&select=id,device_code').then(function (devices) {
                (devices || []).forEach(function (device) {
                  deviceCodesById[String(device.id)] = device.device_code || '';
                });
              })
            : Promise.resolve();
          var subjectLookup = sectionIdList.length > 0
            ? SB('teacher_sections?is_active=eq.true&section_id=in.(' + sectionIdList.join(',') + ')&select=section_id,subject_name,id').then(function (tsRows) {
                (tsRows || []).forEach(function (ts) {
                  if (!sectionSubjectMap[String(ts.section_id)]) {
                    sectionSubjectMap[String(ts.section_id)] = {
                      subject_name: ts.subject_name || '',
                      assignment_id: ts.id
                    };
                  }
                });
              }).catch(function (error) {
                console.error('Failed to resolve attendance subjects from Supabase:', error);
                throw error;
              })
            : Promise.resolve();

          return Promise.all([subjectLookup, deviceLookup]).then(function () {
          var formatted = (rows || []).map(function (a) {
            var s = a.students || {};
            var sec = s.sections || {};
            var corr = a.users || {};
            var resolved = sectionSubjectMap[String(s.section_id)] || {};
            var subjectName = (a.teacher_sections && a.teacher_sections.subject_name) ||
                              (sec && sec.subject_name) ||
                              resolved.subject_name ||
                              '';
            var faceImageUrl = extractAdapterFacePhotoUrl(s);
            return {
              id: a.id,
              date: a.date,
              time_in: a.time_in,
              status: a.status,
              method: a.method,
              assignment_id: a.assignment_id || resolved.assignment_id || null,
              student_db_id: s.id,
              student_ext_id: s.student_id,
              student_name: s.full_name,
              face_registered: Boolean(s.face_registered),
              face_image_url: faceImageUrl,
              photo_url: faceImageUrl,
              section_id: s.section_id,
              section_name: sec.name || '',
              subject_name: subjectName,
              grade_level: sec.grade_level || '',
              device_code: a.device_code || deviceCodesById[String(a.device_id)] ||
                (a.method === 'Manual' ? 'Manual Entry' : a.method === 'Facial Recognition' ? 'ESP32-CAM' : a.method === 'Fingerprint' ? 'IoT Sensor' : 'IoT Device'),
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
          if (query.q) {
            var attendanceSearch = String(query.q).trim().toLowerCase();
            formatted = formatted.filter(function (record) {
              return String(record.student_name || '').toLowerCase().indexOf(attendanceSearch) >= 0 ||
                String(record.student_ext_id || '').toLowerCase().indexOf(attendanceSearch) >= 0;
            });
          }

          return formatted;
        }); // end subjectLookup.then
        }); // end SB(attUrl).then
      }

      if (method === 'POST') {
        if (!currentUser || !currentUser.user_id) {
          return Promise.reject(new Error('Your session has expired. Sign in again before recording attendance.'));
        }
        if (!body.assignment_id || !body.section_id || !body.subject_name || !body.student_id) {
          return Promise.reject(new Error('Select a valid assigned subject, section, and student.'));
        }

        var studentId = parseInt(body.student_id, 10);
        var assignmentId = parseInt(body.assignment_id, 10) || null;
        var attDate = body.date || todayPHT();
        var hasExplicitTimeIn = body.time_in !== undefined && body.time_in !== null && String(body.time_in).trim() !== '';
        var timeIn = hasExplicitTimeIn ? String(body.time_in).trim() : PHT.getPhilippineTime();
        var status = body.status || 'Present';

        function parseTimeSec(tStr) {
          var m = /^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/.exec(String(tStr || '').trim().slice(0, 8));
          if (!m) return null;
          return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3] || 0);
        }

        function fmt12(tStr) {
          var m = /^([01]?\d|2[0-3]):([0-5]\d)/.exec(String(tStr || '').trim());
          if (!m) return String(tStr || '');
          var h = Number(m[1]);
          return ((h % 12) || 12) + ':' + m[2] + ' ' + (h >= 12 ? 'PM' : 'AM');
        }

        function validateScheduleBeforeSave() {
          if (!hasExplicitTimeIn && status !== 'Present' && status !== 'Late') {
            return Promise.resolve();
          }
          var assignPromise = assignmentId
            ? SB('teacher_sections?id=eq.' + assignmentId + '&select=id,section_id,subject_name,day,start_time,late_after,end_time&limit=1')
            : Promise.resolve([]);
          return assignPromise.then(function (aRows) {
            var aRow = aRows && aRows[0];
            if (aRow && aRow.day && aRow.end_time) {
              return aRow;
            }
            return SB('attendance_schedules?section_id=eq.' + parseInt(body.section_id, 10) + '&select=day,start_time,late_after,end_time&limit=1')
              .then(function (sRows) {
                var sRow = sRows && sRows[0];
                return {
                  subject_name: (aRow && aRow.subject_name) || body.subject_name,
                  day: (aRow && aRow.day) || (sRow && sRow.day) || null,
                  end_time: (aRow && aRow.end_time) || (sRow && sRow.end_time) || null
                };
              });
          }).then(function (sched) {
            if (!sched) return;
            var subjectLabel = sched.subject_name ? '"' + sched.subject_name + '"' : 'this class';
            if (sched.day && typeof PHT !== 'undefined' && typeof PHT.isScheduledOnDate === 'function') {
              if (!PHT.isScheduledOnDate(sched.day, attDate)) {
                throw new Error('Attendance date (' + attDate + ') is outside the allowed class schedule (scheduled days: ' + sched.day + ') for ' + subjectLabel + '.');
              }
            }
            if (sched.end_time) {
              var inSec = parseTimeSec(timeIn);
              var endSec = parseTimeSec(sched.end_time);
              if (inSec !== null && endSec !== null && inSec > endSec) {
                throw new Error('Entered Time-In (' + fmt12(timeIn) + ') is outside the allowed class schedule — it is later than the class end time (' + fmt12(sched.end_time) + ') for ' + subjectLabel + '.');
              }
            }
          });
        }

        function checkActiveAndRecord() {
          return SB('students?id=eq.' + studentId + '&select=is_active,full_name&limit=1').then(function (sRows) {
            var s = sRows && sRows[0];
            if (s && !s.is_active) {
              throw new Error('Attendance denied. Student account is inactive. Please contact your teacher.');
            }
            return directRecord();
          });
        }

        function directRecord() {
          var dupUrl = 'attendance?student_id=eq.' + studentId + '&date=eq.' + encodeURIComponent(attDate);
          if (assignmentId) dupUrl += '&assignment_id=eq.' + assignmentId;
          else dupUrl += '&assignment_id=is.null';
          dupUrl += '&select=id&limit=1';

          return SB(dupUrl).then(function (existingRows) {
            if (existingRows && existingRows.length > 0) {
              var existingId = existingRows[0].id;
              var patchPayload = {
                status: status,
                time_in: timeIn,
                corrected_by: currentUser.user_id,
                corrected_at: new Date().toISOString()
              };
              return SB('attendance?id=eq.' + existingId, {
                method: 'PATCH',
                body: patchPayload
              }).then(function () {
                return [{ attendance_id: existingId }];
              });
            } else {
              var newRecord = {
                student_id: studentId,
                assignment_id: assignmentId,
                date: attDate,
                time_in: timeIn,
                status: status,
                method: 'Manual'
              };
              return SB('attendance', {
                method: 'POST',
                body: newRecord
              }).then(function (res) {
                return [{ attendance_id: res && res[0] ? res[0].id : null }];
              });
            }
          });
        }

        return SB('students?id=eq.' + studentId + '&select=is_active,full_name&limit=1').then(function (sRows) {
          var s = sRows && sRows[0];
          if (s && !s.is_active) {
            throw new Error('Attendance denied. Student account is inactive. Please contact your teacher.');
          }
          return validateScheduleBeforeSave();
        }).then(function () {
          return SB('rpc/record_teacher_attendance', {
            method: 'POST',
            body: {
              p_user_id: parseInt(currentUser.user_id, 10),
              p_assignment_id: assignmentId,
              p_student_id: studentId,
              p_section_id: parseInt(body.section_id, 10),
              p_subject_name: String(body.subject_name),
              p_attendance_date: attDate,
              p_time_in: timeIn,
              p_status: status
            }
          }).catch(function (rpcErr) {
            console.warn('[Attendance RPC Warning] Falling back to direct attendance record:', rpcErr && rpcErr.message);
            return directRecord();
          });
        }).then(function (res) {
          var studentLabel = body.student_name ? body.student_name : ('student #' + body.student_id);
          logAction(
            'ATTENDANCE_MARKED',
            "Manually recorded a student's attendance: " + studentLabel + ' (' + status + ').',
            'Success',
            'Manual Attendance Modification'
          );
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
          if (['Present', 'Absent', 'Excused', 'Late'].indexOf(body.status) < 0) {
            return Promise.reject(new Error('Teachers may only change attendance to Present, Absent, Excused, or Late.'));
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
          var attLabel = body.student_name ? (body.student_name + ' to ' + body.status) : ('Attendance #' + attId + ' to ' + body.status);
          logAction(
            'ATTENDANCE_CORRECTED',
            "Updated a student's attendance status: " + attLabel + '.',
            'Success',
            'Manual Attendance Modification'
          );
          return { ok: true };
        });
      }
    }

    // 5. USERS (TEACHERS & ADMINS)
    if (base === 'users.php') {
      var userId = query.id;

      if (method === 'GET' && !userId) {
        return SB('users?role=eq.Teacher&select=*,teacher_sections(id,section_id,subject_name,day,start_time,late_after,end_time,is_active,sections(name))&order=full_name').then(function (rows) {
          return (rows || []).map(function (u) {
            var assignments = (u.teacher_sections || []).filter(function (assignment) {
              return assignment.is_active && assignment.sections;
            });
            var seenSections = {};
            var uniqueSections = [];
            assignments.forEach(function (assignment) {
              var name = String(assignment.sections && assignment.sections.name || '').trim();
              var key = name.toLowerCase();
              if (name && !seenSections[key]) {
                seenSections[key] = true;
                uniqueSections.push(name);
              }
            });
            var secName = uniqueSections.join(', ');
            var subjectName = assignments.map(function (assignment) {
              return assignment.subject_name || '';
            }).filter(Boolean).join(', ');
            var secId = assignments[0]
              ? assignments[0].section_id
              : null;
            return {
              id: u.id,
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
                  day: assignment.day || 'Monday - Friday',
                  start_time: assignment.start_time,
                  late_after: assignment.late_after,
                  end_time: assignment.end_time || null
                };
              })
            };
          });
        });
      }

      if (method === 'GET' && userId) {
        return SB('users?id=eq.' + userId + '&role=eq.Teacher&select=*,teacher_sections(id,section_id,subject_name,day,start_time,late_after,end_time,is_active,sections(name))&limit=1').then(function (rows) {
          var u = rows[0];
          if (!u) throw new Error('Teacher account not found.');
          var assignments = (u.teacher_sections || []).filter(function (assignment) { return assignment.is_active; });
          u.assignments = assignments.map(function (assignment) {
            return {
              id: assignment.id,
              section_id: assignment.section_id,
              section_name: assignment.sections ? assignment.sections.name : '',
              subject_name: assignment.subject_name || '',
              day: assignment.day || 'Monday - Friday',
              start_time: assignment.start_time,
              late_after: assignment.late_after,
              end_time: assignment.end_time || null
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
        var cleanEmail = String(body.email || '').trim().toLowerCase();
        var emailValidation = validateEmailFormat(cleanEmail);
        if (!emailValidation.valid) {
          return Promise.reject(new Error(emailValidation.error));
        }

        var cleanFullName = String(body.full_name || '').trim();
        if (!cleanFullName) {
          return Promise.reject(new Error('Full Name is required.'));
        }

        var pwd = body.password || '';
        var pwdValidation = (global.validateTeacherPassword || function (p) {
          if (!p) return { valid: false, error: 'Password is required.' };
          if (/\s/.test(p)) return { valid: false, error: 'Password must not contain any spaces.' };
          if (p.length < 8) return { valid: false, error: 'Password must be at least 8 characters long.' };
          if (!/[A-Z]/.test(p)) return { valid: false, error: 'Password must contain at least one uppercase letter (A–Z).' };
          if (!/[a-z]/.test(p)) return { valid: false, error: 'Password must contain at least one lowercase letter (a–z).' };
          if (!/[0-9]/.test(p)) return { valid: false, error: 'Password must contain at least one number (0–9).' };
          if (!/[!@#$%^&*()_+\-=\[\]{};':"\\|,.<>\/?`~]/.test(p)) return { valid: false, error: 'Password must contain at least one special character.' };
          return { valid: true };
        })(pwd, pwd);

        if (!pwdValidation.valid) {
          return Promise.reject(new Error(pwdValidation.error));
        }

        // Check for duplicate email in users table
        return SB('users?email=ilike.' + encodeURIComponent(cleanEmail) + '&select=id,email,full_name&limit=1').then(function (existingByEmail) {
          if (existingByEmail && existingByEmail.length > 0) {
            throw new Error('An account with this email address already exists (' + cleanEmail + '). Please use a different email.');
          }

          // Secure Supabase Auth user registration
          var authPayload = {
            email: cleanEmail,
            password: pwd,
            data: {
              full_name: cleanFullName,
              role: body.role || 'Teacher'
            }
          };
          var authSignup = global.supabaseConfigReady.then(function (config) {
            return fetch(config.url + '/auth/v1/signup', {
              method: 'POST',
              headers: {
                'apikey': config.key,
                'Content-Type': 'application/json'
              },
              body: JSON.stringify(authPayload)
            });
          }).then(function (authRes) {
            return authRes.json().catch(function () { return {}; });
          }).catch(function () { return {}; });

          return authSignup.then(function () {
            // Hash password using SHA-256 for public.users storage so plain text is NEVER stored
            var hashFn = global.sha256Hex || function (s) { return Promise.resolve(s); };
            return hashFn(pwd).then(function (hashedPassword) {
              var newUser = {
                full_name: cleanFullName,
                email: cleanEmail,
                password_hash: hashedPassword,
                role: body.role || 'Teacher',
                is_active: true
              };

              function insertUser(payload) {
                return SB('users', { method: 'POST', body: payload }).catch(function (dbErr) {
                  // If the database still has a NOT NULL constraint on username, supply an automatic unique fallback
                  if (payload.username === undefined && dbErr && (String(dbErr.message || '').indexOf('username') >= 0 || dbErr.code === '23502')) {
                    var fallbackUser = Object.assign({}, payload, {
                      username: cleanEmail.split('@')[0].replace(/[^a-zA-Z0-9_]/g, '') + '_' + Math.floor(1000 + Math.random() * 9000)
                    });
                    return SB('users', { method: 'POST', body: fallbackUser });
                  }
                  throw dbErr;
                });
              }

              return insertUser(newUser).then(function (res) {
                var created = res && res[0];
                if (!created) throw new Error('Teacher account could not be created.');
                var saveAssignments = newUser.role === 'Teacher'
                  ? saveSupabaseAssignments(created.id, body.assignments || [])
                  : Promise.resolve();
                return saveAssignments.then(function () {
                  var createdName = created.full_name || newUser.full_name;
                  var createdUsername = created.username || newUser.username;
                  var createdRole = String(created.role || newUser.role || 'Teacher').toLowerCase();
                  logAction(
                    'ACCOUNT_CREATED',
                    'Added a new teacher account: ' + createdName +
                      (createdUsername ? ' (' + createdUsername + ')' : '') + '.',
                    'Success',
                    'Account Creation and Modification'
                  );
                  return { ok: true, id: created.id };
                });
              });
            });
          });
        });
      }

      if (method === 'PUT' && userId) {
        var upUser = {};
        if (body.full_name !== undefined) upUser.full_name = String(body.full_name || '').trim();

        var pwdPromise = Promise.resolve();
        if (body.password) {
          var pwdVal = (global.validateTeacherPassword || function (p) {
            if (/\s/.test(p)) return { valid: false, error: 'Password must not contain any spaces.' };
            if (p.length < 8) return { valid: false, error: 'Password must be at least 8 characters long.' };
            if (!/[A-Z]/.test(p)) return { valid: false, error: 'Password must contain at least one uppercase letter (A–Z).' };
            if (!/[a-z]/.test(p)) return { valid: false, error: 'Password must contain at least one lowercase letter (a–z).' };
            if (!/[0-9]/.test(p)) return { valid: false, error: 'Password must contain at least one number (0–9).' };
            if (!/[!@#$%^&*()_+\-=\[\]{};':"\\|,.<>\/?`~]/.test(p)) return { valid: false, error: 'Password must contain at least one special character.' };
            return { valid: true };
          })(body.password, body.password);

          if (!pwdVal.valid) {
            return Promise.reject(new Error(pwdVal.error));
          }

          var hashFn = global.sha256Hex || function (s) { return Promise.resolve(s); };
          pwdPromise = hashFn(body.password).then(function (hashed) {
            upUser.password_hash = hashed;
          });
        }

        var emailPromise = Promise.resolve();
        if (body.email !== undefined) {
          var cleanEmail = String(body.email || '').trim().toLowerCase();
          var emailValidation = validateEmailFormat(cleanEmail);
          if (!emailValidation.valid) {
            return Promise.reject(new Error(emailValidation.error));
          }
          emailPromise = SB('users?email=ilike.' + encodeURIComponent(cleanEmail) + '&id=neq.' + userId + '&select=id,email&limit=1').then(function (existing) {
            if (existing && existing.length > 0) {
              throw new Error('An account with this email address already exists (' + cleanEmail + '). Please use a different email.');
            }
            upUser.email = cleanEmail;
          });
        }

        var currentAccountPromise = SB(
          'users?id=eq.' + encodeURIComponent(userId) +
            '&role=eq.Teacher&select=id,full_name,email,username,is_active&limit=1'
        ).then(function (rows) {
          var current = rows && rows[0];
          if (!current) throw new Error('Teacher account not found.');
          return current;
        });
        var currentAssignmentsPromise = body.assignments !== undefined
          ? SB(
            'teacher_sections?user_id=eq.' + encodeURIComponent(userId) +
              '&select=section_id,subject_name,is_active,day,start_time,late_after,end_time'
          )
          : Promise.resolve([]);

        return Promise.all([emailPromise, pwdPromise, currentAccountPromise, currentAssignmentsPromise]).then(function (results) {
          var currentAccount = results[2];
          var currentAssignments = results[3] || [];
          var userUpdatePromise = Object.keys(upUser).length > 0
            ? SB('users?id=eq.' + userId + '&role=eq.Teacher', { method: 'PATCH', body: upUser })
            : SB('users?id=eq.' + userId + '&role=eq.Teacher&select=id,full_name');

          return userUpdatePromise.then(function (rows) {
            if (!rows || !rows.length) throw new Error('Teacher account not found.');
            var teacherName = rows[0].full_name || currentAccount.full_name || ('User ID ' + userId);
            var saveAssignments = body.assignments !== undefined
              ? saveSupabaseAssignments(userId, body.assignments)
              : Promise.resolve();
            return saveAssignments.then(function () {
              var changedFields = [];
              if (upUser.full_name !== undefined &&
                  String(upUser.full_name).trim() !== String(currentAccount.full_name || '').trim()) {
                changedFields.push('name');
              }
              if (upUser.email !== undefined &&
                  String(upUser.email).toLowerCase() !== String(currentAccount.email || '').toLowerCase()) {
                changedFields.push('email');
              }
              if (body.password) changedFields.push('password');
              if (body.assignments !== undefined) {
                var activeAssignments = currentAssignments.filter(function (assignment) {
                  return assignment.is_active !== false;
                });
                var subjectKeysBefore = activeAssignments.map(function (assignment) {
                  return String(assignment.section_id) + '|' + String(assignment.subject_name || '').trim().toLowerCase();
                }).sort();
                var subjectKeysAfter = body.assignments.filter(function (assignment) {
                  return assignment && assignment.section_id && assignment.is_active !== false;
                }).map(function (assignment) {
                  return String(assignment.section_id) + '|' + String(assignment.subject_name || '').trim().toLowerCase();
                }).sort();
                if (JSON.stringify(subjectKeysBefore) !== JSON.stringify(subjectKeysAfter)) {
                  changedFields.push('subject');
                }
                var existingBySubject = {};
                activeAssignments.forEach(function (assignment) {
                  var key = String(assignment.section_id) + '|' + String(assignment.subject_name || '').trim().toLowerCase();
                  existingBySubject[key] = assignment;
                });
                var requestedBySubject = {};
                body.assignments.filter(function (assignment) {
                  return assignment && assignment.section_id && assignment.is_active !== false;
                }).forEach(function (assignment) {
                  var key = String(assignment.section_id) + '|' + String(assignment.subject_name || '').trim().toLowerCase();
                  requestedBySubject[key] = assignment;
                });
                var sharedSubjects = Object.keys(existingBySubject).filter(function (key) {
                  return Object.prototype.hasOwnProperty.call(requestedBySubject, key);
                });
                var scheduleChanged = sharedSubjects.some(function (key) {
                  var existing = existingBySubject[key];
                  var requested = requestedBySubject[key];
                  var scheduleBefore = [
                    String(existing.day || 'Monday - Friday').toLowerCase(),
                    String(existing.start_time || '').slice(0, 5),
                    String(existing.late_after || '').slice(0, 5),
                    String(existing.end_time || '').slice(0, 5)
                  ].join('|');
                  var scheduleAfter = [
                    String(requested.day || 'Monday - Friday').toLowerCase(),
                    String(requested.start_time || '').slice(0, 5),
                    String(requested.late_after || '').slice(0, 5),
                    String(requested.end_time || '').slice(0, 5)
                  ].join('|');
                  return scheduleBefore !== scheduleAfter;
                });
                if (scheduleChanged) changedFields.push('schedule');
              }
              var fieldOrder = { name: 0, email: 1, subject: 2, schedule: 3, password: 4 };
              changedFields.sort(function (a, b) { return fieldOrder[a] - fieldOrder[b]; });
              var changeSummary = 'Updated teacher account information: ' + teacherName +
                (changedFields.length ? ' (' + changedFields.join(', ') + ')' : '') + '.';
              logAction(
                'ACCOUNT_UPDATED',
                changeSummary,
                'Success',
                'Account Creation and Modification'
              );
              return { ok: true };
            });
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
              logAction(
                next ? 'ACCOUNT_ACTIVATED' : 'ACCOUNT_DEACTIVATED',
                (next ? 'Activated teacher account: ' : 'Deactivated teacher account: ') + curr.full_name + '.',
                'Success',
                'Account Creation and Modification'
              );
              return { ok: true, is_active: next };
            });
          });
        }
        if (query.action === 'reset_password') {
          return SB('users?id=eq.' + userId + '&role=eq.Teacher&select=id,full_name&limit=1').then(function (rows) {
            if (!rows || !rows.length) throw new Error('Teacher account not found.');
            return SB('users?id=eq.' + userId + '&role=eq.Teacher', { method: 'PATCH', body: { password_hash: body.password } }).then(function () {
              logAction('PASSWORD_RESET', 'Updated ' + rows[0].full_name + ' (password changed)');
              return { ok: true };
            });
          });
        }
      }

      if (method === 'DELETE' && userId) {
        if (!currentUser || currentUser.role !== 'Administrator') {
          return Promise.reject(new Error('Only administrators can delete teacher accounts.'));
        }
        return SB('users?id=eq.' + userId + '&select=id,full_name,email,username,role&limit=1').then(function (rows) {
          var targetUser = rows && rows[0];
          if (!targetUser) throw new Error('Teacher account not found.');
          if (targetUser.role === 'Administrator') {
            throw new Error('Administrator accounts cannot be deleted.');
          }

          // 1. Unassign teacher_sections without deleting or modifying subject/schedule records
          return SB('teacher_sections?user_id=eq.' + userId, { method: 'PATCH', body: { user_id: null } }).then(function () {
            // 2. Clear corrected_by on attendance records
            return SB('attendance?corrected_by=eq.' + userId, { method: 'PATCH', body: { corrected_by: null } }).catch(function () { return []; });
          }).then(function () {
            // 3. Clear activity_logs user_id
            return SB('activity_logs?user_id=eq.' + userId, { method: 'PATCH', body: { user_id: null } }).catch(function () { return []; });
          }).then(function () {
            // 4. Delete sessions
            return SB('sessions?user_id=eq.' + userId, { method: 'DELETE' }).catch(function () { return []; });
          }).then(function () {
            // 5. Delete user account
            return SB('users?id=eq.' + userId + '&role=eq.Teacher', { method: 'DELETE' });
          }).then(function () {
            logAction(
              'DELETE_TEACHER',
              'Deleted a teacher account: ' + targetUser.full_name +
                (targetUser.username ? ' (' + targetUser.username + ')' : '') + '.',
              'Success',
              'Account Creation and Modification'
            );
            return { ok: true };
          });
        });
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
          SBAll('students?is_active=eq.true&select=section_id&order=id'),
          SB('teacher_sections?is_active=eq.true&select=id,user_id,section_id,subject_name,day,start_time,late_after,end_time,is_active,users(id,full_name,role)'),
          SB('attendance_schedules?select=*')
        ]).then(function (res) {
          var secs = res[0] || [];
          var sectionSubjects = buildSectionSubjects(res[1], res[2]);
          var stus = res[3] || [];
          var ts = res[4] || [];
          var schs = res[5] || [];
          var localSchedules = query.refresh ? {} : getLocalSubjectSchedules();

          return secs.map(function (s) {
            var activeCount = stus.filter(function (st) { return st.section_id === s.id; }).length;
            var subjects = sectionSubjects[String(s.id)] || [];
            if (!subjects.length && s.subject_name) subjects.push(s.subject_name);

            var defaultSched = schs.filter(function (sc) { return sc.section_id === s.id; })[0];
            var subSchedules = {};
            var subTeachers = {};
            var subjectAssignmentIds = {};

            subjects.forEach(function (sub) {
              var subKey = String(s.id) + '|' + sub.toLowerCase();
              var matchingAssignments = ts.filter(function (t) {
                return String(t.section_id) === String(s.id) &&
                  String(t.subject_name || '').toLowerCase() === sub.toLowerCase();
              });
              var scheduledAssignments = matchingAssignments.filter(function (assignment) {
                return Boolean(assignment.day || assignment.start_time || assignment.late_after || assignment.end_time);
              });
              subjectAssignmentIds[sub] = matchingAssignments.filter(function (assignment) {
                return !assignment.day && !assignment.start_time && !assignment.late_after && !assignment.end_time;
              }).map(function (assignment) {
                return assignment.id;
              });

              // Find teacher assigned to this subject
              var assignedTeacherRow = matchingAssignments.filter(function (t) {
                return t.users && t.users.role === 'Teacher';
              })[0];
              subTeachers[sub] = assignedTeacherRow && assignedTeacherRow.users ? assignedTeacherRow.users.full_name : 'Unassigned';

              // Find schedule for this subject
              var schedRow = scheduledAssignments[0];

              if (schedRow) {
                var usesSectionFallback = sub.toLowerCase() === String(s.subject_name || '').toLowerCase() ||
                  subjects.length === 1;
                subSchedules[sub] = {
                  id: schedRow.id,
                  schedule_source: 'teacher_sections',
                  start_time: schedRow.start_time,
                  late_after: schedRow.late_after,
                  end_time: schedRow.end_time || (usesSectionFallback && defaultSched ? defaultSched.end_time : null),
                  day: schedRow.day || (usesSectionFallback && defaultSched ? (defaultSched.day || defaultSched.days) : null),
                  assignment_ids: scheduledAssignments.filter(function (assignment) {
                    return String(assignment.day || '') === String(schedRow.day || '') &&
                      String(assignment.start_time || '') === String(schedRow.start_time || '') &&
                      String(assignment.late_after || '') === String(schedRow.late_after || '') &&
                      String(assignment.end_time || '') === String(schedRow.end_time || '');
                  }).map(function (assignment) {
                    return assignment.id;
                  })
                };
              } else if (localSchedules[subKey]) {
                subSchedules[sub] = localSchedules[subKey];
              } else if (defaultSched && (sub.toLowerCase() === (s.subject_name || '').toLowerCase() || subjects.length === 1)) {
                subSchedules[sub] = {
                  id: defaultSched.id || null,
                  schedule_source: 'attendance_schedules',
                  start_time: defaultSched.start_time,
                  late_after: defaultSched.late_after,
                  end_time: defaultSched.end_time || null,
                  day: defaultSched.day || defaultSched.days || null
                };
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

            var secStart = defaultSched ? defaultSched.start_time : null;
            var secLate  = defaultSched ? defaultSched.late_after : null;
            var secEnd   = defaultSched ? defaultSched.end_time : null;
            var secDay   = defaultSched ? (defaultSched.day || defaultSched.days || null) : null;

            if (!secStart && subjects.length > 0) {
              var firstSubSched = subSchedules[subjects[0]];
              if (firstSubSched) {
                secStart = firstSubSched.start_time;
                secLate  = firstSubSched.late_after;
                secEnd   = firstSubSched.end_time;
                secDay   = firstSubSched.day;
              }
            }

            return {
              id: s.id,
              name: s.name,
              subject_name: s.subject_name || '',
              subject_names: subjects.join(', '),
              subjects: subjects,
              subject_schedules: subSchedules,
              subject_assignment_ids: subjectAssignmentIds,
              schedule_id: defaultSched ? defaultSched.id || null : null,
              schedule_source: defaultSched ? 'attendance_schedules' : null,
              subject_teachers: subTeachers,
              grade_level: s.grade_level,
              grade_subject_id: s.grade_subject_id || null,
              school_year: s.school_year,
              active_students: activeCount,
              teachers: teacherList || 'Unassigned',
              day: secDay,
              start_time: secStart,
              late_after: secLate,
              end_time: secEnd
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
        var endTime = body.end_time;
        var day = body.day || body.days || 'Monday - Friday';
        if (startTime || lateTime || endTime) {
          var timePattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
          if (!timePattern.test(startTime || '') || !timePattern.test(lateTime || '') || (endTime && !timePattern.test(endTime || ''))) {
            return Promise.reject(new Error('Enter valid start, late cutoff, and end times.'));
          }
          if (lateTime < startTime) {
            return Promise.reject(new Error('Late cutoff time must be at or after the class start time.'));
          }
          if (endTime && endTime <= lateTime) {
            return Promise.reject(new Error('Class end time must be after the late cutoff time.'));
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
                return SB('teacher_sections?section_id=eq.' + sId + '&is_active=eq.true&select=subject_name,start_time,late_after,end_time').then(function (ts) {
                  ts = ts || [];
                  var nStart = startTime.slice(0, 5);
                  var nEnd   = (endTime || lateTime).slice(0, 5);
                  for (var i = 0; i < ts.length; i++) {
                    var r = ts[i];
                    if (String(r.subject_name || '').toLowerCase() === subjectName.toLowerCase()) continue;
                    if (!r.start_time || !r.late_after) continue;
                    var exStart = String(r.start_time).slice(0, 5);
                    var exEnd   = r.end_time ? String(r.end_time).slice(0, 5) : String(r.late_after).slice(0, 5);
                    if (nStart < exEnd && exStart < nEnd) {
                      throw new Error('Schedule conflict in ' + secs[0].name + '! The time ' + formatTime12(nStart) + ' – ' + formatTime12(nEnd) + ' overlaps with the existing schedule for ' + r.subject_name + ' (' + formatTime12(exStart) + ' – ' + formatTime12(exEnd) + '). Please choose a different time slot.');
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
                        var lEnd   = lSched.end_time ? String(lSched.end_time).slice(0, 5) : String(lSched.late_after).slice(0, 5);
                        if (nStart < lEnd && lStart < nEnd) {
                          throw new Error('Schedule conflict in ' + secs[0].name + '! The time ' + formatTime12(nStart) + ' – ' + formatTime12(nEnd) + ' overlaps with the existing schedule for ' + sub + ' (' + formatTime12(lStart) + ' – ' + formatTime12(lEnd) + '). Please choose a different time slot.');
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
            persistSubjectSchedule(sId, subjectName, startTime, lateTime, endTime, day);
            var startVal = startTime.length === 5 ? startTime + ':00' : startTime;
            var lateVal = lateTime.length === 5 ? lateTime + ':00' : lateTime;
            var endVal = endTime ? (endTime.length === 5 ? endTime + ':00' : endTime) : null;
            var dayVal = day || 'Monday - Friday';
            var schedBody = { start_time: startVal, late_after: lateVal, end_time: endVal, day: dayVal };
            SB('attendance_schedules?section_id=eq.' + sId).then(function (existing) {
              if (existing && existing.length) {
                return SB('attendance_schedules?section_id=eq.' + sId, { method: 'PATCH', body: schedBody });
              } else {
                return SB('attendance_schedules', { method: 'POST', body: Object.assign({ section_id: sId }, schedBody) });
              }
            }).catch(function () {});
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
                persistSubjectSchedule(section.id, subjectName, startTime, lateTime, endTime, day);
                var startVal2 = startTime.length === 5 ? startTime + ':00' : startTime;
                var lateVal2 = lateTime.length === 5 ? lateTime + ':00' : lateTime;
                var endVal2 = endTime ? (endTime.length === 5 ? endTime + ':00' : endTime) : null;
                var dayVal2 = day || 'Monday - Friday';
                var schedBody2 = { start_time: startVal2, late_after: lateVal2, end_time: endVal2, day: dayVal2 };
                SB('attendance_schedules?section_id=eq.' + section.id).then(function (existing) {
                  if (existing && existing.length) {
                    return SB('attendance_schedules?section_id=eq.' + section.id, { method: 'PATCH', body: schedBody2 });
                  } else {
                    return SB('attendance_schedules', { method: 'POST', body: Object.assign({ section_id: section.id }, schedBody2) });
                  }
                }).catch(function () {});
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
          logAction(
            'SECTION_UPDATED',
            'Updated class information or settings: ' + (body.name || updatedSectionName || ('Section #' + secId)) + '.',
            'Success',
            'Schedule Creation and Modification'
          );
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
              logAction(
                'SUBJECT_REMOVED',
                'Deleted a class: Section #' + secId + ' — ' + removeSubject + '.',
                'Success',
                'Schedule Creation and Modification'
              );
              return { ok: true };
            });
        }

        return SB('sections?id=eq.' + secId, { method: 'DELETE' }).then(function () {
          logAction(
            'SECTION_DELETED',
            'Deleted a class: Section ID ' + secId + '.',
            'Success',
            'Schedule Creation and Modification'
          );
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
          device_key: 'devkey_' + Math.random().toString(36).substring(2) + Date.now().toString(36)
        };
        if (body.status) newDev.status = body.status;
        return SB('devices', { method: 'POST', body: newDev }).catch(function (err) {
          if (err && String(err.message || '').indexOf('status') >= 0) {
            delete newDev.status;
            return SB('devices', { method: 'POST', body: newDev });
          }
          throw err;
        }).then(function (res) {
          logAction('DEVICE_REGISTERED', newDev.name + ' (' + newDev.device_code + ')');
          return { ok: true, id: res && res[0] ? res[0].id : 1, device_key: newDev.device_key };
        });
      }

      if (method === 'PUT' && devId) {
        var upDev = { name: body.name, location: body.location };
        if (body.status !== undefined) upDev.status = body.status;
        return SB('devices?id=eq.' + devId, { method: 'PATCH', body: upDev }).catch(function (err) {
          if (err && String(err.message || '').indexOf('status') >= 0) {
            delete upDev.status;
            return SB('devices?id=eq.' + devId, { method: 'PATCH', body: upDev });
          }
          throw err;
        }).then(function () {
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
          return getTeacherSchedule(currentUser.user_id, currentUser.assignments);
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
        var startT = timeTo24(body.start_time);
        var lateT = timeTo24(body.late_after);
        var endT = timeTo24(body.end_time);
        var dayVal = body.day || body.days || 'Monday - Friday';

        if (!startT || !lateT || !endT) {
          return Promise.reject(new Error('Day, start time, late cutoff time, and end time are required.'));
        }
        var timePattern = /^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/;
        if (!timePattern.test(startT) || !timePattern.test(lateT) || !timePattern.test(endT)) {
          return Promise.reject(new Error('Enter valid times.'));
        }
        if (lateT.slice(0, 5) < startT.slice(0, 5)) {
          return Promise.reject(new Error('Late cutoff time must be at or after the class start time.'));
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
              return SB(filter, { method: 'PATCH', body: schedBody }).catch(function (err) {
                if (/Could not find.*column|column.*does not exist/i.test(err.message || '')) {
                  return SB(filter, { method: 'PATCH', body: legacySchedBody });
                }
                throw err;
              });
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
            logAction(
              'SETTINGS_UPDATED',
              'Updated an attendance schedule: Section ' + sId + (subjectName ? ' (' + subjectName + ')' : '') + '.',
              'Success',
              'Schedule Creation and Modification'
            );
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
            logAction(
              'SETTINGS_UPDATED',
              'Removed an attendance schedule: Section ' + sectionId + ' (' + subjectName + ').',
              'Success',
              'Schedule Creation and Modification'
            );
            return { ok: true };
          });
        }

        var sectionFilter = 'attendance_schedules?section_id=eq.' + encodeURIComponent(sectionId);
        return SB(sectionFilter, { method: 'DELETE' }).then(function () {
          logAction(
            'SETTINGS_UPDATED',
            'Removed an attendance schedule: Section ' + sectionId + '.',
            'Success',
            'Schedule Creation and Modification'
          );
          return { ok: true };
        });
      }
    }

    // 9. LOGS
    if (base === 'logs.php') {
      if (method === 'POST') {
        return logAction(
          body && body.action,
          body && body.details,
          body && body.result || 'Success',
          body && body.category
        ).then(function (res) {
          return { ok: true, data: res };
        });
      }
      var lSearchQ = query.q ? String(query.q).toLowerCase() : '';
      var lCatQ = (query.cat && query.cat !== 'All Categories') ? query.cat : '';
      var lOffset = parseInt(query.offset || '0', 10);
      var lLimit = Math.min(parseInt(query.limit || '10', 10), 500);

      var lQuery = 'activity_logs?select=*&order=created_at.desc&limit=5000';
      if (currentUser && currentUser.role === 'Teacher') {
        lQuery += '&user_id=eq.' + (currentUser.user_id || currentUser.id);
      }
      return SB(lQuery).then(function (allRows) {
        var filtered = [];
        var normalizedCategoryFilter = String(lCatQ || '').trim().toLowerCase();
        var isManualAttendanceFilter = normalizedCategoryFilter === 'manual attendance modification' ||
          normalizedCategoryFilter === 'attendance correction or manual modification';
        (allRows || []).forEach(function (l) {
          var cat = getLogCategory(l.action, l.category);
          if (!cat) return; // exclude non-approved actions
          if (lCatQ && (isManualAttendanceFilter
            ? cat !== 'Manual Attendance Modification'
            : cat !== lCatQ)) return; // category filter
          if (lSearchQ) {
            var haystack = (
              (l.action || '') + ' ' +
              (l.details || '') + ' ' +
              (l.user_label || '')
            ).toLowerCase();
            if (haystack.indexOf(lSearchQ) < 0) return;
          }
          l.category = cat;
          filtered.push(l);
        });
        var total = filtered.length;
        var rows = filtered.slice(lOffset, lOffset + lLimit);
        return { rows: rows, total: total };
      });
    }

    // 10. REPORTS
    if (base === 'reports.php') {
      var repType = query.type || 'Daily';
      var repDate = query.date || todayPHT();
      if (!isValidDateString(repDate)) {
        return Promise.reject(new Error('Report date must be a valid YYYY-MM-DD date.'));
      }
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
        dateA = PHT.addDays(repDate, -6);
      } else if (repType === 'Monthly') {
        dateA = repDate.slice(0, 8) + '01';
        var dateParts = repDate.split('-').map(Number);
        var lastDay = new Date(Date.UTC(dateParts[0], dateParts[1], 0)).getUTCDate();
        dateB = repDate.slice(0, 8) + p2(lastDay);
      }

      var stuUrl = 'students?is_active=eq.true&select=id,student_id,full_name,sections(name,grade_level)&order=full_name,id';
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
        SBAll(stuUrl),
        SBAll('attendance?date=gte.' + dateA + '&date=lte.' + dateB + '&select=id,student_id,status,assignment_id&order=id')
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
            grade_level: s.sections ? s.sections.grade_level : '',
            present: c.Present,
            late: c.Late,
            absent: c.Absent,
            excused: c.Excused,
            rate: rate
          };
        });

        if (exportExcel) {
          var cleanCsv = function (val) {
            var s = String(val == null ? '' : val).replace(/"/g, '""');
            return /^[=\+\-@\t\r]/.test(s) ? "'" + s : s;
          };
          var csv = '\uFEFF"Attendance Report","' + cleanCsv(repType) + '","' + cleanCsv(dateA) + ' to ' + cleanCsv(dateB) + '"\n';
          csv += '"Student ID","Full Name","Section","Present","Late","Absent","Excused","Attendance Rate"\n';
          rows.forEach(function (r) {
            csv += '"' + cleanCsv(r.student_id) + '","' + cleanCsv(r.full_name) + '","' + cleanCsv(r.section_name) + '",' +
              r.present + ',' + r.late + ',' + r.absent + ',' + r.excused + ',"' + cleanCsv(r.rate) + '"\n';
          });
          var blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
          var link = document.createElement('a');
          link.href = URL.createObjectURL(blob);
          link.download = 'attendance_report_' + todayPHT() + '.csv';
          link.click();
          var exportLog = query.activity === 'exported'
            ? recordLocalReportActivity('Exported Excel')
            : Promise.resolve();
          return exportLog.then(function () { return { ok: true }; });
        }

        var report = {
          type: repType,
          date_from: dateA,
          date_to: dateB,
          rows: rows
        };
        if (query.activity === 'generated') {
          return recordLocalReportActivity('Generated Report')
            .then(function () { return report; });
        }
        return report;
      });
    }

    // Default: forward to native fetch
    return fetch(path, opts);
  };

  console.log('✓ Supabase API Router ready (100% Serverless)');
})(window);
