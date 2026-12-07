'use strict';

(function (global) {
  const API_BASE = '/school/post-training-surveys/api';
  const DEVICE_WIDTHS = { desktop: '1200px', tablet: '768px', mobile: '390px' };

  function pad2(n) { return String(n).padStart(2, '0'); }
  function toDatetimeLocalValue(iso) {
    const d = iso ? new Date(iso) : new Date();
    if (!Number.isFinite(d.getTime())) return '';
    return [d.getFullYear(), pad2(d.getMonth() + 1), pad2(d.getDate())].join('-') + 'T' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }
  function fromDatetimeLocalValue(value) {
    const raw = String(value || '').trim();
    const ms = raw ? Date.parse(raw) : Date.now();
    return Number.isFinite(ms) ? new Date(ms).toISOString() : new Date().toISOString();
  }
  function readSelectedChannel() {
    const checked = document.querySelector('input[name="ptsUpdateChannel"]:checked');
    return checked ? String(checked.value || '').trim() : '';
  }
  function getUpdateModalEl() { return document.getElementById('postTrainingSurveyUpdateModal'); }
  function getPreviewModalEl() { return document.getElementById('ptsSurveyEmailPreviewModal'); }
  function getModalInstance(id, options = {}) {
    const el = document.getElementById(id);
    if (!el || !global.bootstrap?.Modal) return null;
    return global.bootstrap.Modal.getOrCreateInstance(el, options);
  }
  function showModal(id, options = {}) { getModalInstance(id, options)?.show(); }
  function hideModal(id) { getModalInstance(id)?.hide(); }
  function showError(el, message) {
    if (!el) return;
    el.textContent = String(message || '');
    el.classList.toggle('d-none', !message);
  }
  async function showSurveyMessage(message, variant = 'danger', title = 'Post Training Survey') {
    const value = String(message || '').trim();
    if (!value) return null;
    const token = String(variant || 'danger').toLowerCase();
    const icon = token === 'success' ? 'success' : token === 'warning' ? 'warning' : token === 'info' ? 'info' : 'error';
    const buttonClass = icon === 'success' ? 'btn-success' : icon === 'warning' ? 'btn-warning' : icon === 'error' ? 'btn-danger' : 'btn-primary';
    if (typeof global.showMessageModal === 'function' && document.getElementById('messageModal')) {
      return global.showMessageModal({ title, icon, message: value, buttons: [{ text: 'OK', class: buttonClass }] });
    }
    if (global.SchoolMessageUi && typeof global.SchoolMessageUi.showAlert === 'function') {
      return global.SchoolMessageUi.showAlert(title, icon, value, { html: false });
    }
    console.error(value);
    return null;
  }
  function setText(id, value) {
    const el = document.getElementById(id);
    if (el) el.textContent = String(value == null ? '' : value);
  }
  function emphasizeOutcomeButton(status) {
    const token = String(status || '').toLowerCase();
    const map = { in_progress: 'ptsUpdateSaveInProgress', completed: 'ptsUpdateSaveCompleted', closed: 'ptsUpdateSaveClosed' };
    document.querySelectorAll('.pts-update-outcome-btn').forEach((btn) => {
      btn.classList.remove('active', 'btn-warning', 'btn-success', 'btn-secondary');
      if (btn.id === map[token]) btn.classList.add('active', token === 'in_progress' ? 'btn-warning' : token === 'completed' ? 'btn-success' : 'btn-secondary');
    });
  }
  function setEmailMode(enabled) {
    const panel = document.getElementById('ptsEmailActionPanel');
    if (panel) panel.classList.toggle('d-none', !enabled);
    document.querySelectorAll('.pts-update-outcome-btn').forEach((btn) => {
      btn.disabled = enabled;
      btn.classList.toggle('d-none', enabled);
    });
    const notes = document.getElementById('ptsUpdateNotes');
    if (notes) notes.placeholder = enabled ? 'Optional note for this email action…' : 'What happened during this outreach?';
  }
  async function fetchJson(url, options = {}) {
    const res = await fetch(url, { headers: { Accept: 'application/json', ...(options.headers || {}) }, ...options });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.status !== 'success') throw new Error(data.message || 'Unable to complete the request.');
    return data;
  }
  function populateTemplateSelect(templates) {
    const select = document.getElementById('ptsEmailTemplateSelect');
    if (!select) return;
    select.innerHTML = '';
    (Array.isArray(templates) ? templates : []).forEach((template) => {
      const option = document.createElement('option');
      option.value = String(template.id || '');
      option.textContent = String(template.name || 'Email template');
      select.appendChild(option);
    });
    if (!select.options.length) {
      const option = document.createElement('option'); option.value = ''; option.textContent = 'No active templates available'; select.appendChild(option);
    }
  }
  function templateRows(value) {
    if (Array.isArray(value)) return value;
    if (Array.isArray(value?.templates)) return value.templates;
    return [];
  }
  function applyDeliveryStatus(status = {}, templates = []) {
    setText('ptsEmailRecipient', status.recipientMasked || status.recipient || 'Student email on file');
    setText('ptsEmailSentCount', status.sentCount || 0);
    setText('ptsEmailPendingCount', status.pendingCount || 0);
    setText('ptsEmailFailedCount', status.failedCount || 0);
    setText('ptsEmailCompletedState', status.completed ? 'Yes' : 'No');
    const notice = document.getElementById('ptsEmailCompletionNotice');
    if (notice) {
      notice.textContent = status.completed ? 'This survey is complete. Another invitation cannot be sent.' : status.canSend === false ? 'Email sending is unavailable.' : '';
      notice.className = status.completed ? 'small text-danger fw-semibold' : 'small text-muted';
    }
    populateTemplateSelect(templates);
    const select = document.getElementById('ptsEmailTemplateSelect');
    const button = document.getElementById('ptsEmailPreviewButton');
    if (select) select.disabled = status.canSend === false || !templates.length;
    if (button) button.disabled = status.canSend === false || !templates.length;
    return status;
  }
  async function loadEmailPanel(cfg) {
    const errorEl = document.getElementById('ptsEmailActionError'); showError(errorEl, '');
    try {
      const data = await fetchJson(`${API_BASE}/${encodeURIComponent(cfg.surveyId)}/email/status`);
      let templates = templateRows(data.templates);
      // Keep the panel usable while older deployments are still serving the
      // compatibility template endpoint without embedding its rows in status.
      if (!templates.length) {
        try {
          const fallback = await fetchJson(`${API_BASE}/email-templates`);
          templates = templateRows(fallback.templates);
        } catch (_) {
          // The status response remains authoritative for delivery counters.
        }
      }
      cfg.emailStatus = applyDeliveryStatus(data.deliveryStatus, templates);
    } catch (error) { await showSurveyMessage(error.message || 'Unable to load email delivery status.', 'danger', 'Survey Email'); }
  }
  function openTimeline(cfg) {
    if (global.SchoolTimeline && typeof global.SchoolTimeline.open === 'function') {
      global.SchoolTimeline.open({ subjectId: cfg.surveyId, subjectLabel: cfg.surveyLabel || cfg.surveyId, timelineBaseUrl: `${API_BASE}/${encodeURIComponent(cfg.surveyId)}/timeline`, loadOptionsUrl: `${API_BASE}/${encodeURIComponent(cfg.surveyId)}/timeline/load-options`, title: 'Survey timeline', loadModalTitle: 'Load survey timeline', prefsKey: `pts-survey-${cfg.surveyId}` });
      return;
    }
    if (typeof cfg.showToast === 'function') void cfg.showToast('Timeline is not available on this page.', 'warning');
    else void showSurveyMessage('Timeline is not available on this page.', 'warning');
  }
  function devicePreview(mode) {
    const shell = document.getElementById('ptsSurveyEmailPreviewShell');
    if (shell) shell.style.width = DEVICE_WIDTHS[mode] || DEVICE_WIDTHS.desktop;
    document.querySelectorAll('[data-pts-email-device]').forEach((button) => {
      const active = button.getAttribute('data-pts-email-device') === mode;
      button.classList.toggle('active', active); button.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
  }
  function previewImageMimeType(source, fallback = '') {
    const extension = String(source || '').split(/[?#]/)[0].toLowerCase().split('.').pop();
    const known = { avif: 'image/avif', bmp: 'image/bmp', gif: 'image/gif', ico: 'image/x-icon', jpeg: 'image/jpeg', jpg: 'image/jpeg', png: 'image/png', svg: 'image/svg+xml', webp: 'image/webp' }[extension];
    return known || (String(fallback || '').toLowerCase().startsWith('image/') ? fallback : 'image/png');
  }
  function blobToDataUrl(blob, mimeType) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || '').replace(/^data:[^;]+/i, `data:${mimeType}`));
      reader.onerror = () => reject(reader.error || new Error('Unable to read preview image.'));
      reader.readAsDataURL(blob);
    });
  }
  async function prepareSurveyEmailPreviewHtml(html) {
    const helper = global.NotificationCenterEmailPreviewDevices;
    let output = helper && typeof helper.prepareEmailPreviewSrcdoc === 'function'
      ? helper.prepareEmailPreviewSrcdoc(html || '')
      : String(html || '');
    const origin = String(global.location?.origin || '').trim().replace(/\/$/, '');
    if (!origin || !output) return output;
    const sources = [...new Set([...output.matchAll(/\bsrc=(['"])([^'"]+)\1/gi)]
      .map((match) => match[2])
      .filter((source) => /\/uploads\//i.test(source)))];
    for (const source of sources) {
      try {
        const assetUrl = /^https?:\/\//i.test(source) ? source : `${origin}${source.startsWith('/') ? source : `/${source}`}`;
        // eslint-disable-next-line no-await-in-loop
        const response = await fetch(assetUrl, { credentials: 'same-origin' });
        if (!response.ok) continue;
        // eslint-disable-next-line no-await-in-loop
        const blob = await response.blob();
        if (!blob.size || blob.size > 5 * 1024 * 1024) continue;
        const mimeType = previewImageMimeType(source, blob.type);
        // eslint-disable-next-line no-await-in-loop
        const dataUrl = await blobToDataUrl(new Blob([blob], { type: mimeType }), mimeType);
        output = output.split(`src="${source}"`).join(`src="${dataUrl}"`);
        output = output.split(`src='${source}'`).join(`src='${dataUrl}'`);
      } catch (_) {
        // Keep a valid same-origin URL if the browser cannot fetch an optional asset.
      }
    }
    return output;
  }
  async function fillEmailPreview(preview, cfg) {
    const iframe = document.getElementById('ptsSurveyEmailPreviewFrame');
    setText('ptsSurveyEmailPreviewSubject', preview.subject || ''); setText('ptsSurveyEmailPreviewTo', preview.to ? `To: ${preview.to}` : '');
    const plain = document.getElementById('ptsSurveyEmailPreviewPlainText'); if (plain) plain.textContent = preview.plainText || '';
    if (iframe) {
      const html = preview.html || preview.htmlBody || '';
      iframe.srcdoc = await prepareSurveyEmailPreviewHtml(html);
    }
    const schedule = document.getElementById('ptsSurveyEmailScheduleAt'); if (schedule) schedule.value = preview.sendAtDefaultLocal || toDatetimeLocalValue(Date.now() + 3600000);
    const modal = getPreviewModalEl(); if (modal) modal._ptsSurveyEmailPreviewCtx = { cfg, preview };
    devicePreview('desktop'); showModal('ptsSurveyEmailPreviewModal', { backdrop: 'static', focus: true });
  }
  async function previewEmail() {
    const cfg = getUpdateModalEl()?._ptsSurveyUpdateCtx || {};
    const templateId = String(document.getElementById('ptsEmailTemplateSelect')?.value || '').trim();
    const errorEl = document.getElementById('ptsEmailActionError'); if (!cfg.surveyId || !templateId) return;
    showError(errorEl, ''); const button = document.getElementById('ptsEmailPreviewButton'); if (button) button.disabled = true;
    try {
      const data = await fetchJson(`${API_BASE}/${encodeURIComponent(cfg.surveyId)}/email/preview`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-AJAX-Request': 'true' }, body: JSON.stringify({ templateId }) });
      await fillEmailPreview(data.preview, cfg);
    } catch (error) { await showSurveyMessage(error.message || 'Unable to prepare email preview.', 'danger', 'Survey Email'); }
    finally { if (button) button.disabled = cfg.emailStatus?.canSend === false; }
  }
  async function sendEmail(sendNow) {
    const ctx = getPreviewModalEl()?._ptsSurveyEmailPreviewCtx || {}; const cfg = ctx.cfg || {}; const preview = ctx.preview || {};
    const errorEl = document.getElementById('ptsSurveyEmailPreviewError'); const scheduleInput = document.getElementById('ptsSurveyEmailScheduleAt'); showError(errorEl, '');
    if (!cfg.surveyId || !preview.draftId) return;
    const body = { draftId: preview.draftId, sendNow: sendNow === true };
    if (!sendNow) { if (!scheduleInput?.value) { await showSurveyMessage('Choose a date and time to schedule this email.', 'warning', 'Schedule Survey Email'); return; } body.sendAtLocal = scheduleInput.value; }
    const buttons = [document.getElementById('ptsSurveyEmailSendNow'), document.getElementById('ptsSurveyEmailSchedule')]; buttons.forEach((button) => { if (button) button.disabled = true; });
    try {
      await fetchJson(`${API_BASE}/${encodeURIComponent(cfg.surveyId)}/email/send`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-AJAX-Request': 'true' }, body: JSON.stringify(body) });
      hideModal('ptsSurveyEmailPreviewModal'); hideModal('postTrainingSurveyUpdateModal');
      if (typeof cfg.onEmailSuccess === 'function') cfg.onEmailSuccess(); else if (typeof cfg.showToast === 'function') await cfg.showToast(sendNow ? 'Survey email queued for sending.' : 'Survey email scheduled.', 'success');
    } catch (error) { await showSurveyMessage(error.message || 'Unable to send the survey email.', 'danger', 'Survey Email'); }
    finally { buttons.forEach((button) => { if (button) button.disabled = false; }); }
  }
  function syncChannelMode(cfg) { const email = readSelectedChannel() === 'email'; setEmailMode(email); if (email) void loadEmailPanel(cfg); }
  function openSurveyUpdateModal(ctx) {
    const cfg = ctx && typeof ctx === 'object' ? ctx : {}; const surveyId = String(cfg.surveyId || '').trim(); if (!surveyId) return;
    const recordedEl = document.getElementById('ptsUpdateRecordedAt'); const notesEl = document.getElementById('ptsUpdateNotes'); const hintEl = document.getElementById('ptsUpdateRecordedAtHint');
    if (recordedEl) { recordedEl.value = toDatetimeLocalValue(new Date().toISOString()); recordedEl.readOnly = cfg.canEditTimestamp !== true; if (hintEl) hintEl.textContent = cfg.canEditTimestamp === true ? 'Administrators can adjust when this outreach was recorded.' : 'Timestamp is set automatically for assignees.'; }
    if (notesEl) notesEl.value = ''; const emailRadio = document.getElementById('ptsUpdateChannelEmail'); if (emailRadio) emailRadio.checked = true;
    const modalEl = getUpdateModalEl(); if (modalEl) modalEl._ptsSurveyUpdateCtx = cfg; emphasizeOutcomeButton(cfg.surveyStatus || 'in_progress'); syncChannelMode(cfg); showModal('postTrainingSurveyUpdateModal', { backdrop: 'static', focus: true });
  }
  async function submitUpdate(outcome) {
    const cfg = getUpdateModalEl()?._ptsSurveyUpdateCtx || {}; const surveyId = String(cfg.surveyId || '').trim(); const channel = readSelectedChannel(); const notes = String(document.getElementById('ptsUpdateNotes')?.value || '').trim();
    const showToast = typeof cfg.showToast === 'function' ? cfg.showToast : (msg, variant) => showSurveyMessage(msg, variant); if (!surveyId) return;
    if (channel === 'email') { await showToast('Use Preview Email to review and send the survey invitation.', 'info'); return; }
    if (!notes) { await showToast('Notes are required for a survey update.', 'warning'); return; }
    const endOp = typeof cfg.beginOperation === 'function' ? cfg.beginOperation('Save update', 'Saving survey update…') : () => {}; const buttons = document.querySelectorAll('.pts-update-outcome-btn'); buttons.forEach((btn) => { btn.disabled = true; });
    try {
      const data = await fetchJson(`${API_BASE}/${encodeURIComponent(surveyId)}/updates`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-AJAX-Request': 'true' }, body: JSON.stringify({ updateChannel: channel, notes, outcome: String(outcome || 'in_progress'), recordedAt: fromDatetimeLocalValue(document.getElementById('ptsUpdateRecordedAt')?.value), actionStateId: typeof cfg.getActionStateId === 'function' ? cfg.getActionStateId() : '' }) });
      hideModal('postTrainingSurveyUpdateModal'); if (typeof cfg.onSuccess === 'function') cfg.onSuccess(data.survey); else global.location.reload();
    } catch (error) { await showToast(error.message || 'Unable to save survey update.', 'danger'); }
    finally { endOp(); buttons.forEach((btn) => { btn.disabled = false; }); }
  }
  function installSurveyUpdateModal() {
    document.getElementById('ptsUpdateSaveInProgress')?.addEventListener('click', () => void submitUpdate('in_progress'));
    document.getElementById('ptsUpdateSaveCompleted')?.addEventListener('click', () => void submitUpdate('completed'));
    document.getElementById('ptsUpdateSaveClosed')?.addEventListener('click', () => void submitUpdate('closed'));
    document.querySelectorAll('input[name="ptsUpdateChannel"]').forEach((input) => input.addEventListener('change', () => syncChannelMode(getUpdateModalEl()?._ptsSurveyUpdateCtx || {})));
    document.getElementById('btnPtsViewSurveyTimeline')?.addEventListener('click', () => openTimeline(getUpdateModalEl()?._ptsSurveyUpdateCtx || {}));
    document.getElementById('ptsEmailPreviewButton')?.addEventListener('click', () => void previewEmail());
    document.getElementById('ptsSurveyEmailSendNow')?.addEventListener('click', () => void sendEmail(true));
    document.getElementById('ptsSurveyEmailSchedule')?.addEventListener('click', () => void sendEmail(false));
    document.querySelectorAll('[data-pts-email-device]').forEach((button) => button.addEventListener('click', () => devicePreview(button.getAttribute('data-pts-email-device'))));
  }
  global.postTrainingSurveyUpdateModal = { install: installSurveyUpdateModal, open: openSurveyUpdateModal, emphasizeOutcomeButton };
})(typeof window !== 'undefined' ? window : globalThis);
