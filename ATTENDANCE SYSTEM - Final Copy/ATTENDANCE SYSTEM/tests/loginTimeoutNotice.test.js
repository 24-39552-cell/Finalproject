const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const loginScriptPath = path.resolve(__dirname, '../frontend/js/login.js');
const loginScriptSource = fs.readFileSync(loginScriptPath, 'utf8');

function createSharedLocalStorage() {
  const map = new Map();
  const listeners = [];
  return {
    map,
    listeners,
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      const oldValue = map.has(key) ? map.get(key) : null;
      const nextValue = String(value);
      map.set(key, nextValue);
      for (const listener of listeners) {
        listener({ key, oldValue, newValue: nextValue });
      }
    },
    removeItem(key) {
      const oldValue = map.has(key) ? map.get(key) : null;
      map.delete(key);
      for (const listener of listeners) {
        listener({ key, oldValue, newValue: null });
      }
    },
  };
}

function createTabSessionStorage(initial = new Map()) {
  const map = new Map(initial);
  return {
    map,
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      map.set(key, String(value));
    },
    removeItem(key) {
      map.delete(key);
    },
  };
}

function createElement(id) {
  const classes = new Set();
  const listeners = new Map();
  const attrs = new Map();
  return {
    id,
    value: '',
    type: id === 'pass' ? 'password' : 'text',
    textContent: '',
    hidden: id === 'error-title',
    disabled: false,
    open: false,
    classList: {
      add(name) { classes.add(name); },
      remove(name) { classes.delete(name); },
      contains(name) { return classes.has(name); },
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    dispatchEvent(type, event = {}) {
      for (const fn of listeners.get(type) || []) {
        fn({ preventDefault() {}, target: this, ...event });
      }
    },
    setAttribute(k, v) { attrs.set(k, String(v)); },
    removeAttribute(k) { attrs.delete(k); },
    focus() {},
    querySelectorAll() { return []; },
  };
}

function loadLoginTab(localStorage, sessionStorage = createTabSessionStorage()) {
  const elements = new Map([
    ['login', createElement('login')],
    ['user', createElement('user')],
    ['pass', createElement('pass')],
    ['error', createElement('error')],
    ['error-text', createElement('error-text')],
    ['error-title', createElement('error-title')],
    ['submit', createElement('submit')],
    ['label', createElement('label')],
    ['toggle', createElement('toggle')],
  ]);

  const windowListeners = new Map();
  const windowObj = {
    location: { pathname: '/login.html', search: '' },
    localStorage,
    sessionStorage,
    addEventListener(type, fn) {
      if (!windowListeners.has(type)) windowListeners.set(type, []);
      windowListeners.get(type).push(fn);
      if (type === 'storage') localStorage.listeners.push(fn);
    },
    fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve({ locked: false }) }),
    URLSearchParams,
    setInterval,
    clearInterval,
  };

  const documentObj = {
    getElementById(id) {
      return elements.get(id) || null;
    },
    querySelector() { return null; },
  };

  const context = {
    window: windowObj,
    document: documentObj,
    localStorage,
    sessionStorage,
    fetch: windowObj.fetch,
    URLSearchParams,
    setInterval,
    clearInterval,
    Date,
    console,
  };

  vm.runInNewContext(loginScriptSource, context);

  return {
    elements,
    sessionStorage,
    isBannerVisible() {
      return elements.get('error').classList.contains('show');
    },
    titleText() {
      return elements.get('error-title').textContent;
    },
    bodyText() {
      return elements.get('error-text').textContent;
    },
    refresh() {
      return loadLoginTab(localStorage, createTabSessionStorage(sessionStorage.map));
    },
  };
}

test('Session Expired notice persists across tabs, dismisses per tab on refresh, and clears on new login attempt', () => {
  const localStorage = createSharedLocalStorage();

  // 1. Open login page without previous timeout -> no message
  const cleanTab = loadLoginTab(localStorage);
  assert.equal(cleanTab.isBannerVisible(), false);

  // 2. Simulate 7-minute timeout notice written by session-timeout.js before redirect
  localStorage.setItem('att_timeout_notice', JSON.stringify({
    id: 'sess-1:1800000420000',
    reason: 'inactivity',
    timestamp: 1800000420000,
    session_id: 'sess-1',
  }));

  // Tab 1 lands on login.html -> message appears with exact copy
  const tab1 = loadLoginTab(localStorage);
  assert.equal(tab1.isBannerVisible(), true);
  assert.equal(tab1.titleText(), 'Session Expired');
  assert.equal(
    tab1.bodyText(),
    'Your session has expired due to prolonged inactivity. For your security, you have been automatically logged out. Please log in again to continue.'
  );

  // Tab 2 opens login.html in the same browser -> message also appears
  const tab2 = loadLoginTab(localStorage);
  assert.equal(tab2.isBannerVisible(), true);
  assert.equal(tab2.titleText(), 'Session Expired');

  // Opening Tab 2 did not clear the message in Tab 1
  assert.equal(tab1.isBannerVisible(), true);

  // Refresh Tab 1 -> message disappears in Tab 1, remains in Tab 2
  const tab1Refreshed = tab1.refresh();
  assert.equal(tab1Refreshed.isBannerVisible(), false);
  assert.equal(tab2.isBannerVisible(), true);

  // Refresh Tab 2 -> message disappears in Tab 2
  const tab2Refreshed = tab2.refresh();
  assert.equal(tab2Refreshed.isBannerVisible(), false);

  // New timeout -> Tab 3 opens and sees it, then starts typing -> clears across tabs
  localStorage.setItem('att_timeout_notice', JSON.stringify({
    id: 'sess-2:1800000999000',
    reason: 'inactivity',
    timestamp: 1800000999000,
    session_id: 'sess-2',
  }));
  const tab3 = loadLoginTab(localStorage);
  const tab4 = loadLoginTab(localStorage);
  assert.equal(tab3.isBannerVisible(), true);
  assert.equal(tab4.isBannerVisible(), true);

  // User starts typing in Tab 3 -> clears shared notice and hides in both Tab 3 and Tab 4
  tab3.elements.get('user').value = 'teacher@school.edu';
  tab3.elements.get('user').dispatchEvent('input');
  assert.equal(tab3.isBannerVisible(), false);
  assert.equal(tab4.isBannerVisible(), false);
  assert.equal(localStorage.getItem('att_timeout_notice'), null);
});
