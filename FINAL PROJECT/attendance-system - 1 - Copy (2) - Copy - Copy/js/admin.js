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
  var ME = null;
  try {
    ME = JSON.parse(sessionStorage.getItem('att_user'));
  } catch (err) {}

  if (!ME || ME.role !== 'Administrator') {
    window.location.href = 'login.html';
    return;
  }

  window.setSupabaseAccessToken(ME.auth_access_token || ME.token, ME.auth_refresh_token);
  window.supabaseAuthFetch('/auth/v1/user').then(function (authUser) {
    if (!authUser.id || authUser.id !== ME.auth_user_id ||
        String(authUser.email || '').toLowerCase() !== 'admin@school.edu.ph') {
      throw new Error('Administrator session is invalid.');
    }

  // Update header display
  var whoNameEl = $('#who_name');
  if (whoNameEl) {
    whoNameEl.textContent = ME.full_name || 'Admin';
  }
  var initialsEl = $('#user_initials');
  if (initialsEl) {
    initialsEl.textContent = (ME.full_name || 'Admin').split(/\s+/).map(function (part) {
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

  // Logout link handler
  var outLink = $('.out');
  if (outLink) {
    outLink.addEventListener('click', function (ev) {
      ev.preventDefault();
      window.supabaseAuthFetch('/auth/v1/logout', { method: 'POST' }).finally(function () {
        window.setSupabaseAccessToken(null);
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
    if (ME && ME.token) opts.headers['X-Session-Token'] = ME.token;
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

  function apiDelete(path) {
    return apiJSON(path, { method: 'DELETE' });
  }

  /* ---- UI Constants & Badges ---- */
  var NAV = [
    ['dash', 'Dashboard'],
    ['att', 'Attendance Records'],
    ['stu', 'Students'],
    ['tea', 'Teachers'],
    ['cls', 'Classes & Settings'],
    ['rep', 'Reports'],
    ['log', 'Activity Logs']
  ];
  var CL = {
    Present: 'ok',
    Late: 'warn',
    Absent: 'bad',
    Excused: 'info',
    Online: 'ok',
    Offline: 'bad',
    Error: 'bad',
    Maintenance: 'warn',
    Active: 'ok',
    Inactive: 'bad',
    Yes: 'ok',
    No: 'warn',
    Success: 'ok',
    Failed: 'bad'
  };

  var bd = function (t) {
    var c = CL[t] || 'line';
    return '<span class="b" style="--c:var(--' + c + ')">' + e(t) + '</span>';
  };

  var btn = function (a, id, t, extra) {
    var extraAttrs = '';
    if (typeof extra === 'string') {
      extraAttrs = ' data-subject="' + e(extra) + '"';
    } else if (extra && typeof extra === 'object') {
      extraAttrs = Object.keys(extra).map(function (k) {
        return ' data-' + k + '="' + e(extra[k]) + '"';
      }).join('');
    }
    return '<button class="sb" data-a="' + a + '" data-id="' + id + '"' + extraAttrs + '>' + t + '</button>';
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
  var SECTIONS = [];
  var GRADE_SUBJECTS = [];

  function loadSections() {
    return apiJSON('sections.php').then(function (secs) {
      SECTIONS = secs || [];
      return SECTIONS;
    }).catch(function () {
      SECTIONS = [];
      return [];
    });
  }

  function loadGradeSubjects() {
    return apiJSON('subjects.php').then(function (subjects) {
      GRADE_SUBJECTS = subjects || [];
      return GRADE_SUBJECTS;
    });
  }

  /* ---- Views ---- */

  /* 1. Dashboard View */
  function renderDash() {
    var viewEl = $('#view');
    viewEl.innerHTML = '<div class="card"><p class="mut">Loading dashboard statistics…</p></div>';

    apiJSON('dashboard.php').then(function (d) {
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
              '<span class="roll-name">' + e(st.full_name) + '</span>' +
              '<span class="b" style="--c:var(--' + c + ')">' +
              e(s || 'Not yet scanned') + '</span></div>'
            );
          }).join('')
        : '<p class="mut" style="padding:.5rem 0">No students registered yet. Add students to see today\'s roll call.</p>';

      var keyLegend = [
        ['Present', 'ok'],
        ['Late', 'warn'],
        ['Absent', 'bad'],
        ['Excused', 'info'],
        ['Not yet scanned', 'line']
      ].map(function (k) {
        return '<span style="--c:var(--' + k[1] + ')">' + k[0] + '</span>';
      }).join('');

      // 7-day attendance chart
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
              e(a.device_code || 'IoT') + '</span></span>' + bd(a.status) + '</div>'
            );
          }).join('')
        : '<p class="mut">No scans yet today.</p>';

      // Recent activity
      var logs = d.recent_logs || [];
      var logList = logs.length
        ? logs.slice(0, 5).map(function (l) {
            return (
              '<div class="li"><span>' + e(l.action) + '<br><span class="mut">' +
              e(l.details) + '</span></span><span class="mut">' +
              (l.created_at ? l.created_at.slice(11, 16) : '') + '</span></div>'
            );
          }).join('')
        : '<p class="mut">No recent activity.</p>';

      // Devices summary
      var devs = d.devices || [];
      var devHtml = devs.length
        ? devs.map(function (dv) {
            return (
              '<div class="li"><span>' + e(dv.name) + ' (' + e(dv.device_code) + ')<br><span class="mut">' +
              e(dv.location || 'Campus') + ' · Last seen: ' + (dv.last_seen || 'Never') + '</span></span>' +
              bd(dv.status) + '</div>'
            );
          }).join('')
        : '<p class="mut">No IoT devices registered. Go to Classes & Settings to register ESP32 devices.</p>';

      viewEl.innerHTML =
        '<div class="dash-intro"><div><span class="dash-eyebrow">ATTENDANCE OVERVIEW</span>' +
        '<h2>Welcome back, ' + e(ME.full_name || 'Administrator') + '</h2>' +
        '<p>Here’s what’s happening today.</p></div></div>' +
        '<div class="grid dash-stats">' +
        stat('Active students', act, 'ok', 'Active in the school roster') +
        stat('Present today', pres, 'ok', 'Attendance recorded today') +
        stat('Late today', late, 'warn', 'Arrived after the cutoff') +
        stat('Absent / Excused', abs + exc, 'bad', 'Combined total for today') +
        stat('Not yet scanned', pend, 'info', 'Awaiting today’s check-in') +
        '</div>' +
        '<div class="g2 dash-panels">' +
        '<div class="card"><div class="panel-heading"><h2>Attendance rate</h2><span class="panel-subtitle">Last 7 school days</span></div>' +
        '<div class="chart-area"><svg viewBox="0 0 420 180" width="100%" role="img" aria-label="Attendance rate by day">' +
        '<path class="chart-grid" d="M48 34H410M48 70H410M48 106H410M48 124H410M48 142H410"/>' +
        '<text class="chart-axis" x="4" y="38">100%</text><text class="chart-axis" x="10" y="74">75%</text>' +
        '<text class="chart-axis" x="10" y="110">50%</text><text class="chart-axis" x="10" y="128">25%</text><text class="chart-axis" x="10" y="146">0%</text>' +
        (bars || '<text class="chart-empty" x="230" y="88" text-anchor="middle">No attendance data yet</text><text class="chart-empty-sub" x="230" y="108" text-anchor="middle">Attendance trends will appear when scans are recorded.</text>') +
        '</svg></div></div>' +
        '<div class="card"><div class="panel-heading"><h2>Live attendance scans</h2><span class="live-label"><i></i> Live</span></div>' + rc +
        '<p class="scan-note">Connected to ESP32 biometric sensors via API.</p>' +
        '</div>' +
        '</div>' +
        '<div class="g2 dash-lower">' +
        '<div class="card"><div class="panel-heading"><h2>Recent activity</h2><button class="panel-link" data-v="log">View all</button></div>' + logList + '</div>' +
        '<div class="card"><div class="panel-heading"><h2>IoT attendance devices</h2><button class="panel-link" data-v="cls">Manage</button></div>' + devHtml + '</div>' +
        '</div>' +
        '<details class="card dash-roll"><summary>Today\'s roll call</summary><div class="roll">' + tiles + '</div>' +
        '<p class="key">' + keyLegend + '</p>' +
        '</details>';
    }).catch(function (err) {
      viewEl.innerHTML = '<div class="card error show"><p>Failed to load dashboard: ' + e(err.message) + '</p></div>';
    });
  }

  /* 2. Attendance Records View (FR-42, FR-32, FR-33) */
  function renderAtt() {
    var viewEl = $('#view');
    var secOpts = SECTIONS.map(function (s) { return { id: s.id, name: s.name }; });
    var statusOpts = ['Present', 'Late', 'Absent', 'Excused'];
    var methodOpts = ['Facial Recognition', 'Fingerprint', 'Manual'];

    viewEl.innerHTML =
      '<div class="bar">' +
      inp('q', 'Search student ID or name', 'search', F.q) +
      inp('d', 'Date', 'date', F.d) +
      sel('sec', 'All sections', secOpts, F.sec) +
      sel('st', 'All statuses', statusOpts, F.st) +
      sel('m', 'All methods', methodOpts, F.m) +
      '<button class="btn" data-a="ma">Mark attendance manually</button>' +
      '<button class="sb" data-a="cp">Copy for Excel</button>' +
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
    if (F.sec) params.push('section_id=' + encodeURIComponent(F.sec));
    if (F.st) params.push('status=' + encodeURIComponent(F.st));
    if (F.m) params.push('method=' + encodeURIComponent(F.m));

    apiJSON('attendance.php?' + params.join('&')).then(function (rows) {
      rows = rows || [];
      LAST_TABLE = [
        ['Date', 'Time', 'Student ID', 'Student', 'Section', 'Subject', 'Status', 'Method', 'Device / Source']
      ].concat(rows.map(function (r) {
        return [
          r.date,
          r.time_in ? r.time_in.slice(0, 5) : '—',
          r.student_ext_id,
          r.student_name,
          r.section_name || '—',
          r.subject_name || 'Legacy',
          r.status,
          r.method,
          r.device_code || (r.method === 'Manual' ? 'Manual' : 'IoT')
        ];
      }));

      tbEl.innerHTML =
        '<p class="mut">' + rows.length + ' attendance record(s) found.' + (F.d ? ' (Filtered by ' + F.d + ')' : ' (Showing recent records)') + '</p>' +
        tbl(
          ['Date', 'Time', 'Student ID', 'Student', 'Section', 'Subject', 'Status', 'Method', 'Device / Correction', 'Actions'],
          rows.map(function (a) {
            var corr = a.corrected_by_name ? '<br><span class="mut" style="font-size:11px">Corrected by ' + e(a.corrected_by_name) + '</span>' : '';
            return [
              e(a.date),
              a.time_in ? e(a.time_in.slice(0, 5)) : '—',
              e(a.student_ext_id),
              e(a.student_name),
              e(a.section_name || 'Unassigned'),
              e(a.subject_name || 'Legacy'),
              bd(a.status),
              e(a.method),
              e(a.device_code || (a.method === 'Manual' ? 'Manual Entry' : 'IoT Device')) + corr,
              btn('corr', a.id, 'Correct status')
            ];
          })
        );
    }).catch(function (err) {
      tbEl.innerHTML = '<p class="error show">Failed to load attendance records: ' + e(err.message) + '</p>';
    });
  }

  /* 3. Students View */
  function renderStu() {
    var viewEl = $('#view');
    var secOpts = SECTIONS.map(function (s) { return { id: s.id, name: s.name }; });
    var gradeOpts = ['Grade 7', 'Grade 8', 'Grade 9', 'Grade 10', 'Grade 11', 'Grade 12'];

    viewEl.innerHTML =
      '<div class="bar">' +
      inp('q', 'Search student ID or name', 'search', F.q) +
      sel('sec', 'All sections', secOpts, F.sec) +
      sel('grd', 'All grades', gradeOpts, F.grd) +
      sel('st', 'All statuses', ['Active', 'Inactive'], F.st) +
      '<button class="btn" data-a="as">Add student</button>' +
      '</div>' +
      '<div class="card" id="tb"><p class="mut">Loading students…</p></div>';

    fetchStudentsTable();
  }

  function fetchStudentsTable() {
    var tbEl = $('#tb');
    if (!tbEl) return;

    var params = [];
    if (F.q) params.push('q=' + encodeURIComponent(F.q));
    if (F.sec) params.push('section_id=' + encodeURIComponent(F.sec));
    if (F.grd) params.push('grade_level=' + encodeURIComponent(F.grd));
    if (F.st) params.push('status=' + encodeURIComponent(F.st));

    apiJSON('students.php?' + params.join('&')).then(function (rows) {
      rows = rows || [];
      tbEl.innerHTML =
        '<p class="mut">' + rows.length + ' student(s) registered. Click buttons below to update details or register physical facial and fingerprint biometrics.</p>' +
        tbl(
          ['Student ID', 'Name', 'Section', 'Status', 'Face Biometrics', 'Fingerprint', 'Actions'],
          rows.map(function (x) {
            return [
              e(x.student_id),
              e(x.full_name),
              e(x.section_name || 'Unassigned'),
              bd(x.is_active ? 'Active' : 'Inactive'),
              bd(x.face_registered ? 'Yes' : 'No'),
              bd(x.fingerprint_registered ? 'Yes' : 'No'),
              btn('es', x.id, 'Edit') +
              btn('bf', x.id, x.face_registered ? 'Update Face' : 'Register Face') +
              btn('bp', x.id, x.fingerprint_registered ? 'Update FP' : 'Register FP') +
              btn('ts', x.id, x.is_active ? 'Deactivate' : 'Activate')
            ];
          })
        );
    }).catch(function (err) {
      tbEl.innerHTML = '<p class="error show">Failed to load students: ' + e(err.message) + '</p>';
    });
  }

  /* 5. Teachers View */
  function renderTea() {
    var viewEl = $('#view');
    viewEl.innerHTML =
      '<div class="bar">' +
      inp('q', 'Search name or email', 'search', F.q) +
      sel('st', 'All statuses', ['Active', 'Inactive'], F.st) +
      '<button class="btn" data-a="at">Add teacher</button>' +
      '</div>' +
      '<div class="card" id="tb"><p class="mut">Loading teachers…</p></div>';

    fetchTeachersTable();
  }

  function fetchTeachersTable() {
    var tbEl = $('#tb');
    if (!tbEl) return;

    var params = ['role=Teacher'];
    if (F.q) params.push('q=' + encodeURIComponent(F.q));

    apiJSON('users.php?' + params.join('&')).then(function (rows) {
      rows = rows || [];
      if (F.st) {
        rows = rows.filter(function (x) {
          return (x.is_active ? 'Active' : 'Inactive') === F.st;
        });
      }

      tbEl.innerHTML =
        '<p class="mut">' + rows.length + ' teacher account(s) registered.</p>' +
        tbl(
          ['Teacher ID', 'Name', 'Username', 'Email', 'Assigned Section', 'Subject', 'Status', 'Actions'],
          rows.map(function (x) {
            return [
              'T-' + p2(x.id),
              e(x.full_name),
              e(x.username),
              e(x.email),
              e(x.sections || 'Unassigned'),
              e(x.subjects || '—'),
              bd(x.is_active ? 'Active' : 'Inactive'),
              btn('et', x.id, 'Edit') +
              btn('rp', x.id, 'Reset password') +
              btn('tt', x.id, x.is_active ? 'Deactivate' : 'Activate')
            ];
          })
        );
    }).catch(function (err) {
      tbEl.innerHTML = '<p class="error show">Failed to load teachers: ' + e(err.message) + '</p>';
    });
  }

  /* 6. Classes & Settings View */
  function renderCls() {
    var viewEl = $('#view');
    viewEl.innerHTML = '<div class="card"><p class="mut">Loading classes, schedules, and devices…</p></div>';

    Promise.all([
      apiJSON('sections.php'),
      apiJSON('devices.php').catch(function (error) { return { loadError: error }; })
    ]).then(function (results) {
      var secs = results[0] || [];
      var deviceLoadError = results[1] && results[1].loadError;
      var devs = deviceLoadError ? [] : (results[1] || []);
      SECTIONS = secs;

      var devTable = deviceLoadError
        ? '<p class="error show">Failed to load devices: ' + e(deviceLoadError.message) + '</p>'
        : tbl(
        ['Device Code', 'Name', 'Location', 'Status', 'Last Heartbeat', 'Actions'],
        devs.map(function (d) {
          return [
            e(d.device_code),
            e(d.name),
            e(d.location || '—'),
            bd(d.status),
            e(d.last_seen || 'Never'),
            btn('edev', d.id, 'Edit') + btn('ddev', d.id, 'Remove')
          ];
        })
      );

      var classRows = [];
      var scheduleRows = [];

      secs.forEach(function (s) {
        var subjects = getSectionSubjects(s);
        if (!subjects.length) {
          var hasSchedule = s.start_time && s.late_after;
          classRows.push([
            e(s.name),
            '—',
            e((s.grade_level || '') + (s.school_year ? ' (' + s.school_year + ')' : '')),
            s.active_students || 0,
            e(s.teachers || 'Unassigned'),
            btn('esec', s.id, 'Edit') + btn('dsec', s.id, 'Delete')
          ]);
          var dayText = hasSchedule ? e(s.day || 'Monday - Friday') : '<i>Not set</i>';
          var endText = hasSchedule && s.end_time ? e(String(s.end_time).slice(0, 5)) : '<i>Not set</i>';
          scheduleRows.push([
            e(s.name),
            '—',
            dayText,
            hasSchedule ? s.start_time.slice(0, 5) : '<i>Not set</i>',
            hasSchedule ? s.late_after.slice(0, 5) : '<i>Not set</i>',
            endText,
            btn('esch', s.id, hasSchedule ? 'Edit Schedule' : 'Set Schedule') +
            (hasSchedule ? btn('dsch', s.id, 'Remove Schedule') : '')
          ]);
        } else {
          subjects.forEach(function (sub) {
            var sched = getSubjectSchedule(s, sub);
            var hasSched = sched && sched.start_time && sched.late_after;
            var teacher = getSubjectTeacher(s, sub);
            classRows.push([
              e(s.name),
              e(sub),
              e((s.grade_level || '') + (s.school_year ? ' (' + s.school_year + ')' : '')),
              s.active_students || 0,
              e(teacher || 'Unassigned'),
              btn('esec', s.id, 'Edit', { subject: sub }) + btn('dsec', s.id, 'Delete', { subject: sub })
            ]);
            var dayVal = sched && (sched.day || sched.days) ? (sched.day || sched.days) : (s.day || 'Monday - Friday');
            var dayText = hasSched ? e(dayVal) : '<i>Not set</i>';
            var endText = hasSched && sched.end_time ? e(String(sched.end_time).slice(0, 5)) : '<i>Not set</i>';
            scheduleRows.push([
              e(s.name),
              e(sub),
              dayText,
              hasSched ? String(sched.start_time).slice(0, 5) : '<i>Not set</i>',
              hasSched ? String(sched.late_after).slice(0, 5) : '<i>Not set</i>',
              endText,
              btn('esch', s.id, hasSched ? 'Edit Schedule' : 'Set Schedule', { subject: sub }) +
              (hasSched ? btn('dsch', s.id, 'Remove Schedule', { subject: sub }) : '')
            ]);
          });
        }
      });

      var schTable = tbl(
        ['Section', 'Subject', 'Day', 'Start Time', 'Late Threshold', 'End Time', 'Actions'],
        scheduleRows
      );

      viewEl.innerHTML =
        '<div class="g2">' +
        '<div class="card"><h2>Classes and sections</h2>' +
        tbl(
          ['Section', 'Subject', 'Grade / SY', 'Active students', 'Assigned Teacher', 'Actions'],
          classRows
        ) +
        '<button class="btn" data-a="asec" style="margin-top:.75rem">Add section</button>' +
        '</div>' +
        '<div class="card"><h2>Attendance Schedules & Late Cutoffs (FR-44)</h2>' +
        '<p class="mut">Configure official start time and late thresholds. Biometric scans after cutoff are flagged as Late.</p>' +
        schTable +
        '</div>' +
        '</div>' +
        '<div class="card" style="margin-top:1.5rem"><h2>IoT Attendance Monitoring Devices (ESP32)</h2>' +
        '<p class="mut">Manage edge devices running OV2640 cameras and R307 optical fingerprint modules.</p>' +
        devTable +
        '<button class="btn" data-a="adev" style="margin-top:.75rem">Register IoT Device</button>' +
        '</div>';
    }).catch(function (err) {
      viewEl.innerHTML = '<div class="card error show"><p>Failed to load classes and settings: ' + e(err.message) + '</p></div>';
    });
  }

  /* 7. Reports View */
  function renderRep() {
    var viewEl = $('#view');
    var secOpts = SECTIONS.map(function (s) { return { id: s.id, name: s.name }; });
    var reportTypes = ['Daily', 'Weekly', 'Monthly'];

    viewEl.innerHTML =
      '<div class="bar">' +
      '<select data-f="t" aria-label="Report type">' +
      reportTypes.map(function (x) {
        return '<option' + (x === (F.t || 'Daily') ? ' selected' : '') + '>' + x + '</option>';
      }).join('') +
      '</select>' +
      inp('d', 'Report date', 'date', F.d || TODAY) +
      sel('sec', 'All classes', secOpts, F.sec) +
      '<button class="sb" data-a="cp">Copy for Excel</button>' +
      '<button class="btn" data-a="dl_excel">Export to Excel (.CSV)</button>' +
      '</div>' +
      '<div class="card" id="tb"><p class="mut">Loading report data…</p></div>';

    fetchReportData();
  }

  function fetchReportData() {
    var tbEl = $('#tb');
    if (!tbEl) return;

    var repType = F.t || 'Daily';
    var repDate = F.d || TODAY;
    var params = ['type=' + encodeURIComponent(repType), 'date=' + encodeURIComponent(repDate)];
    if (F.sec) params.push('section_id=' + encodeURIComponent(F.sec));

    apiJSON('reports.php?' + params.join('&')).then(function (res) {
      var rows = (res && res.rows) || [];
      var range = res ? res.date_from + ' to ' + res.date_to : repDate;

      LAST_TABLE = [
        ['Student ID', 'Name', 'Section', 'Present', 'Late', 'Absent', 'Excused', 'Attendance Rate']
      ].concat(rows.map(function (r) {
        return [
          r.student_id,
          r.full_name,
          r.section_name || '—',
          r.present,
          r.late,
          r.absent,
          r.excused,
          r.rate
        ];
      }));

      tbEl.innerHTML =
        '<p class="mut">' + repType + ' report (' + range + ') · ' + rows.length + ' student(s) included.</p>' +
        tbl(
          ['Student ID', 'Name', 'Section', 'Present', 'Late', 'Absent', 'Excused', 'Attendance Rate'],
          rows.map(function (r) {
            return [
              e(r.student_id),
              e(r.full_name),
              e(r.section_name || 'Unassigned'),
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

  /* 8. Activity Logs View */
  function renderLog() {
    var viewEl = $('#view');
    viewEl.innerHTML =
      '<div class="bar">' +
      inp('q', 'Search action, user, or details', 'search', F.q) +
      '</div>' +
      '<div class="card" id="tb"><p class="mut">Loading activity logs…</p></div>';

    fetchLogsTable();
  }

  function fetchLogsTable() {
    var tbEl = $('#tb');
    if (!tbEl) return;

    var params = [];
    if (F.q) params.push('q=' + encodeURIComponent(F.q));

    apiJSON('logs.php?' + params.join('&')).then(function (data) {
      var rows = (data && data.rows) || [];
      tbEl.innerHTML =
        '<p class="mut">' + (data.total || rows.length) +
        ' entries. Audit logs are append-only and protected against modification.</p>' +
        tbl(
          ['Date and time', 'User / Actor', 'Action', 'Details', 'Result', 'IP Address'],
          rows.map(function (l) {
            return [
              e(l.created_at),
              e(l.user_label),
              '<code>' + e(l.action) + '</code>',
              e(l.details),
              bd(l.result),
              e(l.ip_address || '—')
            ];
          })
        );
    }).catch(function (err) {
      tbEl.innerHTML = '<p class="error show">Failed to load logs: ' + e(err.message) + '</p>';
    });
  }

  /* ---- View Router ---- */
  var VIEW_RENDERERS = {
    dash: renderDash,
    att: renderAtt,
    stu: renderStu,
    tea: renderTea,
    cls: renderCls,
    rep: renderRep,
    log: renderLog
  };

  var LIVE_TIMER = null;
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
      d: (viewName === 'rep' || viewName === 'att') ? TODAY : '',
      sec: '',
      grd: '',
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
      att: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 11h18"/>',
      stu: '<path d="M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="10" cy="7" r="4"/><path d="M20 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>',
      tea: '<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
      cls: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16M9 9h12"/>',
      rep: '<path d="M3 3v18h18"/><path d="m19 9-5 5-4-4-5 5"/>',
      log: '<path d="M12 8v4l3 2"/><circle cx="12" cy="12" r="9"/>'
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
      VIEW_RENDERERS[V]();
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
  var assignmentSections = [];

  function getSectionSubjects(section) {
    if (!section) return [];
    var subjects = Array.isArray(section.subjects) ? section.subjects.slice() :
      String(section.subject_names || '').split(',').map(function (subject) { return subject.trim(); });
    if (!subjects.length && section.subject_name) subjects.push(section.subject_name);
    return subjects.filter(Boolean).filter(function (subject, index, subjects) {
      return subjects.findIndex(function (candidate) {
        return candidate.toLowerCase() === subject.toLowerCase();
      }) === index;
    }).sort(function (a, b) { return a.localeCompare(b); });
  }

  var ALL_DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  var SHORT_DAYS = {
    Monday: 'Mon',
    Tuesday: 'Tue',
    Wednesday: 'Wed',
    Thursday: 'Thu',
    Friday: 'Fri',
    Saturday: 'Sat',
    Sunday: 'Sun'
  };

  function parseSelectedDays(val) {
    if (!val) return ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];
    if (Array.isArray(val)) return val;
    var str = String(val).toLowerCase();
    if (str.indexOf('monday - sunday') >= 0 || str.indexOf('monday to sunday') >= 0 || str.indexOf('all') >= 0) {
      return ALL_DAYS.slice();
    }
    if (str.indexOf('monday - friday') >= 0 || str.indexOf('monday to friday') >= 0) {
      return ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];
    }
    var found = [];
    ALL_DAYS.forEach(function (day) {
      var dLower = day.toLowerCase();
      var dShort = SHORT_DAYS[day].toLowerCase();
      if (str.indexOf(dLower) >= 0 || str.indexOf(dShort) >= 0) {
        found.push(day);
      }
    });
    return found.length ? found : ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];
  }

  function formatSelectedDays(daysArray) {
    if (!daysArray || !daysArray.length) return 'Monday - Friday';
    var weekdays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];
    var isWeekdays = weekdays.every(function (d) { return daysArray.indexOf(d) >= 0; }) &&
                     daysArray.indexOf('Saturday') < 0 && daysArray.indexOf('Sunday') < 0;
    if (isWeekdays) return 'Monday - Friday';

    var isAll = ALL_DAYS.every(function (d) { return daysArray.indexOf(d) >= 0; });
    if (isAll) return 'Monday - Sunday';

    var sorted = ALL_DAYS.filter(function (d) { return daysArray.indexOf(d) >= 0; });
    return sorted.join(', ');
  }

  function haveOverlappingDays(days1, days2) {
    if (!days1 || !days2) return true;
    var d1 = parseSelectedDays(days1);
    var d2 = parseSelectedDays(days2);
    return d1.some(function (d) { return d2.indexOf(d) >= 0; });
  }

  function renderDaySelectorField(f) {
    var selected = parseSelectedDays(f.v);
    var chips = ALL_DAYS.map(function (day) {
      var isChecked = selected.indexOf(day) >= 0 ? ' checked' : '';
      return '<label class="day-chip" style="display:inline-flex;align-items:center;gap:6px;padding:6px 10px;border:1px solid var(--line);border-radius:6px;font-size:12px;font-weight:500;cursor:pointer;background:var(--sheet);user-select:none;">' +
        '<input type="checkbox" name="schedule_days" value="' + day + '"' + isChecked + ' style="width:auto;margin:0;cursor:pointer;"> ' +
        SHORT_DAYS[day] +
        '</label>';
    }).join('');

    return '<div class="day-picker-wrap">' +
      '<div style="display:flex;flex-wrap:wrap;gap:6px;margin:.25rem 0 .4rem;">' + chips + '</div>' +
      '<div style="display:flex;gap:6px;margin-bottom:.5rem;">' +
      '<button type="button" class="sb" data-day-preset="weekdays" style="font-size:11px;padding:3px 8px;">Mon – Fri</button>' +
      '<button type="button" class="sb" data-day-preset="all" style="font-size:11px;padding:3px 8px;">Mon – Sun</button>' +
      '<button type="button" class="sb" data-day-preset="clear" style="font-size:11px;padding:3px 8px;">Clear</button>' +
      '</div>' +
      '<input type="hidden" name="day" id="f_day_hidden" value="' + e(f.v || 'Monday - Friday') + '">' +
      '</div>';
  }

  function getSubjectSchedule(section, subject) {
    if (!section) return null;
    var subName = String(subject || '').trim();
    if (!subName) {
      return (section.start_time && section.late_after)
        ? { start_time: section.start_time, late_after: section.late_after, end_time: section.end_time || null, day: section.day || 'Monday - Friday' }
        : null;
    }

    if (section.subject_schedules) {
      var foundKey = Object.keys(section.subject_schedules).filter(function (k) {
        return k.toLowerCase() === subName.toLowerCase();
      })[0];
      if (foundKey && section.subject_schedules[foundKey]) {
        return section.subject_schedules[foundKey];
      }
    }

    try {
      var cache = JSON.parse(localStorage.getItem('att_subject_schedules') || '{}');
      var cacheKey = String(section.id) + '|' + subName.toLowerCase();
      if (cache[cacheKey]) return cache[cacheKey];
    } catch (e) {}

    var subjects = getSectionSubjects(section);
    if (section.start_time && section.late_after) {
      if (subjects.length <= 1 || (section.subject_name && section.subject_name.toLowerCase() === subName.toLowerCase())) {
        return { start_time: section.start_time, late_after: section.late_after, end_time: section.end_time || null, day: section.day || 'Monday - Friday' };
      }
    }

    return null;
  }

  function getSubjectTeacher(section, subject) {
    if (!section) return 'Unassigned';
    var subName = String(subject || '').trim();
    if (section.subject_teachers) {
      var foundKey = Object.keys(section.subject_teachers).filter(function (k) {
        return k.toLowerCase() === subName.toLowerCase();
      })[0];
      if (foundKey && section.subject_teachers[foundKey]) {
        return section.subject_teachers[foundKey];
      }
    }
    return section.teachers || 'Unassigned';
  }

  function sectionSubjectsMarkup(section) {
    var subjects = getSectionSubjects(section);
    return subjects.length ? subjects.map(e).join('<br>') : '—';
  }

  function rememberGradeSubject(gradeLevel, subjectName) {
    var exists = GRADE_SUBJECTS.some(function (item) {
      return String(item.grade_level || '').trim().toLowerCase() === gradeLevel.toLowerCase() &&
        String(item.subject_name || '').trim().toLowerCase() === subjectName.toLowerCase();
    });
    if (!exists) GRADE_SUBJECTS.push({ grade_level: gradeLevel, subject_name: subjectName });
  }

  /**
   * Check if a proposed schedule conflicts with any existing subject schedule
   * in the same section. Returns a conflict object or null if no conflict.
   *
   * @param {number|string} sectionId  - The section to check within.
   * @param {string} subjectName       - The subject being scheduled (excluded from check).
   * @param {string} startTime         - Proposed start time (HH:MM).
   * @param {string} lateAfter         - Proposed late cutoff time (HH:MM).
   * @returns {{ subject: string, start_time: string, late_after: string, sectionName: string }|null}
   */
  function checkScheduleConflict(sectionId, subjectName, startTime, endTime, days) {
    var section = SECTIONS.filter(function (s) { return String(s.id) === String(sectionId); })[0];
    if (!section) return null;

    var subjects = getSectionSubjects(section);
    var newStart = String(startTime || '').slice(0, 5);
    var newEnd   = String(endTime || '').slice(0, 5);
    var curSub   = String(subjectName || '').trim().toLowerCase();

    for (var i = 0; i < subjects.length; i++) {
      var sub = subjects[i];
      // Skip the subject we are currently editing
      if (curSub && sub.toLowerCase() === curSub) continue;

      var sched = getSubjectSchedule(section, sub);
      if (!sched || !sched.start_time || !sched.late_after) continue;

      // Only conflict if they share at least one scheduled day
      if (days && sched.day && !haveOverlappingDays(days, sched.day)) continue;

      var existStart = String(sched.start_time).slice(0, 5);
      var existEnd   = sched.end_time ? String(sched.end_time).slice(0, 5) : String(sched.late_after).slice(0, 5);

      // Two time ranges [A,B) and [C,D) overlap when A < D && C < B
      if (newStart < existEnd && existStart < newEnd) {
        return { subject: sub, start_time: existStart, late_after: existEnd, sectionName: section.name };
      }
    }

    // Check subject_schedules object for keys that might not be in subjects array
    if (section.subject_schedules) {
      var keys = Object.keys(section.subject_schedules);
      for (var k = 0; k < keys.length; k++) {
        var subKey = keys[k];
        if (curSub && subKey.toLowerCase() === curSub) continue;
        var sSched = section.subject_schedules[subKey];
        if (!sSched || !sSched.start_time || !sSched.late_after) continue;
        if (days && sSched.day && !haveOverlappingDays(days, sSched.day)) continue;
        var sStart = String(sSched.start_time).slice(0, 5);
        var sEnd   = sSched.end_time ? String(sSched.end_time).slice(0, 5) : String(sSched.late_after).slice(0, 5);
        if (newStart < sEnd && sStart < newEnd) {
          return { subject: subKey, start_time: sStart, late_after: sEnd, sectionName: section.name };
        }
      }
    }

    // Also check local cache if any
    try {
      var cache = JSON.parse(localStorage.getItem('att_subject_schedules') || '{}');
      var prefix = String(section.id) + '|';
      var cKeys = Object.keys(cache);
      for (var c = 0; c < cKeys.length; c++) {
        var cKey = cKeys[c];
        if (cKey.indexOf(prefix) === 0) {
          var cachedSub = cKey.slice(prefix.length);
          if (curSub && cachedSub.toLowerCase() === curSub) continue;
          var cSched = cache[cKey];
          if (cSched && cSched.start_time && cSched.late_after) {
            if (days && cSched.day && !haveOverlappingDays(days, cSched.day)) continue;
            var cStart = String(cSched.start_time).slice(0, 5);
            var cEnd   = cSched.end_time ? String(cSched.end_time).slice(0, 5) : String(cSched.late_after).slice(0, 5);
            if (newStart < cEnd && cStart < newEnd) {
              return { subject: cachedSub, start_time: cStart, late_after: cEnd, sectionName: section.name };
            }
          }
        }
      }
    } catch (e) {}

    // Check section-level default schedule if editing a specific subject
    if (curSub && section.start_time && section.late_after) {
      var secSub = String(section.subject_name || '').trim().toLowerCase();
      if (secSub && secSub !== curSub) {
        var dStart = String(section.start_time).slice(0, 5);
        var dEnd   = section.end_time ? String(section.end_time).slice(0, 5) : String(section.late_after).slice(0, 5);
        if (newStart < dEnd && dStart < newEnd) {
          return { subject: section.subject_name, start_time: dStart, late_after: dEnd, sectionName: section.name };
        }
      }
    }

    return null; // no conflict
  }

  /**
   * Check if a proposed schedule conflicts with an assigned teacher's other classes
   * in different sections. Returns a conflict object or null.
   */
  function checkTeacherScheduleConflict(teacherName, excludeSectionId, excludeSubjectName, startTime, endTime, days) {
    if (!teacherName || teacherName === 'Unassigned') return null;
    var newStart   = String(startTime || '').slice(0, 5);
    var newEnd     = String(endTime || '').slice(0, 5);
    var tNameLower = teacherName.trim().toLowerCase();
    var curSub     = String(excludeSubjectName || '').trim().toLowerCase();

    for (var i = 0; i < SECTIONS.length; i++) {
      var sec = SECTIONS[i];
      var subjects = getSectionSubjects(sec);
      for (var j = 0; j < subjects.length; j++) {
        var sub = subjects[j];
        if (String(sec.id) === String(excludeSectionId) && sub.toLowerCase() === curSub) {
          continue;
        }
        var assignedTeacher = getSubjectTeacher(sec, sub);
        if (assignedTeacher && assignedTeacher.trim().toLowerCase() === tNameLower) {
          var sched = getSubjectSchedule(sec, sub);
          if (sched && sched.start_time && sched.late_after) {
            if (days && sched.day && !haveOverlappingDays(days, sched.day)) continue;
            var existStart = String(sched.start_time).slice(0, 5);
            var existEnd   = sched.end_time ? String(sched.end_time).slice(0, 5) : String(sched.late_after).slice(0, 5);
            if (newStart < existEnd && existStart < newEnd) {
              return {
                teacher: teacherName,
                sectionName: sec.name,
                subject: sub,
                start_time: existStart,
                late_after: existEnd
              };
            }
          }
        }
      }
    }
    return null;
  }

  /**
   * Builds a user-friendly conflict error message for section/subject overlaps.
   */
  function formatConflictMessage(conflict, proposedStart, proposedEnd, sectionName) {
    var secName = sectionName || conflict.sectionName;
    var secLabel = secName ? ' in ' + secName : '';
    return (
      'Schedule conflict' + secLabel + '! The time ' + String(proposedStart).slice(0, 5) + ' – ' + String(proposedEnd).slice(0, 5) +
      ' overlaps with the existing schedule for ' + conflict.subject +
      ' (' + String(conflict.start_time).slice(0, 5) + ' – ' + String(conflict.late_after).slice(0, 5) +
      '). Please choose a different time slot.'
    );
  }

  /**
   * Builds a user-friendly conflict error message for teacher schedule overlaps.
   */
  function formatTeacherConflictMessage(conflict, proposedStart, proposedEnd, subjectName) {
    var subLabel = subjectName ? ' for ' + subjectName : '';
    return (
      'Teacher schedule conflict! The time ' + String(proposedStart).slice(0, 5) + ' – ' + String(proposedEnd).slice(0, 5) +
      subLabel + ' overlaps with ' + conflict.teacher + '\'s existing schedule for ' +
      conflict.subject + ' in ' + conflict.sectionName +
      ' (' + String(conflict.start_time).slice(0, 5) + ' – ' + String(conflict.late_after).slice(0, 5) +
      '). A teacher cannot teach multiple classes at the same time.'
    );
  }

  function findSectionByDetails(name, gradeLevel, schoolYear) {
    return SECTIONS.filter(function (section) {
      return String(section.name || '').trim().toLowerCase() === name.toLowerCase() &&
        String(section.grade_level || '').trim().toLowerCase() === gradeLevel.toLowerCase() &&
        String(section.school_year || '').trim().toLowerCase() === schoolYear.toLowerCase();
    })[0];
  }

  function getGradeLevels() {
    var grades = GRADE_SUBJECTS.map(function (item) { return String(item.grade_level || '').trim(); })
      .concat(SECTIONS.map(function (section) { return String(section.grade_level || '').trim(); }));
    return grades.filter(function (grade, index, list) {
      return grade && list.findIndex(function (candidate) {
        return candidate.toLowerCase() === grade.toLowerCase();
      }) === index;
    }).sort(function (a, b) { return a.localeCompare(b); });
  }

  function renderAssignmentSubjectOptions(select, section, selectedSubject) {
    var subjects = getSectionSubjects(section);
    select.innerHTML = '<option value="">Select subject for ' +
      e(section && section.name || 'selected section') + '</option>' +
      subjects.map(function (subject) {
        var selected = subject.toLowerCase() === String(selectedSubject || '').toLowerCase() ? ' selected' : '';
        return '<option value="' + e(subject) + '"' + selected + '>' + e(subject) + '</option>';
      }).join('');
  }

  function getAllSubjectNames() {
    var fromCatalog = (GRADE_SUBJECTS || []).map(function (item) { return String(item.subject_name || '').trim(); });
    var fromSections = (SECTIONS || []).reduce(function (acc, s) { return acc.concat(getSectionSubjects(s)); }, []);
    var all = fromCatalog.concat(fromSections);
    return all.filter(function (name, index, list) {
      return name && list.findIndex(function (c) { return c.toLowerCase() === name.toLowerCase(); }) === index;
    }).sort(function (a, b) { return a.localeCompare(b); });
  }

  function renderSectionSubjectField(field) {
    var gradeOptions = getGradeLevels().map(function (grade) {
      return '<option value="' + e(grade) + '"></option>';
    }).join('');
    var subjectOptions = getAllSubjectNames().map(function (subject) {
      return '<option value="' + e(subject) + '"></option>';
    }).join('');
    return '<div class="g2" style="gap:.5rem">' +
      '<label>Grade Level<input data-section-grade list="section-grade-options" value="' +
      e(field.grade_level || '') + '" placeholder="e.g. Grade 10" maxlength="50" required></label>' +
      '<datalist id="section-grade-options">' + gradeOptions + '</datalist>' +
      '<label>Subject<input data-section-subject list="section-subject-options" type="text" value="' +
      e(field.subject_name || '') + '" placeholder="Type or select subject name" maxlength="120" required></label>' +
      '<datalist id="section-subject-options">' + subjectOptions + '</datalist>' +
      '<p class="mut" style="grid-column:1/-1;margin:0">Use a new section name to create another section. Reuse a name to add a subject to that section; the same name can be used for a different grade level or school year.</p>' +
      '</div>';
  }

  function readTeacherAssignmentRows() {
    return Array.prototype.map.call(DF.querySelectorAll('[data-assignment-row]'), function (row) {
      return {
        section_id: row.querySelector('[data-assignment-field="section_id"]').value,
        subject_name: row.querySelector('[data-assignment-field="subject_name"]').value.trim(),
        start_time: row.querySelector('[data-assignment-field="start_time"]').value,
        late_after: row.querySelector('[data-assignment-field="late_after"]').value
      };
    }).filter(function (row) {
      return row.section_id || row.subject_name || row.start_time || row.late_after;
    }).map(function (row) {
      row.section_id = parseInt(row.section_id, 10);
      return row;
    });
  }

  function renderTeacherAssignmentRows(rows) {
    var container = $('#teacher-assignment-rows', DF);
    if (!container) return;
    var values = rows.length ? rows : [{}];
    container.innerHTML = values.map(function (row, index) {
      var selectedSection = assignmentSections.filter(function (section) {
        return String(section.id) === String(row.section_id || '');
      })[0];
      var subject = String(row.subject_name || '').trim();
      var sectionSubjects = getSectionSubjects(selectedSection);
      if (subject && !sectionSubjects.some(function (item) {
        return item.toLowerCase() === subject.toLowerCase();
      })) subject = '';
      var sched = getSubjectSchedule(selectedSection, subject);
      var start = row.start_time || (sched && sched.start_time) || (selectedSection && selectedSection.start_time) || '';
      var late = row.late_after || (sched && sched.late_after) || (selectedSection && selectedSection.late_after) || '';
      var subjectOptions = '<option value="">Select subject for ' +
        e(selectedSection && selectedSection.name || 'selected section') + '</option>' +
        sectionSubjects.map(function (addedSubject) {
          var selected = addedSubject.toLowerCase() === subject.toLowerCase() ? ' selected' : '';
          return '<option value="' + e(addedSubject) + '"' + selected + '>' +
            e(addedSubject) + '</option>';
        }).join('');
      var options = '<option value="">Select section</option>' + assignmentSections.map(function (section) {
        return '<option value="' + e(section.id) + '"' +
          (String(section.id) === String(row.section_id || '') ? ' selected' : '') + '>' +
          e(section.name + (section.grade_level ? ' — ' + section.grade_level : '')) + '</option>';
      }).join('');
      return '<div data-assignment-row style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:.5rem;padding:.7rem 0;border-bottom:1px solid var(--line)">' +
        '<label>Section<select data-assignment-field="section_id">' + options + '</select></label>' +
        '<label>Subject<select data-assignment-field="subject_name">' + subjectOptions + '</select></label>' +
        '<label>Start time<input data-assignment-field="start_time" type="time" value="' + e(String(start).slice(0, 5)) + '"></label>' +
        '<label>Late time<input data-assignment-field="late_after" type="time" value="' + e(String(late).slice(0, 5)) + '"></label>' +
        '<button type="button" class="sb" data-assignment-remove="' + index + '" style="justify-self:start">Remove assignment</button>' +
        '</div>';
    }).join('');
  }

  function readTeacherAssignmentRows() {
    return Array.prototype.map.call(DF.querySelectorAll('[data-assignment-row]'), function (row) {
      var dayInput = row.querySelector('[data-assignment-field="day"]');
      var endInput = row.querySelector('[data-assignment-field="end_time"]');
      return {
        section_id: row.querySelector('[data-assignment-field="section_id"]').value,
        subject_name: row.querySelector('[data-assignment-field="subject_name"]').value.trim(),
        day: (dayInput ? dayInput.value.trim() : '') || 'Monday - Friday',
        start_time: row.querySelector('[data-assignment-field="start_time"]').value,
        late_after: row.querySelector('[data-assignment-field="late_after"]').value,
        end_time: endInput ? endInput.value : ''
      };
    }).filter(function (row) {
      return row.section_id || row.subject_name || row.start_time || row.late_after;
    }).map(function (row) {
      row.section_id = parseInt(row.section_id, 10);
      return row;
    });
  }

  function renderTeacherAssignmentRows(rows) {
    var container = $('#teacher-assignment-rows', DF);
    if (!container) return;
    var values = rows.length ? rows : [{}];
    container.innerHTML = values.map(function (row, index) {
      var selectedSection = assignmentSections.filter(function (section) {
        return String(section.id) === String(row.section_id || '');
      })[0];
      var subject = String(row.subject_name || '').trim();
      var sectionSubjects = getSectionSubjects(selectedSection);
      if (subject && !sectionSubjects.some(function (item) {
        return item.toLowerCase() === subject.toLowerCase();
      })) subject = '';
      var sched = getSubjectSchedule(selectedSection, subject);
      var day = row.day || (sched && (sched.day || sched.days)) || (selectedSection && selectedSection.day) || 'Monday - Friday';
      var start = row.start_time || (sched && sched.start_time) || (selectedSection && selectedSection.start_time) || '';
      var late = row.late_after || (sched && sched.late_after) || (selectedSection && selectedSection.late_after) || '';
      var end = row.end_time || (sched && sched.end_time) || (selectedSection && selectedSection.end_time) || '';
      var subjectOptions = '<option value="">Select subject for ' +
        e(selectedSection && selectedSection.name || 'selected section') + '</option>' +
        sectionSubjects.map(function (addedSubject) {
          var selected = addedSubject.toLowerCase() === subject.toLowerCase() ? ' selected' : '';
          return '<option value="' + e(addedSubject) + '"' + selected + '>' +
            e(addedSubject) + '</option>';
        }).join('');
      var options = '<option value="">Select section</option>' + assignmentSections.map(function (section) {
        return '<option value="' + e(section.id) + '"' +
          (String(section.id) === String(row.section_id || '') ? ' selected' : '') + '>' +
          e(section.name + (section.grade_level ? ' — ' + section.grade_level : '')) + '</option>';
      }).join('');
      return '<div data-assignment-row style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:.5rem;padding:.7rem 0;border-bottom:1px solid var(--line)">' +
        '<label>Section<select data-assignment-field="section_id">' + options + '</select></label>' +
        '<label>Subject<select data-assignment-field="subject_name">' + subjectOptions + '</select></label>' +
        '<label>Day(s)<input data-assignment-field="day" type="text" value="' + e(day) + '" placeholder="e.g. Monday - Friday"></label>' +
        '<label>Start time<input data-assignment-field="start_time" type="time" value="' + e(String(start).slice(0, 5)) + '"></label>' +
        '<label>Late cutoff<input data-assignment-field="late_after" type="time" value="' + e(String(late).slice(0, 5)) + '"></label>' +
        '<label>End time<input data-assignment-field="end_time" type="time" value="' + e(String(end).slice(0, 5)) + '"></label>' +
        '<button type="button" class="sb" data-assignment-remove="' + index + '" style="grid-column:1/-1;justify-self:start">Remove assignment</button>' +
        '</div>';
    }).join('');
  }

  function openForm(title, fields, onSubmit) {
    $('#dt').textContent = title;
    dialogCallback = onSubmit;
    var assignmentField = fields.filter(function (field) { return field.k === 'assignments'; })[0];
    assignmentSections = assignmentField ? assignmentField.sections : [];

    DF.innerHTML =
      '<p id="fe" class="error" role="alert"></p>' +
      fields.map(function (f) {
        var id = 'f_' + f.k;
        var inputHtml = '';
        if (f.k === 'section_subject') {
          inputHtml = '<div id="' + id + '">' + renderSectionSubjectField(f) + '</div>';
        } else if (f.k === 'day' || f.t === 'days') {
          inputHtml = '<div id="' + id + '">' + renderDaySelectorField(f) + '</div>';
        } else if (f.k === 'assignments') {
          inputHtml = '<div id="' + id + '"><div id="teacher-assignment-rows"></div>' +
            '<button type="button" class="sb" data-assignment-add style="margin:.6rem 0 1rem">Add subject / schedule</button>';
          inputHtml += '</div>';
        } else if (f.o) {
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
            '" value="' + e(f.v || '') + '"' + (f.req ? ' required' : '') +
            (f.maxLength ? ' maxlength="' + f.maxLength + '"' : '') +
            ' style="width:100%">';
        }
        return '<label for="' + id + '">' + f.l + '</label>' + inputHtml;
      }).join('') +
      '<div class="dact">' +
      '<button type="button" class="sb" data-x style="padding:.5rem 1rem">Cancel</button>' +
      '<button class="btn" type="submit">Save</button>' +
      '</div>';

    if (assignmentField) renderTeacherAssignmentRows(assignmentField.value || []);
    DG.showModal();
  }

  DF.addEventListener('click', function (ev) {
    var presetBtn = ev.target.closest('[data-day-preset]');
    if (presetBtn) {
      ev.preventDefault();
      var preset = presetBtn.getAttribute('data-day-preset');
      var cbs = DF.querySelectorAll('input[name="schedule_days"]');
      cbs.forEach(function (cb) {
        if (preset === 'all') {
          cb.checked = true;
        } else if (preset === 'weekdays') {
          cb.checked = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'].indexOf(cb.value) >= 0;
        } else if (preset === 'clear') {
          cb.checked = false;
        }
      });
      var hiddenDay = $('#f_day_hidden', DF);
      if (hiddenDay) {
        var checked = [];
        DF.querySelectorAll('input[name="schedule_days"]:checked').forEach(function (c) { checked.push(c.value); });
        hiddenDay.value = formatSelectedDays(checked);
      }
      return;
    }

    var addButton = ev.target.closest('[data-assignment-add]');
    var removeButton = ev.target.closest('[data-assignment-remove]');
    if (!addButton && !removeButton) return;
    ev.preventDefault();
    var rows = readTeacherAssignmentRows();
    if (removeButton) rows.splice(parseInt(removeButton.getAttribute('data-assignment-remove'), 10), 1);
    else rows.push({});
    renderTeacherAssignmentRows(rows);
  });

  DF.addEventListener('change', function (ev) {
    if (ev.target && ev.target.name === 'schedule_days') {
      var hiddenDay = $('#f_day_hidden', DF);
      if (hiddenDay) {
        var checked = [];
        DF.querySelectorAll('input[name="schedule_days"]:checked').forEach(function (c) { checked.push(c.value); });
        hiddenDay.value = formatSelectedDays(checked);
      }
      return;
    }

    var select = ev.target.closest('[data-assignment-field="section_id"]');
    var subSelect = ev.target.closest('[data-assignment-field="subject_name"]');
    if (select) {
      var row = select.closest('[data-assignment-row]');
      var section = assignmentSections.filter(function (item) { return String(item.id) === select.value; })[0];
      var subjectInput = row.querySelector('[data-assignment-field="subject_name"]');
      var dayInput = row.querySelector('[data-assignment-field="day"]');
      var startInput = row.querySelector('[data-assignment-field="start_time"]');
      var lateInput = row.querySelector('[data-assignment-field="late_after"]');
      var endInput = row.querySelector('[data-assignment-field="end_time"]');
      renderAssignmentSubjectOptions(subjectInput, section, subjectInput.value);
      if (!section) return;
      if (!subjectInput.value && getSectionSubjects(section).some(function (subject) {
        return subject.toLowerCase() === String(section.subject_name || '').trim().toLowerCase();
      })) subjectInput.value = String(section.subject_name).trim();

      var sched = getSubjectSchedule(section, subjectInput.value);
      if (sched) {
        if (sched.day && dayInput) dayInput.value = sched.day;
        if (sched.start_time) startInput.value = String(sched.start_time).slice(0, 5);
        if (sched.late_after) lateInput.value = String(sched.late_after).slice(0, 5);
        if (sched.end_time && endInput) endInput.value = String(sched.end_time).slice(0, 5);
      } else {
        if (!startInput.value && section.start_time) startInput.value = String(section.start_time).slice(0, 5);
        if (!lateInput.value && section.late_after) lateInput.value = String(section.late_after).slice(0, 5);
      }
    } else if (subSelect) {
      var row2 = subSelect.closest('[data-assignment-row]');
      var secSelect = row2.querySelector('[data-assignment-field="section_id"]');
      var dayInput2 = row2.querySelector('[data-assignment-field="day"]');
      var endInput2 = row2.querySelector('[data-assignment-field="end_time"]');
      var section2 = assignmentSections.filter(function (item) { return String(item.id) === secSelect.value; })[0];
      if (section2) {
        var sched2 = getSubjectSchedule(section2, subSelect.value);
        if (sched2) {
          if (sched2.day && dayInput2) dayInput2.value = sched2.day;
          if (sched2.start_time) {
            row2.querySelector('[data-assignment-field="start_time"]').value = String(sched2.start_time).slice(0, 5);
            row2.querySelector('[data-assignment-field="late_after"]').value = String(sched2.late_after).slice(0, 5);
          }
          if (sched2.end_time && endInput2) {
            endInput2.value = String(sched2.end_time).slice(0, 5);
          }
        }
      }
    }
  });

  DF.addEventListener('submit', function (ev) {
    ev.preventDefault();
    var formData = {};
    new FormData(DF).forEach(function (v, k) {
      formData[k] = String(v).trim();
    });

    var dayCheckboxes = DF.querySelectorAll('input[name="schedule_days"]');
    if (dayCheckboxes.length > 0) {
      var checkedDays = [];
      dayCheckboxes.forEach(function (cb) {
        if (cb.checked) checkedDays.push(cb.value);
      });
      if (checkedDays.length === 0) {
        var errorEl = $('#fe');
        errorEl.textContent = 'Please select at least one scheduled day (Monday to Sunday).';
        errorEl.classList.add('show');
        return;
      }
      formData.day = formatSelectedDays(checkedDays);
    }

    if (DF.querySelector('[data-section-grade]')) {
      formData.grade_level = DF.querySelector('[data-section-grade]').value.trim();
      formData.subject_name = DF.querySelector('[data-section-subject]').value.trim();
    }
    if ($('#teacher-assignment-rows', DF)) {
      formData.assignments = readTeacherAssignmentRows();
      var assignmentError = '';
      var seenAssignments = {};
      var timePattern = /^([01]\d|2[0-3]):[0-5]\d$/;

      formData.assignments.forEach(function (assignment) {
        if (assignmentError) return;
        var key = assignment.section_id + '|' + assignment.subject_name.toLowerCase();
        var assignmentSection = assignmentSections.filter(function (section) {
          return String(section.id) === String(assignment.section_id);
        })[0];
        var assignmentSubjects = getSectionSubjects(assignmentSection);
        var subjectIsAdded = assignmentSubjects.some(function (subject) {
          return subject.toLowerCase() === assignment.subject_name.toLowerCase();
        });
        if (!assignment.section_id) {
          assignmentError = 'Select a section for each teacher assignment.';
        } else if (!assignment.subject_name) {
          assignmentError = assignmentSection && assignmentSubjects.length
            ? 'Select a subject that is added to the assigned section.'
            : 'No subjects are added to this section. Add a subject in Classes & Settings first.';
        } else if (!subjectIsAdded) {
          assignmentError = 'Choose a subject that is added to the assigned section.';
        } else if (!assignment.start_time || !assignment.late_after) {
          assignmentError = 'Enter both the start time and late cutoff time for each assignment.';
        } else if (!timePattern.test(String(assignment.start_time).slice(0, 5)) ||
                   !timePattern.test(String(assignment.late_after).slice(0, 5))) {
          assignmentError = 'Enter valid 24-hour start and late cutoff times (HH:MM).';
        } else if (String(assignment.late_after).slice(0, 5) <= String(assignment.start_time).slice(0, 5)) {
          assignmentError = 'The late cutoff time must be after the start time.';
        } else if (seenAssignments[key]) {
          assignmentError = 'Duplicate section and subject assignments are not allowed.';
        }

        // Check for time conflicts with other subjects in the same section
        if (!assignmentError && assignment.section_id && assignment.subject_name && assignment.start_time && assignment.late_after) {
          var assignmentConflict = checkScheduleConflict(
            assignment.section_id,
            assignment.subject_name,
            assignment.start_time,
            assignment.late_after
          );
          if (assignmentConflict) {
            assignmentError = formatConflictMessage(
              assignmentConflict,
              assignment.start_time,
              assignment.late_after,
              assignmentSection ? assignmentSection.name : ''
            );
          }
        }
        seenAssignments[key] = true;
      });

      // Check for time conflicts between the assignments in this form
      if (!assignmentError && formData.assignments.length > 1) {
        for (var aIdx = 0; aIdx < formData.assignments.length; aIdx++) {
          var a1 = formData.assignments[aIdx];
          if (!a1.start_time || !a1.late_after) continue;
          var s1 = String(a1.start_time).slice(0, 5);
          var e1 = String(a1.late_after).slice(0, 5);
          var sec1 = assignmentSections.filter(function (s) { return String(s.id) === String(a1.section_id); })[0];
          var secName1 = sec1 ? sec1.name : 'Section';

          for (var bIdx = aIdx + 1; bIdx < formData.assignments.length; bIdx++) {
            var a2 = formData.assignments[bIdx];
            if (!a2.start_time || !a2.late_after) continue;
            var s2 = String(a2.start_time).slice(0, 5);
            var e2 = String(a2.late_after).slice(0, 5);
            var sec2 = assignmentSections.filter(function (s) { return String(s.id) === String(a2.section_id); })[0];
            var secName2 = sec2 ? sec2.name : 'Section';

            // Overlap check [s1, e1) and [s2, e2)
            if (s1 < e2 && s2 < e1) {
              if (String(a1.section_id) === String(a2.section_id)) {
                assignmentError = 'Schedule conflict in ' + secName1 + '! ' +
                  a1.subject_name + ' (' + s1 + ' – ' + e1 + ') overlaps with ' +
                  a2.subject_name + ' (' + s2 + ' – ' + e2 + '). Please choose different time slots.';
              } else {
                assignmentError = 'Teacher schedule conflict! ' +
                  a1.subject_name + ' in ' + secName1 + ' (' + s1 + ' – ' + e1 + ') overlaps with ' +
                  a2.subject_name + ' in ' + secName2 + ' (' + s2 + ' – ' + e2 + '). A teacher cannot teach multiple classes at the same time.';
              }
              break;
            }
          }
          if (assignmentError) break;
        }
      }

      if (assignmentError) {
        var assignmentErrorEl = $('#fe');
        assignmentErrorEl.textContent = assignmentError;
        assignmentErrorEl.classList.add('show');
        return;
      }
    }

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

  /* ---- Biometric Registration for Administrator (FR-10, FR-16) ---- */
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
        '<p class="mut">Student physical face data is registered and associated with the student profile in the database.</p>' +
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
              if (V === 'stu') fetchStudentsTable();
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
        '<p id="rm" role="status" style="text-align:center">Place the registered finger on the R307 sensor.</p>' +
        '<div style="max-width:280px;margin:0 auto var(--s3)">' +
        '<label for="fp_tpl" style="font-size:12px;color:var(--muted)">Sensor Template ID:</label>' +
        '<input id="fp_tpl" type="text" value="FP-TPL-' + studentId + '-' + Math.floor(1000 + Math.random() * 9000) + '" style="width:100%">' +
        '</div>' +
        '<div class="dact">' +
        '<button type="button" class="sb" data-rx style="padding:.5rem 1rem">Cancel</button>' +
        '<button type="button" class="btn" id="rgo">Simulate sensor scan</button>' +
        '</div>';

      var go = $('#rgo'), m = $('#rm'), pad = $('#fp'), dots = RB.querySelectorAll('#sp i');
      go.onclick = function () {
        if (RP.done) {
          RG.close();
          if (V === 'stu') fetchStudentsTable();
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

    corr: function (attId) {
      apiJSON('attendance.php').then(function (rows) {
        var a = (rows || []).filter(function (x) { return String(x.id) === String(attId); })[0];
        var cur = a ? a.status : 'Present';
        var stuName = a ? a.student_name : 'Student';
        openForm(
          'Correct Attendance: ' + stuName,
          [
            { k: 'status', l: 'Attendance Status', o: ['Present', 'Late', 'Absent', 'Excused'], v: cur }
          ],
          function (formData) {
            return apiPatch('attendance.php?id=' + attId, {
              status: formData.status
            }).then(function () {
              toast('Attendance status corrected.');
              if (V === 'att') fetchAttendanceTable();
            });
          }
        );
      });
    },

    ma: function () {
      Promise.all([
        apiJSON('students.php?status=Active'),
        apiJSON('attendance.php?assignments=1')
      ]).then(function (results) {
        var stus = results[0] || [];
        var assignments = results[1] || [];
        if (!stus.length) return toast('No active students available.');
        if (!assignments.length) return toast('Create at least one teacher subject assignment before recording attendance.');
        var stuOpts = stus.map(function (s) {
          return { id: s.id, name: s.full_name + ' (' + s.student_id + ' - ' + (s.section_name || 'Unassigned') + ')' };
        });
        var assignmentOpts = assignments.map(function (assignment) {
          return {
            id: assignment.id,
            name: assignment.section_name + ' — ' + assignment.subject_name +
              (assignment.teacher_name ? ' (' + assignment.teacher_name + ')' : '')
          };
        });
        openForm(
          'Mark Attendance Manually',
          [
            { k: 'assignment_id', l: 'Subject and Section', o: assignmentOpts, req: true },
            { k: 'student_id', l: 'Select Student', o: stuOpts, req: true },
            { k: 'date', l: 'Attendance Date', t: 'date', v: TODAY, req: true },
            { k: 'status', l: 'Attendance Status', o: ['Present', 'Late', 'Absent', 'Excused'], v: 'Present' },
            { k: 'time_in', l: 'Time In (HH:MM:SS)', v: new Date().toTimeString().slice(0, 8) }
          ],
          function (formData) {
            var assignment = assignments.filter(function (candidate) {
              return String(candidate.id) === String(formData.assignment_id);
            })[0];
            if (!assignment) return 'That subject assignment no longer exists. Reload the page and select a valid assignment.';
            return apiPost('attendance.php', {
              assignment_id: assignment.id,
              section_id: assignment.section_id,
              subject_name: assignment.subject_name,
              student_id: parseInt(formData.student_id, 10),
              date: formData.date,
              status: formData.status,
              time_in: formData.time_in || null
            }).then(function () {
              toast('Attendance recorded successfully.');
              if (V === 'att') fetchAttendanceTable();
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

    dl_excel: function () {
      var repType = F.t || 'Daily';
      var repDate = F.d || TODAY;
      var params = [
        'export=excel',
        'type=' + encodeURIComponent(repType),
        'date=' + encodeURIComponent(repDate)
      ];
      if (F.sec) params.push('section_id=' + encodeURIComponent(F.sec));

      apiJSON('reports.php?' + params.join('&'))
        .then(function () {
          toast('Attendance report downloaded.');
        })
        .catch(function (err) {
          toast('Failed to export report: ' + err.message);
        });
    },

    as: function () {
      loadSections().then(function (secs) {
        var secOpts = [{ id: '', name: '— Unassigned —' }].concat(
          secs.map(function (s) { return { id: s.id, name: s.name }; })
        );
        openForm(
          'Add New Student',
          [
            { k: 'student_id', l: 'Student ID (e.g. S-2026-001)', req: true },
            { k: 'full_name', l: 'Full Name', req: true },
            { k: 'section_id', l: 'Section / Class', o: secOpts },
            { k: 'school_year', l: 'School Year', v: '2026-2027' }
          ],
          function (formData) {
            return apiPost('students.php', {
              student_id: formData.student_id,
              full_name: formData.full_name,
              section_id: formData.section_id ? parseInt(formData.section_id, 10) : null,
              school_year: formData.school_year
            }).then(function () {
              toast('Student registered successfully.');
            });
          }
        );
      });
    },

    es: function (studentId) {
      Promise.all([
        apiJSON('students.php?id=' + studentId),
        loadSections()
      ]).then(function (results) {
        var stu = results[0];
        var secs = results[1];
        var secOpts = [{ id: '', name: '— Unassigned —' }].concat(
          secs.map(function (s) { return { id: s.id, name: s.name }; })
        );
        openForm(
          'Edit Student: ' + stu.full_name,
          [
            { k: 'student_id', l: 'Student ID', v: stu.student_id, req: true },
            { k: 'full_name', l: 'Full Name', v: stu.full_name, req: true },
            { k: 'section_id', l: 'Section / Class', o: secOpts, v: stu.section_id || '' },
            { k: 'school_year', l: 'School Year', v: stu.school_year || '' }
          ],
          function (formData) {
            return apiPut('students.php?id=' + studentId, {
              student_id: formData.student_id,
              full_name: formData.full_name,
              section_id: formData.section_id ? parseInt(formData.section_id, 10) : null,
              school_year: formData.school_year
            }).then(function () {
              toast('Student updated.');
            });
          }
        );
      });
    },

    ts: function (studentId) {
      apiPatch('students.php?id=' + studentId + '&action=toggle_status', {})
        .then(function (res) {
          toast(res.is_active ? 'Student activated.' : 'Student deactivated.');
          renderNavigation();
        })
        .catch(function (err) {
          toast(err.message);
        });
    },

    at: function () {
      loadSections().then(function (secs) {
        openForm(
          'Create Teacher Account',
          [
            { k: 'full_name', l: 'Full Name', req: true },
            { k: 'username', l: 'Username', req: true },
            { k: 'email', l: 'Email Address', t: 'email', req: true },
            { k: 'password', l: 'Password', t: 'password', req: true },
            { k: 'assignments', l: 'Subject, Section, and Schedule', sections: secs, value: [] }
          ],
          function (formData) {
            return apiPost('users.php', {
              full_name: formData.full_name,
              username: formData.username,
              email: formData.email,
              password: formData.password,
              role: 'Teacher',
              assignments: formData.assignments
            }).then(function () {
              toast('Teacher account created successfully.');
            });
          }
        );
      });
    },

    et: function (userId) {
      Promise.all([
        apiJSON('users.php?id=' + userId),
        loadSections()
      ]).then(function (results) {
        var user = results[0];
        var secs = results[1];
        openForm(
          'Edit Teacher: ' + user.full_name,
          [
            { k: 'full_name', l: 'Full Name', v: user.full_name, req: true },
            { k: 'email', l: 'Email Address', t: 'email', v: user.email, req: true },
            { k: 'assignments', l: 'Subject, Section, and Schedule', sections: secs, value: user.assignments || [] }
          ],
          function (formData) {
            return apiPut('users.php?id=' + userId, {
              full_name: formData.full_name,
              email: formData.email,
              assignments: formData.assignments
            }).then(function () {
              toast('Teacher updated.');
            });
          }
        );
      });
    },

    tt: function (userId) {
      apiPatch('users.php?id=' + userId + '&action=toggle_status', {})
        .then(function (res) {
          toast(res.is_active ? 'Teacher account activated.' : 'Teacher account deactivated.');
          renderNavigation();
        })
        .catch(function (err) {
          toast(err.message);
        });
    },

    rp: function (userId) {
      openForm(
        'Reset Teacher Password',
        [
          { k: 'password', l: 'New Password (min 6 chars)', t: 'password', req: true }
        ],
        function (formData) {
          if (!formData.password || formData.password.length < 6) {
            return 'Password must be at least 6 characters.';
          }
          return apiPatch('users.php?id=' + userId + '&action=reset_password', {
            password: formData.password
          }).then(function () {
            toast('Password reset successfully.');
          });
        }
      );
    },

    asec: function () {
      openForm(
        'Add Section or Subject',
        [
          { k: 'name', l: 'Section Name', req: true, maxLength: 100 },
          { k: 'section_subject', l: 'Grade Level and Subject' },
          { k: 'school_year', l: 'School Year', v: '2026-2027', maxLength: 20 },
          { k: 'day', l: 'Scheduled Day(s) (Monday – Sunday)', v: 'Monday - Friday' },
          { k: 'start_time', l: 'Class Start Time', t: 'time', v: '07:30', req: true },
          { k: 'late_after', l: 'Late Cutoff Time', t: 'time', v: '07:45', req: true },
          { k: 'end_time', l: 'Class End Time', t: 'time', v: '09:30', req: true }
        ],
        function (formData) {
          if (!formData.name || formData.name.length > 100) return 'Section name must be between 1 and 100 characters.';
          if ((formData.school_year || '').length > 20) return 'School year must be 20 characters or fewer.';
          if (!formData.grade_level) return 'Select a grade level for this section.';
          if (!formData.subject_name) return 'Enter a subject name for this section.';
          var existingSection = findSectionByDetails(formData.name, formData.grade_level, formData.school_year);
          if (existingSection && getSectionSubjects(existingSection).some(function (subject) {
            return subject.toLowerCase() === formData.subject_name.toLowerCase();
          })) {
            return 'This subject is already added to this section for the selected grade level and school year.';
          }
          if (!formData.start_time || !formData.late_after || !formData.end_time) {
            return 'Enter class start time, late cutoff time, and class end time.';
          }
          if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(formData.start_time) ||
              !/^([01]\d|2[0-3]):[0-5]\d$/.test(formData.late_after) ||
              !/^([01]\d|2[0-3]):[0-5]\d$/.test(formData.end_time)) {
            return 'Enter valid start, late cutoff, and end times (HH:MM).';
          }
          if (formData.late_after <= formData.start_time) {
            return 'Late cutoff time must be after the class start time.';
          }
          if (formData.end_time <= formData.late_after) {
            return 'Class end time must be after the late cutoff time.';
          }
          // Check for time conflicts with other subjects in the same section
          if (existingSection) {
            var conflict = checkScheduleConflict(
              existingSection.id,
              formData.subject_name,
              formData.start_time,
              formData.end_time,
              formData.day
            );
            if (conflict) {
              return formatConflictMessage(conflict, formData.start_time, formData.end_time, existingSection.name);
            }
          }
          return apiPost('sections.php', {
            name: formData.name,
            subject_name: formData.subject_name,
            grade_level: formData.grade_level,
            school_year: formData.school_year,
            day: formData.day,
            start_time: formData.start_time,
            late_after: formData.late_after,
            end_time: formData.end_time
          }).then(function (result) {
            rememberGradeSubject(formData.grade_level, formData.subject_name);
            var isNew = result && result.section_created !== false;
            toast(isNew
              ? 'Section ' + formData.name + ' added successfully.'
              : 'Subject ' + formData.subject_name + ' added to section ' + formData.name + '.');
            renderNavigation();
            if (V === 'cls') renderCls();
          });
        }
      );
    },

    esec: function (sectionId, subject) {
      var s = SECTIONS.filter(function (x) { return String(x.id) === String(sectionId); })[0];
      if (!s) return;
      var curSubject = subject || s.subject_name || '';
      openForm(
        'Edit Class: ' + s.name + (curSubject ? ' — ' + curSubject : ''),
        [
          { k: 'name', l: 'Section Name', v: s.name, req: true, maxLength: 100 },
          { k: 'section_subject', l: 'Grade Level and Subject', grade_level: s.grade_level || '', subject_name: curSubject },
          { k: 'school_year', l: 'School Year', v: s.school_year || '', maxLength: 20 }
        ],
        function (formData) {
          if (!formData.name || formData.name.length > 100) return 'Section name must be between 1 and 100 characters.';
          if ((formData.school_year || '').length > 20) return 'School year must be 20 characters or fewer.';
          if (!formData.grade_level) return 'Select a grade level for this section.';
          if (!formData.subject_name) return 'Enter a subject name for this section.';
          return apiPut('sections.php?id=' + sectionId + (curSubject ? '&old_subject=' + encodeURIComponent(curSubject) : ''), {
            name: formData.name,
            subject_name: formData.subject_name,
            old_subject_name: curSubject,
            grade_level: formData.grade_level,
            school_year: formData.school_year
          }).then(function () {
            rememberGradeSubject(formData.grade_level, formData.subject_name);
            toast('Class updated.');
            renderNavigation();
            if (V === 'cls') renderCls();
          });
        }
      );
    },

    dsec: function (sectionId, subject) {
      var s = SECTIONS.filter(function (x) { return String(x.id) === String(sectionId); })[0];
      if (!s) return;
      var subjects = getSectionSubjects(s);
      if (subject && subjects.length > 1) {
        if (!confirm('Are you sure you want to remove the subject "' + subject + '" from section ' + s.name + '?')) return;
        apiDelete('sections.php?id=' + sectionId + '&subject_name=' + encodeURIComponent(subject)).then(function () {
          toast('Subject ' + subject + ' removed from section ' + s.name + '.');
          renderNavigation();
          if (V === 'cls') renderCls();
        }).catch(function (err) {
          toast(err.message);
        });
      } else {
        if (!confirm('Are you sure you want to delete this section? Students in this section will become unassigned.')) return;
        apiDelete('sections.php?id=' + sectionId).then(function () {
          toast('Section deleted.');
          renderNavigation();
          if (V === 'cls') renderCls();
        }).catch(function (err) {
          toast(err.message);
        });
      }
    },

    adev: function () {
      openForm(
        'Register IoT Attendance Device (ESP32)',
        [
          { k: 'device_code', l: 'Device Code (e.g. DEV-01)', req: true },
          { k: 'name', l: 'Device Name / Description', req: true },
          { k: 'location', l: 'Installation Location (e.g. Main Gate, Building A)' }
        ],
        function (formData) {
          return apiPost('devices.php', {
            device_code: formData.device_code,
            name: formData.name,
            location: formData.location
          }).then(function (res) {
            toast('Device registered! Secret Key: ' + res.device_key, 8000);
          });
        }
      );
    },

    edev: function (deviceId) {
      apiJSON('devices.php').then(function (devs) {
        var d = devs.filter(function (x) { return String(x.id) === String(deviceId); })[0];
        if (!d) return;
        openForm(
          'Edit Device: ' + d.name,
          [
            { k: 'name', l: 'Device Name', v: d.name, req: true },
            { k: 'location', l: 'Location', v: d.location || '' },
            { k: 'status', l: 'Operational Status', o: ['Online', 'Offline', 'Maintenance', 'Error'], v: d.status }
          ],
          function (formData) {
            return apiPut('devices.php?id=' + deviceId, {
              name: formData.name,
              location: formData.location,
              status: formData.status
            }).then(function () {
              toast('Device updated.');
            });
          }
        );
      });
    },

    ddev: function (deviceId) {
      if (!confirm('Remove this IoT device from the system?')) return;
      apiDelete('devices.php?id=' + deviceId).then(function () {
        toast('Device removed.');
        renderNavigation();
      }).catch(function (err) {
        toast(err.message);
      });
    },

    esch: function (secId, subject) {
      var s = SECTIONS.filter(function (x) { return String(x.id) === String(secId); })[0];
      if (!s) return;
      var curSched = getSubjectSchedule(s, subject);
      var displaySubject = subject || s.subject_name || '';
      var title = (curSched && curSched.start_time ? 'Edit' : 'Create') + ' Schedule: ' + s.name + (displaySubject ? ' — ' + displaySubject : '');
      var defaultDays = curSched && (curSched.day || curSched.days) ? (curSched.day || curSched.days) : (s.day || 'Monday - Friday');
      var defaultEnd = curSched && curSched.end_time ? String(curSched.end_time).slice(0, 5) : '';
      openForm(
        title,
        [
          { k: 'day', l: 'Scheduled Day(s) (Monday – Sunday)', v: defaultDays },
          { k: 'start_time', l: 'Class Start Time (HH:MM)', t: 'time', v: curSched && curSched.start_time ? String(curSched.start_time).slice(0, 5) : '', req: true },
          { k: 'late_after', l: 'Late Cutoff / Threshold (HH:MM)', t: 'time', v: curSched && curSched.late_after ? String(curSched.late_after).slice(0, 5) : '', req: true },
          { k: 'end_time', l: 'Class End Time (HH:MM)', t: 'time', v: defaultEnd, req: true }
        ],
        function (formData) {
          if (!formData.day) {
            return 'Select at least one scheduled day (Monday to Sunday).';
          }
          if (!formData.start_time || !formData.late_after || !formData.end_time) {
            return 'Enter start time, late cutoff time, and class end time.';
          }
          if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(formData.start_time) ||
              !/^([01]\d|2[0-3]):[0-5]\d$/.test(formData.late_after) ||
              !/^([01]\d|2[0-3]):[0-5]\d$/.test(formData.end_time)) {
            return 'Enter valid start, late cutoff, and end times in 24-hour format (HH:MM).';
          }
          if (formData.late_after <= formData.start_time) {
            return 'Late cutoff time must be after the class start time.';
          }
          if (formData.end_time <= formData.late_after) {
            return 'Class end time must be after the late cutoff time.';
          }
          // Check for time conflicts with other subjects in the same section
          var conflict = checkScheduleConflict(
            secId,
            displaySubject,
            formData.start_time,
            formData.end_time,
            formData.day
          );
          if (conflict) {
            return formatConflictMessage(conflict, formData.start_time, formData.end_time, s.name);
          }
          // Check for teacher schedule conflict across other sections
          var teacherName = getSubjectTeacher(s, displaySubject);
          var teacherConflict = checkTeacherScheduleConflict(
            teacherName,
            secId,
            displaySubject,
            formData.start_time,
            formData.end_time,
            formData.day
          );
          if (teacherConflict) {
            return formatTeacherConflictMessage(teacherConflict, formData.start_time, formData.end_time, displaySubject);
          }
          return apiPut('schedule.php', {
            section_id: parseInt(secId, 10),
            subject_name: displaySubject,
            day: formData.day,
            start_time: formData.start_time,
            late_after: formData.late_after,
            end_time: formData.end_time
          }).then(function () {
            toast('Schedule updated for ' + s.name + (displaySubject ? ' — ' + displaySubject : ''));
            renderNavigation();
            if (V === 'cls') renderCls();
          });
        }
      );
    },

    dsch: function (secId, subject) {
      var s = SECTIONS.filter(function (x) { return String(x.id) === String(secId); })[0];
      if (!s) return;
      var displaySubject = subject || s.subject_name || '';
      var label = s.name + (displaySubject ? ' — ' + displaySubject : '');
      if (!confirm('Remove the schedule for ' + label + '? Attendance scans will not be recorded until a schedule is set.')) return;
      var url = 'schedule.php?section_id=' + encodeURIComponent(secId) + (displaySubject ? '&subject_name=' + encodeURIComponent(displaySubject) : '');
      apiDelete(url).then(function () {
        toast('Schedule removed for ' + label + '.');
        renderNavigation();
        if (V === 'cls') renderCls();
      }).catch(function (err) {
        toast(err.message);
      });
    }
  };

  /* ---- Event Delegation ---- */
  function onFilterInput(ev) {
    var target = ev.target;
    if (target && target.dataset && target.dataset.f) {
      F[target.dataset.f] = target.value;
      if (V === 'att') fetchAttendanceTable();
      else if (V === 'stu') fetchStudentsTable();
      else if (V === 'tea') fetchTeachersTable();
      else if (V === 'log') fetchLogsTable();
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
      ACTIONS[target.dataset.a](target.dataset.id, target.dataset.subject, target);
    }
  });

  DG.addEventListener('click', function (ev) {
    if (ev.target === DG) DG.close();
  });

  /* ---- Initial Load ---- */
  Promise.all([loadSections(), loadGradeSubjects()])
    .then(function () { go('dash'); })
    .catch(function (error) {
      toast('Could not load the grade subject catalog: ' + error.message);
      go('dash');
    });

  }).catch(function () {
    sessionStorage.removeItem('att_user');
    window.location.href = 'login.html';
  });

})();
