'use strict';

(function initLoginGreetingAudio(global) {
  const STORAGE_MUTED = 'loginGreetingMuted';
  const STORAGE_MUTED_LEGACY = 'festiveAudioMuted';
  const STORAGE_PENDING = 'loginGreetingPending';
  const STORAGE_PENDING_LEGACY = 'festiveAudioPendingReason';
  const STORAGE_LAST_ACTIVITY = 'loginGreetingLastActivityAt';
  const STORAGE_CACHED_URL = 'loginGreetingCachedAudioUrl';
  const CACHE_NAME = 'login-greeting-audio-v1';
  const IDB_NAME = 'loginGreetingAudioDb';
  const IDB_STORE = 'blobs';
  const DEFAULT_VOLUME = 0.35;
  const ACTIVITY_THROTTLE_MS = 60000;
  const URL_GREETING_PARAM = 'loginGreeting';
  const URL_GREETING_VALUE = 'login';
  const PENDING_LOGIN_COOKIE = 'login_greeting_pending';

  let activeAudio = null;
  let gestureReplayBound = false;
  let activeStopTimer = null;
  let activeCanPlayTimer = null;
  let playbackSessionId = 0;
  let lastActivityWriteAt = 0;
  let cachedObjectUrl = '';
  let cachedObjectSourceUrl = '';
  let cacheResolveInflight = null;
  let autoplayCancelledForGesture = false;
  let preferDirectLoginPlayback = false;
  let loginGreetingPendingActive = false;

  function readConfig() {
    const cfg = global.__LOGIN_GREETING_AUDIO__;
    return cfg && typeof cfg === 'object' ? cfg : { active: false, enabled: false };
  }

  function prefersReducedMotion() {
    try {
      return global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch (_) {
      return false;
    }
  }

  function isMuted() {
    try {
      if (global.localStorage.getItem(STORAGE_MUTED) === '1') return true;
      return global.localStorage.getItem(STORAGE_MUTED_LEGACY) === '1';
    } catch (_) {
      return false;
    }
  }

  function setMuted(muted) {
    try {
      if (muted) {
        global.localStorage.setItem(STORAGE_MUTED, '1');
      } else {
        global.localStorage.removeItem(STORAGE_MUTED);
        global.localStorage.removeItem(STORAGE_MUTED_LEGACY);
      }
    } catch (_) {}
    syncMuteButton();
  }

  function revokeCachedObjectUrl() {
    if (cachedObjectUrl) {
      try {
        URL.revokeObjectURL(cachedObjectUrl);
      } catch (_) {}
      cachedObjectUrl = '';
      cachedObjectSourceUrl = '';
    }
  }

  function abandonAudioElement(audio) {
    if (!audio) return;
    try {
      audio.pause();
      audio.currentTime = 0;
      audio.removeAttribute('src');
      audio.load();
    } catch (_) {}
  }

  function stopActiveAudio(reason = 'stop') {
    playbackSessionId += 1;
    if (activeCanPlayTimer) {
      global.clearTimeout(activeCanPlayTimer);
      activeCanPlayTimer = null;
    }
    if (activeStopTimer) {
      global.clearTimeout(activeStopTimer);
      activeStopTimer = null;
    }
    if (activeAudio) {
      abandonAudioElement(activeAudio);
      activeAudio = null;
    }
  }

  function openIdb() {
    return new Promise((resolve, reject) => {
      if (!global.indexedDB) {
        resolve(null);
        return;
      }
      const request = global.indexedDB.open(IDB_NAME, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE, { keyPath: 'url' });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  async function readIdbBlobRecord(url) {
    try {
      const db = await openIdb();
      if (!db) return null;
      return await new Promise((resolve) => {
        const tx = db.transaction(IDB_STORE, 'readonly');
        const store = tx.objectStore(IDB_STORE);
        const getReq = store.get(url);
        getReq.onsuccess = () => resolve(getReq.result || null);
        getReq.onerror = () => resolve(null);
      });
    } catch (_) {
      return null;
    }
  }

  async function writeIdbBlobRecord(url, buffer, mime) {
    try {
      const db = await openIdb();
      if (!db) return;
      await new Promise((resolve) => {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).put({ url, mime, buffer, savedAt: Date.now() });
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    } catch (_) {}
  }

  async function clearIdbBlobStore() {
    try {
      const db = await openIdb();
      if (!db) return;
      await new Promise((resolve) => {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    } catch (_) {}
  }

  async function purgeCacheIfUrlChanged(url) {
    try {
      const prev = String(global.localStorage.getItem(STORAGE_CACHED_URL) || '').trim();
      if (prev && prev !== url) {
        revokeCachedObjectUrl();
        if (global.caches && typeof global.caches.delete === 'function') {
          await global.caches.delete(CACHE_NAME);
        }
        await clearIdbBlobStore();
      }
      global.localStorage.setItem(STORAGE_CACHED_URL, url);
    } catch (_) {}
  }

  function normalizeArrayBuffer(raw) {
    if (!raw) return null;
    if (raw instanceof ArrayBuffer) return raw;
    if (ArrayBuffer.isView(raw)) {
      const view = new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
      return view.slice().buffer;
    }
    return null;
  }

  function isLikelyMp3Bytes(buffer) {
    const normalized = normalizeArrayBuffer(buffer);
    if (!normalized || normalized.byteLength < 4) return false;
    const bytes = new Uint8Array(normalized);
    if (bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) return true;
    if (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0) return true;
    return false;
  }

  async function deleteIdbBlobRecord(url) {
    try {
      const db = await openIdb();
      if (!db) return;
      await new Promise((resolve) => {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).delete(url);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    } catch (_) {}
  }

  async function invalidateAudioCacheForUrl(url) {
    const token = String(url || '').trim();
    if (!token) return;
    if (cachedObjectSourceUrl === token) {
      revokeCachedObjectUrl();
    }
    await deleteIdbBlobRecord(token);
    try {
      if (global.caches && typeof global.caches.open === 'function') {
        const cache = await global.caches.open(CACHE_NAME);
        await cache.delete(new Request(token, { credentials: 'same-origin' }));
      }
    } catch (_) {}
  }

  function blobRecordToObjectUrl(record) {
    const buffer = normalizeArrayBuffer(record && record.buffer);
    if (!buffer || buffer.byteLength < 64 || !isLikelyMp3Bytes(buffer)) return '';
    const mime = String(record.mime || 'audio/mpeg');
    const blob = new Blob([buffer], { type: mime.startsWith('audio/') ? mime : 'audio/mpeg' });
    return URL.createObjectURL(blob);
  }

  async function resolveCachedObjectUrlInner(url) {
    await purgeCacheIfUrlChanged(url);

    const idbRecord = await readIdbBlobRecord(url);
    const idbBuffer = idbRecord ? normalizeArrayBuffer(idbRecord.buffer) : null;
    if (idbBuffer && idbBuffer.byteLength > 64) {
      if (!isLikelyMp3Bytes(idbBuffer)) {
        await deleteIdbBlobRecord(url);
      } else {
        const objectUrl = blobRecordToObjectUrl({ buffer: idbBuffer, mime: idbRecord.mime });
        if (objectUrl) {
          cachedObjectUrl = objectUrl;
          cachedObjectSourceUrl = url;
          return objectUrl;
        }
      }
    }

    if (!global.caches || typeof global.caches.open !== 'function' || typeof global.fetch !== 'function') {
      return '';
    }

    try {
      const cache = await global.caches.open(CACHE_NAME);
      const request = new Request(url, { credentials: 'same-origin' });
      let response = await cache.match(request);
      let fromCache = !!response;
      if (!response) {
        response = await global.fetch(request);
        if (response && response.ok) {
          await cache.put(request, response.clone());
        }
      }
      if (!response || !response.ok) {
        return '';
      }
      const blob = await response.blob();
      const blobType = String(blob.type || '').toLowerCase();
      const looksLikeHtml = blobType.includes('html');
      if (!blob.size || blob.size < 64 || looksLikeHtml) {
        await invalidateAudioCacheForUrl(url);
        return '';
      }
      const mime = blobType.startsWith('audio/') ? blobType : 'audio/mpeg';
      const buffer = await blob.arrayBuffer();
      if (!isLikelyMp3Bytes(buffer)) {
        await invalidateAudioCacheForUrl(url);
        return '';
      }
      await writeIdbBlobRecord(url, buffer, mime);
      cachedObjectUrl = URL.createObjectURL(new Blob([buffer], { type: mime }));
      cachedObjectSourceUrl = url;
      return cachedObjectUrl;
    } catch (_) {
      return '';
    }
  }

  async function resolveCachedObjectUrl(url) {
    if (!url) return '';
    if (cachedObjectUrl && cachedObjectSourceUrl === url) {
      return cachedObjectUrl;
    }
    if (cacheResolveInflight && cacheResolveInflight.url === url) {
      return cacheResolveInflight.promise;
    }
    const promise = resolveCachedObjectUrlInner(url);
    cacheResolveInflight = { url, promise };
    try {
      return await promise;
    } finally {
      if (cacheResolveInflight && cacheResolveInflight.promise === promise) {
        cacheResolveInflight = null;
      }
    }
  }

  function markLoginGreetingSatisfied() {
    loginGreetingPendingActive = false;
    preferDirectLoginPlayback = false;
  }

  function warmGreetingCache() {
    const cfg = readConfig();
    const url = String(cfg.audioUrl || '').trim();
    if (!cfg.enabled || !url) return;
    resolveCachedObjectUrl(url).catch(() => {});
  }

  function inactivityThresholdMs(cfg) {
    const configured = Number(cfg.inactivityMs);
    if (Number.isFinite(configured) && configured > 0) return configured;
    const hours = Number(cfg.inactivityHours);
    const h = Number.isFinite(hours) && hours > 0 ? hours : 3;
    return h * 60 * 60 * 1000;
  }

  function readLastActivityAt() {
    try {
      const raw = global.localStorage.getItem(STORAGE_LAST_ACTIVITY);
      const parsed = Number.parseInt(String(raw || ''), 10);
      return Number.isFinite(parsed) ? parsed : 0;
    } catch (_) {
      return 0;
    }
  }

  function touchLastActivityAt(force = false) {
    const now = Date.now();
    if (!force && now - lastActivityWriteAt < ACTIVITY_THROTTLE_MS) return;
    lastActivityWriteAt = now;
    try {
      global.localStorage.setItem(STORAGE_LAST_ACTIVITY, String(now));
    } catch (_) {}
  }

  function consumePendingLoginFromUrl() {
    try {
      const url = new URL(global.location.href);
      if (String(url.searchParams.get(URL_GREETING_PARAM) || '').trim() !== URL_GREETING_VALUE) {
        return '';
      }
      url.searchParams.delete(URL_GREETING_PARAM);
      const next = `${url.pathname}${url.search}${url.hash}`;
      global.history.replaceState({}, global.document.title, next);
      return URL_GREETING_VALUE;
    } catch (_) {
      return '';
    }
  }

  function consumePendingLoginCookie() {
    try {
      const raw = String(global.document.cookie || '');
      const pattern = new RegExp(`(?:^|;\\s*)${PENDING_LOGIN_COOKIE}=1(?:;|$)`);
      if (!pattern.test(raw)) return '';
      global.document.cookie = `${PENDING_LOGIN_COOKIE}=; Max-Age=0; path=/`;
      return URL_GREETING_VALUE;
    } catch (_) {
      return '';
    }
  }

  function consumePendingLogin() {
    const fromUrl = consumePendingLoginFromUrl();
    if (fromUrl) return fromUrl;
    const fromCookie = consumePendingLoginCookie();
    if (fromCookie) return fromCookie;
    try {
      let pending = String(global.sessionStorage.getItem(STORAGE_PENDING) || '').trim();
      if (!pending) {
        pending = String(global.sessionStorage.getItem(STORAGE_PENDING_LEGACY) || '').trim();
      }
      if (!pending) return '';
      global.sessionStorage.removeItem(STORAGE_PENDING);
      global.sessionStorage.removeItem(STORAGE_PENDING_LEGACY);
      return pending;
    } catch (_) {
      return '';
    }
  }

  function playGreetingFromUserGesture() {
    const cfg = readConfig();
    if (!cfg.enabled || isMuted() || prefersReducedMotion()) return false;
    const url = String(cfg.audioUrl || '').trim();
    if (!url) return false;
    const useBlob = Boolean(cachedObjectUrl && cachedObjectSourceUrl === url);
    const useDirectFirst = preferDirectLoginPlayback || loginGreetingPendingActive;
    const playbackId = playbackSessionId;
    const maxSec = Math.max(3, Math.min(60, Number(cfg.audioMaxSeconds) || 12));

    function finishPlaybackFail() {
      if (loginGreetingPendingActive) {
        scheduleGestureReplay('login');
      }
    }

    function attemptPlayback(playbackSrc, srcKind, allowDirectFallback) {
      if (playbackId !== playbackSessionId) return false;
      stopActiveAudio('user-gesture');
      const audio = new Audio();
      audio.src = playbackSrc;
      audio.volume = DEFAULT_VOLUME;
      audio.preload = 'auto';
      activeAudio = audio;
      activeStopTimer = global.setTimeout(() => {
        if (playbackId !== playbackSessionId) return;
        stopActiveAudio('max-duration');
      }, maxSec * 1000);

      const tryDirectFallback = (err) => {
        if (srcKind === 'direct' && useDirectFirst && useBlob) {
          attemptPlayback(cachedObjectUrl, 'blob', true);
          return;
        }
        if (!allowDirectFallback) {
          finishPlaybackFail();
          return;
        }
        invalidateAudioCacheForUrl(url).finally(() => {
          attemptPlayback(url, 'direct', false);
        });
      };

      audio.addEventListener('error', () => {
        tryDirectFallback(new Error('audio-element-error'));
      }, { once: true });

      try {
        const playPromise = audio.play();
        if (playPromise && typeof playPromise.then === 'function') {
          playPromise.then(() => {
            markLoginGreetingSatisfied();
          }).catch(tryDirectFallback);
        }
      } catch (err) {
        tryDirectFallback(err);
      }
      return true;
    }

    if (useDirectFirst) {
      return attemptPlayback(url, 'direct', useBlob);
    }
    return attemptPlayback(useBlob ? cachedObjectUrl : url, useBlob ? 'blob' : 'direct', useBlob);
  }

  function scheduleGestureReplay(reason) {
    if (gestureReplayBound || isMuted() || prefersReducedMotion()) return;
    gestureReplayBound = true;
    const unbind = () => {
      global.document.removeEventListener('pointerdown', onGesture, true);
      global.document.removeEventListener('keydown', onGesture, true);
    };
    const onGesture = () => {
      gestureReplayBound = false;
      unbind();
      autoplayCancelledForGesture = true;
      stopActiveAudio('gesture-preempt-autoplay');
      playGreetingFromUserGesture();
    };
    global.document.addEventListener('pointerdown', onGesture, { capture: true });
    global.document.addEventListener('keydown', onGesture, { capture: true });
  }

  function queuePendingLogin() {
    try {
      global.sessionStorage.setItem(STORAGE_PENDING, 'login');
    } catch (_) {}
  }

  function playGreeting(options = {}) {
    const directFirst = options.directFirst === true;
    const cfg = readConfig();
    if (!cfg.active && !cfg.enabled) return Promise.resolve(false);
    const url = String(cfg.audioUrl || '').trim();
    if (!url || !cfg.enabled) {
      return Promise.resolve(false);
    }
    if (prefersReducedMotion()) return Promise.resolve(false);
    if (isMuted()) return Promise.resolve(false);

    function runPlayback(playbackSrc, usedCacheBlob, allowDirectFallback) {
      if (autoplayCancelledForGesture) {
        return Promise.resolve(false);
      }
      stopActiveAudio('runPlayback-start');
      const playbackId = playbackSessionId;
      const audio = new Audio();
      audio.src = playbackSrc;
      audio.volume = DEFAULT_VOLUME;
      audio.preload = 'auto';
      activeAudio = audio;

      const maxSec = Math.max(3, Math.min(60, Number(cfg.audioMaxSeconds) || 12));
      activeStopTimer = global.setTimeout(() => {
        if (playbackId !== playbackSessionId) return;
        stopActiveAudio('max-duration');
      }, maxSec * 1000);

      const clearCanPlayTimer = () => {
        if (activeCanPlayTimer) {
          global.clearTimeout(activeCanPlayTimer);
          activeCanPlayTimer = null;
        }
      };

      const tryPlay = () => {
        if (playbackId !== playbackSessionId) {
          return Promise.resolve(false);
        }
        return audio.play()
          .then(() => true)
          .catch(() => {
            if (playbackId !== playbackSessionId) return false;
            if (autoplayCancelledForGesture) return false;
            if (usedCacheBlob && allowDirectFallback && url) {
              abandonAudioElement(audio);
              if (activeAudio === audio) activeAudio = null;
              return runPlayback(url, false, false);
            }
            return false;
          });
      };

      return new Promise((resolve) => {
        let settled = false;
        const finish = (value) => {
          if (settled) return;
          if (playbackId !== playbackSessionId) return;
          settled = true;
          clearCanPlayTimer();
          resolve(value);
        };
        audio.addEventListener('error', () => {
          if (playbackId !== playbackSessionId) return;
          if (usedCacheBlob && allowDirectFallback && url) {
            abandonAudioElement(audio);
            if (activeAudio === audio) activeAudio = null;
            clearCanPlayTimer();
            runPlayback(url, false, false).then(finish);
            return;
          }
          finish(false);
        }, { once: true });
        const onCanPlay = () => {
          if (playbackId !== playbackSessionId) return;
          clearCanPlayTimer();
          audio.removeEventListener('canplay', onCanPlay);
          tryPlay().then(finish);
        };
        audio.addEventListener('canplay', onCanPlay);
        activeCanPlayTimer = global.setTimeout(() => {
          activeCanPlayTimer = null;
          if (playbackId !== playbackSessionId) return;
          audio.removeEventListener('canplay', onCanPlay);
          tryPlay().then(finish);
        }, 8000);
      });
    }

    if (directFirst) {
      resolveCachedObjectUrl(url).catch(() => '');
      return runPlayback(url, false, true).then((played) => {
        if (played) {
          markLoginGreetingSatisfied();
          return true;
        }
        if (autoplayCancelledForGesture) return false;
        return resolveCachedObjectUrl(url).then((objectUrl) => {
          if (!objectUrl) return false;
          return runPlayback(objectUrl, true, true);
        });
      });
    }

    return resolveCachedObjectUrl(url).then((objectUrl) => {
      if (autoplayCancelledForGesture) return false;
      const playbackSrc = objectUrl || url;
      return runPlayback(playbackSrc, !!objectUrl, true);
    }).catch(() => false);
  }

  function syncMuteButton() {
    const btn = global.document.getElementById('loginGreetingMuteToggle');
    if (!btn) return;
    const muted = isMuted();
    btn.classList.toggle('login-greeting-muted', muted);
    btn.setAttribute('aria-pressed', muted ? 'true' : 'false');
    const icon = btn.querySelector('i');
    if (icon) {
      icon.className = muted ? 'bi bi-volume-mute-fill' : 'bi bi-volume-up-fill';
    }
    btn.title = muted ? 'Login greeting sound muted' : 'Mute login greeting sound';
    btn.setAttribute('aria-label', btn.title);
  }

  function bindMuteButton() {
    const btn = global.document.getElementById('loginGreetingMuteToggle');
    if (!btn || btn.dataset.loginGreetingBound === '1') return;
    btn.dataset.loginGreetingBound = '1';
    btn.addEventListener('click', () => {
      const next = !isMuted();
      setMuted(next);
      if (next) stopActiveAudio();
    });
    syncMuteButton();
  }

  function normalizeAppPath(value = '') {
    const raw = String(value || '').trim().split(/[?#]/, 1)[0] || '';
    const normalized = raw.replace(/\/+$/, '');
    return normalized || '/';
  }

  function isPublicAuthSurface() {
    const body = global.document.body;
    if (body && body.classList && body.classList.contains('login-page-body')) return true;
    const current = normalizeAppPath(global.location?.pathname);
    if (current === '/login' || current.startsWith('/login/')) return true;
    if (current === '/force-login' || current.startsWith('/force-login/')) return true;
    if (current.startsWith('/auth/')) return true;
    return false;
  }

  function isUserMainDashboardSurface(cfg = readConfig()) {
    if (isPublicAuthSurface()) return false;
    if (global.document.getElementById('main-header')) return true;
    const current = normalizeAppPath(global.location?.pathname);
    const primary = normalizeAppPath(cfg.primaryDashboardHref);
    if (primary && primary !== '/dashboard') {
      if (current === primary || current.startsWith(`${primary}/`)) return true;
    }
    if (current === '/dashboard' || current.startsWith('/dashboard/')) return true;
    return false;
  }

  function bindActivityTracking() {
    const record = () => {
      if (global.document.visibilityState === 'hidden') return;
      touchLastActivityAt(false);
    };
    ['pointerdown', 'keydown', 'scroll'].forEach((eventName) => {
      global.document.addEventListener(eventName, record, { passive: true });
    });
    global.document.addEventListener('visibilitychange', () => {
      if (global.document.visibilityState === 'visible') {
        touchLastActivityAt(false);
      }
    });
  }

  function maybePlayOnPageLoad() {
    const cfg = readConfig();
    const onDashboard = isUserMainDashboardSurface(cfg);
    if (!cfg.enabled) return Promise.resolve(false);
    if (!onDashboard) {
      return Promise.resolve(false);
    }

    const pending = consumePendingLogin();
    if (pending === 'login') {
      autoplayCancelledForGesture = false;
      preferDirectLoginPlayback = true;
      loginGreetingPendingActive = true;
      scheduleGestureReplay('login');
      touchLastActivityAt(true);
      return playGreeting({ directFirst: true }).then((played) => {
        if (played) {
          markLoginGreetingSatisfied();
        } else if (!autoplayCancelledForGesture) {
          scheduleGestureReplay('login');
        }
        return played;
      });
    }

    const lastAt = readLastActivityAt();
    const now = Date.now();
    const threshold = inactivityThresholdMs(cfg);
    const idleMs = lastAt > 0 ? now - lastAt : 0;
    if (lastAt > 0 && idleMs >= threshold) {
      touchLastActivityAt(true);
      return playGreeting().then((played) => {
        if (!played) scheduleGestureReplay('inactivity');
        return played;
      });
    }

    if (lastAt === 0) {
      touchLastActivityAt(true);
    }
    return Promise.resolve(false);
  }

  function onDomReady() {
    const cfg = readConfig();
    if (!cfg.enabled) return;
    warmGreetingCache();
    bindMuteButton();
    maybePlayOnPageLoad().finally(() => {
      bindActivityTracking();
    });
  }

  global.LoginGreetingAudio = {
    queuePendingLogin,
    playGreeting,
    stop: stopActiveAudio,
    setMuted,
    isMuted,
    touchLastActivityAt
  };
  global.queueLoginGreetingPending = queuePendingLogin;

  if (global.document.readyState === 'loading') {
    global.document.addEventListener('DOMContentLoaded', onDomReady);
  } else {
    onDomReady();
  }
})(typeof window !== 'undefined' ? window : globalThis);