(function () {
  var form = document.getElementById("login"),
    user = document.getElementById("user"),
    pass = document.getElementById("pass"),
    err = document.getElementById("error"),
    errText = document.getElementById("error-text"),
    btn = document.getElementById("submit"),
    label = document.getElementById("label"),
    tog = document.getElementById("toggle"),
    note = document.getElementById("note");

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
  try {
    var searchParams = new URLSearchParams(window.location.search);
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

    var config = window.SUPABASE_CONFIG || {
      url: 'https://gkrpmhltitswdwcpjyem.supabase.co',
      key: 'sb_publishable_-iNrmwr-Ze4ey9qqsS11AQ_dh0QJDOk'
    };

    var resetRedirectUrl = window.location.href.split('?')[0].split('#')[0].replace(/login\.html$/i, '') + 'reset-password.html';

    // 1. First, check if the email belongs to a registered staff account
    var checkQuery = 'users?email=ilike.' + encodeURIComponent(emailInput) + '&select=id,email,role,is_active';

    var lookupPromise = window.supabaseFetch
      ? window.supabaseFetch(checkQuery)
      : fetch(config.url + '/rest/v1/' + checkQuery, {
          headers: {
            'apikey': config.key,
            'Authorization': 'Bearer ' + config.key
          }
        }).then(function (res) { return res.json(); });

    lookupPromise.then(function (users) {
      if (!users || !users.length) {
        fmsg.className = "error show";
        fmsg.textContent = "No staff account found with this email address. Please make sure you enter your registered email.";
        setForgotButtonState(false, "Send Reset Link");
        fe.focus();
        return;
      }

      var user = users[0];
      if (user.role === 'Teacher' && (user.is_active === false || user.is_active === 0)) {
        fmsg.className = "error show";
        fmsg.textContent = "Your account has been deactivated. Please contact the school administrator.";
        setForgotButtonState(false, "Send Reset Link");
        return;
      }

      var targetEmail = user.email || emailInput;

      // 2. Ensure user exists in Supabase Auth (if not created yet)
      var ensureAuth = fetch(config.url + '/auth/v1/signup', {
        method: "POST",
        headers: {
          "apikey": config.key,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          email: targetEmail,
          password: "TempPass!" + Math.random().toString(36).substring(2, 10) + "A1"
        })
      }).catch(function () { return {}; });

      return ensureAuth.then(function () {
        // 3. Send password recovery email via Supabase Auth
        return fetch(config.url + '/auth/v1/recover', {
          method: "POST",
          headers: {
            "apikey": config.key,
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            email: targetEmail,
            redirect_to: resetRedirectUrl
          })
        }).then(function (response) {
          return response.json().catch(function () { return {}; }).then(function (data) {
            if (!response.ok) {
              if (response.status === 429) {
                throw new Error("For security, you can only request a password reset once every 60 seconds. Please check your inbox or wait before trying again.");
              }
              if (data.error_code === 'email_address_invalid' || /invalid/i.test(data.msg || '')) {
                throw new Error("The email address could not receive messages. Please verify that this is an active email address.");
              }
              throw new Error(data.msg || data.message || "Failed to send reset link.");
            }

            // Success message
            fmsg.className = "success show";
            fmsg.textContent = "A password reset link has been sent to " + targetEmail + ". Please check your Gmail (including spam folder) and click the link to reset your password.";
            startForgotCooldown(60);

            // Optional secondary log
            fetch("api/auth.php?action=forgot_password", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ email: targetEmail })
            }).catch(function () {});
          });
        });
      });
    }).catch(function (err) {
      fmsg.className = "error show";
      fmsg.textContent = err.message || "Unable to send reset link. Please check your connection and try again.";
      setForgotButtonState(false, "Send Reset Link");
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

  function authenticate(u, p) {
    var config = window.SUPABASE_CONFIG;
    if (!config || !window.supabaseFetch || !window.setSupabaseAccessToken) {
      return Promise.resolve({ ok: false, error: connectionError() });
    }

    // Check if input is administrator username 'admin' or administrator email 'admin@school.edu.ph'
    if (u.toLowerCase() === 'admin' || u.toLowerCase() === 'admin@school.edu.ph') {
      return fetch(config.url + '/functions/v1/admin-login', {
        method: "POST",
        headers: {
          "apikey": config.key,
          "Authorization": "Bearer " + config.key,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ username: 'admin', password: p })
      }).then(function (response) {
        return response.json().catch(function () { return {}; }).then(function (data) {
          if (response.ok && data.access_token && data.profile && data.profile.role === 'Administrator') {
            window.setSupabaseAccessToken(data.access_token, data.refresh_token);
            var session = {
              ok: true,
              role: 'Administrator',
              full_name: data.profile.full_name || 'System Administrator',
              user_id: data.profile.id,
              auth_user_id: data.user ? data.user.id : null,
              token: data.access_token,
              auth_access_token: data.access_token,
              auth_refresh_token: data.refresh_token,
              section_name: null,
              section_id: null
            };
            sessionStorage.setItem("att_user", JSON.stringify(session));
            return session;
          }

          // If admin-login returned 401, check if admin has reset their password
          return window.supabaseFetch('users?role=eq.Administrator&select=*').then(function (adminUsers) {
            var adminUser = adminUsers && adminUsers[0] ? adminUsers[0] : null;
            if (adminUser) {
              // Try Supabase Auth password login
              return fetch(config.url + '/auth/v1/token?grant_type=password', {
                method: "POST",
                headers: { "apikey": config.key, "Content-Type": "application/json" },
                body: JSON.stringify({ email: adminUser.email, password: p })
              }).then(function (authRes) {
                return authRes.json().catch(function () { return {}; }).then(function (authData) {
                  if (authRes.ok && authData.access_token) {
                    window.setSupabaseAccessToken(authData.access_token, authData.refresh_token);
                    var sess = {
                      ok: true,
                      role: 'Administrator',
                      full_name: adminUser.full_name || 'System Administrator',
                      user_id: adminUser.id,
                      auth_user_id: authData.user ? authData.user.id : null,
                      token: authData.access_token,
                      auth_access_token: authData.access_token,
                      auth_refresh_token: authData.refresh_token,
                      section_name: null,
                      section_id: null
                    };
                    sessionStorage.setItem("att_user", JSON.stringify(sess));
                    return sess;
                  }

                  // Check if stored password_hash matches
                  if (adminUser.password_hash === p) {
                    var token = 'sb_admin_' + Math.random().toString(36).substring(2) + Date.now().toString(36);
                    var sess2 = {
                      ok: true,
                      role: 'Administrator',
                      full_name: adminUser.full_name || 'System Administrator',
                      user_id: adminUser.id,
                      token: token,
                      section_name: null,
                      section_id: null
                    };
                    sessionStorage.setItem("att_user", JSON.stringify(sess2));
                    return sess2;
                  }

                  return { ok: false, error: "Invalid email or password." };
                });
              });
            }
            return { ok: false, error: "Invalid email or password." };
          });
        });
      }).catch(function () {
        return {
          ok: false,
          error: "Administrator sign-in is not reachable. Please check your connection."
        };
      });
    }

    // Teacher or Administrator login by email
    if (window.supabaseFetch) {
      var query = 'users?email=ilike.' + encodeURIComponent(u) + '&select=*';
      return window.supabaseFetch(query)
      .then(function (users) {
        if (!users || !users.length) {
          return { ok: false, error: "Invalid email address or password." };
        }
        var user = users[0];

        // If user is Administrator signing in by email
        if (user.role === 'Administrator') {
          return fetch(config.url + '/functions/v1/admin-login', {
            method: "POST",
            headers: {
              "apikey": config.key,
              "Authorization": "Bearer " + config.key,
              "Content-Type": "application/json"
            },
            body: JSON.stringify({ username: 'admin', password: p })
          }).then(function (response) {
            return response.json().catch(function () { return {}; }).then(function (data) {
              if (response.ok && data.access_token && data.profile && data.profile.role === 'Administrator') {
                window.setSupabaseAccessToken(data.access_token, data.refresh_token);
                var session = {
                  ok: true,
                  role: 'Administrator',
                  full_name: data.profile.full_name || 'System Administrator',
                  user_id: data.profile.id,
                  auth_user_id: data.user ? data.user.id : null,
                  token: data.access_token,
                  auth_access_token: data.access_token,
                  auth_refresh_token: data.refresh_token,
                  section_name: null,
                  section_id: null
                };
                sessionStorage.setItem("att_user", JSON.stringify(session));
                return session;
              }

              // Direct Supabase Auth check fallback
              return fetch(config.url + '/auth/v1/token?grant_type=password', {
                method: "POST",
                headers: { "apikey": config.key, "Content-Type": "application/json" },
                body: JSON.stringify({ email: user.email, password: p })
              }).then(function (authRes) {
                return authRes.json().catch(function () { return {}; }).then(function (authData) {
                  if (authRes.ok && authData.access_token) {
                    window.setSupabaseAccessToken(authData.access_token, authData.refresh_token);
                    var sess = {
                      ok: true,
                      role: 'Administrator',
                      full_name: user.full_name || 'System Administrator',
                      user_id: user.id,
                      auth_user_id: authData.user ? authData.user.id : null,
                      token: authData.access_token,
                      auth_access_token: authData.access_token,
                      auth_refresh_token: authData.refresh_token,
                      section_name: null,
                      section_id: null
                    };
                    sessionStorage.setItem("att_user", JSON.stringify(sess));
                    return sess;
                  }
                  if (user.password_hash === p) {
                    var token = 'sb_admin_' + Math.random().toString(36).substring(2) + Date.now().toString(36);
                    var sess2 = {
                      ok: true,
                      role: 'Administrator',
                      full_name: user.full_name || 'System Administrator',
                      user_id: user.id,
                      token: token,
                      section_name: null,
                      section_id: null
                    };
                    sessionStorage.setItem("att_user", JSON.stringify(sess2));
                    return sess2;
                  }
                  return { ok: false, error: "Invalid email or password." };
                });
              });
            });
          });
        }

        // Teacher credential flow
        var authCheckPromise;
        if (user.email) {
          authCheckPromise = fetch(config.url + '/auth/v1/token?grant_type=password', {
            method: 'POST',
            headers: { 'apikey': config.key, 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: user.email, password: p })
          }).then(function (res) {
            return res.json().catch(function () { return {}; }).then(function (data) {
              return res.ok && data.access_token ? { ok: true, token: data.access_token, data: data } : { ok: false };
            });
          }).catch(function () {
            return { ok: false };
          });
        } else {
          authCheckPromise = Promise.resolve({ ok: false });
        }

        var hashFn = window.sha256Hex || function (s) { return Promise.resolve(s); };
        return Promise.all([authCheckPromise, hashFn(p)]).then(function (results) {
          var authRes = results[0];
          var hashed = results[1];
          var passwordMatch = authRes.ok || (user.password_hash === hashed) || (user.password_hash === p);
          if (!passwordMatch) {
            return { ok: false, error: "Incorrect password." };
          }
          if (user.role === 'Teacher' && (user.is_active === false || user.is_active === 0)) {
            return {
              ok: false,
              error: "Your account has been deactivated. Please contact the administrator for assistance."
            };
          }

          if (authRes.ok && authRes.token) {
            window.setSupabaseAccessToken(authRes.token, authRes.data.refresh_token);
          }

          var token = (authRes.ok && authRes.token) ? authRes.token : ('sb_sess_' + Math.random().toString(36).substring(2) + Date.now().toString(36));

          // Resolve each teacher-specific subject, section, and schedule.
          if (user.role === 'Teacher') {
            return window.supabaseFetch(
              'teacher_sections?user_id=eq.' + user.id +
              '&is_active=eq.true&select=id,section_id,subject_name,start_time,late_after,sections(name)&order=section_id'
            )
              .then(function (ts) {
                var assignments = (ts || []).map(function (assignment) {
                  return {
                    id: assignment.id,
                    section_id: assignment.section_id,
                    section_name: assignment.sections ? assignment.sections.name : '',
                    subject_name: assignment.subject_name || '',
                    start_time: assignment.start_time,
                    late_after: assignment.late_after
                  };
                });
                var primary = assignments[0] || {};
                var sessionData = {
                  ok: true,
                  role: user.role,
                  full_name: user.full_name,
                  user_id: user.id,
                  token: token,
                  section_name: primary.section_name || null,
                  subject_name: primary.subject_name || null,
                  section_id: primary.section_id || null,
                  assignment_id: primary.id || null,
                  assignments: assignments
                };
                sessionStorage.setItem("att_user", JSON.stringify(sessionData));
                return sessionData;
              });
          }

          var sessionData = {
            ok: true,
            role: user.role,
            full_name: user.full_name,
            user_id: user.id,
            token: token,
            section_name: null,
            section_id: null
          };
          sessionStorage.setItem("att_user", JSON.stringify(sessionData));
          return sessionData;
        });
      })
      .catch(function (err) {
        // If Supabase fetch errors, show clear message
        return { ok: false, error: "Supabase: " + (err.message || 'Authentication error') };
      });
    }

    // 2. Fallback to local PHP if running under localhost web server
    return fetch("api/auth.php?action=login", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: u, username: u, password: p })
    })
      .then(function (r) {
        return r.text().then(function (body) {
          var data;
          try {
            data = JSON.parse(body);
          } catch (e) {
            return { ok: false, error: connectionError() };
          }
          if (!r.ok || !data.ok) {
            return { ok: false, error: data.error || "Invalid credentials." };
          }
          sessionStorage.setItem("att_user", JSON.stringify(data));
          return data;
        });
      })
      .catch(function () {
        return { ok: false, error: connectionError() };
      });
  }

  form.addEventListener("submit", function (e) {
    e.preventDefault();
    err.classList.remove("show");
    sessionStorage.removeItem("att_user");
    if (window.setSupabaseAccessToken) window.setSupabaseAccessToken(null);
    var u = user.value.trim(),
      p = pass.value;
    if (!u) {
      return fail("Enter your email address.", user);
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
        return fail(
          r.error || "Invalid credentials. Please try again.",
          user
        );
      }
      label.textContent = "Signed in as " + r.role;
      setTimeout(function () {
        window.location.href =
          r.role === "Administrator" ? "admin.html" : "teacher.html";
      }, 400);
    });
  });
})();
