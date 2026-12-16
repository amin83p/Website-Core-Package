(function (global) {
  'use strict';

  const API_BASE = '/school/reports/semi-monthly/api/review-instance-book';

  let ctx = null;
  let modalInstance = null;
  let book = null;
  let pageIndex = 0;
  let pageDetail = null;
  let previousByOffset = new Map();
  let dirty = false;
  let opening = false;
  let saving = false;
  let assignmentQueue = [];
  let assignmentQueueIndex = 0;
  let activeBookContext = null;
  let chartDialogMounted = false;
  let textFieldDialogMounted = false;
  let activeTextFieldControl = null;
  const expandedTextFieldIds = new Set();
  let suppressTemplateSelectChange = false;
  let studentInstanceNav = { students: [] };
  let activeStudentId = '';
  let activeSlotKey = '';
  let studentPickModalInstance = null;
  let reviewPeriod = { startDate: '', endDate: '' };
  let exportPlanCacheKey = '';
  let exportPlanStudents = [];
  let exportPlanLoading = false;
  let hiddenFieldIds = new Set();
  let fieldCustomizeMode = false;
  let fieldPreferencesTemplateId = '';
  let saveFieldPreferencesTimer = 0;
  let selectMeasureCanvas = null;
  let matrixColumnLayoutFrame = 0;
  let pendingColumnLayoutOptions = null;
  let expandedTextSyncFrame = 0;
  const MATRIX_MAX_VISIBLE_COLUMNS = 4;
  const MATRIX_MIN_COLUMN_WIDTH = 200;

  function defaultReviewInstancePreviousCount() {
    const configured = Number(global.SMMR_REVIEW_INSTANCE_PREVIOUS_COUNT);
    if (Number.isFinite(configured) && configured >= 1) {
      return Math.min(5, Math.floor(configured));
    }
    return 3;
  }

  function applyDefaultReviewInstancePreviousCount() {
    const select = qs('ribPreviousCount');
    if (!select) return;
    select.value = String(defaultReviewInstancePreviousCount());
  }

  function qs(id) {
    return document.getElementById(id);
  }

  function escape(value) {
    return typeof ctx?.escapeHtml === 'function' ? ctx.escapeHtml(value) : String(value ?? '').replace(/[&<>"']/g, (character) => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]
    ));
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
      });
      el.addEventListener('shown.bs.modal', () => {
        const backdrops = document.querySelectorAll('.modal-backdrop');
        const last = backdrops[backdrops.length - 1];
        if (last) last.classList.add('review-instance-book-backdrop');
      });
      el.addEventListener('hidden.bs.modal', () => {
        const chart = qs('ribFieldChartDialog');
        if (chart?.open) chart.close();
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
    dirty = false;
    opening = false;
    saving = false;
  }

  function resetState() {
    resetPageState();
    assignmentQueue = [];
    assignmentQueueIndex = 0;
    activeBookContext = null;
    studentInstanceNav = { students: [] };
    activeStudentId = '';
    activeSlotKey = '';
    exportPlanCacheKey = '';
    exportPlanStudents = [];
  }

  function canExportFromContext() {
    return ctx?.canExportReport === true;
  }

  function reviewPeriodReady() {
    return Boolean(cleanId(reviewPeriod.startDate) && cleanId(reviewPeriod.endDate));
  }

  function exportControlsEnabled() {
    return canExportFromContext() && reviewPeriodReady();
  }

  function buildExportPlanCacheKey(studentId) {
    return [
      cleanId(reviewPeriod.startDate),
      cleanId(reviewPeriod.endDate),
      cleanId(studentId)
    ].join('|');
  }

  function findExportPlanStudent(studentId) {
    const id = cleanId(studentId);
    return exportPlanStudents.find((row) => cleanId(row?.personId) === id) || null;
  }

  function overallOptionsForPlanStudent(student) {
    if (Array.isArray(student?.overallOptions) && student.overallOptions.length) {
      return student.overallOptions;
    }
    return student?.overall ? [student.overall] : [];
  }

  function overallVariantOptions(option) {
    const rows = Array.isArray(option?.templateVariantOptions) ? option.templateVariantOptions : [];
    return rows.filter((row) => cleanId(row?.key));
  }

  function overallFormatFlags(option, variantKey) {
    const variants = overallVariantOptions(option);
    const key = cleanId(variantKey)
      || cleanId(option?.suggestedTemplateVariantKey)
      || cleanId(variants[0]?.key);
    const variant = variants.find((row) => cleanId(row.key) === key) || variants[0];
    if (variant) {
      return {
        hasDocx: Boolean(variant.hasDocx),
        hasPdf: Boolean(variant.hasPdf),
        hasPayload: option?.hasPayload !== false
      };
    }
    return {
      hasDocx: Boolean(option?.hasDocx),
      hasPdf: Boolean(option?.hasPdf),
      hasPayload: option?.hasPayload !== false
    };
  }

  async function fetchExportPlanForActiveStudent() {
    if (!exportControlsEnabled()) {
      exportPlanStudents = [];
      exportPlanCacheKey = '';
      return null;
    }
    const studentId = cleanId(activeStudentId);
    if (!studentId) {
      exportPlanStudents = [];
      return null;
    }
    const cacheKey = buildExportPlanCacheKey(studentId);
    if (cacheKey === exportPlanCacheKey && exportPlanStudents.length) {
      return findExportPlanStudent(studentId);
    }
    exportPlanLoading = true;
    try {
      const params = new URLSearchParams({
        startDate: cleanId(reviewPeriod.startDate),
        endDate: cleanId(reviewPeriod.endDate),
        studentIds: studentId
      });
      const payload = await fetchJson(`/school/reports/semi-monthly/api/report-plan?${params.toString()}`);
      const plan = payload?.plan && typeof payload.plan === 'object' ? payload.plan : {};
      exportPlanStudents = Array.isArray(plan.students) ? plan.students : [];
      exportPlanCacheKey = cacheKey;
      return findExportPlanStudent(studentId);
    } catch (error) {
      exportPlanStudents = [];
      exportPlanCacheKey = '';
      showMessage({ icon: 'warning', message: error.message || 'Could not load export options.' });
      return null;
    } finally {
      exportPlanLoading = false;
      syncExportUi();
    }
  }

  function syncOverallExportControls() {
    const wrap = qs('ribFooterExportWrap');
    const templateSelect = qs('ribOverallTemplateSelect');
    const variantSelect = qs('ribOverallVariantSelect');
    const exportToggle = qs('ribOverallExportToggle');
    if (!wrap || !templateSelect) return;
    const show = exportControlsEnabled();
    wrap.classList.toggle('d-none', !show);
    if (!show) {
      templateSelect.innerHTML = '';
      variantSelect?.classList.add('d-none');
      if (exportToggle) exportToggle.disabled = true;
      return;
    }
    const student = findExportPlanStudent(activeStudentId);
    const options = overallOptionsForPlanStudent(student).filter((row) => row && (row.eligible !== false || row.eligible === undefined));
    const eligible = options.filter((row) => row.eligible !== false);
    const list = eligible.length ? eligible : options;
    const previousTemplateId = cleanId(templateSelect.value);
    if (!list.length) {
      templateSelect.innerHTML = '<option value="">No overall report</option>';
      templateSelect.disabled = true;
      variantSelect?.classList.add('d-none');
      if (exportToggle) exportToggle.disabled = true;
      return;
    }
    templateSelect.innerHTML = list.map((row) => {
      const id = cleanId(row.templateId);
      const label = String(row.templateTitle || row.label || id).trim();
      return `<option value="${escape(id)}">${escape(label)}</option>`;
    }).join('');
    templateSelect.disabled = list.length <= 1;
    const preferredId = list.some((row) => cleanId(row.templateId) === previousTemplateId)
      ? previousTemplateId
      : cleanId(list[0]?.templateId);
    if (preferredId) templateSelect.value = preferredId;
    const selectedOption = list.find((row) => cleanId(row.templateId) === cleanId(templateSelect.value)) || list[0];
    const variants = overallVariantOptions(selectedOption);
    if (variantSelect) {
      if (variants.length > 1) {
        const suggested = cleanId(selectedOption?.suggestedTemplateVariantKey) || cleanId(variants[0]?.key);
        variantSelect.classList.remove('d-none');
        variantSelect.innerHTML = variants.map((row) => {
          const key = cleanId(row.key);
          const label = String(row.label || key).trim();
          return `<option value="${escape(key)}">${escape(label)}</option>`;
        }).join('');
        variantSelect.value = suggested;
        variantSelect.disabled = false;
      } else {
        variantSelect.classList.add('d-none');
        variantSelect.innerHTML = '';
      }
    }
    const flags = overallFormatFlags(
      selectedOption,
      variantSelect && !variantSelect.classList.contains('d-none') ? variantSelect.value : ''
    );
    if (exportToggle) exportToggle.disabled = exportPlanLoading || !selectedOption;
    const setDisabled = (id, allowed) => {
      const btn = qs(id);
      if (btn) btn.classList.toggle('disabled', !allowed);
    };
    setDisabled('ribExportOverallDocx', Boolean(flags.hasDocx));
    setDisabled('ribExportOverallPdf', Boolean(flags.hasPdf));
    setDisabled('ribExportOverallJson', flags.hasPayload !== false);
  }

  function syncCurrentHeaderActions() {
    const editor = qs('ribOpenEditorLink');
    const href = String(pageDetail?.editHref || currentPageMeta()?.editHref || '').trim();
    if (editor) {
      if (href) {
        editor.href = href;
        editor.classList.remove('d-none');
      } else {
        editor.classList.add('d-none');
      }
    }
  }

  function syncExportUi() {
    syncOverallExportControls();
  }

  function buildOverallExportTarget(format) {
    const personId = cleanId(activeStudentId);
    const templateId = cleanId(qs('ribOverallTemplateSelect')?.value);
    if (!personId || !templateId) return null;
    const student = findExportPlanStudent(personId);
    const option = overallOptionsForPlanStudent(student)
      .find((row) => cleanId(row.templateId) === templateId);
    if (!option) return null;
    const variantSelect = qs('ribOverallVariantSelect');
    const variantKey = variantSelect && !variantSelect.classList.contains('d-none')
      ? cleanId(variantSelect.value)
      : cleanId(option.suggestedTemplateVariantKey);
    const flags = overallFormatFlags(option, variantKey);
    const token = String(format || '').trim().toLowerCase();
    if (token === 'docx' && !flags.hasDocx) return null;
    if (token === 'pdf' && !flags.hasPdf) return null;
    if (token === 'json' && flags.hasPayload === false) return null;
    return {
      type: 'overall',
      studentId: personId,
      overallTemplateId: templateId,
      templateVariantKey: variantKey
    };
  }

  async function runRibExport(format, targets) {
    if (!exportControlsEnabled() || !Array.isArray(targets) || !targets.length) {
      showMessage({ icon: 'warning', message: 'Select at least one export that supports this format.' });
      return;
    }
    const studentIds = [...new Set(targets.map((t) => cleanId(t.studentId)).filter(Boolean))];
    const loadingToken = typeof ctx?.showLoading === 'function'
      ? ctx.showLoading({ title: 'Exporting Reports', note: 'Generating file…', operation: 'Export' })
      : (typeof global.showLoading === 'function'
        ? global.showLoading({ title: 'Exporting Reports', note: 'Generating file…', operation: 'Export' })
        : null);
    try {
      const params = {
        startDate: cleanId(reviewPeriod.startDate),
        endDate: cleanId(reviewPeriod.endDate),
        studentIds: studentIds.join(','),
        format: String(format || 'json'),
        targets: JSON.stringify(targets)
      };
      const stateId = actionStateId();
      if (stateId) params.actionStateId = stateId;
      const res = await fetch('/school/reports/semi-monthly/api/export', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/octet-stream, application/json',
          'X-Requested-With': 'XMLHttpRequest'
        },
        body: new URLSearchParams(params).toString()
      });
      if (!res.ok) {
        const payload = await res.json().catch(() => ({}));
        const err = new Error(payload.message || `Export failed (${res.status}).`);
        err.exportFailureReport = payload.exportFailureReport || null;
        throw err;
      }
      const blob = await res.blob();
      if (!blob || blob.size === 0) throw new Error('Export returned an empty file.');
      const disposition = res.headers.get('Content-Disposition') || '';
      const fileNameMatch = disposition.match(/filename="([^"]+)"/i);
      const fileName = fileNameMatch?.[1] || `semi_monthly_export_${params.startDate}_${params.endDate}`;
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      showMessage({ icon: 'success', message: 'Export downloaded successfully.' });
    } catch (error) {
      showMessage({
        icon: 'error',
        message: error.message || 'Export failed.',
        exportFailureReport: error.exportFailureReport || null
      });
    } finally {
      if (loadingToken && typeof ctx?.hideLoading === 'function') ctx.hideLoading(loadingToken);
      else if (loadingToken && typeof global.hideLoading === 'function') global.hideLoading(loadingToken);
    }
  }

  function scheduleExportPlanRefresh() {
    if (!exportControlsEnabled()) {
      syncExportUi();
      return;
    }
    void fetchExportPlanForActiveStudent();
  }

  function cleanId(value) {
    return String(value || '').trim();
  }

  function slotKeyFromSlot(slot = {}) {
    return [
      cleanId(slot.assignmentId),
      cleanId(slot.assignmentRowId),
      cleanId(slot.teacherId),
      cleanId(slot.studentId)
    ].join('|');
  }

  function normalizeStudentInstanceNav(nav) {
    const students = Array.isArray(nav?.students) ? nav.students : [];
    return {
      students: students.map((row) => ({
        studentId: cleanId(row?.studentId),
        studentName: String(row?.studentName || row?.studentId || '').trim(),
        slots: (Array.isArray(row?.slots) ? row.slots : []).map((slot) => ({
          ...slot,
          slotKey: cleanId(slot?.slotKey) || slotKeyFromSlot(slot),
          studentId: cleanId(slot?.studentId || row?.studentId),
          studentName: String(slot?.studentName || row?.studentName || '').trim(),
          assignmentId: cleanId(slot?.assignmentId),
          assignmentRowId: cleanId(slot?.assignmentRowId),
          teacherId: cleanId(slot?.teacherId),
          templateId: cleanId(slot?.templateId),
          templateTitle: String(slot?.templateTitle || slot?.templateId || 'Report').trim(),
          classId: cleanId(slot?.classId),
          className: String(slot?.className || '').trim(),
          reportStartDate: cleanId(slot?.reportStartDate),
          reportDueDate: cleanId(slot?.reportDueDate),
          instanceId: cleanId(slot?.instanceId),
          periodLabel: String(slot?.periodLabel || '').trim()
        })).filter((slot) => slot.assignmentId)
      })).filter((row) => row.studentId && row.slots.length)
    };
  }

  function studentNavEnabled() {
    return Array.isArray(studentInstanceNav?.students) && studentInstanceNav.students.length > 0;
  }

  function findStudentEntry(studentId) {
    const id = cleanId(studentId);
    return studentInstanceNav.students.find((row) => row.studentId === id) || null;
  }

  function activeStudentEntry() {
    return findStudentEntry(activeStudentId) || studentInstanceNav.students[0] || null;
  }

  function activeStudentSlots() {
    const entry = activeStudentEntry();
    return Array.isArray(entry?.slots) ? entry.slots : [];
  }

  function findSlotByKey(slotKey) {
    const key = cleanId(slotKey);
    for (const student of studentInstanceNav.students) {
      const found = student.slots.find((slot) => slot.slotKey === key);
      if (found) return found;
    }
    return null;
  }

  function activeSlot() {
    const slots = activeStudentSlots();
    return findSlotByKey(activeSlotKey) || slots[0] || null;
  }

  function templateOptionLabel(slot, duplicateTitleKeys) {
    let label = String(slot?.templateTitle || 'Report').trim() || 'Report';
    const key = label.toLowerCase();
    if (duplicateTitleKeys.has(key)) {
      const extra = String(slot?.periodLabel || slot?.reportDueDate || '').trim();
      if (extra) label += ` · ${extra}`;
    }
    return label;
  }

  function resolveInitialSlotFromContext(context, nav, explicitSlot) {
    if (explicitSlot?.assignmentId) return explicitSlot;
    const normalized = normalizeStudentInstanceNav(nav);
    const aid = cleanId(context?.assignmentId);
    const rowId = cleanId(context?.assignmentRowId);
    const tid = cleanId(context?.teacherId);
    for (const student of normalized.students) {
      for (const slot of student.slots) {
        if (slot.assignmentId === aid
          && slot.assignmentRowId === rowId
          && (!tid || slot.teacherId === tid)) {
          return slot;
        }
      }
    }
    return normalized.students[0]?.slots?.[0] || null;
  }

  function resolvePageIndexForStudent(studentId) {
    const id = cleanId(studentId);
    const pages = Array.isArray(book?.pages) ? book.pages : [];
    const index = pages.findIndex((page) => cleanId(page?.studentId) === id);
    return index >= 0 ? index : 0;
  }

  function getStudentPickModal() {
    const el = qs('ribStudentPickModal');
    if (!el || !global.bootstrap?.Modal) return null;
    if (!studentPickModalInstance) {
      studentPickModalInstance = global.bootstrap.Modal.getOrCreateInstance(el);
    }
    return studentPickModalInstance;
  }

  function renderStudentPickList(filterText = '') {
    const list = qs('ribStudentPickList');
    if (!list) return;
    const query = String(filterText || '').trim().toLowerCase();
    const rows = studentInstanceNav.students.filter((student) => {
      if (!query) return true;
      const name = String(student.studentName || '').toLowerCase();
      const id = String(student.studentId || '').toLowerCase();
      return name.includes(query) || id.includes(query);
    });
    if (!rows.length) {
      list.innerHTML = '<div class="list-group-item small text-muted">No matching students.</div>';
      return;
    }
    list.innerHTML = rows.map((student) => {
      const active = student.studentId === activeStudentId ? ' active' : '';
      const count = student.slots.length;
      const suffix = count === 1 ? '1 report' : `${count} reports`;
      return `<button type="button" class="list-group-item list-group-item-action rib-student-pick-item${active}" data-student-id="${escape(student.studentId)}" role="option">${escape(student.studentName || student.studentId)}<span class="small text-muted ms-1">(${escape(suffix)})</span></button>`;
    }).join('');
  }

  function openStudentPickModal() {
    if (!studentNavEnabled()) return;
    const search = qs('ribStudentPickSearch');
    if (search) search.value = '';
    renderStudentPickList('');
    getStudentPickModal()?.show();
    global.requestAnimationFrame(() => search?.focus());
  }

  function setLoading(active) {
    qs('ribLoading')?.classList.toggle('d-none', !active);
    qs('ribContent')?.classList.toggle('d-none', active);
  }

  function currentPageMeta() {
    const pages = Array.isArray(book?.pages) ? book.pages : [];
    return pages[pageIndex] || null;
  }

  async function fetchJson(url, options = {}) {
    const method = options.method || 'GET';
    const headers = {
      Accept: 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
      'x-ajax-request': 'true'
    };
    if (options.body) headers['Content-Type'] = 'application/json';
    const res = await fetch(url, {
      method,
      credentials: 'same-origin',
      headers,
      body: options.body ? JSON.stringify(options.body) : undefined
    });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok || payload.status === 'error') {
      throw new Error(payload.message || 'Request failed.');
    }
    return payload;
  }

  function measureSelectTextWidth(select, text) {
    if (!select) return 0;
    if (!selectMeasureCanvas) selectMeasureCanvas = document.createElement('canvas');
    const context = selectMeasureCanvas.getContext('2d');
    if (!context) return 0;
    const style = global.getComputedStyle(select);
    context.font = `${style.fontWeight || 400} ${style.fontSize || '14px'} ${style.fontFamily || 'sans-serif'}`;
    return context.measureText(String(text || '')).width;
  }

  function fitHeaderSelectWidth(select) {
    if (!select || select.disabled || !select.options.length) return;
    let maxText = 0;
    Array.from(select.options).forEach((option) => {
      maxText = Math.max(maxText, measureSelectTextWidth(select, option.text));
    });
    const selected = select.options[select.selectedIndex];
    if (selected) maxText = Math.max(maxText, measureSelectTextWidth(select, selected.text));
    const arrowPad = 40;
    const min = 224;
    const cap = Math.floor(global.innerWidth * 0.48);
    const width = Math.min(Math.max(Math.ceil(maxText + arrowPad), min), cap);
    select.style.width = `${width}px`;
  }

  function fitHeaderSelects() {
    fitHeaderSelectWidth(qs('ribTemplateSelect'));
  }

  function displayValue(value) {
    if (value === null || value === undefined) return '';
    return typeof value === 'object' ? JSON.stringify(value) : String(value);
  }

  function numeric(value) {
    if (typeof value !== 'number' && typeof value !== 'string') return null;
    if (typeof value === 'string' && !value.trim()) return null;
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }

  function statusPillClass(status = '') {
    const token = String(status || '').trim().toLowerCase();
    if (token === 'submitted') return 'rib-status-pill--submitted';
    if (token === 'locked') return 'rib-status-pill--locked';
    if (token === 'pending') return 'rib-status-pill--pending';
    return 'rib-status-pill--draft';
  }

  function dateLabel(iso, options = { month: 'short', day: 'numeric', year: 'numeric' }) {
    const date = new Date(`${iso}T00:00:00Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(iso || '') || !Number.isFinite(date.getTime())) return iso || '';
    return new Intl.DateTimeFormat('en-CA', { ...options, timeZone: 'UTC' }).format(date);
  }

  function periodLabel(value) {
    return String(value || '').split(' → ').map((part) => dateLabel(part)).join(' – ');
  }

  function currentFields() {
    return filterTemplateVisibleFields([
      ...(pageDetail?.commonFields || book?.commonFields || []),
      ...(pageDetail?.sharedFields || book?.sharedFields || []),
      ...(pageDetail?.tableFields || book?.tableFields || []),
      ...(pageDetail?.commonFieldsTrailing || book?.commonFieldsTrailing || [])
    ]);
  }

  function filterVisibleFields(fields) {
    const list = Array.isArray(fields) ? fields : [];
    if (!hiddenFieldIds.size) return list;
    return list.filter((field) => !hiddenFieldIds.has(field.id));
  }

  function fieldsForMatrixDisplay() {
    return filterVisibleFields(currentFields());
  }

  function fieldsForLabelRows() {
    const fields = currentFields();
    return fieldCustomizeMode ? fields : filterVisibleFields(fields);
  }

  async function loadFieldPreferences(templateId) {
    const normalized = String(templateId || book?.templateId || '').trim();
    fieldPreferencesTemplateId = normalized;
    hiddenFieldIds = new Set();
    if (!normalized) return;
    try {
      const params = new URLSearchParams({ templateId: normalized });
      const payload = await fetchJson(`${API_BASE}/field-preferences?${params.toString()}`);
      hiddenFieldIds = new Set(Array.isArray(payload.hiddenFieldIds) ? payload.hiddenFieldIds : []);
    } catch {
      hiddenFieldIds = new Set();
    }
  }

  function scheduleSaveFieldPreferences() {
    if (!fieldPreferencesTemplateId) return;
    if (saveFieldPreferencesTimer) global.clearTimeout(saveFieldPreferencesTimer);
    saveFieldPreferencesTimer = global.setTimeout(() => {
      saveFieldPreferencesTimer = 0;
      saveFieldPreferences().catch(() => {});
    }, 450);
  }

  async function saveFieldPreferences() {
    const templateId = fieldPreferencesTemplateId;
    if (!templateId) return;
    const hiddenFieldIdsList = [...hiddenFieldIds];
    const payload = await fetchJson(`${API_BASE}/field-preferences`, {
      method: 'PUT',
      body: { templateId, hiddenFieldIds: hiddenFieldIdsList }
    });
    hiddenFieldIds = new Set(Array.isArray(payload.hiddenFieldIds) ? payload.hiddenFieldIds : hiddenFieldIdsList);
  }

  function setFieldCustomizeMode(enabled, options = {}) {
    fieldCustomizeMode = Boolean(enabled);
    const button = qs('ribFieldCustomizeBtn');
    if (button) {
      button.classList.toggle('active', fieldCustomizeMode);
      button.setAttribute('aria-pressed', fieldCustomizeMode ? 'true' : 'false');
      button.title = fieldCustomizeMode ? 'Done customizing fields' : 'Customize visible fields';
    }
    if (options.render !== false && pageDetail) renderPageView();
  }

  function isMultilineField(field) {
    const type = String(field?.type || 'text').toLowerCase();
    return type === 'textarea' || (type === 'text' && field.fullPageWidth);
  }

  function isTemplateHiddenField(field) {
    return field?.hiddenFromDisplay === true
      || String(field?.hiddenFromDisplay || '').trim().toLowerCase() === 'true';
  }

  function filterTemplateVisibleFields(fields) {
    return (Array.isArray(fields) ? fields : []).filter((field) => field?.id && !isTemplateHiddenField(field));
  }

  function truncatePreviewText(text, maxLen = 72) {
    const compact = String(text || '').replace(/\s+/g, ' ').trim();
    if (!compact) return '—';
    if (compact.length <= maxLen) return compact;
    return `${compact.slice(0, maxLen - 1)}…`;
  }

  function textPreviewLabel(text, editable) {
    const compact = String(text || '').trim();
    if (!compact) return editable ? 'Empty — click to edit' : '—';
    return truncatePreviewText(compact);
  }

  function syncTextPreviewButton(control) {
    if (!control) return;
    const fieldCell = control.closest('.rib-field');
    const preview = fieldCell?.querySelector('.rib-text-preview-text');
    if (!preview) return;
    const editable = !control.readOnly && !control.disabled;
    preview.textContent = textPreviewLabel(control.value, editable);
  }

  function rowsForMultilineText(text, columnWidth = 220) {
    const raw = String(text || '');
    if (!raw.trim()) return 2;
    const charsPerLine = Math.max(16, Math.floor(columnWidth / 7.2));
    let totalLines = 0;
    raw.split('\n').forEach((line) => {
      totalLines += Math.max(1, Math.ceil(Math.max(1, line.length) / charsPerLine));
    });
    return Math.min(16, Math.max(2, totalLines));
  }

  function textareaValuesForFieldId(fieldId) {
    const values = [];
    qs('ribMatrixScroll')?.querySelectorAll('textarea[data-field-id]').forEach((node) => {
      if (node.dataset.fieldId !== fieldId) return;
      values.push({ node, text: node.value });
    });
    return values;
  }

  function reportColumnContentWidth() {
    const matrix = qs('ribTimeline');
    if (matrix) {
      const cssWidth = parseFloat(global.getComputedStyle(matrix).getPropertyValue('--rib-report-width'));
      if (Number.isFinite(cssWidth) && cssWidth > 0) return Math.max(120, cssWidth - 28);
    }
    const sample = qs('ribMatrixScroll')?.querySelector('.rib-report .rib-text-inline, .rib-report .rib-text-source');
    if (sample?.clientWidth > 40) return sample.clientWidth;
    return 200;
  }

  function longestMultilineRowsForField(fieldId) {
    const fallbackWidth = reportColumnContentWidth();
    const entries = textareaValuesForFieldId(fieldId);
    if (!entries.length) return 3;
    let maxRows = 2;
    entries.forEach(({ node, text }) => {
      const width = node.clientWidth > 40 ? node.clientWidth : fallbackWidth;
      maxRows = Math.max(maxRows, rowsForMultilineText(text, width));
    });
    return maxRows;
  }

  function syncInlineToggleButtons() {
    qs('ribMatrixLabelRows')?.querySelectorAll('.js-rib-text-inline-toggle').forEach((toggle) => {
      const active = expandedTextFieldIds.has(toggle.dataset.textField || '');
      toggle.classList.toggle('active', active);
      toggle.setAttribute('aria-pressed', active ? 'true' : 'false');
      toggle.title = active ? 'Collapse text in grid' : 'Fit text height in grid';
    });
  }

  function syncExpandedTextareaHeights(fieldIds = null) {
    const targets = fieldIds ? [...fieldIds] : [...expandedTextFieldIds];
    if (!targets.length) return;
    targets.forEach((fieldId) => {
      if (!expandedTextFieldIds.has(fieldId)) return;
      const rows = longestMultilineRowsForField(fieldId);
      textareaValuesForFieldId(fieldId).forEach(({ node }) => {
        node.rows = rows;
      });
    });
    syncInlineToggleButtons();
    scheduleMatrixLayout();
  }

  function scheduleExpandedTextSync(after) {
    const done = typeof after === 'function' ? after : null;
    if (!expandedTextFieldIds.size) {
      if (done) done();
      return;
    }
    if (expandedTextSyncFrame) global.cancelAnimationFrame(expandedTextSyncFrame);
    expandedTextSyncFrame = global.requestAnimationFrame(() => {
      expandedTextSyncFrame = global.requestAnimationFrame(() => {
        expandedTextSyncFrame = 0;
        syncExpandedTextareaHeights();
        if (done) {
          global.requestAnimationFrame(() => {
            global.requestAnimationFrame(done);
          });
        }
      });
    });
  }

  function captureMatrixScroll() {
    const scroll = qs('ribMatrixScroll');
    if (!scroll) return null;
    return { top: scroll.scrollTop, left: scroll.scrollLeft };
  }

  function restoreMatrixScroll(snapshot) {
    if (!snapshot) return;
    const scroll = qs('ribMatrixScroll');
    if (!scroll) return;
    scroll.scrollTop = snapshot.top;
    scroll.scrollLeft = snapshot.left;
    syncLabelColumnScroll();
  }

  function toggleTextFieldInlineExpand(fieldId) {
    const id = String(fieldId || '').trim();
    if (!id) return;
    if (expandedTextFieldIds.has(id)) expandedTextFieldIds.delete(id);
    else expandedTextFieldIds.add(id);
    renderPageView({ preserveScroll: true });
  }

  function periodHeaderHtml(period, status, current = false) {
    const saveBtn = current
      ? '<button type="button" class="btn btn-primary btn-sm rib-current-save" id="ribBtnSaveHeader" disabled>Save</button>'
      : '';
    const currentActions = current ? [
      '<span class="rib-current-actions">',
      '<a href="#" class="btn btn-outline-primary btn-sm rib-open-editor-btn d-none" id="ribOpenEditorLink" target="_blank" rel="noopener noreferrer">',
      '<i class="bi bi-box-arrow-up-right" aria-hidden="true"></i><span class="d-none d-md-inline"> Editor</span>',
      '</a>',
      saveBtn,
      '</span>'
    ].join('') : '';
    return [
      `<div class="rib-period-name"${current ? ' id="ribCurrentPeriod"' : ''}>${escape(periodLabel(period) || 'Reporting period')}</div>`,
      '<div class="rib-period-kind">',
      `<span>${current ? 'Current report' : 'Earlier report'}</span>`,
      `<span class="rib-period-kind-end">${status ? `<span class="rib-status-pill ${statusPillClass(status)}">${escape(status)}</span>` : ''}${currentActions}</span>`,
      '</div>'
    ].join('');
  }

  async function withSaveWaiting(fn) {
    let token = null;
    if (typeof global.showLoading === 'function') {
      token = global.showLoading({
        title: 'Review instances',
        note: 'Saving report…',
        operation: 'Review instances'
      });
    }
    try {
      return await fn();
    } finally {
      if (token && typeof global.hideLoading === 'function') global.hideLoading(token);
    }
  }

  function applySaveResult(payload = {}) {
    const meta = currentPageMeta();
    const status = String(payload.reportStatus || '').trim();
    if (status && pageDetail) {
      pageDetail.status = status;
      pageDetail.locked = status === 'locked';
    }
    if (payload.instanceId) {
      const id = String(payload.instanceId);
      if (pageDetail) {
        pageDetail.instanceId = id;
        pageDetail.isPending = false;
      }
      if (meta) {
        meta.instanceId = id;
        meta.isPending = false;
        if (status) meta.status = status;
      }
    }
    qs('ribCurrentHeader').innerHTML = periodHeaderHtml(
      pageDetail?.periodLabel || book?.periodLabel,
      pageDetail?.status || meta?.status,
      true
    );
    updatePageChrome();
  }

  function fieldControlHtml(field, value, prefix, current) {
    const labelId = `ribLabel_${field.id}`;
    const id = escape(`${prefix}_${field.id}`);
    const type = String(field.type || 'text').toLowerCase();
    const readonly = !current || field.readOnly || field.calculated || !pageDetail?.canEdit || pageDetail.locked
      || (field.sharedAcrossStudents && (pageDetail.sharedFieldsEditable ?? book?.sharedFieldsEditable) === false);
    const currentAttrs = current
      ? ` data-shared="${field.sharedAcrossStudents ? '1' : '0'}"`
      : '';
    const controlClass = current ? ' js-rib-input' : '';
    const attributes = `id="${id}" data-field-id="${escape(field.id)}" aria-labelledby="${labelId}"${currentAttrs}`;
    const textValue = displayValue(value);
    let control;
    if (type === 'checkbox') {
      const checked = value === true || String(value).toLowerCase() === 'true';
      control = `<input type="checkbox" class="form-check-input${controlClass}" ${attributes}${checked ? ' checked' : ''}${readonly ? ' disabled' : ''}>`;
    } else if ((type === 'select' || type === 'radio') && field.options?.length) {
      const options = field.options.map((option) => {
        const token = String(option.value ?? '');
        return `<option value="${escape(token)}"${textValue === token ? ' selected' : ''}>${escape(option.label || token)}</option>`;
      });
      if (!field.options.some((option) => String(option.value ?? '') === textValue)) {
        options.unshift(`<option value="${escape(textValue)}" selected>${escape(textValue)}</option>`);
      }
      control = `<select class="form-select form-select-sm${controlClass}" ${attributes}${readonly ? ' disabled' : ''}>${options.join('')}</select>`;
    } else if (isMultilineField(field)) {
      if (expandedTextFieldIds.has(field.id)) {
        control = `<textarea class="form-control form-control-sm rib-text-inline${controlClass}" ${attributes} rows="3"${readonly ? ' readonly' : ''}>${escape(textValue)}</textarea>`;
        return `<div class="rib-field rib-field--value rib-field--textarea rib-field--textarea-expanded">${control}</div>`;
      }
      const preview = textPreviewLabel(textValue, !readonly);
      const expandLabel = escape(field.label || field.id);
      const expandTitle = readonly ? `View ${expandLabel}` : `Edit ${expandLabel}`;
      control = [
        `<button type="button" class="rib-text-preview-btn js-rib-text-expand" data-text-target="${id}" title="${escape(expandTitle)}" aria-label="${escape(expandTitle)}">`,
        `<span class="rib-text-preview-text">${escape(preview)}</span>`,
        '<i class="bi bi-arrows-angle-expand" aria-hidden="true"></i>',
        '</button>',
        `<textarea class="form-control form-control-sm rib-text-source${controlClass}" ${attributes} rows="3"${readonly ? ' readonly' : ''}>${escape(textValue)}</textarea>`
      ].join('');
      return `<div class="rib-field rib-field--value rib-field--textarea">${control}</div>`;
    } else {
      const inputType = type === 'number' || type === 'date' ? type : 'text';
      const displayType = readonly && ((type === 'number' && numeric(value) === null)
        || (type === 'date' && !/^\d{4}-\d{2}-\d{2}$/.test(textValue))) ? 'text' : inputType;
      control = `<input type="${displayType}"${displayType === 'number' ? ' step="any"' : ''} class="form-control form-control-sm${controlClass}" ${attributes} value="${escape(textValue)}"${readonly ? ' readonly' : ''}>`;
    }
    return `<div class="rib-field rib-field--value">${control}</div>`;
  }

  function labelRowHtml(field) {
    const labelId = `ribLabel_${field.id}`;
    const label = escape(field.label || field.id);
    const type = String(field.type || 'text').toLowerCase();
    const chart = type === 'number'
      ? `<button type="button" class="rib-chart-button js-rib-chart" data-chart-field="${escape(field.id)}" title="Chart ${label}" aria-label="Chart ${label}"><i class="bi bi-graph-up" aria-hidden="true"></i></button>`
      : '';
    const inlineExpanded = expandedTextFieldIds.has(field.id);
    const textResize = isMultilineField(field)
      ? `<button type="button" class="rib-chart-button js-rib-text-inline-toggle${inlineExpanded ? ' active' : ''}" data-text-field="${escape(field.id)}" title="${inlineExpanded ? 'Collapse text in grid' : 'Fit text height in grid'}" aria-label="${inlineExpanded ? 'Collapse text in grid' : 'Fit text height in grid'}" aria-pressed="${inlineExpanded ? 'true' : 'false'}"><i class="bi bi-textarea-resize" aria-hidden="true"></i></button>`
      : '';
    const customizeClass = fieldCustomizeMode ? ' rib-label-row--customize' : '';
    const visible = !hiddenFieldIds.has(field.id);
    const checkbox = fieldCustomizeMode
      ? `<input type="checkbox" class="form-check-input js-rib-field-visible" data-field-id="${escape(field.id)}"${visible ? ' checked' : ''} aria-label="Show ${label}">`
      : '';
    return `<div class="rib-label-row${customizeClass}" data-field-id="${escape(field.id)}">${checkbox}<label id="${labelId}" for="ribCurrent_${escape(field.id)}">${label}</label>${textResize}${chart}</div>`;
  }

  function clearFieldRowHighlight() {
    qs('reviewInstanceBookModal')?.querySelectorAll('.rib-field--row-highlight')
      .forEach((el) => el.classList.remove('rib-field--row-highlight'));
  }

  function highlightFieldRow(fieldId) {
    if (!fieldId) return;
    clearFieldRowHighlight();
    const modal = qs('reviewInstanceBookModal');
    if (!modal) return;
    modal.querySelectorAll('.rib-label-row[data-field-id]').forEach((el) => {
      if (el.dataset.fieldId === fieldId) el.classList.add('rib-field--row-highlight');
    });
    modal.querySelectorAll('.rib-matrix-scroll [data-field-id]').forEach((control) => {
      if (control.dataset.fieldId !== fieldId) return;
      control.closest('.rib-field')?.classList.add('rib-field--row-highlight');
    });
  }

  function resolveFieldValue(field, answers, current) {
    if (current && field.sharedAcrossStudents && !field.readOnly && !field.calculated) {
      return field.value;
    }
    return Object.prototype.hasOwnProperty.call(answers, field.id) ? answers[field.id] : field.value;
  }

  function renderMatrixLabels(fields) {
    const host = qs('ribMatrixLabelRows');
    if (!host) return;
    host.innerHTML = (Array.isArray(fields) ? fields : []).map((field) => labelRowHtml(field)).join('');
    scheduleMatrixLayout();
  }

  function forwardLabelColumnWheel(event) {
    const scroll = qs('ribMatrixScroll');
    if (!scroll || !event) return;
    scroll.scrollTop += event.deltaY;
    syncLabelColumnScroll();
    event.preventDefault();
  }

  let matrixLayoutFrame = 0;

  function syncLabelColumnScroll() {
    const scroll = qs('ribMatrixScroll');
    const rows = qs('ribMatrixLabelRows');
    if (!scroll || !rows) return;
    const top = scroll.scrollTop || 0;
    rows.style.transform = top ? `translateY(-${top}px)` : '';
  }

  function syncMatrixRowHeights() {
    const labelRows = qs('ribMatrixLabelRows') ? [...qs('ribMatrixLabelRows').children] : [];
    const scroll = qs('ribMatrixScroll');
    if (!labelRows.length || !scroll) return;

    labelRows.forEach((row) => { row.style.minHeight = ''; });
    scroll.querySelectorAll('.rib-field-list > .rib-field').forEach((cell) => { cell.style.minHeight = ''; });

    labelRows.forEach((labelRow, index) => {
      const cells = [];
      scroll.querySelectorAll('.rib-field-list').forEach((list) => {
        const cell = list.children[index];
        if (cell?.classList?.contains('rib-field')) cells.push(cell);
      });
      if (!cells.length) return;
      const heights = [labelRow.offsetHeight, ...cells.map((cell) => cell.offsetHeight)];
      const maxHeight = Math.max(...heights);
      const px = `${Math.ceil(maxHeight)}px`;
      labelRow.style.minHeight = px;
      cells.forEach((cell) => { cell.style.minHeight = px; });
    });
    syncLabelColumnScroll();
  }

  function scheduleMatrixLayout() {
    if (matrixLayoutFrame) global.cancelAnimationFrame(matrixLayoutFrame);
    matrixLayoutFrame = global.requestAnimationFrame(() => {
      matrixLayoutFrame = 0;
      syncMatrixRowHeights();
    });
  }

  function matrixScrollGapPx(scroll) {
    if (!scroll) return 8;
    const gap = global.getComputedStyle(scroll).columnGap || global.getComputedStyle(scroll).gap;
    const parsed = parseFloat(gap);
    return Number.isFinite(parsed) ? parsed : 8;
  }

  function matrixReportCount() {
    return qs('ribMatrixScroll')?.querySelectorAll('.rib-report').length || 0;
  }

  function matrixScrollInnerWidth(scroll) {
    if (!scroll) return 0;
    const style = global.getComputedStyle(scroll);
    const pad = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
    return Math.max(0, scroll.clientWidth - pad);
  }

  function focusMatrixReportColumn(priorOffset) {
    const scroll = qs('ribMatrixScroll');
    if (!scroll || !priorOffset) return;
    const target = scroll.querySelector(`.rib-report[data-prior-offset="${priorOffset}"]`);
    if (!target) return;
    target.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'end' });
    global.requestAnimationFrame(() => syncLabelColumnScroll());
  }

  function updateMatrixColumnLayout(options = {}) {
    const matrix = qs('ribTimeline');
    const scroll = qs('ribMatrixScroll');
    if (!matrix || !scroll) return;

    const innerWidth = matrixScrollInnerWidth(scroll);
    if (innerWidth <= 0) return;

    const gap = matrixScrollGapPx(scroll);
    const reportCount = matrixReportCount();

    let targetVisible = 1;
    for (let slots = MATRIX_MAX_VISIBLE_COLUMNS; slots >= 1; slots -= 1) {
      const widthPer = (innerWidth - (slots - 1) * gap) / slots;
      if (widthPer >= MATRIX_MIN_COLUMN_WIDTH) {
        targetVisible = slots;
        break;
      }
    }

    const slotCount = reportCount > targetVisible
      ? targetVisible
      : Math.max(1, Math.min(targetVisible, reportCount || 1));
    const columnWidth = Math.max(
      MATRIX_MIN_COLUMN_WIDTH,
      Math.floor((innerWidth - Math.max(0, slotCount - 1) * gap) / slotCount)
    );

    matrix.style.setProperty('--rib-report-width', `${columnWidth}px`);

    if (options.focusPriorOffset) focusMatrixReportColumn(options.focusPriorOffset);
  }

  function scheduleMatrixColumnLayout(options = {}) {
    pendingColumnLayoutOptions = { ...(pendingColumnLayoutOptions || {}), ...(options || {}) };
    if (matrixColumnLayoutFrame) global.cancelAnimationFrame(matrixColumnLayoutFrame);
    matrixColumnLayoutFrame = global.requestAnimationFrame(() => {
      matrixColumnLayoutFrame = 0;
      const next = pendingColumnLayoutOptions || {};
      pendingColumnLayoutOptions = null;
      updateMatrixColumnLayout(next);
      scheduleMatrixLayout();
      if (expandedTextFieldIds.size) scheduleExpandedTextSync();
    });
  }

  function renderCurrentValueColumn(fields, answers) {
    const host = qs('ribMainForm');
    if (!host) return;
    host.innerHTML = fields.map((field) => fieldControlHtml(
      field,
      resolveFieldValue(field, answers, true),
      'ribCurrent',
      true
    )).join('');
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
    const lockReason = pageDetail.sharedFieldsLockReason || book?.sharedFieldsLockReason;
    if ((pageDetail.sharedFieldsEditable ?? book?.sharedFieldsEditable) === false && lockReason) {
      parts.push(lockReason);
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

  function readControl(input) {
    if (input.type === 'checkbox') return input.checked;
    if (input.type === 'number') return numeric(input.value) ?? input.value;
    return input.value;
  }

  function readCurrentValues() {
    const rawAnswers = pageDetail?.calculationAnswers || {};
    return new Map(Array.from(qs('ribMainForm').querySelectorAll('.js-rib-input'), (input) => {
      const { fieldId } = input.dataset;
      const value = readControl(input);
      const rawValue = (input.readOnly || input.disabled) && Object.hasOwn(rawAnswers, fieldId)
        ? rawAnswers[fieldId]
        : value;
      return [fieldId, { value, rawValue }];
    }));
  }

  function numericValues(fieldValue) {
    return {
      displayed: numeric(fieldValue?.value),
      raw: numeric(fieldValue && Object.hasOwn(fieldValue, 'rawValue') ? fieldValue.rawValue : fieldValue?.value)
    };
  }

  function compareWithCurrent(current, earlier) {
    if (!displayValue(current?.value).trim() || !displayValue(earlier?.value).trim()) return '';
    const currentNumbers = numericValues(current);
    const earlierNumbers = numericValues(earlier);
    const basis = currentNumbers.displayed !== null && earlierNumbers.displayed !== null ? 'displayed' : 'raw';
    const reference = currentNumbers[basis];
    const comparison = earlierNumbers[basis];
    if (reference === null || comparison === null || comparison === reference) return '';
    return comparison > reference ? 'higher' : 'lower';
  }

  function updateComparisonHighlights() {
    const current = readCurrentValues();
    const comparableIds = new Set(currentFields()
      .filter((field) => field.type === 'number' || (field.type === 'text' && field.conversionRule?.applyOnReadOnlyDisplay))
      .map((field) => field.id));
    qs('ribMatrixScroll')?.querySelectorAll('[data-prior-offset]').forEach((card) => {
      const snapshot = previousByOffset.get(Number(card.dataset.priorOffset));
      const prior = new Map((snapshot?.readOnlyFields || []).map((field) => [field.id, field]));
      card.querySelectorAll('[data-field-id]').forEach((control) => {
        const { fieldId } = control.dataset;
        if (!comparableIds.has(fieldId)) return;
        const comparison = compareWithCurrent(current.get(fieldId), prior.get(fieldId));
        if (comparison) {
          control.dataset.comparison = comparison;
          const description = comparison === 'higher' ? 'Higher than current report' : 'Lower than current report';
          control.title = description;
          control.setAttribute('aria-description', description);
        } else {
          delete control.dataset.comparison;
          control.removeAttribute('title');
          control.removeAttribute('aria-description');
        }
      });
    });
  }

  function collectAnswersFromDom() {
    const answers = Object.create(null);
    const sharedAnswers = Object.create(null);
    qs('ribMainForm')?.querySelectorAll('.js-rib-input').forEach((input) => {
      if (input.disabled || input.readOnly) return;
      const target = input.dataset.shared === '1' ? sharedAnswers : answers;
      target[input.dataset.fieldId] = readControl(input);
    });
    return { answers, sharedAnswers };
  }

  function recalculateCurrent() {
    const api = global.SchoolReportCalculatedFields;
    if (!pageDetail?.canEdit || !api?.prepareReportAnswersForUI) return;
    const scope = pageDetail.snapshotComputationFieldIds || book?.snapshotComputationFieldIds || [];
    const fields = currentFields().filter((field) => !scope.length || scope.includes(field.id));
    const { answers, sharedAnswers } = collectAnswersFromDom();
    const mergedAnswers = api.mergeEditableAnswersIntoCalculation({
      fields,
      calculationAnswers: pageDetail.calculationAnswers || pageDetail.answers,
      editableAnswers: { ...answers, ...sharedAnswers }
    });
    const prepared = api.prepareReportAnswersForUI({
      fields,
      answers: mergedAnswers,
      prefill: pageDetail.calculationPrefill || {}
    });
    pageDetail.calculationAnswers = prepared.calculationAnswers;
    pageDetail.answers = { ...pageDetail.answers, ...prepared.displayAnswers };
    const calculatedFields = new Map(fields.filter((field) => field.calculated
      || api.shouldApplyReadOnlyDisplayConversion(field)).map((field) => [field.id, field]));
    qs('ribMainForm')?.querySelectorAll('.js-rib-input').forEach((input) => {
      const field = calculatedFields.get(input.dataset.fieldId);
      if (!field) return;
      const value = prepared.displayAnswers[field.id];
      if (input.type === 'checkbox') {
        input.checked = value === true || String(value).toLowerCase() === 'true';
        return;
      }
      // Keep formatted calculated output readable if it is not valid for a typed input.
      if (input.tagName === 'INPUT' && (field.type === 'number' || field.type === 'date')) {
        const valid = field.type === 'number' ? numeric(value) !== null : /^\d{4}-\d{2}-\d{2}$/.test(displayValue(value));
        input.type = valid ? field.type : 'text';
      }
      if (input.tagName === 'SELECT' && !Array.from(input.options).some((option) => option.value === displayValue(value))) {
        input.add(new Option(displayValue(value), displayValue(value)));
      }
      input.value = displayValue(value);
    });
  }

  function visiblePreviousCount() {
    return Math.max(1, Number(qs('ribPreviousCount')?.value) || 1);
  }

  function visiblePrevious() {
    const periods = [];
    for (let offset = 1; offset <= visiblePreviousCount(); offset += 1) {
      const snapshot = previousByOffset.get(offset);
      if (snapshot?.hasPeriod === false && offset > 1) break;
      periods.push({ offset, snapshot });
      if (snapshot?.hasPeriod === false || snapshot?.error) break;
    }
    return periods;
  }

  function renderPreviousPane() {
    const host = qs('ribPreviousPane');
    if (!host) return;
    const current = fieldsForMatrixDisplay();
    const visible = visiblePrevious();
    host.innerHTML = visible.map(({ offset, snapshot }) => {
      const header = `<div class="rib-report-head">${periodHeaderHtml(snapshot?.periodLabel, snapshot?.status)}</div>`;
      let fieldsHtml;
      if (snapshot?.found) {
        const priorFields = new Map((snapshot.readOnlyFields || []).map((field) => [field.id, field]));
        const fields = current.map((field) => ({
          ...field,
          options: priorFields.get(field.id)?.options?.length ? priorFields.get(field.id).options : field.options
        }));
        const answers = Object.fromEntries((snapshot.readOnlyFields || []).map((field) => [field.id, field.value]));
        fieldsHtml = fields.map((field) => fieldControlHtml(field, answers[field.id], `ribPrior${offset}`, false)).join('');
      } else {
        const message = snapshot?.error || snapshot?.message || 'Loading report…';
        const rowCount = Math.max(1, current.length);
        fieldsHtml = `<div class="rib-field rib-field--value" style="min-height:${rowCount * 2.85}rem"><p class="small text-muted mb-0 w-100" role="status">${escape(message)}</p></div>`;
      }
      return `<article class="rib-report" data-prior-offset="${offset}" aria-label="${escape(snapshot?.periodLabel || `Earlier report ${offset}`)}">${header}<div class="rib-field-list">${fieldsHtml}</div></article>`;
    }).join('');
    const more = qs('ribBtnLoadMorePrevious');
    const nextSnapshot = previousByOffset.get(visible.length + 1);
    more.disabled = nextSnapshot?.hasPeriod === false
      || visible.some(({ snapshot }) => snapshot?.hasPeriod === false || !snapshot || snapshot.request);
    more.innerHTML = visible.some(({ snapshot }) => snapshot?.error)
      ? '<i class="bi bi-arrow-clockwise me-1" aria-hidden="true"></i>Retry'
      : '<i class="bi bi-clock-history me-1" aria-hidden="true"></i>Load one more';
    updateComparisonHighlights();
    if (!qs('ribFieldChartDialog')?.open) renderFieldChart();
    scheduleMatrixColumnLayout();
    if (expandedTextFieldIds.size) scheduleExpandedTextSync();
  }

  function syncStudentPickerButton() {
    const btn = qs('ribStudentPickBtn');
    const wrap = qs('ribStudentPickWrap');
    if (!btn) return;
    const enabled = studentNavEnabled();
    wrap?.classList.toggle('d-none', !enabled);
    if (!enabled) {
      btn.textContent = 'Choose student…';
      btn.disabled = true;
      return;
    }
    const entry = activeStudentEntry();
    btn.textContent = entry?.studentName || entry?.studentId || 'Choose student…';
    btn.disabled = studentInstanceNav.students.length <= 1;
  }

  function syncTemplateSelect() {
    const select = qs('ribTemplateSelect');
    const wrap = qs('ribTemplateSelectWrap');
    if (!select) return;
    const slots = activeStudentSlots();
    const enabled = studentNavEnabled();
    wrap?.classList.toggle('d-none', !enabled);
    if (!enabled) {
      select.innerHTML = '';
      select.disabled = true;
      return;
    }
    const titleCounts = new Map();
    slots.forEach((slot) => {
      const token = String(slot?.templateTitle || '').trim().toLowerCase();
      if (!token) return;
      titleCounts.set(token, (titleCounts.get(token) || 0) + 1);
    });
    const duplicateTitleKeys = new Set(
      [...titleCounts.entries()].filter(([, count]) => count > 1).map(([token]) => token)
    );
    select.innerHTML = slots.map((slot, index) => {
      const label = escape(templateOptionLabel(slot, duplicateTitleKeys));
      return `<option value="${index}">${label}</option>`;
    }).join('');
    const selectedIndex = slots.findIndex((slot) => slot.slotKey === activeSlotKey);
    suppressTemplateSelectChange = true;
    select.value = String(selectedIndex >= 0 ? selectedIndex : 0);
    select.disabled = slots.length <= 1;
    suppressTemplateSelectChange = false;
    fitHeaderSelectWidth(select);
  }

  function syncClassNameLabel() {
    const el = qs('ribClassName');
    const wrap = qs('ribClassNameWrap');
    if (!el) return;
    const fromBook = String(book?.className || '').trim();
    const fromSlot = String(activeSlot()?.className || '').trim();
    const name = fromBook || fromSlot || '—';
    el.textContent = name;
    wrap?.classList.toggle('d-none', !studentNavEnabled() && !fromBook);
  }

  function syncHeaderNav() {
    syncStudentPickerButton();
    syncTemplateSelect();
    syncClassNameLabel();
    fitHeaderSelects();
  }

  function updatePageChrome() {
    const pages = Array.isArray(book?.pages) ? book.pages : [];
    const meta = currentPageMeta();
    if (studentNavEnabled()) {
      const slots = activeStudentSlots();
      const slotIndex = slots.findIndex((slot) => slot.slotKey === activeSlotKey);
      qs('ribPageLabel').textContent = slots.length
        ? `${(slotIndex >= 0 ? slotIndex : 0) + 1} of ${slots.length}`
        : 'No instances';
    } else {
      const total = pages.length || 0;
      qs('ribPageLabel').textContent = total ? `${pageIndex + 1} of ${total}` : 'No instances';
    }
    syncHeaderNav();
    syncHeaderAside(activeBookContext);
    if (studentNavEnabled()) {
      const slots = activeStudentSlots();
      const slotIndex = slots.findIndex((slot) => slot.slotKey === activeSlotKey);
      qs('ribBtnPrevPage').disabled = slotIndex <= 0;
      qs('ribBtnNextPage').disabled = slotIndex < 0 || slotIndex >= slots.length - 1;
    } else {
      const total = pages.length || 0;
      qs('ribBtnPrevPage').disabled = pageIndex <= 0;
      const canAdvance = pageIndex < total - 1 || assignmentQueueIndex < assignmentQueue.length - 1;
      qs('ribBtnNextPage').disabled = !canAdvance;
    }
    const canSave = !saving && Boolean(book?.assignmentId) && pageDetail?.canEdit && !pageDetail.locked;
    qs('ribBtnSave').disabled = !canSave;
    qs('ribBtnSaveHeader') && (qs('ribBtnSaveHeader').disabled = !canSave);
    let canAdvanceAfterSave = false;
    if (studentNavEnabled()) {
      const slots = activeStudentSlots();
      const slotIndex = slots.findIndex((slot) => slot.slotKey === activeSlotKey);
      canAdvanceAfterSave = slotIndex >= 0 && slotIndex < slots.length - 1;
    } else {
      const total = pages.length || 0;
      canAdvanceAfterSave = pageIndex < total - 1 || assignmentQueueIndex < assignmentQueue.length - 1;
    }
    qs('ribBtnNext').disabled = !canAdvanceAfterSave;
    syncCurrentHeaderActions();
  }

  function renderPageView(options = {}) {
    const scrollSnapshot = options.preserveScroll ? captureMatrixScroll() : null;
    const meta = currentPageMeta();
    const fields = pageDetail ? fieldsForMatrixDisplay() : [];
    const labelFields = pageDetail ? fieldsForLabelRows() : [];
    qs('ribCurrentHeader').innerHTML = periodHeaderHtml(pageDetail?.periodLabel || book?.periodLabel,
      pageDetail?.status || meta?.status, true);
    renderMatrixLabels(labelFields);
    renderCurrentValueColumn(fields, pageDetail?.answers || {});
    renderStatusBanner();
    updatePageChrome();
    renderPreviousPane();
    const timeline = qs('ribMatrixScroll') || qs('ribTimeline');
    if (timeline && !options.preserveScroll) {
      timeline.scrollTop = 0;
      timeline.scrollLeft = 0;
    }
    syncLabelColumnScroll();
    const restoreScroll = () => {
      if (!options.preserveScroll) return;
      restoreMatrixScroll(scrollSnapshot);
    };
    scheduleMatrixColumnLayout();
    if (expandedTextFieldIds.size) scheduleExpandedTextSync(restoreScroll);
    else {
      syncInlineToggleButtons();
      if (options.preserveScroll) {
        global.requestAnimationFrame(() => global.requestAnimationFrame(restoreScroll));
      }
    }
    dirty = false;
  }

  async function loadPageDetail() {
    const meta = currentPageMeta();
    const sourceBook = book;
    setLoading(true);
    try {
      const payload = meta?.instanceId ? await fetchJson(`${API_BASE}/pages/${encodeURIComponent(meta.instanceId)}`) : null;
      if (sourceBook !== book || meta !== currentPageMeta()) return;
      pageDetail = payload?.page || (meta ? { ...meta, isPending: true, status: 'pending' } : null);
      previousByOffset = new Map();
      renderPageView();
    } catch (error) {
      if (sourceBook === book && meta === currentPageMeta()) {
        pageDetail = null;
        previousByOffset = new Map([[1, { hasPeriod: false, message: 'This report could not be loaded.' }]]);
        renderPageView();
      }
      throw error;
    } finally {
      if (sourceBook === book && meta === currentPageMeta()) setLoading(false);
    }
    if (sourceBook === book && meta === currentPageMeta()) {
      await loadVisiblePrevious();
      if (expandedTextFieldIds.size) scheduleExpandedTextSync();
      scheduleExportPlanRefresh();
    }
  }

  function ensurePreviousLoaded(offset) {
    const cache = previousByOffset;
    const entry = cache.get(offset);
    if (entry?.request) return entry.request;
    if (entry && !entry.error) return Promise.resolve(entry);

    const meta = currentPageMeta();
    const instanceId = String(pageDetail?.instanceId || meta?.instanceId || '').trim();
    const params = new URLSearchParams({ offset: String(offset) });
    if (!instanceId) {
      params.set('assignmentId', book?.assignmentId || '');
      params.set('assignmentRowId', book?.assignmentRowId || '');
      params.set('teacherId', book?.teacherId || '');
      params.set('studentId', meta?.studentId || '');
    }
    const route = instanceId ? `/pages/${encodeURIComponent(instanceId)}/previous` : '/previous';
    const request = fetchJson(`${API_BASE}${route}?${params}`).then((payload) => {
      const snapshot = payload.previous || { found: false, hasPeriod: false, message: 'No earlier reports are available.' };
      cache.set(offset, snapshot);
      if (cache === previousByOffset) {
        renderPreviousPane();
        scheduleMatrixColumnLayout({ focusPriorOffset: offset });
      }
      return snapshot;
    }, (error) => {
      const snapshot = { error: error.message || 'Could not load this report.' };
      cache.set(offset, snapshot);
      if (cache === previousByOffset) {
        renderPreviousPane();
        scheduleMatrixColumnLayout({ focusPriorOffset: offset });
      }
      return snapshot;
    });
    cache.set(offset, { request });
    return request;
  }

  async function loadVisiblePrevious() {
    const cache = previousByOffset;
    if (!currentPageMeta()) return;
    renderPreviousPane();
    for (let offset = 1; cache === previousByOffset && offset <= visiblePreviousCount(); offset += 1) {
      const snapshot = await ensurePreviousLoaded(offset);
      if (snapshot?.hasPeriod === false || snapshot?.error) break;
    }
    if (expandedTextFieldIds.size) scheduleExpandedTextSync();
  }

  function chartSeries(fieldId) {
    const values = visiblePrevious().filter(({ snapshot }) => snapshot?.found).reverse().map(({ snapshot }) => ({
      label: periodLabel(snapshot.periodLabel),
      date: snapshot.reportDueDate,
      numbers: numericValues(snapshot.readOnlyFields?.find((field) => field.id === fieldId))
    }));
    values.push({
      label: periodLabel(pageDetail?.periodLabel || book?.periodLabel),
      date: book?.reportDueDate,
      current: true,
      numbers: numericValues(readCurrentValues().get(fieldId))
    });
    const basis = values.some(({ numbers }) => numbers.displayed === null && numbers.raw !== null) ? 'raw' : 'displayed';
    return values.map(({ numbers, ...point }) => ({ ...point, value: numbers[basis] }));
  }

  const chartNumber = new Intl.NumberFormat('en-CA', { maximumSignificantDigits: 6 });
  const CHART_BAR_COLORS = ['#3b82f6', '#8b5cf6', '#06b6d4', '#10b981', '#f59e0b', '#f97316', '#ec4899', '#6366f1'];
  const CHART_LINE_COLOR = '#2563eb';
  const CHART_CURRENT_ACCENT = '#0f172a';

  function setupChartCanvas(canvas) {
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (!width || !height) return null;
    const pixelRatio = global.devicePixelRatio || 1;
    canvas.width = Math.round(width * pixelRatio);
    canvas.height = Math.round(height * pixelRatio);
    const context = canvas.getContext('2d');
    if (!context) return null;
    context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    context.font = '11px system-ui, -apple-system, Segoe UI, sans-serif';
    context.clearRect(0, 0, width, height);
    return { context, width, height };
  }

  function buildChartGeometry(context, width, height, series) {
    const values = series.map((point) => point.value).filter((value) => value !== null);
    if (!values.length) return null;
    const largestValue = Math.max(...values.map(Math.abs));
    const scale = largestValue > Number.MAX_VALUE / 4 ? largestValue : 1;
    const low = Math.min(...values) / scale;
    const high = Math.max(...values) / scale;
    const padding = low === high ? Math.max(Math.abs(low) * 0.12, 1 / scale) : (high - low) * 0.14;
    const desiredStep = Math.max((high - low + 2 * padding) / 4, Number.EPSILON);
    const magnitude = 10 ** Math.floor(Math.log10(desiredStep));
    const multiplier = [1, 2, 2.5, 5, 10].find((value) => value * magnitude >= desiredStep) || 10;
    const step = multiplier * magnitude;
    const firstTick = Math.floor((low - padding) / step);
    const lastTick = Math.ceil((high + padding) / step);
    const minimum = firstTick * step;
    const maximum = lastTick * step;
    const tickLabel = (value) => chartNumber.format(value * scale);
    const left = Math.min(width * 0.35, Math.max(48, context.measureText(tickLabel(minimum)).width + 14,
      context.measureText(tickLabel(maximum)).width + 14));
    const right = width - 12;
    const top = 14;
    const bottom = height - 32;
    const x = (index) => (series.length === 1 ? (left + right) / 2
      : left + (index * (right - left)) / (series.length - 1));
    const y = (value) => bottom - ((value - minimum) / (maximum - minimum)) * (bottom - top);
    return {
      scale,
      left,
      right,
      top,
      bottom,
      minimum,
      maximum,
      firstTick,
      lastTick,
      step,
      tickLabel,
      x,
      y
    };
  }

  function drawChartGrid(context, geom) {
    const { left, right, top, bottom, firstTick, lastTick, step, tickLabel, y } = geom;
    context.strokeStyle = '#e8eef5';
    context.lineWidth = 1;
    context.fillStyle = '#64748b';
    context.textBaseline = 'middle';
    context.textAlign = 'right';
    for (let tick = firstTick; tick <= lastTick; tick += 1) {
      const value = tick * step;
      const tickY = y(value);
      context.beginPath();
      context.moveTo(left, tickY);
      context.lineTo(right, tickY);
      context.stroke();
      context.fillText(tickLabel(value), left - 10, tickY, left - 12);
    }
    context.beginPath();
    context.moveTo(left, top);
    context.lineTo(left, bottom);
    context.stroke();
  }

  function drawChartAxisLabels(context, geom, series) {
    const { left, right, bottom, x } = geom;
    const labelStep = Math.max(1, Math.ceil(series.length / Math.max(2, Math.floor((right - left) / 72))));
    context.fillStyle = '#526277';
    context.font = '10px system-ui, -apple-system, Segoe UI, sans-serif';
    series.forEach((point, index) => {
      const last = index === series.length - 1;
      if (!last && (index % labelStep !== 0 || (index > 0 && series.length - 1 - index < labelStep))) return;
      const label = dateLabel(point.date, { month: 'short', day: 'numeric' }) || String(index + 1);
      context.textAlign = series.length === 1 ? 'center' : index === 0 ? 'left' : last ? 'right' : 'center';
      context.fillText(label, x(index), bottom + 18);
    });
    context.font = '11px system-ui, -apple-system, Segoe UI, sans-serif';
  }

  function barColorForIndex(index, current) {
    if (current) return CHART_CURRENT_ACCENT;
    return CHART_BAR_COLORS[index % CHART_BAR_COLORS.length];
  }

  function drawLineChart(canvas, series) {
    const prepared = setupChartCanvas(canvas);
    if (!prepared) return;
    const { context, width, height } = prepared;
    const geom = buildChartGeometry(context, width, height, series);
    if (!geom) return;
    drawChartGrid(context, geom);
    const points = series.map((point, index) => ({
      index,
      point,
      x: geom.x(index),
      y: point.value === null ? null : geom.y(point.value / geom.scale)
    })).filter((entry) => entry.y !== null);

    if (points.length >= 2) {
      const gradient = context.createLinearGradient(0, geom.top, 0, geom.bottom);
      gradient.addColorStop(0, 'rgba(37, 99, 235, 0.28)');
      gradient.addColorStop(1, 'rgba(37, 99, 235, 0.02)');
      context.beginPath();
      context.moveTo(points[0].x, geom.bottom);
      points.forEach((entry) => context.lineTo(entry.x, entry.y));
      context.lineTo(points[points.length - 1].x, geom.bottom);
      context.closePath();
      context.fillStyle = gradient;
      context.fill();
    }

    context.lineWidth = 2.5;
    context.lineJoin = 'round';
    context.lineCap = 'round';
    context.strokeStyle = CHART_LINE_COLOR;
    context.beginPath();
    points.forEach((entry, index) => {
      if (index === 0) context.moveTo(entry.x, entry.y);
      else context.lineTo(entry.x, entry.y);
    });
    context.stroke();

    points.forEach(({ point, x, y }) => {
      const radius = point.current ? 6 : 5;
      context.fillStyle = '#fff';
      context.beginPath();
      context.arc(x, y, radius + 1.5, 0, 2 * Math.PI);
      context.fill();
      context.fillStyle = point.current ? CHART_CURRENT_ACCENT : CHART_LINE_COLOR;
      context.beginPath();
      context.arc(x, y, radius, 0, 2 * Math.PI);
      context.fill();
    });

    drawChartAxisLabels(context, geom, series);
  }

  function buildBarSeriesLayout(geom, series) {
    const count = Math.max(1, series.length);
    const barGap = 8;
    const plotLeft = geom.left + 12;
    const plotRight = geom.right - 8;
    const plotWidth = Math.max(0, plotRight - plotLeft);
    const barWidth = Math.max(16, Math.floor((plotWidth - barGap * (count - 1)) / count));
    const clusterWidth = count * barWidth + barGap * (count - 1);
    const clusterStart = plotLeft + Math.max(0, (plotWidth - clusterWidth) / 2);
    return {
      barWidth,
      barGap,
      barLeft: (index) => clusterStart + index * (barWidth + barGap),
      barCenter: (index) => clusterStart + index * (barWidth + barGap) + barWidth / 2
    };
  }

  function drawBarAxisLabels(context, geom, series, layout) {
    context.fillStyle = '#526277';
    context.font = '10px system-ui, -apple-system, Segoe UI, sans-serif';
    const labelStep = Math.max(1, Math.ceil(series.length / Math.max(2, Math.floor((geom.right - geom.left) / 72))));
    series.forEach((point, index) => {
      const last = index === series.length - 1;
      if (!last && (index % labelStep !== 0 || (index > 0 && series.length - 1 - index < labelStep))) return;
      const label = dateLabel(point.date, { month: 'short', day: 'numeric' }) || String(index + 1);
      context.textAlign = 'center';
      context.fillText(label, layout.barCenter(index), geom.bottom + 18);
    });
    context.font = '11px system-ui, -apple-system, Segoe UI, sans-serif';
  }

  function drawBarChart(canvas, series) {
    const prepared = setupChartCanvas(canvas);
    if (!prepared) return;
    const { context, width, height } = prepared;
    const geom = buildChartGeometry(context, width, height, series);
    if (!geom) return;
    drawChartGrid(context, geom);
    const layout = buildBarSeriesLayout(geom, series);
    const baseline = geom.y(geom.minimum);

    series.forEach((point, index) => {
      if (point.value === null) return;
      const left = layout.barLeft(index);
      const valueY = geom.y(point.value / geom.scale);
      const barTop = Math.min(valueY, baseline);
      const barHeight = Math.max(2, Math.abs(baseline - valueY));
      const radius = Math.min(5, layout.barWidth / 3);
      const color = barColorForIndex(index, point.current);

      context.fillStyle = color;
      context.beginPath();
      if (typeof context.roundRect === 'function') {
        context.roundRect(left, barTop, layout.barWidth, barHeight, [radius, radius, 0, 0]);
      } else {
        context.rect(left, barTop, layout.barWidth, barHeight);
      }
      context.fill();

      if (point.current) {
        context.strokeStyle = '#fbbf24';
        context.lineWidth = 2;
        context.stroke();
      }
    });

    drawBarAxisLabels(context, geom, series, layout);
  }

  function drawChart(canvas, series, chartType = 'line') {
    if (chartType === 'bar') drawBarChart(canvas, series);
    else drawLineChart(canvas, series);
  }

  function setChartTypeButtons(chartType) {
    const lineBtn = qs('ribFieldChartLine');
    const barBtn = qs('ribFieldChartBar');
    const isBar = chartType === 'bar';
    lineBtn?.classList.toggle('active', !isBar);
    barBtn?.classList.toggle('active', isBar);
    lineBtn?.setAttribute('aria-pressed', isBar ? 'false' : 'true');
    barBtn?.setAttribute('aria-pressed', isBar ? 'true' : 'false');
  }

  function renderFieldChart() {
    const dialog = qs('ribFieldChartDialog');
    if (!dialog?.open || !dialog.dataset.fieldId) return;
    const series = chartSeries(dialog.dataset.fieldId);
    const canvas = qs('ribFieldChartCanvas');
    const hasValues = series.some((point) => point.value !== null);
    canvas.classList.toggle('d-none', !hasValues);
    qs('ribFieldChartEmpty').classList.toggle('d-none', hasValues);
    qs('ribFieldChartValues').querySelector('tbody').innerHTML = series.map((point) =>
      `<tr><th scope="row">${escape(point.label || 'Reporting period')}${point.current ? ' (current)' : ''}</th><td class="text-end">${point.value === null ? '—' : escape(chartNumber.format(point.value))}</td></tr>`
    ).join('');
    const chartType = dialog.dataset.chartType === 'bar' ? 'bar' : 'line';
    setChartTypeButtons(chartType);
    if (hasValues) drawChart(canvas, series, chartType);
  }

  function mountTextFieldDialog() {
    const dialog = qs('ribTextFieldDialog');
    if (!dialog || textFieldDialogMounted) return;
    if (dialog.parentElement !== document.body) {
      document.body.appendChild(dialog);
    }
    textFieldDialogMounted = true;
    const editor = qs('ribTextFieldEditor');
    const reader = qs('ribTextFieldReader');
    const closeDialog = () => {
      if (dialog.open) dialog.close();
    };
    dialog.addEventListener('close', () => {
      activeTextFieldControl = null;
      delete dialog.dataset.textTarget;
    });
    qs('ribTextFieldClose')?.addEventListener('click', closeDialog);
    qs('ribTextFieldCancel')?.addEventListener('click', closeDialog);
    qs('ribTextFieldApply')?.addEventListener('click', () => {
      const source = activeTextFieldControl;
      if (!source || source.readOnly || source.disabled) {
        closeDialog();
        return;
      }
      if (editor) {
        source.value = editor.value;
        syncTextPreviewButton(source);
        source.dispatchEvent(new Event('input', { bubbles: true }));
      }
      closeDialog();
    });
    dialog.addEventListener('keydown', (event) => event.stopPropagation());
    reader?.addEventListener('keydown', (event) => event.stopPropagation());
    editor?.addEventListener('keydown', (event) => event.stopPropagation());
  }

  function openTextFieldDialog(controlId) {
    mountTextFieldDialog();
    const source = document.getElementById(String(controlId || '').trim());
    const dialog = qs('ribTextFieldDialog');
    if (!source || !dialog || source.tagName !== 'TEXTAREA') return;
    const fieldId = source.dataset.fieldId || '';
    const labelField = currentFields().find((field) => field.id === fieldId);
    const label = labelField?.label || fieldId || 'Text field';
    const readonly = source.readOnly || source.disabled;
    const editor = qs('ribTextFieldEditor');
    const reader = qs('ribTextFieldReader');
    const applyBtn = qs('ribTextFieldApply');
    const cancelBtn = qs('ribTextFieldCancel');
    activeTextFieldControl = source;
    dialog.dataset.textTarget = source.id;
    qs('ribTextFieldTitle').textContent = label;
    if (readonly) {
      editor?.classList.add('d-none');
      reader?.classList.remove('d-none');
      if (reader) reader.textContent = source.value || '—';
      applyBtn?.classList.add('d-none');
      if (cancelBtn) cancelBtn.textContent = 'Close';
    } else {
      editor?.classList.remove('d-none');
      reader?.classList.add('d-none');
      if (editor) {
        editor.value = source.value;
        editor.readOnly = false;
        editor.disabled = false;
      }
      applyBtn?.classList.remove('d-none');
      if (cancelBtn) cancelBtn.textContent = 'Cancel';
    }
    if (!dialog.open) dialog.showModal();
    (readonly ? reader : editor)?.focus();
  }

  function mountChartDialog() {
    const dialog = qs('ribFieldChartDialog');
    if (!dialog || chartDialogMounted) return;
    if (dialog.parentElement !== document.body) {
      document.body.appendChild(dialog);
    }
    chartDialogMounted = true;
    dialog.addEventListener('close', () => {
      delete dialog.dataset.fieldId;
      dialog.dataset.chartType = 'line';
    });
    qs('ribFieldChartClose')?.addEventListener('click', () => {
      if (dialog.open) dialog.close();
    });
    qs('ribFieldChartLine')?.addEventListener('click', () => {
      dialog.dataset.chartType = 'line';
      renderFieldChart();
    });
    qs('ribFieldChartBar')?.addEventListener('click', () => {
      dialog.dataset.chartType = 'bar';
      renderFieldChart();
    });
  }

  function openFieldChart(fieldId) {
    mountChartDialog();
    const field = currentFields().find((item) => item.id === fieldId && item.type === 'number');
    const dialog = qs('ribFieldChartDialog');
    if (!field || !dialog) return;
    dialog.dataset.fieldId = fieldId;
    dialog.dataset.chartType = 'line';
    qs('ribFieldChartTitle').textContent = field.label || field.id;
    if (!dialog.open) dialog.showModal();
    renderFieldChart();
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
    await openBook(assignmentQueue[assignmentQueueIndex], {
      internalAdvance: true,
      studentInstanceNav,
      keepQueue: true
    });
    return true;
  }

  async function applySlot(slot, options = {}) {
    if (!slot?.assignmentId) return;
    activeStudentId = cleanId(slot.studentId);
    activeSlotKey = cleanId(slot.slotKey) || slotKeyFromSlot(slot);
    const context = {
      assignmentId: slot.assignmentId,
      assignmentRowId: slot.assignmentRowId,
      teacherId: slot.teacherId,
      className: slot.className,
      templateTitle: slot.templateTitle,
      periodLabel: slot.periodLabel
    };
    await openBook(context, {
      internalAdvance: Boolean(options.internalAdvance),
      keepQueue: true,
      studentInstanceNav,
      targetStudentId: cleanId(slot.studentId),
      skipNavReinit: true
    });
  }

  async function goToSlotIndex(nextSlotIndex) {
    if (saving || opening) return;
    const slots = activeStudentSlots();
    if (!slots.length) return;
    if (nextSlotIndex < 0) return;
    if (nextSlotIndex >= slots.length) {
      showMessage({ icon: 'info', message: 'End of reports for this student.' });
      return;
    }
    const currentIndex = slots.findIndex((slot) => slot.slotKey === activeSlotKey);
    if (nextSlotIndex === currentIndex) return;
    if (!(await confirmDiscardIfDirty())) {
      syncTemplateSelect();
      return;
    }
    await applySlot(slots[nextSlotIndex], { internalAdvance: true });
  }

  async function goToPage(nextIndex) {
    if (saving || opening || !qs('ribLoading')?.classList.contains('d-none')) return;
    if (studentNavEnabled()) {
      const slots = activeStudentSlots();
      const currentSlotIndex = slots.findIndex((slot) => slot.slotKey === activeSlotKey);
      let targetSlotIndex = currentSlotIndex;
      if (nextIndex > pageIndex) targetSlotIndex = currentSlotIndex + 1;
      else if (nextIndex < pageIndex) targetSlotIndex = currentSlotIndex - 1;
      await goToSlotIndex(targetSlotIndex);
      return;
    }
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

  async function selectStudentById(studentId) {
    const id = cleanId(studentId);
    const entry = findStudentEntry(id);
    if (!entry || !entry.slots.length) return;
    if (id === activeStudentId && entry.slots.some((slot) => slot.slotKey === activeSlotKey)) {
      getStudentPickModal()?.hide();
      return;
    }
    if (!(await confirmDiscardIfDirty())) return;
    getStudentPickModal()?.hide();
    activeStudentId = id;
    activeSlotKey = cleanId(entry.slots[0]?.slotKey) || slotKeyFromSlot(entry.slots[0]);
    await applySlot(entry.slots[0], { internalAdvance: true });
  }

  async function saveCurrent({ goNext = false } = {}) {
    const meta = currentPageMeta();
    if (saving || !book?.assignmentId || !meta || !pageDetail?.canEdit || pageDetail.locked) return;
    const sourceBook = book;
    const scrollSnapshot = captureMatrixScroll();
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
      assignmentId: book.assignmentId,
      assignmentRowId: book.assignmentRowId || '',
      teacherId: book.teacherId || '',
      studentId: meta.studentId || pageDetail?.studentId || '',
      submitAction: 'save',
      answers,
      sharedAnswers,
      limitedScope: Boolean(pageDetail.limitedScope),
      instanceId: pageDetail.instanceId || meta.instanceId || '',
      actionStateId: stateId
    };
    saving = true;
    updatePageChrome();
    try {
      await withSaveWaiting(async () => {
        const res = await fetch(`${API_BASE}/save`, {
          method: 'POST',
          headers,
          credentials: 'same-origin',
          body: JSON.stringify(body)
        });
        const payload = await res.json().catch(() => ({}));
        if (sourceBook !== book) return;
        if (!res.ok || payload.status === 'error') {
          const extra = payload.validation ? ` (${Number(payload.validation.errorCount || 0)} error(s))` : '';
          throw new Error((payload.message || 'Save failed.') + extra);
        }
        dirty = false;
        if (payload.actionStateId && ctx) ctx.actionStateId = String(payload.actionStateId);
        applySaveResult(payload);
        const icon = Number(payload.validation?.errorCount || 0) > 0 ? 'warning' : 'success';
        showMessage({ icon, message: payload.message || 'Report saved.' });
      });
    } finally {
      if (sourceBook === book) {
        saving = false;
        updatePageChrome();
        restoreMatrixScroll(scrollSnapshot);
      }
    }
    if (goNext && sourceBook === book) await goToPage(pageIndex + 1);
  }

  function syncHeaderAside(context) {
    const queueSize = assignmentQueue.length;
    const assignmentText = queueSize ? `${assignmentQueueIndex + 1} of ${queueSize}` : '';
    const periodText = periodLabel(
      pageDetail?.periodLabel || book?.periodLabel || context?.periodLabel || ''
    );
    const assignmentEl = qs('ribHeaderAssignment');
    const periodEl = qs('ribHeaderPeriod');
    if (assignmentEl) assignmentEl.textContent = assignmentText || '—';
    if (periodEl) periodEl.textContent = periodText || '—';
    const teacherText = String(book?.teacherName || '').trim();
    const teacherEl = qs('ribPageTeacher');
    if (teacherEl) teacherEl.textContent = teacherText || '—';
    qs('ribPageTeacherWrap')?.classList.toggle('d-none', !teacherText);
    qs('ribHeaderAssignmentBlock')?.classList.toggle('d-none', !assignmentText);
    qs('ribHeaderPeriodBlock')?.classList.toggle('d-none', !periodText);
  }

  function renderHeader(context) {
    syncHeaderNav();
    syncHeaderAside(context);
    fitHeaderSelects();
  }

  async function openBook(context, options = {}) {
    if (opening && !options.internalAdvance) return;
    opening = true;
    activeBookContext = context;
    if (options.reviewPeriod && typeof options.reviewPeriod === 'object') {
      reviewPeriod = {
        startDate: cleanId(options.reviewPeriod.startDate),
        endDate: cleanId(options.reviewPeriod.endDate)
      };
    }
    if (options.studentInstanceNav && !options.skipNavReinit) {
      studentInstanceNav = normalizeStudentInstanceNav(options.studentInstanceNav);
    }
    if (!options.internalAdvance) {
      setFieldCustomizeMode(false, { render: false });
      if (Array.isArray(options.queue) && options.queue.length) {
        assignmentQueue = options.queue;
        assignmentQueueIndex = Number.isFinite(options.queueStartIndex) ? options.queueStartIndex : 0;
      } else if (!options.keepQueue) {
        assignmentQueue = [];
        assignmentQueueIndex = 0;
      }
      if (studentNavEnabled()) {
        const initialSlot = resolveInitialSlotFromContext(context, studentInstanceNav, options.initialSlot);
        if (initialSlot) {
          activeStudentId = cleanId(initialSlot.studentId);
          activeSlotKey = cleanId(initialSlot.slotKey) || slotKeyFromSlot(initialSlot);
        }
      }
      getModal()?.show();
    } else if (options.keepQueue && Array.isArray(options.queue) && options.queue.length) {
      assignmentQueue = options.queue;
      if (Number.isFinite(options.queueStartIndex)) {
        assignmentQueueIndex = options.queueStartIndex;
      }
    }
    setLoading(true);
    renderHeader(context);
    resetPageState();
    if (options.studentInstanceNav && !options.skipNavReinit) {
      studentInstanceNav = normalizeStudentInstanceNav(options.studentInstanceNav);
    }
    if (studentNavEnabled() && activeStudentId) {
      const current = findStudentEntry(activeStudentId);
      if (current && !activeSlotKey && current.slots[0]) {
        activeSlotKey = cleanId(current.slots[0].slotKey) || slotKeyFromSlot(current.slots[0]);
      }
    }
    opening = true;
    const targetStudentId = cleanId(options.targetStudentId || activeStudentId);
    try {
      const params = new URLSearchParams({
        assignmentId: String(context.assignmentId || '').trim(),
        assignmentRowId: String(context.assignmentRowId || '').trim(),
        teacherId: String(context.teacherId || '').trim()
      });
      const payload = await fetchJson(`${API_BASE}?${params.toString()}`);
      if (context !== activeBookContext) return;
      book = payload.book || null;
      pageIndex = targetStudentId ? resolvePageIndexForStudent(targetStudentId) : 0;
      await loadFieldPreferences(book?.templateId);
      if (context !== activeBookContext) return;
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
        qs('ribContent').classList.add('d-none');
        updatePageChrome();
        return;
      }
      applyDefaultReviewInstancePreviousCount();
      await loadPageDetail();
    } catch (error) {
      if (context === activeBookContext) {
        setLoading(false);
        if (!pageDetail) qs('ribContent').classList.add('d-none');
        updatePageChrome();
        showMessage({ icon: 'error', message: error.message || 'Could not open instance review.' });
      }
    } finally {
      if (context === activeBookContext) opening = false;
    }
  }

  function openQueue(contexts, options = {}) {
    const nav = options.studentInstanceNav ? normalizeStudentInstanceNav(options.studentInstanceNav) : studentInstanceNav;
    const firstSlot = nav.students[0]?.slots?.[0] || null;
    if (firstSlot) {
      const context = {
        assignmentId: firstSlot.assignmentId,
        assignmentRowId: firstSlot.assignmentRowId,
        teacherId: firstSlot.teacherId,
        className: firstSlot.className,
        templateTitle: firstSlot.templateTitle,
        periodLabel: firstSlot.periodLabel
      };
      openBook(context, {
        queue: Array.isArray(contexts) ? contexts.filter(Boolean) : [],
        queueStartIndex: 0,
        studentInstanceNav: nav,
        initialSlot: firstSlot,
        reviewPeriod: options.reviewPeriod
      });
      return;
    }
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
    applyDefaultReviewInstancePreviousCount();

    const handleInput = (event) => {
      const input = event.target.closest('.js-rib-input');
      if (!input || input.disabled || input.readOnly) return;
      dirty = true;
      if (input.dataset.fieldId && expandedTextFieldIds.has(input.dataset.fieldId) && input.classList.contains('rib-text-inline')) {
        syncExpandedTextareaHeights([input.dataset.fieldId]);
      }
      recalculateCurrent();
      updateComparisonHighlights();
    };
    qs('ribMainForm')?.addEventListener('input', handleInput);
    qs('ribMainForm')?.addEventListener('submit', (event) => event.preventDefault());
    document.addEventListener('click', (event) => {
      const modalEl = qs('reviewInstanceBookModal');
      if (!modalEl?.classList.contains('show')) return;
      const textButton = event.target.closest('.js-rib-text-expand');
      if (textButton && modalEl.contains(textButton)) {
        openTextFieldDialog(textButton.dataset.textTarget);
        return;
      }
      const button = event.target.closest('.js-rib-chart');
      if (!button || !modalEl.contains(button)) return;
      openFieldChart(button.dataset.chartField);
    });
    qs('ribFieldChartDialog')?.addEventListener('keydown', (event) => event.stopPropagation());
    global.addEventListener('resize', renderFieldChart);

    qs('ribStudentPickBtn')?.addEventListener('click', () => {
      openStudentPickModal();
    });
    qs('ribStudentPickSearch')?.addEventListener('input', (event) => {
      renderStudentPickList(event.target?.value || '');
    });
    qs('ribStudentPickList')?.addEventListener('click', (event) => {
      const item = event.target.closest('[data-student-id]');
      if (!item) return;
      selectStudentById(item.dataset.studentId).catch((error) => {
        showMessage({ icon: 'error', message: error.message || 'Could not change student.' });
      });
    });
    qs('ribTemplateSelect')?.addEventListener('change', () => {
      if (suppressTemplateSelectChange) return;
      const slots = activeStudentSlots();
      const pick = Number(qs('ribTemplateSelect')?.value);
      if (!Number.isFinite(pick) || !slots[pick]) return;
      const slot = slots[pick];
      if (slot.slotKey === activeSlotKey) return;
      confirmDiscardIfDirty().then((ok) => {
        if (!ok) {
          syncTemplateSelect();
          return;
        }
        applySlot(slot, { internalAdvance: true }).catch((error) => {
          showMessage({ icon: 'error', message: error.message || 'Could not change report.' });
        });
      });
    });
    qs('ribMatrixLabelRows')?.addEventListener('mouseover', (event) => {
      const row = event.target.closest('.rib-label-row[data-field-id]');
      if (!row) return;
      highlightFieldRow(row.dataset.fieldId);
    });
    qs('ribMatrixLabelRows')?.addEventListener('mouseleave', () => {
      clearFieldRowHighlight();
    });
    qs('ribMatrixLabelRows')?.addEventListener('click', (event) => {
      const toggle = event.target.closest('.js-rib-text-inline-toggle');
      if (!toggle) return;
      event.preventDefault();
      toggleTextFieldInlineExpand(toggle.dataset.textField);
    });
    qs('ribMatrixScroll')?.addEventListener('scroll', () => {
      syncLabelColumnScroll();
    }, { passive: true });
    qs('ribMatrixLabels')?.addEventListener('wheel', forwardLabelColumnWheel, { passive: false });
    qs('ribMatrixLabelScroll')?.addEventListener('wheel', forwardLabelColumnWheel, { passive: false });
    qs('ribFieldCustomizeBtn')?.addEventListener('click', () => {
      setFieldCustomizeMode(!fieldCustomizeMode);
    });
    qs('ribMatrixLabelRows')?.addEventListener('change', (event) => {
      const checkbox = event.target.closest('.js-rib-field-visible');
      if (!checkbox) return;
      const fieldId = String(checkbox.dataset.fieldId || '').trim();
      if (!fieldId) return;
      if (checkbox.checked) hiddenFieldIds.delete(fieldId);
      else hiddenFieldIds.add(fieldId);
      scheduleSaveFieldPreferences();
      renderPageView();
    });
    global.addEventListener('resize', () => {
      scheduleMatrixColumnLayout();
      fitHeaderSelects();
    });
    qs('ribBtnPrevPage')?.addEventListener('click', () => {
      if (studentNavEnabled()) {
        const slots = activeStudentSlots();
        const slotIndex = slots.findIndex((slot) => slot.slotKey === activeSlotKey);
        goToSlotIndex(slotIndex - 1).catch((error) => {
          showMessage({ icon: 'error', message: error.message || 'Could not change report.' });
        });
        return;
      }
      goToPage(pageIndex - 1).catch((error) => {
        showMessage({ icon: 'error', message: error.message || 'Could not change page.' });
      });
    });
    qs('ribBtnNextPage')?.addEventListener('click', () => {
      if (studentNavEnabled()) {
        const slots = activeStudentSlots();
        const slotIndex = slots.findIndex((slot) => slot.slotKey === activeSlotKey);
        goToSlotIndex(slotIndex + 1).catch((error) => {
          showMessage({ icon: 'error', message: error.message || 'Could not change report.' });
        });
        return;
      }
      goToPage(pageIndex + 1).catch((error) => {
        showMessage({ icon: 'error', message: error.message || 'Could not change page.' });
      });
    });
    qs('ribPreviousCount')?.addEventListener('change', loadVisiblePrevious);
    qs('ribBtnLoadMorePrevious')?.addEventListener('click', () => {
      if (!visiblePrevious().some(({ snapshot }) => snapshot?.error)) {
        const select = qs('ribPreviousCount');
        const count = String(visiblePreviousCount() + 1);
        if (!Array.from(select.options).some((option) => option.value === count)) select.add(new Option(count, count));
        select.value = count;
      }
      loadVisiblePrevious();
    });
    qs('ribCurrentHeader')?.addEventListener('click', (event) => {
      if (event.target.closest('#ribBtnSaveHeader')) {
        saveCurrent().catch((error) => showMessage({ icon: 'error', message: error.message || 'Save failed.' }));
      }
    });
    qs('ribOverallTemplateSelect')?.addEventListener('change', () => syncOverallExportControls());
    qs('ribOverallVariantSelect')?.addEventListener('change', () => syncOverallExportControls());
    qs('ribOverallExportMenu')?.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-rib-export-scope="overall"][data-format]');
      if (!btn || btn.classList.contains('disabled')) return;
      event.preventDefault();
      const format = String(btn.dataset.format || '').trim().toLowerCase();
      const target = buildOverallExportTarget(format);
      if (!target) {
        showMessage({ icon: 'warning', message: 'This format is not available for the selected overall report.' });
        return;
      }
      void runRibExport(format, [target]);
    });
    qs('ribBtnSave')?.addEventListener('click', () => {
      saveCurrent().catch((error) => showMessage({ icon: 'error', message: error.message || 'Save failed.' }));
    });
    qs('ribBtnNext')?.addEventListener('click', () => {
      if (studentNavEnabled()) {
        const slots = activeStudentSlots();
        const slotIndex = slots.findIndex((slot) => slot.slotKey === activeSlotKey);
        goToSlotIndex(slotIndex + 1).catch((error) => {
          showMessage({ icon: 'error', message: error.message || 'Could not go to next report.' });
        });
        return;
      }
      goToPage(pageIndex + 1).catch((error) => {
        showMessage({ icon: 'error', message: error.message || 'Could not go to next page.' });
      });
    });

    document.addEventListener('keydown', (event) => {
      const modalEl = qs('reviewInstanceBookModal');
      if (!modalEl || !modalEl.classList.contains('show')) return;
      if (event.target.closest('input, textarea, select, #ribTimeline, #ribFieldChartDialog, #ribTextFieldDialog')) return;
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        if (studentNavEnabled()) {
          const slots = activeStudentSlots();
          const slotIndex = slots.findIndex((slot) => slot.slotKey === activeSlotKey);
          goToSlotIndex(slotIndex - 1).catch(() => {});
        } else {
          goToPage(pageIndex - 1).catch(() => {});
        }
      }
      if (event.key === 'ArrowRight') {
        event.preventDefault();
        if (studentNavEnabled()) {
          const slots = activeStudentSlots();
          const slotIndex = slots.findIndex((slot) => slot.slotKey === activeSlotKey);
          goToSlotIndex(slotIndex + 1).catch(() => {});
        } else {
          goToPage(pageIndex + 1).catch(() => {});
        }
      }
    });
  }

  function init(context) {
    ctx = context && typeof context === 'object' ? context : {};
    mountChartDialog();
    bindEvents();
  }

  global.ReviewInstanceBookModal = { init, open: openBook, openQueue };
})(window);
