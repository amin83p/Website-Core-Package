(function initDailyPublicPageAudioAutoplay(global) {
  'use strict';

  const PLAYER_SELECTOR = '[data-audio-autoplay="true"][data-wod-audio-player], [data-audio-autoplay="true"][data-wotd-audio-player]';

  function audioSelectorForWrap(wrap) {
    if (wrap.matches('[data-wod-audio-player]')) return '.wod-audio-element';
    return '.wotd-audio-element';
  }

  let gestureUnlockBound = false;

  function bindGestureUnlock() {
    if (gestureUnlockBound) return;
    gestureUnlockBound = true;
    const onGesture = () => {
      const blocked = document.querySelectorAll('.public-audio-autoplay-blocked');
      if (!blocked.length) return;
      blocked.forEach((wrap) => {
        const audio = wrap.querySelector(audioSelectorForWrap(wrap));
        if (!audio || !audio.paused) return;
        tryPlay(audio, wrap);
      });
    };
    document.addEventListener('pointerdown', onGesture, true);
    document.addEventListener('keydown', onGesture, true);
  }

  function markBlocked(wrap) {
    wrap.classList.add('public-audio-autoplay-blocked');
    wrap.setAttribute('data-autoplay-hint', 'Tap anywhere or press play to start audio');
    bindGestureUnlock();
  }

  function clearBlocked(wrap) {
    wrap.classList.remove('public-audio-autoplay-blocked');
    wrap.removeAttribute('data-autoplay-hint');
  }

  function tryPlay(audio, wrap) {
    if (!audio.paused && audio.currentTime > 0) return;
    const playPromise = audio.play();
    if (!playPromise || typeof playPromise.then !== 'function') return;
    playPromise
      .then(() => {
        clearBlocked(wrap);
        wrap.classList.add('is-playing');
        const iconPlay = wrap.querySelector('.wod-audio-icon-play, .wotd-audio-icon-play');
        const iconPause = wrap.querySelector('.wod-audio-icon-pause, .wotd-audio-icon-pause');
        if (iconPlay) iconPlay.classList.add('d-none');
        if (iconPause) iconPause.classList.remove('d-none');
      })
      .catch((err) => {
        if (err && err.name === 'NotAllowedError') {
          markBlocked(wrap);
        }
      });
  }

  function playWhenReady(wrap, audio) {
    audio.preload = 'auto';
    const attempt = () => tryPlay(audio, wrap);
    if (audio.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
      attempt();
      return;
    }
    const onReady = () => attempt();
    audio.addEventListener('canplay', onReady, { once: true });
    audio.addEventListener('loadeddata', onReady, { once: true });
    if (typeof audio.load === 'function') {
      try {
        audio.load();
      } catch (_) { /* ignore */ }
    }
  }

  function run() {
    const wraps = document.querySelectorAll(PLAYER_SELECTOR);
    if (!wraps.length) return;
    wraps.forEach((wrap) => {
      const audio = wrap.querySelector(audioSelectorForWrap(wrap));
      if (!audio) return;
      if (!audio.paused && audio.currentTime > 0) return;
      playWhenReady(wrap, audio);
    });
  }

  global.DailyPublicPageAudioAutoplay = { run };

  function scheduleEarlyAttempt() {
    const attempt = () => run();
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', attempt, { once: true });
    } else {
      attempt();
    }
  }

  scheduleEarlyAttempt();

  if (document.readyState === 'complete') {
    run();
  } else {
    global.addEventListener('load', run, { once: true });
  }
})(window);