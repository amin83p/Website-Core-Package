(function (global) {
  'use strict';

  function installMasterScheduleMoveSessions(deps) {
    if (!deps || typeof deps !== 'object') return;
    const state = {
      step: 'class',
      classId: '',
      sessions: [],
      targetClassId: '',
      targetClassTitle: '',
      preview: null,
      previewStale: true,
      lastPreviewHash: ''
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

    function formatSessionDate(value) {
      const match = clean(value).match(/^(\d{4})-(\d{2})-(\d{2})$/);
      if (!match) return clean(value);
      const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
      return date.toLocaleDateString('en-US', {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
        year: 'numeric'
      });
    }

    function normalizeTimeInputValue(value) {
      const raw = clean(value);
      if (!raw) return '';
      const match = raw.match(/^(\d{1,2}):(\d{2})/);
      if (!match) return raw.slice(0, 5);
      return `${String(match[1]).padStart(2, '0')}:${match[2]}`;
    }

    function defaultStartTimeFromSessions(sessions) {
      const list = Array.isArray(sessions) ? sessions : [];
      if (!list.length) return '';
      const first = list[0];
      return normalizeTimeInputValue(first?.start || first?.startTime);
    }

    function setMoveStartTimeInput(value) {
      const timeInput = document.getElementById('scheduleMoveStartTime');
      if (!timeInput) return;
      timeInput.value = normalizeTimeInputValue(value);
    }

    function setAlert(id, rows, kind) {
      const el = document.getElementById(id);
      if (!el) return;
      const list = Array.isArray(rows) ? rows : [];
      if (!list.length) {
        el.classList.add('d-none');
        el.innerHTML = '';
        return;
      }
      el.classList.remove('d-none', 'alert-warning', 'alert-info', 'alert-danger', 'alert-success');
      const alertKind = kind === 'info' ? 'alert-info' : (kind === 'danger' ? 'alert-danger' : (kind === 'success' ? 'alert-success' : 'alert-warning'));
      el.classList.add(alertKind);
      el.innerHTML = list.map((row, index) => {
        const message = escapeHtml(typeof row === 'string' ? row : (row.message || ''));
        const sessions = Array.isArray(row?.sessions) ? row.sessions : [];
        const gap = index < list.length - 1 ? ' class="mb-2"' : '';
        if (!sessions.length) return `<div${gap}>${message}</div>`;
        const items = sessions.map((session) => {
          const detail = session.detail ? ` — ${escapeHtml(session.detail)}` : '';
          const dateLabel = session.date ? escapeHtml(formatSessionDate(session.date)) : '';
          return `<li>${dateLabel}${detail}</li>`;
        }).join('');
        return `<div${gap}>${message}<ul class="mb-0 mt-1 ps-3">${items}</ul></div>`;
      }).join('');
    }

    function syncFooterButtons() {
      const back = document.getElementById('btn_scheduleMoveBack');
      const next = document.getElementById('btn_scheduleMoveNext');
      const previewBtn = document.getElementById('btn_scheduleMovePreview');
      const applyBtn = document.getElementById('btn_scheduleMoveApply');
      if (back) back.classList.toggle('d-none', state.step === 'class');
      if (next) {
        next.classList.toggle('d-none', state.step !== 'class');
        next.textContent = 'Next';
        next.disabled = state.step === 'class' && !state.targetClassId;
      }
      if (previewBtn) previewBtn.classList.toggle('d-none', state.step !== 'summary');
      if (applyBtn) {
        applyBtn.classList.toggle('d-none', state.step !== 'preview');
        const ready = state.preview && state.preview.canContinue === true && !state.previewStale
          && state.preview.previewHash === state.lastPreviewHash;
        applyBtn.disabled = !ready;
      }
    }

    function showStep(step) {
      state.step = step;
      document.querySelectorAll('[data-move-step]').forEach((el) => {
        el.classList.toggle('d-none', el.getAttribute('data-move-step') !== step);
      });
      document.querySelectorAll('[data-move-step-pill]').forEach((el) => {
        const active = el.getAttribute('data-move-step-pill') === step;
        el.classList.toggle('text-bg-primary', active);
        el.classList.toggle('text-bg-light', !active);
        el.classList.toggle('border', !active);
      });
      syncFooterButtons();
    }

    function markPreviewStale() {
      state.previewStale = true;
      state.lastPreviewHash = '';
      syncFooterButtons();
    }

    function enrollmentReviewBlockers(preview) {
      const blockers = Array.isArray(preview?.blockers) ? preview.blockers : [];
      return blockers;
    }

    function selectionContext() {
      const savedCount = typeof deps.countActiveScheduleSelectedSessions === 'function'
        ? deps.countActiveScheduleSelectedSessions()
        : 0;
      const stagedCount = typeof deps.countActiveDraftSelectedSessions === 'function'
        ? deps.countActiveDraftSelectedSessions()
        : 0;
      if (savedCount > 0 && stagedCount > 0) return { error: 'mixed' };
      if (stagedCount > 0 && savedCount < 1) return { error: 'staged' };
      const events = typeof deps.getSelectedSavedClassSessionEvents === 'function'
        ? deps.getSelectedSavedClassSessionEvents()
        : [];
      if (!Array.isArray(events) || events.length < 1) return { error: 'insufficient' };
      const classIds = new Set(events.map((ev) => clean(ev?.classId)).filter(Boolean));
      if (classIds.size !== 1) return { error: 'mixed-class' };
      return {
        classId: Array.from(classIds)[0],
        sessions: events.map((ev) => ({
          sessionId: clean(ev?.sessionId || ev?.id),
          date: clean(ev?.date),
          start: clean(ev?.start),
          end: clean(ev?.end)
        })).filter((row) => row.sessionId)
      };
    }

    function previewRequestBody() {
      return {
        classId: state.classId,
        targetClassId: state.targetClassId,
        startTime: clean(document.getElementById('scheduleMoveStartTime')?.value),
        sessions: state.sessions
      };
    }

    async function refreshPreview() {
      const data = await postJson('/school/schedules/api/move-sessions/preview', previewRequestBody());
      state.preview = data.data || null;
      return state.preview;
    }

    function renderClassStep(preview) {
      const summary = document.getElementById('scheduleMoveClassSummary');
      const label = document.getElementById('scheduleMoveTargetClassLabel');
      if (label) label.textContent = state.targetClassTitle || 'No class selected';
      if (summary && preview) {
        summary.textContent = `Source capacity ${preview.sourceCapacity}. Target capacity ${preview.targetCapacity}.`;
      } else if (summary) {
        summary.textContent = '';
      }
      const classBlockers = (preview?.blockers || []).filter((row) => (
        !row?.periodId && !row?.studentLabel
      ));
      setAlert('scheduleMoveClassBlockers', classBlockers, 'warning');
    }

    function renderSummaryStep(preview) {
      const summary = preview?.summary || {};
      const setText = (id, value) => {
        const el = document.getElementById(id);
        if (el) el.textContent = clean(value) || '—';
      };
      setText('scheduleMoveSummarySourceClass', summary.sourceClass?.title);
      setText('scheduleMoveSummarySourceTeacher', summary.sourceTeacherName);
      setText('scheduleMoveSummaryTargetClass', summary.targetClass?.title || state.targetClassTitle);
      setText('scheduleMoveSummaryTargetTeacher', summary.targetTeacherName);

      const enrollWrap = document.getElementById('scheduleMoveSummaryEnrollments');
      const enrollments = Array.isArray(summary.enrollments) ? summary.enrollments : [];
      const firstDate = summary.firstSelectedDate ? formatSessionDate(summary.firstSelectedDate) : '—';
      if (enrollWrap) {
        enrollWrap.innerHTML = enrollments.length
          ? enrollments.map((row) => {
            const name = escapeHtml(row.studentLabel || row.studentId || 'Student');
            const anchor = row.anchorDate ? formatSessionDate(row.anchorDate) : firstDate;
            const transferCount = Number(row.transferCount) || Number(preview?.transferSessionCount) || 0;
            const retained = Number(row.retainedCount) || 0;
            const retainedRange = retained && row.retainedDateFrom
              ? ` (${formatSessionDate(row.retainedDateFrom)}${row.retainedDateTo && row.retainedDateTo !== row.retainedDateFrom ? ' – ' + formatSessionDate(row.retainedDateTo) : ''}, ${retained} session${retained === 1 ? '' : 's'})`
              : '';
            return `<div class="border rounded p-2 mb-2 small bg-white">
              <div class="fw-semibold">${name}</div>
              <div>Sessions from <span class="fw-semibold">${escapeHtml(anchor)}</span>: <span class="fw-semibold">${transferCount}</span></div>
              ${retained ? `<div class="text-muted mt-1">Stays on source${escapeHtml(retainedRange)}</div>` : ''}
            </div>`;
          }).join('')
          : `<div class="small text-muted">No enrollments cover the selected sessions. Session instances may still transfer.</div>`;
      }

      const retainNotice = document.getElementById('scheduleMoveRetainNotice');
      if (retainNotice) {
        retainNotice.classList.toggle('d-none', preview?.moveMode !== 'one_on_one');
      }
      const timeWrap = document.getElementById('scheduleMoveGroupTimeWrap');
      if (timeWrap) {
        timeWrap.classList.toggle('d-none', preview?.moveMode === 'one_on_one');
      }
    }

    function renderPreviewStep(preview) {
      const blockers = enrollmentReviewBlockers(preview);
      setAlert('scheduleMovePreviewBlockers', blockers.filter((row) => row.code !== 'PARTIAL_CREATE'), 'danger');
      const warnings = [
        ...(blockers.filter((row) => row.code === 'PARTIAL_CREATE')),
        ...(Array.isArray(preview?.notices) ? preview.notices : [])
      ];
      setAlert('scheduleMovePreviewWarnings', warnings, 'warning');
      const readyEl = document.getElementById('scheduleMovePreviewReady');
      if (readyEl) {
        const ok = preview && preview.canContinue === true && !state.previewStale;
        readyEl.classList.toggle('d-none', !ok);
      }

      const planSummary = document.getElementById('scheduleMoveSessionPlanSummary');
      const summary = preview?.sessionPlanSummary || {};
      const plans = Array.isArray(preview?.sessionPlans) ? preview.sessionPlans : [];
      const reuseCount = Number(summary.reuseCount) || plans.filter((row) => row.action === 'reuse').length;
      const createCount = Number(summary.createCount) || plans.filter((row) => row.action === 'create').length;
      if (planSummary) {
        const transferCount = Number(preview?.transferSessionCount) || state.sessions.length;
        planSummary.textContent = plans.length
          ? `Transferring ${transferCount} session(s). Target: ${reuseCount} reuse existing slot(s), ${createCount} new session(s) created.`
          : '';
      }

      const tbody = document.getElementById('scheduleMoveEnrollmentTbody');
      const rows = Array.isArray(preview?.enrollments) ? preview.enrollments : [];
      if (tbody) {
        tbody.innerHTML = rows.length
          ? rows.map((row) => {
            const action = row.action === 'close_and_open'
              ? 'Close on source and open on target'
              : 'Move enrollment to target';
            const dates = row.action === 'close_and_open'
              ? `Close ${row.closeDate || '—'} · Start ${row.newStartDate || '—'}`
              : `Starts ${row.startDate || row.newStartDate || '—'}`;
            const status = row.canApply === false
              ? `<span class="text-danger">Blocked</span>`
              : '<span class="text-success">Ready</span>';
            return `<tr><td>${escapeHtml(row.studentLabel || row.studentId)}</td><td>${escapeHtml(action)}</td><td>${escapeHtml(dates)}</td><td>${status}</td></tr>`;
          }).join('')
          : '<tr><td colspan="4" class="text-muted">No open enrollments cover the selected sessions.</td></tr>';
      }
      const infoNotices = (Array.isArray(preview?.notices) ? preview.notices : [])
        .filter((row) => String(row?.code || '').toUpperCase() === 'SOURCE_SESSIONS_RETAINED');
      setAlert('scheduleMoveApplyNotices', infoNotices, 'info');
      syncFooterButtons();
    }

    function openClassPicker() {
      if (!global.GenericPicker || typeof global.GenericPicker.open !== 'function' || !global.GenericPickerPresets?.class) {
        void deps.uiAlert?.('Class picker is unavailable.', 'Transfer / Move', { icon: 'warning' });
        return;
      }
      const pickerEl = document.getElementById('genericPickerModal');
      pickerEl?.addEventListener('shown.bs.modal', () => {
        const pickerZ = 12010;
        pickerEl.style.setProperty('z-index', String(pickerZ), 'important');
        const backdrops = document.querySelectorAll('.modal-backdrop.show');
        const lastBackdrop = backdrops[backdrops.length - 1];
        if (lastBackdrop) lastBackdrop.style.setProperty('z-index', String(pickerZ - 5), 'important');
      }, { once: true });
      global.GenericPicker.open(global.GenericPickerPresets.class({
        title: 'Select target class',
        icon: 'bi-book',
        placeholder: 'Search rolling classes...',
        searchFields: 'id,title,status,registrationMode,deliveryDepartmentName',
        context: (global.GenericPickerContexts && typeof global.GenericPickerContexts.activeOrganizationScope === 'function')
          ? global.GenericPickerContexts.activeOrganizationScope({ label: 'Active Organization' })
          : undefined,
        itemFilter: (item) => {
          const itemId = clean(item?.id);
          if (!itemId || itemId === state.classId) return false;
          return clean(item?.registrationMode).toLowerCase() === 'rolling';
        },
        onSelect: (item) => {
          const id = clean(item?.id);
          if (!id || id === state.classId) return;
          state.targetClassId = id;
          state.targetClassTitle = clean(item?.title || item?.label || id);
          markPreviewStale();
          void (async () => {
            try {
              const preview = await refreshPreview();
              renderClassStep(preview);
            } catch (error) {
              await deps.uiAlert?.(error.message || 'Unable to check the target class.', 'Transfer / Move', { icon: 'warning' });
            }
          })();
        }
      }));
    }

    async function goToSummary() {
      if (!state.targetClassId) {
        await deps.uiAlert?.('Choose a target class.', 'Transfer / Move', { icon: 'info' });
        return;
      }
      try {
        const preview = await refreshPreview();
        renderClassStep(preview);
        const gateBlockers = (preview?.blockers || []).filter((row) => !row?.periodId && !row?.studentLabel);
        if (gateBlockers.length) return;
        renderSummaryStep(preview);
        state.preview = preview;
        showStep('summary');
      } catch (error) {
        await deps.uiAlert?.(error.message || 'Unable to load move summary.', 'Transfer / Move', { icon: 'warning' });
      }
    }

    async function runPreview() {
      try {
        const preview = await refreshPreview();
        state.preview = preview;
        state.previewStale = false;
        state.lastPreviewHash = clean(preview?.previewHash);
        renderPreviewStep(preview);
        showStep('preview');
        if (preview.canContinue !== true) {
          await deps.uiAlert?.(
            preview.blockers?.[0]?.message || 'Resolve the listed issues before applying the move.',
            'Transfer / Move',
            { icon: 'warning' }
          );
        }
      } catch (error) {
        markPreviewStale();
        await deps.uiAlert?.(error.message || 'Unable to preview the move.', 'Transfer / Move', { icon: 'warning' });
      }
    }

    async function applyMove() {
      const applyBtn = document.getElementById('btn_scheduleMoveApply');
      let preview;
      try {
        preview = await refreshPreview();
        renderPreviewStep(preview);
      } catch (error) {
        await deps.uiAlert?.(error.message || 'Unable to refresh the move preview.', 'Transfer / Move', { icon: 'warning' });
        return;
      }
      if (!preview?.previewHash || preview.canContinue !== true) {
        markPreviewStale();
        await deps.uiAlert?.(
          preview?.blockers?.[0]?.message || 'Run Preview and resolve all issues before applying.',
          'Transfer / Move',
          { icon: 'warning' }
        );
        return;
      }
      if (state.previewStale || state.lastPreviewHash !== preview.previewHash) {
        await deps.uiAlert?.('Preview is stale. Run Preview again before applying.', 'Transfer / Move', { icon: 'warning' });
        markPreviewStale();
        return;
      }
      if (applyBtn) applyBtn.disabled = true;
      try {
        const applyRes = await postJson('/school/schedules/api/move-sessions/apply', {
          ...previewRequestBody(),
          previewHash: preview.previewHash
        });
        deps.hideBootstrapModal?.(document.getElementById('scheduleMoveSessionsModal'));
        const applyData = applyRes?.data || {};
        let refreshPromise = Promise.resolve();
        if (typeof deps.applyScheduleSessionChangesInView === 'function') {
          refreshPromise = deps.applyScheduleSessionChangesInView({
            removed: applyData.removedSessions || [],
            upsertRefs: applyData.upsertedSessions || [],
            showProgress: true
          }).catch(async () => {
            if (typeof deps.reloadLoadedSchedulePersons === 'function') {
              await deps.reloadLoadedSchedulePersons({ silent: true });
            } else {
              deps.refreshScheduleViewWithHolidays?.();
            }
          });
        } else if (typeof deps.reloadLoadedSchedulePersons === 'function') {
          refreshPromise = deps.reloadLoadedSchedulePersons({ silent: true });
        } else {
          deps.refreshScheduleViewWithHolidays?.();
        }
        await deps.uiAlert?.('Sessions and enrollments were moved.', 'Transfer / Move', { icon: 'success' });
        await refreshPromise;
      } finally {
        syncFooterButtons();
      }
    }

    function openWizard() {
      const ctx = selectionContext();
      if (ctx.error === 'mixed') {
        void deps.uiAlert?.('Clear staged session selections before moving saved sessions.', 'Transfer / Move', { icon: 'info' });
        return;
      }
      if (ctx.error === 'staged') {
        void deps.uiAlert?.('Save staged sessions before moving them.', 'Transfer / Move', { icon: 'info' });
        return;
      }
      if (ctx.error === 'mixed-class') {
        void deps.uiAlert?.('Select sessions from a single class.', 'Transfer / Move', { icon: 'info' });
        return;
      }
      if (ctx.error) {
        void deps.uiAlert?.('Select at least one saved class session.', 'Transfer / Move', { icon: 'info' });
        return;
      }
      state.classId = ctx.classId;
      state.sessions = ctx.sessions;
      state.targetClassId = '';
      state.targetClassTitle = '';
      state.preview = null;
      state.previewStale = true;
      state.lastPreviewHash = '';
      setMoveStartTimeInput(defaultStartTimeFromSessions(ctx.sessions));
      renderClassStep(null);
      setAlert('scheduleMovePreviewBlockers', [], 'danger');
      setAlert('scheduleMovePreviewWarnings', [], 'warning');
      const readyEl = document.getElementById('scheduleMovePreviewReady');
      if (readyEl) readyEl.classList.add('d-none');
      const planSummary = document.getElementById('scheduleMoveSessionPlanSummary');
      if (planSummary) planSummary.textContent = '';
      const enrollWrap = document.getElementById('scheduleMoveSummaryEnrollments');
      if (enrollWrap) enrollWrap.innerHTML = '';
      showStep('class');
      deps.showBootstrapModal?.(document.getElementById('scheduleMoveSessionsModal'));
    }

    document.getElementById('btn_scheduleMovePickClass')?.addEventListener('click', () => openClassPicker());
    document.getElementById('btn_scheduleMoveNext')?.addEventListener('click', () => { void goToSummary(); });
    document.getElementById('btn_scheduleMovePreview')?.addEventListener('click', () => { void runPreview(); });
    document.getElementById('btn_scheduleMoveApply')?.addEventListener('click', () => { void applyMove(); });
    document.getElementById('btn_scheduleMoveBack')?.addEventListener('click', () => {
      if (state.step === 'preview') {
        showStep('summary');
        return;
      }
      if (state.step === 'summary') showStep('class');
    });
    document.getElementById('scheduleMoveStartTime')?.addEventListener('change', () => markPreviewStale());

    deps.bindMoveSessionsRail?.(openWizard);
  }

  global.installMasterScheduleMoveSessions = installMasterScheduleMoveSessions;
})(typeof window !== 'undefined' ? window : global);