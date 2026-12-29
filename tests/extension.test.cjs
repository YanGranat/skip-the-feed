const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { runInNewContext } = require('node:vm');

const root = join(__dirname, '..');
const manifest = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8'));
for (const script of manifest.content_scripts[0].js.slice(0, -1)) require(join(root, script));
const { defaults, features, groups, languages, normalize, languageFor, observe, pauseState } = globalThis.stfSettings;
const contentModules = {
  Event, AbortController,
  stfSite: globalThis.stfSite,
  stfShorts: { setBlocked() {} },
  stfPremium: { setActive() {} },
  stfPlayer: { setActive() {} },
};
const { destinationFor, pageFor, redirectAttempt, autoplayOn, isSubscriptionHighlightTitle, guideFilterFor } = globalThis.stfSite;

test('the default view starts in subscriptions and keeps normal navigation available', () => {
  assert.equal(destinationFor('/', defaults), '/feed/subscriptions');
  assert.equal(defaults.hideSubscriptions, false);
  assert.equal(defaults.hideWatchSidebar, false);
  assert.equal(defaults.disableAutoplay, true);
  assert.equal(normalize({ disableAutoplay: false }).disableAutoplay, false);
  assert.equal(destinationFor('/', { ...defaults, enabled: false }), null);
  assert.equal(destinationFor('/', { ...defaults, redirectHome: false }), null);
  for (const path of ['/feed/subscriptions', '/results', '/watch', '/shorts/a', '/@Example', '/live/a']) {
    assert.equal(destinationFor(path, defaults), null, path);
  }
  assert.equal(pageFor('/live/a'), 'watch');
  assert.equal(pageFor('/results'), 'search');
  assert.equal(pageFor('/feed/subscriptions'), 'subscriptions');
  assert.equal(pageFor('/feed/subscriptions/'), 'subscriptions');
});

test('subscription highlights are hidden by default and can be shown', () => {
  assert.equal(normalize({}).hideSubscriptionHighlights, true);
  assert.equal(normalize({ hideSubscriptionHighlights: false }).hideSubscriptionHighlights, false);
});

test('subscription highlights require a known section heading', () => {
  for (const title of ['Most relevant', 'Relevanteste', '  Самые\u00a0актуальные ', 'Lo más relevante', 'Найактуальніші']) {
    assert.equal(isSubscriptionHighlightTitle(title), true, title);
  }
  for (const title of ['Latest', 'Most relevant songs', 'Relevanteste Videos', 'Shorts', '']) {
    assert.equal(isSubscriptionHighlightTitle(title), false, title);
  }
});

test('guide filters distinguish YouTube categories, products and report history', () => {
  const paths = {
    hideExplore: [
      '/feed/storefront?bp=example', '/channel/UC-9-kyTW8ZkZNDHQJ6FgpwQ', '/channel/UC4R8DWoMoI7CAwX8_LjQHig',
      '/gaming', '/playables', '/channel_memberships', '/feed/trending', '/feed/explore',
    ],
    hideMore: [
      '/premium', '/labs', '/paid_memberships', 'https://music.youtube.com/', 'https://www.youtubekids.com/',
      '/redirect?q=https%3A%2F%2Fyoutubekids.com%2F',
    ],
    hideReportHistory: ['/reporthistory', 'https://www.youtube.com/reporthistory/?hl=en'],
    hideSubscriptions: ['/feed/subscriptions', '/feed/channels', '/feed/subscriptions/?hl=es'],
  };
  for (const [filter, links] of Object.entries(paths)) {
    for (const href of links) assert.equal(guideFilterFor(href), filter, href);
  }
  for (const href of [null, '', '/feed/subscriptions-other', '/feed/channels-other', '/channel/example', '/new',
    '/watch?v=example', '/reporthistory-other', 'https://example.org/labs', '/redirect?q=https://example.org/']) {
    assert.equal(guideFilterFor(href), undefined, href);
  }
});

