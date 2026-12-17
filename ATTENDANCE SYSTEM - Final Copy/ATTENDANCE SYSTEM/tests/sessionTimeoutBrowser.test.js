'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const vm = require('vm');
const { TextDecoder } = require('util');

const timeoutScript = fs.readFileSync(
  require.resolve('../frontend/js/session-timeout.js'),
  'utf8'
);

function createHarness(storage, clock, role) {
  role = role || 'Administrator';
  const documentHandlers = {};
  const windowHandlers = {};
  const timers = [];
  const fetchCalls = [];
  const redirects = [];
  const toast = {
    textContent: '',
    classes: [],
    classList: {
      add(value) { toast.classes.push(value); },
    },
  };
  const storageArea = {
    getItem(key) {
      return storage.has(key) ? storage.get(key) : null;
    },
    setItem(key, value) {
      const oldValue = storage.has(key) ? storage.get(key) : null;
      storage.set(key, String(value));
      storage.notify(key, oldValue, String(value), window);
    },
    removeItem(key) {
      const oldValue = storage.has(key) ? storage.get(key) : null;
      storage.delete(key);
      storage.notify(key, oldValue, null, window);
    },
  };
  const sessionStorage = {
    removeItem() {},
  };
  const document = {
    hidden: false,
    getElementById(id) {
      return id === 'toast' ? toast : null;
    },
    addEventListener(name, callback) {
      documentHandlers[name] = callback;
    },
  };
  const window = {
    document,
    localStorage: storageArea,
    sessionStorage,
    location: {
      pathname: role === 'Teacher' ? '/teacher.html' : '/admin.html',
      protocol: 'http:',
      hostname: 'localhost',
      port: '3000',
      replace(path) {
        redirects.push(path);
      },
    },
    SUPABASE_CONFIG: {},
    TextDecoder,
    atob(value) {
      return Buffer.from(value, 'base64').toString('binary');
    },
    addEventListener(name, callback) {
      windowHandlers[name] = callback;
      if (name === 'storage') window.storageHandler = callback;
    },
    setTimeout(callback, delay) {
      const timer = { callback, delay, cancelled: false };
      timers.push(timer);
      return timer;
    },
    clearTimeout(timer) {
      if (timer) timer.cancelled = true;
    },
    fetch(url, options) {
      fetchCalls.push({ url, options });
      return Promise.resolve({ status: 200, ok: true });
    },
    setSupabaseAccessToken() {},
  };
  const context = {
    window,
    Date: class extends Date {
      static now() { return clock.now; }
    },
    Promise,
    console,
  };
  storage.contexts.push(window);
  vm.runInNewContext(timeoutScript, context);

  return {
    documentHandlers,
    windowHandlers,
    timers,
    fetchCalls,
    redirects,
    toast,
    window,
  };
}

function createSharedStorage() {
  const data = new Map();
  const storage = {
    contexts: [],
    has: (key) => data.has(key),
    get: (key) => data.get(key),
    set: (key, value) => data.set(key, value),
    delete: (key) => data.delete(key),
    notify(key, oldValue, newValue, source) {
      storage.contexts.forEach((context) => {
        if (context === source || !context.storageHandler) return;
        context.storageHandler({ key, oldValue, newValue });
      });
    },
  };
  return storage;
}

function setSession(storage, sessionId, issuedAt, role, authAccessToken) {
  role = role || 'Administrator';
  const tokenData = Buffer.from(JSON.stringify({
    session_id: sessionId,
    iat: issuedAt,
    role,
  })).toString('base64url');
  storage.set('att_user', JSON.stringify({
    ok: true,
    role,
    token: tokenData + '.signature',
    auth_access_token: authAccessToken || null,
    session_activity_at: issuedAt,
  }));
}

function latestActiveTimer(harness) {
  return harness.timers.slice().reverse().find((timer) => !timer.cancelled);
}

test('trusted activity synchronizes tabs and resets the exact seven-minute deadline', async () => {
  const clock = { now: 1_800_000_000_000 };
  const storage = createSharedStorage();
  setSession(storage, 'shared-session', clock.now);
  const firstTab = createHarness(storage, clock);
  const secondTab = createHarness(storage, clock);

  assert.equal(latestActiveTimer(firstTab).delay, 420_000);
  assert.equal(latestActiveTimer(secondTab).delay, 420_000);

  clock.now += 1_000;
  firstTab.documentHandlers.keydown({ type: 'keydown', isTrusted: true });

  assert.equal(storage.has('att_last_activity'), true);
  assert.equal(latestActiveTimer(secondTab).delay, 420_000);
  assert.equal(firstTab.fetchCalls.length, 1);
  assert.equal(firstTab.fetchCalls[0].url, '/api/auth/activity');
  assert.equal(firstTab.fetchCalls[0].options.method, 'POST');

  clock.now += 419_999;
  latestActiveTimer(firstTab).callback();
  assert.equal(storage.has('att_user'), true);

  clock.now += 1;
  latestActiveTimer(firstTab).callback();
  assert.equal(storage.has('att_user'), false);
  assert.equal(JSON.parse(storage.get('att_timeout_notice')).reason, 'inactivity');
  assert.match(firstTab.toast.textContent, /^Session Expired\./);
  assert.equal(secondTab.redirects[0], 'login.html');
  const redirectTimer = latestActiveTimer(firstTab);
  assert.equal(redirectTimer.delay, 1500);
  clock.now += redirectTimer.delay;
  redirectTimer.callback();
  assert.equal(firstTab.redirects.length, 1);
  assert.equal(firstTab.redirects[0], 'login.html');
});

test('synthetic events and background time do not renew the idle timer', async () => {
  const clock = { now: 1_800_000_000_000 };
  const storage = createSharedStorage();
  setSession(storage, 'single-session', clock.now);
  const tab = createHarness(storage, clock);
  const initialTimer = latestActiveTimer(tab);

  tab.documentHandlers.pointermove({ type: 'pointermove', isTrusted: false });
  assert.equal(storage.has('att_last_activity'), false);
  assert.equal(tab.fetchCalls.length, 0);

  clock.now += 420_000;
  initialTimer.callback();
  assert.equal(storage.has('att_user'), false);
  assert.equal(JSON.parse(storage.get('att_timeout_notice')).reason, 'inactivity');
});

test('Teacher timeout also expires at seven minutes and signs out Supabase', () => {
  const clock = { now: 1_800_000_000_000 };
  const storage = createSharedStorage();
  const supabaseToken = 'supabase-access-token';
  setSession(storage, 'teacher-session', clock.now, 'Teacher', supabaseToken);
  const tab = createHarness(storage, clock, 'Teacher');
  tab.window.SUPABASE_CONFIG = {
    url: 'https://supabase.example.invalid',
    key: 'public-test-key',
  };

  clock.now += 420_000;
  latestActiveTimer(tab).callback();

  assert.equal(storage.has('att_user'), false);
  assert.equal(tab.fetchCalls[0].url, 'https://supabase.example.invalid/auth/v1/logout');
  assert.equal(tab.fetchCalls[0].options.headers.Authorization, 'Bearer ' + supabaseToken);
  assert.equal(tab.toast.classes.includes('show'), true);
  const redirectTimer = latestActiveTimer(tab);
  assert.equal(redirectTimer.delay, 1500);
  clock.now += redirectTimer.delay;
  redirectTimer.callback();
  assert.equal(tab.redirects[0], 'login.html');
});
