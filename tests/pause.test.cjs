const assert = require('node:assert/strict');
const test = require('node:test');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');

require('../settings.js');
const { defaults, normalize, pauseState } = globalThis.stfSettings;
const monday = (hour, minute = 0, offset = 0) => new Date(2026, 0, 5 + offset, hour, minute).getTime();
const workdays = { enabled: true, days: 31, start: '12:00', end: '13:00' };
const plan = { ...defaults, schedule: workdays };

test('the schedule uses local weekdays, inclusive start and exclusive end', () => {
  assert.equal(pauseState(plan, monday(11, 59)).nextChange, monday(12));
  assert.equal(pauseState(plan, monday(12)).until, monday(13));
  assert.equal(pauseState(plan, monday(12, 59)).active, false);
  assert.equal(pauseState(plan, monday(13)).active, true);
  assert.equal(pauseState(plan, monday(13, 0, 4)).nextChange, monday(12, 0, 7));
  assert.equal(pauseState(plan, monday(12, 30, 6)).active, true);
});

test('a night shift ends the next day even across a week boundary', () => {
  const night = { ...defaults, schedule: { enabled: true, days: 64, start: '22:30', end: '06:15' } };
  assert.equal(pauseState(night, monday(22, 30, -1)).until, monday(6, 15));
  assert.equal(pauseState(night, monday(6, 14)).active, false);
  assert.equal(pauseState(night, monday(6, 15)).nextChange, monday(22, 30, 6));
  assert.equal(pauseState(night, monday(23)).active, true);
});

test('manual off wins, early resume skips only the current scheduled break', () => {
  const off = { ...plan, enabled: false, pauseUntil: monday(13, 30) };
  assert.deepEqual(pauseState(off, monday(12, 10)), { active: false, until: 0, scheduledUntil: 0, nextChange: 0 });
  assert.equal(pauseState(off, monday(14)).active, false);
  const resumed = { ...plan, skipUntil: monday(13) };
  assert.equal(pauseState(resumed, monday(12, 35)).active, true);
  assert.equal(pauseState(resumed, monday(12, 35)).nextChange, monday(12, 0, 1));
  assert.equal(pauseState(resumed, monday(12, 35, 1)).until, monday(13, 0, 1));
});

test('a timer and overlapping schedule resume at the later end', () => {
  const earlier = { ...plan, pauseUntil: monday(12, 5) };
  assert.equal(pauseState(earlier, monday(11, 50)).until, monday(13));
  assert.equal(pauseState(earlier, monday(12, 30)).scheduledUntil, monday(13));
  assert.equal(pauseState({ ...plan, pauseUntil: monday(13, 30) }, monday(12, 30)).until, monday(13, 30));
  assert.equal(pauseState({ ...defaults, pauseUntil: monday(12) }, monday(12)).active, true);
});

test('settings from earlier installs and invalid times cannot create a pause', () => {
  for (const value of [undefined, null, [], { ...workdays, days: 0 }, { ...workdays, days: 128 },
    { ...workdays, start: '10:67' }, { ...workdays, end: '24:00' }, { ...workdays, end: workdays.start }]) {
    const state = normalize({ schedule: value, pauseUntil: Infinity, skipUntil: -1 });
    assert.equal(state.schedule.enabled, false);
    assert.equal(pauseState(state, monday(12, 15)).active, true);
  }
});

test('a sleeping tab catches up at the next visibility change without storage writes', async () => {
  let now = monday(11, 59);
  let tick;
  let show;
  const events = [];
  const sandbox = {
    Date: class extends Date { static now() { return now; } },
    document: { addEventListener(name, fn) { if (name === 'visibilitychange') show = fn; } },
    setTimeout(fn) { tick = fn; return 1; },
    clearTimeout() { tick = undefined; },
  };
  runInNewContext(readFileSync(join(__dirname, '../settings.js'), 'utf8'), sandbox);
  sandbox.stfSettings.observe({
    local: { get: async () => plan },
    onChanged: { addListener() {} },
  }, state => events.push(pauseState(state, now).active));
  await new Promise(setImmediate);
  now = monday(12);
  tick();
  now = monday(14);
  show();
  assert.deepEqual(events, [true, false, true]);
});

test('a local time zone change refreshes the alarm and a timer with a fixed deadline', async () => {
  let offset = 0;
  let wake;
  const messages = [];
  const rendered = [];
  const sandbox = {
    Date: class extends Date {
      static now() { return monday(11); }
      getTimezoneOffset() { return offset; }
    },
    chrome: { runtime: { id: 'example', async sendMessage({ type }) { messages.push(type); } } },
    setTimeout(callback) { wake = callback; },
  };
  runInNewContext(readFileSync(join(__dirname, '../settings.js'), 'utf8'), sandbox);
  sandbox.stfSettings.observe({
    local: { get: async () => ({ ...plan, pauseUntil: monday(14) }) },
    onChanged: { addListener() {} },
  }, state => rendered.push(state.pauseUntil));
  await new Promise(setImmediate);
  wake();
  offset = 60;
  wake();
  wake();
  assert.deepEqual(rendered, [monday(14), monday(14)]);
  assert.deepEqual(messages, ['refreshClock', 'refreshClock']);
});

