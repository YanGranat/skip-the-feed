(() => {
  'use strict';

  const subscriptions = '/feed/subscriptions';
  const autoplaySelector = '#movie_player .ytp-autonav-toggle-button';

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
    subscriptions, autoplaySelector, pageFor, destinationFor, redirectAttempt, autoplayOn, isSubscriptionHighlightTitle,
  });
})();
