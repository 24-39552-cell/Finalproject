'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const emailService = require('../backend/services/emailService');

const message = {
  to: 'recipient@example.test',
  subject: 'Relay test',
  text: 'Test message',
  html: '<p>Test message</p>',
};

function response(status, body, contentType = 'application/json', location = '') {
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: {
      get(name) {
        if (name.toLowerCase() === 'content-type') return contentType;
        if (name.toLowerCase() === 'location') return location;
        return null;
      },
    },
    async text() {
      return body;
    },
  };
}

test('relay reports the exact missing environment variable names', async () => {
  await assert.rejects(
    emailService.sendEmail(message, { EMAIL_PROVIDER: 'relay' }),
    (error) => {
      assert.equal(error.code, 'EMAIL_NOT_CONFIGURED');
      assert.equal(error.provider, 'relay');
      assert.deepEqual(error.missingVariables, ['GMAIL_RELAY_URL', 'GMAIL_RELAY_SECRET']);
      assert.equal(error.reason, 'missing GMAIL_RELAY_URL, GMAIL_RELAY_SECRET');
      return true;
    }
  );
});

test('relay follows the Apps Script content redirect with a GET and parses JSON', async (t) => {
  const originalFetch = global.fetch;
  t.after(() => {
    global.fetch = originalFetch;
  });
  const requests = [];
  global.fetch = async (url, options) => {
    requests.push({ url: String(url), options });
    if (requests.length === 1) {
      return response(
        302,
        '',
        'text/html',
        'https://script.googleusercontent.com/macros/echo?content=opaque'
      );
    }
    return response(200, '{"ok":true}');
  };

  const result = await emailService.sendEmail(message, {
    EMAIL_PROVIDER: 'relay',
    GMAIL_RELAY_URL: 'https://script.google.com/macros/s/DEPLOYMENT_ID/exec',
    GMAIL_RELAY_SECRET: 'test-only-secret',
  });

  assert.deepEqual(result, { provider: 'relay' });
  assert.equal(requests.length, 2);
  assert.equal(requests[0].options.method, 'POST');
  assert.equal(requests[0].options.redirect, 'manual');
  assert.deepEqual(JSON.parse(requests[0].options.body), {
    secret: 'test-only-secret',
    to: message.to,
    subject: message.subject,
    body: message.text,
    html: message.html,
  });
  assert.equal(requests[1].options.method, 'GET');
  assert.equal(new URL(requests[1].url).hostname, 'script.googleusercontent.com');
});

test('relay reports HTTP status without including response content or URL', async (t) => {
  const originalFetch = global.fetch;
  t.after(() => {
    global.fetch = originalFetch;
  });
  global.fetch = async () => response(401, '<html>secret response</html>', 'text/html');

  await assert.rejects(
    emailService.sendEmail(message, {
      EMAIL_PROVIDER: 'relay',
      GMAIL_RELAY_URL: 'https://script.google.com/macros/s/DEPLOYMENT_ID/exec?token=private',
      GMAIL_RELAY_SECRET: 'test-only-secret',
    }),
    (error) => {
      assert.equal(error.code, 'EMAIL_REJECTED');
      assert.equal(error.responseCode, 401);
      assert.equal(error.reason, 'relay returned HTTP 401');
      assert.doesNotMatch(error.reason, /private|secret response|https:/i);
      return true;
    }
  );
});

test('relay identifies an HTML response instead of reporting a generic rejection', async (t) => {
  const originalFetch = global.fetch;
  t.after(() => {
    global.fetch = originalFetch;
  });
  global.fetch = async () => response(200, '<html>private response</html>', 'text/html');

  await assert.rejects(
    emailService.sendEmail(message, {
      EMAIL_PROVIDER: 'relay',
      GMAIL_RELAY_URL: 'https://script.google.com/macros/s/DEPLOYMENT_ID/exec',
      GMAIL_RELAY_SECRET: 'test-only-secret',
    }),
    (error) => {
      assert.equal(error.code, 'EMAIL_REJECTED');
      assert.equal(error.reason, 'relay returned HTML instead of JSON');
      assert.doesNotMatch(error.reason, /private response|https:/i);
      return true;
    }
  );
});

test('relay identifies an unauthorized Apps Script JSON response safely', async (t) => {
  const originalFetch = global.fetch;
  t.after(() => {
    global.fetch = originalFetch;
  });
  global.fetch = async () => response(200, '{"ok":false,"error":"Unauthorized."}');

  await assert.rejects(
    emailService.sendEmail(message, {
      EMAIL_PROVIDER: 'relay',
      GMAIL_RELAY_URL: 'https://script.google.com/macros/s/DEPLOYMENT_ID/exec',
      GMAIL_RELAY_SECRET: 'test-only-secret',
    }),
    (error) => {
      assert.equal(error.reason, 'relay rejected request as unauthorized; check GMAIL_RELAY_SECRET and RELAY_SECRET');
      return true;
    }
  );
});
