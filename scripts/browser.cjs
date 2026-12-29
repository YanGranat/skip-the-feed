const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { mkdirSync, mkdtempSync, rmSync } = require('node:fs');
const { join, resolve } = require('node:path');
const { chromium } = require('playwright-core');

async function withExtension(extension, viewport, check) {
  const root = resolve(extension ?? join(__dirname, '..'));
  const scratch = join(__dirname, '../temporary_files');
  mkdirSync(scratch, { recursive: true });
  const profile = mkdtempSync(join(scratch, 'chromium-'));
  let context;
  try {
    context = await chromium.launchPersistentContext(profile, {
      channel: 'chromium',
      headless: true,
      viewport,
      ignoreDefaultArgs: ['--disable-extensions'],
      args: ['--disable-sync', '--mute-audio', '--disable-extensions-except=' + root, '--load-extension=' + root],
    });
    // Chromium derives an unpacked extension's ID from its absolute path.
    const id = createHash('sha256').update(root, process.platform === 'win32' ? 'utf16le' : 'utf8')
      .digest('hex').slice(0, 32).replace(/[0-9a-f]/g, digit => String.fromCharCode(97 + parseInt(digit, 16)));
    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${id}/popup/popup.html`);
    assert.equal(await popup.evaluate(() => chrome.runtime.getManifest().version), require(join(root, 'manifest.json')).version);
    await popup.waitForSelector('#app[aria-busy="false"]');
    await check(context, popup);
  } finally {
    await context?.close();
    rmSync(profile, { recursive: true, maxRetries: 3 });
  }
}

module.exports = { withExtension };
