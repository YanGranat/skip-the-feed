(() => {
  'use strict';

  const promoSelector = 'ytd-popup-container yt-mealbar-promo-renderer';
  let active = false;

  function dismissOffer(promo) {
    const link = promo.querySelector('#action-button a[href]');
    if (!link || link.origin !== location.origin || !/^\/premium\/?$/.test(link.pathname)) return;
    if (!promo.getClientRects().length) return;
    // Close only this popup without submitting the dismiss button's feedback command.
    promo.dispatchEvent(new CustomEvent('yt-action', {
      bubbles: true,
      composed: true,
      detail: { actionName: 'yt-close-popup-action', args: [promo.localName], returnValue: [] },
    }));
  }

  function onPopupOpened(event) {
    if (event.target.matches?.(promoSelector)) dismissOffer(event.target);
  }

  function setActive(enabled) {
    if (active === enabled) return;
    active = enabled;
    if (enabled) {
      document.addEventListener('yt-popup-opened', onPopupOpened, true);
      for (const promo of document.querySelectorAll(promoSelector)) dismissOffer(promo);
    } else {
      document.removeEventListener('yt-popup-opened', onPopupOpened, true);
    }
  }

  globalThis.stfPremium = Object.freeze({ setActive });
})();
