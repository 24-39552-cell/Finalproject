/**
 * supabase-config.js — Centralized Supabase configuration and client helper.
 */
(function (global) {
  'use strict';

  var runtimeConfig = global.SUPABASE_CONFIG || {};
  var SUPABASE_URL = runtimeConfig.url || '';
  var SUPABASE_KEY = runtimeConfig.key || '';
  var accessToken = null;
  var refreshToken = null;
  var refreshInFlight = null;

  function loadRuntimeConfig() {
    if (runtimeConfig.url && runtimeConfig.key) return Promise.resolve(runtimeConfig);
    var isLocalStaticFrontend = window.location.protocol === 'file:' ||
      ((window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') &&
        (window.location.port === '5500' || window.location.port === '5501'));
    var apiBase = isLocalStaticFrontend ? 'http://localhost:3000' : '';
    return fetch(apiBase + '/api/public-config').then(function (response) {
      if (!response.ok) throw new Error('Unable to load public Supabase configuration.');
      return response.json();
    }).then(function (config) {
      if (!config || !config.url || !config.key) {
        throw new Error('The server returned incomplete public Supabase configuration.');
      }
      runtimeConfig.url = config.url;
      runtimeConfig.key = config.key;
      SUPABASE_URL = config.url;
      SUPABASE_KEY = config.key;
      return runtimeConfig;
    });
  }

  global.SUPABASE_CONFIG = runtimeConfig;
  var configReady = loadRuntimeConfig();
  global.supabaseConfigReady = configReady;

  function isJwt(token) {
    return typeof token === 'string' && token.split('.').length === 3;
  }

  function loadStoredSession() {
    try {
      return JSON.parse(localStorage.getItem('att_user') || 'null');
    } catch (e) {
      return null;
    }
  }

  global.addEventListener('storage', function (event) {
    if (event.key !== 'att_user') return;

    if (!event.newValue) {
      accessToken = null;
      refreshToken = null;
      sessionStorage.removeItem('att_user');
      sessionStorage.removeItem('att_mfa_pending');
      if (!/\/login(?:\.html)?$/.test(global.location.pathname)) {
        global.location.replace('login.html');
      }
      return;
    }

    try {
      var session = JSON.parse(event.newValue);
      var previousSession = event.oldValue ? JSON.parse(event.oldValue) : null;
      var candidate = session && (session.auth_access_token || session.token);
      accessToken = isJwt(candidate) ? candidate : null;
      refreshToken = session && session.auth_refresh_token || null;

      if (!session || !session.ok) return;

      var isLoginPage = /\/login(?:\.html)?$/.test(global.location.pathname);
      if (isLoginPage && new URLSearchParams(global.location.search).get('action') !== 'forgot') {
        if (session.role === 'Administrator') {
          global.location.replace('admin.html');
        } else if (session.role === 'Teacher') {
          global.location.replace('teacher.html');
        }
        return;
      }

      var pageRole = /\/admin(?:\.html)?$/.test(global.location.pathname)
        ? 'Administrator'
        : /\/teacher(?:\.html)?$/.test(global.location.pathname)
          ? 'Teacher'
          : null;
      if (pageRole && (session.role !== pageRole ||
          (previousSession &&
            (previousSession.user_id !== session.user_id ||
             previousSession.email !== session.email ||
             previousSession.role !== session.role)))) {
        if (session.role === 'Administrator') {
          global.location.replace('admin.html');
        } else if (session.role === 'Teacher') {
          global.location.replace('teacher.html');
        } else {
          global.location.replace('login.html');
        }
      }
    } catch (e) {
      accessToken = null;
      refreshToken = null;
    }
  });

  var storedSession = loadStoredSession();
  if (storedSession) {
    var candidate = storedSession.auth_access_token || storedSession.token || null;
    accessToken = isJwt(candidate) ? candidate : null;
    refreshToken = storedSession.auth_refresh_token || null;
  }

  global.setSupabaseAccessToken = function (token, nextRefreshToken) {
    accessToken = isJwt(token) ? token : null;
    if (arguments.length > 1) refreshToken = nextRefreshToken || null;
    else if (!token) refreshToken = null;
  };

  function verifyApplicationSession(session) {
    if (!session || typeof session.token !== 'string' || !session.token) {
      return Promise.reject(new Error('Your session expired. Sign in again.'));
    }
    var isLocalStaticFrontend = typeof global.location === 'object' &&
      (global.location.protocol === 'file:' ||
        ((global.location.hostname === 'localhost' || global.location.hostname === '127.0.0.1') &&
          (global.location.port === '5500' || global.location.port === '5501')));
    var apiBase = isLocalStaticFrontend
      ? 'http://localhost:3000'
      : '';
    return fetch(apiBase + '/api/auth/me', {
      headers: {
        'Authorization': 'Bearer ' + session.token,
        'X-Session-Token': session.token
      }
    }).then(function (response) {
      if (response.status === 401) {
        return response.clone().json().catch(function () { return {}; }).then(function (data) {
          if (data.code === 'SESSION_TIMEOUT' && global.attendanceSessionTimeout) {
            global.attendanceSessionTimeout.handleServerTimeout();
          } else {
            accessToken = null;
            refreshToken = null;
            localStorage.removeItem('att_user');
            sessionStorage.removeItem('att_mfa_pending');
            global.location.href = 'login.html';
          }
          throw new Error(data.error || 'Your session expired. Sign in again.');
        });
      }
      if (!response.ok) throw new Error('Unable to verify your sign-in session.');
      return response;
    });
  }

  function refreshSupabaseSession() {
    if (refreshInFlight) return refreshInFlight;
    var session = loadStoredSession();
    var currentRefreshToken = session && session.auth_refresh_token || refreshToken;
    if (!currentRefreshToken) {
      return Promise.reject(new Error('Your session expired. Sign in again.'));
    }

    refreshInFlight = verifyApplicationSession(session).then(function () {
      return fetch(SUPABASE_URL + '/auth/v1/token?grant_type=refresh_token', {
        method: 'POST',
        headers: {
          'apikey': SUPABASE_KEY,
          'Authorization': 'Bearer ' + SUPABASE_KEY,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ refresh_token: currentRefreshToken })
      });
    }).then(function (response) {
      return response.json().catch(function () { return {}; }).then(function (data) {
        if (!response.ok || !data.access_token || !data.refresh_token) {
          throw new Error(data.msg || data.message || 'Your session expired. Sign in again.');
        }
        accessToken = data.access_token;
        refreshToken = data.refresh_token;
        if (session) {
          session.auth_access_token = data.access_token;
          session.auth_refresh_token = data.refresh_token;
          if (!session.token || String(session.token).split('.').length !== 2) {
            session.token = data.access_token;
          }
          session.auth_expires_at = Date.now() + (Number(data.expires_in) || 3600) * 1000;
          localStorage.setItem('att_user', JSON.stringify(session));
        }
        return data.access_token;
      });
    }).finally(function () {
      refreshInFlight = null;
    });
    return refreshInFlight;
  }

  function sendRequest(url, options, retryAfterRefresh) {
    options = options || {};
    var reqHeaders = options.headers || {};
    var explicitAuth = reqHeaders.Authorization || reqHeaders.authorization;
    var validToken = null;

    if (explicitAuth && typeof explicitAuth === 'string') {
      var match = explicitAuth.match(/^Bearer\s+(.+)$/i);
      var candidate = match ? match[1].trim() : explicitAuth.trim();
      if (isJwt(candidate)) {
        validToken = candidate;
      }
    }
    if (!validToken && isJwt(accessToken)) {
      validToken = accessToken;
    }

    var headers = Object.assign({
      'apikey': SUPABASE_KEY,
      'Content-Type': 'application/json',
      'Prefer': 'return=representation'
    }, reqHeaders);

    headers.Authorization = 'Bearer ' + (validToken || SUPABASE_KEY);

    return fetch(url, {
      method: options.method || 'GET',
      headers: headers,
      body: options.body ? (typeof options.body === 'string' ? options.body : JSON.stringify(options.body)) : undefined
    }).then(function (response) {
      if (response.status === 401 && retryAfterRefresh && refreshToken) {
        return response.clone().json().catch(function () { return {}; }).then(function (error) {
          var message = String(error.message || error.msg || error.error_description || '');
          if (!/jwt expired|token.*expired|invalid jwt/i.test(message)) return response;
          return refreshSupabaseSession().then(function () {
            return sendRequest(url, options, false);
          });
        });
      }
      return response;
    });
  }

  function decodeResponse(response) {
    if (!response.ok) {
      return response.json().catch(function () { return { message: 'HTTP ' + response.status }; }).then(function (err) {
        throw new Error(err.message || err.error || ('Request failed: ' + response.status));
      });
    }
    var ct = response.headers.get('content-type') || '';
    return ct.indexOf('json') >= 0 ? response.json() : response.text();
  }

  global.supabaseAuthFetch = function (endpoint, options) {
    return configReady.then(function () {
      options = options || {};
      var url = endpoint.indexOf('http') === 0 ? endpoint : SUPABASE_URL + endpoint;
      return sendRequest(url, options, true).then(decodeResponse);
    });
  };

  /**
   * Universal fetch wrapper for Supabase PostgREST endpoints.
   * Works in browser without external dependencies.
   */
  global.supabaseFetch = function (endpoint, options) {
    return configReady.then(function () {
      options = options || {};
      var url = endpoint.indexOf('http') === 0 ? endpoint : SUPABASE_URL + '/rest/v1/' + endpoint.replace(/^\//, '');
      return sendRequest(url, options, true).then(decodeResponse);
    });
  };

  /* ---- Cryptographic Helpers & Password Validation ---- */
  function fallbackSha256(ascii) {
    function rightRotate(value, amount) {
      return (value >>> amount) | (value << (32 - amount));
    }
    var mathPow = Math.pow;
    var maxWord = mathPow(2, 32);
    var lengthProperty = 'length';
    var i, j;
    var result = '';
    var words = [];
    var asciiBitLength = ascii[lengthProperty] * 8;
    var hash = [];
    var k = [];
    var primeCounter = 0;
    var isComposite = {};
    for (var candidate = 2; primeCounter < 64; candidate++) {
      if (!isComposite[candidate]) {
        for (i = 0; i < 313; i += candidate) {
          isComposite[i] = candidate;
        }
        hash[primeCounter] = (mathPow(candidate, 0.5) * maxWord) | 0;
        k[primeCounter++] = (mathPow(candidate, 1 / 3) * maxWord) | 0;
      }
    }
    ascii += '\x80';
    while ((ascii[lengthProperty] % 64) - 56) ascii += '\x00';
    for (i = 0; i < ascii[lengthProperty]; i++) {
      j = ascii.charCodeAt(i);
      if (j >> 8) return '';
      words[i >> 2] |= j << ((3 - (i % 4)) * 8);
    }
    words[words[lengthProperty]] = (asciiBitLength / maxWord) | 0;
    words[words[lengthProperty]] = asciiBitLength;
    for (j = 0; j < words[lengthProperty];) {
      var w = words.slice(j, (j += 16));
      var oldHash = hash.slice(0);
      for (i = 0; i < 64; i++) {
        var w15 = w[i - 15], w2 = w[i - 2];
        var s0 = rightRotate(w15, 7) ^ rightRotate(w15, 18) ^ (w15 >>> 3);
        var s1 = rightRotate(w2, 17) ^ rightRotate(w2, 19) ^ (w2 >>> 10);
        w[i] = i < 16 ? w[i] : (w[i - 16] + s0 + w[i - 7] + s1) | 0;
        var s1_maj = rightRotate(hash[0], 2) ^ rightRotate(hash[0], 13) ^ rightRotate(hash[0], 22);
        var maj = (hash[0] & hash[1]) ^ (hash[0] & hash[2]) ^ (hash[1] & hash[2]);
        var t2 = (s1_maj + maj) | 0;
        var s0_ch = rightRotate(hash[4], 6) ^ rightRotate(hash[4], 11) ^ rightRotate(hash[4], 25);
        var ch = (hash[4] & hash[5]) ^ (~hash[4] & hash[6]);
        var t1 = (hash[7] + s0_ch + ch + k[i] + w[i]) | 0;
        hash = [(t1 + t2) | 0].concat(hash);
        hash[4] = (hash[4] + t1) | 0;
      }
      for (i = 0; i < 8; i++) {
        hash[i] = (hash[i] + oldHash[i]) | 0;
      }
    }
    for (i = 0; i < 8; i++) {
      for (j = 3; j + 1; j--) {
        var b = (hash[i] >> (j * 8)) & 255;
        result += ((b < 16 ? '0' : '') + b.toString(16));
      }
    }
    return result;
  }

  global.sha256Hex = function (str) {
    if (typeof str !== 'string') str = String(str || '');
    if (typeof crypto !== 'undefined' && crypto.subtle && typeof TextEncoder !== 'undefined') {
      try {
        var buffer = new TextEncoder().encode(str);
        return crypto.subtle.digest('SHA-256', buffer).then(function (hash) {
          return Array.prototype.map.call(new Uint8Array(hash), function (x) {
            return ('0' + x.toString(16)).slice(-2);
          }).join('');
        }).catch(function () {
          return fallbackSha256(str);
        });
      } catch (e) {
        // Fall back to pure JS
      }
    }
    return Promise.resolve(fallbackSha256(str));
  };

  global.evaluatePasswordCriteria = function (pwd) {
    var p = String(pwd || '');
    return {
      len: p.length >= 8,
      upper: /[A-Z]/.test(p),
      lower: /[a-z]/.test(p),
      num: /[0-9]/.test(p),
      special: /[!@#$%^&*()_+\-=\[\]{};':"\\|,.<>\/?`~]/.test(p),
      space: p.length > 0 && !/\s/.test(p)
    };
  };

  global.getPasswordStrength = function (pwd, evalRes) {
    var p = String(pwd || '');
    if (!p) {
      return { score: 0, label: 'None', className: '' };
    }
    evalRes = evalRes || global.evaluatePasswordCriteria(p);

    if (!evalRes.space) {
      return { score: 1, label: 'Weak', className: 'weak' };
    }

    var score = 0;
    if (evalRes.len) score++;
    if (evalRes.upper) score++;
    if (evalRes.lower) score++;
    if (evalRes.num) score++;
    if (evalRes.special) score++;

    // All requirements satisfied -> Strong
    if (evalRes.len && evalRes.upper && evalRes.lower && evalRes.num && evalRes.special && evalRes.space) {
      return { score: 3, label: 'Strong', className: 'strong' };
    }

    // Minimum length met and at least 3 complexity rules met -> Medium
    if (evalRes.len && score >= 3) {
      return { score: 2, label: 'Medium', className: 'medium' };
    }

    // Otherwise -> Weak
    return { score: 1, label: 'Weak', className: 'weak' };
  };

  global.validateTeacherPassword = function (pwd, confirmPwd) {
    if (!pwd) {
      return { valid: false, error: 'Password is required.', field: 'password' };
    }
    if (/\s/.test(pwd)) {
      return { valid: false, error: 'Password must not contain any spaces.', field: 'password', rule: 'space' };
    }
    if (pwd.length < 8) {
      return { valid: false, error: 'Password must be at least 8 characters long.', field: 'password', rule: 'len' };
    }
    if (!/[A-Z]/.test(pwd)) {
      return { valid: false, error: 'Password must contain at least one uppercase letter (A–Z).', field: 'password', rule: 'upper' };
    }
    if (!/[a-z]/.test(pwd)) {
      return { valid: false, error: 'Password must contain at least one lowercase letter (a–z).', field: 'password', rule: 'lower' };
    }
    if (!/[0-9]/.test(pwd)) {
      return { valid: false, error: 'Password must contain at least one number (0–9).', field: 'password', rule: 'num' };
    }
    if (!/[!@#$%^&*()_+\-=\[\]{};':"\\|,.<>\/?`~]/.test(pwd)) {
      return { valid: false, error: 'Password must contain at least one special character (e.g., !, @, #, $, %).', field: 'password', rule: 'special' };
    }
    if (confirmPwd === undefined || confirmPwd === '') {
      return { valid: false, error: 'Please confirm your password.', field: 'confirm_password' };
    }
    if (pwd !== confirmPwd) {
      return { valid: false, error: 'Password and Confirm Password fields must match.', field: 'confirm_password' };
    }
    return { valid: true };
  };

  configReady.then(function () {
    console.log('✓ Supabase Client initialized for:', SUPABASE_URL);
  }).catch(function (error) {
    console.error('[Supabase Config Error]', error.message);
  });
})(window);