test('a sidebar group stays visible until every navigation item is hidden', () => {
  const script = readFileSync(join(root, manifest.content_scripts[0].js.at(-1)), 'utf8');
  const entry = href => ({
    matches: () => false,
    querySelector: () => null,
    getAttribute: () => href,
  });
  const items = [entry('/reporthistory')];
  const attributes = new Map();
  const group = {
    isConnected: true,
    matches: selector => selector.includes('ytd-guide-section-renderer'),
    querySelectorAll: () => items,
    getAttribute: name => attributes.get(name),
    setAttribute: (name, value) => attributes.set(name, value),
    removeAttribute: name => attributes.delete(name),
  };
  let updateSettings;
  let changed;
  const frames = [];
  runInNewContext(script, {
    ...contentModules,
    stfSettings: { features, pauseState, observe: (_, listener) => { updateSettings = listener; } },
    chrome: { storage: {} },
    document: {
      documentElement: { dataset: {} },
      querySelectorAll: () => [group],
      addEventListener() {},
    },
    window: { dispatchEvent() {}, addEventListener() {} },
    location: { pathname: '/feed/history' },
    performance: { getEntriesByType: () => [] },
    sessionStorage: { getItem: () => null },
    requestAnimationFrame(callback) { return frames.push(callback); },
    MutationObserver: class {
      constructor(callback) { this.callback = callback; }
      observe() { changed = this.callback; }
      disconnect() {}
    },
  });
  const refresh = () => {
    changed([{ target: { closest: () => group }, addedNodes: [], removedNodes: [] }]);
    frames.shift()();
  };
  const marker = 'data-stf-hidden-block';
  const settings = { ...defaults, hideReportHistory: true };
  updateSettings(settings);
  assert.equal(attributes.get(marker), 'hideReportHistory');
  items.push(entry('/account'), entry(null));
  refresh();
  assert.ok(!attributes.has(marker));
  items.splice(1, 1);
  refresh();
  assert.ok(!attributes.has(marker));
  items[1] = entry('/labs');
  refresh();
  assert.ok(!attributes.has(marker));
  updateSettings({ ...settings, hideMore: true });
  assert.ok(attributes.has(marker));
  updateSettings({ ...settings, enabled: false });
  assert.ok(!attributes.has(marker));
});

test('a direct Home entry has one retry while an immediate bounce remains bounded', () => {
  const first = redirectAttempt(4000, null, true);
  assert.deepEqual(first, { time: 4000, retried: false });
  assert.equal(redirectAttempt(4001, first, false), null);
  const retry = redirectAttempt(4001, first, true);
  assert.deepEqual(retry, { time: 4001, retried: true });
  assert.equal(redirectAttempt(4002, retry, true), null);
  for (const invalid of [{ time: null, retried: false }, { time: '4000', retried: false }, { time: 4000 }]) {
    assert.deepEqual(redirectAttempt(4002, invalid, false), { time: 4002, retried: false });
  }
  assert.equal(redirectAttempt(6501, retry, false), null);
  assert.equal(redirectAttempt(6501, retry, true).retried, false);
  assert.equal(redirectAttempt(3999, first, false).time, 3999);
});

test('Home redirects only after its attempt can be recorded across navigation', () => {
  const script = readFileSync(join(root, manifest.content_scripts[0].js.at(-1)), 'utf8');
  for (const denied of ['read', 'write', null]) {
    const dataset = {};
    const destinations = [];
    const records = new Map();
    const sandbox = {
      ...contentModules,
      stfSettings: { features, pauseState, observe: (_, listener) => listener({ ...defaults, hideShorts: false, hideExplore: false }) },
      chrome: { storage: {} },
      document: { documentElement: { dataset }, referrer: '', addEventListener() {} },
      window: { dispatchEvent() {}, addEventListener() {} },
      performance: { getEntriesByType: () => [] },
      MutationObserver: class {},
      sessionStorage: {
        getItem(key) {
          if (denied === 'read') throw new Error('Storage unavailable');
          return records.get(key) ?? null;
        },
        setItem(key, value) {
          if (denied === 'write') throw new Error('Storage unavailable');
          records.set(key, value);
        },
      },
      location: { pathname: '/', replace: url => destinations.push(url) },
    };
    runInNewContext(script, sandbox);
    assert.deepEqual(destinations, denied ? [] : ['/feed/subscriptions']);
    assert.equal(dataset.stfFilters.includes('redirectHome'), !denied);
    assert.ok(dataset.stfFilters.includes('hideHome'));
  }
});

