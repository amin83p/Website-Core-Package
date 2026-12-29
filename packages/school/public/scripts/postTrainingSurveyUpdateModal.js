'use strict';

(function (global) {
  const API_BASE = '/school/post-training-surveys/api';
  const DEVICE_WIDTHS = { desktop: '1200px', tablet: '768px', mobile: '390px' };
  const EMAIL_RECIPIENT_STORAGE_PREFIX = 'pts-email-recipient::';

  function recipientStorageKey(surveyId) {
    return EMAIL_RECIPIENT_STORAGE_PREFIX + String(surveyId || '').trim();
  }

  function loadStoredRecipientEmails(surveyId) {
    try {
      const raw = global.sessionStorage?.getItem(recipientStorageKey(surveyId));
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.map((email) => String(email || '').trim()).filter(Boolean) : [];
    } catch (_) {
      return [];
    }
  }

  function saveStoredRecipientEmails(surveyId, emails) {
    try {
      const list = (Array.isArray(emails) ? emails : []).map((email) => String(email || '').trim()).filter(Boolean);
      if (!list.length) {
        global.sessionStorage?.removeItem(recipientStorageKey(surveyId));
        return;
      }
      global.sessionStorage?.setItem(recipientStorageKey(surveyId), JSON.stringify(list));
    } catch (_) {
      // Ignore storage errors.
    }
  }

  function isValidRecipientEmail(value) {
    return /^[^\s@,<>]+@[^\s@,<>]+\.[^\s@,<>]+$/.test(String(value || '').trim());
  }

  function parseRecipientInputValue(value) {
    return String(value || '')
      .split(/[;,]/)
      .map((part) => part.trim())
      .filter(Boolean);
  }

  function readRecipientInputEmails() {
    const input = document.getElementById('ptsSurveyEmailRecipientInput');
    return parseRecipientInputValue(input?.value);
  }

  function formatRecipientInput(emails) {
    return (Array.isArray(emails) ? emails : []).map((email) => String(email || '').trim()).filter(Boolean).join(', ');
  }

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
  function syncOpenSurveyLink(link, { surveyId, surveyStatus, canAdminEditCompletedSurvey } = {}) {
    if (!link) return;
    const id = String(surveyId || '').trim();
    const status = String(surveyStatus || '').trim().toLowerCase();
    const canOpen = Boolean(id) && ['new', 'read', 'in_progress', 'completed'].includes(status);
    if (canOpen) {
      const mode = canAdminEditCompletedSurvey === true ? 'admin_edit' : 'collect';
      link.setAttribute('href', `/school/post-training-surveys/${encodeURIComponent(id)}/assisted-response?mode=${mode}`);
    } else {
      link.removeAttribute('href');
    }
    link.classList.toggle('d-none', !canOpen);
  }
  function syncModalChrome(cfg = {}) {
    const closed = String(cfg.surveyStatus || '').toLowerCase() === 'closed';
    syncOpenSurveyLink(document.getElementById('ptsOpenAssistedSurvey'), cfg);
    document.getElementById('ptsUpdateSaveAction')?.classList.toggle('d-none', closed);
    setEmailMode(readSelectedChannel() === 'email');
  }
  function setEmailMode(enabled) {
    const panel = document.getElementById('ptsEmailActionPanel');
    if (panel) panel.classList.toggle('d-none', !enabled);
    const notes = document.getElementById('ptsUpdateNotes');
    if (notes) {
      notes.placeholder = enabled
        ? 'Optional note (e.g. sent manually in Outlook). Use Preview Email to send from the platform.'
        : 'What happened during this outreach?';
    }
  }
  function emphasizeOutcomeButton() {
    if (typeof global.__ptsSurveyReasonPicker?.refreshCatalog === 'function') {
      global.__ptsSurveyReasonPicker.refreshCatalog();
    }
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
    const selected = select.value;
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
    if ([...select.options].some(({ value }) => value === selected)) select.value = selected;
  }
  function templateRows(value) {
    if (Array.isArray(value)) return value;
    if (Array.isArray(value?.templates)) return value.templates;
    return [];
  }
  async function copySentEmailLink(button, id) {
    const surveyId = getUpdateModalEl()?._ptsSurveyUpdateCtx?.surveyId;
    if (!surveyId || !id) return;
    button.disabled = true;
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard is not available in this browser.');
      const url = `${API_BASE}/${encodeURIComponent(surveyId)}/email/history/${encodeURIComponent(id)}/link`;
      if (global.ClipboardItem && navigator.clipboard.write) {
        let requestError;
        const link = fetchJson(url).then((data) => new Blob([data.link], { type: 'text/plain' }), (error) => {
          requestError = error;
          throw error;
        });
        // Keep the clipboard request inside the click gesture while the link loads.
        link.catch(() => {});
        try {
          await navigator.clipboard.write([new ClipboardItem({ 'text/plain': link })]);
        } catch (error) {
          throw requestError || error;
        }
      } else {
        const { link } = await fetchJson(url);
        await navigator.clipboard.writeText(link);
      }
      await showSurveyMessage('Survey link copied.', 'success', 'Survey Email');
    } catch (error) {
      await showSurveyMessage(error.message || 'Unable to copy this survey link.', 'danger', 'Survey Email');
    } finally {
      button.disabled = false;
    }
  }
  function renderSentEmailHistory(status = null) {
    const rows = status?.sentHistory || [];
    const history = document.getElementById('ptsSentEmailHistoryRows');
    if (!history) return;
    history.replaceChildren(...rows.map(({ id, sentAt, recipient, subject }) => {
      const row = document.createElement('tr');
      const date = new Date(sentAt);
      const label = Number.isFinite(date.getTime()) ? date.toLocaleString() : '';
      for (const value of [label, recipient, subject]) row.insertCell().textContent = value || '—';
      const action = row.insertCell();
      action.className = 'text-end';
      const copy = document.createElement('button');
      copy.type = 'button';
      copy.className = 'btn btn-sm btn-outline-primary text-nowrap';
      copy.textContent = 'Copy link';
      copy.setAttribute('aria-label', `Copy survey link for email sent ${label || 'on an unknown date'} to ${recipient || 'student'}`);
      copy.addEventListener('click', () => void copySentEmailLink(copy, id));
      action.append(copy);
      return row;
    }));
    document.getElementById('ptsSentEmailHistoryTable').hidden = !rows.length;
    setText('ptsSentEmailHistoryEmpty', rows.length ? '' : status ? 'No survey emails have been sent yet.' : 'Loading email history…');
    const { currentPage = 1, totalPages = 1 } = status?.historyPagination || {};
    document.getElementById('ptsSentEmailHistoryNavigation').hidden = totalPages < 2;
    setText('ptsSentEmailHistoryPage', `Page ${currentPage} of ${totalPages}`);
    for (const button of document.querySelectorAll('[data-pts-history-step]')) {
      const target = currentPage + Number(button.dataset.ptsHistoryStep);
      button.disabled = target < 1 || target > totalPages;
    }
  }
  function applyDeliveryStatus(status = {}, templates = []) {
    setText('ptsEmailSentCount', status.sentCount || 0);
    setText('ptsEmailPendingCount', status.pendingCount || 0);
    setText('ptsEmailFailedCount', status.failedCount || 0);
    setText('ptsEmailCompletedState', status.completed ? 'Yes' : 'No');
    renderSentEmailHistory(status);
    const notice = document.getElementById('ptsEmailCompletionNotice');
    if (notice) {
      notice.textContent = status.completed ? 'This survey is complete. Another invitation cannot be sent.' : status.canSend === false ? 'Email sending is unavailable.' : '';
      notice.className = status.completed ? 'small text-danger fw-semibold' : 'small text-muted';
    }
    populateTemplateSelect(templates);
    const select = document.getElementById('ptsEmailTemplateSelect');
    const button = document.getElementById('ptsEmailPreviewButton');
    const hasTemplates = templates.length > 0;
    const surveyCompleted = status.completed === true;
    const previewBlocked = !hasTemplates || (status.canSend === false && !surveyCompleted);
    if (select) select.disabled = previewBlocked;
    if (button) button.disabled = previewBlocked;
    syncPreviewModalSendControls(status);
    return status;
  }
  function syncPreviewModalSendControls(status = {}) {
    const ctx = getPreviewModalEl()?._ptsSurveyEmailPreviewCtx;
    const blockSend = status.completed === true || status.canSend === false || ctx?.preview.previewOnly === true
      || ctx?.busy || ctx?.copyWritten || !ctx?.recipientEmails.length;
    ['ptsSurveyEmailSendNow', 'ptsSurveyEmailSchedule'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.disabled = blockSend;
    });
    const scheduleInput = document.getElementById('ptsSurveyEmailScheduleAt');
    if (scheduleInput) scheduleInput.disabled = blockSend;
    const picker = document.getElementById('ptsSurveyEmailRecipientPicker');
    if (picker) picker.disabled = Boolean(ctx?.busy || ctx?.copyWritten);
  }
  function hasEmailTemplatesAvailable() {
    const select = document.getElementById('ptsEmailTemplateSelect');
    if (!select) return false;
    return [...select.options].some((option) => String(option.value || '').trim());
  }
  function previewButtonShouldDisable(status = {}) {
    if (!hasEmailTemplatesAvailable()) return true;
    if (status.completed === true) return false;
    return status.canSend === false;
  }
  async function loadEmailPanel(cfg, historyPage = 1) {
    if (!cfg.surveyId) return;
    const request = {};
    cfg.emailPanelRequest = request;
    const errorEl = document.getElementById('ptsEmailActionError'); showError(errorEl, '');
    try {
      const data = await fetchJson(`${API_BASE}/${encodeURIComponent(cfg.surveyId)}/email/status?historyPage=${historyPage}`);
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
      if (getUpdateModalEl()?._ptsSurveyUpdateCtx !== cfg || cfg.emailPanelRequest !== request) return;
      cfg.emailStatus = applyDeliveryStatus(data.deliveryStatus, templates);
    } catch (error) {
      if (getUpdateModalEl()?._ptsSurveyUpdateCtx !== cfg || cfg.emailPanelRequest !== request) return;
      setText('ptsSentEmailHistoryEmpty', 'Email history is unavailable.');
      await showSurveyMessage(error.message || 'Unable to load email delivery status.', 'danger', 'Survey Email');
    }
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
  function applyRecipientEmailsToContext(ctx, emails) {
    const list = (Array.isArray(emails) ? emails : []).map((email) => String(email || '').trim()).filter(Boolean);
    ctx.recipientEmails = list;
    const input = document.getElementById('ptsSurveyEmailRecipientInput');
    if (input && document.activeElement !== input) {
      input.value = formatRecipientInput(list);
    }
    if (ctx.cfg?.surveyId) saveStoredRecipientEmails(ctx.cfg.surveyId, list);
    syncPreviewModalSendControls(ctx.cfg?.emailStatus);
  }

  function renderPreviewRecipients(ctx) {
    const picker = document.getElementById('ptsSurveyEmailRecipientPicker');
    const container = document.getElementById('ptsSurveyEmailRecipientOptions');
    const selectAll = document.getElementById('ptsSurveyEmailSelectAll');
    const recipientInput = document.getElementById('ptsSurveyEmailRecipientInput');
    const options = ctx.preview.recipientOptions || ctx.recipientEmails;
    picker.hidden = options.length < 2 || ctx.preview.previewOnly === true;
    const stored = ctx.cfg?.surveyId ? loadStoredRecipientEmails(ctx.cfg.surveyId) : [];
    if (stored.length && !ctx.preview.previewOnly) {
      ctx.recipientEmails = stored;
    }
    const updateSelection = () => {
      selectAll.checked = options.length > 0 && ctx.recipientEmails.length === options.length;
      selectAll.indeterminate = ctx.recipientEmails.length > 0 && ctx.recipientEmails.length < options.length;
      syncPreviewModalSendControls(ctx.cfg?.emailStatus);
    };
    const inputs = options.map((email, index) => {
      const wrapper = document.createElement('div');
      wrapper.className = 'form-check';
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.className = 'form-check-input';
      input.id = `ptsSurveyEmailRecipient${index}`;
      input.value = email;
      input.checked = ctx.recipientEmails.includes(email);
      const label = document.createElement('label');
      label.className = 'form-check-label text-break';
      label.htmlFor = input.id;
      label.textContent = email;
      wrapper.append(input, label);
      return input;
    });
    const readSelection = () => {
      const selected = inputs.filter((input) => input.checked).map((input) => input.value);
      applyRecipientEmailsToContext(ctx, selected);
      updateSelection();
    };
    for (const input of inputs) input.addEventListener('change', readSelection);
    selectAll.onchange = () => {
      for (const input of inputs) input.checked = selectAll.checked;
      readSelection();
    };
    container.replaceChildren(...inputs.map((input) => input.parentElement));
    if (recipientInput) {
      recipientInput.value = formatRecipientInput(ctx.recipientEmails);
      recipientInput.disabled = Boolean(ctx.busy || ctx.copyWritten || ctx.preview.previewOnly);
      recipientInput.oninput = () => {
        applyRecipientEmailsToContext(ctx, readRecipientInputEmails());
        const typed = readRecipientInputEmails();
        for (const input of inputs) {
          input.checked = typed.length === 1 && typed[0].toLowerCase() === String(input.value).toLowerCase();
        }
        updateSelection();
      };
    }
    updateSelection();
  }

  function syncPreviewSurveyLink(preview) {
    const linkInput = document.getElementById('ptsSurveyEmailPreviewLink');
    const copyBtn = document.getElementById('ptsSurveyEmailCopyLink');
    const copyGroup = document.getElementById('ptsSurveyEmailLinkCopyGroup');
    const hint = document.getElementById('ptsSurveyEmailLinkCopyHint');
    const surveyLink = String(preview?.surveyLink || '').trim();
    const canCopyLink = preview?.canCopyLink === true && Boolean(surveyLink);
    if (linkInput) linkInput.value = surveyLink;
    if (copyGroup) copyGroup.classList.toggle('d-none', !surveyLink);
    if (copyBtn) copyBtn.disabled = !canCopyLink;
    if (hint) hint.classList.toggle('d-none', canCopyLink || preview?.previewOnly !== true);
  }

  async function copyPreviewSurveyLink() {
    const ctx = getPreviewModalEl()?._ptsSurveyEmailPreviewCtx || {};
    const preview = ctx.preview || {};
    const link = String(preview.surveyLink || document.getElementById('ptsSurveyEmailPreviewLink')?.value || '').trim();
    if (!link || preview.canCopyLink === false) return;
    const button = document.getElementById('ptsSurveyEmailCopyLink');
    if (button) button.disabled = true;
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard is not available in this browser.');
      await navigator.clipboard.writeText(link);
      if (typeof ctx.cfg?.showToast === 'function') await ctx.cfg.showToast('Survey link copied.', 'success');
      else await showSurveyMessage('Survey link copied. Paste it into the student’s browser if the email button does not work.', 'success', 'Survey Email');
    } catch (error) {
      await showSurveyMessage(error.message || 'Unable to copy the survey link.', 'danger', 'Survey Email');
    } finally {
      if (button) button.disabled = preview.canCopyLink === false;
    }
  }
  async function fillEmailPreview(preview, cfg) {
    const iframe = document.getElementById('ptsSurveyEmailPreviewFrame');
    setText('ptsSurveyEmailPreviewSubject', preview.subject || '');
    const sender = document.getElementById('ptsSurveySender');
    const options = preview.senderOptions;
    if (sender) {
      sender.replaceChildren(new Option(options?.defaultFrom || 'Organization service mailbox', ''));
      for (const profile of options?.profiles || []) {
        sender.add(new Option('My mailbox - ' + profile.email + ' (' + profile.label + ')', profile.id));
      }
      document.getElementById('ptsSurveySenderOptions').hidden = !options;
    }
    const plain = document.getElementById('ptsSurveyEmailPreviewPlainText'); if (plain) plain.textContent = preview.plainText || '';
    if (iframe) {
      const html = preview.html || preview.htmlBody || '';
      iframe.srcdoc = await prepareSurveyEmailPreviewHtml(html);
    }
    const schedule = document.getElementById('ptsSurveyEmailScheduleAt'); if (schedule) schedule.value = preview.sendAtDefaultLocal || toDatetimeLocalValue(Date.now() + 3600000);
    const modal = getPreviewModalEl();
    const ctx = { cfg, preview, recipientEmails: preview.recipientEmails || (preview.to ? [preview.to.split(',')[0].trim()] : []) };
    if (modal) modal._ptsSurveyEmailPreviewCtx = ctx;
    renderPreviewRecipients(ctx);
    syncPreviewSurveyLink(preview);
    const copy = document.getElementById('ptsSurveyEmailCopyForClient');
    if (copy) copy.disabled = preview.canCopy === false;
    const copyHint = document.getElementById('ptsSurveyEmailCopyHint');
    if (copyHint) copyHint.hidden = !preview.draftId || preview.previewOnly === true;
    const previewOnly = preview.previewOnly === true || !preview.draftId;
    syncPreviewModalSendControls({
      completed: previewOnly || cfg.emailStatus?.completed === true,
      canSend: previewOnly ? false : cfg.emailStatus?.canSend
    });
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
    finally {
      if (button) button.disabled = previewButtonShouldDisable(cfg.emailStatus || {});
    }
  }
  async function copyEmailPreviewForClient() {
    const ctx = getPreviewModalEl()?._ptsSurveyEmailPreviewCtx || {};
    const preview = ctx.preview || {};
    const cfg = ctx.cfg || {};
    const subject = String(preview.subject || '').trim();
    const plain = String(preview.plainText || '').trim();
    const html = String(preview.html || preview.htmlBody || '').trim();
    if (ctx.busy || !cfg.surveyId || preview.canCopy === false) return;
    const plainBundle = (subject ? `Subject: ${subject}\n\n` : '') + plain;
    const copy = document.getElementById('ptsSurveyEmailCopyForClient');
    const activate = preview.draftId && !preview.previewOnly;
    ctx.busy = true;
    if (copy) copy.disabled = true;
    syncPreviewModalSendControls({ canSend: false });
    try {
      if (!ctx.copyWritten && html && global.ClipboardItem && navigator.clipboard?.write) {
        await navigator.clipboard.write([
          new ClipboardItem({
            'text/html': new Blob([html], { type: 'text/html' }),
            'text/plain': new Blob([plainBundle], { type: 'text/plain' })
          })
        ]);
      } else if (!ctx.copyWritten && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(plainBundle);
      } else if (!ctx.copyWritten) {
        throw new Error('Clipboard is not available in this browser.');
      }
      ctx.copyWritten = true;
      if (activate) {
        await fetchJson(`${API_BASE}/${encodeURIComponent(cfg.surveyId)}/email/activate-copy`, {
          method: 'POST', headers: { 'Content-Type': 'application/json', 'X-AJAX-Request': 'true' },
          body: JSON.stringify({ draftId: preview.draftId })
        });
        hideModal('ptsSurveyEmailPreviewModal');
      }
      if (!activate) ctx.copyWritten = false;
      const message = activate ? 'Email copied and replacement link activated.' : 'Email content copied. Paste into Gmail or Outlook.';
      if (typeof cfg.showToast === 'function') await cfg.showToast(message, 'success');
      else await showSurveyMessage(message, 'success', 'Survey Email');
    } catch (error) {
      const message = activate && ctx.copyWritten
        ? `The copied email link was not activated. Try Copy again before sending it. ${error.message}`
        : error.message || 'Unable to copy email content.';
      await showSurveyMessage(message, 'danger', 'Survey Email');
    } finally {
      ctx.busy = false;
      if (copy) copy.disabled = false;
      syncPreviewModalSendControls({ canSend: activate && !ctx.copyWritten && cfg.emailStatus?.canSend !== false });
    }
  }
  async function sendEmail(sendNow) {
    const ctx = getPreviewModalEl()?._ptsSurveyEmailPreviewCtx || {}; const cfg = ctx.cfg || {}; const preview = ctx.preview || {};
    const errorEl = document.getElementById('ptsSurveyEmailPreviewError'); const scheduleInput = document.getElementById('ptsSurveyEmailScheduleAt'); showError(errorEl, '');
    const recipientEmails = readRecipientInputEmails().length
      ? readRecipientInputEmails()
      : (ctx.recipientEmails || []);
    if (!recipientEmails.length || recipientEmails.some((email) => !isValidRecipientEmail(email))) {
      await showSurveyMessage('Enter a valid recipient email address before sending.', 'warning', 'Survey Email');
      return;
    }
    if (!cfg.surveyId || !preview.draftId || preview.previewOnly || ctx.busy || ctx.copyWritten) return;
    ctx.recipientEmails = recipientEmails;
    saveStoredRecipientEmails(cfg.surveyId, recipientEmails);
    const body = { draftId: preview.draftId, sendNow: sendNow === true, recipientEmails };
    const selectedProfile = document.getElementById('ptsSurveySender')?.value;
    if (sendNow && selectedProfile) body.personalProfileId = selectedProfile;
    if (!sendNow) { if (!scheduleInput?.value) { await showSurveyMessage('Choose a date and time to schedule this email.', 'warning', 'Schedule Survey Email'); return; } body.sendAtLocal = scheduleInput.value; }
    const noteText = String(document.getElementById('ptsUpdateNotes')?.value || '').trim();
    if (noteText) body.notes = noteText;
    ctx.busy = true;
    const copy = document.getElementById('ptsSurveyEmailCopyForClient');
    if (copy) copy.disabled = true;
    syncPreviewModalSendControls({ canSend: false });
    try {
      await fetchJson(`${API_BASE}/${encodeURIComponent(cfg.surveyId)}/email/send`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-AJAX-Request': 'true' }, body: JSON.stringify(body) });
      hideModal('ptsSurveyEmailPreviewModal'); hideModal('postTrainingSurveyUpdateModal');
      if (typeof cfg.onEmailSuccess === 'function') cfg.onEmailSuccess(); else if (typeof cfg.showToast === 'function') await cfg.showToast(sendNow ? 'Survey email queued for sending.' : 'Survey email scheduled.', 'success');
    } catch (error) { await showSurveyMessage(error.message || 'Unable to send the survey email.', 'danger', 'Survey Email'); }
    finally {
      ctx.busy = false;
      if (copy) copy.disabled = false;
      syncPreviewModalSendControls(ctx.cfg?.emailStatus || { completed: preview.previewOnly === true });
    }
  }
  function syncChannelMode(cfg) {
    syncModalChrome(cfg);
    if (readSelectedChannel() === 'email') void loadEmailPanel(cfg);
  }
  function openSurveyUpdateModal(ctx) {
    const cfg = { ...ctx }; const surveyId = String(cfg.surveyId || '').trim(); if (!surveyId) return;
    const closed = String(cfg.surveyStatus || '').toLowerCase() === 'closed';
    const recordedEl = document.getElementById('ptsUpdateRecordedAt'); const notesEl = document.getElementById('ptsUpdateNotes'); const hintEl = document.getElementById('ptsUpdateRecordedAtHint');
    if (recordedEl) { recordedEl.value = toDatetimeLocalValue(new Date().toISOString()); recordedEl.readOnly = cfg.canEditTimestamp !== true; if (hintEl) hintEl.textContent = cfg.canEditTimestamp === true ? 'Administrators can adjust when this outreach was recorded.' : 'Timestamp is set automatically for assignees.'; }
    if (notesEl) notesEl.value = ''; const emailRadio = document.getElementById('ptsUpdateChannelEmail'); if (emailRadio) emailRadio.checked = true;
    document.getElementById('ptsUpdateClosedNotice')?.classList.toggle('d-none', !closed);
    const modalEl = getUpdateModalEl(); if (modalEl) modalEl._ptsSurveyUpdateCtx = cfg;
    renderSentEmailHistory();
    populateTemplateSelect([]);
    const previewButton = document.getElementById('ptsEmailPreviewButton');
    if (previewButton) previewButton.disabled = true;
    emphasizeOutcomeButton();
    syncChannelMode(cfg);
    if (closed) return;
    showModal('postTrainingSurveyUpdateModal', { backdrop: 'static', focus: true });
  }
  async function submitUpdate(outcome) {
    const cfg = getUpdateModalEl()?._ptsSurveyUpdateCtx || {}; const surveyId = String(cfg.surveyId || '').trim(); const channel = readSelectedChannel(); const notes = String(document.getElementById('ptsUpdateNotes')?.value || '').trim();
    const showToast = typeof cfg.showToast === 'function' ? cfg.showToast : (msg, variant) => showSurveyMessage(msg, variant); if (!surveyId) return;
    const email = channel === 'email';
    if (!notes && !email) { await showToast('Notes are required for a survey update.', 'warning'); return; }
    if (!notes && email) { await showToast('Add a note or use Preview Email to send from the platform.', 'warning'); return; }
    const saveBtn = document.getElementById('ptsUpdateSaveAction');
    const endOp = typeof cfg.beginOperation === 'function' ? cfg.beginOperation('Save update', 'Saving survey update…') : () => {};
    if (saveBtn) saveBtn.disabled = true;
    try {
      const data = await fetchJson(`${API_BASE}/${encodeURIComponent(surveyId)}/updates`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-AJAX-Request': 'true' }, body: JSON.stringify({ updateChannel: channel, notes, outcome: String(outcome || 'in_progress'), recordedAt: fromDatetimeLocalValue(document.getElementById('ptsUpdateRecordedAt')?.value), actionStateId: typeof cfg.getActionStateId === 'function' ? cfg.getActionStateId() : '' }) });
      hideModal('postTrainingSurveyUpdateModal'); if (typeof cfg.onSuccess === 'function') cfg.onSuccess(data.survey); else global.location.reload();
    } catch (error) { await showToast(error.message || 'Unable to save survey update.', 'danger'); }
    finally { endOp(); if (saveBtn) saveBtn.disabled = false; }
  }
  let surveyUpdateModalEventsBound = false;

  function installSurveyUpdateModal() {
    if (surveyUpdateModalEventsBound) return;
    surveyUpdateModalEventsBound = true;
    document.getElementById('ptsUpdateSaveAction')?.addEventListener('click', () => void submitUpdate('in_progress'));
    document.querySelectorAll('input[name="ptsUpdateChannel"]').forEach((input) => input.addEventListener('change', () => syncChannelMode(getUpdateModalEl()?._ptsSurveyUpdateCtx || {})));
    document.getElementById('btnPtsViewSurveyTimeline')?.addEventListener('click', () => openTimeline(getUpdateModalEl()?._ptsSurveyUpdateCtx || {}));
    document.getElementById('ptsEmailPreviewButton')?.addEventListener('click', () => void previewEmail());
    document.querySelectorAll('[data-pts-history-step]').forEach((button) => button.addEventListener('click', () => {
      const cfg = getUpdateModalEl()?._ptsSurveyUpdateCtx;
      if (!cfg?.emailStatus?.historyPagination) return;
      void loadEmailPanel(cfg, cfg.emailStatus.historyPagination.currentPage + Number(button.dataset.ptsHistoryStep));
    }));
    document.getElementById('ptsSurveyEmailSendNow')?.addEventListener('click', () => void sendEmail(true));
    document.getElementById('ptsSurveyEmailSchedule')?.addEventListener('click', () => void sendEmail(false));
    document.getElementById('ptsSurveyEmailCopyForClient')?.addEventListener('click', () => { void copyEmailPreviewForClient(); });
    document.getElementById('ptsSurveyEmailCopyLink')?.addEventListener('click', () => { void copyPreviewSurveyLink(); });
    document.querySelectorAll('[data-pts-email-device]').forEach((button) => button.addEventListener('click', () => devicePreview(button.getAttribute('data-pts-email-device'))));
  }
  function installWhenReady() {
    if (!document.getElementById('postTrainingSurveyUpdateModal')) return;
    installSurveyUpdateModal();
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', installWhenReady);
  } else {
    installWhenReady();
  }

  global.postTrainingSurveyUpdateModal = {
    install: installSurveyUpdateModal,
    open: openSurveyUpdateModal,
    syncOpenSurveyLink,
    emphasizeOutcomeButton,
    openTimeline
  };
})(typeof window !== 'undefined' ? window : globalThis);
