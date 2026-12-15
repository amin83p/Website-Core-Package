(function () {
  function decodeHeaderBroadcastMessage(root) {
    const raw = String(root.getAttribute('data-header-broadcast-full') || '');
    if (!raw) return '';
    try {
      return decodeURIComponent(raw);
    } catch (_) {
      return raw;
    }
  }

  function initHeaderBroadcastDisplay() {
    const root = document.querySelector('[data-header-broadcast]');
    if (!root || root.getAttribute('data-header-broadcast-initialized') === '1') return;

    const full = decodeHeaderBroadcastMessage(root);
    if (!full) return;

    const staticEl = root.querySelector('[data-header-broadcast-static]');
    const marqueeEl = root.querySelector('[data-header-broadcast-marquee]');
    const textEl = root.querySelector('[data-header-broadcast-text]');
    const dupEl = root.querySelector('[data-header-broadcast-text-dup]');

    const useMarquee = root.getAttribute('data-use-typewriter') === '1';
    const parsedMs = Number.parseInt(String(root.getAttribute('data-typewriter-ms-per-char') || ''), 10);
    const msPerChar = Number.isFinite(parsedMs) ? Math.max(25, Math.min(80, parsedMs)) : 40;
    const reducedMotion = typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const animate = useMarquee && !reducedMotion && marqueeEl && textEl && dupEl;

    if (animate) {
      if (!String(textEl.textContent || '').trim()) textEl.textContent = full;
      if (!String(dupEl.textContent || '').trim()) dupEl.textContent = full;
      if (staticEl) staticEl.hidden = true;
      marqueeEl.hidden = false;
      const innerWidth = marqueeEl.scrollWidth;
      const pxPerSecond = Math.max(28, Math.min(160, 2000 / msPerChar));
      const durationSec = Math.max(12, Math.min(120, innerWidth / pxPerSecond));
      marqueeEl.style.setProperty('--header-broadcast-duration', `${durationSec}s`);
      root.classList.add('header-broadcast-is-scrolling');
    } else if (staticEl) {
      staticEl.hidden = false;
      staticEl.textContent = full;
      if (marqueeEl) marqueeEl.hidden = true;
    }

    root.setAttribute('data-header-broadcast-initialized', '1');
  }

  initHeaderBroadcastDisplay();
})();