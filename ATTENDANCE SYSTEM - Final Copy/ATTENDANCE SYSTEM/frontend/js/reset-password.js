/**
 * reset-password.js — Handles teacher password resets through the application API.
 */
(function () {
  'use strict';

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

  var resetToken = null;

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

  function getApiBase() {
    return '';
  }

  function validateResetToken(token) {
    return fetch(getApiBase() + '/api/auth/validate-reset-token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      referrerPolicy: 'no-referrer',
      body: JSON.stringify({ token: token })
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (!res.ok || !data.valid) {
          throw new Error(data.error || 'This password reset link is invalid or expired.');
        }
        return data;
      });
    });
  }

  function initialize() {
    var token = new URLSearchParams(window.location.search).get('token');
    if (window.history && window.history.replaceState) {
      window.history.replaceState(null, document.title, window.location.pathname);
    }
    if (!token) {
      showInvalidState('No password reset token was found in the link. Please request a new link from the login page.');
      return;
    }

    resetToken = token;
    validateResetToken(token).then(function () {
      if (accountBadgeText) accountBadgeText.textContent = 'Resetting password for your Teacher account';
      switchView(formView);
      if (newPass) newPass.focus();
    }).catch(function (error) {
      resetToken = null;
      showInvalidState(error.message || 'This password reset link has expired or has already been used.');
    });
  }

  // Handle Form Submission
  form.addEventListener('submit', function (e) {
    e.preventDefault();
    clearError();

    if (!resetToken) {
      showError('Your reset link has expired. Please request a new reset link.');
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

    submitBtn.disabled = true;
    btnLabel.textContent = 'Updating Password…';
    fetch(getApiBase() + '/api/auth/reset-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      referrerPolicy: 'no-referrer',
      body: JSON.stringify({ token: resetToken, password: pass1 })
    }).then(function (response) {
      return response.json().catch(function () { return {}; }).then(function (data) {
        if (!response.ok || !data.ok) {
          throw new Error(data.error || 'Unable to reset the password.');
        }
        return data;
      });
    }).then(function (data) {
      resetToken = null;
      var successMessage = document.getElementById('successMessage');
      if (successMessage &&
          (data.notification_sent === false || data.auth_password_synced === false)) {
        successMessage.textContent = data.message;
      }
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

  initialize();
})();

