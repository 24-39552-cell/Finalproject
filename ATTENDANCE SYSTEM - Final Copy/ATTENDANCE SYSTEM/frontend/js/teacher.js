(function () {
  'use strict';

  /* ---- DOM & String Helpers ---- */
  var $ = function (s) { return document.querySelector(s); };
  var e = function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };
  var p2 = function (n) { return ('0' + n).slice(-2); };
  var dstr = function (d) { return PHT.getPhilippineDate(d); };
  var TODAY = PHT.getPhilippineDate();

  /* ---- School Year Helper (Real-time Dynamic Academic Year) ---- */
  var getCurrentSchoolYear = function (d) {
    var date = PHT.getPhilippineDate(d || new Date()).split('-');
    var year = parseInt(date[0], 10);
    var month = parseInt(date[1], 10) - 1; // 0 = Jan, 4 = May, 5 = June
    // DepEd academic calendar begins in June (month index 5); May and earlier belongs to previous SY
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

  var timeToSeconds = function (timeStr) {
    var value = String(timeStr || '').trim();
    if (!value) return null;
    if (/\s*(am|pm)$/i.test(value)) value = timeTo24(value);
    var match = /^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/.exec(value);
    if (!match) return null;
    return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3] || 0);
  };

  function validateManualAttendanceTime(assignment, attDate, rawTimeIn, status) {
    if (!assignment) return null;
    var subjectLabel = assignment.subject_name ? '"' + assignment.subject_name + '"' : 'this class';
    var hasExplicitTime = rawTimeIn !== undefined && rawTimeIn !== null && String(rawTimeIn).trim() !== '';
    var shouldValidate = hasExplicitTime || status === 'Present' || status === 'Late';
    if (!shouldValidate) return null;

    if (assignment.day && attDate && typeof PHT !== 'undefined' && typeof PHT.isScheduledOnDate === 'function') {
      if (!PHT.isScheduledOnDate(assignment.day, attDate)) {
        return 'Attendance date (' + attDate + ') is outside the allowed class schedule (scheduled days: ' + assignment.day + ') for ' + subjectLabel + '.';
      }
    }

    var effectiveTime = hasExplicitTime ? String(rawTimeIn).trim() : PHT.getPhilippineTime();
    var checkInSeconds = timeToSeconds(effectiveTime);
    if (checkInSeconds === null) {
      return 'Enter a valid Time In (for example, 9:30 AM or 09:30).';
    }

    if (assignment.end_time) {
      var endSeconds = timeToSeconds(assignment.end_time);
      if (endSeconds !== null && checkInSeconds > endSeconds) {
        return 'Entered Time-In (' + formatTime12(timeTo24(effectiveTime)) + ') is outside the allowed class schedule — it is later than the class end time (' + formatTime12(assignment.end_time) + ') for ' + subjectLabel + '.';
      }
    }
    return null;
  }

  /* ---- Auth Guard & Session ---- */
  var AUTH = null;
  try {
    AUTH = JSON.parse(localStorage.getItem('att_user'));
  } catch (err) { }

  function normalizeRole(role) {
    var value = String(role || '').trim().toLowerCase();
    return value === 'teacher' ? 'Teacher' : null;
  }

  if (!AUTH || normalizeRole(AUTH.role) !== 'Teacher') {
    window.location.href = 'login.html';
    return;
  }

  if (typeof window.setSupabaseAccessToken === 'function') {
    window.setSupabaseAccessToken(AUTH.auth_access_token || AUTH.token, AUTH.auth_refresh_token);
  }

  function verifyTeacherSession() {
    var token = AUTH.token || AUTH.auth_access_token;
    if (typeof token === 'string' && token.split('.').length === 2) {
      var apiBase = (window.location.port === '5500' || window.location.port === '5501')
        ? 'http://localhost:3000'
        : '';
      return fetch(apiBase + '/api/auth/me', {
        method: 'GET',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': 'Bearer ' + token,
          'X-Session-Token': token
        },
        credentials: 'include'
      }).then(function (response) {
        return response.json().catch(function () { return {}; }).then(function (data) {
          if (response.status === 401 && data.code === 'SESSION_TIMEOUT' && window.attendanceSessionTimeout) {
            window.attendanceSessionTimeout.handleServerTimeout();
            throw new Error('Session expired.');
          }
          if (!response.ok || !data.ok || normalizeRole(data.role) !== 'Teacher') {
            throw new Error('Teacher session is invalid.');
          }
          return data;
        });
      });
    }
    if (typeof token === 'string' && token.split('.').length === 3 && typeof window.supabaseAuthFetch === 'function') {
      return window.supabaseAuthFetch('/auth/v1/user').then(function (authUser) {
        if (!authUser || !authUser.id || (AUTH.auth_user_id && authUser.id !== AUTH.auth_user_id)) {
          throw new Error('Teacher session is invalid.');
        }
        return authUser;
      });
    }
    return Promise.resolve(AUTH);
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

  function updateTeacherProfileDropdown() {
    var assignments = Array.isArray(AUTH.assignments) ? AUTH.assignments : [];
    var gradeLevels = [];
    var assignedClasses = [];

    assignments.forEach(function (assignment) {
      if (!assignment) return;
      var section = assignment.section_name || (assignment.sections && assignment.sections.name) || '';
      var subject = assignment.subject_name || '';
      var grade = assignment.grade_level || (assignment.sections && assignment.sections.grade_level) || '';

      if (section) {
        var classLabel = section + (subject ? ' · ' + subject : '');
        if (assignedClasses.indexOf(classLabel) === -1) assignedClasses.push(classLabel);
      }
      if (grade) {
        var gradeLabel = String(grade).trim();
        if (!/^grade\b/i.test(gradeLabel)) gradeLabel = 'Grade ' + gradeLabel;
        if (gradeLevels.indexOf(gradeLabel) === -1) gradeLevels.push(gradeLabel);
      }
    });

    if (!assignedClasses.length && AUTH.section_name) {
      assignedClasses.push(AUTH.section_name + (AUTH.subject_name ? ' · ' + AUTH.subject_name : ''));
    }
    if (!gradeLevels.length && (AUTH.grade_level || AUTH.grade)) {
      var fallbackGrade = String(AUTH.grade_level || AUTH.grade).trim();
      gradeLevels.push(/^grade\b/i.test(fallbackGrade) ? fallbackGrade : 'Grade ' + fallbackGrade);
    }

    var fullNameEl = $('#profile-full-name');
    var emailEl = $('#profile-email');
    var gradeEl = $('#profile-grade-level');
    var classEl = $('#profile-assigned-class');
    if (fullNameEl) fullNameEl.textContent = AUTH.full_name || 'Teacher';
    if (emailEl) emailEl.textContent = AUTH.email || AUTH.email_address || AUTH.user_email || 'Not available';
    if (gradeEl) gradeEl.textContent = gradeLevels.join(', ') || 'Not available';
    if (classEl) classEl.textContent = assignedClasses.join(', ') || 'No class assigned';
  }

  function initializeProfileDropdown() {
    var profileWrap = $('#profile-menu-wrap');
    var trigger = $('#profile-menu-toggle');
    var dropdown = $('#profile-dropdown');
    if (!profileWrap || !trigger || !dropdown) return;

    function closeProfileDropdown(restoreFocus) {
      dropdown.hidden = true;
      trigger.setAttribute('aria-expanded', 'false');
      if (restoreFocus) trigger.focus();
    }

    trigger.addEventListener('click', function () {
      var isOpen = trigger.getAttribute('aria-expanded') === 'true';
      dropdown.hidden = isOpen;
      trigger.setAttribute('aria-expanded', String(!isOpen));
    });

    document.addEventListener('click', function (ev) {
      if (!profileWrap.contains(ev.target)) closeProfileDropdown(false);
    });

    document.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape' && !dropdown.hidden) closeProfileDropdown(true);
    });
  }

  updateTeacherProfileDropdown();
  initializeProfileDropdown();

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
    return PHT.formatDatePHT(dateStr, {
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric'
    });
  }

  function formatDateShort(dateStr) {
    if (!dateStr) return '';
    return PHT.formatDatePHT(dateStr, {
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

  function startPortalPhtClock() {
    var clock = $('#portal-pht-clock');
    if (!clock) return;
    function tick() {
      var now = new Date();
      clock.textContent = PHT.formatPHT(now, { hour: 'numeric', minute: '2-digit', second: '2-digit' });
      clock.dateTime = now.toISOString();
      var currentDate = PHT.getPhilippineDate(now);
      if (currentDate !== TODAY) {
        var wasTodaySelected = SELECTED_DATE === TODAY;
        TODAY = currentDate;
        if (wasTodaySelected) SELECTED_DATE = TODAY;
        calViewYear = parseInt(TODAY.slice(0, 4), 10);
        calViewMonth = parseInt(TODAY.slice(5, 7), 10) - 1;
        updateTopDateDisplay(SELECTED_DATE);
        var popover = $('#calendar-popover');
        if (popover && popover.style.display !== 'none') renderCalendarPopover();
        if (wasTodaySelected && V === 'dash') renderDash(TODAY, true);
      }
    }
    tick();
    window.setInterval(tick, 1000);
  }

  function renderCalendarPopover() {
    var pop = $('#calendar-popover');
    if (!pop) return;

    var firstDay = new Date(Date.UTC(calViewYear, calViewMonth, 1)).getUTCDay();
    var daysInMonth = new Date(Date.UTC(calViewYear, calViewMonth + 1, 0)).getUTCDate();
    var prevMonthDays = new Date(Date.UTC(calViewYear, calViewMonth, 0)).getUTCDate();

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
  startPortalPhtClock();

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
      var logoutPromise;
      var token = AUTH ? (AUTH.auth_access_token || AUTH.token) : '';
      if (typeof token === 'string' && token.split('.').length === 2) {
        logoutPromise = fetch('/api/auth/logout', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': 'Bearer ' + token
          },
          credentials: 'include'
        }).catch(function () { });
      } else if (typeof token === 'string' && token.split('.').length === 3) {
        logoutPromise = window.supabaseAuthFetch
          ? window.supabaseAuthFetch('/auth/v1/logout', { method: 'POST' }).catch(function () { })
          : Promise.resolve();
      } else {
        logoutPromise = fetch('api/auth.php?action=logout', {
          method: 'POST',
          headers: { 'X-Session-Token': token }
        }).catch(function () { });
      }
      logoutPromise.finally(function () {
        localStorage.removeItem('att_user');
        localStorage.removeItem('att_timeout_notice');
        localStorage.removeItem('att_last_activity');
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
    if (AUTH && AUTH.token) {
      opts.headers['X-Session-Token'] = AUTH.token;
      opts.headers['Authorization'] = 'Bearer ' + AUTH.token;
    }
    return fetch('api/' + path, opts).then(function (res) {
      if (res.status === 401) {
        return res.clone().json().catch(function () { return {}; }).then(function (data) {
          if (data.code === 'SESSION_TIMEOUT' && window.attendanceSessionTimeout) {
            window.attendanceSessionTimeout.handleServerTimeout();
          } else {
            localStorage.removeItem('att_user');
        localStorage.removeItem('att_timeout_notice');
            sessionStorage.clear();
            window.location.href = 'login.html';
          }
          throw new Error(data.error || 'Unauthorized');
        });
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

  var attendanceRateBadge = function (rate) {
    var numericRate = parseFloat(String(rate).replace(/[^0-9.-]/g, ''));
    var state = 'is-low';
    if (!isNaN(numericRate) && numericRate >= 75) state = 'is-good';
    else if (!isNaN(numericRate) && numericRate >= 50) state = 'is-warning';
    return '<span class="attendance-rate-badge ' + state + '" title="Attendance rate">' + e(rate) + '</span>';
  };

  var btn = function (a, id, t) {
    return '<button class="sb" data-a="' + a + '" data-id="' + id + '">' + t + '</button>';
  };

  function tbl(headers, rows) {
    return (
      '<div class="tw"><table><thead><tr>' +
      headers.map(function (x, i) { return '<th class="th-col-' + (i + 1) + '">' + x + '</th>'; }).join('') +
      '</tr></thead><tbody>' +
      (rows.length
        ? rows.map(function (r) {
          return '<tr>' + r.map(function (c, i) {
            var label = headers[i] || '';
            var isActionCol = /^(actions|options)$/i.test(String(label).trim());
            var cls = 'td-col-' + (i + 1) + (isActionCol ? ' td-actions' : '');
            var inner = isActionCol ? '<div class="td-action-group">' + c + '</div>' : c;
            return '<td class="' + cls + '" data-label="' + e(label) + '">' + inner + '</td>';
          }).join('') + '</tr>';
        }).join('')
        : '<tr class="tw-empty-row"><td colspan="' + headers.length + '" class="mut tw-empty">No records found.</td></tr>') +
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

  function validateStudentId(studentId) {
    var sid = String(studentId || '').trim();
    if (!sid) {
      return 'Student ID is required. Please enter a Student ID.';
    }
    if (!sid.startsWith('2026-')) {
      return 'Student ID must start with 2026-.';
    }
    if (!/^2026-[A-Za-z0-9]{4}$/.test(sid)) {
      return 'Invalid Student ID. Student IDs must follow the format 2026-XXXX.';
    }
    return null;
  }

  function sanitizeStudentError(err) {
    var msg = (err && err.message) ? String(err.message) : String(err || '');
    if (
      msg.indexOf('students_student_id_key') >= 0 ||
      msg.indexOf('duplicate key') >= 0 ||
      msg.indexOf('already exists') >= 0 ||
      msg.indexOf('already registered') >= 0 ||
      (err && err.code === '23505')
    ) {
      return 'This Student ID already exists. Please use a unique Student ID.';
    }
    return msg || 'Operation failed.';
  }

  function studentHasFingerprint(student) {
    return Boolean(student && (
      student.fingerprint_id ||
      student.fingerprint_template_id ||
      student.fingerprint_registered
    ));
  }

  function validateStudentName(name) {
    var n = String(name || '').trim().replace(/\s+/g, ' ');
    if (!n) {
      return { error: 'Student name is required.' };
    }
    if (/\d/.test(n)) {
      return { error: 'Student name must not contain numbers.' };
    }
    if (!/^[A-Za-z\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u00FF\u0100-\u024F\s'\-]+$/.test(n)) {
      return { error: 'Please enter a valid student name. Only letters, spaces, hyphens, and apostrophes are allowed.' };
    }
    var keyboardPatterns = ['asdf', 'asdfg', 'asdfgh', 'qwerty', 'qwert', 'zxcv', 'zxcvb', 'wasd', 'asd', 'dsd', 'fgh', 'jkl', 'hjkl', 'sdfg', 'dfgh', 'cvbn', 'vbnm'];
    var placeholders = ['test', 'testing', 'abc', 'abcd', 'abcde', 'abcdef', 'xyz', 'hello', 'world', 'sample', 'name', 'student', 'admin', 'user', 'foo', 'bar', 'baz', 'password', 'null', 'undefined', 'none', 'blank', 'empty', 'unknown', 'anonymous', 'fake', 'dummy', 'placeholder', 'lorem', 'ipsum', 'example', 'default'];
    var particles = ['de', 'del', 'dela', 'di', 'da', 'la', 'le', 'el', 'van', 'von', 'dos', 'das', 'ng', 'ii', 'iii', 'iv', 'jr', 'sr'];
    var words = n.toLowerCase().split(' ');
    for (var i = 0; i < words.length; i++) {
      var w = words[i].replace(/['\-]/g, '');
      if (particles.indexOf(w) >= 0) continue;
      if (keyboardPatterns.indexOf(w) >= 0) {
        return { error: "Please enter a valid student's full name. Fake, random, or meaningless names are not allowed." };
      }
      if (/(.)\1{2,}/i.test(w)) {
        return { error: "Please enter a valid student's full name. Fake, random, or meaningless names are not allowed." };
      }
      if (w.length >= 4 && !/[aeiou\u00e0-\u00e6\u00e8-\u00ef\u00f2-\u00f6\u00f9-\u00fc\u00fd\u00ff]/i.test(w)) {
        return { error: "Please enter a valid student's full name. Fake, random, or meaningless names are not allowed." };
      }
      if (w.length >= 6) {
        var pair = w.substring(0, 2);
        var rep = '';
        while (rep.length < w.length) rep += pair;
        if (rep.substring(0, w.length) === w) {
          return { error: "Please enter a valid student's full name. Fake, random, or meaningless names are not allowed." };
        }
      }
      if (w.length > 20) {
        return { error: "Please enter a valid student's full name. Fake, random, or meaningless names are not allowed." };
      }
      if (w.length >= 8) {
        var vowelCount = (w.match(/[aeiou\u00e0-\u00e6\u00e8-\u00ef\u00f2-\u00f6\u00f9-\u00fc\u00fd\u00ff]/gi) || []).length;
        if (vowelCount / w.length < 0.15) {
          return { error: "Please enter a valid student's full name. Fake, random, or meaningless names are not allowed." };
        }
      }
    }
    var allPlaceholder = words.every(function (w) {
      return placeholders.indexOf(w.replace(/['\-]/g, '')) >= 0;
    });
    if (allPlaceholder) {
      return { error: "Please enter a valid student's full name. Fake, random, or meaningless names are not allowed." };
    }
    var formatted = n.toLowerCase().split(' ').map(function (word) {
      if (word.indexOf('-') >= 0) {
        return word.split('-').map(function (p) { return p ? p.charAt(0).toUpperCase() + p.slice(1) : p; }).join('-');
      }
      if (word.indexOf("'") >= 0) {
        return word.split("'").map(function (p) { return p ? p.charAt(0).toUpperCase() + p.slice(1) : p; }).join("'");
      }
      return word ? word.charAt(0).toUpperCase() + word.slice(1) : word;
    }).join(' ');
    return { formatted: formatted };
  }

  var LAST_TABLE = [];
  function toast(msg, ms) {
    var t = $('#toast');
    if (!t) return;
    var openDlg = document.querySelector('dialog[open]');
    if (openDlg && t.parentNode !== openDlg) {
      openDlg.appendChild(t);
    } else if (!openDlg && t.parentNode !== document.body) {
      document.body.appendChild(t);
    }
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
        var logPromise = V === 'rep' ? recordAttendanceReportActivity('Copied Excel Data') : Promise.resolve();
        return logPromise.then(function () {
          toast('Copied table data. Paste directly into Excel.');
        });
      })
      .catch(function () {
        toast('Clipboard copy unavailable.');
      });
  }

  function recordAttendanceReportActivity(action) {
    if (typeof window.logAttendanceReportActivity !== 'function') {
      console.warn('[Activity Log] Attendance report logging is unavailable.');
      return Promise.resolve();
    }
    return window.logAttendanceReportActivity(action).catch(function (err) {
      console.warn('[Activity Log] Attendance report logging failed:', err.message);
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
    }).catch(function (error) {
      toast('Could not load students: ' + error.message);
      return MY_STUDENTS;
    });
  }

  function refreshTeacherProfile() {
    return apiJSON('auth.php?action=me').then(function (res) {
      if (res) {
        AUTH.email = res.email || (res.user && res.user.email) || AUTH.email || '';
        AUTH.full_name = res.full_name || (res.user && res.user.full_name) || AUTH.full_name;
        AUTH.assignments = res.assignments || [];
        AUTH.assignment_id = res.assignment_id || null;
        AUTH.section_name = res.section_name;
        AUTH.subject_name = res.subject_name || '';
        AUTH.section_id = res.section_id;
        localStorage.setItem('att_user', JSON.stringify(AUTH));
        if (clEl) {
          clEl.textContent = AUTH.assignments.map(function (assignment) {
            return assignment.section_name + (assignment.subject_name ? ' · ' + assignment.subject_name : '');
          }).join(', ') || 'No class assignments';
        }
        updateTeacherProfileDropdown();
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
  var TEACHER_GENDER_CHART = null;
  var UNSCANNED_PAGE = 1;
  var UNSCANNED_PAGE_SIZE = 3;

  function renderDash(targetDate, isSilent) {
    targetDate = targetDate || SELECTED_DATE || TODAY;
    if (targetDate !== CURRENT_DASH_DATE) {
      UNSCANNED_PAGE = 1;
    }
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
        var h = Math.round(pc * 1.84);
        var cx = 84 + i * 71;
        var isSelectedDay = (day.date === targetDate);
        var dayLabel = day.label || day.date.slice(5);
        var weekdayLabel = day.date
          ? PHT.formatPHT(day.date + 'T12:00:00+08:00', { weekday: 'long' })
          : '';

        var rectSvg = '';
        if (pc === 0) {
          rectSvg = '<rect class="chart-bar-zero" x="' + (cx - 19) + '" y="212" width="38" height="4" rx="2" fill="#0a5c36" stroke="#0a5c36"/>';
        } else {
          rectSvg = '<rect class="chart-bar" x="' + (cx - 19) + '" y="' + (216 - h) + '" width="38" height="' + h + '" rx="6" fill="#0a5c36" stroke="#0a5c36"/>';
        }

        var textY = pc === 0 ? 203 : Math.max(20, 208 - h);
        var weekdayClass = 'chart-axis chart-weekday' + (isSelectedDay ? ' is-today' : '');
        var dateClass = 'chart-axis chart-date' + (isSelectedDay ? ' is-today' : '');
        var presentCount = (isSelectedDay && !isFuture) ? pres : Number(day.present || 0);
        var lateCount = (isSelectedDay && !isFuture) ? late : Number(day.late || 0);
        var absentExcusedCount = (isSelectedDay && !isFuture)
          ? (abs + exc)
          : (day.absent_excused != null
            ? Number(day.absent_excused)
            : (Number(day.absent || 0) + Number(day.excused || 0)));
        var totalCount = Number(day.total || 0);
        var fullDateLabel = day.date
          ? PHT.formatDatePHT(day.date, { weekday: 'short', month: 'short', day: 'numeric', year: undefined })
          : (weekdayLabel + ' ' + dayLabel);

        return (
          '<g class="chart-bar-group" tabindex="0" ' +
          'data-date-full="' + e(fullDateLabel) + '" ' +
          'data-rate="' + pc + '" ' +
          'data-present="' + presentCount + '" ' +
          'data-late="' + lateCount + '" ' +
          'data-absent-excused="' + absentExcusedCount + '" ' +
          'data-total="' + totalCount + '">' +
          '<rect x="' + (cx - 28) + '" y="24" width="56" height="232" fill="transparent"/>' +
          rectSvg +
          '<text class="chart-value" x="' + cx + '" y="' + textY + '" text-anchor="middle" font-weight="700" fill="#0a5c36">' + pc + '%</text>' +
          '<text class="' + weekdayClass + '" x="' + cx + '" y="236" text-anchor="middle">' + e(weekdayLabel) + '</text>' +
          '<text class="' + dateClass + '" x="' + cx + '" y="252" text-anchor="middle">' + e(dayLabel) + '</text>' +
          '</g>'
        );
      }).join('');

      var footnoteText = isToday
        ? 'Actual attendance records across 7 days ending today.'
        : ('Actual attendance records across 7 days ending ' + dateShort + '.');

      // Live attendance list
      var rec = d.recent_attendance || [];
      var rc = '';
      if (rec.length) {
        rc = rec.slice(0, 6).map(function (a) {
          var stLower = String(a.status || '').trim().toLowerCase();
          return (
            '<div class="li" data-scan-status="' + e(stLower) + '"><span>' + e(a.student_name) + '<br><span class="mut">' +
            (a.time_in ? formatTime12(a.time_in) : '—') + ' · ' + e(a.method) + ' · ' +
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
      var assignments = Array.isArray(d.assignments) ? d.assignments : [];
      if (Array.isArray(d.assignments)) {
        SCHEDULES = assignments;
        AUTH.assignments = assignments;
        try { localStorage.setItem('att_user', JSON.stringify(AUTH)); } catch (e) { }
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

      // Unscanned students (schedule-aware for targetDate with automatic time-based transition)
      var toTimeSecs = function (timeStr) {
        if (!timeStr) return null;
        var s = String(timeStr).trim();
        var m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm)?$/i.exec(s);
        if (!m) return null;
        var h = parseInt(m[1], 10);
        var min = parseInt(m[2], 10);
        var sec = parseInt(m[3] || '0', 10);
        var mer = m[4] ? m[4].toUpperCase() : null;
        if (mer === 'PM' && h < 12) h += 12;
        if (mer === 'AM' && h === 12) h = 0;
        return h * 3600 + min * 60 + sec;
      };

      var scheduledAssignments = assignments.filter(function (assignment) {
        var daySpec = assignment.day || assignment.days || 'Monday - Friday';
        return (typeof PHT !== 'undefined' && typeof PHT.isScheduledOnDate === 'function')
          ? PHT.isScheduledOnDate(daySpec, targetDate)
          : true;
      }).slice().sort(function (a, b) {
        var aStart = toTimeSecs(a.start_time);
        var bStart = toTimeSecs(b.start_time);
        if (aStart !== null && bStart !== null && aStart !== bStart) return aStart - bStart;
        if (aStart !== null && bStart === null) return -1;
        if (aStart === null && bStart !== null) return 1;
        var aEnd = toTimeSecs(a.end_time);
        var bEnd = toTimeSecs(b.end_time);
        if (aEnd !== null && bEnd !== null && aEnd !== bEnd) return aEnd - bEnd;
        return Number(a.id || 0) - Number(b.id || 0);
      });

      var displayedAssignments = scheduledAssignments;
      if (isToday && scheduledAssignments.length) {
        var nowSecs = toTimeSecs(PHT.getPhilippineTime());
        var remainingAssignments = scheduledAssignments.filter(function (assignment) {
          var endSecs = toTimeSecs(assignment.end_time);
          return endSecs === null || nowSecs === null || nowSecs < endSecs;
        });
        if (remainingAssignments.length) {
          var inProgress = remainingAssignments.filter(function (assignment) {
            var startSecs = toTimeSecs(assignment.start_time);
            return startSecs !== null && nowSecs !== null && nowSecs >= startSecs;
          });
          displayedAssignments = inProgress.length ? inProgress : [remainingAssignments[0]];
        } else {
          displayedAssignments = [];
        }
      }

      var buildUnscannedCardHtml = function () {
        var cardHead = '<div class="panel-heading"><h2>' +
          (isToday ? 'Not yet scanned today' : (isHistorical ? 'Unrecorded students' : 'Scheduled students')) +
          '</h2><button class="panel-link" data-v="stu">View students</button></div>';

        if (!scheduledAssignments.length) {
          return cardHead + '<p class="mut">No classes scheduled for ' + (isToday ? 'today' : e(dateShort)) + '.</p>';
        }
        if (isToday && !displayedAssignments.length) {
          return cardHead + '<p class="mut">All scheduled classes for today have ended.</p>';
        }

        var flatUnscanned = [];
        displayedAssignments.forEach(function (assignment) {
          roll.filter(function (x) {
            if (x.status) return false;
            if (x.assignment_id != null && assignment.id != null) {
              return String(x.assignment_id) === String(assignment.id);
            }
            return String(x.subject_name || '').toLowerCase() === String(assignment.subject_name || '').toLowerCase() &&
              String(x.section_name || '').toLowerCase() === String(assignment.section_name || '').toLowerCase();
          }).forEach(function (student) {
            flatUnscanned.push({ assignment: assignment, student: student });
          });
        });

        var totalItems = flatUnscanned.length;
        if (totalItems === 0) {
          var emptyGroupsHtml = displayedAssignments.map(function (assignment) {
            var daysLabel = assignment.day || assignment.days || 'Monday - Friday';
            var startLabel = assignment.start_time ? formatTime12(assignment.start_time) : 'Not set';
            var endLabel = assignment.end_time ? formatTime12(assignment.end_time) : 'Not set';
            var schedLine = e(assignment.section_name || '') + ' · ' + e(daysLabel) + ', ' + e(startLabel) + ' – ' + e(endLabel);
            return (
              '<div class="unscanned-subject-group">' +
              '<div class="unscanned-subject-head">' +
              '<strong>' + e(assignment.subject_name || 'Subject') + '</strong>' +
              '<span>' + schedLine + '</span>' +
              '</div>' +
              '<p class="mut" style="padding:0.35rem 0">All students have recorded attendance for this subject.</p>' +
              '</div>'
            );
          }).join('');
          return cardHead + emptyGroupsHtml;
        }

        var totalPages = Math.max(1, Math.ceil(totalItems / UNSCANNED_PAGE_SIZE));
        if (UNSCANNED_PAGE < 1) UNSCANNED_PAGE = 1;
        if (UNSCANNED_PAGE > totalPages) UNSCANNED_PAGE = totalPages;

        var startIdx = (UNSCANNED_PAGE - 1) * UNSCANNED_PAGE_SIZE;
        var endIdx = Math.min(totalItems, startIdx + UNSCANNED_PAGE_SIZE);
        var pageItems = flatUnscanned.slice(startIdx, endIdx);

        var grouped = [];
        var groupIndexByKey = {};
        pageItems.forEach(function (entry) {
          var a = entry.assignment;
          var key = String(a.id != null ? a.id : (a.section_name + '|' + a.subject_name));
          if (groupIndexByKey[key] == null) {
            groupIndexByKey[key] = grouped.length;
            grouped.push({ assignment: a, students: [] });
          }
          grouped[groupIndexByKey[key]].students.push(entry.student);
        });

        var groupsHtml = grouped.map(function (grp) {
          var assignment = grp.assignment;
          var daysLabel = assignment.day || assignment.days || 'Monday - Friday';
          var startLabel = assignment.start_time ? formatTime12(assignment.start_time) : 'Not set';
          var endLabel = assignment.end_time ? formatTime12(assignment.end_time) : 'Not set';
          var schedLine = e(assignment.section_name || '') + ' · ' + e(daysLabel) + ', ' + e(startLabel) + ' – ' + e(endLabel);

          var studentRowsHtml = grp.students.map(function (x) {
            return '<div class="li"><span>' + e(x.full_name) + '<br><span class="mut">' +
              e(x.section_name || '') + (x.subject_name ? ' · ' + e(x.subject_name) : '') +
              '</span></span><span class="mut">' + (isFuture ? 'Scheduled' : 'Pending Scan') + '</span></div>';
          }).join('');

          return (
            '<div class="unscanned-subject-group">' +
            '<div class="unscanned-subject-head">' +
            '<strong>' + e(assignment.subject_name || 'Subject') + '</strong>' +
            '<span>' + schedLine + '</span>' +
            '</div>' +
            studentRowsHtml +
            '</div>'
          );
        }).join('');

        var pageBtnsHtml = '';
        for (var p = 1; p <= totalPages; p++) {
          pageBtnsHtml += '<button type="button" class="pg-btn' + (p === UNSCANNED_PAGE ? ' is-active' : '') +
            '" data-unscanned-page="' + p + '">' + p + '</button>';
        }
        var paginationHtml =
          '<div class="pagination-bar unscanned-pagination">' +
          '<div class="pagination-info">Showing <strong>' + (startIdx + 1) + '–' + endIdx + '</strong> of <strong>' + totalItems + '</strong></div>' +
          '<div class="pagination-controls">' +
          '<button type="button" class="pg-btn" data-unscanned-page="' + (UNSCANNED_PAGE - 1) + '"' + (UNSCANNED_PAGE <= 1 ? ' disabled' : '') + '>Prev</button>' +
          pageBtnsHtml +
          '<button type="button" class="pg-btn" data-unscanned-page="' + (UNSCANNED_PAGE + 1) + '"' + (UNSCANNED_PAGE >= totalPages ? ' disabled' : '') + '>Next</button>' +
          '</div>' +
          '</div>';

        return cardHead + groupsHtml + paginationHtml;
      };

      var bindUnscannedPagination = function (cardEl) {
        if (!cardEl) return;
        cardEl.querySelectorAll('[data-unscanned-page]').forEach(function (btn) {
          btn.addEventListener('click', function () {
            var nextPage = parseInt(btn.getAttribute('data-unscanned-page'), 10);
            if (isNaN(nextPage) || nextPage === UNSCANNED_PAGE) return;
            UNSCANNED_PAGE = nextPage;
            cardEl.innerHTML = buildUnscannedCardHtml();
            bindUnscannedPagination(cardEl);
          });
        });
      };

      var unscannedCardHtml = buildUnscannedCardHtml();

      var schedulesHtml = assignments.length
        ? assignments.map(function (assignment) {
          var daysLabel = assignment.day || assignment.days || 'Mon – Fri';
          var startLabel = assignment.start_time ? formatTime12(assignment.start_time) : 'Not set';
          var lateLabel = assignment.late_after ? formatTime12(assignment.late_after) : 'Not set';
          var endLabel = assignment.end_time ? formatTime12(assignment.end_time) : '';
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
        ? "Here's an overview of your assigned subjects today."
        : (isHistorical
          ? ('Showing verified attendance records and statistics for ' + dateLong + '.')
          : ('Upcoming date — No attendance has been recorded yet for ' + dateLong + '.'));

      var stat2Label = isToday ? 'Present today' : 'Present';
      var stat2Sub = isToday ? 'Attendance recorded today' : ('Recorded Present on ' + dateShort);

      var stat3Label = isToday ? 'Late today' : 'Late';
      var stat3Sub = isToday ? 'Arrived after the cutoff' : ('Arrived after cutoff on ' + dateShort);

      var stat4Label = 'Absent / Excused';
      var stat4Sub = isToday ? 'Todays Total Absent in Class' : ('Combined on ' + dateShort);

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
        '<div style="font-size:0.78rem;color:var(--muted);margin-bottom:0.75rem"></div>' +
        '<div class="chart-area"><svg viewBox="0 0 560 270" width="100%" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Attendance rate by day">' +
        '<path class="chart-grid" d="M48 32H546M48 78H546M48 124H546M48 170H546"/>' +
        '<path class="chart-baseline" d="M48 216H546"/>' +
        '<text class="chart-axis" x="40" y="36" text-anchor="end">100%</text><text class="chart-axis" x="40" y="82" text-anchor="end">75%</text>' +
        '<text class="chart-axis" x="40" y="128" text-anchor="end">50%</text><text class="chart-axis" x="40" y="174" text-anchor="end">25%</text><text class="chart-axis" x="40" y="220" text-anchor="end">0%</text>' +
        barItems +
        '</svg>' +
        '<div class="chart-tooltip" id="dash-chart-tooltip" role="tooltip" aria-hidden="true"></div>' +
        '</div>' +
        '<p class="chart-footnote">' + footnoteText + '</p>';

      var scansCardHtml =
        '<div class="panel-heading"><h2>' + scanHeaderTitle + '</h2>' + scanBadge + '</div>' + rc +
        '<p class="scan-note">' + scanNote + '</p>';

      var bioCardHtml =
        '<div class="panel-heading"><h2>Biometric registration status</h2><span class="panel-icon" aria-hidden="true">FP</span></div>' +
        pr('Facial Recognition', fa) +
        pr('Fingerprint', fp);

      var schedulesCardHtml =
        '<div class="panel-heading"><h2>Subject schedules</h2></div>' +
        schedulesHtml;

      var genderDist = d.gender_distribution || { men: 0, women: 0, unspecified: 0, total: act, men_pct: 0, women_pct: 0 };
      var hasGenderData = (Number(genderDist.men || 0) + Number(genderDist.women || 0)) > 0;
      var genderFootnote = genderDist.unspecified > 0
        ? ('Based on your assigned students (' + Number(genderDist.unspecified) + ' unspecified).')
        : 'Based on your assigned student records.';
      var genderBodyHtml = hasGenderData
        ? ('<div class="gender-donut-wrap">' +
          '<div class="gender-donut-box">' +
          '<canvas id="dash-gender-canvas" aria-label="Gender Distribution"></canvas>' +
          '<div class="gender-donut-center">' +
          '<div class="gender-donut-total" id="dash-gender-total">' + Number(genderDist.total || 0) + '</div>' +
          '<div class="gender-donut-label">Total Students</div>' +
          '<div class="gender-donut-legend">' +
          '<div class="gender-donut-leg-item"><span class="gender-dot men"></span><span>Male</span><strong id="dash-gender-men-pct">' + Number(genderDist.men_pct || 0) + '%</strong></div>' +
          '<div class="gender-donut-leg-item"><span class="gender-dot women"></span><span>Female</span><strong id="dash-gender-women-pct">' + Number(genderDist.women_pct || 0) + '%</strong></div>' +
          '</div>' +
          '</div>' +
          '<div class="chart-tooltip" id="dash-gender-tooltip" role="tooltip" aria-hidden="true"></div>' +
          '</div>' +
          '</div>')
        : '<p class="mut" style="padding:0.5rem 0">No assigned student gender data recorded yet.</p>';
      var genderCardHtml =
        '<div class="panel-heading"><h2>Gender Overview</h2><span class="panel-subtitle">Assigned Students</span></div>' +
        genderBodyHtml +
        '<p class="chart-footnote">' + genderFootnote + '</p>';

      var currentGridEl = $('#dash-stats-grid');
      var chartCardEl = $('#dash-chart-card');
      var scansCardEl = $('#dash-scans-card');
      var schedulesCardEl = $('#dash-schedules-card');
      var bioCardEl = $('#dash-bio-card');
      var unscannedCardEl = $('#dash-unscanned-card');
      var genderCardEl = $('#dash-gender-card');
      var rollCardEl = $('#dash-roll-card');

      var renderGenderChart = function (cardEl, gData) {
        var menVal = Number((gData && gData.men) || 0);
        var womenVal = Number((gData && gData.women) || 0);
        if (!cardEl || (menVal + womenVal) <= 0 || typeof window.Chart !== 'function') {
          if (TEACHER_GENDER_CHART) {
            TEACHER_GENDER_CHART.destroy();
            TEACHER_GENDER_CHART = null;
          }
          return;
        }
        var canvas = cardEl.querySelector('#dash-gender-canvas');
        if (!canvas) return;

        var counts = [menVal, womenVal];
        if (TEACHER_GENDER_CHART && TEACHER_GENDER_CHART.canvas === canvas) {
          TEACHER_GENDER_CHART.$genderMeta = gData;
          TEACHER_GENDER_CHART.data.datasets[0].data = counts;
          TEACHER_GENDER_CHART.update('none');
          return;
        }

        if (TEACHER_GENDER_CHART) {
          TEACHER_GENDER_CHART.destroy();
          TEACHER_GENDER_CHART = null;
        }

        TEACHER_GENDER_CHART = new window.Chart(canvas.getContext('2d'), {
          type: 'doughnut',
          data: {
            labels: ['Male', 'Female'],
            datasets: [{
              data: counts,
              backgroundColor: ['#287A68', '#C05D8A'],
              hoverBackgroundColor: ['#1F6354', '#A64B75'],
              borderColor: '#ffffff',
              borderWidth: 2,
              borderRadius: 8,
              spacing: 3
            }]
          },
          options: {
            responsive: true,
            maintainAspectRatio: true,
            cutout: '72%',
            animation: { duration: 300 },
            plugins: {
              legend: { display: false },
              tooltip: {
                enabled: false,
                external: function (context) {
                  var tooltipModel = context.tooltip;
                  var tip = cardEl.querySelector('#dash-gender-tooltip');
                  var boxEl = cardEl.querySelector('.gender-donut-box');
                  if (!tip || !boxEl) return;

                  if (!tooltipModel || tooltipModel.opacity === 0 || !tooltipModel.dataPoints || !tooltipModel.dataPoints.length) {
                    tip.classList.remove('is-visible');
                    tip.setAttribute('aria-hidden', 'true');
                    return;
                  }

                  var dp = tooltipModel.dataPoints[0];
                  var meta = context.chart.$genderMeta || {};
                  var isMale = dp.dataIndex === 0;
                  var label = isMale ? 'Male' : 'Female';
                  var count = isMale ? Number((meta.men != null ? meta.men : meta.male) || 0) : Number((meta.women != null ? meta.women : meta.female) || 0);
                  var pct = isMale ? Number((meta.men_pct != null ? meta.men_pct : meta.male_pct) || 0) : Number((meta.women_pct != null ? meta.women_pct : meta.female_pct) || 0);
                  var dotColor = isMale ? '#287A68' : '#C05D8A';

                  tip.innerHTML =
                    '<div class="chart-tooltip-head">' +
                    '<span class="chart-tooltip-date">' + e(label) + '</span>' +
                    '<span class="chart-tooltip-rate">' + pct + '%</span>' +
                    '</div>' +
                    '<div class="chart-tooltip-row"><span class="chart-tooltip-label"><i class="chart-tooltip-dot" style="background:' + dotColor + '"></i>Students</span><span class="chart-tooltip-val">' + count + '</span></div>' +
                    '<div class="chart-tooltip-foot"><span>Total Students</span><span>' + Number(meta.total || 0) + '</span></div>';

                  tip.classList.add('is-visible');
                  tip.setAttribute('aria-hidden', 'false');

                  var tipW = tip.offsetWidth;
                  var tipH = tip.offsetHeight;
                  var caretX = tooltipModel.caretX || (boxEl.clientWidth / 2);
                  var caretY = tooltipModel.caretY || (boxEl.clientHeight / 2);
                  var left = Math.max(4, Math.min(boxEl.clientWidth - tipW - 4, caretX - (tipW / 2)));
                  var top = caretY - tipH - 12;
                  if (top < 4) top = Math.min(Math.max(4, boxEl.clientHeight - tipH - 4), caretY + 12);
                  tip.style.left = left + 'px';
                  tip.style.top = Math.max(4, top) + 'px';
                }
              }
            }
          }
        });
        TEACHER_GENDER_CHART.$genderMeta = gData;
      };

      var bindChartTooltips = function (cardEl) {
        if (!cardEl) return;
        var area = cardEl.querySelector('.chart-area');
        var tip = cardEl.querySelector('#dash-chart-tooltip');
        if (!area || !tip) return;
        var showTip = function (groupEl) {
          var ds = groupEl.dataset;
          tip.innerHTML =
            '<div class="chart-tooltip-head">' +
            '<span class="chart-tooltip-date">' + e(ds.dateFull || '') + '</span>' +
            '<span class="chart-tooltip-rate">' + e(ds.rate || '0') + '%</span>' +
            '</div>' +
            '<div class="chart-tooltip-row"><span class="chart-tooltip-label"><i class="chart-tooltip-dot ok"></i>Present</span><span class="chart-tooltip-val">' + e(ds.present || '0') + '</span></div>' +
            '<div class="chart-tooltip-row"><span class="chart-tooltip-label"><i class="chart-tooltip-dot warn"></i>Late</span><span class="chart-tooltip-val">' + e(ds.late || '0') + '</span></div>' +
            '<div class="chart-tooltip-row"><span class="chart-tooltip-label"><i class="chart-tooltip-dot bad"></i>Absent / Excused</span><span class="chart-tooltip-val">' + e(ds.absentExcused || '0') + '</span></div>' +
            '<div class="chart-tooltip-foot"><span>Total Students</span><span>' + e(ds.total || '0') + '</span></div>';
          tip.classList.add('is-visible');
          tip.setAttribute('aria-hidden', 'false');
          var barEl = groupEl.querySelector('.chart-bar, .chart-bar-zero') || groupEl;
          var areaRect = area.getBoundingClientRect();
          var barRect = barEl.getBoundingClientRect();
          var tipW = tip.offsetWidth;
          var tipH = tip.offsetHeight;
          var scrollL = area.scrollLeft || 0;
          var centerX = (barRect.left - areaRect.left) + scrollL + (barRect.width / 2);
          var left = Math.max(scrollL + 8, Math.min(scrollL + area.clientWidth - tipW - 8, centerX - (tipW / 2)));
          var top = (barRect.top - areaRect.top) - tipH - 26;
          if (top < 4) top = Math.min(areaRect.height - tipH - 4, (barRect.top - areaRect.top) + 12);
          tip.style.left = left + 'px';
          tip.style.top = Math.max(4, top) + 'px';
        };
        var hideTip = function () {
          tip.classList.remove('is-visible');
          tip.setAttribute('aria-hidden', 'true');
        };
        area.querySelectorAll('.chart-bar-group').forEach(function (g) {
          g.addEventListener('mouseenter', function () { showTip(g); });
          g.addEventListener('focus', function () { showTip(g); });
          g.addEventListener('mouseleave', hideTip);
          g.addEventListener('blur', hideTip);
          g.addEventListener('click', function (ev) { ev.stopPropagation(); showTip(g); });
        });
        area.addEventListener('mouseleave', hideTip);
      };

      // Seamless in-place update if dashboard is already rendered for this date
      if (currentGridEl && chartCardEl && scansCardEl && bioCardEl && currentGridEl.getAttribute('data-date') === targetDate) {
        currentGridEl.innerHTML = statsHtml;
        chartCardEl.innerHTML = chartCardHtml;
        bindChartTooltips(chartCardEl);
        scansCardEl.innerHTML = scansCardHtml;
        if (schedulesCardEl) schedulesCardEl.innerHTML = schedulesCardHtml;
        bioCardEl.innerHTML = bioCardHtml;
        if (unscannedCardEl) {
          unscannedCardEl.innerHTML = unscannedCardHtml;
          bindUnscannedPagination(unscannedCardEl);
        }
        if (genderCardEl) {
          var existingGenderCanvas = genderCardEl.querySelector('#dash-gender-canvas');
          if (hasGenderData && existingGenderCanvas && TEACHER_GENDER_CHART && TEACHER_GENDER_CHART.canvas === existingGenderCanvas) {
            var totalEl = genderCardEl.querySelector('#dash-gender-total');
            if (totalEl) totalEl.textContent = String(Number(genderDist.total || 0));
            var menPctEl = genderCardEl.querySelector('#dash-gender-men-pct');
            if (menPctEl) menPctEl.textContent = Number(genderDist.men_pct || 0) + '%';
            var womenPctEl = genderCardEl.querySelector('#dash-gender-women-pct');
            if (womenPctEl) womenPctEl.textContent = Number(genderDist.women_pct || 0) + '%';
            var gFootEl = genderCardEl.querySelector('.chart-footnote');
            if (gFootEl) gFootEl.textContent = genderFootnote;
            renderGenderChart(genderCardEl, genderDist);
          } else {
            genderCardEl.innerHTML = genderCardHtml;
            renderGenderChart(genderCardEl, genderDist);
          }
        }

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
          '<div class="card" id="dash-gender-card">' + genderCardHtml + '</div>' +
          '</div>' +
          '<div class="g2 dash-lower">' +
          '<div class="card" id="dash-schedules-card">' + schedulesCardHtml + '</div>' +
          '<div class="card" id="dash-scans-card">' + scansCardHtml + '</div>' +
          '<div class="card" id="dash-unscanned-card">' + unscannedCardHtml + '</div>' +
          '<div class="card" id="dash-bio-card">' + bioCardHtml + '</div>' +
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
        bindChartTooltips($('#dash-chart-card'));
        renderGenderChart($('#dash-gender-card'), genderDist);
        bindUnscannedPagination($('#dash-unscanned-card'));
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
  var STU_PAGE = 1;
  var STU_PAGE_SIZE = 10;

  function renderStu() {
    STU_PAGE = 1;
    var viewEl = $('#view');
    viewEl.innerHTML =
      '<div class="bar">' +
      inp('q', 'Search student ID or name', 'search', F.q) +
      sel('gen', 'All genders', ['Male', 'Female'], F.gen) +
      '<button class="btn" data-a="as">Add student to assigned section</button>' +
      '</div>' +
      '<div class="card" id="tb"><p class="mut">Loading students in your assigned class…</p></div>';

    fetchStudentsTable();
  }

  function renderStuPagination(currentPage, totalPages, total, startEntry, endEntry) {
    if (total === 0) {
      return (
        '<div class="pagination-bar">' +
        '<div class="pagination-info">Showing <strong>0</strong> students</div>' +
        '<div class="pagination-controls">' +
        '<button type="button" class="pg-btn pg-prev" disabled>Previous</button>' +
        '<button type="button" class="pg-btn is-active" disabled>1</button>' +
        '<button type="button" class="pg-btn pg-next" disabled>Next</button>' +
        '</div>' +
        '</div>'
      );
    }

    var prevDisabled = currentPage <= 1 ? ' disabled' : '';
    var nextDisabled = currentPage >= totalPages ? ' disabled' : '';

    var pages = [];
    if (totalPages <= 7) {
      for (var i = 1; i <= totalPages; i++) pages.push(i);
    } else if (currentPage <= 4) {
      pages = [1, 2, 3, 4, 5, '...', totalPages];
    } else if (currentPage >= totalPages - 3) {
      pages = [1, '...', totalPages - 4, totalPages - 3, totalPages - 2, totalPages - 1, totalPages];
    } else {
      pages = [1, '...', currentPage - 1, currentPage, currentPage + 1, '...', totalPages];
    }

    var pageButtonsHtml = pages.map(function (p) {
      if (p === '...') {
        return '<span class="pg-ellipsis">&hellip;</span>';
      }
      var isActive = p === currentPage;
      return (
        '<button type="button" class="pg-btn' + (isActive ? ' is-active' : '') + '"' +
        ' data-stu-page="' + p + '"' +
        ' data-total-pages="' + totalPages + '"' +
        (isActive ? ' aria-current="page"' : '') + '>' +
        p +
        '</button>'
      );
    }).join('');

    return (
      '<div class="pagination-bar">' +
      '<div class="pagination-info">' +
      'Showing <strong>' + startEntry + '–' + endEntry + '</strong> of <strong>' + total + '</strong> students' +
      ' <span class="mut" style="margin-left:6px;">(Page ' + currentPage + ' of ' + totalPages + ')</span>' +
      '</div>' +
      '<div class="pagination-controls">' +
      '<button type="button" class="pg-btn pg-prev" data-stu-page="prev" data-total-pages="' + totalPages + '"' + prevDisabled + '>' +
      'Previous' +
      '</button>' +
      pageButtonsHtml +
      '<button type="button" class="pg-btn pg-next" data-stu-page="next" data-total-pages="' + totalPages + '"' + nextDisabled + '>' +
      'Next' +
      '</button>' +
      '</div>' +
      '</div>'
    );
  }

  function fetchStudentsTable() {
    var tbEl = $('#tb');
    if (!tbEl) return;

    var params = [];
    if (F.q) params.push('q=' + encodeURIComponent(F.q));
    if (F.gen) params.push('gender=' + encodeURIComponent(F.gen));

    apiJSON('students.php?' + params.join('&')).then(function (rows) {
      MY_STUDENTS = rows || [];
      if (F.gen) {
        MY_STUDENTS = MY_STUDENTS.filter(function (x) {
          return String(x.gender || '').toLowerCase() === String(F.gen).toLowerCase();
        });
      }
      var total = MY_STUDENTS.length;
      var totalPages = Math.max(1, Math.ceil(total / STU_PAGE_SIZE));

      if (STU_PAGE > totalPages) {
        STU_PAGE = totalPages;
      }

      var startEntry = total === 0 ? 0 : ((STU_PAGE - 1) * STU_PAGE_SIZE + 1);
      var endEntry = Math.min(STU_PAGE * STU_PAGE_SIZE, total);
      var pagedStudents = MY_STUDENTS.slice((STU_PAGE - 1) * STU_PAGE_SIZE, STU_PAGE * STU_PAGE_SIZE);

      var showingText = total === 0
        ? 'Showing 0 students'
        : 'Showing ' + startEntry + '–' + endEntry + ' of ' + total + ' student(s) across your assigned sections. ';

      tbEl.innerHTML =
        '<p class="mut">' + showingText + '</p>' +
        tbl(
          ['Student ID', 'Name', 'Gender', 'Section', 'Status', 'Face Biometrics', 'Fingerprint', 'Actions'],
          pagedStudents.map(function (x) {
            var fingerprintRegistered = studentHasFingerprint(x);
            return [
              e(x.student_id),
              e(x.full_name),
              e(x.gender || '—'),
              e(x.section_name || AUTH.section_name || 'Assigned'),
              bd(x.is_active ? 'Active' : 'Inactive'),
              bd(x.face_registered ? 'Yes' : 'No'),
              bd(fingerprintRegistered ? 'Yes' : 'No'),
              btn('es', x.id, 'Edit') +
              (x.is_active
                ? '<button class="sb" data-a="ts" data-id="' + x.id + '" style="color:var(--bad,#b3261e)">Deactivate</button>'
                : '<button class="sb" data-a="ts" data-id="' + x.id + '" style="color:var(--ok,#0a5c36);font-weight:600">Activate</button>')
            ];
          })
        ) +
        renderStuPagination(STU_PAGE, totalPages, total, startEntry, endEntry);
    }).catch(function (err) {
      tbEl.innerHTML = '<p class="error show">Failed to load students: ' + e(err.message) + '</p>';
    });
  }

  /* 3. Biometric Registration View (FR-10, FR-11, FR-16, FR-17, FR-40) */
  var BIO_PAGE = 1;
  var BIO_PAGE_SIZE = 10;

  function renderBioPagination(currentPage, totalPages, total, startEntry, endEntry) {
    if (total === 0) {
      return (
        '<div class="pagination-bar">' +
        '<div class="pagination-info">Showing <strong>0</strong> students</div>' +
        '<div class="pagination-controls">' +
        '<button type="button" class="pg-btn pg-prev" disabled>Previous</button>' +
        '<button type="button" class="pg-btn is-active" disabled>1</button>' +
        '<button type="button" class="pg-btn pg-next" disabled>Next</button>' +
        '</div>' +
        '</div>'
      );
    }

    var prevDisabled = currentPage <= 1 ? ' disabled' : '';
    var nextDisabled = currentPage >= totalPages ? ' disabled' : '';

    var pages = [];
    if (totalPages <= 7) {
      for (var i = 1; i <= totalPages; i++) pages.push(i);
    } else if (currentPage <= 4) {
      pages = [1, 2, 3, 4, 5, '...', totalPages];
    } else if (currentPage >= totalPages - 3) {
      pages = [1, '...', totalPages - 4, totalPages - 3, totalPages - 2, totalPages - 1, totalPages];
    } else {
      pages = [1, '...', currentPage - 1, currentPage, currentPage + 1, '...', totalPages];
    }

    var pageButtonsHtml = pages.map(function (p) {
      if (p === '...') {
        return '<span class="pg-ellipsis">&hellip;</span>';
      }
      var isActive = p === currentPage;
      return (
        '<button type="button" class="pg-btn' + (isActive ? ' is-active' : '') + '"' +
        ' data-bio-page="' + p + '"' +
        ' data-total-pages="' + totalPages + '"' +
        (isActive ? ' aria-current="page"' : '') + '>' +
        p +
        '</button>'
      );
    }).join('');

    return (
      '<div class="pagination-bar">' +
      '<div class="pagination-info">' +
      'Showing <strong>' + startEntry + '–' + endEntry + '</strong> of <strong>' + total + '</strong> students' +
      ' <span class="mut" style="margin-left:6px;">(Page ' + currentPage + ' of ' + totalPages + ')</span>' +
      '</div>' +
      '<div class="pagination-controls">' +
      '<button type="button" class="pg-btn pg-prev" data-bio-page="prev" data-total-pages="' + totalPages + '"' + prevDisabled + '>' +
      'Previous' +
      '</button>' +
      pageButtonsHtml +
      '<button type="button" class="pg-btn pg-next" data-bio-page="next" data-total-pages="' + totalPages + '"' + nextDisabled + '>' +
      'Next' +
      '</button>' +
      '</div>' +
      '</div>'
    );
  }

  function renderBio() {
    var viewEl = $('#view');
    BIO_PAGE = 1;

    var sectionOptions = [];
    (AUTH.assignments || []).forEach(function (assignment) {
      if (!sectionOptions.some(function (opt) { return String(opt.id) === String(assignment.section_id); })) {
        sectionOptions.push({ id: assignment.section_id, name: assignment.section_name });
      }
    });

    var bioFilterOpts = [
      { id: '', name: 'All Biometric Status' },
      { id: 'both', name: 'Both Registered' },
      { id: 'face_missing', name: 'Face Missing' },
      { id: 'fp_missing', name: 'Fingerprint Missing' },
      { id: 'none', name: 'Both Missing' }
    ];

    var barHtml =
      '<div class="bar">' +
      inp('bio_q', 'Search student ID or name', 'search', F.bio_q || '') +
      sel('bio_status', 'All Biometric Status', bioFilterOpts, F.bio_status || '');

    if (sectionOptions.length > 1) {
      barHtml += sel('bio_sec', 'All sections', [{ id: '', name: 'All sections' }].concat(sectionOptions), F.bio_sec || '');
    }

    barHtml +=
      sel('bio_active', 'All statuses', ['Active', 'Inactive'], F.bio_active || '') +
      '</div>' +
      '<div class="card" id="tb"><p class="mut">Loading students for biometric registration…</p></div>';

    viewEl.innerHTML = barHtml;

    if (!MY_STUDENTS || !MY_STUDENTS.length) {
      loadMyStudents().then(function () {
        fetchBioTable();
      });
    } else {
      fetchBioTable();
    }
  }

  function fetchBioTable() {
    var tbEl = $('#tb');
    if (!tbEl) return;

    var searchQ = String(F.bio_q || '').trim().toLowerCase();
    var bioFilter = F.bio_status || '';
    var activeFilter = F.bio_active || '';
    var secFilter = F.bio_sec || '';

    var filtered = (MY_STUDENTS || []).slice();

    if (searchQ) {
      filtered = filtered.filter(function (s) {
        return String(s.full_name || '').toLowerCase().indexOf(searchQ) >= 0 ||
          String(s.student_id || '').toLowerCase().indexOf(searchQ) >= 0;
      });
    }

    if (secFilter) {
      filtered = filtered.filter(function (s) {
        return String(s.section_id) === String(secFilter);
      });
    }

    if (activeFilter) {
      filtered = filtered.filter(function (s) {
        return (s.is_active ? 'Active' : 'Inactive') === activeFilter;
      });
    }

    if (bioFilter) {
      if (bioFilter === 'both') {
        filtered = filtered.filter(function (s) { return s.face_registered && studentHasFingerprint(s); });
      } else if (bioFilter === 'face_missing') {
        filtered = filtered.filter(function (s) { return !s.face_registered; });
      } else if (bioFilter === 'fp_missing') {
        filtered = filtered.filter(function (s) { return !studentHasFingerprint(s); });
      } else if (bioFilter === 'none') {
        filtered = filtered.filter(function (s) { return !s.face_registered && !studentHasFingerprint(s); });
      }
    }

    var total = filtered.length;
    var totalPages = Math.max(1, Math.ceil(total / BIO_PAGE_SIZE));

    if (BIO_PAGE > totalPages) {
      BIO_PAGE = totalPages;
    }

    var startEntry = total === 0 ? 0 : ((BIO_PAGE - 1) * BIO_PAGE_SIZE + 1);
    var endEntry = Math.min(BIO_PAGE * BIO_PAGE_SIZE, total);
    var pagedStudents = filtered.slice((BIO_PAGE - 1) * BIO_PAGE_SIZE, BIO_PAGE * BIO_PAGE_SIZE);

    var showingText = total === 0
      ? 'No students found matching your criteria.'
      : 'Showing ' + startEntry + '–' + endEntry + ' of ' + total + ' student(s) across your assigned section(s). Click buttons below to register or update biometric data.';

    tbEl.innerHTML =
      '<p class="mut">' + showingText + '</p>' +
      tbl(
        ['Student ID', 'Name', 'Section', 'Status', 'Face Biometrics', 'Fingerprint', 'Actions'],
        pagedStudents.map(function (x) {
          var fingerprintRegistered = studentHasFingerprint(x);
          return [
            e(x.student_id),
            e(x.full_name),
            e(x.section_name || AUTH.section_name || 'Assigned'),
            bd(x.is_active ? 'Active' : 'Inactive'),
            bd(x.face_registered ? 'Registered' : 'Not registered'),
            bd(fingerprintRegistered ? 'Registered' : 'Not registered'),
            btn('bf', x.id, x.face_registered ? 'Update Face' : 'Register Face') +
            btn('bp', x.id, fingerprintRegistered ? 'Update Fingerprint' : 'Register Fingerprint')
          ];
        })
      ) +
      renderBioPagination(BIO_PAGE, totalPages, total, startEntry, endEntry);
  }

  /* 4. Attendance View (FR-27, FR-31, FR-32, FR-33, FR-41) */
  var ATT_PAGE = 1;
  var ATT_PAGE_SIZE = 5;

  function renderAtt() {
    ATT_PAGE = 1;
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
      '<button class="btn" data-a="dl_excel">Export to Excel</button>' +
      '</div>' +
      '<div class="card" id="tb"><p class="mut">Loading attendance records…</p></div>';

    fetchAttendanceTable();
  }

  function studentInitials(name) {
    var parts = String(name || 'S').replace(/[^A-Za-z0-9\s]/g, '').trim().split(/\s+/).filter(Boolean);
    return parts.map(function (p) { return p.charAt(0); }).join('').slice(0, 2).toUpperCase() || 'ST';
  }

  function resolveStudentPhotoUrl(record) {
    if (record && (record.face_image_url || record.photo_url)) {
      return record.face_image_url || record.photo_url;
    }
    var dbId = record && (record.student_db_id || record.student_id);
    var extId = record && (record.student_ext_id || record.student_id);
    var found = (MY_STUDENTS || []).filter(function (s) {
      return (dbId !== undefined && dbId !== null && String(s.id) === String(dbId)) ||
        (extId && String(s.student_id) === String(extId));
    })[0];
    return found ? (found.face_image_url || found.photo_url || null) : null;
  }

  function renderAvatarHtml(photoUrl, fullName, clsName) {
    var cls = clsName || 'att-avatar';
    var initials = e(studentInitials(fullName));
    if (!photoUrl) {
      return '<span class="' + cls + ' att-avatar-fallback" aria-hidden="true">' + initials + '</span>';
    }
    return '<img class="' + cls + '" src="' + e(photoUrl) + '" alt="' + e(fullName || 'Student') + '" onerror="this.outerHTML=\'<span class=&quot;' + cls + ' att-avatar-fallback&quot; aria-hidden=&quot;true&quot;>' + initials + '</span>\'">';
  }

  function renderAttPagination(currentPage, totalPages, total, startEntry, endEntry) {
    if (total === 0) {
      return (
        '<div class="pagination-bar">' +
        '<div class="pagination-info">Showing <strong>0</strong> records</div>' +
        '<div class="pagination-controls">' +
        '<button type="button" class="pg-btn pg-prev" disabled>Previous</button>' +
        '<button type="button" class="pg-btn is-active" disabled>1</button>' +
        '<button type="button" class="pg-btn pg-next" disabled>Next</button>' +
        '</div>' +
        '</div>'
      );
    }

    var prevDisabled = currentPage <= 1 ? ' disabled' : '';
    var nextDisabled = currentPage >= totalPages ? ' disabled' : '';

    var pages = [];
    if (totalPages <= 7) {
      for (var i = 1; i <= totalPages; i++) pages.push(i);
    } else if (currentPage <= 4) {
      pages = [1, 2, 3, 4, 5, '...', totalPages];
    } else if (currentPage >= totalPages - 3) {
      pages = [1, '...', totalPages - 4, totalPages - 3, totalPages - 2, totalPages - 1, totalPages];
    } else {
      pages = [1, '...', currentPage - 1, currentPage, currentPage + 1, '...', totalPages];
    }

    var pageButtonsHtml = pages.map(function (p) {
      if (p === '...') {
        return '<span class="pg-ellipsis">&hellip;</span>';
      }
      var isActive = p === currentPage;
      return (
        '<button type="button" class="pg-btn' + (isActive ? ' is-active' : '') + '"' +
        ' data-att-page="' + p + '"' +
        ' data-total-pages="' + totalPages + '"' +
        (isActive ? ' aria-current="page"' : '') + '>' +
        p +
        '</button>'
      );
    }).join('');

    return (
      '<div class="pagination-bar">' +
      '<div class="pagination-info">' +
      'Showing <strong>' + startEntry + '–' + endEntry + '</strong> of <strong>' + total + '</strong> records' +
      ' <span class="mut" style="margin-left:6px;">(Page ' + currentPage + ' of ' + totalPages + ')</span>' +
      '</div>' +
      '<div class="pagination-controls">' +
      '<button type="button" class="pg-btn pg-prev" data-att-page="prev" data-total-pages="' + totalPages + '"' + prevDisabled + '>' +
      'Previous' +
      '</button>' +
      pageButtonsHtml +
      '<button type="button" class="pg-btn pg-next" data-att-page="next" data-total-pages="' + totalPages + '"' + nextDisabled + '>' +
      'Next' +
      '</button>' +
      '</div>' +
      '</div>'
    );
  }

  function renderAttTable(rows) {
    var tbEl = $('#tb');
    if (!tbEl) return;
    rows = rows || [];
    var total = rows.length;
    var totalPages = Math.max(1, Math.ceil(total / ATT_PAGE_SIZE));
    if (ATT_PAGE > totalPages) ATT_PAGE = totalPages;
    var startEntry = total === 0 ? 0 : ((ATT_PAGE - 1) * ATT_PAGE_SIZE + 1);
    var endEntry = Math.min(ATT_PAGE * ATT_PAGE_SIZE, total);
    var pagedRows = rows.slice((ATT_PAGE - 1) * ATT_PAGE_SIZE, ATT_PAGE * ATT_PAGE_SIZE);

    var recordedStudentIds = rows.map(function (r) { return String(r.student_db_id || r.student_id); });
    var selectedAssignment = (AUTH.assignments || []).filter(function (assignment) {
      return String(assignment.id) === String(F.a || '');
    })[0];
    var pendingStudents = selectedAssignment ? MY_STUDENTS.filter(function (student) {
      return student.is_active && String(student.section_id) === String(selectedAssignment.section_id) &&
        recordedStudentIds.indexOf(String(student.id)) < 0;
    }) : [];

    var pendingHtml = '';
    if (F.d && selectedAssignment && pendingStudents.length && !F.q && !F.st && !F.m) {
      pendingHtml =
        '<div class="pending-attendance-header">' +
        '<h2>Not yet recorded on ' + e(F.d) + ' (' + pendingStudents.length + ' student' + (pendingStudents.length > 1 ? 's' : '') + ')</h2>' +
        '<p class="mut">Mark students who failed to scan at the IoT terminal during their scheduled class time as Absent or Excused.</p>' +
        '</div>' +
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
      var startText = selectedAssignment.start_time ? formatTime12(selectedAssignment.start_time) : 'Not set';
      var lateText = selectedAssignment.late_after ? formatTime12(selectedAssignment.late_after) : 'Not set';
      var endText = selectedAssignment.end_time ? formatTime12(selectedAssignment.end_time) : 'Not set';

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
      '<p class="mut">' + total + ' attendance record(s) found across your assigned subjects.' + (F.d ? ' (Filtered by ' + F.d + ')' : '') + '</p>' +
      tbl(
        ['Date', 'Time', 'Student ID', 'Student', 'Subject', 'Status', 'Method', 'Actions'],
        pagedRows.map(function (a) {
          var toggleBtn = '';
          if (a.status === 'Absent') {
            toggleBtn = btn('tg', a.id, 'Change to Excused');
          } else if (a.status === 'Excused') {
            toggleBtn = btn('tg', a.id, 'Change to Absent');
          }
          var photoUrl = resolveStudentPhotoUrl(a);
          var stuCell = '<button type="button" class="att-stu-btn" data-a="va" data-id="' + e(a.id) + '" title="View student attendance details">' +
            renderAvatarHtml(photoUrl, a.student_name, 'att-avatar') +
            '<span>' + e(a.student_name) + '</span>' +
            '</button>';
          return [
            e(a.date),
            a.time_in ? e(formatTime12(a.time_in)) : '—',
            e(a.student_ext_id),
            stuCell,
            e(a.subject_name || '—'),
            bd(a.status),
            e(a.method),
            btn('va', a.id, 'View Details') + btn('corr', a.id, 'Update Status') + toggleBtn
          ];
        })
      ) +
      renderAttPagination(ATT_PAGE, totalPages, total, startEntry, endEntry) +
      pendingHtml;
  }

  var LAST_ATT_JSON = '';
  var LAST_ATT_ROWS = [];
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
      LAST_ATT_ROWS = rows;

      LAST_TABLE = [
        ['Date', 'Time', 'Student ID', 'Student', 'Subject', 'Status', 'Method', 'Device / Source']
      ].concat(rows.map(function (r) {
        return [
          r.date,
          r.time_in ? formatTime12(r.time_in) : '—',
          r.student_ext_id,
          r.student_name,
          r.subject_name || '—',
          r.status,
          r.method,
          r.device_code || (r.method === 'Manual' ? 'Manual' : 'IoT')
        ];
      }));

      renderAttTable(rows);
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
      '<p class="mut">Subject schedules show your assigned class times and help you start attendance on time.</p>' +
      SCHEDULES.map(function (assignment) {
        var daysVal = assignment.day || assignment.days || 'Monday - Friday';
        var startVal = assignment.start_time ? formatTime12(assignment.start_time) : 'Not set';
        var lateVal = assignment.late_after ? formatTime12(assignment.late_after) : 'Not set';
        var endVal = assignment.end_time ? formatTime12(assignment.end_time) : 'Not set';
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
  var KIOSK_FINGERPRINT_STOP = null;
  var KIOSK_DEVICE_STATUS_STOP = null;
  var KIOSK_CAMERA_STOP = null;
  var KIOSK_FLASH_OFF = null;
  var KIOSK_ATTENDANCE_STOP = null;
  var KIOSK_ATTENDANCE_TIMER = null;
  var KIOSK_FEEDBACK_RESET_TIMER = null;
  var KIOSK_CAM_FEEDBACK_TIMER = null;
  var CURRENT_KIOSK_ASSIGNMENT = null;
  var KIOSK_DEVICE_STATUSES = null;
  var KIOSK_RECENT_CHECKINS = [];
  var KIOSK_SEEN_CHECKINS = Object.create(null);
  var ACTIVE_FEEDBACK_CHECKIN = null;
  var KIOSK_FINGERPRINTS_BY_ID = new Map();
  var KIOSK_FINGERPRINTS_BY_SLOT = new Map();

  window.addEventListener('pagehide', function () {
    if (typeof KIOSK_FLASH_OFF === 'function') KIOSK_FLASH_OFF(true);
  });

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
      desc: 'Facial recognition verified and attendance recorded.',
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
    fingerprint_success: {
      type: 'state-att_success',
      title: 'Fingerprint Verified',
      desc: 'Attendance was recorded.',
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><path d="m9 11 3 3L22 4"/></svg>'
    },
    fingerprint_processing: {
      type: 'state-fp_processing',
      title: 'Fingerprint Recognized',
      desc: 'Saving attendance for this class...',
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/></svg>'
    },
    fingerprint_duplicate: {
      type: 'state-att_success',
      title: 'Already Recorded',
      desc: 'Attendance was already recorded for this class session.',
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M8 12h8"/></svg>'
    },
    fingerprint_unregistered: {
      type: 'state-unregistered',
      title: 'Warning: Unregistered Fingerprint',
      desc: 'Your fingerprint is not registered in the system. Please register first or notify your teacher.',
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 9v4"/><path d="M12 17h.01"/><path d="M10.3 3.9 1.8 18.5A2 2 0 0 0 3.5 21h17a2 2 0 0 0 1.7-2.5L13.7 3.9a2 2 0 0 0-3.4 0z"/></svg>'
    },
    fingerprint_unrecognized: {
      type: 'state-face_fail',
      title: 'Fingerprint Not Recognized — Please try again',
      desc: 'Place your registered finger firmly on the scanner and try again.',
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/></svg>'
    },
    face_fail: {
      type: 'state-face_fail',
      title: 'Face Not Recognized. Please Try Again.',
      desc: 'Unable to match facial biometrics. Please face the camera directly in good lighting.',
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/></svg>'
    },
    face_unregistered: {
      type: 'state-unregistered',
      title: 'Warning: Unrecognized Face',
      desc: 'Student face is not registered in the system.',
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 9v4"/><path d="M12 17h.01"/><path d="M10.3 3.9 1.8 18.5A2 2 0 0 0 3.5 21h17a2 2 0 0 0 1.7-2.5L13.7 3.9a2 2 0 0 0-3.4 0z"/></svg>'
    },
    face_duplicate: {
      type: 'state-att_success',
      title: 'Already Recorded',
      desc: 'Attendance was already recorded for this class assignment today.',
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M8 12h8"/></svg>'
    },
    inactive_denied: {
      type: 'state-face_fail',
      title: 'Attendance Denied',
      desc: 'Attendance denied. Student account is inactive. Please contact your teacher.',
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/></svg>'
    }
  };

  function formatKioskTime() {
    return PHT.formatPHT(new Date(), { hour: 'numeric', minute: '2-digit', second: '2-digit' });
  }

  function formatKioskCheckinTime(timeStr) {
    var rawTime = String(timeStr || '');
    if (/\b(?:AM|PM)\b/i.test(rawTime)) return rawTime;
    var match = rawTime.match(/^(\d{1,2}:\d{2})(?::(\d{2}))?/);
    if (!match) return formatTime12(rawTime);
    var formatted = formatTime12(match[1]);
    if (!match[2]) return formatted;
    return formatted.replace(/\s+(AM|PM)$/i, ':' + match[2] + ' $1');
  }

  function formatKioskDate() {
    return PHT.formatPHT(new Date(), { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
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

  function setKioskFeedback(stateKey, titleOverride, descOverride, studentCheckin) {
    var state = KIOSK_FEEDBACK_STATES[stateKey] || KIOSK_FEEDBACK_STATES.standby;
    var card = $('#kiosk-feedback-card');
    if (!card) return;

    card.className = 'kiosk-feedback-card ' + state.type + (studentCheckin ? ' is-clickable' : '');
    var iconBox = card.querySelector('.kiosk-feedback-icon-box');
    var avatarBox = $('#kiosk-fb-avatar');
    var titleEl = card.querySelector('#kiosk-fb-title');
    var descEl = card.querySelector('#kiosk-fb-desc');
    var metaEl = $('#kiosk-fb-meta');
    var viewBtn = $('#kiosk-fb-view-btn');

    if (titleEl) titleEl.textContent = titleOverride || state.title;
    if (descEl) descEl.textContent = descOverride || state.desc;

    if (studentCheckin) {
      ACTIVE_FEEDBACK_CHECKIN = studentCheckin;
      if (iconBox) iconBox.style.display = 'none';
      if (avatarBox) {
        avatarBox.hidden = false;
        avatarBox.innerHTML = renderAvatarHtml(studentCheckin.faceImageUrl, studentCheckin.studentName, 'kiosk-feedback-avatar');
      }
      if (metaEl) {
        metaEl.hidden = false;
        var statusCls = String(studentCheckin.status || '').toLowerCase() === 'late' ? 'is-late' : 'is-present';
        metaEl.innerHTML =
          '<span class="kiosk-fb-pill">ID: ' + e(studentCheckin.studentId) + '</span>' +
          '<span class="kiosk-fb-pill">' + e(studentCheckin.gradeSection) + '</span>' +
          '<span class="kiosk-fb-pill ' + statusCls + '">' + e(studentCheckin.status || 'Present') + '</span>' +
          '<span class="kiosk-fb-pill">' + e(studentCheckin.method || 'Biometric') + '</span>' +
          '<span class="kiosk-fb-pill">' + e(studentCheckin.timeDisplay || studentCheckin.timestamp || '') + ' (PHT)</span>';
      }
      if (viewBtn) viewBtn.hidden = false;
    } else {
      ACTIVE_FEEDBACK_CHECKIN = null;
      if (iconBox) {
        iconBox.style.display = '';
        iconBox.innerHTML = state.icon;
      }
      if (avatarBox) {
        avatarBox.hidden = true;
        avatarBox.innerHTML = '';
      }
      if (metaEl) {
        metaEl.hidden = true;
        metaEl.innerHTML = '';
      }
      if (viewBtn) viewBtn.hidden = true;
    }
  }

  function setKioskCameraStatus(status, className) {
    var badge = $('#kiosk-camera-status');
    if (!badge) return;
    badge.className = 'kiosk-status-pill' + (className ? ' ' + className : '');
    badge.textContent = status;
  }

  function setFingerprintStatus(status, className) {
    var badge = $('#kiosk-fp-status');
    if (!badge) return;
    badge.className = 'kiosk-status-pill' + (className ? ' ' + className : '');
    badge.textContent = status;
  }

  function updateKioskFullscreenButton() {
    var button = $('#kiosk-toggle-fs');
    if (!button) return;
    var isFullscreen = Boolean(document.fullscreenElement);
    button.setAttribute('aria-pressed', String(isFullscreen));
    button.setAttribute('aria-label', isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen');
    button.title = isFullscreen ? 'Exit Fullscreen' : 'Enter Fullscreen';
    button.innerHTML = isFullscreen
      ? '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3v5H3m13-5v5h5M3 16h5v5m8 0v-5h5"/></svg>'
      : '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3"/></svg>';
  }

  document.addEventListener('fullscreenchange', updateKioskFullscreenButton);

  function resetKioskFingerprintFeedback() {
    if (KIOSK_FEEDBACK_RESET_TIMER) {
      clearTimeout(KIOSK_FEEDBACK_RESET_TIMER);
      KIOSK_FEEDBACK_RESET_TIMER = null;
    }
    var pad = $('#kiosk-fp-pad');
    var result = $('#kiosk-fp-result');
    var details = $('#kiosk-fp-result-details');
    var name = $('#kiosk-fp-result-name');
    var message = $('#kiosk-fp-result-message');
    var instruction = $('#kiosk-fp-instruction-text');
    var fingerprintCard = $('#kiosk-fingerprint-card');
    if (pad) pad.hidden = false;
    if (result) result.hidden = true;
    if (details) details.hidden = true;
    if (name) name.hidden = true;
    var fpPhoto = $('#kiosk-fp-photo');
    if (fpPhoto) fpPhoto.innerHTML = '';
    if (message) message.textContent = '';
    if (instruction) instruction.textContent = 'Press your registered finger firmly onto the scanner glass.';
    if (fingerprintCard) fingerprintCard.classList.remove('has-unregistered-fingerprint');
    if (result) result.classList.remove('is-unregistered');
    updateKioskFingerprintConnectionStatus(KIOSK_DEVICE_STATUSES);
    setKioskFeedback('standby');
  }

  function updateKioskFingerprintConnectionStatus(devices) {
    if (Array.isArray(devices)) KIOSK_DEVICE_STATUSES = devices;
    if (!Array.isArray(KIOSK_DEVICE_STATUSES)) {
      setFingerprintStatus('CHECKING SENSOR', 'is-listening');
      return;
    }
    var online = (KIOSK_DEVICE_STATUSES || []).some(function (device) {
      return device.is_active && device.online;
    });
    setFingerprintStatus(online ? 'SENSOR ACTIVE' : 'SENSOR OFFLINE', online ? 'is-verified' : 'is-error');
  }

  function startKioskFingerprintPolling(sectionId) {
    if (KIOSK_FINGERPRINT_STOP) {
      KIOSK_FINGERPRINT_STOP();
      KIOSK_FINGERPRINT_STOP = null;
    }
    if (KIOSK_DEVICE_STATUS_STOP) {
      KIOSK_DEVICE_STATUS_STOP();
      KIOSK_DEVICE_STATUS_STOP = null;
    }
    KIOSK_DEVICE_STATUSES = null;
    KIOSK_FINGERPRINTS_BY_ID = new Map();
    KIOSK_FINGERPRINTS_BY_SLOT = new Map();
    if (sectionId === undefined || sectionId === null || String(sectionId).trim() === '') {
      setFingerprintStatus('UNAVAILABLE', 'is-error');
      toast('Fingerprint updates are unavailable because this class has no section ID.');
      return;
    }
    setFingerprintStatus('CHECKING SENSOR', 'is-listening');
    if (typeof window.startFingerprintScanPolling !== 'function') {
      setFingerprintStatus('UNAVAILABLE', 'is-error');
      toast('Fingerprint scanning is unavailable because the scan client did not load.');
      return;
    }
    var sessionStartedAt = new Date().toISOString();
    window.fingerprintApi('roster?section_id=' + encodeURIComponent(String(sectionId))).then(function (result) {
      (result.roster || []).forEach(function (entry) {
        if (entry.fingerprint_id) KIOSK_FINGERPRINTS_BY_ID.set(String(entry.fingerprint_id), entry);
        if (entry.device_id && entry.sensor_slot) {
          KIOSK_FINGERPRINTS_BY_SLOT.set(
            String(entry.device_id) + ':' + String(entry.sensor_slot),
            entry
          );
        }
      });
    }).catch(function (error) {
      toast('Could not preload the fingerprint roster: ' + (error && error.message ? error.message : 'unknown API error'));
    });
    KIOSK_FINGERPRINT_STOP = window.startFingerprintScanPolling(function (event) {
      handleKioskFingerprintEvent(event);
    }, function (error) {
      toast('Fingerprint scan listener unavailable: ' + (error && error.message ? error.message : 'unknown API error'));
    }, {
      intervalMs: 400,
      sectionId: String(sectionId),
      since: sessionStartedAt
    }, function () {
      updateKioskFingerprintConnectionStatus();
    });
    if (typeof window.startFingerprintDeviceStatusPolling === 'function') {
      KIOSK_DEVICE_STATUS_STOP = window.startFingerprintDeviceStatusPolling(function (devices) {
        updateKioskFingerprintConnectionStatus(devices);
      }, function (error) {
        KIOSK_DEVICE_STATUSES = [];
        updateKioskFingerprintConnectionStatus();
        toast('Fingerprint device status unavailable: ' + (error && error.message ? error.message : 'unknown API error'));
      }, 5000);
    }
  }

  function handleKioskFingerprintEvent(event) {
    if (!CURRENT_KIOSK_ASSIGNMENT || !event) return;
    var response = event.response || {};
    var activeSectionId = CURRENT_KIOSK_ASSIGNMENT.section_id;
    if (event.student_id && response.section_id && activeSectionId &&
      String(response.section_id) !== String(activeSectionId)) {
      return;
    }
    var activeAssignmentId = CURRENT_KIOSK_ASSIGNMENT.id || CURRENT_KIOSK_ASSIGNMENT.assignment_id;
    if (response.assignment_id &&
      String(response.assignment_id) !== String(activeAssignmentId)) {
      return;
    }

    var slotEntry = event.device_id && event.sensor_slot
      ? KIOSK_FINGERPRINTS_BY_SLOT.get(String(event.device_id) + ':' + String(event.sensor_slot))
      : null;
    if (!slotEntry && response.fingerprint_id) {
      slotEntry = KIOSK_FINGERPRINTS_BY_ID.get(String(response.fingerprint_id));
    }
    response = Object.assign({
      student_name: slotEntry && slotEntry.student_name,
      student_id: slotEntry && slotEntry.student_ext_id,
      section_id: slotEntry && slotEntry.section_id,
      section_name: slotEntry && slotEntry.section_name,
      grade_level: slotEntry && slotEntry.grade_level,
      fingerprint_id: slotEntry && slotEntry.fingerprint_id,
    }, response);

    var pad = $('#kiosk-fp-pad');
    var resultPanel = $('#kiosk-fp-result');
    var nameEl = $('#kiosk-fp-result-name');
    var messageEl = $('#kiosk-fp-result-message');
    var details = $('#kiosk-fp-result-details');
    var studentIdEl = $('#kiosk-fp-student-id');
    var gradeSectionEl = $('#kiosk-fp-grade-section');
    var attendanceStatusEl = $('#kiosk-fp-attendance-status');
    var timestampEl = $('#kiosk-fp-timestamp');
    var methodEl = $('#kiosk-fp-method');
    var instruction = $('#kiosk-fp-instruction-text');
    var fingerprintCard = $('#kiosk-fingerprint-card');
    if (!resultPanel || !pad) return;

    var eventTime = response.scanned_at || event.created_at || new Date();
    var time = response.time
      ? formatKioskCheckinTime(response.time)
      : PHT.formatPHT(eventTime, { hour: 'numeric', minute: '2-digit', second: '2-digit' });
    var date = response.date || PHT.getPhilippineDate(eventTime);
    var timestamp = [date, time].filter(Boolean).join(' · ');
    var studentName = response.student_name || 'Student';
    var grade = response.grade_level ? String(response.grade_level) : '';
    if (grade && grade.toLowerCase().indexOf('grade') < 0) grade = 'Grade ' + grade;
    var gradeSection = [grade, response.section_name || ''].filter(Boolean).join(' / ') || 'Not available';
    var isProcessing = event.status === 'processing' || response.processing === true;
    var isSensorError = response.scan_reason === 'sensor_error';
    var isUnregistered = response.unregistered_fingerprint === true ||
      (!isSensorError && (event.scan_status === 'failed' || !event.student_id ||
        response.scan_failed === true));

    pad.hidden = true;
    resultPanel.hidden = false;
    if (KIOSK_FEEDBACK_RESET_TIMER) clearTimeout(KIOSK_FEEDBACK_RESET_TIMER);
    KIOSK_FEEDBACK_RESET_TIMER = null;

    if (isUnregistered) {
      removeKioskPendingCheckin(event.event_id);
      if (nameEl) nameEl.hidden = true;
      if (details) details.hidden = true;
      if (messageEl) messageEl.textContent = 'Warning: Unregistered Fingerprint';
      if (instruction) instruction.textContent = 'Your fingerprint is not registered in the system. Please register first or notify your teacher.';
      if (fingerprintCard) fingerprintCard.classList.add('has-unregistered-fingerprint');
      resultPanel.classList.add('is-unregistered');
      setFingerprintStatus('UNREGISTERED', 'is-error');
      setKioskFeedback('fingerprint_unregistered');
      KIOSK_FEEDBACK_RESET_TIMER = setTimeout(resetKioskFingerprintFeedback, 3500);
      return;
    }

    if (isSensorError) {
      removeKioskPendingCheckin(event.event_id);
      if (nameEl) nameEl.hidden = true;
      if (details) details.hidden = true;
      var scanError = response.error || 'Fingerprint scan failed. Please try again.';
      if (messageEl) messageEl.textContent = scanError;
      if (instruction) instruction.textContent = 'Place your finger firmly on the scanner and try again.';
      setFingerprintStatus('SCAN ERROR', 'is-error');
      setKioskFeedback('fingerprint_unrecognized', 'Fingerprint Scan Failed', scanError);
      KIOSK_FEEDBACK_RESET_TIMER = setTimeout(resetKioskFingerprintFeedback, 3500);
      return;
    }

    if (fingerprintCard) fingerprintCard.classList.remove('has-unregistered-fingerprint');
    resultPanel.classList.remove('is-unregistered');
    if (isProcessing) {
      if (nameEl) {
        nameEl.textContent = studentName;
        nameEl.hidden = false;
      }
      if (studentIdEl) studentIdEl.textContent = response.student_id || 'Not available';
      if (gradeSectionEl) gradeSectionEl.textContent = gradeSection;
      if (attendanceStatusEl) attendanceStatusEl.textContent = 'Recording...';
      if (timestampEl) timestampEl.textContent = timestamp || 'Not available';
      if (methodEl) methodEl.textContent = 'Fingerprint';
      if (details) details.hidden = false;
      if (messageEl) messageEl.textContent = 'Fingerprint recognized';
      if (instruction) instruction.textContent = 'Saving attendance for ' + studentName + '...';
      setFingerprintStatus('VERIFYING', 'is-scanning');
      setKioskFeedback('fingerprint_processing', 'Fingerprint recognized: ' + studentName, 'Saving attendance for this class...');
      rememberKioskCheckin(Object.assign({}, response, { created_at: eventTime }), 'Fingerprint', event, true);
      return;
    }

    if (nameEl) {
      nameEl.textContent = studentName;
      nameEl.hidden = false;
    }
    var fpPhoto = $('#kiosk-fp-photo');
    if (fpPhoto) {
      var fpPhotoUrl = resolveStudentPhotoUrl(response);
      fpPhoto.innerHTML = renderAvatarHtml(fpPhotoUrl, studentName, 'kiosk-result-photo');
    }
    if (studentIdEl) studentIdEl.textContent = response.student_id || 'Not available';
    if (gradeSectionEl) gradeSectionEl.textContent = gradeSection;
    if (attendanceStatusEl) attendanceStatusEl.textContent = response.status || 'Not available';
    if (timestampEl) timestampEl.textContent = timestamp || 'Not available';
    if (methodEl) methodEl.textContent = 'Fingerprint';
    if (details) details.hidden = false;

    if (response.already_recorded) {
      var fpDupPayload = Object.assign({}, response, { created_at: eventTime });
      var fpDupCheckin = rememberKioskCheckin(fpDupPayload, 'Fingerprint', event, false) ||
        normalizeKioskCheckin(fpDupPayload, 'Fingerprint');
      if (messageEl) messageEl.textContent = 'Already Recorded';
      if (instruction) instruction.textContent = 'This student already has an attendance record for this session.';
      setFingerprintStatus('ALREADY RECORDED', '');
      setKioskFeedback(
        'fingerprint_duplicate',
        studentName + ' — Already Recorded',
        'Attendance status: ' + (response.status || 'Recorded') + ' · Time: ' + (timestamp || time),
        fpDupCheckin
      );
    } else if (response.success) {
      var fpOkPayload = Object.assign({}, response, { created_at: eventTime });
      var fpOkCheckin = rememberKioskCheckin(fpOkPayload, 'Fingerprint', event, false) ||
        normalizeKioskCheckin(fpOkPayload, 'Fingerprint');
      if (messageEl) messageEl.textContent = 'Attendance Recorded';
      if (instruction) instruction.textContent = 'Fingerprint verified and attendance recorded.';
      setFingerprintStatus('VERIFIED', 'is-verified');
      setKioskFeedback(
        'fingerprint_success',
        'Attendance recorded for ' + studentName + ' at ' + (timestamp || time),
        'Attendance status: ' + (response.status || 'Present'),
        fpOkCheckin
      );
    } else {
      removeKioskPendingCheckin(event.event_id);
      var errorMessage = response.error || response.message || 'Attendance could not be recorded. Please contact the teacher.';
      if (messageEl) messageEl.textContent = errorMessage;
      if (instruction) instruction.textContent = 'Fingerprint matched, but attendance was not recorded.';
      setFingerprintStatus('SCAN ERROR', 'is-error');
      setKioskFeedback('fingerprint_unrecognized', 'Attendance Not Recorded', errorMessage);
    }

    KIOSK_FEEDBACK_RESET_TIMER = setTimeout(resetKioskFingerprintFeedback, 4500);
  }

  function attendanceDate(record) {
    if (record.date) return String(record.date).slice(0, 10);
    if (record.created_at) return PHT.getPhilippineDate(record.created_at);
    return dstr(new Date());
  }

  function findStudentProfileForCheckin(record) {
    record = record || {};
    var student = record.students || {};
    var dbId = record.student_db_id || student.id ||
      (typeof record.student_id === 'number' ? record.student_id : null);
    var extId = record.student_ext_id || student.student_id ||
      (record.record && record.record.student_id) || record.student_id || '';
    return (MY_STUDENTS || []).filter(function (s) {
      return (dbId !== null && dbId !== undefined && String(s.id) === String(dbId)) ||
        (extId && String(s.student_id) === String(extId));
    })[0] || null;
  }

  function normalizeKioskCheckin(record, methodOverride) {
    record = record || {};
    var student = record.students || {};
    var profile = findStudentProfileForCheckin(record) || {};
    var section = Array.isArray(student.sections) ? student.sections[0] || {} : student.sections || {};
    var gradeLevel = record.grade_level || section.grade_level || profile.grade_level ||
      (CURRENT_KIOSK_ASSIGNMENT && CURRENT_KIOSK_ASSIGNMENT.grade_level) || '';
    if (gradeLevel && String(gradeLevel).toLowerCase().indexOf('grade') < 0) {
      gradeLevel = 'Grade ' + gradeLevel;
    }
    var sectionName = record.section_name || section.name || profile.section_name ||
      (CURRENT_KIOSK_ASSIGNMENT && CURRENT_KIOSK_ASSIGNMENT.section_name) || '';
    var checkinTime = record.time_in || record.time || '';
    var displayTime = checkinTime ? formatKioskCheckinTime(checkinTime) : '';
    var createdAt = record.created_at;
    if (!displayTime && createdAt) {
      displayTime = PHT.formatPHT(createdAt, { hour: 'numeric', minute: '2-digit', second: '2-digit' });
    }
    var dateStr = attendanceDate(record);
    var photoUrl = resolveStudentPhotoUrl(record) || profile.face_image_url || profile.photo_url || null;
    var faceRegistered = Boolean(
      record.face_registered || student.face_registered || profile.face_registered || photoUrl
    );
    var fingerprintRegistered = Boolean(
      record.fingerprint_registered || student.fingerprint_registered || profile.fingerprint_registered
    );
    return {
      studentDbId: record.student_db_id || student.id || profile.id || null,
      studentName: record.student_name || record.student_full_name || student.full_name || profile.full_name || 'Student',
      studentId: record.student_ext_id || student.student_id || profile.student_id ||
        (record.record && record.record.student_id) || record.student_id || 'Not available',
      gender: record.gender || student.gender || profile.gender || 'Not specified',
      faceImageUrl: photoUrl,
      faceRegistered: faceRegistered,
      fingerprintRegistered: fingerprintRegistered,
      gradeLevel: gradeLevel || 'Not specified',
      sectionName: sectionName || 'Not specified',
      gradeSection: [gradeLevel, sectionName].filter(Boolean).join(' — ') || 'Not available',
      subjectName: record.subject_name || (CURRENT_KIOSK_ASSIGNMENT && CURRENT_KIOSK_ASSIGNMENT.subject_name) || '—',
      timeDisplay: displayTime || '—',
      timestamp: [dateStr, displayTime].filter(Boolean).join(' · ') || 'Not available',
      status: record.status || 'Recorded',
      method: methodOverride || record.method || 'Fingerprint',
      date: dateStr,
      assignmentId: record.assignment_id || (record.record && record.record.assignment_id) ||
        (CURRENT_KIOSK_ASSIGNMENT && (CURRENT_KIOSK_ASSIGNMENT.id || CURRENT_KIOSK_ASSIGNMENT.assignment_id)) || '',
    };
  }

  function openKioskStudentInfoModal(checkin) {
    if (!checkin) return;
    var profile = findStudentProfileForCheckin({
      student_db_id: checkin.studentDbId,
      student_ext_id: checkin.studentId,
      student_id: checkin.studentId
    }) || {};
    var photoUrl = checkin.faceImageUrl || profile.face_image_url || profile.photo_url || null;
    var fullName = checkin.studentName || profile.full_name || 'Student';
    var gender = checkin.gender && checkin.gender !== 'Not specified'
      ? checkin.gender
      : (profile.gender || 'Not specified');
    var gradeLevel = checkin.gradeLevel && checkin.gradeLevel !== 'Not specified'
      ? checkin.gradeLevel
      : (profile.grade_level ? ('Grade ' + String(profile.grade_level).replace(/^grade\s*/i, '')) : 'Not specified');
    var sectionName = checkin.sectionName && checkin.sectionName !== 'Not specified'
      ? checkin.sectionName
      : (profile.section_name || 'Not specified');
    var faceRegOk = Boolean(checkin.faceRegistered || profile.face_registered || photoUrl);
    var fpRegOk = Boolean(checkin.fingerprintRegistered || profile.fingerprint_registered);

    $('#dt').textContent = 'Student Information';
    dialogCallback = null;
    DF.innerHTML =
      '<div class="att-detail-header">' +
      renderAvatarHtml(photoUrl, fullName, 'att-detail-photo') +
      '<div>' +
      '<h3 style="margin:0 0 .25rem;font-size:1.15rem">' + e(fullName) + '</h3>' +
      '<p class="mut" style="margin:0 0 .35rem">Student ID: <b>' + e(checkin.studentId || '—') + '</b> · ' + e(gender) + '</p>' +
      '<div style="display:flex;gap:.35rem;flex-wrap:wrap">' +
      bd(faceRegOk ? 'Face Registered' : 'Face Not Registered') +
      bd(fpRegOk ? 'Fingerprint Registered' : 'Fingerprint Not Registered') +
      '</div>' +
      '</div>' +
      '</div>' +
      '<div class="att-detail-grid">' +
      '<div class="att-detail-item"><span>Grade Level</span><strong>' + e(gradeLevel) + '</strong></div>' +
      '<div class="att-detail-item"><span>Section</span><strong>' + e(sectionName) + '</strong></div>' +
      '<div class="att-detail-item"><span>Subject</span><strong>' + e(checkin.subjectName || '—') + '</strong></div>' +
      '<div class="att-detail-item"><span>Date (Asia/Manila)</span><strong>' + e(checkin.date || '—') + '</strong></div>' +
      '<div class="att-detail-item"><span>Check-in Time (Asia/Manila)</span><strong>' + e(checkin.timeDisplay || '—') + '</strong></div>' +
      '<div class="att-detail-item"><span>Attendance Status</span><strong>' + bd(checkin.status || 'Present') + '</strong></div>' +
      '<div class="att-detail-item"><span>Verification Method</span><strong>' + e(checkin.method || '—') + '</strong></div>' +
      '<div class="att-detail-item"><span>Face Biometrics</span><strong>' + e(faceRegOk ? 'Registered' : 'Not registered') + '</strong></div>' +
      '<div class="att-detail-item"><span>Fingerprint Biometrics</span><strong>' + e(fpRegOk ? 'Registered' : 'Not registered') + '</strong></div>' +
      '</div>' +
      '<div class="dact"><button type="button" class="btn" data-x style="padding:.5rem 1rem">Close</button></div>';
    DG.showModal();
  }

  function renderKioskRecentCheckins() {
    var list = $('#kiosk-recent-checkins');
    var empty = $('#kiosk-recent-empty');
    if (!list || !empty) return;
    if (!KIOSK_RECENT_CHECKINS.length) {
      list.innerHTML = '';
      empty.hidden = false;
      return;
    }
    empty.hidden = true;
    list.innerHTML = KIOSK_RECENT_CHECKINS.map(function (checkin, idx) {
      var statusCls = String(checkin.status || '').toLowerCase() === 'late' ? 'is-late' : 'is-present';
      var methodCls = checkin.method === 'Facial Recognition' ? 'is-face' : 'is-fingerprint';
      return '<li class="kiosk-checkin-item is-clickable" data-kiosk-idx="' + idx + '" tabindex="0" role="button" aria-label="View info for ' + e(checkin.studentName) + '">' +
        '<div class="kiosk-checkin-left">' +
        renderAvatarHtml(checkin.faceImageUrl, checkin.studentName, 'kiosk-checkin-avatar') +
        '<div class="kiosk-checkin-main"><strong>' + e(checkin.studentName) + '</strong>' +
        '<span>ID: ' + e(checkin.studentId) + ' · ' + e(checkin.gradeSection) + '</span>' +
        '<span style="font-size:0.75rem;color:#475569">' + e(checkin.date) + ' · ' + e(checkin.timeDisplay) + ' (PHT)</span></div>' +
        '</div>' +
        '<div class="kiosk-checkin-meta">' +
        '<div class="kiosk-checkin-badges">' +
        '<span class="kiosk-status-tag ' + statusCls + '">' + e(checkin.status) + '</span>' +
        '<span class="kiosk-method-badge ' + methodCls + '">' + e(checkin.method) + '</span>' +
        '<button type="button" class="kiosk-view-info-btn" data-kiosk-view="' + idx + '">View Info</button>' +
        '</div>' +
        '</div></li>';
    }).join('');
  }

  function rememberKioskCheckin(record, methodOverride, event, pending) {
    record = Object.assign({}, record || {});
    if (event && !record.assignment_id && event.response && event.response.assignment_id) {
      record.assignment_id = event.response.assignment_id;
    }
    var checkin = normalizeKioskCheckin(record, methodOverride);
    checkin.eventId = event && event.event_id ? String(event.event_id) : '';
    checkin.pending = Boolean(pending);
    if (pending) checkin.status = 'Recording...';
    var existingIndex = checkin.eventId
      ? KIOSK_RECENT_CHECKINS.findIndex(function (existing) { return existing.eventId === checkin.eventId; })
      : -1;
    if (existingIndex >= 0) {
      checkin.dedupeKey = KIOSK_RECENT_CHECKINS[existingIndex].dedupeKey;
      KIOSK_RECENT_CHECKINS[existingIndex] = checkin;
      renderKioskRecentCheckins();
      return checkin;
    }
    var key = [checkin.studentId, checkin.date, checkin.assignmentId].join('|');
    if (KIOSK_SEEN_CHECKINS[key]) return null;
    KIOSK_SEEN_CHECKINS[key] = true;
    checkin.dedupeKey = key;
    KIOSK_RECENT_CHECKINS.unshift(checkin);
    if (KIOSK_RECENT_CHECKINS.length > 8) KIOSK_RECENT_CHECKINS.length = 8;
    renderKioskRecentCheckins();
    return checkin;
  }

  function removeKioskPendingCheckin(eventId) {
    if (!eventId) return;
    var index = KIOSK_RECENT_CHECKINS.findIndex(function (checkin) {
      return checkin.eventId === String(eventId) && checkin.pending;
    });
    if (index < 0) return;
    var removed = KIOSK_RECENT_CHECKINS.splice(index, 1)[0];
    if (removed.dedupeKey) delete KIOSK_SEEN_CHECKINS[removed.dedupeKey];
    renderKioskRecentCheckins();
  }

  function startKioskAttendancePolling(assignmentId) {
    if (KIOSK_ATTENDANCE_STOP) KIOSK_ATTENDANCE_STOP();
    if (KIOSK_ATTENDANCE_TIMER) clearTimeout(KIOSK_ATTENDANCE_TIMER);

    if (!assignmentId) {
      setKioskCameraStatus('ASSIGNMENT REQUIRED', 'is-error');
      toast('Camera check-ins require a selected class assignment.');
      return;
    }
    var stopped = false;
    var firstPoll = true;
    var reportedError = false;
    var camConnected = false;
    var camFrameOnline = false;
    var camImageLoaded = false;
    var camEnabled = true;
    var camResumePending = false;
    var kioskStartedAt = Date.now();
    setKioskCameraStatus('CONNECTING CAMERA', '');

    function renderKioskCameraStatus() {
      if (!camEnabled) {
        setKioskCameraStatus('CAMERA OFF', '');
        return;
      }
      if (camFrameOnline && camImageLoaded) {
        setKioskCameraStatus('CAMERA LIVE', 'is-listening');
      } else if (camFrameOnline) {
        setKioskCameraStatus('VIDEO CONNECTING', 'is-listening');
      } else if (camConnected) {
        setKioskCameraStatus('CONNECTED · NO VIDEO', 'is-error');
      } else if ((Date.now() - kioskStartedAt) >= 3000) {
        setKioskCameraStatus('CAMERA OFFLINE', 'is-error');
      } else {
        setKioskCameraStatus('CONNECTING CAMERA', '');
      }
    }

    function resetKioskCameraFeedback() {
      if (KIOSK_CAM_FEEDBACK_TIMER) {
        clearTimeout(KIOSK_CAM_FEEDBACK_TIMER);
        KIOSK_CAM_FEEDBACK_TIMER = null;
      }
      var camResult = $('#kiosk-cam-result');
      var camPhoto = $('#kiosk-cam-result-photo');
      var camName = $('#kiosk-cam-result-name');
      var camMsg = $('#kiosk-cam-result-message');
      var camMeta = $('#kiosk-cam-result-meta');
      if (camPhoto) camPhoto.innerHTML = '';
      if (camName) camName.textContent = '';
      if (camMsg) camMsg.textContent = '';
      if (camMeta) camMeta.textContent = '';
      if (camResult) {
        camResult.hidden = true;
        camResult.classList.remove('is-unregistered');
      }
      renderKioskCameraStatus();
      setKioskFeedback('standby');
    }

    function handleKioskCameraEvent(evt) {
      if (!evt || stopped || !camEnabled) return;
      var camResult = $('#kiosk-cam-result');
      var camPhoto = $('#kiosk-cam-result-photo');
      var camName = $('#kiosk-cam-result-name');
      var camMsg = $('#kiosk-cam-result-message');
      var camMeta = $('#kiosk-cam-result-meta');

      if (KIOSK_CAM_FEEDBACK_TIMER) {
        clearTimeout(KIOSK_CAM_FEEDBACK_TIMER);
        KIOSK_CAM_FEEDBACK_TIMER = null;
      }

      if (evt.type === 'unrecognized') {
        setKioskCameraStatus('UNRECOGNIZED', 'is-error');
        setKioskFeedback(
          'face_unregistered',
          'Warning: Unrecognized Face',
          'Warning: Unrecognized Face — Student face is not registered in the system.'
        );
        if (camResult) {
          camResult.hidden = false;
          camResult.classList.add('is-unregistered');
          if (camPhoto) camPhoto.innerHTML = '';
          if (camName) camName.textContent = 'Warning: Unrecognized Face';
          if (camMsg) camMsg.textContent = 'Student face is not registered in the system.';
          if (camMeta) camMeta.textContent = '';
        }
        KIOSK_CAM_FEEDBACK_TIMER = setTimeout(resetKioskCameraFeedback, 3500);
        return;
      }

      if (evt.type === 'scan_error') {
        setKioskCameraStatus('SCAN ERROR', 'is-error');
        setKioskFeedback('face_fail', 'Attendance Not Recorded', evt.message || 'Unable to record attendance.');
        KIOSK_CAM_FEEDBACK_TIMER = setTimeout(resetKioskCameraFeedback, 3500);
        return;
      }

      if (evt.type === 'recognized') {
        var displayTime = evt.time
          ? formatKioskCheckinTime(evt.time)
          : PHT.formatPHT(evt.created_at || new Date(), { hour: 'numeric', minute: '2-digit', second: '2-digit' });
        var displayDate = evt.date || PHT.getPhilippineDate(evt.created_at || new Date());
        var timestamp = [displayDate, displayTime].filter(Boolean).join(' · ');
        var grade = evt.grade_level ? String(evt.grade_level) : '';
        if (grade && grade.toLowerCase().indexOf('grade') < 0) grade = 'Grade ' + grade;
        var gradeSection = [grade, evt.section_name || ''].filter(Boolean).join(' — ') || 'Assigned Class';

        var camPayload = {
          student_db_id: evt.student_db_id,
          student_ext_id: evt.student_id,
          student_id: evt.student_id,
          student_name: evt.student_name,
          gender: evt.gender,
          face_registered: evt.face_registered !== undefined ? evt.face_registered : true,
          fingerprint_registered: evt.fingerprint_registered,
          section_name: evt.section_name,
          grade_level: evt.grade_level,
          face_image_url: evt.face_image_url || evt.photo_url,
          status: evt.status || 'Present',
          time_in: evt.time,
          date: displayDate,
          method: 'Facial Recognition',
          assignment_id: evt.assignment_id
        };
        var camCheckin = rememberKioskCheckin(camPayload, 'Facial Recognition') ||
          normalizeKioskCheckin(camPayload, 'Facial Recognition');

        setKioskCameraStatus(evt.already_recorded ? 'ALREADY RECORDED' : 'VERIFIED', evt.already_recorded ? '' : 'is-verified');
        setKioskFeedback(
          evt.already_recorded ? 'face_duplicate' : 'face_success',
          (evt.already_recorded ? 'Already Recorded: ' : 'Attendance Recorded: ') + (camCheckin.studentName || 'Student'),
          (camCheckin.status || 'Present') + ' · ' + timestamp + ' · Facial Recognition',
          camCheckin
        );

        if (camResult) {
          camResult.hidden = false;
          camResult.classList.remove('is-unregistered');
          if (camPhoto) {
            camPhoto.innerHTML = renderAvatarHtml(
              camCheckin.faceImageUrl,
              camCheckin.studentName,
              'kiosk-result-photo'
            );
          }
          if (camName) camName.textContent = camCheckin.studentName || 'Student';
          if (camMsg) camMsg.textContent = (evt.already_recorded ? 'Already Recorded · ' : '') + (camCheckin.status || 'Present');
          if (camMeta) {
            camMeta.textContent = [camCheckin.studentId || '', gradeSection, timestamp].filter(Boolean).join(' · ');
          }
        }

        KIOSK_CAM_FEEDBACK_TIMER = setTimeout(resetKioskCameraFeedback, 4500);
      }
    }

    var camStreamImg = $('#kiosk-cam-stream');
    var camViewport = $('#kiosk-cam-viewport');
    var camToggleButton = $('#kiosk-camera-toggle');
    var camPowerState = $('#kiosk-camera-power-state');
    var camPlaceholder = $('#kiosk-camera-placeholder');
    var camPlaceholderText = $('#kiosk-camera-placeholder-text');
    var camRetryButton = $('#kiosk-camera-retry');
    var camInstruction = $('#kiosk-camera-instruction');
    var camEventsTimer = null;
    var camEventsStopped = false;
    var camSessionStartedAt = new Date().toISOString();
    var lastEventSeq = 0;
    var camStreamPending = false;
    var camStreamRetryAt = 0;
    var camEventsGeneration = 0;
    var camStreamGeneration = 0;
    var camCommandGeneration = 0;
    var camCommandBusy = false;
    var camEventsController = null;
    var camStreamTokenController = null;
    var camCommandController = null;

    function renderKioskCameraToggle() {
      if (camToggleButton) {
        camToggleButton.setAttribute('aria-pressed', String(camEnabled));
        camToggleButton.setAttribute('aria-label', camEnabled ? 'Hide camera' : 'Show camera');
        camToggleButton.setAttribute('aria-busy', String(camCommandBusy));
        camToggleButton.disabled = camCommandBusy;
        camToggleButton.title = camEnabled ? 'Hide camera' : 'Show camera';
        camToggleButton.innerHTML = camEnabled
          ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/></svg>'
          : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 3l18 18"/><path d="M10.6 10.6a2 2 0 0 0 2.8 2.8"/><path d="M9.9 5.1A10.4 10.4 0 0 1 12 5c6.5 0 10 7 10 7a11.8 11.8 0 0 1-3.1 3.9M6.2 6.2C3.5 7.8 2 12 2 12s3.5 7 10 7a10.6 10.6 0 0 0 4.1-.8"/></svg>';
      }
      if (camPowerState) camPowerState.textContent = camEnabled ? 'Camera On' : 'Camera Off';
      if (camRetryButton) camRetryButton.disabled = camCommandBusy;
      if (camViewport) camViewport.classList.toggle('is-camera-off', !camEnabled);
      if (camInstruction) {
        camInstruction.textContent = camEnabled
          ? 'The ESP32-CAM is listening for a recognized student.'
          : 'Turn on the camera to scan.';
      }
    }

    function showKioskCameraPlaceholder(message, showRetry) {
      if (camPlaceholder) {
        camPlaceholder.hidden = false;
        camPlaceholder.classList.toggle('is-error', Boolean(showRetry));
      }
      if (camPlaceholderText) camPlaceholderText.textContent = message;
      if (camRetryButton) camRetryButton.hidden = !showRetry;
    }

    function hideKioskCameraPlaceholder() {
      if (camPlaceholder) {
        camPlaceholder.hidden = true;
        camPlaceholder.classList.remove('is-error');
      }
      if (camRetryButton) camRetryButton.hidden = true;
    }

    function sendKioskCameraCommand(command) {
      camCommandGeneration += 1;
      var commandGeneration = camCommandGeneration;
      if (camCommandController) camCommandController.abort();
      var controller = typeof AbortController === 'function' ? new AbortController() : null;
      camCommandController = controller;
      camCommandBusy = true;
      renderKioskCameraToggle();
      var options = {
        method: 'POST',
        body: JSON.stringify({ command: command, assignment_id: Number(assignmentId) })
      };
      if (controller) options.signal = controller.signal;
      return cameraApi('devices/' + encodeURIComponent(CAMERA_DEVICE_ID) + '/commands', options).then(function (response) {
        if (commandGeneration !== camCommandGeneration) return null;
        if (!response || response.ok !== true) throw new Error('The camera did not confirm the requested mode.');
        return response;
      }).finally(function () {
        if (commandGeneration === camCommandGeneration) {
          camCommandController = null;
          camCommandBusy = false;
          renderKioskCameraToggle();
        }
      });
    }

    function stopKioskStream() {
      camStreamGeneration += 1;
      if (camStreamTokenController) {
        camStreamTokenController.abort();
        camStreamTokenController = null;
      }
      if (camStreamImg) {
        camStreamImg.removeAttribute('src');
        camStreamImg.style.display = 'none';
      }
      camStreamPending = false;
      camImageLoaded = false;
      if (camViewport) camViewport.classList.remove('has-live-stream');
    }

    function attachKioskStream() {
      if (!camStreamImg || camEventsStopped || !camEnabled || camStreamPending || Date.now() < camStreamRetryAt) return;
      camStreamPending = true;
      var streamGeneration = ++camStreamGeneration;
      var controller = typeof AbortController === 'function' ? new AbortController() : null;
      camStreamTokenController = controller;
      var tok = getCameraAuthToken();
      var requestOptions = {
        method: 'POST',
        headers: tok ? { Authorization: tok } : {},
      };
      if (controller) requestOptions.signal = controller.signal;
      showKioskCameraPlaceholder('Connecting to camera…', false);
      fetch('/api/camera/stream-token?deviceId=' + encodeURIComponent(CAMERA_DEVICE_ID), requestOptions)
        .then(function (res) {
          if (!res.ok) throw new Error('Unable to get camera stream access.');
          return res.json();
        })
        .then(function (data) {
          if (streamGeneration !== camStreamGeneration || !camEnabled || camEventsStopped) return;
          camStreamTokenController = null;
          if (camStreamImg && data && data.stream_token) {
            camStreamImg.src = '/api/camera/stream?deviceId=' + encodeURIComponent(CAMERA_DEVICE_ID) +
              '&stream_token=' + encodeURIComponent(data.stream_token) + '&t=' + Date.now();
          } else {
            throw new Error('The camera stream could not be started.');
          }
        })
        .catch(function (error) {
          if (streamGeneration !== camStreamGeneration || !camEnabled || camEventsStopped) return;
          camStreamTokenController = null;
          camStreamPending = false;
          camStreamRetryAt = Date.now() + 2000;
          showKioskCameraPlaceholder(
            error && error.name === 'AbortError'
              ? 'Connecting to camera…'
              : 'Unable to connect to the camera. Check the ESP32-CAM and retry.',
            !(error && error.name === 'AbortError')
          );
        });
    }

    if (camStreamImg) {
      camStreamImg.onload = function () {
        if (!camEventsStopped && camEnabled) {
          camStreamPending = false;
          camStreamRetryAt = 0;
          camImageLoaded = true;
          camStreamImg.style.display = 'block';
          if (camViewport) camViewport.classList.add('has-live-stream');
          hideKioskCameraPlaceholder();
          if (!KIOSK_CAM_FEEDBACK_TIMER) renderKioskCameraStatus();
          if (camResumePending) {
            camResumePending = false;
            sendKioskCameraCommand('attendance').then(function () {
              if (!camEnabled || camEventsStopped) return;
              if (!KIOSK_CAM_FEEDBACK_TIMER) renderKioskCameraStatus();
            }).catch(function () {
              if (!camEnabled || camEventsStopped) return;
              showKioskCameraPlaceholder(
                'Camera connected, but facial recognition could not start. Retry to reconnect.',
                true
              );
              setKioskCameraStatus('SCAN PAUSED', 'is-error');
            });
          }
        }
      };
      camStreamImg.onerror = function () {
        if (!camEventsStopped && camEnabled) {
          camStreamPending = false;
          camStreamRetryAt = Date.now() + 2000;
          camImageLoaded = false;
          camStreamImg.style.display = 'none';
          if (camViewport) camViewport.classList.remove('has-live-stream');
          showKioskCameraPlaceholder(
            'The camera feed is unavailable. Check the ESP32-CAM and retry.',
            true
          );
          if (!KIOSK_CAM_FEEDBACK_TIMER) renderKioskCameraStatus();
        }
      };
    }

    function pollCameraEvents() {
      if (camEventsStopped || stopped || !camEnabled) return;
      var pollGeneration = camEventsGeneration;
      if (document.hidden) {
        camEventsTimer = setTimeout(pollCameraEvents, 1200);
        return;
      }
      var controller = typeof AbortController === 'function' ? new AbortController() : null;
      camEventsController = controller;
      var requestOptions = controller ? { signal: controller.signal } : {};
      cameraApi(
        'devices/' + encodeURIComponent(CAMERA_DEVICE_ID) +
        '/events?after_seq=' + lastEventSeq +
        '&since=' + encodeURIComponent(camSessionStartedAt),
        requestOptions
      ).then(function (res) {
        if (camEventsStopped || stopped || !camEnabled || pollGeneration !== camEventsGeneration) return;
        camConnected = Boolean(res && res.connected);
        camFrameOnline = Boolean(res && res.online);
        if (camFrameOnline) {
          if (!KIOSK_CAM_FEEDBACK_TIMER) {
            renderKioskCameraStatus();
          }
          if (res.online && camStreamImg && (!camStreamImg.getAttribute('src') || camStreamImg.style.display === 'none')) {
            attachKioskStream();
          }
        } else {
          stopKioskStream();
          showKioskCameraPlaceholder(
            'Camera offline. Check the ESP32-CAM connection and retry.',
            true
          );
          if (!KIOSK_CAM_FEEDBACK_TIMER) renderKioskCameraStatus();
        }
        (res && res.events ? res.events : []).forEach(function (evt) {
          if (evt.seq && evt.seq > lastEventSeq) lastEventSeq = evt.seq;
          handleKioskCameraEvent(evt);
        });
      }).catch(function () { }).then(function () {
        if (camEventsController === controller) camEventsController = null;
        if (!camEventsStopped && !stopped && camEnabled && pollGeneration === camEventsGeneration) {
          camEventsTimer = setTimeout(pollCameraEvents, 800);
        }
      });
    }
    pollCameraEvents();

    function setKioskCameraEnabled(enabled) {
      if (camEnabled === enabled || camEventsStopped) return;
      camEnabled = enabled;
      camEventsGeneration += 1;
      camResumePending = enabled;
      camStreamRetryAt = 0;
      if (camEventsTimer) {
        clearTimeout(camEventsTimer);
        camEventsTimer = null;
      }
      if (camEventsController) {
        camEventsController.abort();
        camEventsController = null;
      }
      if (KIOSK_CAM_FEEDBACK_TIMER) {
        clearTimeout(KIOSK_CAM_FEEDBACK_TIMER);
        KIOSK_CAM_FEEDBACK_TIMER = null;
      }
      var camResult = $('#kiosk-cam-result');
      if (camResult) {
        camResult.hidden = true;
        camResult.classList.remove('is-unregistered');
      }
      renderKioskCameraToggle();

      if (!enabled) {
        stopKioskStream();
        setKioskCameraStatus('CAMERA OFF', '');
        showKioskCameraPlaceholder('Camera is turned off. Turn it on to scan.', false);
        sendKioskCameraCommand('idle').catch(function () {
          if (!camEnabled && !camEventsStopped) {
            showKioskCameraPlaceholder('Could not confirm the camera is paused. Retry to send the stop command.', true);
          }
        });
        return;
      }

      camImageLoaded = false;
      camFrameOnline = false;
      camConnected = false;
      setKioskCameraStatus('CONNECTING CAMERA', '');
      showKioskCameraPlaceholder('Connecting to camera…', false);
      sendKioskCameraCommand('preview').then(function () {
        if (!camEnabled || camEventsStopped) return;
        pollCameraEvents();
        attachKioskStream();
      }).catch(function () {
        if (!camEnabled || camEventsStopped) return;
        showKioskCameraPlaceholder('Unable to reconnect to the camera. Retry to try again.', true);
        setKioskCameraStatus('CAMERA OFFLINE', 'is-error');
      });
    }

    if (camToggleButton) {
      camToggleButton.addEventListener('click', function () {
        setKioskCameraEnabled(!camEnabled);
      });
    }
    if (camRetryButton) {
      camRetryButton.addEventListener('click', function () {
        camStreamRetryAt = 0;
        if (!camEnabled) {
          sendKioskCameraCommand('idle').then(function () {
            if (!camEnabled) showKioskCameraPlaceholder('Camera is turned off. Turn it on to scan.', false);
          }).catch(function () {
            if (!camEnabled) showKioskCameraPlaceholder('Could not confirm the camera is paused. Retry to send the stop command.', true);
          });
          return;
        }
        camResumePending = true;
        stopKioskStream();
        showKioskCameraPlaceholder('Connecting to camera…', false);
        sendKioskCameraCommand('preview').then(function () {
          if (!camEnabled || camEventsStopped) return;
          attachKioskStream();
        }).catch(function () {
          if (!camEnabled || camEventsStopped) return;
          showKioskCameraPlaceholder('Unable to reconnect to the camera. Retry to try again.', true);
        });
      });
    }
    renderKioskCameraToggle();
    showKioskCameraPlaceholder('Connecting to camera…', false);
    sendKioskCameraCommand('attendance').then(function () {
      if (!camEventsStopped && camEnabled) attachKioskStream();
    }).catch(function () {
      if (!camEventsStopped && camEnabled) {
        showKioskCameraPlaceholder('Unable to start facial recognition. Retry to reconnect.', true);
        setKioskCameraStatus('CAMERA OFFLINE', 'is-error');
      }
    });

    KIOSK_CAMERA_STOP = function () {
      camEventsStopped = true;
      camEnabled = false;
      camEventsGeneration += 1;
      if (camEventsTimer) {
        clearTimeout(camEventsTimer);
        camEventsTimer = null;
      }
      if (camEventsController) {
        camEventsController.abort();
        camEventsController = null;
      }
      if (KIOSK_CAM_FEEDBACK_TIMER) {
        clearTimeout(KIOSK_CAM_FEEDBACK_TIMER);
        KIOSK_CAM_FEEDBACK_TIMER = null;
      }
      if (camCommandController) {
        camCommandController.abort();
        camCommandController = null;
      }
      if (camStreamImg) {
        stopKioskStream();
      }
      cameraApi('devices/' + encodeURIComponent(CAMERA_DEVICE_ID) + '/commands', {
        method: 'POST',
        keepalive: true,
        body: JSON.stringify({ command: 'idle' })
      }).catch(function () { });
      KIOSK_CAMERA_STOP = null;
    };

    function poll() {
      if (stopped) return;
      if (document.hidden) {
        KIOSK_ATTENDANCE_TIMER = setTimeout(poll, 1800);
        return;
      }

      var query = 'date=' + encodeURIComponent(PHT.getPhilippineDate()) +
        '&assignment_id=' + encodeURIComponent(assignmentId) +
        '&limit=20';
      apiJSON('attendance.php?' + query).then(function (records) {
        if (stopped) return;
        reportedError = false;
        (Array.isArray(records) ? records : []).forEach(function (record) {
          var isNew = !firstPoll;
          var checkin = rememberKioskCheckin(record);
          if (camEnabled && isNew && checkin && checkin.method === 'Facial Recognition') {
            setKioskCameraStatus('VERIFIED', 'is-verified');
            setKioskFeedback(
              'face_success',
              'Attendance recorded for ' + checkin.studentName,
              checkin.method + ' · ' + checkin.status + ' · ' + checkin.timestamp
            );
            if (KIOSK_FEEDBACK_RESET_TIMER) clearTimeout(KIOSK_FEEDBACK_RESET_TIMER);
            KIOSK_FEEDBACK_RESET_TIMER = setTimeout(function () {
              renderKioskCameraStatus();
              setKioskFeedback('standby');
            }, 3500);
          }
        });
        firstPoll = false;
      }).catch(function (error) {
        if (stopped) return;
        if (!reportedError) {
          toast('Attendance updates are temporarily unavailable: ' + error.message);
        }
        reportedError = true;
      }).then(function () {
        if (!stopped) KIOSK_ATTENDANCE_TIMER = setTimeout(poll, 1500);
      });
    }

    poll();
    KIOSK_ATTENDANCE_STOP = function () {
      stopped = true;
      if (KIOSK_ATTENDANCE_TIMER) {
        clearTimeout(KIOSK_ATTENDANCE_TIMER);
        KIOSK_ATTENDANCE_TIMER = null;
      }
      KIOSK_ATTENDANCE_STOP = null;
    };
  }

  function attendanceSessionApi(action, assignmentId, keepalive) {
    if (!assignmentId) return Promise.resolve(null);
    var headers = { 'Content-Type': 'application/json' };
    if (AUTH && AUTH.token) {
      headers['X-Session-Token'] = AUTH.token;
      headers['Authorization'] = 'Bearer ' + AUTH.token;
    }
    return fetch('/api/attendance/sessions/' + action, {
      method: 'POST',
      credentials: 'same-origin',
      keepalive: Boolean(keepalive),
      headers: headers,
      body: JSON.stringify({ assignment_id: Number(assignmentId) })
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (!res.ok) {
          throw new Error(data.error || ('Unable to ' + action + ' attendance session.'));
        }
        return data;
      });
    });
  }

  function openAttendanceKiosk(assignmentId) {
    var assignment = (AUTH.assignments || []).concat(SCHEDULES || []).filter(function (a) {
      return String(a.id) === String(assignmentId) || String(a.assignment_id) === String(assignmentId);
    })[0];

    if (!assignment && !assignmentId) {
      assignment = (AUTH.assignments || [])[0] || SCHEDULES[0];
    }

    if (!assignment && SCHEDULES.length) {
      assignment = SCHEDULES[0];
    }

    if (!assignment) {
      toast('Could not find schedule details.');
      return;
    }

    CURRENT_KIOSK_ASSIGNMENT = assignment;

    var daysVal = assignment.day || assignment.days || 'Monday - Friday';
    var startVal = assignment.start_time ? formatTime12(assignment.start_time) : 'Not set';
    var lateVal = assignment.late_after ? formatTime12(assignment.late_after) : 'Not set';
    var endVal = assignment.end_time ? formatTime12(assignment.end_time) : 'Not set';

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
      '<span class="kiosk-status-pill" id="kiosk-camera-status">CAMERA LISTENING</span>' +
      '</div>' +
      '<div class="kiosk-camera-viewport" id="kiosk-cam-viewport">' +
      '<img id="kiosk-cam-stream" class="kiosk-cam-stream" alt="Live ESP32-CAM sensor stream" style="display:none">' +
      '<div class="kiosk-camera-controls">' +
      '<span class="kiosk-camera-power-state" id="kiosk-camera-power-state">Camera On</span>' +
      '<button type="button" class="kiosk-camera-toggle" id="kiosk-camera-toggle" aria-pressed="true" aria-label="Hide camera" title="Hide camera">' +
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/></svg>' +
      '</button>' +
      '</div>' +
      '<div class="kiosk-camera-placeholder" id="kiosk-camera-placeholder" role="status" aria-live="polite" hidden>' +
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 2l20 20"/><path d="M10.6 10.6a2 2 0 0 0 2.8 2.8"/><path d="M9.9 5.1A10.4 10.4 0 0 1 12 5c6.5 0 10 7 10 7a11.8 11.8 0 0 1-3.1 3.9M6.2 6.2C3.5 7.8 2 12 2 12s3.5 7 10 7a10.6 10.6 0 0 0 4.1-.8"/></svg>' +
      '<p id="kiosk-camera-placeholder-text">Connecting to camera…</p>' +
      '<button type="button" class="kiosk-camera-retry" id="kiosk-camera-retry" hidden>Retry</button>' +
      '</div>' +
      '<div class="kiosk-reticle">' +
      '<span class="kiosk-corner kiosk-corner-tl"></span>' +
      '<span class="kiosk-corner kiosk-corner-tr"></span>' +
      '<span class="kiosk-corner kiosk-corner-bl"></span>' +
      '<span class="kiosk-corner kiosk-corner-br"></span>' +
      '<svg class="kiosk-face-avatar" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="12" cy="8" r="4"/><path d="M5 20c0-4 3.5-7 7-7s7 3 7 7"/></svg>' +
      '<div class="kiosk-scanline"></div>' +
      '</div>' +
      '<div class="kiosk-face-result" id="kiosk-cam-result" hidden aria-live="polite">' +
      '<div id="kiosk-cam-result-photo"></div>' +
      '<strong class="kiosk-fp-result-name" id="kiosk-cam-result-name"></strong>' +
      '<p class="kiosk-fp-result-message" id="kiosk-cam-result-message"></p>' +
      '<span id="kiosk-cam-result-meta" style="font-size:0.75rem;color:#a7f3d0"></span>' +
      '</div>' +
      '</div>' +
      '<div class="kiosk-card-footer">' +
      '<p class="kiosk-instruction-note">' +
      '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>' +
      '<span id="kiosk-camera-instruction">The ESP32-CAM is listening for a recognized student.</span>' +
      '</p>' +
      '<button type="button" class="btn flash-toggle kiosk-camera-flash" id="kiosk-camera-flash" aria-pressed="false">' +
      '<span>Flash: Off</span>' +
      '</button>' +
      '</div>' +
      '</div>' +

      '<!-- 2. Fingerprint Verification Placeholder -->' +
      '<div class="kiosk-card" id="kiosk-fingerprint-card">' +
      '<div class="kiosk-card-header">' +
      '<h4>' +
      '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 11v2M8 11a4 4 0 0 1 8 0v3a8 8 0 0 1-1 4M6 13v1a10 10 0 0 0 1 4M18 13v1a12 12 0 0 1-2 6M4 11a8 8 0 0 1 16 0"/></svg>' +
      'Fingerprint Verification' +
      '</h4>' +
      '<span class="kiosk-status-pill" id="kiosk-fp-status">SENSOR LISTENING</span>' +
      '</div>' +
      '<div class="kiosk-fp-viewport">' +
      '<div class="kiosk-fp-pad" id="kiosk-fp-pad">' +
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
      '<div class="kiosk-fp-result" id="kiosk-fp-result" hidden aria-live="polite">' +
      '<div id="kiosk-fp-photo"></div>' +
      '<strong class="kiosk-fp-result-name" id="kiosk-fp-result-name" hidden></strong>' +
      '<p class="kiosk-fp-result-message" id="kiosk-fp-result-message"></p>' +
      '<div class="kiosk-fp-result-details" id="kiosk-fp-result-details" hidden>' +
      '<div><span>Student ID</span><strong id="kiosk-fp-student-id"></strong></div>' +
      '<div><span>Grade / Section</span><strong id="kiosk-fp-grade-section"></strong></div>' +
      '<div><span>Attendance Status</span><strong id="kiosk-fp-attendance-status"></strong></div>' +
      '<div><span>Timestamp</span><strong id="kiosk-fp-timestamp"></strong></div>' +
      '<div><span>Verification Method</span><strong id="kiosk-fp-method">Fingerprint</strong></div>' +
      '</div>' +
      '</div>' +
      '</div>' +
      '<div class="kiosk-card-footer">' +
      '<p class="kiosk-instruction-note" aria-live="polite">' +
      '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>' +
      '<span id="kiosk-fp-instruction-text">Press your registered finger firmly onto the scanner glass.</span>' +
      '</p>' +
      '</div>' +
      '</div>' +
      '</div>' +

      '<!-- Attendance Feedback Messages Section -->' +
      '<div class="kiosk-feedback-card state-standby" id="kiosk-feedback-card">' +
      '<div class="kiosk-feedback-left">' +
      '<div class="kiosk-feedback-icon-box">' +
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/></svg>' +
      '</div>' +
      '<div id="kiosk-fb-avatar" hidden></div>' +
      '<div class="kiosk-feedback-text">' +
      '<h5 id="kiosk-fb-title">Ready for Attendance Verification</h5>' +
      '<p id="kiosk-fb-desc">System is ready. Please position face or place finger on sensor.</p>' +
      '<div class="kiosk-feedback-meta" id="kiosk-fb-meta" hidden></div>' +
      '</div>' +
      '</div>' +
      '<button type="button" class="kiosk-view-info-btn" id="kiosk-fb-view-btn" hidden>View Info</button>' +
      '</div>' +

      '<section class="kiosk-recent-card" aria-labelledby="kiosk-recent-title">' +
      '<div class="kiosk-recent-heading"><h6 id="kiosk-recent-title">Recent Check-ins</h6>' +
      '<span>Verification results for this class assignment</span></div>' +
      '<p id="kiosk-recent-empty" class="kiosk-recent-empty" aria-live="polite">Waiting for the first check-in.</p>' +
      '<ul id="kiosk-recent-checkins" class="kiosk-recent-list" aria-live="polite" aria-relevant="additions"></ul>' +
      '</section>' +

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

    var kioskFlashButton = $('#kiosk-camera-flash');
    var kioskFlashEnabled = false;
    var kioskFlashBusy = false;
    var kioskFlashRequestSequence = 0;

    function renderKioskFlashButton() {
      if (!kioskFlashButton) return;
      kioskFlashButton.classList.toggle('is-on', kioskFlashEnabled);
      kioskFlashButton.setAttribute('aria-pressed', String(kioskFlashEnabled));
      kioskFlashButton.setAttribute('aria-busy', String(kioskFlashBusy));
      kioskFlashButton.disabled = kioskFlashBusy;
      var label = kioskFlashButton.querySelector('span');
      if (label) label.textContent = kioskFlashBusy ? 'Flash…' : (kioskFlashEnabled ? 'Flash: On' : 'Flash: Off');
    }

    function requestKioskFlash(enabled, keepalive) {
      return cameraApi('devices/' + encodeURIComponent(CAMERA_DEVICE_ID) + '/flash', {
        method: 'POST',
        keepalive: Boolean(keepalive),
        body: JSON.stringify({ enabled: Boolean(enabled) })
      }).then(function (response) {
        if (!response || response.ok !== true || response.flash !== Boolean(enabled)) {
          throw new Error('ESP32-CAM did not confirm the requested flash state.');
        }
        return response;
      });
    }

    function turnOffKioskFlash(keepalive) {
      kioskFlashRequestSequence += 1;
      kioskFlashEnabled = false;
      kioskFlashBusy = false;
      renderKioskFlashButton();
      requestKioskFlash(false, keepalive).catch(function () { });
    }

    KIOSK_FLASH_OFF = turnOffKioskFlash;
    renderKioskFlashButton();
    if (kioskFlashButton) {
      kioskFlashButton.addEventListener('click', function () {
        if (kioskFlashBusy) return;
        var requestSequence = ++kioskFlashRequestSequence;
        var requestedState = !kioskFlashEnabled;
        kioskFlashBusy = true;
        renderKioskFlashButton();
        requestKioskFlash(requestedState, false).then(function () {
          if (requestSequence !== kioskFlashRequestSequence) return;
          kioskFlashEnabled = requestedState;
        }).catch(function (error) {
          if (requestSequence === kioskFlashRequestSequence) {
            toast((error && error.message) || 'Unable to change the ESP32-CAM flash.');
          }
        }).then(function () {
          if (requestSequence === kioskFlashRequestSequence) {
            kioskFlashBusy = false;
            renderKioskFlashButton();
          }
        });
      });
    }

    kioskOverlay.style.display = 'flex';
    document.body.style.overflow = 'hidden';
    KIOSK_RECENT_CHECKINS = [];
    KIOSK_SEEN_CHECKINS = Object.create(null);
    ACTIVE_FEEDBACK_CHECKIN = null;
    renderKioskRecentCheckins();

    var recentListEl = $('#kiosk-recent-checkins');
    if (recentListEl) {
      recentListEl.onclick = function (ev) {
        var btn = ev.target.closest('[data-kiosk-view]');
        var row = ev.target.closest('[data-kiosk-idx]');
        var idxStr = btn ? btn.getAttribute('data-kiosk-view') : (row ? row.getAttribute('data-kiosk-idx') : null);
        if (idxStr === null) return;
        var item = KIOSK_RECENT_CHECKINS[parseInt(idxStr, 10)];
        if (item) openKioskStudentInfoModal(item);
      };
      recentListEl.onkeydown = function (ev) {
        if (ev.key !== 'Enter' && ev.key !== ' ') return;
        var row = ev.target.closest('[data-kiosk-idx]');
        if (!row) return;
        ev.preventDefault();
        var item = KIOSK_RECENT_CHECKINS[parseInt(row.getAttribute('data-kiosk-idx'), 10)];
        if (item) openKioskStudentInfoModal(item);
      };
    }

    var fbCardEl = $('#kiosk-feedback-card');
    if (fbCardEl) {
      fbCardEl.onclick = function () {
        if (ACTIVE_FEEDBACK_CHECKIN) {
          openKioskStudentInfoModal(ACTIVE_FEEDBACK_CHECKIN);
        }
      };
    }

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
          if (!document.documentElement.requestFullscreen) {
            toast('Fullscreen is not supported by this browser.');
            return;
          }
          try {
            Promise.resolve(document.documentElement.requestFullscreen())
              .then(updateKioskFullscreenButton)
              .catch(function () { toast('Could not enter fullscreen. Check browser permissions.'); });
          } catch (error) {
            toast('Could not enter fullscreen: ' + error.message);
          }
        } else {
          if (!document.exitFullscreen) {
            toast('Fullscreen cannot be exited from this browser.');
            return;
          }
          try {
            Promise.resolve(document.exitFullscreen())
              .then(updateKioskFullscreenButton)
              .catch(function () { toast('Could not exit fullscreen.'); });
          } catch (error) {
            toast('Could not exit fullscreen: ' + error.message);
          }
        }
      };
      updateKioskFullscreenButton();
    }

    resetKioskFingerprintFeedback();
    startKioskFingerprintPolling(assignment.section_id);
    startKioskAttendancePolling(assignment.id || assignment.assignment_id);
    attendanceSessionApi('start', assignment.id || assignment.assignment_id, false).catch(function (error) {
      toast((error && error.message) || 'Unable to start attendance session.');
    });
  }

  function closeAttendanceKiosk() {
    if (CURRENT_KIOSK_ASSIGNMENT) {
      var closingAssignmentId = CURRENT_KIOSK_ASSIGNMENT.id || CURRENT_KIOSK_ASSIGNMENT.assignment_id;
      CURRENT_KIOSK_ASSIGNMENT = null;
      attendanceSessionApi('end', closingAssignmentId, true).catch(function () { });
    }
    if (typeof KIOSK_FLASH_OFF === 'function') {
      KIOSK_FLASH_OFF(true);
      KIOSK_FLASH_OFF = null;
    }
    if (KIOSK_FINGERPRINT_STOP) {
      KIOSK_FINGERPRINT_STOP();
      KIOSK_FINGERPRINT_STOP = null;
    }
    if (KIOSK_DEVICE_STATUS_STOP) {
      KIOSK_DEVICE_STATUS_STOP();
      KIOSK_DEVICE_STATUS_STOP = null;
    }
    KIOSK_DEVICE_STATUSES = null;
    if (KIOSK_CAMERA_STOP) KIOSK_CAMERA_STOP();
    if (KIOSK_ATTENDANCE_STOP) KIOSK_ATTENDANCE_STOP();
    stopKioskMedia();
    resetKioskFingerprintFeedback();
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
      try {
        Promise.resolve(document.exitFullscreen()).catch(function (error) {
          console.warn('[Kiosk] Could not exit fullscreen:', error.message);
        });
      } catch (error) {
        console.warn('[Kiosk] Could not exit fullscreen:', error.message);
      }
    }
    CURRENT_KIOSK_ASSIGNMENT = null;
    go('schedule');
  }

  function stopKioskMedia() {
    var kioskOverlay = $('#kiosk-overlay');
    if (!kioskOverlay) return;
    kioskOverlay.querySelectorAll('video').forEach(function (video) {
      var stream = video.srcObject;
      if (stream && typeof stream.getTracks === 'function') {
        stream.getTracks().forEach(function (track) { track.stop(); });
      }
      video.srcObject = null;
    });
  }

  function loadScheduleSettings() {
    apiJSON('schedule.php')
      .then(function (rows) {
        SCHEDULES = rows || [];
        if (SCHEDULES.length) {
          AUTH.assignments = SCHEDULES;
          try { localStorage.setItem('att_user', JSON.stringify(AUTH)); } catch (e) { }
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
  var REP_PAGE = 1;
  var REP_PAGE_SIZE = 10;
  var LAST_REP_DATA = { rows: [], range: '', repType: 'Daily' };

  function renderRepPagination(currentPage, totalPages, total, startEntry, endEntry) {
    if (total === 0) {
      return (
        '<div class="pagination-bar">' +
        '<div class="pagination-info">Showing <strong>0</strong> students</div>' +
        '<div class="pagination-controls">' +
        '<button type="button" class="pg-btn pg-prev" disabled>Previous</button>' +
        '<button type="button" class="pg-btn is-active" disabled>1</button>' +
        '<button type="button" class="pg-btn pg-next" disabled>Next</button>' +
        '</div>' +
        '</div>'
      );
    }

    var prevDisabled = currentPage <= 1 ? ' disabled' : '';
    var nextDisabled = currentPage >= totalPages ? ' disabled' : '';

    var pages = [];
    if (totalPages <= 7) {
      for (var i = 1; i <= totalPages; i++) pages.push(i);
    } else if (currentPage <= 4) {
      pages = [1, 2, 3, 4, 5, '...', totalPages];
    } else if (currentPage >= totalPages - 3) {
      pages = [1, '...', totalPages - 4, totalPages - 3, totalPages - 2, totalPages - 1, totalPages];
    } else {
      pages = [1, '...', currentPage - 1, currentPage, currentPage + 1, '...', totalPages];
    }

    var pageButtonsHtml = pages.map(function (p) {
      if (p === '...') {
        return '<span class="pg-ellipsis">&hellip;</span>';
      }
      var isActive = p === currentPage;
      return (
        '<button type="button" class="pg-btn' + (isActive ? ' is-active' : '') + '"' +
        ' data-rep-page="' + p + '"' +
        ' data-total-pages="' + totalPages + '"' +
        (isActive ? ' aria-current="page"' : '') + '>' +
        p +
        '</button>'
      );
    }).join('');

    return (
      '<div class="pagination-bar">' +
      '<div class="pagination-info">' +
      'Showing <strong>' + startEntry + '–' + endEntry + '</strong> of <strong>' + total + '</strong> students' +
      ' <span class="mut" style="margin-left:6px;">(Page ' + currentPage + ' of ' + totalPages + ')</span>' +
      '</div>' +
      '<div class="pagination-controls">' +
      '<button type="button" class="pg-btn pg-prev" data-rep-page="prev" data-total-pages="' + totalPages + '"' + prevDisabled + '>' +
      'Previous' +
      '</button>' +
      pageButtonsHtml +
      '<button type="button" class="pg-btn pg-next" data-rep-page="next" data-total-pages="' + totalPages + '"' + nextDisabled + '>' +
      'Next' +
      '</button>' +
      '</div>' +
      '</div>'
    );
  }

  function renderRepTable() {
    var tbEl = $('#tb');
    if (!tbEl) return;
    var rows = LAST_REP_DATA.rows || [];
    var range = LAST_REP_DATA.range || (F.d || TODAY);
    var repType = LAST_REP_DATA.repType || (F.t || 'Daily');
    var total = rows.length;
    var totalPages = Math.max(1, Math.ceil(total / REP_PAGE_SIZE));
    if (REP_PAGE > totalPages) REP_PAGE = totalPages;
    var startEntry = total === 0 ? 0 : ((REP_PAGE - 1) * REP_PAGE_SIZE + 1);
    var endEntry = Math.min(REP_PAGE * REP_PAGE_SIZE, total);
    var pagedRows = rows.slice((REP_PAGE - 1) * REP_PAGE_SIZE, REP_PAGE * REP_PAGE_SIZE);

    tbEl.innerHTML =
      '<p class="mut">' + repType + ' attendance report for ' +
      e((AUTH.assignments || []).filter(function (assignment) {
        return String(assignment.id) === String(F.a || '');
      }).map(function (assignment) {
        return assignment.section_name + ' — ' + assignment.subject_name;
      })[0] || 'your assigned subjects') +
      ' (' + range + ') · ' + total + ' student(s) included.</p>' +
      tbl(
        ['Student ID', 'Full Name', 'Section', 'Present', 'Late', 'Absent', 'Excused'],
        pagedRows.map(function (r) {
          return [
            e(r.student_id),
            e(r.full_name),
            e(r.section_name || AUTH.section_name || '—'),
            r.present,
            r.late,
            r.absent,
            r.excused
          ];
        }),
        'report-table'
      ) +
      renderRepPagination(REP_PAGE, totalPages, total, startEntry, endEntry);
  }

  function renderRep() {
    REP_PAGE = 1;
    var viewEl = $('#view');
    var stuOpts = MY_STUDENTS.map(function (s) {
      return { id: s.id, name: s.full_name + ' (' + s.student_id + ')' };
    });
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
      '<button class="btn" data-a="dl_excel">Export to Excel</button>' +
      '</div>' +
      '<div class="card" id="tb"><p class="mut">Generating attendance report…</p></div>';

    fetchReportData();
  }

  function fetchReportData(logGeneration) {
    var tbEl = $('#tb');
    if (!tbEl) return;

    var repType = F.t || 'Daily';
    var repDate = F.d || TODAY;
    var params = ['type=' + encodeURIComponent(repType), 'date=' + encodeURIComponent(repDate)];
    if (F.a) params.push('assignment_id=' + encodeURIComponent(F.a));
    if (F.s) params.push('student_id=' + encodeURIComponent(F.s));
    if (logGeneration) params.push('activity=generated');

    apiJSON('reports.php?' + params.join('&')).then(function (res) {
      var rows = (res && res.rows) || [];
      var range = res ? res.date_from + ' to ' + res.date_to : repDate;

      LAST_TABLE = [
        ['Student ID', 'Full Name', 'Section', 'Present', 'Late', 'Absent', 'Excused']
      ].concat(rows.map(function (r) {
        return [
          r.student_id,
          r.full_name,
          r.section_name || AUTH.section_name || '—',
          r.present,
          r.late,
          r.absent,
          r.excused
        ];
      }));

      LAST_REP_DATA = {
        rows: rows,
        range: range,
        repType: repType
      };
      renderRepTable();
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

  var FINGERPRINT_EVENT_STOP = null;
  function startLivePoll() {
    stopLivePoll();
    FINGERPRINT_EVENT_STOP = window.startFingerprintScanPolling(function (event) {
      var result = event.response || {};
      if (result.error) toast('Fingerprint scan failed — ' + result.error, 4500);
      else if (result.already_recorded) toast(result.message || 'Attendance already recorded.', 4000);
      else toast(result.message || ('Attendance recorded' + (result.student_name ? ': ' + result.student_name : '.')), 4000);
    }, function (error) {
      toast('Fingerprint scan listener unavailable: ' + (error && error.message ? error.message : 'unknown API error'), 4500);
    });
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
    if (FINGERPRINT_EVENT_STOP) {
      FINGERPRINT_EVENT_STOP();
      FINGERPRINT_EVENT_STOP = null;
    }
  }

  var sideEl = $('#portal-sidebar');
  var menuBtn = $('#mobile-menu-btn');
  var sideCloseBtn = $('#side-close-btn');
  var sideBackdrop = $('#side-backdrop');

  function openMobileNav() {
    if (!sideEl) return;
    sideEl.classList.add('is-open');
    document.body.classList.add('is-nav-open');
    if (sideBackdrop) sideBackdrop.hidden = false;
    if (menuBtn) menuBtn.setAttribute('aria-expanded', 'true');
  }

  function closeMobileNav() {
    if (!sideEl) return;
    sideEl.classList.remove('is-open');
    document.body.classList.remove('is-nav-open');
    if (sideBackdrop) sideBackdrop.hidden = true;
    if (menuBtn) menuBtn.setAttribute('aria-expanded', 'false');
  }

  if (menuBtn) {
    menuBtn.addEventListener('click', function () {
      if (sideEl && sideEl.classList.contains('is-open')) closeMobileNav();
      else openMobileNav();
    });
  }
  if (sideCloseBtn) sideCloseBtn.addEventListener('click', closeMobileNav);
  if (sideBackdrop) sideBackdrop.addEventListener('click', closeMobileNav);
  var faqBtn = $('#faq-btn');
  if (faqBtn) faqBtn.addEventListener('click', closeMobileNav);
  document.addEventListener('keydown', function (ev) {
    if (ev.key === 'Escape' && sideEl && sideEl.classList.contains('is-open')) {
      closeMobileNav();
    }
  });
  if (window.matchMedia) {
    var desktopMq = window.matchMedia('(min-width: 901px)');
    var onDesktopMq = function (ev) { if (ev.matches) closeMobileNav(); };
    if (desktopMq.addEventListener) desktopMq.addEventListener('change', onDesktopMq);
    else if (desktopMq.addListener) desktopMq.addListener(onDesktopMq);
  }

  function go(viewName, query, extraFilters) {
    closeMobileNav();
    if (V === 'bio' && viewName !== 'bio' && typeof activeFaceFlashOff === 'function') {
      activeFaceFlashOff(true);
    }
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

    var topToolsEl = $('.top-tools');
    if (topToolsEl) {
      var isDash = (V === 'dash');
      topToolsEl.style.display = isDash ? '' : 'none';
      topToolsEl.classList.toggle('is-hidden', !isDash);
      topToolsEl.classList.toggle('dashboard-home', isDash);
      topToolsEl.hidden = !isDash;
      if (!isDash && typeof closeCalendarPopover === 'function') {
        closeCalendarPopover();
      }
    }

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

  function toTitleCase(value) {
    if (value === undefined || value === null) return '';
    var cleaned = String(value).trim().replace(/\s+/g, ' ');
    if (!cleaned) return '';
    return cleaned
      .split(' ')
      .map(function (word) {
        return word
          .split('-')
          .map(function (part) {
            return part ? part.charAt(0).toUpperCase() + part.slice(1).toLowerCase() : '';
          })
          .join('-');
      })
      .join(' ');
  }

  var TITLE_CASE_FIELDS = {
    name: true,
    full_name: true,
    grade_level: true,
    subject_name: true,
    subject: true,
    device_name: true
  };

  function bindTitleCaseInputs(formEl) {
    if (!formEl || formEl._titleCaseBound) return;
    formEl._titleCaseBound = true;
    formEl.addEventListener('focusout', function (ev) {
      var el = ev.target;
      if (!el || el.tagName !== 'INPUT') return;
      var type = String(el.type || 'text').toLowerCase();
      if (type === 'email' || type === 'password' || type === 'date' || type === 'time' || type === 'number' || type === 'hidden') return;
      var fieldName = el.name || '';
      if (TITLE_CASE_FIELDS[fieldName]) {
        el.value = toTitleCase(el.value);
      }
    });
  }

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
          var isReadOnly = f.ro || f.readonly || f.k === 'school_year';
          var titleAttr = f.k === 'school_year' ? ' title="Automatically set based on current academic school year"' : '';
          var val = (f.k === 'school_year' && !f.v) ? getCurrentSchoolYear() : (f.v || '');
          inputHtml =
            '<input id="' + id + '" name="' + f.k + '" type="' + (f.t || 'text') +
            '" value="' + e(val) + '"' + (isReadOnly ? ' readonly tabindex="-1"' : '') +
            titleAttr +
            (f.req ? ' required' : '') +
            (f.maxLength ? ' maxlength="' + f.maxLength + '"' : '') +
            (f.placeholder ? ' placeholder="' + e(f.placeholder) + '"' : '') +
            ' style="width:100%">';
        }
        return '<label for="' + id + '">' + f.l + '</label>' + inputHtml;
      }).join('') +
      '<div class="dact">' +
      '<button type="button" class="sb" data-x style="padding:.5rem 1rem">Cancel</button>' +
      '<button class="btn" type="submit">Save</button>' +
      '</div>';

    bindTitleCaseInputs(DF);
    DG.showModal();
  }

  DF.addEventListener('submit', function (ev) {
    ev.preventDefault();
    var formData = {};
    new FormData(DF).forEach(function (v, k) {
      var trimmed = String(v).trim();
      formData[k] = TITLE_CASE_FIELDS[k] ? toTitleCase(trimmed) : trimmed;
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
          var msg = sanitizeStudentError(err);
          errorEl.textContent = msg;
          errorEl.classList.add('show');
          toast(msg, 4000);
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
  var FRONTAL_POSE_INSTRUCTION = 'Look straight ahead at the camera (front face only). Keep your face centered and well-lit.';
  var POSES = [FRONTAL_POSE_INSTRUCTION];

  var CAMERA_DEVICE_ID = 'ESP32-CAM-01';
  var CAMERA_OFFLINE_MSG = 'Camera sensor offline. Please check the ESP32-CAM connection.';
  var CAMERA_OFFLINE_TIMEOUT_MS = 3000;
  var stopActiveCamFeed = null;
  var activeFaceFlashOff = null;

  function getCameraAuthToken() {
    var session = AUTH;
    try {
      session = JSON.parse(localStorage.getItem('att_user') || 'null') || AUTH;
    } catch (_err) { }
    return (session && (session.token || session.auth_access_token)) || '';
  }

  function cameraApi(path, opts) {
    opts = opts || {};
    function sendRequest(token) {
      var headers = Object.assign({}, opts.headers || {});
      if (token) {
        headers.Authorization = 'Bearer ' + token;
        headers['X-Session-Token'] = token;
      }
      if (opts.body && !headers['Content-Type']) {
        headers['Content-Type'] = 'application/json';
      }
      return fetch('/api/camera/' + path, Object.assign({}, opts, {
        credentials: 'same-origin',
        headers: headers
      })).then(function (res) {
        return res.json().catch(function () { return {}; }).then(function (data) {
          return { res: res, data: data };
        });
      });
    }

    return sendRequest(getCameraAuthToken()).then(function (first) {
      if (first.res.ok) return first.data;
      if (first.res.status === 401 && typeof window.supabaseAuthFetch === 'function') {
        return window.supabaseAuthFetch('/auth/v1/user').then(function () {
          return sendRequest(getCameraAuthToken());
        }).then(function (retry) {
          if (!retry.res.ok) {
            var retryErr = new Error(retry.data.error || ('Camera request failed (' + retry.res.status + ').'));
            retryErr.status = retry.res.status;
            throw retryErr;
          }
          return retry.data;
        });
      }
      var err = new Error(first.data.error || ('Camera request failed (' + first.res.status + ').'));
      err.status = first.res.status;
      throw err;
    });
  }

  window.addEventListener('pagehide', function () {
    if (typeof activeFaceFlashOff === 'function') activeFaceFlashOff(true);
  });

  function stopCam() {
    if (typeof stopActiveCamFeed === 'function') {
      stopActiveCamFeed();
      stopActiveCamFeed = null;
    }
    if (RS) {
      RS.getTracks().forEach(function (t) { t.stop(); });
      RS = null;
    }
  }

  if (RG) {
    RG.addEventListener('close', function () {
      stopCam();
      activeFaceFlashOff = null;
      RP = null;
    });

    RG.addEventListener('click', function (ev) {
      if (ev.target === RG || ev.target.closest('[data-rx]')) RG.close();
    });
  }

  function faceReg(studentId) {
    apiJSON('students.php?id=' + studentId).then(function (stu) {
      var n = 0;
      var sensorOnline = false;
      var capturing = false;
      var dialogClosed = false;
      var statusTimer = null;
      var statusNotice = '';
      var streamStartedAt = Date.now();
      var flashEnabled = false;
      var flashBusy = false;
      var previousCameraConnected = false;
      var streamAttachPending = false;
      var streamAttachGeneration = 0;
      var streamRetryAt = 0;
      var streamRequestedAt = 0;
      var streamFirstFrameLogged = false;
      var streamFirstFrameTimeoutMs = 7000;

      RG.classList.remove('modal-fingerprint');
      RG.classList.add('modal-face');
      RP = { id: studentId, stu: stu, t: 'Facial recognition', on: 1, done: 0 };
      $('#rt').textContent = 'Facial Registration (Front Face Only): ' + stu.full_name;
      RB.innerHTML =
        '<div class="cam-preview-wrap">' +
        '<img id="cam-stream" class="vid cam-stream-img" alt="Live ESP32-CAM sensor feed" style="display:none">' +
        '<div class="cam-frontal-guide" aria-hidden="true">' +
        '<div class="kiosk-reticle">' +
        '<span class="kiosk-corner kiosk-corner-tl"></span>' +
        '<span class="kiosk-corner kiosk-corner-tr"></span>' +
        '<span class="kiosk-corner kiosk-corner-bl"></span>' +
        '<span class="kiosk-corner kiosk-corner-br"></span>' +
        '<svg class="kiosk-face-avatar" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="12" cy="8" r="4"/><path d="M5 20c0-4 3.5-7 7-7s7 3 7 7"/></svg>' +
        '<div class="kiosk-scanline"></div>' +
        '</div>' +
        '</div>' +
        '<div id="cam-overlay" class="cam-preview-overlay">' +
        '<span id="cam-overlay-text">Connecting to ESP32-CAM (RHYX M21-45) sensor…</span>' +
        '</div>' +
        '</div>' +
        '<div id="cam-captured-box" class="cam-captured-preview" hidden></div>' +
        '<p id="rm" role="status"></p>' +
        '<p class="mut">Front-facing capture only from the physical ESP32-CAM sensor. Saved to ' + e(AUTH.section_name || 'your class') + ' student profile.</p>' +
        '<div class="dact">' +
        '<button type="button" class="sb" data-rx style="padding:.5rem 1rem">Cancel</button>' +
        '<button type="button" class="btn flash-toggle" id="rflash" aria-pressed="false">' +
        '<span>Flash: Off</span></button>' +
        '<button type="button" class="btn" id="rgo" disabled>Capture Front Face</button>' +
        '</div>';

      var go = $('#rgo');
      var m = $('#rm');
      var flashButton = $('#rflash');
      var camImg = $('#cam-stream');
      var overlay = $('#cam-overlay');
      var overlayText = $('#cam-overlay-text');
      var capturedBox = $('#cam-captured-box');

      function renderFlashButton() {
        if (!flashButton) return;
        flashButton.classList.toggle('is-on', flashEnabled);
        flashButton.setAttribute('aria-pressed', String(flashEnabled));
        flashButton.setAttribute('aria-busy', String(flashBusy));
        flashButton.disabled = flashBusy;
        var label = flashButton.querySelector('span');
        if (label) label.textContent = flashBusy ? 'Flash…' : (flashEnabled ? 'Flash: On' : 'Flash: Off');
      }

      function requestFlashState(enabled, keepalive) {
        return cameraApi('devices/' + encodeURIComponent(CAMERA_DEVICE_ID) + '/flash', {
          method: 'POST',
          keepalive: Boolean(keepalive),
          body: JSON.stringify({ enabled: Boolean(enabled) })
        }).then(function (response) {
          if (!response || response.ok !== true || response.flash !== Boolean(enabled)) {
            throw new Error('ESP32-CAM did not confirm the requested flash state.');
          }
          flashEnabled = Boolean(enabled);
          renderFlashButton();
          return response;
        });
      }

      function bestEffortFlashOff(keepalive) {
        requestFlashState(false, keepalive).catch(function () { });
      }

      flashButton.addEventListener('click', function () {
        if (flashBusy) return;
        flashBusy = true;
        renderFlashButton();
        requestFlashState(!flashEnabled, false).then(function () {
          statusNotice = '';
          m.textContent = flashEnabled ? 'ESP32-CAM flash is on.' : FRONTAL_POSE_INSTRUCTION;
        }).catch(function (err) {
          statusNotice = (err && err.message) || 'Unable to change the ESP32-CAM flash.';
          m.textContent = statusNotice;
          toast(statusNotice);
        }).then(function () {
          flashBusy = false;
          renderFlashButton();
        });
      });

      activeFaceFlashOff = function (keepalive) {
        bestEffortFlashOff(keepalive !== false);
      };
      renderFlashButton();

      function stopStream() {
        streamAttachGeneration += 1;
        if (camImg) {
          camImg.removeAttribute('src');
          camImg.style.display = 'none';
        }
        streamAttachPending = false;
        streamRetryAt = 0;
      }

      function recoverStalledStream() {
        if (!streamAttachPending) return;
        const stalledMs = Date.now() - streamRequestedAt;
        if (sensorOnline && stalledMs < 12000) return;
        if (stalledMs < streamFirstFrameTimeoutMs) return;
        console.warn('[CAM] Registration stream did not deliver a frame; requesting a fresh stream.');
        stopStream();
        streamRetryAt = Date.now() + 1500;
      }

      function attachStream() {
        if (dialogClosed || RP.done || !camImg || streamAttachPending || Date.now() < streamRetryAt) return;
        var attachGeneration = ++streamAttachGeneration;
        streamAttachPending = true;
        streamRequestedAt = Date.now();
        streamFirstFrameLogged = false;
        var token = getCameraAuthToken();
        fetch('/api/camera/stream-token?deviceId=' + encodeURIComponent(CAMERA_DEVICE_ID), {
          method: 'POST',
          headers: token ? { Authorization: 'Bearer ' + token } : {},
        })
          .then(function (res) { return res.ok ? res.json() : null; })
          .then(function (data) {
            if (attachGeneration !== streamAttachGeneration) return;
            if (!dialogClosed && !RP.done && camImg && data && data.stream_token) {
              streamRequestedAt = Date.now();
              camImg.src = '/api/camera/stream?deviceId=' + encodeURIComponent(CAMERA_DEVICE_ID) +
                '&stream_token=' + encodeURIComponent(data.stream_token) +
                '&t=' + Date.now();
            } else {
              streamAttachPending = false;
              streamRetryAt = Date.now() + 1500;
            }
          })
          .catch(function () {
            if (attachGeneration !== streamAttachGeneration) return;
            streamAttachPending = false;
            streamRetryAt = Date.now() + 1500;
          });
      }

      function teardownPreview(keepIncompleteSession) {
        bestEffortFlashOff(true);
        if (statusTimer) {
          clearTimeout(statusTimer);
          statusTimer = null;
        }
        stopStream();
        cameraApi('devices/' + encodeURIComponent(CAMERA_DEVICE_ID) + '/commands', {
          method: 'POST',
          keepalive: true,
          body: JSON.stringify({ command: 'idle' })
        }).catch(function () { });
        if (!keepIncompleteSession && !RP.done) {
          cameraApi('devices/' + encodeURIComponent(CAMERA_DEVICE_ID) + '/registrations/' + encodeURIComponent(studentId), {
            method: 'DELETE',
            keepalive: true
          }).catch(function () { });
        }
      }

      stopActiveCamFeed = function () {
        dialogClosed = true;
        teardownPreview(false);
      };

      camImg.onload = function () {
        if (dialogClosed || (RP && RP.done)) return;
        streamAttachPending = false;
        streamRetryAt = 0;
        if (!streamFirstFrameLogged) {
          streamFirstFrameLogged = true;
          console.info('[CAM] Registration stream first frame loaded in ' + (Date.now() - streamRequestedAt) + ' ms.');
        }
        camImg.style.display = 'block';
        if (overlay) {
          overlay.style.display = 'none';
          overlay.classList.remove('is-offline');
        }
      };

      camImg.onerror = function () {
        if (dialogClosed || (RP && RP.done)) return;
        console.warn('[CAM] Registration MJPEG stream failed; will retry.');
        streamAttachPending = false;
        streamRetryAt = Date.now() + 1500;
        camImg.removeAttribute('src');
        camImg.style.display = 'none';
        if (overlay) {
          overlay.style.display = 'grid';
          overlay.classList.remove('is-offline');
        }
        if (overlayText) overlayText.textContent = 'Live video interrupted — reconnecting…';
      };

      function showOfflineState() {
        sensorOnline = false;
        if (!capturing && !(RP && RP.done)) {
          go.disabled = true;
        }
        stopStream();
        if (overlay) {
          overlay.style.display = 'grid';
          overlay.classList.add('is-offline');
        }
        if (overlayText) overlayText.textContent = CAMERA_OFFLINE_MSG;
        if (!(RP && RP.done)) m.textContent = CAMERA_OFFLINE_MSG;
      }

      function pollCameraStatus() {
        if (dialogClosed || (RP && RP.done)) return;
        recoverStalledStream();
        cameraApi('devices/' + encodeURIComponent(CAMERA_DEVICE_ID) + '/status').then(function (status) {
          if (dialogClosed || (RP && RP.done)) return;
          if (status && status.online && status.hasFrame) {
            sensorOnline = true;
            streamStartedAt = Date.now();
            if (!camImg.getAttribute('src')) {
              attachStream();
            }
            if (camImg.style.display !== 'block' && overlay) {
              overlay.style.display = 'grid';
              overlay.classList.remove('is-offline');
            }
            if (camImg.style.display !== 'block' && overlayText) {
              overlayText.textContent = 'Camera is sending frames — connecting live video…';
            }
            if (!capturing) {
              go.disabled = false;
              go.textContent = 'Capture Front Face';
              m.textContent = statusNotice || FRONTAL_POSE_INSTRUCTION;
            }
          } else if (status && status.connected) {
            sensorOnline = false;
            if (!camImg.getAttribute('src')) {
              attachStream();
            }
            go.disabled = true;
            if (overlay) {
              overlay.style.display = 'grid';
              overlay.classList.remove('is-offline');
            }
            var sensorNotReady = status.telemetry && status.telemetry.camera_ready === false;
            var waitingTooLong = Date.now() - streamStartedAt >= streamFirstFrameTimeoutMs;
            var waitingMessage = sensorNotReady
              ? 'ESP32-CAM is connected, but the camera sensor is reinitializing…'
              : (waitingTooLong
                ? 'ESP32-CAM is connected, but no video frames are arriving. Reconnecting…'
                : 'ESP32-CAM connected — starting live video feed…');
            if (overlayText) overlayText.textContent = waitingMessage;
            m.textContent = waitingMessage;
          } else {
            var waitedLongEnough = (Date.now() - streamStartedAt) >= CAMERA_OFFLINE_TIMEOUT_MS;
            if (waitedLongEnough || sensorOnline) {
              showOfflineState();
            } else {
              sensorOnline = false;
              go.disabled = true;
              if (overlay) {
                overlay.style.display = 'grid';
                overlay.classList.remove('is-offline');
              }
              if (overlayText) overlayText.textContent = 'Connecting to ESP32-CAM (RHYX M21-45) sensor…';
              m.textContent = 'Connecting to ESP32-CAM (RHYX M21-45) sensor…';
            }
          }
          if (status && typeof status.flash === 'boolean') {
            if (status.connected && !previousCameraConnected) {
              flashEnabled = false;
            } else {
              flashEnabled = status.flash;
            }
            renderFlashButton();
          }
          previousCameraConnected = Boolean(status && status.connected);
        }).catch(function () {
          if (dialogClosed || (RP && RP.done)) return;
          if ((Date.now() - streamStartedAt) >= CAMERA_OFFLINE_TIMEOUT_MS) {
            showOfflineState();
          }
        }).then(function () {
          if (!dialogClosed && !(RP && RP.done)) {
            statusTimer = setTimeout(pollCameraStatus, 1000);
          }
        });
      }

      m.textContent = 'Connecting to ESP32-CAM (RHYX M21-45) sensor…';

      cameraApi('devices/' + encodeURIComponent(CAMERA_DEVICE_ID) + '/commands', {
        method: 'POST',
        body: JSON.stringify({ command: 'preview', student_id: Number(studentId) })
      }).catch(function () { }).then(function () {
        if (dialogClosed) return;
        streamStartedAt = Date.now();
        attachStream();
        pollCameraStatus();
      });

      go.onclick = function () {
        if (RP && RP.done) {
          RG.close();
          loadMyStudents().then(function () {
            if (V === 'stu') fetchStudentsTable();
            else if (V === 'bio') fetchBioTable();
          });
          return;
        }
        if (!sensorOnline || capturing) return;

        capturing = true;
        statusNotice = '';
        go.disabled = true;
        go.textContent = 'Validating Front Face…';
        m.textContent = 'Capturing live frontal frame from ESP32-CAM and verifying face pose…';

        cameraApi('devices/' + encodeURIComponent(CAMERA_DEVICE_ID) + '/registrations/' + encodeURIComponent(studentId) + '/capture', {
          method: 'POST',
          body: JSON.stringify({ step: 1, pose: 'Front Face' })
        }).then(function () {
          if (dialogClosed) return;
          n = 1;
          m.textContent = 'Saving frontal face template and photo to database…';
          return cameraApi('devices/' + encodeURIComponent(CAMERA_DEVICE_ID) + '/registrations/' + encodeURIComponent(studentId) + '/complete', {
            method: 'POST',
            body: JSON.stringify({})
          }).then(function (compRes) {
            if (dialogClosed) return;
            RP.done = 1;
            capturing = false;
            statusNotice = '';
            teardownPreview(true);
            stopActiveCamFeed = null;
            var savedPhoto = (compRes && (compRes.face_image_url || compRes.photo_url)) || null;
            if (capturedBox && savedPhoto) {
              capturedBox.hidden = false;
              capturedBox.innerHTML =
                '<img class="cam-captured-thumb" src="' + e(savedPhoto) + '" alt="' + e(stu.full_name) + ' frontal photo">' +
                '<div><strong>' + e(stu.full_name) + '</strong><p class="mut" style="margin:.15rem 0 0">Frontal face photo & template saved to student profile.</p></div>';
            }
            m.textContent = 'Frontal face data registered successfully!';
            toast('Frontal facial registration complete for ' + stu.full_name);
            apiPost('logs.php', {
              action: 'REGISTER_FACIAL',
              category: 'Facial and Fingerprint Registration',
              details: "Updated a student's registered face data: " + stu.full_name + (stu.student_id ? ' (' + stu.student_id + ')' : '') + '.',
              result: 'Success'
            }).catch(function () { });
            go.textContent = 'Done';
            go.disabled = false;
            loadMyStudents().then(function () {
              if (V === 'stu') fetchStudentsTable();
              else if (V === 'bio') fetchBioTable();
            });
          });
        }).catch(function (err) {
          capturing = false;
          n = 0;
          go.textContent = 'Capture Front Face';
          if (err && err.status === 503) {
            statusNotice = '';
            showOfflineState();
          } else {
            go.disabled = !sensorOnline;
            statusNotice = (err && err.status === 422) ? err.message : ('Failed: ' + err.message);
            m.textContent = statusNotice;
          }
        });
      };

      RG.showModal();
    }).catch(function (err) {
      toast((err && err.message) || 'Unable to load the student record.');
    });
  }

  function fpReg(studentId) {
    apiJSON('students.php?id=' + studentId).then(function (stu) {
      RG.classList.remove('modal-face');
      RG.classList.add('modal-fingerprint');
      var fingerprintRegistered = studentHasFingerprint(stu);
      RP = { id: studentId, stu: stu, t: 'Fingerprint registration', on: 0, done: 0 };
      $('#rt').textContent = (fingerprintRegistered ? 'Update Fingerprint: ' : 'Register Fingerprint: ') + stu.full_name;
      RB.innerHTML =
        '<div class="kiosk-fp-viewport fp-reg-viewport" aria-hidden="true">' +
        '<div class="kiosk-fp-pad" id="fp">' +
        '<div class="kiosk-fp-pulse-ring"></div>' +
        '<svg class="kiosk-fp-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">' +
        '<path d="M12 11v4a3 3 0 0 0 .5 1.7M8 11a4 4 0 0 1 8 0v3M5 11a7 7 0 0 1 14 0v2M12 7a2 2 0 0 0-2 2v6M8 17c.3 1 .8 1.8 1.5 2.5"/>' +
        '</svg></div></div>' +
        '<div class="steps" id="sp"><i></i><i></i></div>' +
        '<p id="rm" role="status" style="text-align:center">Request registration mode, then follow the fingerprint sensor prompts.</p>' +
        '<div class="dact">' +
        '<button type="button" class="sb" data-rx style="padding:.5rem 1rem">Cancel</button>' +
        '<button type="button" class="btn" id="rgo">' +
        (fingerprintRegistered ? 'Update Fingerprint' : 'Register Fingerprint') +
        '</button>' +
        '</div>';

      var go = $('#rgo'), m = $('#rm'), dots = RB.querySelectorAll('#sp i');
      var enrollmentId = null;
      var pollTimer = null;
      var dialogClosed = false;
      function stopPolling() {
        if (pollTimer) clearTimeout(pollTimer);
        pollTimer = null;
      }
      function pollEnrollment() {
        if (!enrollmentId) return;
        window.fingerprintApi('enrollments/' + encodeURIComponent(enrollmentId)).then(function (state) {
          if (state.status === 'completed') {
            stopPolling();
            RP.done = 1;
            dots.forEach(function (dot) { dot.classList.add('on'); });
            m.textContent = (fingerprintRegistered ? 'Fingerprint updated. ' : 'Fingerprint registered successfully. ') +
              'Sensor slot: ' + state.sensor_slot;
            toast('Fingerprint ' + (fingerprintRegistered ? 'updated' : 'registered') + ' for ' + stu.full_name);
            apiPost('logs.php', {
              action: 'REGISTER_FINGERPRINT',
              category: 'Facial and Fingerprint Registration',
              details: "Updated a student's registered fingerprint data: " + stu.full_name + (stu.student_id ? ' (' + stu.student_id + ')' : '') + '.',
              result: 'Success'
            }).catch(function () { });
            loadMyStudents().then(function () {
              if (V === 'stu') fetchStudentsTable();
              else if (V === 'bio') fetchBioTable();
            });
            go.textContent = 'Done';
            go.disabled = false;
            return;
          }
          if (state.status !== 'pending') {
            stopPolling();
            m.textContent = state.progress_message || state.error || ('Fingerprint registration ' + state.status + '.');
            if (state.status === 'failed') {
              apiPost('logs.php', {
                action: 'REGISTER_FINGERPRINT',
                category: 'Facial and Fingerprint Registration',
                details: "Failed to update a student's registered fingerprint data: " + stu.full_name + (stu.student_id ? ' (' + stu.student_id + ')' : '') + '.',
                result: 'Failed'
              }).catch(function () { });
            }
            go.disabled = false;
            return;
          }
          m.textContent = state.progress_message ||
            ('Waiting for ' + (state.student_name || 'student') + ' to complete registration at the sensor…');
          pollTimer = setTimeout(pollEnrollment, 2000);
        }).catch(function (err) {
          stopPolling();
          m.textContent = 'Error: ' + err.message;
          toast(err.message);
          go.disabled = false;
        });
      }
      go.onclick = function () {
        if (RP.done) {
          stopPolling();
          RG.close();
          loadMyStudents().then(function () {
            if (V === 'stu') fetchStudentsTable();
            else if (V === 'bio') fetchBioTable();
          });
          return;
        }
        RP.on = 1;
        go.disabled = true;
        m.textContent = 'Sending enrollment request to the ESP32…';
        window.fingerprintApi('enrollments', {
          method: 'POST',
          body: JSON.stringify({ student_id: Number(studentId) })
        }).then(function (result) {
          enrollmentId = result.enrollment_id;
          if (dialogClosed) {
            return window.fingerprintApi('enrollments/' + encodeURIComponent(enrollmentId), { method: 'DELETE' });
          }
          m.textContent = 'Waiting for the fingerprint sensor…';
          pollEnrollment();
        }).catch(function (err) {
          m.textContent = 'Error: ' + err.message;
          toast(err.message);
          go.disabled = false;
        });
      };
      var cancel = RB.querySelector('[data-rx]');
      cancel.addEventListener('click', function () {
        stopPolling();
      });
      var closeEnrollmentDialog = function () {
        dialogClosed = true;
        stopPolling();
        if (enrollmentId && !RP.done) {
          window.fingerprintApi('enrollments/' + encodeURIComponent(enrollmentId), { method: 'DELETE' })
            .catch(function (err) { toast(err.message); });
        }
        RG.removeEventListener('close', closeEnrollmentDialog);
      };
      RG.addEventListener('close', closeEnrollmentDialog);
      RG.showModal();
    }).catch(function (err) {
      toast(err.message || 'Unable to load the student fingerprint record.');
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
    generate_report: function () { fetchReportData(true); },

    dl_excel: function () {
      var repType = F.t || 'Daily';
      var repDate = F.d || TODAY;
      var params = [
        'export=excel',
        'type=' + encodeURIComponent(repType),
        'date=' + encodeURIComponent(repDate)
      ];
      if (V === 'rep') params.push('activity=exported');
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
          { k: 'student_id', l: 'Student ID (e.g. 2026-0001)', req: true, maxLength: 9, placeholder: '2026-0001' },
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
          { k: 'school_year', l: 'School Year', v: getCurrentSchoolYear(), readonly: true },
          { k: 'section_id', l: 'Section', o: sectionOptions, v: AUTH.section_id || (sectionOptions[0] && sectionOptions[0].id), req: true }
        ],
        function (formData) {
          var validationMsg = validateStudentId(formData.student_id);
          if (validationMsg) {
            toast(validationMsg, 4000);
            return Promise.reject(new Error(validationMsg));
          }
          var nameResult = validateStudentName(formData.full_name);
          if (nameResult.error) {
            toast(nameResult.error, 4000);
            return Promise.reject(new Error(nameResult.error));
          }
          if (!formData.gender) {
            return Promise.reject(new Error('Please select a gender.'));
          }
          return apiPost('students.php', {
            student_id: formData.student_id,
            full_name: nameResult.formatted,
            gender: formData.gender,
            school_year: formData.school_year,
            section_id: parseInt(formData.section_id, 10)
          }).then(function () {
            toast('Student registered successfully!');
            loadMyStudents().then(function () {
              if (V === 'stu') fetchStudentsTable();
            });
          }).catch(function (err) {
            var msg = sanitizeStudentError(err);
            toast(msg, 4000);
            throw new Error(msg);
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
            { k: 'school_year', l: 'School Year', v: stu.school_year || getCurrentSchoolYear(), readonly: true }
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

    ts: function (studentId) {
      var stu = MY_STUDENTS.filter(function (s) { return String(s.id) === String(studentId); })[0];
      var fetchStu = stu ? Promise.resolve(stu) : apiJSON('students.php?id=' + studentId);
      fetchStu.then(function (student) {
        if (!student) return toast('Student not found.');
        var isDeactivating = Boolean(student.is_active);
        var title = isDeactivating ? 'Deactivate Student?' : 'Activate Student?';
        var desc = isDeactivating
          ? 'Are you sure you want to deactivate this student? Once deactivated, the student will no longer be able to record attendance using the attendance system.'
          : 'Are you sure you want to reactivate this student? The student will be allowed to record attendance again.';
        var confirmBtnText = isDeactivating ? 'Confirm Deactivation' : 'Confirm Activation';
        var confirmBtnStyle = isDeactivating
          ? 'background:var(--bad,#b3261e);border-color:var(--bad,#b3261e);color:#fff;'
          : 'background:var(--pri,#0a5c36);border-color:var(--pri,#0a5c36);color:#fff;';
        var cardBg = isDeactivating ? 'background:var(--err-bg,#fceae8);border:1px solid #f5c2c7;color:var(--bad,#b3261e);' : 'background:#e8f5e9;border:1px solid #c8e6c9;color:#0a5c36;';

        $('#dt').textContent = title;
        dialogCallback = function () {
          return apiPatch('students.php?id=' + studentId + '&action=toggle_status', {})
            .then(function (res) {
              var newActive = res && typeof res.is_active !== 'undefined' ? res.is_active : !isDeactivating;
              toast(newActive ? 'Student activated successfully.' : 'Student deactivated successfully.');
              loadMyStudents().then(function () {
                if (V === 'stu') fetchStudentsTable();
              });
            })
            .catch(function (err) {
              toast('Failed to update student status: ' + (err.message || 'Error occurred.'));
              throw err;
            });
        };

        DF.innerHTML =
          '<p id="fe" class="error" role="alert"></p>' +
          '<p style="font-size:.95rem;line-height:1.55;color:var(--ink);margin:0 0 1.25rem">' +
          desc +
          '</p>' +
          '<div style="padding:.75rem 1rem;' + cardBg + 'border-radius:var(--r,8px);margin-bottom:1.25rem;font-size:.875rem">' +
          '<strong>Student:</strong> ' + e(student.full_name) + ' (' + e(student.student_id) + ')' + (student.section_name ? ' — ' + e(student.section_name) : '') +
          '<br><strong>Current Status:</strong> ' + (student.is_active ? 'Active' : 'Inactive') +
          '</div>' +
          '<div class="dact">' +
          '<button type="button" class="sb" data-x style="padding:.5rem 1rem">Cancel</button>' +
          '<button class="btn" type="submit" style="' + confirmBtnStyle + 'padding:.5rem 1rem">' + confirmBtnText + '</button>' +
          '</div>';

        DG.showModal();
      }).catch(function (err) {
        toast('Failed to load student details: ' + (err.message || 'Error'));
      });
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
      var initialAssignmentId = AUTH.assignment_id || assignmentOpts[0].id;
      var getStudentsForAssignment = function (assignmentId) {
        var assignment = getTeacherAssignment(assignmentId);
        if (!assignment) return [];
        return MY_STUDENTS.filter(function (s) {
          return s.is_active && String(s.section_id) === String(assignment.section_id);
        });
      };
      var initialStuOpts = getStudentsForAssignment(initialAssignmentId).map(function (s) {
        return { id: s.id, name: s.full_name + ' (' + s.student_id + ' — ' + (s.section_name || 'Section') + ')' };
      });
      if (!initialStuOpts.length) {
        initialStuOpts = [{ id: '', name: 'No active students enrolled in this class' }];
      }
      openForm(
        'Mark Attendance Manually',
        [
          { k: 'assignment_id', l: 'Subject and Section', o: assignmentOpts, v: initialAssignmentId, req: true },
          { k: 'student_id', l: 'Select Student', o: initialStuOpts, req: true },
          { k: 'date', l: 'Attendance Date', t: 'date', v: F.d || TODAY, req: true },
          { k: 'status', l: 'Status (Teacher input)', o: ['Present', 'Late', 'Absent', 'Excused'], v: 'Present' },
          { k: 'time_in', l: 'Time In', t: 'time', v: String(PHT.getPhilippineTime() || '').slice(0, 5) }
        ],
        function (formData) {
          var assignment = getTeacherAssignment(formData.assignment_id);
          if (!assignment) {
            return 'That subject is not assigned to your account. Choose one of your Administrator-approved assignments.';
          }
          if (!formData.student_id) {
            return 'Please select a student enrolled in the selected class.';
          }
          var scheduleError = validateManualAttendanceTime(assignment, formData.date, formData.time_in, formData.status);
          if (scheduleError) {
            return scheduleError;
          }
          return apiPost('attendance.php', {
            assignment_id: assignment.id,
            section_id: assignment.section_id,
            subject_name: assignment.subject_name,
            student_id: parseInt(formData.student_id, 10),
            date: formData.date,
            status: formData.status,
            time_in: formData.time_in ? timeTo24(formData.time_in) : null
          }).then(function () {
            toast('Attendance recorded as ' + formData.status);
            if (V === 'att') fetchAttendanceTable();
          });
        }
      );

      var assignmentEl = $('#f_assignment_id');
      var studentEl = $('#f_student_id');
      if (assignmentEl && studentEl) {
        assignmentEl.addEventListener('change', function () {
          var list = getStudentsForAssignment(assignmentEl.value);
          if (!list.length) {
            studentEl.innerHTML = '<option value="">No active students enrolled in this class</option>';
            return;
          }
          studentEl.innerHTML = list.map(function (s) {
            var label = s.full_name + ' (' + s.student_id + ' — ' + (s.section_name || 'Section') + ')';
            return '<option value="' + e(s.id) + '">' + e(label) + '</option>';
          }).join('');
        });
      }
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

    corr: function (attId) {
      var cached = (LAST_ATT_ROWS || []).filter(function (r) { return String(r.id) === String(attId); })[0];
      var loadRecord = cached ? Promise.resolve([cached]) : apiJSON('attendance.php');
      loadRecord.then(function (rows) {
        var a = (rows || []).filter(function (r) { return String(r.id) === String(attId); })[0];
        if (!a) return toast('Attendance record not found.');
        var cur = a.status || 'Present';
        var stuName = a.student_name || 'Student';
        openForm(
          'Update Status: ' + stuName,
          [
            {
              k: 'status',
              l: 'Attendance Status (Current: ' + cur + ')',
              o: ['Present', 'Late', 'Absent', 'Excused'],
              v: cur
            }
          ],
          function (formData) {
            var nextStatus = formData.status;
            if (!nextStatus || nextStatus === cur) {
              return Promise.resolve();
            }

            return new Promise(function (resolve, reject) {
              var settled = false;
              function finish(fn, arg) {
                if (settled) return;
                settled = true;
                DG.removeEventListener('close', onDialogClose);
                fn(arg);
              }
              function onDialogClose() {
                finish(resolve);
              }

              $('#dt').textContent = 'Confirm Attendance Status Update';
              dialogCallback = null;
              DF.innerHTML =
                '<p id="fe" class="error" role="alert"></p>' +
                '<p style="margin:0 0 .75rem;line-height:1.5">Are you sure you want to update <strong>' + e(stuName) +
                '</strong>\'s attendance status from <strong>' + e(cur) + '</strong> to <strong>' + e(nextStatus) + '</strong>?</p>' +
                '<p class="mut" style="margin:0 0 1.25rem">This change will be saved to the attendance records.</p>' +
                '<div class="dact">' +
                '<button type="button" class="sb" id="att-confirm-cancel" style="padding:.5rem 1rem">Cancel</button>' +
                '<button type="button" class="btn" id="att-confirm-submit">Confirm Update</button>' +
                '</div>';

              var cancelBtn = $('#att-confirm-cancel');
              var confirmBtn = $('#att-confirm-submit');
              DG.addEventListener('close', onDialogClose);

              if (cancelBtn) {
                cancelBtn.addEventListener('click', function () {
                  finish(resolve);
                });
              }

              if (confirmBtn) {
                confirmBtn.addEventListener('click', function () {
                  if (confirmBtn.disabled) return;
                  confirmBtn.disabled = true;
                  if (cancelBtn) cancelBtn.disabled = true;
                  confirmBtn.textContent = 'Updating…';
                  apiPatch('attendance.php?id=' + attId, {
                    status: nextStatus
                  }).then(function () {
                    toast('Attendance status updated from ' + cur + ' to ' + nextStatus + '.');
                    if (V === 'att') fetchAttendanceTable();
                    finish(resolve);
                  }).catch(function (err) {
                    confirmBtn.disabled = false;
                    if (cancelBtn) cancelBtn.disabled = false;
                    confirmBtn.textContent = 'Confirm Update';
                    finish(reject, err);
                  });
                });
              }
            });
          }
        );
      }).catch(function (err) {
        toast((err && err.message) || 'Could not load attendance record.');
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
      }).catch(function (err) {
        toast(err.message);
      });
    },

    va: function (attendanceId) {
      var a = (LAST_ATT_ROWS || []).filter(function (r) { return String(r.id) === String(attendanceId); })[0];
      if (!a) return toast('Attendance record details not available.');
      var photoUrl = resolveStudentPhotoUrl(a);
      var grade = a.grade_level ? String(a.grade_level) : '';
      if (grade && grade.toLowerCase().indexOf('grade') < 0) grade = 'Grade ' + grade;
      var sectionName = a.section_name || AUTH.section_name || 'Assigned';
      var devLabel = a.device_code ||
        (a.method === 'Manual' ? 'Manual Entry' : a.method === 'Facial Recognition' ? 'ESP32-CAM' : 'IoT Sensor');

      $('#dt').textContent = 'Student Attendance Details';
      dialogCallback = null;
      DF.innerHTML =
        '<div class="att-detail-header">' +
        renderAvatarHtml(photoUrl, a.student_name, 'att-detail-photo') +
        '<div>' +
        '<h3 style="margin:0 0 .25rem;font-size:1.1rem">' + e(a.student_name || 'Student') + '</h3>' +
        '<p class="mut" style="margin:0 0 .35rem">Student ID: <b>' + e(a.student_ext_id || '—') + '</b></p>' +
        bd(a.face_registered || photoUrl ? 'Face Registered' : 'No Face Photo') +
        '</div>' +
        '</div>' +
        '<div class="att-detail-grid">' +
        '<div class="att-detail-item"><span>Grade</span><strong>' + e(grade || '—') + '</strong></div>' +
        '<div class="att-detail-item"><span>Section</span><strong>' + e(sectionName) + '</strong></div>' +
        '<div class="att-detail-item"><span>Subject</span><strong>' + e(a.subject_name || '—') + '</strong></div>' +
        '<div class="att-detail-item"><span>Date (PHT)</span><strong>' + e(a.date || '—') + '</strong></div>' +
        '<div class="att-detail-item"><span>Check-in Time (Asia/Manila)</span><strong>' + (a.time_in ? e(formatTime12(a.time_in)) : '—') + '</strong></div>' +
        '<div class="att-detail-item"><span>Status</span><strong>' + bd(a.status) + '</strong></div>' +
        '<div class="att-detail-item"><span>Verification Method</span><strong>' + e(a.method || '—') + '</strong></div>' +
        '<div class="att-detail-item"><span>Device / Source</span><strong>' + e(devLabel) + '</strong></div>' +
        '</div>' +
        '<div class="dact"><button type="button" class="btn" data-x style="padding:.5rem 1rem">Close</button></div>';
      DG.showModal();
    }
  };

  /* ---- Event Delegation ---- */
  function onFilterInput(ev) {
    var target = ev.target;
    if (target && target.dataset && target.dataset.f) {
      F[target.dataset.f] = target.value;
      if (V === 'stu') {
        STU_PAGE = 1;
        fetchStudentsTable();
      }
      else if (V === 'bio') {
        BIO_PAGE = 1;
        fetchBioTable();
      } else if (V === 'att') {
        ATT_PAGE = 1;
        fetchAttendanceTable();
      }
      else if (V === 'rep') {
        REP_PAGE = 1;
        fetchReportData();
      }
    }
  }

  document.addEventListener('input', onFilterInput);
  document.addEventListener('change', onFilterInput);

  document.addEventListener('click', function (ev) {
    var target = ev.target.closest('[data-v],[data-a],[data-x],[data-top-go],[data-stu-page],[data-bio-page],[data-att-page],[data-rep-page]');
    if (!target) return;

    if (target.dataset.attPage) {
      var attAction = target.dataset.attPage;
      var attTotalPages = target.dataset.totalPages ? parseInt(target.dataset.totalPages, 10) : 1;
      if (target.disabled || target.hasAttribute('disabled')) return;
      if (attAction === 'prev') {
        if (ATT_PAGE > 1) {
          ATT_PAGE--;
          renderAttTable(LAST_ATT_ROWS);
          var attCard = $('#tb');
          if (attCard) attCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
      } else if (attAction === 'next') {
        if (ATT_PAGE < attTotalPages) {
          ATT_PAGE++;
          renderAttTable(LAST_ATT_ROWS);
          var attCard = $('#tb');
          if (attCard) attCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
      } else {
        var ap = parseInt(attAction, 10);
        if (ap && ap !== ATT_PAGE) {
          ATT_PAGE = ap;
          renderAttTable(LAST_ATT_ROWS);
          var attCard = $('#tb');
          if (attCard) attCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
      }
      return;
    }

    if (target.dataset.bioPage) {
      var bioAction = target.dataset.bioPage;
      var bioTotalPages = target.dataset.totalPages ? parseInt(target.dataset.totalPages, 10) : 1;
      if (target.disabled || target.hasAttribute('disabled')) return;
      if (bioAction === 'prev') {
        if (BIO_PAGE > 1) {
          BIO_PAGE--;
          fetchBioTable();
          var tbCard = $('#tb');
          if (tbCard) tbCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
      } else if (bioAction === 'next') {
        if (BIO_PAGE < bioTotalPages) {
          BIO_PAGE++;
          fetchBioTable();
          var tbCard = $('#tb');
          if (tbCard) tbCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
      } else {
        var bp = parseInt(bioAction, 10);
        if (bp && bp !== BIO_PAGE) {
          BIO_PAGE = bp;
          fetchBioTable();
          var tbCard = $('#tb');
          if (tbCard) tbCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
      }
      return;
    }

    if (target.dataset.stuPage) {
      var action = target.dataset.stuPage;
      var totalPages = target.dataset.totalPages ? parseInt(target.dataset.totalPages, 10) : 1;
      if (target.disabled || target.hasAttribute('disabled')) return;
      if (action === 'prev') {
        if (STU_PAGE > 1) {
          STU_PAGE--;
          fetchStudentsTable();
          var tbCard = $('#tb');
          if (tbCard) tbCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
      } else if (action === 'next') {
        if (STU_PAGE < totalPages) {
          STU_PAGE++;
          fetchStudentsTable();
          var tbCard = $('#tb');
          if (tbCard) tbCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
      } else {
        var p = parseInt(action, 10);
        if (p && p !== STU_PAGE) {
          STU_PAGE = p;
          fetchStudentsTable();
          var tbCard = $('#tb');
          if (tbCard) tbCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
      }
      return;
    }

    if (target.dataset.repPage) {
      var repAction = target.dataset.repPage;
      var repTotalPages = target.dataset.totalPages ? parseInt(target.dataset.totalPages, 10) : 1;
      if (target.disabled || target.hasAttribute('disabled')) return;
      if (repAction === 'prev') {
        if (REP_PAGE > 1) {
          REP_PAGE--;
          renderRepTable();
          var tbCard = $('#tb');
          if (tbCard) tbCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
      } else if (repAction === 'next') {
        if (REP_PAGE < repTotalPages) {
          REP_PAGE++;
          renderRepTable();
          var tbCard = $('#tb');
          if (tbCard) tbCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
      } else {
        var rp = parseInt(repAction, 10);
        if (rp && rp !== REP_PAGE) {
          REP_PAGE = rp;
          renderRepTable();
          var tbCard = $('#tb');
          if (tbCard) tbCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
      }
      return;
    }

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
  var kioskParams = new URLSearchParams(window.location.search);
  var startKioskOnLoad = kioskParams.get('start_kiosk') === '1';
  var initialKioskAssignmentId = kioskParams.get('assignment_id');
  verifyTeacherSession().then(function () {
    return refreshTeacherProfile().then(loadMyStudents).finally(function () {
      if (startKioskOnLoad) {
        go('schedule');
        openAttendanceKiosk(initialKioskAssignmentId);
      } else {
        go('dash');
      }
    });
  }).catch(function () {
    if (window.setSupabaseAccessToken) window.setSupabaseAccessToken(null);
    localStorage.removeItem('att_user');
    localStorage.removeItem('att_timeout_notice');
    sessionStorage.removeItem('att_user');
    sessionStorage.removeItem('att_mfa_pending');
    window.location.href = 'login.html';
  });

})();