test('explicit booleans and locale preferences survive normalization', () => {
  const state = normalize({ enabled: false, redirectHome: false, hideShorts: 'false', language: 'uk', theme: 'neon' });
  assert.deepEqual(state, { ...defaults, enabled: false, redirectHome: false, language: 'uk' });
  assert.equal(languageFor('uk', 'en-US'), 'uk');
  assert.equal(languageFor('auto', 'es-419'), 'es');
  assert.equal(languageFor('auto', 'ru-RU'), 'ru');
  assert.equal(languageFor('auto', 'de-CH'), 'de');
  assert.equal(languageFor('de', 'en-US'), 'de');
  assert.equal(normalize({ language: 'de' }).language, 'de');
  assert.equal(languageFor('auto', 'fr-FR'), 'en');
});

test('a storage update arriving during startup is applied and removal restores its default', async () => {
  let read;
  let emit;
  const settingsChanged = [];
  observe({
    local: { get: () => new Promise(resolve => { read = resolve; }) },
    onChanged: { addListener: listener => { emit = listener; } },
  }, next => settingsChanged.push(next));
  emit({ hideShorts: { newValue: false } }, 'local');
  emit({ hideShorts: { newValue: true } }, 'sync');
  read({ hideShorts: true, hideComments: true });
  await Promise.resolve();
  assert.equal(settingsChanged[0].hideShorts, false);
  assert.equal(settingsChanged[0].hideComments, true);
  emit({ hideShorts: { oldValue: false } }, 'local');
  assert.equal(settingsChanged[1].hideShorts, true);
  assert.equal(settingsChanged[1].hideComments, true);
});

test('popup section preferences preserve false and do not reach filter observers', async () => {
  const popupDefaults = { ...defaults, 'section:homeSection': true, 'section:playerSection': false };
  const changes = { 'section:homeSection': { newValue: false }, 'section:playerSection': { newValue: true } };
  const listeners = [];
  const storage = {
    local: { get: async keys => {
      const stored = { 'section:homeSection': false, 'section:playerSection': 'true', hideShorts: false };
      return Object.fromEntries(keys.filter(key => Object.hasOwn(stored, key)).map(key => [key, stored[key]]));
    } },
    onChanged: { addListener: listener => listeners.push(listener) },
  };
  const filterValues = [];
  const popupValues = [];
  observe(storage, next => filterValues.push(next));
  observe(storage, next => popupValues.push(next), assert.fail, popupDefaults);
  await Promise.resolve();
  assert.equal(filterValues[0].hideShorts, false);
  assert.ok(!Object.hasOwn(filterValues[0], 'section:homeSection'));
  assert.equal(popupValues[0]['section:homeSection'], false);
  assert.equal(popupValues[0]['section:playerSection'], false);
  for (const listener of listeners) listener(changes, 'local');
  assert.equal(filterValues.length, 1);
  assert.equal(popupValues[1]['section:playerSection'], true);
  for (const listener of listeners) listener({ 'section:homeSection': { oldValue: false } }, 'local');
  assert.equal(popupValues[2]['section:homeSection'], true);
});

