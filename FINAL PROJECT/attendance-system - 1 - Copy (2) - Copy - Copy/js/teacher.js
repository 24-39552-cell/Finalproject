(function () {
  'use strict';

  /* ---- DOM & String Helpers ---- */
  var $ = function (s) { return document.querySelector(s); };
  var e = function (s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  };
  var p2 = function (n) { return ('0' + n).slice(-2); };
  var dstr = function (d) {
    return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate());
  };
  var TODAY = dstr(new Date());

  /* ---- Auth Guard & Session ---- */
  var AUTH = null;
  try {
    AUTH = JSON.parse(sessionStorage.getItem('att_user'));
  } catch (err) {}

  if (!AUTH || AUTH.role !== 'Teacher') {
    window.location.href = 'login.html';
    return;
  }

  // Update header display
  var whoNameEl = $('#who_name');
  if (whoNameEl) {
    whoNameEl.textContent = AUTH.full_name || 'Teacher';
  }
  var initialsEl = $('#user_initials');
  if (initialsEl) {
    initialsEl.textContent = (AUTH.full_name || 'Teacher').split(/\s+/).map(function (part) {
      return part.charAt(0);
    }).join('').slice(0, 2).toUpperCase();
  }
  var dt0El = $('#dt0');
  if (dt0El) {
    dt0El.textContent = new Date().toLocaleDateString(undefined, {
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric'
    });
  }

  var clEl = $('#cl');
  if (clEl) {
    clEl.textContent = (AUTH.assignments || []).map(function (assignment) {
      return assignment.section_name + (assignment.subject_name ? ' · ' + assignment.subject_name : '');
    }).join(', ') || (AUTH.section_name
      ? AUTH.section_name + (AUTH.subject_name ? ' · ' + AUTH.subject_name : '')
      : 'No subject assignments');
  }

  // Logout link handler
  var outLink = $('.out');
  if (outLink) {
    outLink.addEventListener('click', function (ev) {
      ev.preventDefault();
      fetch('api/auth.php?action=logout', {
        method: 'POST',
        headers: { 'X-Session-Token': AUTH ? AUTH.token : '' }
      }).finally(function () {
        sessionStorage.clear();
        window.location.href = 'login.html';
      });
    });
  }

  /* ---- API Client ---- */
  function api(path, opts) {
    if (window.supabaseApiRouter) {
      return window.supabaseApiRouter(path, opts);
    }
    opts = opts || {};
    opts.credentials = 'include';
    if (!opts.headers) opts.headers = {};
    if (AUTH && AUTH.token) opts.headers['X-Session-Token'] = AUTH.token;
    return fetch('api/' + path, opts).then(function (res) {
      if (res.status === 401) {
        sessionStorage.clear();
        window.location.href = 'login.html';
        throw new Error('Unauthorized');
      }
      return res;
    });
  }

  function apiJSON(path, opts) {
    if (window.supabaseApiRouter) {
      return window.supabaseApiRouter(path, opts);
    }
    return api(path, opts).then(function (res) {
      return res.json().then(function (data) {
        if (!res.ok) {
          throw new Error(data.error || 'Server error (' + res.status + ')');
        }
        return data;
      });
    });
  }

  function apiPost(path, body) {
    return apiJSON(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
  }

  function apiPut(path, body) {
    return apiJSON(path, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
  }

  function apiPatch(path, body) {
    return apiJSON(path, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
  }

  /* ---- UI Constants & Badges ---- */
  var NAV = [
    ['dash', 'Dashboard'],
    ['stu', 'My Students'],
    ['bio', 'Biometric Registration'],
    ['att', 'Attendance'],
    ['schedule', 'Class Schedule'],
    ['rep', 'Reports']
  ];

  var CL = {
    Present: 'ok',
    Late: 'warn',
    Absent: 'bad',
    Excused: 'info',
    Active: 'ok',
    Inactive: 'bad',
    Yes: 'ok',
    No: 'warn',
    Registered: 'ok',
    'Not registered': 'warn',
    Success: 'ok',
    Failed: 'bad'
  };

  var bd = function (t) {
    var c = CL[t] || 'line';
    return '<span class="b" style="--c:var(--' + c + ')">' + e(t) + '</span>';
  };

  var btn = function (a, id, t) {
    return '<button class="sb" data-a="' + a + '" data-id="' + id + '">' + t + '</button>';
  };

  function tbl(headers, rows) {
    return (
      '<div class="tw"><table><thead><tr>' +
      headers.map(function (x) { return '<th>' + x + '</th>'; }).join('') +
      '</tr></thead><tbody>' +
      (rows.length
        ? rows.map(function (r) {
            return '<tr>' + r.map(function (c) { return '<td>' + c + '</td>'; }).join('') + '</tr>';
          }).join('')
        : '<tr><td colspan="' + headers.length + '" class="mut">No records found.</td></tr>') +
      '</tbody></table></div>'
    );
  }

  function sel(k, label, options, val) {
    return (
      '<select data-f="' + k + '" aria-label="' + label + '">' +
      '<option value="">' + label + '</option>' +
      options.map(function (x) {
        var optVal = typeof x === 'object' ? x.id : x;
        var optTxt = typeof x === 'object' ? x.name : x;
        var isSel = String(optVal) === String(val) ? ' selected' : '';
        return '<option value="' + e(optVal) + '"' + isSel + '>' + e(optTxt) + '</option>';
      }).join('') +
      '</select>'
    );
  }

  function inp(k, ph, type, val) {
    return (
      '<input data-f="' + k + '" type="' + (type || 'search') + '" placeholder="' + ph +
      '" aria-label="' + ph + '" value="' + e(val || '') + '">'
    );
  }

  function stat(l, v, c, note) {
    var paths = {
      ok: '<path d="M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="10" cy="7" r="4"/><path d="M20 8v6M23 11h-6"/>',
      warn: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
      bad: '<path d="M12 9v4M12 17h.01"/><circle cx="12" cy="12" r="9"/>',
      info: '<path d="M12 8v4l3 2"/><circle cx="12" cy="12" r="9"/>',
      sheet: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M8 2v4M16 2v4M3 10h18"/>'
    };
    var icon = l === 'Present today' ? paths.sheet : paths[c] || paths.info;
    return (
      '<div class="card stat" style="--c:var(--' + c + ')">' +
      '<div class="stat-heading"><span>' + l + '</span><i class="stat-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + icon + '</svg></i></div>' +
      '<b class="stat-value">' + v + '</b><span class="stat-note">' + note + '</span></div>'
    );
  }

  var LAST_TABLE = [];
  function toast(msg, ms) {
    var t = $('#toast');
    if (!t) return;
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toast.timer);
    toast.timer = setTimeout(function () {
      t.classList.remove('show');
    }, ms || 3000);
  }

  function copyLastTable() {
    if (!LAST_TABLE.length) {
      toast('No data to copy.');
      return;
    }
    var t = LAST_TABLE.map(function (r) { return r.join('\t'); }).join('\n');
    (navigator.clipboard ? navigator.clipboard.writeText(t) : Promise.reject())
      .then(function () {
        toast('Copied table data. Paste directly into Excel.');
      })
      .catch(function () {
        toast('Clipboard copy unavailable.');
      });
  }

  /* ---- Application State ---- */
  var V = 'dash';
  var F = {};
  var MY_STUDENTS = [];
  var SCHEDULES = [];
  var LIVE_TIMER = null;
  var DASH_REQUEST = 0;

  function loadMyStudents() {
    return apiJSON('students.php').then(function (rows) {
      MY_STUDENTS = rows || [];
      return MY_STUDENTS;
    }).catch(function () {
      MY_STUDENTS = [];
      return [];
    });
  }

  function refreshTeacherProfile() {
    return apiJSON('auth.php?action=me').then(function (res) {
      if (res) {
        AUTH.assignments = res.assignments || [];
        AUTH.assignment_id = res.assignment_id || null;
        AUTH.section_name = res.section_name;
        AUTH.subject_name = res.subject_name || '';
        AUTH.section_id = res.section_id;
        sessionStorage.setItem('att_user', JSON.stringify(AUTH));
        if (clEl) {
          clEl.textContent = AUTH.assignments.map(function (assignment) {
            return assignment.section_name + (assignment.subject_name ? ' · ' + assignment.subject_name : '');
          }).join(', ') || 'No class assignments';
        }
      }
    }).catch(function (error) {
      toast('Could not refresh teacher assignments: ' + error.message);
    });
  }

  function getTeacherAssignment(assignmentId) {
    return (AUTH.assignments || []).filter(function (assignment) {
      return String(assignment.id) === String(assignmentId);
    })[0] || null;
  }

  /* ---- Views ---- */

  /* 1. Teacher Dashboard View (FR-30, FR-31, FR-39) */
  function renderDash() {
    var viewEl = $('#view');
    var requestId = ++DASH_REQUEST;
    viewEl.innerHTML = '<div class="card"><p class="mut">Loading class attendance statistics…</p></div>';

    apiJSON('dashboard.php').then(function (d) {
      if (V !== 'dash' || requestId !== DASH_REQUEST) return;
      var act = d.total_students || 0;
      var pres = d.present_today || 0;
      var late = d.late_today || 0;
      var abs = d.absent_today || 0;
      var exc = d.excused_today || 0;
      var pend = d.not_scanned_today || 0;

      // Roll call status cards
      var roll = d.roll || [];
      var tiles = roll.length
        ? roll.map(function (st) {
            var s = st.status;
            var c = s ? CL[s] : 'muted';
            return (
              '<div class="roll-item"><i class="roll-dot" style="--c:var(--' + c + ')"></i>' +
              '<span class="roll-name">' + e(st.full_name) + '<br><span class="mut">' +
              e(st.section_name || '') + (st.subject_name ? ' · ' + e(st.subject_name) : '') +
              '</span></span>' +
              '<span class="b" style="--c:var(--' + c + ')">' +
              e(s || 'Not yet scanned') + '</span></div>'
            );
          }).join('')
        : '<p class="mut" style="padding:.5rem 0">No students found in your assigned class.</p>';

      var keyLegend = [
        ['Present', 'ok'],
        ['Late', 'warn'],
        ['Absent', 'bad'],
        ['Excused', 'info'],
        ['Not yet scanned', 'line']
      ].map(function (k) {
        return '<span style="--c:var(--' + k[1] + ')">' + k[0] + '</span>';
      }).join('');

      // 7-day attendance rate chart
      var chart = d.attendance_chart || [];
      var bars = chart.map(function (day, i) {
        var attended = (day.present || 0) + (day.late || 0);
        var total = day.total || act || 1;
        var pc = total > 0 ? Math.round((attended / total) * 100) : 0;
        var h = Math.round(pc * 1.08);
        var cx = chart.length > 1 ? 60 + i * (330 / (chart.length - 1)) : 225;
        return (
          '<rect class="chart-bar" x="' + (cx - 12) + '" y="' + (142 - h) + '" width="24" height="' + h +
          '" rx="5"/><text class="chart-value" x="' + cx + '" y="' + Math.max(28, 137 - h) +
          '" text-anchor="middle">' + pc +
          '%</text><text class="chart-axis chart-date" x="' + cx + '" y="164" text-anchor="middle">' +
          day.date.slice(5) + '</text>'
        );
      }).join('');

      // Live attendance list
      var rec = d.recent_attendance || [];
      var rc = rec.length
        ? rec.slice(0, 6).map(function (a) {
            return (
              '<div class="li"><span>' + e(a.student_name) + '<br><span class="mut">' +
              (a.time_in ? a.time_in.slice(0, 5) : '—') + ' · ' + e(a.method) + ' · ' +
              e(a.device_code || 'IoT Sensor') + (a.subject_name ? ' · ' + e(a.subject_name) : '') +
              '</span></span>' + bd(a.status) + '</div>'
            );
          }).join('')
        : '<p class="mut">No scans recorded yet today.</p>';

      // Biometric progress
      var fa = d.face_registered || 0;
      var fp = d.fp_registered || 0;
      var assignments = d.assignments || [];
      var bioTotal = d.unique_students || act;
      var n = Math.max(bioTotal, 1);
      var pr = function (lbl, val) {
        var pct = Math.round((val / n) * 100);
        return (
          '<div class="bio-progress"><p class="bio-progress-label"><span>' +
          lbl + '</span><b>' + val + ' / ' + bioTotal + ' (' + pct + '%)</b></p>' +
          '<div class="prog"><i style="width:' + pct + '%"></i></div></div>'
        );
      };

      // Unscanned students
      var unscanned = roll.filter(function (x) { return !x.status; });
      var pl = unscanned.length
        ? unscanned.slice(0, 6).map(function (x) {
            return '<div class="li"><span>' + e(x.full_name) + '<br><span class="mut">' +
              e(x.section_name || '') + (x.subject_name ? ' · ' + e(x.subject_name) : '') +
              '</span></span><span class="mut">Pending Scan</span></div>';
          }).join('')
        : '<p class="mut">All assigned subject sessions have attendance recorded today.</p>';

      var schedulesHtml = assignments.length
        ? assignments.map(function (assignment) {
            var daysLabel = assignment.day || assignment.days || 'Mon – Fri';
            var startLabel = assignment.start_time ? String(assignment.start_time).slice(0, 5) : 'Not set';
            var lateLabel = assignment.late_after ? String(assignment.late_after).slice(0, 5) : 'Not set';
            var endLabel = assignment.end_time ? String(assignment.end_time).slice(0, 5) : '';
            var timeRange = startLabel + (endLabel ? ' – ' + endLabel : '');
            return '<div class="li"><span><b>' + e(assignment.subject_name || 'Subject') + '</b><br><span class="mut">' +
              e(assignment.section_name) + ' · ' + e(daysLabel) + '</span></span>' +
              '<span class="mut" style="text-align:right"><b>' + e(timeRange) + '</b>' +
              '<br><small style="font-size:11px;color:var(--warn)">Late after ' + e(lateLabel) + '</small>' +
              '</span></div>';
          }).join('')
        : '<p class="mut">No subject or schedule assignments are configured yet.</p>';

      viewEl.innerHTML =
        '<div class="dash-intro"><div><span class="dash-eyebrow">CLASS OVERVIEW</span>' +
        '<h2>Welcome back, ' + e(AUTH.full_name || 'Teacher') + '</h2>' +
        '<p>Here’s what’s happening across your assigned subjects today.</p></div></div>' +
        '<div class="grid dash-stats">' +
        stat('Assigned student sessions', act, 'ok', 'Across your assigned subjects') +
        stat('Present today', pres, 'ok', 'Attendance recorded today') +
        stat('Late today', late, 'warn', 'Arrived after the cutoff') +
        stat('Absent / Excused', abs + exc, 'bad', 'Combined total for today') +
        stat('Not yet scanned', pend, 'info', 'Awaiting today’s check-in') +
        '</div>' +
        '<div class="g2 dash-panels">' +
        '<div class="card"><div class="panel-heading"><h2>Class attendance rate</h2><span class="panel-subtitle">Last 7 school days</span></div>' +
        '<div class="chart-area"><svg viewBox="0 0 420 180" width="100%" role="img" aria-label="Class attendance rate">' +
        '<path class="chart-grid" d="M48 34H410M48 70H410M48 106H410M48 124H410M48 142H410"/>' +
        '<text class="chart-axis" x="4" y="38">100%</text><text class="chart-axis" x="10" y="74">75%</text>' +
        '<text class="chart-axis" x="10" y="110">50%</text><text class="chart-axis" x="10" y="128">25%</text><text class="chart-axis" x="10" y="146">0%</text>' +
        (bars || '<text class="chart-empty" x="230" y="88" text-anchor="middle">No attendance data yet</text><text class="chart-empty-sub" x="230" y="108" text-anchor="middle">Attendance trends will appear when scans are recorded.</text>') +
        '</svg></div></div>' +
        '<div class="card"><div class="panel-heading"><h2>Live IoT attendance scans</h2><span class="live-label"><i></i> Live</span></div>' + rc +
        '<p class="scan-note">Real-time feed connected to ESP32 cameras and fingerprint sensors.</p>' +
        '</div>' +
        '</div>' +
        '<div class="g2 dash-lower">' +
        '<div class="card"><div class="panel-heading"><h2>Subject schedules</h2></div>' +
        schedulesHtml + '<p class="mut">Schedule changes are managed by the Administrator.</p></div>' +
        '<div class="card"><div class="panel-heading"><h2>Biometric registration status</h2><span class="panel-icon" aria-hidden="true">FP</span></div>' +
        pr('Facial Recognition', fa) +
        pr('Fingerprint', fp) +
        '</div>' +
        '<div class="card"><div class="panel-heading"><h2>Not yet scanned today</h2><button class="panel-link" data-v="stu">View students</button></div>' + pl +
        (unscanned.length > 6 ? '<p class="mut">and ' + (unscanned.length - 6) + ' more pending</p>' : '') +
        '</div>' +
        '</div>' +
        '<details class="card dash-roll"><summary>Today\'s roll call by assigned subject</summary>' +
        '<div class="roll">' + tiles + '</div>' +
        '<p class="key">' + keyLegend + '</p></details>';
    }).catch(function (err) {
        if (V !== 'dash' || requestId !== DASH_REQUEST) return;
        viewEl.innerHTML = '<div class="card error show"><p>Failed to load dashboard: ' + e(err.message) + '</p></div>';
    });
  }

  /* 2. My Students View (FR-06, FR-08, FR-09, FR-40) */
  function renderStu() {
    var viewEl = $('#view');
    viewEl.innerHTML =
      '<div class="bar">' +
      inp('q', 'Search student ID or name', 'search', F.q) +
      sel('st', 'All statuses', ['Active', 'Inactive'], F.st) +
      '<button class="btn" data-a="as">Add student to assigned section</button>' +
      '</div>' +
      '<div class="card" id="tb"><p class="mut">Loading students in your assigned class…</p></div>';

    fetchStudentsTable();
  }

  function fetchStudentsTable() {
    var tbEl = $('#tb');
    if (!tbEl) return;

    var params = [];
    if (F.q) params.push('q=' + encodeURIComponent(F.q));
    if (F.st) params.push('status=' + encodeURIComponent(F.st));

    apiJSON('students.php?' + params.join('&')).then(function (rows) {
      MY_STUDENTS = rows || [];
      tbEl.innerHTML =
        '<p class="mut">' + MY_STUDENTS.length + ' student(s) across your assigned sections. Only assigned students are accessible.</p>' +
        tbl(
          ['Student ID', 'Name', 'Section', 'Status', 'Face Biometrics', 'Fingerprint', 'Actions'],
          MY_STUDENTS.map(function (x) {
            return [
              e(x.student_id),
              e(x.full_name),
              e(x.section_name || AUTH.section_name || 'Assigned'),
              bd(x.is_active ? 'Active' : 'Inactive'),
              bd(x.face_registered ? 'Yes' : 'No'),
              bd(x.fingerprint_registered ? 'Yes' : 'No'),
              btn('es', x.id, 'Edit') +
              btn('bf', x.id, x.face_registered ? 'Update Face' : 'Register Face') +
              btn('bp', x.id, x.fingerprint_registered ? 'Update FP' : 'Register FP')
            ];
          })
        );
    }).catch(function (err) {
      tbEl.innerHTML = '<p class="error show">Failed to load students: ' + e(err.message) + '</p>';
    });
  }

  /* 3. Biometric Registration View (FR-10, FR-11, FR-16, FR-17, FR-40) */
  function renderBio() {
    var viewEl = $('#view');
    var stuOpts = MY_STUDENTS.map(function (s) {
      return { id: s.id, name: s.full_name + ' (' + s.student_id + ')' };
    });

    viewEl.innerHTML =
      '<div class="bar">' +
      sel('s', 'Select student to manage biometrics', stuOpts, F.s) +
      '</div>' +
      '<div class="card" id="tb">' + renderBioCard() + '</div>';
  }

  function renderBioCard() {
    var selectedId = F.s;
    var x = MY_STUDENTS.filter(function (s) { return String(s.id) === String(selectedId); })[0];
    if (!x) {
      return '<p class="mut">Select an assigned student above to register or update their physical facial recognition and fingerprint data.</p>';
    }

    var row = function (title, registered, action, actionLabel, desc) {
      return (
        '<div class="card">' +
        '<h2>' + title + '</h2>' +
        '<p>' + bd(registered ? 'Registered' : 'Not registered') + '</p>' +
        '<p class="mut" style="font-size:12px">' + desc + '</p>' +
        btn(action, x.id, actionLabel) +
        '</div>'
      );
    };

    return (
      '<h2 style="margin:0">' + e(x.full_name) + '</h2>' +
      '<p class="mut">Student ID: ' + e(x.student_id) + ' · Class: ' + e(x.section_name || AUTH.section_name || 'Assigned') + '</p>' +
      '<div class="g2" style="margin-top:1rem">' +
      row(
        'Facial Recognition Biometrics',
        x.face_registered,
        'bf',
        x.face_registered ? 'Update Facial Data' : 'Register Face',
        'Captures facial profile via camera and associates template with the student profile.'
      ) +
      row(
        'Fingerprint Biometrics (Backup)',
        x.fingerprint_registered,
        'bp',
        x.fingerprint_registered ? 'Update Fingerprint' : 'Register Fingerprint',
        'Scans optical fingerprint sensor for secondary identification when facial scan fails.'
      ) +
      '</div>'
    );
  }

  /* 4. Attendance View (FR-27, FR-31, FR-32, FR-33, FR-41) */
  function renderAtt() {
    var viewEl = $('#view');
    var statusOpts = ['Present', 'Late', 'Absent', 'Excused'];
    var methodOpts = ['Facial Recognition', 'Fingerprint', 'Manual'];
    var assignmentOpts = (AUTH.assignments || []).map(function (assignment) {
      return {
        id: assignment.id,
        name: assignment.section_name + ' — ' + (assignment.subject_name || 'Subject')
      };
    });

    viewEl.innerHTML =
      '<div class="bar">' +
      inp('q', 'Search student ID or name', 'search', F.q) +
      inp('d', 'Date', 'date', F.d) +
      sel('a', 'All subjects', assignmentOpts, F.a) +
      sel('st', 'All statuses', statusOpts, F.st) +
      sel('m', 'All methods', methodOpts, F.m) +
      '<button class="btn" data-a="ma">Mark attendance manually</button>' +
      '<button class="sb" data-a="cp">Copy for Excel</button>' +
      '<button class="btn" data-a="dl_excel">Export to Excel (.CSV)</button>' +
      '</div>' +
      '<div class="card" id="tb"><p class="mut">Loading attendance records…</p></div>';

    fetchAttendanceTable();
  }

  function fetchAttendanceTable() {
    var tbEl = $('#tb');
    if (!tbEl) return;

    var params = [];
    if (F.q) params.push('q=' + encodeURIComponent(F.q));
    if (F.d) params.push('date=' + encodeURIComponent(F.d));
    if (F.a) params.push('assignment_id=' + encodeURIComponent(F.a));
    if (F.st) params.push('status=' + encodeURIComponent(F.st));
    if (F.m) params.push('method=' + encodeURIComponent(F.m));

    apiJSON('attendance.php?' + params.join('&')).then(function (rows) {
      rows = rows || [];
      LAST_TABLE = [
        ['Date', 'Time', 'Student ID', 'Student', 'Subject', 'Status', 'Method', 'Device / Source']
      ].concat(rows.map(function (r) {
        return [
          r.date,
          r.time_in ? r.time_in.slice(0, 5) : '—',
          r.student_ext_id,
          r.student_name,
          r.subject_name || 'Legacy',
          r.status,
          r.method,
          r.device_code || (r.method === 'Manual' ? 'Manual' : 'IoT')
        ];
      }));

      var recordedStudentIds = rows.map(function (r) { return String(r.student_db_id || r.student_id); });
      var selectedAssignment = (AUTH.assignments || []).filter(function (assignment) {
        return String(assignment.id) === String(F.a || '');
      })[0];
      var pendingStudents = selectedAssignment ? MY_STUDENTS.filter(function (student) {
        return student.is_active && String(student.section_id) === String(selectedAssignment.section_id) &&
          recordedStudentIds.indexOf(String(student.id)) < 0;
      }) : [];

      var pendingHtml = '';
      if (F.d && selectedAssignment && pendingStudents.length) {
        pendingHtml =
          '<h2 style="margin:1.5rem 0 .5rem;font-size:1.05rem">Not yet recorded on ' + e(F.d) + ' (' + pendingStudents.length + ' student' + (pendingStudents.length > 1 ? 's' : '') + ')</h2>' +
          '<p class="mut">Mark students who did not scan at the IoT terminal as Absent or Excused.</p>' +
          tbl(
            ['Student ID', 'Student Name', 'Actions'],
            pendingStudents.map(function (s) {
              return [
                e(s.student_id),
                e(s.full_name),
                btn('mk', s.id + '|Absent|' + selectedAssignment.id, 'Mark Absent') +
                btn('mk', s.id + '|Excused|' + selectedAssignment.id, 'Mark Excused')
              ];
            })
          );
      }

      var scheduleBanner = '';
      if (selectedAssignment) {
        var dayText = selectedAssignment.day || 'Monday - Friday';
        var startText = selectedAssignment.start_time ? String(selectedAssignment.start_time).slice(0, 5) : 'Not set';
        var lateText = selectedAssignment.late_after ? String(selectedAssignment.late_after).slice(0, 5) : 'Not set';
        var endText = selectedAssignment.end_time ? String(selectedAssignment.end_time).slice(0, 5) : 'Not set';
        scheduleBanner = '<div style="margin-bottom:.75rem;padding:.5rem .75rem;background:var(--card);border:1px solid var(--line);border-radius:6px;font-size:12px;display:flex;flex-wrap:wrap;gap:1rem;align-items:center;">' +
          '<span><strong>Configured Schedule:</strong></span>' +
          '<span>Day(s): <b>' + e(dayText) + '</b></span>' +
          '<span>Start: <b>' + e(startText) + '</b></span>' +
          '<span>Late Cutoff: <b style="color:var(--warn)">' + e(lateText) + '</b></span>' +
          '<span>End Time: <b>' + e(endText) + '</b></span>' +
          '</div>';
      }

      tbEl.innerHTML =
        scheduleBanner +
        '<p class="mut">' + rows.length + ' attendance record(s) found across your assigned subjects.' + (F.d ? ' (Filtered by ' + F.d + ')' : '') + '</p>' +
        tbl(
          ['Date', 'Time', 'Student ID', 'Student', 'Subject', 'Status', 'Method', 'Device / Correction', 'Actions'],
          rows.map(function (a) {
            var toggleBtn = '';
            if (a.status === 'Absent') {
              toggleBtn = btn('tg', a.id, 'Change to Excused');
            } else if (a.status === 'Excused') {
              toggleBtn = btn('tg', a.id, 'Change to Absent');
            }
            var corr = a.corrected_by_name ? '<br><span class="mut" style="font-size:11px">Corrected by ' + e(a.corrected_by_name) + '</span>' : '';
            return [
              e(a.date),
              a.time_in ? e(a.time_in.slice(0, 5)) : '—',
              e(a.student_ext_id),
              e(a.student_name),
              e(a.subject_name || 'Legacy'),
              bd(a.status),
              e(a.method),
              e(a.device_code || (a.method === 'Manual' ? 'Manual Entry' : 'IoT Device')) + corr,
              toggleBtn
            ];
          })
        ) +
        pendingHtml;
    }).catch(function (err) {
      tbEl.innerHTML = '<p class="error show">Failed to load attendance records: ' + e(err.message) + '</p>';
    });
  }

  /* 5. Class Schedule View (FR-44) */
  function renderScheduleForm(sectionId) {
    var card = $('#schedule-card');
    if (!card) return;
    if (!SCHEDULES.length) {
      card.innerHTML =
        '<h2>Subject schedules</h2><p class="mut">No schedules are available for your assigned subjects. Ask an administrator to review your assignments.</p>';
      return;
    }
    card.innerHTML =
      '<h2>Subject schedules</h2>' +
      '<p class="mut">Your official class schedules are configured by the Administrator. Attendance statuses follow these configured periods: Present (on time), Late (after late cutoff), and Absent (after class end time).</p>' +
      SCHEDULES.map(function (assignment) {
        var daysVal = assignment.day || assignment.days || 'Monday - Friday';
        var startVal = assignment.start_time ? String(assignment.start_time).slice(0, 5) : 'Not set';
        var lateVal = assignment.late_after ? String(assignment.late_after).slice(0, 5) : 'Not set';
        var endVal = assignment.end_time ? String(assignment.end_time).slice(0, 5) : 'Not set';
        return '<div class="card" style="margin-top:1rem"><h3>' + e(assignment.subject_name || 'Subject') + ' — ' +
          e(assignment.section_name || 'Class') + '</h3>' +
          '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:1rem;margin-top:.75rem;">' +
          '<div><span class="mut" style="font-size:12px;display:block">Scheduled Day(s)</span><b>' + e(daysVal) + '</b></div>' +
          '<div><span class="mut" style="font-size:12px;display:block">Class Start Time</span><b>' + e(startVal) + '</b></div>' +
          '<div><span class="mut" style="font-size:12px;display:block">Late Cutoff</span><b style="color:var(--warn)">' + e(lateVal) + '</b></div>' +
          '<div><span class="mut" style="font-size:12px;display:block">Class End Time</span><b>' + e(endVal) + '</b></div>' +
          '</div>' +
          '<p class="mut" style="font-size:12px;margin-top:.75rem;padding-top:.5rem;border-top:1px solid var(--line)">' +
          'Attendance rule: Scans up to <b>' + e(lateVal) + '</b> are <b>Present</b>. Scans up to <b>' + e(endVal) + '</b> are <b>Late</b>. Scans after <b>' + e(endVal) + '</b> are marked <b>Absent</b>.' +
          '</p></div>';
      }).join('');
  }

  function loadScheduleSettings() {
    apiJSON('schedule.php')
      .then(function (rows) {
        SCHEDULES = rows || [];
        renderScheduleForm();
      })
      .catch(function (error) {
        var card = $('#schedule-card');
        if (card)
          card.innerHTML =
            '<h2>Class attendance schedule</h2><p class="error show" role="alert">Could not load class schedule: ' +
            e(error.message) +
            '</p>';
      });
  }

  /* 6. Reports View (FR-34 to FR-38) */
  function renderRep() {
    var viewEl = $('#view');
    var stuOpts = [{ id: '', name: '— Whole Class —' }].concat(
      MY_STUDENTS.map(function (s) { return { id: s.id, name: s.full_name + ' (' + s.student_id + ')' }; })
    );
    var assignmentOpts = (AUTH.assignments || []).map(function (assignment) {
      return {
        id: assignment.id,
        name: assignment.section_name + ' — ' + (assignment.subject_name || 'Subject')
      };
    });

    viewEl.innerHTML =
      '<div class="bar">' +
      '<select data-f="t" aria-label="Report type">' +
      ['Daily', 'Weekly', 'Monthly'].map(function (x) {
        return '<option' + (x === (F.t || 'Daily') ? ' selected' : '') + '>' + x + '</option>';
      }).join('') +
      '</select>' +
      inp('d', 'Report date', 'date', F.d || TODAY) +
      sel('a', 'All subjects', assignmentOpts, F.a) +
      sel('s', 'Whole class', stuOpts, F.s) +
      '<button class="sb" data-a="cp">Copy for Excel</button>' +
      '<button class="btn" data-a="dl_excel">Export to Excel (.CSV)</button>' +
      '</div>' +
      '<div class="card" id="tb"><p class="mut">Generating attendance report…</p></div>';

    fetchReportData();
  }

  function fetchReportData() {
    var tbEl = $('#tb');
    if (!tbEl) return;

    var repType = F.t || 'Daily';
    var repDate = F.d || TODAY;
    var params = ['type=' + encodeURIComponent(repType), 'date=' + encodeURIComponent(repDate)];
    if (F.a) params.push('assignment_id=' + encodeURIComponent(F.a));
    if (F.s) params.push('student_id=' + encodeURIComponent(F.s));

    apiJSON('reports.php?' + params.join('&')).then(function (res) {
      var rows = (res && res.rows) || [];
      var range = res ? res.date_from + ' to ' + res.date_to : repDate;

      LAST_TABLE = [
        ['Student ID', 'Full Name', 'Section', 'Present', 'Late', 'Absent', 'Excused', 'Attendance Rate']
      ].concat(rows.map(function (r) {
        return [
          r.student_id,
          r.full_name,
          r.section_name || AUTH.section_name || '—',
          r.present,
          r.late,
          r.absent,
          r.excused,
          r.rate
        ];
      }));

      tbEl.innerHTML =
        '<p class="mut">' + repType + ' attendance report for ' +
        e((AUTH.assignments || []).filter(function (assignment) {
          return String(assignment.id) === String(F.a || '');
        }).map(function (assignment) {
          return assignment.section_name + ' — ' + assignment.subject_name;
        })[0] || 'your assigned subjects') +
        ' (' + range + ') · ' + rows.length + ' student(s) included.</p>' +
        tbl(
          ['Student ID', 'Full Name', 'Section', 'Present', 'Late', 'Absent', 'Excused', 'Attendance Rate'],
          rows.map(function (r) {
            return [
              e(r.student_id),
              e(r.full_name),
              e(r.section_name || AUTH.section_name || '—'),
              r.present,
              r.late,
              r.absent,
              r.excused,
              bd(r.rate)
            ];
          })
        );
    }).catch(function (err) {
      tbEl.innerHTML = '<p class="error show">Failed to generate report: ' + e(err.message) + '</p>';
    });
  }

  /* ---- View Router ---- */
  var VIEW_RENDERERS = {
    dash: renderDash,
    stu: renderStu,
    bio: renderBio,
    att: renderAtt,
    schedule: function () {
      loadScheduleSettings();
      return '<div class="card" id="schedule-card"><p class="mut">Loading your assigned class schedule…</p></div>';
    },
    rep: renderRep
  };

  function startLivePoll() {
    stopLivePoll();
    LIVE_TIMER = setInterval(function () {
      if (document.hidden) return;
      if ($('dialog[open]')) return;
      if (V === 'dash') {
        renderDash();
      } else if (V === 'att') {
        fetchAttendanceTable();
      }
    }, 8000);
  }

  function stopLivePoll() {
    if (LIVE_TIMER) {
      clearInterval(LIVE_TIMER);
      LIVE_TIMER = null;
    }
  }

  function go(viewName, query) {
    V = viewName;
    F = {
      q: query || '',
      d: (viewName === 'att' || viewName === 'rep') ? TODAY : '',
      st: '',
      m: '',
      t: 'Daily',
      s: ''
    };
    if (viewName === 'dash' || viewName === 'att') {
      startLivePoll();
    } else {
      stopLivePoll();
    }
    renderNavigation();
    window.scrollTo(0, 0);
  }

  function navIcon(id) {
    var paths = {
      dash: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
      stu: '<path d="M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="10" cy="7" r="4"/><path d="M20 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>',
      bio: '<path d="M12 11v2M8 11a4 4 0 0 1 8 0v3a8 8 0 0 1-1 4M6 13v1a10 10 0 0 0 1 4M18 13v1a12 12 0 0 1-2 6M4 11a8 8 0 0 1 16 0"/>',
      att: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 11h18"/>',
      schedule: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 11h18M8 15h2M14 15h2"/>',
      rep: '<path d="M3 3v18h18"/><path d="m19 9-5 5-4-4-5 5"/>'
    };
    return '<svg class="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (paths[id] || '') + '</svg>';
  }

  function renderNavigation() {
    $('#nav').innerHTML = '<span class="nav-section-label">Main menu</span>' + NAV.map(function (n) {
      return (
        '<button data-v="' + n[0] + '"' +
        (n[0] === V ? ' aria-current="page"' : '') + '>' +
        navIcon(n[0]) + '<span>' + e(n[1]) + '</span></button>'
      );
    }).join('');

    var navItem = NAV.filter(function (n) { return n[0] === V; })[0];
    $('#ttl').textContent = navItem ? navItem[1] : 'Portal';

    if (VIEW_RENDERERS[V]) {
      var res = VIEW_RENDERERS[V]();
      if (res && typeof res === 'string') {
        $('#view').innerHTML = res;
      }
    }
  }

  var topSearchForm = $('#top-search-form');
  if (topSearchForm) {
    topSearchForm.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var query = $('#top-search').value.trim();
      if (!query) return;
      var lowerQuery = query.toLocaleLowerCase();
      var match = NAV.filter(function (item) {
        return item[1].toLocaleLowerCase().indexOf(lowerQuery) !== -1;
      })[0];
      go(match ? match[0] : 'stu', match ? '' : query);
    });
  }

  /* ---- Form Dialog Helper ---- */
  var DG = $('#dlg');
  var DF = $('#df');
  var dialogCallback = null;

  function openForm(title, fields, onSubmit) {
    $('#dt').textContent = title;
    dialogCallback = onSubmit;

    DF.innerHTML =
      '<p id="fe" class="error" role="alert"></p>' +
      fields.map(function (f) {
        var id = 'f_' + f.k;
        var inputHtml = '';
        if (f.o) {
          inputHtml =
            '<select id="' + id + '" name="' + f.k + '">' +
            f.o.map(function (opt) {
              var val = typeof opt === 'object' ? opt.id : opt;
              var txt = typeof opt === 'object' ? opt.name : opt;
              var isSel = String(val) === String(f.v) ? ' selected' : '';
              return '<option value="' + e(val) + '"' + isSel + '>' + e(txt) + '</option>';
            }).join('') +
            '</select>';
        } else {
          inputHtml =
            '<input id="' + id + '" name="' + f.k + '" type="' + (f.t || 'text') +
            '" value="' + e(f.v || '') + '"' + (f.ro ? ' readonly' : '') +
            (f.req ? ' required' : '') + ' style="width:100%">';
        }
        return '<label for="' + id + '">' + f.l + '</label>' + inputHtml;
      }).join('') +
      '<div class="dact">' +
      '<button type="button" class="sb" data-x style="padding:.5rem 1rem">Cancel</button>' +
      '<button class="btn" type="submit">Save</button>' +
      '</div>';

    DG.showModal();
  }

  DF.addEventListener('submit', function (ev) {
    ev.preventDefault();
    var formData = {};
    new FormData(DF).forEach(function (v, k) {
      formData[k] = String(v).trim();
    });

    var errorEl = $('#fe');
    errorEl.classList.remove('show');
    errorEl.textContent = '';

    if (dialogCallback) {
      var result = dialogCallback(formData);
      if (result && typeof result.then === 'function') {
        result.then(function () {
          DG.close();
          renderNavigation();
        }).catch(function (err) {
          errorEl.textContent = err.message || 'Operation failed.';
          errorEl.classList.add('show');
        });
      } else if (result) {
        errorEl.textContent = result;
        errorEl.classList.add('show');
      } else {
        DG.close();
        renderNavigation();
      }
    }
  });

  /* ---- Biometric Registration for Teacher (FR-10, FR-11, FR-16, FR-17, FR-40) ---- */
  var RG = $('#rg'),
      RB = $('#rb'),
      RS = null,
      RP = null;
  var POSES = [
    'Look straight at the camera',
    'Turn slightly left',
    'Turn slightly right',
    'Tilt your head up a little',
    'Tilt your head down a little'
  ];

  function stopCam() {
    if (RS) {
      RS.getTracks().forEach(function (t) { t.stop(); });
      RS = null;
    }
  }

  if (RG) {
    RG.addEventListener('close', function () {
      stopCam();
      if (RP && RP.on && !RP.done) {
        apiPatch('students.php?id=' + RP.id + '&action=log_failed_biometric', {
          type: RP.t,
          reason: 'Registration modal closed before completion'
        }).catch(function () {});
      }
      RP = null;
    });

    RG.addEventListener('click', function (ev) {
      if (ev.target === RG || ev.target.closest('[data-rx]')) RG.close();
    });
  }

  function faceReg(studentId) {
    apiJSON('students.php?id=' + studentId).then(function (stu) {
      var n = 0, cam = false, sim = false;
      RP = { id: studentId, stu: stu, t: 'Facial recognition', on: 0, done: 0 };
      $('#rt').textContent = 'Facial Registration: ' + stu.full_name;
      RB.innerHTML =
        '<video id="vid" class="vid" autoplay playsinline muted></video>' +
        '<div class="steps" id="sp"></div>' +
        '<p id="rm" role="status"></p>' +
        '<p class="mut">Student physical face data is registered and associated with their profile in ' + e(AUTH.section_name || 'your class') + '.</p>' +
        '<div class="dact">' +
        '<button type="button" class="sb" data-rx style="padding:.5rem 1rem">Cancel</button>' +
        '<button type="button" class="btn" id="rgo">Start camera</button>' +
        '</div>';

      var go = $('#rgo'), m = $('#rm'), sp = $('#sp');
      var dots = function () {
        sp.innerHTML = POSES.map(function (p, i) {
          return '<i class="' + (i < n ? 'on' : '') + '"></i>';
        }).join('');
      };
      var fail = function () {
        sim = true; cam = true; RP.on = 1;
        go.textContent = 'Simulate capture';
        m.textContent = 'Browser camera unavailable. Simulating sensor capture: ' + POSES[0];
      };

      dots();
      m.textContent = 'Ask the student to face the camera, then click Start camera.';
      go.onclick = function () {
        if (!cam) {
          if (!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia)) {
            fail();
            return;
          }
          navigator.mediaDevices.getUserMedia({ video: true }).then(function (stream) {
            RS = stream;
            $('#vid').srcObject = stream;
            cam = true;
            RP.on = 1;
            go.textContent = 'Capture face';
            m.textContent = POSES[0];
          }).catch(fail);
          return;
        }

        var chk = (sim || !('FaceDetector' in window))
          ? Promise.resolve(true)
          : new window.FaceDetector().detect($('#vid')).then(function (f) {
              return f.length > 0;
            }, function () { return true; });

        chk.then(function (ok) {
          if (!ok) {
            m.textContent = 'No face detected. Move closer, face the camera, and try again.';
            return;
          }
          n++;
          dots();
          if (n < POSES.length) {
            m.textContent = POSES[n];
            return;
          }
          stopCam();
          m.textContent = 'Saving facial template to centralized database…';
          go.disabled = true;
          apiPatch('students.php?id=' + studentId + '&action=register_face', {}).then(function () {
            RP.done = 1;
            m.textContent = 'Facial data registered successfully!';
            toast('Facial registration complete for ' + stu.full_name);
            go.textContent = 'Done';
            go.disabled = false;
            go.onclick = function () {
              RG.close();
              loadMyStudents().then(function () {
                if (V === 'stu') fetchStudentsTable();
                else if (V === 'bio') $('#tb').innerHTML = renderBioCard();
              });
            };
          }).catch(function (err) {
            m.textContent = 'Failed: ' + err.message;
            go.disabled = false;
          });
        });
      };
      RG.showModal();
    });
  }

  function fpReg(studentId) {
    apiJSON('students.php?id=' + studentId).then(function (stu) {
      var n = 0;
      RP = { id: studentId, stu: stu, t: 'Fingerprint registration', on: 0, done: 0 };
      $('#rt').textContent = 'Fingerprint Registration: ' + stu.full_name;
      RB.innerHTML =
        '<div class="fpad" id="fp" aria-hidden="true">' +
        '<svg width="56" height="56" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round">' +
        '<path d="M12 11v4a3 3 0 0 0 .5 1.7M8 11a4 4 0 0 1 8 0v3M5 11a7 7 0 0 1 14 0v2M12 7a2 2 0 0 0-2 2v6M8 17c.3 1 .8 1.8 1.5 2.5"/>' +
        '</svg></div>' +
        '<div class="steps" id="sp"><i></i><i></i></div>' +
        '<p id="rm" role="status" style="text-align:center">Place the registered finger on the R307 optical fingerprint sensor.</p>' +
        '<div style="max-width:280px;margin:0 auto var(--s3)">' +
        '<label for="fp_tpl" style="font-size:12px;color:var(--muted)">Sensor Template ID:</label>' +
        '<input id="fp_tpl" type="text" value="FP-TPL-' + studentId + '-' + Math.floor(1000 + Math.random() * 9000) + '" style="width:100%">' +
        '</div>' +
        '<div class="dact">' +
        '<button type="button" class="sb" data-rx style="padding:.5rem 1rem">Cancel</button>' +
        '<button type="button" class="btn" id="rgo">Capture fingerprint scan</button>' +
        '</div>';

      var go = $('#rgo'), m = $('#rm'), pad = $('#fp'), dots = RB.querySelectorAll('#sp i');
      go.onclick = function () {
        if (RP.done) {
          RG.close();
          loadMyStudents().then(function () {
            if (V === 'stu') fetchStudentsTable();
            else if (V === 'bio') $('#tb').innerHTML = renderBioCard();
          });
          return;
        }
        RP.on = 1;
        go.disabled = true;
        pad.classList.add('on');
        m.textContent = 'Reading optical fingerprint sensor…';

        setTimeout(function () {
          pad.classList.remove('on');
          go.disabled = false;
          dots[n++].classList.add('on');
          if (n < 2) {
            m.textContent = 'Lift finger, then place the same finger again to verify.';
            return;
          }

          var tplVal = $('#fp_tpl') ? $('#fp_tpl').value.trim() : ('FP-TPL-' + studentId);
          m.textContent = 'Validating duplicate prevention and saving template…';
          go.disabled = true;

          apiPatch('students.php?id=' + studentId + '&action=register_fingerprint', {
            template_id: tplVal
          }).then(function () {
            RP.done = 1;
            m.textContent = 'Fingerprint registered successfully! Template: ' + tplVal;
            toast('Fingerprint registered for ' + stu.full_name);
            go.textContent = 'Done';
            go.disabled = false;
          }).catch(function (err) {
            m.textContent = 'Error: ' + err.message;
            toast(err.message);
            go.disabled = false;
          });
        }, 900);
      };
      RG.showModal();
    });
  }

  /* ---- Action Handlers ---- */
  var ACTIONS = {
    cp: copyLastTable,

    dl_excel: function () {
      var repType = F.t || 'Daily';
      var repDate = F.d || TODAY;
      var params = [
        'export=excel',
        'type=' + encodeURIComponent(repType),
        'date=' + encodeURIComponent(repDate)
      ];
      if (F.s) params.push('student_id=' + encodeURIComponent(F.s));
      if (F.a) params.push('assignment_id=' + encodeURIComponent(F.a));

      apiJSON('reports.php?' + params.join('&'))
        .then(function () {
          toast('Attendance report downloaded.');
        })
        .catch(function (err) {
          toast('Failed to export report: ' + err.message);
        });
    },

    as: function () {
      var sectionOptions = [];
      (AUTH.assignments || []).forEach(function (assignment) {
        if (!sectionOptions.some(function (option) { return String(option.id) === String(assignment.section_id); })) {
          sectionOptions.push({ id: assignment.section_id, name: assignment.section_name });
        }
      });
      openForm(
        'Add Student to Your Assigned Section',
        [
          { k: 'student_id', l: 'Student ID (e.g. S-2026-001)', req: true },
          { k: 'full_name', l: 'Full Name', req: true },
          { k: 'school_year', l: 'School Year', v: '2026-2027' },
          { k: 'section_id', l: 'Section', o: sectionOptions, v: AUTH.section_id || (sectionOptions[0] && sectionOptions[0].id), req: true }
        ],
        function (formData) {
          return apiPost('students.php', {
            student_id: formData.student_id,
            full_name: formData.full_name,
            school_year: formData.school_year,
            section_id: parseInt(formData.section_id, 10)
          }).then(function () {
            toast('Student added to the selected section successfully.');
            loadMyStudents().then(function () {
              if (V === 'stu') fetchStudentsTable();
            });
          });
        }
      );
    },

    es: function (studentId) {
      apiJSON('students.php?id=' + studentId).then(function (stu) {
        openForm(
          'Edit Student: ' + stu.full_name,
          [
            { k: 'student_id', l: 'Student ID', v: stu.student_id, req: true },
            { k: 'full_name', l: 'Full Name', v: stu.full_name, req: true },
            { k: 'school_year', l: 'School Year', v: stu.school_year || '2026-2027' }
          ],
          function (formData) {
            return apiPut('students.php?id=' + studentId, {
              student_id: formData.student_id,
              full_name: formData.full_name,
              school_year: formData.school_year
            }).then(function () {
              toast('Student information updated.');
              loadMyStudents().then(function () {
                if (V === 'stu') fetchStudentsTable();
              });
            });
          }
        );
      });
    },

    bf: function (studentId) {
      faceReg(studentId);
    },

    bp: function (studentId) {
      fpReg(studentId);
    },

    ma: function () {
      if (!MY_STUDENTS.length) return toast('No active students found in your class.');
      var assignmentOpts = (AUTH.assignments || []).map(function (assignment) {
        return {
          id: assignment.id,
          name: assignment.section_name + ' — ' + (assignment.subject_name || 'Subject')
        };
      });
      if (!assignmentOpts.length) return toast('No active subject assignments are available.');
      var stuOpts = MY_STUDENTS.filter(function (s) { return s.is_active; }).map(function (s) {
        return { id: s.id, name: s.full_name + ' (' + s.student_id + ' — ' + (s.section_name || 'Section') + ')' };
      });
      openForm(
        'Mark Attendance Manually',
        [
          { k: 'assignment_id', l: 'Subject and Section', o: assignmentOpts, v: AUTH.assignment_id || assignmentOpts[0].id, req: true },
          { k: 'student_id', l: 'Select Student', o: stuOpts, req: true },
          { k: 'date', l: 'Attendance Date', t: 'date', v: F.d || TODAY, req: true },
          { k: 'status', l: 'Status (Teacher input)', o: ['Absent', 'Excused'], v: 'Absent' },
          { k: 'time_in', l: 'Time In', v: new Date().toTimeString().slice(0, 8) }
        ],
        function (formData) {
          var assignment = getTeacherAssignment(formData.assignment_id);
          if (!assignment) {
            return 'That subject is not assigned to your account. Choose one of your Administrator-approved assignments.';
          }
          return apiPost('attendance.php', {
            assignment_id: assignment.id,
            section_id: assignment.section_id,
            subject_name: assignment.subject_name,
            student_id: parseInt(formData.student_id, 10),
            date: formData.date,
            status: formData.status,
            time_in: formData.time_in || null
          }).then(function () {
            toast('Attendance recorded as ' + formData.status);
            if (V === 'att') fetchAttendanceTable();
          });
        }
      );
    },

    mk: function (param) {
      var parts = param.split('|');
      var studentId = parseInt(parts[0], 10);
      var status = parts[1] || 'Absent';
      var assignmentId = parseInt(parts[2], 10);
      var date = F.d || TODAY;
      var assignment = getTeacherAssignment(assignmentId);
      if (!assignment) {
        return toast('That subject is not assigned to your account. Attendance was not recorded.');
      }

      apiPost('attendance.php', {
        assignment_id: assignment.id,
        section_id: assignment.section_id,
        subject_name: assignment.subject_name,
        student_id: studentId,
        date: date,
        status: status,
        time_in: null
      }).then(function () {
        toast('Marked as ' + status + ' for ' + date);
        if (V === 'att') fetchAttendanceTable();
      }).catch(function (err) {
        toast(err.message);
      });
    },

    tg: function (attendanceId) {
      apiJSON('attendance.php').then(function (rows) {
        var a = (rows || []).filter(function (r) { return String(r.id) === String(attendanceId); })[0];
        if (!a || (a.status !== 'Absent' && a.status !== 'Excused')) return;
        var newStatus = a.status === 'Absent' ? 'Excused' : 'Absent';
        apiPatch('attendance.php?id=' + attendanceId, {
          status: newStatus
        }).then(function () {
          toast('Status changed to ' + newStatus);
          if (V === 'att') fetchAttendanceTable();
        }).catch(function (err) {
          toast(err.message);
        });
      });
    }
  };

  /* ---- Event Delegation ---- */
  function onFilterInput(ev) {
    var target = ev.target;
    if (target && target.dataset && target.dataset.f) {
      F[target.dataset.f] = target.value;
      if (V === 'stu') fetchStudentsTable();
      else if (V === 'bio') {
        var card = $('#tb');
        if (card) card.innerHTML = renderBioCard();
      } else if (V === 'att') fetchAttendanceTable();
      else if (V === 'rep') fetchReportData();
    }
  }

  document.addEventListener('input', onFilterInput);
  document.addEventListener('change', onFilterInput);

  document.addEventListener('click', function (ev) {
    var target = ev.target.closest('[data-v],[data-a],[data-x],[data-top-go]');
    if (!target) return;

    if (target.hasAttribute('data-x')) {
      DG.close();
    } else if (target.dataset.v) {
      go(target.dataset.v);
    } else if (target.dataset.topGo) {
      go(target.dataset.topGo);
    } else if (ACTIONS[target.dataset.a]) {
      ACTIONS[target.dataset.a](target.dataset.id);
    }
  });

  DG.addEventListener('click', function (ev) {
    if (ev.target === DG) DG.close();
  });

  /* ---- Initial Load ---- */
  refreshTeacherProfile().then(loadMyStudents).finally(function () {
    go('dash');
  });

})();
