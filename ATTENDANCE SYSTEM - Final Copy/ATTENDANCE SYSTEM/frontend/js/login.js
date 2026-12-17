(function () {
  var form = document.getElementById("login"),
    user = document.getElementById("user"),
    pass = document.getElementById("pass"),
    err = document.getElementById("error"),
    errText = document.getElementById("error-text"),
    errTitle = document.getElementById("error-title"),
    btn = document.getElementById("submit"),
    label = document.getElementById("label"),
    tog = document.getElementById("toggle"),
    forgotPasswordToggle = document.getElementById("forgotPasswordToggle"),
    forgotPasswordDialog = document.getElementById("forgotPasswordDialog"),
    forgotPasswordClose = document.getElementById("forgotPasswordClose"),
    forgotPasswordForm = document.getElementById("forgotPasswordForm"),
    forgotPasswordEmail = document.getElementById("forgotPasswordEmail"),
    forgotPasswordMessage = document.getElementById("forgotPasswordMessage"),
    forgotPasswordSubmit = document.getElementById("forgotPasswordSubmit"),
    forgotPasswordSubmitLabel = document.getElementById("forgotPasswordSubmitLabel");

  tog.addEventListener("click", function () {
    var show = pass.type === "password";
    pass.type = show ? "text" : "password";
    tog.setAttribute("aria-pressed", String(show));
    tog.setAttribute("aria-label", show ? "Hide password" : "Show password");
  });

  // --- Lockout & Rate-Limiting Protection ---
  var MAX_ATTEMPTS = 5;
  var DEFAULT_LOCKOUT_SECONDS = 60;
  var lockoutDlg = document.getElementById("lockoutDlg");
  var lockoutCountdownText = document.getElementById("lockoutCountdownText");
  var lockoutInterval = null;

  function getFailedAttempts() {
    try {
      return parseInt(localStorage.getItem("att_login_attempts") || "0", 10) || 0;
    } catch (e) {
      return 0;
    }
  }

  function setFailedAttempts(count) {
    try {
      localStorage.setItem("att_login_attempts", String(count));
    } catch (e) {}
  }

  function clearLockout() {
    try {
      localStorage.removeItem("att_login_attempts");
      localStorage.removeItem("att_lockout_until");
    } catch (e) {}
  }

  function getLockoutUntil() {
    try {
      return parseInt(localStorage.getItem("att_lockout_until") || "0", 10) || 0;
    } catch (e) {
      return 0;
    }
  }

  function startLockout(seconds, inlineMessage) {
    if (lockoutInterval) clearInterval(lockoutInterval);
    var remaining = Math.max(1, Math.round(seconds || DEFAULT_LOCKOUT_SECONDS));
    var unlockTime = Date.now() + (remaining * 1000);
    try {
      localStorage.setItem("att_lockout_until", String(unlockTime));
      localStorage.setItem("att_login_attempts", String(MAX_ATTEMPTS));
    } catch (e) {}

    // Disable inputs & buttons
    user.disabled = true;
    pass.disabled = true;
    btn.disabled = true;

    // Show inline alert message
    fail(inlineMessage || "Account temporarily locked due to 5 failed attempts. Please wait.", user);

    // Show modal dialog popup
    if (lockoutDlg && typeof lockoutDlg.showModal === "function") {
      try {
        if (!lockoutDlg.open) lockoutDlg.showModal();
      } catch (e) {}
    }

    function updateDisplay() {
      if (lockoutCountdownText) {
        lockoutCountdownText.textContent = remaining + "s";
      }
      if (label) {
        label.textContent = "Locked (" + remaining + "s)";
      }
      if (errText) {
        errText.textContent = inlineMessage ||
          ("Account temporarily locked (" + remaining + "s remaining). Please wait.");
      }
    }

    updateDisplay();

    lockoutInterval = setInterval(function () {
      remaining--;
      if (remaining <= 0) {
        clearInterval(lockoutInterval);
        lockoutInterval = null;
        clearLockout();
        user.disabled = false;
        pass.disabled = false;
        btn.disabled = false;
        label.textContent = "Log in";
        if (err) err.classList.remove("show");
        if (lockoutDlg && lockoutDlg.open) {
          try { lockoutDlg.close(); } catch (e) {}
        }
      } else {
        updateDisplay();
      }
    }, 1000);
  }

  // Bind close buttons for lockout dialog
  if (lockoutDlg) {
    Array.prototype.forEach.call(
      lockoutDlg.querySelectorAll("[data-close]"),
      function (b) {
        b.addEventListener("click", function () {
          try { lockoutDlg.close(); } catch (e) {}
        });
      }
    );
    lockoutDlg.addEventListener("click", function (e) {
      if (e.target === lockoutDlg) {
        try { lockoutDlg.close(); } catch (e) {}
      }
    });
  }

  // Check if currently under lockout upon page load
  var currentLockoutUntil = getLockoutUntil();
  if (currentLockoutUntil > Date.now()) {
    var secsLeft = Math.ceil((currentLockoutUntil - Date.now()) / 1000);
    startLockout(secsLeft);
  }

  // Check server-side lockout status to prevent bypass on refresh/new tab
  try {
    fetch("api/auth/lockout-status")
      .then(function (res) { return res.json(); })
      .then(function (data) {
        if (data && data.locked && data.remainingSeconds > 0) {
          startLockout(data.remainingSeconds);
        } else if (data && !data.locked && getLockoutUntil() <= Date.now()) {
          clearLockout();
        }
      })
      .catch(function () {});
  } catch (e) {}

  // Handle URL parameters on login page load
  try {
    var searchParams = new URLSearchParams(window.location.search);
    if (searchParams.get("reset") === "success") {
      var resetSuccessBanner = document.getElementById("resetSuccessBanner");
      if (resetSuccessBanner) resetSuccessBanner.classList.add("show");
    }
    if (searchParams.get("user") && user) {
      user.value = searchParams.get("user");
    }
    if (searchParams.get("pass") && pass) {
      pass.value = searchParams.get("pass");
    }
  } catch (e) {}

  var TIMEOUT_NOTICE_KEY = "att_timeout_notice";
  var TIMEOUT_NOTICE_SHOWN_KEY = "att_timeout_notice_shown_id";
  var TIMEOUT_NOTICE_TEXT = "Your session has expired due to prolonged inactivity. For your security, you have been automatically logged out. Please log in again to continue.";
  var showingTimeoutNotice = false;

  function readTimeoutNotice() {
    try {
      var raw = localStorage.getItem(TIMEOUT_NOTICE_KEY);
      if (!raw) return null;
      var parsed = JSON.parse(raw);
      if (!parsed || parsed.reason !== "inactivity") return null;
      return parsed;
    } catch (e) {
      return null;
    }
  }

  function getTimeoutNoticeId(notice) {
    if (!notice) return "";
    return String(notice.id || (String(notice.session_id || "") + ":" + String(notice.timestamp || "")));
  }

  function hideTimeoutNoticeBanner() {
    if (!showingTimeoutNotice) return;
    showingTimeoutNotice = false;
    if (errTitle) {
      errTitle.textContent = "";
      errTitle.hidden = true;
    }
    err.classList.remove("show");
  }

  function clearTimeoutNoticeState() {
    hideTimeoutNoticeBanner();
    try {
      localStorage.removeItem(TIMEOUT_NOTICE_KEY);
    } catch (e) {}
    try {
      sessionStorage.removeItem(TIMEOUT_NOTICE_SHOWN_KEY);
    } catch (e) {}
  }

  function syncTimeoutNoticeDisplay() {
    if (getLockoutUntil() > Date.now()) return;
    var notice = readTimeoutNotice();
    if (!notice) {
      hideTimeoutNoticeBanner();
      return;
    }
    var noticeId = getTimeoutNoticeId(notice);
    var alreadyShownInTab = null;
    try {
      alreadyShownInTab = sessionStorage.getItem(TIMEOUT_NOTICE_SHOWN_KEY);
    } catch (e) {}

    if (alreadyShownInTab && alreadyShownInTab === noticeId) {
      hideTimeoutNoticeBanner();
      return;
    }

    if (errTitle) {
      errTitle.textContent = "Session Expired";
      errTitle.hidden = false;
    }
    errText.textContent = TIMEOUT_NOTICE_TEXT;
    err.classList.add("show");
    showingTimeoutNotice = true;
    try {
      sessionStorage.setItem(TIMEOUT_NOTICE_SHOWN_KEY, noticeId);
    } catch (e) {}
  }

  syncTimeoutNoticeDisplay();

  if (user) user.addEventListener("input", clearTimeoutNoticeState);
  if (pass) pass.addEventListener("input", clearTimeoutNoticeState);
  window.addEventListener("storage", function (event) {
    if (event.key !== TIMEOUT_NOTICE_KEY) return;
    if (!event.newValue) {
      hideTimeoutNoticeBanner();
      try {
        sessionStorage.removeItem(TIMEOUT_NOTICE_SHOWN_KEY);
      } catch (e) {}
    } else {
      syncTimeoutNoticeDisplay();
    }
  });

  if (forgotPasswordToggle && forgotPasswordDialog && forgotPasswordForm) {
    var previousBodyOverflow = "";
    var pageContainer = document.querySelector(".page-container");
    var previousPageOverflowY = "";
    var forgotPasswordRequestId = 0;

    function setForgotPasswordMessage(message, type) {
      forgotPasswordMessage.textContent = message;
      forgotPasswordMessage.classList.remove("error", "success");
      if (type) forgotPasswordMessage.classList.add(type);
    }

    function openForgotPasswordDialog() {
      if (forgotPasswordDialog.open) return;
      setForgotPasswordMessage("", "");
      forgotPasswordEmail.removeAttribute("aria-invalid");
      var currentEmail = user.value.trim();
      forgotPasswordEmail.value = currentEmail.indexOf("@") !== -1 ? currentEmail : "";
      previousBodyOverflow = document.body.style.overflow;
      previousPageOverflowY = pageContainer ? pageContainer.style.overflowY : "";
      document.body.style.overflow = "hidden";
      if (pageContainer) pageContainer.style.overflowY = "hidden";
      forgotPasswordDialog.showModal();
      forgotPasswordEmail.focus();
    }

    function closeForgotPasswordDialog() {
      if (forgotPasswordDialog.open) forgotPasswordDialog.close();
    }

    forgotPasswordToggle.addEventListener("click", openForgotPasswordDialog);
    forgotPasswordClose.addEventListener("click", closeForgotPasswordDialog);
    forgotPasswordDialog.addEventListener("click", function (event) {
      if (event.target === forgotPasswordDialog) closeForgotPasswordDialog();
    });
    forgotPasswordDialog.addEventListener("keydown", function (event) {
      if (event.key === "Escape") {
        event.preventDefault();
        closeForgotPasswordDialog();
        return;
      }
      if (event.key !== "Tab") return;
      var focusable = forgotPasswordDialog.querySelectorAll(
        'button:not([disabled]), input:not([disabled]), [href], [tabindex]:not([tabindex="-1"])'
      );
      if (!focusable.length) return;
      var first = focusable[0];
      var last = focusable[focusable.length - 1];
      if (event.shiftKey &&
          (document.activeElement === first || !forgotPasswordDialog.contains(document.activeElement))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey &&
          (document.activeElement === last || !forgotPasswordDialog.contains(document.activeElement))) {
        event.preventDefault();
        first.focus();
      }
    });
    forgotPasswordDialog.addEventListener("close", function () {
      forgotPasswordRequestId += 1;
      forgotPasswordForm.reset();
      forgotPasswordEmail.removeAttribute("aria-invalid");
      setForgotPasswordMessage("", "");
      document.body.style.overflow = previousBodyOverflow;
      if (pageContainer) pageContainer.style.overflowY = previousPageOverflowY;
      forgotPasswordToggle.focus();
    });
    forgotPasswordEmail.addEventListener("input", function () {
      if (forgotPasswordEmail.hasAttribute("aria-invalid")) {
        forgotPasswordEmail.removeAttribute("aria-invalid");
        setForgotPasswordMessage("", "");
      }
    });

    forgotPasswordForm.addEventListener("submit", function (event) {
      event.preventDefault();
      if (forgotPasswordSubmit.disabled) return;
      var emailAddress = forgotPasswordEmail.value.trim();
      if (!emailAddress || !forgotPasswordEmail.validity.valid) {
        forgotPasswordEmail.setAttribute("aria-invalid", "true");
        setForgotPasswordMessage(
          emailAddress ? "Enter a valid email address." :
            "Enter the email address registered to your teacher account.",
          "error"
        );
        forgotPasswordEmail.focus();
        return;
      }

      var forgotEndpoint = "/api/auth/forgot-password";
      var requestId = ++forgotPasswordRequestId;
      forgotPasswordSubmit.disabled = true;
      forgotPasswordSubmitLabel.textContent = "Sending...";
      setForgotPasswordMessage("", "");
      fetch(forgotEndpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: emailAddress })
      }).then(function (response) {
        return response.json().catch(function () { return {}; }).then(function (data) {
          if (!response.ok) {
            throw new Error(data.error || "Unable to process the request right now.");
          }
          if (requestId !== forgotPasswordRequestId || !forgotPasswordDialog.open) return;
          setForgotPasswordMessage(data.message ||
            "If an active teacher account matches that email, a password reset link will be sent.",
            "success");
        });
      }).catch(function () {
        if (requestId === forgotPasswordRequestId && forgotPasswordDialog.open) {
          setForgotPasswordMessage("Unable to process the request right now. Please try again later.", "error");
        }
      }).finally(function () {
        forgotPasswordSubmit.disabled = false;
        forgotPasswordSubmitLabel.textContent = "Send Reset Link";
      });
    });
  }

  function fail(msg, field) {
    if (errTitle) {
      errTitle.textContent = "";
      errTitle.hidden = true;
    }
    errText.textContent = msg;
    err.classList.add("show");
    user.removeAttribute("aria-invalid");
    pass.removeAttribute("aria-invalid");
    if (field) {
      field.setAttribute("aria-invalid", "true");
      field.focus();
    }
  }

  function connectionError() {
    return "Could not connect to the sign-in service. Please check your internet connection and try again.";
  }

  function normalizeRole(role) {
    var value = String(role || '').trim().toLowerCase();
    if (value === 'administrator' || value === 'admin') return 'Administrator';
    if (value === 'teacher') return 'Teacher';
    return null;
  }

  function authenticate(u, p) {
    var apiEndpoint = "/api/auth/login";

    return fetch(apiEndpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: u, email: u, password: p })
    })
      .then(function (res) {
        return res.json().catch(function () { return {}; }).then(function (data) {
          if (res.ok && data.ok) {
            if (data.mfa_required && data.mfa_ticket) {
              return {
                ok: true,
                mfa_required: true,
                mfa_ticket: data.mfa_ticket,
                role: normalizeRole(data.role),
                masked_email: data.masked_email,
                full_name: data.full_name,
                expires_at: data.expires_at,
                cooldown_remaining: data.cooldown_remaining
              };
            }
            if (data.token) {
              var role = normalizeRole(data.role);
              if (!role) {
                return { ok: false, error: "The server returned an invalid account role." };
              }
              if (role === "Administrator") {
                return {
                  ok: false,
                  error: "Administrator sign-in requires email verification. Please try again."
                };
              }
              var authAccessToken = data.auth_access_token || data.token;
              if (window.setSupabaseAccessToken && typeof authAccessToken === 'string' && authAccessToken.split('.').length === 3) {
                window.setSupabaseAccessToken(authAccessToken, data.auth_refresh_token);
              }
              var session = {
                ok: true,
                role: role,
                full_name: data.full_name,
                email: data.email || null,
                user_id: data.user_id,
                token: data.token,
                auth_access_token: data.auth_access_token || null,
                auth_refresh_token: data.auth_refresh_token || null,
                session_activity_at: Date.now(),
                assignments: data.assignments || [],
                section_name: data.section_name || null,
                section_id: data.section_id || null,
                subject_name: data.subject_name || null,
                assignment_id: data.assignment_id || null
              };
              localStorage.setItem("att_user", JSON.stringify(session));
              localStorage.removeItem("att_timeout_notice");
              return session;
            }
            return { ok: false, error: "The server returned an invalid sign-in response." };
          }
          if (res.status === 429 || (data && data.locked)) {
            return {
              ok: false,
              locked: true,
              retryAfter: data.remainingSeconds || data.retryAfter || 60,
              error: data.error || "Account temporarily locked due to 5 failed login attempts. Please wait 60 seconds."
            };
          }
          if (res.status >= 500) {
            return {
              ok: false,
              serviceUnavailable: true,
              error: (data && data.error) || "The sign-in service is temporarily unavailable. Please try again."
            };
          }
          return {
            ok: false,
            code: data && data.code,
            roleMismatch: Boolean(data && data.roleMismatch),
            attempts: data && data.attempts,
            remainingAttempts: data && data.remainingAttempts,
            error: (data && data.error) || "Invalid email address or password."
          };
        });
      })
      .catch(function () {
        return { ok: false, serviceUnavailable: true, error: connectionError() };
      });
  }

  form.addEventListener("submit", function (e) {
    e.preventDefault();

    // Check if account is temporarily locked
    var lockoutUntil = getLockoutUntil();
    if (lockoutUntil > Date.now()) {
      var remainingSeconds = Math.ceil((lockoutUntil - Date.now()) / 1000);
      startLockout(remainingSeconds);
      return;
    }

    clearTimeoutNoticeState();
    err.classList.remove("show");
    sessionStorage.removeItem("att_user");
    sessionStorage.removeItem("att_mfa_pending");
    if (window.setSupabaseAccessToken) window.setSupabaseAccessToken(null);
    var u = user.value.trim(),
      p = pass.value;
    if (!u) {
      return fail("Enter your email address or username.", user);
    }
    if (!p) {
      return fail("Enter your password.", pass);
    }
    btn.disabled = true;
    label.textContent = "Signing in…";
    authenticate(u, p).then(function (r) {
      btn.disabled = false;
      label.textContent = "Log in";
      if (!r.ok) {
        if (r.serviceUnavailable) {
          return fail(r.error || "The sign-in service is temporarily unavailable. Please try again.");
        }
        pass.value = "";

        if (r.roleMismatch) {
          return fail(r.error, user);
        }

        // If explicitly locked out from server
        if (r.locked) {
          startLockout(r.retryAfter || DEFAULT_LOCKOUT_SECONDS);
          return;
        }

        var attempts = (r.attempts != null) ? r.attempts : (getFailedAttempts() + 1);
        setFailedAttempts(attempts);

        if (attempts >= MAX_ATTEMPTS) {
          startLockout(
            DEFAULT_LOCKOUT_SECONDS,
            r.code === "PASSWORD_ALREADY_CHANGED" ? r.error : undefined
          );
          return;
        }

        if (r.code === "PASSWORD_ALREADY_CHANGED") {
          return fail(r.error, user);
        }

        var remaining = (r.remainingAttempts != null) ? r.remainingAttempts : (MAX_ATTEMPTS - attempts);
        return fail(
          (r.error || "Invalid credentials. Please try again.") +
            " (" + remaining + " attempt" + (remaining === 1 ? "" : "s") + " remaining)",
          user
        );
      }

      if (r.mfa_required) {
        clearLockout();
        sessionStorage.setItem("att_mfa_pending", JSON.stringify({
          mfa_ticket: r.mfa_ticket,
          role: r.role,
          masked_email: r.masked_email,
          full_name: r.full_name,
          expires_at: r.expires_at,
          cooldown_remaining: r.cooldown_remaining
        }));
        label.textContent = "Verification required";
        window.location.href = "otp-verification.html";
        return;
      }

      // Success: store session and redirect
      clearLockout();
      label.textContent = "Signed in as " + r.role;
      setTimeout(function () {
        if (r.role === "Administrator") {
          window.location.href = "admin.html";
        } else if (r.role === "Teacher") {
          window.location.href = "teacher.html";
        } else {
          fail("The server returned an invalid account role.");
        }
      }, 400);
    });
  });

  try {
    if (new URLSearchParams(window.location.search).get("action") === "forgot" &&
        forgotPasswordDialog) {
      forgotPasswordToggle.click();
    }
  } catch (e) {}
})();
