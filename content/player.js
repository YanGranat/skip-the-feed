(() => {
  'use strict';

  const commentPanel = 'ytd-engagement-panel-section-list-renderer[target-id="engagement-panel-comments-section"]';
  const controls = '.ytp-popup, .ytp-volume-panel, [role="menu"], [role="dialog"], input, textarea, select, [contenteditable]';
  let hideRelated = false;
  let hideComments = false;

  function fullscreenPlayer() {
    if (!document.fullscreenElement) return null;
    return document.querySelector('#movie_player.ytp-fullscreen:not(.ended-mode)');
  }

  function blockGridScroll(event) {
    if (!event.deltaY || event.ctrlKey || event.metaKey || event.target.closest?.(controls)) return;
    const player = fullscreenPlayer();
    if (player?.contains(event.target) && player.querySelector('.ytp-fullscreen-grid')) {
      event.stopImmediatePropagation();
    }
  }

  function blockGridShortcut(event) {
    if (event.code !== 'KeyV' || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const player = fullscreenPlayer();
    if (!player || !player.querySelector('.ytp-fullscreen-grid')) return;
    if (event.target !== document.body && event.target !== document.documentElement && !player.contains(event.target)) return;
    if (!event.target.closest?.(controls)) event.stopImmediatePropagation();
  }

  function setActive(filters) {
    const related = filters.includes('hideRelated');
    const comments = filters.includes('hideComments');
    if (related !== hideRelated) {
      hideRelated = related;
      if (related) {
        window.addEventListener('wheel', blockGridScroll, { capture: true, passive: true });
        window.addEventListener('keydown', blockGridShortcut, true);
        // A grid opened before the filter was enabled leaves the player dimmed.
        fullscreenPlayer()?.querySelector(':scope.ytp-fullscreen-grid-active .ytp-fullscreen-grid-expand-button')?.click();
      } else {
        window.removeEventListener('wheel', blockGridScroll, true);
        window.removeEventListener('keydown', blockGridShortcut, true);
      }
    }
    if (comments && !hideComments) {
      // Let YouTube restore the video width before hiding an open comments panel.
      document.querySelector(
        commentPanel + '[visibility="ENGAGEMENT_PANEL_VISIBILITY_EXPANDED"] #visibility-button button'
      )?.click();
    }
    hideComments = comments;
  }

  globalThis.stfPlayer = Object.freeze({ setActive });
})();
