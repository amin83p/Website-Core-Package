(() => {
  'use strict';

  // The resting layout is always visible, even if scripts or observers are unavailable.
  if (!window.IntersectionObserver || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const main = document.querySelector('main');
  if (!main) return;

  const cards = [
    '.home-daily-widget', '.home-stat-chip', '.home-card', '.home-step-item',
    '.home-support-card', '.home-cta', '.bio-hero + .row .home-panel',
    '.pte-highlight-chip', '.about-field-item', '.about-role-card', '.offer-item',
    '.offer-resume', '.offer-service-panel', '.contact-panel', '.notices-card',
    '.notices-toc', '.site-notice-card', '.pif-tile', '.news-story-card',
    '.news-spotlight', '.news-glass-card', '.news-end-card', '.news-stats-metric-card',
    '.news-stats-panel', '.pte-practice .pte-showcase-block', '.pte-practice .pte-feature-card',
    '.pte-practice .pte-path-item', '.pte-practice .pte-type-card', '.pte-skill-showcase',
    '.pte-package-card', '.pte-package-join-banner', '.pte-package-intro > div',
    '.public-form-body .form-container'
  ].join(', ');

  function clearArrival(event) {
    if (event.animationName !== 'public-settle') return;
    event.target.classList.remove('public-card-arrival');
    event.target.style.removeProperty('--arrival-delay');
  }
  main.addEventListener('animationend', clearArrival);
  main.addEventListener('animationcancel', clearArrival);

  const observer = new IntersectionObserver(entries => {
    let lastTop = -Infinity;
    let step = 0;
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      const card = entry.target;
      observer.unobserve(card);
      // A group entering together settles from left to right. Never delay a new row.
      const top = entry.boundingClientRect.top;
      step = Math.abs(top - lastTop) < 12 ? Math.min(step + 1, 3) : 0;
      lastTop = top;
      if (card.matches(':focus-within, :target') || card.closest(':target')) continue;
      card.style.setProperty('--arrival-delay', (step * 65) + 'ms');
      card.classList.add('public-card-arrival');
    }
  });
  main.querySelectorAll(cards).forEach(card => {
    if (!card.parentElement.closest(cards)) observer.observe(card);
  });

  // The gallery builds tiles after the initial HTML and can append more pages.
  const mosaic = main.querySelector('#pifMosaicGrid');
  if (mosaic) {
    new MutationObserver(changes => {
      for (const change of changes) {
        for (const tile of change.removedNodes) {
          if (tile.nodeType === 1) observer.unobserve(tile);
        }
        for (const tile of change.addedNodes) {
          if (tile.matches?.('.pif-tile:not(.public-card-arrival)')) observer.observe(tile);
        }
      }
    }).observe(mosaic, { childList: true });
  }
})();
