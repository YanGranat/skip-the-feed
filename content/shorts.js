(() => {
  'use strict';

  const navigation = '#navigation-button-up, #navigation-button-down';
  const panel = '#shorts-panel-container, ytd-engagement-panel-section-list-renderer, ytd-comments';
  const overlay = '[role="dialog"], [role="menu"], [role="listbox"]';
  const editable = 'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="slider"]';
  let controller;

  function inViewer(target) {
    return target === window || target === document || target === document.body
      || target === document.documentElement || target.closest?.('ytd-shorts');
  }

  function blockScroll(event) {
    if (event.ctrlKey || event.metaKey || event.touches?.length > 1) return;
    if (!inViewer(event.target) || event.target.closest?.(overlay + ', ' + editable)) return;
    if (event.type === 'wheel' && !event.deltaY) return;
    if (event.target.closest?.(panel)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }

  function blockKey(event) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.target.isContentEditable) return;
    if (event.target.closest?.(overlay + ', ' + editable)) return;
    if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'].includes(event.key)
      || (event.shiftKey && ['KeyN', 'KeyP'].includes(event.code))) {
      // YouTube handles viewer shortcuts even when the guide or comments have focus.
      if (inViewer(event.target) && !event.target.closest?.(panel)) event.preventDefault();
      event.stopImmediatePropagation();
    }
  }

  function blockNavigation(event) {
    if (!event.target.closest?.('ytd-shorts') || !event.target.closest(navigation)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }

  function blockAdvance(event) {
    if (event.target.matches?.('ytd-shorts #shorts-player video')) event.stopImmediatePropagation();
  }

  function setBlocked(enabled) {
    const active = enabled && /^\/shorts(?:\/|$)/.test(location.pathname);
    if (active === Boolean(controller)) return;
    document.documentElement.toggleAttribute('data-stf-shorts-locked', active);
    if (!active) {
      controller.abort();
      controller = undefined;
      return;
    }
    controller = new AbortController();
    const options = { capture: true, signal: controller.signal };
    window.addEventListener('wheel', blockScroll, { ...options, passive: false });
    window.addEventListener('touchmove', blockScroll, { ...options, passive: false });
    window.addEventListener('keydown', blockKey, options);
    window.addEventListener('keyup', blockKey, options);
    window.addEventListener('click', blockNavigation, options);
    window.addEventListener('ended', blockAdvance, options);
  }

  globalThis.stfShorts = Object.freeze({ setBlocked });
})();
