const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { runInNewContext } = require('node:vm');

function playerPage() {
  const listeners = new Map();
  const video = {};
  const panel = {};
  const player = {
    grid: true,
    expanded: false,
    contains: target => target === video,
    querySelector(selector) {
      if (!this.grid) return null;
      if (selector.includes('expand-button')) {
        return this.expanded ? { click: () => { this.expanded = false; } } : null;
      }
      return {};
    },
  };
  const document = {
    body: {},
    fullscreenElement: {},
    querySelector(selector) {
      if (selector.includes('engagement-panel-comments-section')) {
        return panel.open ? { click: () => { panel.open = false; } } : null;
      }
      return player;
    },
  };
  const context = {
    window: {
      addEventListener(type, listener) { listeners.set(type, listener); },
      removeEventListener(type, listener) {
        if (listeners.get(type) === listener) listeners.delete(type);
      },
    },
    document,
  };
  runInNewContext(readFileSync(join(__dirname, '../content/player.js'), 'utf8'), context);
  function blocked(type, options) {
    let stopped = false;
    listeners.get(type)?.({
      target: video,
      ...options,
      stopImmediatePropagation() { stopped = true; },
    });
    return stopped;
  }
  return { document, panel, player, video, blocked, setActive: context.stfPlayer.setActive };
}

test('hidden recommendations cannot open over the fullscreen video', () => {
  const { document, panel, player, video, blocked, setActive } = playerPage();
  const scroll = { deltaY: 120 };
  const shortcut = { code: 'KeyV', target: document.body };
  setActive(['hideEndFeed']);
  assert.equal(blocked('wheel', scroll), false);
  setActive(['hideRelated']);
  assert.equal(blocked('wheel', scroll), true);
  assert.equal(blocked('keydown', shortcut), true);
  assert.equal(blocked('wheel', { deltaY: 0 }), false);
  assert.equal(blocked('wheel', { ...scroll, target: panel }), false);
  assert.equal(blocked('wheel', { ...scroll, ctrlKey: true }), false);
  assert.equal(blocked('keydown', { code: 'KeyK' }), false);
  assert.equal(blocked('keydown', { ...shortcut, ctrlKey: true }), false);
  video.closest = () => ({});
  assert.equal(blocked('wheel', scroll), false);
  assert.equal(blocked('keydown', { code: 'KeyV' }), false);
  delete video.closest;
  player.grid = false;
  assert.equal(blocked('wheel', scroll), false);
  player.grid = true;
  document.fullscreenElement = null;
  assert.equal(blocked('wheel', scroll), false);
  assert.equal(blocked('keydown', shortcut), false);
  document.fullscreenElement = {};
  setActive([]);
  assert.equal(blocked('wheel', scroll), false);
  assert.equal(blocked('keydown', shortcut), false);
});

test('enabling a filter closes just the corresponding open player surface', () => {
  const { panel, player, setActive } = playerPage();
  player.expanded = panel.open = true;
  setActive(['hideActionBar']);
  assert.equal(player.expanded, true);
  assert.equal(panel.open, true);
  setActive(['hideRelated']);
  assert.equal(player.expanded, false);
  assert.equal(panel.open, true);
  setActive(['hideComments']);
  assert.equal(panel.open, false);
});
