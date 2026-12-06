(() => {
  'use strict';

  const subscriptions = '/feed/subscriptions';
  const autoplaySelector = '#movie_player .ytp-autonav-toggle-button';
  const videoLinkSelector = `a:is(
    [href="/watch"], [href^="/watch?"], [href="/live/"], [href^="/playlist?"],
    [href="https://www.youtube.com/watch"], [href^="https://www.youtube.com/watch?"], [href^="https://www.youtube.com/live/"], [href^="https://www.youtube.com/playlist?"],
    [href="https://youtube.com/watch"], [href^="https://youtube.com/watch?"], [href^="https://youtube.com/live/"], [href^="https://youtube.com/playlist?"],
    [href^="//www.youtube.com/watch?"], [href^="//www.youtube.com/live/"], [href^="//www.youtube.com/playlist?"],
    [href^="//youtube.com/watch?"], [href^="//youtube.com/live/"], [href^="//youtube.com/playlist?"]
  )`;
  const shelfContainers = Object.freeze({
    hideShorts: ':is(grid-shelf-view-model, yt-shelf-renderer, ytd-rich-shelf-renderer, ytd-rich-section-renderer)',
    hideSearchShelves: ':is(ytd-shelf-renderer, ytd-horizontal-card-list-renderer, yt-shelf-renderer)',
  });
  const shelfMatches = Object.freeze({
    hideShorts: `:is(
      :is(grid-shelf-view-model, yt-shelf-renderer, ytd-rich-shelf-renderer):has(:is(yt-shorts-lockup-view-model, yt-shorts-lockup-view-model-v2, ytm-shorts-lockup-view-model, ytm-shorts-lockup-view-model-v2)),
      :is(ytd-rich-section-renderer:has(ytd-rich-shelf-renderer[is-shorts], yt-shelf-header-layout[is-shorts]), ytd-rich-shelf-renderer[is-shorts])
    ):not(:has(${videoLinkSelector}))`,
    hideSearchShelves: `ytd-search ${shelfContainers.hideSearchShelves}:has(:is(ytd-search-refinement-card-renderer, ytd-search-refinements-renderer, ytd-related-searches-renderer, yt-search-refinements-view-model, yt-search-refinement-card-view-model)):not(:has(${videoLinkSelector}))`,
  });

  function pageFor(path) {
    if (path === '/') return 'home';
    if (path === subscriptions || path === `${subscriptions}/`) return 'subscriptions';
    if (path === '/watch' || path === '/live' || path.startsWith('/live/')) return 'watch';
    if (path === '/results') return 'search';
    return 'other';
  }

  function destinationFor(path, settings) {
    return settings.enabled && settings.redirectHome && pageFor(path) === 'home'
      ? subscriptions : null;
  }

  function redirectAttempt(now, previous, directEntry) {
    const age = Number.isFinite(previous?.time) && typeof previous.retried === 'boolean'
      ? now - previous.time : NaN;
    if (!Number.isFinite(age) || age < 0 || (directEntry && age >= 2500)) {
      return { time: now, retried: false };
    }
    if (directEntry && !previous.retried) return { time: now, retried: true };
    return null;
  }

  function autoplayOn(button) {
    const checked = button.getAttribute('aria-checked');
    if (checked === 'true' || checked === 'false') return checked === 'true';
    return button.getAttribute('data-is-autonav-enabled') === 'true';
  }

  const subscriptionHighlightTitles = new Set([
    'most relevant', 'relevanteste', 'самые актуальные', 'más relevantes', 'lo más relevante', 'найактуальніші', 'найрелевантніші',
  ]);

  function isSubscriptionHighlightTitle(title) {
    return subscriptionHighlightTitles.has(title.replace(/\s+/g, ' ').trim().toLowerCase());
  }

  globalThis.stfSite = Object.freeze({
    subscriptions, autoplaySelector, shelfContainers, shelfMatches,
    pageFor, destinationFor, redirectAttempt, autoplayOn, isSubscriptionHighlightTitle,
  });
})();
