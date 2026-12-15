(function (global) {
  'use strict';

  const BOOTSTRAP_URL = '/school/schedules/api/teacher-program-slot-availability/bootstrap';
  const EVALUATE_URL = '/school/schedules/api/teacher-program-slot-availability';

  const state = {
    step: 'form',
    programChoices: [],
    defaultDurationMinutes: 180,
    defaultDayWindowStart: '09:00',
    defaultDayWindowEnd: '18:30',
    departmentId: '',
    departmentName: '',
    programId: '',
    programLabel: '',
    modal: null,
    dayWindowModal: null,
    wired: false,
    bootstrapLoaded: false,
    lastEvaluationMode: 'slot'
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
    if (visible) {
      qs('tpsaStepForm')?.classList.add('d-none');
      qs('tpsaStepResults')?.classList.add('d-none');
    }
  }

  function hasSlotStartTime() {
    return Boolean(String(qs('tpsaStartTime')?.value || '').trim());
  }

  function clockToMinutes(clock) {
    const parts = String(clock || '').trim().split(':');
    const h = Number(parts[0]);
    const m = Number(parts[1]);
    if (!Number.isFinite(h) || !Number.isFinite(m)) return NaN;
    return h * 60 + m;
  }

  function readDayWindowTimes() {
    return {
      start: String(qs('tpsaDayWindowStart')?.value || state.defaultDayWindowStart).trim() || state.defaultDayWindowStart,
      end: String(qs('tpsaDayWindowEnd')?.value || state.defaultDayWindowEnd).trim() || state.defaultDayWindowEnd
    };
  }

  function updateDayWindowSummary() {
    const { start, end } = readDayWindowTimes();
    const summary = qs('tpsaDayWindowSummary');
    if (summary) summary.textContent = `${start}–${end}`;
    qs('tpsaDayWindowHint')?.classList.toggle('d-none', hasSlotStartTime());
  }

  function syncTimeModeSections() {
    const slotMode = hasSlotStartTime();
    qs('tpsaDurationSection')?.classList.toggle('d-none', !slotMode);
    updateDayWindowSummary();
  }

  const WEEKDAY_COLUMN_HEADERS = ['Su', 'M', 'T', 'W', 'Th', 'F', 'S'];

  function formatWeekdayColumnHeader(isoDate) {
    const token = String(isoDate || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(token)) return token;
    const d = new Date(`${token}T12:00:00Z`);
    return WEEKDAY_COLUMN_HEADERS[d.getUTCDay()] || '';
  }

  function formatClassDateTooltip(isoDate) {
    const token = String(isoDate || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(token)) return token;
    const d = new Date(`${token}T12:00:00Z`);
    const labels = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    return `${labels[d.getUTCDay()]} ${token}`;
  }

  function countDayWindowGridCells(teacher, dates) {
    const busyByDate = teacher?.windowBusyByDate || {};
    let busy = 0;
    let total = 0;
    (Array.isArray(dates) ? dates : []).forEach((date) => {
      const flags = Array.isArray(busyByDate[date]) ? busyByDate[date] : [];
      flags.forEach((isBusy) => {
        total += 1;
        if (isBusy) busy += 1;
      });
    });
    return { busy, total, free: Math.max(0, total - busy) };
  }

  function setDayWindowModalError(message) {
    const el = qs('tpsaDayWindowModalError');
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

  function getDayWindowModal() {
    if (state.dayWindowModal) return state.dayWindowModal;
    const el = qs('tpsaDayWindowModal');
    if (el && global.bootstrap?.Modal) {
      if (el.parentElement !== global.document.body) {
        global.document.body.appendChild(el);
      }
      state.dayWindowModal = global.bootstrap.Modal.getOrCreateInstance(el);
    }
    return state.dayWindowModal;
  }

  function raiseNestedModal(modalEl) {
    if (modalEl && global.SchoolModalStack?.raiseAboveOpenModals) {
      global.SchoolModalStack.raiseAboveOpenModals(modalEl);
    }
  }

  function openDayWindowModal() {
    setDayWindowModalError('');
    const { start, end } = readDayWindowTimes();
    if (qs('tpsaDayWindowStart')) qs('tpsaDayWindowStart').value = start;
    if (qs('tpsaDayWindowEnd')) qs('tpsaDayWindowEnd').value = end;
    const el = qs('tpsaDayWindowModal');
    getDayWindowModal()?.show();
    raiseNestedModal(el);
  }

  function saveDayWindowModal() {
    const start = String(qs('tpsaDayWindowStart')?.value || '').trim();
    const end = String(qs('tpsaDayWindowEnd')?.value || '').trim();
    const startMin = clockToMinutes(start);
    const endMin = clockToMinutes(end);
    if (!Number.isFinite(startMin) || !Number.isFinite(endMin) || endMin <= startMin) {
      setDayWindowModalError('End time must be after start time.');
      return;
    }
    setDayWindowModalError('');
    updateDayWindowSummary();
    getDayWindowModal()?.hide();
  }

  function updateProgramSummary() {
    const summary = qs('tpsaSelectedProgramSummary');
    if (!summary) return;
    if (!state.programId) {
      summary.textContent = 'No program selected';
      summary.classList.add('text-muted');
      return;
    }
    summary.classList.remove('text-muted');
    const dept = String(state.departmentName || '').trim();
    summary.textContent = dept ? `${dept} · ${state.programLabel}` : state.programLabel;
  }

  function updateChrome() {
    const checkBtn = qs('tpsaCheckBtn');
    const backBtn = qs('tpsaBackToFormBtn');
    const pickBtn = qs('tpsaPickProgramBtn');
    checkBtn?.classList.toggle('d-none', state.step !== 'form');
    backBtn?.classList.toggle('d-none', state.step !== 'results');
    if (pickBtn) {
      pickBtn.innerHTML = state.programId
        ? '<i class="bi bi-journal-bookmark me-1" aria-hidden="true"></i>Change program'
        : '<i class="bi bi-journal-bookmark me-1" aria-hidden="true"></i>Pick program';
    }
  }

  function showStep(step) {
    state.step = step;
    setLoading(false);
    qs('tpsaStepForm')?.classList.toggle('d-none', step !== 'form');
    qs('tpsaStepResults')?.classList.toggle('d-none', step !== 'results');
    updateChrome();
    if (step === 'form') {
      syncTimeModeSections();
      updateProgramSummary();
    }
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
      qs('tpsaDurationGroup')?.querySelector('[data-tpsa-duration="3"]')?.classList.add('active');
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

  function selectedWeekdays() {
    const out = [];
    document.querySelectorAll('[data-tpsa-weekday]').forEach((el) => {
      if (el.checked) out.push(Number(el.getAttribute('data-tpsa-weekday')));
    });
    return out;
  }

  function raiseProgramPickerModal() {
    const pickerEl = qs('programRegistrationProgramPickerModal');
    raiseNestedModal(pickerEl);
  }

  function openProgramPicker() {
    const Picker = global.ProgramRegistrationProgramPicker;
    if (!Picker) {
      setError('Program picker is not available on this page.');
      return;
    }
    if (!state.programChoices.length) {
      setError('No programs are available to pick.');
      return;
    }
    Picker.configure({ programChoices: state.programChoices });
    Picker.open({
      layout: 'columns',
      selectionMode: 'single',
      title: 'Pick program',
      selectedIds: state.programId ? [state.programId] : [],
      onDone: (result) => {
        const ids = Array.isArray(result?.programIds) ? result.programIds : [];
        const programId = String(ids[0] || '').trim();
        if (!programId) return;
        state.programId = programId;
        state.programLabel = String(result?.labels?.[0] || programId).trim();
        state.departmentId = String(result?.departmentIds?.[0] || '').trim();
        state.departmentName = String(result?.departmentNames?.[0] || '').trim();
        if (!state.departmentId) {
          const match = state.programChoices.find((row) => String(row?.programId || row?.id || '').trim() === programId);
          if (match) {
            state.departmentId = String(match.departmentId || '').trim();
            state.departmentName = String(match.departmentName || '').trim();
          }
        }
        updateProgramSummary();
        setError('');
      }
    });
    raiseProgramPickerModal();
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

  function renderDayWindowScheduleGrid(teacher, payload) {
    const dates = Array.isArray(payload?.occurrenceDates) ? payload.occurrenceDates : [];
    const chunks = Array.isArray(payload?.windowTimeChunks) ? payload.windowTimeChunks : [];
    const busyByDate = teacher?.windowBusyByDate || {};
    if (!dates.length || !chunks.length) {
      return '<div class="text-muted small">No class days or time chunks to display.</div>';
    }
    const timeCol = '2.65rem';
    const style = `grid-template-columns:${timeCol} repeat(${dates.length}, minmax(18px, 1fr));`;
    let html = '<div class="tpsa-schedule-grid-wrap"><div class="tpsa-schedule-grid" style="' + style + '" role="img" aria-label="Time by day grid in 30 minute blocks">';
    html += '<div class="tpsa-schedule-grid-corner" aria-hidden="true"></div>';
    dates.forEach((date) => {
      const label = escapeHtml(formatWeekdayColumnHeader(date));
      const tip = escapeHtml(formatClassDateTooltip(date));
      html += `<div class="tpsa-schedule-grid-date" title="${tip}">${label}</div>`;
    });
    chunks.forEach((chunk, chunkIdx) => {
      const startTime = String(chunk?.startTime || '');
      const endTime = String(chunk?.endTime || '');
      const onHour = startTime.endsWith(':00');
      html += `<div class="tpsa-schedule-grid-time${onHour ? ' tpsa-schedule-grid-time-hour' : ''}">${onHour ? escapeHtml(startTime.slice(0, 5)) : ''}</div>`;
      dates.forEach((date) => {
        const flags = Array.isArray(busyByDate[date]) ? busyByDate[date] : [];
        const isBusy = Boolean(flags[chunkIdx]);
        const cls = isBusy ? 'tpsa-schedule-grid-cell-busy' : 'tpsa-schedule-grid-cell-free';
        const title = escapeHtml(`${formatClassDateTooltip(date)} · ${startTime}–${endTime}`);
        html += `<div class="tpsa-schedule-grid-cell ${cls}" title="${title}" aria-label="${title}"></div>`;
      });
    });
    html += '</div></div>';
    return html;
  }

  function formatResultsSummary(payload) {
    const parts = [];
    if (state.programLabel) parts.push(state.programLabel);
    parts.push(`${payload.occurrenceCount || 0} class day(s)`);
    if (payload.evaluationMode === 'dayWindow') {
      const start = payload.dayWindowStart || state.defaultDayWindowStart;
      const end = payload.dayWindowEnd || state.defaultDayWindowEnd;
      const chunkMin = Number(payload.windowChunkMinutes) || 30;
      parts.push(`Day window ${start}–${end}`);
      parts.push(`${chunkMin} min rows`);
    } else {
      parts.push(`${payload.startTime || ''}–${payload.endTime || ''}`);
      parts.push(`${payload.durationMinutes || ''} min`);
    }
    return parts.filter(Boolean).join(' · ');
  }

  function renderResults(payload) {
    state.lastEvaluationMode = payload?.evaluationMode === 'dayWindow' ? 'dayWindow' : 'slot';
    const list = qs('tpsaResultsList');
    const empty = qs('tpsaResultsEmpty');
    const summary = qs('tpsaResultsSummary');
    const teachers = Array.isArray(payload?.teachers) ? payload.teachers : [];
    if (summary) summary.textContent = formatResultsSummary(payload);
    if (!list || !empty) return;
    if (!teachers.length) {
      list.innerHTML = '';
      empty.classList.remove('d-none');
      return;
    }
    empty.classList.add('d-none');
    list.innerHTML = teachers.map((row) => {
      const barHtml = state.lastEvaluationMode === 'dayWindow'
        ? renderDayWindowScheduleGrid(row, payload)
        : renderAvailabilityBar(row.daySegments);
      let statsSuffix;
      if (state.lastEvaluationMode === 'dayWindow') {
        const { free, total } = countDayWindowGridCells(row, payload.occurrenceDates);
        statsSuffix = total
          ? `${free}/${total} free 30-min chunks`
          : 'no schedule grid';
      } else {
        statsSuffix = `${escapeHtml(String(row.conflictPercent ?? 0))}% conflict`;
      }
      return ''
        + '<div class="tpsa-teacher-row">'
        + '<div class="tpsa-teacher-row-head">'
        + `<div class="tpsa-teacher-name">${escapeHtml(row.displayName || row.personId || '')}</div>`
        + `<div class="tpsa-teacher-stats">${escapeHtml(String(row.freePercent ?? 0))}% free · `
        + statsSuffix
        + (Number.isFinite(row.sessionCount) ? ` · ${row.sessionCount} session(s) in range` : '')
        + '</div>'
        + '</div>'
        + barHtml
        + '</div>';
    }).join('');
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

  function applyBootstrapDefaults(body) {
    state.programChoices = Array.isArray(body.programChoices) ? body.programChoices : [];
    state.defaultDurationMinutes = Number(body.defaultDurationMinutes) || 180;
    state.defaultDayWindowStart = String(body.defaultDayWindowStart || '09:00').trim() || '09:00';
    state.defaultDayWindowEnd = String(body.defaultDayWindowEnd || '18:30').trim() || '18:30';
    if (qs('tpsaDayWindowStart')) qs('tpsaDayWindowStart').value = state.defaultDayWindowStart;
    if (qs('tpsaDayWindowEnd')) qs('tpsaDayWindowEnd').value = state.defaultDayWindowEnd;
    updateDayWindowSummary();
    syncTpsaDurationChipActive();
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
    applyBootstrapDefaults(body);
    state.bootstrapLoaded = true;
  }

  async function runCheck() {
    setError('');
    const startDate = String(qs('tpsaStartDate')?.value || '').trim();
    const limitMode = readTpsaLimitMode();
    const endDate = String(qs('tpsaEndDate')?.value || '').trim();
    const sessionCount = Number(qs('tpsaSessionCount')?.value || 4);
    const startTime = String(qs('tpsaStartTime')?.value || '').trim();
    const dayWindowStart = String(qs('tpsaDayWindowStart')?.value || '').trim();
    const dayWindowEnd = String(qs('tpsaDayWindowEnd')?.value || '').trim();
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
    const payload = {
      programId: state.programId,
      departmentId: state.departmentId,
      startDate,
      endDate: limitMode === 'endDate' ? endDate : '',
      limitMode,
      sessionCount: limitMode === 'count' ? sessionCount : undefined,
      skipHolidays,
      weekdays
    };
    if (startTime) {
      payload.startTime = startTime;
      payload.durationMinutes = durationMinutes;
    } else {
      payload.dayWindowStart = dayWindowStart || state.defaultDayWindowStart;
      payload.dayWindowEnd = dayWindowEnd || state.defaultDayWindowEnd;
    }
    const res = await fetch(EVALUATE_URL, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(payload)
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
    qs('tpsaPickProgramBtn')?.addEventListener('click', () => openProgramPicker());
    qs('tpsaDayWindowBtn')?.addEventListener('click', () => openDayWindowModal());
    qs('tpsaDayWindowSaveBtn')?.addEventListener('click', () => saveDayWindowModal());
    qs('tpsaBackToFormBtn')?.addEventListener('click', () => showStep('form'));
    qs('tpsaCheckBtn')?.addEventListener('click', () => {
      void runCheck();
    });
    qs('tpsaStartTime')?.addEventListener('input', syncTimeModeSections);
    qs('tpsaStartTime')?.addEventListener('change', syncTimeModeSections);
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
      showStep('form');
      getModal()?.show();
    } catch (error) {
      setLoading(false);
      showStep('form');
      setError(error?.message || 'Unable to open availability tool.');
      getModal()?.show();
    }
  }

  global.openTeacherProgramSlotAvailabilityModal = openModal;
})(typeof window !== 'undefined' ? window : globalThis);