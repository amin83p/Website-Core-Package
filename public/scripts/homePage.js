(function initHomeShowcase() {
  'use strict';
  const root = document.getElementById('homeHeroSlide');
  if (!root) return;

  root.querySelectorAll('.home-slide-image').forEach(image => {
    // The uploads directory can be empty on new installations.
    const useIllustration = () => { image.hidden = true; };
    image.addEventListener('error', useIllustration, { once: true });
    if (image.complete && !image.naturalWidth) useIllustration();
  });

  const toggle = root.querySelector('[data-slide-toggle]');
  if (!toggle || !window.bootstrap?.Carousel) return;
  const carousel = window.bootstrap.Carousel.getOrCreateInstance(root, { pause: false });
  const index = root.querySelector('[data-slide-index]');
  root.addEventListener('slid.bs.carousel', event => {
    index.textContent = String(event.to + 1).padStart(2, '0');
  });

  let playing = false;
  function setPlaying(value) {
    playing = value;
    if (playing) carousel.cycle();
    else carousel.pause();
    toggle.setAttribute('aria-label', playing ? 'Pause slideshow' : 'Play slideshow');
    toggle.querySelector('i').className = playing ? 'bi bi-pause-fill' : 'bi bi-play-fill';
  }
  toggle.addEventListener('click', () => setPlaying(!playing));
  setPlaying(!window.matchMedia('(prefers-reduced-motion: reduce)').matches);
})();
