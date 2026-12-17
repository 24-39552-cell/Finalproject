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

  var scheduleTimeToSeconds = function (timeStr) {
    var value = String(timeStr || '').trim();
    if (!value) return null;
    var meridiem = /\s*(am|pm)$/i.test(value);
    if (meridiem) value = timeTo24(value);
    var match = /^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/.exec(value);
    if (!match) return null;
    return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3] || 0);
  };

  function validateScheduleValues(schedule) {
    if (!schedule.day) return 'Select at least one scheduled day (Monday to Sunday).';
    var start = scheduleTimeToSeconds(schedule.start_time);
    var cutoff = scheduleTimeToSeconds(schedule.late_after);
    var end = scheduleTimeToSeconds(schedule.end_time);
    if (start === null || cutoff === null || end === null) {
      return 'Enter valid class start, late cutoff, and end times.';
    }
    if (start >= end) return 'Class start time must be before the class end time.';
    if (cutoff < start || cutoff >= end) {
      return 'Late cutoff time must be at or after the class start and before the class end.';
    }
    return null;
  }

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
    var checkInSeconds = scheduleTimeToSeconds(effectiveTime);
    if (checkInSeconds === null) {
      return 'Enter a valid Time In (for example, 9:30 AM or 09:30).';
    }

    if (assignment.end_time) {
      var endSeconds = scheduleTimeToSeconds(assignment.end_time);
      if (endSeconds !== null && checkInSeconds > endSeconds) {
        return 'Entered Time-In (' + formatTime12(timeTo24(effectiveTime)) + ') is outside the allowed class schedule — it is later than the class end time (' + formatTime12(assignment.end_time) + ') for ' + subjectLabel + '.';
      }
    }
    return null;
  }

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

  /* ---- Auth Guard & Session ---- */
  var ME = null;
  try {
    ME = JSON.parse(localStorage.getItem('att_user'));
  } catch (err) { }

  var normalizeRole = function (role) {
    var value = String(role || '').trim().toLowerCase();
    return (value === 'administrator' || value === 'admin') ? 'Administrator' : null;
  };

  if (!ME || normalizeRole(ME.role) !== 'Administrator') {
    window.location.href = 'login.html';
    return;
  }

  window.setSupabaseAccessToken(ME.auth_access_token || ME.token, ME.auth_refresh_token);
  var verifySession;
  var token = ME.auth_access_token || ME.token;
  if (typeof token === 'string' && token.split('.').length === 2) {
    var apiBase = (window.location.port === '5500' || window.location.port === '5501')
      ? 'http://localhost:3000'
      : '';
    verifySession = fetch(apiBase + '/api/auth/me', {
      method: 'GET',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + token
      },
      credentials: 'include'
    }).then(function (response) {
      return response.json().catch(function () { return {}; }).then(function (data) {
        if (!response.ok || !data.ok || data.role !== 'Administrator') {
          throw new Error('Administrator session is invalid.');
        }
        return data;
      });
    });
  } else if (typeof token === 'string' && token.split('.').length === 3) {
    verifySession = window.supabaseAuthFetch('/auth/v1/user').then(function (authUser) {
      if (!authUser.id || (ME.auth_user_id && authUser.id !== ME.auth_user_id)) {
        throw new Error('Administrator session is invalid.');
      }
      return authUser;
    });
  } else {
    verifySession = fetch('api/auth.php?action=me', {
      method: 'GET',
      headers: {
        'Content-Type': 'application/json',
        'X-Session-Token': token
      },
      credentials: 'include'
    }).then(function (response) {
      return response.json().catch(function () { return {}; }).then(function (data) {
        if (!response.ok || !data.ok || data.role !== 'Administrator') {
          throw new Error('Administrator session is invalid.');
        }
        return data;
      });
    });
  }

  verifySession.then(function (verifiedProfile) {
    var verifiedEmail = verifiedProfile && (verifiedProfile.email || (verifiedProfile.user && verifiedProfile.user.email));
    if (!ME.email && verifiedEmail) ME.email = verifiedEmail;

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

    var profileNameEl = $('#profile-full-name');
    var profileEmailEl = $('#profile-email');
    if (profileNameEl) profileNameEl.textContent = ME.full_name || 'Admin';
    if (profileEmailEl) profileEmailEl.textContent = ME.email || ME.email_address || 'Not available';

    var profileWrap = $('#profile-menu-wrap');
    var profileTrigger = $('#profile-menu-toggle');
    var profileDropdown = $('#profile-dropdown');
    if (profileWrap && profileTrigger && profileDropdown) {
      function closeProfileDropdown(restoreFocus) {
        profileDropdown.hidden = true;
        profileTrigger.setAttribute('aria-expanded', 'false');
        if (restoreFocus) profileTrigger.focus();
      }

      profileTrigger.addEventListener('click', function () {
        var isOpen = profileTrigger.getAttribute('aria-expanded') === 'true';
        profileDropdown.hidden = isOpen;
        profileTrigger.setAttribute('aria-expanded', String(!isOpen));
      });

      document.addEventListener('click', function (ev) {
        if (!profileWrap.contains(ev.target)) closeProfileDropdown(false);
      });

      document.addEventListener('keydown', function (ev) {
        if (ev.key === 'Escape' && !profileDropdown.hidden) closeProfileDropdown(true);
      });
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
      if (pop && trigger && pop.style.display !== 'none' && !pop.contains(ev.target) && !trigger.contains(ev.target)) {
        closeCalendarPopover();
      }

      var dayWrap = $('#day-dropdown-wrap');
      if (dayWrap && dayWrap.classList.contains('is-open')) {
        if (!dayWrap.contains(ev.target)) {
          closeDayDropdown(document);
        }
      }
    });

    document.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape') {
        closeCalendarPopover();
        var dayWrap = $('#day-dropdown-wrap');
        if (dayWrap && dayWrap.classList.contains('is-open')) {
          closeDayDropdown(document);
          var toggle = $('#day-dropdown-toggle', dayWrap);
          if (toggle) toggle.focus();
        }
      }
    });

    // Initialize display with today's date
    updateTopDateDisplay(SELECTED_DATE);
    startPortalPhtClock();

    // Logout link handler
    var outLink = $('.out');
    if (outLink) {
      outLink.addEventListener('click', function (ev) {
        ev.preventDefault();
        var logoutPromise;
        if (typeof ME.token === 'string' && ME.token.split('.').length === 2) {
          var apiBase = (window.location.port === '5500' || window.location.port === '5501')
            ? 'http://localhost:3000'
            : '';
          logoutPromise = fetch(apiBase + '/api/auth/logout', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': 'Bearer ' + ME.token
            },
            credentials: 'include'
          }).catch(function () { });
        } else if (typeof ME.token === 'string' && ME.token.split('.').length === 3) {
          logoutPromise = window.supabaseAuthFetch('/auth/v1/logout', { method: 'POST' }).catch(function () { });
        } else {
          logoutPromise = fetch('api/auth.php?action=logout', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-Session-Token': ME.token
            },
            credentials: 'include'
          }).catch(function () { });
        }
        logoutPromise.finally(function () {
          window.setSupabaseAccessToken(null);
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
      if (ME && ME.token) {
        opts.headers['X-Session-Token'] = ME.token;
        opts.headers['Authorization'] = 'Bearer ' + ME.token;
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
      ['log', 'Activity Logs'],
      ['arc', 'Archive']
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

    var attendanceRateBadge = function (rate) {
      var numericRate = parseFloat(String(rate).replace(/[^0-9.-]/g, ''));
      var state = 'is-low';
      if (!isNaN(numericRate) && numericRate >= 75) state = 'is-good';
      else if (!isNaN(numericRate) && numericRate >= 50) state = 'is-warning';
      return '<span class="attendance-rate-badge ' + state + '" title="Attendance rate">' + e(rate) + '</span>';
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

    function tbl(headers, rows, tableClass, wrapperClass, colWidths) {
      var tCls = tableClass ? ' class="' + tableClass + '"' : '';
      var wCls = wrapperClass ? ' ' + wrapperClass : '';
      var colgroupHtml = '';
      if (Array.isArray(colWidths) && colWidths.length) {
        colgroupHtml = '<colgroup>' + colWidths.map(function (w) {
          return '<col' + (w ? ' style="width:' + w + '"' : '') + '>';
        }).join('') + '</colgroup>';
      }
      return (
        '<div class="tw' + wCls + '"><table' + tCls + '>' +
        colgroupHtml +
        '<thead><tr>' +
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
    var DASH_REQUEST = 0;
    var CURRENT_DASH_DATE = null;
    var SUBJECT_RANKING_CHART = null;
    var GENDER_CHART = null;

    function renderDash(targetDate, isSilent) {
      targetDate = targetDate || SELECTED_DATE || TODAY;
      var viewEl = $('#view');
      var requestId = ++DASH_REQUEST;

      // Only show full loading indicator when not a silent background sync
      // and when the dashboard layout is not already rendered for this date
      var existingGrid = $('#dash-stats-grid');
      var isSameDateRendered = existingGrid && existingGrid.getAttribute('data-date') === targetDate;

      if (!isSilent && !isSameDateRendered) {
        viewEl.innerHTML = '<div class="card"><p class="mut">Loading dashboard statistics…</p></div>';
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
              '<span class="roll-name">' + e(st.full_name) + '</span>' +
              '<span class="b" style="--c:var(--' + c + ')">' +
              e(s || (isFuture ? 'Scheduled' : 'Not yet scanned')) + '</span></div>'
            );
          }).join('')
          : '<p class="mut" style="padding:.5rem 0">No students registered yet.</p>';

        var keyLegend = [
          ['Present', 'ok'],
          ['Late', 'warn'],
          ['Absent', 'bad'],
          ['Excused', 'info'],
          [isFuture ? 'Scheduled' : 'Not yet scanned', 'line']
        ].map(function (k) {
          return '<span style="--c:var(--' + k[1] + ')">' + k[0] + '</span>';
        }).join('');

        // 7-day attendance chart based purely on database records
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

        // Scans list (Face Recognition and Fingerprint scans only)
        var rec = (d.recent_attendance || []).filter(function (a) {
          var m = String((a && a.method) || '').trim().toLowerCase();
          return m === 'facial recognition' || m === 'face recognition' || m === 'fingerprint';
        });
        var rc = '';
        if (rec.length) {
          rc = rec.slice(0, 6).map(function (a) {
            var stLower = String(a.status || '').trim().toLowerCase();
            return (
              '<div class="li" data-scan-status="' + e(stLower) + '"><span>' + e(a.student_name) + '<br><span class="mut">' +
              (a.time_in ? formatTime12(a.time_in) : '—') + ' · ' + e(a.method) + ' · ' +
              e(a.device_code || 'IoT') + '</span></span>' + bd(a.status) + '</div>'
            );
          }).join('');
        } else {
          if (isToday) rc = '<p class="mut">No scans recorded yet today.</p>';
          else if (isHistorical) rc = '<p class="mut">No attendance scans recorded on ' + e(dateShort) + '.</p>';
          else rc = '<p class="mut">Future date — no attendance has been recorded yet.</p>';
        }

        // Live / Archived label & note
        var scanHeaderTitle = isToday ? 'Live attendance scans' : ('Attendance scans · ' + dateShort);
        var scanBadge = isToday
          ? '<span class="live-label"><i></i> Live</span>'
          : (isHistorical
            ? '<span class="badge" style="background:#f1f5f9;color:#475569;font-size:0.7rem;padding:0.2rem 0.55rem;border-radius:999px;font-weight:600">Archived</span>'
            : '<span class="badge" style="background:#ede9fe;color:#6d28d9;font-size:0.7rem;padding:0.2rem 0.55rem;border-radius:999px;font-weight:600">Upcoming</span>');
        var scanNote = isToday
          ? 'Real-time attendance check-in feed.'
          : (isHistorical ? ('Verified attendance records for ' + dateLong + '.') : 'Upcoming school day.');

        // Dashboard Intro / Header
        var eyebrow = isToday ? 'ATTENDANCE OVERVIEW' : (isHistorical ? 'HISTORICAL ATTENDANCE ARCHIVE' : 'UPCOMING DATE');
        var greeting = isToday
          ? ('Good to see you, ' + e(ME.full_name || 'Administrator'))
          : ('Attendance for ' + dateLong);
        var subtitle = isToday
          ? 'Here’s what’s happening today.'
          : (isHistorical
            ? ('Showing verified attendance records and statistics for ' + dateLong + '.')
            : ('Upcoming date — No attendance has been recorded yet for ' + dateLong + '.'));

        // Dynamic Card Labels
        var stat2Label = isToday ? 'Present today' : 'Present';
        var stat2Sub = isToday ? 'Attendance recorded today' : ('Recorded Present on ' + dateShort);

        var stat3Label = isToday ? 'Late today' : 'Late';
        var stat3Sub = isToday ? 'Arrived after the cutoff' : ('Arrived after cutoff on ' + dateShort);

        var stat4Label = 'Absent / Excused';
        var stat4Sub = isToday ? 'Todays Total Absent' : ('Combined on ' + dateShort);

        var stat5Label = isToday ? 'Not yet scanned' : (isHistorical ? 'Unrecorded' : 'Scheduled students');
        var stat5Sub = isToday ? 'Awaiting today’s check-in' : (isHistorical ? 'Did not check in on date' : 'Awaiting future date');

        var statsHtml =
          stat('All Students', act, 'ok', 'Currently Enrolled') +
          stat(stat2Label, pres, 'ok', stat2Sub) +
          stat(stat3Label, late, 'warn', stat3Sub) +
          stat(stat4Label, abs + exc, 'bad', stat4Sub) +
          stat(stat5Label, pend, 'info', stat5Sub);

        var chartCardHtml =
          '<div class="panel-heading" style="margin-bottom:0.25rem"><h2>Attendance rate</h2><span class="panel-subtitle">Ending ' + dateShort + '</span></div>' +
          '<div style="font-size:0.78rem;color:var(--muted);margin-bottom:0.75rem">Daily attendance rates.</div>' +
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

        var ranking = d.subject_ranking || [];
        var rankingSubtitle = isToday
          ? 'Today'
          : (isHistorical ? dateShort : 'Upcoming');
        var rankingRowsHtml = '';
        if (ranking.length) {
          var chartMinHeightPx = Math.max(180, ranking.length * 44 + 34);
          rankingRowsHtml =
            '<div class="srank-canvas-wrap" style="min-height:' + chartMinHeightPx + 'px">' +
            '<canvas id="dash-ranking-canvas" aria-label="Subject Attendance Ranking"></canvas>' +
            '<div class="chart-tooltip" id="dash-ranking-tooltip" role="tooltip" aria-hidden="true"></div>' +
            '</div>';
        } else {
          var rankingEmptyMsg = 'No subjects scheduled for ' + (isToday ? 'today' : e(dateShort)) + '.';
          rankingRowsHtml = '<p class="mut" style="padding:0.5rem 0">' + rankingEmptyMsg + '</p>';
        }

        var rankingFootnote = isToday
          ? 'Scheduled subjects for today based on verified attendance records.'
          : (isHistorical ? ('Scheduled subjects on ' + e(dateShort) + ' based on verified attendance records.') : ('Scheduled subjects for ' + e(dateShort) + ' (upcoming).'));

        var rankingCardHtml =
          '<div class="panel-heading"><h2>Subject Attendance Ranking</h2><span class="panel-subtitle">' + e(rankingSubtitle) + '</span></div>' +
          rankingRowsHtml +
          '<p class="chart-footnote">' + rankingFootnote + '</p>';

        var genderDist = d.gender_distribution || { men: 0, women: 0, unspecified: 0, total: act, men_pct: 0, women_pct: 0 };
        var hasGenderData = (Number(genderDist.men || 0) + Number(genderDist.women || 0)) > 0;
        var genderFootnote = genderDist.unspecified > 0
          ? ('Based on active enrolled students (' + Number(genderDist.unspecified) + ' unspecified).')
          : 'Based on active enrolled student records.';
        var genderBodyHtml = hasGenderData
          ? ('<div class="gender-donut-wrap">' +
            '<div class="gender-donut-box">' +
            '<canvas id="dash-gender-canvas" aria-label="Gender Overview"></canvas>' +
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
          : '<p class="mut" style="padding:0.5rem 0">No student gender data recorded yet.</p>';
        var genderCardHtml =
          '<div class="panel-heading"><h2>Gender Overview</h2><span class="panel-subtitle">Overall Students</span></div>' +
          genderBodyHtml +
          '<p class="chart-footnote">' + genderFootnote + '</p>';

        var currentGridEl = $('#dash-stats-grid');
        var chartCardEl = $('#dash-chart-card');
        var scansCardEl = $('#dash-scans-card');
        var rankingCardEl = $('#dash-subject-ranking-card');
        var genderCardEl = $('#dash-gender-card');
        var rollCardEl = $('#dash-roll-card');

        var renderGenderChart = function (cardEl, gData) {
          var menVal = Number((gData && gData.men) || 0);
          var womenVal = Number((gData && gData.women) || 0);
          if (!cardEl || (menVal + womenVal) <= 0 || typeof window.Chart !== 'function') {
            if (GENDER_CHART) {
              GENDER_CHART.destroy();
              GENDER_CHART = null;
            }
            return;
          }
          var canvas = cardEl.querySelector('#dash-gender-canvas');
          if (!canvas) return;

          var counts = [menVal, womenVal];
          if (GENDER_CHART && GENDER_CHART.canvas === canvas) {
            GENDER_CHART.$genderMeta = gData;
            GENDER_CHART.data.datasets[0].data = counts;
            GENDER_CHART.update('none');
            return;
          }

          if (GENDER_CHART) {
            GENDER_CHART.destroy();
            GENDER_CHART = null;
          }

          GENDER_CHART = new window.Chart(canvas.getContext('2d'), {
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
          GENDER_CHART.$genderMeta = gData;
        };

        var renderSubjectRankingChart = function (cardEl, items) {
          if (!cardEl || !items || !items.length || typeof window.Chart !== 'function') {
            if (SUBJECT_RANKING_CHART) {
              SUBJECT_RANKING_CHART.destroy();
              SUBJECT_RANKING_CHART = null;
            }
            return;
          }
          var canvas = cardEl.querySelector('#dash-ranking-canvas');
          if (!canvas) return;
          var wrap = cardEl.querySelector('.srank-canvas-wrap');
          if (wrap) {
            wrap.style.minHeight = Math.max(180, items.length * 44 + 34) + 'px';
          }

          var labels = items.map(function (r) { return r.subject_name; });
          var rates = items.map(function (r) { return Math.max(0, Math.min(100, Number(r.rate || 0))); });

          if (SUBJECT_RANKING_CHART && SUBJECT_RANKING_CHART.canvas === canvas) {
            SUBJECT_RANKING_CHART.$rankingMeta = items;
            SUBJECT_RANKING_CHART.data.labels = labels;
            SUBJECT_RANKING_CHART.data.datasets[0].data = rates;
            SUBJECT_RANKING_CHART.update('none');
            return;
          }

          if (SUBJECT_RANKING_CHART) {
            SUBJECT_RANKING_CHART.destroy();
            SUBJECT_RANKING_CHART = null;
          }

          var valueLabelPlugin = {
            id: 'subjectRankingValueLabels',
            afterDatasetsDraw: function (chart) {
              var ctx = chart.ctx;
              var meta = chart.getDatasetMeta(0);
              if (!meta || !meta.data) return;
              ctx.save();
              ctx.font = '700 12px Inter, system-ui, -apple-system, sans-serif';
              ctx.fillStyle = '#1e293b';
              ctx.textBaseline = 'middle';
              ctx.textAlign = 'left';
              meta.data.forEach(function (bar, index) {
                var val = chart.data.datasets[0].data[index];
                ctx.fillText(val + '%', bar.x + 6, bar.y);
              });
              ctx.restore();
            }
          };

          SUBJECT_RANKING_CHART = new window.Chart(canvas.getContext('2d'), {
            type: 'bar',
            data: {
              labels: labels,
              datasets: [{
                label: 'Attendance Rate',
                data: rates,
                backgroundColor: '#0a5c36',
                hoverBackgroundColor: '#0c7042',
                borderRadius: 3,
                barPercentage: 0.62,
                categoryPercentage: 0.78,
                maxBarThickness: 32
              }]
            },
            options: {
              indexAxis: 'y',
              responsive: true,
              maintainAspectRatio: false,
              animation: { duration: 250 },
              layout: { padding: { right: 44, top: 4, bottom: 0, left: 0 } },
              plugins: {
                legend: { display: false },
                tooltip: {
                  enabled: false,
                  external: function (context) {
                    var tooltipModel = context.tooltip;
                    var tip = cardEl.querySelector('#dash-ranking-tooltip');
                    var wrapEl = cardEl.querySelector('.srank-canvas-wrap');
                    if (!tip || !wrapEl) return;

                    if (!tooltipModel || tooltipModel.opacity === 0 || !tooltipModel.dataPoints || !tooltipModel.dataPoints.length) {
                      tip.classList.remove('is-visible');
                      tip.setAttribute('aria-hidden', 'true');
                      return;
                    }

                    var dp = tooltipModel.dataPoints[0];
                    var metaList = context.chart.$rankingMeta || [];
                    var item = metaList[dp.dataIndex] || {};
                    var rateVal = item.rate != null ? item.rate : dp.parsed.x;
                    var absExc = item.absent_excused != null
                      ? Number(item.absent_excused)
                      : (Number(item.absent || 0) + Number(item.excused || 0));

                    tip.innerHTML =
                      '<div class="chart-tooltip-head">' +
                      '<span class="chart-tooltip-date">' + e(item.subject_name || dp.label || '') + '</span>' +
                      '<span class="chart-tooltip-rate">' + e(String(rateVal)) + '%</span>' +
                      '</div>' +
                      '<div class="chart-tooltip-row"><span class="chart-tooltip-label"><i class="chart-tooltip-dot ok"></i>Present</span><span class="chart-tooltip-val">' + Number(item.present || 0) + '</span></div>' +
                      '<div class="chart-tooltip-row"><span class="chart-tooltip-label"><i class="chart-tooltip-dot warn"></i>Late</span><span class="chart-tooltip-val">' + Number(item.late || 0) + '</span></div>' +
                      '<div class="chart-tooltip-row"><span class="chart-tooltip-label"><i class="chart-tooltip-dot bad"></i>Absent / Excused</span><span class="chart-tooltip-val">' + absExc + '</span></div>' +
                      '<div class="chart-tooltip-foot"><span>Enrolled Students</span><span>' + Number(item.total || 0) + '</span></div>';

                    tip.classList.add('is-visible');
                    tip.setAttribute('aria-hidden', 'false');

                    var tipW = tip.offsetWidth;
                    var tipH = tip.offsetHeight;
                    var caretX = tooltipModel.caretX || (wrapEl.clientWidth / 2);
                    var caretY = tooltipModel.caretY || (wrapEl.clientHeight / 2);
                    var left = Math.max(8, Math.min(wrapEl.clientWidth - tipW - 8, caretX - (tipW / 2)));
                    var top = caretY - tipH - 14;
                    if (top < 4) top = Math.min(Math.max(4, wrapEl.clientHeight - tipH - 4), caretY + 14);
                    tip.style.left = left + 'px';
                    tip.style.top = Math.max(4, top) + 'px';
                  }
                }
              },
              scales: {
                x: {
                  min: 0,
                  max: 100,
                  ticks: {
                    stepSize: 20,
                    color: '#64748b',
                    font: { size: 11, family: 'Inter, system-ui, -apple-system, sans-serif' },
                    callback: function (value) { return value + '%'; }
                  },
                  grid: { color: '#e2e8f0', tickLength: 4 },
                  border: { color: '#d8e1ec' }
                },
                y: {
                  ticks: {
                    color: '#1e293b',
                    font: { size: 12, weight: '500', family: 'Inter, system-ui, -apple-system, sans-serif' }
                  },
                  grid: { display: false },
                  border: { color: '#d8e1ec' }
                }
              }
            },
            plugins: [valueLabelPlugin]
          });
          SUBJECT_RANKING_CHART.$rankingMeta = items;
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

        // Seamless in-place DOM update when dashboard shell is already rendered for this date
        if (currentGridEl && chartCardEl && scansCardEl && rankingCardEl && genderCardEl && currentGridEl.getAttribute('data-date') === targetDate) {
          currentGridEl.innerHTML = statsHtml;
          chartCardEl.innerHTML = chartCardHtml;
          bindChartTooltips(chartCardEl);
          scansCardEl.innerHTML = scansCardHtml;
          var existingCanvas = rankingCardEl.querySelector('#dash-ranking-canvas');
          if (ranking.length && existingCanvas && SUBJECT_RANKING_CHART && SUBJECT_RANKING_CHART.canvas === existingCanvas) {
            var subEl = rankingCardEl.querySelector('.panel-subtitle');
            if (subEl) subEl.textContent = rankingSubtitle;
            var footEl = rankingCardEl.querySelector('.chart-footnote');
            if (footEl) footEl.textContent = rankingFootnote;
            renderSubjectRankingChart(rankingCardEl, ranking);
          } else {
            rankingCardEl.innerHTML = rankingCardHtml;
            renderSubjectRankingChart(rankingCardEl, ranking);
          }

          var existingGenderCanvas = genderCardEl.querySelector('#dash-gender-canvas');
          if (hasGenderData && existingGenderCanvas && GENDER_CHART && GENDER_CHART.canvas === existingGenderCanvas) {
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

          if (rollCardEl) {
            var wasRollOpen = rollCardEl.hasAttribute('open');
            rollCardEl.innerHTML = '<summary>' + (isToday ? "Today's roll call" : ("Roll call for " + dateLong)) + '</summary><div class="roll">' + tiles + '</div><p class="key">' + keyLegend + '</p>';
            if (wasRollOpen) rollCardEl.setAttribute('open', '');
          }
        } else {
          // Full render when switching dates or entering dashboard view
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
            '<div class="card" id="dash-subject-ranking-card">' + rankingCardHtml + '</div>' +
            '</div>' +
            '<div class="g2 dash-lower" style="margin-top:1.5rem">' +
            '<div class="card" id="dash-gender-card">' + genderCardHtml + '</div>' +
            '<div class="card" id="dash-scans-card">' + scansCardHtml + '</div>' +
            '</div>' +
            '<details class="card dash-roll" id="dash-roll-card"><summary>' + (isToday ? "Today's roll call" : ("Roll call for " + dateLong)) + '</summary><div class="roll">' + tiles + '</div>' +
            '<p class="key">' + keyLegend + '</p>' +
            '</details>';

          var resetBtn = $('#dash-reset-today');
          if (resetBtn) {
            resetBtn.addEventListener('click', function () {
              SELECTED_DATE = TODAY;
              updateTopDateDisplay(SELECTED_DATE);
              renderDash(SELECTED_DATE);
            });
          }
          bindChartTooltips($('#dash-chart-card'));
          renderSubjectRankingChart($('#dash-subject-ranking-card'), ranking);
          renderGenderChart($('#dash-gender-card'), genderDist);
        }
      }).catch(function (err) {
        if (requestId !== DASH_REQUEST) return;
        if (!isSilent) {
          viewEl.innerHTML = '<div class="card error show"><p>Failed to load dashboard: ' + e(err.message) + '</p></div>';
        } else {
          console.warn('Dashboard background sync:', err.message);
        }
      });
    }

    /* 2. Attendance Records View (FR-42, FR-32, FR-33) */
    var ATT_PAGE = 1;
    var ATT_PAGE_SIZE = 5;

    function renderAtt() {
      ATT_PAGE = 1;
      var viewEl = $('#view');
      var secOpts = buildAdminClassSubjectOptions();
      var statusOpts = ['Present', 'Late', 'Absent', 'Excused'];
      var methodOpts = ['Facial Recognition', 'Fingerprint', 'Manual'];

      viewEl.innerHTML =
        '<div class="bar">' +
        inp('q', 'Search student ID or name', 'search', F.q) +
        inp('d', 'Date', 'date', F.d) +
        sel('att_cls', 'All classes', secOpts, F.att_cls) +
        sel('st', 'All statuses', statusOpts, F.st) +
        sel('m', 'All methods', methodOpts, F.m) +
        '<button class="btn" data-a="ma">Mark attendance manually</button>' +
        '</div>' +
        '<div class="card" id="tb"><p class="mut">Loading attendance records…</p></div>';

      fetchAttendanceTable();
    }

    function studentInitials(name) {
      var parts = String(name || 'S').replace(/[^A-Za-z0-9\s]/g, '').trim().split(/\s+/).filter(Boolean);
      return parts.map(function (p) { return p.charAt(0); }).join('').slice(0, 2).toUpperCase() || 'ST';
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

      tbEl.innerHTML =
        '<p class="mut">' + total + ' attendance record(s) found.' + (F.d ? ' (Filtered by ' + F.d + ')' : ' (Showing recent records)') + '</p>' +
        tbl(
          ['Date', 'Time', 'Student ID', 'Student', 'Section', 'Subject', 'Status', 'Method', 'Actions'],
          pagedRows.map(function (a) {
            var photoUrl = a.face_image_url || a.photo_url || null;
            var stuCell = '<button type="button" class="att-stu-btn" data-a="va" data-id="' + e(a.id) + '" title="View student attendance details">' +
              renderAvatarHtml(photoUrl, a.student_name, 'att-avatar') +
              '<span>' + e(a.student_name) + '</span>' +
              '</button>';
            return [
              e(a.date),
              a.time_in ? e(formatTime12(a.time_in)) : '—',
              e(a.student_ext_id),
              stuCell,
              e(a.section_name || 'Unassigned'),
              e(a.subject_name || '—'),
              bd(a.status),
              e(a.method),
              btn('va', a.id, 'View Details') + btn('corr', a.id, 'Update Status')
            ];
          })
        ) +
        renderAttPagination(ATT_PAGE, totalPages, total, startEntry, endEntry);
    }

    var LAST_ATT_JSON = '';
    var LAST_ATT_ROWS = [];
    function fetchAttendanceTable(isSilent) {
      var tbEl = $('#tb');
      if (!tbEl) return;

      var params = [];
      var parsedClass = parseClassSubjectFilter(F.att_cls);
      if (F.q) params.push('q=' + encodeURIComponent(F.q));
      if (F.d) params.push('date=' + encodeURIComponent(F.d));
      if (parsedClass.sectionId) params.push('section_id=' + encodeURIComponent(parsedClass.sectionId));
      if (parsedClass.subjectName) params.push('subject_name=' + encodeURIComponent(parsedClass.subjectName));
      if (F.st) params.push('status=' + encodeURIComponent(F.st));
      if (F.m) params.push('method=' + encodeURIComponent(F.m));

      apiJSON('attendance.php?' + params.join('&')).then(function (rows) {
        rows = rows || [];
        var rowsHash = JSON.stringify(rows);
        if (isSilent && rowsHash === LAST_ATT_JSON) {
          return; // Identical dataset, avoid re-rendering DOM
        }
        LAST_ATT_JSON = rowsHash;
        LAST_ATT_ROWS = rows;

        LAST_TABLE = [
          ['Date', 'Time', 'Student ID', 'Student', 'Section', 'Subject', 'Status', 'Method', 'Device / Source']
        ].concat(rows.map(function (r) {
          return [
            r.date,
            r.time_in ? formatTime12(r.time_in) : '—',
            r.student_ext_id,
            r.student_name,
            r.section_name || '—',
            r.subject_name || '—',
            r.status,
            r.method,
            r.device_code || (r.method === 'Manual' ? 'Manual' : r.method === 'Facial Recognition' ? 'ESP32-CAM' : 'IoT')
          ];
        }));

        renderAttTable(rows);
      }).catch(function (err) {
        if (!isSilent) {
          tbEl.innerHTML = '<p class="error show">Failed to load attendance records: ' + e(err.message) + '</p>';
        } else {
          console.warn('Attendance live update sync:', err.message);
        }
      });
    }

    /* 3. Students View */
    var STU_PAGE = 1;
    var STU_PAGE_SIZE = 10;

    function renderStu() {
      STU_PAGE = 1;
      var viewEl = $('#view');
      var secOpts = buildAdminClassSubjectOptions();
      var gradeOpts = getGradeLevels();

      viewEl.innerHTML =
        '<div class="bar">' +
        inp('q', 'Search student ID or name', 'search', F.q) +
        sel('stu_cls', 'All classes', secOpts, F.stu_cls) +
        sel('grd', 'All grades', gradeOpts, F.grd) +
        sel('gen', 'All genders', ['Male', 'Female', 'Not set'], F.gen) +
        '</div>' +
        '<div class="card" id="tb"><p class="mut">Loading students…</p></div>';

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
      var parsedClass = parseClassSubjectFilter(F.stu_cls);
      if (F.q) params.push('q=' + encodeURIComponent(F.q));
      if (parsedClass.sectionId) params.push('section_id=' + encodeURIComponent(parsedClass.sectionId));
      if (F.grd) params.push('grade_level=' + encodeURIComponent(F.grd));
      if (F.st) params.push('status=' + encodeURIComponent(F.st));
      if (F.gen) params.push('gender=' + encodeURIComponent(F.gen));

      apiJSON('students.php?' + params.join('&')).then(function (rows) {
        rows = rows || [];
        if (F.st) {
          rows = rows.filter(function (x) {
            return (x.is_active ? 'Active' : 'Inactive') === F.st;
          });
        }
        if (F.gen) {
          rows = rows.filter(function (x) {
            var gender = String(x.gender || '').trim();
            if (String(F.gen).toLowerCase() === 'not set') return !gender;
            return gender.toLowerCase() === String(F.gen).toLowerCase();
          });
        }
        if (F.grd) {
          rows = rows.filter(function (x) {
            return String(x.grade_level || '').toLowerCase() === String(F.grd).toLowerCase();
          });
        }
        var total = rows.length;
        var totalPages = Math.max(1, Math.ceil(total / STU_PAGE_SIZE));

        if (STU_PAGE > totalPages) {
          STU_PAGE = totalPages;
        }

        var startEntry = total === 0 ? 0 : ((STU_PAGE - 1) * STU_PAGE_SIZE + 1);
        var endEntry = Math.min(STU_PAGE * STU_PAGE_SIZE, total);
        var pagedRows = rows.slice((STU_PAGE - 1) * STU_PAGE_SIZE, STU_PAGE * STU_PAGE_SIZE);

        var showingText = total === 0
          ? 'Showing 0 students'
          : total + ' student(s) registered. ';

        var showSubjectCol = Boolean(parsedClass.sectionId);
        var stuHeaders = ['Student ID', 'Name', 'Gender', 'Grade', 'Section'];
        if (showSubjectCol) stuHeaders.push('Subject Name');
        stuHeaders.push('Face Biometrics', 'Fingerprint', 'Actions');

        tbEl.innerHTML =
          '<p class="mut">' + showingText + '</p>' +
          tbl(
            stuHeaders,
            pagedRows.map(function (x) {
              var fingerprintRegistered = studentHasFingerprint(x);
              var genderDisplay = String(x.gender || '').trim();
              var rowCells = [
                e(x.student_id),
                e(x.full_name),
                genderDisplay ? e(genderDisplay) : '<span class="bad">Not set</span>',
                e(x.grade_level || '—'),
                e(x.section_name || 'Unassigned')
              ];
              if (showSubjectCol) {
                var stuSubjects = resolveAssignedSubjectLabel(x.section_id, x.section_name, x.grade_level, parsedClass.subjectName, x.subject_name);
                rowCells.push(formatSubjectsTwoPerLineHtml(stuSubjects));
              }
              rowCells.push(
                bd(x.face_registered ? 'Yes' : 'No'),
                bd(fingerprintRegistered ? 'Yes' : 'No'),
                btn('es', x.id, 'Edit') +
                (x.is_active
                  ? '<button class="sb" data-a="ts" data-id="' + x.id + '" style="color:var(--bad,#b3261e)">Deactivate</button>'
                  : '<button class="sb" data-a="ts" data-id="' + x.id + '" style="color:var(--ok,#0a5c36);font-weight:600">Activate</button>') +
                btn('ds', x.id, 'Delete')
              );
              return rowCells;
            })
          ) +
          renderStuPagination(STU_PAGE, totalPages, total, startEntry, endEntry);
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
        '<button class="btn" data-a="at">Add Teacher</button>' +
        '<button class="btn" data-a="ats">Assign Teacher to Subject</button>' +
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

        tbEl.innerHTML =
          '<p class="mut">' + rows.length + ' teacher account(s) registered.</p>' +
          tbl(
            ['Teacher ID', 'Name', 'Email Address', 'Assigned Section', 'Subject', 'Actions'],
            rows.map(function (x) {
              return [
                'T-' + p2(x.id),
                e(x.full_name),
                e(x.email),
                e((function (sectionsText) {
                  var seen = {};
                  var unique = [];
                  String(sectionsText || '').split(',').forEach(function (part) {
                    var trimmed = part.trim();
                    var key = trimmed.toLowerCase();
                    if (trimmed && !seen[key]) {
                      seen[key] = true;
                      unique.push(trimmed);
                    }
                  });
                  return unique.join(', ');
                })(x.sections) || 'Unassigned'),
                formatSubjectsTwoPerLineHtml(x.subjects),
                btn('et', x.id, 'Edit Account') +
                btn('dt', x.id, 'Delete Account')
              ];
            })
          );
      }).catch(function (err) {
        tbEl.innerHTML = '<p class="error show">Failed to load teachers: ' + e(err.message) + '</p>';
      });
    }

    /* 6. Classes & Settings View */
    var CLS_PAGE = 1;
    var CLS_PAGE_SIZE = 5;
    var SCH_PAGE = 1;
    var SCH_PAGE_SIZE = 5;
    var LAST_CLS_ROWS = [];
    var LAST_SCH_ROWS = [];

    function renderSettingsPagination(attrName, noun, currentPage, totalPages, total, startEntry, endEntry) {
      if (total === 0) {
        return (
          '<div class="pagination-bar">' +
          '<div class="pagination-info">Showing <strong>0</strong> ' + noun + '</div>' +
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
        if (p === '...') return '<span class="pg-ellipsis">&hellip;</span>';
        var isActive = p === currentPage;
        return (
          '<button type="button" class="pg-btn' + (isActive ? ' is-active' : '') + '"' +
          ' ' + attrName + '="' + p + '"' +
          ' data-total-pages="' + totalPages + '"' +
          (isActive ? ' aria-current="page"' : '') + '>' +
          p +
          '</button>'
        );
      }).join('');

      return (
        '<div class="pagination-bar">' +
        '<div class="pagination-info">' +
        'Showing <strong>' + startEntry + '–' + endEntry + '</strong> of <strong>' + total + '</strong> ' + noun +
        ' <span class="mut" style="margin-left:6px;">(Page ' + currentPage + ' of ' + totalPages + ')</span>' +
        '</div>' +
        '<div class="pagination-controls">' +
        '<button type="button" class="pg-btn pg-prev" ' + attrName + '="prev" data-total-pages="' + totalPages + '"' + prevDisabled + '>Previous</button>' +
        pageButtonsHtml +
        '<button type="button" class="pg-btn pg-next" ' + attrName + '="next" data-total-pages="' + totalPages + '"' + nextDisabled + '>Next</button>' +
        '</div>' +
        '</div>'
      );
    }

    function renderClsCard() {
      var card = $('#cls-card');
      if (!card) return;
      var total = LAST_CLS_ROWS.length;
      var totalPages = Math.max(1, Math.ceil(total / CLS_PAGE_SIZE));
      if (CLS_PAGE > totalPages) CLS_PAGE = totalPages;
      var startEntry = total === 0 ? 0 : ((CLS_PAGE - 1) * CLS_PAGE_SIZE + 1);
      var endEntry = Math.min(CLS_PAGE * CLS_PAGE_SIZE, total);
      var pagedRows = LAST_CLS_ROWS.slice((CLS_PAGE - 1) * CLS_PAGE_SIZE, CLS_PAGE * CLS_PAGE_SIZE);

      card.innerHTML =
        '<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:1rem;flex-wrap:wrap;gap:0.75rem;">' +
        '<div style="display:flex;align-items:center;gap:1rem;flex-wrap:wrap;">' +
        '<h2 style="margin:0">Classes and sections</h2>' +
        '<button class="btn" data-a="asec" style="display:inline-flex;align-items:center;gap:.35rem;padding:.4rem .9rem;font-size:0.875rem;">' +
        '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>' +
        'Add section</button>' +
        '</div>' +
        '</div>' +
        tbl(
          ['Section', 'Subject', 'Grade / SY', 'Active students', 'Assigned Teacher', 'Options'],
          pagedRows
        ) +
        renderSettingsPagination('data-cls-page', 'classes', CLS_PAGE, totalPages, total, startEntry, endEntry);
    }

    function renderSchCard() {
      var card = $('#sch-card');
      if (!card) return;
      var total = LAST_SCH_ROWS.length;
      var totalPages = Math.max(1, Math.ceil(total / SCH_PAGE_SIZE));
      if (SCH_PAGE > totalPages) SCH_PAGE = totalPages;
      var startEntry = total === 0 ? 0 : ((SCH_PAGE - 1) * SCH_PAGE_SIZE + 1);
      var endEntry = Math.min(SCH_PAGE * SCH_PAGE_SIZE, total);
      var pagedRows = LAST_SCH_ROWS.slice((SCH_PAGE - 1) * SCH_PAGE_SIZE, SCH_PAGE * SCH_PAGE_SIZE);

      var hasAnyExistingSchedule = false;
      var hasUnscheduledTarget = false;
      (SECTIONS || []).forEach(function (sec) {
        var subs = getSectionSubjects(sec);
        if (!subs.length) {
          if (hasAnySchedule(getSubjectSchedule(sec, '', true))) hasAnyExistingSchedule = true;
          else hasUnscheduledTarget = true;
        } else {
          subs.forEach(function (sub) {
            if (hasAnySchedule(getSubjectSchedule(sec, sub, true))) hasAnyExistingSchedule = true;
            else hasUnscheduledTarget = true;
          });
        }
      });
      var headerScheduleLabel = (!hasUnscheduledTarget && hasAnyExistingSchedule) ? 'Edit Schedule' : 'Add Schedule';
      var headerScheduleIcon = headerScheduleLabel === 'Edit Schedule'
        ? '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>'
        : '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>';

      card.innerHTML =
        '<div class="schedule-card-heading">' +
        '<h2 style="margin:0">Attendance Schedules & Late Cutoffs</h2>' +
        '<button class="btn" data-a="asch" style="display:inline-flex;align-items:center;gap:.35rem;padding:.4rem .9rem;font-size:.875rem;white-space:nowrap;">' +
        headerScheduleIcon +
        headerScheduleLabel + '</button>' +
        '</div>' +
        '<p class="mut schedule-card-subtitle">Set class start times, late cutoffs, and end times per section &amp; subject.</p>' +
        tbl(
          ['Section', 'Subject', 'Day', 'Start Time', 'Late Threshold', 'End Time', 'Options'],
          pagedRows,
          'schedule-table',
          'schedule-table-wrap',
          ['11%', '12%', '14%', '12%', '14%', '11%', '26%']
        ) +
        renderSettingsPagination('data-sch-page', 'schedules', SCH_PAGE, totalPages, total, startEntry, endEntry);
    }

    function renderCls() {
      CLS_PAGE = 1;
      SCH_PAGE = 1;
      var viewEl = $('#view');
      viewEl.innerHTML = '<div class="card"><p class="mut">Loading classes and schedules…</p></div>';

      apiJSON('sections.php?refresh=' + Date.now()).then(function (secs) {
        secs = secs || [];
        SECTIONS = secs;

        var classRows = [];
        var scheduleRows = [];

        secs.forEach(function (s) {
          var subjects = getSectionSubjects(s);
          if (!subjects.length) {
            var sectionSchedule = getSubjectSchedule(s, '', true);
            var hasSchedule = hasAnySchedule(sectionSchedule);
            classRows.push([
              e(s.name),
              '—',
              e((s.grade_level || '') + (s.school_year ? ' (' + s.school_year + ')' : '')),
              s.active_students || 0,
              e(s.teachers || 'Unassigned'),
              btn('esec', s.id, 'Edit') + btn('dsec', s.id, 'Delete')
            ]);
            var dayText = sectionSchedule && sectionSchedule.day ? e(sectionSchedule.day) : '<i>Not set</i>';
            var endText = sectionSchedule && sectionSchedule.end_time ? e(formatTime12(sectionSchedule.end_time)) : '<i>Not set</i>';
            scheduleRows.push([
              e(s.name),
              '—',
              dayText,
              sectionSchedule && sectionSchedule.start_time ? formatTime12(sectionSchedule.start_time) : '<i>Not set</i>',
              sectionSchedule && sectionSchedule.late_after ? formatTime12(sectionSchedule.late_after) : '<i>Not set</i>',
              endText,
              btn('esch', s.id, hasSchedule ? 'Edit Schedule' : 'Add Schedule') +
              btn('dsch', s.id, 'Remove Schedule')
            ]);
          } else {
            subjects.forEach(function (sub) {
              var sched = getSubjectSchedule(s, sub, true);
              var hasSched = hasAnySchedule(sched);
              var teacher = getSubjectTeacher(s, sub);
              classRows.push([
                e(s.name),
                e(sub),
                e((s.grade_level || '') + (s.school_year ? ' (' + s.school_year + ')' : '')),
                s.active_students || 0,
                e(teacher || 'Unassigned'),
                btn('esec', s.id, 'Edit', { subject: sub }) + btn('dsec', s.id, 'Delete', { subject: sub })
              ]);
              var dayVal = sched && (sched.day || sched.days) ? (sched.day || sched.days) : '';
              var dayText = dayVal ? e(dayVal) : '<i>Not set</i>';
              var endText = sched && sched.end_time ? e(formatTime12(sched.end_time)) : '<i>Not set</i>';
              scheduleRows.push([
                e(s.name),
                e(sub),
                dayText,
                sched && sched.start_time ? formatTime12(sched.start_time) : '<i>Not set</i>',
                sched && sched.late_after ? formatTime12(sched.late_after) : '<i>Not set</i>',
                endText,
                btn('esch', s.id, hasSched ? 'Edit Schedule' : 'Add Schedule', { subject: sub }) +
                btn('dsch', s.id, 'Remove Schedule', { subject: sub })
              ]);
            });
          }
        });

        LAST_CLS_ROWS = classRows;
        LAST_SCH_ROWS = scheduleRows;

        viewEl.innerHTML =
          '<div class="card" id="cls-card"></div>' +
          '<div class="card" id="sch-card" style="margin-top:1.5rem"></div>';
        renderClsCard();
        renderSchCard();
      }).catch(function (err) {
        viewEl.innerHTML = '<div class="card error show"><p>Failed to load classes and settings: ' + e(err.message) + '</p></div>';
      });
    }

    /* 7. Reports View */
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

      var parsedRepClass = parseClassSubjectFilter(F.rep_cls);
      var selectedClassOpt = buildAdminClassSubjectOptions().filter(function (opt) {
        return opt.id === String(F.rep_cls || '');
      })[0];
      var classSummary = selectedClassOpt ? ' for ' + e(selectedClassOpt.name) : '';

      tbEl.innerHTML =
        '<p class="mut">' + repType + ' report' + classSummary + ' (' + range + ') · ' + total + ' student(s) included.</p>' +
        tbl(
          ['Student ID', 'Name', 'Section', 'Subject Name', 'Present', 'Late', 'Absent', 'Excused'],
          pagedRows.map(function (r) {
            var subjectLabel = resolveAssignedSubjectLabel(r.section_id, r.section_name, r.grade_level, parsedRepClass.subjectName, r.subject_name);
            return [
              e(r.student_id),
              e(r.full_name),
              e(r.section_name || 'Unassigned'),
              formatSubjectsTwoPerLineHtml(subjectLabel),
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

    function formatSubjectsTwoPerLineHtml(subjectsText) {
      var raw = String(subjectsText || '').trim();
      if (!raw || raw === '—') return '—';
      var items = raw.split(',').map(function (s) { return s.trim(); }).filter(Boolean);
      if (!items.length) return '—';
      var lines = [];
      for (var i = 0; i < items.length; i += 2) {
        lines.push(items.slice(i, i + 2).map(e).join(', '));
      }
      return '<span style="display:inline-block;line-height:1.45;">' + lines.join('<br>') + '</span>';
    }

    function resolveAssignedSubjectLabel(sectionId, sectionName, gradeLevel, selectedSubject, fallbackSubject) {
      if (selectedSubject) return selectedSubject;
      var matchedSection = (SECTIONS || []).filter(function (s) {
        if (sectionId && String(s.id) === String(sectionId)) return true;
        if (sectionName && String(s.name || '').trim().toLowerCase() === String(sectionName).trim().toLowerCase()) {
          if (!gradeLevel || !s.grade_level) return true;
          return String(s.grade_level).trim().toLowerCase() === String(gradeLevel).trim().toLowerCase();
        }
        return false;
      })[0];
      if (matchedSection) {
        var subjects = getSectionSubjects(matchedSection);
        if (subjects.length) return subjects.join(', ');
      }
      return fallbackSubject || '';
    }

    function buildAdminClassSubjectOptions() {
      var opts = [];
      (SECTIONS || []).forEach(function (s) {
        var baseLabel = s.name + (s.grade_level ? ' (' + s.grade_level + ')' : '');
        var subjects = getSectionSubjects(s);
        if (subjects.length) {
          subjects.forEach(function (sub) {
            opts.push({
              id: String(s.id) + '::' + sub,
              name: baseLabel + ' - ' + sub
            });
          });
        } else {
          opts.push({
            id: String(s.id),
            name: baseLabel
          });
        }
      });
      return opts;
    }

    function parseClassSubjectFilter(rawValue) {
      var raw = String(rawValue || '').trim();
      if (!raw) return { sectionId: '', subjectName: '' };
      var sepIdx = raw.indexOf('::');
      if (sepIdx >= 0) {
        return {
          sectionId: raw.slice(0, sepIdx),
          subjectName: raw.slice(sepIdx + 2)
        };
      }
      return { sectionId: raw, subjectName: '' };
    }

    function renderRep() {
      REP_PAGE = 1;
      var viewEl = $('#view');
      var secOpts = buildAdminClassSubjectOptions();
      var reportTypes = ['Daily', 'Weekly', 'Monthly'];

      viewEl.innerHTML =
        '<div class="bar">' +
        '<select data-f="t" aria-label="Report type">' +
        reportTypes.map(function (x) {
          return '<option' + (x === (F.t || 'Daily') ? ' selected' : '') + '>' + x + '</option>';
        }).join('') +
        '</select>' +
        inp('d', 'Report date', 'date', F.d || TODAY) +
        sel('rep_cls', 'All classes', secOpts, F.rep_cls) +
        '<button class="btn" data-a="dl_excel">Export to Excel</button>' +
        '</div>' +
        '<div class="card" id="tb"><p class="mut">Loading report data…</p></div>';

      fetchReportData();
    }

    function fetchReportData(logGeneration) {
      var tbEl = $('#tb');
      if (!tbEl) return;

      var repType = F.t || 'Daily';
      var repDate = F.d || TODAY;
      var parsedClass = parseClassSubjectFilter(F.rep_cls);
      var params = ['type=' + encodeURIComponent(repType), 'date=' + encodeURIComponent(repDate)];
      if (parsedClass.sectionId) params.push('section_id=' + encodeURIComponent(parsedClass.sectionId));
      if (parsedClass.subjectName) params.push('subject_name=' + encodeURIComponent(parsedClass.subjectName));
      if (logGeneration) params.push('activity=generated');

      apiJSON('reports.php?' + params.join('&')).then(function (res) {
        var rows = (res && res.rows) || [];
        var range = res ? res.date_from + ' to ' + res.date_to : repDate;

        LAST_TABLE = [
          ['Student ID', 'Name', 'Section', 'Subject Name', 'Present', 'Late', 'Absent', 'Excused']
        ].concat(rows.map(function (r) {
          var subjectLabel = resolveAssignedSubjectLabel(r.section_id, r.section_name, r.grade_level, parsedClass.subjectName, r.subject_name);
          return [
            r.student_id,
            r.full_name,
            r.section_name || '—',
            subjectLabel || '—',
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

    /* 8. Activity Logs View */
    var LOG_PAGE = 1;
    var LOG_PAGE_SIZE = 10;

    function renderLog() {
      LOG_PAGE = 1;
      var viewEl = $('#view');
      var logCategories = [
        'All Categories',
        'Account Creation and Modification',
        'Student Registration and Modification',
        'Facial and Fingerprint Registration',
        'Manual Attendance Modification',
        'Schedule Creation and Modification',
        'Attendance Report Generation'
      ];
      viewEl.innerHTML =
        '<div class="bar">' +
        inp('q', 'Search description, user, or details', 'search', F.q) +
        sel('cat', 'All Categories', logCategories.slice(1), F.cat) +
        '</div>' +
        '<div class="card" id="tb"><p class="mut">Loading activity logs…</p></div>';

      fetchLogsTable();
    }

    function renderLogPagination(currentPage, totalPages, total, startEntry, endEntry) {
      if (total === 0) {
        return (
          '<div class="pagination-bar">' +
          '<div class="pagination-info">Showing <strong>0</strong> entries</div>' +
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
          ' data-log-page="' + p + '"' +
          ' data-total-pages="' + totalPages + '"' +
          (isActive ? ' aria-current="page"' : '') + '>' +
          p +
          '</button>'
        );
      }).join('');

      return (
        '<div class="pagination-bar">' +
        '<div class="pagination-info">' +
        'Showing <strong>' + startEntry + '–' + endEntry + '</strong> of <strong>' + total + '</strong> entries' +
        ' <span class="mut" style="margin-left:6px;">(Page ' + currentPage + ' of ' + totalPages + ')</span>' +
        '</div>' +
        '<div class="pagination-controls">' +
        '<button type="button" class="pg-btn pg-prev" data-log-page="prev" data-total-pages="' + totalPages + '"' + prevDisabled + '>' +
        'Previous' +
        '</button>' +
        pageButtonsHtml +
        '<button type="button" class="pg-btn pg-next" data-log-page="next" data-total-pages="' + totalPages + '"' + nextDisabled + '>' +
        'Next' +
        '</button>' +
        '</div>' +
        '</div>'
      );
    }

    function formatLogCategory(rawCat, action, details) {
      var c = String(rawCat || '').trim();
      var act = String(action || '').toLowerCase();
      var det = String(details || '').toLowerCase();
      var cLower = c.toLowerCase();

      // Preserve the authentication audit category as well as normalized activity categories.
      if (cLower === 'attendance correction or manual modification' ||
        cLower === 'manual attendance modification') {
        return 'Manual Attendance Modification';
      }
      if (cLower === 'authentication') {
        return 'Authentication';
      }
      if (cLower.includes('student') || act.includes('student') || det.includes('student')) {
        return 'Student Registration and Modification';
      }
      if (cLower.includes('account') || cLower.includes('teacher') || cLower.includes('staff') || cLower.includes('user') || act.includes('teacher') || det.includes('teacher') || act.includes('admin') || det.includes('admin')) {
        return 'Account Creation and Modification';
      }
      if (cLower.includes('fingerprint') || cLower.includes('facial') || cLower.includes('biometric') || act.includes('fingerprint') || act.includes('face') || det.includes('fingerprint') || det.includes('face')) {
        return 'Facial and Fingerprint Registration';
      }
      if (cLower.includes('report') || act.includes('report') || det.includes('report')) {
        return 'Attendance Report Generation';
      }
      if (cLower.includes('schedule') || cLower.includes('class') || cLower.includes('section') || cLower.includes('subject') || act.includes('schedule') || act.includes('section') || act.includes('subject') || det.includes('schedule') || det.includes('section') || det.includes('subject')) {
        return 'Schedule Creation and Modification';
      }
      if (cLower.includes('device') || act.includes('device') || det.includes('device')) {
        return 'Device Connection and Disconnection';
      }
      if (cLower.includes('attendance') || act.includes('attendance') || det.includes('attendance')) {
        return 'Manual Attendance Modification';
      }

      return c || 'Account Creation and Modification';
    }

    function shortenLogDescription(rawDesc, action, category) {
      var s = String(rawDesc || action || '—').trim();
      if (!s || s === '—') return '—';

      var clean = s.replace(/\.$/, '');

      // Keep standardized activity log descriptions clean and intact
      var standardPrefixes = [
        "Updated a student's attendance status",
        "Edited student information",
        "Deactivated a student account",
        "Activated a student account",
        "Deleted a student record",
        "Added a new teacher account",
        "Updated teacher account information",
        "Deleted a teacher account",
        "Updated class information or settings",
        "Deleted a class",
        "Updated an attendance schedule",
        "Removed an attendance schedule",
        "Updated a student's registered face data",
        "Updated a student's registered fingerprint data",
        "Failed to update a student's registered fingerprint data",
        "Failed to update a student's registered face data",
        "Manually recorded a student's attendance"
      ];
      for (var pIdx = 0; pIdx < standardPrefixes.length; pIdx++) {
        if (clean.toLowerCase().indexOf(standardPrefixes[pIdx].toLowerCase()) === 0) {
          return clean;
        }
      }

      var actionKey = String(action || '').toLowerCase();
      var isCreatedAccount = /^created\s+(?:(?:user|teacher|admin(?:istrator)?|staff)\s+)?account\b/i.test(clean) ||
        /account_created|create user|created account/i.test(actionKey);
      var isUpdatedAccount = /^updated\s+(?:(?:user|teacher|admin(?:istrator)?|staff)\s+)?account\b/i.test(clean) ||
        /account_updated|assignments_updated|update account|update teacher account/i.test(actionKey) ||
        (/password_reset/i.test(actionKey) && /^updated\s+.+\(password changed\)$/i.test(clean));
      var isDeletedAccount = /^deleted\s+(?:(?:user|teacher|admin(?:istrator)?|staff)\s+)?account\b/i.test(clean) ||
        /delete .*account|account_deleted/i.test(actionKey);
      var isDeactivatedAccount = /^deactivated\s+account\b/i.test(clean) || /account_deactivated/i.test(actionKey);

      function accountName(description) {
        var quotedName = description.match(/account\s+["']([^"']+)["']/i);
        if (quotedName) return quotedName[1].trim();

        var name = description.replace(/^(?:Created|Updated|Deleted|Deactivated|Activated)\s+(?:(?:user|teacher|admin(?:istrator)?|staff)\s+)?account\s*:?\s*/i, '');
        if (name === description) {
          name = description.replace(/^(?:Created|Updated|Deleted|Deactivated|Activated)\s+/i, '');
        }
        name = name.split(/\s+[—–]\s+|;/)[0].trim();
        name = name.replace(/\s*\([^)]*\)\s*$/, '').trim();
        return name.replace(/^["']|["']$/g, '').trim();
      }

      function accountUsername(description) {
        var explicitUsername = description.match(/\busername\s*:\s*([^\s;,)]+)/i);
        if (explicitUsername) return explicitUsername[1];
        var legacyUsername = description.match(/\(\s*([^\s)]+)\s+-\s+[^)]*@[^)]*\)/);
        if (legacyUsername && !/^(teacher|administrator|admin|staff)$/i.test(legacyUsername[1])) {
          return legacyUsername[1];
        }
        var shortUsername = description.match(/^(?:Created|Deleted)\s+(?:(?:user|teacher|admin(?:istrator)?|staff)\s+)?account:\s*.+\s+\(([^)]+)\)\s*$/i);
        if (shortUsername && shortUsername[1].indexOf('@') === -1) return shortUsername[1];
        return '';
      }

      if (isCreatedAccount) {
        var roleMatch = clean.match(/^Created\s+(teacher|administrator|admin|staff)\s+account\b/i) ||
          clean.match(/\((teacher|administrator|admin|staff)\s*(?:-|,|\))/i);
        var accountRole = roleMatch ? roleMatch[1].toLowerCase() : '';
        if (accountRole === 'admin') accountRole = 'administrator';
        var createdName = accountName(clean);
        if (createdName) {
          var createdDescription = 'Created ' + (accountRole ? accountRole + ' ' : '') + 'account: ' + createdName;
          var createdUsername = accountUsername(clean);
          return createdDescription + (createdUsername ? ' (' + createdUsername + ')' : '');
        }
      }

      if (isUpdatedAccount) {
        var updatedName = accountName(clean);
        if (!updatedName) updatedName = clean.replace(/\s*\(account(?: & assignments)?\)\s*$/i, '').trim();
        var changedFields = [];
        if (/\bpassword\s*:\s*(?:changed|updated|reset)\b|\bpassword changed\b/i.test(clean)) {
          changedFields.push('password');
        }
        if (/\b(?:full\s+)?name\s*:\s*(?:changed|updated)\b|\bname changed\b/i.test(clean)) {
          changedFields.push('name');
        }
        if (/\bemail\s*:\s*(?:changed|updated)\b|\bemail changed\b/i.test(clean)) {
          changedFields.push('email');
        }
        if (/\bsubject\s*:\s*(?:changed|updated)\b|\bsubject changed\b/i.test(clean)) {
          changedFields.push('subject');
        }
        if (/\bschedule\s*:\s*(?:changed|updated)\b|\bschedule changed\b/i.test(clean)) {
          changedFields.push('schedule');
        }

        var shortFieldList = clean.match(/\(([^()]*)\)\s*$/);
        if (shortFieldList) {
          var fields = shortFieldList[1].split(/,\s*/).map(function (field) {
            return field.trim().toLowerCase();
          });
          var isConciseFieldList = fields.length > 0 && fields.every(function (field) {
            return /^(name|email|subject|schedule|password|password changed|status:\s*(active|inactive))$/.test(field);
          });
          if (isConciseFieldList) {
            fields.forEach(function (field) {
              if (field === 'password changed') field = 'password';
              var status = field.match(/^status:\s*(active|inactive)$/);
              if (status) {
                field = 'status: ' + status[1].charAt(0).toUpperCase() + status[1].slice(1);
              }
              if (changedFields.indexOf(field) === -1) changedFields.push(field);
            });
          }
        }

        if (updatedName) {
          var fieldOrder = { name: 0, email: 1, subject: 2, schedule: 3, password: 4 };
          changedFields.sort(function (a, b) {
            var aKey = a.indexOf('status: ') === 0 ? 5 : fieldOrder[a];
            var bKey = b.indexOf('status: ') === 0 ? 5 : fieldOrder[b];
            return aKey - bKey;
          });
          if (changedFields.length === 1 && changedFields[0] === 'password') {
            return 'Updated ' + updatedName + ' (password changed)';
          }
          if (changedFields.length) return 'Updated ' + updatedName + ' (' + changedFields.join(', ') + ')';
          return 'Updated account: ' + updatedName;
        }
      }

      if (isDeletedAccount || isDeactivatedAccount) {
        var affectedAccountName = accountName(clean);
        if (!affectedAccountName) {
          affectedAccountName = clean.replace(/^(?:Deleted|Deactivated)\s+(?:(?:user|teacher|admin(?:istrator)?|staff)\s+)?account\s*:?\s*/i, '')
            .replace(/\s*\([^)]*\)\s*$/, '').trim();
        }
        if (affectedAccountName) {
          if (isDeactivatedAccount) return 'Deactivated account: ' + affectedAccountName;
          var deletedUsername = accountUsername(clean);
          return 'Deleted account: ' + affectedAccountName + (deletedUsername ? ' (' + deletedUsername + ')' : '');
        }
      }

      clean = clean.replace(/^Updated schedule for section #?(\d+).*/i, 'Modified schedule: Section $1');
      clean = clean.replace(/^Updated schedule for (.*?)\s*\(.*/i, 'Modified schedule: $1');
      clean = clean.replace(/^Deleted section "([^"]+)".*/i, 'Deleted section: Section #"$1"');
      clean = clean.replace(/^Deleted subject "([^"]+)" from section "([^"]+)".*/i, 'Deleted: $2 — $1');
      clean = clean.replace(/^Created Teacher account:\s*([^(]+)\s*\([^)]*\)/i, 'Created teacher: $1');
      clean = clean.replace(/^Created Administrator account:\s*([^(]+)\s*\([^)]*\)/i, 'Created admin: $1');
      clean = clean.replace(/^Created ([A-Za-z]+) account:\s*([^(]+)\s*\([^)]*\)/i, 'Created $1: $2');
      clean = clean.replace(/^Deleted teacher account:\s*([^(]+)\s*\([^)]*\)/i, 'Deleted teacher: $1');
      clean = clean.replace(/^Deleted ([A-Za-z]+) account:\s*([^(]+)\s*\([^)]*\)/i, 'Deleted $1: $2');
      clean = clean.replace(/^Deleted student (.*?)\s+and all associated attendance records/i, 'Deleted student: $1');
      clean = clean.replace(/^Updated details for student #?\d+\s*\(([^)]+)\)/i, 'Updated student: $1');
      if (category === 'Attendance Report Generation') {
        clean = clean.replace(/^Generated\s+([A-Za-z]+)\s+attendance\s+report.*/i, function (m, p1) {
          return 'Generated ' + p1.toLowerCase() + ' attendance report';
        });
        clean = clean.replace(/^Exported\s+([A-Za-z]+)\s+attendance\s+report.*/i, function (m, p1) {
          return 'Exported ' + p1.toLowerCase() + ' attendance report';
        });
        clean = clean.replace(/^(Generated|Exported)\s+attendance\s+report.*/i, '$1 attendance report');
        clean = clean.replace(/\s*\([^)]*\)\s*$/, '');
      }

      return clean.replace(/\s{2,}/g, ' ').trim();
    }

    function fetchLogsTable() {
      var tbEl = $('#tb');
      if (!tbEl) return;

      var params = [
        'limit=' + LOG_PAGE_SIZE,
        'offset=' + ((LOG_PAGE - 1) * LOG_PAGE_SIZE)
      ];
      if (F.q) params.push('q=' + encodeURIComponent(F.q));
      if (F.cat && F.cat !== 'All Categories') params.push('cat=' + encodeURIComponent(F.cat));

      apiJSON('logs.php?' + params.join('&')).then(function (data) {
        var rows = (data && data.rows) || [];
        var total = (data && data.total != null) ? data.total : rows.length;
        var totalPages = Math.max(1, Math.ceil(total / LOG_PAGE_SIZE));

        if (LOG_PAGE > totalPages) {
          LOG_PAGE = totalPages;
          fetchLogsTable();
          return;
        }

        var startEntry = total === 0 ? 0 : ((LOG_PAGE - 1) * LOG_PAGE_SIZE + 1);
        var endEntry = Math.min(LOG_PAGE * LOG_PAGE_SIZE, total);
        var showingText = total === 0
          ? 'Showing 0 entries'
          : 'Showing ' + startEntry + '–' + endEntry + ' of ' + total + ' entries.';

        tbEl.innerHTML =
          '<p class="mut">' + showingText + '</p>' +
          tbl(
            ['Date and Time', 'User / Actor', 'Category', 'Description', 'Result'],
            rows.map(function (l) {
              var dt = l.created_at ? PHT.formatPHT(l.created_at, {
                year: 'numeric',
                month: 'long',
                day: 'numeric',
                hour: 'numeric',
                minute: '2-digit',
                second: '2-digit'
              }) : '—';

              var actor = l.user_label || 'System';
              var rawCat = l.category || '—';
              var tableCat = formatLogCategory(rawCat, l.action, l.details);
              var catHtml = '<span class="log-cat-badge" title="' + e(tableCat) + '">' + e(tableCat) + '</span>';

              var rawDesc = l.details || l.action || '—';
              var shortDesc = shortenLogDescription(rawDesc, l.action, tableCat);
              var descTitle = tableCat === 'Attendance Report Generation' ? shortDesc : rawDesc;
              var descHtml = '<span class="log-desc" style="white-space:normal;overflow-wrap:break-word;word-break:break-word;" title="' + e(descTitle) + '">' + e(shortDesc) + '</span>';

              return [
                e(dt),
                e(actor),
                catHtml,
                descHtml,
                bd(l.result || 'Success')
              ];
            }),
            'log-table',
            'log-tw',
            ['20%', '13%', '18%', '37%', '12%']
          ) +
          renderLogPagination(LOG_PAGE, totalPages, total, startEntry, endEntry);
      }).catch(function (err) {
        tbEl.innerHTML = '<p class="error show">Failed to load logs: ' + e(err.message) + '</p>';
      });
    }

    /* 9. Archive & Restore View */
    var ARC_PAGE = 1;
    var ARC_PAGE_SIZE = 10;
    var LAST_ARC_ROWS = [];

    function renderArchive() {
      ARC_PAGE = 1;
      var viewEl = $('#view');
      var archiveTypes = ['Students', 'Teachers', 'Classes', 'Teacher Assignments'];
      viewEl.innerHTML =
        '<div class="bar">' +
        inp('q', 'Search archived record name or archived by', 'search', F.q) +
        sel('type', 'All Categories', archiveTypes, F.type) +
        '</div>' +
        '<div class="card" id="tb"><p class="mut">Loading archived records…</p></div>';

      fetchArchiveTable();
    }

    function renderArchivePagination(currentPage, totalPages, total, startEntry, endEntry) {
      if (total === 0) return '';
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
        if (p === '...') return '<span class="pg-ellipsis">&hellip;</span>';
        var isActive = p === currentPage;
        return (
          '<button type="button" class="pg-btn' + (isActive ? ' is-active' : '') + '"' +
          ' data-arc-page="' + p + '" data-total-pages="' + totalPages + '"' +
          (isActive ? ' aria-current="page"' : '') + '>' + p + '</button>'
        );
      }).join('');

      return (
        '<div class="pagination-bar">' +
        '<div class="pagination-info">' +
        'Showing <strong>' + startEntry + '–' + endEntry + '</strong> of <strong>' + total + '</strong> archived record(s)' +
        ' <span class="mut" style="margin-left:6px;">(Page ' + currentPage + ' of ' + totalPages + ')</span>' +
        '</div>' +
        '<div class="pagination-controls">' +
        '<button type="button" class="pg-btn pg-prev" data-arc-page="prev" data-total-pages="' + totalPages + '"' + prevDisabled + '>Previous</button>' +
        pageButtonsHtml +
        '<button type="button" class="pg-btn pg-next" data-arc-page="next" data-total-pages="' + totalPages + '"' + nextDisabled + '>Next</button>' +
        '</div>' +
        '</div>'
      );
    }

    function renderArchiveTable(rows) {
      var tbEl = $('#tb');
      if (!tbEl) return;
      rows = rows || [];
      var total = rows.length;
      if (total === 0) {
        tbEl.innerHTML =
          '<div class="archive-empty-state">' +
          '<div class="archive-empty-icon">' +
          '<svg viewBox="0 0 24 24" width="32" height="32" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
          '<polyline points="21 8 21 21 3 21 3 8"/><rect x="1" y="3" width="22" height="5"/><line x1="10" y1="12" x2="14" y2="12"/>' +
          '</svg>' +
          '</div>' +
          '<h3>No archived records found</h3>' +
          '<p class="mut">Records removed from Students, Teachers, or Classes will appear here so you can restore or permanently delete them.</p>' +
          '</div>';
        return;
      }

      var totalPages = Math.max(1, Math.ceil(total / ARC_PAGE_SIZE));
      if (ARC_PAGE > totalPages) ARC_PAGE = totalPages;
      var startEntry = (ARC_PAGE - 1) * ARC_PAGE_SIZE + 1;
      var endEntry = Math.min(ARC_PAGE * ARC_PAGE_SIZE, total);
      var pagedRows = rows.slice((ARC_PAGE - 1) * ARC_PAGE_SIZE, ARC_PAGE * ARC_PAGE_SIZE);

      var restoreIcon = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="1 4 1 10 7 10"/><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"/></svg>';
      var deleteIcon = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>';

      tbEl.innerHTML =
        '<p class="mut">' + total + ' archived record(s) found.</p>' +
        tbl(
          ['Record Name', 'Record Type', 'Date Archived', 'Archived By', 'Actions'],
          pagedRows.map(function (item) {
            var dt = item.archived_at ? PHT.formatPHT(item.archived_at, {
              year: 'numeric',
              month: 'short',
              day: 'numeric',
              hour: 'numeric',
              minute: '2-digit'
            }) : '—';
            var nameHtml = '<div><strong>' + e(item.record_name) + '</strong>' +
              (item.details ? '<div class="archive-record-sub mut">' + e(item.details) + '</div>' : '') +
              '</div>';
            var typeHtml = '<span class="archive-type-badge">' + e(item.record_type) + '</span>';
            var actionsHtml =
              '<button type="button" class="sb btn-archive-restore" data-a="arc_restore" data-id="' + e(item.record_id) + '" data-entity="' + e(item.entity) + '" data-name="' + e(item.record_name) + '" title="Restore record">' +
              restoreIcon + '<span>Restore</span></button>' +
              '<button type="button" class="sb btn-archive-perm-del" data-a="arc_perm_del" data-id="' + e(item.record_id) + '" data-entity="' + e(item.entity) + '" data-name="' + e(item.record_name) + '" title="Permanently delete record">' +
              deleteIcon + '<span>Permanent Delete</span></button>';
            return [
              nameHtml,
              typeHtml,
              e(dt),
              e(item.archived_by || 'Administrator'),
              actionsHtml
            ];
          })
        ) +
        renderArchivePagination(ARC_PAGE, totalPages, total, startEntry, endEntry);
    }

    function fetchArchiveTable() {
      var tbEl = $('#tb');
      if (!tbEl) return;
      var params = [];
      if (F.type) params.push('type=' + encodeURIComponent(F.type));
      if (F.q) params.push('q=' + encodeURIComponent(F.q));

      apiJSON('archive' + (params.length ? '?' + params.join('&') : '')).then(function (data) {
        LAST_ARC_ROWS = (data && data.rows) || [];
        renderArchiveTable(LAST_ARC_ROWS);
      }).catch(function (err) {
        tbEl.innerHTML = '<p class="error show">Failed to load archived records: ' + e(err.message) + '</p>';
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
      log: renderLog,
      arc: renderArchive
    };

    var LIVE_TIMER = null;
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

    function go(viewName, query) {
      closeMobileNav();
      V = viewName;
      F = {
        q: query || '',
        d: (viewName === 'rep' || viewName === 'att') ? TODAY : '',
        sec: '',
        grd: '',
        st: '',
        m: '',
        t: 'Daily',
        s: '',
        type: ''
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
        log: '<path d="M12 8v4l3 2"/><circle cx="12" cy="12" r="9"/>',
        arc: '<polyline points="21 8 21 21 3 21 3 8"/><rect x="1" y="3" width="22" height="5"/><line x1="10" y1="12" x2="14" y2="12"/>'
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
        VIEW_RENDERERS[V](V === 'dash' ? SELECTED_DATE : undefined);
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

    DG.addEventListener('close', function () {
      dialogCallback = null;
      DF.onsubmit = null;
      assignmentSections = [];
      DF.innerHTML = '';
    });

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
      if (!daysArray || !daysArray.length) return '';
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
      var selected = f.allowEmpty && !f.v ? [] : parseSelectedDays(f.v);
      var formatted = formatSelectedDays(selected);
      var count = selected.length;
      var countText = count === 7 ? 'All 7 days' : (count + ' day' + (count === 1 ? '' : 's'));
      var hiddenDay = f.allowEmpty ? (f.v || '') : (f.v || 'Monday - Friday');

      var items = ALL_DAYS.map(function (day) {
        var isChecked = selected.indexOf(day) >= 0;
        return (
          '<label class="day-check-item' + (isChecked ? ' is-checked' : '') + '">' +
          '<span class="day-check-label">' +
          '<input type="checkbox" name="schedule_days" value="' + day + '"' + (isChecked ? ' checked' : '') + '> ' +
          '<span class="day-check-name">' + day + '</span>' +
          '</span>' +
          '<span class="day-check-short">' + SHORT_DAYS[day] + '</span>' +
          '</label>'
        );
      }).join('');

      return (
        '<div class="day-dropdown-wrap" id="day-dropdown-wrap">' +
        '<button type="button" class="day-dropdown-toggle" id="day-dropdown-toggle" aria-haspopup="listbox" aria-expanded="false" title="Click to choose scheduled days">' +
        '<div class="day-dropdown-summary">' +
        '<span class="day-dropdown-text' + (!count ? ' day-dropdown-placeholder' : '') + '" id="day-dropdown-text">' +
        e(formatted || 'Select scheduled day(s)...') +
        '</span>' +
        '</div>' +
        '<div class="day-dropdown-meta">' +
        '<span class="day-dropdown-badge" id="day-dropdown-badge">' + e(countText) + '</span>' +
        '<svg class="day-dropdown-arrow" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">' +
        '<polyline points="6 9 12 15 18 9"></polyline>' +
        '</svg>' +
        '</div>' +
        '</button>' +
        '<div class="day-dropdown-menu" id="day-dropdown-menu" role="listbox">' +
        '<div class="day-dropdown-toolbar">' +
        '<span class="day-dropdown-toolbar-title">Days of Week</span>' +
        '<div class="day-dropdown-presets">' +
        '<button type="button" class="day-dropdown-preset-btn btn-clear" data-day-preset="clear">Clear</button>' +
        '</div>' +
        '</div>' +
        '<div class="day-dropdown-list">' +
        items +
        '</div>' +
        '</div>' +
        '<input type="hidden" name="day" id="f_day_hidden" value="' + e(hiddenDay) + '">' +
        '</div>'
      );
    }

    function updateDayDropdownUI(container) {
      var root = container || DF;
      var wrap = $('#day-dropdown-wrap', root);
      if (!wrap) return;
      var textEl = $('#day-dropdown-text', wrap);
      var badgeEl = $('#day-dropdown-badge', wrap);
      var hiddenInput = $('#f_day_hidden', root);
      var checkedBoxes = wrap.querySelectorAll('input[name="schedule_days"]:checked');
      var checkedDays = [];
      checkedBoxes.forEach(function (cb) { checkedDays.push(cb.value); });

      wrap.querySelectorAll('.day-check-item').forEach(function (item) {
        var cb = item.querySelector('input[type="checkbox"]');
        if (cb && cb.checked) {
          item.classList.add('is-checked');
        } else {
          item.classList.remove('is-checked');
        }
      });

      var count = checkedDays.length;
      var formatted = count > 0 ? formatSelectedDays(checkedDays) : '';
      if (textEl) {
        if (count > 0) {
          textEl.textContent = formatted;
          textEl.classList.remove('day-dropdown-placeholder');
        } else {
          textEl.textContent = 'Select scheduled day(s)...';
          textEl.classList.add('day-dropdown-placeholder');
        }
      }
      if (badgeEl) {
        if (count === 7) {
          badgeEl.textContent = 'All 7 days';
        } else if (count > 0) {
          badgeEl.textContent = count + ' day' + (count === 1 ? '' : 's');
        } else {
          badgeEl.textContent = '0 days';
        }
      }
      if (hiddenInput) {
        hiddenInput.value = formatted;
      }
    }

    function toggleDayDropdown(container) {
      var root = container || DF;
      var wrap = $('#day-dropdown-wrap', root);
      if (!wrap) return;
      var isOpen = wrap.classList.contains('is-open');
      if (isOpen) {
        closeDayDropdown(root);
      } else {
        wrap.classList.add('is-open');
        var toggle = $('#day-dropdown-toggle', wrap);
        if (toggle) toggle.setAttribute('aria-expanded', 'true');
      }
    }

    function closeDayDropdown(container) {
      var root = container || document;
      var wrap = $('#day-dropdown-wrap', root);
      if (!wrap) return;
      wrap.classList.remove('is-open');
      var toggle = $('#day-dropdown-toggle', wrap);
      if (toggle) toggle.setAttribute('aria-expanded', 'false');
    }

    function hasAnySchedule(schedule) {
      return Boolean(schedule &&
        ['day', 'days', 'start_time', 'late_after', 'end_time'].some(function (key) {
          return String(schedule[key] || '').trim() !== '';
        }));
    }

    function getSubjectSchedule(section, subject, ignoreLocalCache) {
      if (!section) return null;
      var subName = String(subject || '').trim();
      if (!subName) {
        return hasAnySchedule(section)
          ? {
            id: section.schedule_id || null,
            schedule_source: section.schedule_source || 'attendance_schedules',
            start_time: section.start_time,
            late_after: section.late_after,
            end_time: section.end_time || null,
            day: section.day || (ignoreLocalCache ? '' : 'Monday - Friday')
          }
          : null;
      }

      if (section.subject_schedules) {
        var foundKey = Object.keys(section.subject_schedules).filter(function (k) {
          return k.toLowerCase() === subName.toLowerCase();
        })[0];
        if (foundKey) {
          var foundSched = section.subject_schedules[foundKey];
          if (!hasAnySchedule(foundSched)) return null;
          var merged = Object.assign({}, foundSched);
          if (!ignoreLocalCache && !merged.end_time && section.end_time) merged.end_time = section.end_time;
          if (!ignoreLocalCache && !merged.day && section.day) merged.day = section.day;
          return merged;
        }
      }

      if (!ignoreLocalCache) {
        try {
          var cache = JSON.parse(localStorage.getItem('att_subject_schedules') || '{}');
          var cacheKey = String(section.id) + '|' + subName.toLowerCase();
          if (cache[cacheKey]) return cache[cacheKey];
        } catch (e) { }
      }

      var subjects = getSectionSubjects(section);
      if (hasAnySchedule(section)) {
        if (subjects.length <= 1 || (section.subject_name && section.subject_name.toLowerCase() === subName.toLowerCase())) {
          return {
            id: section.schedule_id || null,
            schedule_source: section.schedule_source || 'attendance_schedules',
            start_time: section.start_time,
            late_after: section.late_after,
            end_time: section.end_time || null,
            day: section.day || (ignoreLocalCache ? '' : 'Monday - Friday')
          };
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
    function checkScheduleConflict(sectionId, subjectName, startTime, endTime, days, excludedSubjects) {
      var section = SECTIONS.filter(function (s) { return String(s.id) === String(sectionId); })[0];
      if (!section) return null;

      var subjects = getSectionSubjects(section);
      var newStart = scheduleTimeToSeconds(startTime);
      var newEnd = scheduleTimeToSeconds(endTime);
      var curSub = String(subjectName || '').trim().toLowerCase();
      var excl = (excludedSubjects || []).map(function (s) { return String(s || '').trim().toLowerCase(); });
      if (newStart === null || newEnd === null) return null;

      var isExcluded = function (s) {
        if (!s) return true;
        var lower = String(s).trim().toLowerCase();
        if (excl.indexOf(lower) >= 0) return true;
        return false;
      };

      for (var i = 0; i < subjects.length; i++) {
        var sub = subjects[i];
        if (isExcluded(sub)) continue;

        var sched = getSubjectSchedule(section, sub, true);
        if (!sched || !sched.start_time || !sched.end_time) continue;

        // Only conflict if they share at least one scheduled day
        if (!days || !sched.day || !haveOverlappingDays(days, sched.day)) continue;

        var existStart = scheduleTimeToSeconds(sched.start_time);
        var existEnd = scheduleTimeToSeconds(sched.end_time);
        if (existStart === null || existEnd === null) continue;

        // Two time ranges [A,B) and [C,D) overlap when A < D && C < B
        if (newStart < existEnd && existStart < newEnd) {
          return {
            type: String(sub).trim().toLowerCase() === curSub ? 'duplicate_subject' : 'section_time_overlap',
            subject: sub,
            days: parseSelectedDays(days).filter(function (day) {
              return parseSelectedDays(sched.day).indexOf(day) >= 0;
            }),
            start_time: String(sched.start_time).slice(0, 5),
            late_after: String(sched.end_time).slice(0, 5),
            sectionName: section.name
          };
        }
      }

      // Check subject_schedules object for keys that might not be in subjects array
      if (section.subject_schedules) {
        var keys = Object.keys(section.subject_schedules);
        for (var k = 0; k < keys.length; k++) {
          var subKey = keys[k];
          if (isExcluded(subKey)) continue;
          var sSched = section.subject_schedules[subKey];
          if (!sSched || !sSched.start_time || !sSched.end_time) continue;
          if (!days || !sSched.day || !haveOverlappingDays(days, sSched.day)) continue;
          var sStartSeconds = scheduleTimeToSeconds(sSched.start_time);
          var sEndSeconds = scheduleTimeToSeconds(sSched.end_time);
          if (sStartSeconds === null || sEndSeconds === null) continue;
          if (newStart < sEndSeconds && sStartSeconds < newEnd) {
            return {
              type: String(subKey).trim().toLowerCase() === curSub ? 'duplicate_subject' : 'section_time_overlap',
              subject: subKey,
              days: parseSelectedDays(days).filter(function (day) {
                return parseSelectedDays(sSched.day).indexOf(day) >= 0;
              }),
              start_time: String(sSched.start_time).slice(0, 5),
              late_after: String(sSched.end_time).slice(0, 5),
              sectionName: section.name
            };
          }
        }
      }

      // Check section-level default schedule only if that subject has no explicit subject schedule
      if (curSub && section.start_time && section.end_time &&
        days && section.day && haveOverlappingDays(days, section.day)) {
        var secSub = String(section.subject_name || '').trim().toLowerCase();
        var secSubExplicit = section.subject_schedules && Object.keys(section.subject_schedules).some(function (k) {
          var s = section.subject_schedules[k];
          return String(k || '').trim().toLowerCase() === secSub && s && s.start_time && s.end_time;
        });
        if (secSub && !secSubExplicit && !isExcluded(secSub)) {
          var dStartSeconds = scheduleTimeToSeconds(section.start_time);
          var dEndSeconds = scheduleTimeToSeconds(section.end_time);
          if (dStartSeconds !== null && dEndSeconds !== null && newStart < dEndSeconds && dStartSeconds < newEnd) {
            return {
              type: String(section.subject_name).trim().toLowerCase() === curSub ? 'duplicate_subject' : 'section_time_overlap',
              subject: section.subject_name,
              days: parseSelectedDays(days).filter(function (day) {
                return parseSelectedDays(section.day).indexOf(day) >= 0;
              }),
              start_time: String(section.start_time).slice(0, 5),
              late_after: String(section.end_time).slice(0, 5),
              sectionName: section.name
            };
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
      var newStart = String(startTime || '').slice(0, 5);
      var newEnd = String(endTime || '').slice(0, 5);
      var tNameLower = teacherName.trim().toLowerCase();
      var curSub = String(excludeSubjectName || '').trim().toLowerCase();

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
              var existEnd = sched.end_time ? String(sched.end_time).slice(0, 5) : String(sched.late_after).slice(0, 5);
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
      var days = conflict.days && conflict.days.length ? conflict.days.join(', ') : 'the selected day(s)';
      var proposed = formatTime12(proposedStart) + '–' + formatTime12(proposedEnd);
      var existing = formatTime12(conflict.start_time) + '–' + formatTime12(conflict.late_after);
      if (conflict.type === 'duplicate_subject') {
        return 'Duplicate subject schedule for ' + conflict.subject + ' on ' + days +
          ': proposed ' + proposed + ' overlaps existing ' + existing + '.';
      }
      return 'Section time overlap on ' + days + ': proposed ' + proposed + ' overlaps ' +
        conflict.subject + ' at ' + existing + '.';
    }

    /**
     * Builds a user-friendly conflict error message for teacher schedule overlaps.
     */
    function formatTeacherConflictMessage(conflict, proposedStart, proposedEnd, subjectName) {
      var subLabel = subjectName ? ' for ' + subjectName : '';
      return (
        'Teacher schedule conflict! The time ' + formatTime12(proposedStart) + ' – ' + formatTime12(proposedEnd) +
        subLabel + ' overlaps with ' + conflict.teacher + '\'s existing schedule for ' +
        conflict.subject + ' in ' + conflict.sectionName +
        ' (' + formatTime12(conflict.start_time) + ' – ' + formatTime12(conflict.late_after) +
        '). A teacher cannot teach multiple classes at the same time.'
      );
    }

    /**
     * Checks whether a classroom is already scheduled at an overlapping time/day across all sections.
     */
    function checkClassroomScheduleConflict(classroom, excludeSectionId, excludeSubjectName, startTime, endTime, days) {
      var cleanRoom = String(classroom || '').trim();
      if (!cleanRoom) return null;
      var newStart = String(startTime || '').slice(0, 5);
      var newEnd = String(endTime || '').slice(0, 5);
      var roomLower = cleanRoom.toLowerCase();
      var curSub = String(excludeSubjectName || '').trim().toLowerCase();

      for (var i = 0; i < SECTIONS.length; i++) {
        var sec = SECTIONS[i];
        var subjects = getSectionSubjects(sec);
        if (!subjects.length) {
          if (String(sec.id) === String(excludeSectionId) && !curSub) continue;
          var secSched = getSubjectSchedule(sec, '', true);
          if (secSched && String(secSched.classroom || '').trim().toLowerCase() === roomLower && secSched.start_time && secSched.late_after) {
            if (days && secSched.day && !haveOverlappingDays(days, secSched.day)) continue;
            var sStart = String(secSched.start_time).slice(0, 5);
            var sEnd = secSched.end_time ? String(secSched.end_time).slice(0, 5) : String(secSched.late_after).slice(0, 5);
            if (newStart < sEnd && sStart < newEnd) {
              return {
                classroom: cleanRoom,
                sectionName: sec.name,
                subject: '',
                start_time: sStart,
                late_after: sEnd
              };
            }
          }
          continue;
        }
        for (var j = 0; j < subjects.length; j++) {
          var sub = subjects[j];
          if (String(sec.id) === String(excludeSectionId) && sub.toLowerCase() === curSub) continue;
          var sched = getSubjectSchedule(sec, sub, true);
          if (sched && String(sched.classroom || '').trim().toLowerCase() === roomLower && sched.start_time && sched.late_after) {
            if (days && sched.day && !haveOverlappingDays(days, sched.day)) continue;
            var existStart = String(sched.start_time).slice(0, 5);
            var existEnd = sched.end_time ? String(sched.end_time).slice(0, 5) : String(sched.late_after).slice(0, 5);
            if (newStart < existEnd && existStart < newEnd) {
              return {
                classroom: cleanRoom,
                sectionName: sec.name,
                subject: sub,
                start_time: existStart,
                late_after: existEnd
              };
            }
          }
        }
      }
      return null;
    }

    function formatClassroomConflictMessage(conflict, proposedStart, proposedEnd) {
      var classLabel = conflict.subject ? conflict.subject + ' in ' + conflict.sectionName : conflict.sectionName;
      return (
        'Classroom conflict for ' + conflict.classroom + '! The time ' +
        formatTime12(proposedStart) + ' – ' + formatTime12(proposedEnd) +
        ' overlaps with ' + classLabel +
        ' (' + formatTime12(conflict.start_time) + ' – ' + formatTime12(conflict.late_after) + ').'
      );
    }

    function openScheduleModal(options) {
      options = options || {};
      var isRowMode = options.mode === 'row';
      var initialSectionId = options.sectionId ? String(options.sectionId) : '';
      var initialSubjectName = options.subjectName ? String(options.subjectName) : '';

      Promise.all([
        apiJSON('sections.php?refresh=' + Date.now()),
        apiJSON('users.php?role=Teacher')
      ]).then(function (results) {
        SECTIONS = Array.isArray(results[0]) ? results[0] : [];
        var teachers = (Array.isArray(results[1]) ? results[1] : []).filter(function (t) {
          return t.is_active !== false && t.is_active !== 0 && !t.is_archived;
        });

        var teacherById = {};
        var teacherByName = {};
        var teacherOptions = [{ id: '', name: 'Unassigned' }];
        teachers.forEach(function (t) {
          var idStr = String(t.id);
          var fullName = String(t.full_name || '').trim();
          teacherById[idStr] = t;
          if (fullName) teacherByName[fullName.toLowerCase()] = t;
          teacherOptions.push({ id: idStr, name: fullName || ('Teacher #' + idStr) });
        });

        var sectionOptions = [{
          id: '',
          name: 'Select a section...',
          disabled: true
        }];
        var firstScheduledTarget = null;
        var hasUnscheduledTarget = false;

        SECTIONS.forEach(function (section) {
          sectionOptions.push({
            id: section.id,
            name: section.name + (section.grade_level ? ' — ' + section.grade_level : '')
          });
          var subs = getSectionSubjects(section);
          if (!subs.length) {
            if (hasAnySchedule(getSubjectSchedule(section, '', true))) {
              if (!firstScheduledTarget) firstScheduledTarget = { sectionId: String(section.id), subjectKey: '__section_no_subject__' };
            } else {
              hasUnscheduledTarget = true;
            }
          } else {
            subs.forEach(function (sub) {
              if (hasAnySchedule(getSubjectSchedule(section, sub, true))) {
                if (!firstScheduledTarget) firstScheduledTarget = { sectionId: String(section.id), subjectKey: sub };
              } else {
                hasUnscheduledTarget = true;
              }
            });
          }
        });

        if (!isRowMode && !hasUnscheduledTarget && firstScheduledTarget) {
          initialSectionId = firstScheduledTarget.sectionId;
          initialSubjectName = firstScheduledTarget.subjectKey;
        }

        var initialSection = SECTIONS.filter(function (sec) {
          return String(sec.id) === String(initialSectionId);
        })[0] || null;
        var initialDisplaySubject = initialSubjectName === '__section_no_subject__'
          ? ''
          : (initialSubjectName || (initialSection && !getSectionSubjects(initialSection).length ? '' : (initialSection && initialSection.subject_name) || ''));
        var initialSched = initialSection ? getSubjectSchedule(initialSection, initialDisplaySubject, true) : null;
        var initialIsEdit = Boolean(initialSection && hasAnySchedule(initialSched));

        var editOrigin = initialIsEdit ? {
          sectionId: String(initialSection.id),
          originalSubject: initialDisplaySubject,
          curSched: initialSched
        } : null;

        var resolveTeacherIdFor = function (section, subjectName, sched) {
          if (sched && sched.teacher_id && teacherById[String(sched.teacher_id)]) {
            return String(sched.teacher_id);
          }
          var name = (sched && sched.teacher_name) || (section ? getSubjectTeacher(section, subjectName) : '');
          if (name && name !== 'Unassigned' && teacherByName[String(name).trim().toLowerCase()]) {
            return String(teacherByName[String(name).trim().toLowerCase()].id);
          }
          return '';
        };

        openForm(
          initialIsEdit ? 'Edit Schedule' : 'Add Schedule',
          [
            { k: 'schedule_section_id', id: 'scheduleSectionSelect', l: 'Section', o: sectionOptions, v: initialSectionId, req: true, disabled: isRowMode },
            { k: 'schedule_subject_name', id: 'scheduleSubjectSelect', l: 'Subject', o: [{ id: '', name: 'Select a section first...', disabled: true }], v: '', req: true, disabled: !initialSection },
            { k: 'teacher_id', id: 'scheduleTeacherSelect', l: 'Assigned Teacher', o: teacherOptions, v: resolveTeacherIdFor(initialSection, initialDisplaySubject, initialSched) },
            { k: 'day', l: 'Scheduled Day(s) (Monday – Sunday)', t: 'days', v: initialSched && (initialSched.day || initialSched.days) ? (initialSched.day || initialSched.days) : '', allowEmpty: true },
            { k: 'start_time', l: 'Class Start Time', t: 'time', v: initialSched && initialSched.start_time ? String(initialSched.start_time).slice(0, 5) : '', req: true },
            { k: 'late_after', l: 'Late Cutoff / Threshold', t: 'time', v: initialSched && initialSched.late_after ? String(initialSched.late_after).slice(0, 5) : '', req: true },
            { k: 'end_time', l: 'Class End Time', t: 'time', v: initialSched && initialSched.end_time ? String(initialSched.end_time).slice(0, 5) : '', req: true }
          ],
          function (formData) {
            var activeSectionId = isRowMode ? initialSectionId : formData.schedule_section_id;
            var section = SECTIONS.filter(function (candidate) {
              return String(candidate.id) === String(activeSectionId);
            })[0];
            if (!activeSectionId || !section) return 'Select a section.';
            var subjectKey = formData.schedule_subject_name === '__section_no_subject__'
              ? ''
              : String(formData.schedule_subject_name || '').trim();
            var sectionSubjects = getSectionSubjects(section);
            if (sectionSubjects.length > 0 && !subjectKey) return 'Select a subject for this section.';

            if (formData.start_time) formData.start_time = timeTo24(formData.start_time);
            if (formData.late_after) formData.late_after = timeTo24(formData.late_after);
            if (formData.end_time) formData.end_time = timeTo24(formData.end_time);
            var validationError = validateScheduleValues(formData);
            if (validationError) return validationError;

            var targetSched = getSubjectSchedule(section, subjectKey, true);
            var isEditingExisting = Boolean(
              (editOrigin && String(editOrigin.sectionId) === String(section.id)) ||
              hasAnySchedule(targetSched)
            );
            var effectiveOriginSched = (editOrigin && String(editOrigin.sectionId) === String(section.id))
              ? editOrigin.curSched
              : targetSched;
            var originalSubject = (editOrigin && String(editOrigin.sectionId) === String(section.id))
              ? editOrigin.originalSubject
              : subjectKey;

            var excludedSubjects = [];
            if (isEditingExisting) {
              if (originalSubject) excludedSubjects.push(originalSubject);
              if (subjectKey && excludedSubjects.indexOf(subjectKey) === -1) excludedSubjects.push(subjectKey);
            }
            var conflict = checkScheduleConflict(
              section.id,
              subjectKey,
              formData.start_time,
              formData.end_time,
              formData.day,
              excludedSubjects
            );
            if (conflict) {
              return formatConflictMessage(conflict, formData.start_time, formData.end_time, section.name);
            }

            var selectedTeacher = formData.teacher_id ? teacherById[String(formData.teacher_id)] : null;
            var teacherName = selectedTeacher ? selectedTeacher.full_name : '';
            var teacherConflict = checkTeacherScheduleConflict(
              teacherName,
              section.id,
              originalSubject || subjectKey,
              formData.start_time,
              formData.end_time,
              formData.day
            );
            if (teacherConflict) {
              return formatTeacherConflictMessage(teacherConflict, formData.start_time, formData.end_time, subjectKey);
            }

            var assignmentIds = effectiveOriginSched && effectiveOriginSched.schedule_source === 'attendance_schedules'
              ? []
              : (effectiveOriginSched && Array.isArray(effectiveOriginSched.assignment_ids)
                ? effectiveOriginSched.assignment_ids
                : (section.subject_assignment_ids && section.subject_assignment_ids[originalSubject || subjectKey]) || []);
            var scheduleSource = effectiveOriginSched && effectiveOriginSched.schedule_source
              ? effectiveOriginSched.schedule_source
              : (assignmentIds.length ? 'teacher_sections' : 'attendance_schedules');
            var originalDay = effectiveOriginSched && (effectiveOriginSched.day || effectiveOriginSched.days)
              ? (effectiveOriginSched.day || effectiveOriginSched.days)
              : '';

            var payload = {
              section_id: parseInt(section.id, 10),
              subject_name: subjectKey,
              original_subject_name: originalSubject,
              teacher_id: formData.teacher_id ? parseInt(formData.teacher_id, 10) : null,
              day: formData.day,
              start_time: formData.start_time,
              late_after: formData.late_after,
              end_time: formData.end_time,
              original_day: originalDay,
              assignment_ids: assignmentIds,
              schedule_source: scheduleSource,
              schedule_id: effectiveOriginSched && effectiveOriginSched.id || null,
              is_create: !isEditingExisting
            };

            var reqPromise = isEditingExisting ? apiPut('schedule.php', payload) : apiPost('schedule.php', payload);
            return reqPromise.then(function () {
              toast((isEditingExisting ? 'Schedule updated for ' : 'Schedule added for ') +
                section.name + (subjectKey ? ' — ' + subjectKey : '') + '.');
            });
          }
        );

        var sectionSelect = $('#scheduleSectionSelect', DF);
        var subjectSelect = $('#scheduleSubjectSelect', DF);
        var teacherSelect = $('#scheduleTeacherSelect', DF);
        var saveButton = DF.querySelector('button[type="submit"]');

        var setDaySelection = function (dayValue) {
          var selectedDays = dayValue ? parseSelectedDays(dayValue) : [];
          DF.querySelectorAll('input[name="schedule_days"]').forEach(function (cb) {
            cb.checked = selectedDays.indexOf(cb.value) >= 0;
            var item = cb.closest('.day-check-item');
            if (item) item.classList.toggle('is-checked', cb.checked);
          });
          updateDayDropdownUI(DF);
        };

        var updateModeLabels = function (isEdit) {
          $('#dt').textContent = isEdit ? 'Edit Schedule' : 'Add Schedule';
          if (saveButton) saveButton.textContent = isEdit ? 'Update Schedule' : 'Save Schedule';
        };

        var populateSubjectOptions = function (section, selectedSubjectVal) {
          if (!subjectSelect) return;
          var subjects = section ? getSectionSubjects(section) : [];
          var options = [{
            id: '',
            name: section ? 'Select a subject...' : 'Select a section first...',
            disabled: true
          }];
          if (section && !subjects.length) {
            var noSubSched = getSubjectSchedule(section, '', true);
            options.push({
              id: '__section_no_subject__',
              name: hasAnySchedule(noSubSched) ? 'No subject (Scheduled)' : 'No subject (section schedule)'
            });
          } else if (section) {
            subjects.forEach(function (sub) {
              var sched = getSubjectSchedule(section, sub, true);
              options.push({
                id: sub,
                name: hasAnySchedule(sched) ? (sub + ' (Scheduled)') : sub
              });
            });
          }
          subjectSelect.innerHTML = options.map(function (opt) {
            return '<option value="' + e(opt.id) + '"' + (opt.disabled ? ' disabled' : '') + '>' + e(opt.name) + '</option>';
          }).join('');
          subjectSelect.disabled = !section || options.length <= 1;
          if (selectedSubjectVal) {
            subjectSelect.value = selectedSubjectVal;
          } else if (section && !subjects.length) {
            subjectSelect.value = '__section_no_subject__';
          } else {
            subjectSelect.value = '';
          }
        };

        var applyScheduleFieldsForSelection = function (section, subjectVal, preserveExistingEditOrigin) {
          var subjectKey = subjectVal === '__section_no_subject__' ? '' : String(subjectVal || '').trim();
          var sched = section ? getSubjectSchedule(section, subjectKey, true) : null;
          var hasExisting = Boolean(section && hasAnySchedule(sched));
          var keepOrigin = preserveExistingEditOrigin && editOrigin && section && String(editOrigin.sectionId) === String(section.id);

          if (!keepOrigin) {
            editOrigin = hasExisting ? {
              sectionId: String(section.id),
              originalSubject: subjectKey,
              curSched: sched
            } : null;
          }

          var isEdit = Boolean(keepOrigin || hasExisting);
          updateModeLabels(isEdit);

          if (hasExisting && sched) {
            if (teacherSelect) teacherSelect.value = resolveTeacherIdFor(section, subjectKey, sched);
            setDaySelection(sched.day || sched.days || '');
            var startInput = $('#f_start_time', DF);
            var lateInput = $('#f_late_after', DF);
            var endInput = $('#f_end_time', DF);
            if (startInput) startInput.value = sched.start_time ? String(sched.start_time).slice(0, 5) : '';
            if (lateInput) lateInput.value = sched.late_after ? String(sched.late_after).slice(0, 5) : '';
            if (endInput) endInput.value = sched.end_time ? String(sched.end_time).slice(0, 5) : '';
          } else if (!keepOrigin) {
            if (teacherSelect) teacherSelect.value = resolveTeacherIdFor(section, subjectKey, null);
            setDaySelection('');
            var sIn = $('#f_start_time', DF);
            var lIn = $('#f_late_after', DF);
            var eIn = $('#f_end_time', DF);
            if (sIn) sIn.value = '';
            if (lIn) lIn.value = '';
            if (eIn) eIn.value = '';
          }
        };

        if (initialSection) {
          var initVal = !getSectionSubjects(initialSection).length ? '__section_no_subject__' : initialDisplaySubject;
          populateSubjectOptions(initialSection, initVal);
          updateModeLabels(initialIsEdit);
        } else {
          updateModeLabels(false);
        }

        if (sectionSelect) {
          sectionSelect.addEventListener('change', function () {
            var sec = SECTIONS.filter(function (item) {
              return String(item.id) === String(sectionSelect.value);
            })[0] || null;
            editOrigin = null;
            populateSubjectOptions(sec, '');
            applyScheduleFieldsForSelection(sec, subjectSelect ? subjectSelect.value : '', false);
          });
        }

        if (subjectSelect) {
          subjectSelect.addEventListener('change', function () {
            var activeId = isRowMode ? initialSectionId : (sectionSelect ? sectionSelect.value : '');
            var sec = SECTIONS.filter(function (item) {
              return String(item.id) === String(activeId);
            })[0] || null;
            applyScheduleFieldsForSelection(sec, subjectSelect.value, isRowMode && initialIsEdit);
          });
        }
      }).catch(function (error) {
        toast('Could not load schedule details: ' + error.message, 5000);
      });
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
      }).sort(function (a, b) {
        return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
      });
    }

    var assignmentAllActive = [];
    var assignmentOwnerTeacherId = null;

    function getAvailableSubjectsForSection(section, currentRowIndex) {
      var subjects = getSectionSubjects(section);
      if (!section || !subjects.length) return [];

      var secId = String(section.id);
      var secName = String(section.name || '').trim().toLowerCase();
      var secSY = String(section.school_year || '').trim().toLowerCase();
      var ownerId = assignmentOwnerTeacherId ? String(assignmentOwnerTeacherId) : '';

      var takenMap = {};
      (assignmentAllActive || []).forEach(function (a) {
        if (!a || !a.user_id) return;
        if (ownerId && String(a.user_id) === ownerId) return;
        var sameSecId = String(a.section_id || '') === secId;
        var aSec = assignmentSections.filter(function (s) { return String(s.id) === String(a.section_id || ''); })[0];
        var sameNameAndSY = Boolean(
          secName && aSec &&
          String(aSec.name || '').trim().toLowerCase() === secName &&
          String(aSec.school_year || '').trim().toLowerCase() === secSY
        );
        if (sameSecId || sameNameAndSY) {
          var subKey = String(a.subject_name || '').trim().toLowerCase();
          if (subKey) takenMap[subKey] = true;
        }
      });

      if (DF && currentRowIndex !== undefined && currentRowIndex !== null) {
        var formRows = DF.querySelectorAll('[data-assignment-row]');
        formRows.forEach(function (rowEl, idx) {
          if (idx === currentRowIndex) return;
          var secSel = rowEl.querySelector('[data-assignment-field="section_id"]');
          var subSel = rowEl.querySelector('[data-assignment-field="subject_name"]');
          if (!secSel || !subSel) return;
          if (String(secSel.value || '') === secId && subSel.value) {
            takenMap[String(subSel.value).trim().toLowerCase()] = true;
          }
        });
      }

      return subjects.filter(function (sub) {
        return !takenMap[String(sub).trim().toLowerCase()];
      });
    }

    function renderAssignmentSubjectOptions(select, section, selectedSubject, currentRowIndex) {
      var subjects = getAvailableSubjectsForSection(section, currentRowIndex);
      var placeholder = section && !subjects.length
        ? 'All subjects in ' + e(section.name) + ' are already assigned'
        : 'Select subject for ' + e(section && section.name || 'selected section');
      select.innerHTML = '<option value="">' + placeholder + '</option>' +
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
        '<p class="mut" style="grid-column:1/-1;margin:0"></p>' +
        '</div>';
    }

    function readTeacherAssignmentRows() {
      return Array.prototype.map.call(DF.querySelectorAll('[data-assignment-row]'), function (row) {
        var dayInput = row.querySelector('[data-assignment-field="day"]');
        var endInput = row.querySelector('[data-assignment-field="end_time"]');
        return {
          section_id: row.querySelector('[data-assignment-field="section_id"]').value,
          subject_name: row.querySelector('[data-assignment-field="subject_name"]').value.trim(),
          day: dayInput ? dayInput.value.trim() : '',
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

      // Group sections by grade level for clear grade & section selection
      var gradeGroups = {};
      assignmentSections.forEach(function (sec) {
        var g = sec.grade_level ? sec.grade_level : 'General';
        if (!gradeGroups[g]) gradeGroups[g] = [];
        gradeGroups[g].push(sec);
      });

      container.innerHTML = values.map(function (row, index) {
        var selectedSection = assignmentSections.filter(function (section) {
          return String(section.id) === String(row.section_id || '');
        })[0];
        var subject = String(row.subject_name || '').trim();
        var sectionSubjects = getAvailableSubjectsForSection(selectedSection, index);
        if (subject && !sectionSubjects.some(function (item) {
          return item.toLowerCase() === subject.toLowerCase();
        })) subject = '';
        var sched = getSubjectSchedule(selectedSection, subject);
        var day = row.day || (sched && (sched.day || sched.days)) || (selectedSection && selectedSection.day) || 'Monday - Friday';
        var start = row.start_time || (sched && sched.start_time) || (selectedSection && selectedSection.start_time) || '';
        var late = row.late_after || (sched && sched.late_after) || (selectedSection && selectedSection.late_after) || '';
        var end = row.end_time || (sched && sched.end_time) || (selectedSection && selectedSection.end_time) || '';
        var subjectPlaceholder = selectedSection && !sectionSubjects.length
          ? 'All subjects in ' + e(selectedSection.name) + ' are already assigned'
          : 'Select subject for ' + e(selectedSection && selectedSection.name || 'selected section');
        var subjectOptions = '<option value="">' + subjectPlaceholder + '</option>' +
          sectionSubjects.map(function (addedSubject) {
            var selected = addedSubject.toLowerCase() === subject.toLowerCase() ? ' selected' : '';
            return '<option value="' + e(addedSubject) + '"' + selected + '>' +
              e(addedSubject) + '</option>';
          }).join('');

        var options = '<option value="">Select grade level and section</option>';
        Object.keys(gradeGroups).sort().forEach(function (grade) {
          options += '<optgroup label="' + e(grade) + '">';
          gradeGroups[grade].forEach(function (section) {
            var isSel = String(section.id) === String(row.section_id || '') ? ' selected' : '';
            options += '<option value="' + e(section.id) + '"' + isSel + '>' +
              e(section.name + (section.school_year ? ' (' + section.school_year + ')' : '')) + '</option>';
          });
          options += '</optgroup>';
        });

        return '<div data-assignment-row class="assignment-row-card">' +
          '<div style="grid-column:1/-1;display:flex;justify-content:space-between;align-items:center;padding-bottom:0.4rem;border-bottom:1px dashed var(--line,#e2e8f0);margin-bottom:0.25rem;">' +
          '<span style="font-weight:700;font-size:0.85rem;color:var(--text,#1e293b);display:flex;align-items:center;gap:0.4rem;">' +
          '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>' +
          'Subject Assignment #' + (index + 1) +
          '</span>' +
          '<button type="button" data-assignment-remove="' + index + '" style="background:none;border:none;color:#dc2626;font-size:0.8rem;font-weight:600;cursor:pointer;padding:2px 6px;border-radius:4px;display:inline-flex;align-items:center;gap:3px;" title="Remove this subject assignment">' +
          '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>' +
          'Remove</button>' +
          '</div>' +
          '<label style="font-size:0.82rem;font-weight:600;">Grade level and section<select data-assignment-field="section_id" required>' + options + '</select></label>' +
          '<label style="font-size:0.82rem;font-weight:600;">Subject<select data-assignment-field="subject_name" required>' + subjectOptions + '</select></label>' +
          '<label style="font-size:0.82rem;font-weight:600;">Day(s)<input data-assignment-field="day" type="text" value="' + e(day) + '" placeholder="e.g. Monday - Friday" required></label>' +
          '<label style="font-size:0.82rem;font-weight:600;">Start time<input data-assignment-field="start_time" type="time" value="' + e(String(start).slice(0, 5)) + '" required></label>' +
          '<label style="font-size:0.82rem;font-weight:600;">Late cutoff<input data-assignment-field="late_after" type="time" value="' + e(String(late).slice(0, 5)) + '" required></label>' +
          '<label style="font-size:0.82rem;font-weight:600;">End time<input data-assignment-field="end_time" type="time" value="' + e(String(end).slice(0, 5)) + '" required></label>' +
          '</div>';
      }).join('');
    }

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
        if (TITLE_CASE_FIELDS[fieldName] || el.hasAttribute('data-assignment-subject')) {
          el.value = toTitleCase(el.value);
        }
      });
    }

    function openForm(title, fields, onSubmit) {
      $('#dt').textContent = title;
      DF.onsubmit = null;
      dialogCallback = onSubmit;
      var assignmentField = fields.filter(function (field) { return field.k === 'assignments'; })[0];
      assignmentSections = assignmentField ? assignmentField.sections : [];
      assignmentAllActive = assignmentField && assignmentField.allAssignments ? assignmentField.allAssignments : [];
      assignmentOwnerTeacherId = assignmentField && assignmentField.teacherId ? assignmentField.teacherId : null;

      DF.innerHTML =
        '<p id="fe" class="error" role="alert"></p>' +
        fields.map(function (f) {
          var id = f.id || ('f_' + f.k);
          var inputHtml = '';
          if (f.k === 'section_subject') {
            inputHtml = '<div id="' + id + '">' + renderSectionSubjectField(f) + '</div>';
          } else if (f.k === 'day' || f.t === 'days') {
            inputHtml = '<div id="' + id + '">' + renderDaySelectorField(f) + '</div>';
          } else if (f.k === 'assignments') {
            inputHtml = '<div id="' + id + '"><div id="teacher-assignment-rows"></div>' +
              '<button type="button" class="btn btn-secondary" data-assignment-add style="margin:.5rem 0 1rem;display:inline-flex;align-items:center;gap:.4rem;font-size:0.85rem;background:#0a5c36;color:#ffffff;border:none;border-radius:6px;padding:.5rem 1rem;font-weight:600;cursor:pointer;">' +
              '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>' +
              'Add Another Subject</button>';
            inputHtml += '</div>';
          } else if (f.o) {
            inputHtml =
              '<select id="' + id + '" name="' + f.k + '"' + (f.req ? ' required' : '') +
              (f.disabled ? ' disabled' : '') + '>' +
              f.o.map(function (opt) {
                var val = typeof opt === 'object' ? opt.id : opt;
                var txt = typeof opt === 'object' ? opt.name : opt;
                var isSel = String(val) === String(f.v) ? ' selected' : '';
                var isDisabled = typeof opt === 'object' && opt.disabled ? ' disabled' : '';
                return '<option value="' + e(val) + '"' + isSel + isDisabled + '>' + e(txt) + '</option>';
              }).join('') +
              '</select>';
          } else if (f.t === 'password' || f.withToggle) {
            var toggleHtml =
              '<button type="button" class="pwd-toggle-btn" data-toggle-for="' + id + '" aria-label="Show password" aria-pressed="false" tabindex="-1" title="Show/Hide password">' +
              '<svg class="eye-on" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
              '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle>' +
              '</svg>' +
              '<svg class="eye-off" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
              '<path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"></path><line x1="1" y1="1" x2="23" y2="23"></line>' +
              '</svg>' +
              '</button>';

            inputHtml =
              '<div class="pwd-field-wrap">' +
              '<input id="' + id + '" name="' + f.k + '" type="password"' +
              ' value="' + e(f.v || '') + '"' + (f.req ? ' required' : '') +
              (f.maxLength ? ' maxlength="' + f.maxLength + '"' : '') +
              (f.placeholder ? ' placeholder="' + e(f.placeholder) + '"' : '') +
              (f.autocomplete ? ' autocomplete="' + f.autocomplete + '"' : '') +
              ' style="width:100%">' +
              toggleHtml +
              '</div>';

            if (f.withStrength) {
              inputHtml +=
                '<div class="pwd-strength-container" id="' + id + '_strength_box">' +
                '<div class="pwd-strength-header">' +
                '<span class="pwd-strength-title">Password Strength:</span>' +
                '<span class="pwd-strength-val" id="' + id + '_strength_val">None</span>' +
                '</div>' +
                '<div class="pwd-strength-meter">' +
                '<div class="pwd-strength-bar" id="' + id + '_strength_bar"></div>' +
                '</div>' +
                '</div>';
            }

            if (f.withRequirements) {
              inputHtml +=
                '<div class="pwd-requirements-box" id="' + id + '_reqs_box">' +
                '<div class="pwd-requirements-title">' +
                '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="color:var(--g,#0a5c36);"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect><path d="M7 11V7a5 5 0 0 1 10 0v4"></path></svg>' +
                'Password requirements:' +
                '</div>' +
                '<ul class="pwd-requirements-list">' +
                '<li class="pwd-req-item" data-rule="len"><span class="pwd-req-icon"></span><span>Minimum of 8 characters</span></li>' +
                '<li class="pwd-req-item" data-rule="upper"><span class="pwd-req-icon"></span><span>At least one uppercase letter (A–Z)</span></li>' +
                '<li class="pwd-req-item" data-rule="lower"><span class="pwd-req-icon"></span><span>At least one lowercase letter (a–z)</span></li>' +
                '<li class="pwd-req-item" data-rule="num"><span class="pwd-req-icon"></span><span>At least one number (0–9)</span></li>' +
                '<li class="pwd-req-item" data-rule="special"><span class="pwd-req-icon"></span><span>At least one special character (!, @, #, $, %)</span></li>' +
                '<li class="pwd-req-item" data-rule="space"><span class="pwd-req-icon"></span><span>No spaces allowed</span></li>' +
                '</ul>' +
                '</div>';
            }

            if (f.matchWith) {
              inputHtml += '<div class="pwd-match-hint" id="' + id + '_match_hint" style="display:none;"></div>';
            }
          } else {
            var isReadOnly = f.ro || f.readonly || f.k === 'school_year';
            var titleAttr = f.k === 'school_year' ? ' title="Automatically set based on current academic school year"' : '';
            var val = (f.k === 'school_year' && !f.v) ? getCurrentSchoolYear() : (f.v || '');
            var rawInput =
              '<input id="' + id + '" name="' + f.k + '" type="' + (f.t || 'text') +
              '" value="' + e(val) + '"' + (f.req ? ' required' : '') +
              (isReadOnly ? ' readonly tabindex="-1"' : '') +
              titleAttr +
              (f.suffix ? ' data-email-suffix="' + e(f.suffix) + '"' : '') +
              (f.maxLength ? ' maxlength="' + f.maxLength + '"' : '') +
              (f.placeholder ? ' placeholder="' + e(f.placeholder) + '"' : '') +
              (f.autocomplete ? ' autocomplete="' + f.autocomplete + '"' : '') +
              ' style="width:100%">';
            inputHtml = f.suffix
              ? ('<div class="input-suffix-wrap">' + rawInput +
                '<span class="input-suffix-addon" aria-hidden="true">' + e(f.suffix) + '</span></div>')
              : rawInput;
          }
          return '<label for="' + id + '">' + f.l + '</label>' + inputHtml;
        }).join('') +
        '<div class="dact">' +
        '<button type="button" class="sb" data-x style="padding:.5rem 1rem">Cancel</button>' +
        '<button class="btn" type="submit">Save</button>' +
        '</div>';

      if (assignmentField) renderTeacherAssignmentRows(assignmentField.value || []);

      // Wire up password toggle and interactive validation
      setupPasswordFormEnhancements(DF, fields);
      bindTitleCaseInputs(DF);

      DF.querySelectorAll('input[data-email-suffix]').forEach(function (inp) {
        var sanitizePrefix = function () {
          var v = String(inp.value || '');
          var cleaned = v.replace(/@gmail\.com$/i, '').replace(/@/g, '').replace(/\s+/g, '');
          if (cleaned !== v) {
            var pos = inp.selectionStart;
            inp.value = cleaned;
            if (typeof pos === 'number') {
              var nextPos = Math.min(cleaned.length, Math.max(0, pos - (v.length - cleaned.length)));
              try { inp.setSelectionRange(nextPos, nextPos); } catch (err) { }
            }
          }
        };
        inp.addEventListener('keydown', function (ev) {
          if (ev.key === '@' || ev.key === ' ') {
            ev.preventDefault();
          }
        });
        inp.addEventListener('input', sanitizePrefix);
        inp.addEventListener('paste', function () {
          setTimeout(sanitizePrefix, 0);
        });
      });

      DG.showModal();
    }

    function setupPasswordFormEnhancements(formEl, fields) {
      if (!formEl || !fields) return;

      // 1. Password Visibility Toggle
      formEl.querySelectorAll('.pwd-toggle-btn').forEach(function (btn) {
        btn.addEventListener('click', function (ev) {
          ev.preventDefault();
          var targetId = btn.getAttribute('data-toggle-for');
          var input = $('#' + targetId, formEl);
          if (!input) return;
          var isPressed = btn.getAttribute('aria-pressed') === 'true';
          var next = !isPressed;
          btn.setAttribute('aria-pressed', String(next));
          btn.setAttribute('aria-label', next ? 'Hide password' : 'Show password');
          btn.setAttribute('title', next ? 'Hide password' : 'Show password');
          input.type = next ? 'text' : 'password';
        });
      });

      // 2. Real-time Password Strength and Requirements
      fields.forEach(function (f) {
        var id = 'f_' + f.k;
        var input = $('#' + id, formEl);
        if (!input) return;

        if (f.t === 'password' && (f.withStrength || f.withRequirements)) {
          var strengthVal = $('#' + id + '_strength_val', formEl);
          var strengthBar = $('#' + id + '_strength_bar', formEl);
          var reqsBox = $('#' + id + '_reqs_box', formEl);

          function updateValidationUI() {
            var val = input.value;
            var evalFn = window.evaluatePasswordCriteria || function (p) {
              return {
                len: p.length >= 8,
                upper: /[A-Z]/.test(p),
                lower: /[a-z]/.test(p),
                num: /[0-9]/.test(p),
                special: /[!@#$%^&*()_+\-=\[\]{};':"\\|,.<>\/?`~]/.test(p),
                space: p.length > 0 && !/\s/.test(p)
              };
            };
            var evalRes = evalFn(val);

            // Update requirements list
            if (reqsBox) {
              var items = reqsBox.querySelectorAll('.pwd-req-item');
              items.forEach(function (item) {
                var rule = item.getAttribute('data-rule');
                if (evalRes[rule]) {
                  item.classList.add('met');
                  item.classList.remove('unmet-error');
                } else {
                  item.classList.remove('met');
                }
              });
            }

            // Update strength bar & label
            if (strengthVal && strengthBar) {
              var strengthFn = window.getPasswordStrength || function (p, res) {
                if (!p) return { label: 'None', className: '' };
                if (!res.space) return { label: 'Weak', className: 'weak' };
                var score = (res.len ? 1 : 0) + (res.upper ? 1 : 0) + (res.lower ? 1 : 0) + (res.num ? 1 : 0) + (res.special ? 1 : 0);
                if (res.len && res.upper && res.lower && res.num && res.special && res.space) return { label: 'Strong', className: 'strong' };
                if (res.len && score >= 3) return { label: 'Medium', className: 'medium' };
                return { label: 'Weak', className: 'weak' };
              };
              var str = strengthFn(val, evalRes);
              strengthVal.textContent = str.label;
              strengthVal.className = 'pwd-strength-val ' + str.className;
              strengthBar.className = 'pwd-strength-bar ' + str.className;
            }

            // Also recheck matching confirm field if any
            fields.forEach(function (other) {
              if (other.matchWith === f.k) {
                updateConfirmMatchStatus(formEl, other.k, f.k);
              }
            });
          }

          input.addEventListener('input', updateValidationUI);
          updateValidationUI();
        }

        if (f.matchWith) {
          input.addEventListener('input', function () {
            updateConfirmMatchStatus(formEl, f.k, f.matchWith);
          });
        }
      });
    }

    function updateConfirmMatchStatus(formEl, confirmKey, targetKey) {
      var confirmInput = $('#f_' + confirmKey, formEl);
      var targetInput = $('#f_' + targetKey, formEl);
      var hintEl = $('#f_' + confirmKey + '_match_hint', formEl);
      if (!confirmInput || !targetInput || !hintEl) return;

      var cVal = confirmInput.value;
      var tVal = targetInput.value;

      if (!cVal && !tVal) {
        hintEl.style.display = 'none';
        hintEl.textContent = '';
        hintEl.className = 'pwd-match-hint';
        return;
      }

      hintEl.style.display = 'flex';
      if (cVal === tVal && tVal.length > 0) {
        hintEl.className = 'pwd-match-hint match';
        hintEl.innerHTML =
          '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>' +
          '<span>Passwords match</span>';
      } else {
        hintEl.className = 'pwd-match-hint mismatch';
        hintEl.innerHTML =
          '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>' +
          '<span>Passwords do not match</span>';
      }
    }

    function highlightUnmetPasswordRules(formEl, errorMsg) {
      if (!formEl) return;
      var reqsBoxes = formEl.querySelectorAll('.pwd-requirements-box');
      reqsBoxes.forEach(function (box) {
        var items = box.querySelectorAll('.pwd-req-item');
        items.forEach(function (item) {
          if (!item.classList.contains('met')) {
            item.classList.add('unmet-error');
          }
        });
      });
    }

    DF.addEventListener('click', function (ev) {
      var toggleBtn = ev.target.closest('#day-dropdown-toggle');
      if (toggleBtn) {
        ev.preventDefault();
        toggleDayDropdown(DF);
        return;
      }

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
        updateDayDropdownUI(DF);
        return;
      }

      var addButton = ev.target.closest('[data-assignment-add]');
      var removeButton = ev.target.closest('[data-assignment-remove]');
      if (addButton || removeButton) {
        ev.preventDefault();
        var rows = readTeacherAssignmentRows();
        if (removeButton) rows.splice(parseInt(removeButton.getAttribute('data-assignment-remove'), 10), 1);
        else rows.push({});
        renderTeacherAssignmentRows(rows);
        return;
      }

      // If click was inside the dropdown menu panel, don't close
      if (ev.target.closest('#day-dropdown-menu')) {
        return;
      }

      // If clicked outside the dropdown wrap, close it
      if (!ev.target.closest('#day-dropdown-wrap')) {
        closeDayDropdown(DF);
      }
    });

    DF.addEventListener('change', function (ev) {
      if (ev.target && ev.target.id === 'f_teacher_id') {
        var teacherId = ev.target.value;
        assignmentOwnerTeacherId = teacherId || null;
        if (!teacherId) {
          renderTeacherAssignmentRows([{}]);
          return;
        }
        Promise.all([
          apiJSON('users.php?id=' + teacherId),
          apiJSON('attendance.php?assignments=1')
        ]).then(function (res) {
          var user = res[0];
          assignmentAllActive = res[1] || assignmentAllActive;
          var rows = user && user.assignments && user.assignments.length ? user.assignments : [{}];
          renderTeacherAssignmentRows(rows);
        }).catch(function () {
          renderTeacherAssignmentRows([{}]);
        });
        return;
      }

      if (ev.target && ev.target.name === 'schedule_days') {
        updateDayDropdownUI(DF);
        return;
      }

      var select = ev.target.closest('[data-assignment-field="section_id"]');
      var subSelect = ev.target.closest('[data-assignment-field="subject_name"]');
      if (select) {
        var row = select.closest('[data-assignment-row]');
        var allRows = Array.prototype.slice.call(DF.querySelectorAll('[data-assignment-row]'));
        var rowIdx = allRows.indexOf(row);
        var section = assignmentSections.filter(function (item) { return String(item.id) === select.value; })[0];
        var subjectInput = row.querySelector('[data-assignment-field="subject_name"]');
        var dayInput = row.querySelector('[data-assignment-field="day"]');
        var startInput = row.querySelector('[data-assignment-field="start_time"]');
        var lateInput = row.querySelector('[data-assignment-field="late_after"]');
        var endInput = row.querySelector('[data-assignment-field="end_time"]');
        renderAssignmentSubjectOptions(subjectInput, section, subjectInput.value, rowIdx);
        if (!section) return;
        if (!subjectInput.value && getAvailableSubjectsForSection(section, rowIdx).some(function (subject) {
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
          if (endInput && !endInput.value && section.end_time) endInput.value = String(section.end_time).slice(0, 5);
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
        var allRows2 = Array.prototype.slice.call(DF.querySelectorAll('[data-assignment-row]'));
        allRows2.forEach(function (otherRow, otherIdx) {
          if (otherRow === row2) return;
          var otherSecSel = otherRow.querySelector('[data-assignment-field="section_id"]');
          var otherSubSel = otherRow.querySelector('[data-assignment-field="subject_name"]');
          if (!otherSecSel || !otherSubSel) return;
          var otherSec = assignmentSections.filter(function (item) { return String(item.id) === otherSecSel.value; })[0];
          if (otherSec) renderAssignmentSubjectOptions(otherSubSel, otherSec, otherSubSel.value, otherIdx);
        });
      }
    });

    DF.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var formData = {};
      new FormData(DF).forEach(function (v, k) {
        if (k === 'password' || k === 'confirm_password') {
          formData[k] = String(v);
        } else {
          var trimmed = String(v).trim();
          formData[k] = TITLE_CASE_FIELDS[k] ? toTitleCase(trimmed) : trimmed;
        }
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
          var wrap = $('#day-dropdown-wrap', DF);
          if (wrap) wrap.classList.add('is-open');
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
          } else if (!assignment.day) {
            assignmentError = 'Select at least one scheduled day for each assignment.';
          } else if (!assignment.start_time || !assignment.late_after || !assignment.end_time) {
            assignmentError = 'Enter start time, late cutoff, and end time for each assignment.';
          } else if (!timePattern.test(String(assignment.start_time).slice(0, 5)) ||
            !timePattern.test(String(assignment.late_after).slice(0, 5)) ||
            !timePattern.test(String(assignment.end_time).slice(0, 5))) {
            assignmentError = 'Enter valid start, late cutoff, and end times.';
          } else if (String(assignment.late_after).slice(0, 5) < String(assignment.start_time).slice(0, 5)) {
            assignmentError = 'The late cutoff time must be at or after the start time.';
          } else if (String(assignment.end_time).slice(0, 5) <= String(assignment.late_after).slice(0, 5)) {
            assignmentError = 'The class end time must be after the late cutoff time.';
          } else if (seenAssignments[key]) {
            assignmentError = 'Duplicate section and subject assignments are not allowed.';
          }

          // Check for time conflicts with other subjects in the same section
          if (!assignmentError && assignment.section_id && assignment.subject_name && assignment.start_time && assignment.late_after) {
            // Collect all subject names being edited in the form for this section,
            // so they are excluded from the DB-based conflict check
            var formSubjectsForSection = formData.assignments
              .filter(function (fa) { return String(fa.section_id) === String(assignment.section_id); })
              .map(function (fa) { return fa.subject_name; });
            var endTimeForCheck = assignment.end_time;
            var assignmentConflict = checkScheduleConflict(
              assignment.section_id,
              assignment.subject_name,
              assignment.start_time,
              endTimeForCheck,
              assignment.day,
              formSubjectsForSection
            );
            if (assignmentConflict) {
              assignmentError = formatConflictMessage(
                assignmentConflict,
                assignment.start_time,
                endTimeForCheck,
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
            var e1 = String(a1.end_time || a1.late_after).slice(0, 5);
            var d1 = a1.day || 'Monday - Friday';
            var sec1 = assignmentSections.filter(function (s) { return String(s.id) === String(a1.section_id); })[0];
            var secName1 = sec1 ? sec1.name : 'Section';

            for (var bIdx = aIdx + 1; bIdx < formData.assignments.length; bIdx++) {
              var a2 = formData.assignments[bIdx];
              if (!a2.start_time || !a2.late_after) continue;
              var s2 = String(a2.start_time).slice(0, 5);
              var e2 = String(a2.end_time || a2.late_after).slice(0, 5);
              var d2 = a2.day || 'Monday - Friday';
              var sec2 = assignmentSections.filter(function (s) { return String(s.id) === String(a2.section_id); })[0];
              var secName2 = sec2 ? sec2.name : 'Section';

              // Only conflict if they share at least one scheduled day
              if (!haveOverlappingDays(d1, d2)) continue;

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
      if (errorEl) {
        errorEl.classList.remove('show');
        errorEl.textContent = '';
      }

      if (dialogCallback) {
        var result = dialogCallback(formData);
        if (result && typeof result.then === 'function') {
          result.then(function () {
            DG.close();
            renderNavigation();
          }).catch(function (err) {
            var msg = sanitizeStudentError(err);
            if (errorEl) {
              errorEl.textContent = msg;
              errorEl.classList.add('show');
            }
            toast(msg, 4000);
          });
        } else if (result) {
          if (errorEl) {
            errorEl.textContent = result;
            errorEl.classList.add('show');
            highlightUnmetPasswordRules(DF, result);
          } else {
            toast(result);
          }
        } else {
          DG.close();
          renderNavigation();
        }
      }
    });

    /* ---- Action Handlers ---- */
    var ACTIONS = {
      cp: copyLastTable,
      generate_report: function () { fetchReportData(true); },

      va: function (attId) {
        var a = (LAST_ATT_ROWS || []).filter(function (x) { return String(x.id) === String(attId); })[0];
        if (!a) return toast('Attendance record details not available.');
        var photoUrl = a.face_image_url || a.photo_url || null;
        var grade = a.grade_level ? String(a.grade_level) : '';
        if (grade && grade.toLowerCase().indexOf('grade') < 0) grade = 'Grade ' + grade;
        var devLabel = a.device_code ||
          (a.method === 'Manual' ? 'Manual Entry' : a.method === 'Facial Recognition' ? 'ESP32-CAM' : 'IoT Device');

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
          '<div class="att-detail-item"><span>Section</span><strong>' + e(a.section_name || 'Unassigned') + '</strong></div>' +
          '<div class="att-detail-item"><span>Subject</span><strong>' + e(a.subject_name || '—') + '</strong></div>' +
          '<div class="att-detail-item"><span>Date (PHT)</span><strong>' + e(a.date || '—') + '</strong></div>' +
          '<div class="att-detail-item"><span>Check-in Time (Asia/Manila)</span><strong>' + (a.time_in ? e(formatTime12(a.time_in)) : '—') + '</strong></div>' +
          '<div class="att-detail-item"><span>Status</span><strong>' + bd(a.status) + '</strong></div>' +
          '<div class="att-detail-item"><span>Verification Method</span><strong>' + e(a.method || '—') + '</strong></div>' +
          '<div class="att-detail-item"><span>Device / Source</span><strong>' + e(devLabel) + '</strong></div>' +
          '</div>' +
          '<div class="dact"><button type="button" class="btn" data-x style="padding:.5rem 1rem">Close</button></div>';
        DG.showModal();
      },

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
        apiJSON('attendance.php?assignments=1').then(function (assignments) {
          assignments = assignments || [];
          if (!assignments.length) return toast('Create at least one teacher subject assignment before recording attendance.');

          // Build unique list of teachers from database assignments
          var teacherMap = {};
          var teacherOpts = [];
          assignments.forEach(function (a) {
            var tid = String(a.user_id || '');
            if (!tid || teacherMap[tid]) return;
            teacherMap[tid] = true;
            teacherOpts.push({ id: tid, name: a.teacher_name || ('Teacher #' + tid) });
          });
          teacherOpts.sort(function (a, b) { return a.name.localeCompare(b.name); });

          var getAssignmentsForTeacher = function (teacherId) {
            return assignments.filter(function (a) {
              return String(a.user_id || '') === String(teacherId || '');
            });
          };

          var initialTeacherId = teacherOpts.length ? teacherOpts[0].id : '';
          var initialAssignments = getAssignmentsForTeacher(initialTeacherId);
          var initialAssignmentOpts = initialAssignments.map(function (assignment) {
            return {
              id: assignment.id,
              name: (assignment.section_name || 'Section') + ' — ' + (assignment.subject_name || 'Subject')
            };
          });

          openForm(
            'Mark Attendance Manually',
            [
              { k: 'teacher_id', l: 'Select Teacher', o: teacherOpts, v: initialTeacherId, req: true },
              { k: 'assignment_id', l: 'Subject and Section', o: initialAssignmentOpts, v: initialAssignmentOpts[0] ? initialAssignmentOpts[0].id : '', req: true },
              { k: 'student_id', l: 'Select Student', o: [{ id: '', name: 'Loading students…' }], req: true },
              { k: 'date', l: 'Attendance Date', t: 'date', v: TODAY, req: true },
              { k: 'status', l: 'Attendance Status', o: ['Present', 'Late', 'Absent', 'Excused'], v: 'Present' },
              { k: 'time_in', l: 'Time In', t: 'time', v: String(PHT.getPhilippineTime() || '').slice(0, 5) }
            ],
            function (formData) {
              var assignment = assignments.filter(function (candidate) {
                return String(candidate.id) === String(formData.assignment_id);
              })[0];
              if (!assignment) return 'That subject assignment no longer exists. Reload the page and select a valid assignment.';
              if (!formData.student_id) return 'Please select a student enrolled in the selected class.';
              var scheduleError = validateManualAttendanceTime(assignment, formData.date, formData.time_in, formData.status);
              if (scheduleError) return scheduleError;
              return apiPost('attendance.php', {
                assignment_id: assignment.id,
                section_id: assignment.section_id,
                subject_name: assignment.subject_name,
                student_id: parseInt(formData.student_id, 10),
                date: formData.date,
                status: formData.status,
                time_in: formData.time_in ? timeTo24(formData.time_in) : null
              }).then(function () {
                toast('Attendance recorded successfully.');
                if (V === 'att') fetchAttendanceTable();
              });
            }
          );

          var teacherEl = $('#f_teacher_id');
          var assignmentEl = $('#f_assignment_id');
          var studentEl = $('#f_student_id');
          var studentLoadToken = 0;

          var loadStudentsForAssignment = function (assignmentId) {
            if (!studentEl) return;
            var selectedAssignment = assignments.filter(function (a) {
              return String(a.id) === String(assignmentId || '');
            })[0];
            if (!selectedAssignment || !selectedAssignment.section_id) {
              studentEl.innerHTML = '<option value="">No students available</option>';
              return;
            }
            var token = ++studentLoadToken;
            studentEl.innerHTML = '<option value="">Loading students…</option>';
            apiJSON('students.php?status=Active&section_id=' + encodeURIComponent(selectedAssignment.section_id))
              .then(function (stus) {
                if (token !== studentLoadToken) return;
                stus = stus || [];
                if (!stus.length) {
                  studentEl.innerHTML = '<option value="">No active students enrolled in this class</option>';
                  return;
                }
                studentEl.innerHTML = stus.map(function (s) {
                  var label = s.full_name + ' (' + s.student_id + ' - ' + (s.section_name || selectedAssignment.section_name || 'Section') + ')';
                  return '<option value="' + e(s.id) + '">' + e(label) + '</option>';
                }).join('');
              })
              .catch(function () {
                if (token !== studentLoadToken) return;
                studentEl.innerHTML = '<option value="">Failed to load students</option>';
              });
          };

          var updateAssignmentsForTeacher = function (teacherId) {
            if (!assignmentEl) return;
            var list = getAssignmentsForTeacher(teacherId);
            if (!list.length) {
              assignmentEl.innerHTML = '<option value="">No assigned classes for this teacher</option>';
              loadStudentsForAssignment('');
              return;
            }
            assignmentEl.innerHTML = list.map(function (a) {
              var label = (a.section_name || 'Section') + ' — ' + (a.subject_name || 'Subject');
              return '<option value="' + e(a.id) + '">' + e(label) + '</option>';
            }).join('');
            loadStudentsForAssignment(assignmentEl.value);
          };

          if (teacherEl) {
            teacherEl.addEventListener('change', function () {
              updateAssignmentsForTeacher(teacherEl.value);
            });
          }
          if (assignmentEl) {
            assignmentEl.addEventListener('change', function () {
              loadStudentsForAssignment(assignmentEl.value);
            });
          }

          if (assignmentEl && assignmentEl.value) {
            loadStudentsForAssignment(assignmentEl.value);
          }
        });
      },

      dl_excel: function () {
        var repType = F.t || 'Daily';
        var repDate = F.d || TODAY;
        var parsedClass = parseClassSubjectFilter(F.rep_cls);
        var params = [
          'export=excel',
          'activity=exported',
          'type=' + encodeURIComponent(repType),
          'date=' + encodeURIComponent(repDate)
        ];
        if (parsedClass.sectionId) params.push('section_id=' + encodeURIComponent(parsedClass.sectionId));
        if (parsedClass.subjectName) params.push('subject_name=' + encodeURIComponent(parsedClass.subjectName));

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
            secs.map(function (s) {
              return { id: s.id, name: s.name + (s.grade_level ? ' (' + s.grade_level + ')' : '') };
            })
          );
          openForm(
            'Add New Student',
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
              { k: 'section_id', l: 'Section / Class', o: secOpts },
              { k: 'school_year', l: 'School Year', v: getCurrentSchoolYear(), readonly: true }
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
                section_id: formData.section_id ? parseInt(formData.section_id, 10) : null,
                school_year: formData.school_year
              }).then(function () {
                toast('Student registered successfully!');
              }).catch(function (err) {
                var msg = sanitizeStudentError(err);
                toast(msg, 4000);
                throw new Error(msg);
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
            secs.map(function (s) {
              return { id: s.id, name: s.name + (s.grade_level ? ' (' + s.grade_level + ')' : '') };
            })
          );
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
              { k: 'section_id', l: 'Section / Class', o: secOpts, v: stu.section_id || '' },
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
                section_id: formData.section_id ? parseInt(formData.section_id, 10) : null,
                school_year: formData.school_year
              }).then(function () {
                toast('Student updated.');
                if (V === 'stu') fetchStudentsTable();
              });
            }
          );
        });
      },

      ts: function (studentId) {
        apiJSON('students.php?id=' + studentId).then(function (student) {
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
                renderNavigation();
                if (V === 'stu') fetchStudentsTable();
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

      ds: function (studentId) {
        apiJSON('students.php?id=' + studentId).then(function (student) {
          if (!student) return toast('Student not found.');

          $('#dt').textContent = 'Move Student to Archive?';
          dialogCallback = function () {
            return apiDelete('students.php?id=' + studentId).then(function () {
              toast('Student moved to Archive.');
              if (V === 'stu') fetchStudentsTable();
              renderNavigation();
            }).catch(function (err) {
              toast('Failed to archive student: ' + (err.message || 'Error occurred.'));
              throw err;
            });
          };

          DF.innerHTML =
            '<p id="fe" class="error" role="alert"></p>' +
            '<p style="font-size:.95rem;line-height:1.55;color:var(--ink);margin:0 0 1.25rem">' +
            'Are you sure you want to move this record to Archive?' +
            '</p>' +
            '<div style="padding:.75rem 1rem;background:var(--err-bg,#fceae8);border:1px solid #f5c2c7;border-radius:var(--r,8px);margin-bottom:1.25rem;color:var(--bad,#b3261e);font-size:.875rem">' +
            '<strong>Student:</strong> ' + e(student.full_name) + ' (' + e(student.student_id) + ')' + (student.section_name ? ' — ' + e(student.section_name) : '') +
            '</div>' +
            '<div class="dact">' +
            '<button type="button" class="sb" data-x style="padding:.5rem 1rem">Cancel</button>' +
            '<button class="btn" type="submit" style="background:var(--bad,#b3261e);border-color:var(--bad,#b3261e);color:#fff">Move to Archive</button>' +
            '</div>';

          DG.showModal();
        }).catch(function (err) {
          toast('Could not load student details: ' + err.message);
        });
      },

      at: function () {
        openForm(
          'Create Teacher Account',
          [
            { k: 'full_name', l: 'Full Name', req: true, autocomplete: 'off' },
            { k: 'email', l: 'Email Address', t: 'text', suffix: '@gmail.com', req: true, autocomplete: 'off' },
            {
              k: 'password',
              l: 'Password',
              t: 'password',
              req: true,
              autocomplete: 'new-password',
              withToggle: true,
              withStrength: true,
              withRequirements: true
            },
            {
              k: 'confirm_password',
              l: 'Confirm Password',
              t: 'password',
              req: true,
              autocomplete: 'new-password',
              withToggle: true,
              matchWith: 'password'
            }
          ],
          function (formData) {
            if (!formData.full_name || !formData.full_name.trim()) return 'Full Name is required.';

            var rawPrefix = String(formData.email || '').trim().replace(/@gmail\.com$/i, '').replace(/@/g, '');
            var emailCheck = validateEmailFormat(rawPrefix ? (rawPrefix + '@gmail.com') : '');
            if (!emailCheck.valid) return emailCheck.error;

            var pwdCheck = (window.validateTeacherPassword || validateTeacherPassword)(formData.password, formData.confirm_password);
            if (!pwdCheck.valid) return pwdCheck.error;

            return apiPost('users.php', {
              full_name: formData.full_name.trim(),
              email: emailCheck.email,
              password: formData.password,
              role: 'Teacher',
              assignments: []
            }).then(function () {
              toast('Teacher account created successfully.');
              renderNavigation();
              if (V === 'tea') fetchTeachersTable();
            });
          }
        );
      },

      ats: function (targetTeacherId) {
        Promise.all([
          apiJSON('users.php?role=Teacher'),
          loadSections(),
          apiJSON('attendance.php?assignments=1')
        ]).then(function (results) {
          var teachers = results[0] || [];
          var secs = results[1] || [];
          var allAssignments = results[2] || [];
          if (!teachers.length) {
            toast('No teacher accounts found. Please add a teacher first.');
            return;
          }

          var selectedTeacher = teachers.filter(function (t) {
            return String(t.id) === String(targetTeacherId || '');
          })[0] || teachers[0];

          var teacherOptions = teachers.map(function (t) {
            return {
              id: t.id,
              name: t.full_name + ' (' + t.email + ' · T-' + p2(t.id) + (t.is_active ? '' : ' - Inactive') + ')'
            };
          });

          apiJSON('users.php?id=' + selectedTeacher.id).then(function (details) {
            var initialAssignments = (details && details.assignments && details.assignments.length)
              ? details.assignments
              : (selectedTeacher.assignments || []);

            openForm(
              'Assign Teacher to Subject',
              [
                {
                  k: 'teacher_id',
                  l: 'Select Teacher',
                  o: teacherOptions,
                  v: selectedTeacher.id,
                  req: true
                },
                {
                  k: 'assignments',
                  l: 'Subject, Section, and Schedule',
                  sections: secs,
                  allAssignments: allAssignments,
                  teacherId: selectedTeacher.id,
                  value: initialAssignments
                }
              ],
              function (formData) {
                var teacherId = formData.teacher_id;
                if (!teacherId) return 'Please select a teacher.';
                var teacherObj = teachers.filter(function (t) { return String(t.id) === String(teacherId); })[0];
                var teacherName = teacherObj ? teacherObj.full_name : 'Teacher';
                var assignments = formData.assignments || [];

                return apiPut('users.php?id=' + teacherId, {
                  full_name: teacherObj ? teacherObj.full_name : undefined,
                  email: teacherObj ? teacherObj.email : undefined,
                  assignments: assignments
                }).then(function () {
                  toast('Subject assignments saved successfully for ' + teacherName + '.');
                  renderNavigation();
                  if (V === 'tea') fetchTeachersTable();
                });
              }
            );
          });
        }).catch(function (err) {
          toast('Could not load assignment form: ' + err.message);
        });
      },

      et: function (userId) {
        apiJSON('users.php?id=' + userId).then(function (user) {
          var initialEmailPrefix = String(user.email || '').trim().replace(/@gmail\.com$/i, '').split('@')[0];
          openForm(
            'Edit Account: ' + user.full_name,
            [
              { k: 'full_name', l: 'Full Name', v: user.full_name, req: true, autocomplete: 'off' },
              { k: 'email', l: 'Email Address', t: 'text', v: initialEmailPrefix, suffix: '@gmail.com', req: true, autocomplete: 'off' },
              {
                k: 'password',
                l: 'Password',
                t: 'password',
                placeholder: 'Leave blank to keep current password',
                autocomplete: 'new-password',
                withToggle: true,
                withStrength: true,
                withRequirements: true
              },
              {
                k: 'confirm_password',
                l: 'Confirm Password',
                t: 'password',
                placeholder: 'Confirm new password',
                autocomplete: 'new-password',
                withToggle: true,
                matchWith: 'password'
              }
            ],
            function (formData) {
              if (!formData.full_name || !formData.full_name.trim()) return 'Full Name is required.';

              var rawPrefix = String(formData.email || '').trim().replace(/@gmail\.com$/i, '').replace(/@/g, '');
              var emailCheck = validateEmailFormat(rawPrefix ? (rawPrefix + '@gmail.com') : '');
              if (!emailCheck.valid) return emailCheck.error;

              var payload = {
                full_name: formData.full_name.trim(),
                email: emailCheck.email
              };

              var pwd = formData.password;
              var confirmPwd = formData.confirm_password;
              if (pwd && pwd.length > 0) {
                var pwdCheck = (window.validateTeacherPassword || validateTeacherPassword)(pwd, confirmPwd);
                if (!pwdCheck.valid) return pwdCheck.error;
                payload.password = pwd;
              }

              return apiPut('users.php?id=' + userId, payload).then(function () {
                toast('Teacher account updated successfully.');
                renderNavigation();
                if (V === 'tea') fetchTeachersTable();
              });
            }
          );
        });
      },

      esch_tea: function (userId) {
        Promise.all([
          apiJSON('users.php?id=' + userId),
          loadSections()
        ]).then(function (results) {
          var user = results[0];
          var secs = results[1] || [];
          var assignments = user.assignments || [];

          if (!assignments.length) {
            toast('This teacher has no assigned subjects yet. Please assign a subject first using "Assign Subject".');
            return;
          }

          function saveSchedule(targetAssignmentId, formData) {
            if (!formData.day) return 'Select at least one scheduled day (Monday to Sunday).';
            if (formData.start_time) formData.start_time = timeTo24(formData.start_time);
            if (formData.late_after) formData.late_after = timeTo24(formData.late_after);
            if (formData.end_time) formData.end_time = timeTo24(formData.end_time);
            if (!formData.start_time || !formData.late_after || !formData.end_time) {
              return 'Enter start time, late cutoff time, and class end time.';
            }
            if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(formData.start_time) ||
              !/^([01]\d|2[0-3]):[0-5]\d$/.test(formData.late_after) ||
              !/^([01]\d|2[0-3]):[0-5]\d$/.test(formData.end_time)) {
              return 'Enter valid start, late cutoff, and end times.';
            }
            if (formData.late_after < formData.start_time) {
              return 'Late cutoff time must be at or after the class start time.';
            }
            if (formData.end_time <= formData.late_after) {
              return 'Class end time must be after the late cutoff time.';
            }

            var targetAssignment = assignments.filter(function (it) {
              return String(it.id || (it.section_id + '_' + it.subject_name)) === String(targetAssignmentId);
            })[0] || assignments[0];

            var conflict = checkScheduleConflict(targetAssignment.section_id, targetAssignment.subject_name, formData.start_time, formData.end_time, formData.day);
            if (conflict) {
              return formatConflictMessage(conflict, formData.start_time, formData.end_time, targetAssignment.section_name);
            }

            var updatedAssignments = assignments.map(function (it) {
              if (String(it.id || (it.section_id + '_' + it.subject_name)) === String(targetAssignmentId)) {
                return Object.assign({}, it, {
                  day: formData.day,
                  start_time: formData.start_time,
                  late_after: formData.late_after,
                  end_time: formData.end_time
                });
              }
              return it;
            });

            return apiPut('users.php?id=' + userId, {
              assignments: updatedAssignments
            }).then(function () {
              toast('Schedule updated successfully for ' + user.full_name + '.');
              renderNavigation();
              if (V === 'tea') fetchTeachersTable();
            });
          }

          if (assignments.length === 1) {
            var a = assignments[0];
            var title = 'Edit Schedule: ' + user.full_name + ' — ' + (a.section_name || 'Class') + (a.subject_name ? ' (' + a.subject_name + ')' : '');
            var defaultDays = a.day || 'Monday - Friday';
            var defaultStart = a.start_time ? String(a.start_time).slice(0, 5) : '';
            var defaultLate = a.late_after ? String(a.late_after).slice(0, 5) : '';
            var defaultEnd = a.end_time ? String(a.end_time).slice(0, 5) : '';

            openForm(
              title,
              [
                { k: 'day', l: 'Scheduled Day(s) (Monday – Sunday)', v: defaultDays },
                { k: 'start_time', l: 'Class Start Time', t: 'time', v: defaultStart, req: true },
                { k: 'late_after', l: 'Late Cutoff / Late Time', t: 'time', v: defaultLate, req: true },
                { k: 'end_time', l: 'Class End Time', t: 'time', v: defaultEnd, req: true }
              ],
              function (formData) {
                return saveSchedule(a.id || (a.section_id + '_' + a.subject_name), formData);
              }
            );
            return;
          }

          var classOptions = assignments.map(function (item) {
            return {
              id: item.id || (item.section_id + '_' + item.subject_name),
              name: (item.section_name || 'Section') + ' — ' + (item.subject_name || 'Subject')
            };
          });

          var cur = assignments[0];
          openForm(
            'Edit Schedule: ' + user.full_name,
            [
              { k: 'assignment_id', l: 'Select Assigned Class / Subject', o: classOptions, v: classOptions[0].id, req: true },
              { k: 'day', l: 'Scheduled Day(s) (Monday – Sunday)', v: cur.day || 'Monday - Friday' },
              { k: 'start_time', l: 'Class Start Time', t: 'time', v: cur.start_time ? String(cur.start_time).slice(0, 5) : '', req: true },
              { k: 'late_after', l: 'Late Cutoff / Late Time', t: 'time', v: cur.late_after ? String(cur.late_after).slice(0, 5) : '', req: true },
              { k: 'end_time', l: 'Class End Time', t: 'time', v: cur.end_time ? String(cur.end_time).slice(0, 5) : '', req: true }
            ],
            function (formData) {
              return saveSchedule(formData.assignment_id, formData);
            }
          );

          var selEl = $('#f_assignment_id', DF);
          if (selEl) {
            selEl.addEventListener('change', function () {
              var selectedId = this.value;
              var chosen = assignments.filter(function (it) {
                return String(it.id || (it.section_id + '_' + it.subject_name)) === String(selectedId);
              })[0];
              if (!chosen) return;
              var dayInput = $('#f_day_hidden', DF);
              var startInput = $('#f_start_time', DF);
              var lateInput = $('#f_late_after', DF);
              var endInput = $('#f_end_time', DF);
              if (startInput) startInput.value = chosen.start_time ? String(chosen.start_time).slice(0, 5) : '';
              if (lateInput) lateInput.value = chosen.late_after ? String(chosen.late_after).slice(0, 5) : '';
              if (endInput) endInput.value = chosen.end_time ? String(chosen.end_time).slice(0, 5) : '';
              DF.querySelectorAll('input[name="schedule_days"]').forEach(function (cb) {
                cb.checked = (chosen.day || 'Monday - Friday').indexOf(cb.value) >= 0;
              });
              if (dayInput) dayInput.value = chosen.day || 'Monday - Friday';
              updateDayDropdownUI(DF);
            });
          }
        }).catch(function (err) {
          toast('Could not load teacher schedule: ' + err.message);
        });
      },

      dt: function (userId) {
        apiJSON('users.php?id=' + userId).then(function (user) {
          if (!user) return toast('Teacher account not found.');

          $('#dt').textContent = 'Move Teacher to Archive?';
          dialogCallback = function () {
            return apiDelete('users.php?id=' + userId).then(function () {
              toast('Teacher account moved to Archive.');
              if (V === 'tea') fetchTeachersTable();
              renderNavigation();
            }).catch(function (err) {
              toast('Failed to archive teacher account: ' + (err.message || 'The account could not be archived.'));
              throw err;
            });
          };

          DF.innerHTML =
            '<p id="fe" class="error" role="alert"></p>' +
            '<p style="font-size:.95rem;line-height:1.55;color:var(--ink);margin:0 0 1.25rem">' +
            'Are you sure you want to move this record to Archive?' +
            '</p>' +
            '<div style="padding:.75rem 1rem;background:var(--err-bg,#fceae8);border:1px solid #f5c2c7;border-radius:var(--r,8px);margin-bottom:1.25rem;color:var(--bad,#b3261e);font-size:.875rem">' +
            '<strong>Teacher:</strong> ' + e(user.full_name) + ' (' + e(user.email) + ')' +
            '</div>' +
            '<div class="dact">' +
            '<button type="button" class="sb" data-x style="padding:.5rem 1rem">Cancel</button>' +
            '<button class="btn" type="submit" style="background:var(--bad,#b3261e);border-color:var(--bad,#b3261e);color:#fff">Move to Archive</button>' +
            '</div>';

          DG.showModal();
        }).catch(function (err) {
          toast('Could not load teacher details: ' + err.message);
        });
      },

      asec: function () {
        openForm(
          'Add Section or Subject',
          [
            { k: 'name', l: 'Section Name', req: true, maxLength: 100 },
            { k: 'section_subject', l: 'Grade Level and Subject' },
            { k: 'school_year', l: 'School Year', v: getCurrentSchoolYear(), readonly: true, maxLength: 20 }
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
            return apiPost('sections.php', {
              name: formData.name,
              subject_name: formData.subject_name,
              grade_level: formData.grade_level,
              school_year: formData.school_year
            }).then(function (result) {
              rememberGradeSubject(formData.grade_level, formData.subject_name);
              var isNew = result && result.section_created !== false;
              toast(isNew
                ? 'Section ' + formData.name + ' added successfully.'
                : 'Subject ' + formData.subject_name + ' added to section ' + formData.name + '.');
              return Promise.all([loadSections(), loadGradeSubjects()]).then(function () {
                renderNavigation();
                if (V === 'cls') renderCls();
              });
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
            { k: 'school_year', l: 'School Year', v: s.school_year || getCurrentSchoolYear(), readonly: true, maxLength: 20 }
          ],
          function (formData) {
            if (!formData.name || formData.name.length > 100) return 'Section name must be between 1 and 100 characters.';
            if ((formData.school_year || '').length > 20) return 'School year must be 20 characters or fewer.';
            if (!formData.grade_level) return 'Select a grade level for this section.';
            if (!formData.subject_name) return 'Enter a subject name for this section.';
            var duplicateSection = findSectionByDetails(formData.name, formData.grade_level, formData.school_year);
            if (duplicateSection && String(duplicateSection.id) !== String(sectionId)) {
              return 'A section with this name already exists in the selected grade level and school year.';
            }
            return apiPut('sections.php?id=' + sectionId + (curSubject ? '&old_subject=' + encodeURIComponent(curSubject) : ''), {
              name: formData.name,
              subject_name: formData.subject_name,
              old_subject_name: curSubject,
              grade_level: formData.grade_level,
              school_year: formData.school_year
            }).then(function () {
              rememberGradeSubject(formData.grade_level, formData.subject_name);
              toast('Class updated.');
              return Promise.all([loadSections(), loadGradeSubjects()]).then(function () {
                renderNavigation();
                if (V === 'cls') renderCls();
              });
            });
          }
        );
      },

      dsec: function (sectionId, subject) {
        var s = SECTIONS.filter(function (x) { return String(x.id) === String(sectionId); })[0];
        if (!s) return;
        var subjects = getSectionSubjects(s);
        var targetSub = subject || (subjects.length === 1 ? subjects[0] : (s.subject_name || ''));

        $('#dt').textContent = 'Move Class to Archive?';
        dialogCallback = null;
        DF.onsubmit = function (ev) {
          ev.preventDefault();
          var feEl = $('#fe', DF);
          if (feEl) feEl.textContent = '';
          var url = 'sections.php?id=' + encodeURIComponent(sectionId) + (targetSub ? '&subject_name=' + encodeURIComponent(targetSub) : '');
          apiDelete(url).then(function () {
            DG.close();
            toast('Class or subject moved to Archive.');
            renderNavigation();
            if (V === 'cls') renderCls();
          }).catch(function (err) {
            var feEl = $('#fe', DF);
            if (feEl) {
              feEl.textContent = err.message || 'Failed to archive class or subject.';
              feEl.classList.add('show');
            }
          });
        };

        var infoLabel = '<strong>Section:</strong> ' + e(s.name) + (targetSub ? '<br><strong>Subject:</strong> ' + e(targetSub) : '');
        DF.innerHTML =
          '<p id="fe" class="error" role="alert"></p>' +
          '<p style="font-size:.95rem;line-height:1.55;color:var(--ink);margin:0 0 1.25rem">' +
          'Are you sure you want to move this record to Archive?' +
          '</p>' +
          '<div style="padding:.75rem 1rem;background:var(--err-bg,#fceae8);border:1px solid #f5c2c7;border-radius:var(--r,8px);margin-bottom:1.25rem;color:var(--bad,#b3261e);font-size:.875rem">' +
          infoLabel +
          '</div>' +
          '<div class="dact">' +
          '<button type="button" class="sb" data-x style="padding:.5rem 1rem">Cancel</button>' +
          '<button class="btn" type="submit" style="background:var(--bad,#b3261e);border-color:var(--bad,#b3261e);color:#fff">Move to Archive</button>' +
          '</div>';

        DG.showModal();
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
        $('#dt').textContent = 'Move Device to Archive?';
        dialogCallback = function () {
          return apiDelete('devices.php?id=' + deviceId).then(function () {
            toast('Device moved to Archive.');
            renderNavigation();
          }).catch(function (err) {
            toast('Failed to archive device: ' + err.message);
            throw err;
          });
        };

        DF.innerHTML =
          '<p id="fe" class="error" role="alert"></p>' +
          '<p style="font-size:.95rem;line-height:1.55;color:var(--ink);margin:0 0 1.25rem">' +
          'Are you sure you want to move this record to Archive?' +
          '</p>' +
          '<div class="dact">' +
          '<button type="button" class="sb" data-x style="padding:.5rem 1rem">Cancel</button>' +
          '<button class="btn" type="submit" style="background:var(--bad,#b3261e);border-color:var(--bad,#b3261e);color:#fff">Move to Archive</button>' +
          '</div>';

        DG.showModal();
      },

      arc_restore: function (recordId, _subject, target) {
        var entity = target && target.dataset ? target.dataset.entity : '';
        var recordName = (target && target.dataset ? target.dataset.name : '') || ('Record #' + recordId);
        if (!entity || !recordId) return;

        $('#dt').textContent = 'Restore Record?';
        dialogCallback = function () {
          return apiPost('archive/' + encodeURIComponent(entity) + '/' + encodeURIComponent(recordId) + '/restore', {}).then(function () {
            toast('Record restored successfully.');
            if (entity === 'section' || entity === 'section_subject') {
              loadSections().catch(function () { });
            }
            if (V === 'arc') fetchArchiveTable();
          }).catch(function (err) {
            toast('Failed to restore record: ' + (err.message || 'Error occurred.'));
            throw err;
          });
        };

        DF.innerHTML =
          '<p id="fe" class="error" role="alert"></p>' +
          '<p style="font-size:.95rem;line-height:1.55;color:var(--ink);margin:0 0 1.25rem">' +
          'Are you sure you want to restore this record?' +
          '</p>' +
          '<div style="padding:.75rem 1rem;background:var(--gl,#eef5f1);border:1px solid rgba(10,92,54,0.25);border-radius:var(--r,8px);margin-bottom:1.25rem;color:var(--ok,#0a5c36);font-size:.875rem">' +
          '<strong>Record:</strong> ' + e(recordName) +
          '</div>' +
          '<div class="dact">' +
          '<button type="button" class="sb" data-x style="padding:.5rem 1rem">Cancel</button>' +
          '<button class="btn" type="submit" style="background:var(--ok,#0a5c36);border-color:var(--ok,#0a5c36);color:#fff">Restore</button>' +
          '</div>';

        DG.showModal();
      },

      arc_perm_del: function (recordId, _subject, target) {
        var entity = target && target.dataset ? target.dataset.entity : '';
        var recordName = (target && target.dataset ? target.dataset.name : '') || ('Record #' + recordId);
        if (!entity || !recordId) return;

        $('#dt').textContent = 'Permanently Delete Record?';
        dialogCallback = function () {
          return apiDelete('archive/' + encodeURIComponent(entity) + '/' + encodeURIComponent(recordId)).then(function () {
            toast('Record permanently deleted.');
            if (V === 'arc') fetchArchiveTable();
          }).catch(function (err) {
            toast('Failed to permanently delete record: ' + (err.message || 'Error occurred.'));
            throw err;
          });
        };

        DF.innerHTML =
          '<p id="fe" class="error" role="alert"></p>' +
          '<p style="font-size:.95rem;line-height:1.55;color:var(--ink);margin:0 0 1.25rem">' +
          'This action cannot be undone. Are you sure you want to permanently delete this record?' +
          '</p>' +
          '<div style="padding:.75rem 1rem;background:var(--err-bg,#fceae8);border:1px solid #f5c2c7;border-radius:var(--r,8px);margin-bottom:1.25rem;color:var(--bad,#b3261e);font-size:.875rem">' +
          '<strong>Record:</strong> ' + e(recordName) +
          '</div>' +
          '<div class="dact">' +
          '<button type="button" class="sb" data-x style="padding:.5rem 1rem">Cancel</button>' +
          '<button class="btn" type="submit" style="background:var(--bad,#b3261e);border-color:var(--bad,#b3261e);color:#fff">Permanent Delete</button>' +
          '</div>';

        DG.showModal();
      },

      asch: function () {
        openScheduleModal({ mode: 'header' });
      },

      esch: function (secId, subject) {
        openScheduleModal({
          mode: 'row',
          sectionId: secId,
          subjectName: subject || ''
        });
      },

      dsch: function (secId, subject) {
        var s = SECTIONS.filter(function (x) { return String(x.id) === String(secId); })[0];
        if (!s) return;
        var displaySubject = subject || s.subject_name || '';
        var label = s.name + (displaySubject ? ' — ' + displaySubject : '');

        dialogCallback = null;
        DF.onsubmit = function (ev) {
          ev.preventDefault();
          var feEl = $('#fe', DF);
          if (feEl) feEl.textContent = '';
          var url = 'schedule.php?section_id=' + encodeURIComponent(secId) + (displaySubject ? '&subject_name=' + encodeURIComponent(displaySubject) : '');
          apiDelete(url).then(function () {
            DG.close();
            try {
              var cache = JSON.parse(localStorage.getItem('att_subject_schedules') || '{}');
              if (displaySubject) {
                delete cache[String(secId) + '|' + displaySubject.toLowerCase()];
                localStorage.setItem('att_subject_schedules', JSON.stringify(cache));
              }
            } catch (err) { }
            if (s) {
              if (s.subject_schedules && displaySubject) {
                s.subject_schedules[displaySubject] = null;
              }
              if (!displaySubject || getSectionSubjects(s).length <= 1) {
                s.start_time = null;
                s.late_after = null;
                s.end_time = null;
              }
            }
            toast('Schedule successfully removed.');
            renderNavigation();
          }).catch(function (err) {
            var feEl = $('#fe', DF);
            if (feEl) feEl.textContent = err.message || 'Failed to remove schedule.';
          });
        };

        DF.innerHTML =
          '<p id="fe" class="error" role="alert"></p>' +
          '<p style="font-size:.95rem;line-height:1.55;color:var(--ink);margin:0 0 1.25rem">' +
          'Are you sure you want to remove this schedule? This action cannot be undone.' +
          '</p>' +
          '<div style="padding:.75rem 1rem;background:var(--err-bg,#fceae8);border:1px solid #f5c2c7;border-radius:var(--r,8px);margin-bottom:1.25rem;color:var(--bad,#b3261e);font-size:.875rem">' +
          '<strong>Schedule:</strong> ' + e(label) +
          '</div>' +
          '<div class="dact">' +
          '<button type="button" class="sb" data-x style="padding:.5rem 1rem">Cancel</button>' +
          '<button class="btn" type="submit" style="background:var(--bad,#b3261e);border-color:var(--bad,#b3261e);color:#fff">Yes, Remove</button>' +
          '</div>';

        DG.showModal();
      }
    };

    /* ---- Event Delegation ---- */
    function onFilterInput(ev) {
      var target = ev.target;
      if (target && target.dataset && target.dataset.f) {
        F[target.dataset.f] = target.value;
        if (V === 'log') {
          LOG_PAGE = 1;
        } else if (V === 'stu') {
          STU_PAGE = 1;
        } else if (V === 'att') {
          ATT_PAGE = 1;
        } else if (V === 'rep') {
          REP_PAGE = 1;
        } else if (V === 'arc') {
          ARC_PAGE = 1;
        }
        if (V === 'att') fetchAttendanceTable();
        else if (V === 'stu') fetchStudentsTable();
        else if (V === 'tea') fetchTeachersTable();
        else if (V === 'log') fetchLogsTable();
        else if (V === 'rep') fetchReportData();
        else if (V === 'arc') fetchArchiveTable();
      }
    }

    document.addEventListener('input', onFilterInput);
    document.addEventListener('change', onFilterInput);

    document.addEventListener('click', function (ev) {
      var target = ev.target.closest('[data-v],[data-a],[data-x],[data-top-go],[data-log-page],[data-stu-page],[data-att-page],[data-cls-page],[data-sch-page],[data-rep-page],[data-arc-page]');
      if (!target) return;

      if (target.dataset.arcPage) {
        var arcAction = target.dataset.arcPage;
        var arcTotalPages = target.dataset.totalPages ? parseInt(target.dataset.totalPages, 10) : 1;
        if (target.disabled || target.hasAttribute('disabled')) return;
        if (arcAction === 'prev') {
          if (ARC_PAGE > 1) {
            ARC_PAGE--;
            renderArchiveTable(LAST_ARC_ROWS);
          }
        } else if (arcAction === 'next') {
          if (ARC_PAGE < arcTotalPages) {
            ARC_PAGE++;
            renderArchiveTable(LAST_ARC_ROWS);
          }
        } else {
          var arcp = parseInt(arcAction, 10);
          if (arcp && arcp !== ARC_PAGE) {
            ARC_PAGE = arcp;
            renderArchiveTable(LAST_ARC_ROWS);
          }
        }
        var arcCard = $('#tb');
        if (arcCard) arcCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        return;
      }

      if (target.dataset.clsPage) {
        var clsAction = target.dataset.clsPage;
        var clsTotalPages = target.dataset.totalPages ? parseInt(target.dataset.totalPages, 10) : 1;
        if (target.disabled || target.hasAttribute('disabled')) return;
        if (clsAction === 'prev') {
          if (CLS_PAGE > 1) {
            CLS_PAGE--;
            renderClsCard();
            var clsCard = $('#cls-card');
            if (clsCard) clsCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
          }
        } else if (clsAction === 'next') {
          if (CLS_PAGE < clsTotalPages) {
            CLS_PAGE++;
            renderClsCard();
            var clsCard = $('#cls-card');
            if (clsCard) clsCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
          }
        } else {
          var cp = parseInt(clsAction, 10);
          if (cp && cp !== CLS_PAGE) {
            CLS_PAGE = cp;
            renderClsCard();
            var clsCard = $('#cls-card');
            if (clsCard) clsCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
          }
        }
        return;
      }

      if (target.dataset.schPage) {
        var schAction = target.dataset.schPage;
        var schTotalPages = target.dataset.totalPages ? parseInt(target.dataset.totalPages, 10) : 1;
        if (target.disabled || target.hasAttribute('disabled')) return;
        if (schAction === 'prev') {
          if (SCH_PAGE > 1) {
            SCH_PAGE--;
            renderSchCard();
            var schCard = $('#sch-card');
            if (schCard) schCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
          }
        } else if (schAction === 'next') {
          if (SCH_PAGE < schTotalPages) {
            SCH_PAGE++;
            renderSchCard();
            var schCard = $('#sch-card');
            if (schCard) schCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
          }
        } else {
          var sp = parseInt(schAction, 10);
          if (sp && sp !== SCH_PAGE) {
            SCH_PAGE = sp;
            renderSchCard();
            var schCard = $('#sch-card');
            if (schCard) schCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
          }
        }
        return;
      }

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

      if (target.dataset.stuPage) {
        var stuAction = target.dataset.stuPage;
        var totalPages = target.dataset.totalPages ? parseInt(target.dataset.totalPages, 10) : 1;
        if (target.disabled || target.hasAttribute('disabled')) return;
        if (stuAction === 'prev') {
          if (STU_PAGE > 1) {
            STU_PAGE--;
            fetchStudentsTable();
            var tbCard = $('#tb');
            if (tbCard) tbCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
          }
        } else if (stuAction === 'next') {
          if (STU_PAGE < totalPages) {
            STU_PAGE++;
            fetchStudentsTable();
            var tbCard = $('#tb');
            if (tbCard) tbCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
          }
        } else {
          var p = parseInt(stuAction, 10);
          if (p && p !== STU_PAGE) {
            STU_PAGE = p;
            fetchStudentsTable();
            var tbCard = $('#tb');
            if (tbCard) tbCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
          }
        }
        return;
      }

      if (target.dataset.logPage) {
        var action = target.dataset.logPage;
        var totalPages = target.dataset.totalPages ? parseInt(target.dataset.totalPages, 10) : 1;
        if (target.disabled || target.hasAttribute('disabled')) return;
        if (action === 'prev') {
          if (LOG_PAGE > 1) {
            LOG_PAGE--;
            fetchLogsTable();
            var tbCard = $('#tb');
            if (tbCard) tbCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
          }
        } else if (action === 'next') {
          if (LOG_PAGE < totalPages) {
            LOG_PAGE++;
            fetchLogsTable();
            var tbCard = $('#tb');
            if (tbCard) tbCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
          }
        } else {
          var p = parseInt(action, 10);
          if (p && p !== LOG_PAGE) {
            LOG_PAGE = p;
            fetchLogsTable();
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
    localStorage.removeItem('att_user');
    sessionStorage.removeItem('att_user');
    window.location.href = 'login.html';
  });

})();
