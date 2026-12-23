(function (global) {
  'use strict';

  function installMasterScheduleEnrollStudents(deps) {
    if (!deps || typeof deps !== 'object') return;
    const groupClient = global.RollingEnrollmentGroupClient || {};
    const escapeHtml = typeof deps.escapeHtml === 'function'
      ? deps.escapeHtml
      : (value) => String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
    let claimNumbersConfigured = false;
    const flowState = {
      prepare: null,
      students: [],
      queue: [],
      programRegActionStateId: '',
      scheduleEnrollActionStateId: '',
      programRegOutcome: null,
      programRegOutcomeShown: false,
      teacherAvailabilityContext: null,
      intendedProgramId: '',
      intendedProgramLabel: '',
      instructorClassItems: null,
      hubProgramChoices: null
    };
    let oneOnOnePostEnrollContext = null;

    function clean(value) {
      return String(value || '').trim();
    }

    function clientIdsEqual(left, right) {
      const a = clean(left);
      const b = clean(right);
      return Boolean(a && b && a === b);
    }

    function resetIntendedProgram() {
      flowState.intendedProgramId = '';
      flowState.intendedProgramLabel = '';
      flowState.instructorClassItems = null;
    }

    function setIntendedProgram(programId, label) {
      flowState.intendedProgramId = clean(programId);
      flowState.intendedProgramLabel = clean(label) || flowState.intendedProgramId;
    }

    function classItemAllowsProgram(item, programId) {
      const pid = clean(programId);
      if (!pid || !item) return false;
      const ids = Array.isArray(item.allowedProgramIds) ? item.allowedProgramIds : [];
      if (ids.some((id) => clientIdsEqual(id, pid))) return true;
      const terms = Array.isArray(item.allowedProgramTerms) ? item.allowedProgramTerms : [];
      return terms.some((row) => clientIdsEqual(row?.programId, pid));
    }

    async function fetchInstructorRollingClassItems() {
      if (Array.isArray(flowState.instructorClassItems)) return flowState.instructorClassItems;
      const person = typeof deps.activeSchedulePerson === 'function' ? deps.activeSchedulePerson() : null;
      const personId = clean(person?.id);
      if (!personId) {
        throw new Error('Load a teacher schedule before continuing.');
      }
      const res = await fetch(`/school/schedules/api/instructor-classes?personId=${encodeURIComponent(personId)}`, {
        credentials: 'same-origin',
        headers: { Accept: 'application/json', 'X-AJAX-Request': 'true' }
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || clean(data.status).toLowerCase() === 'error') {
        throw new Error(clean(data.message) || 'Unable to load classes.');
      }
      const items = (Array.isArray(data.items) ? data.items : []).filter((item) => (
        clean(item?.registrationMode).toLowerCase() === 'rolling'
      ));
      flowState.instructorClassItems = items;
      return items;
    }

    function findInstructorClassItem(classId) {
      const id = clean(classId);
      if (!id) return null;
      const items = Array.isArray(flowState.instructorClassItems) ? flowState.instructorClassItems : [];
      return items.find((item) => clientIdsEqual(item?.id || item?.classId, id)) || null;
    }

    function clockToMinutes(clock) {
      const parts = String(clock || '').trim().split(':');
      const h = Number(parts[0]);
      const m = Number(parts[1]);
      if (!Number.isFinite(h) || !Number.isFinite(m)) return NaN;
      return h * 60 + m;
    }

    function minutesToClock(totalMinutes) {
      const min = Math.max(0, Math.min(24 * 60 - 1, Math.round(Number(totalMinutes) || 0)));
      const h = Math.floor(min / 60);
      const m = min % 60;
      return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
    }

    function buildStagedSessionsFromTpsaDates(context, classMeta) {
      const ctx = context && typeof context === 'object' ? context : {};
      const dates = (Array.isArray(ctx.displayDates) && ctx.displayDates.length)
        ? ctx.displayDates
        : (Array.isArray(ctx.occurrenceDates) ? ctx.occurrenceDates : []);
      const holidaySet = new Set(Array.isArray(ctx.holidayDates) ? ctx.holidayDates : []);
      const skipHolidays = ctx.skipHolidays === true;
      const startTime = clean(ctx.startTime);
      const durationMinutes = Math.max(0, Math.round(Number(ctx.durationMinutes) || 0));
      if (!startTime || durationMinutes < 15) {
        return [];
      }
      const startMin = clockToMinutes(startTime);
      const endTime = Number.isFinite(startMin)
        ? minutesToClock(startMin + durationMinutes)
        : '';
      if (!endTime) return [];
      const durationHours = durationMinutes / 60;
      const classId = clean(classMeta?.classId || classMeta?.id);
      const classLabel = clean(classMeta?.classLabel || classMeta?.title || classMeta?.className || classId);
      const stamp = Date.now();
      return dates.map((rawDate) => clean(rawDate)).filter((date) => {
        if (!date) return false;
        if (skipHolidays && holidaySet.has(date)) return false;
        return true;
      }).map((date, index) => ({
        sessionId: `DRAFT_TPSA_${stamp}_${index + 1}`,
        classId,
        classLabel,
        date,
        startTime,
        endTime,
        durationHours
      }));
    }

    function beginEnrollLoading(note) {
      const options = {
        title: 'Enroll students',
        note: note || 'Processing enrollment…',
        operation: 'Enroll students'
      };
      if (typeof deps.showLoading === 'function') return deps.showLoading(options);
      if (typeof global.showLoading === 'function') return global.showLoading(options);
      return null;
    }

    function endEnrollLoading(token) {
      if (token != null && typeof deps.hideLoading === 'function') {
        deps.hideLoading(token);
        return;
      }
      if (typeof global.hideLoading === 'function') global.hideLoading({ force: true });
    }

    function buildStagingCapPrefillFromRow(row) {
      const capMode = normalizeCapMode(row);
      const settings = rowSettingsForPayload(row);
      return {
        enrollmentCapMode: capMode,
        startDate: clean(row.startDate),
        endDate: clean(row.endDate),
        targetSessionCount: settings.targetSessionCount,
        targetHours: settings.targetHours
      };
    }

    function dismissEnrollStudentModals() {
      deps.hideBootstrapModal?.(document.getElementById('scheduleEnrollQueueModal'));
      deps.hideBootstrapModal?.(document.getElementById('scheduleEnrollProgramRegModal'));
    }

    function resolveFirstSelectedSessionDate(prep) {
      const p = prep && typeof prep === 'object' ? prep : {};
      const fromPrep = clean(p.startDate);
      if (fromPrep) return fromPrep;
      const dates = (Array.isArray(p.sessions) ? p.sessions : [])
        .map((row) => clean(row?.date))
        .filter(Boolean)
        .sort();
      return dates[0] || '';
    }

    function resolveLastSelectedSessionDate(prep) {
      const p = prep && typeof prep === 'object' ? prep : {};
      const fromPrep = clean(p.endDate);
      if (fromPrep) return fromPrep;
      const dates = (Array.isArray(p.sessions) ? p.sessions : [])
        .map((row) => clean(row?.date))
        .filter(Boolean)
        .sort();
      return dates.length ? dates[dates.length - 1] : '';
    }

    function formatHoursLabel(value) {
      const n = typeof groupClient.normalizeTargetHoursValue === 'function'
        ? groupClient.normalizeTargetHoursValue(value)
        : Number.parseFloat(String(value || '').trim());
      if (!Number.isFinite(n) || n <= 0) return '—';
      return `${n} h`;
    }

    function resolveMinTargetHoursFromPrepare(prep) {
      const p = prep && typeof prep === 'object' ? prep : {};
      const serverMin = typeof groupClient.normalizeTargetHoursValue === 'function'
        ? groupClient.normalizeTargetHoursValue(p.minTargetHours)
        : 0;
      if (serverMin > 0) return serverMin;
      if (typeof groupClient.sumSelectedSessionHours === 'function') {
        return groupClient.sumSelectedSessionHours(p.sessions);
      }
      return 0;
    }

    function buildEnrollmentStartDateFieldHtml(row, options = {}) {
      const suggested = clean(options.suggestedStartDate);
      const value = clean(row?.startDate) || suggested;
      const title = suggested ? `Suggested: first selected session (${suggested})` : 'Enrollment start date';
      return `<input type="date" class="form-control form-control-sm js-schedule-enroll-start-date" value="${escapeHtml(value)}" title="${escapeHtml(title)}">`;
    }

    function resolveMinSessionCountFromPrepare(prep) {
      const p = prep && typeof prep === 'object' ? prep : {};
      const fromCount = Number.parseInt(String(p.sessionCount ?? ''), 10);
      if (Number.isFinite(fromCount) && fromCount > 0) return fromCount;
      if (typeof groupClient.countSelectedSessions === 'function') {
        return groupClient.countSelectedSessions(p.sessions);
      }
      return Array.isArray(p.sessions) ? p.sessions.length : 0;
    }

    function normalizeCapMode(row) {
      if (typeof groupClient.normalizeEnrollmentCapMode === 'function') {
        return groupClient.normalizeEnrollmentCapMode(row?.enrollmentCapMode || row?.enrollmentMode);
      }
      return clean(row?.enrollmentCapMode) || 'hour_cap';
    }

    function capModeSelectHtml(selectedMode) {
      const mode = normalizeCapMode({ enrollmentCapMode: selectedMode });
      const options = [
        { value: 'date_window', label: 'End date' },
        { value: 'session_cap', label: 'By sessions' },
        { value: 'hour_cap', label: 'By hours' }
      ];
      const opts = options.map((opt) => (
        `<option value="${opt.value}"${mode === opt.value ? ' selected' : ''}>${escapeHtml(opt.label)}</option>`
      )).join('');
      return `<select class="form-select form-select-sm js-schedule-enroll-cap-mode schedule-enroll-cap-mode-select" aria-label="Enrollment cap type">${opts}</select>`;
    }

    function buildEnrollmentCapValueInputsHtml(row, meta, mode) {
      const capMode = normalizeCapMode(row);
      const minHours = typeof groupClient.normalizeTargetHoursValue === 'function'
        ? groupClient.normalizeTargetHoursValue(row?.minTargetHours)
        : 0;
      const minSessions = typeof groupClient.normalizeTargetSessionCountValue === 'function'
        ? groupClient.normalizeTargetSessionCountValue(row?.minSessionCount ?? meta?.minSessionCount)
        : 0;
      const hoursVal = typeof groupClient.normalizeTargetHoursValue === 'function'
        ? groupClient.normalizeTargetHoursValue(row?.targetHours)
        : 0;
      const sessionVal = typeof groupClient.normalizeTargetSessionCountValue === 'function'
        ? groupClient.normalizeTargetSessionCountValue(row?.targetSessionCount)
        : 0;
      const endDefault = clean(row?.endDate) || clean(meta?.endDate);
      const minHourAttr = minHours > 0 ? ` min="${minHours}"` : '';
      const minSessionAttr = minSessions > 0 ? ` min="${minSessions}"` : ' min="1"';
      return `<div class="schedule-enroll-cap-value-stack">
        <input type="date" class="form-control form-control-sm js-schedule-enroll-cap-end schedule-enroll-cap-value${capMode === 'date_window' ? '' : ' d-none'}" value="${escapeHtml(endDefault)}" title="Enrollment end date">
        <input type="number" class="form-control form-control-sm js-schedule-enroll-cap-sessions schedule-enroll-cap-value${capMode === 'session_cap' ? '' : ' d-none'}"${minSessionAttr} step="1" value="${sessionVal > 0 ? sessionVal : (minSessions > 0 ? minSessions : '')}" title="Target session count">
        <input type="number" class="form-control form-control-sm js-schedule-enroll-cap-hours schedule-enroll-cap-value${capMode === 'hour_cap' ? '' : ' d-none'}"${minHourAttr} step="0.25" value="${hoursVal > 0 ? hoursVal : (minHours > 0 ? minHours : '')}" title="Target hours">
      </div>`;
    }

    function buildEnrollmentCapFieldHtml(row, meta) {
      return `<div class="schedule-enroll-cap-cell">
        ${capModeSelectHtml(row?.enrollmentCapMode)}
        ${buildEnrollmentCapValueInputsHtml(row, meta)}
      </div>`;
    }

    function buildEnrollmentNoteButtonHtml(row, index) {
      const hasNote = Boolean(clean(row?.reasonStart));
      const btnClass = hasNote ? 'btn-outline-warning' : 'btn-outline-secondary';
      const icon = hasNote ? 'bi-journal-check' : 'bi-journal-text';
      const title = hasNote
        ? escapeHtml(clean(row.reasonStart).split('\n')[0].slice(0, 120))
        : 'Add start note';
      return `<button type="button" class="btn btn-sm ${btnClass} js-schedule-enroll-note-btn" data-index="${index}" title="${title}" aria-label="Edit start note">
        <i class="bi ${icon} me-1" aria-hidden="true"></i>Note
      </button>`;
    }

    function updateEnrollmentNoteButton(tr, row) {
      const btn = tr?.querySelector('.js-schedule-enroll-note-btn');
      if (!btn) return;
      const hasNote = Boolean(clean(row?.reasonStart));
      btn.classList.toggle('btn-outline-warning', hasNote);
      btn.classList.toggle('btn-outline-secondary', !hasNote);
      const icon = btn.querySelector('i.bi');
      if (icon) {
        icon.classList.toggle('bi-journal-check', hasNote);
        icon.classList.toggle('bi-journal-text', !hasNote);
      }
      btn.title = hasNote
        ? clean(row.reasonStart).split('\n')[0].slice(0, 120)
        : 'Add start note';
    }

    function syncCapValueVisibility(tr) {
      const mode = normalizeCapMode({ enrollmentCapMode: tr?.querySelector('.js-schedule-enroll-cap-mode')?.value });
      tr?.querySelector('.js-schedule-enroll-cap-end')?.classList.toggle('d-none', mode !== 'date_window');
      tr?.querySelector('.js-schedule-enroll-cap-sessions')?.classList.toggle('d-none', mode !== 'session_cap');
      tr?.querySelector('.js-schedule-enroll-cap-hours')?.classList.toggle('d-none', mode !== 'hour_cap');
    }

    function applyCapModeDefaultsToRowDom(tr, row, meta) {
      const mode = normalizeCapMode({ enrollmentCapMode: tr?.querySelector('.js-schedule-enroll-cap-mode')?.value });
      row.enrollmentCapMode = mode;
      const minHours = typeof groupClient.normalizeTargetHoursValue === 'function'
        ? groupClient.normalizeTargetHoursValue(row?.minTargetHours ?? meta?.minTargetHours)
        : 0;
      const minSessions = typeof groupClient.normalizeTargetSessionCountValue === 'function'
        ? groupClient.normalizeTargetSessionCountValue(row?.minSessionCount ?? meta?.minSessionCount)
        : 0;
      const endInput = tr?.querySelector('.js-schedule-enroll-cap-end');
      const sessionInput = tr?.querySelector('.js-schedule-enroll-cap-sessions');
      const hoursInput = tr?.querySelector('.js-schedule-enroll-cap-hours');
      if (mode === 'date_window') {
        const endDefault = clean(row.endDate) || clean(meta?.endDate);
        if (endInput && !clean(endInput.value)) endInput.value = endDefault;
      } else if (mode === 'session_cap') {
        if (sessionInput && !clean(sessionInput.value)) {
          sessionInput.value = minSessions > 0 ? String(minSessions) : '1';
        }
      } else if (hoursInput && !clean(hoursInput.value)) {
        hoursInput.value = minHours > 0 ? String(minHours) : '';
      }
      syncCapValueVisibility(tr);
    }

    function rowSettingsForPayload(row) {
      const settings = groupClient.groupEnrollmentSettingsFromEntry?.(row) || { ...row };
      if (typeof groupClient.applyEnrollmentCapModeToSettings === 'function') {
        return groupClient.applyEnrollmentCapModeToSettings(
          row.enrollmentCapMode || settings.enrollmentCapMode,
          settings,
          {
            minTargetHours: row.minTargetHours,
            minSessionCount: row.minSessionCount,
            defaultEndDate: row.endDate
          }
        );
      }
      return settings;
    }

    function isClassOnlyPrepare(prep) {
      return clean((prep || flowState.prepare)?.sessionMode) === 'class_only';
    }

    function shouldQueueEnrollmentDraft(prepare) {
      const prep = prepare || flowState.prepare || {};
      return clean(prep.sessionMode) === 'staged' || clean(prep.sessionMode) === 'class_only';
    }

    function validateQueueRowCap(row) {
      const mode = normalizeCapMode(row);
      const classOnly = isClassOnlyPrepare();
      if (mode === 'hour_cap') {
        const minHours = typeof groupClient.normalizeTargetHoursValue === 'function'
          ? groupClient.normalizeTargetHoursValue(row?.minTargetHours)
          : 0;
        const targetHours = typeof groupClient.normalizeTargetHoursValue === 'function'
          ? groupClient.normalizeTargetHoursValue(row?.targetHours)
          : 0;
        if (minHours <= 0 && !classOnly) {
          return {
            ok: false,
            message: 'Could not compute hours from selected sessions. Check session start and end times or choose another cap type.'
          };
        }
        if (minHours <= 0 && classOnly && (!targetHours || targetHours <= 0)) {
          return {
            ok: false,
            message: 'Enter target hours for By hours cap, or choose End date / By sessions.'
          };
        }
        if (minHours > 0 && (!targetHours || targetHours < minHours)) {
          return {
            ok: false,
            message: `Target hours must be at least ${formatHoursLabel(minHours)} (sum of selected sessions).`
          };
        }
        return { ok: true };
      }
      if (mode === 'session_cap') {
        const minSessions = typeof groupClient.normalizeTargetSessionCountValue === 'function'
          ? groupClient.normalizeTargetSessionCountValue(row?.minSessionCount)
          : 0;
        const targetSessions = typeof groupClient.normalizeTargetSessionCountValue === 'function'
          ? groupClient.normalizeTargetSessionCountValue(row?.targetSessionCount)
          : 0;
        if (minSessions <= 0 && !classOnly) {
          return { ok: false, message: 'Could not determine selected session count.' };
        }
        if (minSessions <= 0 && classOnly && (!targetSessions || targetSessions <= 0)) {
          return {
            ok: false,
            message: 'Enter a session count for By sessions cap, or choose End date / By hours.'
          };
        }
        if (!targetSessions || targetSessions < minSessions) {
          return {
            ok: false,
            message: `Target sessions must be at least ${minSessions} (number of selected sessions).`
          };
        }
        return { ok: true };
      }
      const endDate = clean(row?.endDate);
      const startDate = clean(row?.startDate);
      if (!endDate) {
        return { ok: false, message: 'Enrollment end date is required for End date cap.' };
      }
      if (startDate && endDate < startDate) {
        return { ok: false, message: 'Enrollment end date must be on or after the start date.' };
      }
      return { ok: true };
    }

    function validateQueueRowEnrollmentStart(row) {
      const start = clean(row?.startDate);
      if (!start) {
        return { ok: false, message: 'Enrollment start date is required (defaults to the first selected session).' };
      }
      return { ok: true };
    }

    function formatStudentDisplay(name, studentId) {
      const id = clean(studentId);
      let label = clean(name);
      if (label && id && label === id) label = '';
      if (label && id) {
        return `<div class="fw-semibold">${escapeHtml(label)}</div><div class="small text-muted font-monospace">${escapeHtml(id)}</div>`;
      }
      const lone = label || id || '—';
      return `<div class="fw-semibold">${escapeHtml(lone)}</div>`;
    }

    async function requestJson(url, options = {}) {
      const res = await fetch(url, {
        credentials: 'same-origin',
        headers: {
          Accept: 'application/json',
          'X-AJAX-Request': 'true',
          ...(options.headers || {})
        },
        ...options
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || String(data?.status || '').toLowerCase() === 'error') {
        throw new Error(data.message || `Request failed (${res.status}).`);
      }
      return data;
    }

    function configureStudentClaimNumbersManager() {
      if (claimNumbersConfigured) return;
      const mgr = global.StudentClaimNumbersManager;
      if (!mgr || typeof mgr.configure !== 'function') return;
      claimNumbersConfigured = true;
      const modalEl = document.getElementById('rollingStudentClaimNumbersModal');

      function mountScheduleModalToBody(el) {
        if (!el || el.parentElement === document.body) return el;
        document.body.appendChild(el);
        return el;
      }

      function raiseScheduleModalAboveStack(el) {
        if (!el) return;
        mountScheduleModalToBody(el);
        let maxZ = 1050;
        document.querySelectorAll('.modal.show').forEach((openModal) => {
          if (openModal === el) return;
          const z = Number.parseInt(window.getComputedStyle(openModal).zIndex, 10);
          if (Number.isFinite(z) && z > maxZ) maxZ = z;
        });
        const loadingEl = document.getElementById('globalLoadingModal');
        if (loadingEl?.classList.contains('is-visible')) {
          const loadingZ = Number.parseInt(window.getComputedStyle(loadingEl).zIndex, 10);
          if (Number.isFinite(loadingZ) && loadingZ > maxZ) maxZ = loadingZ;
        }
        const modalZ = Math.max(maxZ + 10, 1055);
        el.style.setProperty('z-index', String(modalZ), 'important');
        const backdrops = document.querySelectorAll('.modal-backdrop.show');
        const backdrop = backdrops[backdrops.length - 1];
        if (backdrop) backdrop.style.setProperty('z-index', String(modalZ - 5), 'important');
      }

      function clearScheduleModalStackZIndex(el) {
        el?.style.removeProperty('z-index');
      }

      mgr.configure({
        requestJson,
        canEdit: true,
        showMsg: async (title, icon, message) => {
          await deps.uiAlert?.(message, title, { icon: icon === 'error' ? 'error' : (icon === 'warning' ? 'warning' : 'info') });
        },
        mountModal: mountScheduleModalToBody,
        raiseModal: raiseScheduleModalAboveStack,
        clearModalStack: clearScheduleModalStackZIndex,
        showModal: () => {
          if (!modalEl || !window.bootstrap?.Modal) return;
          mountScheduleModalToBody(modalEl);
          window.bootstrap.Modal.getOrCreateInstance(modalEl).show();
        },
        getModalEl: () => modalEl
      });
    }

    function buildFunderSelectHtml(funderOptions, selectedFunderId) {
      const selected = clean(selectedFunderId) || 'self';
      const options = ['<option value="self"' + (selected === 'self' ? ' selected' : '') + '>Self Fund</option>'];
      (Array.isArray(funderOptions) ? funderOptions : []).forEach((f) => {
        const id = clean(f?.id);
        if (!id) return;
        const label = clean(f?.label) || id;
        options.push(`<option value="${escapeHtml(id)}"${id === selected ? ' selected' : ''}>${escapeHtml(label)}</option>`);
      });
      return options.join('');
    }

    function rememberScheduleEnrollActionStateId(value) {
      const id = clean(value);
      if (id) flowState.scheduleEnrollActionStateId = id;
    }

    function resolveScheduleEnrollActionStateId(body) {
      return clean(body?.actionStateId)
        || clean(flowState.programRegActionStateId)
        || clean(flowState.scheduleEnrollActionStateId);
    }

    async function postJson(url, body) {
      const actionStateId = resolveScheduleEnrollActionStateId(body);
      const payload = { ...(body || {}) };
      if (actionStateId && !payload.actionStateId) payload.actionStateId = actionStateId;
      const res = await fetch(url, {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'X-AJAX-Request': 'true',
          ...(actionStateId ? { 'X-Action-State-Id': actionStateId } : {})
        },
        body: JSON.stringify(payload)
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.status !== 'success') {
        throw new Error(data.message || `Request failed (${res.status}).`);
      }
      rememberScheduleEnrollActionStateId(data.actionStateId || res.headers.get('x-action-state-id'));
      return data;
    }

    function resolveSelectionContext() {
      const savedCount = typeof deps.countActiveScheduleSelectedSessions === 'function'
        ? deps.countActiveScheduleSelectedSessions()
        : 0;
      const stagedCount = typeof deps.countActiveDraftSelectedSessions === 'function'
        ? deps.countActiveDraftSelectedSessions()
        : 0;
      if (savedCount > 0 && stagedCount > 0) {
        return { error: 'mixed' };
      }
      if (savedCount >= 1) {
        const events = typeof deps.getSelectedSavedClassSessionEvents === 'function'
          ? deps.getSelectedSavedClassSessionEvents()
          : [];
        return { sessionMode: 'saved', events };
      }
      if (stagedCount >= 1) {
        const events = typeof deps.getSelectedDraftEvents === 'function' ? deps.getSelectedDraftEvents() : [];
        return { sessionMode: 'staged', events };
      }
      return { error: 'insufficient' };
    }

    function mapSessionsForApi(events) {
      return (Array.isArray(events) ? events : []).map((ev) => ({
        classId: clean(ev?.classId),
        sessionId: clean(ev?.sessionId || ev?.id),
        date: clean(ev?.date),
        start: clean(ev?.start),
        end: clean(ev?.end)
      })).filter((row) => row.classId && row.sessionId && row.date);
    }

    function showCapacityBlockModal(conflicts) {
      const modalEl = document.getElementById('scheduleEnrollCapacityBlockModal');
      const bodyEl = document.getElementById('scheduleEnrollCapacityBlockBody');
      if (!modalEl || !bodyEl) return;
      const sessions = (Array.isArray(conflicts) ? conflicts : []).map((row) => ({
        sessionId: clean(row.sessionId),
        date: clean(row.date),
        start: clean(row.start),
        end: clean(row.end),
        occupantLabel: (row.students || []).map((s) => clean(s.name)).filter(Boolean).join(', ') || 'Student enrolled'
      }));
      const buildCalendar = global.MasterScheduleDraftSaveWork?.buildStagedSessionsCalendarHtmlFromSessions;
      const calendarInner = typeof buildCalendar === 'function'
        ? buildCalendar(sessions)
        : '<div class="draft-save-cal-empty small text-muted">No session details available.</div>';
      bodyEl.innerHTML = `<div class="draft-save-calendar-host">${calendarInner}</div>`;
      deps.showBootstrapModal?.(modalEl);
    }

    function buildProgramRegOutcomeListItems(rows, options = {}) {
      const showDate = options.showDate === true;
      const showProgram = options.showProgram === true;
      return (Array.isArray(rows) ? rows : []).map((row) => {
        const label = formatStudentDisplay(row.studentLabel, row.studentId);
        const parts = [label];
        if (showProgram && clean(row.programLabel)) parts.push(`<span class="text-muted">${escapeHtml(row.programLabel)}</span>`);
        if (showDate && clean(row.registrationDate)) {
          parts.push(`<span class="schedule-enroll-outcome-date text-muted">${escapeHtml(row.registrationDate)}</span>`);
        }
        const message = clean(row.message);
        const detail = message && options.showMessage
          ? `<div class="schedule-enroll-outcome-reason small text-danger mt-1">${escapeHtml(message)}</div>`
          : '';
        return `<li class="schedule-enroll-outcome-item">${parts.join(' ')}${detail}</li>`;
      }).join('');
    }

    function buildProgramRegOutcomeHtml(summary = {}, options = {}) {
      const already = Array.isArray(summary.alreadyRegistered) ? summary.alreadyRegistered : [];
      const created = Array.isArray(summary.created) ? summary.created : [];
      const failed = Array.isArray(summary.failed) ? summary.failed : [];
      const eligibleCount = Number(summary.eligibleCount) || 0;
      const omitContinueLine = options.omitContinueLine === true;
      const sections = [];
      if (options.leadInText) {
        sections.push(`<p class="mb-2">${escapeHtml(options.leadInText)}</p>`);
      }

      if (created.length) {
        sections.push(
          `<div class="alert alert-success py-2 px-3 mb-2">`
          + `<div class="fw-semibold small mb-1">Registered automatically (${created.length})</div>`
          + `<ul class="schedule-enroll-outcome-list mb-0">${buildProgramRegOutcomeListItems(created, { showDate: true, showProgram: true })}</ul>`
          + `</div>`
        );
      }
      if (already.length) {
        sections.push(
          `<div class="alert alert-light border py-2 px-3 mb-2">`
          + `<div class="fw-semibold small mb-1">Already on file (${already.length})</div>`
          + `<ul class="schedule-enroll-outcome-list mb-0">${buildProgramRegOutcomeListItems(already, { showDate: true, showProgram: true })}</ul>`
          + `</div>`
        );
      }
      if (failed.length) {
        sections.push(
          `<div class="alert alert-warning py-2 px-3 mb-2">`
          + `<div class="fw-semibold small mb-1">Could not register (${failed.length})</div>`
          + `<ul class="schedule-enroll-outcome-list mb-0">${buildProgramRegOutcomeListItems(failed, { showProgram: true, showMessage: true })}</ul>`
          + `</div>`
        );
      }
      if (!omitContinueLine && eligibleCount > 0) {
        const noun = eligibleCount === 1 ? 'student' : 'students';
        sections.push(
          `<p class="small text-muted mb-0 mt-2">Continuing with <strong>${eligibleCount}</strong> ${noun} for class enrollment.</p>`
        );
      }
      if (!sections.length) return '';
      return `<div class="schedule-enroll-outcome-summary">${sections.join('')}</div>`;
    }

    function programRegOutcomeHasDetail(outcome) {
      if (!outcome || typeof outcome !== 'object') return false;
      return Boolean(
        (Array.isArray(outcome.created) && outcome.created.length)
        || (Array.isArray(outcome.failed) && outcome.failed.length)
        || (Array.isArray(outcome.alreadyRegistered) && outcome.alreadyRegistered.length)
      );
    }

    function buildFinalEnrollmentOutcomeMessage(leadInText, options = {}) {
      const lead = clean(leadInText);
      const outcome = flowState.programRegOutcome;
      const includeProgramReg = options.forceProgramReg === true
        || (programRegOutcomeHasDetail(outcome) && !flowState.programRegOutcomeShown);
      if (!includeProgramReg) return lead;
      const prHtml = buildProgramRegOutcomeHtml(outcome, { omitContinueLine: true });
      if (!prHtml) return lead;
      const leadHtml = lead ? `<p class="mb-2 fw-semibold">${escapeHtml(lead)}</p>` : '';
      return `${leadHtml}${prHtml}`;
    }

    async function showFinalEnrollmentOutcomeAlert(leadInText, icon = 'info', options = {}) {
      const includeProgramReg = options.forceProgramReg === true
        || (programRegOutcomeHasDetail(flowState.programRegOutcome) && !flowState.programRegOutcomeShown);
      const body = buildFinalEnrollmentOutcomeMessage(leadInText, options);
      if (includeProgramReg) flowState.programRegOutcomeShown = true;
      await deps.uiAlert?.(body, 'Enroll students', {
        icon,
        html: includeProgramReg || /<[^>]+>/.test(body),
        size: includeProgramReg ? 'lg' : (options.size || 'md')
      });
    }

    function resolveProgramRegOutcomeIcon(summary = {}) {
      const failed = Array.isArray(summary.failed) ? summary.failed.length : 0;
      const eligible = Number(summary.eligibleCount) || 0;
      if (!eligible) return 'error';
      if (failed > 0) return 'warning';
      return 'success';
    }

    function enrollProgramOptionsFromPrepare(prep) {
      const raw = Array.isArray(prep?.enrollProgramOptions) ? prep.enrollProgramOptions : [];
      return raw
        .map((row) => ({
          programId: clean(row?.programId),
          label: clean(row?.label) || clean(row?.programId)
        }))
        .filter((row) => row.programId);
    }

    async function loadHubProgramChoices() {
      if (Array.isArray(flowState.hubProgramChoices) && flowState.hubProgramChoices.length) {
        return flowState.hubProgramChoices;
      }
      const res = await fetch('/school/schedules/api/enroll-students/program-choices', {
        credentials: 'same-origin',
        headers: { Accept: 'application/json', 'X-AJAX-Request': 'true' }
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || clean(data.status).toLowerCase() === 'error') {
        throw new Error(clean(data.message) || 'Unable to load programs.');
      }
      const choices = Array.isArray(data.programChoices) ? data.programChoices.slice() : [];
      flowState.hubProgramChoices = choices;
      return choices;
    }

    function hubChoicesForProgramIds(programIds) {
      const allow = new Set((Array.isArray(programIds) ? programIds : []).map((id) => clean(id)).filter(Boolean));
      const hub = Array.isArray(flowState.hubProgramChoices) ? flowState.hubProgramChoices : [];
      if (!allow.size) return hub;
      return hub.filter((row) => allow.has(clean(row?.programId || row?.id)));
    }

    async function pickProgramLikeClassCreation(programChoices, options = {}) {
      const pick = global.ClassCreateFromTemplateModal?.pickProgram;
      const choices = Array.isArray(programChoices) ? programChoices : [];
      if (typeof pick !== 'function') {
        throw new Error('Program picker is not available on this page.');
      }
      return pick(choices, {
        title: 'Select program',
        ...options
      });
    }

    async function ensureIntendedProgramForFlow(options = {}) {
      const preferred = clean(flowState.intendedProgramId)
        || clean(flowState.teacherAvailabilityContext?.programId)
        || clean(options.preferredProgramId);
      if (preferred) {
        if (!flowState.intendedProgramId) {
          setIntendedProgram(preferred, options.preferredLabel);
        }
        return flowState.intendedProgramId;
      }
      let choices = [];
      try {
        choices = await loadHubProgramChoices();
      } catch (error) {
        await deps.uiAlert?.(error.message || 'Unable to load programs.', 'Enroll students', { icon: 'warning' });
        return '';
      }
      if (!choices.length) {
        await deps.uiAlert?.(
          'No programs are available to enroll into.',
          'Enroll students',
          { icon: 'info' }
        );
        return '';
      }
      try {
        const picked = await pickProgramLikeClassCreation(choices);
        setIntendedProgram(picked.programId, picked.programLabel);
      } catch (error) {
        if (clean(error?.message) === 'Program selection was cancelled.') return '';
        await deps.uiAlert?.(clean(error?.message) || 'Unable to choose a program.', 'Enroll students', { icon: 'warning' });
        return '';
      }
      return flowState.intendedProgramId;
    }

    function startProgramRegistrationStep() {
      if (!flowState.students.length) return;
      const preferredProgramId = clean(flowState.intendedProgramId)
        || clean(flowState.teacherAvailabilityContext?.programId);
      const options = enrollProgramOptionsFromPrepare(flowState.prepare);
      if (preferredProgramId) {
        void autoEnsureProgramRegistrationsAndContinue(preferredProgramId);
        return;
      }
      if (options.length <= 1) {
        void autoEnsureProgramRegistrationsAndContinue(clean(options[0]?.programId));
        return;
      }
      void (async () => {
        try {
          if (!Array.isArray(flowState.hubProgramChoices) || !flowState.hubProgramChoices.length) {
            await loadHubProgramChoices();
          }
          const pickerChoices = hubChoicesForProgramIds(options.map((row) => row.programId));
          const fallbackChoices = pickerChoices.length
            ? pickerChoices
            : options.map((row) => ({
              programId: clean(row.programId),
              label: clean(row.label) || clean(row.programId)
            }));
          const picked = await pickProgramLikeClassCreation(fallbackChoices);
          setIntendedProgram(picked.programId, picked.programLabel);
          void autoEnsureProgramRegistrationsAndContinue(picked.programId);
        } catch (error) {
          if (clean(error?.message) === 'Program selection was cancelled.') return;
          await deps.uiAlert?.(clean(error?.message) || 'Unable to choose a program.', 'Enroll students', { icon: 'warning' });
        }
      })();
    }

    async function autoEnsureProgramRegistrationsAndContinue(selectedProgramId) {
      const classId = clean(flowState.prepare?.classId);
      const studentIds = flowState.students.map((s) => clean(s.studentId)).filter(Boolean);
      const firstSessionDate = resolveFirstSelectedSessionDate(flowState.prepare);
      if (!classId || !studentIds.length) return;

      const priorById = new Map(
        flowState.students.map((s) => [clean(s.studentId), s])
      );
      const programId = clean(selectedProgramId);
      const loadingToken = beginEnrollLoading('Checking program registrations…');
      try {
        const payload = {
          classId,
          studentIds,
          firstSessionDate
        };
        if (programId) payload.programId = programId;
        const response = await postJson('/school/schedules/api/enroll-students/program-registrations/auto-ensure', payload);
        const data = response?.data && typeof response.data === 'object' ? response.data : {};
        rememberScheduleEnrollActionStateId(response.actionStateId);
        flowState.programRegActionStateId = clean(response.actionStateId);

        const eligibleSet = new Set(
          (Array.isArray(data.eligibleStudentIds) ? data.eligibleStudentIds : []).map((id) => clean(id))
        );
        const ensuredByStudentId = new Map();
        [...(Array.isArray(data.alreadyRegistered) ? data.alreadyRegistered : []),
          ...(Array.isArray(data.created) ? data.created : [])]
          .forEach((row) => {
            const id = clean(row?.studentId);
            if (id) ensuredByStudentId.set(id, row);
          });
        if (programId) setIntendedProgram(programId, flowState.intendedProgramLabel);
        flowState.students = studentIds
          .filter((id) => eligibleSet.has(id))
          .map((id) => {
            const prior = priorById.get(id) || {};
            const ensured = ensuredByStudentId.get(id) || {};
            return {
              studentId: id,
              studentLabel: clean(prior.studentLabel) || id,
              status: 'registered',
              programId: clean(ensured.programId) || programId || clean(flowState.intendedProgramId),
              programRegistrationId: clean(ensured.registrationId || ensured.programRegistrationId),
              programLabel: clean(ensured.programLabel) || clean(flowState.intendedProgramLabel)
            };
          });

        flowState.programRegOutcome = {
          alreadyRegistered: data.alreadyRegistered,
          created: data.created,
          failed: data.failed,
          eligibleCount: flowState.students.length
        };
        flowState.programRegOutcomeShown = false;

        if (!flowState.students.length) {
          await showFinalEnrollmentOutcomeAlert(
            'No students are ready for class enrollment.',
            resolveProgramRegOutcomeIcon(flowState.programRegOutcome),
            { forceProgramReg: true }
          );
          return;
        }

        buildQueueFromStudents();
        renderQueueModal();
      } catch (error) {
        await deps.uiAlert?.(error.message || 'Unable to prepare enrollments.', 'Enroll students', { icon: 'warning' });
      } finally {
        endEnrollLoading(loadingToken);
      }
    }

    function allProgramRowsRegistered(rows) {
      return (Array.isArray(rows) ? rows : []).length > 0
        && rows.every((row) => clean(row.status) === 'registered');
    }

    function renderProgramRegRows(rows) {
      const tbody = document.getElementById('scheduleEnrollProgramRegTbody');
      const nextBtn = document.getElementById('btn_scheduleEnrollProgramRegNext');
      if (!tbody) return;
      const suggestedFirstSession = resolveFirstSelectedSessionDate(flowState.prepare);
      tbody.innerHTML = (Array.isArray(rows) ? rows : []).map((row, index) => {
        const dateVal = clean(row.registrationDate || row.suggestedRegistrationDate) || suggestedFirstSession;
        const maxDate = suggestedFirstSession;
        const statusBadge = clean(row.status) === 'registered'
          ? '<span class="badge bg-success-subtle text-success border">Registered</span>'
          : '<span class="badge bg-warning-subtle text-warning-emphasis border">Required</span>';
        return `<tr data-prog-row="${index}">
          <td>${formatStudentDisplay(row.studentLabel, row.studentId)}</td>
          <td>
            <div class="small text-muted">${clean(row.programLabel || row.programId)}</div>
            <input type="date" class="form-control form-control-sm mt-1 js-schedule-enroll-reg-date" value="${dateVal}" max="${maxDate}" ${clean(row.status) === 'registered' ? 'disabled' : ''}>
          </td>
          <td>${statusBadge}<div class="small text-muted mt-1">${clean(row.message || '')}</div></td>
          <td class="text-end">
            <div class="d-inline-flex gap-1">
              <button type="button" class="btn btn-sm btn-success js-schedule-enroll-reg-play" data-index="${index}" title="Register" ${clean(row.status) === 'registered' ? 'disabled' : ''}><i class="bi bi-play-fill"></i></button>
              <button type="button" class="btn btn-sm btn-outline-danger js-schedule-enroll-reg-remove" data-index="${index}" title="Remove"><i class="bi bi-x-lg"></i></button>
            </div>
          </td>
        </tr>`;
      }).join('');
      if (nextBtn) nextBtn.disabled = !allProgramRowsRegistered(rows);
      tbody.querySelectorAll('.js-schedule-enroll-reg-play').forEach((btn) => {
        btn.addEventListener('click', () => void finalizeProgramRow(Number(btn.getAttribute('data-index'))));
      });
      tbody.querySelectorAll('.js-schedule-enroll-reg-remove').forEach((btn) => {
        btn.addEventListener('click', () => removeProgramRow(Number(btn.getAttribute('data-index'))));
      });
    }

    async function finalizeProgramRow(index) {
      const row = flowState.students[index];
      if (!row || clean(row.status) === 'registered') return;
      const tr = document.querySelector(`tr[data-prog-row="${index}"]`);
      const dateInput = tr?.querySelector('.js-schedule-enroll-reg-date');
      const registrationDate = clean(dateInput?.value || row.registrationDate);
      if (!resolveScheduleEnrollActionStateId()) {
        await deps.uiAlert?.('Registration token is missing. Close this dialog and open Enroll Students again.', 'Program registration', { icon: 'warning' });
        return;
      }
      try {
        const result = await postJson('/school/schedules/api/enroll-students/program-registrations/finalize', {
          classId: flowState.prepare?.classId,
          studentId: row.studentId,
          programId: row.programId,
          registrationDate,
          firstSessionDate: resolveFirstSelectedSessionDate(flowState.prepare),
          note: 'Master Schedule Enroll Students'
        });
        row.status = 'registered';
        row.registrationDate = registrationDate;
        row.registrationId = result?.data?.registrationId || '';
        row.message = result?.data?.message || result.message || 'Registered';
        renderProgramRegRows(flowState.students);
      } catch (error) {
        row.message = error.message || 'Registration failed.';
        renderProgramRegRows(flowState.students);
        await deps.uiAlert?.(row.message, 'Program registration', { icon: 'warning' });
      }
    }

    function removeProgramRow(index) {
      flowState.students.splice(index, 1);
      if (!flowState.students.length) {
        deps.hideBootstrapModal?.(document.getElementById('scheduleEnrollProgramRegModal'));
        return;
      }
      renderProgramRegRows(flowState.students);
    }

    async function openProgramRegistrationStep() {
      const firstSessionDate = resolveFirstSelectedSessionDate(flowState.prepare);
      const response = await postJson('/school/schedules/api/enroll-students/program-registrations', {
        classId: flowState.prepare?.classId,
        studentIds: flowState.students.map((s) => s.studentId),
        firstSessionDate
      });
      const rows = Array.isArray(response?.data?.rows) ? response.data.rows : [];
      flowState.students = rows.map((row) => {
        const prior = flowState.students.find((s) => clean(s.studentId) === clean(row.studentId));
        const id = clean(row.studentId);
        let studentLabel = clean(row.studentLabel);
        if ((!studentLabel || studentLabel === id) && prior?.studentLabel && clean(prior.studentLabel) !== id) {
          studentLabel = clean(prior.studentLabel);
        }
        const suggestedReg = clean(row.suggestedRegistrationDate) || firstSessionDate;
        const registrationDate = clean(row.status) === 'registered'
          ? clean(row.registrationDate)
          : (clean(row.registrationDate) || suggestedReg);
        return {
          ...row,
          studentLabel: studentLabel || id,
          suggestedRegistrationDate: suggestedReg,
          registrationDate
        };
      });
      rememberScheduleEnrollActionStateId(response.actionStateId);
      flowState.programRegActionStateId = clean(response.actionStateId);
      renderProgramRegRows(flowState.students);
      deps.showBootstrapModal?.(document.getElementById('scheduleEnrollProgramRegModal'));
    }

    function buildQueueFromStudents() {
      const prep = flowState.prepare || {};
      const minTargetHours = resolveMinTargetHoursFromPrepare(prep);
      const minSessionCount = resolveMinSessionCountFromPrepare(prep);
      const defaultStartDate = resolveFirstSelectedSessionDate(prep);
      const defaultEndDate = resolveLastSelectedSessionDate(prep);
      const defaultCapMode = isClassOnlyPrepare(prep) ? 'date_window' : 'hour_cap';
      flowState.queue = flowState.students.map((student) => {
        const base = typeof groupClient.buildMasterScheduleEnrollmentSettings === 'function'
          ? groupClient.buildMasterScheduleEnrollmentSettings({
            startDate: defaultStartDate,
            endDate: defaultEndDate,
            sessionCapacityType: prep.sessionCapacityType,
            sessions: prep.sessions,
            minTargetHours,
            enrollmentCapMode: defaultCapMode
          })
          : {
            startDate: defaultStartDate,
            endDate: defaultEndDate,
            targetSessionCount: '',
            targetHours: String(minTargetHours || ''),
            minTargetHours,
            minSessionCount,
            enrollmentCapMode: 'hour_cap',
            sessionCapacityType: prep.sessionCapacityType || 'group',
            status: 'active'
          };
        return {
          studentId: student.studentId,
          label: (() => {
            const id = clean(student.studentId);
            const name = clean(student.studentLabel);
            return (name && name !== id) ? name : name || id;
          })(),
          ...base,
          funderType: 'self',
          funderId: 'self',
          claimNumberId: '',
          claimNumber: '',
          reasonStart: '',
          enrollmentStatus: 'pending',
          programId: clean(student.programId) || clean(flowState.intendedProgramId),
          programRegistrationId: clean(student.programRegistrationId),
          programLabel: clean(student.programLabel) || clean(flowState.intendedProgramLabel)
        };
      });
    }

    const manageState = {
      classId: '',
      queue: [],
      meta: null
    };

    const noteEditState = {
      queueRef: null,
      tbodyId: '',
      index: -1
    };

    function enrollmentMetaFromPrepare(prep) {
      const p = prep && typeof prep === 'object' ? prep : {};
      return {
        startDate: clean(p.startDate),
        endDate: clean(p.endDate),
        sessionCount: p.sessionCount,
        minTargetHours: resolveMinTargetHoursFromPrepare(p),
        minSessionCount: resolveMinSessionCountFromPrepare(p),
        sessionCapacityType: p.sessionCapacityType || 'group',
        funderOptions: Array.isArray(p.funderOptions) ? p.funderOptions : [],
        classId: clean(p.classId),
        className: clean(p.className),
        sessionMode: clean(p.sessionMode)
      };
    }

    function setEnrollmentSummaryHeader(prefix, meta) {
      const m = meta && typeof meta === 'object' ? meta : {};
      const setText = (suffix, value) => {
        const el = document.getElementById(`${prefix}${suffix}`);
        if (el) el.textContent = value;
      };
      setText('StartDate', clean(m.startDate) || '—');
      setText('EndDate', clean(m.endDate) || '—');
      setText('SessionCount', String(m.sessionCount ?? '—'));
      setText('MinTargetHours', formatHoursLabel(m.minTargetHours));
      setText('Capacity', m.sessionCapacityType === 'one_on_one' ? '1 On 1' : 'Group');
      const hoursNote = document.getElementById(`${prefix}TargetHoursNote`);
      if (hoursNote) {
        const minHours = typeof groupClient.normalizeTargetHoursValue === 'function'
          ? groupClient.normalizeTargetHoursValue(m.minTargetHours)
          : 0;
        if (minHours > 0) {
          hoursNote.textContent = `By hours: minimum ${formatHoursLabel(minHours)} from selected sessions.`;
          hoursNote.classList.remove('d-none');
        } else {
          hoursNote.textContent = '';
          hoursNote.classList.add('d-none');
        }
      }
      const sessionNote = document.getElementById(`${prefix}TargetSessionsNote`);
      if (sessionNote) {
        const minSessions = typeof groupClient.normalizeTargetSessionCountValue === 'function'
          ? groupClient.normalizeTargetSessionCountValue(m.minSessionCount)
          : 0;
        if (minSessions > 0) {
          sessionNote.textContent = `By sessions: minimum ${minSessions} (selected session count).`;
          sessionNote.classList.remove('d-none');
        } else {
          sessionNote.textContent = '';
          sessionNote.classList.add('d-none');
        }
      }
    }

    function pendingEntryToQueueRow(entry) {
      const studentId = clean(entry?.students?.[0]?.studentId);
      const cap = entry?.students?.[0]?.sessionCapacityType || entry?.sessionCapacityType;
      const metaMin = typeof groupClient.normalizeTargetHoursValue === 'function'
        ? groupClient.normalizeTargetHoursValue(manageState.meta?.minTargetHours)
        : 0;
      const metaMinSessions = typeof groupClient.normalizeTargetSessionCountValue === 'function'
        ? groupClient.normalizeTargetSessionCountValue(manageState.meta?.minSessionCount)
        : 0;
      let minTargetHours = typeof groupClient.normalizeTargetHoursValue === 'function'
        ? groupClient.normalizeTargetHoursValue(entry?.minTargetHours)
        : 0;
      if (!minTargetHours) minTargetHours = metaMin;
      const enrollmentCapMode = typeof groupClient.normalizeEnrollmentCapMode === 'function'
        ? groupClient.normalizeEnrollmentCapMode(entry?.enrollmentMode || entry?.enrollmentCapMode)
        : 'hour_cap';
      let targetHours = entry?.targetHours != null ? String(entry.targetHours) : '';
      let targetSessionCount = entry?.targetSessionCount != null ? String(entry.targetSessionCount) : '';
      if (enrollmentCapMode === 'hour_cap' && !targetHours && minTargetHours) {
        targetHours = String(minTargetHours);
      }
      if (enrollmentCapMode === 'session_cap' && !targetSessionCount && metaMinSessions) {
        targetSessionCount = String(metaMinSessions);
      }
      const settings = groupClient.groupEnrollmentSettingsFromEntry({
        startDate: entry?.startDate,
        endDate: entry?.endDate,
        status: entry?.status,
        funderType: entry?.funderType,
        funderId: entry?.funderId,
        claimNumberId: entry?.claimNumberId,
        claimNumber: entry?.claimNumber,
        reasonStart: entry?.reasonStart,
        targetSessionCount,
        targetHours,
        enrollmentCapMode,
        enrollmentMode: entry?.enrollmentMode,
        sessionCapacityType: cap
      });
      return {
        studentId,
        label: clean(entry?.studentLabel) || studentId,
        ...settings,
        enrollmentCapMode: settings.enrollmentCapMode || enrollmentCapMode,
        minTargetHours: minTargetHours || metaMin,
        minSessionCount: metaMinSessions,
        selectedSessionIds: Array.isArray(entry?.selectedSessionIds)
          ? entry.selectedSessionIds.map((sid) => clean(sid)).filter(Boolean)
          : [],
        selectedSessions: Array.isArray(entry?.selectedSessions)
          ? entry.selectedSessions.map((sessionRow) => ({
            sessionId: clean(sessionRow?.sessionId),
            date: clean(sessionRow?.date),
            start: clean(sessionRow?.start || sessionRow?.startTime),
            end: clean(sessionRow?.end || sessionRow?.endTime)
          })).filter((sessionRow) => sessionRow.sessionId && sessionRow.date)
          : [],
        startDate: clean(entry?.startDate || entry?.firstSessionDate) || clean(manageState.meta?.startDate),
        firstSessionDate: clean(entry?.firstSessionDate || entry?.startDate) || clean(manageState.meta?.startDate),
        enrollmentStatus: 'draft',
        programId: clean(entry?.programId || entry?.students?.[0]?.programId),
        programRegistrationId: clean(entry?.programRegistrationId || entry?.students?.[0]?.programRegistrationId)
      };
    }

    function buildQueueRowHtml(row, index, options = {}) {
      const mode = options.mode === 'manage' ? 'manage' : 'flow';
      const funderOptions = Array.isArray(options.funderOptions) ? options.funderOptions : [];
      const funderSelect = buildFunderSelectHtml(funderOptions, row.funderId);
      const meta = options.meta || (mode === 'manage' ? manageState.meta : flowState.prepare);
      const suggestedStartDate = clean(options.suggestedStartDate)
        || resolveFirstSelectedSessionDate(mode === 'manage' ? { startDate: manageState.meta?.startDate, sessions: [] } : flowState.prepare);
      const startDateCell = buildEnrollmentStartDateFieldHtml(row, { suggestedStartDate });
      const capCell = buildEnrollmentCapFieldHtml(row, meta);
      const noteCell = buildEnrollmentNoteButtonHtml(row, index);
      const tbodyId = clean(options.tbodyId) || 'scheduleEnrollQueueTbody';
      if (mode === 'manage') {
        return `<tr data-queue-row="${index}" data-queue-tbody="${escapeHtml(tbodyId)}">
          <td>${formatStudentDisplay(row.label, row.studentId)}</td>
          <td><select class="form-select form-select-sm js-schedule-enroll-funder">${funderSelect}</select></td>
          <td><select class="form-select form-select-sm js-schedule-enroll-claim"><option value="">—</option></select></td>
          <td>${startDateCell}</td>
          <td>${capCell}</td>
          <td class="text-center">${noteCell}</td>
          <td class="text-end"><button type="button" class="btn btn-sm btn-outline-danger js-schedule-enroll-manage-remove" data-index="${index}"><i class="bi bi-trash"></i></button></td>
        </tr>`;
      }
      const statusLabel = clean(row.enrollmentStatus) === 'completed'
        ? '<span class="badge bg-success-subtle text-success border">Enrolled</span>'
        : (clean(row.enrollmentStatus) === 'draft' ? '<span class="badge bg-info-subtle text-info border">Queued (draft)</span>' : '<span class="badge bg-light text-dark border">Pending</span>');
      const enrollLocked = clean(row.enrollmentStatus) === 'completed'
        || clean(row.enrollmentStatus) === 'draft'
        || row._enrollmentInFlight === true
        || flowState.enrollAllInFlight === true;
      const hideEnrollAction = options.hideEnrollActions === true;
      const enrollCell = hideEnrollAction
        ? ''
        : `<td class="text-end"><button type="button" class="btn btn-sm btn-success js-schedule-enroll-play" data-index="${index}" ${enrollLocked ? 'disabled' : ''}><i class="bi bi-play-fill"></i></button></td>`;
      return `<tr data-queue-row="${index}" data-queue-tbody="${escapeHtml(tbodyId)}">
          <td>${formatStudentDisplay(row.label, row.studentId)}</td>
          <td><select class="form-select form-select-sm js-schedule-enroll-funder">${funderSelect}</select></td>
          <td><select class="form-select form-select-sm js-schedule-enroll-claim"><option value="">—</option></select></td>
          <td>${startDateCell}</td>
          <td>${capCell}</td>
          <td class="text-center">${noteCell}</td>
          <td>${statusLabel}</td>
          ${enrollCell}
        </tr>`;
    }

    async function hydrateQueueClaimSelects(tbodyId, rows) {
      const mgr = global.StudentClaimNumbersManager;
      if (!mgr || typeof mgr.refreshClaimNumberSelect !== 'function') return;
      const tbody = document.getElementById(tbodyId);
      if (!tbody) return;
      const queueRows = Array.isArray(rows) ? rows : [];
      for (let index = 0; index < queueRows.length; index += 1) {
        const row = queueRows[index];
        const tr = tbody.querySelector(`tr[data-queue-row="${index}"]`);
        const select = tr?.querySelector('.js-schedule-enroll-claim');
        if (!select || !row?.studentId) continue;
        const token = clean(row.claimNumberId || row.claimNumber);
        await mgr.refreshClaimNumberSelect(select, row.studentId, token);
        if (select.dataset.scheduleEnrollClaimBound === '1') continue;
        select.dataset.scheduleEnrollClaimBound = '1';
        select.addEventListener('change', () => {
          if (typeof mgr.handleClaimNumberSelectChange === 'function') {
            void mgr.handleClaimNumberSelectChange(select, row.studentId, row.label);
          }
        });
      }
    }

    function readQueueRowFromDom(index, queueRef, tbodyId = 'scheduleEnrollQueueTbody') {
      const tbody = document.getElementById(tbodyId);
      const tr = tbody?.querySelector(`tr[data-queue-row="${index}"]`);
      const row = queueRef[index];
      if (!tr || !row) return row;
      const funderId = clean(tr.querySelector('.js-schedule-enroll-funder')?.value) || 'self';
      row.funderId = funderId;
      row.funderType = funderId === 'self' ? 'self' : 'funder';
      const claimSelect = tr.querySelector('.js-schedule-enroll-claim');
      const mgr = global.StudentClaimNumbersManager;
      row.claimNumberId = mgr && typeof mgr.readClaimNumberSelectValue === 'function'
        ? clean(mgr.readClaimNumberSelectValue(claimSelect))
        : clean(claimSelect?.value);
      row.claimNumber = '';
      const capModeSelect = tr.querySelector('.js-schedule-enroll-cap-mode');
      if (capModeSelect) {
        row.enrollmentCapMode = normalizeCapMode({ enrollmentCapMode: capModeSelect.value });
      }
      const startInput = tr.querySelector('.js-schedule-enroll-start-date');
      if (startInput) {
        row.startDate = clean(startInput.value);
        row.firstSessionDate = row.startDate;
      }
      row.endDate = clean(tr.querySelector('.js-schedule-enroll-cap-end')?.value) || row.endDate;
      row.targetSessionCount = clean(tr.querySelector('.js-schedule-enroll-cap-sessions')?.value);
      row.targetHours = clean(tr.querySelector('.js-schedule-enroll-cap-hours')?.value);
      return row;
    }

    function resolveQueueContextForTbody(tbodyId) {
      if (tbodyId === 'scheduleEnrollPendingManageTbody') {
        return { queueRef: manageState.queue, meta: manageState.meta || {} };
      }
      return { queueRef: flowState.queue, meta: enrollmentMetaFromPrepare(flowState.prepare) };
    }

    let queueTableDelegationBound = false;
    function ensureQueueTableDelegation() {
      if (queueTableDelegationBound) return;
      queueTableDelegationBound = true;
      document.addEventListener('change', (event) => {
        const capSelect = event.target.closest('.js-schedule-enroll-cap-mode');
        if (!capSelect) return;
        const tr = capSelect.closest('tr[data-queue-row]');
        const tbodyId = clean(tr?.getAttribute('data-queue-tbody') || tr?.closest('tbody')?.id);
        const { queueRef, meta } = resolveQueueContextForTbody(tbodyId);
        const index = Number(tr?.getAttribute('data-queue-row'));
        if (!Number.isFinite(index) || !queueRef[index]) return;
        applyCapModeDefaultsToRowDom(tr, queueRef[index], meta);
      });
      document.addEventListener('click', (event) => {
        const noteBtn = event.target.closest('.js-schedule-enroll-note-btn');
        if (!noteBtn) return;
        const tr = noteBtn.closest('tr[data-queue-row]');
        const tbodyId = clean(tr?.getAttribute('data-queue-tbody') || tr?.closest('tbody')?.id);
        const { queueRef } = resolveQueueContextForTbody(tbodyId);
        const index = Number(noteBtn.getAttribute('data-index'));
        openStartNoteEditor(index, queueRef, tbodyId);
      });
    }

    function openStartNoteEditor(index, queueRef, tbodyId) {
      const row = queueRef[index];
      if (!row) return;
      noteEditState.queueRef = queueRef;
      noteEditState.tbodyId = tbodyId;
      noteEditState.index = index;
      const labelEl = document.getElementById('scheduleEnrollStartNoteStudentLabel');
      const textEl = document.getElementById('scheduleEnrollStartNoteText');
      if (labelEl) labelEl.textContent = clean(row.label) || clean(row.studentId) || 'Student';
      if (textEl) textEl.value = clean(row.reasonStart);
      deps.showBootstrapModal?.(document.getElementById('scheduleEnrollStartNoteModal'));
    }

    function saveStartNoteFromModal() {
      const { queueRef, tbodyId, index } = noteEditState;
      if (!Array.isArray(queueRef) || index < 0 || !queueRef[index]) return;
      const text = clean(document.getElementById('scheduleEnrollStartNoteText')?.value);
      queueRef[index].reasonStart = text;
      const tbody = document.getElementById(tbodyId);
      const tr = tbody?.querySelector(`tr[data-queue-row="${index}"]`);
      updateEnrollmentNoteButton(tr, queueRef[index]);
      deps.hideBootstrapModal?.(document.getElementById('scheduleEnrollStartNoteModal'));
    }

    function renderEnrollmentQueueTable({ tbodyId, rows, meta, mode }) {
      const tbody = document.getElementById(tbodyId);
      if (!tbody) return;
      const funderOptions = Array.isArray(meta?.funderOptions) ? meta.funderOptions : [];
      const suggestedStartDate = mode === 'manage'
        ? resolveFirstSelectedSessionDate({ startDate: meta?.startDate, endDate: meta?.endDate })
        : resolveFirstSelectedSessionDate(flowState.prepare);
      tbody.innerHTML = (Array.isArray(rows) ? rows : []).map((row, index) => buildQueueRowHtml(row, index, {
        mode,
        funderOptions,
        tbodyId,
        meta,
        suggestedStartDate: clean(row?.startDate) ? '' : suggestedStartDate,
        hideEnrollActions: mode === 'flow' && isTpsaEnrollFlow()
      })).join('');
      ensureQueueTableDelegation();
      if (mode === 'flow') {
        tbody.querySelectorAll('.js-schedule-enroll-play').forEach((btn) => {
          btn.addEventListener('click', () => void runEnrollmentForRow(Number(btn.getAttribute('data-index'))));
        });
      } else if (mode === 'manage') {
        tbody.querySelectorAll('.js-schedule-enroll-manage-remove').forEach((btn) => {
          btn.addEventListener('click', () => removeManageQueueRow(Number(btn.getAttribute('data-index'))));
        });
      }
      void hydrateQueueClaimSelects(tbodyId, rows);
    }

    function syncQueueRowsFromDom(queue, tbodyId) {
      (Array.isArray(queue) ? queue : []).forEach((row, index) => {
        readQueueRowFromDom(index, queue, tbodyId);
      });
    }

    function pendingEnrollmentIndexes(queue) {
      return (Array.isArray(queue) ? queue : [])
        .map((row, index) => ({ row, index }))
        .filter(({ row }) => {
          const status = clean(row?.enrollmentStatus);
          return row && status !== 'completed' && status !== 'draft';
        });
    }

    function isTpsaEnrollFlow() {
      return Boolean(flowState.teacherAvailabilityContext);
    }

    function isTpsaOneOnOneEnroll() {
      return isTpsaEnrollFlow() && clean(flowState.prepare?.sessionCapacityType) === 'one_on_one';
    }

    function resolveQueueEnrollmentDateRange(queue) {
      const list = Array.isArray(queue) ? queue : [];
      let minStart = '';
      let maxEnd = '';
      list.forEach((row) => {
        const start = clean(row?.startDate);
        const end = clean(row?.endDate) || start;
        if (start && (!minStart || start < minStart)) minStart = start;
        if (end && (!maxEnd || end > maxEnd)) maxEnd = end;
      });
      if (!minStart) minStart = resolveFirstSelectedSessionDate(flowState.prepare);
      if (!maxEnd) maxEnd = resolveLastSelectedSessionDate(flowState.prepare);
      return { minStart, maxEnd };
    }

    function validateAllQueueRows() {
      syncQueueRowsFromDom(flowState.queue, 'scheduleEnrollQueueTbody');
      for (let i = 0; i < flowState.queue.length; i += 1) {
        const startValidation = validateQueueRowEnrollmentStart(flowState.queue[i]);
        if (!startValidation.ok) return startValidation;
        const capValidation = validateQueueRowCap(flowState.queue[i]);
        if (!capValidation.ok) return capValidation;
      }
      return { ok: true };
    }

    function buildTpsaStageAvailabilityContext(ctx) {
      const base = ctx && typeof ctx === 'object' ? { ...ctx } : {};
      const range = resolveQueueEnrollmentDateRange(flowState.queue);
      base.enrollmentStartDate = range.minStart;
      base.enrollmentEndDate = range.maxEnd;
      if (flowState.queue.length) {
        base.enrollmentCapPrefill = buildStagingCapPrefillFromRow(flowState.queue[0]);
      }
      return base;
    }

    function draftSessionsForPrecheck(classId, sessionIds, person) {
      const cid = clean(classId);
      const idSet = new Set((sessionIds || []).map((id) => clean(id)).filter(Boolean));
      const pid = clean(person?.id);
      const drafts = Array.isArray(deps.scheduleState?.draftEventsByPersonId?.[pid])
        ? deps.scheduleState.draftEventsByPersonId[pid]
        : [];
      return drafts
        .filter((ev) => ev?.isDraft === true && clean(ev.classId) === cid && idSet.has(clean(ev.sessionId || ev.id)))
        .map((ev) => ({
          sessionId: clean(ev.sessionId || ev.id),
          date: clean(ev.date),
          startTime: clean(ev.start),
          endTime: clean(ev.end),
          delivery: {
            deliveredBy: pid,
            deliveredByName: person?.name || pid
          }
        }))
        .filter((row) => row.sessionId && row.date && row.startTime && row.endTime);
    }

    async function precheckStagedSessionsBeforeTpsaGroupSave(classId) {
      const cid = clean(classId);
      const precheckUrl = clean(deps.SCHEDULE_COMMIT_STAGED_PRECHECK_API);
      if (!cid || !precheckUrl) return true;
      const draftCount = typeof deps.countActivePersonDraftSessions === 'function'
        ? Number(deps.countActivePersonDraftSessions() || 0)
        : 0;
      if (draftCount < 1) return true;
      const person = typeof deps.activeSchedulePerson === 'function' ? deps.activeSchedulePerson() : null;
      if (!person?.id) return true;
      const drafts = Array.isArray(deps.scheduleState?.draftEventsByPersonId?.[person.id])
        ? deps.scheduleState.draftEventsByPersonId[person.id]
        : [];
      const sessionIds = drafts
        .filter((ev) => ev?.isDraft === true && clean(ev.classId) === cid)
        .map((ev) => clean(ev.sessionId || ev.id))
        .filter(Boolean);
      if (!sessionIds.length) return true;
      const pendingStagedSessions = draftSessionsForPrecheck(cid, sessionIds, person);
      if (!pendingStagedSessions.length) return true;
      await postJson(precheckUrl, {
        classId: cid,
        personId: person.id,
        pendingStagedSessions
      });
      return true;
    }

    async function discardTpsaEnrollQueue() {
      const classId = clean(flowState.prepare?.classId);
      if (classId && typeof deps.clearPendingEnrollStudentsForClass === 'function') {
        deps.clearPendingEnrollStudentsForClass(classId);
      }
      flowState.queue = [];
      flowState.students = [];
      flowState.teacherAvailabilityContext = null;
      deps.refreshScheduleViewWithHolidays?.();
      deps.syncPartialModalFromTimelineDrafts?.();
      const modalEl = document.getElementById('scheduleEnrollQueueModal');
      if (modalEl) modalEl.dataset.tpsaDismissConfirmed = '1';
      deps.hideBootstrapModal?.(modalEl);
    }

    async function confirmDiscardTpsaEnrollQueue() {
      let ok = false;
      const message = 'Discard these enrollments? Unsaved changes in this dialog will be ignored.';
      if (typeof deps.uiConfirm === 'function') {
        ok = await deps.uiConfirm(message, 'Discard enrollments', {
          icon: 'warning',
          cancelText: 'Keep editing',
          confirmText: 'Discard',
          confirmClass: 'btn-danger btn-md'
        });
      } else {
        ok = window.confirm(message);
      }
      if (ok) await discardTpsaEnrollQueue();
      return ok;
    }

    function closeTpsaEnrollQueueAfterSuccess() {
      flowState.teacherAvailabilityContext = null;
      deps.hideBootstrapModal?.(document.getElementById('scheduleEnrollQueueModal'));
    }

    function syncTpsaQueueFooter() {
      const tpsa = isTpsaEnrollFlow();
      const oneOnOne = isTpsaOneOnOneEnroll();
      document.getElementById('scheduleEnrollQueueDefaultFooter')?.classList.toggle('d-none', tpsa);
      const tpsaFooter = document.getElementById('scheduleEnrollQueueTpsaFooter');
      tpsaFooter?.classList.toggle('d-none', !tpsa);
      if (tpsaFooter) {
        tpsaFooter.classList.toggle('d-flex', tpsa);
      }
      document.getElementById('scheduleEnrollQueueTpsaGroupActions')?.classList.toggle('d-none', !tpsa || oneOnOne);
      const oooActions = document.getElementById('scheduleEnrollQueueTpsaOneOnOneActions');
      oooActions?.classList.toggle('d-none', !tpsa || !oneOnOne);
      if (oooActions && tpsa && oneOnOne) {
        oooActions.classList.add('d-flex');
      }
      document.getElementById('scheduleEnrollQueueEnrollColumnHeader')?.classList.toggle('d-none', tpsa);
      document.getElementById('scheduleEnrollQueueEnrollAllRow')?.classList.toggle('d-none', tpsa);
      document.getElementById('scheduleEnrollQueueTpsaStageBlock')?.classList.add('d-none');
    }

    let queueModalTpsaDismissBound = false;
    function bindQueueModalTpsaDismissGuard() {
      if (queueModalTpsaDismissBound) return;
      const modalEl = document.getElementById('scheduleEnrollQueueModal');
      if (!modalEl) return;
      queueModalTpsaDismissBound = true;
      modalEl.addEventListener('hide.bs.modal', (event) => {
        if (!isTpsaEnrollFlow()) return;
        if (modalEl.dataset.tpsaDismissConfirmed === '1') {
          modalEl.dataset.tpsaDismissConfirmed = '';
          return;
        }
        event.preventDefault();
        void confirmDiscardTpsaEnrollQueue();
      });
      modalEl.querySelector('.btn-close')?.addEventListener('click', (event) => {
        if (!isTpsaEnrollFlow()) return;
        event.preventDefault();
        event.stopPropagation();
        void confirmDiscardTpsaEnrollQueue();
      });
    }

    async function tpsaSaveEnrollmentsAsDraft() {
      const validation = validateAllQueueRows();
      if (!validation.ok) {
        await deps.uiAlert?.(validation.message, 'Enroll students', { icon: 'warning' });
        return;
      }
      const pending = pendingEnrollmentIndexes(flowState.queue);
      if (!pending.length) {
        await deps.uiAlert?.('All students are already queued or enrolled.', 'Enroll students', { icon: 'info' });
        return;
      }
      const loadingToken = beginEnrollLoading('Saving enrollment drafts…');
      try {
        for (const { index } of pending) {
          await runEnrollmentForRow(index, {
            silent: true,
            skipRender: true,
            skipClassOnlyStagingPrompt: true
          });
        }
      } finally {
        endEnrollLoading(loadingToken);
      }
      const noun = pending.length === 1 ? 'enrollment' : 'enrollments';
      closeTpsaEnrollQueueAfterSuccess();
      await showFinalEnrollmentOutcomeAlert(
        `${pending.length} ${noun} queued as draft. Use Save changes on the schedule when you are ready to commit enrollments and staged sessions.`,
        'info'
      );
    }

    async function tpsaSaveEnrollmentsImmediate() {
      const validation = validateAllQueueRows();
      if (!validation.ok) {
        await deps.uiAlert?.(validation.message, 'Enroll students', { icon: 'warning' });
        return;
      }
      const pending = pendingEnrollmentIndexes(flowState.queue);
      if (!pending.length) {
        await deps.uiAlert?.('All students are already enrolled or queued.', 'Enroll students', { icon: 'info' });
        return;
      }
      try {
        await precheckStagedSessionsBeforeTpsaGroupSave(flowState.prepare?.classId);
      } catch (error) {
        await deps.uiAlert?.(error.message || 'Staged session conflict check failed.', 'Enroll students', { icon: 'warning' });
        return;
      }
      await runEnrollmentForAll({ forceExecute: true, tpsaImmediate: true });
    }

    async function tpsaCreateSessionsForEnrollments() {
      if (!isTpsaOneOnOneEnroll()) return;
      const validation = validateAllQueueRows();
      if (!validation.ok) {
        await deps.uiAlert?.(validation.message, 'Enroll students', { icon: 'warning' });
        return;
      }
      const pending = pendingEnrollmentIndexes(flowState.queue);
      const loadingToken = beginEnrollLoading('Preparing enrollments…');
      try {
        for (const { index } of pending) {
          await runEnrollmentForRow(index, {
            silent: true,
            skipRender: true,
            skipClassOnlyStagingPrompt: true,
            skipOneOnOneStagingPrompt: true
          });
        }
      } finally {
        endEnrollLoading(loadingToken);
      }
      const ctx = flowState.teacherAvailabilityContext;
      const prep = flowState.prepare || {};
      const classMeta = {
        classId: prep.classId,
        classLabel: prep.className || prep.classId,
        lifecycle: prep.lifecycle,
        cycleStartDate: prep.cycleStartDate,
        cycleEndDate: prep.cycleEndDate,
        registrationMode: prep.registrationMode
      };
      if (typeof deps.openTeacherAvailabilityTpsaStageFlow !== 'function') {
        await deps.uiAlert?.('Session staging is unavailable on this page.', 'Enroll students', { icon: 'warning' });
        return;
      }
      deps.openTeacherAvailabilityTpsaStageFlow({
        teacherPersonId: clean(ctx?.teacherPersonId),
        teacherDisplayName: clean(ctx?.teacherDisplayName),
        classMeta,
        availabilityContext: buildTpsaStageAvailabilityContext(ctx),
        tpsaFromEnrollQueue: true
      });
    }

    function syncEnrollAllButton() {
      const button = document.getElementById('btn_scheduleEnrollAll');
      if (!button) return;
      const pending = pendingEnrollmentIndexes(flowState.queue);
      const enrollInFlight = (flowState.queue || []).some((row) => row._enrollmentInFlight === true);
      button.disabled = flowState.enrollAllInFlight === true || enrollInFlight || pending.length < 1;
      button.classList.toggle('d-none', (flowState.queue || []).length < 2);
    }

    function enrollSessionUpsertRefs() {
      const classId = clean(flowState.prepare?.classId);
      const sessions = Array.isArray(flowState.prepare?.sessions) ? flowState.prepare.sessions : [];
      return sessions.map((row) => ({
        classId: clean(row?.classId) || classId,
        sessionId: clean(row?.sessionId || row?.id),
        date: clean(row?.date)
      })).filter((row) => row.classId && row.sessionId && row.date);
    }

    async function refreshEnrolledSessionsInView() {
      const upsertRefs = enrollSessionUpsertRefs();
      if (!upsertRefs.length || typeof deps.applyScheduleSessionChangesInView !== 'function') return;
      return deps.applyScheduleSessionChangesInView({ upsertRefs, showProgress: true });
    }

    function syncTpsaOneOnOneQueueExtras() {
      document.getElementById('scheduleEnrollQueueTpsaStageBlock')?.classList.add('d-none');
    }

    function openTpsaStagedSessionsFromQueue() {
      void tpsaCreateSessionsForEnrollments();
    }

    function renderQueueModal() {
      const prep = flowState.prepare || {};
      setEnrollmentSummaryHeader('scheduleEnrollQueue', enrollmentMetaFromPrepare(prep));
      renderEnrollmentQueueTable({
        tbodyId: 'scheduleEnrollQueueTbody',
        rows: flowState.queue,
        meta: prep,
        mode: 'flow'
      });
      syncEnrollAllButton();
      syncTpsaOneOnOneQueueExtras();
      syncTpsaQueueFooter();
      bindQueueModalTpsaDismissGuard();
      deps.showBootstrapModal?.(document.getElementById('scheduleEnrollQueueModal'));
    }

    function storePendingEnrollmentDraft(payload, row) {
      const classId = clean(flowState.prepare?.classId);
      if (!classId || typeof deps.setPendingEnrollStudentsForClass !== 'function') return;
      const selectedSessions = (Array.isArray(flowState.prepare?.sessions) ? flowState.prepare.sessions : [])
        .map((sessionRow) => ({
          sessionId: clean(sessionRow?.sessionId),
          date: clean(sessionRow?.date),
          start: clean(sessionRow?.start),
          end: clean(sessionRow?.end)
        }))
        .filter((sessionRow) => sessionRow.sessionId && sessionRow.date);
      const selectedSessionIds = selectedSessions.map((sessionRow) => sessionRow.sessionId);
      const studentId = clean(row?.studentId);
      const studentLabel = (() => {
        const name = clean(row?.label || row?.studentLabel);
        if (name && studentId && name !== studentId) return name;
        return name || studentId;
      })();
      const baseStudents = Array.isArray(payload?.students) ? payload.students : [];
      deps.setPendingEnrollStudentsForClass(classId, {
        ...(payload || {}),
        students: baseStudents.map((studentRow, idx) => (
          idx === 0 ? { ...studentRow, studentLabel } : studentRow
        )),
        minTargetHours: row?.minTargetHours,
        studentLabel,
        selectedSessionIds,
        selectedSessions,
        startDate: clean(row.startDate) || resolveFirstSelectedSessionDate(flowState.prepare),
        firstSessionDate: clean(row.firstSessionDate || row.startDate) || resolveFirstSelectedSessionDate(flowState.prepare)
      });
      if (typeof deps.setPendingEnrollMetaForClass === 'function') {
        const person = typeof deps.activeSchedulePerson === 'function' ? deps.activeSchedulePerson() : null;
        const meta = enrollmentMetaFromPrepare(flowState.prepare);
        const resolvedClassName = typeof deps.resolveScheduleClassDisplayLabel === 'function'
          ? clean(deps.resolveScheduleClassDisplayLabel(classId, person?.id))
          : '';
        if (resolvedClassName && resolvedClassName !== classId) {
          meta.className = resolvedClassName;
        }
        deps.setPendingEnrollMetaForClass(classId, meta);
      }
      deps.linkClassOnlyPendingEnrollmentsToStagedSessions?.(classId, clean(row?.studentId));
      deps.refreshScheduleViewWithHolidays?.();
      deps.syncPartialModalFromTimelineDrafts?.();
    }

    async function handleOneOnOnePostStageApplied(payload) {
      const ctx = oneOnOnePostEnrollContext;
      if (!ctx) return;
      const classId = clean(payload?.classId);
      if (classId !== clean(ctx.classId)) return;
      const sessionIds = (Array.isArray(payload?.sessionIds) ? payload.sessionIds : [])
        .map((sid) => clean(sid))
        .filter(Boolean);
      if (!sessionIds.length) return;
      const person = typeof deps.activeSchedulePerson === 'function' ? deps.activeSchedulePerson() : null;
      if (!person?.id || typeof deps.commitStagedSessionsForClass !== 'function') return;
      try {
        const commitResult = await deps.commitStagedSessionsForClass({
          person,
          classId: ctx.classId,
          classLabel: ctx.classLabel,
          sessionIds,
          extendCycleEndDate: false
        });
        const idMap = new Map();
        (Array.isArray(commitResult?.sessionIdRemap) ? commitResult.sessionIdRemap : []).forEach((row) => {
          const prev = clean(row?.previousId);
          const next = clean(row?.sessionId);
          if (prev && next) idMap.set(prev, next);
        });
        const attachIds = sessionIds
          .map((sid) => idMap.get(clean(sid)) || clean(sid))
          .filter(Boolean);
        const createdIds = (Array.isArray(commitResult?.createdSessions) ? commitResult.createdSessions : [])
          .map((row) => clean(row?.sessionId || row?.id))
          .filter(Boolean);
        const finalIds = createdIds.length ? createdIds : attachIds;
        if (!finalIds.length) {
          throw new Error('Staged sessions were not saved. Try saving staged work manually.');
        }
        await postJson('/school/schedules/api/enroll-students/attach-sessions', {
          classId: ctx.classId,
          studentId: ctx.studentId,
          periodId: ctx.periodId,
          sessionIds: finalIds
        });
        await deps.applyScheduleSessionChangesInView?.({
          upsertRefs: finalIds.map((sessionId) => ({
            classId: ctx.classId,
            sessionId,
            date: ''
          })),
          showProgress: true
        });
        await deps.uiAlert?.('Staged sessions were saved and linked to the enrollment.', 'Enroll students', { icon: 'success' });
      } catch (error) {
        await deps.uiAlert?.(error.message || 'Unable to save and link sessions.', 'Enroll students', { icon: 'warning' });
      } finally {
        oneOnOnePostEnrollContext = null;
        global.__scheduleEnrollPostStageHandler = null;
        deps.refreshScheduleViewWithHolidays?.();
      }
    }

    async function promptStageSessionsForClassOnlyEnrollment(row, options = {}) {
      const prep = flowState.prepare || {};
      if (!isClassOnlyPrepare(prep)) return { openedStaging: false };
      const periodId = clean(options.periodId);
      const draftPendingOnly = options.draftPendingOnly === true;
      if (!draftPendingOnly && !periodId) return { openedStaging: false };

      if (!draftPendingOnly) {
        const settings = rowSettingsForPayload(row);
        try {
          const evalRes = await postJson('/school/schedules/api/enroll-students/one-on-one-staging-eval', {
            classId: prep.classId,
            studentId: row.studentId,
            startDate: row.startDate,
            endDate: row.endDate,
            targetHours: settings.targetHours,
            targetSessionCount: settings.targetSessionCount,
            periodId
          });
          if (!evalRes?.data?.needsStaging) return { openedStaging: false };
        } catch (error) {
          await deps.uiAlert?.(error.message || 'Unable to evaluate session staging.', 'Enroll students', { icon: 'warning' });
          return { openedStaging: false };
        }
      }

      dismissEnrollStudentModals();
      let proceed = false;
      const confirmMessagePlain = draftPendingOnly
        ? 'Enrollment is queued as draft. Stage class sessions now?\n\nBoth will be saved together when you save staged work.'
        : 'Enrollment saved. Stage class sessions for this student now? Session limits will match the enrollment cap you set.';
      const confirmMessageHtml = draftPendingOnly
        ? '<p class="mb-2">Enrollment is queued as draft. Stage class sessions now?</p>'
          + '<p class="mb-0 text-muted">Both will be saved together when you save staged work.</p>'
        : confirmMessagePlain;
      if (typeof deps.uiConfirm === 'function') {
        proceed = await deps.uiConfirm(confirmMessageHtml, 'Stage sessions', {
          icon: 'info',
          html: true,
          cancelText: 'Not now',
          confirmText: 'Stage sessions'
        });
      } else {
        proceed = window.confirm(confirmMessagePlain);
      }
      if (!proceed) return { openedStaging: false };

      if (draftPendingOnly) {
        global.__scheduleEnrollPostStageHandler = null;
        oneOnOnePostEnrollContext = null;
      } else {
        oneOnOnePostEnrollContext = {
          classId: prep.classId,
          classLabel: prep.className || prep.classId,
          studentId: row.studentId,
          periodId
        };
        global.__scheduleEnrollPostStageHandler = handleOneOnOnePostStageApplied;
      }

      const capPrefill = buildStagingCapPrefillFromRow(row);
      deps.openScheduleStageModalForClass?.({
        classId: prep.classId,
        classLabel: prep.className || prep.classId,
        lifecycle: {},
        cycleStartDate: prep.cycleStartDate,
        cycleEndDate: prep.cycleEndDate
      }, {
        date: clean(row.startDate) || prep.startDate,
        enrollmentCapPrefill: capPrefill
      });
      return { openedStaging: true };
    }

    async function postRollingEnrollmentPreflight(classId, enginePayload) {
      const cid = clean(classId);
      if (!cid) return null;
      const res = await fetch(`/school/classes/api/${encodeURIComponent(cid)}/rolling-enrollment/preflight`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'X-AJAX-Request': 'true'
        },
        body: JSON.stringify(enginePayload || {})
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || clean(data.status).toLowerCase() !== 'success') {
        throw new Error(clean(data.message) || 'Enrollment preflight failed.');
      }
      return data.data || null;
    }

    async function confirmEnrollmentPreflightWarnings(preflight) {
      const warnings = Array.isArray(preflight?.warnings) ? preflight.warnings : [];
      if (!warnings.length) return true;
      const lines = warnings.map((row) => clean(row?.message)).filter(Boolean);
      if (!lines.length) return true;
      const message = ['Please confirm before continuing:', ...lines].join('\n');
      if (typeof deps.uiConfirm === 'function') {
        return deps.uiConfirm(message, 'Enrollment warnings', {
          icon: 'warning',
          confirmText: 'Continue',
          confirmClass: 'btn-warning'
        });
      }
      if (typeof global.confirm === 'function') return global.confirm(message);
      return true;
    }

    function buildEnrollmentPreflightBlockerHtml(preflight) {
      const blockers = Array.isArray(preflight?.blockers) ? preflight.blockers : [];
      if (!blockers.length) {
        return 'Enrollment cannot proceed until the listed issues are resolved.';
      }
      const rows = blockers.map((row) => {
        const message = clean(row?.message);
        if (!message) return '';
        const code = clean(row?.code).toLowerCase();
        if (code === 'session_conflict') {
          return (
            `<li class="mb-2"><span class="badge text-bg-danger me-1">Schedule</span> `
            + `${escapeHtml(message)}</li>`
          );
        }
        return `<li class="mb-2">${escapeHtml(message)}</li>`;
      }).filter(Boolean);
      return (
        '<div class="text-start">'
        + '<p class="mb-2">Enrollment checks only sessions the student is expected to attend (N/A sessions are ignored when you have selected attendable sessions).</p>'
        + `<ul class="mb-0 ps-3">${rows.join('')}</ul>`
        + '</div>'
      );
    }

    async function ensureEnrollmentPreflightAllowsExecute(classId, enginePayload, { silent = false } = {}) {
      const preflight = await postRollingEnrollmentPreflight(classId, enginePayload);
      if (!preflight) return false;
      if (!preflight.ok) {
        const blockerHtml = buildEnrollmentPreflightBlockerHtml(preflight);
        if (!silent) {
          await deps.uiAlert?.(blockerHtml, 'Cannot enroll yet', { icon: 'warning', html: true, size: 'lg' });
        }
        return false;
      }
      if (!silent && !await confirmEnrollmentPreflightWarnings(preflight)) return false;
      return true;
    }

    async function runEnrollmentForRow(index, options = {}) {
      const silent = options.silent === true;
      const skipRender = options.skipRender === true;
      if (!skipRender) {
        syncQueueRowsFromDom(flowState.queue, 'scheduleEnrollQueueTbody');
      }
      const row = readQueueRowFromDom(index, flowState.queue, 'scheduleEnrollQueueTbody');
      const status = clean(row?.enrollmentStatus);
      if (!row || status === 'completed' || status === 'draft') return { ok: false, skipped: true };
      if (row._enrollmentInFlight === true) return { ok: false, skipped: true };
      row._enrollmentInFlight = true;
      syncEnrollAllButton();
      const startValidation = validateQueueRowEnrollmentStart(row);
      if (!startValidation.ok) {
        row._enrollmentInFlight = false;
        if (!silent) {
          await deps.uiAlert?.(startValidation.message, 'Enroll students', { icon: 'warning' });
        }
        return { ok: false, message: startValidation.message };
      }
      const targetValidation = validateQueueRowCap(row);
      if (!targetValidation.ok) {
        row._enrollmentInFlight = false;
        if (!silent) {
          await deps.uiAlert?.(targetValidation.message, 'Enroll students', { icon: 'warning' });
        }
        return { ok: false, message: targetValidation.message };
      }
      const settings = {
        ...rowSettingsForPayload(row),
        programId: clean(row.programId) || clean(flowState.intendedProgramId),
        programRegistrationId: clean(row.programRegistrationId)
      };
      const payload = groupClient.buildGroupEnginePayload?.(flowState.prepare?.classId, row.studentId, settings) || {};
      if (shouldQueueEnrollmentDraft() && options.forceExecute !== true) {
        row.enrollmentStatus = 'draft';
        storePendingEnrollmentDraft(payload, row);
        row._enrollmentInFlight = false;
        syncEnrollAllButton();
        let openedStaging = false;
        if (!silent && !options.skipClassOnlyStagingPrompt && isClassOnlyPrepare() && flowState.prepare?.multiselectStudents !== true) {
          const stagingResult = await promptStageSessionsForClassOnlyEnrollment(row, { draftPendingOnly: true });
          openedStaging = stagingResult?.openedStaging === true;
        }
        if (!skipRender && !openedStaging) renderQueueModal();
        if (!silent && !openedStaging) {
          const message = isClassOnlyPrepare()
            ? 'Enrollment queued as draft. Stage sessions for this class, then save staged work to apply enrollments.'
            : 'Enrollment queued as draft. It will be saved when you save staged sessions.';
          await showFinalEnrollmentOutcomeAlert(message, 'info');
        }
        return { ok: true, staged: true, openedStaging };
      }
      const studentLabel = clean(row.label) || clean(row.studentId) || 'Student';
      let loadingToken = null;
      let suppressQueueModalRender = false;
      if (!silent) {
        loadingToken = beginEnrollLoading(`Enrolling ${studentLabel}…`);
        if (!skipRender) {
          syncEnrollAllButton();
          document.querySelectorAll('#scheduleEnrollQueueTbody .js-schedule-enroll-play').forEach((btn) => {
            btn.disabled = true;
          });
        }
      }
      try {
        const actionStateId = resolveScheduleEnrollActionStateId(payload);
        const executePayload = { ...payload };
        if (actionStateId && !executePayload.actionStateId) executePayload.actionStateId = actionStateId;
        if (!await ensureEnrollmentPreflightAllowsExecute(flowState.prepare.classId, executePayload, { silent })) {
          row._enrollmentInFlight = false;
          if (!silent) {
            syncEnrollAllButton();
            if (!skipRender) renderQueueModal();
          }
          return { ok: false, message: 'Enrollment preflight blocked or cancelled.' };
        }
        const res = await fetch(`/school/classes/api/${encodeURIComponent(flowState.prepare.classId)}/rolling-enrollment/execute`, {
          method: 'POST',
          credentials: 'same-origin',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            'X-AJAX-Request': 'true',
            ...(actionStateId ? { 'X-Action-State-Id': actionStateId } : {})
          },
          body: JSON.stringify(executePayload)
        });
        const data = await res.json().catch(() => ({}));
        const responseStatus = clean(data.status).toLowerCase();
        if (!res.ok || (responseStatus !== 'success' && responseStatus !== 'warning')) {
          const issueLines = [
            ...(Array.isArray(data.issues) ? data.issues : []),
            ...(Array.isArray(data.warnings) ? data.warnings : [])
          ].map((issue) => clean(issue?.message)).filter(Boolean);
          const baseMessage = clean(data.message) || 'Enrollment failed.';
          const dedupedIssues = issueLines.filter((line) => line && line !== baseMessage && !baseMessage.includes(line));
          throw new Error([baseMessage, ...dedupedIssues].filter(Boolean).join('\n'));
        }
        if (responseStatus === 'warning' || (Array.isArray(data.warnings) && data.warnings.length)) {
          row.enrollmentStatus = Number(data?.data?.summary?.succeeded || 0) > 0 ? 'completed' : 'pending';
          if (!skipRender && !suppressQueueModalRender) renderQueueModal();
          if (!silent) {
            const warningLines = (Array.isArray(data.warnings) ? data.warnings : [])
              .map((issue) => clean(issue?.message) + (clean(issue?.remediation) ? ` — ${clean(issue.remediation)}` : ''))
              .filter(Boolean);
            const issueLines = (Array.isArray(data.issues) ? data.issues : [])
              .map((issue) => clean(issue?.message))
              .filter(Boolean);
            await showFinalEnrollmentOutcomeAlert(
              [data.message || 'Enrollment finished with warnings.', ...issueLines, ...warningLines].filter(Boolean).join('\n'),
              'warning'
            );
          }
          if (!options.deferSessionRefresh && row.enrollmentStatus === 'completed') {
            await refreshEnrolledSessionsInView();
          }
          return { ok: row.enrollmentStatus === 'completed', warning: true };
        }
        row.enrollmentStatus = 'completed';
        if (!skipRender && !suppressQueueModalRender) renderQueueModal();
        let refreshPromise = Promise.resolve();
        if (!options.deferSessionRefresh) {
          refreshPromise = refreshEnrolledSessionsInView();
        }
        const results = Array.isArray(data?.data?.results) ? data.data.results : [];
        const match = results.find((entry) => clean(entry?.studentId) === clean(row.studentId));
        const periodId = clean(match?.period?.id || match?.period?.periodId);
        let stagingResult = { openedStaging: false };
        if (!silent && !options.skipOneOnOneStagingPrompt && !isClassOnlyPrepare()) {
          stagingResult = await promptStageSessionsForClassOnlyEnrollment(row, { periodId }) || stagingResult;
        }
        if (stagingResult.openedStaging) suppressQueueModalRender = true;
        if (!silent && !stagingResult.openedStaging) {
          await showFinalEnrollmentOutcomeAlert(data.message || 'Enrollment completed.', 'success');
        }
        if (!options.deferSessionRefresh) {
          await refreshPromise;
        }
        return { ok: true, periodId, openedStaging: stagingResult.openedStaging === true };
      } catch (error) {
        if (!silent) {
          await deps.uiAlert?.(error.message || 'Enrollment failed.', 'Enroll students', { icon: 'warning' });
        }
        return { ok: false, message: error.message || 'Enrollment failed.' };
      } finally {
        endEnrollLoading(loadingToken);
        row._enrollmentInFlight = false;
        if (!skipRender && !suppressQueueModalRender) renderQueueModal();
        syncEnrollAllButton();
      }
    }

    async function runEnrollmentForAll(options = {}) {
      if (flowState.enrollAllInFlight === true) return;
      syncQueueRowsFromDom(flowState.queue, 'scheduleEnrollQueueTbody');
      const pending = pendingEnrollmentIndexes(flowState.queue);
      if (!pending.length) return;
      for (const { row } of pending) {
        const validation = validateQueueRowCap(row);
        if (!validation.ok) {
          const label = clean(row.label) || clean(row.studentId) || 'A student';
          await deps.uiAlert?.(`${label}: ${validation.message}`, 'Enroll students', { icon: 'warning' });
          return;
        }
      }
      flowState.enrollAllInFlight = true;
      syncEnrollAllButton();
      document.querySelectorAll('#scheduleEnrollQueueTbody .js-schedule-enroll-play').forEach((btn) => {
        btn.disabled = true;
      });
      const loadingToken = beginEnrollLoading(`Enrolling ${pending.length} student(s)…`);
      const failures = [];
      let completed = 0;
      let staged = false;
      let openedStagingAny = false;
      try {
        for (const { row, index } of pending) {
          const result = await runEnrollmentForRow(index, {
            silent: true,
            skipRender: true,
            deferSessionRefresh: true,
            forceExecute: options.forceExecute === true,
            skipClassOnlyStagingPrompt: true,
            skipOneOnOneStagingPrompt: true
          });
          if (result?.ok) {
            completed += 1;
            if (result.staged) staged = true;
            if (result.openedStaging) openedStagingAny = true;
          } else if (!result?.skipped) {
            failures.push({
              label: clean(row.label) || clean(row.studentId) || 'A student',
              message: result?.message || 'Enrollment failed.'
            });
          }
        }
      } finally {
        endEnrollLoading(loadingToken);
        flowState.enrollAllInFlight = false;
        if (!openedStagingAny) renderQueueModal();
        syncEnrollAllButton();
      }
      const refreshPromise = (!staged && completed > 0) ? refreshEnrolledSessionsInView() : Promise.resolve();
      if (!failures.length && !openedStagingAny) {
        if (options.tpsaImmediate) closeTpsaEnrollQueueAfterSuccess();
        const noun = completed === 1 ? 'enrollment' : 'enrollments';
        await showFinalEnrollmentOutcomeAlert(
          staged
            ? `${completed} ${noun} queued as draft. They will be saved when you save staged sessions.`
            : `${completed} ${noun} completed.`,
          staged ? 'info' : 'success'
        );
        await refreshPromise;
        return;
      }
      const detail = failures.map((entry) => `${entry.label}: ${entry.message}`).join(' ');
      await showFinalEnrollmentOutcomeAlert(
        `${completed} enrolled. ${failures.length} failed. ${detail}`,
        'warning'
      );
      await refreshPromise;
    }

    function studentLabelFromPickerItem(item) {
      if (!item || typeof item !== 'object') return '';
      const displayName = clean(item.displayName);
      if (displayName) return displayName;
      const name = item.name;
      if (typeof name === 'string' && clean(name)) return clean(name);
      if (name && typeof name === 'object') {
        const full = `${clean(name.first)} ${clean(name.last)}`.trim();
        if (full) return full;
      }
      return clean(item.label || item.id);
    }

    async function openStudentPicker(prepareData, excludeStudentIds) {
      if (!global.GenericPicker || typeof global.GenericPicker.open !== 'function') {
        await deps.uiAlert?.('Student picker is unavailable.', 'Enroll students', { icon: 'warning' });
        return;
      }
      const excludeSet = new Set((Array.isArray(excludeStudentIds) ? excludeStudentIds : []).map((id) => clean(id)));
      const multiselect = prepareData.multiselectStudents === true;
      const base = global.GenericPickerPresets?.student?.({
        title: multiselect ? 'Select students' : 'Select student',
        multiselect,
        onSelect: (item) => {
          if (!item) return;
          let selected = multiselect && Array.isArray(item) ? item : [item];
          if (!multiselect && selected.length > 1) selected = [selected[0]];
          flowState.students = selected.map((row) => ({
            studentId: clean(row.id),
            studentLabel: studentLabelFromPickerItem(row)
          })).filter((row) => row.studentId);
          startProgramRegistrationStep();
        },
        itemFilter: (item) => !excludeSet.has(clean(item?.id))
      }) || {
        title: 'Select students',
        multiselect,
        apiEndpoint: '/school/students/api/data',
        onSelect: () => {}
      };
      global.GenericPicker.open(global.GenericPickerPresets?.normalizeConfig?.(base) || base);
    }

    async function startClaimNumbersFlow() {
      configureStudentClaimNumbersManager();
      const mgr = global.StudentClaimNumbersManager;
      if (!mgr || typeof mgr.open !== 'function') {
        await deps.uiAlert?.('Claim number management is unavailable.', 'Manage Claim Numbers', { icon: 'warning' });
        return;
      }
      if (!global.GenericPicker || typeof global.GenericPicker.open !== 'function') {
        await deps.uiAlert?.('Student picker is unavailable.', 'Manage Claim Numbers', { icon: 'warning' });
        return;
      }
      const base = global.GenericPickerPresets?.student?.({
        title: 'Select student',
        multiselect: false,
        onSelect: (item) => {
          if (!item) return;
          const studentId = clean(item.id);
          if (!studentId) return;
          void mgr.open({
            studentId,
            studentLabel: studentLabelFromPickerItem(item) || studentId
          });
        }
      }) || {
        title: 'Select student',
        multiselect: false,
        apiEndpoint: '/school/students/api/data',
        onSelect: () => {}
      };
      global.GenericPicker.open(global.GenericPickerPresets?.normalizeConfig?.(base) || base);
    }

    function renderPendingManageModal() {
      setEnrollmentSummaryHeader('scheduleEnrollPendingManage', manageState.meta || {});
      renderEnrollmentQueueTable({
        tbodyId: 'scheduleEnrollPendingManageTbody',
        rows: manageState.queue,
        meta: manageState.meta,
        mode: 'manage'
      });
      const removeAllBtn = document.getElementById('btn_scheduleEnrollPendingManageRemoveAll');
      if (removeAllBtn) removeAllBtn.classList.toggle('d-none', !manageState.queue.length);
    }

    function removeManageQueueRow(index) {
      manageState.queue.splice(index, 1);
      if (!manageState.queue.length) {
        if (typeof deps.clearPendingEnrollStudentsForClass === 'function') {
          deps.clearPendingEnrollStudentsForClass(manageState.classId);
        }
        deps.refreshScheduleViewWithHolidays?.();
        deps.syncPartialModalFromTimelineDrafts?.();
        deps.hideBootstrapModal?.(document.getElementById('scheduleEnrollPendingManageModal'));
        return;
      }
      renderPendingManageModal();
    }

    function savePendingManageModal() {
      const classId = clean(manageState.classId);
      if (!classId) return;
      manageState.queue.forEach((row, index) => {
        readQueueRowFromDom(index, manageState.queue, 'scheduleEnrollPendingManageTbody');
      });
      for (let i = 0; i < manageState.queue.length; i += 1) {
        const startValidation = validateQueueRowEnrollmentStart(manageState.queue[i]);
        if (!startValidation.ok) {
          void deps.uiAlert?.(startValidation.message, 'Manage drafted enrollments', { icon: 'warning' });
          return;
        }
        const validation = validateQueueRowCap(manageState.queue[i]);
        if (!validation.ok) {
          void deps.uiAlert?.(validation.message, 'Manage drafted enrollments', { icon: 'warning' });
          return;
        }
      }
      const entries = manageState.queue.map((row) => {
        const settings = {
          ...rowSettingsForPayload(row),
          programId: clean(row.programId) || clean(flowState.intendedProgramId),
          programRegistrationId: clean(row.programRegistrationId)
        };
        const studentLabel = (() => {
          const id = clean(row.studentId);
          const name = clean(row.label || row.studentLabel);
          if (name && id && name !== id) return name;
          return name || id;
        })();
        const built = groupClient.buildGroupEnginePayload(classId, row.studentId, settings);
        const students = (Array.isArray(built?.students) ? built.students : []).map((studentRow, idx) => (
          idx === 0 ? { ...studentRow, studentLabel } : studentRow
        ));
        return {
          ...built,
          students,
          minTargetHours: row.minTargetHours,
          studentLabel,
          selectedSessionIds: Array.isArray(row.selectedSessionIds) ? row.selectedSessionIds.slice() : [],
          selectedSessions: Array.isArray(row.selectedSessions) ? row.selectedSessions.map((sessionRow) => ({ ...sessionRow })) : [],
          startDate: clean(row.startDate || row.firstSessionDate),
          firstSessionDate: clean(row.firstSessionDate || row.startDate)
        };
      });
      if (typeof deps.replacePendingEnrollStudentsForClass === 'function') {
        deps.replacePendingEnrollStudentsForClass(classId, entries);
      }
      deps.refreshScheduleViewWithHolidays?.();
      deps.syncPartialModalFromTimelineDrafts?.();
      deps.hideBootstrapModal?.(document.getElementById('scheduleEnrollPendingManageModal'));
    }

    function openPendingEnrollmentManageModal(classId) {
      const cid = clean(classId);
      if (!cid || typeof deps.getPendingEnrollStudentsForClass !== 'function') return;
      const entries = deps.getPendingEnrollStudentsForClass(cid);
      if (!entries.length) return;
      const meta = typeof deps.getPendingEnrollMetaForClass === 'function'
        ? deps.getPendingEnrollMetaForClass(cid)
        : null;
      manageState.classId = cid;
      manageState.meta = meta || enrollmentMetaFromPrepare({ classId: cid });
      if (!manageState.meta?.minTargetHours && entries[0]?.minTargetHours) {
        manageState.meta = {
          ...manageState.meta,
          minTargetHours: entries[0].minTargetHours
        };
      }
      manageState.queue = entries.map((entry) => pendingEntryToQueueRow(entry));
      renderPendingManageModal();
      deps.showBootstrapModal?.(document.getElementById('scheduleEnrollPendingManageModal'));
    }

    async function continueEnrollAfterPrepare(prepare) {
      flowState.prepare = prepare;
      const isClassOnly = isClassOnlyPrepare(prepare);
      if (!isClassOnly) {
        const minHours = resolveMinTargetHoursFromPrepare(flowState.prepare);
        const minSessions = resolveMinSessionCountFromPrepare(flowState.prepare);
        if (minHours <= 0 && minSessions < 1) {
          await deps.uiAlert?.(
            'Selected sessions are missing valid times or session list, so enrollment caps cannot be calculated.',
            'Enroll students',
            { icon: 'warning' }
          );
          return;
        }
        const sessions = Array.isArray(flowState.prepare?.sessions) ? flowState.prepare.sessions : [];
        const capRes = await postJson('/school/schedules/api/enroll-students/session-capacity-check', {
          classId: flowState.prepare.classId,
          sessionMode: flowState.prepare.sessionMode,
          sessions
        });
        if (capRes?.data?.blocked) {
          showCapacityBlockModal(capRes.data.conflicts);
          return;
        }
      }
      const exRes = await postJson('/school/schedules/api/enroll-students/student-picker-exclusions', {
        classId: flowState.prepare.classId,
        startDate: flowState.prepare.startDate,
        endDate: flowState.prepare.endDate
      });
      await openStudentPicker(flowState.prepare, exRes.excludeStudentIds);
    }

    async function startFromTeacherAvailability(context) {
      const ctx = context && typeof context === 'object' ? context : {};
      flowState.teacherAvailabilityContext = ctx;
      flowState.scheduleEnrollActionStateId = '';
      flowState.programRegActionStateId = '';
      flowState.programRegOutcome = null;
      flowState.programRegOutcomeShown = false;
      resetIntendedProgram();
      const availabilityProgramId = clean(ctx.programId);
      if (availabilityProgramId) {
        setIntendedProgram(availabilityProgramId, ctx.programLabel || ctx.programName);
      }
      const teacherPersonId = clean(ctx.teacherPersonId);
      const startDate = clean(ctx.startDate);
      const endDate = clean(ctx.endDate);
      if (!teacherPersonId || !startDate || !endDate) {
        await deps.uiAlert?.('Run the availability check with a valid program date range first.', 'Enroll students', { icon: 'info' });
        return;
      }
      if (typeof deps.openScheduleClassPickerForEnroll !== 'function') {
        await deps.uiAlert?.('Class picker is unavailable.', 'Enroll students', { icon: 'warning' });
        return;
      }
      const pickerSrc = String(deps.openScheduleClassPickerForEnroll);
      if (pickerSrc.length < 120 && !pickerSrc.includes('instructorPersonId')) {
        await deps.uiAlert?.(
          'Class picker is not initialized on this page. Reload the schedule page and try again.',
          'Enroll students',
          { icon: 'warning' }
        );
        return;
      }
      const teacherLabel = clean(ctx.teacherDisplayName) || teacherPersonId;
      if (typeof deps.prepareScheduleTeacherForAvailabilityEnroll === 'function') {
        try {
          await deps.prepareScheduleTeacherForAvailabilityEnroll({
            personId: teacherPersonId,
            displayName: teacherLabel,
            startDate,
            endDate
          });
        } catch (error) {
          await deps.uiAlert?.(error?.message || 'Unable to load the teacher schedule.', 'Enroll students', { icon: 'warning' });
          return;
        }
      }
      if (typeof global.hideTeacherProgramSlotAvailabilityPreservingResults === 'function') {
        await global.hideTeacherProgramSlotAvailabilityPreservingResults();
      }
      const requiredProgramId = clean(ctx.programId);
      deps.openScheduleClassPickerForEnroll({
        title: 'Select class',
        flowLabel: 'Enroll students',
        subtitle: requiredProgramId
          ? `Rolling classes for ${teacherLabel}. Select one that includes the program from your availability check.`
          : `Rolling classes where ${teacherLabel} is an instructor.`,
        instructorPersonId: teacherPersonId,
        instructorDisplayName: teacherLabel,
        requiredProgramId,
        requireLoadedSchedule: false,
        rollingOnly: true,
        allowCreateClass: true,
        onClassPicked: async (classMeta) => {
          try {
            const prepareRes = await postJson('/school/schedules/api/enroll-students/prepare', {
              classId: classMeta.classId,
              sessionMode: 'class_only',
              startDate,
              endDate
            });
            await continueEnrollAfterPrepare(prepareRes.data);
          } catch (error) {
            await deps.uiAlert?.(error.message || 'Unable to prepare enrollment for this class.', 'Enroll students', { icon: 'warning' });
          }
        }
      });
    }

    function openClassPickerForIntendedProgram() {
      const programId = clean(flowState.intendedProgramId);
      const programLabel = clean(flowState.intendedProgramLabel) || programId;
      deps.openScheduleClassPickerForEnroll({
        subtitle: programId
          ? `Choose a rolling class that includes ${programLabel}.`
          : 'Choose a class, then pick students to enroll.',
        requiredProgramId: programId,
        requiredProgramLabel: programLabel,
        onlyShowProgramCompatible: Boolean(programId),
        rollingOnly: true,
        allowCreateClass: true,
        onClassPicked: async (classMeta) => {
          try {
            const range = typeof deps.getScheduleRange === 'function' ? deps.getScheduleRange() : {};
            const prepareRes = await postJson('/school/schedules/api/enroll-students/prepare', {
              classId: classMeta.classId,
              sessionMode: 'class_only',
              startDate: range.startDate,
              endDate: range.endDate
            });
            await continueEnrollAfterPrepare(prepareRes.data);
          } catch (error) {
            await deps.uiAlert?.(error.message || 'Unable to prepare enrollment for this class.', 'Enroll students', { icon: 'warning' });
          }
        }
      });
    }

    async function startEnrollStudentsFromClass() {
      flowState.teacherAvailabilityContext = null;
      if (typeof deps.openScheduleClassPickerForEnroll !== 'function') {
        await deps.uiAlert?.('Class picker is unavailable.', 'Enroll students', { icon: 'warning' });
        return;
      }
      if (!clean(flowState.intendedProgramId)) {
        const picked = await ensureIntendedProgramForFlow();
        if (!picked) return;
      }
      openClassPickerForIntendedProgram();
    }

    async function continueWithPreparedSessions(sessionMode, sessions) {
      const classId = clean(sessions?.[0]?.classId);
      if (!classId) {
        await deps.uiAlert?.('Select at least one valid class session.', 'Enroll students', { icon: 'info' });
        return;
      }
      try {
        await fetchInstructorRollingClassItems();
      } catch (_) {
        // Class list is optional here; prepare still validates the selected program.
      }
      const classItem = findInstructorClassItem(classId);
      if (classItem && clean(flowState.intendedProgramId) && !classItemAllowsProgram(classItem, flowState.intendedProgramId)) {
        await deps.uiAlert?.(
          'The selected sessions are not in a class for this program. Choose a class that includes it.',
          'Enroll students',
          { icon: 'info' }
        );
        openClassPickerForIntendedProgram();
        return;
      }
      try {
        const prepareRes = await postJson('/school/schedules/api/enroll-students/prepare', {
          classId,
          sessionMode,
          sessions
        });
        await continueEnrollAfterPrepare(prepareRes.data);
      } catch (error) {
        await deps.uiAlert?.(error.message || 'Unable to start Enroll Students.', 'Enroll students', { icon: 'warning' });
      }
    }

    async function startEnrollStudentsFlow() {
      flowState.teacherAvailabilityContext = null;
      flowState.scheduleEnrollActionStateId = '';
      flowState.programRegActionStateId = '';
      flowState.programRegOutcome = null;
      flowState.programRegOutcomeShown = false;
      resetIntendedProgram();
      const ctx = resolveSelectionContext();
      if (ctx.error === 'mixed') {
        await deps.uiAlert?.(
          'Selected sessions include both saved and staged sessions. Save staged sessions first, or clear one selection type before enrolling.',
          'Enroll students',
          { icon: 'info' }
        );
        return;
      }
      const sessions = ctx.error === 'insufficient' ? [] : mapSessionsForApi(ctx.events);
      const picked = await ensureIntendedProgramForFlow({
        sessionClassId: clean(sessions[0]?.classId)
      });
      if (!picked) return;
      if (ctx.error === 'insufficient' || sessions.length < 1) {
        void startEnrollStudentsFromClass();
        return;
      }
      await continueWithPreparedSessions(ctx.sessionMode, sessions);
    }

    async function startFromSession(event) {
      flowState.teacherAvailabilityContext = null;
      flowState.scheduleEnrollActionStateId = '';
      flowState.programRegActionStateId = '';
      flowState.programRegOutcome = null;
      flowState.programRegOutcomeShown = false;
      resetIntendedProgram();
      const classId = clean(event?.classId);
      const sessionId = clean(event?.sessionId || event?.id);
      const date = clean(event?.date);
      if (!classId || !sessionId || !date) {
        await deps.uiAlert?.('This session cannot be used for enrollment.', 'Enroll Student', { icon: 'warning' });
        return;
      }
      const picked = await ensureIntendedProgramForFlow({ sessionClassId: classId });
      if (!picked) return;
      const sessionMode = event?._isDraft === true || clean(event?.source) === 'draft' ? 'staged' : 'saved';
      const sessions = mapSessionsForApi([{
        ...event,
        classId,
        sessionId,
        date,
        start: event?.start || event?.startTime,
        end: event?.end || event?.endTime
      }]);
      await continueWithPreparedSessions(sessionMode, sessions);
    }

    document.getElementById('btn_scheduleEnrollAll')?.addEventListener('click', () => {
      void runEnrollmentForAll();
    });

    document.getElementById('btn_scheduleEnrollQueueTpsaStage')?.addEventListener('click', () => {
      openTpsaStagedSessionsFromQueue();
    });

    document.getElementById('btn_scheduleEnrollQueueTpsaCancel')?.addEventListener('click', () => {
      void confirmDiscardTpsaEnrollQueue();
    });
    document.getElementById('btn_scheduleEnrollQueueTpsaSaveDraft')?.addEventListener('click', () => {
      void tpsaSaveEnrollmentsAsDraft();
    });
    document.getElementById('btn_scheduleEnrollQueueTpsaSave')?.addEventListener('click', () => {
      void tpsaSaveEnrollmentsImmediate();
    });
    document.getElementById('btn_scheduleEnrollQueueTpsaCreateSessions')?.addEventListener('click', () => {
      void tpsaCreateSessionsForEnrollments();
    });

    document.getElementById('btn_scheduleEnrollStartNoteSave')?.addEventListener('click', () => {
      saveStartNoteFromModal();
    });

    document.getElementById('btn_scheduleEnrollProgramRegNext')?.addEventListener('click', () => {
      if (!allProgramRowsRegistered(flowState.students)) return;
      buildQueueFromStudents();
      deps.hideBootstrapModal?.(document.getElementById('scheduleEnrollProgramRegModal'));
      renderQueueModal();
    });

    document.getElementById('btn_scheduleEnrollPendingManageSave')?.addEventListener('click', () => {
      savePendingManageModal();
    });

    document.getElementById('btn_scheduleEnrollPendingManageRemoveAll')?.addEventListener('click', async () => {
      if (!manageState.queue.length) return;
      let ok = false;
      if (typeof deps.uiConfirm === 'function') {
        ok = await deps.uiConfirm(
          'Remove all drafted enrollments for this class?',
          'Remove all',
          { icon: 'warning', cancelText: 'Cancel', confirmText: 'Remove all', confirmClass: 'btn-danger btn-md' }
        );
      } else {
        ok = window.confirm('Remove all drafted enrollments for this class?');
      }
      if (!ok) return;
      if (typeof deps.clearPendingEnrollStudentsForClass === 'function') {
        deps.clearPendingEnrollStudentsForClass(manageState.classId);
      }
      manageState.queue = [];
      deps.refreshScheduleViewWithHolidays?.();
      deps.syncPartialModalFromTimelineDrafts?.();
      deps.hideBootstrapModal?.(document.getElementById('scheduleEnrollPendingManageModal'));
    });

    ensureQueueTableDelegation();
    configureStudentClaimNumbersManager();
    deps.bindEnrollStudentsRail?.(startEnrollStudentsFlow);
    deps.bindClaimNumbersRail?.(startClaimNumbersFlow);

    global.MasterScheduleEnrollStudents = {
      openPendingEnrollmentManageModal,
      startFromTeacherAvailability,
      startFromSession,
      buildStagedSessionsFromTpsaDates
    };
  }

  global.installMasterScheduleEnrollStudents = installMasterScheduleEnrollStudents;
})(typeof window !== 'undefined' ? window : global);
