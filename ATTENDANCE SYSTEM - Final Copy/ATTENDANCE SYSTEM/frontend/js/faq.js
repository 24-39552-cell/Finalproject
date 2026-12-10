(function () {
  'use strict';

  var FAQ_CATEGORIES = [
    {
      id: 'general',
      name: 'General Information',
      items: [
        {
          num: 1,
          q: 'What is the Attendance Monitoring System?',
          a: 'It is an automated attendance system that uses facial recognition and fingerprint verification to record student attendance and provides a web-based platform for monitoring and reporting.'
        },
        {
          num: 2,
          q: 'Who can access the system?',
          a: 'Only authorized Administrators and Teachers can access the web portal, with permissions based on their assigned roles.'
        },
        {
          num: 3,
          q: 'What can Teachers do in the system?',
          a: 'Teachers can manage their assigned students, register biometrics, monitor attendance, view class schedules, and generate attendance reports.'
        },
        {
          num: 4,
          q: 'What can Administrators do in the system?',
          a: 'Administrators can manage student and teacher accounts, classes, schedules, attendance records, reports, and system settings.'
        }
      ]
    },
    {
      id: 'attendance',
      name: 'Student Attendance',
      items: [
        {
          num: 5,
          q: 'How do students record their attendance?',
          a: 'Students scan their face using the facial recognition device. If facial recognition fails, they can use fingerprint verification as an alternative.'
        },
        {
          num: 6,
          q: 'How does the system determine if a student is Present or Late?',
          a: 'The system determines the attendance status based on the configured class schedule and late cutoff time.'
        },
        {
          num: 7,
          q: 'Can a student record attendance more than once?',
          a: 'No. The system prevents duplicate attendance entries within the same attendance period.'
        },
        {
          num: 8,
          q: 'What happens if a student is deactivated?',
          a: 'A deactivated student cannot record attendance until their account is reactivated by an authorized user.'
        }
      ]
    },
    {
      id: 'biometrics',
      name: 'Biometric Registration',
      items: [
        {
          num: 9,
          q: 'How do students register their biometrics?',
          a: 'Students must undergo biometric enrollment with the assistance of an authorized Teacher. The Teacher will register the student\'s facial information using the facial recognition camera and fingerprint using the fingerprint sensor. Once registration is successful, the student\'s biometric status will be updated in the system.'
        },
        {
          num: 10,
          q: 'What is the process for registering student biometrics?',
          a: 'The registration process generally follows these steps:',
          steps: [
            'The Teacher selects the student from the student list.',
            'The authorized personnel opens the biometric registration module.',
            'The student\'s identity is verified using their Student ID and profile information.',
            'The student positions their face in front of the camera for facial registration.',
            'The student places their finger on the fingerprint sensor for fingerprint enrollment.',
            'The system verifies and saves the biometric registration.',
            'The Teacher confirms that the registration was successful.',
            'The student\'s biometric status is updated accordingly.'
          ]
        },
        {
          num: 11,
          q: 'Do students need to register both their face and fingerprint?',
          a: 'Yes. Facial recognition serves as the primary identification method, while fingerprint verification serves as the alternative identification method when facial recognition is unsuccessful.'
        },
        {
          num: 12,
          q: 'Can students register their biometrics by themselves?',
          a: 'Biometric registration is performed through the designated enrollment process with assistance from an authorized Teacher to ensure correct student identification and registration.'
        },
        {
          num: 13,
          q: 'What happens if biometric registration fails?',
          a: 'The authorized Teacher may retry the registration process. If the issue persists, the student may need to reposition their face or finger, check the device, or request technical assistance.'
        },
        {
          num: 14,
          q: 'Can students update their registered biometrics?',
          a: 'Yes. Authorized Teachers can update a student\'s facial or fingerprint registration when necessary. Administrators can view registration status but cannot enroll or update biometrics.'
        },
        {
          num: 15,
          q: 'How can students know if their biometrics are registered?',
          a: 'The Teacher or Administrator can check the student\'s biometric registration status in the student management or biometric registration module.'
        }
      ]
    },
    {
      id: 'reports',
      name: 'Reports and Records',
      items: [
        {
          num: 16,
          q: 'Can I view attendance reports?',
          a: 'Yes. Authorized users can view attendance reports based on their assigned permissions and available reporting filters.'
        },
        {
          num: 17,
          q: 'Can attendance records be corrected?',
          a: 'Authorized Teachers or Administrators may correct attendance records when necessary, subject to their permissions.'
        }
      ]
    },
    {
      id: 'troubleshooting',
      name: 'Account and Troubleshooting',
      items: [
        {
          num: 18,
          q: 'What should I do if I forget my password?',
          a: 'Use the Forgot Password feature to reset your password through your registered email, if available.'
        },
        {
          num: 19,
          q: 'What happens if the attendance device is offline?',
          a: 'Attendance recording may be temporarily unavailable. Contact the Administrator or assigned technical personnel for assistance.'
        },
        {
          num: 20,
          q: 'What should I do if my face or fingerprint is not recognized?',
          a: 'Try again by properly positioning your face in front of the camera or placing your finger correctly on the fingerprint sensor. If the problem persists, contact your assigned Teacher.'
        },
        {
          num: 21,
          q: 'Who should I contact if I encounter a problem?',
          a: 'Contact your assigned Teacher or System Administrator for assistance with account, attendance, biometric, or technical issues.'
        }
      ]
    },
    {
      id: 'privacy',
      name: 'Privacy and Security',
      items: [
        {
          num: 22,
          q: 'Is student biometric information protected?',
          a: 'Yes. Access to student biometric information is restricted to authorized personnel. The system displays biometric registration status rather than exposing sensitive biometric data.'
        },
        {
          num: 23,
          q: 'Why does the system use facial recognition and fingerprint verification?',
          a: 'These technologies help verify student identity and reduce unauthorized or proxy attendance recording.'
        },
        {
          num: 24,
          q: 'What happens to a student\'s attendance history when their account is deactivated?',
          a: 'Previous attendance records are retained. Deactivation only prevents the student from recording new attendance until their account is reactivated.'
        }
      ]
    }
  ];

  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  var activeCategory = 'all';
  var searchQuery = '';
  var allExpanded = false;

  function renderFaqList() {
    var listEl = document.getElementById('faq-content-list');
    if (!listEl) return;

    var filteredCategories = FAQ_CATEGORIES.filter(function (cat) {
      return activeCategory === 'all' || cat.id === activeCategory;
    });

    var totalMatches = 0;
    var html = '';

    filteredCategories.forEach(function (cat) {
      var matchingItems = cat.items.filter(function (item) {
        if (!searchQuery) return true;
        var qMatch = item.q.toLowerCase().indexOf(searchQuery) !== -1;
        var aMatch = item.a.toLowerCase().indexOf(searchQuery) !== -1;
        var stepsMatch = false;
        if (item.steps && Array.isArray(item.steps)) {
          stepsMatch = item.steps.some(function (st) {
            return st.toLowerCase().indexOf(searchQuery) !== -1;
          });
        }
        return qMatch || aMatch || stepsMatch;
      });

      if (matchingItems.length > 0) {
        totalMatches += matchingItems.length;
        html += '<div class="faq-group">';
        html += '  <h3 class="faq-group-title">' + escapeHtml(cat.name) + '</h3>';
        html += '  <div class="faq-items">';

        matchingItems.forEach(function (item) {
          var isOpen = searchQuery ? ' open' : (allExpanded ? ' open' : '');
          html += '    <details class="faq-item"' + isOpen + ' data-faq-num="' + item.num + '">';
          html += '      <summary class="faq-summary">';
          html += '        <span class="faq-num">' + (item.num < 10 ? '0' : '') + item.num + '</span>';
          html += '        <span class="faq-q-text">' + escapeHtml(item.q.replace(/^\d+\.\s*/, '')) + '</span>';
          html += '        <svg class="faq-chevron" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"/></svg>';
          html += '      </summary>';
          html += '      <div class="faq-body">';
          html += '        <p>' + escapeHtml(item.a) + '</p>';
          if (item.steps && Array.isArray(item.steps)) {
            html += '        <ol class="faq-steps">';
            item.steps.forEach(function (st) {
              html += '          <li>' + escapeHtml(st) + '</li>';
            });
            html += '        </ol>';
          }
          html += '      </div>';
          html += '    </details>';
        });

        html += '  </div>';
        html += '</div>';
      }
    });

    if (totalMatches === 0) {
      html = '<div class="faq-empty">' +
        '  <svg viewBox="0 0 24 24" width="48" height="48" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/><path d="M9.5 9.5a3 3 0 0 1 3 3"/></svg>' +
        '  <h4>No matching questions found</h4>' +
        '  <p>Try searching with different keywords or switch categories.</p>' +
        '</div>';
    }

    listEl.innerHTML = html;

    var countBadge = document.getElementById('faq-results-count');
    if (countBadge) {
      countBadge.textContent = totalMatches + ' question' + (totalMatches === 1 ? '' : 's');
    }
  }

  function initFaqDialog() {
    if (document.getElementById('faq-dlg')) return;

    var dlg = document.createElement('dialog');
    dlg.id = 'faq-dlg';
    dlg.className = 'faq-dialog';
    dlg.setAttribute('aria-labelledby', 'faq-dialog-title');

    dlg.innerHTML =
      '<div class="faq-dh">' +
      '  <div class="faq-title-wrap">' +
      '    <div class="faq-title-icon">' +
      '      <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '        <circle cx="12" cy="12" r="10"/>' +
      '        <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/>' +
      '        <line x1="12" y1="17" x2="12.01" y2="17"/>' +
      '      </svg>' +
      '    </div>' +
      '    <div>' +
      '      <h2 id="faq-dialog-title">Frequently Asked Questions</h2>' +
      '      <p class="faq-subtitle">Bulacnin Integrated National High School · Attendance System Help</p>' +
      '    </div>' +
      '  </div>' +
      '  <button type="button" class="faq-close-btn" data-faq-close aria-label="Close FAQ dialog">&times;</button>' +
      '</div>' +
      '<div class="faq-toolbar">' +
      '  <div class="faq-search-box">' +
      '    <svg class="faq-search-icon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>' +
      '    <input type="search" id="faq-search-input" placeholder="Search questions or keywords..." aria-label="Search questions">' +
      '    <button type="button" id="faq-search-clear" class="faq-search-clear" style="display:none;" aria-label="Clear search">&times;</button>' +
      '  </div>' +
      '  <div class="faq-actions">' +
      '    <span id="faq-results-count" class="faq-count-pill">24 questions</span>' +
      '    <button type="button" id="faq-expand-toggle" class="faq-toggle-btn">Expand All</button>' +
      '  </div>' +
      '</div>' +
      '<div class="faq-category-nav">' +
      '  <button type="button" class="faq-category-menu-toggle" aria-label="Show FAQ categories" aria-expanded="false" aria-controls="faq-category-list">' +
      '    <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>' +
      '  </button>' +
      '<div class="faq-categories-bar" id="faq-category-list" role="tablist" aria-label="FAQ Categories">' +
      '  <button type="button" class="faq-cat-btn is-active" data-cat="all">All (24)</button>' +
      '  <button type="button" class="faq-cat-btn" data-cat="general">General (4)</button>' +
      '  <button type="button" class="faq-cat-btn" data-cat="attendance">Attendance (4)</button>' +
      '  <button type="button" class="faq-cat-btn" data-cat="biometrics">Biometrics (7)</button>' +
      '  <button type="button" class="faq-cat-btn" data-cat="reports">Reports (2)</button>' +
      '  <button type="button" class="faq-cat-btn" data-cat="troubleshooting">Troubleshooting (4)</button>' +
      '  <button type="button" class="faq-cat-btn" data-cat="privacy">Privacy & Security (3)</button>' +
      '</div>' +
      '</div>' +
      '<div class="faq-db" id="faq-content-list"></div>';

    document.body.appendChild(dlg);

    // Initial render
    renderFaqList();

    // Event: Search Input
    var searchInput = dlg.querySelector('#faq-search-input');
    var clearBtn = dlg.querySelector('#faq-search-clear');
    if (searchInput) {
      searchInput.addEventListener('input', function () {
        searchQuery = this.value.trim().toLowerCase();
        if (clearBtn) clearBtn.style.display = searchQuery ? 'block' : 'none';
        renderFaqList();
      });
    }

    if (clearBtn) {
      clearBtn.addEventListener('click', function () {
        if (searchInput) {
          searchInput.value = '';
          searchQuery = '';
          this.style.display = 'none';
          searchInput.focus();
          renderFaqList();
        }
      });
    }

    // Event: Category Tabs
    dlg.addEventListener('click', function (ev) {
      var menuToggle = ev.target.closest('.faq-category-menu-toggle');
      if (menuToggle) {
        var menuNav = menuToggle.closest('.faq-category-nav');
        var isExpanded = menuToggle.getAttribute('aria-expanded') === 'true';
        menuToggle.setAttribute('aria-expanded', String(!isExpanded));
        menuToggle.setAttribute('aria-label', isExpanded ? 'Show FAQ categories' : 'Hide FAQ categories');
        if (menuNav) menuNav.classList.toggle('is-open', !isExpanded);
        return;
      }

      var catBtn = ev.target.closest('.faq-cat-btn');
      if (catBtn) {
        var cat = catBtn.dataset.cat;
        if (cat) {
          activeCategory = cat;
          dlg.querySelectorAll('.faq-cat-btn').forEach(function (btn) {
            btn.classList.toggle('is-active', btn === catBtn);
          });
          var categoryNav = catBtn.closest('.faq-category-nav');
          var categoryMenuToggle = categoryNav && categoryNav.querySelector('.faq-category-menu-toggle');
          if (categoryNav && categoryNav.classList.contains('is-open') && categoryMenuToggle) {
            categoryNav.classList.remove('is-open');
            categoryMenuToggle.setAttribute('aria-expanded', 'false');
            categoryMenuToggle.setAttribute('aria-label', 'Show FAQ categories');
          }
          renderFaqList();
        }
        return;
      }

      // Event: Expand / Collapse All
      var toggleBtn = ev.target.closest('#faq-expand-toggle');
      if (toggleBtn) {
        allExpanded = !allExpanded;
        toggleBtn.textContent = allExpanded ? 'Collapse All' : 'Expand All';
        dlg.querySelectorAll('.faq-item').forEach(function (det) {
          det.open = allExpanded;
        });
        return;
      }

      // Event: Close Button
      var closeBtn = ev.target.closest('[data-faq-close]');
      if (closeBtn) {
        dlg.close();
        return;
      }
    });

    // Event: Click Backdrop to close
    dlg.addEventListener('click', function (e) {
      var rect = dlg.getBoundingClientRect();
      var isInDialog = (rect.top <= e.clientY && e.clientY <= rect.top + rect.height &&
        rect.left <= e.clientX && e.clientX <= rect.left + rect.width);
      if (!isInDialog) dlg.close();
    });
  }

  function openFaqDialog() {
    initFaqDialog();
    var dlg = document.getElementById('faq-dlg');
    if (dlg) {
      if (typeof dlg.showModal === 'function') {
        dlg.showModal();
      } else {
        dlg.setAttribute('open', '');
      }
    }
  }

  // Delegated click on any #faq-btn or [data-open-faq]
  document.addEventListener('click', function (ev) {
    var trigger = ev.target.closest('#faq-btn, [data-open-faq]');
    if (trigger) {
      ev.preventDefault();
      openFaqDialog();
    }
  });

  // Export to window
  window.openFaqDialog = openFaqDialog;
})();
