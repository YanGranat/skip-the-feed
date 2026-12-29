// Run with playwright-core and its Chromium build: node scripts/check-youtube.cjs VIDEO_ID @CHANNEL [EXTENSION_DIR]
const assert = require('node:assert/strict');
const { mkdirSync, mkdtempSync, rmSync } = require('node:fs');
const { join, resolve } = require('node:path');
const { chromium } = require('playwright-core');

const [videoId, channel, extension = join(__dirname, '..')] = process.argv.slice(2);
assert(/^[\w-]{11}$/.test(videoId ?? ''), 'Provide a playable, non-live video ID with comments enabled');
assert(/^@[\p{L}\p{N}._-]+$/u.test(channel ?? ''), 'Provide the handle of a channel with Shorts');
const root = resolve(extension);
const scratch = join(__dirname, '../temporary_files');
const origin = 'https://www.youtube.com';

async function enterFullscreen(page) {
  const fullscreen = '#movie_player.ytp-fullscreen';
  // Headless Chromium may fullscreen the document before the player is ready.
  for (const [width, height] of [[1320, 780], [1280, 740]]) {
    await page.mouse.move(380, 300);
    await page.locator('#movie_player .ytp-fullscreen-button').first().click();
    await page.waitForFunction(() => !!document.fullscreenElement);
    await page.setViewportSize({ width, height });
    if (await page.waitForSelector(fullscreen, { timeout: 3500 }).catch(() => null)) return;
    await page.evaluate(() => document.fullscreenElement && document.exitFullscreen());
    await page.waitForFunction(() => !document.fullscreenElement);
  }
  throw new Error('YouTube did not enter fullscreen');
}

async function check(context) {
  const isExtension = worker => /^chrome-extension:\/\/[a-p]{32}\/background\.js$/.test(worker.url());
  const worker = context.serviceWorkers().find(isExtension) ?? await context.waitForEvent('serviceworker', isExtension);
  const popup = await context.newPage();
  await popup.goto(new URL('popup/popup.html', worker.url()).href);
  assert.equal(await popup.evaluate(() => chrome.runtime.getManifest().version), require(join(root, 'manifest.json')).version);
  const set = values => popup.evaluate(values => chrome.storage.local.set(values), values);
  const page = context.pages()[0];
  await page.bringToFront();
  page.setDefaultTimeout(20000);
  const go = path => page.goto(origin + path, { waitUntil: 'domcontentloaded' });
  const visible = selector => page.waitForSelector(selector);
  const hidden = selector => page.waitForFunction(selector => {
    const nodes = document.querySelectorAll(selector);
    return nodes.length > 0 && [...nodes].every(node => !node.getClientRects().length);
  }, selector);

  await set({ hideShorts: false, hideExplore: false });
  await go('/results?search_query=space&hl=en&gl=US');
  await visible('ytd-search ytd-video-renderer');
  if (!await page.locator('ytd-guide-entry-renderer a[href="/feed/subscriptions"]').first().isVisible()) {
    await page.locator('ytd-masthead #guide-button').first().click();
  }
  const shorts = 'ytd-guide-entry-renderer > a[title="Shorts"]';
  await visible(shorts);
  const clips = 'ytd-search :is(ytd-reel-item-renderer, yt-shorts-lockup-view-model, ytm-shorts-lockup-view-model, yt-shorts-lockup-view-model-v2, ytm-shorts-lockup-view-model-v2)';
  const hasClips = await page.locator(clips).first().isVisible();
  await set({ hideShorts: true, hideExplore: true });
  await hidden(shorts);
  if (hasClips) await hidden(clips);
  else console.log('No Shorts shelf in this search response');
  await visible('ytd-guide-entry-renderer a[href="/feed/subscriptions"]');
  await visible('ytd-search ytd-video-renderer a[href^="/watch"]');
  console.log('Search and navigation passed');

  await go('/' + channel + '/shorts?hl=en');
  await visible('ytd-browse a[href^="/shorts/"]');
  const hasShortcut = await page.locator(':is(ytd-guide-entry-renderer, ytd-mini-guide-entry-renderer) a[href="/feed/subscriptions"]').count();
  await page.evaluate(() => { window.initialDocument = true; });
  await page.locator('ytd-masthead a#logo').first().click();
  await page.waitForURL(url => url.pathname === '/feed/subscriptions');
  if (hasShortcut) assert.ok(await page.evaluate(() => window.initialDocument), 'The subscription shortcut reloaded the page');
  console.log('Channel Shorts and Subscriptions passed');

  await set({ hideComments: false, hideRelated: false });
  await go('/watch?v=' + videoId + '&hl=en');
  await visible('ytd-watch-flexy #related a[href^="/watch"], yt-watch-grid #related a[href^="/watch"]');
  await page.waitForFunction(() => Number.isFinite(document.querySelector('#movie_player video')?.duration));
  const video = page.locator('#movie_player video').first();
  await video.evaluate(async node => {
    node.muted = true;
    await node.play();
  });
  await page.waitForFunction(() => document.querySelector('#movie_player video').currentTime > 1);
  await video.evaluate(node => node.pause());
  await visible('#movie_player.paused-mode');
  await page.mouse.move(400, 310);
  await enterFullscreen(page);
  const comments = '#movie_player yt-player-quick-action-buttons > toggle-button-view-model button';
  const grid = '#movie_player .ytp-fullscreen-grid';
  await page.mouse.move(460, 350);
  await visible(comments);
  await visible(grid);
  await set({ hideComments: true, hideRelated: true });
  await hidden(comments);
  await hidden(grid);
  await visible('#movie_player yt-player-quick-action-buttons button');
  for (const trigger of [() => page.mouse.wheel(0, 400), () => page.keyboard.press('v')]) {
    await trigger();
    await page.waitForTimeout(700);
    assert.equal(await page.locator('#movie_player.ytp-fullscreen-grid-active').count(), 0);
  }
  console.log('Fullscreen controls and recommendations passed');

  await video.evaluate(async node => {
    node.currentTime = node.duration - 0.7;
    await node.play();
  });
  await visible('#movie_player.ended-mode');
  await hidden(grid);
  await set({ hideEndFeed: false });
  await visible(grid);
  await set({ hideEndFeed: true });
  await hidden(grid);
  console.log('End screen passed');
}

async function main() {
  mkdirSync(scratch, { recursive: true });
  const profile = mkdtempSync(join(scratch, 'youtube-'));
  let context;
  try {
    context = await chromium.launchPersistentContext(profile, {
      channel: 'chromium',
      headless: true,
      viewport: { width: 1280, height: 740 },
      ignoreDefaultArgs: ['--disable-extensions'],
      args: ['--disable-sync', '--mute-audio', '--disable-extensions-except=' + root, '--load-extension=' + root],
    });
    await check(context);
  } finally {
    await context?.close();
    rmSync(profile, { recursive: true, maxRetries: 3 });
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
