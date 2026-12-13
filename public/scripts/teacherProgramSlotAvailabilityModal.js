(function (global) {
  'use strict';

  const BOOTSTRAP_URL = '/school/schedules/api/teacher-program-slot-availability/bootstrap';
  const EVALUATE_URL = '/school/schedules/api/teacher-program-slot-availability';

  const state = {
    step: 'departments',
    programChoices: [],
    defaultDurationMinutes: 180,
    departmentId: '',
    departmentName: '',
    programId: '',
    programLabel: '',
    modal: null,
    wired: false,
    bootstrapLoaded: false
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

  function compareAlpha(a, b) {
    return String(a || '').localeCompare(String(b || ''), undefined, { sensitivity: 'base' });
  }

  function normalizeChoice(row) {
    const programId = String(row?.programId || row?.id || '').trim();
    if (!programId) return null;
    return {
      programId,
      label: String(row?.label || programId).trim(),
      departmentId: String(row?.departmentId || '__unassigned__').trim() || '__unassigned__',
      departmentName: String(row?.departmentName || 'Unassigned').trim() || 'Unassigned',
      departmentCode: String(row?.departmentCode || '').trim()
    };
  }

  function groupChoicesByDepartment(choices) {
    const groups = new Map();
    (Array.isArray(choices) ? choices : []).forEach((raw) => {
      const row = normalizeChoice(raw);
      if (!row) return;
      if (!groups.has(row.departmentId)) {
        groups.set(row.departmentId, {
          departmentId: row.departmentId,
          departmentName: row.departmentName,
          departmentCode: row.departmentCode,
          programs: []
        });
      }
      groups.get(row.departmentId).programs.push(row);
    });
    const list = Array.from(groups.values());
    list.forEach((group) => {
      group.programs.sort((a, b) => compareAlpha(a.label, b.label));
    });
    list.sort((a, b) => compareAlpha(a.departmentName, b.departmentName));
    return list;
  }

  function setError(message) {
    const el = qs('tpsaError');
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

  function setLoading(visible, label) {
    qs('tpsaLoading')?.classList.toggle('d-none', !visible);
    const labelEl = qs('tpsaLoadingLabel');
    if (labelEl && label) labelEl.textContent = label;
    qs('tpsaStepPicker')?.classList.toggle('d-none', visible || state.step === 'form' || state.step === 'results');
    if (!visible) {
      qs('tpsaStepPicker')?.classList.toggle('d-none', state.step !== 'departments' && state.step !== 'programs');
      qs('tpsaStepForm')?.classList.toggle('d-none', state.step !== 'form');
      qs('tpsaStepResults')?.classList.toggle('d-none', state.step !== 'results');
    } else {
      qs('tpsaStepForm')?.classList.add('d-none');
      qs('tpsaStepResults')?.classList.add('d-none');
      qs('tpsaStepPicker')?.classList.add('d-none');
    }
  }

  function updateChrome() {
    const backRail = qs('tpsaBackRail');
    const breadcrumb = qs('tpsaBreadcrumb');
    const checkBtn = qs('tpsaCheckBtn');
    const changeBtn = qs('tpsaChangeProgramBtn');
    if (backRail) {
      backRail.classList.toggle('d-none', state.step !== 'programs');
    }
    if (breadcrumb) {
      if (state.step === 'departments') breadcrumb.textContent = 'Departments';
      else if (state.step === 'programs') breadcrumb.textContent = state.departmentName || 'Programs';
      else if (state.step === 'form') breadcrumb.textContent = 'Schedule slot';
      else breadcrumb.textContent = 'Results';
    }
    checkBtn?.classList.toggle('d-none', state.step !== 'form');
    changeBtn?.classList.toggle('d-none', state.step !== 'form' && state.step !== 'results');
  }

  function renderDepartments() {
    const grid = qs('tpsaPickerGrid');
    const empty = qs('tpsaPickerEmpty');
    const groups = groupChoicesByDepartment(state.programChoices);
    if (!grid) return;
    if (!groups.length) {
      grid.innerHTML = '';
      empty?.classList.remove('d-none');
      return;
    }
    empty?.classList.add('d-none');
    grid.innerHTML = groups.map((group) => {
      const sub = group.departmentCode
        ? `${group.departmentCode} · ${group.programs.length} program${group.programs.length === 1 ? '' : 's'}`
        : `${group.programs.length} program${group.programs.length === 1 ? '' : 's'}`;
      return ''
        + '<button type="button" class="prg-reg-picker-tile" data-tpsa-action="department"'
        + ` data-department-id="${escapeHtml(group.departmentId)}" data-department-name="${escapeHtml(group.departmentName)}">`
        + '<div class="d-flex justify-content-between align-items-start gap-2">'
        + `<div class="prg-reg-picker-tile-title">${escapeHtml(group.departmentName)}</div>`
        + '<i class="bi bi-chevron-right text-muted" aria-hidden="true"></i>'
        + '</div>'
        + `<div class="prg-reg-picker-tile-sub">${escapeHtml(sub)}</div>`
        + '</button>';
    }).join('');
  }

  function renderPrograms() {
    const grid = qs('tpsaPickerGrid');
    const empty = qs('tpsaPickerEmpty');
    const groups = groupChoicesByDepartment(state.programChoices);
    const group = groups.find((g) => g.departmentId === state.departmentId);
    const programs = group ? group.programs : [];
    if (!grid) return;
    if (!programs.length) {
      grid.innerHTML = '';
      empty?.classList.remove('d-none');
      return;
    }
    empty?.classList.add('d-none');
    grid.innerHTML = programs.map((program) => {
      const selected = state.programId === program.programId;
      return ''
        + `<button type="button" class="prg-reg-picker-tile${selected ? ' is-selected' : ''}" data-tpsa-action="program"`
        + ` data-program-id="${escapeHtml(program.programId)}" data-program-label="${escapeHtml(program.label)}">`
        + '<div class="d-flex justify-content-between align-items-start gap-2">'
        + `<div class="prg-reg-picker-tile-title">${escapeHtml(program.label)}</div>`
        + (selected
          ? '<i class="bi bi-check-circle-fill text-primary" aria-hidden="true"></i>'
          : '<i class="bi bi-circle text-muted opacity-50" aria-hidden="true"></i>')
        + '</div>'
        + '</button>';
    }).join('');
  }

  function renderPicker() {
    if (state.step === 'departments') renderDepartments();
    else if (state.step === 'programs') renderPrograms();
  }

  function syncTpsaDurationChipActive() {
    const minutes = Number(state.defaultDurationMinutes) || 180;
    const hours = Math.round((minutes / 60) * 2) / 2;
    let matched = false;
    qs('tpsaDurationGroup')?.querySelectorAll('[data-tpsa-duration]').forEach((btn) => {
      const chipHours = Number(btn.getAttribute('data-tpsa-duration'));
      const isActive = !matched && Number.isFinite(chipHours) && chipHours === hours;
      if (isActive) matched = true;
      btn.classList.toggle('active', isActive);
    });
    if (!matched) {
      const fallback = qs('tpsaDurationGroup')?.querySelector('[data-tpsa-duration="3"]');
      fallback?.classList.add('active');
    }
  }

  function readTpsaLimitMode() {
    return qs('tpsaLimitModeCount')?.checked ? 'count' : 'endDate';
  }

  function syncTpsaLimitModeSections() {
    const mode = readTpsaLimitMode();
    qs('tpsaEndDateSection')?.classList.toggle('d-none', mode !== 'endDate');
    qs('tpsaSessionCountSection')?.classList.toggle('d-none', mode !== 'count');
  }

  function readTpsaDurationMinutes() {
    const active = qs('tpsaDurationGroup')?.querySelector('[data-tpsa-duration].active');
    const hours = Number(active?.getAttribute('data-tpsa-duration') || 3);
    return Math.round(hours * 60);
  }

  function showStep(step) {
    state.step = step;
    setLoading(false);
    qs('tpsaStepPicker')?.classList.toggle('d-none', step !== 'departments' && step !== 'programs');
    qs('tpsaStepForm')?.classList.toggle('d-none', step !== 'form');
    qs('tpsaStepResults')?.classList.toggle('d-none', step !== 'results');
    updateChrome();
    if (step === 'departments' || step === 'programs') renderPicker();
    if (step === 'form') {
      const summary = qs('tpsaSelectedProgramSummary');
      if (summary) {
        summary.textContent = `${state.departmentName} · ${state.programLabel}`;
      }
      syncTpsaDurationChipActive();
      syncTpsaLimitModeSections();
    }
  }

  function selectedWeekdays() {
    const out = [];
    document.querySelectorAll('[data-tpsa-weekday]').forEach((el) => {
      if (el.checked) out.push(Number(el.getAttribute('data-tpsa-weekday')));
    });
    return out;
  }

  function renderAvailabilityBar(daySegments) {
    const segments = Array.isArray(daySegments) ? daySegments : [];
    if (!segments.length) {
      return '<div class="tpsa-avail-bar" aria-hidden="true"></div>';
    }
    const inner = segments.map((seg) => {
      const slotMin = Math.max(1, Number(seg.slotMinutes) || 1);
      const conflictMin = Math.max(0, Number(seg.conflictMinutes) || 0);
      const freeMin = Math.max(0, slotMin - conflictMin);
      const freePct = (freeMin / slotMin) * 100;
      const conflictPct = 100 - freePct;
      return ''
        + '<div class="tpsa-avail-segment">'
        + (freePct > 0 ? `<div class="tpsa-avail-segment-free" style="width:${freePct}%"></div>` : '')
        + (conflictPct > 0 ? `<div class="tpsa-avail-segment-conflict" style="width:${conflictPct}%"></div>` : '')
        + '</div>';
    }).join('');
    return `<div class="tpsa-avail-bar" role="img" aria-label="Availability by class day">${inner}</div>`;
  }

  function renderResults(payload) {
    const list = qs('tpsaResultsList');
    const empty = qs('tpsaResultsEmpty');
    const summary = qs('tpsaResultsSummary');
    const teachers = Array.isArray(payload?.teachers) ? payload.teachers : [];
    if (summary) {
      summary.textContent = [
        payload.programId ? state.programLabel : '',
        `${payload.occurrenceCount || 0} class day(s)`,
        `${payload.startTime || ''}–${payload.endTime || ''}`,
        `${payload.durationMinutes || ''} min`
      ].filter(Boolean).join(' · ');
    }
    if (!list || !empty) return;
    if (!teachers.length) {
      list.innerHTML = '';
      empty.classList.remove('d-none');
      return;
    }
    empty.classList.add('d-none');
    list.innerHTML = teachers.map((row) => ''
      + '<div class="tpsa-teacher-row">'
      + '<div class="tpsa-teacher-row-head">'
      + `<div class="tpsa-teacher-name">${escapeHtml(row.displayName || row.personId || '')}</div>`
      + `<div class="tpsa-teacher-stats">${escapeHtml(String(row.freePercent ?? 0))}% free · `
      + `${escapeHtml(String(row.conflictPercent ?? 0))}% conflict`
      + (Number.isFinite(row.sessionCount) ? ` · ${row.sessionCount} session(s) in range` : '')
      + '</div>'
      + '</div>'
      + renderAvailabilityBar(row.daySegments)
      + '</div>').join('');
  }

  function getModal() {
    if (state.modal) return state.modal;
    const el = qs('teacherProgramSlotAvailabilityModal');
    if (el && global.bootstrap?.Modal) {
      if (el.parentElement !== global.document.body) {
        global.document.body.appendChild(el);
      }
      state.modal = global.bootstrap.Modal.getOrCreateInstance(el);
    }
    return state.modal;
  }

  async function loadBootstrap() {
    if (state.bootstrapLoaded) return;
    setLoading(true, 'Loading programs…');
    setError('');
    const res = await fetch(BOOTSTRAP_URL, { credentials: 'same-origin', headers: { Accept: 'application/json' } });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || body.status === 'error') {
      throw new Error(body.message || 'Unable to load programs.');
    }
    state.programChoices = Array.isArray(body.programChoices) ? body.programChoices : [];
    state.defaultDurationMinutes = Number(body.defaultDurationMinutes) || 180;
    state.bootstrapLoaded = true;
    syncTpsaDurationChipActive();
  }

  async function runCheck() {
    setError('');
    const startDate = String(qs('tpsaStartDate')?.value || '').trim();
    const limitMode = readTpsaLimitMode();
    const endDate = String(qs('tpsaEndDate')?.value || '').trim();
    const sessionCount = Number(qs('tpsaSessionCount')?.value || 4);
    const startTime = String(qs('tpsaStartTime')?.value || '').trim();
    const durationMinutes = readTpsaDurationMinutes();
    const skipHolidays = Boolean(qs('tpsaSkipHolidays')?.checked);
    const weekdays = selectedWeekdays();
    if (!state.programId) {
      setError('Select a program.');
      return;
    }
    if (!startDate) {
      setError('Start date is required.');
      return;
    }
    if (limitMode === 'endDate' && !endDate) {
      setError('End date is required.');
      return;
    }
    if (limitMode === 'count' && (!Number.isFinite(sessionCount) || sessionCount < 1)) {
      setError('Enter a valid number of sessions.');
      return;
    }
    if (!weekdays.length) {
      setError('Select at least one class day.');
      return;
    }
    setLoading(true, 'Checking schedules…');
    const res = await fetch(EVALUATE_URL, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        programId: state.programId,
        departmentId: state.departmentId,
        startDate,
        endDate: limitMode === 'endDate' ? endDate : '',
        limitMode,
        sessionCount: limitMode === 'count' ? sessionCount : undefined,
        skipHolidays,
        startTime,
        durationMinutes,
        weekdays
      })
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || body.status === 'error') {
      setLoading(false);
      showStep('form');
      setError(body.message || 'Check failed.');
      return;
    }
    renderResults(body);
    showStep('results');
    setError('');
  }

  function wireOnce() {
    if (state.wired) return;
    state.wired = true;
    qs('tpsaPickerGrid')?.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-tpsa-action]');
      if (!btn) return;
      const action = btn.getAttribute('data-tpsa-action');
      if (action === 'department') {
        state.departmentId = btn.getAttribute('data-department-id') || '';
        state.departmentName = btn.getAttribute('data-department-name') || '';
        showStep('programs');
        return;
      }
      if (action === 'program') {
        state.programId = btn.getAttribute('data-program-id') || '';
        state.programLabel = btn.getAttribute('data-program-label') || '';
        showStep('form');
      }
    });
    qs('tpsaBackRail')?.addEventListener('click', () => {
      if (state.step === 'programs') showStep('departments');
    });
    qs('tpsaChangeProgramBtn')?.addEventListener('click', () => {
      showStep('departments');
    });
    qs('tpsaCheckBtn')?.addEventListener('click', () => {
      void runCheck();
    });
    qs('tpsaDurationGroup')?.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-tpsa-duration]');
      if (!btn) return;
      qs('tpsaDurationGroup')?.querySelectorAll('[data-tpsa-duration]').forEach((chip) => {
        chip.classList.toggle('active', chip === btn);
      });
    });
    qs('tpsaLimitModeEndDate')?.addEventListener('change', syncTpsaLimitModeSections);
    qs('tpsaLimitModeCount')?.addEventListener('change', syncTpsaLimitModeSections);
    qs('teacherProgramSlotAvailabilityModal')?.addEventListener('hidden.bs.modal', () => {
      setError('');
      setLoading(false);
    });
  }

  async function openModal() {
    wireOnce();
    setError('');
    try {
      await loadBootstrap();
      showStep('departments');
      getModal()?.show();
    } catch (error) {
      setLoading(false);
      setError(error?.message || 'Unable to open availability tool.');
      getModal()?.show();
    }
  }

  global.openTeacherProgramSlotAvailabilityModal = openModal;
})(typeof window !== 'undefined' ? window : globalThis);