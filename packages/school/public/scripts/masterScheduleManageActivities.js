(function (global) {
  'use strict';

  function installMasterScheduleManageActivities(deps) {
    if (!deps || typeof deps !== 'object') return;
    installMasterScheduleManageActivities.latestDeps = deps;

    const state = {
      activityOptions: [],
      lastPreview: null,
      activityId: '',
      assigneePaid: true,
      suppressCalendarCloseHandler: false
    };

    function clean(value) {
      return String(value || '').trim();
    }

    function escapeHtml(value) {
      return typeof deps.escapeHtml === 'function'
        ? deps.escapeHtml(value)
        : String(value ?? '').replace(/[&<>"']/g, (ch) => ({
          '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
        }[ch]));
    }

    function apiUrl(key, fallback) {
      const cfg = typeof deps.getConfig === 'function' ? deps.getConfig() : {};
      return clean(cfg.api?.[key] || fallback);
    }

    async function fetchJson(url, options) {
      const res = await fetch(url, {
        credentials: 'same-origin',
        headers: {
          Accept: 'application/json',
          'X-AJAX-Request': 'true',
          ...(options?.method === 'POST' ? { 'Content-Type': 'application/json' } : {})
        },
        ...options
      });
      const data = await res.json().catch(() => ({}));
      return { res, data };
    }

    function modalInstance(id) {
      const el = document.getElementById(id);
      if (!el || !global.bootstrap?.Modal) return null;
      return global.bootstrap.Modal.getOrCreateInstance(el);
    }

    function dismissManageActivitiesFlowModals(options = {}) {
      if (options.suppressCalendarClose !== false) {
        state.suppressCalendarCloseHandler = true;
      }
      [
        'sessionEnrollmentCalendarModal',
        'scheduleManageActivitiesPreviewModal',
        'scheduleManageActivitiesAddModal',
        'scheduleManageActivitiesModal'
      ].forEach((id) => {
        const inst = modalInstance(id);
        if (inst) inst.hide();
      });
      if (typeof global.SessionEnrollmentStageModal?.hide === 'function') {
        global.SessionEnrollmentStageModal.hide();
      }
      document.querySelectorAll('#sessionEnrollmentStageModal').forEach((el) => {
        el.classList.add('d-none');
        el.classList.remove('show', 'session-enrollment-stage-standalone');
        el.style.display = 'none';
        el.setAttribute('aria-hidden', 'true');
      });
      document.body.classList.remove('schedule-stage-overlay-open');
      if (!document.querySelector('.modal.show')) {
        document.body.classList.remove('modal-open');
        document.body.style.removeProperty('overflow');
        document.body.style.removeProperty('padding-right');
        document.querySelectorAll('.modal-backdrop').forEach((el) => el.remove());
      }
    }

    function releaseManageActivitiesCalendarCloseSuppression() {
      window.setTimeout(() => {
        state.suppressCalendarCloseHandler = false;
      }, 200);
    }

    function touchDatesFromManageActivitySavePayload(data = {}) {
      const dates = [];
      const planRows = Array.isArray(data?.plan?.rows) ? data.plan.rows : [];
      planRows.forEach((row) => {
        if (row?.outcome !== 'created' && row?.outcome !== 'updated') return;
        const token = clean(row?.date);
        if (token) dates.push(token);
      });
      (Array.isArray(data?.events) ? data.events : []).forEach((ev) => {
        const token = clean(ev?.date);
        if (token) dates.push(token);
      });
      dates.sort();
      if (!dates.length) return { extraStartDate: '', extraEndDate: '' };
      return { extraStartDate: dates[0], extraEndDate: dates[dates.length - 1] };
    }

    function scheduleDeps() {
      return installMasterScheduleManageActivities.latestDeps || deps;
    }

    function activePerson() {
      const d = scheduleDeps();
      return typeof d.activeSchedulePerson === 'function' ? d.activeSchedulePerson() : null;
    }

    function buildConflictHtml(conflicts) {
      const rows = (Array.isArray(conflicts) ? conflicts : []).map((row) => (
        `<li><strong>${escapeHtml(row.teacherName || 'Person')}</strong> · ${escapeHtml(row.date || '')} · `
        + `${escapeHtml(row.conflictClass || 'Conflict')} (${escapeHtml(row.existTime || '')})</li>`
      )).join('');
      return `<p class="mb-2">These sessions overlap existing schedule entries:</p><ul class="small mb-0">${rows}</ul>`;
    }

    function clockToMinutes(value) {
      const token = clean(value).slice(0, 5);
      const parts = token.split(':').map(Number);
      if (parts.length < 2 || !parts.every(Number.isFinite)) return null;
      return (parts[0] * 60) + parts[1];
    }

    function windowsOverlap(startA, endA, existTime) {
      const match = clean(existTime).match(/(\d{2}:\d{2})\s*-\s*(\d{2}:\d{2})/);
      if (!match) return true;
      const a0 = clockToMinutes(startA);
      const a1 = clockToMinutes(endA);
      const b0 = clockToMinutes(match[1]);
      const b1 = clockToMinutes(match[2]);
      if ([a0, a1, b0, b1].some((v) => !Number.isInteger(v))) return true;
      return a0 < b1 && a1 > b0;
    }

    function sessionHasConflict(session, conflicts) {
      const date = clean(session?.date);
      const start = clean(session?.start || session?.startTime);
      const end = clean(session?.end || session?.endTime);
      return (Array.isArray(conflicts) ? conflicts : []).some((row) => (
        clean(row?.date) === date && windowsOverlap(start, end, row?.existTime)
      ));
    }

    function decoratePreviewSessions(previewSessions, conflicts) {
      return (Array.isArray(previewSessions) ? previewSessions : []).map((row) => ({
        ...row,
        hasScheduleConflict: sessionHasConflict(row, conflicts)
      }));
    }

    function buildSessionsToCreateForCalendar(preview, activityId, activityTitle, personName) {
      const conflicts = preview?.conflicts || [];
      return decoratePreviewSessions(preview?.previewSessions, conflicts).map((row) => ({
        sessionId: clean(row.sessionId),
        date: row.date,
        startTime: clean(row.start || row.startTime),
        endTime: clean(row.end || row.endTime),
        durationHours: Number(row.durationHours || 0),
        classId: activityId,
        classLabel: activityTitle,
        teacherName: personName || 'Assignee',
        previewSlotIndex: row.previewSlotIndex,
        isStaged: true
      })).filter((row) => row.sessionId && row.date);
    }

    function buildExistingEventsForCalendar(preview, activityId, activityTitle) {
      return (Array.isArray(preview?.existingEvents) ? preview.existingEvents : []).map((row) => ({
        ...row,
        sessionId: clean(row.sessionId),
        classId: activityId,
        title: clean(row.title || row.className || activityTitle || 'Scheduled')
      })).filter((row) => row.sessionId && row.date);
    }

    function selectedRowKeysFromCalendarPayload(payload) {
      const selectedIds = new Set((Array.isArray(payload?.selectedSessionIds) ? payload.selectedSessionIds : []).map(clean));
      return (Array.isArray(payload?.sessionsToCreate) ? payload.sessionsToCreate : [])
        .filter((row) => selectedIds.has(clean(row?.sessionId)))
        .map((row) => row?.previewSlotIndex)
        .filter((slotIndex) => slotIndex !== undefined && slotIndex !== null && slotIndex !== '');
    }

    async function loadPersonSummary() {
      const person = activePerson();
      const label = document.getElementById('scheduleManageActivitiesPersonLabel');
      const loading = document.getElementById('scheduleManageActivitiesLoading');
      const empty = document.getElementById('scheduleManageActivitiesEmpty');
      const wrap = document.getElementById('scheduleManageActivitiesTableWrap');
      const body = document.getElementById('scheduleManageActivitiesTableBody');
      if (!person?.id) {
        if (label) label.textContent = 'Select a person tab first.';
        return;
      }
      if (label) label.textContent = `Activities for ${person.name || person.id}`;
      loading?.classList.remove('d-none');
      empty?.classList.add('d-none');
      wrap?.classList.add('d-none');
      if (body) body.innerHTML = '';
      const url = `${apiUrl('manageActivitiesPersonSummary', '/school/schedules/api/manage-activities/person-summary')}`
        + `?personId=${encodeURIComponent(person.id)}`;
      try {
        const { res, data } = await fetchJson(url);
        if (!res.ok || data.status !== 'success') {
          throw new Error(data.message || 'Unable to load activities.');
        }
        const activities = Array.isArray(data.data?.activities) ? data.data.activities : [];
        if (!activities.length) {
          empty?.classList.remove('d-none');
          return;
        }
        body.innerHTML = activities.map((row) => {
          const title = escapeHtml(row.title || row.activityId || 'Activity');
          const count = Number(row.entryCount || 0);
          const draft = Number(row.draftEntryCount || 0);
          const meta = draft > 0 ? `${count} sessions (${draft} draft)` : `${count} session${count === 1 ? '' : 's'}`;
          const manageUrl = clean(row.manageUrl);
          const action = manageUrl
            ? `<a class="btn btn-outline-secondary btn-sm" href="${escapeHtml(manageUrl)}" target="_blank" rel="noopener">Open</a>`
            : '';
          return `<tr><td class="fw-semibold">${title}</td><td class="small text-muted">${escapeHtml(meta)}</td><td class="text-end">${action}</td></tr>`;
        }).join('');
        wrap?.classList.remove('d-none');
      } finally {
        loading?.classList.add('d-none');
      }
    }

    async function loadActivityOptions() {
      const select = document.getElementById('scheduleManageActivitiesActivitySelect');
      if (!select) return;
      const url = apiUrl('manageActivitiesActivityOptions', '/school/schedules/api/manage-activities/activity-options');
      const { res, data } = await fetchJson(url);
      if (!res.ok || data.status !== 'success') {
        throw new Error(data.message || 'Unable to load activities.');
      }
      state.activityOptions = Array.isArray(data.data?.activities) ? data.data.activities : [];
      const prior = clean(select.value);
      select.innerHTML = '<option value="">Choose an activity…</option>' + state.activityOptions.map((row) => (
        `<option value="${escapeHtml(row.id)}">${escapeHtml(row.title || row.id)}</option>`
      )).join('');
      if (prior && state.activityOptions.some((row) => row.id === prior)) select.value = prior;
    }

    function resolveHolidayRangeEnd(schedule) {
      const core = global.SessionCalendarCore;
      const limitMode = typeof core?.normalizeStageLimitMode === 'function'
        ? core.normalizeStageLimitMode(schedule?.limitMode)
        : (schedule?.limitMode === 'throughDate' ? 'throughDate' : schedule?.limitMode === 'weeks' ? 'weeks' : 'count');
      const startDate = clean(schedule?.startDate);
      if (limitMode === 'throughDate') return clean(schedule?.throughDate) || startDate;
      if (limitMode === 'weeks' && typeof core?.resolveStageRangeEnd === 'function') {
        return core.resolveStageRangeEnd({
          limitMode: 'weeks',
          anchorDate: startDate,
          weekCount: schedule?.weekCount
        }) || startDate;
      }
      if (typeof core?.estimateStageHolidayRangeEnd === 'function') {
        return core.estimateStageHolidayRangeEnd({
          limitMode: 'count',
          anchorDate: startDate,
          count: schedule?.count
        }) || startDate;
      }
      return startDate;
    }

    function buildSchedulePayload(stageForm) {
      const form = stageForm && typeof stageForm === 'object' ? stageForm : {};
      return {
        startDate: form.startDate,
        limitMode: form.limitMode,
        throughDate: form.throughDate,
        weekCount: form.weekCount,
        count: form.count,
        weekdays: form.weekdays,
        startTime: form.startTime24,
        durationHours: form.durationHours,
        skipHolidays: form.skipHolidays !== false,
        blockedDates: Array.isArray(form.blockedDates) ? form.blockedDates : []
      };
    }

    async function enrichScheduleWithHolidays(schedule) {
      const payload = buildSchedulePayload(schedule);
      if (payload.skipHolidays) {
        const end = resolveHolidayRangeEnd(payload);
        payload.blockedDates = await collectHolidayDates(payload.startDate, end);
      }
      return payload;
    }

    async function collectHolidayDates(startDate, endDate) {
      if (typeof deps.collectHolidayDatesForRange === 'function') {
        return deps.collectHolidayDatesForRange(startDate, endDate);
      }
      if (global.SessionEnrollmentCalendarModal?.collectHolidayDatesForRange) {
        return global.SessionEnrollmentCalendarModal.collectHolidayDatesForRange(startDate, endDate);
      }
      return [];
    }

    async function runPreview(stageForm) {
      const person = activePerson();
      const activityId = clean(state.activityId);
      if (!person?.id || !activityId) {
        await deps.uiAlert?.('Choose a person and activity first.', 'Manage Activities', { icon: 'info' });
        return;
      }
      const schedule = await enrichScheduleWithHolidays(stageForm);
      const url = apiUrl('manageActivitiesAddAssigneePreview', '/school/schedules/api/manage-activities/add-assignee/preview');
      let loadingToken = typeof deps.showLoading === 'function'
        ? deps.showLoading({ title: 'Manage Activities', note: 'Building preview…' })
        : null;
      try {
        const { res, data } = await fetchJson(url, {
          method: 'POST',
          body: JSON.stringify({
            personId: person.id,
            personName: person.name || '',
            activityId,
            assigneePaid: state.assigneePaid,
            schedule
          })
        });
        if (!res.ok || data.status !== 'success') {
          throw new Error(data.message || 'Unable to preview activity sessions.');
        }
        state.lastPreview = data.data || null;
        if (state.lastPreview?.requiresConflictConfirmation) {
          const proceed = await deps.uiConfirm?.(
            `${buildConflictHtml(state.lastPreview.conflicts)}<p class="mb-0 mt-2">You can continue to preview proposed work sessions in week view and choose which rows to save.</p>`,
            'Schedule conflicts detected',
            { html: true, confirmText: 'Continue to preview', confirmClass: 'btn-warning btn-md' }
          );
          if (!proceed) return;
        }
        if (typeof deps.hideLoading === 'function') {
          deps.hideLoading(loadingToken);
          loadingToken = null;
        }
        await openActivitySessionPreviewCalendar();
      } catch (previewError) {
        await deps.uiAlert?.(previewError?.message || 'Unable to preview activity sessions.', 'Manage Activities', { icon: 'error' });
      } finally {
        if (loadingToken != null && typeof deps.hideLoading === 'function') deps.hideLoading(loadingToken);
      }
    }

    async function openActivitySessionPreviewCalendar() {
      const preview = state.lastPreview;
      const person = activePerson();
      const activityId = clean(state.activityId);
      if (!preview || !person?.id || !activityId) return;
      if (typeof deps.ensureSessionEnrollmentCalendarApi === 'function') {
        await deps.ensureSessionEnrollmentCalendarApi();
      }
      const calendar = global.SessionEnrollmentCalendarModal;
      if (typeof calendar?.open !== 'function' || !document.getElementById('sessionEnrollmentCalendarModal')) {
        await deps.uiAlert?.('Session preview calendar is not available on this page.', 'Manage Activities', { icon: 'warning' });
        return;
      }
      const activityTitle = clean(preview.activityTitle) || activityId;
      const sessionsToCreate = buildSessionsToCreateForCalendar(preview, activityId, activityTitle, person.name);
      if (!sessionsToCreate.length) {
        await deps.uiAlert?.('No work sessions are included in this preview.', 'Manage Activities', { icon: 'info' });
        return;
      }
      const range = preview.calendarRange || {};
      const startDate = clean(range.startDate) || clean(sessionsToCreate[0]?.date);
      const endDate = clean(range.endDate) || clean(sessionsToCreate[sessionsToCreate.length - 1]?.date);
      const anchorDate = startDate;
      if (typeof deps.bindSessionEnrollmentCalendarStackRaise === 'function') {
        deps.bindSessionEnrollmentCalendarStackRaise();
      }
      global.SessionEnrollmentStageModal?.hide?.();
      modalInstance('scheduleManageActivitiesAddModal')?.hide();
      calendar.open({
        mode: 'scheduleReview',
        reviewKind: 'class',
        activityWorkSessionDraftPreview: true,
        viewPreset: 'fourWeeks',
        paddingWeeksBefore: 1,
        paddingWeeksAfter: 1,
        classId: activityId,
        classLabel: activityTitle,
        startDate,
        endDate,
        anchorDate,
        sessionsToCreate,
        existingEvents: buildExistingEventsForCalendar(preview, activityId, activityTitle),
        onSave: async (payload) => {
          const selectedRowKeys = selectedRowKeysFromCalendarPayload(payload);
          if (!selectedRowKeys.length) {
            await deps.uiAlert?.('Select at least one preview session.', 'Manage Activities', { icon: 'info' });
            return;
          }
          state.suppressCalendarCloseHandler = true;
          await saveDraft(false, selectedRowKeys);
        },
        onClose: () => {
          if (state.suppressCalendarCloseHandler) return;
          modalInstance('scheduleManageActivitiesAddModal')?.show();
        }
      });
    }

    async function saveDraft(forceConflicts, selectedRowKeys) {
      const person = activePerson();
      const activityId = clean(state.activityId);
      const stageModal = global.SessionEnrollmentStageModal;
      const stageForm = stageModal?.readForm ? stageModal.readForm() : {};
      const schedule = await enrichScheduleWithHolidays(stageForm);
      const rowKeys = Array.isArray(selectedRowKeys)
        ? selectedRowKeys
          .map((key) => (key === undefined || key === null || key === '' ? '' : String(key).trim()))
          .filter((key) => key !== '')
        : [];
      if (!person?.id || !activityId || !rowKeys.length) {
        await deps.uiAlert?.('Select at least one preview session.', 'Manage Activities', { icon: 'info' });
        return;
      }
      const range = typeof deps.getScheduleRange === 'function' ? deps.getScheduleRange() : {};
      const url = apiUrl('manageActivitiesAddAssigneeSaveDraft', '/school/schedules/api/manage-activities/add-assignee/save-draft');
      let loadingToken = typeof scheduleDeps().showLoading === 'function'
        ? scheduleDeps().showLoading({ title: 'Manage Activities', note: 'Saving work sessions…' })
        : null;
      state.suppressCalendarCloseHandler = true;
      try {
        const { res, data } = await fetchJson(url, {
          method: 'POST',
          body: JSON.stringify({
            personId: person.id,
            personName: person.name || '',
            activityId,
            assigneePaid: state.assigneePaid,
            schedule,
            selectedRowKeys: rowKeys,
            forceConflicts: forceConflicts === true,
            startDate: range.startDate,
            endDate: range.endDate
          })
        });
        if (res.status === 409 && data.code === 'SESSION_METADATA_CONFLICTS' && forceConflicts !== true) {
          const ok = await deps.uiConfirm?.(
            buildConflictHtml(data.data?.conflicts),
            'Schedule conflicts',
            { html: true, confirmText: 'Save anyway', confirmClass: 'btn-warning btn-md' }
          );
          if (ok) return saveDraft(true, rowKeys);
          return;
        }
        if (!res.ok || data.status !== 'success') {
          throw new Error(data.message || 'Unable to save work sessions.');
        }
        const d = scheduleDeps();
        if (typeof d.hideLoading === 'function') {
          d.hideLoading(loadingToken);
          loadingToken = null;
        }
        const returnedEvents = Array.isArray(data.data?.events) ? data.data.events : [];
        const touchDates = touchDatesFromManageActivitySavePayload(data.data || {});
        if (typeof d.refreshScheduleAfterManageActivitySave === 'function') {
          await d.refreshScheduleAfterManageActivitySave(person, {
            events: returnedEvents,
            extraStartDate: touchDates.extraStartDate,
            extraEndDate: touchDates.extraEndDate
          });
        } else if (typeof d.mergeActivityScheduleEvents === 'function') {
          d.mergeActivityScheduleEvents(person.id, returnedEvents);
          d.refreshScheduleActiveView?.();
        }
        dismissManageActivitiesFlowModals();
        releaseManageActivitiesCalendarCloseSuppression();
      } catch (saveError) {
        state.suppressCalendarCloseHandler = false;
        await scheduleDeps().uiAlert?.(saveError?.message || 'Unable to save work sessions.', 'Manage Activities', { icon: 'error' });
      } finally {
        if (loadingToken != null && typeof scheduleDeps().hideLoading === 'function') scheduleDeps().hideLoading(loadingToken);
      }
    }

    function openStageModal() {
      const activityId = clean(document.getElementById('scheduleManageActivitiesActivitySelect')?.value);
      if (!activityId) {
        void deps.uiAlert?.('Choose an activity.', 'Manage Activities', { icon: 'info' });
        return;
      }
      state.activityId = activityId;
      const option = state.activityOptions.find((row) => row.id === activityId);
      state.assigneePaid = document.getElementById('scheduleManageActivitiesAssigneePaid')?.checked !== false;
      if (option && option.paid === false) {
        const paidInput = document.getElementById('scheduleManageActivitiesAssigneePaid');
        if (paidInput) paidInput.checked = false;
        state.assigneePaid = false;
      }
      const person = activePerson();
      const stage = global.SessionEnrollmentStageModal;
      if (!stage?.open) {
        void deps.uiAlert?.('Stage session tools did not load. Refresh and try again.', 'Manage Activities', { icon: 'error' });
        return;
      }
      modalInstance('scheduleManageActivitiesAddModal')?.hide();
      const range = typeof deps.getScheduleRange === 'function' ? deps.getScheduleRange() : {};
      stage.open({
        title: 'Add activity assignee',
        primaryLabel: 'Preview',
        skipClassMetadata: true,
        limitMode: 'throughDate',
        startDate: clean(range.startDate),
        weekdays: [1, 2, 3, 4, 5],
        contextHtml: `<span class="small text-muted">${escapeHtml(option?.title || activityId)} · ${escapeHtml(person?.name || '')}</span>`,
        onPrimary: async (form) => {
          await runPreview(form);
        }
      });
    }

    async function openListModal() {
      const person = activePerson();
      if (!person?.id) {
        await deps.uiAlert?.('Load a person schedule first.', 'Manage Activities', { icon: 'info' });
        return;
      }
      await loadPersonSummary();
      modalInstance('scheduleManageActivitiesModal')?.show();
    }

    async function openAddModal() {
      try {
        await loadActivityOptions();
      } catch (error) {
        await deps.uiAlert?.(error.message || 'Unable to load activities.', 'Manage Activities', { icon: 'error' });
        return;
      }
      const paid = document.getElementById('scheduleManageActivitiesAssigneePaid');
      if (paid) paid.checked = true;
      modalInstance('scheduleManageActivitiesAddModal')?.show();
    }

    if (!installMasterScheduleManageActivities.bound) {
      installMasterScheduleManageActivities.bound = true;
      document.getElementById('btn_scheduleManageActivitiesAdd')?.addEventListener('click', () => {
        void openAddModal();
      });
      document.getElementById('btn_scheduleManageActivitiesOpenStage')?.addEventListener('click', () => {
        openStageModal();
      });
    }

    if (typeof deps.bindManageActivitiesRail === 'function') {
      deps.bindManageActivitiesRail(() => openListModal());
    }
  }

  global.installMasterScheduleManageActivities = installMasterScheduleManageActivities;
}(typeof window !== 'undefined' ? window : globalThis));