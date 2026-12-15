(function (global) {
  'use strict';

  function installMasterScheduleOneOnOneEnrollmentAdjust(deps) {
    if (!deps || typeof deps !== 'object') return;

    const state = {
      scope: null,
      mode: 'scope',
      shiftPreview: null,
      shiftPreviewStale: true,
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
        throw new Error(data.message || `Request failed (${res.status}).`);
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
      if (shiftApplyBtn) {
        const ready = state.shiftPreview?.canContinue && !state.shiftPreviewStale;
        shiftApplyBtn.disabled = !ready;
      }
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
      const capParts = [];
      if (scope.targetHours) capParts.push(`${scope.targetHours} hr`);
      if (scope.targetSessionCount) capParts.push(`${scope.targetSessionCount} sessions`);
      const capLabel = capParts.length ? capParts.join(' · ') : 'Open / date window';
      const endLabel = scope.enrollmentEndDate ? formatDate(scope.enrollmentEndDate) : 'Open';
      const first = scope.firstSessionInScope?.date ? formatDate(scope.firstSessionInScope.date) : '—';
      const last = scope.lastSessionInScope?.date ? formatDate(scope.lastSessionInScope.date) : '—';
      const summary = qs('scheduleOneOnOneAdjustScopeSummary');
      if (summary) {
        summary.innerHTML = `
          <div><span class="text-muted">Student:</span> <strong>${escapeHtml(scope.studentLabel)}</strong></div>
          <div><span class="text-muted">Class:</span> <strong>${escapeHtml(scope.classTitle)}</strong>${scope.teacherName ? ` · ${escapeHtml(scope.teacherName)}` : ''}</div>
          <div><span class="text-muted">Enrollment:</span> ${formatDate(scope.enrollmentStartDate)} → ${endLabel}</div>
          <div><span class="text-muted">Cap:</span> ${escapeHtml(capLabel)}</div>
          <div><span class="text-muted">Sessions in plan:</span> ${first} → ${last} (${scope.sessionsInScope?.length || 0})</div>`;
      }
      const tbody = qs('scheduleOneOnOneAdjustSessionsTbody');
      if (tbody) {
        const rows = Array.isArray(scope.sessionsInScope) ? scope.sessionsInScope : [];
        tbody.innerHTML = rows.map((row) => `
          <tr>
            <td>${escapeHtml(formatDate(row.date))}</td>
            <td>${escapeHtml(clean(row.startTime))}${row.endTime ? ` – ${escapeHtml(clean(row.endTime))}` : ''}</td>
            <td class="text-muted small">${escapeHtml(clean(row.sessionId))}</td>
          </tr>`).join('');
      }
      const note = qs('scheduleOneOnOneAdjustScopeNote');
      if (note) {
        let text = 'This span is calculated from the enrollment start through the student’s session cap.';
        if (scope.clickedSessionInScope === false) {
          text += ' The session you opened is outside the computed plan; confirm enrollment in Rolling Enrollment if needed.';
        }
        if (scope.mayNeedMoreSessions) {
          text += ' More sessions may need to be staged on the class to satisfy the cap.';
        }
        note.textContent = text;
      }
    }

    function resetShiftPreview() {
      state.shiftPreview = null;
      state.shiftPreviewStale = true;
      setAlert('scheduleOneOnOneAdjustShiftBlockers', [], 'danger');
      setAlert('scheduleOneOnOneAdjustShiftWarnings', [], 'warning');
      const summary = qs('scheduleOneOnOneAdjustShiftPreviewSummary');
      if (summary) {
        summary.classList.add('d-none');
        summary.textContent = '';
      }
      qs('scheduleOneOnOneAdjustShiftPreviewTableWrap')?.classList.add('d-none');
      syncFooter();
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
      state.scope = data.data || null;
      return state.scope;
    }

    async function openForScheduleEvent(event) {
      const modalEl = qs('scheduleOneOnOneEnrollmentAdjustModal');
      if (!modalEl) return;
      state.scope = null;
      resetShiftPreview();
      resetTransferState();
      showMode('scope');
      qs('scheduleOneOnOneAdjustLoading')?.classList.remove('d-none');
      qs('scheduleOneOnOneAdjustScopePanel')?.classList.add('d-none');
      deps.showBootstrapModal?.(modalEl);
      try {
        const scope = await loadScopeForEvent(event);
        renderScope(scope);
        const startInput = qs('scheduleOneOnOneAdjustNewStartDate');
        const transferStart = qs('scheduleOneOnOneAdjustTransferStartDate');
        if (startInput) startInput.value = clean(scope.enrollmentStartDate);
        if (transferStart) transferStart.value = clean(scope.enrollmentStartDate);
      } catch (error) {
        deps.hideBootstrapModal?.(modalEl);
        await deps.uiAlert?.(error.message || 'Unable to open enrollment adjustment.', 'One-on-one enrollment', { icon: 'warning' });
        return;
      } finally {
        qs('scheduleOneOnOneAdjustLoading')?.classList.add('d-none');
        qs('scheduleOneOnOneAdjustScopePanel')?.classList.remove('d-none');
      }
    }

    async function runShiftPreview() {
      const scope = state.scope;
      if (!scope) return;
      const newStartDate = clean(qs('scheduleOneOnOneAdjustNewStartDate')?.value);
      resetShiftPreview();
      try {
        const res = await postJson('/school/schedules/api/one-on-one-enrollment/shift-start/preview', {
          classId: scope.classId,
          periodId: scope.periodId,
          anchorSessionId: scope.sessionId,
          newStartDate
        });
        state.shiftPreview = res.data || null;
        state.shiftPreviewStale = false;
        setAlert('scheduleOneOnOneAdjustShiftBlockers', state.shiftPreview?.blockers || [], 'danger');
        setAlert('scheduleOneOnOneAdjustShiftWarnings', state.shiftPreview?.warnings || [], 'warning');
        const summary = qs('scheduleOneOnOneAdjustShiftPreviewSummary');
        if (summary && state.shiftPreview?.canContinue) {
          summary.classList.remove('d-none');
          summary.innerHTML = `<strong>Proposed end date:</strong> ${escapeHtml(formatDate(state.shiftPreview.proposedEndDate))}`;
        }
        const tbody = qs('scheduleOneOnOneAdjustShiftPreviewTbody');
        const wrap = qs('scheduleOneOnOneAdjustShiftPreviewTableWrap');
        if (tbody && wrap && state.shiftPreview?.proposedSessions?.length) {
          wrap.classList.remove('d-none');
          tbody.innerHTML = state.shiftPreview.proposedSessions.map((row) => `
            <tr><td>${escapeHtml(formatDate(row.date))}</td>
            <td>${escapeHtml(clean(row.startTime))}${row.endTime ? ` – ${escapeHtml(clean(row.endTime))}` : ''}</td></tr>`).join('');
        }
      } catch (error) {
        setAlert('scheduleOneOnOneAdjustShiftBlockers', [error.message], 'danger');
      }
      syncFooter();
    }

    async function applyShift() {
      const scope = state.scope;
      const preview = state.shiftPreview;
      if (!scope || !preview?.previewHash) return;
      const applyBtn = qs('btn_scheduleOneOnOneAdjustShiftApply');
      if (applyBtn) applyBtn.disabled = true;
      try {
        await postJson('/school/schedules/api/one-on-one-enrollment/shift-start/apply', {
          classId: scope.classId,
          periodId: scope.periodId,
          anchorSessionId: scope.sessionId,
          newStartDate: clean(qs('scheduleOneOnOneAdjustNewStartDate')?.value),
          previewHash: preview.previewHash
        });
        deps.hideBootstrapModal?.(qs('scheduleOneOnOneEnrollmentAdjustModal'));
        await deps.uiAlert?.('Enrollment start date was updated.', 'One-on-one enrollment', { icon: 'success' });
        deps.refreshScheduleViewWithHolidays?.();
      } catch (error) {
        await deps.uiAlert?.(error.message || 'Unable to apply.', 'One-on-one enrollment', { icon: 'warning' });
      } finally {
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

    qs('btn_scheduleOneOnOneAdjustChooseShift')?.addEventListener('click', () => {
      resetShiftPreview();
      showMode('shift');
    });
    qs('btn_scheduleOneOnOneAdjustChooseTransfer')?.addEventListener('click', () => {
      resetTransferState();
      const transferStart = qs('scheduleOneOnOneAdjustTransferStartDate');
      if (transferStart && state.scope) transferStart.value = clean(state.scope.enrollmentStartDate);
      showMode('transfer');
    });
    qs('btn_scheduleOneOnOneAdjustBackFromShift')?.addEventListener('click', () => showMode('scope'));
    qs('btn_scheduleOneOnOneAdjustBackFromTransfer')?.addEventListener('click', () => showMode('scope'));
    qs('btn_scheduleOneOnOneAdjustShiftPreview')?.addEventListener('click', () => { void runShiftPreview(); });
    qs('btn_scheduleOneOnOneAdjustShiftApply')?.addEventListener('click', () => { void applyShift(); });
    qs('btn_scheduleOneOnOneAdjustPickTeacher')?.addEventListener('click', () => openTeacherPicker());
    qs('btn_scheduleOneOnOneAdjustPickTargetClass')?.addEventListener('click', () => { void openTargetClassPicker(); });
    qs('btn_scheduleOneOnOneAdjustTransferPreview')?.addEventListener('click', () => { void runTransferPreview(); });
    qs('btn_scheduleOneOnOneAdjustTransferApply')?.addEventListener('click', () => { void applyTransfer(); });
    qs('scheduleOneOnOneAdjustNewStartDate')?.addEventListener('change', () => resetShiftPreview());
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