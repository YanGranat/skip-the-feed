'use strict';

importScripts('settings.js');

const { defaults } = globalThis.stfSettings;
const enabledIcon = chrome.runtime.getManifest().action.default_icon;
const disabledIcon = { 16: 'assets/icon-off-16.png', 32: 'assets/icon-off-32.png' };
let iconUpdate = Promise.resolve();

function refreshIcon() {
  iconUpdate = iconUpdate.then(async () => {
    const { enabled } = await chrome.storage.local.get({ enabled: defaults.enabled });
    await chrome.action.setIcon({ path: enabled === false ? disabledIcon : enabledIcon });
  }).catch(console.error);
}

chrome.runtime.onInstalled.addListener(refreshIcon);
chrome.runtime.onStartup.addListener(refreshIcon);
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && Object.hasOwn(changes, 'enabled')) refreshIcon();
});
