(() => {
  'use strict';

  const { features, observe } = globalThis.stfSettings;
  const { autoplaySelector, pageFor, destinationFor, redirectAttempt, autoplayOn,
    isSubscriptionHighlightTitle, shelfContainers, shelfMatches, guideFilterFor } = globalThis.stfSite;
  const subscriptionBrowse = ':is(ytd-browse, ytd-two-column-browse-results-renderer)[page-subtype="subscriptions"]';
  const shelfSelector = ':is(ytd-rich-shelf-renderer, ytd-shelf-renderer, ytd-reel-shelf-renderer)';
  const shelfTitleSelector = '#title, #title-text, #grid-title, h2, h3, [role="heading"], yt-formatted-string[title]';
  const highlightAttribute = 'data-stf-subscription-highlight';
  const hiddenAttribute = 'data-stf-hidden-block';
  const guideEntries = 'ytd-guide-entry-renderer, ytd-mini-guide-entry-renderer';
  const guideGroups = 'ytd-guide-section-renderer, ytd-guide-collapsible-section-entry-renderer, ytd-guide-collapsible-entry-renderer';
  const guideFilters = ['hideExplore', 'hideMore', 'hideReportHistory'];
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
  let activeFilters = [];
  let containers = '';
  let blockFrame = 0;
  const markedBlocks = new Set();
  const pendingBlocks = new Set();
  const blockObserver = new MutationObserver(mutations => {
    for (const { target, addedNodes, removedNodes } of mutations) {
      for (let block = target.closest?.(containers); block; block = block.parentElement?.closest(containers)) {
        pendingBlocks.add(block);
      }
      for (const node of addedNodes) {
        if (node.matches?.(containers)) pendingBlocks.add(node);
        for (const block of node.querySelectorAll?.(containers) ?? []) pendingBlocks.add(block);
      }
      for (const node of removedNodes) {
        if (markedBlocks.has(node)) pendingBlocks.add(node);
        for (const block of node.querySelectorAll?.(`[${hiddenAttribute}]`) ?? []) pendingBlocks.add(block);
      }
    }
    if (pendingBlocks.size && !blockFrame) blockFrame = requestAnimationFrame(updateBlocks);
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
    watchMixedBlocks(filters, page);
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

  function watchMixedBlocks(filters, page) {
    const next = [...Object.keys(shelfMatches), ...guideFilters]
      .filter(key => filters.includes(key) && (key !== 'hideSearchShelves' || page === 'search'));
    if (next.length === activeFilters.length && next.every((key, index) => key === activeFilters[index])) return;
    activeFilters = next;
    blockObserver.disconnect();
    if (blockFrame) cancelAnimationFrame(blockFrame);
    pendingBlocks.clear();
    for (const block of markedBlocks) pendingBlocks.add(block);
    const selectors = next.map(key => shelfContainers[key]).filter(Boolean);
    if (next.some(key => guideFilters.includes(key))) selectors.push(guideEntries, guideGroups);
    containers = selectors.join(', ');
    if (containers) {
      for (const block of document.querySelectorAll(containers)) pendingBlocks.add(block);
    }
    updateBlocks();
    if (containers) {
      blockObserver.observe(document.documentElement, {
        subtree: true, childList: true, attributes: true, attributeFilter: ['href', 'is-shorts'],
      });
    }
  }

  function guideEntryFilter(entry) {
    const href = entry.querySelector('a[href]')?.getAttribute('href') ?? entry.getAttribute('href');
    return guideFilterFor(href);
  }

  function matchingFilters(block) {
    if (block.matches(guideEntries)) {
      const key = guideEntryFilter(block);
      return activeFilters.includes(key) ? key : '';
    }
    if (block.matches(guideGroups)) {
      const matches = new Set();
      for (const entry of block.querySelectorAll(guideEntries)) {
        if (entry.matches('#expander-item, #collapser-item, #header-entry:not([href]):not(:has(a[href]))')) continue;
        const key = guideEntryFilter(entry);
        if (!activeFilters.includes(key)) return '';
        matches.add(key);
      }
      return [...matches].join(' ');
    }
    return activeFilters.filter(key => shelfMatches[key] && block.matches(shelfMatches[key])).join(' ');
  }

  function updateBlocks() {
    blockFrame = 0;
    for (const block of pendingBlocks) {
      const matching = block.isConnected ? matchingFilters(block) : '';
      if (matching) {
        markedBlocks.add(block);
        if (block.getAttribute(hiddenAttribute) !== matching) block.setAttribute(hiddenAttribute, matching);
      } else if (markedBlocks.delete(block)) {
        block.removeAttribute(hiddenAttribute);
      }
    }
    pendingBlocks.clear();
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
