const assert = require('node:assert/strict');
const { getEventListeners } = require('node:events');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { runInNewContext } = require('node:vm');

const root = join(__dirname, '..');
const read = file => readFileSync(join(root, file), 'utf8');
const manifest = JSON.parse(read('manifest.json'));
const [script] = manifest.content_scripts;
require('../settings.js');
require('../content/site.js');

test('install and update activate only eligible existing YouTube documents', async () => {
  const calls = [];
  const handlers = {};
  const event = name => ({ addListener(listener) { handlers[name] = listener; } });
  const sandbox = {
    console, importScripts() {}, stfSettings: globalThis.stfSettings,
    chrome: {
      storage: { local: { get: async () => ({}) }, onChanged: event('storage') },
      alarms: { clear() {}, onAlarm: event('alarm') },
      action: { setIcon() {} },
      runtime: {
        getManifest: () => manifest, onMessage: event('message'),
        onInstalled: event('installed'), onStartup: event('startup'),
      },
      tabs: {
        query({ url }) {
          calls.push([...url]);
          return [{ id: 1 }, { id: 2, discarded: true }, { id: 3 }, { id: 4 }, { id: 5 }];
        },
      },
      scripting: {
        async executeScript({ target, files, func, injectImmediately }) {
          calls.push([target.tabId, injectImmediately, files ?? 'check', target.documentIds?.[0]]);
          if (target.tabId === 1) throw new Error('Tab closed');
          if (func) return [{ result: target.tabId === 3, documentId: target.tabId === 4 ? 'current' : undefined }];
        },
        async insertCSS({ target, files }) {
          calls.push([target.tabId, 'style', files, target.documentIds?.[0]]);
        },
      },
    },
  };
  runInNewContext(read(manifest.background.service_worker), sandbox);
  assert.deepEqual(manifest.host_permissions, ['https://www.youtube.com/*', 'https://youtube.com/*']);
  assert.ok(manifest.permissions.includes('scripting'));
  handlers.installed({ reason: 'chrome_update' });
  handlers.startup();
  await new Promise(setImmediate);
  assert.deepEqual(calls, []);
  for (const reason of ['install', 'update']) {
    handlers.installed({ reason });
    await new Promise(setImmediate);
    assert.deepEqual(calls.shift(), manifest.host_permissions);
    assert.equal(calls.some(call => call[0] === 2), false);
    for (const id of [1, 3]) {
      assert.deepEqual(calls.filter(call => call[0] === id), [[id, true, 'check', undefined]]);
    }
    for (const id of [4, 5]) {
      const doc = id === 4 ? 'current' : undefined;
      assert.deepEqual(calls.filter(call => call[0] === id), [
        [id, true, 'check', undefined], [id, 'style', script.css, doc], [id, true, script.js, doc],
      ]);
    }
    calls.length = 0;
  }
});

test('stopping during startup prevents a late settings read from activating old filters', async () => {
  let release;
  let listener;
  const events = [];
  const stop = globalThis.stfSettings.observe({
    local: { get: () => new Promise(resolve => { release = resolve; }) },
    onChanged: {
      addListener(fn) { listener = fn; },
      removeListener(fn) { if (listener === fn) listener = null; },
    },
  }, settings => events.push(settings), error => events.push(error));
  stop();
  assert.equal(listener, null);
  release({});
  await new Promise(setImmediate);
  assert.deepEqual(events, []);
});

test('a failed settings read recovers on the next change without losing concurrent values', async () => {
  const events = [];
  let emit, complete;
  let reads = 0;
  const stop = globalThis.stfSettings.observe({
    local: {
      get() {
        if (++reads === 1) return Promise.reject(new Error('Unavailable'));
        return new Promise(resolve => { complete = resolve; });
      },
    },
    onChanged: { addListener(fn) { emit = fn; }, removeListener() {} },
  }, state => events.push([state.enabled, state.hideShorts, state.hideComments]), error => events.push(error.message));
  await new Promise(setImmediate);
  assert.deepEqual(events, ['Unavailable']);
  emit({ hideShorts: { newValue: false } }, 'local');
  emit({ hideComments: { newValue: true } }, 'local');
  assert.equal(reads, 2);
  complete({ enabled: false, hideShorts: true });
  await new Promise(setImmediate);
  assert.deepEqual(events, ['Unavailable', [false, false, true]]);
  stop();
});

