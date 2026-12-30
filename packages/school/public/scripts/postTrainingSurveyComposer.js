'use strict';

(function (global) {
  const API_BASE = '/school/post-training-surveys/api';
  const HUB_SEARCH = '/school/student-management/api/students/search';
  const EDITABLE_STATUSES = new Set(['draft', 'new', 'in_progress']);
  const SWAG_SENT_CONFIRM_MESSAGE = 'Mark this survey as SWAG Sent? The survey will be locked: staff cannot edit fields, add updates, or change the student response, and outstanding student links will stop working. This cannot be undone from the survey form.';

  const CHANNEL_LABELS = {
    email: 'Email',
    phone: 'Phone',
    in_person: 'In Person'
  };

  const CHANNEL_ICONS = {
    email: 'bi-envelope',
    phone: 'bi-telephone',
    in_person: 'bi-person-walking'
  };

  const SURVEY_STATUS_THEME = {
    draft: { itemClass: 'pts-hub-item--draft', chipClass: 'pts-status-chip--draft', icon: 'bi-pencil-square' },
    new: { itemClass: 'pts-hub-item--new', chipClass: 'pts-status-chip--new', icon: 'bi-stars' },
    in_progress: { itemClass: 'pts-hub-item--progress', chipClass: 'pts-status-chip--progress', icon: 'bi-hourglass-split' },
    read: { itemClass: 'pts-hub-item--read', chipClass: 'pts-status-chip--read', icon: 'bi-check-circle-fill' },
    completed: { itemClass: 'pts-hub-item--completed', chipClass: 'pts-status-chip--completed', icon: 'bi-check-circle-fill' },
    closed: { itemClass: 'pts-hub-item--closed', chipClass: 'pts-status-chip--closed', icon: 'bi-x-octagon-fill' },
    swag_sent: { itemClass: 'pts-hub-item--swag-sent', chipClass: 'pts-status-chip--swag-sent', icon: 'bi-box-seam-fill' }
  };

  let state = {
    surveyId: '',
    surveyStatus: '',
    studentId: '',
    studentName: '',
    enrollments: [],
    deliveryMethods: [],
    staffOptions: null,
    swagOptions: null,
    eligibleSwagIds: new Set(),
    offerSwag: false,
    notes: '',
    returnToHubOnComposerClose: false,
    suppressComposerReturnToHub: false,
    inlinePageMode: false,
    canMarkRead: false,
    canDelete: false,
    canAddSurveyUpdate: false,
    canEditSurveyUpdateTimestamp: false,
    surveyUpdateReasons: [],
    notesByOutcome: { in_progress: [], completed: [], closed: [] },
    canManageSurveyUpdateReasons: false,
    canAdminEditCompletedSurvey: false,
    canPrintSurvey: false,
    canPrintAddress: false,
    canMarkSwagSent: false,
    actionStateId: '',
    assigneeHistory: [],
    assigneeName: ''
  };

  function formatSurveyCreatedDisplay(row) {
    const raw = row?.audit?.createDateTime || '';
    if (raw && global.AppOrgDateTime && typeof global.AppOrgDateTime.formatInstant === 'function') {
      return global.AppOrgDateTime.formatInstant(raw, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
        second: '2-digit',
        hour12: true
      });
    }
    return row?.createdDateTimeLabel || '—';
  }

  function escapeHtml(value) {
    return String(value || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function getModal(id) {
    const el = document.getElementById(id);
    if (!el || !global.bootstrap) return null;
    return global.bootstrap.Modal.getOrCreateInstance(el);
  }

  function mountPtsModal(el) {
    if (!el || !global.SchoolModalStack || typeof global.SchoolModalStack.mountModalToBody !== 'function') return;
    global.SchoolModalStack.mountModalToBody(el);
  }

  function syncPtsModalChrome() {
    const openModals = document.querySelectorAll('.modal.show');
    const backdrops = document.querySelectorAll('.modal-backdrop');
    if (!openModals.length) {
      backdrops.forEach((bd) => bd.remove());
      document.body.classList.remove('modal-open');
      document.body.style.removeProperty('padding-right');
      document.body.style.removeProperty('overflow');
    } else if (backdrops.length > openModals.length) {
      for (let i = backdrops.length - 1; i >= openModals.length; i -= 1) {
        backdrops[i]?.remove();
      }
    }
  }

  function showPtsModal(modalId) {
    const el = document.getElementById(modalId);
    if (!el) return null;
    mountPtsModal(el);
    const instance = getModal(modalId);
    instance?.show();
    el.addEventListener('shown.bs.modal', () => {
      if (global.SchoolModalStack && typeof global.SchoolModalStack.raiseAboveOpenModals === 'function') {
        global.SchoolModalStack.raiseAboveOpenModals(el);
      }
    }, { once: true });
    return instance;
  }

  async function hidePtsModal(modalId) {
    const el = document.getElementById(modalId);
    if (!el || !el.classList.contains('show')) {
      syncPtsModalChrome();
      return;
    }
    const instance = getModal(modalId);
    await new Promise((resolve) => {
      el.addEventListener('hidden.bs.modal', () => {
        if (global.SchoolModalStack && typeof global.SchoolModalStack.clearRaise === 'function') {
          global.SchoolModalStack.clearRaise(el);
        }
        syncPtsModalChrome();
        resolve();
      }, { once: true });
      instance?.hide();
    });
  }

  function pickerModalIsVisible() {
    const pickerEl = document.getElementById('postTrainingSurveyPickerModal');
    return Boolean(pickerEl && pickerEl.classList.contains('show'));
  }

  function rememberHubReturnOnComposerClose() {
    state.returnToHubOnComposerClose = pickerModalIsVisible();
  }

  async function cancelComposer() {
    const returnToHub = state.returnToHubOnComposerClose && !state.suppressComposerReturnToHub;
    await hidePtsModal('postTrainingSurveyComposerModal');
    if (!returnToHub) return;
    const sid = String(
      state.studentId || document.getElementById('ptsSurveyPickerList')?.dataset?.studentId || ''
    ).trim();
    const sname = String(
      state.studentName || document.getElementById('ptsSurveyPickerList')?.dataset?.studentName || ''
    ).trim();
    if (sid) {
      await openSurveyHubForStudent(sid, sname);
      return;
    }
    showPtsModal('postTrainingSurveyPickerModal');
    syncPtsModalChrome();
  }

  function showHubFlash(message) {
    const flash = document.getElementById('ptsSurveyHubFlash');
    if (!flash) return;
    const text = String(message || '').trim();
    if (!text) {
      flash.classList.add('d-none');
      flash.textContent = '';
      return;
    }
    flash.textContent = text;
    flash.classList.remove('d-none');
  }

  const PTS_MSG_LIST = 'Back to list';
  const PTS_MSG_STAY = 'Stay on page';
  const PTS_MSG_HUB = 'Back to hub';
  const PTS_MSG_CONTINUE = 'Continue editing';

  function messageModalReady() {
    return typeof global.showMessageModal === 'function' && document.getElementById('messageModal');
  }

  function beginSurveyOperation(operation, note) {
    const op = String(operation || 'Loading').trim() || 'Loading';
    const message = String(note || 'Please wait…');
    if (typeof global.showLoading === 'function') {
      return global.showLoading({
        title: 'Post Training Survey',
        operation: op,
        note: message
      });
    }
    if (messageModalReady()) {
      void global.showMessageModal({
        title: 'Post Training Survey',
        icon: 'info',
        message: op + ': ' + message,
        buttons: []
      });
      return 'message-modal-loading';
    }
    return null;
  }

  function beginSurveyLoading(note) {
    return beginSurveyOperation('Loading', String(note || 'Loading survey…'));
  }

  function endSurveyLoading(token) {
    if (!token) return;
    if (token === 'message-modal-loading') {
      if (typeof global.hideLoading === 'function') {
        global.hideLoading({ force: true });
      }
      return;
    }
    if (typeof global.hideLoading === 'function') {
      global.hideLoading(token);
    }
  }

  async function showMessageModalAlert(message, variant, titleOverride) {
    const token = String(variant || 'success').toLowerCase();
    const icon = token === 'danger' || token === 'error' ? 'error' : token === 'warning' ? 'warning' : token === 'success' ? 'success' : 'info';
    const title = titleOverride || (icon === 'error' ? 'Error' : icon === 'success' ? 'Success' : icon === 'warning' ? 'Warning' : 'Message');
    const okClass = icon === 'error' ? 'btn-danger' : icon === 'success' ? 'btn-success' : 'btn-primary';
    if (messageModalReady()) {
      return global.showMessageModal({
        title,
        icon,
        message: String(message || ''),
        html: true,
        buttons: [{ text: 'OK', class: okClass }]
      });
    }
    if (global.SchoolMessageUi && typeof global.SchoolMessageUi.showAlert === 'function') {
      await global.SchoolMessageUi.showAlert(title, icon, String(message || ''), { html: true });
      return null;
    }
    console.error(String(message || title));
    return null;
  }

  async function showToast(message, variant) {
    await showMessageModalAlert(message, variant);
  }

  async function refreshInlineFormFromSurvey(survey) {
    if (!survey || typeof survey !== 'object') return;
    applySurveyToState(survey);
    renderStudentHeroBanner(document.getElementById('ptsComposerStudentBanner'), {
      studentId: state.studentId,
      studentName: state.studentName,
      surveyId: state.surveyId
    });
    renderComposerFormFields(survey.assigneePersonId || '');
    updateComposerChrome();
    const newId = String(survey.id || state.surveyId || '').trim();
    if (!newId) return;
    const path = '/school/post-training-surveys/' + encodeURIComponent(newId);
    if (/\/post-training-surveys\/new\/?$/i.test(String(global.location.pathname || ''))) {
      global.location.assign(path);
      return;
    }
    if (global.history && typeof global.history.replaceState === 'function' && global.location.pathname !== path) {
      global.history.replaceState({}, '', path);
    }
  }

  async function refreshComposerAfterSave(survey) {
    if (!survey || typeof survey !== 'object') return;
    applySurveyToState(survey);
    renderStudentHeroBanner(document.getElementById('ptsComposerStudentBanner'), {
      studentId: state.studentId,
      studentName: state.studentName,
      surveyId: state.surveyId
    });
    renderComposerFormFields(survey.assigneePersonId || '');
    updateComposerChrome();
  }

  async function promptModalSaveSuccess(survey, label) {
    const message = String(label || 'Survey saved.');
    if (messageModalReady()) {
      const result = await global.showMessageModal({
        title: 'Success',
        icon: 'success',
        message,
        buttons: [
          { text: PTS_MSG_HUB, class: 'btn-outline-secondary' },
          { text: PTS_MSG_CONTINUE, class: 'btn-success' }
        ]
      });
      if (result === PTS_MSG_HUB) {
        state.suppressComposerReturnToHub = true;
        await hidePtsModal('postTrainingSurveyComposerModal');
        state.suppressComposerReturnToHub = false;
        state.returnToHubOnComposerClose = false;
        await openSurveyHubForStudent(state.studentId, state.studentName, '');
        return;
      }
      await refreshComposerAfterSave(survey);
      return;
    }
    const stay = global.confirm(message + '\n\nPress OK to continue editing, or Cancel to return to the hub.');
    if (stay) {
      await refreshComposerAfterSave(survey);
    } else {
      state.suppressComposerReturnToHub = true;
      await hidePtsModal('postTrainingSurveyComposerModal');
      state.suppressComposerReturnToHub = false;
      await openSurveyHubForStudent(state.studentId, state.studentName, '');
    }
  }

  async function promptInlineSaveSuccess(survey, label) {
    const message = String(label || 'Survey saved.');
    if (messageModalReady()) {
      const result = await global.showMessageModal({
        title: 'Success',
        icon: 'success',
        message,
        buttons: [
          { text: PTS_MSG_LIST, class: 'btn-outline-secondary' },
          { text: PTS_MSG_STAY, class: 'btn-success' }
        ]
      });
      if (result === PTS_MSG_LIST) {
        global.location.href = '/school/post-training-surveys';
        return;
      }
      await refreshInlineFormFromSurvey(survey);
      return;
    }
    const stay = global.confirm(message + '\n\nPress OK to stay on this page, or Cancel to return to the list.');
    if (stay) {
      await refreshInlineFormFromSurvey(survey);
    } else {
      global.location.href = '/school/post-training-surveys';
    }
  }

  async function fetchJson(url, options) {
    const init = options && typeof options === 'object' ? { ...options } : {};
    const headers = new Headers(init.headers || {});
    if (!headers.has('x-ajax-request')) headers.set('x-ajax-request', 'true');
    if (!headers.has('Accept')) headers.set('Accept', 'application/json');
    init.headers = headers;
    const res = await fetch(url, init);
    const raw = await res.text();
    let data = {};
    try {
      data = raw ? JSON.parse(raw) : {};
    } catch (_) {
      data = {};
    }
    if (!res.ok || data.status === 'error') {
      throw new Error(data.message || raw.slice(0, 240) || 'Request failed.');
    }
    return data;
  }

  function defaultDeliveryMethods() {
    return [
      { channel: 'email', enabled: true, maxAttempts: 2, sortOrder: 0 },
      { channel: 'phone', enabled: true, maxAttempts: 3, sortOrder: 1 },
      { channel: 'in_person', enabled: true, maxAttempts: 1, sortOrder: 2 }
    ];
  }

  function cloneEnrollments(rows) {
    return (Array.isArray(rows) ? rows : []).map((row) => ({ ...row }));
  }

  function cloneDeliveryMethods(rows) {
    return (Array.isArray(rows) ? rows : []).map((row, index) => ({
      channel: row.channel,
      enabled: row.enabled !== false,
      maxAttempts: Number.isFinite(Number(row.maxAttempts)) ? Number(row.maxAttempts) : 0,
      sortOrder: Number.isFinite(Number(row.sortOrder)) ? Number(row.sortOrder) : index
    })).sort((a, b) => a.sortOrder - b.sortOrder);
  }

  function surveyStatusTheme(status) {
    const token = String(status || 'new').toLowerCase();
    return SURVEY_STATUS_THEME[token] || SURVEY_STATUS_THEME.new;
  }

  function surveyHubItemClass(status) {
    return surveyStatusTheme(status).itemClass;
  }

  function formatStatusBadge(status, label) {
    const theme = surveyStatusTheme(status);
    const text = escapeHtml(label || status || 'New');
    return '<span class="pts-status-chip ' + theme.chipClass + '">'
      + '<i class="bi ' + theme.icon + '" aria-hidden="true"></i>'
      + text
      + '</span>';
  }

  function studentInitials(name) {
    const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
    if (parts.length >= 2) {
      return (parts[0].charAt(0) + parts[parts.length - 1].charAt(0)).toUpperCase();
    }
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return 'ST';
  }

  function studentAvatarHue(studentId) {
    let hash = 0;
    const value = String(studentId || '0');
    for (let i = 0; i < value.length; i += 1) {
      hash = (hash * 31 + value.charCodeAt(i)) % 360;
    }
    return hash;
  }

  function renderStudentHeroBanner(element, options) {
    if (!element) return;
    const studentId = String(options?.studentId || '').trim();
    const studentName = String(options?.studentName || '').trim();
    const surveyId = String(options?.surveyId || '').trim();
    const hub = options?.hub === true;
    const initials = studentInitials(studentName || studentId);
    const hue = studentAvatarHue(studentId);
    const kicker = hub
      ? 'Post-training surveys for'
      : (surveyId ? 'Editing survey for' : 'New or edit survey for');
    const nameMarkup = studentName
      ? '<span class="pts-student-hero-name">' + escapeHtml(studentName) + '</span>'
      : '<span class="pts-student-hero-name pts-student-hero-name--muted">Unnamed student</span>';
    const idChip = studentId
      ? '<span class="pts-student-hero-id" title="Student ID"><i class="bi bi-person-vcard" aria-hidden="true"></i>' + escapeHtml(studentId) + '</span>'
      : '';
    const surveyChip = surveyId
      ? '<span class="pts-student-hero-survey" title="Survey ID"><i class="bi bi-clipboard2-check" aria-hidden="true"></i>' + escapeHtml(surveyId) + '</span>'
      : '';
    element.innerHTML = '<div class="pts-student-hero-avatar" style="--pts-avatar-hue:' + hue + '" aria-hidden="true">' + escapeHtml(initials) + '</div>'
      + '<div class="pts-student-hero-body">'
      + '<div class="pts-student-hero-kicker">' + escapeHtml(kicker) + '</div>'
      + '<div class="pts-student-hero-title-row">' + nameMarkup + idChip + '</div>'
      + (surveyChip ? '<div class="pts-student-hero-extra">' + surveyChip + '</div>' : '')
      + '</div>';
  }

  function deliveryChannelIcon(channel) {
    const icon = CHANNEL_ICONS[channel] || 'bi-send';
    return '<i class="bi ' + icon + '" aria-hidden="true"></i>';
  }

  function syncDeliveryRowDisabledState(rowEl) {
    if (!rowEl) return;
    const enabled = rowEl.querySelector('.pts-delivery-enabled');
    rowEl.classList.toggle('is-disabled', enabled ? !enabled.checked : false);
  }

  function setComposerLoading(isLoading) {
    const loading = document.getElementById('ptsComposerLoading');
    const form = document.getElementById('ptsComposerForm');
    const draftBtn = document.getElementById('ptsComposerSaveDraft');
    const assignBtn = document.getElementById('ptsComposerSaveAssign');
    const saveBtn = document.getElementById('ptsComposerSave');
    if (loading) loading.classList.toggle('d-none', !isLoading);
    if (form) form.classList.toggle('d-none', isLoading);
    if (draftBtn) draftBtn.disabled = isLoading;
    if (assignBtn) assignBtn.disabled = isLoading;
    if (saveBtn) saveBtn.disabled = isLoading;
  }

  function setHubLoading(isLoading) {
    const loading = document.getElementById('ptsSurveyHubLoading');
    const content = document.getElementById('ptsSurveyHubContent');
    const error = document.getElementById('ptsSurveyHubError');
    const createBtn = document.getElementById('ptsSurveyPickerCreateAnother');
    if (loading) loading.classList.toggle('d-none', !isLoading);
    if (content) content.classList.toggle('d-none', isLoading);
    if (error) error.classList.add('d-none');
    if (createBtn) createBtn.disabled = isLoading;
  }

  function surveyIsDraftPhase() {
    const token = String(state.surveyStatus || '').toLowerCase();
    return !state.surveyId || token === 'draft';
  }

  function updateComposerChrome() {
    const title = document.getElementById('postTrainingSurveyComposerTitle');
    const deleteBtn = document.getElementById('ptsComposerDelete');
    const draftBtn = document.getElementById('ptsComposerSaveDraft');
    const assignBtn = document.getElementById('ptsComposerSaveAssign');
    const saveBtn = document.getElementById('ptsComposerSave');
    const isEdit = Boolean(state.surveyId);
    const isDraft = surveyIsDraftPhase();
    let editable = !isEdit || EDITABLE_STATUSES.has(String(state.surveyStatus || '').toLowerCase());
    if (title) {
      title.textContent = isEdit ? 'Edit Post Training Survey' : 'New Post Training Survey';
    }
    if (deleteBtn) {
      const showDelete = isEdit && state.canDelete === true;
      deleteBtn.classList.toggle('d-none', !showDelete);
    }
    const addUpdateBtn = document.getElementById('ptsComposerAddUpdate');
    if (addUpdateBtn) {
      addUpdateBtn.classList.toggle('d-none', !state.canAddSurveyUpdate);
    }
    global.postTrainingSurveyUpdateModal?.syncOpenSurveyLink?.(
      document.getElementById('ptsOpenSurveyFromForm'),
      state.canAddSurveyUpdate ? state : undefined
    );
    const markClosedBtn = document.getElementById('ptsMarkSurveyClosed');
    if (markClosedBtn) {
      markClosedBtn.classList.toggle('d-none', !canMarkSurveyClosed());
    }
    syncPrintAndSwagActionButtons();
    document.querySelectorAll('.pts-survey-page-timeline-btn').forEach((btn) => {
      const showTimeline = state.canAddSurveyUpdate === true && Boolean(state.surveyId);
      btn.classList.toggle('d-none', !showTimeline);
    });
    const formRoot = document.querySelector('.pts-survey-modal');
    if (formRoot) formRoot.classList.toggle('pts-survey-form-readonly', Boolean(isEdit && !editable));
    if (draftBtn) {
      draftBtn.classList.toggle('d-none', !isDraft);
      draftBtn.disabled = !editable || !isDraft;
    }
    if (assignBtn) {
      assignBtn.classList.toggle('d-none', !isDraft);
      assignBtn.disabled = !editable || !isDraft;
    }
    if (saveBtn) {
      saveBtn.classList.toggle('d-none', !isEdit || isDraft);
      saveBtn.disabled = !editable || isDraft || !isEdit;
    }
    updatePageStatusChip();
  }

  function updatePageStatusChip() {
    const chip = document.querySelector('.school-pts-survey-detail-page .pts-page-status-chip');
    if (!chip) return;
    const theme = surveyStatusTheme(state.surveyStatus);
    chip.className = 'pts-status-chip pts-page-status-chip ' + theme.chipClass;
    const icon = chip.querySelector('.bi');
    if (icon) icon.className = 'bi ' + theme.icon;
    const textNode = chip.querySelector('.pts-page-status-label');
    if (textNode) {
      textNode.textContent = formatStatusLabel(state.surveyStatus);
    }
  }

  function formatStatusLabel(status) {
    const token = String(status || 'new').toLowerCase();
    if (token === 'draft') return 'Draft';
    if (token === 'in_progress') return 'In Progress';
    if (token === 'read') return 'Read (legacy)';
    if (token === 'completed') return 'Completed';
    if (token === 'closed') return 'Closed';
    if (token === 'swag_sent') return 'SWAG Sent';
    return 'New';
  }

  function surveyPrintBaseUrl() {
    const id = String(state.surveyId || '').trim();
    return id ? '/school/post-training-surveys/' + encodeURIComponent(id) : '';
  }

  function syncPrintAndSwagActionButtons() {
    const base = surveyPrintBaseUrl();
    document.querySelectorAll('#ptsPrintSurvey').forEach((el) => {
      const show = state.canPrintSurvey === true && Boolean(base);
      el.classList.toggle('d-none', !show);
      if (show) el.setAttribute('href', base + '/print');
    });
    document.querySelectorAll('#ptsPrintAddress').forEach((el) => {
      const show = state.canPrintAddress === true && Boolean(base);
      el.classList.toggle('d-none', !show);
      if (show) el.setAttribute('href', base + '/print-address');
    });
    document.querySelectorAll('#ptsMarkSwagSent').forEach((el) => {
      el.classList.toggle('d-none', state.canMarkSwagSent !== true);
    });
  }

  function renderEnrollments() {
    const tbody = document.getElementById('ptsComposerEnrollments');
    const empty = document.getElementById('ptsComposerEnrollmentsEmpty');
    const wrap = document.getElementById('ptsComposerEnrollmentsWrap');
    if (!tbody) return;
    if (!state.enrollments.length) {
      tbody.innerHTML = '';
      if (empty) empty.classList.remove('d-none');
      if (wrap) wrap.classList.add('d-none');
      return;
    }
    if (empty) empty.classList.add('d-none');
    if (wrap) wrap.classList.remove('d-none');
    tbody.innerHTML = state.enrollments.map((row, index) => {
      const eid = escapeHtml(row.enrollmentPeriodId || '');
      return '<tr data-enrollment-id="' + eid + '">'
        + '<td class="fw-medium">' + escapeHtml(row.classTitle || row.classId || '—') + '</td>'
        + '<td>' + escapeHtml(row.programLabel || row.programId || '—') + '</td>'
        + '<td>' + escapeHtml(row.teacherName || '—') + '</td>'
        + '<td class="text-muted small">' + escapeHtml(row.termLabel || '—') + '</td>'
        + '<td class="text-center">'
        + '<input type="checkbox" class="form-check-input pts-enrollment-include" data-enrollment-index="' + index + '"'
        + (row.included !== false ? ' checked' : '') + ' aria-label="Include enrollment">'
        + '</td></tr>';
    }).join('');
  }

  function renderAssigneeOptions(selectedId) {
    const select = document.getElementById('ptsComposerAssignee');
    if (!select) return;
    const options = state.staffOptions || [];
    const savedAssignee = selectedId && !options.some((row) => String(row.personId) === selectedId)
      ? [{ personId: selectedId, name: state.assigneeName || selectedId }]
      : [];
    select.innerHTML = [
      '<option value="">Select staff member…</option>',
      ...[...options, ...savedAssignee].map((row) => (
        '<option value="' + escapeHtml(row.personId) + '">' + escapeHtml(row.name || row.personId) + '</option>'
      ))
    ].join('');
    if (selectedId) select.value = selectedId;
  }

  function renderReassignOptions(selectedId = '') {
    const select = document.getElementById('ptsComposerReassignAssignee');
    if (!select) return;
    const activeId = String(
      (Array.isArray(state.assigneeHistory) ? state.assigneeHistory.find((row) => row.active) : null)?.personId
      || ''
    ).trim();
    select.innerHTML = [
      '<option value="">Select staff member to assign…</option>',
      ...(state.staffOptions || [])
        .filter((row) => !activeId || String(row.personId) !== activeId)
        .map((row) => (
          '<option value="' + escapeHtml(row.personId) + '">' + escapeHtml(row.name || row.personId) + '</option>'
        ))
    ].join('');
    select.value = selectedId;
  }

  function formatAssigneeHistoryStamp(iso) {
    if (!iso) return '';
    return formatSurveyCreatedDisplay({ audit: { createDateTime: iso } });
  }

  function renderAssigneeSection(selectedDraftId) {
    const isDraft = surveyIsDraftPhase();
    const draftBlock = document.getElementById('ptsComposerAssigneeDraftBlock');
    const assignedBlock = document.getElementById('ptsComposerAssigneeAssignedBlock');
    if (draftBlock) draftBlock.classList.toggle('d-none', !isDraft);
    if (assignedBlock) assignedBlock.classList.toggle('d-none', isDraft);
    if (isDraft) {
      renderAssigneeOptions(selectedDraftId || '');
      return;
    }
    const history = Array.isArray(state.assigneeHistory) ? state.assigneeHistory : [];
    const activeRow = history.find((row) => row.active) || null;
    const currentEl = document.getElementById('ptsComposerAssigneeCurrent');
    if (currentEl) {
      currentEl.value = activeRow?.nameSnapshot || state.assigneeName || '—';
    }
    const inactive = history.filter((row) => !row.active);
    const host = document.getElementById('ptsComposerAssigneeHistory');
    if (host) {
      if (!inactive.length) {
        host.innerHTML = '<div class="text-muted small">No previous assignees.</div>';
      } else {
        host.innerHTML = inactive.map((row) => {
          const assignedLabel = formatAssigneeHistoryStamp(row.assignedAt);
          const disabledLabel = formatAssigneeHistoryStamp(row.disabledAt);
          return '<div class="pts-assignee-history-row">'
            + '<div class="fw-semibold">' + escapeHtml(row.nameSnapshot || row.personId || 'Staff') + '</div>'
            + '<div class="small text-muted">'
            + (assignedLabel ? 'Assigned ' + escapeHtml(assignedLabel) : '')
            + (disabledLabel ? ' · Disabled ' + escapeHtml(disabledLabel) : '')
            + '</div></div>';
        }).join('');
      }
    }
    renderReassignOptions();
  }

  function renderDeliveryMethods() {
    const host = document.getElementById('ptsComposerDeliveryList');
    if (!host) return;
    host.innerHTML = state.deliveryMethods.map((row, index) => {
      const label = CHANNEL_LABELS[row.channel] || row.channel;
      const enabled = row.enabled !== false;
      return '<div class="pts-delivery-row' + (enabled ? '' : ' is-disabled') + '" data-delivery-index="' + index + '">'
        + '<input class="form-check-input m-0 pts-delivery-enabled" type="checkbox" data-index="' + index + '"'
        + (enabled ? ' checked' : '') + ' aria-label="Enable ' + escapeHtml(label) + '">'
        + '<span class="pts-delivery-channel">' + deliveryChannelIcon(row.channel) + escapeHtml(label) + '</span>'
        + '<span class="pts-delivery-attempts-wrap">'
        + '<label for="ptsDeliveryAttempts' + index + '">Max attempts</label>'
        + '<input type="number" min="0" max="99" id="ptsDeliveryAttempts' + index + '" class="form-control form-control-sm pts-delivery-attempts" data-index="' + index + '" value="' + escapeHtml(String(row.maxAttempts ?? 0)) + '">'
        + '</span>'
        + '<span class="pts-delivery-actions d-inline-flex gap-1">'
        + '<button type="button" class="btn btn-outline-secondary btn-sm pts-delivery-up" data-index="' + index + '"'
        + (index === 0 ? ' disabled' : '') + ' aria-label="Move up"><i class="bi bi-arrow-up"></i></button>'
        + '<button type="button" class="btn btn-outline-secondary btn-sm pts-delivery-down" data-index="' + index + '"'
        + (index >= state.deliveryMethods.length - 1 ? ' disabled' : '') + ' aria-label="Move down"><i class="bi bi-arrow-down"></i></button>'
        + '</span></div>';
    }).join('');
  }

  function renderSwagOptions() {
    const panel = document.getElementById('ptsComposerSwagPanel');
    const list = document.getElementById('ptsComposerSwagList');
    const empty = document.getElementById('ptsComposerSwagEmpty');
    const offer = document.getElementById('ptsComposerOfferSwag');
    if (offer) offer.checked = state.offerSwag;
    if (panel) panel.classList.toggle('d-none', !state.offerSwag);
    if (!list) return;
    const options = state.swagOptions || [];
    if (!options.length) {
      list.innerHTML = '';
      if (empty) empty.classList.toggle('d-none', state.swagOptions === null);
      return;
    }
    if (empty) empty.classList.add('d-none');
    list.innerHTML = options.map((row) => {
      const id = String(row.id || '');
      const checked = state.eligibleSwagIds.has(id);
      const thumbnailUrl = String(row.thumbnailUrl || '').trim();
      const thumb = thumbnailUrl
        ? '<img src="' + escapeHtml(encodeURI(thumbnailUrl)) + '" alt="" class="pts-swag-thumb" loading="lazy" decoding="async">'
        : '<span class="pts-swag-thumb-placeholder"><i class="bi bi-gift" aria-hidden="true"></i></span>';
      return '<div class="col-md-6">'
        + '<label class="d-flex align-items-center gap-2 pts-swag-tile">'
        + '<input type="checkbox" class="form-check-input m-0 pts-swag-pick" data-swag-id="' + escapeHtml(id) + '"' + (checked ? ' checked' : '') + '>'
        + thumb
        + '<span class="small fw-medium">' + escapeHtml(row.name || id) + '</span>'
        + '</label></div>';
    }).join('');
  }

  function renderComposerFormFields(assigneePersonId) {
    const notesEl = document.getElementById('ptsComposerNotes');
    if (notesEl) notesEl.value = state.notes || '';
    renderEnrollments();
    renderAssigneeSection(assigneePersonId || '');
    renderDeliveryMethods();
    renderSwagOptions();
    updateComposerChrome();
  }

  function readFormIntoState() {
    const notesEl = document.getElementById('ptsComposerNotes');
    state.notes = notesEl ? String(notesEl.value || '') : '';
    state.offerSwag = document.getElementById('ptsComposerOfferSwag')?.checked === true;
    document.querySelectorAll('.pts-swag-pick').forEach((el) => {
      const id = el.getAttribute('data-swag-id');
      if (!id) return;
      if (el.checked) state.eligibleSwagIds.add(id);
      else state.eligibleSwagIds.delete(id);
    });
    document.querySelectorAll('.pts-enrollment-include').forEach((el) => {
      const row = state.enrollments[el.dataset.enrollmentIndex];
      if (row) row.included = el.checked;
    });
    state.deliveryMethods.forEach((row, index) => {
      const enabledEl = document.querySelector('.pts-delivery-enabled[data-index="' + index + '"]');
      const attemptsEl = document.querySelector('.pts-delivery-attempts[data-index="' + index + '"]');
      row.enabled = enabledEl ? enabledEl.checked : row.enabled;
      row.maxAttempts = attemptsEl ? Math.max(0, parseInt(attemptsEl.value, 10) || 0) : row.maxAttempts;
    });
  }

  function buildSaveBody(saveMode) {
    readFormIntoState();
    const body = new URLSearchParams();
    body.set('studentId', state.studentId);
    body.set('saveMode', saveMode);
    if (surveyIsDraftPhase()) {
      const assignee = document.getElementById('ptsComposerAssignee');
      body.set('assigneePersonId', assignee ? String(assignee.value || '').trim() : '');
    } else {
      const reassign = document.getElementById('ptsComposerReassignAssignee');
      const reassignId = reassign ? String(reassign.value || '').trim() : '';
      if (reassignId) body.set('reassignAssigneePersonId', reassignId);
    }
    body.set('notes', state.notes);
    body.set('offerSwagAfterCompletion', state.offerSwag ? '1' : '0');
    body.set('enrollmentsJson', JSON.stringify(state.enrollments));
    body.set('deliveryMethodsJson', JSON.stringify(state.deliveryMethods.map((row, index) => ({
      ...row,
      sortOrder: index
    }))));
    body.set('eligibleSwagIds', Array.from(state.eligibleSwagIds).join(','));
    return body;
  }

  async function ensureStaffOptions() {
    if (state.staffOptions !== null) return;
    const data = await fetchJson(API_BASE + '/staff-assignees');
    state.staffOptions = Array.isArray(data.options) ? data.options : [];
  }

  let staffOptionsLoading = false;
  let swagOptionsLoading = false;

  async function loadAssigneeOptions() {
    if (staffOptionsLoading || state.staffOptions !== null
      || (state.surveyId && !EDITABLE_STATUSES.has(state.surveyStatus.toLowerCase()))) return;
    staffOptionsLoading = true;
    try {
      await ensureStaffOptions();
      if (surveyIsDraftPhase()) {
        renderAssigneeOptions(document.getElementById('ptsComposerAssignee')?.value || '');
      } else {
        renderReassignOptions(document.getElementById('ptsComposerReassignAssignee')?.value || '');
      }
    } catch (error) {
      await showToast(error.message || 'Unable to load staff assignees.', 'warning');
    } finally {
      staffOptionsLoading = false;
    }
  }

  async function loadSwagOptions() {
    if (swagOptionsLoading || state.swagOptions !== null || !state.offerSwag) return;
    swagOptionsLoading = true;
    try {
      const data = await fetchJson(API_BASE + '/swag-options');
      state.swagOptions = Array.isArray(data.options) ? data.options : [];
      renderSwagOptions();
    } catch (error) {
      await showToast(error.message || 'Unable to load SWAG options.', 'warning');
    } finally {
      swagOptionsLoading = false;
    }
  }

  function renderSurveyHubList(surveys) {
    const list = document.getElementById('ptsSurveyPickerList');
    const empty = document.getElementById('ptsSurveyHubEmpty');
    const count = document.getElementById('ptsSurveyHubCount');
    const rows = Array.isArray(surveys) ? surveys : [];
    if (count) count.textContent = String(rows.length);
    if (!list || !empty) return;
    if (!rows.length) {
      list.innerHTML = '';
      list.classList.add('d-none');
      empty.classList.remove('d-none');
      return;
    }
    empty.classList.add('d-none');
    list.classList.remove('d-none');
    list.innerHTML = rows.map((row) => {
      const notes = row.notesPreview
        ? '<div class="pts-hub-item-note text-truncate" title="' + escapeHtml(row.notesPreview) + '">' + escapeHtml(row.notesPreview) + '</div>'
        : '';
      const itemStatusClass = surveyHubItemClass(row.status);
      const hasDelivery = Boolean(row.deliverySummary);
      return '<button type="button" class="list-group-item list-group-item-action pts-survey-hub-item ' + itemStatusClass + '" data-survey-id="' + escapeHtml(row.id) + '" data-survey-status="' + escapeHtml(row.status) + '">'
        + '<div class="pts-hub-item-top d-flex flex-wrap justify-content-between align-items-center gap-2">'
        + '<span class="pts-hub-item-id"><i class="bi bi-hash" aria-hidden="true"></i>' + escapeHtml(row.id) + '</span>'
        + formatStatusBadge(row.status, row.statusLabel)
        + '</div>'
        + '<div class="pts-hub-item-meta">'
        + '<span class="pts-hub-meta-chip pts-hub-meta-chip--date"><i class="bi bi-calendar3" aria-hidden="true"></i>' + escapeHtml(formatSurveyCreatedDisplay(row)) + '</span>'
        + '<span class="pts-hub-meta-chip pts-hub-meta-chip--assignee"><i class="bi bi-person-badge" aria-hidden="true"></i>' + escapeHtml(row.assigneeNameSnapshot || 'Unassigned') + '</span>'
        + '<span class="pts-hub-meta-chip pts-hub-meta-chip--enroll"><i class="bi bi-journal-bookmark" aria-hidden="true"></i>' + escapeHtml(String(row.includedEnrollmentCount != null ? row.includedEnrollmentCount : '—')) + ' enrollments</span>'
        + (hasDelivery ? '<span class="pts-hub-meta-chip pts-hub-meta-chip--delivery"><i class="bi bi-send" aria-hidden="true"></i>' + escapeHtml(row.deliverySummary) + '</span>' : '')
        + '</div>'
        + notes
        + '</button>';
    }).join('');
  }

  function showSurveyHubError(message) {
    const loading = document.getElementById('ptsSurveyHubLoading');
    const content = document.getElementById('ptsSurveyHubContent');
    const error = document.getElementById('ptsSurveyHubError');
    if (loading) loading.classList.add('d-none');
    if (content) content.classList.add('d-none');
    if (error) error.classList.add('d-none');
    void showMessageModalAlert(message || 'Unable to load surveys.', 'danger', 'Post Training Surveys');
  }

  function persistHubStudentContext(studentId, studentName) {
    const list = document.getElementById('ptsSurveyPickerList');
    if (list) {
      list.dataset.studentId = studentId || '';
      list.dataset.studentName = studentName || '';
    }
    renderStudentHeroBanner(document.getElementById('ptsSurveyHubStudentBanner'), {
      studentId,
      studentName,
      hub: true
    });
  }

  function resetComposerState() {
    state.surveyId = '';
    state.surveyStatus = '';
    state.enrollments = [];
    state.deliveryMethods = defaultDeliveryMethods();
    state.eligibleSwagIds = new Set();
    state.offerSwag = false;
    state.notes = '';
    state.canMarkRead = false;
    state.assigneeHistory = [];
    state.assigneeName = '';
  }

  async function openSurveyHubForStudent(studentId, studentName, flashMessage) {
    const sid = String(studentId || '').trim();
    const sname = String(studentName || '').trim();
    if (!sid) throw new Error('Student is required.');
    const loadingToken = beginSurveyOperation('Load', 'Loading surveys for this student…');
    await hidePtsModal('postTrainingSurveyComposerModal');
    setHubLoading(true);
    showHubFlash(flashMessage || '');
    const createBtn = document.getElementById('ptsSurveyPickerCreateAnother');
    if (createBtn) createBtn.disabled = true;
    if (!pickerModalIsVisible()) {
      showPtsModal('postTrainingSurveyPickerModal');
    }
    persistHubStudentContext(sid, sname);
    state.studentId = sid;
    state.studentName = sname;
    try {
      const data = await fetchJson(API_BASE + '/by-student/' + encodeURIComponent(sid));
      renderSurveyHubList(data.surveys);
      setHubLoading(false);
      if (createBtn) createBtn.disabled = false;
    } catch (err) {
      showSurveyHubError(err.message || 'Unable to load surveys.');
      if (createBtn) createBtn.disabled = false;
    } finally {
      endSurveyLoading(loadingToken);
    }
  }

  function resolveSurveyStatusToken(survey) {
    return String(survey?.displayStatus || survey?.status || '').toLowerCase();
  }

  function applySurveyToState(survey) {
    state.surveyId = String(survey?.id || '');
    state.surveyStatus = resolveSurveyStatusToken(survey);
    state.studentId = String(survey?.studentId || state.studentId || '');
    state.studentName = String(survey?.studentNameSnapshot || state.studentName || '');
    state.enrollments = cloneEnrollments(survey?.enrollments);
    state.deliveryMethods = cloneDeliveryMethods(survey?.deliveryMethods || defaultDeliveryMethods());
    state.notes = String(survey?.notes || '');
    state.offerSwag = survey?.offerSwagAfterCompletion === true;
    state.eligibleSwagIds = new Set(Array.isArray(survey?.eligibleSwagIds) ? survey.eligibleSwagIds : []);
    state.canMarkRead = survey?.canMarkRead === true;
    state.canDelete = survey?.canDelete === true;
    state.canAddSurveyUpdate = survey?.canAddSurveyUpdate === true;
    state.canEditSurveyUpdateTimestamp = survey?.canEditSurveyUpdateTimestamp === true;
    state.canAdminEditCompletedSurvey = survey?.canAdminEditCompletedSurvey === true;
    state.canPrintSurvey = survey?.canPrintSurvey === true;
    state.canPrintAddress = survey?.canPrintAddress === true;
    state.canMarkSwagSent = survey?.canMarkSwagSent === true;
    state.assigneeHistory = Array.isArray(survey?.assigneeHistory) ? survey.assigneeHistory.slice() : [];
    state.assigneeName = String(survey?.assigneeNameSnapshot || '');
  }

  async function markSwagSentById(surveyId, options) {
    options = options || {};
    const id = String(surveyId || state.surveyId || '').trim();
    if (!id) return;
    if (messageModalReady()) {
      const answer = await global.showMessageModal({
        title: 'SWAG Sent',
        icon: 'warning',
        message: SWAG_SENT_CONFIRM_MESSAGE,
        buttons: [{ text: 'Cancel', class: 'btn-secondary' }, { text: 'SWAG Sent', class: 'btn-primary' }]
      });
      if (answer !== 'SWAG Sent') return;
    }
    const loadingToken = beginSurveyOperation('Update', 'Marking SWAG as sent…');
    try {
      const data = await fetchJson(API_BASE + '/' + encodeURIComponent(id) + '/mark-swag-sent', { method: 'POST' });
      if (options.reload !== false) {
        global.location.reload();
        return data.survey;
      }
      if (data.survey) {
        applySurveyToState(data.survey);
        updateComposerChrome();
      }
      await showMessageModalAlert('Survey marked as SWAG Sent.', 'success');
      return data.survey;
    } finally {
      endSurveyLoading(loadingToken);
    }
  }

  async function markSwagSentFromPage() {
    if (!state.surveyId || state.canMarkSwagSent !== true) return;
    await markSwagSentById(state.surveyId);
  }

  async function markSurveyReadById(surveyId, options) {
    options = options || {};
    const id = String(surveyId || state.surveyId || '').trim();
    if (!id) return;
    const loadingToken = beginSurveyOperation('Update', 'Marking survey as read…');
    try {
      const data = await fetchJson(API_BASE + '/' + encodeURIComponent(id) + '/mark-read', { method: 'POST' });
      if (options.reload !== false) {
        global.location.reload();
        return data.survey;
      }
      if (data.survey) {
        applySurveyToState(data.survey);
        updateComposerChrome();
      }
      await showMessageModalAlert('Survey marked as read.', 'success');
      return data.survey;
    } finally {
      endSurveyLoading(loadingToken);
    }
  }

  async function openComposerForStudent(studentId, studentName) {
    resetComposerState();
    state.studentId = String(studentId || '').trim();
    state.studentName = String(studentName || '').trim();
    const composerModal = getModal('postTrainingSurveyComposerModal');
    if (!composerModal) return;
    rememberHubReturnOnComposerClose();
    const loadingToken = beginSurveyOperation('Load', 'Preparing new survey…');
    setComposerLoading(true);
    renderStudentHeroBanner(document.getElementById('ptsComposerStudentBanner'), {
      studentId: state.studentId,
      studentName: state.studentName
    });
    showPtsModal('postTrainingSurveyComposerModal');
    try {
      const [plannerData] = await Promise.all([
        fetchJson(API_BASE + '/planner/' + encodeURIComponent(state.studentId)),
        ensureStaffOptions()
      ]);
      state.enrollments = cloneEnrollments(plannerData.payload && plannerData.payload.enrollments);
      state.deliveryMethods = cloneDeliveryMethods(
        (plannerData.payload && plannerData.payload.deliveryMethods) || defaultDeliveryMethods()
      );
      const defaultAssigneeId = String(
        (plannerData.payload && plannerData.payload.defaultAssigneePersonId) || ''
      ).trim();
      state.assigneeName = String(
        (plannerData.payload && plannerData.payload.defaultAssigneeNameSnapshot) || ''
      ).trim();
      renderComposerFormFields(defaultAssigneeId);
      setComposerLoading(false);
    } catch (err) {
      setComposerLoading(false);
      await hidePtsModal('postTrainingSurveyComposerModal');
      await showToast(err.message || 'Unable to load survey composer.', 'danger');
    } finally {
      endSurveyLoading(loadingToken);
    }
  }

  async function openComposerForSurvey(surveyId) {
    const id = String(surveyId || '').trim();
    if (!id) return;
    const composerModal = getModal('postTrainingSurveyComposerModal');
    if (!composerModal) return;
    rememberHubReturnOnComposerClose();
    const loadingToken = beginSurveyLoading('Loading survey…');
    setComposerLoading(true);
    showPtsModal('postTrainingSurveyComposerModal');
    try {
      const data = await fetchJson(API_BASE + '/' + encodeURIComponent(id));
      applySurveyToState(data.survey);
      renderStudentHeroBanner(document.getElementById('ptsComposerStudentBanner'), {
        studentId: state.studentId,
        studentName: state.studentName,
        surveyId: state.surveyId
      });
      renderComposerFormFields(data.survey.assigneePersonId || '');
      setComposerLoading(false);
      updateComposerChrome();
      void loadAssigneeOptions();
      void loadSwagOptions();
    } catch (err) {
      setComposerLoading(false);
      await hidePtsModal('postTrainingSurveyComposerModal');
      await showToast(err.message || 'Unable to load survey.', 'danger');
    } finally {
      endSurveyLoading(loadingToken);
    }
  }

  function saveOperationLabel(saveMode) {
    if (saveMode === 'draft') return 'Save draft';
    if (saveMode === 'save') return 'Save';
    return 'Save & assign';
  }

  function saveOperationNote(saveMode) {
    if (saveMode === 'draft') return 'Saving survey draft…';
    if (saveMode === 'save') return 'Saving survey changes…';
    return 'Saving and assigning survey…';
  }

  function includedEnrollmentCount() {
    readFormIntoState();
    return state.enrollments.filter((row) => row.included !== false).length;
  }

  function focusComposerNotesForEnrollmentGap() {
    const notesSection = document.getElementById('ptsSectionNotesTitle')?.closest('details');
    if (notesSection && !notesSection.open) notesSection.open = true;
    const notesEl = document.getElementById('ptsComposerNotes');
    notesEl?.focus();
    notesEl?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  async function ensureAssignAllowedWithoutEnrollments() {
    if (includedEnrollmentCount() > 0) return true;
    readFormIntoState();
    if (String(state.notes || '').trim()) return true;
    const message = 'This student has no class enrollments included on the survey. Add notes describing their class history or other context so the assignee knows how to proceed.';
    if (messageModalReady()) {
      await global.showMessageModal({
        title: 'Notes required',
        icon: 'warning',
        message,
        buttons: [{ text: 'Add notes', class: 'btn-primary' }]
      });
    } else {
      await showToast(message, 'warning');
    }
    focusComposerNotesForEnrollmentGap();
    return false;
  }

  async function saveComposer(saveMode, options) {
    options = options || {};
    if (!state.studentId) throw new Error('Student is required.');
    if (saveMode === 'assign' && !(await ensureAssignAllowedWithoutEnrollments())) return;
    const loadingToken = beginSurveyOperation(saveOperationLabel(saveMode), saveOperationNote(saveMode));
    try {
      const body = buildSaveBody(saveMode);
      const url = state.surveyId
        ? API_BASE + '/' + encodeURIComponent(state.surveyId)
        : API_BASE;
      const data = await fetchJson(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
        body: body.toString()
      });
      const label = saveMode === 'draft'
        ? 'Draft saved successfully.'
        : (saveMode === 'save' ? 'Survey saved successfully.' : 'Survey saved and assigned successfully.');
      if (data.survey) {
        applySurveyToState(data.survey);
        renderComposerFormFields(data.survey.assigneePersonId || '');
        updateComposerChrome();
      }
      if (typeof options.onSaved === 'function') {
        await options.onSaved(data.survey, label);
        return;
      }
      if (state.inlinePageMode) {
        await promptInlineSaveSuccess(data.survey, label);
        return;
      }
      await promptModalSaveSuccess(data.survey, label);
    } finally {
      endSurveyLoading(loadingToken);
    }
  }

  async function confirmDeleteSurvey() {
    if (messageModalReady()) {
      const result = await global.showMessageModal({
        title: 'Delete survey?',
        icon: 'warning',
        message: 'Delete this survey? This cannot be undone.',
        buttons: [
          { text: 'Cancel', class: 'btn-secondary' },
          { text: 'Delete', class: 'btn-danger' }
        ]
      });
      return result === 'Delete';
    }
    return global.confirm('Delete this survey? This cannot be undone.');
  }

  async function deleteSurveyById(surveyId) {
    const id = String(surveyId || '').trim();
    if (!id) return false;
    if (!(await confirmDeleteSurvey())) return false;
    const loadingToken = beginSurveyOperation('Delete', 'Deleting survey…');
    try {
      await fetchJson(API_BASE + '/' + encodeURIComponent(id), { method: 'DELETE' });
      return true;
    } finally {
      endSurveyLoading(loadingToken);
    }
  }

  async function deleteComposerSurvey(options) {
    options = options || {};
    if (!state.surveyId) return;
    const deleted = await deleteSurveyById(state.surveyId);
    if (!deleted) return;
    if (state.inlinePageMode) {
      if (typeof options.onDeleted === 'function') {
        await options.onDeleted();
      } else {
        global.location.href = '/school/post-training-surveys';
      }
      return;
    }
    state.suppressComposerReturnToHub = true;
    await hidePtsModal('postTrainingSurveyComposerModal');
    state.suppressComposerReturnToHub = false;
    state.returnToHubOnComposerClose = false;
    if (typeof options.onDeleted === 'function') {
      await options.onDeleted();
    } else {
      await openSurveyHubForStudent(state.studentId, state.studentName, 'Survey deleted.');
    }
  }

  function openViewerStub(survey) {
    const surveyId = String(survey?.id || survey || '').trim();
    const frame = document.getElementById('ptsSurveyViewerFrame');
    const placeholder = document.getElementById('ptsViewerPlaceholder');
    const detailLink = document.getElementById('ptsViewerOpenDetail');
    getModal('postTrainingSurveyPickerModal')?.hide();
    if (frame) {
      frame.dataset.surveyId = surveyId;
      frame.src = 'about:blank';
      frame.classList.add('d-none');
    }
    if (placeholder) placeholder.classList.remove('d-none');
    if (detailLink) {
      detailLink.href = '/school/post-training-surveys/' + encodeURIComponent(surveyId);
      detailLink.classList.remove('d-none');
    }
    getModal('postTrainingSurveyViewerModal')?.show();
  }

  async function handleSurveyButtonForStudent(studentId, studentName) {
    await openSurveyHubForStudent(studentId, studentName);
  }

  function moveDeliveryMethod(index, direction) {
    readFormIntoState();
    const next = index + direction;
    if (next < 0 || next >= state.deliveryMethods.length) return;
    const list = state.deliveryMethods.slice();
    const tmp = list[index];
    list[index] = list[next];
    list[next] = tmp;
    state.deliveryMethods = list.map((row, i) => ({ ...row, sortOrder: i }));
    renderDeliveryMethods();
  }

  let surveyUpdateModalInstalled = false;
  let surveyReasonPickerInstalled = false;

  function normalizeNotesByOutcome(raw) {
    const base = { in_progress: [], completed: [], closed: [] };
    if (!raw || typeof raw !== 'object') return base;
    return {
      in_progress: Array.isArray(raw.in_progress) ? raw.in_progress : [],
      completed: Array.isArray(raw.completed) ? raw.completed : [],
      closed: Array.isArray(raw.closed) ? raw.closed : []
    };
  }

  function activeSurveyUpdateOutcome() {
    return 'in_progress';
  }

  function canMarkSurveyClosed() {
    const status = String(state.surveyStatus || '').toLowerCase();
    return state.canAddSurveyUpdate === true && ['new', 'in_progress', 'read'].includes(status);
  }

  async function markSurveyClosedFromPage() {
    if (!state.surveyId || !canMarkSurveyClosed()) return;
    if (messageModalReady()) {
      const answer = await global.showMessageModal({
        title: 'Close survey',
        icon: 'warning',
        message: 'Mark this survey as Closed? Students will not be able to complete it and outstanding links will stop working.',
        buttons: [{ text: 'Cancel', class: 'btn-secondary' }, { text: 'Mark closed', class: 'btn-primary' }]
      });
      if (answer !== 'Mark closed') return;
    }
    const loadingToken = beginSurveyOperation('Update', 'Closing survey…');
    try {
      await fetchJson(API_BASE + '/' + encodeURIComponent(state.surveyId) + '/updates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-AJAX-Request': 'true' },
        body: JSON.stringify({
          updateChannel: 'meeting',
          notes: 'Survey marked closed by staff.',
          outcome: 'closed',
          actionStateId: state.actionStateId
        })
      });
      if (state.inlinePageMode) {
        global.location.reload();
        return;
      }
      await showToast('Survey marked closed.', 'success');
      global.location.reload();
    } catch (error) {
      await showToast(error.message || 'Unable to close survey.', 'danger');
    } finally {
      endSurveyLoading(loadingToken);
    }
  }

  async function ensureSurveyUpdateReasonCatalog() {
    const hasCatalog = state.surveyUpdateReasons.length
      || Object.values(state.notesByOutcome).some((rows) => Array.isArray(rows) && rows.length);
    if (hasCatalog) return;
    try {
      const data = await fetchJson(API_BASE + '/update-reasons');
      state.surveyUpdateReasons = Array.isArray(data.reasons) ? data.reasons : [];
      state.notesByOutcome = normalizeNotesByOutcome(data.notesByOutcome);
      state.canManageSurveyUpdateReasons = data.canManage === true;
    } catch (_) {
      state.surveyUpdateReasons = [];
      state.notesByOutcome = normalizeNotesByOutcome(null);
    }
  }

  function installSurveyReasonPickerIfNeeded() {
    if (surveyReasonPickerInstalled || typeof global.installAttendanceExcuseReasonPicker !== 'function') return;
    if (!document.getElementById('ptsUpdateNotes') || !document.getElementById('btnPtsPickSurveyUpdateReason')) return;
    const picker = global.installAttendanceExcuseReasonPicker({
      textareaId: 'ptsUpdateNotes',
      pickButtonId: 'btnPtsPickSurveyUpdateReason',
      initialReasons: state.surveyUpdateReasons,
      canManageCatalog: state.canManageSurveyUpdateReasons,
      getReasonCatalog: () => {
        const key = activeSurveyUpdateOutcome();
        const bucket = state.notesByOutcome?.[key];
        return Array.isArray(bucket) && bucket.length ? bucket : state.surveyUpdateReasons;
      },
      getNotesByOutcome: () => state.notesByOutcome,
      getManageOutcomeKey: () => activeSurveyUpdateOutcome(),
      setNotesByOutcome: (next) => {
        state.notesByOutcome = normalizeNotesByOutcome(next);
      },
      buildReasonsSaveBody: (manageDraft) => ({
        notesByOutcome: {
          ...normalizeNotesByOutcome(state.notesByOutcome),
          [activeSurveyUpdateOutcome()]: Array.isArray(manageDraft) ? manageDraft : []
        }
      }),
      getActionStateId: () => state.actionStateId,
      reasonsSaveUrl: API_BASE + '/update-reasons',
      reasonsSaveMethod: 'POST',
      messageBox: async (opts) => {
        if (messageModalReady()) {
          return global.showMessageModal(opts);
        }
        await showMessageModalAlert(String(opts?.message || '').replace(/<[^>]+>/g, ' '), 'info', opts?.title);
        return opts?.buttons?.[0]?.text || 'OK';
      }
    });
    global.__ptsSurveyReasonPicker = picker;
    surveyReasonPickerInstalled = true;
  }

  function installSurveyUpdateModalIfNeeded() {
    if (surveyUpdateModalInstalled || !global.postTrainingSurveyUpdateModal) return;
    if (typeof global.postTrainingSurveyUpdateModal.install === 'function') {
      global.postTrainingSurveyUpdateModal.install();
    }
    surveyUpdateModalInstalled = true;
  }

  async function openSurveyUpdateModalFromState() {
    if (!state.surveyId || !state.canAddSurveyUpdate) return;
    installSurveyUpdateModalIfNeeded();
    await ensureSurveyUpdateReasonCatalog();
    installSurveyReasonPickerIfNeeded();
    const pickerApi = global.__ptsSurveyReasonPicker;
    if (pickerApi && typeof pickerApi.setReasons === 'function') {
      pickerApi.setReasons(state.surveyUpdateReasons);
    }
    global.postTrainingSurveyUpdateModal.open({
      surveyId: state.surveyId,
      surveyLabel: [state.studentName, state.surveyId].filter(Boolean).join(' · '),
      surveyStatus: state.surveyStatus,
      canEditTimestamp: state.canEditSurveyUpdateTimestamp,
      canAdminEditCompletedSurvey: state.canAdminEditCompletedSurvey,
      getActionStateId: () => state.actionStateId,
      showToast,
      beginOperation: beginSurveyOperation,
      onSuccess: async (survey) => {
        if (survey) {
          applySurveyToState(survey);
          renderComposerFormFields(survey.assigneePersonId || '');
          updateComposerChrome();
        }
        if (state.inlinePageMode) {
          await promptInlineSaveSuccess(survey, 'Survey update saved');
        } else {
          await showToast('Survey update saved.', 'success');
        }
      },
      onEmailSuccess: async () => {
        try {
          const response = await fetch(API_BASE + '/' + encodeURIComponent(state.surveyId), { headers: { Accept: 'application/json', 'X-AJAX-Request': 'true' } });
          const data = await response.json().catch(() => ({}));
          if (data.status === 'success' && data.survey) {
            applySurveyToState(data.survey);
            renderComposerFormFields(data.survey.assigneePersonId || '');
            updateComposerChrome();
          }
        } catch (_) { /* the activity is already persisted; a later refresh will reconcile UI state */ }
        await showToast('Survey email queued or scheduled successfully.', 'success');
      }
    });
  }

  function loadComposerOptionsForOpenSections() {
    const assigneeSection = document.getElementById('ptsSectionAssigneeTitle')?.closest('details');
    if (assigneeSection?.open) void loadAssigneeOptions();
    const swagSection = document.getElementById('ptsSectionSwagTitle')?.closest('details');
    if (swagSection?.open) void loadSwagOptions();
  }

  async function mountSurveyFormPage(boot) {
    const root = document.getElementById('ptsComposerForm');
    if (!root) return;
    state.inlinePageMode = true;
    const payload = boot && typeof boot === 'object' ? boot : {};
    const survey = payload.survey && typeof payload.survey === 'object' ? payload.survey : {};
    const isCreate = payload.isCreate === true || !String(survey.id || '').trim();
    applySurveyToState(survey);
    state.surveyUpdateReasons = Array.isArray(payload.surveyUpdateReasons) ? payload.surveyUpdateReasons : [];
    state.notesByOutcome = normalizeNotesByOutcome(payload.notesByOutcome);
    state.canManageSurveyUpdateReasons = payload.canManageSurveyUpdateReasons === true;
    state.actionStateId = String(payload.actionStateId || '');
    try {
      renderStudentHeroBanner(document.getElementById('ptsComposerStudentBanner'), {
        studentId: state.studentId,
        studentName: state.studentName,
        surveyId: state.surveyId
      });
      renderComposerFormFields(survey.assigneePersonId || '');
      installSurveyUpdateModalIfNeeded();
      installSurveyReasonPickerIfNeeded();
      updateComposerChrome();
      if (isCreate) loadComposerOptionsForOpenSections();
    } catch (err) {
      await showToast(err.message || 'Unable to load survey form.', 'danger');
    }
  }

  async function mountSurveyUpdateOnlyPage(boot) {
    const payload = boot && typeof boot === 'object' ? boot : {};
    const survey = payload.survey && typeof payload.survey === 'object' ? payload.survey : {};
    applySurveyToState(survey);
    state.surveyUpdateReasons = Array.isArray(payload.surveyUpdateReasons) ? payload.surveyUpdateReasons : [];
    state.notesByOutcome = normalizeNotesByOutcome(payload.notesByOutcome);
    state.canManageSurveyUpdateReasons = payload.canManageSurveyUpdateReasons === true;
    state.actionStateId = String(payload.actionStateId || '');
    installSurveyUpdateModalIfNeeded();
    installSurveyReasonPickerIfNeeded();
    updateComposerChrome();
  }

  let composerEventsBound = false;

  function bindComposerEvents() {
    if (composerEventsBound) return;
    composerEventsBound = true;
    const cancelBtn = document.getElementById('ptsComposerCancel');
    if (cancelBtn && cancelBtn.tagName === 'BUTTON') {
      cancelBtn.addEventListener('click', () => {
        void cancelComposer();
      });
    }
    document.getElementById('ptsComposerClose')?.addEventListener('click', () => {
      void cancelComposer();
    });

    const composerEl = document.getElementById('postTrainingSurveyComposerModal');
    if (composerEl) {
      composerEl.addEventListener('hidden.bs.modal', () => {
        if (state.suppressComposerReturnToHub) return;
        if (state.returnToHubOnComposerClose && !pickerModalIsVisible()) {
          showPtsModal('postTrainingSurveyPickerModal');
        }
        syncPtsModalChrome();
      });
    }

    document.getElementById('ptsComposerEnrollments')?.addEventListener('change', (event) => {
      const input = event.target.closest('.pts-enrollment-include');
      if (!input) return;
      const row = state.enrollments[input.dataset.enrollmentIndex];
      if (row) row.included = input.checked;
    });

    document.getElementById('ptsComposerDeliveryList')?.addEventListener('click', (event) => {
      const up = event.target.closest('.pts-delivery-up');
      const down = event.target.closest('.pts-delivery-down');
      if (up) moveDeliveryMethod(parseInt(up.getAttribute('data-index'), 10), -1);
      if (down) moveDeliveryMethod(parseInt(down.getAttribute('data-index'), 10), 1);
    });

    document.getElementById('ptsComposerDeliveryList')?.addEventListener('change', (event) => {
      const input = event.target.closest('.pts-delivery-enabled');
      if (!input) return;
      syncDeliveryRowDisabledState(input.closest('.pts-delivery-row'));
    });

    document.getElementById('ptsComposerOfferSwag')?.addEventListener('change', (event) => {
      state.offerSwag = event.target.checked === true;
      renderSwagOptions();
      void loadSwagOptions();
    });

    const assigneeSection = document.getElementById('ptsSectionAssigneeTitle')?.closest('details');
    assigneeSection?.addEventListener('toggle', () => {
      if (assigneeSection.open) void loadAssigneeOptions();
    });
    const swagSection = document.getElementById('ptsSectionSwagTitle')?.closest('details');
    swagSection?.addEventListener('toggle', () => {
      if (swagSection.open) void loadSwagOptions();
    });

    document.getElementById('ptsComposerSwagList')?.addEventListener('change', () => {
      readFormIntoState();
    });

    const onSaved = (survey, label) => {
      if (state.inlinePageMode) {
        return promptInlineSaveSuccess(survey, label);
      }
      return promptModalSaveSuccess(survey, label);
    };

    document.getElementById('ptsComposerSaveDraft')?.addEventListener('click', async (event) => {
      const btn = event.currentTarget;
      btn.disabled = true;
      try {
        await saveComposer('draft', { onSaved });
      } catch (err) {
        await showToast(err.message || 'Unable to save draft.', 'danger');
      } finally {
        btn.disabled = false;
        updateComposerChrome();
      }
    });

    document.getElementById('ptsComposerSaveAssign')?.addEventListener('click', async (event) => {
      const btn = event.currentTarget;
      btn.disabled = true;
      try {
        await saveComposer('assign', { onSaved });
      } catch (err) {
        await showToast(err.message || 'Unable to save survey.', 'danger');
      } finally {
        btn.disabled = false;
        updateComposerChrome();
      }
    });

    document.getElementById('ptsComposerSave')?.addEventListener('click', async (event) => {
      const btn = event.currentTarget;
      btn.disabled = true;
      try {
        await saveComposer('save', { onSaved });
      } catch (err) {
        await showToast(err.message || 'Unable to save survey.', 'danger');
      } finally {
        btn.disabled = false;
        updateComposerChrome();
      }
    });

    document.getElementById('ptsComposerDelete')?.addEventListener('click', async () => {
      try {
        await deleteComposerSurvey({ onDeleted: onSaved });
      } catch (err) {
        showToast(err.message || 'Unable to delete survey.', 'danger');
      }
    });

    document.getElementById('ptsMarkSurveyClosed')?.addEventListener('click', () => {
      void markSurveyClosedFromPage();
    });
    document.querySelectorAll('#ptsMarkSwagSent').forEach((btn) => {
      btn.addEventListener('click', () => {
        void markSwagSentFromPage();
      });
    });
    document.getElementById('ptsComposerAddUpdate')?.addEventListener('click', () => {
      void openSurveyUpdateModalFromState();
    });

    document.querySelectorAll('.pts-survey-page-timeline-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const surveyId = String(state.surveyId || btn.getAttribute('data-survey-id') || '').trim();
        if (!surveyId) return;
        const surveyLabel = [state.studentName, surveyId].filter(Boolean).join(' · ')
          || String(btn.getAttribute('data-survey-label') || '').trim()
          || surveyId;
        if (global.postTrainingSurveyUpdateModal && typeof global.postTrainingSurveyUpdateModal.openTimeline === 'function') {
          global.postTrainingSurveyUpdateModal.openTimeline({
            surveyId,
            surveyLabel,
            showToast
          });
        }
      });
    });

    document.getElementById('ptsSurveyPickerList')?.addEventListener('click', (event) => {
      const item = event.target.closest('[data-survey-id]');
      if (!item) return;
      const surveyId = item.getAttribute('data-survey-id');
      const status = String(item.getAttribute('data-survey-status') || '').toLowerCase();
      if (status === 'read') {
        openViewerStub({ id: surveyId });
        return;
      }
      void openComposerForSurvey(surveyId);
    });

    document.getElementById('ptsSurveyPickerCreateAnother')?.addEventListener('click', async () => {
      const pickerList = document.getElementById('ptsSurveyPickerList');
      const studentId = pickerList?.dataset?.studentId || state.studentId || '';
      const studentName = pickerList?.dataset?.studentName || state.studentName || '';
      if (!studentId) return;
      await openComposerForStudent(studentId, studentName);
    });
  }

  let studentSearchTimer = null;

  function bindStudentSearchModal(onPick) {
    const input = document.getElementById('ptsStudentSearchInput');
    const results = document.getElementById('ptsStudentSearchResults');
    if (!input || !results) return;
    input.addEventListener('input', () => {
      clearTimeout(studentSearchTimer);
      const q = String(input.value || '').trim();
      if (q.length < 3) {
        results.classList.add('d-none');
        results.innerHTML = '';
        return;
      }
      studentSearchTimer = setTimeout(async () => {
        try {
          const data = await fetchJson(HUB_SEARCH + '?q=' + encodeURIComponent(q) + '&limit=12');
          const students = Array.isArray(data.results) ? data.results : [];
          if (!students.length) {
            results.innerHTML = '<li class="list-group-item text-muted border-0">No students found.</li>';
          } else {
            results.innerHTML = students.map((row) => (
              '<li class="list-group-item list-group-item-action pts-student-search-result" role="button" data-student-id="' + escapeHtml(row.id) + '" data-student-name="' + escapeHtml(row.name || row.displayName || '') + '">'
              + '<div class="fw-semibold">' + escapeHtml(row.name || row.displayName || row.id) + '</div>'
              + '<div class="small text-muted font-monospace">' + escapeHtml(row.id) + '</div>'
              + '</li>'
            )).join('');
          }
          results.classList.remove('d-none');
        } catch (err) {
          results.innerHTML = '<li class="list-group-item text-danger">' + escapeHtml(err.message) + '</li>';
          results.classList.remove('d-none');
        }
      }, 250);
    });
    results.addEventListener('click', async (event) => {
      const item = event.target.closest('[data-student-id]');
      if (!item) return;
      const studentId = item.getAttribute('data-student-id');
      const studentName = item.getAttribute('data-student-name') || '';
      getModal('postTrainingSurveyStudentSearchModal')?.hide();
      if (typeof onPick === 'function') {
        await onPick(studentId, studentName);
      } else {
        await openSurveyHubForStudent(studentId, studentName);
      }
    });
  }

  global.postTrainingSurveyComposer = {
    openComposerForStudent,
    openComposerForSurvey,
    submitComposer: async (opts) => {
      if (!(await ensureAssignAllowedWithoutEnrollments())) return;
      return saveComposer('assign', opts);
    },
    openViewerStub,
    openPicker: (surveys, studentId, studentName) => {
      persistHubStudentContext(studentId, studentName);
      renderSurveyHubList(surveys);
      setHubLoading(false);
      getModal('postTrainingSurveyPickerModal')?.show();
    },
    openSurveyHubForStudent,
    handleSurveyButtonForStudent,
    deleteSurveyById,
    markSurveyReadById,
    markSwagSentById,
    beginSurveyLoading,
    beginSurveyOperation,
    endSurveyLoading,
    mountSurveyFormPage,
    mountSurveyUpdateOnlyPage,
    openSurveyUpdateModalFromState,
    bindComposerEvents,
    bindStudentSearchModal
  };

  function shouldAutoBindComposerEvents() {
    return !document.getElementById('ptsSurveyFormBoot');
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      if (shouldAutoBindComposerEvents()) bindComposerEvents();
    });
  } else if (shouldAutoBindComposerEvents()) {
    bindComposerEvents();
  }
})(window);
