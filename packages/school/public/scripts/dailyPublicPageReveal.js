(function initDailyPublicPageReveal(global) {
  'use strict';

  const SHELL_SELECTOR = '.wod-public-shell, .wotd-public-shell';
  const BLOCK_SELECTOR = [
    ':scope > header',
    '.wod-public-hero-figure, .wotd-public-hero-figure',
    '.wod-public-word-row, .wotd-public-word-row',
    '.wod-public-phonetics',
    '.wod-public-chips',
    '.wotd-public-attribution',
    '.wotd-public-source-block',
    'p.wod-public-meta-lines, p.wotd-public-meta-lines',
    '.wod-hero-audio, .wotd-hero-audio',
    'article .wod-public-section, article .wotd-public-section',
    '.wod-public-feedback-footer, .wotd-public-feedback-footer'
  ].join(', ');

  const TITLE_SELECTOR = '.wod-public-word, .wotd-public-word';
  const BODY_TEXT_SELECTOR = '.wod-public-meaning, .wotd-public-meaning';

  function prefersReducedMotion() {
    try {
      return global.matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch (_) {
      return false;
    }
  }

  function compareDocumentOrder(a, b) {
    const pos = a.compareDocumentPosition(b);
    if (pos & Node.DOCUMENT_POSITION_FOLLOWING) return -1;
    if (pos & Node.DOCUMENT_POSITION_PRECEDING) return 1;
    return 0;
  }

  function pause(ms) {
    return new Promise((resolve) => {
      global.setTimeout(resolve, Math.max(0, ms));
    });
  }

  function charsPerMs(text) {
    const len = String(text || '').length;
    if (len > 120) return 14;
    if (len > 60) return 22;
    return 32;
  }

  function runTypewriter(el, fullText) {
    const full = String(fullText || '').trim();
    if (!el || !full) return Promise.resolve();
    el.setAttribute('aria-label', full);
    el.textContent = '';
    el.classList.add('daily-public-typewriter-active');
    const stepMs = charsPerMs(full);
    return new Promise((resolve) => {
      let index = 0;
      const tick = () => {
        if (index > full.length) {
          el.classList.remove('daily-public-typewriter-active');
          resolve();
          return;
        }
        el.textContent = full.slice(0, index);
        index += 1;
        global.setTimeout(tick, stepMs);
      };
      tick();
    });
  }

  function revealClipBlock(block) {
    block.classList.remove('daily-public-reveal-pending');
    block.classList.add('is-revealed');
    return pause(620);
  }

  async function revealBlock(block) {
    const titleRow = block.matches('.wod-public-word-row, .wotd-public-word-row');
    const titleEl = titleRow ? block.querySelector(TITLE_SELECTOR) : null;
    const bodyText = block.querySelector(BODY_TEXT_SELECTOR);

    if (titleRow && titleEl) {
      const fullTitle = titleEl.textContent;
      block.classList.remove('daily-public-reveal-pending');
      block.classList.add('is-revealed');
      block.style.opacity = '1';
      block.style.clipPath = 'none';
      block.style.transform = 'none';
      await runTypewriter(titleEl, fullTitle);
      return pause(90);
    }

    if (bodyText && block.matches('.wod-public-section, .wotd-public-section')) {
      const fullBody = bodyText.textContent;
      block.classList.remove('daily-public-reveal-pending');
      block.classList.add('is-revealed');
      block.style.opacity = '1';
      block.style.clipPath = 'none';
      block.style.transform = 'none';
      await runTypewriter(bodyText, fullBody);
      return pause(100);
    }

    if (block.matches('.wod-hero-audio, .wotd-hero-audio')) {
      const revealed = revealClipBlock(block);
      if (block.getAttribute('data-audio-autoplay') === 'true') {
        revealed.then(() => {
          if (global.DailyPublicPageAudioAutoplay && typeof global.DailyPublicPageAudioAutoplay.run === 'function') {
            global.DailyPublicPageAudioAutoplay.run();
          }
        });
      }
      return revealed;
    }

    return revealClipBlock(block);
  }

  function triggerAttachedAudioAutoplay() {
    if (global.DailyPublicPageAudioAutoplay && typeof global.DailyPublicPageAudioAutoplay.run === 'function') {
      global.DailyPublicPageAudioAutoplay.run();
    }
  }

  function showAllImmediately(shell) {
    shell.querySelectorAll('.daily-public-reveal-pending').forEach((node) => {
      node.classList.remove('daily-public-reveal-pending');
      node.classList.add('is-revealed');
      node.style.opacity = '';
      node.style.clipPath = '';
      node.style.transform = '';
    });
    shell.classList.add('daily-public-reveal-ready');
    triggerAttachedAudioAutoplay();
  }

  async function runSequence(shell) {
    const blocks = [...shell.querySelectorAll(BLOCK_SELECTOR)].sort(compareDocumentOrder);
    if (!blocks.length) {
      shell.classList.add('daily-public-reveal-ready');
      triggerAttachedAudioAutoplay();
      return;
    }

    blocks.forEach((block) => {
      block.classList.add('daily-public-reveal-pending');
    });

    for (const block of blocks) {
      await revealBlock(block);
    }

    shell.classList.add('daily-public-reveal-ready');
    triggerAttachedAudioAutoplay();
  }

  function init() {
    const shell = document.querySelector(SHELL_SELECTOR);
    if (!shell) {
      triggerAttachedAudioAutoplay();
      return;
    }
    if (prefersReducedMotion()) {
      showAllImmediately(shell);
      return;
    }
    runSequence(shell).catch(() => {
      showAllImmediately(shell);
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})(window);