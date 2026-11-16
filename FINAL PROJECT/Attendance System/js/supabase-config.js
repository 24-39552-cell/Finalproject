/**
 * supabase-config.js — Centralized Supabase configuration and client helper.
 */
(function (global) {
  'use strict';

  var SUPABASE_URL = 'https://gkrpmhltitswdwcpjyem.supabase.co';
  var SUPABASE_KEY = 'sb_publishable_-iNrmwr-Ze4ey9qqsS11AQ_dh0QJDOk';
  var accessToken = null;
  var refreshToken = null;
  var refreshInFlight = null;

  function isJwt(token) {
    return typeof token === 'string' && token.split('.').length === 3;
  }

  function loadStoredSession() {
    try {
      return JSON.parse(sessionStorage.getItem('att_user') || 'null');
    } catch (e) {
      return null;
    }
  }

  var storedSession = loadStoredSession();
  if (storedSession) {
    var candidate = storedSession.auth_access_token || storedSession.token || null;
    accessToken = isJwt(candidate) ? candidate : null;
    refreshToken = storedSession.auth_refresh_token || null;
  }

  // Core configuration object
  global.SUPABASE_CONFIG = {
    url: SUPABASE_URL,
    key: SUPABASE_KEY
  };

  global.setSupabaseAccessToken = function (token, nextRefreshToken) {
    accessToken = isJwt(token) ? token : null;
    if (arguments.length > 1) refreshToken = nextRefreshToken || null;
    else if (!token) refreshToken = null;
  };

  function refreshSupabaseSession() {
    if (refreshInFlight) return refreshInFlight;
    var session = loadStoredSession();
    var currentRefreshToken = session && session.auth_refresh_token || refreshToken;
    if (!currentRefreshToken) {
      return Promise.reject(new Error('Your session expired. Sign in again.'));
    }

    refreshInFlight = fetch(SUPABASE_URL + '/auth/v1/token?grant_type=refresh_token', {
      method: 'POST',
      headers: {
        'apikey': SUPABASE_KEY,
        'Authorization': 'Bearer ' + SUPABASE_KEY,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ refresh_token: currentRefreshToken })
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
          session.token = data.access_token;
          session.auth_expires_at = Date.now() + (Number(data.expires_in) || 3600) * 1000;
          sessionStorage.setItem('att_user', JSON.stringify(session));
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
    options = options || {};
    var url = endpoint.indexOf('http') === 0 ? endpoint : SUPABASE_URL + endpoint;
    return sendRequest(url, options, true).then(decodeResponse);
  };

  /**
   * Universal fetch wrapper for Supabase PostgREST endpoints.
   * Works in browser without external dependencies.
   */
  global.supabaseFetch = function (endpoint, options) {
    options = options || {};
    var url = endpoint.indexOf('http') === 0 ? endpoint : SUPABASE_URL + '/rest/v1/' + endpoint.replace(/^\//, '');
    return sendRequest(url, options, true).then(decodeResponse);
  };

  console.log('✓ Supabase Client initialized for:', SUPABASE_URL);
})(window);
