(function (global) {
  'use strict';

  const API_BASE = '/school/reports/semi-monthly/api/review-instance-book';

  let ctx = null;
  let modalInstance = null;
  let book = null;
  let pageIndex = 0;
  let pageDetail = null;
  let previousByOffset = new Map();
  let loadedPreviousMax = 0;
  let dirty = false;
  let opening = false;
  let assignmentQueue = [];
  let assignmentQueueIndex = 0;
  let activeBookContext = null;

  function qs(id) {
    return document.getElementById(id);
  }

  function escape(value) {
    return typeof ctx?.escapeHtml === 'function' ? ctx.escapeHtml(value) : String(value ?? '');
  }

  function showMessage(options) {
    if (typeof ctx?.showReportMessage === 'function') {
      ctx.showReportMessage({ title: 'Review instances', ...(options || {}) });
    }
  }

  function actionStateId() {
    return String(ctx?.actionStateId || '').trim();
  }

  function getModal() {
    const el = qs('reviewInstanceBookModal');
    if (!el || !global.bootstrap?.Modal) return null;
    if (!modalInstance) {
      modalInstance = global.bootstrap.Modal.getOrCreateInstance(el);
      el.addEventListener('show.bs.modal', () => {
        document.body.classList.add('review-instance-book-open');
        const backdrops = document.querySelectorAll('.modal-backdrop');
        const last = backdrops[backdrops.length - 1];
        if (last) last.classList.add('review-instance-book-backdrop');
      });
      el.addEventListener('hidden.bs.modal', () => {
        document.body.classList.remove('review-instance-book-open');
        resetState();
      });
    }
    return modalInstance;
  }

  function resetPageState() {
    book = null;
    pageIndex = 0;
    pageDetail = null;
    previousByOffset = new Map();
    loadedPreviousMax = 0;
    dirty = false;
    opening = false;
  }

  function resetState() {
    resetPageState();
    assignmentQueue = [];
    assignmentQueueIndex = 0;
    activeBookContext = null;
  }

  function setLoading(active) {
    qs('ribLoading')?.classList.toggle('d-none', !active);
    qs('ribContent')?.classList.toggle('d-none', active);
  }

  function currentPageMeta() {
    const pages = Array.isArray(book?.pages) ? book.pages : [];
    return pages[pageIndex] || null;
  }

  async function fetchJson(url) {
    const res = await fetch(url, {
      credentials: 'same-origin',
      headers: {
        Accept: 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
        'x-ajax-request': 'true'
      }
    });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok || payload.status === 'error') {
      throw new Error(payload.message || 'Request failed.');
    }
    return payload;
  }

  function numeric(value) {
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }

  function formatFieldValue(value) {
    if (value === null || value === undefined || value === '') return '—';
    if (typeof value === 'object') return JSON.stringify(value);
    return String(value);
  }

  function normalizeFieldLabel(value = '') {
    return String(value || '').trim().toLowerCase();
  }

  function isPriorNarrativeField(field = {}) {
    const type = String(field.type || 'text').toLowerCase();
    const label = normalizeFieldLabel(field.label);
    if (type === 'textarea' || field.fullPageWidth) return true;
    if (label.startsWith('future goal:')) return true;
    const raw = formatFieldValue(field.value);
    if (raw !== '—' && raw.length > 72) return true;
    return false;
  }

  function valuesDiffer(current, prior) {
    return String(current ?? '').trim() !== String(prior ?? '').trim();
  }

  function statusPillClass(status = '') {
    const token = String(status || '').trim().toLowerCase();
    if (token === 'submitted') return 'rib-status-pill--submitted';
    if (token === 'locked') return 'rib-status-pill--locked';
    if (token === 'pending') return 'rib-status-pill--pending';
    return 'rib-status-pill--draft';
  }

  function buildPriorCardFieldsHtml(readOnlyFields = []) {
    const fields = (Array.isArray(readOnlyFields) ? readOnlyFields : []).filter((field) => {
      const display = formatFieldValue(field.value);
      const current = pageDetail?.answers?.[field.id];
      return display !== '—' || (current !== undefined && current !== null && String(current).trim() !== '');
    });
    const compact = [];
    const narrative = [];
    fields.forEach((field) => {
      if (isPriorNarrativeField(field)) narrative.push(field);
      else compact.push(field);
    });

    const parts = [];
    if (compact.length) {
      const rows = compact.map((field) => {
        const currentVal = pageDetail?.answers?.[field.id];
        const delta = deltaHtml(currentVal, field.value);
        return [
          '<tr>',
          `<th scope="row">${escape(field.label || field.id)}</th>`,
          `<td class="rib-prior-value">${escape(formatFieldValue(field.value))}</td>`,
          `<td class="rib-prior-delta">${delta || ''}</td>`,
          '</tr>'
        ].join('');
      }).join('');
      parts.push(
        '<div class="rib-prior-section-title">Scores &amp; metrics</div>',
        '<table class="rib-prior-table"><tbody>',
        rows,
        '</tbody></table>'
      );
    }
    if (narrative.length) {
      const blocks = narrative.map((field) => {
        const currentVal = pageDetail?.answers?.[field.id];
        const changed = valuesDiffer(currentVal, field.value);
        const meta = changed
          ? '<span class="rib-prior-changed">Changed vs current</span>'
          : '<span class="rib-prior-unchanged">Matches current</span>';
        const numericDelta = deltaHtml(currentVal, field.value);
        const deltaLine = numericDelta
          ? `<span class="ms-2">${numericDelta}</span>`
          : '';
        return [
          '<div class="rib-prior-narrative">',
          `<div class="rib-prior-narrative-label">${escape(field.label || field.id)}</div>`,
          `<div class="rib-prior-narrative-value">${escape(formatFieldValue(field.value))}</div>`,
          `<div class="rib-prior-narrative-meta">${meta}${deltaLine}</div>`,
          '</div>'
        ].join('');
      }).join('');
      parts.push(
        '<div class="rib-prior-section-title">Comments &amp; goals</div>',
        `<div class="rib-prior-narrative-list">${blocks}</div>`
      );
    }
    return parts.join('') || '<div class="small text-muted">No field values recorded.</div>';
  }

  function deltaHtml(current, prior) {
    const c = numeric(current);
    const p = numeric(prior);
    if (c === null || p === null) return '';
    const diff = Math.round((c - p) * 100) / 100;
    if (diff === 0) return '<span class="rib-delta-flat">±0</span>';
    if (diff > 0) return `<span class="rib-delta-up">+${escape(diff)}</span>`;
    return `<span class="rib-delta-down">${escape(diff)}</span>`;
  }

  function fieldInputHtml(field, prefix) {
    const id = `${prefix}_${escape(field.id)}`;
    const label = escape(field.label || field.id);
    const disabled = field.readOnly || field.calculated || pageDetail?.canEdit === false;
    const value = field.value !== undefined && field.value !== null ? field.value : '';
    const help = field.helpText ? `<div class="form-text">${escape(field.helpText)}</div>` : '';
    const type = String(field.type || 'text').toLowerCase();
    let control = '';
    if (type === 'textarea' || field.fullPageWidth) {
      control = `<textarea class="form-control form-control-sm js-rib-input" data-field-id="${escape(field.id)}" data-shared="${field.sharedAcrossStudents ? '1' : '0'}" rows="3" ${disabled ? 'disabled' : ''}>${escape(value)}</textarea>`;
    } else if (type === 'select' && Array.isArray(field.options) && field.options.length) {
      const opts = field.options.map((opt) => {
        const v = String(opt.value ?? '');
        const selected = String(value) === v ? ' selected' : '';
        return `<option value="${escape(v)}"${selected}>${escape(opt.label || v)}</option>`;
      }).join('');
      control = `<select class="form-select form-select-sm js-rib-input" data-field-id="${escape(field.id)}" data-shared="${field.sharedAcrossStudents ? '1' : '0'}" ${disabled ? 'disabled' : ''}>${opts}</select>`;
    } else if (type === 'number') {
      control = `<input type="number" step="any" class="form-control form-control-sm js-rib-input" data-field-id="${escape(field.id)}" data-shared="${field.sharedAcrossStudents ? '1' : '0'}" value="${escape(value)}" ${disabled ? 'disabled' : ''}>`;
    } else if (type === 'date') {
      control = `<input type="date" class="form-control form-control-sm js-rib-input" data-field-id="${escape(field.id)}" data-shared="${field.sharedAcrossStudents ? '1' : '0'}" value="${escape(value)}" ${disabled ? 'disabled' : ''}>`;
    } else {
      control = `<input type="text" class="form-control form-control-sm js-rib-input" data-field-id="${escape(field.id)}" data-shared="${field.sharedAcrossStudents ? '1' : '0'}" value="${escape(value)}" ${disabled ? 'disabled' : ''}>`;
    }
    const calcNote = field.calculated ? '<span class="badge bg-light text-dark border ms-1">Calculated</span>' : '';
    const fullClass = (type === 'textarea' || field.fullPageWidth) ? ' rib-field--full' : '';
    return `<div class="rib-field${fullClass}" data-field-id="${escape(field.id)}"><label for="${id}">${label}${calcNote}</label>${control}${help}</div>`;
  }

  function renderFields(host, fields, prefix) {
    if (!host) return;
    const list = Array.isArray(fields) ? fields : [];
    host.innerHTML = list.map((field) => fieldInputHtml(field, prefix)).join('');
  }

  function renderStatusBanner() {
    const el = qs('ribStatusBanner');
    if (!el) return;
    if (!pageDetail) {
      el.classList.add('d-none');
      return;
    }
    const parts = [];
    if (pageDetail.isPending) {
      parts.push('Not started — saving will create a draft report for this student.');
    }
    if (pageDetail.locked) {
      parts.push('This report is locked and cannot be edited here.');
    } else if (pageDetail.status === 'submitted' && pageDetail.canEdit === false) {
      parts.push('Submitted — only administrators can edit without reopening.');
    }
    if (book?.sharedFieldsEditable === false && book?.sharedFieldsLockReason) {
      parts.push(book.sharedFieldsLockReason);
    }
    if (!parts.length) {
      el.classList.add('d-none');
      el.textContent = '';
      return;
    }
    el.className = 'rib-status-banner alert alert-warning py-2 mb-2';
    el.textContent = parts.join(' ');
    el.classList.remove('d-none');
  }

  function wireDirtyTracking() {
    const root = qs('ribContent');
    if (!root || root.dataset.ribDirtyWired === '1') return;
    root.dataset.ribDirtyWired = '1';
    root.addEventListener('input', (event) => {
      if (event.target.closest('.js-rib-input')) dirty = true;
    });
    root.addEventListener('change', (event) => {
      if (event.target.closest('.js-rib-input')) dirty = true;
    });
  }

  function collectAnswersFromDom() {
    const answers = {};
    const sharedAnswers = {};
    qs('ribContent')?.querySelectorAll('.js-rib-input').forEach((input) => {
      const fieldId = String(input.getAttribute('data-field-id') || '').trim();
      if (!fieldId || input.disabled) return;
      const isShared = input.getAttribute('data-shared') === '1';
      let value = input.value;
      if (input.type === 'number' && value !== '') {
        const n = Number(value);
        value = Number.isFinite(n) ? n : value;
      }
      if (isShared) sharedAnswers[fieldId] = value;
      else answers[fieldId] = value;
    });
    return { answers, sharedAnswers };
  }

  function renderPreviousPane() {
    const host = qs('ribPreviousPane');
    if (!host) return;
    const desired = Math.max(1, Number(qs('ribPreviousCount')?.value || 1) || 1);
    const cards = [];
    for (let offset = 1; offset <= Math.max(desired, loadedPreviousMax); offset += 1) {
      if (offset > desired && offset > loadedPreviousMax) continue;
      const snap = previousByOffset.get(offset);
      if (!snap) {
        cards.push(`<div class="text-muted small">Loading prior period ${offset}…</div>`);
        continue;
      }
      if (!snap.found) {
        cards.push(`<div class="rib-previous-card"><div class="rib-previous-card-head"><strong>Prior #${offset}</strong><span class="text-muted">${escape(snap.periodLabel || '')}</span></div><div class="small text-muted">${escape(snap.message || 'Not available')}</div></div>`);
        continue;
      }
      const bodyHtml = buildPriorCardFieldsHtml(snap.readOnlyFields);
      cards.push([
        `<div class="rib-previous-card">`,
        `<div class="rib-previous-card-head"><strong>${escape(snap.periodLabel || `Prior #${offset}`)}</strong>`,
        `<span class="rib-status-pill ${statusPillClass(snap.status)}">${escape(snap.status || 'prior')}</span></div>`,
        bodyHtml,
        '</div>'
      ].join(''));
    }
    host.innerHTML = cards.length ? cards.join('') : '<div class="text-muted small">No earlier periods loaded.</div>';
  }

  function updatePageChrome() {
    const pages = Array.isArray(book?.pages) ? book.pages : [];
    const total = pages.length || 0;
    const meta = currentPageMeta();
    qs('ribPageLabel').textContent = total
      ? `Student ${pageIndex + 1} of ${total}${meta?.studentName ? ` — ${meta.studentName}` : ''}`
      : 'No instances';
    qs('ribBtnPrevPage').disabled = pageIndex <= 0;
    qs('ribBtnNextPage').disabled = pageIndex >= total - 1;
    const canSave = Boolean(book?.assignmentId) && pageDetail?.canEdit !== false && !pageDetail?.locked;
    qs('ribBtnSave').disabled = !canSave;
    qs('ribBtnSaveNext').disabled = !canSave || pageIndex >= total - 1;
    const editor = qs('ribOpenEditorLink');
    if (editor) {
      const href = String(pageDetail?.editHref || meta?.editHref || '').trim();
      if (href) {
        editor.href = href;
        editor.classList.remove('d-none');
      } else {
        editor.classList.add('d-none');
      }
    }
  }

  function renderPageView() {
    const meta = currentPageMeta();
    const studentEl = qs('ribStudentTitle');
    if (studentEl) {
      const name = escape(meta?.studentName || meta?.studentId || pageDetail?.studentName || 'Student');
      const status = escape(pageDetail?.status || meta?.status || 'draft');
      studentEl.innerHTML = meta || pageDetail
        ? `<span class="rib-student-head-name">${name}</span><span class="rib-status-pill ${statusPillClass(status)}">${status}</span>`
        : '';
    }
    const sharedWrap = qs('ribSharedFieldsWrap');
    const sharedFields = [
      ...(Array.isArray(book?.sharedFields) ? book.sharedFields : []),
      ...(Array.isArray(book?.commonFields) ? book.commonFields : []),
      ...(Array.isArray(book?.commonFieldsTrailing) ? book.commonFieldsTrailing : [])
    ];
    if (sharedWrap) {
      const showShared = sharedFields.length > 0;
      sharedWrap.classList.toggle('d-none', !showShared);
      if (showShared) renderFields(qs('ribSharedFields'), sharedFields, 'ribShared');
    }
    const tableFields = Array.isArray(pageDetail?.tableFields) && pageDetail.tableFields.length
      ? pageDetail.tableFields
      : (Array.isArray(book?.tableFields) ? book.tableFields : []);
    renderFields(qs('ribMainForm'), tableFields, 'ribMain');
    renderStatusBanner();
    updatePageChrome();
    renderPreviousPane();
    dirty = false;
  }

  async function loadPageDetail() {
    const meta = currentPageMeta();
    if (!meta) {
      pageDetail = null;
      renderPageView();
      return;
    }
    if (!meta.instanceId) {
      pageDetail = {
        instanceId: '',
        studentId: meta.studentId,
        studentName: meta.studentName,
        status: 'pending',
        isPending: true,
        locked: false,
        canEdit: meta.canEdit !== false,
        editHref: '',
        answers: {},
        tableFields: book?.tableFields || []
      };
      previousByOffset = new Map();
      loadedPreviousMax = 0;
      renderPageView();
      await ensurePreviousLoaded(1);
      return;
    }
    const payload = await fetchJson(`${API_BASE}/pages/${encodeURIComponent(meta.instanceId)}`);
    pageDetail = payload.page || null;
    previousByOffset = new Map();
    loadedPreviousMax = 0;
    renderPageView();
    const desired = Math.max(1, Number(qs('ribPreviousCount')?.value || 1) || 1);
    for (let offset = 1; offset <= desired; offset += 1) {
      // eslint-disable-next-line no-await-in-loop
      await ensurePreviousLoaded(offset);
    }
  }

  async function ensurePreviousLoaded(offset) {
    const meta = currentPageMeta();
    const instanceId = String(pageDetail?.instanceId || meta?.instanceId || '').trim();
    if (!instanceId || offset < 1) return;
    if (previousByOffset.has(offset)) return;
    const payload = await fetchJson(
      `${API_BASE}/pages/${encodeURIComponent(instanceId)}/previous?offset=${encodeURIComponent(offset)}`
    );
    previousByOffset.set(offset, payload.previous || { found: false });
    loadedPreviousMax = Math.max(loadedPreviousMax, offset);
    renderPreviousPane();
  }

  async function confirmDiscardIfDirty() {
    if (!dirty) return true;
    const message = 'You have unsaved changes on this instance. Continue without saving?';
    if (typeof global.showMessageModal === 'function') {
      const result = await global.showMessageModal({
        title: 'Unsaved changes',
        icon: 'warning',
        message,
        buttons: [
          { text: 'Stay', class: 'btn-secondary btn-md' },
          { text: 'Discard', class: 'btn-warning btn-md' }
        ]
      });
      return result === 'Discard';
    }
    return global.confirm(message);
  }

  async function advanceToNextAssignmentInQueue() {
    if (assignmentQueueIndex >= assignmentQueue.length - 1) return false;
    assignmentQueueIndex += 1;
    await openBook(assignmentQueue[assignmentQueueIndex], { internalAdvance: true });
    return true;
  }

  async function goToPage(nextIndex) {
    const pageTotal = Array.isArray(book?.pages) ? book.pages.length : 0;
    if (nextIndex >= pageTotal && pageTotal > 0) {
      if (!(await confirmDiscardIfDirty())) return;
      const advanced = await advanceToNextAssignmentInQueue();
      if (!advanced && nextIndex >= pageTotal) {
        showMessage({ icon: 'info', message: 'End of review queue for loaded assignments.' });
      }
      return;
    }
    if (nextIndex < 0 || nextIndex === pageIndex) return;
    if (!(await confirmDiscardIfDirty())) return;
    pageIndex = nextIndex;
    await loadPageDetail();
  }

  async function saveCurrent({ goNext = false } = {}) {
    const meta = currentPageMeta();
    if (!book?.assignmentId || !meta) return;
    const { answers, sharedAnswers } = collectAnswersFromDom();
    const headers = {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
      'x-ajax-request': 'true'
    };
    const stateId = actionStateId();
    if (stateId) headers['x-action-state-id'] = stateId;
    const body = {
      assignmentRowId: book.assignmentRowId || '',
      teacherId: book.teacherId || '',
      studentId: meta.studentId || pageDetail?.studentId || '',
      submitAction: 'save',
      answers,
      sharedAnswers,
      actionStateId: stateId
    };
    const res = await fetch(`/school/reports/instances/matrix/${encodeURIComponent(book.assignmentId)}/save-row`, {
      method: 'POST',
      headers,
      credentials: 'same-origin',
      body: JSON.stringify(body)
    });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok || payload.status === 'error') {
      const validation = payload.validation;
      const extra = validation
        ? ` (${Number(validation.errorCount || 0)} error(s))`
        : '';
      throw new Error((payload.message || 'Save failed.') + extra);
    }
    dirty = false;
    if (payload.instanceId && meta) {
      meta.instanceId = String(payload.instanceId);
      meta.isPending = false;
      meta.status = payload.reportStatus || meta.status;
    }
    showMessage({ icon: 'success', message: payload.message || 'Report saved.' });
    await loadPageDetail();
    if (goNext) await goToPage(pageIndex + 1);
  }

  function renderHeader(context) {
    const parts = [];
    if (assignmentQueue.length > 1) {
      parts.push(`Assignment ${assignmentQueueIndex + 1} of ${assignmentQueue.length}`);
    }
    parts.push(
      escape(context.className || book?.className || ''),
      escape(context.templateTitle || book?.templateTitle || ''),
      escape(context.periodLabel || book?.periodLabel || '')
    );
    qs('ribHeaderMeta').textContent = parts.filter(Boolean).join(' · ') || '—';
  }

  async function openBook(context, options = {}) {
    if (opening && !options.internalAdvance) return;
    opening = true;
    activeBookContext = context;
    if (!options.internalAdvance) {
      if (Array.isArray(options.queue) && options.queue.length) {
        assignmentQueue = options.queue;
        assignmentQueueIndex = Number.isFinite(options.queueStartIndex) ? options.queueStartIndex : 0;
      } else if (!options.keepQueue) {
        assignmentQueue = [];
        assignmentQueueIndex = 0;
      }
      getModal()?.show();
    }
    setLoading(true);
    resetPageState();
    opening = true;
    try {
      const params = new URLSearchParams({
        assignmentId: String(context.assignmentId || '').trim(),
        assignmentRowId: String(context.assignmentRowId || '').trim(),
        teacherId: String(context.teacherId || '').trim()
      });
      const payload = await fetchJson(`${API_BASE}?${params.toString()}`);
      book = payload.book || null;
      pageIndex = 0;
      renderHeader(context);
      if (!book || !(book.pages || []).length) {
        if (assignmentQueue.length && assignmentQueueIndex < assignmentQueue.length - 1) {
          setLoading(false);
          opening = false;
          await advanceToNextAssignmentInQueue();
          return;
        }
        showMessage({ icon: 'info', message: 'No instances found for this assignment row.' });
        setLoading(false);
        return;
      }
      setLoading(false);
      wireDirtyTracking();
      qs('ribPreviousCount').value = '1';
      await loadPageDetail();
    } catch (error) {
      setLoading(false);
      showMessage({ icon: 'error', message: error.message || 'Could not open instance review.' });
    } finally {
      opening = false;
    }
  }

  function openQueue(contexts) {
    const queue = Array.isArray(contexts) ? contexts.filter(Boolean) : [];
    if (!queue.length) {
      showMessage({ icon: 'warning', message: 'No reviewable assignment rows are loaded.' });
      return;
    }
    openBook(queue[0], { queue, queueStartIndex: 0 });
  }

  function bindEvents() {
    if (document.body.dataset.ribBound === '1') return;
    document.body.dataset.ribBound = '1';

    qs('ribBtnPrevPage')?.addEventListener('click', () => {
      goToPage(pageIndex - 1).catch((error) => {
        showMessage({ icon: 'error', message: error.message || 'Could not change page.' });
      });
    });
    qs('ribBtnNextPage')?.addEventListener('click', () => {
      goToPage(pageIndex + 1).catch((error) => {
        showMessage({ icon: 'error', message: error.message || 'Could not change page.' });
      });
    });
    qs('ribPreviousCount')?.addEventListener('change', () => {
      const desired = Math.max(1, Number(qs('ribPreviousCount')?.value || 1) || 1);
      const load = [];
      for (let offset = 1; offset <= desired; offset += 1) {
        if (!previousByOffset.has(offset)) load.push(ensurePreviousLoaded(offset));
      }
      Promise.all(load).then(() => renderPreviousPane()).catch(() => renderPreviousPane());
    });
    qs('ribBtnLoadMorePrevious')?.addEventListener('click', () => {
      const nextOffset = loadedPreviousMax + 1;
      ensurePreviousLoaded(nextOffset)
        .then(() => {
          const select = qs('ribPreviousCount');
          if (select && Number(select.value) < nextOffset) select.value = String(Math.min(5, nextOffset));
          renderPreviousPane();
        })
        .catch((error) => showMessage({ icon: 'error', message: error.message || 'Could not load prior report.' }));
    });
    qs('ribBtnSave')?.addEventListener('click', () => {
      saveCurrent().catch((error) => showMessage({ icon: 'error', message: error.message || 'Save failed.' }));
    });
    qs('ribBtnSaveNext')?.addEventListener('click', () => {
      saveCurrent({ goNext: true }).catch((error) => showMessage({ icon: 'error', message: error.message || 'Save failed.' }));
    });

    document.addEventListener('keydown', (event) => {
      const modalEl = qs('reviewInstanceBookModal');
      if (!modalEl || !modalEl.classList.contains('show')) return;
      if (event.target.closest('input, textarea, select')) return;
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        goToPage(pageIndex - 1).catch(() => {});
      }
      if (event.key === 'ArrowRight') {
        event.preventDefault();
        goToPage(pageIndex + 1).catch(() => {});
      }
    });
  }

  function init(context) {
    ctx = context && typeof context === 'object' ? context : {};
    bindEvents();
  }

  global.ReviewInstanceBookModal = { init, open: openBook, openQueue };
})(window);