test('schedule edits from different windows keep both changes and recover after a failed write', async () => {
  const stored = { ...plan, skipUntil: monday(13) };
  let rejectNext = false;
  let listener;
  const unused = { addListener() {} };
  const sender = { url: 'chrome-extension://example/popup/popup.html' };
  const sandbox = {
    stfSettings: {
      ...globalThis.stfSettings,
      patchTiming: (state, message) => globalThis.stfSettings.patchTiming(state, message, monday(12)),
    },
    importScripts() {},
    chrome: {
      runtime: {
        getManifest: () => ({ action: {} }),
        getURL: path => 'chrome-extension://example/' + path,
        onMessage: { addListener(fn) { listener = fn; } },
        onInstalled: unused, onStartup: unused,
      },
      alarms: { onAlarm: unused },
      storage: {
        onChanged: unused,
        local: {
          get: async () => structuredClone(stored),
          async set(changes) {
            await new Promise(setImmediate);
            if (rejectNext) {
              rejectNext = false;
              throw new Error('Write failed');
            }
            Object.assign(stored, changes);
          },
        },
      },
    },
  };
  runInNewContext(readFileSync(join(__dirname, '../background.js'), 'utf8'), sandbox);
  const request = message => new Promise(resolve => {
    assert.equal(listener(message, sender, resolve), true);
  });
  const send = patch => request({ type: 'updateSchedule', patch });
  const outside = { url: 'https://www.youtube.com/watch' };
  assert.equal(listener({ type: 'updateSchedule', patch: { enabled: false } }, outside, assert.fail), undefined);
  await send({ day: 0, selected: true });
  assert.equal(stored.skipUntil, monday(13));
  const edits = await Promise.all([
    send({ start: '10:00' }), send({ day: 1, selected: false }),
    send({ day: 2, selected: false }), send({ end: '14:00' }),
  ]);
  assert.ok(edits.every(result => result.ok));
  assert.deepEqual({ ...stored.schedule }, { enabled: true, days: 25, start: '10:00', end: '14:00' });
  assert.equal(stored.skipUntil, 0);
  for (const patch of [{ start: '14:00' }, { day: 7, selected: true }, { day: 3, selected: 'false' }]) {
    assert.equal((await send(patch)).ok, false);
  }
  rejectNext = true;
  const [failed, retry] = await Promise.all([send({ start: '11:00' }), send({ end: '16:00' })]);
  assert.equal(failed.ok, false);
  assert.equal(retry.ok, true);
  assert.deepEqual({ ...retry.schedule }, { enabled: true, days: 25, start: '10:00', end: '16:00' });

  stored.schedule = { ...workdays, enabled: false };
  const resume = () => request({ type: 'setPause', action: 'resume' });
  const pause = minutes => request({ type: 'setPause', action: 'pause', minutes });
  await Promise.all([send({ enabled: true }), resume()]);
  assert.equal(stored.skipUntil, monday(13));
  assert.equal(pauseState(stored, monday(12)).active, true);
  await Promise.all([pause(15), request({ type: 'setPause', action: 'off' })]);
  assert.equal(stored.enabled, false);
  assert.equal(stored.pauseUntil, 0);
  assert.equal((await pause(60)).ok, false);
  await Promise.all([resume(), pause(60)]);
  assert.equal(stored.pauseUntil, monday(13));
  assert.equal((await pause(7)).ok, false);
});

test('the toolbar alarm is restored on startup, updated at boundaries and cancelled on manual off', async () => {
  let now = monday(11);
  const handlers = {};
  const event = key => ({ addListener(fn) { handlers[key] = fn; } });
  const alarms = new Map();
  const icons = [];
  const stored = { ...plan };
  const sandbox = {
    Date: class extends Date { static now() { return now; } },
    chrome: {
      alarms: {
        onAlarm: event('alarm'),
        create(name, { when }) { alarms.set(name, when); },
        async get(name) { return { scheduledTime: alarms.get(name) }; },
        async clear(name) { alarms.delete(name); },
      },
      runtime: {
        onMessage: event('message'),
        onInstalled: event('install'), onStartup: event('startup'),
        getManifest: () => ({ action: { default_icon: { 16: 'on' } } }),
      },
      action: { setIcon: async ({ path }) => { icons.push(path[16]); } },
      storage: { local: { get: async () => stored }, onChanged: event('changed') },
    },
    console,
    importScripts: file => runInNewContext(readFileSync(join(__dirname, '..', file), 'utf8'), sandbox),
  };
  runInNewContext(readFileSync(join(__dirname, '../background.js'), 'utf8'), sandbox);
  handlers.startup();
  await new Promise(setImmediate);
  assert.equal(icons.at(-1), 'on');
  const [name] = alarms.keys();
  assert.equal(alarms.get(name), monday(12));
  alarms.set(name, monday(15));
  handlers.message({ type: 'refreshClock' });
  await new Promise(setImmediate);
  assert.equal(alarms.get(name), monday(12));
  now = monday(12, 2);
  handlers.alarm({ name });
  await new Promise(setImmediate);
  assert.equal(icons.at(-1), 'assets/icon-off-16.png');
  assert.equal(alarms.get(name), monday(13));
  now = monday(13);
  handlers.alarm({ name });
  await new Promise(setImmediate);
  assert.equal(icons.at(-1), 'on');
  assert.equal(alarms.get(name), monday(12, 0, 1));
  stored.enabled = false;
  handlers.changed({ enabled: { newValue: false } }, 'local');
  await new Promise(setImmediate);
  assert.equal(alarms.size, 0);
  assert.equal(icons.at(-1), 'assets/icon-off-16.png');
});
