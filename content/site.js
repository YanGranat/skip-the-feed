(() => {
  'use strict';

  const subscriptions = '/feed/subscriptions';
  const autoplaySelector = '#movie_player .ytp-autonav-toggle-button';
  const videoLinkSelector = `a:is(
    [href="/watch"], [href^="/watch?"], [href^="/live/"], [href^="/playlist?"],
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

  const explorePaths = new Set([
    '/feed/explore', '/feed/trending', '/feed/charts', '/feed/storefront', '/gaming', '/news', '/sports',
    '/podcasts', '/learning', '/playables', '/channel_memberships', '/music', '/movies',
    '/channel/UC-9-kyTW8ZkZNDHQJ6FgpwQ', '/channel/UC4R8DWoMoI7CAwX8_LjQHig',
  ]);

  function guideFilterFor(href, subscriptionGroup = false) {
    if (!href) return;
    let url;
    try {
      url = new URL(href, 'https://www.youtube.com');
    } catch {
      return;
    }
    if (url.hostname === 'music.youtube.com' || url.hostname === 'www.youtubekids.com'
      || url.hostname === 'youtubekids.com') return 'hideMore';
    if (url.hostname !== 'www.youtube.com' && url.hostname !== 'youtube.com') return;
    const path = url.pathname.replace(/\/$/, '');
    if (explorePaths.has(path) || path.startsWith('/feed/explore/') || path.startsWith('/feed/trending/')) return 'hideExplore';
    if (path === subscriptions || path === '/feed/channels') return 'hideSubscriptions';
    if (subscriptionGroup && /^\/(?:@[^/]+|(?:channel|c|user)\/[^/]+)$/.test(path)) return 'hideSubscriptions';
    if (path === '/reporthistory') return 'hideReportHistory';
    if (path === '/labs' || path === '/premium' || path === '/paid_memberships'
      || path.startsWith('/premium/') || path.startsWith('/paid_memberships/')) return 'hideMore';
    if (path === '/redirect' && /^(?:https?:)?\/\/(?:www\.)?youtubekids\.com(?:[/:?]|$)/i.test(url.searchParams.get('q'))) {
      return 'hideMore';
    }
  }

  function pageFor(path) {
    if (path === '/') return 'home';
    if (path === subscriptions || path === `${subscriptions}/`) return 'subscriptions';
    if (path === '/watch' || path === '/live' || path.startsWith('/live/')) return 'watch';
    if (path === '/results') return 'search';
    if (/^\/(?:@[^/]+|(?:channel|c|user)\/[^/]+)\/shorts\/?$/.test(path)) return 'channel-shorts';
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

  const suggestedSearchLabels = new Set([
    'channels new to you', 'новые каналы для вас', 'нові канали для вас', 'de búsquedas relacionadas',
    'people also watched', 'people also search for',
    'другие зрители также смотрят', 'другие пользователи также смотрели', 'также смотрят', 'также ищут',
    'інші користувачі також дивилися', 'інші глядачі також дивляться', 'також дивляться', 'також шукають',
    'andere haben auch gesehen', 'andere nutzer haben sich auch angesehen', 'andere suchten auch nach',
    'otras personas también vieron', 'otros usuarios también han visto', 'otras personas también buscan',
  ]);

  function isSuggestedSearchShelf(block) {
    if (!block.matches('ytd-search ytd-shelf-renderer')) return false;
    const header = block.querySelector(':scope > #dismissible > .grid-subheader, :scope > .grid-subheader');
    if (!header) return false;
    return [...header.querySelectorAll('#title-container #title, #subtitle')].some(label =>
      suggestedSearchLabels.has(label.textContent.replace(/\s+/g, ' ').trim().toLowerCase()));
  }

  globalThis.stfSite = Object.freeze({
    subscriptions, autoplaySelector, shelfContainers, shelfMatches,
    pageFor, destinationFor, redirectAttempt, autoplayOn, isSubscriptionHighlightTitle, isSuggestedSearchShelf, guideFilterFor,
  });
})();
