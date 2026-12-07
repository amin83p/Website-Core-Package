'use strict';

(function (global) {
  const API_BASE = '/school/post-training-surveys/api/email-templates';

  const state = {
    templates: [],
    selectedId: '',
    isNew: false,
    previewBound: false
  };

  function $(id) {
    return document.getElementById(id);
  }

  function showError(message) {
    const el = $('ptsEtplError');
    if (el) {
      el.classList.add('d-none');
      el.textContent = '';
    }
    const value = String(message || '').trim();
    if (!value) return null;
    if (typeof global.showMessageModal === 'function' && document.getElementById('messageModal')) {
      void global.showMessageModal({
        title: 'School Email Templates',
        icon: 'error',
        message: value,
        buttons: [{ text: 'OK', class: 'btn-danger' }]
      });
      return null;
    }
    if (global.SchoolMessageUi && typeof global.SchoolMessageUi.showAlert === 'function') {
      void global.SchoolMessageUi.showAlert('School Email Templates', 'error', value, { html: false });
      return null;
    }
    console.error(value);
    return null;
  }

  function mountModal(el) {
    if (!el || !global.SchoolModalStack || typeof global.SchoolModalStack.mountModalToBody !== 'function') return;
    global.SchoolModalStack.mountModalToBody(el);
  }

  function raiseModal(el) {
    if (!el || !global.SchoolModalStack || typeof global.SchoolModalStack.raiseAboveOpenModals !== 'function') return;
    global.SchoolModalStack.raiseAboveOpenModals(el);
  }

  function clearModalRaise(el) {
    if (!el || !global.SchoolModalStack || typeof global.SchoolModalStack.clearRaise !== 'function') return;
    global.SchoolModalStack.clearRaise(el);
  }

  function syncModalChrome() {
    const openModals = document.querySelectorAll('.modal.show');
    const backdrops = document.querySelectorAll('.modal-backdrop');
    if (!openModals.length) {
      backdrops.forEach((bd) => bd.remove());
      document.body.classList.remove('modal-open');
      document.body.style.removeProperty('padding-right');
      document.body.style.removeProperty('overflow');
    } else if (backdrops.length > openModals.length) {
      for (let i = backdrops.length - 1; i >= openModals.length; i -= 1) {
        backdrops[i]?.remove();
      }
    }
  }

  function setModalBusy(isBusy, note) {
    const modal = $('postTrainingSurveyEmailTemplatesModal');
    const layout = modal?.querySelector('.pts-etpl-layout');
    const saveBtn = $('ptsEtplSaveBtn');
    const deleteBtn = $('ptsEtplDeleteBtn');
    const newBtn = $('ptsEtplNewBtn');
    if (layout) layout.classList.toggle('opacity-50', !!isBusy);
    if (layout) layout.classList.toggle('pe-none', !!isBusy);
    if (saveBtn && isBusy) saveBtn.disabled = true;
    if (deleteBtn && isBusy && !deleteBtn.classList.contains('d-none')) deleteBtn.disabled = true;
    if (deleteBtn && !isBusy && !deleteBtn.classList.contains('d-none')) deleteBtn.disabled = false;
    if (newBtn) newBtn.disabled = !!isBusy;
    if (isBusy && note) {
      const body = $('ptsEtplListBody');
      if (body && !body.querySelector('.pts-etpl-list-item')) {
        body.innerHTML = `<div class="text-muted small px-2 py-2">${String(note).replace(/</g, '&lt;')}</div>`;
      }
    }
  }

  function showEtplModal(el) {
    if (!el || !global.bootstrap?.Modal) return null;
    mountModal(el);
    const instance = global.bootstrap.Modal.getOrCreateInstance(el);
    el.addEventListener('shown.bs.modal', () => raiseModal(el), { once: true });
    instance.show();
    return instance;
  }

  async function fetchJson(url, options) {
    const res = await fetch(url, {
      credentials: 'same-origin',
      headers: { Accept: 'application/json', ...(options && options.headers ? options.headers : {}) },
      ...options
    });
    let data = {};
    try {
      data = await res.json();
    } catch (_) {
      data = {};
    }
    if (!res.ok || data.status === 'error') {
      throw new Error(data.message || `Request failed (${res.status})`);
    }
    return data;
  }

  function collectEditorPayload() {
    return {
      name: String($('ptsEtplName')?.value || '').trim(),
      subjectTemplate: String($('ptsEtplSubject')?.value || '').trim(),
      bodyTextTemplate: String($('ptsEtplBodyText')?.value || ''),
      bodyHtmlTemplate: String($('ptsEtplBodyHtml')?.value || '')
    };
  }

  function setEditorEnabled(enabled) {
    const form = $('ptsEtplEditorForm');
    const empty = $('ptsEtplEditorEmpty');
    const saveBtn = $('ptsEtplSaveBtn');
    const deleteBtn = $('ptsEtplDeleteBtn');
    if (form) form.classList.toggle('d-none', !enabled);
    if (form) form.classList.toggle('d-flex', enabled);
    if (empty) empty.classList.toggle('d-none', enabled);
    if (saveBtn) saveBtn.disabled = !enabled;
    if (deleteBtn) {
      deleteBtn.classList.toggle('d-none', !enabled || state.isNew);
    }
  }

  function resetEditor() {
    state.selectedId = '';
    state.isNew = false;
    if ($('ptsEtplTemplateId')) $('ptsEtplTemplateId').value = '';
    if ($('ptsEtplName')) $('ptsEtplName').value = '';
    if ($('ptsEtplSubject')) $('ptsEtplSubject').value = '';
    if ($('ptsEtplBodyText')) $('ptsEtplBodyText').value = '';
    if ($('ptsEtplBodyHtml')) $('ptsEtplBodyHtml').value = '';
    if ($('ptsEtplPreviewFrame')) $('ptsEtplPreviewFrame').srcdoc = '';
    setEditorEnabled(false);
    renderList();
  }

  function renderList() {
    const body = $('ptsEtplListBody');
    if (!body) return;
    const filter = String($('ptsEtplListFilter')?.value || '').trim().toLowerCase();
  let rows = state.templates.slice();
  if (filter) {
      rows = rows.filter((row) => String(row.name || '').toLowerCase().includes(filter));
    }
    if (!rows.length) {
      body.innerHTML = '<div class="text-muted small px-2 py-2">No templates yet.</div>';
      return;
    }
    body.innerHTML = rows.map((row) => {
      const active = String(row.id) === String(state.selectedId) ? ' active' : '';
      const safeName = String(row.name || row.id || '').replace(/</g, '&lt;');
      return `<button type="button" class="pts-etpl-list-item${active}" data-template-id="${String(row.id || '').replace(/"/g, '&quot;')}"><div class="fw-semibold">${safeName}</div></button>`;
    }).join('');
    body.querySelectorAll('.pts-etpl-list-item').forEach((btn) => {
      btn.addEventListener('click', () => {
        void selectTemplate(btn.getAttribute('data-template-id'));
      });
    });
  }

  async function loadTemplateList() {
    showError('');
    const data = await fetchJson(API_BASE);
    state.templates = Array.isArray(data.templates) ? data.templates : [];
    renderList();
  }

  async function selectTemplate(templateId) {
    const id = String(templateId || '').trim();
    if (!id) return;
    showError('');
    setModalBusy(true, 'Loading template…');
    try {
      const data = await fetchJson(API_BASE + '/' + encodeURIComponent(id));
      const tpl = data.template || {};
      state.selectedId = id;
      state.isNew = false;
      if ($('ptsEtplTemplateId')) $('ptsEtplTemplateId').value = id;
      if ($('ptsEtplName')) $('ptsEtplName').value = tpl.name || '';
      if ($('ptsEtplSubject')) $('ptsEtplSubject').value = tpl.subjectTemplate || '';
      if ($('ptsEtplBodyText')) $('ptsEtplBodyText').value = tpl.bodyTextTemplate || '';
      if ($('ptsEtplBodyHtml')) $('ptsEtplBodyHtml').value = tpl.bodyHtmlTemplate || '';
      setEditorEnabled(true);
      renderList();
    } catch (err) {
      showError(err.message || 'Unable to load template.');
    } finally {
      setModalBusy(false);
      setEditorEnabled(true);
    }
  }

  function startNewTemplate() {
    showError('');
    state.selectedId = '';
    state.isNew = true;
    if ($('ptsEtplTemplateId')) $('ptsEtplTemplateId').value = '';
    if ($('ptsEtplName')) $('ptsEtplName').value = '';
    if ($('ptsEtplSubject')) $('ptsEtplSubject').value = 'Post training survey for {{STUDENT_NAME}}';
    if ($('ptsEtplBodyText')) {
      $('ptsEtplBodyText').value = 'Hi {{STUDENT_FIRST_NAME}},\n\nPlease complete your post training survey using this link (expires in {{LINK_EXPIRES_DAYS}} days):\n\n{{SURVEY_LINK}}\n\nThank you,\n{{ORG_NAME}}';
    }
    if ($('ptsEtplBodyHtml')) {
      $('ptsEtplBodyHtml').value = '<p>Hi {{STUDENT_FIRST_NAME}},</p><p>Please complete your <a href="{{SURVEY_LINK}}">post training survey</a> (link expires {{LINK_EXPIRES_DATE}}).</p><p>Thank you,<br>{{ORG_NAME}}</p>';
    }
    if ($('ptsEtplPreviewFrame')) $('ptsEtplPreviewFrame').srcdoc = '';
    setEditorEnabled(true);
    renderList();
    $('ptsEtplName')?.focus();
  }

  async function refreshPreview() {
    const frame = $('ptsEtplPreviewFrame');
    if (!frame) return;
    const payload = collectEditorPayload();
    setModalBusy(true, 'Building preview…');
    try {
      const data = await fetchJson(API_BASE + '/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const html = data.preview?.htmlBody || '';
      const previewDevices = global.NotificationCenterEmailPreviewDevices;
      const srcdoc = previewDevices && typeof previewDevices.prepareEmailPreviewSrcdoc === 'function'
        ? previewDevices.prepareEmailPreviewSrcdoc(html)
        : html;
      frame.srcdoc = srcdoc || '<p class="p-3 text-muted">No HTML preview available. Add HTML body content.</p>';
    } catch (err) {
      frame.srcdoc = '';
      showError(err.message || 'Preview failed');
    } finally {
      setModalBusy(false);
      setEditorEnabled(!!state.selectedId || state.isNew);
    }
  }

  function bindPreviewDevices() {
    if (state.previewBound) return;
    const shell = $('ptsEtplPreviewShell');
    const previewDevices = global.NotificationCenterEmailPreviewDevices;
    if (!shell || !previewDevices || typeof previewDevices.bindDevicePreview !== 'function') return;
    previewDevices.bindDevicePreview({
      shellEl: shell,
      buttons: {
        mobile: document.querySelector('.pts-etpl-preview-mobile'),
        tablet: document.querySelector('.pts-etpl-preview-tablet'),
        desktop: document.querySelector('.pts-etpl-preview-desktop')
      }
    });
    state.previewBound = true;
  }

  async function saveTemplate() {
    const payload = collectEditorPayload();
    if (!payload.name) {
      showError('Template name is required.');
      return;
    }
    showError('');
    setModalBusy(true, state.isNew ? 'Creating template…' : 'Saving template…');
    try {
      let data;
      if (state.isNew) {
        data = await fetchJson(API_BASE, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        state.isNew = false;
        state.selectedId = data.template?.id || '';
      } else {
        const id = String(state.selectedId || $('ptsEtplTemplateId')?.value || '').trim();
        data = await fetchJson(API_BASE + '/' + encodeURIComponent(id), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
      }
      if (data.template) {
        state.selectedId = data.template.id;
        if ($('ptsEtplTemplateId')) $('ptsEtplTemplateId').value = data.template.id;
      }
      await loadTemplateList();
      if (state.selectedId) await selectTemplate(state.selectedId);
      if (typeof global.showToast === 'function') {
        void global.showToast('Template saved.', 'success');
      }
    } catch (err) {
      showError(err.message || 'Unable to save template.');
    } finally {
      setModalBusy(false);
      setEditorEnabled(!!state.selectedId || state.isNew);
    }
  }

  async function deleteTemplate() {
    const id = String(state.selectedId || '').trim();
    if (!id || state.isNew) return;
    let confirmed = true;
    if (typeof global.showMessageModal === 'function') {
      const answer = await global.showMessageModal({
        title: 'Delete template?',
        icon: 'warning',
        message: 'Delete this email template? This cannot be undone.',
        buttons: [
          { text: 'Cancel', class: 'btn-secondary' },
          { text: 'Delete', class: 'btn-danger' }
        ]
      });
      confirmed = answer === 'Delete';
    } else {
      confirmed = global.confirm('Delete this email template?');
    }
    if (!confirmed) return;
    setModalBusy(true, 'Deleting template…');
    try {
      await fetchJson(API_BASE + '/' + encodeURIComponent(id), { method: 'DELETE' });
      resetEditor();
      await loadTemplateList();
      if (typeof global.showToast === 'function') {
        void global.showToast('Template deleted.', 'success');
      }
    } catch (err) {
      showError(err.message || 'Unable to delete template.');
    } finally {
      setModalBusy(false);
    }
  }

  async function openModal() {
    const el = $('postTrainingSurveyEmailTemplatesModal');
    if (!el) return;
    showError('');
    resetEditor();
    bindPreviewDevices();
    showEtplModal(el);
    setModalBusy(true, 'Loading templates…');
    try {
      await loadTemplateList();
    } catch (err) {
      showError(err.message || 'Unable to load templates.');
    } finally {
      setModalBusy(false);
    }
  }

  function bindEvents() {
    const modalEl = $('postTrainingSurveyEmailTemplatesModal');
    modalEl?.addEventListener('hidden.bs.modal', () => {
      clearModalRaise(modalEl);
      syncModalChrome();
      setModalBusy(false);
    });
    const openBtn = $('btnPtsEmailTemplates');
    openBtn?.addEventListener('click', () => { void openModal(); });
    $('ptsEtplNewBtn')?.addEventListener('click', () => startNewTemplate());
    $('ptsEtplListFilter')?.addEventListener('input', () => renderList());
    $('ptsEtplSaveBtn')?.addEventListener('click', () => { void saveTemplate(); });
    $('ptsEtplDeleteBtn')?.addEventListener('click', () => { void deleteTemplate(); });
    $('ptsEtplRefreshPreview')?.addEventListener('click', () => { void refreshPreview(); });
    $('ptsEtplPreviewTab')?.addEventListener('shown.bs.tab', () => { void refreshPreview(); });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bindEvents);
  } else {
    bindEvents();
  }

  global.postTrainingSurveyEmailTemplatesModal = {
    open: openModal
  };
})(window);
