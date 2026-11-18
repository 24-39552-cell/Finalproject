/**
 * reset-password.js — Handles secure password resets using Supabase Auth.
 */
(function () {
  'use strict';

  var config = window.SUPABASE_CONFIG || {
    url: 'https://gkrpmhltitswdwcpjyem.supabase.co',
    key: 'sb_publishable_-iNrmwr-Ze4ey9qqsS11AQ_dh0QJDOk'
  };

  // Views
  var loadingView = document.getElementById('loadingView');
  var formView = document.getElementById('formView');
  var invalidView = document.getElementById('invalidView');
  var successView = document.getElementById('successView');
  var invalidReason = document.getElementById('invalidReason');

  // Form Elements
  var form = document.getElementById('resetForm');
  var newPass = document.getElementById('newPass');
  var confirmPass = document.getElementById('confirmPass');
  var toggleNew = document.getElementById('toggleNew');
  var toggleConfirm = document.getElementById('toggleConfirm');
  var errorEl = document.getElementById('error');
  var errorText = document.getElementById('errorText');
  var submitBtn = document.getElementById('submitBtn');
  var btnLabel = document.getElementById('btnLabel');
  var accountBadgeText = document.getElementById('accountBadgeText');

  // In-memory recovery session state
  var recoveryAccessToken = null;
  var userEmail = null;
  var userProfile = null;

  function switchView(view) {
    [loadingView, formView, invalidView, successView].forEach(function (v) {
      if (v) v.classList.remove('active');
    });
    if (view) view.classList.add('active');
  }

  function showError(msg) {
    if (!errorEl || !errorText) return;
    errorText.textContent = msg;
    errorEl.classList.add('show');
  }

  function clearError() {
    if (!errorEl) return;
    errorEl.classList.remove('show');
  }

  function showInvalidState(reason) {
    if (invalidReason && reason) {
      invalidReason.textContent = reason;
    }
    switchView(invalidView);
  }

  function setupPasswordToggle(btn, input) {
    if (!btn || !input) return;
    btn.addEventListener('click', function () {
      var isPassword = input.type === 'password';
      input.type = isPassword ? 'text' : 'password';
      btn.setAttribute('aria-pressed', String(isPassword));
      btn.setAttribute('aria-label', isPassword ? 'Hide password' : 'Show password');
    });
  }

  setupPasswordToggle(toggleNew, newPass);
  setupPasswordToggle(toggleConfirm, confirmPass);

  function parseHashParams() {
    var hash = window.location.hash || '';
    var params = {};
    if (hash.length > 1) {
      hash.substring(1).split('&').forEach(function (part) {
        var kv = part.split('=');
        if (kv[0]) {
          params[decodeURIComponent(kv[0])] = decodeURIComponent(kv[1] || '');
        }
      });
    }
    return params;
  }

  function parseQueryParams() {
    var search = window.location.search || '';
    var params = {};
    if (search.length > 1) {
      search.substring(1).split('&').forEach(function (part) {
        var kv = part.split('=');
        if (kv[0]) {
          params[decodeURIComponent(kv[0])] = decodeURIComponent(kv[1] || '');
        }
      });
    }
    return params;
  }

  function verifyRecoveryToken(token) {
    return fetch(config.url + '/auth/v1/user', {
      headers: {
        'apikey': config.key,
        'Authorization': 'Bearer ' + token
      }
    }).then(function (res) {
      if (!res.ok) {
        throw new Error('Recovery session has expired or is invalid.');
      }
      return res.json();
    });
  }

  function fetchUserProfile(email) {
    if (!window.supabaseFetch) {
      return fetch(config.url + '/rest/v1/users?email=ilike.' + encodeURIComponent(email) + '&select=*', {
        headers: {
          'apikey': config.key,
          'Authorization': 'Bearer ' + config.key
        }
      }).then(function (res) { return res.json(); });
    }
    return window.supabaseFetch('users?email=ilike.' + encodeURIComponent(email) + '&select=*');
  }

  function exchangeCodeForSession(code) {
    return fetch(config.url + '/auth/v1/token?grant_type=pkce', {
      method: 'POST',
      headers: {
        'apikey': config.key,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ auth_code: code })
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (!res.ok || !data.access_token) {
          throw new Error(data.error_description || data.msg || data.message || 'Authorization code has expired.');
        }
        return data;
      });
    });
  }

  function initialize() {
    var hashParams = parseHashParams();
    var queryParams = parseQueryParams();

    // Check for errors passed in redirect
    var error = hashParams.error || queryParams.error;
    var errorDescription = hashParams.error_description || queryParams.error_description;
    var errorCode = hashParams.error_code || queryParams.error_code;

    if (error || errorCode) {
      var message = errorDescription || 'This password reset link is invalid or has expired.';
      if (/otp_expired/i.test(errorCode || '') || /expired/i.test(message)) {
        message = 'This password reset link has expired. Password reset links expire after a short time or can only be used once.';
      }
      showInvalidState(message);
      return;
    }

    var token = hashParams.access_token || null;
    var code = queryParams.code || null;

    if (token) {
      handleTokenSession(token);
    } else if (code) {
      exchangeCodeForSession(code).then(function (session) {
        handleTokenSession(session.access_token);
      }).catch(function (err) {
        showInvalidState(err.message || 'The password reset link is invalid or has expired.');
      });
    } else {
      showInvalidState('No password reset token was found in the link. Please request a new link from the login page.');
    }
  }

  function handleTokenSession(token) {
    recoveryAccessToken = token;

    // Remove token from browser history and URL for security
    try {
      if (window.history && window.history.replaceState) {
        window.history.replaceState(null, document.title, window.location.pathname + window.location.search);
      }
    } catch (e) {}

    verifyRecoveryToken(token).then(function (authUser) {
      userEmail = authUser.email;
      if (!userEmail) {
        throw new Error('User identity could not be retrieved.');
      }

      // Check registered profile
      return fetchUserProfile(userEmail).then(function (profiles) {
        userProfile = profiles && profiles[0] ? profiles[0] : null;
        var roleLabel = userProfile ? userProfile.role : 'Staff';
        var nameLabel = userProfile && userProfile.full_name ? ' (' + userProfile.full_name + ')' : '';
        if (accountBadgeText) {
          accountBadgeText.innerHTML = 'Resetting password for: <strong>' + escapeHtml(userEmail) + '</strong> — ' +
            escapeHtml(roleLabel) + escapeHtml(nameLabel);
        }
        switchView(formView);
        if (newPass) newPass.focus();
      });
    }).catch(function (err) {
      showInvalidState(err.message || 'This password reset link has expired or has already been used.');
    });
  }

  function escapeHtml(str) {
    return String(str || '').replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  // Handle Form Submission
  form.addEventListener('submit', function (e) {
    e.preventDefault();
    clearError();

    if (!recoveryAccessToken) {
      showError('Your recovery session has expired. Please request a new reset link.');
      return;
    }

    var pass1 = newPass.value;
    var pass2 = confirmPass.value;

    if (!pass1) {
      showError('Please enter a new password.');
      newPass.focus();
      return;
    }

    if (pass1.length < 8) {
      showError('Password must be at least 8 characters long.');
      newPass.focus();
      return;
    }

    if (pass1 !== pass2) {
      showError('Passwords do not match. Please re-enter your password.');
      confirmPass.focus();
      return;
    }

    // Submit state
    submitBtn.disabled = true;
    btnLabel.textContent = 'Updating Password…';

    // 1. Update Password in Supabase Auth
    fetch(config.url + '/auth/v1/user', {
      method: 'PUT',
      headers: {
        'apikey': config.key,
        'Authorization': 'Bearer ' + recoveryAccessToken,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ password: pass1 })
    }).then(function (response) {
      return response.json().catch(function () { return {}; }).then(function (data) {
        if (!response.ok) {
          throw new Error(data.msg || data.message || data.error_description || 'Failed to update password.');
        }
        return data;
      });
    }).then(function () {
      // 2. Synchronize password in public.users table in Supabase
      var syncTasks = [];
      if (userEmail) {
        syncTasks.push(
          fetch(config.url + '/rest/v1/users?email=ilike.' + encodeURIComponent(userEmail), {
            method: 'PATCH',
            headers: {
              'apikey': config.key,
              'Authorization': 'Bearer ' + config.key,
              'Content-Type': 'application/json',
              'Prefer': 'return=representation'
            },
            body: JSON.stringify({
              password_hash: pass1,
              updated_at: new Date().toISOString()
            })
          }).catch(function (e) {
            console.warn('Could not sync public.users password:', e);
          })
        );

        // 3. Optional local MySQL backend sync if running
        syncTasks.push(
          fetch('api/auth.php?action=reset_password', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: userEmail, password: pass1 })
          }).catch(function () {})
        );

        // 4. Log activity
        syncTasks.push(
          fetch(config.url + '/rest/v1/activity_logs', {
            method: 'POST',
            headers: {
              'apikey': config.key,
              'Authorization': 'Bearer ' + config.key,
              'Content-Type': 'application/json'
            },
            body: JSON.stringify({
              action: 'PASSWORD_RESET',
              details: 'Password was successfully reset for ' + userEmail + (userProfile ? ' (' + userProfile.role + ')' : ''),
              created_at: new Date().toISOString()
            })
          }).catch(function () {})
        );
      }

      return Promise.all(syncTasks);
    }).then(function () {
      // Success view
      switchView(successView);
      setTimeout(function () {
        window.location.href = 'login.html?reset=success';
      }, 2500);
    }).catch(function (err) {
      submitBtn.disabled = false;
      btnLabel.textContent = 'Reset Password';
      showError(err.message || 'Unable to update password. Your reset link may have expired.');
    });
  });

  // Start initialization
  initialize();
})();

