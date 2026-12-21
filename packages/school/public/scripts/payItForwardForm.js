(function (global) {
  'use strict';

  let photo = {};
  let audio = {};
  let csrf = '';
  let maxPhotoBytes = 1048576;
  let maxAudioBytes = 2097152;
  let uploading = false;
  let saving = false;

  function qs(id) {
    return document.getElementById(id);
  }

  function plainMessage(value) {
    return String(value || '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  async function showAlert(title, message, icon) {
    const body = plainMessage(message || title || 'Something went wrong.');
    const ui = global.SchoolMessageUi;
    if (ui?.showAlert) {
      await ui.showAlert(title, icon || 'error', body);
      return;
    }
    if (typeof global.showMessageModal === 'function' && document.getElementById('messageModal')) {
      await global.showMessageModal({
        title: String(title || 'Message'),
        message: body,
        icon: icon || 'error',
        buttons: [{ text: 'OK', class: 'btn-primary' }]
      });
      return;
    }
    global.alert(body);
  }

  function apiHeaders(extra = {}) {
    const headers = {
      Accept: 'application/json',
      'X-Ajax-Request': 'true',
      ...(csrf ? { 'CSRF-Token': csrf } : {}),
      ...extra
    };
    const actionStateId = String(
      document.querySelector('#payItForwardForm [name="actionStateId"]')?.value
      || document.getElementById('actionStateIdRef')?.dataset?.id
      || ''
    ).trim();
    if (actionStateId) headers['X-Action-State-Id'] = actionStateId;
    return headers;
  }

  function escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function parseJsonInput(el, fallback) {
    if (!el) return fallback;
    try {
      return JSON.parse(el.value || 'null') ?? fallback;
    } catch (_) {
      return fallback;
    }
  }

  function openImageViewer(media) {
    const url = String(media?.url || '').trim();
    if (!url) return;
    const name = String(media?.fileName || media?.name || 'Photo').trim();
    const mime = String(media?.mimeType || 'image/jpeg').trim();
    if (global.ImageViewer && typeof global.ImageViewer.open === 'function') {
      const viewerEl = document.getElementById('imageViewerModal');
      if (viewerEl) {
        global.SchoolModalStack?.mountModalToBody?.(viewerEl);
        viewerEl.addEventListener('shown.bs.modal', function pifImgViewerStackRaise() {
          viewerEl.removeEventListener('shown.bs.modal', pifImgViewerStackRaise);
          global.SchoolModalStack?.raiseAboveOpenModals?.(viewerEl);
        });
      }
      global.ImageViewer.open(url, name, mime);
      return;
    }
    global.open(url, '_blank', 'noopener,noreferrer');
  }

  function syncPhotoViewButton() {
    const btn = qs('pifViewPhotoBtn');
    if (!btn) return;
    const hasPhoto = Boolean(String(photo?.url || '').trim());
    btn.disabled = !hasPhoto;
  }

  function setMediaPreview(kind, media) {
    const box = qs(kind === 'photo' ? 'pifPhotoPreview' : 'pifAudioPreview');
    if (!box) return;
    if (!media?.url) {
      box.innerHTML = '';
      if (kind === 'photo') syncPhotoViewButton();
      return;
    }
    if (kind === 'photo') {
      box.innerHTML = `<img src="${escapeHtml(media.url)}" alt="" class="rounded border mt-1" style="max-height:100px;">`;
      syncPhotoViewButton();
    } else {
      box.innerHTML = `<audio controls src="${escapeHtml(media.url)}" class="w-100 mt-1"></audio>`;
    }
  }

  function syncHiddenInputs() {
    const photoInput = qs('pifPhotoInput');
    const audioInput = qs('pifAudioInput');
    if (photoInput) photoInput.value = JSON.stringify(photo || {});
    if (audioInput) audioInput.value = JSON.stringify(audio || {});
  }

  function resolveEntryIdForUpload() {
    const form = qs('payItForwardForm');
    const id = String(form?.getAttribute('data-entry-id') || form?.dataset?.entryId || '').trim();
    return id || 'entry_unsaved';
  }

  function clearMedia(kind) {
    if (kind === 'photo') {
      photo = {};
      if (qs('pifPhotoFile')) qs('pifPhotoFile').value = '';
    } else {
      audio = {};
      if (qs('pifAudioFile')) qs('pifAudioFile').value = '';
    }
    syncHiddenInputs();
    setMediaPreview(kind, {});
  }

  async function readResponsePayload(res) {
    const text = await res.text();
    if (!text) return {};
    try {
      return JSON.parse(text);
    } catch (_) {
      return { message: plainMessage(text) || `Request failed (${res.status}).` };
    }
  }

  async function uploadFile(file, kind) {
    const limit = kind === 'photo' ? maxPhotoBytes : maxAudioBytes;
    if (file.size > limit) {
      const mb = Math.max(1, Math.round(limit / (1024 * 1024)));
      throw new Error(`${kind === 'photo' ? 'Photo' : 'Audio'} must be ${mb} MB or smaller.`);
    }
    const fd = new FormData();
    fd.append('file', file);
    fd.append('kind', kind);
    fd.append('entryId', resolveEntryIdForUpload());
    const res = await fetch('/school/pay-it-forward/api/media/upload', {
      method: 'POST',
      headers: apiHeaders(),
      body: fd
    });
    const data = await readResponsePayload(res);
    if (!res.ok) throw new Error(data.message || 'Upload failed.');
    const media = data.media || {};
    if (!media.source) media.source = 'upload';
    return media;
  }

  function occurredAtToIso(value) {
    const text = String(value || '').trim();
    if (!text) return '';
    const parsed = Date.parse(text);
    if (Number.isNaN(parsed)) return '';
    return new Date(parsed).toISOString();
  }

  function datetimeLocalNow() {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function bindFileInput(kind, inputId) {
    const input = qs(inputId);
    if (!input) return;
    input.addEventListener('change', () => {
      const file = input.files && input.files[0];
      if (!file) return;
      void (async () => {
        if (uploading) return;
        uploading = true;
        try {
          const media = await uploadFile(file, kind);
          if (kind === 'photo') photo = media;
          else audio = media;
          syncHiddenInputs();
          setMediaPreview(kind, media);
        } catch (error) {
          input.value = '';
          await showAlert('Upload failed', error.message || 'Unable to upload file.', 'error');
        } finally {
          uploading = false;
        }
      })();
    });
  }

  function buildSaveRequestBody(form) {
    const fd = new FormData(form);
    const params = new URLSearchParams();
    fd.forEach((value, key) => {
      if (value instanceof File) return;
      params.append(key, String(value));
    });
    return params.toString();
  }

  async function runSave(form) {
    if (saving) return;
    const occurredEl = qs('pifOccurredAt');
    const occurredHidden = qs('pifOccurredAtSubmit');
    const rawOccurred = String(occurredEl?.value || '').trim();
    const isoOccurred = occurredAtToIso(rawOccurred);
    if (occurredHidden) {
      occurredHidden.value = isoOccurred;
    }
    const title = String(qs('pifTitle')?.value || '').trim();
    if (!title) {
      await showAlert('Missing title', 'Title is required.', 'warning');
      return;
    }
    if (!rawOccurred || !isoOccurred) {
      await showAlert('Missing date', 'Date and time is required.', 'warning');
      return;
    }

    saving = true;
    const saveBtn = qs('pifSaveBtn');
    if (saveBtn) saveBtn.disabled = true;

    try {
      const photoFile = qs('pifPhotoFile')?.files?.[0];
      const audioFile = qs('pifAudioFile')?.files?.[0];
      if (photoFile) {
        photo = await uploadFile(photoFile, 'photo');
        syncHiddenInputs();
        setMediaPreview('photo', photo);
      }
      if (audioFile) {
        audio = await uploadFile(audioFile, 'audio');
        setMediaPreview('audio', audio);
      }
      syncHiddenInputs();

      const res = await fetch(form.action, {
        method: 'POST',
        headers: apiHeaders({ 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' }),
        body: buildSaveRequestBody(form)
      });
      const data = await readResponsePayload(res);
      const nextToken = String(res.headers.get('x-action-state-id') || res.headers.get('X-Action-State-Id') || '').trim();
      if (nextToken) {
        const hidden = form.querySelector('[name="actionStateId"]');
        const ref = document.getElementById('actionStateIdRef');
        if (hidden) hidden.value = nextToken;
        if (ref) ref.dataset.id = nextToken;
      }
      if (!res.ok) {
        await showAlert('Save failed', data.message || 'Save failed.', 'error');
        return;
      }
      if (data?.entry?.id) {
        form.setAttribute('data-entry-id', data.entry.id);
      }
      global.location.href = '/school/pay-it-forward';
    } catch (err) {
      await showAlert('Save failed', err.message || 'Save failed.', 'error');
    } finally {
      saving = false;
      if (saveBtn) saveBtn.disabled = false;
    }
  }

  function initFormSubmit(form) {
    form.addEventListener('submit', (ev) => {
      ev.preventDefault();
      void runSave(form);
    });
  }

  function init(config = {}) {
    csrf = String(config.csrfToken || '').trim();
    if (Number.isFinite(Number(config.maxPhotoBytes))) maxPhotoBytes = Number(config.maxPhotoBytes);
    if (Number.isFinite(Number(config.maxAudioBytes))) maxAudioBytes = Number(config.maxAudioBytes);

    photo = parseJsonInput(qs('pifPhotoInput'), {});
    audio = parseJsonInput(qs('pifAudioInput'), {});
    syncHiddenInputs();
    setMediaPreview('photo', photo);
    setMediaPreview('audio', audio);

    bindFileInput('photo', 'pifPhotoFile');
    bindFileInput('audio', 'pifAudioFile');
    qs('pifClearPhotoBtn')?.addEventListener('click', () => clearMedia('photo'));
    qs('pifClearAudioBtn')?.addEventListener('click', () => clearMedia('audio'));
    qs('pifViewPhotoBtn')?.addEventListener('click', () => openImageViewer(photo));

    const form = qs('payItForwardForm');
    const occurredEl = qs('pifOccurredAt');
  const isNewEntry = !String(form?.getAttribute('data-entry-id') || '').trim();
    if (occurredEl && isNewEntry && !String(occurredEl.value || '').trim()) {
      occurredEl.value = datetimeLocalNow();
    }
    if (form) initFormSubmit(form);
  }

  global.PayItForwardForm = { init };
}(typeof window !== 'undefined' ? window : globalThis));