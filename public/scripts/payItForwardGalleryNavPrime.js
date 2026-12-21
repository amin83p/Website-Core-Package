(function primePayItForwardGalleryNavigation(global) {
  'use strict';
  global.addEventListener('pointerdown', (ev) => {
    const anchor = ev.target?.closest?.('a[href*="/pay-it-forward"]');
    if (!anchor || anchor.target === '_blank') return;
    try {
      sessionStorage.setItem('pifGalleryNavPrime', String(Date.now()));
    } catch (_) { /* ignore */ }
  }, true);
}(window));