function tab(previousFilters) {
  const origin = 'https://www.youtube.com';
  const actions = [];
  const data = new Map();
  let update;
  let shortcut = true;
  let observations = 0;
  const window = new EventTarget();
  const document = Object.assign(new EventTarget(), {
    documentElement: { dataset: { stfFilters: previousFilters } },
    querySelectorAll: () => [],
    querySelector: () => shortcut ? { click: () => actions.push('entry') } : null,
  });
  const sandbox = {
    Event, AbortController, document, window,
    chrome: { runtime: { id: 'test' }, storage: {} },
    performance: { getEntriesByType: () => [] },
    location: { pathname: '/results', origin, assign: path => actions.push(path) },
    sessionStorage: {
      getItem: key => data.get(key) ?? null,
      setItem: (key, value) => data.set(key, value),
      removeItem: key => data.delete(key),
    },
    stfSite: globalThis.stfSite,
    stfSettings: {
      ...globalThis.stfSettings,
      observe(_, listener) {
        update = listener;
        observations++;
        return () => { observations--; };
      },
    },
    stfShorts: { setBlocked() {} }, stfPremium: { setActive() {} }, stfPlayer: { setActive() {} },
    MutationObserver: class { observe() {} disconnect() {} },
  };
  const add = window.addEventListener.bind(window);
  let click;
  window.addEventListener = (name, handler, options) => {
    if (name === 'click') click = handler;
    add(name, handler, options);
  };
  const boot = () => runInNewContext(read(script.js.at(-1)), sandbox);
  boot();
  const configure = overrides => update({ ...globalThis.stfSettings.defaults, ...overrides });
  configure({});
  return {
    sandbox, actions, configure, boot, count: () => observations,
    removeShortcut: () => { shortcut = false; },
    click(options = {}, link = {}) {
      click({
        isTrusted: true, button: 0,
        target: { closest: () => ({ pathname: '/', origin, matches: () => true, ...link }) },
        preventDefault() { actions.push('prevent'); },
        stopImmediatePropagation() { actions.push('stop'); },
        ...options,
      });
    },
  };
}

test('the logo uses the subscription entry or a direct link and respects other navigation', () => {
  const t = tab();
  for (const options of [{ ctrlKey: true }, { button: 1 }, { shiftKey: true }, { isTrusted: false }, { defaultPrevented: true }]) {
    t.click(options);
  }
  for (const link of [{ origin: 'https://example.org' }, { target: '_blank' }, { pathname: '/feed' }, { matches: () => false }]) {
    t.click({}, link);
  }
  t.configure({ redirectHome: false });
  t.click();
  t.configure({ enabled: false });
  t.click();
  assert.deepEqual(t.actions, []);
  t.configure({});
  t.click();
  t.removeShortcut();
  t.click();
  assert.deepEqual(t.actions, ['prevent', 'stop', 'entry', 'prevent', 'stop', '/feed/subscriptions']);
});

test('Home keeps its native destination when a tab still has an older redirect handler', () => {
  const t = tab('hideShorts redirectHome');
  t.configure({ enabled: false });
  t.click({ ctrlKey: true });
  t.click({}, { pathname: '/watch' });
  assert.deepEqual(t.actions, []);
  t.click();
  assert.deepEqual(t.actions, ['stop']);
  t.configure({ redirectHome: false });
  t.click();
  assert.deepEqual(t.actions, ['stop', 'stop']);
});

test('duplicate startup is inert and only an invalidated context releases its listeners', () => {
  const t = tab();
  const { chrome, document, window, location } = t.sandbox;
  t.boot();
  window.dispatchEvent(new Event('stf:ready'));
  assert.equal(t.count(), 1);
  location.pathname = '/@Example/shorts';
  document.dispatchEvent(new Event('yt-navigate-finish'));
  const dataset = document.documentElement.dataset;
  assert.equal(dataset.stfPage, 'channel-shorts');
  assert.ok(!dataset.stfFilters.split(' ').includes('hideShorts'));
  chrome.runtime.id = undefined;
  window.dispatchEvent(new Event('stf:ready'));
  assert.equal(t.count(), 0);
  assert.equal(getEventListeners(document, 'yt-navigate-finish').length, 0);
  assert.equal(getEventListeners(window, 'click').length, 0);
  location.pathname = '/results';
  document.dispatchEvent(new Event('yt-navigate-finish'));
  assert.equal(dataset.stfPage, 'channel-shorts');
});
