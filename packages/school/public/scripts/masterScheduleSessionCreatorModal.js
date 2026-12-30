/* eslint-disable */
(function (global) {
  'use strict';

  const STEP_ORDER = ['setup', 'programs', 'classes', 'preflight'];

  const state = {
    wired: false,
    modal: null,
    step: 'setup',
    programChoices: [],
    selectedPrograms: [],
    classes: [],
    preflight: null,
    hooks: null,
    api: {
      bootstrap: '/school/schedules/api/session-creator/bootstrap',
      classes: '/school/schedules/api/session-creator/classes',
      preflight: '/school/schedules/api/session-creator/preflight',
      execute: '/school/schedules/api/session-creator/execute'
    }
  };

  function qs(id) {
    return document.getElementById(id);
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function readViewerApiConfig() {
    if (state.hooks && typeof state.hooks.getConfig === 'function') {
      const cfg = state.hooks.getConfig();
      if (cfg && cfg.api) return cfg.api;
    }
    const el = document.getElementById('masterScheduleViewerConfig');
    if (!el) return {};
    try {
      const cfg = JSON.parse(el.textContent || '{}');
      return cfg.api && typeof cfg.api === 'object' ? cfg.api : {};
    } catch (_) {
      return {};
    }
  }

  function resolveApiUrls() {
    const api = readViewerApiConfig();
    state.api.bootstrap = String(api.sessionCreatorBootstrap || state.api.bootstrap);
    state.api.classes = String(api.sessionCreatorClasses || state.api.classes);
    state.api.preflight = String(api.sessionCreatorPreflight || state.api.preflight);
    state.api.execute = String(api.sessionCreatorExecute || state.api.execute);
  }

  function applyModalDismissPolicy(el) {
    if (!el) return;
    el.setAttribute('data-bs-backdrop', 'static');
    el.setAttribute('data-bs-keyboard', 'false');
    const instance = global.bootstrap?.Modal?.getInstance(el);
    if (instance?._config) {
      instance._config.backdrop = 'static';
      instance._config.keyboard = false;
    }
  }

  function showModal(el) {
    if (!el) return;
    applyModalDismissPolicy(el);
    if (typeof global.showBootstrapModal === 'function') {
      global.showBootstrapModal(el);
      return;
    }
    global.bootstrap?.Modal?.getOrCreateInstance(el, {
      focus: false,
      backdrop: 'static',
      keyboard: false
    })?.show();
  }

  function hideModal(el) {
    if (!el) return;
    if (typeof global.hideBootstrapModal === 'function') {
      global.hideBootstrapModal(el);
      return;
    }
    global.bootstrap?.Modal?.getInstance(el)?.hide();
  }

  function updateFooterForStep(step) {
    const backBtn = qs('msscBackBtn');
    const nextBtn = qs('msscNextBtn');
    const generateBtn = qs('msscGenerateBtn');
    const confirmBtn = qs('msscConfirmBtn');

    if (backBtn) backBtn.classList.toggle('d-none', step === 'setup');
    if (nextBtn) nextBtn.classList.toggle('d-none', step === 'classes' || step === 'preflight');
    if (generateBtn) generateBtn.classList.toggle('d-none', step !== 'classes');
    if (confirmBtn) confirmBtn.classList.toggle('d-none', step !== 'preflight');

    qs('msscNextLabel').textContent = step === 'programs' ? 'Choose classes' : 'Choose programs';
    qs('msscBackDestination').textContent = { programs: 'Schedule', classes: 'Programs', preflight: 'Classes' }[step] || '';
  }

  function setStep(step) {
    if (state.step !== step) state.modal.querySelector('.mssc-modal-body').scrollTop = 0;
    state.step = step;
    const activeIndex = STEP_ORDER.indexOf(step);
    state.modal.querySelectorAll('.mssc-steps li').forEach((item, index) => {
      if (index === activeIndex) item.setAttribute('aria-current', 'step');
      else item.removeAttribute('aria-current');
      item.classList.toggle('is-complete', index < activeIndex);
    });
    qs('msscPeriodSummary').classList.toggle('d-none', step === 'setup');
    STEP_ORDER.forEach((name) => {
      const panel = qs(`msscStep${name.charAt(0).toUpperCase()}${name.slice(1)}`);
      if (panel) panel.classList.toggle('d-none', step !== name);
    });
    updateFooterForStep(step);
    showFormAlert('');
  }

  function setLoading(active, label) {
    const loading = qs('msscLoading');
    const labelEl = qs('msscLoadingLabel');
    if (labelEl && label) labelEl.textContent = label;
    if (loading) loading.classList.toggle('d-none', !active);
    state.modal.querySelector('.schedule-one-on-one-adjust-footer').classList.toggle('d-none', active);
    if (active) qs('msscPeriodSummary').classList.add('d-none');
    document.querySelectorAll('.mssc-step-panel').forEach((panel) => {
      if (!panel) return;
      panel.classList.toggle('d-none', active || panel.id !== `msscStep${state.step.charAt(0).toUpperCase()}${state.step.slice(1)}`);
    });
    if (!active) setStep(state.step);
  }

  function showFormAlert(message) {
    const el = qs('msscFormAlert');
    if (!el) return;
    const text = String(message || '').trim();
    if (!text) {
      el.classList.add('d-none');
      el.textContent = '';
      return;
    }
    el.textContent = text;
    el.classList.remove('d-none');
  }

  function getSelectedWeekdays() {
    return Array.from(document.querySelectorAll('#msscWeekdayToggles input[name="msscWeekday"]:checked'))
      .map((input) => Number.parseInt(input.value, 10))
      .filter((n) => Number.isFinite(n) && n >= 0 && n <= 6);
  }

  function skipHolidaysEnabled() {
    return qs('msscSkipHolidays')?.checked !== false;
  }

  function getSelectedClassIds() {
    return Array.from(document.querySelectorAll('#msscClassTableBody input[type="checkbox"][data-class-id]:checked'))
      .map((input) => String(input.dataset.classId || '').trim())
      .filter(Boolean);
  }

  function toTimeInputValue(value) {
    const token = String(value || '').trim();
    const match = token.match(/^(\d{1,2}):(\d{2})/);
    if (!match) return '';
    const hours = Number.parseInt(match[1], 10);
    const minutes = Number.parseInt(match[2], 10);
    if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return '';
    return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
  }

  function timeSourceHint(row = {}) {
    const source = String(row.timeSource || '').trim();
    if (source === 'sessions') {
      const count = Number(row.sessionTimeSampleCount) || 0;
      return count > 1
        ? `From ${count} existing sessions`
        : 'From an existing session';
    }
    if (source === 'schedule') return 'From class schedule';
    return 'Set session time';
  }

  function collectClassTimesForIds(classIds) {
    return (Array.isArray(classIds) ? classIds : []).map((classId) => {
      const id = String(classId || '').trim();
      const startEl = document.querySelector(`#msscClassTableBody input[data-mssc-start="${CSS.escape(id)}"]`);
      const endEl = document.querySelector(`#msscClassTableBody input[data-mssc-end="${CSS.escape(id)}"]`);
      return {
        classId: id,
        startTime: String(startEl?.value || '').trim(),
        endTime: String(endEl?.value || '').trim()
      };
    });
  }

  function programIds() {
    return state.selectedPrograms.map((row) => row.programId).filter(Boolean);
  }

  function validateSetupStep() {
    const startDate = String(qs('msscStartDate')?.value || '').trim();
    const endDate = String(qs('msscEndDate')?.value || '').trim();
    const daysOfWeek = getSelectedWeekdays();
    if (!startDate || !endDate) {
      showFormAlert('Start date and end date are required.');
      return null;
    }
    if (startDate > endDate) {
      showFormAlert('Start date must be on or before end date.');
      return null;
    }
    if (!daysOfWeek.length) {
      showFormAlert('Select at least one day of the week.');
      return null;
    }
    showFormAlert('');
    return { startDate, endDate, daysOfWeek, skipHolidays: skipHolidaysEnabled() };
  }

  function validateProgramsStep() {
    if (!state.selectedPrograms.length) {
      showFormAlert('Add at least one program.');
      return false;
    }
    showFormAlert('');
    return true;
  }

  function summaryItem(label, value) {
    return `<div><div class="schedule-one-on-one-adjust-stat-label">${escapeHtml(label)}</div>
      <div class="schedule-one-on-one-adjust-stat-value">${escapeHtml(value)}</div></div>`;
  }

  function formatPeriodSummary() {
    const startDate = String(qs('msscStartDate')?.value || '').trim();
    const endDate = String(qs('msscEndDate')?.value || '').trim();
    const days = getSelectedWeekdays().map(day => qs('msscWeekday' + day).labels[0].textContent.trim());
    return summaryItem('Date range', startDate + ' – ' + endDate)
      + summaryItem('Meeting days', days.join(', '))
      + summaryItem('Holidays and days off', skipHolidaysEnabled() ? 'Skip' : 'Include');
  }

  function renderProgramTable() {
    const body = qs('msscProgramTableBody');
    const summary = qs('msscPeriodSummary');
    if (summary) summary.innerHTML = formatPeriodSummary();
    if (!body) return;
    const rows = state.selectedPrograms;
    qs('msscProgramCount').textContent = String(rows.length);
    if (!rows.length) {
      body.innerHTML = '<tr><td colspan="2" class="mssc-empty"><i class="bi bi-journal-bookmark" aria-hidden="true"></i>No programs selected yet.</td></tr>';
      return;
    }
    body.innerHTML = rows.map((row) => {
      const id = escapeHtml(row.programId);
      const label = escapeHtml(row.label || row.programId);
      return `<tr data-program-id="${id}">
        <td class="fw-semibold">${label}</td>
        <td class="text-end mssc-col-actions">
          <button type="button" class="btn btn-sm btn-outline-danger mssc-remove-program" data-program-id="${id}" aria-label="Remove ${label}"><i class="bi bi-trash me-1" aria-hidden="true"></i>Remove</button>
        </td>
      </tr>`;
    }).join('');
  }

  function addProgramsFromPicker(ids) {
    const picker = global.ProgramRegistrationProgramPicker;
    const choices = Array.isArray(state.programChoices) ? state.programChoices : [];
    const byId = new Map(choices.map((row) => [String(row.programId || '').trim(), row]));
    (Array.isArray(ids) ? ids : []).forEach((rawId) => {
      const programId = String(rawId || '').trim();
      if (!programId) return;
      if (state.selectedPrograms.some((row) => row.programId === programId)) return;
      const match = byId.get(programId);
      state.selectedPrograms.push({
        programId,
        label: String(match?.label || programId).trim()
      });
    });
    state.selectedPrograms.sort((a, b) => String(a.label).localeCompare(String(b.label), undefined, { sensitivity: 'base' }));
    renderProgramTable();
  }

  function isProgramPickerStylesheetPresent() {
    return Boolean(document.querySelector('link[href*="school-program-picker"]'));
  }

  function ensureProgramPickerStylesFallback(url) {
    const href = String(url || '').trim();
    if (!href || isProgramPickerStylesheetPresent()) return Promise.resolve(true);
    return new Promise((resolve) => {
      const sheet = document.createElement('link');
      sheet.rel = 'stylesheet';
      sheet.href = href;
      sheet.onload = () => resolve(true);
      sheet.onerror = () => resolve(false);
      document.head.appendChild(sheet);
    });
  }

  async function ensureProgramPickerStyles() {
    const pickerCssUrl = String(document.getElementById('scheduleAdminAssets')?.dataset?.pickerCss || '/styles/school-program-picker.css').trim();
    const hook = state.hooks && typeof state.hooks.ensureProgramPickerStyles === 'function'
      ? state.hooks.ensureProgramPickerStyles
      : null;
    let loaded = false;
    if (hook) {
      loaded = await hook();
    } else {
      loaded = await ensureProgramPickerStylesFallback(pickerCssUrl);
    }
    return isProgramPickerStylesheetPresent() || loaded;
  }

  function raiseNestedProgramPickerModal() {
    const pickerEl = qs('programRegistrationProgramPickerModal');
    const stack = global.SchoolModalStack;
    if (pickerEl && stack?.mountModalToBody) stack.mountModalToBody(pickerEl);
    if (pickerEl && stack?.raiseAboveOpenModals) {
      stack.raiseAboveOpenModals(pickerEl);
    }
    if (pickerEl && !pickerEl.dataset.msscPickerStackBound) {
      pickerEl.dataset.msscPickerStackBound = '1';
      pickerEl.addEventListener('shown.bs.modal', () => {
        stack?.raiseAboveOpenModals?.(pickerEl);
      });
      pickerEl.addEventListener('hidden.bs.modal', () => {
        stack?.clearRaise?.(pickerEl);
      });
    }
  }

  async function openProgramPicker() {
    const picker = global.ProgramRegistrationProgramPicker;
    if (!picker || typeof picker.open !== 'function') {
      showFormAlert('Program picker is not available. Reload the page and try again.');
      return;
    }
    if (!state.programChoices.length) {
      showFormAlert('No programs are available to pick.');
      return;
    }
    const stylesOk = await ensureProgramPickerStyles();
    if (!stylesOk) {
      showFormAlert('Program picker styles could not load. Please retry.');
      return;
    }
    picker.configure({ programChoices: state.programChoices });
    picker.open({
      title: 'Add programs',
      selectionMode: 'multi',
      layout: 'columns',
      selectedIds: programIds(),
      onDone: (result) => {
        const ids = Array.isArray(result?.programIds)
          ? result.programIds
          : (Array.isArray(result) ? result : []);
        addProgramsFromPicker(ids);
        showFormAlert('');
      }
    });
    raiseNestedProgramPickerModal();
  }

  function renderClassTable() {
    const body = qs('msscClassTableBody');
    if (!body) return;
    const rows = Array.isArray(state.classes) ? state.classes : [];
    if (!rows.length) {
      body.innerHTML = '<tr><td colspan="6" class="mssc-empty"><i class="bi bi-calendar-x" aria-hidden="true"></i>No matching classes. Try a different program or date range.</td></tr>';
      syncToggleAllCheckbox();
      return;
    }
    body.innerHTML = rows.map((row) => {
      const selectable = row.selectable !== false;
      const title = escapeHtml(row.title || row.classId);
      const teacher = escapeHtml(row.teacherName || '—');
      const enroll = Number(row.enrollmentCount) || 0;
      const classId = escapeHtml(row.classId);
      const startVal = toTimeInputValue(row.startTime);
      const endVal = toTimeInputValue(row.endTime);
      const hint = escapeHtml(timeSourceHint(row));
      const checked = selectable ? ' checked' : '';
      const rowClass = selectable ? 'mssc-class-row' : 'mssc-class-row mssc-class-row--disabled';
      return `<tr class="${rowClass}" data-class-id="${classId}">
        <td class="mssc-col-check"><input type="checkbox" class="form-check-input" data-class-id="${classId}"${checked} aria-label="Select ${title}"></td>
        <td class="mssc-col-class">
          <div class="mssc-class-title">${title}</div>
          <div class="small text-muted mssc-time-hint">${hint}</div>
        </td>
        <td class="mssc-col-teacher text-muted">${teacher}</td>
        <td class="mssc-col-enroll text-end"><span class="mssc-enroll-badge"><i class="bi bi-people" aria-hidden="true"></i>${enroll}</span></td>
        <td class="mssc-col-time" data-label="Start"><input type="time" class="form-control form-control-sm mssc-time-input" data-mssc-start="${classId}" value="${startVal}" aria-label="Start time for ${title}"></td>
        <td class="mssc-col-time" data-label="End"><input type="time" class="form-control form-control-sm mssc-time-input" data-mssc-end="${classId}" value="${endVal}" aria-label="End time for ${title}"></td>
      </tr>`;
    }).join('');
    syncToggleAllCheckbox();
  }

  function syncToggleAllCheckbox() {
    const master = qs('msscToggleAllClasses');
    const boxes = Array.from(document.querySelectorAll('#msscClassTableBody input[type="checkbox"][data-class-id]:not(:disabled)'));
    if (!master) return;
    const checked = boxes.filter((box) => box.checked).length;
    qs('msscClassCount').textContent = `${checked} of ${boxes.length} selected`;
    master.disabled = !boxes.length;
    qs('msscSelectAllClassesBtn').disabled = !boxes.length || checked === boxes.length;
    master.checked = boxes.length > 0 && checked === boxes.length;
    master.indeterminate = checked > 0 && checked < boxes.length;
  }

  function collectWorkflowPayload() {
    const setup = validateSetupStep();
    if (!setup) return null;
    const classIds = getSelectedClassIds();
    const classTimes = collectClassTimesForIds(classIds);
    const missingTimes = classTimes.filter((row) => !row.startTime || !row.endTime);
    if (classIds.length && missingTimes.length) {
      showFormAlert('Enter a session start and end time for each selected class.');
      return null;
    }
    if (classIds.length) {
      const invalidRange = classTimes.find((row) => row.startTime >= row.endTime);
      if (invalidRange) {
        showFormAlert('Session end time must be after start time for each selected class.');
        return null;
      }
    }
    showFormAlert('');
    return {
      startDate: setup.startDate,
      endDate: setup.endDate,
      daysOfWeek: setup.daysOfWeek,
      skipHolidays: setup.skipHolidays,
      programIds: programIds(),
      programs: state.selectedPrograms.slice(),
      classIds,
      classTimes
    };
  }

  async function fetchJson(url, options = {}) {
    const headers = {
      Accept: 'application/json',
      'X-AJAX-Request': 'true',
      ...(options.body ? { 'Content-Type': 'application/json' } : {})
    };
    const res = await fetch(url, {
      cache: 'no-store',
      credentials: 'same-origin',
      headers,
      ...options
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.status !== 'success') {
      throw new Error(data.message || `Request failed (${res.status}).`);
    }
    return data;
  }

  async function loadBootstrap() {
    resolveApiUrls();
    const data = await fetchJson(state.api.bootstrap, { method: 'GET' });
    state.programChoices = Array.isArray(data.programChoices) ? data.programChoices : [];
    const picker = global.ProgramRegistrationProgramPicker;
    if (picker && typeof picker.configure === 'function') {
      picker.configure({ programChoices: state.programChoices });
    }
  }

  async function loadClassesForPrograms() {
    const setup = validateSetupStep();
    if (!setup || !validateProgramsStep()) return false;
    resolveApiUrls();
    setLoading(true, 'Loading matching classes…');
    try {
      const data = await fetchJson(state.api.classes, {
        method: 'POST',
        body: JSON.stringify({
          startDate: setup.startDate,
          endDate: setup.endDate,
          programIds: programIds(),
          programs: state.selectedPrograms
        })
      });
      state.classes = Array.isArray(data.classes) ? data.classes : [];
      renderClassTable();
      setLoading(false);
      return true;
    } catch (error) {
      setLoading(false);
      showFormAlert(error.message || 'Unable to load classes.');
      return false;
    }
  }

  function renderPreflightCount(value, kind) {
    const count = Number(value) || 0;
    const kindClass = kind === 'create' ? 'mssc-preflight-count--create' : 'mssc-preflight-count--skip';
    return `<span class="mssc-preflight-count ${kindClass}">${count}</span>`;
  }

  function renderPreflightNotes(errors = [], warnings = []) {
    const errorLines = (Array.isArray(errors) ? errors : []).slice(0, 4);
    const warningLines = (Array.isArray(warnings) ? warnings : []).slice(0, 4);
    if (!errorLines.length && !warningLines.length) {
      return '<span class="text-muted small mssc-preflight-notes-empty">No issues</span>';
    }
    let html = '<div class="mssc-preflight-notes">';
    if (errorLines.length) {
      html += `<ul class="mssc-preflight-msg-list mssc-preflight-msg-list--error">${errorLines.map((line) => `<li>${escapeHtml(line)}</li>`).join('')}</ul>`;
    }
    if (warningLines.length) {
      html += `<ul class="mssc-preflight-msg-list mssc-preflight-msg-list--warn">${warningLines.map((line) => `<li>${escapeHtml(line)}</li>`).join('')}</ul>`;
    }
    html += '</div>';
    return html;
  }

  function renderPreflight(data) {
    state.preflight = data;
    const summary = qs('msscPreflightSummary');
    const body = qs('msscPreflightTableBody');
    const total = Number(data.totalToCreate) || 0;
    const warnCount = Number(data.classesWithWarnings) || 0;
    const perClass = Array.isArray(data.perClass) ? data.perClass : [];
    const existing = perClass.reduce((sum, row) => sum + (Number(row.skippedExistingCount) || 0), 0);
    if (summary) {
      summary.innerHTML = summaryItem('Classes', (data.classIds || []).length)
        + summaryItem('Sessions to create', total)
        + summaryItem('Existing sessions skipped', existing)
        + summaryItem('Holidays skipped', Number(data.holidayDatesSkippedCount) || 0)
        + summaryItem('Classes with warnings', warnCount);
    }
    if (!body) return;
    body.innerHTML = perClass.map((row) => {
      const title = escapeHtml(row.title || row.classId);
      const classId = escapeHtml(row.classId || '');
      const warnings = Array.isArray(row.warnings) ? row.warnings : [];
      const errors = Array.isArray(row.errors) ? row.errors : [];
      const rowTone = errors.length
        ? 'mssc-preflight-row--error'
        : (warnings.length ? 'mssc-preflight-row--warn' : '');
      const rowClass = ['mssc-class-row', 'mssc-preflight-row', rowTone].filter(Boolean).join(' ');
      const notesHtml = renderPreflightNotes(errors, warnings);
      return `<tr class="${rowClass}" data-class-id="${classId}">
        <td class="mssc-col-class"><div class="mssc-class-title">${title}</div></td>
        <td class="text-end mssc-preflight-col-create" data-label="To create">${renderPreflightCount(row.sessionsToCreate, 'create')}</td>
        <td class="text-end mssc-preflight-col-skip" data-label="Skip existing">${renderPreflightCount(row.skippedExistingCount, 'skip')}</td>
        <td class="mssc-preflight-col-notes">${notesHtml}</td>
      </tr>`;
    }).join('');
    const confirmBtn = qs('msscConfirmBtn');
    if (confirmBtn) confirmBtn.disabled = total <= 0;
  }

  function buildConfirmMessage(data) {
    const total = Number(data.totalToCreate) || 0;
    const perClass = Array.isArray(data.perClass) ? data.perClass : [];
    const lines = perClass
      .filter((row) => (Number(row.sessionsToCreate) || 0) > 0)
      .map((row) => `${escapeHtml(row.title || row.classId)}: ${Number(row.sessionsToCreate) || 0} session(s)`);
    const warningRows = perClass.filter((row) => (Array.isArray(row.warnings) ? row.warnings.length : 0) > 0);
    let html = `<p>Create <strong>${total}</strong> session(s) for the selected period?</p>`;
    if (lines.length) {
      html += `<ul class="small mb-2">${lines.map((line) => `<li>${line}</li>`).join('')}</ul>`;
    }
    if (warningRows.length) {
      html += '<p class="small text-warning-emphasis mb-1">Warnings:</p><ul class="small text-warning-emphasis">';
      warningRows.forEach((row) => {
        (row.warnings || []).slice(0, 3).forEach((warn) => {
          html += `<li><strong>${escapeHtml(row.title || row.classId)}:</strong> ${escapeHtml(warn)}</li>`;
        });
      });
      html += '</ul>';
    }
    return html;
  }

  async function refreshScheduleAfterExecute() {
    const hooks = state.hooks || {};
    if (typeof hooks.reloadLoadedSchedulePersons === 'function') {
      await hooks.reloadLoadedSchedulePersons({ silent: false });
      return;
    }
    if (typeof hooks.refreshScheduleViewWithHolidays === 'function') {
      await hooks.refreshScheduleViewWithHolidays();
    }
  }

  async function onGenerate() {
    const payload = collectWorkflowPayload();
    if (!payload) return;
    if (!payload.classIds.length) {
      showFormAlert('Select at least one class.');
      return;
    }
    resolveApiUrls();
    const generateBtn = qs('msscGenerateBtn');
    if (generateBtn) generateBtn.disabled = true;
    try {
      setLoading(true, 'Running preflight…');
      const data = await fetchJson(state.api.preflight, {
        method: 'POST',
        body: JSON.stringify(payload)
      });
      renderPreflight(data);
      setLoading(false);
      setStep('preflight');
    } catch (error) {
      setLoading(false);
      setStep('classes');
      showFormAlert(error.message || 'Preflight failed.');
    } finally {
      if (generateBtn) generateBtn.disabled = false;
    }
  }

  async function onConfirm() {
    if (!state.preflight) return;
    const payload = {
      startDate: state.preflight.startDate,
      endDate: state.preflight.endDate,
      daysOfWeek: state.preflight.daysOfWeek,
      classIds: state.preflight.classIds,
      programIds: state.preflight.programIds,
      skipHolidays: state.preflight.skipHolidays,
      classTimes: state.preflight.classTimes,
      extendCycleEndDate: true
    };
    const html = buildConfirmMessage(state.preflight);
    if (typeof global.showMessageModal === 'function') {
      const confirmed = await global.showMessageModal({
        title: 'Create sessions?',
        message: html,
        html: true,
        icon: (state.preflight.classesWithWarnings || 0) > 0 ? 'warning' : 'info',
        buttons: [
          { text: 'Cancel', class: 'btn-outline-secondary' },
          { text: 'Create sessions', class: 'btn-primary' }
        ]
      });
      if (confirmed !== 'Create sessions') return;
    } else if (!global.confirm('Create sessions for the selected classes?')) {
      return;
    }

    const confirmBtn = qs('msscConfirmBtn');
    if (confirmBtn) confirmBtn.disabled = true;
    try {
      setLoading(true, 'Creating sessions…');
      const data = await fetchJson(state.api.execute, {
        method: 'POST',
        body: JSON.stringify(payload)
      });
      setLoading(false);
      hideModal(state.modal);
      const total = Number(data.totalCreated) || 0;
      const results = Array.isArray(data.results) ? data.results : [];
      const failures = results.filter((row) => row.status === 'error');
      let message = `Created ${total} session(s) across ${Number(data.successCount) || 0} class(es).`;
      if (failures.length) message += ` ${failures.length} class(es) could not be updated.`;
      if (typeof global.showMessageModal === 'function') {
        await global.showMessageModal({
          title: 'Session Creator',
          message,
          icon: failures.length ? 'warning' : 'success'
        });
      }
      await refreshScheduleAfterExecute();
      resetModalState();
    } catch (error) {
      setLoading(false);
      if (typeof global.showMessageModal === 'function') {
        await global.showMessageModal({
          title: 'Session Creator',
          message: error.message || 'Unable to create sessions.',
          icon: 'error'
        });
      } else {
        showFormAlert(error.message || 'Unable to create sessions.');
        setStep('preflight');
      }
    } finally {
      if (confirmBtn) confirmBtn.disabled = false;
    }
  }

  async function onNext() {
    if (state.step === 'setup') {
      if (!validateSetupStep()) return;
      renderProgramTable();
      setStep('programs');
      return;
    }
    if (state.step === 'programs') {
      if (!validateProgramsStep()) return;
      const ok = await loadClassesForPrograms();
      if (ok) setStep('classes');
    }
  }

  function onBack() {
    if (state.step === 'preflight') {
      setStep('classes');
      return;
    }
    if (state.step === 'classes') {
      setStep('programs');
      return;
    }
    if (state.step === 'programs') {
      setStep('setup');
    }
  }

  function resetModalState() {
    state.preflight = null;
    state.classes = [];
    state.selectedPrograms = [];
    setStep('setup');
    setLoading(false);
    if (qs('msscSkipHolidays')) qs('msscSkipHolidays').checked = true;
    renderProgramTable();
    const body = qs('msscClassTableBody');
    if (body) {
      body.innerHTML = '<tr><td colspan="6" class="text-muted small text-center py-4 mssc-class-empty">Continue from the previous step to load classes.</td></tr>';
    }
    showFormAlert('');
  }

  function wireModal() {
    if (state.wired) return;
    state.wired = true;
    const modalEl = qs('masterScheduleSessionCreatorModal');
    state.modal = modalEl;
    qs('msscNextBtn')?.addEventListener('click', () => { void onNext(); });
    qs('msscBackBtn')?.addEventListener('click', () => { onBack(); });
    qs('msscGenerateBtn')?.addEventListener('click', () => { void onGenerate(); });
    qs('msscConfirmBtn')?.addEventListener('click', () => { void onConfirm(); });
    qs('msscPickProgramsBtn')?.addEventListener('click', () => { void openProgramPicker(); });
    qs('msscProgramTableBody')?.addEventListener('click', (event) => {
      const btn = event.target.closest('.mssc-remove-program');
      if (!btn) return;
      const programId = String(btn.dataset.programId || '').trim();
      state.selectedPrograms = state.selectedPrograms.filter((row) => row.programId !== programId);
      renderProgramTable();
    });
    qs('msscToggleAllClasses')?.addEventListener('change', (event) => {
      const checked = event.target.checked;
      document.querySelectorAll('#msscClassTableBody input[type="checkbox"][data-class-id]:not(:disabled)')
        .forEach((box) => { box.checked = checked; });
      syncToggleAllCheckbox();
    });
    qs('msscSelectAllClassesBtn')?.addEventListener('click', () => {
      document.querySelectorAll('#msscClassTableBody input[type="checkbox"][data-class-id]:not(:disabled)')
        .forEach((box) => { box.checked = true; });
      syncToggleAllCheckbox();
    });
    qs('msscClassTableBody')?.addEventListener('change', (event) => {
      if (event.target?.matches('input[type="checkbox"][data-class-id]')) syncToggleAllCheckbox();
    });
    modalEl?.addEventListener('hidden.bs.modal', () => {
      resetModalState();
    });
  }

  function installMasterScheduleSessionCreator(hooks) {
    state.hooks = hooks && typeof hooks === 'object' ? hooks : null;
    wireModal();
  }

  async function openMasterScheduleSessionCreatorModal() {
    wireModal();
    resolveApiUrls();
    resetModalState();
    showModal(state.modal);
    try {
      setLoading(true, 'Loading programs…');
      await loadBootstrap();
      setLoading(false);
      setStep('setup');
    } catch (error) {
      setLoading(false);
      showFormAlert(error.message || 'Unable to load programs.');
      if (typeof global.showMessageModal === 'function') {
        await global.showMessageModal({
          title: 'Session Creator',
          message: error.message || 'Unable to load programs.',
          icon: 'error'
        });
      }
    }
  }

  global.installMasterScheduleSessionCreator = installMasterScheduleSessionCreator;
  global.openMasterScheduleSessionCreatorModal = openMasterScheduleSessionCreatorModal;
})(typeof window !== 'undefined' ? window : globalThis);
