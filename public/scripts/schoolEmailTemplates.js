(function () {
  'use strict';

  const root = document.getElementById('schoolEmailTemplatesManager');
  if (!root) return;

  const canUpdate = root.dataset.canUpdate === '1';
  const api = '/school/settings/email-templates';
  const editorId = 'schoolEmailTemplateBodyHtmlEditor';
  const serviceSelect = document.getElementById('schoolEmailTemplateService');
  const subsectionSelect = document.getElementById('schoolEmailTemplateSubsection');
  const tableBody = document.getElementById('schoolEmailTemplateTableBody');
  const tableEmpty = document.getElementById('schoolEmailTemplateTableEmpty');
  const modalEl = document.getElementById('schoolEmailTemplateModal');
  const previewTokenModalEl = document.getElementById('schoolEmailTemplatePreviewTokenModal');
  const previewTokenFormEl = document.getElementById('schoolEmailTemplatePreviewTokenForm');
  const previewTokenFieldsEl = document.getElementById('schoolEmailTemplatePreviewTokenFields');
  const previewTokenErrorBox = document.getElementById('schoolEmailTemplatePreviewTokenError');
  const previewModalEl = document.getElementById('schoolEmailTemplatePreviewModal');
  const formEl = document.getElementById('schoolEmailTemplateForm');
  const modalTitle = document.getElementById('schoolEmailTemplateModalTitle');
  const modalScope = document.getElementById('schoolEmailTemplateModalScope');
  const saveBtn = document.getElementById('btnSaveSchoolEmailTemplate');
  const errorBox = document.getElementById('schoolEmailTemplateError');
  const successBox = document.getElementById('schoolEmailTemplateSuccess');

  let catalog = [];
  let rows = [];
  let modalMode = 'view';
  let modalInstance = null;
  let previewTokenModalInstance = null;
  let previewModalInstance = null;

  const qs = (id) => document.getElementById(id);
  const value = (id) => String(qs(id)?.value || '');
  const setValue = (id, nextValue) => {
    const node = qs(id);
    if (node) node.value = nextValue == null ? '' : nextValue;
  };
  const escapeHtml = (input) => String(input == null ? '' : input).replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[char]));

  function selectedScope() {
    return {
      serviceKey: String(serviceSelect?.value || '').trim(),
      subsectionKey: String(subsectionSelect?.value || '').trim()
    };
  }

  function currentService() {
    return catalog.find((item) => item.serviceKey === serviceSelect?.value) || null;
  }

  function currentSubsection() {
    return currentService()?.subsections?.find((item) => item.subsectionKey === subsectionSelect?.value) || null;
  }

  function showError(message) {
    if (errorBox) {
      errorBox.textContent = message || 'Unable to complete the request.';
      errorBox.classList.remove('d-none');
    }
    successBox?.classList.add('d-none');
  }

  function showSuccess(message) {
    if (successBox) {
      successBox.textContent = message || '';
      successBox.classList.remove('d-none');
    }
    errorBox?.classList.add('d-none');
  }

  function clearMessages() {
    errorBox?.classList.add('d-none');
    successBox?.classList.add('d-none');
  }

  async function request(url, options = {}) {
    const response = await fetch(url, {
      credentials: 'same-origin',
      ...options,
      headers: {
        'Content-Type': 'application/json',
        ...(options.headers || {})
      }
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || payload.status === 'error') {
      throw new Error(payload.message || 'Request failed.');
    }
    return payload;
  }

  function formatUpdatedAt(valueToFormat) {
    const date = new Date(valueToFormat || '');
    if (!Number.isFinite(date.getTime())) return 'n/a';
    return date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  }

  function renderPlaceholders() {
    const holder = qs('schoolEmailTemplatePlaceholders');
    if (!holder) return;
    const placeholders = currentSubsection()?.placeholders || [];
    holder.innerHTML = placeholders.map((placeholder) => {
      const token = `{{${placeholder.token}}}`;
      return `<button type="button" class="btn btn-sm btn-outline-secondary font-monospace" title="${escapeHtml(placeholder.description)}" data-template-placeholder="${escapeHtml(token)}">${escapeHtml(token)}</button>`;
    }).join('');
  }

  function renderTable() {
    if (!tableBody) return;
    tableBody.innerHTML = rows.map((row) => {
      const status = row.isActive === false
        ? '<span class="badge text-bg-secondary">Inactive</span>'
        : '<span class="badge text-bg-success">Active</span>';
      const actionItems = canUpdate
        ? `<li><button type="button" class="dropdown-item" data-template-action="edit" data-template-id="${escapeHtml(row.id)}"><i class="bi bi-pencil me-2"></i>Edit</button></li>
           <li><button type="button" class="dropdown-item text-danger" data-template-action="delete" data-template-id="${escapeHtml(row.id)}"><i class="bi bi-trash me-2"></i>Delete</button></li>`
        : '<li><button type="button" class="dropdown-item" data-template-action="view" data-template-id="' + escapeHtml(row.id) + '"><i class="bi bi-eye me-2"></i>View</button></li>';
      return `<tr data-template-row="${escapeHtml(row.id)}">
        <td><div class="fw-semibold">${escapeHtml(row.name || 'Untitled template')}</div><div class="small text-muted font-monospace">${escapeHtml(row.nameKey || '')}</div></td>
        <td class="text-muted">${escapeHtml(row.description || 'n/a')}</td>
        <td>${status}</td>
        <td class="small text-muted">${escapeHtml(formatUpdatedAt(row.updatedAt))}</td>
        <td class="text-end">
          <div class="dropdown">
            <button type="button" class="btn btn-sm btn-outline-secondary" data-bs-toggle="dropdown" aria-expanded="false" aria-label="Actions for ${escapeHtml(row.name || 'template')}">
              <i class="bi bi-three-dots-vertical" aria-hidden="true"></i>
            </button>
            <ul class="dropdown-menu dropdown-menu-end">${actionItems}</ul>
          </div>
        </td>
      </tr>`;
    }).join('');
    tableEmpty?.classList.toggle('d-none', rows.length > 0);
    document.getElementById('schoolEmailTemplateTableWrap')?.classList.toggle('d-none', rows.length === 0);
  }

  function renderScopeOptions() {
    if (!serviceSelect || !subsectionSelect) return;
    serviceSelect.innerHTML = catalog.map((service) => `<option value="${escapeHtml(service.serviceKey)}">${escapeHtml(service.label)}</option>`).join('');
    const query = new URLSearchParams(window.location.search);
    if (query.get('serviceKey') && catalog.some((service) => service.serviceKey === query.get('serviceKey'))) {
      serviceSelect.value = query.get('serviceKey');
    }
    renderSubsections(query.get('subsectionKey'));
  }

  function renderSubsections(preferredSubsectionKey = '') {
    const options = currentService()?.subsections || [];
    subsectionSelect.innerHTML = options.map((subsection) => `<option value="${escapeHtml(subsection.subsectionKey)}">${escapeHtml(subsection.label)}</option>`).join('');
    if (preferredSubsectionKey && options.some((item) => item.subsectionKey === preferredSubsectionKey)) {
      subsectionSelect.value = preferredSubsectionKey;
    }
    renderPlaceholders();
  }

  function formData() {
    if (window.HtmlTemplateEditor) window.HtmlTemplateEditor.sync(editorId, { quiet: true });
    return {
      ...selectedScope(),
      name: value('schoolEmailTemplateName'),
      description: value('schoolEmailTemplateDescription'),
      subjectTemplate: value('schoolEmailTemplateSubject'),
      bodyTextTemplate: value('schoolEmailTemplateBodyText'),
      bodyHtmlTemplate: value('schoolEmailTemplateBodyHtml'),
      isActive: Boolean(qs('schoolEmailTemplateActive')?.checked),
      actionStateId: value('schoolEmailTemplatesActionStateId')
    };
  }

  function clearForm() {
    setValue('schoolEmailTemplateId', '');
    setValue('schoolEmailTemplateName', '');
    setValue('schoolEmailTemplateDescription', '');
    setValue('schoolEmailTemplateSubject', '');
    setValue('schoolEmailTemplateBodyText', '');
    setValue('schoolEmailTemplateBodyHtml', '');
    if (qs('schoolEmailTemplateActive')) qs('schoolEmailTemplateActive').checked = true;
    if (window.HtmlTemplateEditor) window.HtmlTemplateEditor.setValue(editorId, '', { mode: 'design' });
  }

  function loadForm(row = null) {
    setValue('schoolEmailTemplateId', row?.id || '');
    setValue('schoolEmailTemplateName', row?.name || '');
    setValue('schoolEmailTemplateDescription', row?.description || '');
    setValue('schoolEmailTemplateSubject', row?.subjectTemplate || '');
    setValue('schoolEmailTemplateBodyText', row?.bodyTextTemplate || '');
    setValue('schoolEmailTemplateBodyHtml', row?.bodyHtmlTemplate || '');
    if (qs('schoolEmailTemplateActive')) qs('schoolEmailTemplateActive').checked = row?.isActive !== false;
    if (window.HtmlTemplateEditor) window.HtmlTemplateEditor.setValue(editorId, row?.bodyHtmlTemplate || '', { mode: 'design' });
  }

  function applyModalReadOnlyState() {
    const readOnly = !canUpdate || modalMode === 'view';
    formEl?.querySelectorAll('input, textarea, select').forEach((node) => {
      if (node.type === 'hidden') return;
      node.disabled = readOnly;
    });
    const editorScope = modalEl || root;
    editorScope.querySelectorAll('.js-html-template-editor-visual').forEach((node) => { node.contentEditable = readOnly ? 'false' : 'true'; });
    editorScope.querySelectorAll('.js-html-template-editor-code').forEach((node) => { node.readOnly = readOnly; });
    editorScope.querySelectorAll('.html-template-editor-toolbar button, .js-html-template-editor-token-input, [data-html-editor-action="insert-token"]').forEach((node) => {
      node.disabled = readOnly;
    });
    if (saveBtn) {
      saveBtn.hidden = readOnly;
      saveBtn.disabled = readOnly;
    }
  }

  function showElementModal(element) {
    if (!element) return null;
    if (window.bootstrap?.Modal) {
      const instance = window.bootstrap.Modal.getOrCreateInstance(element);
      instance.show();
      return instance;
    }
    element.classList.add('show');
    element.style.display = 'block';
    element.removeAttribute('aria-hidden');
    return null;
  }

  function hideElementModal(element, instance = null) {
    if (!element) return;
    if (instance) {
      instance.hide();
      return;
    }
    if (window.bootstrap?.Modal) {
      window.bootstrap.Modal.getOrCreateInstance(element).hide();
      return;
    }
    element.classList.remove('show');
    element.style.display = 'none';
    element.setAttribute('aria-hidden', 'true');
  }

  function showModal() {
    modalInstance = showElementModal(modalEl);
  }

  function hideModal() {
    hideElementModal(modalEl, modalInstance);
  }

  function normalizeTokenKey(valueToNormalize) {
    return String(valueToNormalize == null ? '' : valueToNormalize)
      .replace(/[^a-z0-9]/gi, '')
      .toUpperCase();
  }

  function findPlaceholder(token) {
    const normalized = normalizeTokenKey(token);
    return (currentSubsection()?.placeholders || []).find((placeholder) =>
      normalizeTokenKey(placeholder.token) === normalized
    ) || null;
  }

  function collectPreviewTokens(input) {
    const fields = [input.subjectTemplate, input.bodyTextTemplate, input.bodyHtmlTemplate];
    const definitions = [];
    const seen = new Set();
    const unknown = new Set();
    const tokenPattern = /\{\{\s*([A-Za-z0-9_-]+)\s*\}\}/g;
    fields.forEach((field) => {
      String(field || '').replace(tokenPattern, (_match, token) => {
        const definition = findPlaceholder(token);
        if (!definition) unknown.add(String(token));
        else if (!seen.has(definition.token)) {
          seen.add(definition.token);
          definitions.push(definition);
        }
        return _match;
      });
    });
    return { definitions, unknown: Array.from(unknown) };
  }

  function inputTypeForPlaceholder(placeholder) {
    if (placeholder?.valueType === 'url') return 'url';
    if (placeholder?.valueType === 'number') return 'number';
    if (placeholder?.valueType === 'date') return 'date';
    return 'text';
  }

  function renderPreviewTokenFields(definitions) {
    if (!previewTokenFieldsEl) return;
    previewTokenFieldsEl.innerHTML = definitions.map((placeholder) => {
      const token = `{{${placeholder.token}}}`;
      const inputId = `schoolEmailTemplatePreviewToken_${placeholder.token}`;
      return `<div class="mb-3">
        <label class="form-label" for="${escapeHtml(inputId)}">${escapeHtml(placeholder.label || placeholder.token)} <span class="font-monospace text-muted">${escapeHtml(token)}</span></label>
        <input class="form-control" id="${escapeHtml(inputId)}" data-preview-token="${escapeHtml(placeholder.token)}" data-preview-value-type="${escapeHtml(placeholder.valueType || 'text')}" type="${escapeHtml(inputTypeForPlaceholder(placeholder))}" value="${escapeHtml(placeholder.sampleInputValue || placeholder.sampleValue || '')}" required>
        <div class="form-text">${escapeHtml(placeholder.description || 'Enter a preview value.')}</div>
      </div>`;
    }).join('');
  }

  function openPreviewTokenModal(definitions) {
    renderPreviewTokenFields(definitions);
    if (previewTokenErrorBox) {
      previewTokenErrorBox.textContent = '';
      previewTokenErrorBox.classList.add('d-none');
    }
    previewTokenModalInstance = showElementModal(previewTokenModalEl);
  }

  function collectPreviewContext() {
    const previewContext = {};
    let missing = false;
    previewTokenFieldsEl?.querySelectorAll('[data-preview-token]').forEach((input) => {
      const token = String(input.dataset.previewToken || '').trim();
      let tokenValue = String(input.value || '').trim();
      input.classList.toggle('is-invalid', !tokenValue);
      if (!tokenValue) missing = true;
      if (tokenValue && input.dataset.previewValueType === 'date') {
        const date = new Date(`${tokenValue}T00:00:00Z`);
        if (!Number.isNaN(date.getTime())) {
          tokenValue = date.toLocaleDateString(undefined, {
            year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC'
          });
        }
      }
      if (token) previewContext[token] = tokenValue;
    });
    if (missing) {
      if (previewTokenErrorBox) {
        previewTokenErrorBox.textContent = 'Enter a value for every token before showing the preview.';
        previewTokenErrorBox.classList.remove('d-none');
      }
      return null;
    }
    return previewContext;
  }

  function setPreviewDevice(device) {
    const button = document.querySelector(`[data-email-preview-device="${device}"]`);
    const frame = qs('schoolEmailTemplatePreviewFrame');
    const width = Number(button?.dataset.previewWidth || 1200) || 1200;
    document.querySelectorAll('[data-email-preview-device]').forEach((item) => {
      item.classList.toggle('active', item.dataset.emailPreviewDevice === device);
      item.setAttribute('aria-pressed', item.dataset.emailPreviewDevice === device ? 'true' : 'false');
    });
    if (frame) {
      frame.style.width = `${width}px`;
      frame.style.maxWidth = '100%';
    }
  }

  function openTemplateModal(row = null, mode = 'view') {
    modalMode = mode;
    clearMessages();
    if (row) loadForm(row); else clearForm();
    // Keep the token/key list synchronized when opening either a new or existing template.
    renderPlaceholders();
    const service = currentService();
    const subsection = currentSubsection();
    if (modalTitle) modalTitle.textContent = mode === 'create'
      ? 'New school email template'
      : (mode === 'edit' ? 'Edit school email template' : 'View school email template');
    if (modalScope) modalScope.textContent = `${service?.label || selectedScope().serviceKey} / ${subsection?.label || selectedScope().subsectionKey}`;
    setPreviewDevice('desktop');
    applyModalReadOnlyState();
    showModal();
  }

  async function loadRows() {
    const scope = selectedScope();
    if (!scope.serviceKey || !scope.subsectionKey) {
      rows = [];
      renderTable();
      return;
    }
    const payload = await request(`${api}?serviceKey=${encodeURIComponent(scope.serviceKey)}&subsectionKey=${encodeURIComponent(scope.subsectionKey)}&includeInactive=1`);
    rows = Array.isArray(payload.templates) ? payload.templates : [];
    renderTable();
  }

  async function save(event) {
    event.preventDefault();
    if (!canUpdate || modalMode === 'view') return;
    clearMessages();
    if (!value('schoolEmailTemplateName').trim()) {
      showError('Enter a template name.');
      return;
    }
    try {
      const id = value('schoolEmailTemplateId');
      const payload = await request(id ? `${api}/${encodeURIComponent(id)}` : api, {
        method: 'POST',
        body: JSON.stringify(formData())
      });
      hideModal();
      await loadRows();
      showSuccess(payload.message || 'School email template saved.');
    } catch (error) {
      showError(error.message);
    }
  }

  async function preview(previewContext = {}) {
    clearMessages();
    const payload = await request(`${api}/preview`, {
      method: 'POST',
      body: JSON.stringify({ ...formData(), previewContext })
    });
    const previewData = payload.preview || {};
    qs('schoolEmailTemplatePreviewSubject').textContent = previewData.subject || '';
    qs('schoolEmailTemplatePreviewText').textContent = previewData.plainText || '';
    const preparedHtml = await preparePreviewHtml(previewData.html || '<p style="font-family:sans-serif;padding:2rem;color:#666">No HTML body was supplied.</p>');
    qs('schoolEmailTemplatePreviewFrame').srcdoc = preparedHtml;
    const service = currentService();
    const subsection = currentSubsection();
    qs('schoolEmailTemplatePreviewScope').textContent = `${service?.label || selectedScope().serviceKey} / ${subsection?.label || selectedScope().subsectionKey}`;
    setPreviewDevice('desktop');
    previewModalInstance = showElementModal(previewModalEl);
  }

  function previewImageMimeType(source = '', fallback = '') {
    const extension = String(source || '').split(/[?#]/)[0].toLowerCase().split('.').pop();
    const known = {
      avif: 'image/avif',
      bmp: 'image/bmp',
      gif: 'image/gif',
      ico: 'image/x-icon',
      jpeg: 'image/jpeg',
      jpg: 'image/jpeg',
      png: 'image/png',
      svg: 'image/svg+xml',
      webp: 'image/webp'
    }[extension];
    return known || (String(fallback || '').toLowerCase().startsWith('image/') ? fallback : 'image/png');
  }

  function blobToDataUrl(blob, mimeType) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const value = String(reader.result || '');
        resolve(value.replace(/^data:[^;]+/i, `data:${mimeType}`));
      };
      reader.onerror = () => reject(reader.error || new Error('Unable to read preview image.'));
      reader.readAsDataURL(blob);
    });
  }

  async function preparePreviewHtml(html = '') {
    const origin = String(window.location.origin || '').trim().replace(/\/$/, '');
    let output = String(html || '');
    if (!output || !origin) return output;
    // The server normally performs this rewrite. Keep the browser-side fallback so
    // previews remain valid behind reverse proxies and when older saved templates
    // still contain root-relative or host-relative upload URLs.
    const previewAssetUrl = (assetPath) => {
      if (/[?&]preview=1(?:&|$)/i.test(assetPath)) return `${origin}${assetPath}`;
      const separator = assetPath.includes('?') ? '&' : '?';
      return `${origin}${assetPath}${separator}preview=1`;
    };
    output = output.replace(/\bsrc=(['"])(\/uploads\/[^'"]+)\1/gi, (_, quote, assetPath) => `src=${quote}${previewAssetUrl(assetPath)}${quote}`);
    output = output.replace(/\bsrc=(['"])(\/[^'"]+)\1/gi, (_, quote, assetPath) => `src=${quote}${origin}${assetPath}${quote}`);
    output = output.replace(/\bsrc=(['"])https?:\/\/[^'"]+(\/uploads\/[^'"]+)\1/gi, (_, quote, assetPath) => `src=${quote}${previewAssetUrl(assetPath)}${quote}`);
    output = output.replace(/\bsrc=(['"])(?:\.\/)?(uploads\/[^'"]+)\1/gi, (_, quote, assetPath) => `src=${quote}${origin}/${assetPath}?preview=1${quote}`);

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
        // Keep the original URL if a preview asset cannot be fetched.
      }
    }
    return output;
  }

  async function beginPreview() {
    try {
      const input = formData();
      const { definitions, unknown } = collectPreviewTokens(input);
      if (unknown.length) {
        showError(`Unknown email template placeholder(s): ${unknown.join(', ')}.`);
        return;
      }
      if (definitions.length) {
        openPreviewTokenModal(definitions);
        return;
      }
      await preview({});
    } catch (error) {
      showError(error.message);
    }
  }

  async function removeTemplate(row) {
    if (!canUpdate || !row?.id) return;
    if (!window.confirm(`Delete "${row.name || 'this template'}"?`)) return;
    try {
      await request(`${api}/${encodeURIComponent(row.id)}`, {
        method: 'DELETE',
        body: JSON.stringify({ actionStateId: value('schoolEmailTemplatesActionStateId') })
      });
      await loadRows();
      showSuccess('School email template deleted.');
    } catch (error) {
      showError(error.message);
    }
  }

  function insertPlaceholder(token) {
    const active = document.activeElement;
    if (active && (active.id === 'schoolEmailTemplateSubject' || active.id === 'schoolEmailTemplateBodyText')) {
      const start = active.selectionStart ?? active.value.length;
      const end = active.selectionEnd ?? start;
      active.setRangeText(token, start, end, 'end');
      active.dispatchEvent(new Event('input', { bubbles: true }));
      return;
    }
    window.HtmlTemplateEditor?.insertText(editorId, token);
  }

  function registerSchoolImagePicker() {
    window.HtmlTemplateEditorHooks = window.HtmlTemplateEditorHooks || {};
    const previous = window.HtmlTemplateEditorHooks.onInsertImage;
    window.HtmlTemplateEditorHooks.onInsertImage = (payload = {}) => {
      if (payload.editorId !== editorId) {
        return typeof previous === 'function' ? previous(payload) : false;
      }
      const picker = window.SchoolSettingsMediaPicker;
      if (!picker || typeof picker.openSchoolSettingsMediaPicker !== 'function') {
        showError('The school image picker is not available on this page.');
        return true;
      }
      picker.openSchoolSettingsMediaPicker({
        onSelected: async (media) => {
          const url = String(media?.url || '').trim();
          if (!url) throw new Error('The selected image does not have a usable URL.');
          window.HtmlTemplateEditor?.insertImage(editorId, url, media.fileName || media.originalName || '');
        }
      }).catch((error) => showError(error.message || 'Unable to open the school image picker.'));
      return true;
    };
  }

  serviceSelect?.addEventListener('change', async () => {
    renderSubsections();
    clearMessages();
    try { await loadRows(); } catch (error) { showError(error.message); }
  });

  subsectionSelect?.addEventListener('change', async () => {
    renderPlaceholders();
    clearMessages();
    try { await loadRows(); } catch (error) { showError(error.message); }
  });

  tableBody?.addEventListener('click', (event) => {
    const action = event.target.closest('[data-template-action]');
    if (!action) return;
    event.preventDefault();
    const row = rows.find((item) => item.id === action.dataset.templateId);
    if (!row) return;
    if (action.dataset.templateAction === 'delete') {
      removeTemplate(row);
      return;
    }
    openTemplateModal(row, action.dataset.templateAction === 'edit' && canUpdate ? 'edit' : 'view');
  });

  qs('schoolEmailTemplatePlaceholders')?.addEventListener('click', (event) => {
    const button = event.target.closest('[data-template-placeholder]');
    if (button) insertPlaceholder(button.dataset.templatePlaceholder);
  });
  formEl?.addEventListener('submit', save);
  qs('btnPreviewSchoolEmailTemplate')?.addEventListener('click', beginPreview);
  qs('btnNewSchoolEmailTemplate')?.addEventListener('click', () => openTemplateModal(null, 'create'));

  previewTokenFormEl?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const previewContext = collectPreviewContext();
    if (!previewContext) return;
    try {
      hideElementModal(previewTokenModalEl, previewTokenModalInstance);
      await preview(previewContext);
    } catch (error) {
      showError(error.message);
    }
  });

  document.querySelectorAll('[data-email-preview-device]').forEach((button) => button.addEventListener('click', () => {
    setPreviewDevice(button.dataset.emailPreviewDevice || 'desktop');
  }));

  registerSchoolImagePicker();

  (async function init() {
    try {
      const payload = await request(`${api}/catalog`);
      catalog = Array.isArray(payload.catalog) ? payload.catalog : [];
      renderScopeOptions();
      await loadRows();
    } catch (error) {
      showError(error.message);
    }
  }());
}());
