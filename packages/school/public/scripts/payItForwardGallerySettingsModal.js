(function initPifGallerySettingsModal(global) {
  'use strict';

  const modalEl = () => document.getElementById('pifGallerySettingsModal');
  const saveBtn = () => document.getElementById('pifGallerySettingsSave');
  const playlistList = () => document.getElementById('pifGalleryPlaylistList');
  const playlistEmpty = () => document.getElementById('pifGalleryPlaylistEmpty');

  let modalInstance = null;
  let dirty = false;
  let loading = false;
  let saving = false;
  let defaults = null;
  let state = { audioPlaylist: [], presentation: {}, audioLimits: { maxFileMb: 2, maxPlaylistTotalMb: 20 } };

  function apiHeaders(extra = {}) {
    const csrf = document.querySelector('meta[name="csrf-token"]')?.getAttribute('content')
      || document.querySelector('input[name="_csrf"]')?.value
      || '';
    const headers = {
      Accept: 'application/json',
      'X-Ajax-Request': 'true',
      ...extra
    };
    if (csrf) headers['CSRF-Token'] = csrf;
    const actionStateId = String(document.getElementById('actionStateIdRef')?.dataset?.id || '').trim();
    if (actionStateId) headers['X-Action-State-Id'] = actionStateId;
    return headers;
  }

  async function showAlert(title, message, icon = 'info') {
    if (typeof global.showMessageModal === 'function' && document.getElementById('messageModal')) {
      await global.showMessageModal({ title, message: String(message || ''), icon });
      return;
    }
    global.alert(`${title}\n\n${message}`);
  }

  function markDirty() {
    dirty = true;
    const btn = saveBtn();
    if (btn) btn.disabled = saving || loading;
  }

  function syncSaveButton() {
    const btn = saveBtn();
    if (!btn) return;
    btn.disabled = !dirty || saving || loading;
  }

  function timingField(id) {
    return document.getElementById(id);
  }

  function readPresentationFromForm() {
    return {
      preShowMs: Number(timingField('pifTimingPreShow')?.value),
      spotlightMs: Number(timingField('pifTimingSpotlight')?.value),
      modalDisplayMs: Number(timingField('pifTimingModal')?.value),
      postCloseMs: Number(timingField('pifTimingPostClose')?.value),
      idleResumeMs: Number(timingField('pifTimingIdleResume')?.value)
    };
  }

  function policyAudioMaxFileMb() {
    const n = Number(defaults?.policyAudioMaxFileMb);
    return Number.isFinite(n) && n > 0 ? n : 2;
  }

  function effectiveAudioLimits() {
    const base = state.audioLimits && typeof state.audioLimits === 'object' ? state.audioLimits : {};
    const defaultsAudio = defaults?.audioLimits || { maxFileMb: 2, maxPlaylistTotalMb: 20 };
    return {
      maxFileMb: Number(base.maxFileMb) || Number(defaultsAudio.maxFileMb) || 2,
      maxPlaylistTotalMb: Number(base.maxPlaylistTotalMb) || Number(defaultsAudio.maxPlaylistTotalMb) || 20
    };
  }

  function effectiveFileMbForUpload() {
    return effectiveAudioLimits().maxFileMb;
  }

  function syncAudioFileLimitHint() {
    const hint = document.getElementById('pifAudioMaxFileMbHint');
    if (!hint) return;
    const effective = effectiveFileMbForUpload();
    hint.textContent = `Uploads and playlist tracks use ${effective} MB per file (from this setting).`;
  }

  function playlistTotalBytes() {
    return (state.audioPlaylist || []).reduce((sum, row) => sum + Number(row.sizeBytes || 0), 0);
  }

  function syncPlaylistLimitsHint() {
    const el = document.getElementById('pifPlaylistLimitsHint');
    if (!el) return;
    const maxFileMb = effectiveFileMbForUpload();
    const { maxPlaylistTotalMb } = effectiveAudioLimits();
    const totalMb = (playlistTotalBytes() / (1024 * 1024)).toFixed(1);
    el.textContent = `When at least one track is in the playlist, the public gallery plays these files in order on a loop and ignores per-entry audio. Limits: ${maxFileMb} MB per file, ${maxPlaylistTotalMb} MB total playlist (current about ${totalMb} MB).`;
  }

  function readAudioLimitsFromForm() {
    return {
      maxFileMb: Number(timingField('pifAudioMaxFileMb')?.value),
      maxPlaylistTotalMb: Number(timingField('pifAudioMaxPlaylistMb')?.value)
    };
  }

  function fillAudioLimitsForm(audioLimits) {
    const base = audioLimits || defaults?.audioLimits || { maxFileMb: 2, maxPlaylistTotalMb: 20 };
    const fileEl = timingField('pifAudioMaxFileMb');
    const playlistEl = timingField('pifAudioMaxPlaylistMb');
    if (fileEl) fileEl.value = String(base.maxFileMb ?? '');
    if (playlistEl) playlistEl.value = String(base.maxPlaylistTotalMb ?? '');
    syncPlaylistLimitsHint();
    syncAudioFileLimitHint();
  }

  function fillPresentationForm(presentation) {
    const base = presentation || defaults?.presentation || {};
    const fields = [
      ['pifTimingPreShow', 'preShowMs'],
      ['pifTimingSpotlight', 'spotlightMs'],
      ['pifTimingModal', 'modalDisplayMs'],
      ['pifTimingPostClose', 'postCloseMs'],
      ['pifTimingIdleResume', 'idleResumeMs']
    ];
    fields.forEach(([id, key]) => {
      const el = timingField(id);
      if (el) el.value = String(base[key] ?? '');
    });
  }

  function escapeHtml(text) {
    return String(text || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function moveTrack(index, delta) {
    const next = index + delta;
    if (next < 0 || next >= state.audioPlaylist.length) return;
    const tracks = [...state.audioPlaylist];
    const tmp = tracks[index];
    tracks[index] = tracks[next];
    tracks[next] = tmp;
    state.audioPlaylist = tracks;
    renderPlaylist();
    markDirty();
  }

  function removeTrack(index) {
    state.audioPlaylist = state.audioPlaylist.filter((_, i) => i !== index);
    renderPlaylist();
    markDirty();
  }

  function renderPlaylist() {
    const list = playlistList();
    const empty = playlistEmpty();
    if (!list) return;
    list.innerHTML = '';
    const tracks = state.audioPlaylist || [];
    if (empty) empty.classList.toggle('d-none', tracks.length > 0);
    syncPlaylistLimitsHint();
    tracks.forEach((track, index) => {
      const li = document.createElement('li');
      li.className = 'list-group-item d-flex flex-wrap align-items-center gap-2';
      li.innerHTML = `
        <div class="flex-grow-1 min-w-0">
          <div class="fw-semibold text-truncate">${escapeHtml(track.fileName || 'Audio track')}</div>
          <audio class="w-100 mt-1" controls preload="none" src="${escapeHtml(track.url)}"></audio>
        </div>
        <div class="btn-group btn-group-sm flex-shrink-0" role="group" aria-label="Reorder track">
          <button type="button" class="btn btn-outline-secondary" data-pif-move-up="${index}" title="Move up" ${index === 0 ? 'disabled' : ''}><i class="bi bi-arrow-up"></i></button>
          <button type="button" class="btn btn-outline-secondary" data-pif-move-down="${index}" title="Move down" ${index === tracks.length - 1 ? 'disabled' : ''}><i class="bi bi-arrow-down"></i></button>
          <button type="button" class="btn btn-outline-danger" data-pif-remove="${index}" title="Remove"><i class="bi bi-trash"></i></button>
        </div>`;
      list.appendChild(li);
    });
    list.querySelectorAll('[data-pif-move-up]').forEach((btn) => {
      btn.addEventListener('click', () => moveTrack(Number(btn.getAttribute('data-pif-move-up')), -1));
    });
    list.querySelectorAll('[data-pif-move-down]').forEach((btn) => {
      btn.addEventListener('click', () => moveTrack(Number(btn.getAttribute('data-pif-move-down')), 1));
    });
    list.querySelectorAll('[data-pif-remove]').forEach((btn) => {
      btn.addEventListener('click', () => removeTrack(Number(btn.getAttribute('data-pif-remove'))));
    });
  }

  function applySettings(settings) {
    state = {
      audioPlaylist: Array.isArray(settings?.audioPlaylist) ? settings.audioPlaylist.map((row) => ({ ...row })) : [],
      presentation: settings?.presentation && typeof settings.presentation === 'object'
        ? { ...settings.presentation }
        : {},
      audioLimits: settings?.audioLimits && typeof settings.audioLimits === 'object'
        ? { ...settings.audioLimits }
        : { ...(defaults?.audioLimits || { maxFileMb: 2, maxPlaylistTotalMb: 20 }) }
    };
    fillAudioLimitsForm(state.audioLimits);
    fillPresentationForm(state.presentation);
    renderPlaylist();
    dirty = false;
    syncSaveButton();
  }

  async function loadSettings() {
    loading = true;
    syncSaveButton();
    try {
      const res = await fetch('/school/pay-it-forward/api/gallery-settings', {
        method: 'GET',
        headers: apiHeaders(),
        credentials: 'same-origin'
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.status === 'error') {
        throw new Error(data.message || 'Unable to load gallery settings.');
      }
      defaults = data.defaults || defaults;
      if (Number.isFinite(Number(data.policyAudioMaxFileMb))) {
        defaults.policyAudioMaxFileMb = Number(data.policyAudioMaxFileMb);
      }
      applySettings(data.settings || {});
    } catch (error) {
      await showAlert('Gallery settings', error.message || 'Unable to load settings.', 'error');
    } finally {
      loading = false;
      syncSaveButton();
    }
  }

  function validateTrackAgainstLimits(media) {
    const size = Number(media?.sizeBytes || media?.size || 0);
    const maxFileBytes = effectiveFileMbForUpload() * 1024 * 1024;
    const limits = effectiveAudioLimits();
    if (size > maxFileBytes) {
      return `Each audio file must be ${effectiveFileMbForUpload()} MB or smaller.`;
    }
    const nextTotal = playlistTotalBytes() + size;
    const maxPlaylistBytes = limits.maxPlaylistTotalMb * 1024 * 1024;
    if (nextTotal > maxPlaylistBytes) {
      return `Playlist total cannot exceed ${limits.maxPlaylistTotalMb} MB.`;
    }
    return '';
  }

  function addTrack(media) {
    if (!media?.url) return;
    const limitMsg = validateTrackAgainstLimits(media);
    if (limitMsg) {
      void showAlert('Audio limit', limitMsg, 'warning');
      return;
    }
    state.audioPlaylist.push({
      url: media.url,
      fileName: media.fileName || media.name || 'Audio track',
      mimeType: media.mimeType || '',
      sizeBytes: media.sizeBytes || media.size || 0,
      source: media.source || 'library'
    });
    renderPlaylist();
    markDirty();
  }

  async function openLibrary() {
    const picker = global.SchoolDailyFeatureMediaPicker;
    if (!picker?.openDailyMediaPicker) {
      await showAlert('Media library', 'Media library is not available.', 'error');
      return;
    }
    try {
      await picker.openDailyMediaPicker({
        feature: 'payItForward',
        kind: 'audio',
        apiHeaders,
        entryId: '',
        onSelected: (ref) => addTrack(ref)
      });
    } catch (error) {
      await showAlert('Media library', error.message || 'Unable to open media library.', 'error');
    }
  }

  async function uploadAudio(file) {
    if (!file) return;
    const precheck = validateTrackAgainstLimits({ sizeBytes: file.size });
    if (precheck) {
      throw new Error(precheck);
    }
    const fd = new FormData();
    fd.append('file', file);
    fd.append('kind', 'audio');
    fd.append('entryId', '');
    const uploadHeaders = apiHeaders();
    delete uploadHeaders['Content-Type'];
    const res = await fetch('/school/pay-it-forward/api/media/upload?kind=audio', {
      method: 'POST',
      headers: uploadHeaders,
      body: fd
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.media?.url) {
      throw new Error(data.message || 'Upload failed.');
    }
    const media = data.media || {};
    if (!media.source) media.source = 'upload';
    addTrack(media);
  }

  async function saveSettings() {
    if (saving || !dirty) return;
    saving = true;
    syncSaveButton();
    const payload = {
      audioPlaylist: state.audioPlaylist,
      presentation: readPresentationFromForm(),
      audioLimits: readAudioLimitsFromForm()
    };
    try {
      const res = await fetch('/school/pay-it-forward/api/gallery-settings', {
        method: 'PUT',
        headers: apiHeaders({ 'Content-Type': 'application/json' }),
        credentials: 'same-origin',
        body: JSON.stringify(payload)
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.status === 'error') {
        throw new Error(data.message || 'Save failed.');
      }
      applySettings(data.settings || payload);
      if (typeof global.showToast === 'function') {
        global.showToast('Gallery settings saved.', 'success');
      } else {
        await showAlert('Saved', 'Public gallery settings were saved.', 'success');
      }
      modalInstance?.hide();
    } catch (error) {
      await showAlert('Save failed', error.message || 'Unable to save settings.', 'error');
    } finally {
      saving = false;
      syncSaveButton();
    }
  }

  function openModal() {
    const el = modalEl();
    if (!el || !global.bootstrap?.Modal) return;
    modalInstance = global.bootstrap.Modal.getOrCreateInstance(el);
    void loadSettings();
    modalInstance.show();
  }

  function wire() {
    document.getElementById('btnPifGallerySettings')?.addEventListener('click', openModal);
    saveBtn()?.addEventListener('click', () => void saveSettings());
    document.getElementById('pifGalleryAddFromLibrary')?.addEventListener('click', () => void openLibrary());
    document.getElementById('pifGalleryAudioUpload')?.addEventListener('change', async (ev) => {
      const input = ev.target;
      const file = input.files?.[0];
      input.value = '';
      if (!file) return;
      try {
        await uploadAudio(file);
      } catch (error) {
        await showAlert('Upload failed', error.message || 'Unable to upload audio.', 'error');
      }
    });
    ['pifTimingPreShow', 'pifTimingSpotlight', 'pifTimingModal', 'pifTimingPostClose', 'pifTimingIdleResume', 'pifAudioMaxFileMb', 'pifAudioMaxPlaylistMb'].forEach((id) => {
      timingField(id)?.addEventListener('input', () => {
        state.audioLimits = readAudioLimitsFromForm();
        syncPlaylistLimitsHint();
        syncAudioFileLimitHint();
        markDirty();
      });
    });
  }

  document.addEventListener('DOMContentLoaded', wire);
}(typeof window !== 'undefined' ? window : globalThis));