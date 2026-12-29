'use strict';

importScripts('settings.js');

const { timingDefaults, normalize, pauseState, patchTiming } = globalThis.stfSettings;
const pauseAlarm = 'pause-boundary';
const enabledIcon = chrome.runtime.getManifest().action.default_icon;
const disabledIcon = { 16: 'assets/icon-off-16.png', 32: 'assets/icon-off-32.png' };
let update = Promise.resolve();
let timingWrites = Promise.resolve();

async function updateTiming(message) {
  const stored = await chrome.storage.local.get(timingDefaults);
  const state = normalize(stored, timingDefaults);
  const next = patchTiming(state, message);
  if (!next) return { ok: false };
  const changes = Object.entries(next).filter(([key, value]) => state[key] !== value);
  if (changes.length) await chrome.storage.local.set(Object.fromEntries(changes));
  return { ok: true, schedule: next.schedule };
}

// A popup can close mid-write. Serialize edits across every open settings view.
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (message?.type === 'refreshClock') {
    refresh(true);
    return;
  }
  if (!['updateSchedule', 'setPause'].includes(message?.type)
    || sender.url?.split(/[?#]/)[0] !== chrome.runtime.getURL('popup/popup.html')) return;
  timingWrites = timingWrites.then(() => updateTiming(message)).catch(() => ({ ok: false }));
  timingWrites.then(respond);
  return true;
});

function refresh(checkAlarm = false) {
  update = update.then(async () => {
    const stored = await chrome.storage.local.get(timingDefaults);
    const { active, nextChange } = pauseState(normalize(stored, timingDefaults));
    if (nextChange) {
      const alarm = checkAlarm ? await chrome.alarms.get(pauseAlarm) : null;
      if (alarm?.scheduledTime !== nextChange) await chrome.alarms.create(pauseAlarm, { when: nextChange });
    } else {
      await chrome.alarms.clear(pauseAlarm);
    }
    await chrome.action.setIcon({ path: active ? enabledIcon : disabledIcon });
  }).catch(console.error);
}

async function activateTab(tabId, script) {
  const [frame] = await chrome.scripting.executeScript({
    target: { tabId },
    injectImmediately: true,
    func: () => Boolean(globalThis.stfRunning),
  });
  if (!frame || frame.result) return;
  // On Chrome 106+, keep both injections bound to the document we checked.
  const target = frame.documentId ? { tabId, documentIds: [frame.documentId] } : { tabId };
  await chrome.scripting.insertCSS({ target, files: script.css });
  await chrome.scripting.executeScript({ target, files: script.js, injectImmediately: true });
}

async function activateOpenTabs() {
  const [script] = chrome.runtime.getManifest().content_scripts;
  const tabs = await chrome.tabs.query({ url: script.matches });
  await Promise.all(tabs.filter(tab => !tab.discarded).map(tab =>
    // A tab may close or navigate while its document is being updated.
    activateTab(tab.id, script).catch(() => {})
  ));
}

chrome.runtime.onInstalled.addListener(details => {
  refresh();
  if (details?.reason === 'install' || details?.reason === 'update') activateOpenTabs().catch(console.error);
});
chrome.runtime.onStartup.addListener(() => refresh());
chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === pauseAlarm) refresh();
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && Object.keys(timingDefaults).some(key => Object.hasOwn(changes, key))) refresh();
});
