const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { runInNewContext } = require('node:vm');

const script = readFileSync(join(__dirname, '../content/shorts.js'), 'utf8');

function viewer() {
  const window = new EventTarget();
  const location = { pathname: '/shorts/example' };
  const root = { toggleAttribute(_, active) { this.locked = active; } };
  const document = { documentElement: root, body: {} };
  const context = { window, document, location, AbortController };
  runInNewContext(script, context);
  const setBlocked = context.stfShorts.setBlocked;

  function dispatch(type, props = {}, target = document.body) {
    const event = Object.assign(new Event(type, { cancelable: true }), props);
    Object.defineProperty(event, 'target', { value: target });
    let reachedPage = false;
    const handler = () => { reachedPage = true; };
    window.addEventListener(type, handler);
    window.dispatchEvent(event);
    window.removeEventListener(type, handler);
    return { reachedPage, prevented: event.defaultPrevented };
  }

  return { location, root, setBlocked, dispatch };
}

test('the Shorts lock only intercepts navigation while the viewer is active', () => {
  const { location, root, setBlocked, dispatch } = viewer();
  setBlocked(true);
  setBlocked(true);
  assert.ok(root.locked);
  for (const key of ['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Home', 'End']) {
    assert.deepEqual(dispatch('keydown', { key }), { reachedPage: false, prevented: true });
  }
  assert.ok(dispatch('wheel', { deltaY: 100 }).prevented);
  assert.ok(dispatch('touchmove', { touches: [{}] }).prevented);
  assert.ok(dispatch('click').reachedPage);
  assert.ok(dispatch('keydown', { key: ' ' }).reachedPage);
  assert.ok(dispatch('wheel', { deltaY: 100, ctrlKey: true }).reachedPage);
  assert.ok(dispatch('touchmove', { touches: [{}, {}] }).reachedPage);

  setBlocked(false);
  assert.equal(root.locked, false);
  assert.ok(dispatch('keydown', { key: 'ArrowDown' }).reachedPage);
  setBlocked(true);
  location.pathname = '/@example/shorts';
  setBlocked(true);
  assert.equal(root.locked, false);
  assert.ok(dispatch('wheel', { deltaY: 100 }).reachedPage);
});

test('comments scroll without triggering global Shorts navigation shortcuts', () => {
  const { setBlocked, dispatch } = viewer();
  setBlocked(true);
  const heading = { closest: selector => selector.includes('ytd-comments') || selector === 'ytd-shorts' };
  const editor = { ...heading, isContentEditable: true };
  assert.deepEqual(dispatch('keydown', { key: 'ArrowUp' }, heading), { reachedPage: false, prevented: false });
  assert.ok(dispatch('keydown', { key: 'ArrowDown' }, editor).reachedPage);
  assert.ok(dispatch('wheel', { deltaY: -200 }, heading).reachedPage);
  assert.ok(dispatch('touchmove', { touches: [{}] }, heading).reachedPage);
});
