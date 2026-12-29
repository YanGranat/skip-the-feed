const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { runInNewContext } = require('node:vm');

const source = readFileSync(join(__dirname, '../content/premium.js'), 'utf8');

test('the promotions filter closes only displayed Premium offers while enabled', () => {
  const origin = 'https://www.youtube.com';
  const listeners = new Map();
  const closed = [];
  function offer(href, visible = true) {
    return {
      localName: 'yt-mealbar-promo-renderer',
      matches: selector => selector.includes('yt-mealbar-promo-renderer'),
      querySelector: selector => selector.includes('#action-button') && href ? new URL(href, origin) : null,
      getClientRects: () => visible ? [{}] : [],
      dispatchEvent(event) {
        assert.equal(event.type, 'yt-action');
        assert.equal(event.detail.actionName, 'yt-close-popup-action');
        assert.deepEqual([...event.detail.args], [this.localName]);
        closed.push(this);
      },
    };
  }
  const current = offer('/premium?campaign=trial');
  const context = {
    location: { origin },
    CustomEvent: class {
      constructor(type, options) { this.type = type; Object.assign(this, options); }
    },
    document: {
      addEventListener(type, fn) { listeners.set(type, fn); },
      removeEventListener(type, fn) { if (listeners.get(type) === fn) listeners.delete(type); },
      querySelectorAll: () => [current, offer('/premium', false), offer('/feed/history')],
    },
  };
  runInNewContext(source, context);
  const show = target => listeners.get('yt-popup-opened')?.({ target });
  const { setActive } = context.stfPremium;
  setActive(true);
  setActive(true);
  show(offer('https://example.org/premium'));
  show(offer('/premium/benefits'));
  show(offer(null));
  show({ matches: () => false });
  const next = offer('/premium/');
  show(next);
  assert.deepEqual(closed, [current, next]);
  setActive(false);
  show(offer('/premium'));
  assert.equal(closed.length, 2);
  setActive(true);
  assert.deepEqual(closed, [current, next, current]);
});
