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
    return [
      ...(pageDetail?.commonFields || book?.commonFields || []),
      ...(pageDetail?.sharedFields || book?.sharedFields || []),
      ...(pageDetail?.tableFields || book?.tableFields || []),
      ...(pageDetail?.commonFieldsTrailing || book?.commonFieldsTrailing || [])
    ];
  }

  function periodHeaderHtml(period, status, current = false) {
    return [
      `<div class="rib-period-name"${current ? ' id="ribCurrentPeriod"' : ''}>${escape(periodLabel(period) || 'Reporting period')}</div>`,
      '<div class="rib-period-kind">',
      `<span>${current ? 'Current report' : 'Earlier report'}</span>`,
      status ? `<span class="rib-status-pill ${statusPillClass(status)}">${escape(status)}</span>` : '',
      '</div>'
    ].join('');
  }

  function fieldInputHtml(field, value, prefix, current) {
    const id = escape(`${prefix}_${field.id}`);
    const label = escape(field.label || field.id);
    const type = String(field.type || 'text').toLowerCase();
    const readonly = !current || field.readOnly || field.calculated || !pageDetail?.canEdit || pageDetail.locked
      || (field.sharedAcrossStudents && (pageDetail.sharedFieldsEditable ?? book?.sharedFieldsEditable) === false);
    const currentAttrs = current
      ? ` data-shared="${field.sharedAcrossStudents ? '1' : '0'}"`
      : '';
    const controlClass = current ? ' js-rib-input' : '';
    const attributes = `id="${id}" data-field-id="${escape(field.id)}"${currentAttrs}`;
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
    } else if (type === 'textarea' || (type === 'text' && field.fullPageWidth)) {
      control = `<textarea class="form-control form-control-sm${controlClass}" ${attributes} rows="3"${readonly ? ' readonly' : ''}>${escape(textValue)}</textarea>`;
    } else {
      const inputType = type === 'number' || type === 'date' ? type : 'text';
      // A read-only display conversion can return formatted text for a typed field.
      const displayType = readonly && ((type === 'number' && numeric(value) === null)
        || (type === 'date' && !/^\d{4}-\d{2}-\d{2}$/.test(textValue))) ? 'text' : inputType;
      control = `<input type="${displayType}"${displayType === 'number' ? ' step="any"' : ''} class="form-control form-control-sm${controlClass}" ${attributes} value="${escape(textValue)}"${readonly ? ' readonly' : ''}>`;
    }
    const chart = type === 'number'
      ? `<button type="button" class="rib-chart-button js-rib-chart" data-chart-field="${escape(field.id)}" title="Chart ${label}" aria-label="Chart ${label}"><i class="bi bi-graph-up" aria-hidden="true"></i></button>`
      : '';
    return `<div class="rib-field"><div class="rib-field-heading"><label for="${id}">${label}</label>${chart}</div>${control}</div>`;
  }

  function renderFields(host, fields, answers, prefix, current = false) {
    if (!host) return;
    host.innerHTML = fields.map((field) => {
      const value = current && field.sharedAcrossStudents && !field.readOnly && !field.calculated
        ? field.value
        : Object.prototype.hasOwnProperty.call(answers, field.id) ? answers[field.id] : field.value;
      return fieldInputHtml(field, value, prefix, current);
    }).join('');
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
    qs('ribPreviousPane').querySelectorAll('[data-prior-offset]').forEach((card) => {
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
    const current = currentFields();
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
        fieldsHtml = fields.map((field) => fieldInputHtml(field, answers[field.id], `ribPrior${offset}`, false)).join('');
      } else {
        const message = snapshot?.error || snapshot?.message || 'Loading report…';
        fieldsHtml = `<p class="small text-muted p-3 mb-0" role="status">${escape(message)}</p>`;
      }
      return `<article class="rib-report" data-prior-offset="${offset}" aria-label="${escape(snapshot?.periodLabel || `Earlier report ${offset}`)}">${header}<div class="rib-field-list">${fieldsHtml}</div></article>`;
    }).join('');
    const more = qs('ribBtnLoadMorePrevious');
    more.disabled = visible.some(({ snapshot }) => snapshot?.hasPeriod === false || !snapshot || snapshot.request);
    more.innerHTML = visible.some(({ snapshot }) => snapshot?.error)
      ? '<i class="bi bi-arrow-clockwise me-1" aria-hidden="true"></i>Retry'
      : '<i class="bi bi-clock-history me-1" aria-hidden="true"></i>Load one more';
    updateComparisonHighlights();
    renderFieldChart();
  }

  function updatePageChrome() {
    const pages = Array.isArray(book?.pages) ? book.pages : [];
    const total = pages.length || 0;
    const meta = currentPageMeta();
    qs('ribPageLabel').textContent = total ? `${pageIndex + 1} of ${total}` : 'No instances';
    qs('ribBtnPrevPage').disabled = pageIndex <= 0;
    const canAdvance = pageIndex < total - 1 || assignmentQueueIndex < assignmentQueue.length - 1;
    qs('ribBtnNextPage').disabled = !canAdvance;
    const canSave = !saving && Boolean(book?.assignmentId) && pageDetail?.canEdit && !pageDetail.locked;
    qs('ribBtnSave').disabled = !canSave;
    qs('ribBtnSaveNext').disabled = !canSave || !canAdvance;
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
    qs('ribStudentTitle').textContent = pageDetail?.studentName || meta?.studentName || meta?.studentId || '';
    qs('ribCurrentHeader').innerHTML = periodHeaderHtml(pageDetail?.periodLabel || book?.periodLabel,
      pageDetail?.status || meta?.status, true);
    renderFields(qs('ribMainForm'), pageDetail ? currentFields() : [], pageDetail?.answers || {}, 'ribCurrent', true);
    renderStatusBanner();
    updatePageChrome();
    renderPreviousPane();
    const timeline = qs('ribTimeline');
    timeline.scrollTop = 0;
    timeline.scrollLeft = 0;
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
    if (sourceBook === book && meta === currentPageMeta()) await loadVisiblePrevious();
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
      if (cache === previousByOffset) renderPreviousPane();
      return snapshot;
    }, (error) => {
      const snapshot = { error: error.message || 'Could not load this report.' };
      cache.set(offset, snapshot);
      if (cache === previousByOffset) renderPreviousPane();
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

  function drawChart(canvas, series) {
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (!width || !height) return;
    const pixelRatio = global.devicePixelRatio || 1;
    canvas.width = Math.round(width * pixelRatio);
    canvas.height = Math.round(height * pixelRatio);
    const context = canvas.getContext('2d');
    if (!context) return;
    context.scale(pixelRatio, pixelRatio);
    context.font = '11px system-ui, sans-serif';

    const values = series.map((point) => point.value).filter((value) => value !== null);
    const largestValue = Math.max(...values.map(Math.abs));
    const scale = largestValue > Number.MAX_VALUE / 4 ? largestValue : 1;
    const low = Math.min(...values) / scale;
    const high = Math.max(...values) / scale;
    const padding = low === high ? Math.max(Math.abs(low) * 0.1, 1 / scale) : (high - low) * 0.12;
    const desiredStep = Math.max((high - low + 2 * padding) / 4, Number.EPSILON);
    const magnitude = 10 ** Math.floor(Math.log10(desiredStep));
    const multiplier = [1, 2, 2.5, 5, 10].find((value) => value * magnitude >= desiredStep) || 10;
    const step = multiplier * magnitude;
    const firstTick = Math.floor((low - padding) / step);
    const lastTick = Math.ceil((high + padding) / step);
    const minimum = firstTick * step;
    const maximum = lastTick * step;
    const tickLabel = (value) => chartNumber.format(value * scale);
    const left = Math.min(width * 0.35, Math.max(45, context.measureText(tickLabel(minimum)).width + 12,
      context.measureText(tickLabel(maximum)).width + 12));
    const right = width - 16;
    const top = 12;
    const bottom = height - 28;
    const x = (index) => series.length === 1 ? (left + right) / 2
      : left + (index * (right - left)) / (series.length - 1);
    const y = (value) => bottom - ((value - minimum) / (maximum - minimum)) * (bottom - top);

    context.strokeStyle = '#dce5f0';
    context.fillStyle = '#526277';
    context.textBaseline = 'middle';
    context.textAlign = 'right';
    for (let tick = firstTick; tick <= lastTick; tick += 1) {
      const value = tick * step;
      const tickY = y(value);
      context.beginPath();
      context.moveTo(left, tickY);
      context.lineTo(right, tickY);
      context.stroke();
      context.fillText(tickLabel(value), left - 8, tickY, left - 8);
    }

    const labelStep = Math.max(1, Math.ceil(series.length / Math.max(2, Math.floor((right - left) / 65))));
    series.forEach((point, index) => {
      const last = index === series.length - 1;
      if (!last && (index % labelStep !== 0 || (index > 0 && series.length - 1 - index < labelStep))) return;
      const label = dateLabel(point.date, { month: 'short', day: 'numeric' }) || String(index + 1);
      context.textAlign = series.length === 1 ? 'center' : index === 0 ? 'left' : last ? 'right' : 'center';
      context.fillText(label, x(index), bottom + 16);
    });

    context.lineWidth = 2;
    context.strokeStyle = '#2855a1';
    context.beginPath();
    series.forEach((point, index) => {
      if (point.value === null) return;
      if (index > 0 && series[index - 1].value !== null) context.lineTo(x(index), y(point.value / scale));
      else context.moveTo(x(index), y(point.value / scale));
    });
    context.stroke();

    series.forEach((point, index) => {
      if (point.value === null) return;
      context.fillStyle = point.current ? '#172c43' : '#2855a1';
      context.beginPath();
      context.arc(x(index), y(point.value / scale), point.current ? 5 : 4, 0, 2 * Math.PI);
      context.fill();
    });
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
    if (hasValues) drawChart(canvas, series);
  }

  function openFieldChart(fieldId) {
    const field = currentFields().find((item) => item.id === fieldId && item.type === 'number');
    const dialog = qs('ribFieldChartDialog');
    if (!field || !dialog) return;
    dialog.dataset.fieldId = fieldId;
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
    await openBook(assignmentQueue[assignmentQueueIndex], { internalAdvance: true });
    return true;
  }

  async function goToPage(nextIndex) {
    if (saving || opening || !qs('ribLoading')?.classList.contains('d-none')) return;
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
    if (saving || !qs('ribLoading')?.classList.contains('d-none')
      || !book?.assignmentId || !meta || !pageDetail?.canEdit || pageDetail.locked) return;
    const sourceBook = book;
    const { answers, sharedAnswers } = collectAnswersFromDom();
    const headers = {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
      'x-ajax-request': 'true'
    };
    const stateId = actionStateId();
    if (stateId) headers['x-action-state-id'] = stateId;
    const individualInstance = pageDetail.limitedScope && pageDetail.instanceId;
    const saveUrl = individualInstance
      ? `/school/reports/instances/edit/${encodeURIComponent(individualInstance)}`
      : `/school/reports/instances/matrix/${encodeURIComponent(book.assignmentId)}/save-row`;
    const body = individualInstance ? {
      ...Object.fromEntries(Object.entries({ ...answers, ...sharedAnswers }).map(([id, value]) => [`field__${id}`, value])),
      submitAction: 'save',
      actionStateId: stateId
    } : {
      assignmentRowId: book.assignmentRowId || '',
      teacherId: book.teacherId || '',
      studentId: meta.studentId || pageDetail?.studentId || '',
      submitAction: 'save',
      answers,
      sharedAnswers,
      actionStateId: stateId
    };
    saving = true;
    updatePageChrome();
    setLoading(true);
    try {
      const res = await fetch(saveUrl, {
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
      if (payload.instanceId) {
        meta.instanceId = String(payload.instanceId);
        meta.isPending = false;
        meta.status = payload.reportStatus || meta.status;
      }
      showMessage({ icon: 'success', message: payload.message || 'Report saved.' });
      await loadPageDetail();
    } finally {
      if (sourceBook === book) {
        saving = false;
        setLoading(false);
        updatePageChrome();
      }
    }
    if (goNext && sourceBook === book) await goToPage(pageIndex + 1);
  }

  function renderHeader(context) {
    const details = [
      ['Class', book?.className || context.className],
      ['Report', book?.templateTitle || context.templateTitle],
      ['Period', periodLabel(book?.periodLabel || context.periodLabel)],
      ['Teacher', book?.teacherName],
      ['Assignment', assignmentQueue.length > 1 ? `${assignmentQueueIndex + 1} of ${assignmentQueue.length}` : '']
    ];
    qs('ribHeaderMeta').innerHTML = details.filter(([, value]) => value).map(([label, value]) =>
      `<div><dt>${label}</dt><dd>${escape(value)}</dd></div>`
    ).join('');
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
    renderHeader(context);
    resetPageState();
    opening = true;
    try {
      const params = new URLSearchParams({
        assignmentId: String(context.assignmentId || '').trim(),
        assignmentRowId: String(context.assignmentRowId || '').trim(),
        teacherId: String(context.teacherId || '').trim()
      });
      const payload = await fetchJson(`${API_BASE}?${params.toString()}`);
      if (context !== activeBookContext) return;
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
        qs('ribContent').classList.add('d-none');
        updatePageChrome();
        return;
      }
      qs('ribPreviousCount').value = '1';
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

    const handleInput = (event) => {
      const input = event.target.closest('.js-rib-input');
      if (!input || input.disabled || input.readOnly) return;
      dirty = true;
      recalculateCurrent();
      updateComparisonHighlights();
    };
    qs('ribMainForm')?.addEventListener('input', handleInput);
    qs('ribMainForm')?.addEventListener('submit', (event) => event.preventDefault());
    qs('ribTimeline')?.addEventListener('click', (event) => {
      const button = event.target.closest('.js-rib-chart');
      if (button) openFieldChart(button.dataset.chartField);
    });
    qs('ribFieldChartDialog')?.addEventListener('keydown', (event) => event.stopPropagation());
    global.addEventListener('resize', renderFieldChart);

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
    qs('ribBtnSave')?.addEventListener('click', () => {
      saveCurrent().catch((error) => showMessage({ icon: 'error', message: error.message || 'Save failed.' }));
    });
    qs('ribBtnSaveNext')?.addEventListener('click', () => {
      saveCurrent({ goNext: true }).catch((error) => showMessage({ icon: 'error', message: error.message || 'Save failed.' }));
    });

    document.addEventListener('keydown', (event) => {
      const modalEl = qs('reviewInstanceBookModal');
      if (!modalEl || !modalEl.classList.contains('show')) return;
      if (event.target.closest('input, textarea, select, #ribTimeline, #ribFieldChartDialog')) return;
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
