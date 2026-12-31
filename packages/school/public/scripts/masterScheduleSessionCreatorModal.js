/* eslint-disable */
(function (global) {
  'use strict';

  const STEP_ORDER = ['setup', 'targets', 'classes', 'preflight'];

  const SESSION_CREATOR_DEFAULT_SUBTITLE = 'Plan sessions for rolling group classes.';

  const state = {
    wired: false,
    modal: null,
    step: 'setup',
    launchMode: 'standard',
    knownClassLaunch: null,
    targetMode: 'programs',
    programChoices: [],
    classChoices: [],
    selectedPrograms: [],
    selectedClasses: [],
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

    const nextLabelEl = qs('msscNextLabel');
    if (nextLabelEl) {
      if (step === 'setup') {
        nextLabelEl.textContent = isKnownClassLaunch() ? 'Preview sessions' : 'Choose targets';
      } else if (step === 'targets') {
        nextLabelEl.textContent = state.targetMode === 'classes' ? 'Load classes' : 'Choose classes';
      }
    }
    const backDestinations = isKnownClassLaunch()
      ? { targets: 'Schedule', classes: 'Targets', preflight: 'Schedule' }
      : { targets: 'Schedule', classes: 'Targets', preflight: 'Classes' };
    qs('msscBackDestination').textContent = backDestinations[step] || '';
  }

  function isKnownClassLaunch() {
    return state.launchMode === 'knownClass' && Boolean(String(state.knownClassLaunch?.classId || '').trim());
  }

  function setSessionCreatorSubtitle(text) {
    const el = qs('msscModalSubtitle');
    if (el) el.textContent = String(text || '').trim() || SESSION_CREATOR_DEFAULT_SUBTITLE;
  }

  function addOneHourToTime24(time24) {
    const token = String(time24 || '').trim();
    const match = token.match(/^(\d{1,2}):(\d{2})/);
    if (!match) return '';
    let hours = Number.parseInt(match[1], 10);
    const minutes = Number.parseInt(match[2], 10);
    if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return '';
    hours = (hours + 1) % 24;
    return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
  }

  function applySetupDefaults(setupDefaults = {}) {
    const startDate = String(setupDefaults.startDate || '').trim();
    const endDate = String(setupDefaults.endDate || '').trim();
    if (startDate && qs('msscStartDate')) qs('msscStartDate').value = startDate;
    if (endDate && qs('msscEndDate')) qs('msscEndDate').value = endDate;
    const weekdays = Array.isArray(setupDefaults.weekdays) ? setupDefaults.weekdays : null;
    if (weekdays) {
      document.querySelectorAll('#msscWeekdayToggles input[name="msscWeekday"]').forEach((input) => {
        const day = Number.parseInt(input.value, 10);
        input.checked = weekdays.includes(day);
      });
    }
    if (typeof setupDefaults.skipHolidays === 'boolean' && qs('msscSkipHolidays')) {
      qs('msscSkipHolidays').checked = setupDefaults.skipHolidays;
    }
  }

  function applyKnownClassLaunchToUi(launch = {}) {
    const known = launch.knownClass && typeof launch.knownClass === 'object' ? launch.knownClass : {};
    const classId = String(known.classId || '').trim();
    const label = String(known.label || known.title || classId).trim();
    if (!classId) return false;
    state.launchMode = 'knownClass';
    state.knownClassLaunch = {
      classId,
      label,
      startTime24: String(known.startTime24 || '').trim(),
      endTime24: String(known.endTime24 || '').trim()
    };
    state.targetMode = 'classes';
    state.selectedPrograms = [];
    state.selectedClasses = [{ classId, label }];
    const programsRadio = qs('msscTargetModePrograms');
    const classesRadio = qs('msscTargetModeClasses');
    if (programsRadio) programsRadio.checked = false;
    if (classesRadio) classesRadio.checked = true;
    syncTargetsStepUi();
    renderSelectedClassTable();
    applySetupDefaults(launch.setupDefaults);
    const banner = qs('msscKnownClassBanner');
    const bannerLabel = qs('msscKnownClassBannerLabel');
    if (banner) banner.classList.remove('d-none');
    if (bannerLabel) bannerLabel.textContent = label || classId;
    setSessionCreatorSubtitle(label ? `Set the schedule window for ${label}, then review and create sessions.` : SESSION_CREATOR_DEFAULT_SUBTITLE);
    return true;
  }

  function applyKnownClassTimeOverrides() {
    const launch = state.knownClassLaunch;
    if (!launch) return;
    const classId = normalizeSelectedClassIdForApi(launch.classId) || launch.classId;
    const start = String(launch.startTime24 || '').trim();
    if (!start) return;
    const end = String(launch.endTime24 || '').trim() || addOneHourToTime24(start);
    const startEl = document.querySelector(`#msscClassTableBody input[data-mssc-start="${CSS.escape(classId)}"]`);
    const endEl = document.querySelector(`#msscClassTableBody input[data-mssc-end="${CSS.escape(classId)}"]`);
    if (startEl) startEl.value = toTimeInputValue(start);
    if (endEl && end) endEl.value = toTimeInputValue(end);
  }

  async function runKnownClassPreflightFromSetup() {
    if (!validateSetupStep()) return false;
    state.targetMode = 'classes';
    const loaded = await loadClassesForTargets();
    if (!loaded) return false;
    applyKnownClassTimeOverrides();
    const payload = collectWorkflowPayload();
    if (!payload || !payload.classIds.length) {
      showFormAlert('This class could not be prepared for session creation. Check the date range and try again.');
      return false;
    }
    resolveApiUrls();
    setLoading(true, 'Running preflight…');
    try {
      const data = await fetchJson(state.api.preflight, {
        method: 'POST',
        body: JSON.stringify(payload)
      });
      renderPreflight(data);
      setLoading(false);
      setStep('preflight');
      showFormAlert('');
      return true;
    } catch (error) {
      setLoading(false);
      showFormAlert(error.message || 'Preflight failed.');
      return false;
    }
  }

  function getModalRoot() {
    return state.modal || qs('masterScheduleSessionCreatorModal');
  }

  function readTargetModeFromUi() {
    const root = getModalRoot();
    const checked = root
      ? root.querySelector('input[name="msscTargetMode"]:checked')
      : document.querySelector('input[name="msscTargetMode"]:checked');
    const value = String(checked?.value || 'programs').trim();
    return value === 'classes' ? 'classes' : 'programs';
  }

  /** UI mode, or class path when only classes are selected (avoids stale program mode). */
  function effectiveTargetMode() {
    const uiMode = readTargetModeFromUi();
    const hasClasses = state.selectedClasses.length > 0;
    const hasPrograms = state.selectedPrograms.length > 0;
    if (uiMode === 'classes') return 'classes';
    if (hasClasses && !hasPrograms) return 'classes';
    return 'programs';
  }

  function syncTargetsStepUi() {
    state.targetMode = readTargetModeFromUi();
    const programsPanel = qs('msscTargetsProgramsPanel');
    const classesPanel = qs('msscTargetsClassesPanel');
    programsPanel?.classList.toggle('d-none', state.targetMode === 'classes');
    classesPanel?.classList.toggle('d-none', state.targetMode !== 'classes');
    if (state.step === 'targets') {
      qs('msscNextLabel').textContent = state.targetMode === 'classes' ? 'Load classes' : 'Choose classes';
    }
  }

  function setTargetMode(mode, options = {}) {
    const next = mode === 'classes' ? 'classes' : 'programs';
    const clearOther = options.clearOtherSelections !== false;
    if (next === state.targetMode) {
      syncTargetsStepUi();
      return;
    }
    state.targetMode = next;
    const programsRadio = qs('msscTargetModePrograms');
    const classesRadio = qs('msscTargetModeClasses');
    if (programsRadio) programsRadio.checked = next === 'programs';
    if (classesRadio) classesRadio.checked = next === 'classes';
    if (clearOther) {
      if (next === 'programs') {
        state.selectedClasses = [];
        renderSelectedClassTable();
      } else {
        state.selectedPrograms = [];
        renderProgramTable();
      }
    }
    syncTargetsStepUi();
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
    if (step === 'targets') syncTargetsStepUi();
    updateFooterForStep(step);
    showFormAlert('');
  }

  function refreshStepPanelVisibility() {
    const step = state.step;
    const stepPanelId = `msscStep${step.charAt(0).toUpperCase()}${step.slice(1)}`;
    const root = getModalRoot();
    (root || document).querySelectorAll('.mssc-step-panel').forEach((panel) => {
      if (!panel) return;
      panel.classList.toggle('d-none', panel.id !== stepPanelId);
    });
  }

  function setLoading(active, label) {
    const loading = qs('msscLoading');
    const labelEl = qs('msscLoadingLabel');
    if (labelEl && label) labelEl.textContent = label;
    if (loading) loading.classList.toggle('d-none', !active);
    getModalRoot()?.querySelector('.schedule-one-on-one-adjust-footer')?.classList.toggle('d-none', active);
    const periodSummary = qs('msscPeriodSummary');
    if (active) periodSummary?.classList.add('d-none');
    else if (state.step !== 'setup') periodSummary?.classList.remove('d-none');
    if (active) {
      const stepPanelId = `msscStep${state.step.charAt(0).toUpperCase()}${state.step.slice(1)}`;
      (getModalRoot() || document).querySelectorAll('.mssc-step-panel').forEach((panel) => {
        if (!panel) return;
        panel.classList.toggle('d-none', panel.id !== stepPanelId);
      });
    } else {
      refreshStepPanelVisibility();
    }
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

  function validateTargetsStep() {
    syncTargetsStepUi();
    const mode = effectiveTargetMode();
    state.targetMode = mode;
    if (mode === 'classes') {
      if (!state.selectedClasses.length) {
        showFormAlert('Add at least one class.');
        return false;
      }
    } else if (!state.selectedPrograms.length) {
      showFormAlert('Add at least one program.');
      return false;
    }
    showFormAlert('');
    return true;
  }

  function selectedClassIds() {
    return state.selectedClasses
      .map((row) => normalizeSelectedClassIdForApi(row.classId))
      .filter(Boolean);
  }

  function renderSelectedClassTable() {
    const body = qs('msscSelectedClassTableBody');
    const summary = qs('msscPeriodSummary');
    if (summary) summary.innerHTML = formatPeriodSummary();
    if (!body) return;
    const rows = state.selectedClasses;
    const countEl = qs('msscSelectedClassCount');
    if (countEl) countEl.textContent = String(rows.length);
    if (!rows.length) {
      body.innerHTML = '<tr><td colspan="2" class="mssc-empty"><i class="bi bi-easel" aria-hidden="true"></i>No classes selected yet.</td></tr>';
      return;
    }
    body.innerHTML = rows.map((row) => {
      const id = escapeHtml(row.classId);
      const label = escapeHtml(row.label || row.classId);
      return `<tr data-class-id="${id}">
        <td class="fw-semibold">${label}</td>
        <td class="text-end mssc-col-actions">
          <button type="button" class="btn btn-sm btn-outline-danger mssc-remove-class" data-class-id="${id}" aria-label="Remove ${label}"><i class="bi bi-trash me-1" aria-hidden="true"></i>Remove</button>
        </td>
      </tr>`;
    }).join('');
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

  function resolvePickerClassMaxCapacity(item) {
    const raw = item?.enrollment?.maxCapacity ?? item?.maxCapacity ?? item?.lifecycle?.maxCapacity ?? item?.capacity;
    const max = Number(raw);
    return Number.isFinite(max) ? max : 0;
  }

  function isSessionCreatorGroupClassItem(item) {
    const mode = String(item?.registrationMode || item?.lifecycle?.registrationMode || '').trim().toLowerCase();
    if (mode && mode !== 'rolling') return false;
    const max = resolvePickerClassMaxCapacity(item);
    if (max === 1) return false;
    if (max > 1) return true;
    const choiceIds = sessionCreatorEligibleClassIds();
    const classId = String(item?.id || '').trim();
    return classId && choiceIds.has(classId);
  }

  function sessionCreatorEligibleClassIds() {
    return new Set(
      (Array.isArray(state.classChoices) ? state.classChoices : [])
        .map((row) => String(row.classId || '').trim())
        .filter(Boolean)
    );
  }

  function sessionCreatorEligibleClassFilter(item) {
    const classId = String(item?.id || '').trim();
    if (!classId) return false;
    return isSessionCreatorGroupClassItem(item);
  }

  function normalizeSelectedClassIdForApi(classId) {
    const raw = String(classId || '').trim();
    if (!raw) return '';
    const choices = Array.isArray(state.classChoices) ? state.classChoices : [];
    const match = choices.find((row) => {
      const choiceId = String(row.classId || '').trim();
      return choiceId === raw || choiceId.endsWith(raw) || raw.endsWith(choiceId);
    });
    return String(match?.classId || raw).trim();
  }

  function prepareGenericPickerForSessionCreator() {
    const pickerEl = qs('genericPickerModal');
    const stack = global.SchoolModalStack;
    if (pickerEl && stack?.mountModalToBody) stack.mountModalToBody(pickerEl);
  }

  function applyClassesFromGenericPicker(items) {
    const rows = (Array.isArray(items) ? items : [])
      .map((item) => {
        const classId = String(item?.id || '').trim();
        const label = String(item?.title || item?.displayName || item?.name || classId).trim();
        return classId ? { classId, label } : null;
      })
      .filter(Boolean);
    state.selectedClasses = rows.sort((a, b) => String(a.label).localeCompare(String(b.label), undefined, { sensitivity: 'base' }));
    setTargetMode('classes', { clearOtherSelections: false });
    renderSelectedClassTable();
  }

  async function openClassPicker() {
    if (!global.GenericPicker?.open || !global.GenericPickerPresets?.class) {
      showFormAlert('Class picker is not available. Reload the page and try again.');
      return;
    }
    if (!state.classChoices.length) {
      showFormAlert('No eligible classes are available to pick.');
      return;
    }
    prepareGenericPickerForSessionCreator();
    const pickerContext = global.GenericPickerContexts?.activeOrganizationScope
      ? global.GenericPickerContexts.activeOrganizationScope({ label: 'Active Organization' })
      : undefined;
    const selectedItems = state.selectedClasses.map((row) => ({
      id: row.classId,
      title: row.label || row.classId
    }));
    global.GenericPicker.open(global.GenericPickerPresets.class({
      title: 'Add classes',
      icon: 'bi-easel-fill',
      placeholder: 'Search classes...',
      searchFields: 'id,title,status,registrationMode,deliveryDepartmentName',
      multiselect: true,
      selectedItems,
      context: pickerContext,
      itemFilter: sessionCreatorEligibleClassFilter,
      onSelect: (items) => {
        applyClassesFromGenericPicker(items);
        showFormAlert('');
      }
    }));
    const pickerEl = qs('genericPickerModal');
    if (pickerEl && global.SchoolModalStack?.raiseAboveOpenModals) {
      pickerEl.addEventListener('shown.bs.modal', () => {
        global.SchoolModalStack.raiseAboveOpenModals(pickerEl);
      }, { once: true });
    }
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
      const hintText = selectable
        ? (row.enrollmentWarning || timeSourceHint(row))
        : (row.ineligibleReason || 'Not eligible for this date range.');
      const hint = escapeHtml(hintText);
      const checked = selectable ? ' checked' : '';
      const disabled = selectable ? '' : ' disabled';
      const rowClass = selectable ? 'mssc-class-row' : 'mssc-class-row mssc-class-row--disabled';
      return `<tr class="${rowClass}" data-class-id="${classId}">
        <td class="mssc-col-check"><input type="checkbox" class="form-check-input" data-class-id="${classId}"${checked}${disabled} aria-label="Select ${title}"></td>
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
      programIds: state.targetMode === 'programs' ? programIds() : [],
      programs: state.targetMode === 'programs' ? state.selectedPrograms.slice() : [],
      selectionMode: state.targetMode,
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
    state.classChoices = Array.isArray(data.classChoices) ? data.classChoices : [];
    const picker = global.ProgramRegistrationProgramPicker;
    if (picker && typeof picker.configure === 'function') {
      picker.configure({ programChoices: state.programChoices });
    }
  }

  async function loadClassesForTargets() {
    syncTargetsStepUi();
    const targetMode = effectiveTargetMode();
    const setup = validateSetupStep();
    if (!setup) {
      showFormAlert('Start date and end date are required. Go back to Schedule and set the window.');
      return false;
    }
    if (!validateTargetsStep()) return false;
    resolveApiUrls();
    const classIds = targetMode === 'classes' ? selectedClassIds() : [];
    setLoading(true, 'Loading classes…');
    try {
      const body = {
        startDate: setup.startDate,
        endDate: setup.endDate
      };
      if (targetMode === 'classes') {
        if (!classIds.length) {
          setLoading(false);
          showFormAlert('Add at least one class.');
          return false;
        }
        body.classIds = classIds;
      } else {
        body.programIds = programIds();
        body.programs = state.selectedPrograms;
      }
      const data = await fetchJson(state.api.classes, {
        method: 'POST',
        body: JSON.stringify(body)
      });
      state.classes = Array.isArray(data.classes) ? data.classes : [];
      if (targetMode === 'classes' && !state.classes.length) {
        setLoading(false);
        showFormAlert('No classes could be loaded for your selection.');
        return false;
      }
      renderClassTable();
      state.targetMode = targetMode;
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
      if (isKnownClassLaunch()) {
        await runKnownClassPreflightFromSetup();
        return;
      }
      if (!validateSetupStep()) return;
      renderProgramTable();
      renderSelectedClassTable();
      setStep('targets');
      return;
    }
    if (state.step === 'targets') {
      if (!validateTargetsStep()) return;
      const ok = await loadClassesForTargets();
      if (ok) {
        setStep('classes');
        showFormAlert('');
      }
    }
  }

  function onBack() {
    if (state.step === 'preflight') {
      setStep(isKnownClassLaunch() ? 'setup' : 'classes');
      return;
    }
    if (state.step === 'classes') {
      setStep('targets');
      return;
    }
    if (state.step === 'targets') {
      setStep('setup');
    }
  }

  function resetModalState() {
    state.preflight = null;
    state.classes = [];
    state.selectedPrograms = [];
    state.selectedClasses = [];
    state.targetMode = 'programs';
    state.launchMode = 'standard';
    state.knownClassLaunch = null;
    qs('msscKnownClassBanner')?.classList.add('d-none');
    setSessionCreatorSubtitle('');
    setStep('setup');
    setLoading(false);
    if (qs('msscSkipHolidays')) qs('msscSkipHolidays').checked = true;
    const programsRadio = qs('msscTargetModePrograms');
    const classesRadio = qs('msscTargetModeClasses');
    if (programsRadio) programsRadio.checked = true;
    if (classesRadio) classesRadio.checked = false;
    syncTargetsStepUi();
    renderProgramTable();
    renderSelectedClassTable();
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
    qs('msscPickClassesBtn')?.addEventListener('click', () => {
      setTargetMode('classes', { clearOtherSelections: false });
      void openClassPicker();
    });
    modalEl?.querySelectorAll('input[name="msscTargetMode"]').forEach((input) => {
      input.addEventListener('change', () => {
        setTargetMode(readTargetModeFromUi());
      });
    });
    qs('msscSelectedClassTableBody')?.addEventListener('click', (event) => {
      const btn = event.target.closest('.mssc-remove-class');
      if (!btn) return;
      const classId = String(btn.dataset.classId || '').trim();
      state.selectedClasses = state.selectedClasses.filter((row) => row.classId !== classId);
      renderSelectedClassTable();
    });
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

  async function openMasterScheduleSessionCreatorModal(options) {
    wireModal();
    resolveApiUrls();
    resetModalState();
    const launchOpts = options && typeof options === 'object' ? options : null;
    const knownApplied = launchOpts ? applyKnownClassLaunchToUi(launchOpts) : false;
    showModal(state.modal);
    try {
      setLoading(true, knownApplied ? 'Loading class…' : 'Loading programs…');
      await loadBootstrap();
      setLoading(false);
      setStep('setup');
      if (knownApplied) {
        renderSelectedClassTable();
        updateFooterForStep('setup');
      }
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
