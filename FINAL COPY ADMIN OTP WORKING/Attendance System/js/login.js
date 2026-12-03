(function () {
  var form = document.getElementById("login"),
    user = document.getElementById("user"),
    pass = document.getElementById("pass"),
    err = document.getElementById("error"),
    errText = document.getElementById("error-text"),
    btn = document.getElementById("submit"),
    label = document.getElementById("label"),
    tog = document.getElementById("toggle"),
    note = document.getElementById("note"),
    loginTitle = document.getElementById("loginTitle"),
    loginSubtitle = document.getElementById("loginSubtitle"),
    userLabel = document.getElementById("userLabel"),
    toggleLoginRoleLink = document.getElementById("toggleLoginRoleLink");

  var loginRole = "teacher";

  tog.addEventListener("click", function () {
    var show = pass.type === "password";
    pass.type = show ? "text" : "password";
    tog.setAttribute("aria-pressed", String(show));
    tog.setAttribute("aria-label", show ? "Hide password" : "Show password");
  });

  var dlg = document.getElementById("forgotDlg"),
    ff = document.getElementById("forgotForm"),
    fe = document.getElementById("femail"),
    fmsg = document.getElementById("fmsg"),
    fsubmit = document.getElementById("fsubmit"),
    flabel = document.getElementById("flabel");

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

  function startLockout(seconds) {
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
    fail("Account temporarily locked due to 5 failed attempts. Please wait.", user);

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
        errText.textContent = "Account temporarily locked (" + remaining + "s remaining). Please wait.";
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

  var cooldownTimer = null;

  function openForgotDialog() {
    if (!dlg) return;
    if (fmsg) {
      fmsg.className = "";
      fmsg.textContent = "";
    }
    if (fe) {
      fe.removeAttribute("aria-invalid");
      fe.value = "";
    }
    dlg.showModal();
    if (fe) fe.focus();
  }

  document.getElementById("forgot").addEventListener("click", function () {
    openForgotDialog();
  });

  Array.prototype.forEach.call(
    dlg.querySelectorAll("[data-close]"),
    function (b) {
      b.addEventListener("click", function () {
        dlg.close();
      });
    }
  );

  dlg.addEventListener("click", function (e) {
    if (e.target === dlg) {
      dlg.close();
    }
  });

  // Handle URL parameters on login page load
  var initialLoginRole = "teacher";
  try {
    var searchParams = new URLSearchParams(window.location.search);
    if (String(searchParams.get("role") || "").trim().toLowerCase() === "admin") {
      initialLoginRole = "admin";
    }
    if (searchParams.get("action") === "forgot") {
      setTimeout(function () {
        openForgotDialog();
      }, 100);
    }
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

  function setLoginRole(role, updateUrl) {
    loginRole = role === "admin" ? "admin" : "teacher";
    var isAdmin = loginRole === "admin";
    loginTitle.textContent = isAdmin ? "Admin Sign in" : "Sign in";
    loginSubtitle.textContent = isAdmin
      ? "Please enter your administrator credentials to continue."
      : "Please enter your teacher credentials to continue.";
    user.placeholder = isAdmin ? "Admin email or username" : "Email Address";
    user.setAttribute("aria-label", isAdmin ? "Admin email or username" : "Teacher email or username");
    userLabel.textContent = isAdmin ? "Admin email or username" : "Teacher email or username";
    toggleLoginRoleLink.textContent = isAdmin ? "teacher" : "admin";
    err.classList.remove("show");

    if (updateUrl && window.history && window.history.replaceState) {
      var params = new URLSearchParams(window.location.search);
      if (isAdmin) {
        params.set("role", "admin");
      } else {
        params.delete("role");
      }
      var query = params.toString();
      window.history.replaceState(
        null,
        "",
        window.location.pathname + (query ? "?" + query : "") + window.location.hash
      );
    }
  }

  setLoginRole(initialLoginRole, false);
  toggleLoginRoleLink.addEventListener("click", function (event) {
    event.preventDefault();
    setLoginRole(loginRole === "teacher" ? "admin" : "teacher", true);
  });

  function setForgotButtonState(loading, text) {
    if (!fsubmit) return;
    fsubmit.disabled = Boolean(loading);
    if (flabel) flabel.textContent = text || (loading ? "Sending link…" : "Send Reset Link");
  }

  function startForgotCooldown(seconds) {
    if (cooldownTimer) clearInterval(cooldownTimer);
    var remaining = seconds || 60;
    setForgotButtonState(true, "Resend in " + remaining + "s");
    cooldownTimer = setInterval(function () {
      remaining--;
      if (remaining <= 0) {
        clearInterval(cooldownTimer);
        cooldownTimer = null;
        setForgotButtonState(false, "Send Reset Link");
      } else {
        if (flabel) flabel.textContent = "Resend in " + remaining + "s";
      }
    }, 1000);
  }

  ff.addEventListener("submit", function (e) {
    e.preventDefault();
    var emailInput = fe.value.trim();

    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(emailInput)) {
      fmsg.className = "error show";
      fmsg.textContent = "Please enter a valid email address.";
      fe.focus();
      return;
    }

    fmsg.className = "";
    fmsg.textContent = "";
    setForgotButtonState(true, "Sending link…");

    var resetRedirectUrl = window.location.href.split('?')[0].split('#')[0].replace(/login\.html$/i, '') + 'reset-password.html';
    var forgotEndpoint = (window.location.port === '5500' || window.location.port === '5501')
      ? 'http://localhost:3000/api/auth/forgot-password'
      : '/api/auth/forgot-password';

    fetch(forgotEndpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: emailInput,
        redirect_to: resetRedirectUrl
      })
    }).then(function (response) {
      return response.json().catch(function () { return {}; }).then(function (data) {
        if (!response.ok || data.error) {
          if (response.status === 429) {
            throw new Error(data.error || "For security, you can only request a password reset once every 60 seconds. Please check your inbox or wait before trying again.");
          }
          throw new Error(data.error || data.message || "Failed to send reset link.");
        }

        fmsg.className = "success show";
        fmsg.textContent = data.message || ("A password reset link has been sent to " + (data.email || emailInput) + ". Please check your Gmail (including spam folder) and click the link to reset your password.");
        startForgotCooldown(60);
      });
    }).catch(function (err) {
      fmsg.className = "error show";
      fmsg.textContent = err.message || "Unable to send reset link. Please check your connection and try again.";
      setForgotButtonState(false, "Send Reset Link");
      if (/no staff account/i.test(err.message || '')) fe.focus();
    });
  });

  function fail(msg, field) {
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
    return "Could not connect to database. Please check your internet connection.";
  }

  function normalizeRole(role) {
    var value = String(role || '').trim().toLowerCase();
    if (value === 'administrator' || value === 'admin') return 'Administrator';
    if (value === 'teacher') return 'Teacher';
    return null;
  }

  function authenticate(u, p) {
    var apiEndpoint = "/api/auth/login";
    if (window.location.port === "5500" || window.location.port === "5501") {
      apiEndpoint = "http://localhost:3000/api/auth/login";
    }

    return fetch(apiEndpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: u, email: u, password: p, loginRole: loginRole })
    })
      .then(function (res) {
        return res.json().catch(function () { return {}; }).then(function (data) {
          if (res.ok && data.ok) {
            if (data.requiresOtp || data.mfa_required) {
              return {
                ok: true,
                mfa_required: true,
                mfa_ticket: data.mfa_ticket,
                email: data.email,
                masked_email: data.emailMasked || data.masked_email,
                role: normalizeRole(data.role),
                full_name: data.full_name,
                expires_at: data.expires_at,
                cooldown_remaining: data.cooldown_remaining || 60
              };
            }
            if (data.token) {
              var authAccessToken = data.auth_access_token || data.token;
              if (window.setSupabaseAccessToken && typeof authAccessToken === 'string' && authAccessToken.split('.').length === 3) {
                window.setSupabaseAccessToken(authAccessToken, data.auth_refresh_token);
              }
              var session = {
                ok: true,
                role: normalizeRole(data.role),
                full_name: data.full_name,
                email: data.email || null,
                user_id: data.user_id,
                token: data.token,
                auth_access_token: data.auth_access_token || null,
                auth_refresh_token: data.auth_refresh_token || null,
                assignments: data.assignments || [],
                section_name: data.section_name || null,
                section_id: data.section_id || null,
                subject_name: data.subject_name || null,
                assignment_id: data.assignment_id || null
              };
              sessionStorage.setItem("att_user", JSON.stringify(session));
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
          return {
            ok: false,
            roleMismatch: Boolean(data && data.roleMismatch),
            attempts: data && data.attempts,
            remainingAttempts: data && data.remainingAttempts,
            error: (data && data.error) || "Invalid email address or password."
          };
        });
      }).catch(function () {
        return { ok: false, error: connectionError() };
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

    err.classList.remove("show");
    sessionStorage.removeItem("att_user");
    if (window.setSupabaseAccessToken) window.setSupabaseAccessToken(null);
    var u = user.value.trim(),
      p = pass.value;
    if (!u) {
      return fail(loginRole === "admin" ? "Enter your admin email or username." : "Enter your email address.", user);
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
          startLockout(DEFAULT_LOCKOUT_SECONDS);
          return;
        }

        var remaining = (r.remainingAttempts != null) ? r.remainingAttempts : (MAX_ATTEMPTS - attempts);
        return fail(
          (r.error || "Invalid credentials. Please try again.") +
            " (" + remaining + " attempt" + (remaining === 1 ? "" : "s") + " remaining)",
          user
        );
      }

      // Success: check if MFA OTP is required
      if (r.mfa_required) {
        clearLockout();
        label.textContent = "Redirecting to verification…";
        sessionStorage.setItem("att_mfa_pending", JSON.stringify({
          mfa_ticket: r.mfa_ticket,
          email: r.email,
          masked_email: r.masked_email,
          role: r.role,
          full_name: r.full_name,
          expires_at: r.expires_at,
          cooldown_remaining: r.cooldown_remaining || 60
        }));
        setTimeout(function () {
          window.location.href = "otp-verification.html";
        }, 250);
        return;
      }

      // Direct success (if MFA bypassed/disabled)
      clearLockout();
      label.textContent = "Signed in as " + r.role;
      setTimeout(function () {
        window.location.href =
          r.role === "Administrator" ? "admin.html" : "teacher.html";
      }, 400);
    });
  });
})();
