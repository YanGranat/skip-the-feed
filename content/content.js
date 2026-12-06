(() => {
  'use strict';

  const { features, observe } = globalThis.stfSettings;
  const { autoplaySelector, pageFor, destinationFor, redirectAttempt, autoplayOn,
    isSubscriptionHighlightTitle, shelfContainers, shelfMatches } = globalThis.stfSite;
  const subscriptionBrowse = ':is(ytd-browse, ytd-two-column-browse-results-renderer)[page-subtype="subscriptions"]';
  const shelfSelector = ':is(ytd-rich-shelf-renderer, ytd-shelf-renderer, ytd-reel-shelf-renderer)';
  const shelfTitleSelector = '#title, #title-text, #grid-title, h2, h3, [role="heading"], yt-formatted-string[title]';
  const highlightAttribute = 'data-stf-subscription-highlight';
  const shelfAttribute = 'data-stf-hidden-shelf';
  const playerVisibilityAttributes = ['hidden', 'aria-hidden', 'class', 'style'];
  const redirectKey = 'stf:home-redirect';
  const navigation = performance.getEntriesByType('navigation')[0];
  let settings;
  let frame = 0;
  let autoplayActive = false;
  let player;
  let attempted = new WeakSet();
  let usedDirectEntry = false;
  const autoplayObserver = new MutationObserver(mutations => {
    for (const { target, attributeName, oldValue } of mutations) {
      if (!attempted.has(target)) continue;
      const checked = target.getAttribute('aria-checked');
      const wasOff = (attributeName === 'aria-checked' && oldValue === 'false')
        || (attributeName === 'data-is-autonav-enabled' && oldValue !== 'true'
          && checked !== 'true' && checked !== 'false');
      if (wasOff || !autoplayOn(target)) attempted.delete(target);
    }
    if (document.getElementById('movie_player') !== player || mutations.some(({ target, attributeName }) =>
      player?.contains(target)
      || (player && playerVisibilityAttributes.includes(attributeName) && target.contains(player)))) {
      scheduleAutoplay();
    }
  });
  let highlightsActive = false;
  let highlightsFrame = 0;
  let markedHighlights = new Set();
  const highlightsObserver = new MutationObserver(() => {
    if (!highlightsFrame) highlightsFrame = requestAnimationFrame(markSubscriptionHighlights);
  });
  let shelfFilters = [];
  let shelfFrame = 0;
  const markedShelves = new Set();
  const pendingShelves = new Set();
  const shelfObserver = new MutationObserver(mutations => {
    const containers = shelfFilters.map(key => shelfContainers[key]).join(', ');
    for (const { target, addedNodes, removedNodes } of mutations) {
      for (let shelf = target.closest?.(containers); shelf; shelf = shelf.parentElement?.closest(containers)) {
        pendingShelves.add(shelf);
      }
      for (const node of addedNodes) {
        if (node.matches?.(containers)) pendingShelves.add(node);
        for (const shelf of node.querySelectorAll?.(containers) ?? []) pendingShelves.add(shelf);
      }
      for (const node of removedNodes) {
        if (markedShelves.has(node)) pendingShelves.add(node);
        for (const shelf of node.querySelectorAll?.(`[${shelfAttribute}]`) ?? []) pendingShelves.add(shelf);
      }
    }
    if (pendingShelves.size && !shelfFrame) shelfFrame = requestAnimationFrame(updateShelves);
  });

  function previousRedirect() {
    try {
      const stored = sessionStorage.getItem(redirectKey);
      return stored === null ? null : JSON.parse(stored) ?? null;
    } catch (error) {
      if (error instanceof SyntaxError) return null;
    }
  }

  function rememberRedirect(attempt) {
    try {
      sessionStorage.setItem(redirectKey, JSON.stringify(attempt));
      return true;
    } catch {
      return false;
    }
  }

  function clearRedirect() {
    try {
      sessionStorage.removeItem(redirectKey);
    } catch {
      // Storage can be disabled by the browser.
    }
  }

  function syncPage() {
    const root = document.documentElement;
    if (!settings || !root) return;
    const path = location.pathname;
    const page = pageFor(path);
    const filters = settings.enabled ? features.filter(key => settings[key]) : [];
    root.dataset.stfPage = page;
    const redirect = previousRedirect();
    if (redirect && (!settings.enabled || !settings.redirectHome || (page !== 'home' && page !== 'subscriptions'))) {
      clearRedirect();
    }
    const applyFilters = canRedirect => {
      root.dataset.stfFilters = (canRedirect ? filters : filters.filter(key => key !== 'redirectHome')).join(' ');
    };
    applyFilters(redirect !== undefined);
    watchSubscriptionHighlights(page === 'subscriptions' && settings.enabled && settings.hideSubscriptionHighlights);
    watchMixedShelves(filters, page);
    const destination = destinationFor(path, settings);
    if (destination && redirect !== undefined) {
      const referrer = document.referrer && new URL(document.referrer).hostname;
      const directEntry = !usedDirectEntry && referrer !== 'www.youtube.com' && referrer !== 'youtube.com' && navigation?.type === 'navigate'
        && navigation.name.split('#')[0] === location.href.split('#')[0] && navigation.redirectCount === 0;
      usedDirectEntry = true;
      const attempt = redirectAttempt(Date.now(), redirect, directEntry);
      if (attempt && rememberRedirect(attempt)) {
        location.replace(destination);
        return;
      }
      if (attempt) applyFilters(false);
    }
    attachAutoplay();
  }

  function watchSubscriptionHighlights(active) {
    if (active === highlightsActive) return;
    highlightsActive = active;
    if (active) {
      markSubscriptionHighlights();
      highlightsObserver.observe(document.documentElement, {
        subtree: true, childList: true, characterData: true, attributes: true,
        attributeFilter: ['id', 'is-shorts', 'page-subtype', 'role', 'title'],
      });
    } else {
      highlightsObserver.disconnect();
      if (highlightsFrame) cancelAnimationFrame(highlightsFrame);
      highlightsFrame = 0;
      for (const block of markedHighlights) block.removeAttribute(highlightAttribute);
      markedHighlights.clear();
    }
  }

  function markSubscriptionHighlights() {
    highlightsFrame = 0;
    const shelves = document.querySelectorAll(`${subscriptionBrowse} ${shelfSelector}`);
    const nextHighlights = new Set();
    for (const shelf of shelves) {
      const matches = !shelf.hasAttribute('is-shorts') && [...shelf.querySelectorAll(shelfTitleSelector)].some(heading =>
        heading.closest(shelfSelector) === shelf
        && !shelf.contains(heading.closest('#contents, ytd-rich-item-renderer, yt-lockup-view-model'))
        && (isSubscriptionHighlightTitle(heading.textContent)
          || isSubscriptionHighlightTitle(heading.getAttribute('title') ?? '')));
      if (!matches) continue;
      nextHighlights.add(shelf);
      if (!shelf.matches(':only-child')) continue;
      const parent = shelf.parentElement;
      const section = parent.matches('#content:only-child') ? parent.parentElement : parent;
      if (section?.matches('ytd-rich-section-renderer')) nextHighlights.add(section);
    }
    for (const block of markedHighlights) {
      if (!nextHighlights.has(block)) block.removeAttribute(highlightAttribute);
    }
    for (const block of nextHighlights) {
      if (!markedHighlights.has(block)) block.setAttribute(highlightAttribute, '');
    }
    markedHighlights = nextHighlights;
  }

  function watchMixedShelves(filters, page) {
    const next = Object.keys(shelfMatches)
      .filter(key => filters.includes(key) && (key !== 'hideSearchShelves' || page === 'search'));
    if (next.length === shelfFilters.length && next.every((key, index) => key === shelfFilters[index])) return;
    shelfFilters = next;
    shelfObserver.disconnect();
    if (shelfFrame) cancelAnimationFrame(shelfFrame);
    pendingShelves.clear();
    for (const shelf of markedShelves) pendingShelves.add(shelf);
    const selectors = shelfFilters.map(key => shelfContainers[key]).join(', ');
    if (selectors) {
      for (const shelf of document.querySelectorAll(selectors)) pendingShelves.add(shelf);
    }
    updateShelves();
    if (shelfFilters.length) {
      shelfObserver.observe(document.documentElement, {
        subtree: true, childList: true, attributes: true, attributeFilter: ['href', 'is-shorts'],
      });
    }
  }

  function updateShelves() {
    shelfFrame = 0;
    for (const shelf of pendingShelves) {
      const matching = shelf.isConnected ? shelfFilters.filter(key => shelf.matches(shelfMatches[key])).join(' ') : '';
      if (matching) {
        markedShelves.add(shelf);
        if (shelf.getAttribute(shelfAttribute) !== matching) shelf.setAttribute(shelfAttribute, matching);
      } else if (markedShelves.delete(shelf)) {
        shelf.removeAttribute(shelfAttribute);
      }
    }
    pendingShelves.clear();
  }

  function attachAutoplay() {
    const active = settings.enabled && settings.disableAutoplay && pageFor(location.pathname) === 'watch';
    if (active === autoplayActive) {
      if (active) scheduleAutoplay();
      return;
    }
    autoplayActive = active;
    if (active) {
      autoplayObserver.observe(document.documentElement, {
        subtree: true, childList: true, attributes: true,
        attributeOldValue: true,
        attributeFilter: ['aria-checked', 'data-is-autonav-enabled', ...playerVisibilityAttributes],
      });
      scheduleAutoplay();
    } else {
      autoplayObserver.disconnect();
      cancelAnimationFrame(frame);
      frame = 0;
      player = null;
      attempted = new WeakSet();
    }
  }

  function scheduleAutoplay() {
    if (!frame) frame = requestAnimationFrame(() => {
      frame = 0;
      if (!settings?.enabled || !settings.disableAutoplay || pageFor(location.pathname) !== 'watch') return;
      const nextPlayer = document.getElementById('movie_player');
      if (player !== nextPlayer) {
        player = nextPlayer;
        attempted = new WeakSet();
      }
      for (const button of document.querySelectorAll(autoplaySelector)) {
        if (!autoplayOn(button)) {
          attempted.delete(button);
        } else if (!attempted.has(button) && button.getClientRects().length
          && !button.closest('[hidden], [aria-hidden="true"]') && getComputedStyle(button).visibility === 'visible') {
          attempted.add(button);
          button.click();
        }
      }
    });
  }

  observe(chrome.storage, next => {
    settings = next;
    syncPage();
  });
  for (const event of ['yt-navigate-start', 'yt-navigate-finish', 'yt-page-data-updated']) {
    document.addEventListener(event, syncPage, true);
  }
  document.addEventListener('click', event => {
    if (!event.isTrusted || event.button !== 0 || !settings?.enabled || !settings.redirectHome) return;
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    const link = event.target.closest?.('a[href]');
    if (link && (!link.target || link.target === '_self') && link.origin === location.origin
      && link.pathname === '/' && previousRedirect()) {
      clearRedirect();
    }
  }, true);
  document.addEventListener('DOMContentLoaded', syncPage, { once: true });
  window.addEventListener('popstate', syncPage);
  window.addEventListener('pageshow', syncPage);
})();
