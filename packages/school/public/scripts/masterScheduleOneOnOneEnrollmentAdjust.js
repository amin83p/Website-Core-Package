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
      shiftForm: null,
      shiftUserEdited: false,
      shiftPreviewSettingsKey: '',
      shiftApplyLoadingToken: null,
      transferPreview: null,
      transferPreviewStale: true,
      transferPreviewBusy: false,
      transferApplyBusy: false,
      transferApplyLoadingToken: null,
      teacherPersonId: '',
      teacherLabel: '',
      targetClassId: '',
      targetClassTitle: '',
      targetClassAllowedProgramIds: [],
      targetClassAllowedProgramLabels: [],
      targetClassProgramName: '',
      deletePreview: null,
      deleteApplyBusy: false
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

    function clearTransferPreviewFeedback() {
      qs('scheduleOneOnOneAdjustTransferFeedback')?.classList.add('d-none');
      const body = qs('scheduleOneOnOneAdjustTransferFeedbackBody');
      if (body) body.innerHTML = '';
    }

    function transferFeedbackRowHtml(kind, message) {
      const icon = kind === 'danger' ? 'bi-exclamation-octagon-fill'
        : (kind === 'success' ? 'bi-check-circle-fill'
          : (kind === 'info' ? 'bi-info-circle-fill' : 'bi-exclamation-triangle-fill'));
      return `<div class="schedule-one-on-one-adjust-transfer-feedback-row schedule-one-on-one-adjust-transfer-feedback-row--${kind}">
        <span class="schedule-one-on-one-adjust-transfer-feedback-icon" aria-hidden="true"><i class="bi ${icon}"></i></span>
        <span class="schedule-one-on-one-adjust-transfer-feedback-text">${escapeHtml(message)}</span>
      </div>`;
    }

    const TRANSFER_PREVIEW_BTN_BACK = 'Back to transfer';
    const TRANSFER_PREVIEW_BTN_REVIEW = 'Review sessions';

    function buildTransferPreviewFeedbackMarkup(preview = {}, options = {}) {
      const context = clean(options.context) || 'panel';
      const blockers = Array.isArray(preview.blockers) ? preview.blockers : [];
      const notices = Array.isArray(preview.notices) ? preview.notices : [];
      const canContinue = preview.canContinue === true;
      const rows = [];
      blockers.forEach((row) => {
        const msg = typeof row === 'string' ? row : (row.message || '');
        if (msg) rows.push(transferFeedbackRowHtml('danger', msg));
      });
      notices.forEach((row) => {
        const msg = typeof row === 'string' ? row : (row.message || '');
        if (!msg) return;
        const code = typeof row === 'object' ? clean(row.code) : '';
        const kind = code === 'SOURCE_SESSIONS_RETAINED' ? 'info' : 'notice';
        rows.push(transferFeedbackRowHtml(kind, msg));
      });
      if (canContinue) {
        const hint = context === 'modal'
          ? 'Change the move date or apply the transfer from the adjust modal, or choose <strong>Review sessions</strong> to open the calendar.'
          : 'Use <strong>Review sessions</strong> in the footer to open the calendar again.';
        rows.push(`<div class="schedule-one-on-one-adjust-transfer-feedback-ready">
          ${transferFeedbackRowHtml('success', 'Preview passed. You can apply the transfer.')}
          <p class="schedule-one-on-one-adjust-transfer-feedback-hint mb-0">${hint}</p>
        </div>`);
      }
      return rows.join('');
    }

    function renderTransferPreviewFeedback(preview = {}) {
      const panel = qs('scheduleOneOnOneAdjustTransferFeedback');
      const body = qs('scheduleOneOnOneAdjustTransferFeedbackBody');
      if (!panel || !body) return;
      const markup = buildTransferPreviewFeedbackMarkup(preview, { context: 'panel' });
      if (!markup) {
        clearTransferPreviewFeedback();
        return;
      }
      panel.classList.remove('d-none');
      body.innerHTML = markup;
    }

    function transferPreviewEventCount(preview) {
      const scope = state.scope;
      if (!scope || !preview) return 0;
      const payload = transferPreviewCalendarPayload(scope, preview);
      return payload.sessionsToCreate?.length || 0;
    }

    function messageModalApi() {
      const g = typeof global !== 'undefined' ? global : window;
      if (typeof deps.showMessageModal === 'function') return deps.showMessageModal.bind(deps);
      if (typeof g.showMessageModal === 'function') return g.showMessageModal.bind(g);
      return null;
    }

    function transferPickerProgramId(scope) {
      return clean(scope?.transferClassPickerProgramId || scope?.enrollmentProgramId);
    }

    function programLabelFromScope(scope, labelField, idField) {
      const label = clean(scope?.[labelField]);
      if (label) return label;
      return 'Unknown program';
    }

    function formatProgramLabelList(labels = []) {
      const list = (Array.isArray(labels) ? labels : []).map((row) => clean(row)).filter(Boolean);
      return list.length ? list.join('; ') : '';
    }

    function targetClassAllowedProgramDisplay() {
      const fromLabels = formatProgramLabelList(state.targetClassAllowedProgramLabels);
      if (fromLabels) return fromLabels;
      const name = clean(state.targetClassProgramName);
      if (name) return `${name} — Any term`;
      const fromScope = formatProgramLabelList(state.scope?.sourceClassAllowedProgramLabels);
      return fromScope || '—';
    }

    function buildTransferApplyErrorMarkup(error, scope) {
      const msg = clean(error?.message);
      if (!msg) return '';
      const isProgramReg = /program registration/i.test(msg) && /(match|term|rolling enrollment)/i.test(msg);
      if (!isProgramReg) {
        return transferFeedbackRowHtml('danger', msg);
      }
      const student = escapeHtml(scope?.studentLabel || 'Student');
      const onRecordProgram = escapeHtml(programLabelFromScope(scope, 'enrollmentProgramLabel', 'enrollmentProgramId'));
      const operationalProgram = escapeHtml(
        clean(scope?.transferClassPickerProgramLabel)
          || programLabelFromScope(scope, 'enrollmentProgramLabel', 'enrollmentProgramId')
      );
      const sourceClassPrograms = escapeHtml(formatProgramLabelList(scope?.sourceClassAllowedProgramLabels) || '—');
      const targetClass = escapeHtml(state.targetClassTitle || state.targetClassId || 'Target class');
      const targetPrograms = escapeHtml(targetClassAllowedProgramDisplay());
      const linkedReg = escapeHtml(
        onRecordProgram !== 'Unknown program'
          ? `Yes — linked to ${onRecordProgram}`
          : 'No linked program on the enrollment record'
      );
      const matchProgramName = escapeHtml(operationalProgram);
      return `<div class="schedule-one-on-one-adjust-transfer-apply-error">
        ${transferFeedbackRowHtml('danger', msg)}
        <p class="small text-muted mb-2 mt-3"><strong>Why this appears</strong> — Transfer closes the enrollment on the source class and opens a new one on the target class. The system must confirm the student has an <em>approved program registration</em> (and term registration when the class requires it) that matches the target class’s allowed programs.</p>
        <table class="table table-sm table-bordered mb-2 schedule-one-on-one-adjust-transfer-apply-error-table">
          <tbody>
            <tr><th scope="row">Student</th><td>${student}</td></tr>
            <tr><th scope="row">Program on enrollment record</th><td>${onRecordProgram}</td></tr>
            <tr><th scope="row">Program used for class matching</th><td>${operationalProgram}</td></tr>
            <tr><th scope="row">Source class allowed programs</th><td>${sourceClassPrograms}</td></tr>
            <tr><th scope="row">Target class</th><td>${targetClass}</td></tr>
            <tr><th scope="row">Allowed programs on target</th><td>${targetPrograms}</td></tr>
            <tr><th scope="row">Linked program registration</th><td>${linkedReg}</td></tr>
          </tbody>
        </table>
        <p class="small mb-0"><strong>What to do</strong> — In <strong>Rolling Enrollment</strong> on <em>${targetClass}</em>, register ${student} in <strong>${matchProgramName}</strong> (or another program listed under allowed programs on the target). If the enrollment still shows ${onRecordProgram} but the class uses ${operationalProgram}, update registrations so they match, then preview transfer again.</p>
      </div>`;
    }

    async function showTransferApplyErrorModal(error, scope) {
      const showModal = messageModalApi();
      const markup = buildTransferApplyErrorMarkup(error, scope);
      if (!markup) {
        await deps.uiAlert?.(error?.message || 'Unable to apply transfer.', 'Transfer', { icon: 'warning' });
        return;
      }
      if (!showModal) {
        await deps.uiAlert?.(error?.message || 'Unable to apply transfer.', 'Transfer', { icon: 'warning' });
        return;
      }
      await showModal({
        title: 'Transfer could not be completed',
        message: `<div class="schedule-one-on-one-adjust-transfer-feedback message-modal-transfer-feedback">${markup}</div>`,
        html: true,
        icon: 'error',
        size: 'lg',
        buttons: [{ text: 'OK', class: 'btn-primary' }]
      });
      await waitForNextPaint();
      syncScheduleModalUiAfterMessageModal();
    }

    async function showTransferPreviewOutcomeModal(preview = {}) {
      const showModal = messageModalApi();
      const blockers = Array.isArray(preview.blockers) ? preview.blockers : [];
      const canContinue = preview.canContinue === true;
      const hasCalendar = canContinue && transferPreviewEventCount(preview) > 0;
      const icon = blockers.length ? 'error' : (canContinue ? 'success' : 'warning');
      const title = blockers.length ? 'Transfer preview blocked'
        : (canContinue ? 'Transfer preview ready' : 'Transfer preview');
      const markup = buildTransferPreviewFeedbackMarkup(preview, { context: 'modal' });
      if (!markup) return;
      if (!showModal) {
        if (hasCalendar) void openTransferPreviewCalendarFromTransfer();
        return;
      }
      const buttons = (blockers.length || !canContinue)
        ? [{ text: 'OK', class: 'btn-primary' }]
        : [
          { text: TRANSFER_PREVIEW_BTN_BACK, class: 'btn-secondary btn-md' },
          ...(hasCalendar
            ? [{ text: TRANSFER_PREVIEW_BTN_REVIEW, class: 'btn-primary btn-md' }]
            : [{ text: 'OK', class: 'btn-primary btn-md' }])
        ];
      const choice = await showModal({
        title,
        message: `<div class="schedule-one-on-one-adjust-transfer-feedback message-modal-transfer-feedback">${markup}</div>`,
        html: true,
        icon,
        size: 'lg',
        buttons
      });
      const normalizedChoice = clean(choice).toLowerCase();
      const wantsReview = normalizedChoice === TRANSFER_PREVIEW_BTN_REVIEW.toLowerCase();
      await waitForNextPaint();
      syncScheduleModalUiAfterMessageModal();
      if (wantsReview && hasCalendar) {
        await waitForNextPaint();
        await openTransferPreviewCalendarFromTransfer();
      }
    }

    async function openTransferPreviewCalendarFromTransfer() {
      const scope = state.scope;
      const preview = state.transferPreview;
      if (!scope || !preview?.canContinue) return;
      const adjustModal = qs('scheduleOneOnOneEnrollmentAdjustModal');
      const payload = transferPreviewCalendarPayload(scope, preview);
      const eventCount = payload.sessionsToCreate?.length || 0;
      if (!eventCount) return;
      const calendarOptions = {
        ...payload,
        onClose: () => {
          if (state.scope !== scope || state.transferPreview !== preview) return;
          adjustModal?.addEventListener('shown.bs.modal', () => {
            qs('btn_scheduleOneOnOneAdjustTransferPreview')?.focus();
          }, { once: true });
          deps.showBootstrapModal?.(adjustModal);
        }
      };
      const runOpen = async () => {
        let opened = false;
        if (typeof deps.openSessionEnrollmentCalendar === 'function') {
          opened = await deps.openSessionEnrollmentCalendar(calendarOptions);
        } else {
          const { api, el } = getSessionEnrollmentCalendarApi();
          if (typeof api?.open === 'function' && el) {
            api.open(calendarOptions);
            opened = true;
          }
        }
        if (!opened) {
          deps.showBootstrapModal?.(adjustModal);
          await waitForNextPaint();
          syncScheduleModalUiAfterMessageModal();
          await deps.uiAlert?.('The session calendar is unavailable.', 'Transfer', { icon: 'warning' });
          syncScheduleModalUiAfterMessageModal();
        }
      };
      hideAdjustModalThen(() => { void runOpen(); });
    }

    function loadingApi() {
      const g = typeof global !== 'undefined' ? global : window;
      return {
        show: typeof deps.showLoading === 'function' ? deps.showLoading.bind(deps)
          : (typeof g.showLoading === 'function' ? g.showLoading.bind(g) : null),
        update: typeof deps.updateLoading === 'function' ? deps.updateLoading.bind(deps)
          : (typeof g.updateLoading === 'function' ? g.updateLoading.bind(g) : null),
        hide: typeof deps.hideLoading === 'function' ? deps.hideLoading.bind(deps)
          : (typeof g.hideLoading === 'function' ? g.hideLoading.bind(g) : null)
      };
    }

    function syncShiftApplyLoadingUi(progress = null, note = '') {
      const busy = state.shiftApplyBusy && state.mode === 'shift';
      const loading = qs('scheduleOneOnOneAdjustShiftApplyLoading');
      const content = qs('scheduleOneOnOneAdjustShiftContent');
      const previewLoading = qs('scheduleOneOnOneAdjustShiftPreviewLoading');
      const api = loadingApi();
      const useGlobal = busy && Boolean(api.show);
      if (previewLoading && busy) previewLoading.classList.add('d-none');
      loading?.classList.toggle('d-none', !busy || useGlobal);
      if (loading) loading.setAttribute('aria-busy', busy ? 'true' : 'false');
      content?.classList.toggle('d-none', busy || (state.shiftPreviewBusy && state.mode === 'shift'));
      const title = qs('scheduleOneOnOneAdjustShiftApplyLoadingTitle');
      const noteEl = qs('scheduleOneOnOneAdjustShiftApplyLoadingNote');
      const bar = qs('scheduleOneOnOneAdjustShiftApplyProgressBar');
      if (noteEl && note) noteEl.textContent = note;
      if (title && !note) title.textContent = 'Applying changes…';
      if (bar && progress != null && Number.isFinite(Number(progress))) {
        const pct = Math.max(0, Math.min(100, Math.round(Number(progress))));
        bar.style.width = `${pct}%`;
        bar.textContent = `${pct}%`;
        bar.setAttribute('aria-valuenow', String(pct));
      }
      const modalEl = qs('scheduleOneOnOneEnrollmentAdjustModal');
      if (modalEl) {
        modalEl.querySelectorAll('[data-bs-dismiss="modal"], .btn-close').forEach((el) => {
          el.toggleAttribute('disabled', busy);
        });
      }
    }

    function beginShiftApplyLoading() {
      const api = loadingApi();
      state.shiftApplyLoadingToken = null;
      if (api.show) {
        state.shiftApplyLoadingToken = api.show({
          title: 'Applying enrollment',
          note: 'Sending your changes to the server…',
          operation: 'Apply changes',
          progress: 10
        });
        syncShiftApplyLoadingUi(10, 'Sending your changes to the server…');
        return state.shiftApplyLoadingToken;
      }
      syncShiftApplyLoadingUi(10, 'Sending your changes to the server…');
      return null;
    }

    function bumpShiftApplyLoading(progress, note, operation) {
      const api = loadingApi();
      if (state.shiftApplyLoadingToken && api.update) {
        api.update({ progress, note, operation });
      }
      syncShiftApplyLoadingUi(progress, note);
    }

    function endShiftApplyLoading() {
      const api = loadingApi();
      if (state.shiftApplyLoadingToken && api.hide) api.hide(state.shiftApplyLoadingToken);
      state.shiftApplyLoadingToken = null;
      syncShiftApplyLoadingUi();
      syncShiftPreviewLoadingUi();
    }

    function setTransferModalBusy(busy) {
      const modalEl = qs('scheduleOneOnOneEnrollmentAdjustModal');
      if (!modalEl) return;
      modalEl.querySelectorAll('[data-bs-dismiss="modal"], .btn-close').forEach((el) => {
        el.toggleAttribute('disabled', busy);
      });
    }

    function beginTransferApplyLoading() {
      const api = loadingApi();
      state.transferApplyLoadingToken = null;
      if (api.show) {
        state.transferApplyLoadingToken = api.show({
          title: 'Applying transfer',
          note: 'Moving sessions and enrollment to the target class…',
          operation: 'Apply transfer',
          progress: 12
        });
      }
      setTransferModalBusy(true);
      return state.transferApplyLoadingToken;
    }

    function bumpTransferApplyLoading(progress, note, operation) {
      const api = loadingApi();
      if (state.transferApplyLoadingToken && api.update) {
        api.update({ progress, note, operation });
      }
    }

    function endTransferApplyLoading() {
      const api = loadingApi();
      if (state.transferApplyLoadingToken && api.hide) api.hide(state.transferApplyLoadingToken);
      state.transferApplyLoadingToken = null;
      setTransferModalBusy(false);
    }

    function syncShiftPreviewLoadingUi() {
      const busy = state.shiftPreviewBusy && state.mode === 'shift' && !state.shiftApplyBusy;
      const loading = qs('scheduleOneOnOneAdjustShiftPreviewLoading');
      const content = qs('scheduleOneOnOneAdjustShiftContent');
      loading?.classList.toggle('d-none', !busy);
      if (loading) loading.setAttribute('aria-busy', busy ? 'true' : 'false');
      if (!state.shiftApplyBusy) content?.classList.toggle('d-none', busy);

      const editBtn = qs('btn_scheduleOneOnOneAdjustEditShiftSettings');
      if (editBtn) editBtn.disabled = busy || state.shiftApplyBusy;
      const back = qs('btn_scheduleOneOnOneAdjustBackFromShift');
      if (back) back.disabled = busy || state.shiftApplyBusy;
    }

    function syncAdjustModeChrome() {
      const subtitle = qs('scheduleOneOnOneAdjustModeSubtitle');
      if (subtitle) {
        const copy = {
          scope: 'Review enrollment details and choose an action.',
          shift: 'Change the start date, schedule, and session plan.',
          transfer: 'Move this enrollment to another teacher or class.'
        };
        subtitle.textContent = copy[state.mode] || copy.scope;
      }
      qs('btn_scheduleOneOnOneAdjustBackFromShift')?.classList.toggle('d-none', state.mode !== 'shift');
      qs('btn_scheduleOneOnOneAdjustBackFromTransfer')?.classList.toggle('d-none', state.mode !== 'transfer');
    }

    function syncFooter() {
      const shiftPreviewBtn = qs('btn_scheduleOneOnOneAdjustShiftPreview');
      const shiftApplyBtn = qs('btn_scheduleOneOnOneAdjustShiftApply');
      const transferPreviewBtn = qs('btn_scheduleOneOnOneAdjustTransferPreview');
      const transferApplyBtn = qs('btn_scheduleOneOnOneAdjustTransferApply');
      const isShift = state.mode === 'shift';
      const isTransfer = state.mode === 'transfer';
      syncAdjustModeChrome();
      shiftPreviewBtn?.classList.toggle('d-none', !isShift);
      shiftApplyBtn?.classList.toggle('d-none', !isShift);
      transferPreviewBtn?.classList.toggle('d-none', !isTransfer);
      transferApplyBtn?.classList.toggle('d-none', !isTransfer);
      const applying = state.shiftApplyBusy;
      if (shiftPreviewBtn) {
        shiftPreviewBtn.disabled = state.shiftPreviewBusy || applying || !state.shiftForm;
        if (state.shiftPreviewBusy) shiftPreviewBtn.textContent = 'Preparing preview…';
        else if (state.shiftPreview?.blockers?.length) shiftPreviewBtn.textContent = 'Recheck and preview';
        else shiftPreviewBtn.textContent = 'Preview changes';
      }
      if (shiftApplyBtn) {
        shiftApplyBtn.disabled = !state.shiftPreview?.canContinue || !state.shiftPreview?.previewHash || applying;
        shiftApplyBtn.textContent = applying ? 'Applying…' : 'Approve and apply';
      }
      syncShiftPreviewLoadingUi();
      syncShiftApplyLoadingUi();
      if (transferPreviewBtn) {
        transferPreviewBtn.disabled = state.transferPreviewBusy || !transferFormReady();
        if (state.transferPreviewBusy) transferPreviewBtn.textContent = 'Preparing preview…';
        else if (state.transferPreview?.previewHash && !state.transferPreviewStale) {
          transferPreviewBtn.textContent = 'Review sessions';
        } else transferPreviewBtn.textContent = 'Preview transfer';
      }
      if (transferApplyBtn) {
        const ready = state.transferPreview?.canContinue && !state.transferPreviewStale
          && state.transferPreview?.previewHash;
        transferApplyBtn.disabled = !ready || state.transferPreviewBusy || state.transferApplyBusy;
        transferApplyBtn.textContent = state.transferApplyBusy ? 'Applying…' : 'Apply transfer';
      }
      syncTransferPreviewLoadingUi();
    }

    function syncTransferPreviewLoadingUi() {
      const busy = state.transferPreviewBusy && state.mode === 'transfer';
      const api = loadingApi();
      const useGlobal = busy && Boolean(api.show);
      const loading = qs('scheduleOneOnOneAdjustTransferPreviewLoading');
      const content = qs('scheduleOneOnOneAdjustTransferContent');
      loading?.classList.toggle('d-none', !busy || useGlobal);
      if (loading) loading.setAttribute('aria-busy', busy ? 'true' : 'false');
      content?.classList.toggle('d-none', busy);
    }

    function hideAdjustModalThen(fn) {
      const adjustModal = qs('scheduleOneOnOneEnrollmentAdjustModal');
      if (!adjustModal || typeof fn !== 'function') return;
      if (!adjustModal.classList.contains('show')) {
        fn();
        return;
      }
      adjustModal.addEventListener('hidden.bs.modal', () => fn(), { once: true });
      deps.hideBootstrapModal?.(adjustModal);
    }

    function getSessionEnrollmentCalendarApi() {
      const g = typeof window !== 'undefined' ? window : global;
      const api = g.SessionEnrollmentCalendarModal;
      let el = document.getElementById('sessionEnrollmentCalendarModal');
      if (el && g.SchoolModalStack?.mountModalToBody) g.SchoolModalStack.mountModalToBody(el);
      return { api, el };
    }

    function syncScheduleModalUiAfterMessageModal() {
      const g = typeof window !== 'undefined' ? window : global;
      const adjustModal = qs('scheduleOneOnOneEnrollmentAdjustModal');
      const shouldShowAdjust = state.mode === 'transfer' && Boolean(state.scope) && Boolean(adjustModal);
      if (shouldShowAdjust) {
        g.SchoolModalStack?.mountModalToBody?.(adjustModal);
        if (!adjustModal.classList.contains('show')) {
          deps.showBootstrapModal?.(adjustModal);
        } else if (g.SchoolModalStack?.raiseAboveOpenModals) {
          g.SchoolModalStack.raiseAboveOpenModals(adjustModal);
        }
      }
      const openCount = document.querySelectorAll('.modal.show').length;
      const backdrops = [...document.querySelectorAll('.modal-backdrop')];
      if (openCount === 0) {
        backdrops.forEach((bd) => bd.remove());
        document.body.classList.remove('modal-open');
        document.body.style.removeProperty('padding-right');
        document.body.style.removeProperty('overflow');
      } else if (backdrops.length > openCount) {
        let extra = backdrops.length - openCount;
        while (extra > 0) {
          document.querySelectorAll('.modal-backdrop')[0]?.remove();
          extra -= 1;
        }
      }
    }

    function waitForNextPaint() {
      return new Promise((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(resolve));
      });
    }

    function showMode(mode) {
      state.mode = mode;
      qs('scheduleOneOnOneAdjustScopePanel')?.classList.toggle('d-none', mode !== 'scope');
      qs('scheduleOneOnOneAdjustShiftPanel')?.classList.toggle('d-none', mode !== 'shift');
      qs('scheduleOneOnOneAdjustTransferPanel')?.classList.toggle('d-none', mode !== 'transfer');
      syncFooter();
    }

    function clearScopePanelDisplay() {
      const summary = qs('scheduleOneOnOneAdjustScopeSummary');
      if (summary) summary.innerHTML = '';
      const note = qs('scheduleOneOnOneAdjustScopeNote');
      if (note) note.textContent = '';
      qs('btn_scheduleOneOnOneAdjustViewSessions')?.setAttribute('disabled', 'disabled');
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
          <div class="schedule-one-on-one-adjust-hero-heading pb-2 mb-2">
            <h6 class="mb-1 schedule-one-on-one-adjust-student-name">${escapeHtml(scope.studentLabel)}</h6>
            <div class="schedule-one-on-one-adjust-hero-meta">${escapeHtml([scope.classTitle, scope.teacherName].filter(Boolean).join(' · '))}</div>
          </div>
          <dl class="row row-cols-1 row-cols-md-3 g-2 mb-0 schedule-one-on-one-adjust-stat-grid">
            ${fields.map(([label, value]) => `<div class="col"><dt class="schedule-one-on-one-adjust-stat-label">${label}</dt><dd class="schedule-one-on-one-adjust-stat-value mb-0">${escapeHtml(value)}</dd></div>`).join('')}
          </dl>`;
      }
      const viewSessionsBtn = qs('btn_scheduleOneOnOneAdjustViewSessions');
      if (viewSessionsBtn) viewSessionsBtn.disabled = !clean(scope.periodId);
      const canDeleteSessions = deps.canDeleteClassSessions === true;
      qs('scheduleOneOnOneAdjustDeleteCol')?.classList.toggle('d-none', !canDeleteSessions);
      const deleteBtn = qs('btn_scheduleOneOnOneAdjustDeleteEnrollment');
      if (deleteBtn) {
        deleteBtn.disabled = !canDeleteSessions || !clean(scope.periodId) || state.deleteApplyBusy;
      }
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

    function deletePreviewRequestBody(scope) {
      return {
        classId: scope.classId,
        sessionId: scope.sessionId,
        periodId: scope.periodId
      };
    }

    function enrollmentDeleteDateBounds(scope, sessions = []) {
      let startDate = clean(scope.enrollmentStartDate);
      let endDate = clean(scope.enrollmentEndDate);
      for (const row of sessions) {
        const date = clean(row.date);
        if (!date) continue;
        if (!startDate || date < startDate) startDate = date;
        if (!endDate || date > endDate) endDate = date;
      }
      return { startDate, endDate };
    }

    function buildEnrollmentDeleteReviewPanelHtml(preview) {
      const parts = [
        '<p class="small mb-2">This removes every enrollment-linked session in the review set and voids the enrollment period.</p>'
      ];
      const renderSummary = typeof deps.renderBulkSessionDeleteSummaryHtml === 'function'
        ? deps.renderBulkSessionDeleteSummaryHtml
        : deps.renderBulkSessionDeletePreviewHtml;
      if (typeof renderSummary === 'function') {
        parts.push(renderSummary(preview?.sessionDeletePlan));
      }
      const messages = []
        .concat(preview?.ambiguousBlockers || [])
        .concat(preview?.enrollmentBlockers || [])
        .concat(preview?.permissionBlockers || [])
        .map((row) => (typeof row === 'string' ? row : (row.message || row.label || '')))
        .filter(Boolean);
      if (messages.length) {
        parts.push('<div class="alert alert-danger small mb-0">'
          + messages.map((msg) => `<div>${escapeHtml(msg)}</div>`).join('')
          + '</div>');
      } else if (preview?.enrollmentEligibility?.canDelete === false) {
        const msg = clean(preview.enrollmentEligibility.blockReason || 'This enrollment cannot be deleted.');
        parts.push(`<div class="alert alert-danger small mb-0">${escapeHtml(msg)}</div>`);
      }
      return parts.join('');
    }

    function deleteReviewClockToken(row, kind) {
      const clockKey = kind === 'end' ? 'endTime' : 'startTime';
      const altKey = kind === 'end' ? 'end' : 'start';
      const clock = String(row?.[clockKey] || '').trim();
      const alt = String(row?.[altKey] || '').trim();
      if (clock && /^\d{1,2}:\d{2}/.test(clock)) return clock;
      if (alt && /^\d{1,2}:\d{2}/.test(alt)) return alt;
      return clock || alt;
    }

    function deleteReviewEventsFromPreview(scope, preview) {
      const sessions = Array.isArray(preview?.sessions) ? preview.sessions : [];
      const events = sessions.map((row) => ({
        ...row,
        classId: scope.classId,
        title: scope.classTitle,
        teacherName: scope.teacherName,
        soloStudentName: scope.studentLabel,
        isOneOnOneClass: true,
        isSessionDeletePreview: true,
        role: 'teacher',
        status: row.status,
        statusLabel: row.statusLabel,
        start: deleteReviewClockToken(row, 'start'),
        end: deleteReviewClockToken(row, 'end')
      }));
      return events;
    }

    function showEnrollmentDeleteReview(scope, preview) {
      const adjustModal = qs('scheduleOneOnOneEnrollmentAdjustModal');
      if (!adjustModal?.classList.contains('show')) return;
      const calendarModal = global.SessionEnrollmentCalendarModal;
      if (typeof calendarModal?.open !== 'function' || !qs('sessionEnrollmentCalendarModal')) {
        void deps.uiAlert?.('The session calendar is unavailable.', 'Adjust Enrollment', { icon: 'warning' });
        return;
      }
      const bounds = enrollmentDeleteDateBounds(scope, preview.sessions);
      const sessionDates = (Array.isArray(preview.sessions) ? preview.sessions : [])
        .map((row) => clean(row?.date))
        .filter(Boolean)
        .sort();
      const firstSessionDate = sessionDates[0] || bounds.startDate;
      const openReview = () => calendarModal.open({
        mode: 'scheduleReview',
        reviewKind: 'enrollment',
        enrollmentDeleteReview: true,
        viewPreset: 'fourWeeks',
        paddingWeeksBefore: 2,
        paddingWeeksAfter: 2,
        classId: scope.classId,
        classLabel: scope.classTitle,
        studentLabel: scope.studentLabel,
        startDate: bounds.startDate,
        endDate: bounds.endDate,
        anchorDate: firstSessionDate,
        existingEvents: deleteReviewEventsFromPreview(scope, preview),
        deleteReviewPanelHtml: buildEnrollmentDeleteReviewPanelHtml(preview),
        deleteCanConfirm: preview.canDelete === true,
        onEnrollmentDeleteConfirm: () => { void applyEnrollmentDelete(); },
        onClose: () => {
          if (state.scope !== scope || state.deletePreview !== preview) return;
          adjustModal.addEventListener('shown.bs.modal', () => {
            qs('btn_scheduleOneOnOneAdjustDeleteEnrollment')?.focus();
          }, { once: true });
          deps.showBootstrapModal?.(adjustModal);
        }
      });
      adjustModal.addEventListener('hidden.bs.modal', openReview, { once: true });
      deps.hideBootstrapModal?.(adjustModal);
      if (adjustModal.classList.contains('show')) adjustModal.removeEventListener('hidden.bs.modal', openReview);
    }

    async function runEnrollmentDeletePreview() {
      const scope = state.scope;
      if (!scope?.periodId) {
        await deps.uiAlert?.('Enrollment details are not loaded.', 'Delete enrollment', { icon: 'info' });
        return;
      }
      if (deps.canDeleteClassSessions !== true) {
        await deps.uiAlert?.('You do not have permission to delete class sessions.', 'Delete enrollment', { icon: 'warning' });
        return;
      }
      const adjustModal = qs('scheduleOneOnOneEnrollmentAdjustModal');
      const api = loadingApi();
      const token = api.show?.('Checking enrollment delete…');
      try {
        const res = await postJson('/school/schedules/api/one-on-one-enrollment/delete/preview', deletePreviewRequestBody(scope));
        const preview = res.data || null;
        state.deletePreview = preview;
        if (!preview) throw new Error('No delete preview was returned.');
        showEnrollmentDeleteReview(scope, preview);
      } catch (error) {
        if (adjustModal) deps.showBootstrapModal?.(adjustModal);
        await deps.uiAlert?.(error.message || 'Unable to preview enrollment delete.', 'Delete enrollment', { icon: 'warning' });
      } finally {
        if (token && api.hide) api.hide(token);
        if (state.scope) renderScope(state.scope);
      }
    }

    async function applyEnrollmentDelete() {
      const scope = state.scope;
      const preview = state.deletePreview;
      if (!scope || !preview?.previewHash || preview.canDelete !== true) return;
      if (state.deleteApplyBusy) return;
      state.deleteApplyBusy = true;
      const confirmBtn = qs('btn_sessionEnrollmentDeleteReviewConfirm');
      if (confirmBtn) confirmBtn.disabled = true;
      const api = loadingApi();
      const token = api.show?.('Deleting enrollment and sessions…');
      try {
        const result = await postJson('/school/schedules/api/one-on-one-enrollment/delete/apply', {
          ...deletePreviewRequestBody(scope),
          previewHash: preview.previewHash,
          confirmed: true
        });
        state.deletePreview = null;
        deps.hideBootstrapModal?.(qs('sessionEnrollmentCalendarModal'));
        deps.hideBootstrapModal?.(qs('scheduleOneOnOneEnrollmentAdjustModal'));
        const data = result.data || {};
        const classId = clean(scope.classId);
        const removed = (Array.isArray(data.deletedSessions) ? data.deletedSessions : []).map((row) => ({
          classId,
          sessionId: clean(row.sessionId),
          date: clean(row.date || row.sessionDate)
        })).filter((row) => row.sessionId);
        if (typeof deps.applyScheduleSessionChangesInView === 'function') {
          await deps.applyScheduleSessionChangesInView({
            removed,
            showProgress: true
          }).catch(() => deps.refreshScheduleViewWithHolidays?.());
        } else {
          deps.refreshScheduleViewWithHolidays?.();
        }
        await deps.uiAlert?.('Enrollment and linked sessions were deleted.', 'Delete enrollment', { icon: 'success' });
      } catch (error) {
        await deps.uiAlert?.(error.message || 'Unable to delete enrollment.', 'Delete enrollment', { icon: 'warning' });
        if (preview?.canDelete === true) {
          const confirm = qs('btn_sessionEnrollmentDeleteReviewConfirm');
          if (confirm) confirm.disabled = false;
        }
      } finally {
        state.deleteApplyBusy = false;
        if (token && api.hide) api.hide(token);
        if (state.scope) renderScope(state.scope);
      }
    }

    function showEnrollmentSessions() {
      const scope = state.scope;
      const periodId = clean(scope?.periodId);
      if (!periodId) return;
      const modalEl = qs('scheduleOneOnOneEnrollmentAdjustModal');
      if (!modalEl?.classList.contains('show')) return;
      const calendarModal = global.SessionEnrollmentCalendarModal;
      if (typeof calendarModal?.open !== 'function' || !qs('sessionEnrollmentCalendarModal')) {
        void deps.uiAlert?.('The session calendar is unavailable.', 'Adjust Enrollment', { icon: 'warning' });
        return;
      }
      const openManage = () => calendarModal.open({
        mode: 'manageEnrollmentSessions',
        periodId,
        classId: scope.classId,
        classLabel: scope.classTitle,
        studentId: scope.studentId,
        studentLabel: scope.studentLabel,
        startDate: scope.enrollmentStartDate,
        endDate: scope.enrollmentEndDate,
        cycleEndDate: scope.cycleEndDate || scope.enrollmentEndDate,
        targetSessionCount: Number(scope.targetSessionCount || 0),
        targetHours: Number(scope.targetHours || 0),
        anchorDate: scope.sessionDate || scope.enrollmentStartDate,
        onMarksChanged: async () => {
          if (typeof deps.refreshScheduleViewWithHolidays === 'function') {
            await deps.refreshScheduleViewWithHolidays();
          } else if (typeof deps.applyScheduleSessionChangesInView === 'function') {
            await deps.applyScheduleSessionChangesInView({ showProgress: true });
          }
        },
        onClose: async () => {
          if (state.scope !== scope) return;
          try {
            const refreshed = await loadScopeForEvent({
              classId: scope.classId,
              sessionId: scope.sessionId,
              id: scope.sessionId,
              date: scope.sessionDate
            });
            if (refreshed) {
              state.scope = refreshed;
              renderScope(refreshed);
            }
          } catch (_) { /* keep prior scope */ }
          modalEl.addEventListener('shown.bs.modal', () => qs('btn_scheduleOneOnOneAdjustViewSessions')?.focus(), { once: true });
          deps.showBootstrapModal?.(modalEl);
        }
      });
      modalEl.addEventListener('hidden.bs.modal', openManage, { once: true });
      deps.hideBootstrapModal?.(modalEl);
      if (modalEl.classList.contains('show')) modalEl.removeEventListener('hidden.bs.modal', openManage);
    }

    function resetShiftPreview(opts = {}) {
      state.shiftRequestId += 1;
      state.shiftPreview = null;
      if (!opts.preserveBusy) state.shiftPreviewBusy = false;
      setAlert('scheduleOneOnOneAdjustShiftBlockers', [], 'danger');
      state.shiftPreviewSettingsKey = '';
      qs('scheduleOneOnOneAdjustShiftPreviewOutcome')?.classList.add('d-none');
      const outcomeBody = qs('scheduleOneOnOneAdjustShiftPreviewOutcomeBody');
      if (outcomeBody) outcomeBody.innerHTML = '';
      qs('scheduleOneOnOneAdjustShiftPreviewHint')?.classList.add('d-none');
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
            qs('btn_scheduleOneOnOneAdjustShiftPreview')?.focus();
          }, { once: true });
          deps.showBootstrapModal?.(adjustModal);
        }
      });
      adjustModal.addEventListener('hidden.bs.modal', openPreview, { once: true });
      deps.hideBootstrapModal?.(adjustModal);
      if (adjustModal.classList.contains('show')) adjustModal.removeEventListener('hidden.bs.modal', openPreview);
    }

    function stageModal() {
      return deps.sessionEnrollmentStageModal || global.SessionEnrollmentStageModal;
    }

    function enrollmentCapPrefillFromScope(scope) {
      const defaults = scope.scheduleDefaults || {};
      const durationHours = (Number(defaults.durationMinutes) || 60) / 60;
      if (scope.targetSessionCount) {
        return {
          enrollmentCapMode: 'session_cap',
          targetSessionCount: scope.targetSessionCount,
          startDate: scope.enrollmentStartDate,
          durationHours
        };
      }
      if (scope.targetHours) {
        return {
          enrollmentCapMode: 'hour_cap',
          targetHours: scope.targetHours,
          endDate: scope.enrollmentEndDate,
          startDate: scope.enrollmentStartDate,
          durationHours
        };
      }
      return {
        enrollmentCapMode: 'date_window',
        endDate: scope.enrollmentEndDate,
        throughDate: scope.enrollmentEndDate,
        startDate: scope.enrollmentStartDate,
        durationHours
      };
    }

    function shiftFormFromScope(scope) {
      const defaults = scope.scheduleDefaults || {};
      const durationHours = (Number(defaults.durationMinutes) || 60) / 60;
      const prefill = enrollmentCapPrefillFromScope(scope);
      let limitMode = 'count';
      let count = Number(scope.targetSessionCount) || 4;
      let throughDate = clean(scope.enrollmentEndDate);
      if (prefill.enrollmentCapMode === 'date_window') {
        limitMode = 'throughDate';
      } else if (prefill.enrollmentCapMode === 'hour_cap') {
        if (throughDate) limitMode = 'throughDate';
        else count = Math.max(1, Math.ceil(Number(scope.targetHours || 1) / durationHours));
      }
      return {
        startDate: clean(scope.enrollmentStartDate),
        startTime24: clean(defaults.startTime) || '09:00',
        durationHours,
        weekdays: Array.isArray(defaults.weekdays) ? defaults.weekdays.slice() : [1, 2, 3, 4],
        limitMode,
        count,
        throughDate,
        skipHolidays: true
      };
    }

    function mapShiftFormToApi(scope, form) {
      const capType = form.limitMode === 'throughDate' ? 'date' : 'sessions';
      const capValue = capType === 'date' ? clean(form.throughDate) : String(form.count);
      return {
        classId: scope.classId,
        periodId: scope.periodId,
        anchorSessionId: scope.sessionId,
        newStartDate: clean(form.startDate),
        startTime: clean(form.startTime24),
        durationMinutes: Math.max(1, Math.round(Number(form.durationHours || 1) * 60)),
        weekdays: form.weekdays,
        cap: { type: capType, value: capValue },
        skipHolidays: form.skipHolidays !== false
      };
    }

    function formatDurationLabel(hours) {
      const n = Number(hours);
      if (!Number.isFinite(n) || n <= 0) return '—';
      const whole = Math.floor(n);
      const mins = Math.round((n - whole) * 60);
      if (mins === 0) return whole === 1 ? '1 hour' : `${whole} hours`;
      const hr = whole ? (whole === 1 ? '1 hr' : `${whole} hrs`) : '';
      return [hr, `${mins} min`].filter(Boolean).join(' ');
    }

    function formatTimeLabel(time24) {
      const raw = clean(time24);
      const match = raw.match(/^(\d{1,2}):(\d{2})/);
      if (!match) return raw || '—';
      let hour = Number(match[1]);
      const min = match[2];
      const suffix = hour >= 12 ? 'PM' : 'AM';
      hour = hour % 12 || 12;
      return min === '00' ? `${hour} ${suffix}` : `${hour}:${min} ${suffix}`;
    }

    function formatWeekdaysLabel(weekdays) {
      const labels = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
      return [...(weekdays || [])].map(Number).sort((a, b) => a - b).map((d) => labels[d]).filter(Boolean).join(', ') || 'None';
    }

    function formatEnrollmentLengthLabel(form) {
      if (!form) return '—';
      if (form.limitMode === 'throughDate') return `Through ${formatDate(form.throughDate)}`;
      const count = Number(form.count) || 0;
      return `${count} session${count === 1 ? '' : 's'}`;
    }

    function enrollmentLengthKey(form) {
      if (!form) return '';
      return form.limitMode === 'throughDate' ? `date:${clean(form.throughDate)}` : `count:${form.count}`;
    }

    function weekdaysEqual(a, b) {
      const left = [...(a || [])].map(Number).sort((x, y) => x - y).join(',');
      const right = [...(b || [])].map(Number).sort((x, y) => x - y).join(',');
      return left === right;
    }

    function shiftFormsDiffer(saved, proposed) {
      if (!saved || !proposed) return false;
      return clean(saved.startDate) !== clean(proposed.startDate)
        || clean(saved.startTime24) !== clean(proposed.startTime24)
        || Number(saved.durationHours) !== Number(proposed.durationHours)
        || !weekdaysEqual(saved.weekdays, proposed.weekdays)
        || enrollmentLengthKey(saved) !== enrollmentLengthKey(proposed)
        || Boolean(saved.skipHolidays) !== Boolean(proposed.skipHolidays);
    }

    function renderShiftField(label, value, changed = false) {
      return `<div class="schedule-one-on-one-shift-field${changed ? ' is-changed' : ''}">
        <dt class="schedule-one-on-one-shift-field-label">${escapeHtml(label)}</dt>
        <dd class="schedule-one-on-one-shift-field-value mb-0">${escapeHtml(value)}${changed ? ' <span class="badge rounded-pill text-bg-primary-subtle text-primary ms-1">Changed</span>' : ''}</dd>
      </div>`;
    }

    function renderShiftSettingsDl(form, baseline) {
      const mark = Boolean(baseline);
      return [
        '<dl class="schedule-one-on-one-shift-settings mb-0">',
        renderShiftField('Start date', formatDate(form.startDate), mark && clean(form.startDate) !== clean(baseline.startDate)),
        renderShiftField('Start time', formatTimeLabel(form.startTime24), mark && clean(form.startTime24) !== clean(baseline.startTime24)),
        renderShiftField('Session length', formatDurationLabel(form.durationHours), mark && Number(form.durationHours) !== Number(baseline.durationHours)),
        renderShiftField('Weekdays', formatWeekdaysLabel(form.weekdays), mark && !weekdaysEqual(form.weekdays, baseline.weekdays)),
        renderShiftField('Enrollment cap', formatEnrollmentLengthLabel(form), mark && enrollmentLengthKey(form) !== enrollmentLengthKey(baseline)),
        renderShiftField('Skip holidays', form.skipHolidays !== false ? 'Yes' : 'No', mark && Boolean(form.skipHolidays) !== Boolean(baseline.skipHolidays)),
        '</dl>'
      ].join('');
    }

    function savedEnrollmentCapLabel(scope, form) {
      if (scope?.targetSessionCount) return `${scope.targetSessionCount} sessions`;
      if (scope?.targetHours) return `${scope.targetHours} hours`;
      return formatEnrollmentLengthLabel(form);
    }

    function renderSavedShiftPanel(scope, savedForm) {
      const inPlan = Array.isArray(scope.sessionsInScope) ? scope.sessionsInScope.length : 0;
      const end = scope.enrollmentEndDate ? formatDate(scope.enrollmentEndDate) : 'Open';
      const displayForm = {
        ...savedForm,
        startDate: scope.enrollmentStartDate || savedForm.startDate,
        throughDate: scope.enrollmentEndDate || savedForm.throughDate,
        limitMode: scope.targetSessionCount ? 'count' : (scope.enrollmentEndDate ? 'throughDate' : savedForm.limitMode),
        count: scope.targetSessionCount || savedForm.count
      };
      return [
        renderShiftSettingsDl(displayForm),
        '<hr class="my-2 opacity-25">',
        '<dl class="schedule-one-on-one-shift-settings mb-0">',
        renderShiftField('Sessions in saved plan', `${inPlan} session${inPlan === 1 ? '' : 's'}`),
        renderShiftField('Enrollment dates', `${formatDate(scope.enrollmentStartDate)} → ${end}`),
        renderShiftField('Saved cap', savedEnrollmentCapLabel(scope, savedForm)),
        '</dl>'
      ].join('');
    }

    function requestedCapLabel(form) {
      if (!form) return '—';
      if (form.limitMode === 'throughDate') return `Through ${formatDate(form.throughDate)}`;
      const count = Number(form.count) || 0;
      return `${count} session${count === 1 ? '' : 's'}`;
    }

    function requestedSessionCount(form) {
      if (!form || form.limitMode === 'throughDate') return null;
      const count = Number(form.count);
      return Number.isFinite(count) && count > 0 ? count : null;
    }

    function previewActionStats(preview) {
      const actions = preview?.actions || [];
      const unchanged = actions.filter(({ action }) => action === 'keep').length;
      const rescheduled = actions.filter(({ action }) => action === 'reschedule').length;
      const staged = actions.filter(({ action }) => action === 'add').length;
      const removed = actions.filter(({ action }) => action === 'delete').length;
      const total = unchanged + rescheduled + staged;
      return { unchanged, rescheduled, staged, removed, total };
    }

    function refreshShiftPanelUi() {
      const scope = state.scope;
      const proposed = state.shiftForm;
      const saved = scope ? shiftFormFromScope(scope) : null;
      const empty = qs('scheduleOneOnOneAdjustShiftDraftEmpty');
      const panels = qs('scheduleOneOnOneAdjustShiftPanels');
      const savedPanel = qs('scheduleOneOnOneAdjustShiftSavedPanel');
      const proposedPanel = qs('scheduleOneOnOneAdjustShiftProposedPanel');
      const hasComparison = Boolean(proposed) && Boolean(saved)
        && (state.shiftUserEdited || Boolean(state.shiftPreview));
      empty?.classList.toggle('d-none', hasComparison);
      panels?.classList.toggle('d-none', !hasComparison);
      if (!hasComparison) {
        if (savedPanel) savedPanel.innerHTML = '';
        if (proposedPanel) proposedPanel.innerHTML = '';
        return;
      }
      if (savedPanel && scope) savedPanel.innerHTML = renderSavedShiftPanel(scope, saved);
      if (proposedPanel) {
        proposedPanel.innerHTML = [
          renderShiftSettingsDl(proposed, saved),
          '<hr class="my-2 opacity-25">',
          `<p class="mb-0"><span class="text-muted">Cap you chose:</span> <span class="fw-semibold">${escapeHtml(requestedCapLabel(proposed))}</span></p>`
        ].join('');
      }

    }

    function renderShiftPreviewOutcome(preview) {
      const form = state.shiftForm;
      const stats = previewActionStats(preview);
      const requested = requestedSessionCount(form);
      const planned = Number(preview.plannedCount);
      const capMismatch = requested != null && (
        (Number.isFinite(planned) && planned !== requested)
        || stats.total !== requested
      );
      const rows = [];
      if (requested != null) {
        rows.push(['You requested', `${requested} session${requested === 1 ? '' : 's'}`]);
      } else if (form?.limitMode === 'throughDate') {
        rows.push(['You requested', requestedCapLabel(form)]);
      }
      rows.push(
        ['Unchanged from saved plan', `${stats.unchanged} session${stats.unchanged === 1 ? '' : 's'}`],
        ['Rescheduled', `${stats.rescheduled} session${stats.rescheduled === 1 ? '' : 's'}`],
        ['New sessions staged', `${stats.staged} session${stats.staged === 1 ? '' : 's'}`],
        ['Removed', `${stats.removed} session${stats.removed === 1 ? '' : 's'}`],
        ['Total in new plan', `${stats.total} session${stats.total === 1 ? '' : 's'}`],
        ['Countable toward cap', `${preview.plannedCount ?? '—'} session${Number(preview.plannedCount) === 1 ? '' : 's'}`],
        ['Planned hours', `${preview.plannedHours ?? '—'}`],
        ['Date range', `${formatDate(preview.newStartDate)} → ${formatDate(preview.proposedEndDate)}`]
      );
      let mismatchHtml = '';
      if (capMismatch && requested != null) {
        if (stats.total !== requested) {
          mismatchHtml = `<p class="small text-warning mb-2"><i class="bi bi-exclamation-triangle me-1" aria-hidden="true"></i>You requested <strong>${requested}</strong> sessions, but this preview builds <strong>${stats.total}</strong> in the new plan. Adjust dates, weekdays, or cap.</p>`;
        } else if (Number.isFinite(planned) && planned !== requested) {
          mismatchHtml = `<p class="small text-warning mb-2"><i class="bi bi-exclamation-triangle me-1" aria-hidden="true"></i>You requested <strong>${requested}</strong> sessions. The plan has <strong>${stats.total}</strong> total, but only <strong>${planned}</strong> count toward the enrollment cap (some slots may be excluded).</p>`;
        }
      }
      return [
        mismatchHtml,
        '<dl class="row g-2 mb-0 schedule-one-on-one-shift-preview-stats">',
        ...rows.map(([label, value]) => (
          `<dt class="col-sm-5 text-muted">${escapeHtml(label)}</dt><dd class="col-sm-7 mb-0 fw-semibold">${escapeHtml(value)}</dd>`
        )),
        '</dl>'
      ].join('');
    }

    function populateShiftSettings(scope) {
      state.shiftForm = shiftFormFromScope(scope);
      state.shiftUserEdited = false;
      refreshShiftPanelUi();
    }

    function readShiftSettings(scope) {
      if (!state.shiftForm) throw new Error('Open schedule settings and preview changes first.');
      return mapShiftFormToApi(scope, state.shiftForm);
    }

    function shiftPreviewSettingsKey(scope) {
      try {
        return JSON.stringify(readShiftSettings(scope));
      } catch {
        return '';
      }
    }

    function shiftWeekPreviewVisible(preview) {
      return (preview?.actions || []).some(({ action }) => action !== 'delete');
    }

    function canReopenShiftWeekPreview() {
      const scope = state.scope;
      if (!scope || state.shiftPreviewBusy || !state.shiftPreview) return false;
      if (!shiftWeekPreviewVisible(state.shiftPreview)) return false;
      return state.shiftPreviewSettingsKey === shiftPreviewSettingsKey(scope);
    }

    function handleShiftPreviewClick() {
      if (canReopenShiftWeekPreview()) {
        showShiftPreviewSessions();
        return;
      }
      void runShiftPreview();
    }

    function openShiftStageModal() {
      const scope = state.scope;
      const api = stageModal();
      if (!scope || !api?.open) {
        void deps.uiAlert?.('Schedule settings are unavailable.', 'Adjust Enrollment', { icon: 'warning' });
        return;
      }
      const form = state.shiftForm || shiftFormFromScope(scope);
      const adjustModalEl = qs('scheduleOneOnOneEnrollmentAdjustModal');
      const restoreAdjustModal = () => {
        if (state.mode !== 'shift' || !adjustModalEl) return;
        deps.showBootstrapModal?.(adjustModalEl);
      };

      if (adjustModalEl?.classList.contains('show')) {
        deps.hideBootstrapModal?.(adjustModalEl);
      }
      api.open({
        purpose: 'enrollmentShift',
        title: 'Adjust start date and sessions',
        primaryLabel: 'Preview changes',
        contextHtml: escapeHtml([scope.studentLabel, scope.classTitle].filter(Boolean).join(' · ')),
        date: form.startDate,
        startDate: form.startDate,
        startTime24: form.startTime24,
        durationHours: form.durationHours,
        weekdays: form.weekdays,
        count: form.count,
        limitMode: form.limitMode,
        throughDate: form.throughDate,
        skipHolidays: form.skipHolidays,
        dateMin: clean(scope.cycleStartDate),
        dateMax: clean(scope.cycleEndDate),
        prefill: state.shiftForm ? null : enrollmentCapPrefillFromScope(scope),
        skipClassMetadata: true,
        onDismiss: restoreAdjustModal,
        onPrimary: async (committed) => {
          state.shiftForm = committed;
          state.shiftUserEdited = true;
          refreshShiftPanelUi();
          api.hide();
          await runShiftPreview();
        }
      });
    }

    function transferSessionsDefaultStartDate(scope) {
      const clicked = clean(scope?.sessionDate);
      if (clicked) return clicked;
      const rows = Array.isArray(scope?.sessionsInScope) ? scope.sessionsInScope : [];
      const sid = clean(scope?.sessionId);
      if (sid) {
        const match = rows.find((row) => clean(row.sessionId) === sid);
        const matchDate = clean(match?.date);
        if (matchDate) return matchDate;
      }
      const first = clean(scope?.firstSessionInScope?.date);
      if (first) return first;
      return clean(scope?.enrollmentStartDate);
    }

    function normalizeTransferTimeInputValue(value) {
      const raw = clean(value);
      if (!raw) return '';
      const match = raw.match(/^(\d{1,2}):(\d{2})/);
      if (!match) return raw.slice(0, 5);
      return `${String(match[1]).padStart(2, '0')}:${match[2]}`;
    }

    function defaultTransferStartTime(scope, moveDate) {
      const move = clean(moveDate);
      const sessions = Array.isArray(scope?.sessionsInScope) ? scope.sessionsInScope : [];
      const afterMove = sessions
        .filter((row) => {
          const date = clean(row?.date);
          return date && (!move || date >= move);
        })
        .sort((left, right) => clean(left?.date).localeCompare(clean(right?.date)));
      const pickFrom = afterMove[0] || sessions[0];
      const fromSession = normalizeTransferTimeInputValue(pickFrom?.startTime || pickFrom?.start);
      if (fromSession) return fromSession;
      return normalizeTransferTimeInputValue(scope?.scheduleDefaults?.startTime);
    }

    function transferStartTimeInputValue() {
      return normalizeTransferTimeInputValue(qs('scheduleOneOnOneAdjustTransferStartTime')?.value);
    }

    function setTransferStartTimeFromScope(scope) {
      const input = qs('scheduleOneOnOneAdjustTransferStartTime');
      if (!input || !scope) return;
      const moveDate = clean(qs('scheduleOneOnOneAdjustTransferStartDate')?.value)
        || transferSessionsDefaultStartDate(scope);
      input.value = defaultTransferStartTime(scope, moveDate);
    }

    function transferFormReady() {
      const moveDate = clean(qs('scheduleOneOnOneAdjustTransferStartDate')?.value);
      return Boolean(state.targetClassId && moveDate && transferStartTimeInputValue());
    }

    function setTransferStartDateFromScope(scope) {
      const transferStart = qs('scheduleOneOnOneAdjustTransferStartDate');
      if (transferStart && scope) {
        const value = transferSessionsDefaultStartDate(scope);
        transferStart.value = value;
      }
      setTransferStartTimeFromScope(scope);
    }

    function resetTransferState() {
      state.transferPreview = null;
      state.transferPreviewStale = true;
      state.transferPreviewBusy = false;
      state.teacherPersonId = '';
      state.teacherLabel = '';
      state.targetClassId = '';
      state.targetClassTitle = '';
      state.targetClassAllowedProgramIds = [];
      state.targetClassAllowedProgramLabels = [];
      state.targetClassProgramName = '';
      const teacherLabel = qs('scheduleOneOnOneAdjustTeacherLabel');
      const classLabel = qs('scheduleOneOnOneAdjustTargetClassLabel');
      if (teacherLabel) teacherLabel.textContent = 'No teacher selected';
      if (classLabel) classLabel.textContent = 'No class selected';
      qs('btn_scheduleOneOnOneAdjustPickTargetClass')?.setAttribute('disabled', 'disabled');
      const transferTime = qs('scheduleOneOnOneAdjustTransferStartTime');
      if (transferTime) transferTime.value = '';
      clearTransferPreviewFeedback();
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
      state.shiftForm = null;
      state.deletePreview = null;
      state.deleteApplyBusy = false;
      resetShiftPreview();
      resetTransferState();
      clearScopePanelDisplay();
      showMode('scope');
      qs('scheduleOneOnOneAdjustLoading')?.classList.remove('d-none');
      qs('scheduleOneOnOneAdjustScopePanel')?.classList.add('d-none');
      deps.showBootstrapModal?.(modalEl);
      let scopeLoadOk = false;
      try {
        const scope = await loadScopeForEvent(event);
        if (requestId !== state.scopeRequestId) return;
        state.scope = scope;
        renderScope(scope);
        populateShiftSettings(scope);
        setTransferStartDateFromScope(scope);
        scopeLoadOk = true;
      } catch (error) {
        if (requestId !== state.scopeRequestId) return;
        qs('scheduleOneOnOneAdjustScopePanel')?.classList.add('d-none');
        deps.hideBootstrapModal?.(modalEl);
        await deps.uiAlert?.(error.message || 'Unable to open enrollment adjustment.', 'One-on-one enrollment', { icon: 'warning' });
        return;
      } finally {
        if (requestId === state.scopeRequestId) {
          qs('scheduleOneOnOneAdjustLoading')?.classList.add('d-none');
          if (scopeLoadOk && state.scope) {
            qs('scheduleOneOnOneAdjustScopePanel')?.classList.remove('d-none');
          } else {
            qs('scheduleOneOnOneAdjustScopePanel')?.classList.add('d-none');
          }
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
      const hasWeekPreview = shiftWeekPreviewVisible(preview);
      const outcomeCard = qs('scheduleOneOnOneAdjustShiftPreviewOutcome');
      const outcomeBody = qs('scheduleOneOnOneAdjustShiftPreviewOutcomeBody');
      const showOutcome = Boolean(items.length) && !message;
      outcomeCard?.classList.toggle('d-none', !showOutcome);
      if (outcomeBody && showOutcome && preview) {
        outcomeBody.innerHTML = renderShiftPreviewOutcome(preview);

      } else if (outcomeBody && !showOutcome) {
        outcomeBody.innerHTML = '';
      }
      qs('scheduleOneOnOneAdjustShiftPreviewHint')?.classList.toggle('d-none', !hasWeekPreview || Boolean(blockers.length));
      refreshShiftPanelUi();

    }

    async function runShiftPreview() {
      const scope = state.scope;
      if (!scope || state.shiftApplyBusy || state.shiftPreviewBusy) return;
      state.shiftPreviewBusy = true;
      syncFooter();
      resetShiftPreview({ preserveBusy: true });
      const requestId = state.shiftRequestId;
      try {
        const res = await postJson('/school/schedules/api/one-on-one-enrollment/shift-start/preview', readShiftSettings(scope));
        if (requestId !== state.shiftRequestId) return;
        state.shiftPreview = res.data || null;
        state.shiftPreviewSettingsKey = shiftPreviewSettingsKey(scope);
        renderShiftPreview(state.shiftPreview);
        if (shiftWeekPreviewVisible(state.shiftPreview)) showShiftPreviewSessions();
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
      beginShiftApplyLoading();
      syncFooter();

      let applyUserMessage = null;
      let focusChooseShift = false;
      try {
        bumpShiftApplyLoading(25, 'Applying session and enrollment changes…', 'Apply changes');
        const result = await postJson('/school/schedules/api/one-on-one-enrollment/shift-start/apply', {
          ...readShiftSettings(scope), previewHash: preview.previewHash, confirmed: true
        });
        bumpShiftApplyLoading(60, 'Enrollment saved. Updating summary…', 'Update enrollment');
        if (state.scope === scope) {
          state.scope = result.data.scope;
          state.shiftUserEdited = false;
          resetShiftPreview();
          renderScope(state.scope);
          populateShiftSettings(state.scope);
          showMode('scope');
          focusChooseShift = true;
        }
        bumpShiftApplyLoading(82, 'Refreshing the schedule view…', 'Refresh schedule');
        try {
          if (typeof deps.reloadLoadedSchedulePersons === 'function') await deps.reloadLoadedSchedulePersons({ silent: true });
          else await deps.refreshScheduleViewWithHolidays?.();
        } catch (error) {
          console.warn('Schedule refresh failed after saving the enrollment', error);
        }
        bumpShiftApplyLoading(100, 'Complete', 'Complete');
        const warnings = result.data.warnings || [];
        applyUserMessage = warnings.length
          ? { text: warnings.join(' '), icon: 'warning' }
          : {
            text: 'The enrollment start date and sessions were saved successfully.',
            icon: 'success'
          };
      } catch (error) {
        if (state.scope === scope) {
          resetShiftPreview();
          if (error.preview?.canContinue === false) state.shiftPreview = error.preview;
          renderShiftPreview(error.preview, error.message || 'Unable to apply.');
        }
      } finally {
        state.shiftApplyBusy = false;
        endShiftApplyLoading();
        syncFooter();

      }
      if (applyUserMessage) {
        await deps.uiAlert?.(applyUserMessage.text, 'One-on-one enrollment', { icon: applyUserMessage.icon });

      }
      if (focusChooseShift) qs('btn_scheduleOneOnOneAdjustChooseShift')?.focus();
    }

    function openTeacherPicker() {
      if (!global.GenericPicker || !global.GenericPickerPresets?.teacher) {
        void deps.uiAlert?.('Teacher picker is unavailable.', 'Transfer', { icon: 'warning' });
        return;
      }
      global.GenericPicker.open(global.GenericPickerPresets.teacher({
        title: 'Select teacher',
        onSelect: (item) => {
          state.teacherPersonId = clean(item?.personId || item?.id);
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
      const rawItems = Array.isArray(data.items) ? data.items : [];
      return rawItems.filter((row) => {
        const id = clean(row?.id);
        const mode = clean(row?.registrationMode || row?.lifecycle?.registrationMode).toLowerCase();
        const cap = Number(row?.maxCapacity);
        if (!id || id === sourceClassId) return false;
        if (mode !== 'rolling' || cap !== 1) return false;
        return transferClassMatchesEnrollmentProgram(row, state.scope);
      });
    }

    function canCreateClassFromTemplateInTransfer() {
      let configAllows = false;
      try {
        const el = document.getElementById('masterScheduleViewerConfig');
        const cfg = el ? JSON.parse(el.textContent || '{}') : {};
        configAllows = cfg.canCreateClassFromTemplate === true;
      } catch (_) {
        configAllows = false;
      }
      return configAllows
        && typeof global.ClassCreateFromTemplateModal?.open === 'function'
        && Boolean(document.getElementById('classCreateFromTemplateModal'));
    }

    function transferPickerTermId(scope) {
      return clean(scope?.transferClassPickerTermId || scope?.enrollmentTermId);
    }

    function transferClassMatchesEnrollmentProgram(classItem, scope) {
      const allowed = Array.isArray(classItem?.allowedProgramIds) ? classItem.allowedProgramIds : [];
      const programId = transferPickerProgramId(scope);
      if (!allowed.length) return true;
      if (!programId) return false;
      return allowed.some((id) => clean(id) === programId);
    }

    async function promptCreateClassFromTemplate() {
      const modalApi = global.ClassCreateFromTemplateModal;
      if (!canCreateClassFromTemplateInTransfer() || !modalApi || typeof modalApi.open !== 'function') {
        const message = (() => {
          try {
            const el = document.getElementById('masterScheduleViewerConfig');
            const cfg = el ? JSON.parse(el.textContent || '{}') : {};
            if (cfg.canCreateClassFromTemplate !== true) {
              return 'Create class is not available in your current organization. Switch out of System/Global mode to a valid organization, or pick an existing class.';
            }
          } catch (_) { /* ignore */ }
          return 'Create class from template is not available on this page. Refresh the schedule page and try again.';
        })();
        await deps.uiAlert?.(message, 'Transfer', { icon: 'warning' });
        return null;
      }
      return new Promise((resolve) => {
        void modalApi.open({
          teacherPersonId: state.teacherPersonId,
          redirectOnSuccess: false,
          pickProgramFirst: true,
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
      const pickClass = (item) => {
        state.targetClassId = clean(item?.id);
        state.targetClassTitle = clean(item?.title || item?.label || state.targetClassId);
        state.targetClassAllowedProgramIds = Array.isArray(item?.allowedProgramIds)
          ? item.allowedProgramIds.map((id) => clean(id)).filter(Boolean)
          : [];
        state.targetClassAllowedProgramLabels = Array.isArray(item?.allowedProgramLabels)
          ? item.allowedProgramLabels.map((label) => clean(label)).filter(Boolean)
          : [];
        if (!state.targetClassAllowedProgramLabels.length) {
          const name = clean(item?.programName);
          if (name) state.targetClassAllowedProgramLabels = [`${name} — Any term`];
        }
        state.targetClassProgramName = clean(item?.programName);
        const labelEl = qs('scheduleOneOnOneAdjustTargetClassLabel');
        if (labelEl) labelEl.textContent = state.targetClassTitle || 'Class selected';
        state.transferPreviewStale = true;
        syncFooter();
      };
      const scope = state.scope;
      const requiredProgramId = transferPickerProgramId(scope);
      const requiredTermId = transferPickerTermId(scope);
      const sourceClassId = clean(scope?.classId);
      const subtitle = requiredProgramId
        ? 'Rolling one-on-one classes for this teacher that include this enrollment’s program.'
        : 'Rolling one-on-one classes for this teacher without program restrictions (enrollment has no program).';
      const openPicker = deps.openScheduleClassPickerForCallback;
      if (typeof openPicker === 'function' && document.getElementById('scheduleClassPickerModal')) {
        openPicker({
          title: 'Select target class',
          flowLabel: 'Transfer',
          instructorPersonId: state.teacherPersonId,
          instructorDisplayName: state.teacherLabel,
          requireLoadedSchedule: false,
          rollingOnly: true,
          oneOnOneOnly: true,
          excludeClassIds: sourceClassId ? [sourceClassId] : [],
          requiredProgramId,
          requiredTermId,
          allowCreateClass: true,
          subtitle,
          onClassPicked: (picked) => pickClass({
            id: picked?.id || picked?.classId,
            title: picked?.title || picked?.classLabel,
            allowedProgramIds: picked?.allowedProgramIds,
            allowedProgramLabels: picked?.allowedProgramLabels,
            programName: picked?.programName
          })
        });
        return;
      }
      let items = [];
      try {
        items = await fetchTeacherOneOnOneClasses();
      } catch (error) {
        await deps.uiAlert?.(error.message, 'Transfer', { icon: 'warning' });
        return;
      }
      if (!items.length) {
        if (!canCreateClassFromTemplateInTransfer()) {
          await deps.uiAlert?.(
            'No compatible rolling one-on-one classes were found for this teacher, and create class is not available in your current organization context.',
            'Transfer',
            { icon: 'info' }
          );
          return;
        }
        const proceed = typeof deps.uiConfirm === 'function'
          ? await deps.uiConfirm(
            'No compatible rolling one-on-one classes were found for this teacher. Create a class from template?',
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
      const moveDate = clean(qs('scheduleOneOnOneAdjustTransferStartDate')?.value);
      const byId = new Map(
        (Array.isArray(scope?.sessionsInScope) ? scope.sessionsInScope : [])
          .map((row) => [clean(row.sessionId), row])
      );
      const sessions = (Array.isArray(scope?.sessionIdsInScope) ? scope.sessionIdsInScope : [])
        .map((sessionId) => {
          const row = byId.get(clean(sessionId)) || {};
          return {
            sessionId: clean(sessionId),
            date: clean(row.date),
            start: clean(row.startTime || row.start),
            end: clean(row.endTime || row.end)
          };
        })
        .filter((row) => row.sessionId)
        .filter((row) => !moveDate || !row.date || row.date >= moveDate);
      return {
        classId: scope?.classId,
        periodId: scope?.periodId,
        targetClassId: state.targetClassId,
        targetEnrollmentStartDate: moveDate,
        startTime: transferStartTimeInputValue(),
        studentLabel: scope?.studentLabel,
        sessions
      };
    }

    function durationHoursFromClock(startTime, endTime) {
      const toMinutes = (value) => {
        const parts = clean(value).split(':');
        if (parts.length < 2) return NaN;
        return Number(parts[0]) * 60 + Number(parts[1]);
      };
      const start = toMinutes(startTime);
      const end = toMinutes(endTime);
      if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return 1;
      return (end - start) / 60;
    }

    function transferPreviewCalendarPayload(scope, preview) {
      const moveDate = clean(qs('scheduleOneOnOneAdjustTransferStartDate')?.value);
      const targetClassId = clean(state.targetClassId);
      const targetClassTitle = clean(state.targetClassTitle);
      const targetTeacherName = clean(preview?.summary?.targetTeacherName);
      const sessionPlans = Array.isArray(preview?.sessionPlans) ? preview.sessionPlans : [];
      const enrollmentValidityStartDate = clean(scope?.enrollmentStartDate);
      const enrollmentValidityEndDate = clean(scope?.enrollmentEndDate) || clean(scope?.cycleEndDate);
      const sessionsToCreate = [];
      for (const plan of sessionPlans) {
        const sourceId = clean(plan.sourceSessionId);
        const date = clean(plan.date);
        if (!sourceId || !date) continue;
        if (moveDate && date < moveDate) continue;
        const isReuse = clean(plan.action) === 'reuse';
        const sessionId = isReuse
          ? (clean(plan.targetSessionId) || `transfer-reuse-${sourceId}`)
          : `transfer-create-${sourceId}`;
        sessionsToCreate.push({
          sessionId,
          date,
          startTime: plan.startTime,
          endTime: plan.endTime,
          durationHours: durationHoursFromClock(plan.startTime, plan.endTime),
          classId: targetClassId,
          classLabel: targetClassTitle,
          teacherName: targetTeacherName || scope.teacherName,
          soloStudentName: scope.studentLabel,
          isOneOnOneClass: true,
          transferPreviewRole: isReuse ? 'target-reuse' : 'target-create'
        });
      }
      const targetLabel = targetClassTitle || 'the target class';
      const payload = {
        mode: 'scheduleReview',
        reviewKind: 'enrollment',
        enrollmentTransferPreview: true,
        partialAllClassesReview: false,
        classId: targetClassId || scope.classId,
        classLabel: targetClassTitle || scope.classTitle,
        studentLabel: scope.studentLabel,
        startDate: enrollmentValidityStartDate,
        endDate: enrollmentValidityEndDate,
        enrollmentValidityStartDate,
        enrollmentValidityEndDate,
        existingEvents: [],
        sessionsToCreate,
        transferPreviewHint: moveDate
          ? `Enrollment ${enrollmentValidityStartDate ? formatDate(enrollmentValidityStartDate) : ''}${enrollmentValidityEndDate ? ` – ${formatDate(enrollmentValidityEndDate)}` : ''}. Move date ${formatDate(moveDate)}. ${sessionsToCreate.length} highlighted session(s) transfer to ${targetLabel}.`
          : (sessionsToCreate.length
            ? `${sessionsToCreate.length} highlighted session(s) transfer to ${targetLabel} across this enrollment.`
            : '')
      };
      return payload;
    }

    function canReopenTransferPreviewCalendar() {
      return state.mode === 'transfer'
        && !state.transferPreviewBusy
        && state.transferPreview?.canContinue
        && state.transferPreview?.previewHash
        && !state.transferPreviewStale;
    }

    function handleTransferPreviewClick() {
      if (canReopenTransferPreviewCalendar()) {
        void openTransferPreviewCalendarFromTransfer();
        return;
      }
      void runTransferPreview();
    }

    async function runTransferPreview() {
      const scope = state.scope;
      if (!scope || !state.targetClassId) {
        await deps.uiAlert?.('Select a target class.', 'Transfer', { icon: 'info' });
        return;
      }
      if (!transferStartTimeInputValue()) {
        await deps.uiAlert?.('Class start time is required.', 'Transfer', { icon: 'info' });
        return;
      }
      state.transferPreviewStale = true;
      state.transferPreviewBusy = true;
      clearTransferPreviewFeedback();
      syncFooter();
      const api = loadingApi();
      const globalToken = api.show?.('Previewing transfer…');
      let previewForModal = null;
      try {
        const res = await postJson('/school/schedules/api/one-on-one-enrollment/transfer/preview', transferPreviewBody());
        state.transferPreview = res.data || null;
        state.transferPreviewStale = false;
        previewForModal = state.transferPreview;
        renderTransferPreviewFeedback(state.transferPreview);
      } catch (error) {
        previewForModal = { blockers: [{ message: error.message }] };
        renderTransferPreviewFeedback(previewForModal);
      } finally {
        state.transferPreviewBusy = false;
        if (globalToken && api.hide) api.hide(globalToken);
        syncFooter();
        if (previewForModal) await showTransferPreviewOutcomeModal(previewForModal);
      }
    }

    async function applyTransfer() {
      const preview = state.transferPreview;
      const scope = state.scope;
      if (!preview?.previewHash || state.transferPreviewStale || state.transferApplyBusy) return;
      state.transferApplyBusy = true;
      beginTransferApplyLoading();
      syncFooter();
      let successMessage = null;
      try {
        bumpTransferApplyLoading(28, 'Validating transfer with the server…', 'Apply transfer');
        const applyRes = await postJson('/school/schedules/api/one-on-one-enrollment/transfer/apply', {
          ...transferPreviewBody(),
          previewHash: preview.previewHash
        });
        bumpTransferApplyLoading(55, 'Sessions and enrollment updated. Refreshing schedule…', 'Update schedule');
        const applyData = applyRes?.data || {};
        deps.hideBootstrapModal?.(qs('scheduleOneOnOneEnrollmentAdjustModal'));
        if (typeof deps.applyScheduleSessionChangesInView === 'function') {
          await deps.applyScheduleSessionChangesInView({
            removed: applyData.removedSessions || [],
            upsertRefs: applyData.upsertedSessions || [],
            showProgress: true
          }).catch(() => deps.refreshScheduleViewWithHolidays?.());
        } else {
          deps.refreshScheduleViewWithHolidays?.();
        }
        bumpTransferApplyLoading(100, 'Complete', 'Complete');
        successMessage = 'Enrollment and sessions were transferred.';
      } catch (error) {
        state.transferPreviewStale = true;
        renderTransferPreviewFeedback({
          blockers: [{ message: error.message || 'Unable to apply transfer.' }]
        });
        await showTransferApplyErrorModal(error, scope);
      } finally {
        state.transferApplyBusy = false;
        endTransferApplyLoading();
        syncFooter();
      }
      if (successMessage) {
        await deps.uiAlert?.(successMessage, 'Transfer', { icon: 'success' });
      }
    }

    qs('btn_scheduleOneOnOneAdjustViewSessions')?.addEventListener('click', showEnrollmentSessions);
    qs('btn_scheduleOneOnOneAdjustDeleteEnrollment')?.addEventListener('click', () => { void runEnrollmentDeletePreview(); });
    qs('btn_scheduleOneOnOneAdjustChooseShift')?.addEventListener('click', () => {
      showMode('shift');
      refreshShiftPanelUi();
      if (!state.shiftUserEdited && !state.shiftPreview) openShiftStageModal();
    });
    qs('btn_scheduleOneOnOneAdjustEditShiftSettings')?.addEventListener('click', () => {
      openShiftStageModal();
    });
    qs('btn_scheduleOneOnOneAdjustChooseTransfer')?.addEventListener('click', () => {
      resetTransferState();
      if (state.scope) setTransferStartDateFromScope(state.scope);
      showMode('transfer');
    });
    qs('btn_scheduleOneOnOneAdjustBackFromShift')?.addEventListener('click', () => {

      showMode('scope');
      qs('btn_scheduleOneOnOneAdjustChooseShift')?.focus();
    });
    qs('btn_scheduleOneOnOneAdjustBackFromTransfer')?.addEventListener('click', () => showMode('scope'));
    qs('btn_scheduleOneOnOneAdjustShiftPreview')?.addEventListener('click', handleShiftPreviewClick);
    qs('btn_scheduleOneOnOneAdjustShiftApply')?.addEventListener('click', () => { void applyShift(); });
    qs('btn_scheduleOneOnOneAdjustPickTeacher')?.addEventListener('click', () => openTeacherPicker());
    qs('btn_scheduleOneOnOneAdjustPickTargetClass')?.addEventListener('click', () => { void openTargetClassPicker(); });
    qs('btn_scheduleOneOnOneAdjustTransferPreview')?.addEventListener('click', () => { handleTransferPreviewClick(); });
    qs('btn_scheduleOneOnOneAdjustTransferApply')?.addEventListener('click', () => { void applyTransfer(); });
    qs('scheduleOneOnOneAdjustTransferStartDate')?.addEventListener('change', () => {
      if (state.scope) setTransferStartTimeFromScope(state.scope);
      state.transferPreviewStale = true;
      syncFooter();
    });
    qs('scheduleOneOnOneAdjustTransferStartTime')?.addEventListener('change', () => {
      const input = qs('scheduleOneOnOneAdjustTransferStartTime');
      if (input) input.value = normalizeTransferTimeInputValue(input.value);
      state.transferPreviewStale = true;
      syncFooter();
    });

    global.openOneOnOneEnrollmentAdjustForSession = (event) => {
      void openForScheduleEvent(event);
    };
    global.mapOneOnOneShiftFormToApi = mapShiftFormToApi;
  }

  global.installMasterScheduleOneOnOneEnrollmentAdjust = installMasterScheduleOneOnOneEnrollmentAdjust;
})(typeof window !== 'undefined' ? window : global);
