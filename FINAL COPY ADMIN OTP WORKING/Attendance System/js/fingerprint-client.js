(function (global) {
  'use strict';

  global.fingerprintApi = function (path, options) {
    options = options || {};
    var session = {};
    try {
      session = JSON.parse(sessionStorage.getItem('att_user') || '{}');
    } catch (e) {
      session = {};
    }

    var headers = Object.assign({}, options.headers || {});
    var token = session.token || session.auth_access_token;
    if (token) headers.Authorization = 'Bearer ' + token;
    if (options.body && !headers['Content-Type']) headers['Content-Type'] = 'application/json';

    function sendRequest(requestHeaders) {
      var timeoutMs = Number(options.timeoutMs) || (path === 'device-status' ? 2000 : 10000);
      var controller = typeof global.AbortController === 'function'
        ? new global.AbortController()
        : null;
      var timedOut = false;
      var timeoutId = controller
        ? global.setTimeout(function () {
          timedOut = true;
          controller.abort();
        }, timeoutMs)
        : null;
      var requestOptions = Object.assign({}, options, {
        credentials: 'same-origin',
        headers: requestHeaders,
        signal: controller ? controller.signal : options.signal
      });

      return global.fetch('/api/fingerprint/' + path, requestOptions).then(function (response) {
        return response.json().catch(function () { return {}; }).then(function (data) {
          if (!response.ok) return { response: response, data: data };
          return { response: response, data: data };
        });
      }).then(function (result) {
        if (timeoutId !== null) global.clearTimeout(timeoutId);
        return result;
      }, function (error) {
        if (timeoutId !== null) global.clearTimeout(timeoutId);
        if (timedOut) {
          throw new Error('Fingerprint API request timed out after ' + timeoutMs + ' ms.');
        }
        throw error;
      });
    }

    return sendRequest(headers).then(function (first) {
      if (first.response.ok) return first.data;
      if (first.response.status !== 401 || typeof window.supabaseAuthFetch !== 'function') {
        throw new Error(first.data.error || 'Fingerprint request failed (' + first.response.status + ').');
      }
      return window.supabaseAuthFetch('/auth/v1/user').then(function () {
        var refreshed = {};
        try {
          refreshed = JSON.parse(sessionStorage.getItem('att_user') || '{}');
        } catch (e) {}
        var retryHeaders = Object.assign({}, headers);
        var refreshedToken = refreshed.auth_access_token || refreshed.token;
        if (refreshedToken) retryHeaders.Authorization = 'Bearer ' + refreshedToken;
        return sendRequest(retryHeaders);
      }).then(function (retry) {
        if (!retry.response.ok) {
          throw new Error(retry.data.error || 'Your session expired. Sign in again.');
        }
        return retry.data;
      });
    });
  };

  global.startFingerprintScanPolling = function (onEvent, onError, options, onConnected) {
    options = options || {};
    var cursor = options.since || new Date(Date.now() - 10000).toISOString();
    var intervalMs = Number(options.intervalMs) || 3000;
    var sectionQuery = options.sectionId
      ? '&section_id=' + encodeURIComponent(options.sectionId)
      : '';
    var seen = Object.create(null);
    var stopped = false;
    var timer = null;
    var reportedError = false;
    var retryCount = 0;

    function schedulePoll(delay) {
      if (!stopped) timer = setTimeout(poll, delay);
    }

    function poll() {
      if (stopped) return;
      if (!document.hidden) {
        global.fingerprintApi('scan-events?since=' + encodeURIComponent(cursor) + sectionQuery).then(function (result) {
          reportedError = false;
          retryCount = 0;
          if (onConnected) onConnected();
          (result.events || []).forEach(function (event) {
            if (event.created_at && event.created_at > cursor) cursor = event.created_at;
            var eventKey = String(event.event_id || '');
            var stateKey = String(event.status || '') + '|' + JSON.stringify(event.response || {});
            if (seen[eventKey] === stateKey) return;
            seen[eventKey] = stateKey;
            onEvent(event);
          });
          var ids = Object.keys(seen);
          if (ids.length > 100) ids.slice(0, ids.length - 100).forEach(function (id) { delete seen[id]; });
        }).catch(function (error) {
          if (!reportedError && onError) onError(error);
          reportedError = true;
          retryCount++;
        }).then(function () {
          var delay = reportedError
            ? Math.min(intervalMs * Math.pow(2, retryCount), 30000)
            : intervalMs;
          schedulePoll(delay);
        });
      } else {
        schedulePoll(intervalMs);
      }
    }

    poll();
    return function () {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  };

  global.startFingerprintDeviceStatusPolling = function (onStatus, onError, intervalMs) {
    var delay = Number(intervalMs) || 5000;
    var stopped = false;
    var timer = null;
    var retryCount = 0;
    var reportedError = false;

    function poll() {
      if (stopped) return;
      if (document.hidden) {
        timer = setTimeout(poll, delay);
        return;
      }

      global.fingerprintApi('device-status').then(function (result) {
        retryCount = 0;
        reportedError = false;
        if (onStatus) onStatus(result.devices || []);
      }).catch(function (error) {
        if (!reportedError && onError) onError(error);
        reportedError = true;
        retryCount++;
      }).then(function () {
        if (stopped) return;
        var nextDelay = reportedError
          ? Math.min(delay * Math.pow(2, retryCount), 30000)
          : delay;
        timer = setTimeout(poll, nextDelay);
      });
    }

    poll();
    return function () {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  };
})(window);
