(function (global) {
  'use strict';

  const BOOTSTRAP_URL = '/school/schedules/api/teacher-program-slot-availability/bootstrap';
  const EVALUATE_URL = '/school/schedules/api/teacher-program-slot-availability';
  const PERSON_SCHEDULE_URL = '/school/schedules/api/person-schedule';
  const SCHEDULE_REVIEW_ALL_CLASSES_ID = '__schedule_review_all_classes__';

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
    checkRequest: null,
    progressTimer: null,
    results: null,
    preserveResultsOnHide: false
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
    stopLoadingProgress();
    qs('tpsaLoading')?.classList.toggle('d-none', !visible);
    const checkBtn = qs('tpsaCheckBtn');
    if (checkBtn) checkBtn.disabled = visible;
    if (visible) {
      setLoadingProgress(0, label);
      qs('tpsaStepForm')?.classList.add('d-none');
      qs('tpsaStepResults')?.classList.add('d-none');
    }
  }

  function setLoadingProgress(percent, label) {
    const progress = qs('tpsaLoadingProgress');
    if (progress) {
      progress.setAttribute('aria-valuenow', String(percent));
      progress.firstElementChild.style.width = `${percent}%`;
    }
    const labelEl = qs('tpsaLoadingLabel');
    if (labelEl && label) labelEl.textContent = label;
  }

  function stopLoadingProgress() {
    global.clearInterval(state.progressTimer);
    state.progressTimer = null;
  }

  function startLoadingProgress() {
    let percent = 10;
    setLoadingProgress(percent);
    // The search returns one response. Reserve the final steps for receiving and rendering it.
    const waitingLimit = 85;
    state.progressTimer = global.setInterval(() => {
      percent += Math.ceil((waitingLimit - percent) / 8);
      setLoadingProgress(percent);
      if (percent >= waitingLimit) stopLoadingProgress();
    }, 350);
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

  function countDayWindowGridCells(teacher, dateColumns) {
    const busyByDate = teacher?.windowBusyByDate || {};
    let busy = 0;
    let total = 0;
    dateColumns.forEach(({ date }) => {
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
      clearResults();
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

  function renderDayWindowScheduleGrid(teacher, { dateColumns, timeChunks }) {
    const busyByDate = teacher?.windowBusyByDate || {};
    if (!dateColumns.length || !timeChunks.length) {
      return '<div class="text-muted small">No class days or time chunks to display.</div>';
    }
    let html = '<div class="tpsa-schedule-grid-wrap">'
      + `<div class="tpsa-schedule-grid" style="--tpsa-date-count: ${dateColumns.length}" role="img" aria-label="Time by day grid in 30 minute blocks">`;
    html += '<div class="tpsa-schedule-grid-corner" aria-hidden="true"></div>';
    dateColumns.forEach(({ header, dateTitle }) => {
      html += `<div class="tpsa-schedule-grid-date" title="${dateTitle}"><span class="tpsa-schedule-grid-date-label">${header}</span></div>`;
    });
    timeChunks.forEach((chunk, chunkIdx) => {
      const startTime = String(chunk?.startTime || '');
      const endTime = String(chunk?.endTime || '');
      const onHour = startTime.endsWith(':00');
      const timeTitle = escapeHtml(`${startTime}–${endTime}`);
      html += `<div class="tpsa-schedule-grid-time${onHour ? ' tpsa-schedule-grid-time-hour' : ''}">${onHour ? escapeHtml(startTime.slice(0, 5)) : ''}</div>`;
      dateColumns.forEach(({ date, dateTitle }) => {
        const flags = Array.isArray(busyByDate[date]) ? busyByDate[date] : [];
        const isBusy = Boolean(flags[chunkIdx]);
        const cls = isBusy ? 'tpsa-schedule-grid-cell-busy' : 'tpsa-schedule-grid-cell-free';
        const title = `${dateTitle} · ${timeTitle}`;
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

  function isSavedClassSessionEvent(ev) {
    if (!ev || ev.isDraft === true) return false;
    const eventType = String(ev?.eventType || ev?.targetType || '').trim().toLowerCase();
    if (eventType && eventType !== 'class_session' && eventType !== 'session') return false;
    return Boolean(String(ev?.classId || '').trim());
  }

  function isApprovedLeaveScheduleEvent(ev) {
    const candidates = [
      ev?.eventType,
      ev?.targetType,
      ev?.status,
      ev?.role,
      ev?.roleLabel
    ].map((value) => String(value || '').trim().toLowerCase());
    return candidates.some((value) => value === 'leave_request'
      || value === 'approved_leave'
      || value === 'approved_leave_snapshot'
      || value === 'leave');
  }

  function isWorkSessionScheduleEvent(ev) {
    const eventType = String(ev?.eventType || ev?.targetType || '').trim().toLowerCase();
    return eventType === 'work_session';
  }

  function isTeacherAvailabilityScheduleEvent(ev) {
    if (!ev || ev.isDraft === true) return false;
    const core = global.SessionCalendarCore;
    const date = core?.normalizeDateOnly
      ? core.normalizeDateOnly(ev?.date)
      : String(ev?.date || '').trim();
    if (!date) return false;
    return isSavedClassSessionEvent(ev)
      || isWorkSessionScheduleEvent(ev)
      || isApprovedLeaveScheduleEvent(ev);
  }

  function readMasterSchedulePageRange() {
    return {
      startDate: String(global.document.getElementById('sch_startDate')?.value || '').trim(),
      endDate: String(global.document.getElementById('sch_endDate')?.value || '').trim()
    };
  }

  function resolveTeacherScheduleViewRange() {
    const page = readMasterSchedulePageRange();
    if (page.startDate && page.endDate) return page;
    const startDate = String(state.results?.startDate || '').trim();
    const endDate = String(state.results?.endDate || '').trim();
    if (startDate && endDate) return { startDate, endDate };
    return { startDate: '', endDate: '' };
  }

  function mergeScheduleEvents(existing, incoming) {
    const byId = new Map();
    (Array.isArray(existing) ? existing : []).forEach((row) => {
      const id = String(row?.sessionId || row?.id || '').trim();
      if (id) byId.set(id, row);
    });
    (Array.isArray(incoming) ? incoming : []).forEach((row) => {
      const id = String(row?.sessionId || row?.id || '').trim();
      if (id) byId.set(id, row);
    });
    return Array.from(byId.values());
  }

  async function fetchPersonScheduleClassEvents(personId, startDate, endDate) {
    const pid = String(personId || '').trim();
    const start = String(startDate || '').trim();
    const end = String(endDate || '').trim();
    if (!pid || !start || !end) return [];
    const params = new URLSearchParams({
      personId: pid,
      startDate: start,
      endDate: end,
      role: 'teacher'
    });
    const res = await fetch(`${PERSON_SCHEDULE_URL}?${params.toString()}`, {
      cache: 'no-store',
      credentials: 'same-origin',
      headers: { Accept: 'application/json', 'x-ajax-request': 'true' }
    });
    const result = await res.json().catch(() => ({}));
    if (typeof global.applyGuardedApiResult === 'function') {
      const guarded = await global.applyGuardedApiResult(result, {
        busyTitle: 'Schedule Load In Progress',
        replayTitle: 'Schedule Already Loaded'
      });
      if (guarded.stop) return [];
    }
    if (!res.ok || result.status !== 'success') {
      throw new Error(result.message || 'Unable to load teacher schedule.');
    }
    return (Array.isArray(result.events) ? result.events : []).filter(isTeacherAvailabilityScheduleEvent);
  }

  function canOpenTeacherScheduleSessionView() {
    const { startDate, endDate } = resolveTeacherScheduleViewRange();
    return Boolean(
      startDate
      && endDate
      && typeof global.SessionEnrollmentCalendarModal?.open === 'function'
      && qs('sessionEnrollmentCalendarModal')
    );
  }

  async function openTeacherScheduleSessionView(teacher, focusButton = null) {
    const personId = String(teacher?.personId || '').trim();
    const displayName = String(teacher?.displayName || personId || 'Teacher').trim();
    const { startDate, endDate } = resolveTeacherScheduleViewRange();
    if (!personId || !startDate || !endDate) {
      setError('Set a date range on the master schedule, or run the availability check with a valid range.');
      return;
    }
    const calendarModal = global.SessionEnrollmentCalendarModal;
    const tpsaModalEl = qs('teacherProgramSlotAvailabilityModal');
    if (typeof calendarModal?.open !== 'function' || !qs('sessionEnrollmentCalendarModal')) {
      setError('The session calendar is unavailable on this page.');
      return;
    }
    if (!tpsaModalEl?.classList.contains('show')) return;

    const triggerBtn = focusButton && focusButton instanceof global.Element ? focusButton : null;
    if (triggerBtn) triggerBtn.disabled = true;

    let loadingToken = null;
    if (typeof global.showLoading === 'function') {
      loadingToken = global.showLoading({
        title: 'Teacher schedule',
        note: 'Preparing session view...',
        operation: 'Loading'
      });
    }

    let loadedEvents = [];
    try {
      loadedEvents = await fetchPersonScheduleClassEvents(personId, startDate, endDate);
      if (!loadedEvents.length) {
        setError(`No class sessions, work sessions, or approved leave were found for ${displayName} in the master schedule date range.`);
        return;
      }

      const core = global.SessionCalendarCore;
      const openCalendar = () => {
        calendarModal.open({
          mode: 'scheduleReview',
          reviewKind: 'class',
          classId: SCHEDULE_REVIEW_ALL_CLASSES_ID,
          partialAllClassesReview: true,
          teacherAvailabilityScheduleReview: true,
          teacherAvailabilityContext: {
            personId,
            displayName,
            programId: state.programId,
            departmentId: state.departmentId,
            startDate,
            endDate
          },
          onTeacherAvailabilityEnrollStudents: () => {
            const hintEl = global.document.getElementById('sessionEnrollmentCalendarHint');
            if (hintEl) {
              hintEl.textContent = 'Enrollment from teacher availability will be available soon.';
              hintEl.classList.remove('d-none');
            }
          },
          startDate,
          endDate,
          studentLabel: displayName,
          existingEvents: loadedEvents,
          resolveExistingEventsForReview: () => loadedEvents,
          sessionsToCreate: [],
          onExtendLoadedWeek: core?.mondayOfWeek && core?.addDaysIso
          ? async ({ direction, startDate: modalStart, endDate: modalEnd }) => {
            const start = core.normalizeDateOnly(modalStart);
            const end = core.normalizeDateOnly(modalEnd);
            if (!start || !end) return null;
            let sliceStart = '';
            let sliceEnd = '';
            let nextStart = start;
            let nextEnd = end;
            if (direction === 'before') {
              const weekStart = core.mondayOfWeek(start);
              sliceStart = core.addDaysIso(weekStart, -7);
              sliceEnd = core.addDaysIso(sliceStart, 6);
              nextStart = sliceStart;
            } else {
              const weekStart = core.mondayOfWeek(end);
              sliceStart = core.addDaysIso(weekStart, 7);
              sliceEnd = core.addDaysIso(sliceStart, 6);
              nextEnd = sliceEnd;
            }
            const more = await fetchPersonScheduleClassEvents(personId, sliceStart, sliceEnd);
            loadedEvents = mergeScheduleEvents(loadedEvents, more);
            return { startDate: nextStart, endDate: nextEnd };
          }
          : null,
        onClose: () => {
          showStep('results');
          const tpsaModal = getModal();
          tpsaModalEl?.addEventListener('shown.bs.modal', () => {
            triggerBtn?.focus({ preventScroll: true });
          }, { once: true });
          tpsaModal?.show();
        }
        });
      };

      state.preserveResultsOnHide = true;
      const onTpsaHidden = () => {
        tpsaModalEl.removeEventListener('hidden.bs.modal', onTpsaHidden);
        openCalendar();
      };
      tpsaModalEl.addEventListener('hidden.bs.modal', onTpsaHidden, { once: true });
      getModal()?.hide();
      if (tpsaModalEl.classList.contains('show')) tpsaModalEl.removeEventListener('hidden.bs.modal', onTpsaHidden);
    } catch (err) {
      setError(err?.message || 'Unable to load teacher schedule.');
    } finally {
      if (triggerBtn) triggerBtn.disabled = false;
      if (typeof global.hideLoading === 'function') {
        global.hideLoading(loadingToken || { force: true });
      }
    }
  }

  function renderTeacherResult(teacher, windowGrid) {
    let statsSuffix;
    let availability;
    if (windowGrid) {
      const { free, total } = countDayWindowGridCells(teacher, windowGrid.dateColumns);
      statsSuffix = total ? `${free}/${total} free 30-min chunks` : 'no schedule grid';
      availability = renderDayWindowScheduleGrid(teacher, windowGrid);
    } else {
      statsSuffix = `${escapeHtml(teacher.conflictPercent ?? 0)}% conflict`;
      availability = renderAvailabilityBar(teacher.daySegments);
    }
    const personId = String(teacher?.personId || '').trim();
    const displayName = escapeHtml(teacher.displayName || personId || 'Teacher');
    const viewDisabled = !personId || !canOpenTeacherScheduleSessionView();
    const viewScheduleBtn = `<button type="button" class="btn btn-outline-primary btn-sm tpsa-view-teacher-schedule flex-shrink-0"`
      + `${viewDisabled ? ' disabled' : ''}`
      + ` data-person-id="${escapeHtml(personId)}"`
      + ` data-teacher-label="${displayName}"`
      + ` title="Open session view for this teacher's schedule for the master schedule date range"`
      + ` aria-label="View schedule for ${displayName}">`
      + '<i class="bi bi-calendar-week me-1" aria-hidden="true"></i>View schedule</button>';
    return '<div class="tpsa-teacher-row">'
      + '<div class="tpsa-teacher-row-head">'
      + `<div class="tpsa-teacher-head-text min-w-0 flex-grow-1">`
      + `<div class="tpsa-teacher-name">${displayName}</div>`
      + `<div class="tpsa-teacher-stats">${escapeHtml(teacher.freePercent ?? 0)}% free · ${statsSuffix}`
      + (Number.isFinite(teacher.sessionCount) ? ` · ${teacher.sessionCount} session(s) in range` : '')
      + '</div></div>'
      + viewScheduleBtn
      + '</div>'
      + availability
      + '</div>';
  }

  function clearResults() {
    const tabs = qs('tpsaTeacherTabs');
    tabs?.querySelectorAll('[role="tab"]').forEach((tab) => global.bootstrap.Tab.getInstance(tab)?.dispose());
    tabs?.replaceChildren();
    tabs?.classList.add('d-none');
    qs('tpsaTeacherPanels')?.replaceChildren();
    qs('tpsaResultsSummary')?.replaceChildren();
    qs('tpsaResultsEmpty')?.classList.add('d-none');
    state.results = null;
  }

  function showTeacherResult(event) {
    const tab = event.target;
    const results = state.results;
    const teacher = results?.teachers[Number(tab.dataset.teacherIndex)];
    const panel = qs(tab.getAttribute('aria-controls'));
    if (!teacher || !panel) return;

    results.activePanel?.replaceChildren();
    panel.innerHTML = renderTeacherResult(teacher, results.windowGrid);
    results.activePanel = panel;
    tab.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  function renderResults(payload) {
    const tabs = qs('tpsaTeacherTabs');
    const panels = qs('tpsaTeacherPanels');
    const empty = qs('tpsaResultsEmpty');
    const summary = qs('tpsaResultsSummary');
    const teachers = Array.isArray(payload.teachers) ? payload.teachers : [];
    if (summary) summary.textContent = formatResultsSummary(payload);
    if (!tabs || !panels || !empty) return;
    if (!teachers.length) {
      empty.classList.remove('d-none');
      return empty;
    }

    let windowGrid = null;
    if (payload.evaluationMode === 'dayWindow') {
      const dates = Array.isArray(payload.occurrenceDates) ? payload.occurrenceDates : [];
      windowGrid = {
        dateColumns: dates.map((date) => ({
          date,
          header: escapeHtml(formatWeekdayColumnHeader(date)),
          dateTitle: escapeHtml(formatClassDateTooltip(date))
        })),
        timeChunks: Array.isArray(payload.windowTimeChunks) ? payload.windowTimeChunks : []
      };
    }
    state.results = {
      teachers,
      windowGrid,
      activePanel: null,
      startDate: String(payload.startDate || '').trim(),
      endDate: String(payload.endDate || '').trim(),
      reviewClassId: SCHEDULE_REVIEW_ALL_CLASSES_ID
    };

    tabs.innerHTML = teachers.map((teacher, index) => {
      const name = escapeHtml(teacher.displayName || teacher.personId || 'Teacher');
      const freePercent = escapeHtml(teacher.freePercent ?? 0);
      const tabId = `tpsaTeacherTab${index}`;
      const panelId = `tpsaTeacherPanel${index}`;
      return `<button type="button" class="nav-link" id="${tabId}" role="tab" title="${name}"`
        + ` aria-controls="${panelId}" aria-selected="false" tabindex="-1"`
        + ` data-bs-toggle="pill" data-bs-target="#${panelId}" data-teacher-index="${index}">`
        + `<span class="tpsa-teacher-tab-name">${name}</span> <small class="tpsa-teacher-tab-availability">${freePercent}% free</small></button>`;
    }).join('');
    panels.innerHTML = teachers.map((_, index) => (
      `<div class="tab-pane" id="tpsaTeacherPanel${index}" role="tabpanel" aria-labelledby="tpsaTeacherTab${index}" tabindex="0"></div>`
    )).join('');
    tabs.classList.remove('d-none');

    const firstTab = tabs.firstElementChild;
    global.bootstrap.Tab.getOrCreateInstance(firstTab).show();
    return firstTab;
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
    if (state.checkRequest) return;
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
    startLoadingProgress();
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
    const request = new AbortController();
    state.checkRequest = request;
    try {
      const res = await fetch(EVALUATE_URL, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(payload),
        signal: request.signal
      });
      if (request.signal.aborted) return;
      stopLoadingProgress();
      if (res.ok) setLoadingProgress(92, 'Preparing results…');
      const body = await res.json().catch(() => ({}));
      if (request.signal.aborted) return;
      if (!res.ok || body.status === 'error') {
        throw new Error(body.message || 'Check failed.');
      }
      const resultFocus = renderResults(body);
      setLoadingProgress(100, 'Results ready');
      // Let the completed bar paint before switching views.
      await new Promise((resolve) => global.setTimeout(resolve, 150));
      if (request.signal.aborted) return;
      showStep('results');
      resultFocus?.focus({ preventScroll: true });
    } catch (error) {
      if (!request.signal.aborted) {
        showStep('form');
        setError(error?.message || 'Check failed.');
      }
    } finally {
      if (state.checkRequest === request) state.checkRequest = null;
    }
  }

  function wireOnce() {
    if (state.wired) return;
    state.wired = true;
    qs('tpsaPickProgramBtn')?.addEventListener('click', () => openProgramPicker());
    qs('tpsaDayWindowBtn')?.addEventListener('click', () => openDayWindowModal());
    qs('tpsaDayWindowSaveBtn')?.addEventListener('click', () => saveDayWindowModal());
    qs('tpsaBackToFormBtn')?.addEventListener('click', () => {
      showStep('form');
      qs('tpsaCheckBtn')?.focus();
    });
    qs('tpsaTeacherTabs')?.addEventListener('shown.bs.tab', showTeacherResult);
    qs('tpsaTeacherPanels')?.addEventListener('click', (event) => {
      const btn = event.target.closest('.tpsa-view-teacher-schedule');
      if (!btn || btn.disabled) return;
      const personId = String(btn.getAttribute('data-person-id') || '').trim();
      const results = state.results;
      const teacher = (Array.isArray(results?.teachers) ? results.teachers : [])
        .find((row) => String(row?.personId || '').trim() === personId);
      if (!teacher) return;
      setError('');
      void openTeacherScheduleSessionView(teacher, btn);
    });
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
    const modalEl = qs('teacherProgramSlotAvailabilityModal');
    modalEl?.addEventListener('hide.bs.modal', () => {
      stopLoadingProgress();
      state.checkRequest?.abort();
      state.checkRequest = null;
    });
    modalEl?.addEventListener('hidden.bs.modal', () => {
      if (state.preserveResultsOnHide) {
        state.preserveResultsOnHide = false;
        return;
      }
      setError('');
      showStep('form');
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