test('the toolbar icon follows the saved switch on install, startup, and storage changes', async () => {
  const listeners = {};
  const event = name => ({ addListener: listener => { listeners[name] = listener; } });
  const icons = [];
  let stored = false;
  const sandbox = {
    chrome: {
      action: { setIcon: async ({ path }) => { icons.push(Object.values(path)); } },
      alarms: { onAlarm: event('alarm'), clear: async () => {} },
      runtime: {
        getManifest: () => manifest, onMessage: event('message'),
        onInstalled: event('install'), onStartup: event('startup'),
      },
      storage: {
        local: { get: async ({ enabled }) => ({ enabled: stored ?? enabled }) },
        onChanged: event('storage'),
      },
    },
    console,
    importScripts: script => runInNewContext(readFileSync(join(root, script), 'utf8'), sandbox),
  };
  runInNewContext(readFileSync(join(root, manifest.background.service_worker), 'utf8'), sandbox);

  const enabled = Object.values(manifest.action.default_icon);
  const disabled = ['assets/icon-off-16.png', 'assets/icon-off-32.png'];
  for (const file of [...enabled, ...disabled]) {
    assert.equal(readFileSync(join(root, file)).toString('hex', 0, 8), '89504e470d0a1a0a');
  }
  listeners.install();
  listeners.startup();
  await new Promise(setImmediate);
  assert.deepEqual(icons, [disabled, disabled]);

  listeners.storage({ enabled: { newValue: true } }, 'sync');
  listeners.storage({ theme: { newValue: 'dark' } }, 'local');
  await new Promise(setImmediate);
  assert.equal(icons.length, 2);

  stored = undefined;
  listeners.storage({ enabled: { oldValue: false } }, 'local');
  await new Promise(setImmediate);
  assert.deepEqual(icons, [disabled, disabled, enabled]);
});

test('autoplay is changed only when YouTube exposes an active toggle', () => {
  const toggle = attributes => ({ getAttribute: key => attributes[key] ?? null });
  assert.equal(autoplayOn(toggle({ 'aria-checked': 'true' })), true);
  assert.equal(autoplayOn(toggle({ 'aria-checked': 'false', 'data-is-autonav-enabled': 'true' })), false);
  assert.equal(autoplayOn(toggle({ 'data-is-autonav-enabled': 'true' })), true);
  assert.equal(autoplayOn(toggle({})), false);
});

test('autoplay retries after an off/on transition within the same frame', () => {
  const script = readFileSync(join(root, manifest.content_scripts[0].js.at(-1)), 'utf8');
  for (const attributeName of ['aria-checked', 'data-is-autonav-enabled']) {
    const observers = [];
    const frames = [];
    const player = { contains: element => element === button };
    let checked = 'true';
    let clicks = 0;
    const button = {
      getAttribute: name => name === attributeName ? checked : null,
      getClientRects: () => [1],
      closest: () => null,
      click() { clicks++; },
    };
    runInNewContext(script, {
      ...contentModules,
      stfSettings: { features, pauseState, observe: (_, listener) => listener({ ...defaults, hideShorts: false, hideExplore: false }) },
      chrome: { storage: {} },
      document: {
        documentElement: { dataset: {} },
        addEventListener() {},
        getElementById: () => player,
        querySelectorAll: () => [button],
      },
      window: { dispatchEvent() {}, addEventListener() {} },
      location: { pathname: '/watch' },
      performance: { getEntriesByType: () => [] },
      sessionStorage: { getItem: () => null },
      getComputedStyle: () => ({ visibility: 'visible' }),
      requestAnimationFrame(callback) { return frames.push(callback); },
      MutationObserver: class {
        constructor(callback) { this.callback = callback; observers.push(this); }
        observe(_, options) { this.options = options; }
      },
    });

    frames.shift()();
    assert.equal(clicks, 1);
    assert.equal(observers[0].options.attributeOldValue, true);
    const change = oldValue => ({ target: button, attributeName, oldValue });
    observers[0].callback([change('true')]);
    frames.shift()();
    assert.equal(clicks, 1);
    observers[0].callback([change('true'), change('false')]);
    frames.shift()();
    assert.equal(clicks, 2);
    checked = 'false';
    observers[0].callback([change('true')]);
    frames.shift()();
    assert.equal(clicks, 2);
  }
});

