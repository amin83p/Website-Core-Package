(function initPayItForwardPublicGallery(global) {
  'use strict';

  const PRE_SHOW_MS = 2000;
  const SPOTLIGHT_MS = 2200;
  const MODAL_MS = 10000;
  const PARADE_TILE_MS = 1080;
  const PARADE_TILE_SETTLE_MS = 360;
  const MODAL_HERO_LOOP_MS = 5200;
  const MODAL_STEP_PAUSE_MS = 520;
  const TILE_FX_CLASSES = [
    'pif-tile-fx-shine-mirror',
    'pif-tile-fx-paint-down',
    'pif-tile-fx-paint-up',
    'pif-tile-fx-paint-left',
    'pif-tile-fx-paint-right',
    'pif-tile-fx-diagonal-wipe',
    'pif-tile-fx-iris-reveal',
    'pif-tile-fx-glass-shimmer',
    'pif-tile-fx-velvet-glow',
    'pif-tile-fx-twin-shine'
  ];
  const TILE_FRAME_CLASSES = [
    'pif-frame-aurora',
    'pif-frame-gold-pulse',
    'pif-frame-neon-dash',
    'pif-frame-soft-frost',
    'pif-frame-ribbon',
    'pif-frame-elegant'
  ];
  const POST_CLOSE_MS = 2000;
  const IDLE_RESUME_MS = 5000;
  const IMAGE_LOAD_TIMEOUT_MS = 8000;
  const MODAL_SWAP_MS = 360;

  const state = {
    queue: [],
    index: 0,
    autoPlay: true,
    loadComplete: false,
    pagination: null,
    orgQuerySuffix: '',
    apiBase: '/pay-it-forward/api/gallery',
    reloading: false,
    timers: new Set(),
    modalInstance: null,
    userInteractedAt: 0,
    advanceAfterIdle: false,
    modalCloseReason: null,
    audioMuted: false,
    reducedMotion: false,
    exhausted: false,
    presentationGen: 0,
    modalHeroInterval: null,
    audioUnlockBound: false,
    audioAutoplayBlocked: false,
    audioUnlocked: false,
    currentModalItem: null,
    audioActivationWatchGen: 0,
    audioPendingUnmute: false,
    galleryGestureCapture: null
  };

  const AUDIO_SESSION_KEY = 'pifGallerySoundOk';

  function persistAudioSessionUnlock() {
    try {
      sessionStorage.setItem(AUDIO_SESSION_KEY, '1');
    } catch (_) { /* ignore */ }
  }

  function isGalleryUiTarget(target) {
    if (!target || typeof target.closest !== 'function') return false;
    return Boolean(target.closest('.pif-public-page, #pifStoryModal'));
  }

  function tryNavigationAudioUnlock() {
    try {
      if (navigator.userActivation?.isActive) {
        markAudioUnlocked('navigation-userActivation');
        return true;
      }
    } catch (_) { /* ignore */ }
    return false;
  }

  function consumeBootUserActivation() {
    if (global.__pifInlinePlayOk) {
      markAudioUnlocked('inline-autoplay');
      return true;
    }
    try {
      if (sessionStorage.getItem(AUDIO_SESSION_KEY) === '1') {
        markAudioUnlocked('session-prior-play');
      }
    } catch (_) { /* ignore */ }
    if (global.__pifBootActivation) {
      global.__pifBootActivation = false;
      markAudioUnlocked('boot-userActivation');
      return true;
    }
    return tryNavigationAudioUnlock();
  }

  function audioMatchesItem(audio, item) {
    const url = String(item?.audio?.url || '').trim();
    if (!url || !audio?.src) return false;
    try {
      return audio.src === new URL(url, global.location.href).href || audio.src.endsWith(url);
    } catch (_) {
      return audio.src.includes(url);
    }
  }

  function playInGestureStack(audio) {
    if (!audio?.src || state.audioMuted) return;
    audio.muted = state.audioMuted;
    const playPromise = audio.play();
    if (!playPromise || typeof playPromise.then !== 'function') return;
    playPromise.then(() => {
      state.audioPendingUnmute = false;
      markAudioUnlocked('gesture-play');
      persistAudioSessionUnlock();
      removeAudioTapPrompt();
      updateMuteButtonUi();
    }).catch(() => {
      playModalAudio(true, { allowMutedFallback: false, skipLayoutWait: true });
    });
  }

  function qs(id) {
    return document.getElementById(id);
  }

  function readBootstrap() {
    const el = qs('pifGalleryBootstrap');
    if (!el) return null;
    try {
      return JSON.parse(el.textContent || '{}');
    } catch (_) {
      return null;
    }
  }

  function clearTimers() {
    state.timers.forEach((id) => global.clearTimeout(id));
    state.timers.clear();
    stopTileParade();
    clearTileSpotlight();
    stopModalHeroLoop();
  }

  function clearTileParadeClasses(tile) {
    if (!tile) return;
    tile.classList.remove('pif-tile-parade-active', ...TILE_FX_CLASSES);
    const border = tile.querySelector('.pif-tile-parade-border');
    border?.classList.remove(...TILE_FRAME_CLASSES);
    const img = tile.querySelector('img');
    if (img) {
      img.style.animation = 'none';
      img.style.clipPath = '';
      void img.offsetWidth;
      img.style.animation = '';
    }
  }

  function shuffleList(list) {
    const deck = [...list];
    for (let i = deck.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [deck[i], deck[j]] = [deck[j], deck[i]];
    }
    return deck;
  }

  function createParadePicker(list) {
    let deck = shuffleList(list);
    let cursor = 0;
    return (avoid) => {
      if (cursor >= deck.length) {
        deck = shuffleList(list);
        cursor = 0;
        if (avoid && deck[0] === avoid && deck.length > 1) {
          [deck[0], deck[1]] = [deck[1], deck[0]];
        }
      }
      let pick = deck[cursor];
      cursor += 1;
      if (avoid && pick === avoid) {
        pick = list.find((item) => item !== avoid) || pick;
      }
      return pick;
    };
  }

  function restartTileFxAnimation(tile) {
    const img = tile?.querySelector('img');
    const sheen = tile?.querySelector('.pif-tile-parade-sheen');
    [img, sheen, tile].forEach((node) => {
      if (!node) return;
      node.style.animation = 'none';
      void node.offsetWidth;
      node.style.animation = '';
    });
    void tile.offsetWidth;
  }

  function stopTileParade() {
    const wrap = qs('pifMosaicWrap');
    const grid = qs('pifMosaicGrid');
    wrap?.classList.remove('pif-mosaic-parade');
    grid?.querySelectorAll('.pif-tile').forEach((tile) => clearTileParadeClasses(tile));
  }

  function clearTileSpotlight() {
    const wrap = qs('pifMosaicWrap');
    const grid = qs('pifMosaicGrid');
    wrap?.classList.remove('pif-mosaic-spotlight');
    grid?.querySelectorAll('.pif-tile--spotlight').forEach((tile) => {
      tile.classList.remove('pif-tile--spotlight');
    });
  }

  function scrollTileIntoView(tile) {
    if (!tile) return;
    const prefersReduced = state.reducedMotion;
    try {
      tile.scrollIntoView({
        behavior: prefersReduced ? 'auto' : 'smooth',
        block: 'center',
        inline: 'center'
      });
    } catch (_) {
      tile.scrollIntoView(true);
    }
    if (!prefersReduced) {
      schedule(120, () => {
        tile.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'center' });
      });
    }
  }

  async function runNextItemSpotlight(gen, entryId) {
    const wrap = qs('pifMosaicWrap');
    const grid = qs('pifMosaicGrid');
    if (!wrap || !grid || !entryId) return;
    if (state.reducedMotion) {
      const tileReduced = grid.querySelector(`[data-entry-id="${CSS.escape(String(entryId))}"]`);
      if (tileReduced) scrollTileIntoView(tileReduced);
      return;
    }

    clearTileSpotlight();
    stopTileParade();
    const tile = grid.querySelector(`[data-entry-id="${CSS.escape(String(entryId))}"]`);
    if (!tile) return;

    setActiveTile(entryId);
    wrap.classList.add('pif-mosaic-spotlight');
    tile.classList.add('pif-tile--spotlight');
    void tile.offsetWidth;
    scrollTileIntoView(tile);
    await pauseMs(320);
    if (gen !== state.presentationGen) return;
    scrollTileIntoView(tile);
    await pauseMs(SPOTLIGHT_MS);
    if (gen !== state.presentationGen) return;
    clearTileSpotlight();
  }

  async function runTileTransitionParade(gen) {
    const wrap = qs('pifMosaicWrap');
    const grid = qs('pifMosaicGrid');
    if (!wrap || !grid || state.reducedMotion) return;
    const tiles = [...grid.querySelectorAll('.pif-tile')];
    if (!tiles.length) return;

    stopTileParade();
    wrap.classList.add('pif-mosaic-parade');
    const pickFx = createParadePicker(TILE_FX_CLASSES);
    const pickFrame = createParadePicker(TILE_FRAME_CLASSES);
    const usedFx = [];
    const usedFrames = [];
    let lastFx = '';
    let lastFrame = '';

    for (let i = 0; i < tiles.length; i += 1) {
      if (gen !== state.presentationGen) break;
      tiles.forEach((tile) => clearTileParadeClasses(tile));
      const tile = tiles[i];
      const fxClass = pickFx(lastFx);
      const frameClass = pickFrame(lastFrame);
      lastFx = fxClass;
      lastFrame = frameClass;
      usedFx.push(fxClass);
      usedFrames.push(frameClass);
      const border = tile.querySelector('.pif-tile-parade-border');
      border?.classList.add(frameClass);
      tile.classList.add('pif-tile-parade-active', fxClass);
      restartTileFxAnimation(tile);
      await pauseMs(PARADE_TILE_MS);
      if (gen !== state.presentationGen) break;
      await pauseMs(PARADE_TILE_SETTLE_MS);
    }

    stopTileParade();
  }

  function beginGalleryGestureCapture() {
    if (state.galleryGestureCapture) return state.galleryGestureCapture;
    let settled = false;
    let resolvePromise;
    const promise = new Promise((resolve) => {
      resolvePromise = resolve;
    });
    const cleanup = () => {
      document.removeEventListener('pointerdown', onGesture, true);
      document.removeEventListener('keydown', onGesture, true);
    };
    const finish = (reason) => {
      if (settled) return;
      settled = true;
      state.galleryGestureCapture = null;
      cleanup();
      resolvePromise(reason);
    };
    const onGesture = (ev) => {
      if (!isGalleryUiTarget(ev?.target)) return;
      markAudioUnlocked('gallery-gesture');
      finish('gesture');
    };
    if (state.audioUnlocked) {
      finish('already-unlocked');
    } else {
      document.addEventListener('pointerdown', onGesture, true);
      document.addEventListener('keydown', onGesture, true);
    }
    state.galleryGestureCapture = { promise, finish };
    return state.galleryGestureCapture;
  }

  function endGalleryGestureCapture(reason) {
    state.galleryGestureCapture?.finish(reason);
  }

  function scheduleNavigationUnlockAttempts() {
    [0, 16, 40, 80, 120, 280, 600, 1200, 2200].forEach((ms) => {
      schedule(ms, () => {
        const unlocked = tryNavigationAudioUnlock();
        if (unlocked && isStoryModalVisible()) {
          attemptUnmuteStoryAudio(true);
        }
      });
    });
  }

  function whenAudioLayoutReady(audio, cb, maxFrames = 30) {
    let frames = 0;
    const tick = () => {
      const rect = audio.getBoundingClientRect();
      const measurable = rect.width > 0 && rect.height > 0;
      if (measurable || frames >= maxFrames) {
        cb(rect, measurable);
        return;
      }
      frames += 1;
      global.requestAnimationFrame(tick);
    };
    global.requestAnimationFrame(tick);
  }

  function runPreModalAutoplaySequence(fn, { entryId } = {}) {
    const targetEntryId = entryId || state.queue[state.index]?.id;
    const gen = state.presentationGen;
    const capture = beginGalleryGestureCapture();
    void (async () => {
      await runTileTransitionParade(gen);
      if (gen !== state.presentationGen) return;
      await runNextItemSpotlight(gen, targetEntryId);
      if (gen !== state.presentationGen) return;
      await pauseMs(PRE_SHOW_MS);
      if (gen !== state.presentationGen) return;
      endGalleryGestureCapture('pre-modal-opening');
      if (gen !== state.presentationGen) return;
      await capture.promise;
      if (gen !== state.presentationGen) return;
      fn();
    })();
  }

  function bumpPresentationGen() {
    state.presentationGen += 1;
    return state.presentationGen;
  }

  function pauseMs(ms) {
    return new Promise((resolve) => {
      schedule(ms, resolve);
    });
  }

  function charsPerMs(text) {
    const len = String(text || '').length;
    if (len > 280) return 20;
    if (len > 120) return 26;
    if (len > 60) return 34;
    return 46;
  }

  function runTypewriter(el, fullText, gen) {
    const full = String(fullText || '').trim();
    if (!el || !full) return Promise.resolve();
    if (gen !== state.presentationGen) return Promise.resolve();
    if (state.reducedMotion) {
      el.textContent = full;
      el.classList.remove('daily-public-typewriter-active');
      return Promise.resolve();
    }
    el.setAttribute('aria-label', full);
    el.textContent = '';
    el.classList.add('daily-public-typewriter-active');
    const stepMs = charsPerMs(full);
    return new Promise((resolve) => {
      let index = 0;
      const tick = () => {
        if (gen !== state.presentationGen) {
          el.classList.remove('daily-public-typewriter-active');
          resolve();
          return;
        }
        if (index > full.length) {
          el.classList.remove('daily-public-typewriter-active');
          resolve();
          return;
        }
        el.textContent = full.slice(0, index);
        index += 1;
        schedule(stepMs, tick);
      };
      tick();
    });
  }

  function schedule(ms, fn) {
    const id = global.setTimeout(() => {
      state.timers.delete(id);
      fn();
    }, ms);
    state.timers.add(id);
    return id;
  }

  function escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function variantClass(item) {
    const v = String(item?.layoutVariant || 'sm').toLowerCase();
    if (v === 'lg' || v === 'md') return `pif-tile--${v}`;
    return 'pif-tile--sm';
  }

  function setActiveTile(entryId) {
    const grid = qs('pifMosaicGrid');
    if (!grid) return;
    grid.querySelectorAll('.pif-tile--active').forEach((el) => el.classList.remove('pif-tile--active'));
    if (!entryId) return;
    const tile = grid.querySelector(`[data-entry-id="${CSS.escape(String(entryId))}"]`);
    if (tile) tile.classList.add('pif-tile--active');
  }

  function buildTileButton(item, staggerIndex) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `pif-tile ${variantClass(item)}`;
    btn.dataset.entryId = String(item.id || '');
    btn.style.animationDelay = `${Math.min(staggerIndex * 45, 400)}ms`;
    btn.innerHTML = `
      <span class="pif-tile-parade-border" aria-hidden="true"></span>
      <span class="pif-tile-parade-sheen" aria-hidden="true"></span>
      <span class="pif-tile-shine" aria-hidden="true"></span>
      <img src="${escapeHtml(item.photo?.url || '')}" alt="" loading="lazy" decoding="async">
      <span class="pif-tile-overlay">${escapeHtml(item.title || '')}</span>
      ${item?.audio?.url ? '<span class="pif-tile-audio-badge" aria-hidden="true"><i class="bi bi-volume-up-fill"></i></span>' : ''}
    `;
    btn.addEventListener('click', () => {
      onUserInteraction();
      markAudioUnlocked('tile-click');
      const idx = state.queue.findIndex((row) => String(row.id) === String(item.id));
      if (idx >= 0) state.index = idx;
      state.advanceAfterIdle = true;
      openStoryModal(item, { manual: true, fromUserGesture: true });
    });
    return btn;
  }

  function appendItems(items, startIndex) {
    const grid = qs('pifMosaicGrid');
    if (!grid || !Array.isArray(items) || !items.length) return;
    items.forEach((item, offset) => {
      grid.appendChild(buildTileButton(item, startIndex + offset));
    });
  }

  function waitForInitialImages(done) {
    const grid = qs('pifMosaicGrid');
    if (!grid) {
      done();
      return;
    }
    const imgs = [...grid.querySelectorAll('img')];
    if (!imgs.length) {
      done();
      return;
    }
    let pending = imgs.length;
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      done();
    };
    schedule(IMAGE_LOAD_TIMEOUT_MS, finish);
    const tick = () => {
      pending -= 1;
      if (pending <= 0) finish();
    };
    imgs.forEach((img) => {
      if (img.complete) tick();
      else {
        img.addEventListener('load', tick, { once: true });
        img.addEventListener('error', tick, { once: true });
      }
    });
  }

  function getModalInstance() {
    if (state.modalInstance) return state.modalInstance;
    const el = qs('pifStoryModal');
    if (!el || !global.bootstrap?.Modal) return null;
    state.modalInstance = global.bootstrap.Modal.getOrCreateInstance(el, { backdrop: true, keyboard: true });
    el.addEventListener('hidden.bs.modal', () => {
      onModalHidden();
    });
    el.addEventListener('shown.bs.modal', () => {
      onModalShown();
    });
    return state.modalInstance;
  }

  function markAudioUnlocked(source) {
    const wasUnlocked = state.audioUnlocked;
    state.audioUnlocked = true;
    state.audioAutoplayBlocked = false;
    if (!wasUnlocked) {
    }
  }

  function removeAudioTapPrompt() {
    qs('pifAudioTapPrompt')?.remove();
  }

  function startAudioActivationWatch(gen) {
    state.audioActivationWatchGen = gen;
    let attempts = 0;
    const maxAttempts = 160;
    const tick = () => {
      if (gen !== state.presentationGen || gen !== state.audioActivationWatchGen) return;
      if (attempts >= maxAttempts) return;
      attempts += 1;
      if (!isStoryModalVisible() || state.audioMuted) {
        schedule(200, tick);
        return;
      }
      const audio = qs('pifStoryModalAudio');
      if (!audio?.src) {
        schedule(200, tick);
        return;
      }
      if (!audio.paused && audio.currentTime > 0.02) return;
      tryNavigationAudioUnlock();
      if (state.audioUnlocked || navigator.userActivation?.isActive) {
        if (!state.audioUnlocked) markAudioUnlocked('activation-watch');
        playModalAudio(true);
        return;
      }
      schedule(200, tick);
    };
    tick();
  }

  function onModalShownAudio() {
    const item = state.currentModalItem;
    const hasAudio = Boolean(String(item?.audio?.url || '').trim());
    removeAudioTapPrompt();
    if (!hasAudio || state.audioMuted) return;
    const audio = qs('pifStoryModalAudio');
    if (audio && !audio.paused && audio.currentTime > 0.05 && audioMatchesItem(audio, item)) {
      updateMuteButtonUi();
      return;
    }
    prepareModalAudio(item);
    if (audio && !audio.paused && audio.currentTime > 0.05 && audioMatchesItem(audio, item)) {
      return;
    }
    if (audio) audio.currentTime = 0;
    tryNavigationAudioUnlock();
    playModalAudio(state.audioUnlocked || Boolean(navigator.userActivation?.isActive), {
      allowMutedFallback: !state.audioUnlocked
    });
    const gen = state.presentationGen;
    startAudioActivationWatch(gen);
  }

  function onModalShown() {
    startModalHeroLoop();
    onModalShownAudio();
  }

  function attemptUnmuteStoryAudio(fromUserIntent = false) {
    const audio = qs('pifStoryModalAudio');
    if (!audio?.src || state.audioMuted) return;
    audio.muted = false;
    state.audioPendingUnmute = false;
    playModalAudio(Boolean(fromUserIntent));
  }

  function bindAudioGestureUnlock() {
    if (state.audioUnlockBound) return;
    state.audioUnlockBound = true;
    const unlock = (ev) => {
      if (!isGalleryUiTarget(ev?.target)) return;
      markAudioUnlocked('page-pointer');
      if (!isStoryModalVisible()) return;
      const audio = qs('pifStoryModalAudio');
      if (!audio?.src || state.audioMuted) return;
      audio.muted = false;
      if (state.audioPendingUnmute || state.audioAutoplayBlocked) {
        playInGestureStack(audio);
        return;
      }
      if (audio.paused || audio.currentTime < 0.05) {
        playInGestureStack(audio);
      }
    };
    document.addEventListener('pointerdown', unlock, true);
    document.addEventListener('keydown', unlock, true);
  }

  function updateMuteButtonUi() {
    const btn = qs('pifStoryModalMute');
    const icon = qs('pifStoryModalMuteIcon');
    const audio = qs('pifStoryModalAudio');
    if (!btn || !icon) return;
    const muted = state.audioMuted || !audio || !audio.src;
    btn.setAttribute('aria-pressed', muted ? 'true' : 'false');
    btn.classList.toggle('is-muted', muted);
    icon.className = muted ? 'bi bi-volume-mute-fill' : 'bi bi-volume-up-fill';
    btn.title = muted ? 'Unmute story audio' : 'Mute story audio';
  }

  function triggerModalHeroShine() {
    const wrap = qs('pifStoryModalImageWrap');
    if (!wrap || state.reducedMotion || !wrap.classList.contains('is-hero-active')) return;
    wrap.classList.remove('is-hero-shine-play');
    void wrap.offsetWidth;
    wrap.classList.add('is-hero-shine-play');
  }

  function setModalImageHeroActive(active) {
    const wrap = qs('pifStoryModalImageWrap');
    if (!wrap) return;
    wrap.classList.toggle('is-hero-active', Boolean(active));
    if (active && !state.reducedMotion) triggerModalHeroShine();
    else wrap.classList.remove('is-hero-shine-play');
  }

  function startModalHeroLoop() {
    stopModalHeroLoop();
    if (state.reducedMotion) return;
    state.modalHeroInterval = global.setInterval(() => {
      if (!isStoryModalVisible()) {
        stopModalHeroLoop();
        return;
      }
      triggerModalHeroShine();
    }, MODAL_HERO_LOOP_MS);
  }

  function stopModalHeroLoop() {
    if (state.modalHeroInterval != null) {
      global.clearInterval(state.modalHeroInterval);
      state.modalHeroInterval = null;
    }
  }

  function stopModalAudio() {
    const audio = qs('pifStoryModalAudio');
    if (audio) {
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
    }
    const muteBtn = qs('pifStoryModalMute');
    muteBtn?.classList.add('d-none');
    removeAudioTapPrompt();
    setModalImageHeroActive(false);
    stopModalHeroLoop();
  }

  function showModalMuteControl(show) {
    const muteBtn = qs('pifStoryModalMute');
    if (show) muteBtn?.classList.remove('d-none');
    else muteBtn?.classList.add('d-none');
  }

  function logAudioPlayAttempt(audio, phase) {
    if (!audio) return;
    const rect = audio.getBoundingClientRect();
  }

  function shouldAttemptAudiblePlay(fromUserIntent) {
    return !state.audioMuted && (Boolean(fromUserIntent) || state.audioUnlocked);
  }

  function playModalAudio(fromUserIntent = false, { allowMutedFallback = true, skipLayoutWait = false } = {}) {
    const audio = qs('pifStoryModalAudio');
    if (!audio || !audio.src || state.audioMuted) return;
    if (!isStoryModalVisible()) return;
    const runAttempt = () => {
      const attemptPlay = () => {
        const tryAudible = shouldAttemptAudiblePlay(fromUserIntent);
        if (state.audioMuted) {
          audio.muted = true;
        } else if (tryAudible) {
          audio.muted = false;
        } else if (allowMutedFallback) {
          audio.muted = true;
        } else {
          audio.muted = false;
        }        const playPromise = audio.play();
        if (playPromise && typeof playPromise.then === 'function') {
          playPromise.then(() => {
            if (audio.muted && !state.audioMuted) {
              state.audioPendingUnmute = true;
              bindAudioGestureUnlock();
              return;
            }
            state.audioPendingUnmute = false;
            markAudioUnlocked(fromUserIntent ? 'play-intent' : 'play-ok');
            persistAudioSessionUnlock();
            removeAudioTapPrompt();
            updateMuteButtonUi();
          }).catch((err) => {
            if (err && err.name === 'NotAllowedError') {
              state.audioAutoplayBlocked = true;
              bindAudioGestureUnlock();
              if (allowMutedFallback && !state.audioMuted && !audio.muted) {
                audio.pause();
                audio.muted = true;                audio.play().then(() => {
                  state.audioPendingUnmute = true;
                  bindAudioGestureUnlock();
                }).catch((muteErr) => {
                });
              }
            }
          });
        }
      };
      if (skipLayoutWait || fromUserIntent) {
        attemptPlay();
        return;
      }
      whenAudioLayoutReady(audio, attemptPlay);
    };
    if (audio.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA) {
      runAttempt();
      return;
    }
    audio.addEventListener('canplay', runAttempt, { once: true });
    try {
      audio.load();
    } catch (_) { /* ignore */ }
  }

  function prepareModalAudio(item) {
    const audio = qs('pifStoryModalAudio');
    const url = String(item?.audio?.url || '').trim();
    if (!url || !audio) {
      showModalMuteControl(false);
      return false;
    }
    showModalMuteControl(true);
    audio.preload = 'auto';
    let resolved = url;
    try {
      resolved = new URL(url, global.location.href).href;
    } catch (_) { /* keep raw */ }
    if (audio.src !== resolved) {
      audio.pause();
      audio.src = url;
      audio.currentTime = 0;
    }
    audio.muted = state.audioMuted;
    updateMuteButtonUi();
    try {
      audio.load();
    } catch (_) { /* ignore */ }
    return true;
  }

  function waitForModalAudioPlayStart(gen) {
    const audio = qs('pifStoryModalAudio');
    const url = String(audio?.src || '').trim();
    if (!audio || !url || state.audioMuted) return Promise.resolve();
    if (!audio.paused && audio.currentTime > 0.01) return Promise.resolve();
    return new Promise((resolve) => {
      const finish = (reason) => {
        resolve();
      };
      if (gen !== state.presentationGen) {
        finish('cancelled');
        return;
      }
      const onPlaying = () => finish('playing');
      audio.addEventListener('playing', onPlaying, { once: true });
      schedule(300000, () => finish('wait-timeout'));
    });
  }

  function waitForModalAudioEnd(gen) {
    const audio = qs('pifStoryModalAudio');
    const url = String(audio?.src || '').trim();
    if (!audio || !url) return Promise.resolve();
    return new Promise((resolve) => {
      const finish = (reason) => {
        resolve();
      };
      if (gen !== state.presentationGen) {
        finish('cancelled');
        return;
      }
      if (audio.ended) {
        finish('already-ended');
        return;
      }
      const onEnded = () => finish('ended');
      audio.addEventListener('ended', onEnded, { once: true });
      const onMeta = () => {
        const dur = Number(audio.duration);
        if (Number.isFinite(dur) && dur > 0) {
          schedule(Math.ceil(dur * 1000) + 900, () => finish('duration-fallback'));
        }
      };
      audio.addEventListener('loadedmetadata', onMeta, { once: true });
      if (audio.readyState >= 1) onMeta();
      schedule(900000, () => finish('timeout'));
    });
  }

  function isStoryModalVisible() {
    const el = qs('pifStoryModal');
    return Boolean(el?.classList.contains('show'));
  }

  function playModalStageEnter() {
    const stage = qs('pifStoryModalStage');
    if (!stage || state.reducedMotion) return;
    stage.classList.remove('pif-modal-stage--swap-out', 'pif-modal-stage--swap-in');
    void stage.offsetWidth;
    stage.classList.add('pif-modal-stage--swap-in');
    stage.addEventListener('animationend', () => {
      stage.classList.remove('pif-modal-stage--swap-in');
    }, { once: true });
  }

  function applyModalMedia(item) {
    const img = qs('pifStoryModalImage');
    setModalImageHeroActive(false);
    if (img) {
      img.classList.remove('is-visible');
      img.src = item?.photo?.url || '';
      img.alt = item?.title ? `Photo for ${item.title}` : 'Pay it forward story photo';
      const reveal = () => {
        img.classList.add('is-visible');
        setModalImageHeroActive(true);
      };
      if (img.complete) reveal();
      else {
        img.addEventListener('load', reveal, { once: true });
        img.addEventListener('error', reveal, { once: true });
      }
    }
    setActiveTile(item?.id);
    const audio = qs('pifStoryModalAudio');
    if (audio) {
      audio.pause();
    }
    prepareModalAudio(item);
    setModalImageHeroActive(true);
  }

  async function runModalSwapIfNeeded(stage, gen) {
    if (!stage || !isStoryModalVisible() || state.reducedMotion) {
      playModalStageEnter();
      return;
    }
    stage.classList.remove('pif-modal-stage--swap-in');
    stage.classList.add('pif-modal-stage--swap-out');
    await pauseMs(MODAL_SWAP_MS);
    if (gen !== state.presentationGen) return;
    stage.classList.remove('pif-modal-stage--swap-out');
    void stage.offsetWidth;
    stage.classList.add('pif-modal-stage--swap-in');
    await new Promise((resolve) => {
      stage.addEventListener('animationend', resolve, { once: true });
      schedule(560, resolve);
    });
    stage.classList.remove('pif-modal-stage--swap-in');
  }

  async function typeModalCopy(item, gen, { immediate = false } = {}) {
    const title = qs('pifStoryModalTitle');
    const caption = qs('pifStoryModalCaption');
    const fullTitle = String(item?.title || '').trim();
    const fullCaption = String(item?.content || '').trim();
    if (immediate || state.reducedMotion) {
      if (title) title.textContent = fullTitle;
      if (caption) caption.textContent = fullCaption;
      title?.classList.remove('daily-public-typewriter-active');
      caption?.classList.remove('daily-public-typewriter-active');
      return;
    }
    if (title) title.textContent = '';
    if (caption) caption.textContent = '';
    await pauseMs(MODAL_STEP_PAUSE_MS);
    await runTypewriter(title, fullTitle, gen);
    if (gen !== state.presentationGen) return;
    await pauseMs(MODAL_STEP_PAUSE_MS);
    await runTypewriter(caption, fullCaption, gen);
  }

  async function scheduleAutoplayDismiss(item, gen) {
    if (!state.autoPlay || gen !== state.presentationGen) return;
    const hasAudio = Boolean(String(item?.audio?.url || '').trim());
    if (hasAudio && !state.audioMuted) {
      playModalAudio(state.audioUnlocked);
      await waitForModalAudioPlayStart(gen);
      await waitForModalAudioEnd(gen);
    } else {
      await pauseMs(MODAL_MS);
    }
    if (gen !== state.presentationGen) return;
    if (!isStoryModalVisible()) return;
    closeModalForAutoplay();
  }

  async function presentModalItem(item, { manual = false } = {}) {
    const stage = qs('pifStoryModalStage');
    const gen = bumpPresentationGen();
    const swapping = Boolean(stage && isStoryModalVisible() && !state.reducedMotion && !manual);

    applyModalMedia(item);
    if (swapping) {
      await runModalSwapIfNeeded(stage, gen);
    } else {
      await runModalSwapIfNeeded(null, gen);
    }
    if (gen !== state.presentationGen) return;

    await pauseMs(MODAL_STEP_PAUSE_MS);
    await typeModalCopy(item, gen, { immediate: manual });
    if (gen !== state.presentationGen) return;

    if (manual) {
      return;
    }
    if (state.autoPlay && !state.reducedMotion) {
      await scheduleAutoplayDismiss(item, gen);
    }
  }

  function closeModalForAutoplay() {
    state.modalCloseReason = 'autoplay';
    const modal = getModalInstance();
    if (modal) modal.hide();
  }

  function openStoryModal(item, { manual = false, fromUserGesture = false } = {}) {
    if (!item) return;
    const modal = getModalInstance();
    if (!modal) return;
    state.currentModalItem = item;
    scheduleNavigationUnlockAttempts();
    clearTimers();
    if (manual) {
      state.modalCloseReason = 'user';
      state.advanceAfterIdle = false;
    } else {
      state.modalCloseReason = null;
    }
    const visible = isStoryModalVisible();
    if (fromUserGesture) {
      markAudioUnlocked('open-gesture');
    }
    if (!visible) modal.show();
    else {
      onModalShown();
    }
    void presentModalItem(item, { manual });
  }

  function onModalHidden() {
    bumpPresentationGen();
    setActiveTile(null);
    stopModalAudio();
    const reason = state.modalCloseReason;
    state.modalCloseReason = null;
    if (!state.autoPlay || state.reducedMotion) return;
    if (reason === 'user' || state.advanceAfterIdle) {
      state.advanceAfterIdle = false;
      scheduleIdleResume();
      return;
    }
    runPreModalAutoplaySequence(() => advanceQueue());
  }

  function onUserInteraction() {
    state.userInteractedAt = Date.now();
    bumpPresentationGen();
    clearTimers();
  }

  function scheduleIdleResume() {
    schedule(IDLE_RESUME_MS, () => {
      if (!state.autoPlay) return;
      if (Date.now() - state.userInteractedAt < IDLE_RESUME_MS - 50) return;
      if (state.advanceAfterIdle) {
        advanceQueue();
      } else {
        armAutoplay();
      }
    });
  }

  function paginationMeta() {
    const p = state.pagination || {};
    const currentPage = Number(p.currentPage || p.page || 1);
    const totalPages = Math.max(1, Number(p.totalPages || 1));
    const limit = Number(p.limit || 24);
    const hasMore = typeof p.hasMore === 'boolean'
      ? p.hasMore
      : currentPage < totalPages;
    return { currentPage, totalPages, limit, hasMore };
  }

  function galleryPageUrl(pageNum) {
    const page = Math.max(1, Math.floor(Number(pageNum) || 1));
    const suffix = String(state.orgQuerySuffix || '');
    const pageQuery = `page=${encodeURIComponent(page)}`;
    if (!suffix) return `/pay-it-forward?${pageQuery}`;
    return `/pay-it-forward${suffix}&${pageQuery}`;
  }

  async function navigateAfterFullCycle() {
    if (state.reloading) return;
    state.reloading = true;
    clearTimers();
    const modal = getModalInstance();
    if (modal) {
      try {
        state.modalCloseReason = 'autoplay';
        modal.hide();
      } catch (_) { /* ignore */ }
    }
    const { currentPage, hasMore, totalPages } = paginationMeta();
    const pageCount = state.queue.length;
    const targetPage = (hasMore && currentPage < totalPages) ? currentPage + 1 : 1;
    const suffix = String(state.orgQuerySuffix || '');
    const qsPart = suffix ? (suffix.startsWith('?') ? `${suffix}&` : `?${suffix}&`) : '?';
    const fetchUrl = `${state.apiBase}${qsPart}page=${encodeURIComponent(targetPage)}`;
    try {
      const res = await global.fetch(fetchUrl, { headers: { Accept: 'application/json' }, credentials: 'same-origin' });
      const data = await res.json();
      if (!res.ok || data.status === 'error' || !Array.isArray(data.items)) {
        throw new Error(data.message || 'gallery fetch failed');
      }
      stopModalAudio();
      bumpPresentationGen();
      state.queue = [...data.items];
      state.pagination = data.pagination || null;
      state.index = 0;
      state.exhausted = false;
      state.reloading = false;
      const grid = qs('pifMosaicGrid');
      if (grid) {
        grid.innerHTML = '';
        appendItems(state.queue, 0);
      }
      const wrap = qs('pifMosaicWrap');
      waitForInitialImages(() => {
        if (wrap) wrap.classList.add('is-ready');
        global.history.replaceState({}, '', galleryPageUrl(targetPage));
        armAutoplay();
      });
    } catch (err) {
      state.reloading = false;
      global.location.assign(galleryPageUrl(targetPage));
    }
  }

  function advanceQueue() {
    if (!state.autoPlay || state.exhausted) return;
    state.index += 1;
    if (state.index >= state.queue.length) {
      state.exhausted = true;
      runPreModalAutoplaySequence(() => navigateAfterFullCycle());
      return;
    }
    const item = state.queue[state.index];
    runPreModalAutoplaySequence(() => openStoryModal(item, { manual: false }), { entryId: item?.id });
  }

  function armAutoplay() {
    if (!state.autoPlay || !state.loadComplete || state.reducedMotion || state.exhausted) return;
    if (!state.queue.length) return;
    clearTimers();
    const item = state.queue[state.index];
    runPreModalAutoplaySequence(() => {
      openStoryModal(item, { manual: false });
    }, { entryId: item?.id });
  }

  function onAutoPlayToggleChange(checked) {
    state.autoPlay = Boolean(checked);
    if (state.autoPlay) {
      markAudioUnlocked('autoplay-toggle');
    }
    clearTimers();
    stopModalAudio();
    if (!state.autoPlay) return;
    if (isStoryModalVisible()) playModalAudio(true);
    state.exhausted = false;
    state.reloading = false;
    armAutoplay();
  }

  function wireMuteButton() {
    const btn = qs('pifStoryModalMute');
    if (!btn) return;
    btn.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      state.audioMuted = !state.audioMuted;
      const audio = qs('pifStoryModalAudio');
      if (audio) {
        audio.muted = state.audioMuted;
        if (!state.audioMuted && audio.src) {
          markAudioUnlocked('mute-unmute');
          playModalAudio(true);
        }
      }
      updateMuteButtonUi();
    });
  }

  function boot() {
    state.reducedMotion = global.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches === true;
    const bootData = readBootstrap();
    if (!bootData) return;

    state.queue = Array.isArray(bootData.items) ? [...bootData.items] : [];
    state.pagination = bootData.pagination || null;
    state.orgQuerySuffix = String(bootData.orgQuerySuffix || '');
    state.apiBase = String(bootData.apiBase || '/pay-it-forward/api/gallery');
    state.autoPlay = bootData.autoPlayDefault !== false;

    const toggle = qs('pifAutoPlayToggle');
    if (toggle) {
      toggle.checked = state.autoPlay;
      toggle.addEventListener('change', () => onAutoPlayToggleChange(toggle.checked));
      toggle.addEventListener('click', () => {
        markAudioUnlocked('autoplay-toggle-click');
      });
    }

    wireMuteButton();
    bindAudioGestureUnlock();
    beginGalleryGestureCapture();
    tryNavigationAudioUnlock();
    scheduleNavigationUnlockAttempts();
    if (toggle?.checked) {
      const toggleLabel = toggle.closest('label');
      toggleLabel?.addEventListener('pointerdown', () => {
        markAudioUnlocked('autoplay-label');
      }, { once: true });
    }

    const wrap = qs('pifMosaicWrap');
    if (!state.queue.length) {
      if (wrap) wrap.classList.add('is-ready');
      return;
    }

    appendItems(state.queue, 0);
    consumeBootUserActivation();
    state.loadComplete = true;
    if (state.autoPlay && !state.reducedMotion && state.queue.length) {
      armAutoplay();
    }
    waitForInitialImages(() => {
      if (wrap) wrap.classList.add('is-ready');
    });

    const modalEl = qs('pifStoryModal');
    if (modalEl) {
      modalEl.addEventListener('hide.bs.modal', () => {
        if (state.modalCloseReason === 'autoplay') return;
        onUserInteraction();
        state.modalCloseReason = 'user';
        state.advanceAfterIdle = true;
      }, { capture: true });
    }
  }

  document.addEventListener('DOMContentLoaded', boot);
}(typeof window !== 'undefined' ? window : globalThis));