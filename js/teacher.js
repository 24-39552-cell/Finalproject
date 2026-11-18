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
  } catch (err) { }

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
  /* ---- Interactive Calendar & Date Formatting ---- */
  var SELECTED_DATE = TODAY;
  var calViewYear = parseInt(TODAY.slice(0, 4), 10);
  var calViewMonth = parseInt(TODAY.slice(5, 7), 10) - 1; // 0-based
  var MONTH_NAMES = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'
  ];

  function formatDateLong(dateStr) {
    if (!dateStr) return '';
    var p = dateStr.split('-');
    var d = new Date(parseInt(p[0], 10), parseInt(p[1], 10) - 1, parseInt(p[2], 10));
    return d.toLocaleDateString(undefined, {
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric'
    });
  }

  function formatDateShort(dateStr) {
    if (!dateStr) return '';
    var p = dateStr.split('-');
    var d = new Date(parseInt(p[0], 10), parseInt(p[1], 10) - 1, parseInt(p[2], 10));
    return d.toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric'
    });
  }

  function updateTopDateDisplay(dateStr) {
    var dt0El = $('#dt0');
    if (!dt0El) return;
    var isToday = (dateStr === TODAY);
    var isPast = (dateStr < TODAY);
    var formatted = formatDateLong(dateStr);

    if (isToday) {
      dt0El.innerHTML = formatted;
    } else {
      var badgeText = isPast ? 'Past Date' : 'Future';
      var badgeClass = isPast ? 'is-past' : 'is-future';
      dt0El.innerHTML = formatted + '<span class="top-date-badge ' + badgeClass + '">' + badgeText + '</span>';
    }
  }

  function renderCalendarPopover() {
    var pop = $('#calendar-popover');
    if (!pop) return;

    var firstDay = new Date(calViewYear, calViewMonth, 1).getDay();
    var daysInMonth = new Date(calViewYear, calViewMonth + 1, 0).getDate();
    var prevMonthDays = new Date(calViewYear, calViewMonth, 0).getDate();

    var monthOptions = MONTH_NAMES.map(function (mName, idx) {
      return '<option value="' + idx + '"' + (idx === calViewMonth ? ' selected' : '') + '>' + mName + '</option>';
    }).join('');

    var yearOptions = '';
    for (var y = 2022; y <= 2032; y++) {
      yearOptions += '<option value="' + y + '"' + (y === calViewYear ? ' selected' : '') + '>' + y + '</option>';
    }

    var cellsHtml = '';
    for (var p = firstDay - 1; p >= 0; p--) {
      cellsHtml += '<div class="cal-cell is-other">' + (prevMonthDays - p) + '</div>';
    }

    for (var d = 1; d <= daysInMonth; d++) {
      var mStr = ('0' + (calViewMonth + 1)).slice(-2);
      var dStr = ('0' + d).slice(-2);
      var thisDateStr = calViewYear + '-' + mStr + '-' + dStr;
      var isToday = (thisDateStr === TODAY);
      var isSelected = (thisDateStr === SELECTED_DATE);

      var cls = 'cal-cell';
      if (isToday) cls += ' is-today';
      if (isSelected) cls += ' is-selected';

      cellsHtml += '<div class="' + cls + '" data-cal-date="' + thisDateStr + '" role="button" tabindex="0">' + d + '</div>';
    }

    var totalCells = firstDay + daysInMonth;
    var remainingCells = (7 - (totalCells % 7)) % 7;
    for (var n = 1; n <= remainingCells; n++) {
      cellsHtml += '<div class="cal-cell is-other">' + n + '</div>';
    }

    var viewingStatus = (SELECTED_DATE === TODAY)
      ? 'Viewing: Today'
      : ('Viewing: ' + formatDateShort(SELECTED_DATE));

    pop.innerHTML =
      '<div class="cal-header">' +
      '  <button type="button" class="cal-nav" id="cal-prev" aria-label="Previous month" title="Previous month">&lsaquo;</button>' +
      '  <div class="cal-selectors">' +
      '    <select class="cal-select" id="cal-month-sel" aria-label="Select month">' + monthOptions + '</select>' +
      '    <select class="cal-select" id="cal-year-sel" aria-label="Select year">' + yearOptions + '</select>' +
      '  </div>' +
      '  <button type="button" class="cal-nav" id="cal-next" aria-label="Next month" title="Next month">&rsaquo;</button>' +
      '</div>' +
      '<div class="cal-weekdays"><span>Su</span><span>Mo</span><span>Tu</span><span>We</span><span>Th</span><span>Fr</span><span>Sa</span></div>' +
      '<div class="cal-grid">' + cellsHtml + '</div>' +
      '<div class="cal-footer">' +
      '  <button type="button" class="cal-btn-today" id="cal-today-btn" title="Jump to today">Today</button>' +
      '  <span class="cal-status-text">' + e(viewingStatus) + '</span>' +
      '</div>';

    var prevBtn = $('#cal-prev');
    if (prevBtn) {
      prevBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        calViewMonth--;
        if (calViewMonth < 0) {
          calViewMonth = 11;
          calViewYear--;
        }
        renderCalendarPopover();
      });
    }

    var nextBtn = $('#cal-next');
    if (nextBtn) {
      nextBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        calViewMonth++;
        if (calViewMonth > 11) {
          calViewMonth = 0;
          calViewYear++;
        }
        renderCalendarPopover();
      });
    }

    var monthSel = $('#cal-month-sel');
    if (monthSel) {
      monthSel.addEventListener('change', function (e) {
        e.stopPropagation();
        calViewMonth = parseInt(this.value, 10);
        renderCalendarPopover();
      });
    }

    var yearSel = $('#cal-year-sel');
    if (yearSel) {
      yearSel.addEventListener('change', function (e) {
        e.stopPropagation();
        calViewYear = parseInt(this.value, 10);
        renderCalendarPopover();
      });
    }

    var todayBtn = $('#cal-today-btn');
    if (todayBtn) {
      todayBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        SELECTED_DATE = TODAY;
        var pt = TODAY.split('-');
        calViewYear = parseInt(pt[0], 10);
        calViewMonth = parseInt(pt[1], 10) - 1;
        updateTopDateDisplay(SELECTED_DATE);
        closeCalendarPopover();
        if (V === 'dash') renderDash(SELECTED_DATE);
      });
    }

    Array.prototype.forEach.call(pop.querySelectorAll('[data-cal-date]'), function (cell) {
      cell.addEventListener('click', function (e) {
        e.stopPropagation();
        var chosen = this.getAttribute('data-cal-date');
        if (!chosen) return;
        SELECTED_DATE = chosen;
        updateTopDateDisplay(SELECTED_DATE);
        closeCalendarPopover();
        if (V === 'dash') renderDash(SELECTED_DATE);
      });
    });
  }

  function openCalendarPopover() {
    var trigger = $('#calendar-trigger');
    var pop = $('#calendar-popover');
    if (!trigger || !pop) return;

    var p = (SELECTED_DATE || TODAY).split('-');
    calViewYear = parseInt(p[0], 10);
    calViewMonth = parseInt(p[1], 10) - 1;

    renderCalendarPopover();
    pop.style.display = 'block';
    trigger.classList.add('is-open');
    trigger.setAttribute('aria-expanded', 'true');
  }

  function closeCalendarPopover() {
    var trigger = $('#calendar-trigger');
    var pop = $('#calendar-popover');
    if (!trigger || !pop) return;
    pop.style.display = 'none';
    trigger.classList.remove('is-open');
    trigger.setAttribute('aria-expanded', 'false');
  }

  function toggleCalendarPopover() {
    var pop = $('#calendar-popover');
    if (!pop) return;
    if (pop.style.display === 'none' || !pop.style.display) {
      openCalendarPopover();
    } else {
      closeCalendarPopover();
    }
  }

  // Attach trigger listener
  var calTrigger = $('#calendar-trigger');
  if (calTrigger) {
    calTrigger.addEventListener('click', function (ev) {
      ev.stopPropagation();
      toggleCalendarPopover();
    });
  }

  // Click outside to dismiss calendar popover
  document.addEventListener('click', function (ev) {
    var pop = $('#calendar-popover');
    var trigger = $('#calendar-trigger');
    if (!pop || !trigger) return;
    if (pop.style.display !== 'none' && !pop.contains(ev.target) && !trigger.contains(ev.target)) {
      closeCalendarPopover();
    }
  });

  document.addEventListener('keydown', function (ev) {
    if (ev.key === 'Escape') closeCalendarPopover();
  });

  // Initialize display with today's date
  updateTopDateDisplay(SELECTED_DATE);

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
  var CURRENT_DASH_DATE = null;

  function renderDash(targetDate, isSilent) {
    targetDate = targetDate || SELECTED_DATE || TODAY;
    var viewEl = $('#view');
    var requestId = ++DASH_REQUEST;

    var existingGrid = $('#dash-stats-grid');
    var isSameDateRendered = existingGrid && existingGrid.getAttribute('data-date') === targetDate;

    if (!isSilent && !isSameDateRendered) {
      viewEl.innerHTML = '<div class="card"><p class="mut">Loading class attendance statistics…</p></div>';
    }

    apiJSON('dashboard.php?date=' + encodeURIComponent(targetDate)).then(function (d) {
      if (V !== 'dash' || requestId !== DASH_REQUEST) return;
      CURRENT_DASH_DATE = targetDate;

      var act = d.total_students || 0;
      var pres = d.present_today || 0;
      var late = d.late_today || 0;
      var abs = d.absent_today || 0;
      var exc = d.excused_today || 0;
      var pend = d.not_scanned_today || 0;

      var isToday = (targetDate === TODAY);
      var isHistorical = (targetDate < TODAY);
      var isFuture = (targetDate > TODAY);

      var dateLong = formatDateLong(targetDate);
      var dateShort = formatDateShort(targetDate);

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
            e(s || (isFuture ? 'Scheduled' : 'Not yet scanned')) + '</span></div>'
          );
        }).join('')
        : '<p class="mut" style="padding:.5rem 0">No students found in your assigned class.</p>';

      var keyLegend = [
        ['Present', 'ok'],
        ['Late', 'warn'],
        ['Absent', 'bad'],
        ['Excused', 'info'],
        [isFuture ? 'Scheduled' : 'Not yet scanned', 'line']
      ].map(function (k) {
        return '<span style="--c:var(--' + k[1] + ')">' + k[0] + '</span>';
      }).join('');

      // 7-day attendance rate chart based on database records
      var chart = d.attendance_chart || [];
      var barItems = chart.map(function (day, i) {
        var pc = typeof day.rate === 'number'
          ? day.rate
          : (day.total > 0 ? Math.round(((day.present || 0) + (day.late || 0)) / day.total * 100) : 0);
        pc = Math.max(0, Math.min(100, pc));
        var h = Math.round(pc * 1.08);
        var cx = 75 + i * 50;
        var isSelectedDay = (day.date === targetDate);
        var dayLabel = day.label || day.date.slice(5);

        var rectSvg = '';
        if (pc === 0) {
          rectSvg = '<rect class="chart-bar-zero" x="' + (cx - 12) + '" y="139" width="24" height="3" rx="1.5" fill="#0a5c36" stroke="#0a5c36"/>';
        } else {
          rectSvg = '<rect class="chart-bar" x="' + (cx - 12) + '" y="' + (142 - h) + '" width="24" height="' + h + '" rx="4" fill="#0a5c36" stroke="#0a5c36"/>';
        }

        var textY = pc === 0 ? 133 : Math.max(26, 136 - h);
        var dateClass = 'chart-axis chart-date' + (isSelectedDay ? ' is-today' : '');

        return (
          rectSvg +
          '<text class="chart-value" x="' + cx + '" y="' + textY + '" text-anchor="middle" font-weight="700" fill="#0a5c36">' + pc + '%</text>' +
          '<text class="' + dateClass + '" x="' + cx + '" y="' + 162 + '" text-anchor="middle">' + e(dayLabel) + '</text>'
        );
      }).join('');

      var footnoteText = isToday
        ? 'Actual attendance records across 7 school days ending today.'
        : ('Actual attendance records across 7 school days ending ' + dateShort + '.');

      // Live attendance list
      var rec = d.recent_attendance || [];
      var rc = '';
      if (rec.length) {
        rc = rec.slice(0, 6).map(function (a) {
          return (
            '<div class="li"><span>' + e(a.student_name) + '<br><span class="mut">' +
            (a.time_in ? a.time_in.slice(0, 5) : '—') + ' · ' + e(a.method) + ' · ' +
            e(a.device_code || 'IoT Sensor') + (a.subject_name ? ' · ' + e(a.subject_name) : '') +
            '</span></span>' + bd(a.status) + '</div>'
          );
        }).join('');
      } else {
        if (isToday) rc = '<p class="mut">No scans recorded yet today.</p>';
        else if (isHistorical) rc = '<p class="mut">No attendance scans recorded on ' + e(dateShort) + '.</p>';
        else rc = '<p class="mut">Future date — no attendance has been recorded yet.</p>';
      }

      var scanHeaderTitle = isToday ? 'Live IoT attendance scans' : ('Attendance scans · ' + dateShort);
      var scanBadge = isToday
        ? '<span class="live-label"><i></i> Live</span>'
        : (isHistorical
            ? '<span class="badge" style="background:#f1f5f9;color:#475569;font-size:0.7rem;padding:0.2rem 0.55rem;border-radius:999px;font-weight:600">Archived</span>'
            : '<span class="badge" style="background:#ede9fe;color:#6d28d9;font-size:0.7rem;padding:0.2rem 0.55rem;border-radius:999px;font-weight:600">Upcoming</span>');
      var scanNote = isToday
        ? 'Real-time feed connected to ESP32 cameras and fingerprint sensors.'
        : (isHistorical ? ('Verified attendance records for ' + dateLong + '.') : 'Upcoming school day.');

      // Biometric progress
      var fa = d.face_registered || 0;
      var fp = d.fp_registered || 0;
      var assignments = d.assignments || [];
      if (assignments.length) {
        AUTH.assignments = assignments;
        try { sessionStorage.setItem('att_user', JSON.stringify(AUTH)); } catch (e) { }
      }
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
            '</span></span><span class="mut">' + (isFuture ? 'Scheduled' : 'Pending Scan') + '</span></div>';
        }).join('')
        : ('<p class="mut">' + (isFuture ? 'No scans scheduled yet.' : 'All assigned subject sessions have attendance recorded.') + '</p>');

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

      var eyebrow = isToday ? 'CLASS OVERVIEW' : (isHistorical ? 'HISTORICAL CLASS ATTENDANCE' : 'UPCOMING CLASS SCHEDULE');
      var greeting = isToday
        ? ('Good to see you, ' + e(AUTH.full_name || 'Teacher'))
        : ('Attendance for ' + dateLong);
      var subtitle = isToday
        ? 'Here’s what’s happening across your assigned subjects today.'
        : (isHistorical
            ? ('Showing verified attendance records and statistics for ' + dateLong + '.')
            : ('Upcoming date — No attendance has been recorded yet for ' + dateLong + '.'));

      var stat2Label = isToday ? 'Present today' : 'Present';
      var stat2Sub = isToday ? 'Attendance recorded today' : ('Recorded Present on ' + dateShort);

      var stat3Label = isToday ? 'Late today' : 'Late';
      var stat3Sub = isToday ? 'Arrived after the cutoff' : ('Arrived after cutoff on ' + dateShort);

      var stat4Label = 'Absent / Excused';
      var stat4Sub = isToday ? 'Combined total for today' : ('Combined on ' + dateShort);

      var stat5Label = isToday ? 'Not yet scanned' : (isHistorical ? 'Unrecorded' : 'Scheduled students');
      var stat5Sub = isToday ? 'Awaiting today’s check-in' : (isHistorical ? 'Did not check in on date' : 'Awaiting future date');

      var statsHtml =
        stat('Students', act, 'ok', 'Across your assigned subjects') +
        stat(stat2Label, pres, 'ok', stat2Sub) +
        stat(stat3Label, late, 'warn', stat3Sub) +
        stat(stat4Label, abs + exc, 'bad', stat4Sub) +
        stat(stat5Label, pend, 'info', stat5Sub);

      var chartCardHtml =
        '<div class="panel-heading" style="margin-bottom:0.25rem"><h2>Attendance rate</h2><span class="panel-subtitle">Ending ' + dateShort + '</span></div>' +
        '<div style="font-size:0.75rem;color:var(--muted);margin-bottom:0.75rem">Daily attendance rates from database records (%)</div>' +
        '<div class="chart-area"><svg viewBox="0 0 420 178" width="100%" role="img" aria-label="Attendance rate by day">' +
        '<path class="chart-grid" d="M42 34H410M42 61H410M42 88H410M42 115H410M42 142H410"/>' +
        '<text class="chart-axis" x="4" y="38">100%</text><text class="chart-axis" x="11" y="65">75%</text>' +
        '<text class="chart-axis" x="11" y="92">50%</text><text class="chart-axis" x="11" y="119">25%</text><text class="chart-axis" x="18" y="146">0%</text>' +
        barItems +
        '</svg></div>' +
        '<p class="chart-footnote" style="margin-top:0.6rem;margin-bottom:0;font-size:0.72rem;color:var(--muted);">' + footnoteText + '</p>';

      var scansCardHtml =
        '<div class="panel-heading"><h2>' + scanHeaderTitle + '</h2>' + scanBadge + '</div>' + rc +
        '<p class="scan-note">' + scanNote + '</p>';

      var bioCardHtml =
        '<div class="panel-heading"><h2>Biometric registration status</h2><span class="panel-icon" aria-hidden="true">FP</span></div>' +
        pr('Facial Recognition', fa) +
        pr('Fingerprint', fp);

      var unscannedCardHtml =
        '<div class="panel-heading"><h2>' + (isToday ? 'Not yet scanned today' : (isHistorical ? 'Unrecorded students' : 'Scheduled students')) + '</h2><button class="panel-link" data-v="stu">View students</button></div>' + pl +
        (unscanned.length > 6 ? '<p class="mut">and ' + (unscanned.length - 6) + ' more pending</p>' : '');

      var currentGridEl = $('#dash-stats-grid');
      var chartCardEl = $('#dash-chart-card');
      var scansCardEl = $('#dash-scans-card');
      var bioCardEl = $('#dash-bio-card');
      var unscannedCardEl = $('#dash-unscanned-card');
      var rollCardEl = $('#dash-roll-card');

      // Seamless in-place update if dashboard is already rendered for this date
      if (currentGridEl && chartCardEl && scansCardEl && bioCardEl && currentGridEl.getAttribute('data-date') === targetDate) {
        currentGridEl.innerHTML = statsHtml;
        chartCardEl.innerHTML = chartCardHtml;
        scansCardEl.innerHTML = scansCardHtml;
        bioCardEl.innerHTML = bioCardHtml;
        if (unscannedCardEl) unscannedCardEl.innerHTML = unscannedCardHtml;

        if (rollCardEl) {
          var wasRollOpen = rollCardEl.hasAttribute('open');
          rollCardEl.innerHTML = '<summary>' + (isToday ? "Today's roll call by assigned subject" : ("Roll call by assigned subject for " + dateLong)) + '</summary><div class="roll">' + tiles + '</div><p class="key">' + keyLegend + '</p>';
          if (wasRollOpen) rollCardEl.setAttribute('open', '');
        }
      } else {
        viewEl.innerHTML =
          '<div class="dash-intro"><div><span class="dash-eyebrow">' + eyebrow + '</span>' +
          '<h2>' + greeting + '</h2>' +
          '<p>' + subtitle + '</p></div>' +
          (!isToday ? '<button type="button" class="btn btn-secondary" id="dash-reset-today" style="margin-left:auto;align-self:flex-start;display:inline-flex;align-items:center;gap:0.35rem;font-size:0.8rem;padding:0.4rem 0.8rem;">Return to Today</button>' : '') +
          '</div>' +
          '<div class="grid dash-stats" id="dash-stats-grid" data-date="' + targetDate + '">' +
          statsHtml +
          '</div>' +
          '<div class="g2 dash-panels">' +
          '<div class="card" id="dash-chart-card">' + chartCardHtml + '</div>' +
          '<div class="card" id="dash-scans-card">' + scansCardHtml + '</div>' +
          '</div>' +
          '<div class="g2 dash-lower">' +
          '<div class="card" id="dash-schedules-card"><div class="panel-heading"><h2>Subject schedules</h2></div>' +
          schedulesHtml + '<p class="mut">Schedule changes are managed by the Administrator.</p></div>' +
          '<div class="card" id="dash-bio-card">' + bioCardHtml + '</div>' +
          '<div class="card" id="dash-unscanned-card">' + unscannedCardHtml + '</div>' +
          '</div>' +
          '<details class="card dash-roll" id="dash-roll-card"><summary>' + (isToday ? "Today's roll call by assigned subject" : ("Roll call by assigned subject for " + dateLong)) + '</summary>' +
          '<div class="roll">' + tiles + '</div>' +
          '<p class="key">' + keyLegend + '</p></details>';

        var resetBtn = $('#dash-reset-today');
        if (resetBtn) {
          resetBtn.addEventListener('click', function () {
            SELECTED_DATE = TODAY;
            updateTopDateDisplay(SELECTED_DATE);
            renderDash(SELECTED_DATE);
          });
        }
      }
    }).catch(function (err) {
      if (V !== 'dash' || requestId !== DASH_REQUEST) return;
      if (!isSilent) {
        viewEl.innerHTML = '<div class="card error show"><p>Failed to load dashboard: ' + e(err.message) + '</p></div>';
      } else {
        console.warn('Teacher dashboard background sync:', err.message);
      }
    });
  }

  /* 2. My Students View (FR-06, FR-08, FR-09, FR-40) */
  function renderStu() {
    var viewEl = $('#view');
    viewEl.innerHTML =
      '<div class="bar">' +
      inp('q', 'Search student ID or name', 'search', F.q) +
      sel('st', 'All statuses', ['Active', 'Inactive'], F.st) +
      sel('gen', 'All genders', ['Male', 'Female'], F.gen) +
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
    if (F.gen) params.push('gender=' + encodeURIComponent(F.gen));

    apiJSON('students.php?' + params.join('&')).then(function (rows) {
      MY_STUDENTS = rows || [];
      if (F.gen) {
        MY_STUDENTS = MY_STUDENTS.filter(function (x) {
          return String(x.gender || '').toLowerCase() === String(F.gen).toLowerCase();
        });
      }
      tbEl.innerHTML =
        '<p class="mut">' + MY_STUDENTS.length + ' student(s) across your assigned sections. Only assigned students are accessible.</p>' +
        tbl(
          ['Student ID', 'Name', 'Gender', 'Section', 'Status', 'Face Biometrics', 'Fingerprint', 'Actions'],
          MY_STUDENTS.map(function (x) {
            return [
              e(x.student_id),
              e(x.full_name),
              e(x.gender || '—'),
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
      '<button class="btn" data-a="dl_excel">Export to Excel</button>' +
      '</div>' +
      '<div class="card" id="tb"><p class="mut">Loading attendance records…</p></div>';

    fetchAttendanceTable();
  }

  var LAST_ATT_JSON = '';
  function fetchAttendanceTable(isSilent) {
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
      var rowsHash = JSON.stringify(rows);
      if (isSilent && rowsHash === LAST_ATT_JSON) {
        return; // Data has not changed, keep DOM intact
      }
      LAST_ATT_JSON = rowsHash;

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

        var gradeLevel = selectedAssignment.grade_level || '';
        if (!gradeLevel && MY_STUDENTS && MY_STUDENTS.length) {
          var matchingStu = MY_STUDENTS.filter(function (s) {
            return String(s.section_id) === String(selectedAssignment.section_id);
          })[0];
          if (matchingStu && matchingStu.grade_level) {
            gradeLevel = matchingStu.grade_level;
          }
        }
        var gradeDisplay = gradeLevel ? (String(gradeLevel).toLowerCase().indexOf('grade') >= 0 ? gradeLevel : 'Grade ' + gradeLevel) : '';
        var teacherName = AUTH.full_name || 'Teacher';

        scheduleBanner =
          '<div class="card" style="margin-bottom:1.25rem;padding:1.1rem 1.25rem;border-left:4px solid var(--ok);background:var(--sheet);">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:.75rem;margin-bottom:.75rem;">' +
          '<div>' +
          '<span style="font-size:11px;font-weight:700;letter-spacing:.05em;color:var(--ok);text-transform:uppercase;display:block;">Active Class Attendance Session</span>' +
          '<h2 style="margin:.2rem 0 0;font-size:1.25rem;color:var(--ink);">' +
          e(selectedAssignment.subject_name || 'Subject') + ' — ' + e(selectedAssignment.section_name || 'Section') +
          (gradeDisplay ? ' <span class="mut" style="font-size:.95rem;font-weight:normal;">(' + e(gradeDisplay) + ')</span>' : '') +
          '</h2>' +
          '</div>' +
          '<div style="display:flex;gap:.5rem;align-items:center;flex-wrap:wrap;">' +
          '<span class="b" style="--c:var(--ok)">Teacher: ' + e(teacherName) + '</span>' +
          (gradeDisplay ? '<span class="b" style="--c:var(--info)">' + e(gradeDisplay) + '</span>' : '') +
          '</div>' +
          '</div>' +
          '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:.75rem;padding-top:.75rem;border-top:1px solid var(--line);font-size:13px;">' +
          '<div><span class="mut" style="font-size:11px;display:block">Scheduled Day(s)</span><b>' + e(dayText) + '</b></div>' +
          '<div><span class="mut" style="font-size:11px;display:block">Class Start Time</span><b>' + e(startText) + '</b></div>' +
          '<div><span class="mut" style="font-size:11px;display:block">Late Cutoff</span><b style="color:var(--warn)">' + e(lateText) + '</b></div>' +
          '<div><span class="mut" style="font-size:11px;display:block">Class End Time</span><b>' + e(endText) + '</b></div>' +
          '</div>' +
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
      if (!isSilent) {
        tbEl.innerHTML = '<p class="error show">Failed to load attendance records: ' + e(err.message) + '</p>';
      } else {
        console.warn('Teacher attendance live sync:', err.message);
      }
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
          '</p>' +
          '</div>' +
          '<div style="margin-top:1.25rem;margin-bottom:1.5rem;display:flex;justify-content:flex-start;">' +
          '<button class="btn start-att-btn" data-a="startKiosk" data-id="' + assignment.id + '">' +
          '<svg class="start-att-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
          '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 11h18"/><path d="M9 16l2 2 4-4"/>' +
          '</svg>' +
          'Start Attendance' +
          '</button>' +
          '</div>';
      }).join('');
  }

  /* ---- Dedicated Attendance Kiosk Interface ---- */
  var KIOSK_TIMER = null;
  var CURRENT_KIOSK_ASSIGNMENT = null;

  var KIOSK_FEEDBACK_STATES = {
    standby: {
      type: 'state-standby',
      title: 'Ready for Attendance Verification',
      desc: 'System is ready. Please position face or place finger on sensor.',
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/></svg>'
    },
    face_success: {
      type: 'state-face_success',
      title: 'Face Recognition Successful!',
      desc: 'Student biometric identity verified. Please scan your fingerprint to complete check-in.',
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>'
    },
    fingerprint_prompt: {
      type: 'state-fp_prompt',
      title: 'Please scan your fingerprint.',
      desc: 'Place your registered finger firmly on the optical scanner pad.',
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 11v2M8 11a4 4 0 0 1 8 0v3a8 8 0 0 1-1 4M6 13v1a10 10 0 0 0 1 4M18 13v1a12 12 0 0 1-2 6M4 11a8 8 0 0 1 16 0"/></svg>'
    },
    att_success: {
      type: 'state-att_success',
      title: 'Attendance Recorded Successfully!',
      desc: 'Status: Present. Thank you, your attendance has been logged for this class session.',
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><path d="m9 11 3 3L22 4"/><path d="M12 2a10 10 0 0 0-7.07 17.07"/></svg>'
    },
    face_fail: {
      type: 'state-face_fail',
      title: 'Face Not Recognized. Please Try Again.',
      desc: 'Unable to match facial biometrics. Please face the camera directly in good lighting.',
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/></svg>'
    }
  };

  function formatKioskTime() {
    var d = new Date();
    var hours = d.getHours();
    var minutes = d.getMinutes();
    var seconds = d.getSeconds();
    var ampm = hours >= 12 ? 'PM' : 'AM';
    hours = hours % 12;
    hours = hours ? hours : 12;
    var strMinutes = minutes < 10 ? '0' + minutes : minutes;
    var strSeconds = seconds < 10 ? '0' + seconds : seconds;
    return hours + ':' + strMinutes + ':' + strSeconds + ' ' + ampm;
  }

  function formatKioskDate() {
    var d = new Date();
    var days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    var months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    return days[d.getDay()] + ', ' + months[d.getMonth()] + ' ' + d.getDate() + ', ' + d.getFullYear();
  }

  function updateKioskClock() {
    var clockEl = $('#kiosk-digital-clock');
    if (clockEl) {
      clockEl.textContent = formatKioskTime();
    }
    var dateEl = $('#kiosk-date-label');
    if (dateEl) {
      dateEl.textContent = formatKioskDate();
    }
  }

  function setKioskFeedback(stateKey) {
    var state = KIOSK_FEEDBACK_STATES[stateKey] || KIOSK_FEEDBACK_STATES.standby;
    var card = $('#kiosk-feedback-card');
    if (!card) return;

    card.className = 'kiosk-feedback-card ' + state.type;
    var iconBox = card.querySelector('.kiosk-feedback-icon-box');
    if (iconBox) iconBox.innerHTML = state.icon;
    var titleEl = card.querySelector('#kiosk-fb-title');
    if (titleEl) titleEl.textContent = state.title;
    var descEl = card.querySelector('#kiosk-fb-desc');
    if (descEl) descEl.textContent = state.desc;

    var pills = $$('.kiosk-state-pill');
    pills.forEach(function (pill) {
      if (pill.dataset.state === stateKey) {
        pill.classList.add('active');
      } else {
        pill.classList.remove('active');
      }
    });
  }

  function openAttendanceKiosk(assignmentId) {
    var assignment = (AUTH.assignments || []).concat(SCHEDULES || []).filter(function (a) {
      return String(a.id) === String(assignmentId) || String(a.assignment_id) === String(assignmentId);
    })[0];

    if (!assignment && SCHEDULES.length) {
      assignment = SCHEDULES[0];
    }

    if (!assignment) {
      toast('Could not find schedule details.');
      return;
    }

    CURRENT_KIOSK_ASSIGNMENT = assignment;

    var daysVal = assignment.day || assignment.days || 'Monday - Friday';
    var startVal = assignment.start_time ? String(assignment.start_time).slice(0, 5) : 'Not set';
    var lateVal = assignment.late_after ? String(assignment.late_after).slice(0, 5) : 'Not set';
    var endVal = assignment.end_time ? String(assignment.end_time).slice(0, 5) : 'Not set';

    var gradeLevel = assignment.grade_level || '';
    if (!gradeLevel && MY_STUDENTS && MY_STUDENTS.length) {
      var matchStu = MY_STUDENTS.filter(function (s) {
        return String(s.section_id) === String(assignment.section_id);
      })[0];
      if (matchStu && matchStu.grade_level) gradeLevel = matchStu.grade_level;
    }
    var gradeDisplay = gradeLevel ? (String(gradeLevel).toLowerCase().indexOf('grade') >= 0 ? gradeLevel : 'Grade ' + gradeLevel) : 'Grade 10';
    var teacherName = AUTH.full_name || 'Angela Bunda';
    var sectionName = assignment.section_name || 'Rizal';
    var subjectName = assignment.subject_name || 'AP';

    var kioskOverlay = $('#kiosk-overlay');
    if (!kioskOverlay) return;

    kioskOverlay.innerHTML =
      '<header class="kiosk-header">' +
        '<div class="kiosk-brand">' +
          '<img class="kiosk-school-logo" src="images/school-logo.png" alt="Bulacnin Integrated National High School Logo">' +
          '<div class="kiosk-school-text">' +
            '<h1>Bulacnin Integrated National High School</h1>' +
            '<p>Attendance Portal</p>' +
          '</div>' +
        '</div>' +
        '<div class="kiosk-header-right">' +
          '<div class="kiosk-datetime">' +
            '<span class="kiosk-date-label" id="kiosk-date-label">' + formatKioskDate() + '</span>' +
            '<span class="kiosk-digital-clock" id="kiosk-digital-clock">' + formatKioskTime() + '</span>' +
          '</div>' +
          '<div class="kiosk-header-actions">' +
            '<button type="button" class="kiosk-btn-fs" id="kiosk-toggle-fs" title="Toggle Fullscreen" aria-label="Toggle Fullscreen">' +
              '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3"/></svg>' +
            '</button>' +
            '<button type="button" class="kiosk-btn-back" id="kiosk-btn-back">' +
              '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 12H5M12 19l-7-7 7-7"/></svg>' +
              'Back to Class Schedule' +
            '</button>' +
            '<button type="button" class="kiosk-btn-end" id="kiosk-btn-end">' +
              '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18.36 6.64a9 9 0 1 1-12.73 0"/><line x1="12" y1="2" x2="12" y2="12"/></svg>' +
              'End Attendance' +
            '</button>' +
          '</div>' +
        '</div>' +
      '</header>' +

      '<main class="kiosk-body">' +
        '<!-- Prominent Green ATTENDANCE SERVICE Banner -->' +
        '<div class="kiosk-service-banner">' +
          '<div class="kiosk-service-left">' +
            '<div class="kiosk-service-icon-wrap">' +
              '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 11v2M8 11a4 4 0 0 1 8 0v3a8 8 0 0 1-1 4M6 13v1a10 10 0 0 0 1 4M18 13v1a12 12 0 0 1-2 6M4 11a8 8 0 0 1 16 0"/></svg>' +
            '</div>' +
            '<div class="kiosk-service-titles">' +
              '<h2>ATTENDANCE SERVICE</h2>' +
              '<p>Class Check-in Terminal · ' + e(subjectName) + ' (' + e(sectionName) + ')</p>' +
            '</div>' +
          '</div>' +
          '<div class="kiosk-live-badge">' +
            '<span class="kiosk-live-dot"></span>' +
            'Live Verification Active' +
          '</div>' +
        '</div>' +

        '<!-- Welcome Instructions -->' +
        '<div class="kiosk-welcome-card">' +
          '<h3>Welcome to the Attendance Portal!</h3>' +
          '<p>Please proceed with your attendance verification.</p>' +
        '</div>' +

        '<!-- Biometric Dual Verification Visual Placeholders -->' +
        '<div class="kiosk-bio-grid">' +
          '<!-- 1. Facial Recognition Placeholder -->' +
          '<div class="kiosk-card">' +
            '<div class="kiosk-card-header">' +
              '<h4>' +
                '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="12" cy="10" r="3"/><path d="M7 18a5 5 0 0 1 10 0"/></svg>' +
                'Facial Recognition' +
              '</h4>' +
              '<span class="kiosk-status-pill">Camera Ready</span>' +
            '</div>' +
            '<div class="kiosk-camera-viewport">' +
              '<div class="kiosk-reticle">' +
                '<span class="kiosk-corner kiosk-corner-tl"></span>' +
                '<span class="kiosk-corner kiosk-corner-tr"></span>' +
                '<span class="kiosk-corner kiosk-corner-bl"></span>' +
                '<span class="kiosk-corner kiosk-corner-br"></span>' +
                '<svg class="kiosk-face-avatar" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="12" cy="8" r="4"/><path d="M5 20c0-4 3.5-7 7-7s7 3 7 7"/></svg>' +
                '<div class="kiosk-scanline"></div>' +
              '</div>' +
            '</div>' +
            '<p class="kiosk-instruction-note">' +
              '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>' +
              'Position your face directly in front of the camera.' +
            '</p>' +
          '</div>' +

          '<!-- 2. Fingerprint Verification Placeholder -->' +
          '<div class="kiosk-card">' +
            '<div class="kiosk-card-header">' +
              '<h4>' +
                '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 11v2M8 11a4 4 0 0 1 8 0v3a8 8 0 0 1-1 4M6 13v1a10 10 0 0 0 1 4M18 13v1a12 12 0 0 1-2 6M4 11a8 8 0 0 1 16 0"/></svg>' +
                'Fingerprint Verification' +
              '</h4>' +
              '<span class="kiosk-status-pill">Sensor Active</span>' +
            '</div>' +
            '<div class="kiosk-fp-viewport">' +
              '<div class="kiosk-fp-pad">' +
                '<div class="kiosk-fp-pulse-ring"></div>' +
                '<svg class="kiosk-fp-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">' +
                  '<path d="M12 10a2 2 0 0 0-2 2c0 1.02-.1 2.51-.26 4"/>' +
                  '<path d="M14 13.12c0 2.38 0 6.38-1 8.88"/>' +
                  '<path d="M17.29 21.02c.12-.6.43-2.3.5-3.02"/>' +
                  '<path d="M2 12a10 10 0 0 1 18-6"/>' +
                  '<path d="M2 16h.01"/>' +
                  '<path d="M21.8 16c.2-2 .131-5.354 0-6"/>' +
                  '<path d="M5 19.5C5.5 18 6 15 6 12a6 6 0 0 1 .34-2"/>' +
                  '<path d="M8.65 22c.21-.66.45-1.32.57-2"/>' +
                  '<path d="M9 6.8a6 6 0 0 1 9 5.2v2"/>' +
                '</svg>' +
              '</div>' +
            '</div>' +
            '<p class="kiosk-instruction-note">' +
              '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>' +
              'Press your registered finger firmly onto the scanner glass.' +
            '</p>' +
          '</div>' +
        '</div>' +

        '<!-- Attendance Feedback Messages Section -->' +
        '<div class="kiosk-feedback-card state-standby" id="kiosk-feedback-card">' +
          '<div class="kiosk-feedback-left">' +
            '<div class="kiosk-feedback-icon-box">' +
              '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/></svg>' +
            '</div>' +
            '<div class="kiosk-feedback-text">' +
              '<h5 id="kiosk-fb-title">Ready for Attendance Verification</h5>' +
              '<p id="kiosk-fb-desc">System is ready. Please position face or place finger on sensor.</p>' +
            '</div>' +
          '</div>' +
          '<div class="kiosk-feedback-pills">' +
            '<span style="font-size:11px;font-weight:700;color:#94a3b8;margin-right:4px;">FEEDBACK PREVIEW:</span>' +
            '<button type="button" class="kiosk-state-pill active" data-state="standby">Standby</button>' +
            '<button type="button" class="kiosk-state-pill" data-state="face_success">Face Success</button>' +
            '<button type="button" class="kiosk-state-pill" data-state="fingerprint_prompt">Scan Fingerprint</button>' +
            '<button type="button" class="kiosk-state-pill" data-state="att_success">Attendance Recorded</button>' +
            '<button type="button" class="kiosk-state-pill" data-state="face_fail">Face Not Recognized</button>' +
          '</div>' +
        '</div>' +

        '<!-- Class Information Integration Card -->' +
        '<div class="kiosk-class-card">' +
          '<div class="kiosk-class-heading">' +
            '<h6>Active Class Attendance Details</h6>' +
            '<span class="kiosk-status-pill">' + e(daysVal) + '</span>' +
          '</div>' +
          '<div class="kiosk-class-grid">' +
            '<div class="kiosk-class-item">' +
              '<span>Teacher Name</span>' +
              '<strong>' + e(teacherName) + '</strong>' +
            '</div>' +
            '<div class="kiosk-class-item">' +
              '<span>Subject</span>' +
              '<strong>' + e(subjectName) + '</strong>' +
            '</div>' +
            '<div class="kiosk-class-item">' +
              '<span>Grade & Section</span>' +
              '<strong>' + e(gradeDisplay) + ' — ' + e(sectionName) + '</strong>' +
            '</div>' +
            '<div class="kiosk-class-item">' +
              '<span>Class Start Time</span>' +
              '<strong>' + e(startVal) + '</strong>' +
            '</div>' +
            '<div class="kiosk-class-item">' +
              '<span>Late Cutoff</span>' +
              '<strong style="color:var(--warn)">' + e(lateVal) + '</strong>' +
            '</div>' +
            '<div class="kiosk-class-item">' +
              '<span>Class End Time</span>' +
              '<strong>' + e(endVal) + '</strong>' +
            '</div>' +
          '</div>' +
        '</div>' +
      '</main>';

    kioskOverlay.style.display = 'flex';
    document.body.style.overflow = 'hidden';

    // Start clock timer
    if (KIOSK_TIMER) clearInterval(KIOSK_TIMER);
    KIOSK_TIMER = setInterval(updateKioskClock, 1000);

    // Event listeners
    var btnBack = $('#kiosk-btn-back');
    if (btnBack) {
      btnBack.onclick = function () {
        closeAttendanceKiosk();
      };
    }

    var btnEnd = $('#kiosk-btn-end');
    var confirmDlg = $('#kiosk-confirm-dlg');
    var btnCancelEnd = $('#kiosk-cancel-end');
    var btnConfirmEnd = $('#kiosk-confirm-end');

    if (btnEnd && confirmDlg) {
      btnEnd.onclick = function () {
        confirmDlg.showModal();
      };
    }

    if (btnCancelEnd && confirmDlg) {
      btnCancelEnd.onclick = function () {
        confirmDlg.close();
      };
    }

    if (btnConfirmEnd && confirmDlg) {
      btnConfirmEnd.onclick = function () {
        confirmDlg.close();
        closeAttendanceKiosk();
        toast('Attendance session ended for ' + subjectName + ' — ' + sectionName + '.');
      };
    }

    var btnFs = $('#kiosk-toggle-fs');
    if (btnFs) {
      btnFs.onclick = function () {
        if (!document.fullscreenElement) {
          if (document.documentElement.requestFullscreen) {
            document.documentElement.requestFullscreen().catch(function () {});
          }
        } else {
          if (document.exitFullscreen) {
            document.exitFullscreen().catch(function () {});
          }
        }
      };
    }

    // Feedback pill previews
    var pills = $$('.kiosk-state-pill');
    pills.forEach(function (pill) {
      pill.onclick = function () {
        setKioskFeedback(pill.dataset.state);
      };
    });
  }

  function closeAttendanceKiosk() {
    var kioskOverlay = $('#kiosk-overlay');
    if (kioskOverlay) {
      kioskOverlay.style.display = 'none';
      kioskOverlay.innerHTML = '';
    }
    document.body.style.overflow = '';
    if (KIOSK_TIMER) {
      clearInterval(KIOSK_TIMER);
      KIOSK_TIMER = null;
    }
    if (document.fullscreenElement && document.exitFullscreen) {
      document.exitFullscreen().catch(function () {});
    }
    CURRENT_KIOSK_ASSIGNMENT = null;
    go('schedule');
  }

  function loadScheduleSettings() {
    apiJSON('schedule.php')
      .then(function (rows) {
        SCHEDULES = rows || [];
        if (SCHEDULES.length) {
          AUTH.assignments = SCHEDULES;
          try { sessionStorage.setItem('att_user', JSON.stringify(AUTH)); } catch (e) { }
        }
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
      '<button class="btn" data-a="dl_excel">Export to Excel</button>' +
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
        renderDash(SELECTED_DATE, true);
      } else if (V === 'att') {
        fetchAttendanceTable(true);
      }
    }, 5000);
  }

  function stopLivePoll() {
    if (LIVE_TIMER) {
      clearInterval(LIVE_TIMER);
      LIVE_TIMER = null;
    }
  }

  function go(viewName, query, extraFilters) {
    V = viewName;
    F = Object.assign({
      q: query || '',
      d: (viewName === 'att' || viewName === 'rep') ? TODAY : '',
      st: '',
      m: '',
      t: 'Daily',
      s: '',
      a: ''
    }, extraFilters || {});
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
      var res = VIEW_RENDERERS[V](V === 'dash' ? SELECTED_DATE : undefined);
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
            '<select id="' + id + '" name="' + f.k + '"' + (f.req ? ' required' : '') + '>' +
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
        }).catch(function () { });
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
    startKiosk: function (assignmentId) {
      openAttendanceKiosk(assignmentId);
    },

    startAtt: function (assignmentId) {
      openAttendanceKiosk(assignmentId);
    },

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
          {
            k: 'gender',
            l: 'Gender',
            o: [
              { id: '', name: '— Select Gender —' },
              { id: 'Male', name: 'Male' },
              { id: 'Female', name: 'Female' }
            ],
            req: true
          },
          { k: 'school_year', l: 'School Year', v: '2026-2027' },
          { k: 'section_id', l: 'Section', o: sectionOptions, v: AUTH.section_id || (sectionOptions[0] && sectionOptions[0].id), req: true }
        ],
        function (formData) {
          if (!formData.gender) {
            return Promise.reject(new Error('Please select a gender.'));
          }
          return apiPost('students.php', {
            student_id: formData.student_id,
            full_name: formData.full_name,
            gender: formData.gender,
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
            {
              k: 'gender',
              l: 'Gender',
              o: [
                { id: '', name: '— Select Gender —' },
                { id: 'Male', name: 'Male' },
                { id: 'Female', name: 'Female' }
              ],
              v: stu.gender || '',
              req: true
            },
            { k: 'school_year', l: 'School Year', v: stu.school_year || '2026-2027' }
          ],
          function (formData) {
            if (!formData.gender) {
              return Promise.reject(new Error('Please select a gender.'));
            }
            return apiPut('students.php?id=' + studentId, {
              student_id: formData.student_id,
              full_name: formData.full_name,
              gender: formData.gender,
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
          { k: 'status', l: 'Status (Teacher input)', o: ['Present', 'Absent', 'Excused'], v: 'Present' },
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