test('autoplay turns off when a previously hidden player becomes visible', () => {
  const script = readFileSync(join(root, manifest.content_scripts[0].js.at(-1)), 'utf8');
  const frames = [];
  let visibility = 'hidden';
  let clicks = 0;
  const ancestor = { contains: element => element === player };
  const unrelated = { contains: () => false };
  const button = {
    getAttribute: name => name === 'aria-checked' ? 'true' : null,
    getClientRects: () => [1],
    closest: () => null,
    click() { clicks++; },
  };
  const player = { contains: element => element === button };
  let observer;
  runInNewContext(script, {
    ...contentModules,
    stfSettings: { features, pauseState, observe: (_, listener) => listener({ ...defaults, hideShorts: false, hideExplore: false }) },
    chrome: { storage: {} },
    document: {
      documentElement: { dataset: {} },
      addEventListener() {},
      getElementById: () => player,
      querySelectorAll: () => [button],
    },
    window: { dispatchEvent() {}, addEventListener() {} },
    location: { pathname: '/watch' },
    performance: { getEntriesByType: () => [] },
    sessionStorage: { getItem: () => null },
    getComputedStyle: () => ({ visibility }),
    requestAnimationFrame(callback) { return frames.push(callback); },
    MutationObserver: class {
      constructor(callback) { this.callback = callback; }
      observe(_, options) { observer = this; this.options = options; }
    },
  });

  frames.shift()();
  assert.equal(clicks, 0);
  assert.ok(observer.options.attributeFilter.includes('class'));
  assert.ok(observer.options.attributeFilter.includes('style'));
  observer.callback([{ target: unrelated, attributeName: 'class' }]);
  assert.equal(frames.length, 0);
  observer.callback([{ target: ancestor, attributeName: 'hidden' }]);
  frames.shift()();
  assert.equal(clicks, 0);

  visibility = 'visible';
  observer.callback([{ target: ancestor, attributeName: 'class' }]);
  frames.shift()();
  assert.equal(clicks, 1);
  observer.callback([{ target: ancestor, attributeName: 'style' }]);
  frames.shift()();
  assert.equal(clicks, 1);
});

test('a recommendation shelf only hides its section while it is the sole content', () => {
  const script = readFileSync(join(root, manifest.content_scripts[0].js.at(-1)), 'utf8');
  const frames = [];
  const marker = 'data-stf-subscription-highlight';
  const makeBlock = matches => {
    const markers = new Set();
    return {
      matches,
      setAttribute: name => markers.add(name),
      removeAttribute: name => markers.delete(name),
      isMarked: () => markers.has(marker),
    };
  };
  let hasSibling = false;
  const section = makeBlock(selector => selector === 'ytd-rich-section-renderer');
  const content = { matches: selector => selector === '#content:only-child', parentElement: section };
  const shelf = makeBlock(selector => selector === ':only-child' && !hasSibling);
  const heading = {
    textContent: 'Most relevant',
    closest: selector => selector.includes('ytd-rich-shelf-renderer') ? shelf : null,
    getAttribute: () => null,
  };
  Object.assign(shelf, {
    parentElement: content,
    querySelectorAll: () => [heading],
    hasAttribute: () => false,
    contains: () => false,
  });
  const observers = [];
  let updateSettings;
  runInNewContext(script, {
    ...contentModules,
    stfSettings: { features, pauseState, observe: (_, listener) => { updateSettings = listener; } },
    chrome: { storage: {} },
    document: {
      documentElement: { dataset: {} },
      addEventListener() {},
      querySelectorAll: () => [shelf],
    },
    window: { dispatchEvent() {}, addEventListener() {} },
    location: { pathname: '/feed/subscriptions' },
    performance: { getEntriesByType: () => [] },
    sessionStorage: { getItem: () => null },
    requestAnimationFrame(callback) { return frames.push(callback); },
    MutationObserver: class {
      constructor(callback) { this.callback = callback; observers.push(this); }
      observe(_, options) { this.attributes = options.attributeFilter; }
      disconnect() {}
    },
  });

  const settings = { ...defaults, hideShorts: false };
  updateSettings(settings);
  assert.ok(observers[1].attributes.includes('role'));
  assert.ok(shelf.isMarked());
  assert.ok(section.isMarked());
  hasSibling = true;
  observers[1].callback();
  frames.shift()();
  assert.ok(shelf.isMarked());
  assert.ok(!section.isMarked());
  hasSibling = false;
  heading.textContent = 'Recent uploads';
  observers[1].callback();
  frames.shift()();
  assert.ok(!shelf.isMarked());
  assert.ok(!section.isMarked());
  heading.textContent = 'Most relevant';
  observers[1].callback();
  frames.shift()();
  assert.ok(section.isMarked());
  updateSettings({ ...settings, enabled: false });
  assert.ok(!shelf.isMarked());
  assert.ok(!section.isMarked());
});

