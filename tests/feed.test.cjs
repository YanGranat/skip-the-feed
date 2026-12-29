const assert = require('node:assert/strict');
const test = require('node:test');

require('../content/site.js');
const { guideFilterFor, isSuggestedSearchShelf, pageFor } = globalThis.stfSite;

test('only an explicit channel Shorts tab keeps its videos visible', () => {
  for (const channel of ['/@Example', '/@%C3%89xample', '/channel/UCexample', '/c/Example', '/user/Example']) {
    for (const suffix of ['/shorts', '/shorts/']) {
      assert.equal(pageFor(channel + suffix), 'channel-shorts', channel + suffix);
    }
    for (const suffix of ['', '/videos', '/shorts/video']) {
      assert.notEqual(pageFor(channel + suffix), 'channel-shorts', channel + suffix);
    }
  }
  for (const path of ['/shorts', '/shorts/example', '/feed/shorts', '/channel/shorts', '/playlist/example/shorts']) {
    assert.notEqual(pageFor(path), 'channel-shorts', path);
  }
});

test('Charts is part of Explore only on YouTube', () => {
  for (const href of ['/feed/charts', '/feed/charts/', 'https://www.youtube.com/feed/charts?hl=en']) {
    assert.equal(guideFilterFor(href), 'hideExplore', href);
  }
  for (const href of ['/feed/charts-other', '/@charts', 'https://example.org/feed/charts']) {
    assert.equal(guideFilterFor(href), undefined, href);
  }
});

test('suggested video shelves require an exact search section heading', () => {
  const title = { textContent: 'Latest from Example' };
  const subtitle = { textContent: '' };
  const header = { querySelectorAll: () => [title, subtitle] };
  const shelf = {
    matches: selector => selector === 'ytd-search ytd-shelf-renderer',
    querySelector: () => header,
    textContent: 'Latest from Example People also watched',
  };
  assert.equal(isSuggestedSearchShelf(shelf), false);
  subtitle.textContent = 'People also search for';
  assert.equal(isSuggestedSearchShelf(shelf), true);
  subtitle.textContent = '';
  for (const heading of [' PEOPLE\u00a0also watched ', 'Другие зрители также смотрят',
    'Інші користувачі також дивилися', 'Andere haben auch gesehen', 'Otras personas también vieron']) {
    title.textContent = heading;
    assert.equal(isSuggestedSearchShelf(shelf), true, heading);
  }
  assert.equal(isSuggestedSearchShelf({ ...shelf, matches: () => false }), false);
  assert.equal(isSuggestedSearchShelf({ ...shelf, querySelector: () => null }), false);
  title.textContent = 'What people also watched';
  assert.equal(isSuggestedSearchShelf(shelf), false);
});
