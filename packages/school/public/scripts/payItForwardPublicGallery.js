(function initPayItForwardPublicGallery(global) {
  'use strict';

  const PRE_SHOW_MS = 2000;
  const SPOTLIGHT_MS = 2200;
  const MODAL_MS = 10000;
  const TILE_FX_CLASSES = ['pif-tile-fx-shine', 'pif-tile-fx-shine-mirror', 'pif-tile-fx-paint-down'];
  const TILE_FRAME_CLASSES = ['pif-frame-gold', 'pif-frame-rose', 'pif-frame-sage'];
  const POST_CLOSE_MS = 2000;
  const IDLE_RESUME_MS = 5000;
  const pickStoryLayout = createParadePicker(['album', 'cinema', 'letter']);
  const pickTileEffect = createParadePicker(TILE_FX_CLASSES);
  const pickTileFrame = createParadePicker(TILE_FRAME_CLASSES);

  const state = {
    queue: [],
    index: 0,
    autoPlay: true,
    pagination: null,
    orgQuerySuffix: '',
    apiBase: '/pay-it-forward/api/gallery',
    reloading: false,
    timers: new Set(),
    modalInstance: null,
    slideshowRunning: false,
    narrationPaused: false,
    modalCloseReason: null,
    audioMuted: false,
    reducedMotion: false,
    presentationGen: 0,
    audioWait: null,
    audioUnlockBound: false,
    audioAutoplayBlocked: false,
    audioUnlocked: false,
    currentModalItem: null,
    audioActivationWatchGen: 0,
    audioPendingUnmute: false,
    galleryGestureCapture: null,
    presentation: {
      preShowMs: PRE_SHOW_MS,
      spotlightMs: SPOTLIGHT_MS,
      modalDisplayMs: MODAL_MS,
      postCloseMs: POST_CLOSE_MS,
      idleResumeMs: IDLE_RESUME_MS
    },
    playlistTracks: [],
    playlistIndex: 0,
    playlistEndedBound: false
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

  function clampMsValue(value, fallback) {
    const n = Number.parseInt(String(value), 10);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(0, Math.min(120000, n));
  }

  function applyGallerySettings(bootData) {
    const settings = bootData?.gallerySettings && typeof bootData.gallerySettings === 'object'
      ? bootData.gallerySettings
      : {};
    const pres = settings.presentation && typeof settings.presentation === 'object' ? settings.presentation : {};
    state.presentation = {
      preShowMs: clampMsValue(pres.preShowMs, PRE_SHOW_MS),
      spotlightMs: clampMsValue(pres.spotlightMs, SPOTLIGHT_MS),
      modalDisplayMs: clampMsValue(pres.modalDisplayMs, MODAL_MS),
      postCloseMs: clampMsValue(pres.postCloseMs, POST_CLOSE_MS),
      idleResumeMs: clampMsValue(pres.idleResumeMs, IDLE_RESUME_MS)
    };
    const list = Array.isArray(settings.audioPlaylist) ? settings.audioPlaylist : [];
    state.playlistTracks = list
      .filter((row) => row && String(row.url || '').trim())
      .map((row) => ({
        url: String(row.url).trim(),
        fileName: String(row.fileName || '').trim()
      }));
    if (state.playlistIndex >= state.playlistTracks.length) state.playlistIndex = 0;
  }

  function isPlaylistActive() {
    return state.playlistTracks.length > 0;
  }

  function getPlaylistAudioEl() {
    return qs('pifPlaylistAudio');
  }

  function wirePlaylistAudioOnce() {
    if (state.playlistEndedBound) return;
    const audio = getPlaylistAudioEl();
    if (!audio) return;
    state.playlistEndedBound = true;
    audio.addEventListener('ended', () => {
      if (!isPlaylistActive()) return;
      state.playlistIndex = (state.playlistIndex + 1) % state.playlistTracks.length;
      playCurrentPlaylistTrack({ continuing: true });
    });
  }

  function playlistSrcMatches(audio, url) {
    const trackUrl = String(url || '').trim();
    if (!trackUrl || !audio?.src) return false;
    try {
      return audio.src === new URL(trackUrl, global.location.href).href || audio.src.endsWith(trackUrl);
    } catch (_) {
      return audio.src.includes(trackUrl);
    }
  }

  function playCurrentPlaylistTrack({ continuing = false } = {}) {
    if (!isPlaylistActive() || state.audioMuted || !state.audioUnlocked) return;
    if (state.narrationPaused && !continuing) return;
    const track = state.playlistTracks[state.playlistIndex];
    const audio = getPlaylistAudioEl();
    if (!track?.url || !audio) return;
    audio.muted = state.audioMuted;
    audio.preload = 'auto';
    if (!playlistSrcMatches(audio, track.url)) {
      audio.src = track.url;
      audio.load();
    }
    if (!state.autoPlay || state.narrationPaused) return;
    const playPromise = audio.play();
    if (playPromise && typeof playPromise.then === 'function') {
      playPromise.then(() => {
        persistAudioSessionUnlock();
        updateMuteButtonUi();
      }).catch(() => {});
    }
  }

  function pausePlaylistAudio() {
    getPlaylistAudioEl()?.pause();
  }

  function tryStartPlaylist() {
    wirePlaylistAudioOnce();
    if (!isPlaylistActive() || !state.autoPlay || state.narrationPaused || state.audioMuted || !state.audioUnlocked) {
      return;
    }
    playCurrentPlaylistTrack();
  }

  function clearTimers() {
    state.timers.forEach((id) => global.clearTimeout(id));
    state.timers.clear();
    stopTileParade();
    clearTileSpotlight();
    state.audioWait?.abort();
  }

  function clearTileParadeClasses(tile) {
    if (!tile) return;
    tile.classList.remove('pif-tile-parade-active', ...TILE_FX_CLASSES);
    const border = tile.querySelector('.pif-tile-parade-border');
    border?.classList.remove(...TILE_FRAME_CLASSES);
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

  function stopTileParade() {
    const wrap = qs('pifMosaicWrap');
    const grid = qs('pifMosaicGrid');
    wrap?.classList.remove('pif-mosaic-parade');
    grid?.querySelectorAll('.pif-tile-parade-active').forEach(clearTileParadeClasses);
  }

  function clearTileSpotlight() {
    const wrap = qs('pifMosaicWrap');
    const grid = qs('pifMosaicGrid');
    wrap?.classList.remove('pif-mosaic-spotlight');
    grid?.querySelectorAll('.pif-tile--spotlight').forEach((tile) => {
      tile.classList.remove('pif-tile--spotlight');
    });
  }

  // Highlight only the upcoming tile. The delay stays constant even with 24 stories.
  function runTileTransitionParade(tile) {
    tile.querySelector('.pif-tile-parade-border')?.classList.add(pickTileFrame());
    tile.classList.add('pif-tile-parade-active', pickTileEffect());
    qs('pifMosaicWrap')?.classList.add('pif-mosaic-parade');
  }

  async function runNextItemSpotlight(entryId) {
    if (state.reducedMotion) return;
    const tile = qs('pifMosaicGrid')?.querySelector(`[data-entry-id="${CSS.escape(String(entryId))}"]`);
    if (!tile) return;
    const bounds = tile.getBoundingClientRect();
    if (bounds.top < 64 || bounds.bottom > global.innerHeight) {
      tile.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    runTileTransitionParade(tile);
    qs('pifMosaicWrap')?.classList.add('pif-mosaic-spotlight');
    tile.classList.add('pif-tile--spotlight');
    await pauseMs(state.presentation.spotlightMs);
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
    state.galleryGestureCapture = { promise, finish };
    if (state.audioUnlocked) {
      finish('already-unlocked');
    } else {
      document.addEventListener('pointerdown', onGesture, true);
      document.addEventListener('keydown', onGesture, true);
    }
    return { promise, finish };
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

  async function runPreModalAutoplaySequence(item, delay) {
    const gen = state.presentationGen;
    const capture = beginGalleryGestureCapture();
    await pauseMs(delay);
    if (gen !== state.presentationGen) return;
    await runNextItemSpotlight(item.id);
    if (gen !== state.presentationGen) return;
    endGalleryGestureCapture('pre-modal-opening');
    await capture.promise;
    if (gen === state.presentationGen) openStoryModal(item);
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
    // Reserve the final line breaks so the title and photograph stay still while typing.
    const full = fullText.trim();
    const typed = document.createElement('span');
    const remaining = document.createElement('span');
    remaining.style.visibility = 'hidden';
    remaining.textContent = full;
    el.setAttribute('aria-label', full);
    el.replaceChildren(typed, remaining);
    const body = el.closest('.pif-modal-body');
    const stepMs = charsPerMs(full);
    return new Promise((resolve) => {
      let index = 0;
      const tick = () => {
        if (gen !== state.presentationGen) return resolve();
        index += 1;
        typed.textContent = full.slice(0, index);
        remaining.textContent = full.slice(index);
        if (index % 12 === 0 || index === full.length) {
          const overflow = typed.getBoundingClientRect().bottom - body.getBoundingClientRect().bottom;
          if (overflow > 0) body.scrollTop += overflow + 32;
        }
        if (index >= full.length) {
          showFullCaption();
          resolve();
          return;
        }
        schedule(stepMs, tick);
      };
      schedule(450, tick);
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

  function storyNumber(index) {
    const { currentPage, limit } = paginationMeta();
    return String((currentPage - 1) * limit + index + 1).padStart(2, '0');
  }

  function setActiveTile(entryId) {
    const grid = qs('pifMosaicGrid');
    if (!grid) return;
    grid.querySelectorAll('.pif-tile--active').forEach((el) => el.classList.remove('pif-tile--active'));
    if (!entryId) return;
    const tile = grid.querySelector(`[data-entry-id="${CSS.escape(String(entryId))}"]`);
    if (tile) tile.classList.add('pif-tile--active');
  }

  function buildTileButton(item, index) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'pif-tile';
    btn.dataset.entryId = String(item.id || '');
    btn.setAttribute('aria-haspopup', 'dialog');
    btn.innerHTML = `
      <span class="pif-tile-parade-border" aria-hidden="true"></span>
      <span class="pif-tile-parade-sheen" aria-hidden="true"></span>
      <img src="${escapeHtml(item.photo?.url || '')}" alt="" loading="${index < 5 ? 'eager' : 'lazy'}" decoding="async">
      <span class="pif-tile-overlay">
        <span class="pif-tile-number">Story ${storyNumber(index)}</span>
        <span class="pif-tile-title">${escapeHtml(item.title || 'Pay It Forward')}</span>
        <span class="pif-tile-open" aria-hidden="true"><i class="bi bi-arrow-up-right"></i></span>
      </span>
      ${item?.audio?.url ? '<span class="pif-tile-audio-badge"><i class="bi bi-soundwave" aria-hidden="true"></i><span class="visually-hidden">With narration</span></span>' : ''}
    `;
    const img = btn.querySelector('img');
    img.onload = () => img.classList.add('is-loaded');
    img.onerror = () => { img.hidden = true; };
    btn.addEventListener('click', () => {
      onUserInteraction();
      markAudioUnlocked('tile-click');
      state.index = index;
      openStoryModal(item, { manual: true });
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

  function markAudioUnlocked() {
    state.audioUnlocked = true;
    state.audioAutoplayBlocked = false;
    tryStartPlaylist();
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
    const hasAudio = isPlaylistActive() || Boolean(String(item?.audio?.url || '').trim());
    removeAudioTapPrompt();
    if (isPlaylistActive()) {
      tryStartPlaylist();
      updateMuteButtonUi();
    }
    if (!hasAudio || state.audioMuted || state.narrationPaused) return;
    if (isPlaylistActive()) return;
    const audio = qs('pifStoryModalAudio');
    if (audio && !audio.paused && audio.currentTime > 0.05 && audioMatchesItem(audio, item)) {
      updateMuteButtonUi();
      return;
    }
    tryNavigationAudioUnlock();
    playModalAudio(state.audioUnlocked || Boolean(navigator.userActivation?.isActive), {
      allowMutedFallback: !state.audioUnlocked
    });
    const gen = state.presentationGen;
    startAudioActivationWatch(gen);
  }

  function onModalShown() {
    qs('pifStoryModal').querySelector('.pif-modal-body').scrollTop = 0;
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
      if (!isStoryModalVisible() || state.narrationPaused) return;
      if (isPlaylistActive()) {
        tryStartPlaylist();
        return;
      }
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
    const playlistAudio = getPlaylistAudioEl();
    if (!btn || !icon) return;
    const hasOutput = isPlaylistActive()
      ? Boolean(playlistAudio?.src || state.playlistTracks[state.playlistIndex]?.url)
      : Boolean(audio?.src);
    const muted = state.audioMuted || !hasOutput;
    btn.setAttribute('aria-pressed', muted ? 'true' : 'false');
    btn.classList.toggle('is-muted', muted);
    icon.className = muted ? 'bi bi-volume-mute-fill' : 'bi bi-volume-up-fill';
    btn.title = muted ? 'Unmute gallery audio' : 'Mute gallery audio';
    btn.setAttribute('aria-label', btn.title);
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
  }

  function showModalMuteControl(show) {
    const muteBtn = qs('pifStoryModalMute');
    if (show) muteBtn?.classList.remove('d-none');
    else muteBtn?.classList.add('d-none');
  }

  function shouldAttemptAudiblePlay(fromUserIntent) {
    return !state.audioMuted && (Boolean(fromUserIntent) || state.audioUnlocked);
  }

  function playModalAudio(fromUserIntent = false, { allowMutedFallback = true, skipLayoutWait = false } = {}) {
    const audio = qs('pifStoryModalAudio');
    if (!audio || !audio.src || state.audioMuted) return;
    if (!isStoryModalVisible() || state.narrationPaused) return;
    const gen = state.presentationGen;
    const runAttempt = () => {
      const attemptPlay = () => {
        if (gen !== state.presentationGen || state.narrationPaused) return;
        const tryAudible = shouldAttemptAudiblePlay(fromUserIntent);
        if (state.audioMuted) {
          audio.muted = true;
        } else if (tryAudible) {
          audio.muted = false;
        } else if (allowMutedFallback) {
          audio.muted = true;
        } else {
          audio.muted = false;
        }
        const playPromise = audio.play();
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
                audio.muted = true;
                audio.play().then(() => {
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
    // play() waits for media data. Calling load() again here can cancel a slow download.
    runAttempt();
  }

  function prepareModalAudio(item) {
    if (isPlaylistActive()) {
      const storyAudio = qs('pifStoryModalAudio');
      if (storyAudio) {
        storyAudio.pause();
        storyAudio.removeAttribute('src');
        storyAudio.load();
      }
      showModalMuteControl(true);
      updateMuteButtonUi();
      return false;
    }
    const audio = qs('pifStoryModalAudio');
    const url = String(item?.audio?.url || '').trim();
    if (!url || !audio) {
      showModalMuteControl(false);
      return false;
    }
    showModalMuteControl(true);
    audio.preload = 'auto';
    audio.src = url;
    audio.muted = state.audioMuted;
    updateMuteButtonUi();
    return true;
  }

  function waitForModalAudioEnd() {
    const audio = qs('pifStoryModalAudio');
    if (!audio?.src || audio.error || audio.paused || audio.ended || state.audioMuted) return;
    const controller = new AbortController();
    state.audioWait = controller;
    return new Promise((resolve) => {
      const finish = () => controller.abort();
      const { signal } = controller;
      signal.addEventListener('abort', resolve, { once: true });
      audio.addEventListener('ended', finish, { signal });
      audio.addEventListener('error', finish, { signal });
      // Bound a stalled recording without replaying short clips after the text appears.
      const remaining = audio.duration - audio.currentTime;
      schedule(Number.isFinite(remaining) ? Math.max(0, remaining * 1000) + 2000 : 60000, finish);
    });
  }

  function isStoryModalVisible() {
    return Boolean(qs('pifStoryModal')?.classList.contains('show'));
  }

  function updatePlaybackButton() {
    const button = qs('pifStoryPlayback');
    button.title = state.slideshowRunning ? 'Pause slideshow' : 'Play slideshow';
    button.setAttribute('aria-label', button.title);
    button.querySelector('i').className = state.slideshowRunning ? 'bi bi-pause-fill' : 'bi bi-play-fill';
  }

  function showFullCaption() {
    const caption = qs('pifStoryModalCaption');
    caption.removeAttribute('aria-label');
    caption.textContent = state.currentModalItem.content || '';
  }

  async function scheduleAutoplayDismiss(gen) {
    await pauseMs(state.presentation.modalDisplayMs);
    if (gen !== state.presentationGen) return;
    if (!isPlaylistActive()) await waitForModalAudioEnd();
    if (gen === state.presentationGen && state.slideshowRunning && isStoryModalVisible()) {
      closeModalForAutoplay();
    }
  }

  function toggleStoryPlayback() {
    const gen = bumpPresentationGen();
    clearTimers();
    state.slideshowRunning = !state.slideshowRunning;
    state.autoPlay = state.slideshowRunning;
    qs('pifAutoPlayToggle').checked = state.autoPlay;
    state.narrationPaused = !state.slideshowRunning;
    showFullCaption();
    updatePlaybackButton();
    const audio = qs('pifStoryModalAudio');
    if (!state.slideshowRunning) {
      audio.pause();
      pausePlaylistAudio();
      return;
    }
    tryStartPlaylist();
    if (!audio.ended && audio.src && !state.audioMuted) playModalAudio(true);
    void scheduleAutoplayDismiss(gen);
  }

  function closeModalForAutoplay() {
    state.modalCloseReason = 'autoplay';
    const modal = getModalInstance();
    if (modal) modal.hide();
  }

  async function openStoryModal(item, { manual = false } = {}) {
    const modal = getModalInstance();
    if (!item || !modal) return;
    const gen = bumpPresentationGen();
    clearTimers();
    state.currentModalItem = item;
    state.slideshowRunning = !manual;
    state.narrationPaused = false;
    state.modalCloseReason = null;
    updatePlaybackButton();

    const el = qs('pifStoryModal');
    el.dataset.layout = pickStoryLayout(el.dataset.layout);
    const total = state.pagination?.totalItems || state.queue.length;
    qs('pifStoryPosition').textContent = `Story ${storyNumber(state.index)} of ${String(total).padStart(2, '0')}`;
    const title = qs('pifStoryModalTitle');
    title.textContent = item.title || 'Pay It Forward';
    title.classList.toggle('is-long', title.textContent.length > 55);
    // Borrow the existing photo so opening a story never downloads the same file twice.
    const img = qs('pifMosaicGrid').children[state.index].querySelector('img');
    img.loading = 'eager';
    img.alt = `Photo for ${title.textContent}`;
    img.classList.add('pif-modal-image');
    qs('pifStoryModalImageWrap').appendChild(img);
    const caption = qs('pifStoryModalCaption');
    const animate = !manual && !state.reducedMotion && item.content?.trim();
    const typing = animate ? runTypewriter(caption, item.content, gen) : showFullCaption();
    setActiveTile(item.id);
    prepareModalAudio(item);
    scheduleNavigationUnlockAttempts();
    modal.show();
    if (manual) return;
    await typing;
    if (gen === state.presentationGen) void scheduleAutoplayDismiss(gen);
  }

  function onModalHidden() {
    bumpPresentationGen();
    clearTimers();
    setActiveTile(null);
    stopModalAudio();
    const automatic = state.modalCloseReason === 'autoplay';
    state.modalCloseReason = null;
    const tile = qs('pifMosaicGrid').children[state.index];
    const img = qs('pifStoryModalImageWrap').querySelector('img');
    img.alt = '';
    img.classList.remove('pif-modal-image');
    tile.prepend(img);
    if (!automatic) tile.focus({ preventScroll: true });
    if (state.autoPlay) {
      schedule(automatic ? state.presentation.postCloseMs : state.presentation.idleResumeMs, advanceQueue);
    }
  }

  function onUserInteraction() {
    bumpPresentationGen();
    clearTimers();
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
    const pageQuery = `page=${encodeURIComponent(page)}&limit=${paginationMeta().limit}`;
    if (!suffix) return `/pay-it-forward?${pageQuery}`;
    return `/pay-it-forward${suffix}&${pageQuery}`;
  }

  async function navigateAfterFullCycle() {
    if (state.reloading) return;
    state.reloading = true;
    clearTimers();
    const gen = state.presentationGen;
    const { currentPage, hasMore, totalPages, limit } = paginationMeta();
    const targetPage = (hasMore && currentPage < totalPages) ? currentPage + 1 : 1;
    const suffix = String(state.orgQuerySuffix || '');
    const qsPart = suffix ? (suffix.startsWith('?') ? `${suffix}&` : `?${suffix}&`) : '?';
    const fetchUrl = `${state.apiBase}${qsPart}page=${encodeURIComponent(targetPage)}&limit=${limit}`;
    try {
      const res = await global.fetch(fetchUrl, { headers: { Accept: 'application/json' }, credentials: 'same-origin' });
      const data = await res.json();
      if (gen !== state.presentationGen) return;
      if (!res.ok || data.status === 'error' || !Array.isArray(data.items)) {
        throw new Error(data.message || 'gallery fetch failed');
      }
      stopModalAudio();
      bumpPresentationGen();
      state.queue = [...data.items];
      state.pagination = data.pagination || null;
      if (data.gallerySettings) applyGallerySettings({ gallerySettings: data.gallerySettings });
      state.index = 0;
      const grid = qs('pifMosaicGrid');
      if (grid) {
        grid.innerHTML = '';
        appendItems(state.queue, 0);
      }
      global.history.replaceState({}, '', galleryPageUrl(targetPage));
      armAutoplay(0);
    } catch (err) {
      if (gen === state.presentationGen) global.location.assign(galleryPageUrl(targetPage));
    } finally {
      state.reloading = false;
    }
  }

  function advanceQueue() {
    if (!state.autoPlay || !state.queue.length) return;
    if (state.index + 1 >= state.queue.length) {
      void navigateAfterFullCycle();
      return;
    }
    state.index += 1;
    armAutoplay(0);
  }

  function armAutoplay(delay = state.presentation.preShowMs) {
    if (!state.autoPlay || !state.queue.length) return;
    clearTimers();
    void runPreModalAutoplaySequence(state.queue[state.index], delay);
  }

  function onAutoPlayToggleChange(checked) {
    bumpPresentationGen();
    state.autoPlay = Boolean(checked);
    clearTimers();
    if (state.autoPlay) {
      markAudioUnlocked('autoplay-toggle');
      armAutoplay();
    } else {
      pausePlaylistAudio();
    }
  }

  function wireMuteButton() {
    const btn = qs('pifStoryModalMute');
    if (!btn) return;
    btn.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      state.audioMuted = !state.audioMuted;
      if (state.audioMuted) state.audioWait?.abort();
      const audio = qs('pifStoryModalAudio');
      const playlistAudio = getPlaylistAudioEl();
      if (playlistAudio && isPlaylistActive()) playlistAudio.muted = state.audioMuted;
      if (audio) {
        audio.muted = state.audioMuted;
        if (!state.audioMuted && audio.src) {
          markAudioUnlocked('mute-unmute');
          playModalAudio(true);
        }
      }
      if (!state.audioMuted && isPlaylistActive()) tryStartPlaylist();
      if (state.audioMuted) pausePlaylistAudio();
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
    state.autoPlay = bootData.autoPlayDefault !== false && !state.reducedMotion;
    applyGallerySettings(bootData);
    wirePlaylistAudioOnce();

    const toggle = qs('pifAutoPlayToggle');
    if (toggle) {
      toggle.checked = state.autoPlay;
      toggle.addEventListener('change', () => onAutoPlayToggleChange(toggle.checked));
      toggle.addEventListener('click', () => {
        markAudioUnlocked('autoplay-toggle-click');
      });
    }

    qs('pifStoryPlayback')?.addEventListener('click', toggleStoryPlayback);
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

    if (!state.queue.length) return;
    appendItems(state.queue, 0);
    consumeBootUserActivation();
    armAutoplay();

    const modalEl = qs('pifStoryModal');
    if (modalEl) {
      modalEl.addEventListener('hide.bs.modal', () => {
        if (state.modalCloseReason === 'autoplay') return;
        onUserInteraction();
        state.modalCloseReason = 'user';
      }, { capture: true });
    }
  }

  document.addEventListener('DOMContentLoaded', boot);
}(typeof window !== 'undefined' ? window : globalThis));