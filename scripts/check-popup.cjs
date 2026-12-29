// Run with playwright-core and its Chromium build: node scripts/check-popup.cjs [EXTENSION_DIR]
const assert = require('node:assert/strict');
const { withExtension } = require('./browser.cjs');

async function check(context, first) {
  const errors = [];
  const second = await context.newPage();
  for (const page of [first, second]) page.on('pageerror', error => errors.push(error.message));

  await first.locator('#language').click();
  await first.keyboard.press('End');
  await first.keyboard.press('Enter');
  await first.waitForFunction(() => document.documentElement.lang === 'uk');
  await first.locator('#theme').click();
  await first.keyboard.press('Escape');
  assert.equal(await first.locator('#theme').getAttribute('aria-expanded'), 'false');

  const set = data => first.evaluate(values => chrome.storage.local.set(values), data);
  const schedule = { enabled: true, start: '12:00', end: '13:00', days: 31 };
  await set({ schedule, hideVideoInfo: true, 'section:pauseSection': true, 'section:belowVideoSection': true });
  await first.waitForSelector('#start');
  assert.ok(await first.locator('#hideChannelInfo').isDisabled());
  assert.ok(await first.locator('#hideActionBar').isEnabled());

  // Fail the initial read, then let a storage event restore the same settings view.
  await second.addInitScript(() => {
    const get = chrome.storage.local.get.bind(chrome.storage.local);
    chrome.storage.local.get = async keys => {
      if (!window.retry) throw new Error('Read failed');
      return get(keys);
    };
  });
  await second.goto(first.url());
  await second.waitForSelector('#status');
  assert.equal(await second.locator('#pause').isVisible(), false);
  await second.evaluate(() => { window.retry = true; });
  await set({ theme: 'dark' });
  await second.waitForSelector('#start');
  await second.waitForFunction(() => document.documentElement.lang === 'uk');
  assert.equal(await second.locator('#status').isVisible(), false);

  // Escape must discard the draft before blur can normalize it into a valid time.
  await first.locator('#start').fill('741');
  await first.keyboard.press('Escape');
  assert.equal(await first.locator('#start').inputValue(), schedule.start);
  await second.locator('#start').focus();
  await first.locator('#start').fill('0745');
  await second.waitForFunction(() => document.querySelector('#start').value === '07:45');
  await Promise.all([
    first.locator('#weekdays button').last().click(),
    second.locator('#end').fill('1815'),
  ]);
  for (const page of [first, second]) {
    await page.waitForFunction(async () => {
      const { schedule } = await chrome.storage.local.get('schedule');
      return schedule.start === '07:45' && schedule.end === '18:15' && schedule.days === 95
        && document.querySelector('#end').value === schedule.end
        && document.querySelector('#weekdays button:last-child').getAttribute('aria-pressed') === 'true';
    });
  }

  await first.evaluate(() => {
    document.querySelector('[data-enabled="false"]').click();
    document.querySelector('[data-enabled="true"]').click();
  });
  await second.waitForFunction(async () => (await chrome.storage.local.get('enabled')).enabled === true);
  await second.evaluate(() => { chrome.runtime.sendMessage = async () => ({ ok: false }); });
  await second.locator('#start').fill('0800');
  await second.waitForSelector('#status');
  assert.equal(await second.locator('#start').inputValue(), '07:45');
  assert.deepEqual(errors, []);
  console.log('Popup controls, recovery and concurrent schedule edits passed');
}

withExtension(process.argv[2], { width: 440, height: 600 }, check).catch(error => {
  console.error(error);
  process.exitCode = 1;
});
