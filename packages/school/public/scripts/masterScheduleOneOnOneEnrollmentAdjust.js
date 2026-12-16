(function (global) {
  'use strict';

  function installMasterScheduleOneOnOneEnrollmentAdjust(deps) {
    if (!deps || typeof deps !== 'object') return;

    const state = {
      scope: null,
      scopeRequestId: 0,
      mode: 'scope',
      shiftPreview: null,
      shiftRequestId: 0,
      shiftPreviewBusy: false,
      shiftApplyBusy: false,
      transferPreview: null,
      transferPreviewStale: true,
      teacherPersonId: '',
      teacherLabel: '',
      targetClassId: '',
      targetClassTitle: ''
    };

    function clean(value) {
      return String(value || '').trim();
    }

    function escapeHtml(value) {
      return typeof deps.escapeHtml === 'function'
        ? deps.escapeHtml(value)
        : String(value ?? '');
    }

    async function postJson(url, body) {
      const res = await fetch(url, {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'X-AJAX-Request': 'true'
        },
        body: JSON.stringify(body || {})
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.status !== 'success') {
        throw Object.assign(new Error(data.message || `Request failed (${res.status}).`), { preview: data.data });
      }
      return data;
    }

    function formatDate(value) {
      const raw = clean(value);
      const match = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
      if (!match) return raw;
      const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
      return date.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
    }

    function qs(id) {
      return document.getElementById(id);
    }

    function setAlert(elId, items, kind) {
      const el = qs(elId);
      if (!el) return;
      const list = Array.isArray(items) ? items : [];
      if (!list.length) {
        el.classList.add('d-none');
        el.innerHTML = '';
        return;
      }
      el.classList.remove('d-none', 'alert-danger', 'alert-warning', 'alert-success', 'alert-info');
      el.classList.add(kind === 'success' ? 'alert-success' : (kind === 'warning' ? 'alert-warning' : 'alert-danger'));
      el.innerHTML = list.map((row) => {
        const msg = escapeHtml(typeof row === 'string' ? row : (row.message || ''));
        return `<div>${msg}</div>`;
      }).join('');
    }

    function syncFooter() {
      const shiftPreviewBtn = qs('btn_scheduleOneOnOneAdjustShiftPreview');
      const shiftApplyBtn = qs('btn_scheduleOneOnOneAdjustShiftApply');
      const transferPreviewBtn = qs('btn_scheduleOneOnOneAdjustTransferPreview');
      const transferApplyBtn = qs('btn_scheduleOneOnOneAdjustTransferApply');
      const isShift = state.mode === 'shift';
      const isTransfer = state.mode === 'transfer';
      shiftPreviewBtn?.classList.toggle('d-none', !isShift);
      shiftApplyBtn?.classList.toggle('d-none', !isShift);
      transferPreviewBtn?.classList.toggle('d-none', !isTransfer);
      transferApplyBtn?.classList.toggle('d-none', !isTransfer);
      const applying = state.shiftApplyBusy;
      if (shiftPreviewBtn) {
        shiftPreviewBtn.disabled = state.shiftPreviewBusy || applying;
        shiftPreviewBtn.textContent = state.shiftPreviewBusy ? 'Checking sessions…' : state.shiftPreview?.blockers?.length
          ? 'Recheck and preview' : 'Preview changes';
      }
      if (shiftApplyBtn) {
        shiftApplyBtn.disabled = !state.shiftPreview?.canContinue || !state.shiftPreview?.previewHash || applying;
        shiftApplyBtn.textContent = applying ? 'Applying…' : 'Approve and apply';
      }
      const shiftFields = qs('scheduleOneOnOneAdjustShiftFields');
      if (shiftFields) shiftFields.inert = applying;
      const back = qs('btn_scheduleOneOnOneAdjustBackFromShift');
      if (back) back.disabled = applying;
      if (transferApplyBtn) {
        const ready = state.transferPreview?.canContinue && !state.transferPreviewStale
          && state.transferPreview?.previewHash;
        transferApplyBtn.disabled = !ready;
      }
    }

    function showMode(mode) {
      state.mode = mode;
      qs('scheduleOneOnOneAdjustScopePanel')?.classList.toggle('d-none', mode !== 'scope');
      qs('scheduleOneOnOneAdjustShiftPanel')?.classList.toggle('d-none', mode !== 'shift');
      qs('scheduleOneOnOneAdjustTransferPanel')?.classList.toggle('d-none', mode !== 'transfer');
      syncFooter();
    }

    function renderScope(scope) {
      const rows = Array.isArray(scope.sessionsInScope) ? scope.sessionsInScope : [];
      const capParts = [];
      if (scope.targetHours) capParts.push(`${scope.targetHours} hr`);
      if (scope.targetSessionCount) capParts.push(`${scope.targetSessionCount} sessions`);
      const capLabel = capParts.length ? capParts.join(' · ') : (scope.enrollmentEndDate ? 'Date window' : 'Open-ended');
      const endLabel = scope.enrollmentEndDate ? formatDate(scope.enrollmentEndDate) : 'Open';
      const first = formatDate(scope.firstSessionInScope?.date);
      const last = formatDate(scope.lastSessionInScope?.date);
      const plannedRange = [first, last !== first ? last : ''].filter(Boolean).join(' → ');
      const plannedSessions = [String(rows.length), plannedRange].filter(Boolean).join(' · ');
      const summary = qs('scheduleOneOnOneAdjustScopeSummary');
      if (summary) {
        const fields = [
          ['Enrollment', `${formatDate(scope.enrollmentStartDate)} → ${endLabel}`],
          ['Cap', capLabel],
          ['Sessions in plan', plannedSessions]
        ];
        summary.innerHTML = `
          <div class="pb-2 mb-2 border-bottom">
            <h6 class="mb-1 fs-5">${escapeHtml(scope.studentLabel)}</h6>
            <div class="text-muted">${escapeHtml([scope.classTitle, scope.teacherName].filter(Boolean).join(' · '))}</div>
          </div>
          <dl class="row row-cols-1 row-cols-md-3 g-2 mb-0">
            ${fields.map(([label, value]) => `<div class="col"><dt class="fw-normal text-muted">${label}</dt><dd class="fw-semibold mb-0">${escapeHtml(value)}</dd></div>`).join('')}
          </dl>`;
      }
      const viewSessionsBtn = qs('btn_scheduleOneOnOneAdjustViewSessions');
      if (viewSessionsBtn) viewSessionsBtn.disabled = rows.length === 0;
      const note = qs('scheduleOneOnOneAdjustScopeNote');
      if (note) {
        let text = capParts.length
          ? 'The plan includes eligible sessions up to the enrollment cap.'
          : 'The plan includes eligible sessions within the enrollment dates.';
        if (scope.clickedSessionInScope === false) {
          text += ' The session you opened is outside the computed plan; confirm enrollment in Rolling Enrollment if needed.';
        }
        if (scope.mayNeedMoreSessions) {
          text += ' More sessions may need to be staged on the class to satisfy the cap.';
        }
        note.textContent = text;
      }
    }

    function showEnrollmentSessions() {
      const scope = state.scope;
      const rows = scope?.sessionsInScope;
      if (!Array.isArray(rows) || !rows.length) return;
      const modalEl = qs('scheduleOneOnOneEnrollmentAdjustModal');
      if (!modalEl?.classList.contains('show')) return;
      const calendarModal = global.SessionEnrollmentCalendarModal;
      if (typeof calendarModal?.open !== 'function' || !qs('sessionEnrollmentCalendarModal')) {
        void deps.uiAlert?.('The session calendar is unavailable.', 'Adjust Enrollment', { icon: 'warning' });
        return;
      }
      const openPreview = () => calendarModal.open({
        mode: 'scheduleReview',
        reviewKind: 'enrollment',
        classId: scope.classId,
        classLabel: scope.classTitle,
        studentLabel: scope.studentLabel,
        startDate: scope.enrollmentStartDate,
        endDate: scope.enrollmentEndDate,
        existingEvents: rows.map((row) => ({
          ...row,
          classId: scope.classId,
          title: scope.classTitle,
          teacherName: scope.teacherName,
          soloStudentName: scope.studentLabel,
          isOneOnOneClass: true,
          role: 'teacher'
        })),
        onClose: () => {
          if (state.scope !== scope) return;
          modalEl.addEventListener('shown.bs.modal', () => qs('btn_scheduleOneOnOneAdjustViewSessions')?.focus(), { once: true });
          deps.showBootstrapModal?.(modalEl);
        }
      });
      modalEl.addEventListener('hidden.bs.modal', openPreview, { once: true });
      deps.hideBootstrapModal?.(modalEl);
      if (modalEl.classList.contains('show')) modalEl.removeEventListener('hidden.bs.modal', openPreview);
    }

    function resetShiftPreview() {
      state.shiftRequestId += 1;
      state.shiftPreview = null;
      state.shiftPreviewBusy = false;
      setAlert('scheduleOneOnOneAdjustShiftBlockers', [], 'danger');
      const summary = qs('scheduleOneOnOneAdjustShiftPreviewSummary');
      if (summary) {
        summary.classList.add('d-none');
        summary.textContent = '';
      }
      const viewBtn = qs('btn_scheduleOneOnOneAdjustViewShiftPreview');
      if (viewBtn) {
        viewBtn.classList.add('d-none');
        viewBtn.disabled = true;
      }
      qs('scheduleOneOnOneAdjustShiftPreviewTableWrap')?.classList.add('d-none');
      syncFooter();
    }

    function sessionEventFromScopeRow(scope, row) {
      return {
        ...row,
        classId: scope.classId,
        title: scope.classTitle,
        teacherName: scope.teacherName,
        soloStudentName: scope.studentLabel,
        isOneOnOneClass: true,
        role: 'teacher'
      };
    }

    function shiftPreviewCalendarPayload(scope, preview) {
      const actions = Array.isArray(preview?.actions) ? preview.actions : [];
      const existingEvents = [];
      const sessionsToCreate = [];
      for (const { action, before, after } of actions) {
        if (action === 'delete') continue;
        if (action === 'keep') {
          const row = after || before;
          if (row) existingEvents.push(sessionEventFromScopeRow(scope, row));
        } else if ((action === 'add' || action === 'reschedule') && after) {
          const start = clean(after.startTime);
          const end = clean(after.endTime);
          const durationMinutes = Number(scope.scheduleDefaults?.durationMinutes) || 0;
          const durationHours = durationMinutes > 0 ? durationMinutes / 60 : 0;
          sessionsToCreate.push({
            sessionId: after.sessionId,
            date: after.date,
            startTime: start,
            endTime: end,
            durationHours,
            classId: scope.classId,
            classLabel: scope.classTitle,
            teacherName: scope.teacherName,
            soloStudentName: scope.studentLabel,
            isOneOnOneClass: true
          });
        }
      }
      return {
        mode: 'scheduleReview',
        reviewKind: 'enrollment',
        enrollmentShiftPreview: true,
        classId: scope.classId,
        classLabel: scope.classTitle,
        studentLabel: scope.studentLabel,
        startDate: preview?.newStartDate || scope.enrollmentStartDate,
        endDate: preview?.proposedEndDate || scope.enrollmentEndDate,
        existingEvents,
        sessionsToCreate
      };
    }

    function showShiftPreviewSessions() {
      const scope = state.scope;
      const preview = state.shiftPreview;
      const actions = Array.isArray(preview?.actions) ? preview.actions : [];
      if (!scope || !actions.length) return;
      const adjustModal = qs('scheduleOneOnOneEnrollmentAdjustModal');
      if (!adjustModal?.classList.contains('show')) return;
      const calendarModal = global.SessionEnrollmentCalendarModal;
      if (typeof calendarModal?.open !== 'function' || !qs('sessionEnrollmentCalendarModal')) {
        void deps.uiAlert?.('The session calendar is unavailable.', 'Adjust Enrollment', { icon: 'warning' });
        return;
      }
      const payload = shiftPreviewCalendarPayload(scope, preview);
      const openPreview = () => calendarModal.open({
        ...payload,
        onClose: () => {
          if (state.scope !== scope || state.shiftPreview !== preview) return;
          adjustModal.addEventListener('shown.bs.modal', () => {
            qs('btn_scheduleOneOnOneAdjustViewShiftPreview')?.focus();
          }, { once: true });
          deps.showBootstrapModal?.(adjustModal);
        }
      });
      adjustModal.addEventListener('hidden.bs.modal', openPreview, { once: true });
      deps.hideBootstrapModal?.(adjustModal);
      if (adjustModal.classList.contains('show')) adjustModal.removeEventListener('hidden.bs.modal', openPreview);
    }

    function syncCapFields() {
      const capType = qs('scheduleOneOnOneAdjustCapType');
      if (!capType) return;
      const type = capType.value;
      qs('scheduleOneOnOneAdjustDateCapField')?.classList.toggle('d-none', type !== 'date');
      qs('scheduleOneOnOneAdjustCountCapField')?.classList.toggle('d-none', type === 'date');
      const label = qs('scheduleOneOnOneAdjustCapAmountLabel');
      const amount = qs('scheduleOneOnOneAdjustCapAmount');
      if (label) label.textContent = type === 'hours' ? 'Number of hours' : 'Number of sessions';
      if (amount) amount.min = amount.step = type === 'hours' ? '0.25' : '1';
    }

    function populateShiftSettings(scope) {
      const defaults = scope.scheduleDefaults || {};
      const values = {
        scheduleOneOnOneAdjustNewStartDate: scope.enrollmentStartDate,
        scheduleOneOnOneAdjustStartTime: defaults.startTime,
        scheduleOneOnOneAdjustDuration: defaults.durationMinutes,
        scheduleOneOnOneAdjustCapType: scope.targetHours ? 'hours' : scope.targetSessionCount ? 'sessions' : 'date',
        scheduleOneOnOneAdjustCapAmount: scope.targetHours || scope.targetSessionCount,
        scheduleOneOnOneAdjustEndDate: scope.enrollmentEndDate
      };
      for (const [id, value] of Object.entries(values)) {
        const input = qs(id);
        if (input) input.value = clean(value);
      }
      for (const id of ['scheduleOneOnOneAdjustNewStartDate', 'scheduleOneOnOneAdjustEndDate']) {
        const input = qs(id);
        if (input) {
          input.min = clean(scope.cycleStartDate);
          input.max = clean(scope.cycleEndDate);
        }
      }
      for (let day = 0; day < 7; day += 1) {
        const input = qs(`scheduleOneOnOneAdjustWeekday${day}`);
        if (input) input.checked = defaults.weekdays?.includes(day) === true;
      }
      const holidays = qs('scheduleOneOnOneAdjustSkipHolidays');
      if (holidays) holidays.checked = true;
      syncCapFields();
    }

    function readShiftSettings(scope) {
      const read = (name) => clean(qs(`scheduleOneOnOneAdjust${name}`)?.value);
      const type = read('CapType');
      return {
        classId: scope.classId,
        periodId: scope.periodId,
        anchorSessionId: scope.sessionId,
        newStartDate: read('NewStartDate'),
        startTime: read('StartTime'),
        durationMinutes: Number(read('Duration')),
        weekdays: [0, 1, 2, 3, 4, 5, 6].filter((day) => qs(`scheduleOneOnOneAdjustWeekday${day}`)?.checked),
        cap: { type, value: read(type === 'date' ? 'EndDate' : 'CapAmount') },
        skipHolidays: qs('scheduleOneOnOneAdjustSkipHolidays')?.checked !== false
      };
    }

    function resetTransferState() {
      state.transferPreview = null;
      state.transferPreviewStale = true;
      state.teacherPersonId = '';
      state.teacherLabel = '';
      state.targetClassId = '';
      state.targetClassTitle = '';
      const teacherLabel = qs('scheduleOneOnOneAdjustTeacherLabel');
      const classLabel = qs('scheduleOneOnOneAdjustTargetClassLabel');
      if (teacherLabel) teacherLabel.textContent = 'No teacher selected';
      if (classLabel) classLabel.textContent = 'No class selected';
      qs('btn_scheduleOneOnOneAdjustPickTargetClass')?.setAttribute('disabled', 'disabled');
      setAlert('scheduleOneOnOneAdjustTransferBlockers', [], 'danger');
      setAlert('scheduleOneOnOneAdjustTransferWarnings', [], 'warning');
      qs('scheduleOneOnOneAdjustTransferReady')?.classList.add('d-none');
      syncFooter();
    }

    async function loadScopeForEvent(event) {
      const classId = clean(event?.classId);
      const sessionId = clean(event?.sessionId || event?.id);
      if (!classId || !sessionId) throw new Error('Session is missing class or session id.');
      const data = await postJson('/school/schedules/api/one-on-one-enrollment/scope', { classId, sessionId });
      if (!data.data) throw new Error('No enrollment details were returned.');
      return data.data;
    }

    async function openForScheduleEvent(event) {
      const modalEl = qs('scheduleOneOnOneEnrollmentAdjustModal');
      if (!modalEl) return;
      const requestId = ++state.scopeRequestId;
      state.scope = null;
      resetShiftPreview();
      resetTransferState();
      showMode('scope');
      qs('scheduleOneOnOneAdjustLoading')?.classList.remove('d-none');
      qs('scheduleOneOnOneAdjustScopePanel')?.classList.add('d-none');
      deps.showBootstrapModal?.(modalEl);
      try {
        const scope = await loadScopeForEvent(event);
        if (requestId !== state.scopeRequestId) return;
        state.scope = scope;
        renderScope(scope);
        populateShiftSettings(scope);
        const transferStart = qs('scheduleOneOnOneAdjustTransferStartDate');
        if (transferStart) transferStart.value = clean(scope.enrollmentStartDate);
      } catch (error) {
        if (requestId !== state.scopeRequestId) return;
        deps.hideBootstrapModal?.(modalEl);
        await deps.uiAlert?.(error.message || 'Unable to open enrollment adjustment.', 'One-on-one enrollment', { icon: 'warning' });
        return;
      } finally {
        if (requestId === state.scopeRequestId) {
          qs('scheduleOneOnOneAdjustLoading')?.classList.add('d-none');
          qs('scheduleOneOnOneAdjustScopePanel')?.classList.remove('d-none');
        }
      }
    }

    function formatSessionSlot(row) {
      return row ? [formatDate(row.date), [row.startTime, row.endTime].filter(Boolean).join(' – ')]
        .filter(Boolean).join(' · ') : '—';
    }

    function renderShiftPreview(preview, message = '') {
      const blockers = preview?.blockers || [];
      const alert = qs('scheduleOneOnOneAdjustShiftBlockers');
      if (alert) {
        alert.classList.toggle('d-none', !blockers.length && !message);
        const rows = blockers.map((row) => {
          const label = row.sessionId
            ? [formatSessionSlot(row), row.status].filter(Boolean).join(' · ')
            : formatDate(row.date);
          const sessionLink = row.sessionId
            ? `<a class="btn btn-outline-danger btn-sm ms-2" target="_blank" rel="noopener" href="/school/classes/${encodeURIComponent(state.scope.classId)}/sessions/${encodeURIComponent(row.sessionId)}">Open session</a>`
            : '';
          const timesheetLink = row.code === 'TIMESHEET_APPROVED_LOCK'
            ? '<a class="btn btn-outline-danger btn-sm ms-2" target="_blank" rel="noopener" href="/school/timesheets/manage">Manage timesheets</a>'
            : '';
          return `<li class="mb-1">${label ? `<strong>${escapeHtml(label)}</strong> · ` : ''}${escapeHtml(row.message)}${sessionLink}${timesheetLink}</li>`;
        });
        alert.innerHTML = [
          message ? `<div>${escapeHtml(message)}</div>` : '',
          rows.length ? `<div class="fw-semibold mb-1">Resolve these issues before applying</div><ul class="mb-0">${rows.join('')}</ul>` : ''
        ].join('');
      }
      const items = preview?.actions || [];
      const summary = qs('scheduleOneOnOneAdjustShiftPreviewSummary');
      if (summary) {
        summary.classList.toggle('d-none', !items.length);
        summary.textContent = items.length
          ? `${formatDate(preview.newStartDate)} → ${formatDate(preview.proposedEndDate)} · ${preview.plannedCount} countable sessions · ${preview.plannedHours} hours`
          : '';
      }
      const viewBtn = qs('btn_scheduleOneOnOneAdjustViewShiftPreview');
      const visibleSessions = items.filter(({ action }) => action !== 'delete');
      if (viewBtn) {
        viewBtn.classList.toggle('d-none', !visibleSessions.length);
        viewBtn.disabled = !visibleSessions.length;
      }
      const tbody = qs('scheduleOneOnOneAdjustShiftPreviewTbody');
      const wrap = qs('scheduleOneOnOneAdjustShiftPreviewTableWrap');
      wrap?.classList.toggle('d-none', !items.length);
      if (tbody) {
        const labels = {
          keep: ['Keep', 'text-bg-secondary'], reschedule: ['Reschedule', 'text-bg-primary'],
          add: ['Add', 'text-bg-success'], delete: ['Delete', 'text-bg-danger']
        };
        tbody.innerHTML = items.map(({ action, before, after }) => {
          const [label, color] = labels[action] || ['', 'text-bg-secondary'];
          return `<tr><td><span class="badge ${color}">${label}</span></td>
            <td>${escapeHtml(clean((before || after)?.status).replace(/[_-]/g, ' '))}</td>
            <td>${escapeHtml(formatSessionSlot(before))}</td><td>${escapeHtml(formatSessionSlot(after))}</td></tr>`;
        }).join('');
      }
    }

    async function runShiftPreview() {
      const scope = state.scope;
      if (!scope || state.shiftPreviewBusy || state.shiftApplyBusy) return;
      resetShiftPreview();
      const requestId = state.shiftRequestId;
      state.shiftPreviewBusy = true;
      syncFooter();
      try {
        const res = await postJson('/school/schedules/api/one-on-one-enrollment/shift-start/preview', readShiftSettings(scope));
        if (requestId !== state.shiftRequestId) return;
        state.shiftPreview = res.data || null;
        renderShiftPreview(state.shiftPreview);
        const visible = (state.shiftPreview?.actions || []).filter(({ action }) => action !== 'delete');
        if (visible.length) showShiftPreviewSessions();
      } catch (error) {
        if (requestId === state.shiftRequestId) renderShiftPreview(null, error.message);
      } finally {
        if (requestId === state.shiftRequestId) {
          state.shiftPreviewBusy = false;
          syncFooter();
        }
      }
    }

    async function applyShift() {
      const scope = state.scope;
      const preview = state.shiftPreview;
      if (!scope || !preview?.canContinue || !preview.previewHash || state.shiftApplyBusy) return;
      state.shiftApplyBusy = true;
      syncFooter();
      try {
        const result = await postJson('/school/schedules/api/one-on-one-enrollment/shift-start/apply', {
          ...readShiftSettings(scope), previewHash: preview.previewHash, confirmed: true
        });
        if (state.scope === scope) {
          state.scope = result.data.scope;
          resetShiftPreview();
          renderScope(state.scope);
          populateShiftSettings(state.scope);
          showMode('scope');
          qs('btn_scheduleOneOnOneAdjustChooseShift')?.focus();
        }
        try {
          if (typeof deps.reloadLoadedSchedulePersons === 'function') await deps.reloadLoadedSchedulePersons({ silent: true });
          else await deps.refreshScheduleViewWithHolidays?.();
        } catch (error) {
          console.warn('Schedule refresh failed after saving the enrollment', error);
        }
        const warnings = result.data.warnings || [];
        if (warnings.length) await deps.uiAlert?.(warnings.join(' '), 'One-on-one enrollment', { icon: 'warning' });
      } catch (error) {
        if (state.scope === scope) {
          resetShiftPreview();
          if (error.preview?.canContinue === false) state.shiftPreview = error.preview;
          renderShiftPreview(error.preview, error.message || 'Unable to apply.');
        }
      } finally {
        state.shiftApplyBusy = false;
        syncFooter();
      }
    }

    function openTeacherPicker() {
      if (!global.GenericPicker || !global.GenericPickerPresets?.teacher) {
        void deps.uiAlert?.('Teacher picker is unavailable.', 'Transfer', { icon: 'warning' });
        return;
      }
      global.GenericPicker.open(global.GenericPickerPresets.teacher({
        title: 'Select teacher',
        onSelect: (item) => {
          state.teacherPersonId = clean(item?.id || item?.personId);
          state.teacherLabel = clean(item?.label || item?.name || item?.displayName || state.teacherPersonId);
          const labelEl = qs('scheduleOneOnOneAdjustTeacherLabel');
          if (labelEl) labelEl.textContent = state.teacherLabel || 'Teacher selected';
          state.targetClassId = '';
          state.targetClassTitle = '';
          const classLabel = qs('scheduleOneOnOneAdjustTargetClassLabel');
          if (classLabel) classLabel.textContent = 'No class selected';
          state.transferPreviewStale = true;
          qs('btn_scheduleOneOnOneAdjustPickTargetClass')?.removeAttribute('disabled');
          syncFooter();
        }
      }));
    }

    async function fetchTeacherOneOnOneClasses() {
      const personId = state.teacherPersonId;
      if (!personId) return [];
      const res = await fetch(`/school/schedules/api/instructor-classes?personId=${encodeURIComponent(personId)}`, {
        headers: { Accept: 'application/json', 'X-AJAX-Request': 'true' }
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.status !== 'success') {
        throw new Error(data.message || 'Unable to load classes.');
      }
      const sourceClassId = clean(state.scope?.classId);
      return (Array.isArray(data.items) ? data.items : []).filter((row) => {
        const id = clean(row?.id);
        if (!id || id === sourceClassId) return false;
        const mode = clean(row?.registrationMode).toLowerCase();
        const cap = Number(row?.maxCapacity);
        return mode === 'rolling' && cap === 1;
      });
    }

    async function promptCreateClassFromTemplate() {
      const modalApi = global.ClassCreateFromTemplateModal;
      if (!modalApi || typeof modalApi.open !== 'function') {
        await deps.uiAlert?.('Create class from template is not available.', 'Transfer', { icon: 'warning' });
        return null;
      }
      return new Promise((resolve) => {
        void modalApi.open({
          teacherPersonId: state.teacherPersonId,
          redirectOnSuccess: false,
          onSuccess: async (result) => {
            const classId = clean(result?.classId || result?.id);
            resolve(classId || null);
          }
        });
      });
    }

    async function openTargetClassPicker() {
      if (!state.teacherPersonId) {
        await deps.uiAlert?.('Choose a teacher first.', 'Transfer', { icon: 'info' });
        return;
      }
      let items = [];
      try {
        items = await fetchTeacherOneOnOneClasses();
      } catch (error) {
        await deps.uiAlert?.(error.message, 'Transfer', { icon: 'warning' });
        return;
      }
      const pickClass = (item) => {
        state.targetClassId = clean(item?.id);
        state.targetClassTitle = clean(item?.title || item?.label || state.targetClassId);
        const labelEl = qs('scheduleOneOnOneAdjustTargetClassLabel');
        if (labelEl) labelEl.textContent = state.targetClassTitle || 'Class selected';
        state.transferPreviewStale = true;
        syncFooter();
      };
      if (!items.length) {
        const proceed = typeof deps.uiConfirm === 'function'
          ? await deps.uiConfirm(
            'No rolling one-on-one classes were found for this teacher. Create a class from template?',
            'Create class',
            { icon: 'info', confirmText: 'Create class', cancelText: 'Cancel' }
          )
          : global.confirm('Create class from template?');
        if (!proceed) return;
        const createdId = await promptCreateClassFromTemplate();
        if (createdId) pickClass({ id: createdId, title: createdId });
        return;
      }
      if (!global.GenericPicker || !global.GenericPickerPresets?.class) {
        await deps.uiAlert?.('Class picker is unavailable.', 'Transfer', { icon: 'warning' });
        return;
      }
      const allowedIds = new Set(items.map((row) => clean(row?.id)).filter(Boolean));
      global.GenericPicker.open(global.GenericPickerPresets.class({
        title: 'Select target class',
        icon: 'bi-book',
        placeholder: 'Search rolling one-on-one classes…',
        itemFilter: (item) => allowedIds.has(clean(item?.id)),
        onSelect: (item) => pickClass(item)
      }));
    }

    function transferPreviewBody() {
      const scope = state.scope;
      const sessions = (scope?.sessionIdsInScope || []).map((sessionId) => ({ sessionId }));
      return {
        classId: scope?.classId,
        targetClassId: state.targetClassId,
        targetEnrollmentStartDate: clean(qs('scheduleOneOnOneAdjustTransferStartDate')?.value),
        sessions
      };
    }

    async function runTransferPreview() {
      const scope = state.scope;
      if (!scope || !state.targetClassId) {
        await deps.uiAlert?.('Select a target class.', 'Transfer', { icon: 'info' });
        return;
      }
      state.transferPreviewStale = true;
      setAlert('scheduleOneOnOneAdjustTransferBlockers', [], 'danger');
      setAlert('scheduleOneOnOneAdjustTransferWarnings', [], 'warning');
      qs('scheduleOneOnOneAdjustTransferReady')?.classList.add('d-none');
      try {
        const res = await postJson('/school/schedules/api/move-sessions/preview', transferPreviewBody());
        state.transferPreview = res.data || null;
        state.transferPreviewStale = false;
        setAlert('scheduleOneOnOneAdjustTransferBlockers', state.transferPreview?.blockers || [], 'danger');
        const notices = state.transferPreview?.notices || [];
        setAlert('scheduleOneOnOneAdjustTransferWarnings', notices, 'warning');
        if (state.transferPreview?.canContinue) {
          qs('scheduleOneOnOneAdjustTransferReady')?.classList.remove('d-none');
        }
      } catch (error) {
        setAlert('scheduleOneOnOneAdjustTransferBlockers', [error.message], 'danger');
      }
      syncFooter();
    }

    async function applyTransfer() {
      const preview = state.transferPreview;
      if (!preview?.previewHash || state.transferPreviewStale) return;
      const applyBtn = qs('btn_scheduleOneOnOneAdjustTransferApply');
      if (applyBtn) applyBtn.disabled = true;
      try {
        const applyRes = await postJson('/school/schedules/api/move-sessions/apply', {
          ...transferPreviewBody(),
          previewHash: preview.previewHash
        });
        deps.hideBootstrapModal?.(qs('scheduleOneOnOneEnrollmentAdjustModal'));
        const applyData = applyRes?.data || {};
        if (typeof deps.applyScheduleSessionChangesInView === 'function') {
          await deps.applyScheduleSessionChangesInView({
            removed: applyData.removedSessions || [],
            upsertRefs: applyData.upsertedSessions || [],
            showProgress: true
          }).catch(() => deps.refreshScheduleViewWithHolidays?.());
        } else {
          deps.refreshScheduleViewWithHolidays?.();
        }
        await deps.uiAlert?.('Enrollment and sessions were transferred.', 'Transfer', { icon: 'success' });
      } catch (error) {
        await deps.uiAlert?.(error.message || 'Unable to apply transfer.', 'Transfer', { icon: 'warning' });
      } finally {
        syncFooter();
      }
    }

    qs('btn_scheduleOneOnOneAdjustViewSessions')?.addEventListener('click', showEnrollmentSessions);
    qs('btn_scheduleOneOnOneAdjustViewShiftPreview')?.addEventListener('click', showShiftPreviewSessions);
    qs('btn_scheduleOneOnOneAdjustChooseShift')?.addEventListener('click', () => {
      resetShiftPreview();
      showMode('shift');
      qs('scheduleOneOnOneAdjustNewStartDate')?.focus();
    });
    qs('btn_scheduleOneOnOneAdjustChooseTransfer')?.addEventListener('click', () => {
      resetTransferState();
      const transferStart = qs('scheduleOneOnOneAdjustTransferStartDate');
      if (transferStart && state.scope) transferStart.value = clean(state.scope.enrollmentStartDate);
      showMode('transfer');
    });
    qs('btn_scheduleOneOnOneAdjustBackFromShift')?.addEventListener('click', () => {
      resetShiftPreview();
      showMode('scope');
      qs('btn_scheduleOneOnOneAdjustChooseShift')?.focus();
    });
    qs('btn_scheduleOneOnOneAdjustBackFromTransfer')?.addEventListener('click', () => showMode('scope'));
    qs('btn_scheduleOneOnOneAdjustShiftPreview')?.addEventListener('click', () => { void runShiftPreview(); });
    qs('btn_scheduleOneOnOneAdjustShiftApply')?.addEventListener('click', () => { void applyShift(); });
    qs('btn_scheduleOneOnOneAdjustPickTeacher')?.addEventListener('click', () => openTeacherPicker());
    qs('btn_scheduleOneOnOneAdjustPickTargetClass')?.addEventListener('click', () => { void openTargetClassPicker(); });
    qs('btn_scheduleOneOnOneAdjustTransferPreview')?.addEventListener('click', () => { void runTransferPreview(); });
    qs('btn_scheduleOneOnOneAdjustTransferApply')?.addEventListener('click', () => { void applyTransfer(); });
    qs('scheduleOneOnOneAdjustShiftFields')?.addEventListener('input', resetShiftPreview);
    qs('scheduleOneOnOneAdjustCapType')?.addEventListener('change', syncCapFields);
    qs('scheduleOneOnOneAdjustTransferStartDate')?.addEventListener('change', () => {
      state.transferPreviewStale = true;
      syncFooter();
    });

    global.openOneOnOneEnrollmentAdjustForSession = (event) => {
      void openForScheduleEvent(event);
    };
  }

  global.installMasterScheduleOneOnOneEnrollmentAdjust = installMasterScheduleOneOnOneEnrollmentAdjust;
})(typeof window !== 'undefined' ? window : global);