test('mixed recommendation shelves are reevaluated when their video links change', () => {
  const script = readFileSync(join(root, manifest.content_scripts[0].js.at(-1)), 'utf8');
  const frames = [];
  const attributes = new Map();
  let containsVideo = false;
  const shelf = {
    isConnected: true,
    matches: selector => selector === globalThis.stfSite.shelfMatches.hideSearchShelves && !containsVideo,
    getAttribute: name => attributes.get(name) ?? null,
    setAttribute: (name, value) => attributes.set(name, value),
    removeAttribute: name => attributes.delete(name),
    parentElement: null,
  };
  const link = { closest: () => shelf };
  const location = { pathname: '/results' };
  const listeners = new Map();
  const observers = [];
  let updateSettings;
  runInNewContext(script, {
    ...contentModules,
    stfSettings: { features, pauseState, observe: (_, listener) => { updateSettings = listener; } },
    chrome: { storage: {} },
    document: {
      documentElement: { dataset: {} },
      querySelectorAll: () => [shelf],
      addEventListener: (event, listener) => listeners.set(event, listener),
    },
    window: { dispatchEvent() {}, addEventListener: (event, listener) => listeners.set(event, listener) },
    location,
    performance: { getEntriesByType: () => [] },
    sessionStorage: { getItem: () => null },
    requestAnimationFrame(callback) { return frames.push(callback); },
    MutationObserver: class {
      constructor(callback) { this.callback = callback; observers.push(this); }
      observe(_, options) { this.attributes = options.attributeFilter; }
      disconnect() {}
    },
  });

  const marker = 'data-stf-hidden-block';
  updateSettings({ ...defaults, hideShorts: false });
  const observer = observers.find(candidate => candidate.attributes?.includes('href'));
  assert.ok(observer);
  assert.equal(attributes.get(marker), 'hideSearchShelves');
  containsVideo = true;
  observer.callback([{ target: link, addedNodes: [], removedNodes: [] }]);
  frames.shift()();
  assert.ok(!attributes.has(marker));
  containsVideo = false;
  observer.callback([{ target: link, addedNodes: [], removedNodes: [] }]);
  frames.shift()();
  assert.equal(attributes.get(marker), 'hideSearchShelves');
  location.pathname = '/@Fixture';
  listeners.get('yt-navigate-finish')();
  assert.ok(!attributes.has(marker));
  location.pathname = '/results';
  listeners.get('popstate')();
  assert.equal(attributes.get(marker), 'hideSearchShelves');
  updateSettings({ ...defaults, enabled: false });
  assert.ok(!attributes.has(marker));
});

test('all translations cover the same controls and manifest fields', () => {
  assert.equal(new Set(features).size, features.length);
  const expected = new Set(['name', 'description', 'extensionState', 'turnOn', 'turnOff', 'filterSections',
    'language', 'theme', 'automatic', 'automaticShort', 'light', 'dark', 'readError', 'saveError', 'localeError', ...features,
    'pauseSection', 'quarterHour', 'oneHour', 'pauseSchedule', 'pauseDays', 'pauseStart', 'pauseEnd',
    'pausedUntil', 'resume', 'selectDay', 'invalidTimes', ...Object.keys(groups)]);
  for (const locale of languages) {
    const messages = JSON.parse(readFileSync(join(root, '_locales', locale, 'messages.json'), 'utf8'));
    assert.deepEqual(new Set(Object.keys(messages)), expected, locale);
    for (const [key, entry] of Object.entries(messages)) {
      assert.ok(entry.message.trim(), `${locale}.${key}`);
      assert.doesNotMatch(entry.message, /\uFFFD/, `${locale}.${key}`);
    }
  }
});
