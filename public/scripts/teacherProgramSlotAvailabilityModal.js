(function (global) {
  'use strict';

  const BOOTSTRAP_URL = '/school/schedules/api/teacher-program-slot-availability/bootstrap';
  const EVALUATE_URL = '/school/schedules/api/teacher-program-slot-availability';
  const QUALIFIED_TEACHERS_URL = '/school/schedules/api/teacher-program-slot-availability/program-qualified-teachers';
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
    lastResultsPayload: null,
    preserveResultsOnHide: false,
    lastCheckContext: null,
    canManageProgramQualifiedTeachers: false,
    qualifiedTeachersDraft: [],
    qualifiedTeachersManageCanEdit: false,
    qualifiedTeachersModal: null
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

  function inferTpsaMessageIcon(message, title, options = {}) {
    if (options.icon) return String(options.icon).trim() || 'info';
    const combined = `${String(title || '').toLowerCase()} ${String(message || '').toLowerCase()}`;
    if (/fail|error|unable to|not found|invalid|permission/.test(combined)) return 'error';
    if (/saved|success/.test(combined)) return 'success';
    if (/conflict|warning|overlap|cannot/.test(combined)) return 'warning';
    return 'info';
  }

  function clearTpsaInlineAlert(elementId) {
    const el = qs(elementId);
    if (!el) return;
    el.classList.add('d-none');
    el.textContent = '';
  }

  function formatTpsaMessageList(messages) {
    const list = (Array.isArray(messages) ? messages : [messages])
      .map((row) => String(row || '').trim())
      .filter(Boolean);
    if (list.length <= 1) return list[0] || '';
    return `<ul class="mb-0 ps-3">${list.map((row) => `<li>${escapeHtml(row)}</li>`).join('')}</ul>`;
  }

  async function showTpsaMessage(message, title = 'Teacher availability', options = {}) {
    const messages = Array.isArray(message) ? message : [message];
    const text = formatTpsaMessageList(messages);
    if (!text) return;
    const icon = inferTpsaMessageIcon(text, title, options);
    const useHtml = options.html === true || (Array.isArray(message) && message.length > 1);
    if (typeof global.showMessageModal === 'function' && global.document.getElementById('messageModal')) {
      await global.showMessageModal({
        title,
        icon,
        message: text,
        html: useHtml,
        size: options.size || 'md',
        buttons: [{ text: options.okText || 'OK', class: options.okClass || 'btn-primary' }]
      });
      return;
    }
    const el = qs(options.fallbackElementId || 'tpsaError');
    if (!el) return;
    el.textContent = Array.isArray(message)
      ? messages.join('\n')
      : String(message || '').trim();
    el.classList.remove('d-none');
  }

  function setError(message) {
    clearTpsaInlineAlert('tpsaError');
    const text = String(message || '').trim();
    if (!text) return;
    void showTpsaMessage(text, 'Teacher availability', { icon: 'error' });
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

  function readMasterScheduleViewerConfig() {
    const el = global.document.getElementById('masterScheduleViewerConfig');
    if (!el) return {};
    try {
      return JSON.parse(el.textContent || '{}');
    } catch (_) {
      return {};
    }
  }

  function timelineHourToClockInput(hour) {
    const h = Math.max(0, Math.min(23, Math.floor(Number(hour) || 0)));
    return `${String(h).padStart(2, '0')}:00`;
  }

  function readMasterScheduleDisplayHourRange() {
    if (typeof global.MasterScheduleViewerUi?.getDisplayHourClockRange === 'function') {
      const range = global.MasterScheduleViewerUi.getDisplayHourClockRange();
      const start = String(range?.start || '').trim();
      const end = String(range?.end || '').trim();
      if (start && end) return { start, end };
    }
    const start = String(global.document.getElementById('scheduleTimelineStartInput')?.value || '').trim();
    const end = String(global.document.getElementById('scheduleTimelineEndInput')?.value || '').trim();
    if (start && end) return { start, end };
    const prefs = readMasterScheduleViewerConfig().initialScheduleViewerPrefs;
    if (prefs && typeof prefs === 'object') {
      const core = global.SessionCalendarCore;
      if (core?.resolveTimelineBounds) {
        const bounds = core.resolveTimelineBounds({
          timelineStartHour: prefs.timelineStartHour,
          timelineEndHour: prefs.timelineEndHour
        });
        return {
          start: timelineHourToClockInput(bounds.startHour),
          end: timelineHourToClockInput(bounds.endHour)
        };
      }
    }
    return null;
  }

  function syncDayWindowFromDisplayHours() {
    const range = readMasterScheduleDisplayHourRange();
    if (!range) return false;
    const startMin = clockToMinutes(range.start);
    const endMin = clockToMinutes(range.end);
    if (!Number.isFinite(startMin) || !Number.isFinite(endMin) || endMin <= startMin) return false;
    state.defaultDayWindowStart = range.start;
    state.defaultDayWindowEnd = range.end;
    if (qs('tpsaDayWindowStart')) qs('tpsaDayWindowStart').value = range.start;
    if (qs('tpsaDayWindowEnd')) qs('tpsaDayWindowEnd').value = range.end;
    updateDayWindowSummary();
    return true;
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

  function weekMondayKey(isoDate) {
    const core = global.SessionCalendarCore;
    if (core?.mondayOfWeek) {
      return String(core.mondayOfWeek(isoDate) || '').trim();
    }
    const token = String(isoDate || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(token)) return token;
    const anchor = new Date(`${token}T00:00:00`);
    if (Number.isNaN(anchor.getTime())) return token;
    const offset = (anchor.getDay() + 6) % 7;
    anchor.setDate(anchor.getDate() - offset);
    const y = anchor.getFullYear();
    const m = String(anchor.getMonth() + 1).padStart(2, '0');
    const d = String(anchor.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  function weekBoundaryFlagsForDates(dates) {
    const list = (Array.isArray(dates) ? dates : [])
      .map((date) => String(date || '').trim())
      .filter(Boolean);
    return list.map((date, index) => {
      const weekKey = weekMondayKey(date);
      const prevWeek = index > 0 ? weekMondayKey(list[index - 1]) : '';
      const nextWeek = index < list.length - 1 ? weekMondayKey(list[index + 1]) : '';
      return {
        weekStart: !prevWeek || weekKey !== prevWeek,
        weekEnd: !nextWeek || weekKey !== nextWeek
      };
    });
  }

  function isWindowChunkBusy(entry) {
    if (typeof entry === 'boolean') return entry;
    return Boolean(entry?.busy);
  }

  function windowChunkDepartments(entry) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return [];
    return Array.isArray(entry.departments) ? entry.departments : [];
  }

  function formatScheduleGridCellTooltip({ dateTitle, timeRange, chunkEntry, isHoliday }) {
    const timePart = String(timeRange || '').trim();
    const line1 = timePart ? `${dateTitle} · ${escapeHtml(timePart)}` : dateTitle;
    if (isHoliday) return `${line1}\nHoliday`;
    if (!isWindowChunkBusy(chunkEntry)) return line1;
    const departments = windowChunkDepartments(chunkEntry)
      .map((name) => String(name || '').trim())
      .filter(Boolean);
    if (!departments.length) return line1;
    return `${line1}\n${escapeHtml(departments.join(' · '))}`;
  }

  function countDayWindowGridCells(teacher, dateColumns) {
    const busyByDate = teacher?.windowBusyByDate || {};
    let busy = 0;
    let total = 0;
    dateColumns.forEach(({ date }) => {
      const flags = Array.isArray(busyByDate[date]) ? busyByDate[date] : [];
      flags.forEach((entry) => {
        total += 1;
        if (isWindowChunkBusy(entry)) busy += 1;
      });
    });
    return { busy, total, free: Math.max(0, total - busy) };
  }

  function setDayWindowModalError(message) {
    clearTpsaInlineAlert('tpsaDayWindowModalError');
    const text = String(message || '').trim();
    if (!text) return;
    void showTpsaMessage(text, 'Day window', { icon: 'error' });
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
    if (modalEl && global.SchoolModalStack?.mountModalToBody) {
      global.SchoolModalStack.mountModalToBody(modalEl);
    }
    if (modalEl && global.SchoolModalStack?.raiseAboveOpenModals) {
      global.SchoolModalStack.raiseAboveOpenModals(modalEl);
    }
  }

  function subtractOneIsoDate(isoDate) {
    const token = String(isoDate || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(token)) return '';
    const cursor = new Date(`${token}T12:00:00Z`);
    cursor.setUTCDate(cursor.getUTCDate() - 1);
    return cursor.toISOString().slice(0, 10);
  }

  function resolveInactiveEffectiveToDate() {
    const today = new Date().toISOString().slice(0, 10);
    const checkStart = String(state.results?.startDate || state.lastCheckContext?.startDate || '').trim();
    if (checkStart && checkStart < today) return subtractOneIsoDate(checkStart);
    return subtractOneIsoDate(today);
  }

  function getQualifiedTeachersModal() {
    if (state.qualifiedTeachersModal) return state.qualifiedTeachersModal;
    const el = qs('tpsaProgramQualifiedTeachersModal');
    if (el && global.bootstrap?.Modal) {
      if (el.parentElement !== global.document.body) global.document.body.appendChild(el);
      state.qualifiedTeachersModal = global.bootstrap.Modal.getOrCreateInstance(el);
    }
    return state.qualifiedTeachersModal;
  }

  function setQualifiedTeachersManageError(message, options = {}) {
    clearTpsaInlineAlert('tpsaProgramQualifiedTeachersError');
    const messages = Array.isArray(options.errors)
      ? options.errors
      : [message];
    const text = messages.map((row) => String(row || '').trim()).filter(Boolean).join('\n');
    if (!text) return;
    void showTpsaMessage(messages.length > 1 ? messages : text, 'Qualified teachers', {
      icon: 'error',
      title: options.title || 'Qualified teachers'
    });
  }

  function cloneQualifiedTeacherRows(rows) {
    return (Array.isArray(rows) ? rows : []).map((row) => ({
      qualificationId: String(row?.qualificationId || row?.id || '').trim(),
      teacherId: String(row?.teacherId || '').trim(),
      teacherName: String(row?.teacherName || row?.teacherId || '').trim(),
      effectiveFrom: String(row?.effectiveFrom || '').trim(),
      effectiveTo: String(row?.effectiveTo || '').trim(),
      notes: String(row?.notes || '').trim(),
      teacherStatus: String(row?.teacherStatus || '').trim(),
      activeForCheckRange: row?.activeForCheckRange === true
    }));
  }

  function bindQualifiedTeacherRow(wrap, index, canEdit) {
    if (!canEdit) return;
    const setValue = (key, value) => {
      if (!state.qualifiedTeachersDraft[index]) return;
      state.qualifiedTeachersDraft[index][key] = value;
      state.qualifiedTeachersDraft[index]._draftDirty = true;
    };
    wrap.querySelector('.tpsa-qualified-from')?.addEventListener('change', (e) => {
      setValue('effectiveFrom', e.target.value);
    });
    wrap.querySelector('.tpsa-qualified-to')?.addEventListener('change', (e) => {
      setValue('effectiveTo', e.target.value);
    });
    wrap.querySelector('.tpsa-qualified-notes')?.addEventListener('input', (e) => {
      setValue('notes', e.target.value);
    });
    wrap.querySelector('.tpsa-qualified-inactive')?.addEventListener('click', () => {
      setValue('effectiveTo', resolveInactiveEffectiveToDate());
      renderQualifiedTeachersManageList();
    });
    wrap.querySelector('.tpsa-qualified-remove')?.addEventListener('click', () => {
      state.qualifiedTeachersDraft.splice(index, 1);
      renderQualifiedTeachersManageList();
    });
    wrap.querySelector('.tpsa-qualified-save-row')?.addEventListener('click', () => {
      void saveQualifiedTeachersManage({ rowIndex: index, partialSave: true });
    });
    wrap.querySelector('.tpsa-qualified-pick')?.addEventListener('click', () => {
      openQualifiedTeacherPicker(index);
    });
  }

  function renderQualifiedTeachersManageList() {
    const listEl = qs('tpsaProgramQualifiedTeachersList');
    const emptyEl = qs('tpsaProgramQualifiedTeachersEmpty');
    if (!listEl) return;
    const rows = Array.isArray(state.qualifiedTeachersDraft) ? state.qualifiedTeachersDraft : [];
    const canEdit = state.qualifiedTeachersManageCanEdit === true;
    listEl.innerHTML = '';
    emptyEl?.classList.toggle('d-none', rows.length > 0);
    rows.forEach((row, index) => {
      const wrap = global.document.createElement('div');
      wrap.className = 'border rounded p-3 bg-white';
      const teacherLabel = escapeHtml(row.teacherName || row.teacherId || '—');
      const teacherEditHref = row.teacherId
        ? `/school/teachers/edit/${encodeURIComponent(row.teacherId)}`
        : '';
      const statusBits = [];
      if (row.teacherStatus && row.teacherStatus !== 'Active') statusBits.push('Teacher inactive');
      if (row.activeForCheckRange === false) statusBits.push('Not active for check dates');
      const showRowSave = canEdit && (!row.qualificationId || row._draftDirty === true);
      const actionsHtml = canEdit
        ? `<div class="d-flex flex-wrap gap-1">`
          + (showRowSave
            ? `<button type="button" class="btn btn-sm btn-primary tpsa-qualified-save-row" title="Save this teacher">Save</button>`
            : '')
          + `<button type="button" class="btn btn-sm btn-outline-warning tpsa-qualified-inactive" title="Mark inactive">Mark inactive</button>`
          + `<button type="button" class="btn btn-sm btn-outline-danger tpsa-qualified-remove" title="Remove"><i class="bi bi-trash"></i></button>`
          + `</div>`
        : '';
      const pickBtn = canEdit && !row.teacherId
        ? '<button type="button" class="btn btn-outline-primary btn-sm tpsa-qualified-pick" title="Select teacher" aria-label="Select teacher"><i class="bi bi-search" aria-hidden="true"></i></button>'
        : '';
      const ro = canEdit ? '' : ' readonly';
      wrap.innerHTML = `<div class="d-flex justify-content-between align-items-center mb-2 flex-wrap gap-2">`
        + `<div class="fw-bold small text-muted">Qualification #${index + 1}</div>${actionsHtml}</div>`
        + (statusBits.length ? `<div class="small text-warning mb-2">${escapeHtml(statusBits.join(' · '))}</div>` : '')
        + `<div class="row g-2"><div class="col-md-4"><label class="form-label fw-bold small">Teacher</label>`
        + `<div class="input-group"><input type="text" class="form-control form-control-sm tpsa-qualified-teacher-name" value="${teacherLabel}" readonly>`
        + `${pickBtn}</div>`
        + (teacherEditHref ? `<a href="${teacherEditHref}" class="small" target="_blank" rel="noopener noreferrer">Open teacher profile</a>` : '')
        + `</div><div class="col-md-2"><label class="form-label fw-bold small">Effective From</label>`
        + `<input type="date" class="form-control form-control-sm tpsa-qualified-from" value="${escapeHtml(row.effectiveFrom || '')}"${ro}></div>`
        + `<div class="col-md-2"><label class="form-label fw-bold small">Effective To</label>`
        + `<input type="date" class="form-control form-control-sm tpsa-qualified-to" value="${escapeHtml(row.effectiveTo || '')}"${ro}></div>`
        + `<div class="col-md-4"><label class="form-label fw-bold small">Notes</label>`
        + `<input type="text" class="form-control form-control-sm tpsa-qualified-notes" value="${escapeHtml(row.notes || '')}"${ro}></div></div>`;
      bindQualifiedTeacherRow(wrap, index, canEdit);
      listEl.appendChild(wrap);
    });
  }

  function qualifiedTeachersCheckQuery() {
    const params = new URLSearchParams({
      programId: state.programId,
      departmentId: state.departmentId
    });
    const start = String(
      state.results?.startDate
      || state.lastCheckContext?.startDate
      || qs('tpsaStartDate')?.value
      || ''
    ).trim();
    const end = String(
      state.results?.endDate
      || state.lastCheckContext?.endDate
      || qs('tpsaEndDate')?.value
      || ''
    ).trim();
    if (start) params.set('checkStartDate', start);
    if (end) params.set('checkEndDate', end);
    return params.toString();
  }

  async function loadQualifiedTeachersForManage(options = {}) {
    const silent = options.silent === true;
    if (!silent) qs('tpsaProgramQualifiedTeachersLoading')?.classList.remove('d-none');
    setQualifiedTeachersManageError('');
    try {
      const res = await fetch(`${QUALIFIED_TEACHERS_URL}?${qualifiedTeachersCheckQuery()}`, {
        credentials: 'same-origin',
        headers: { Accept: 'application/json' }
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || body.status === 'error') {
        throw new Error(body.message || 'Unable to load qualified teachers.');
      }
      state.qualifiedTeachersManageCanEdit = body.canManageProgramQualifiedTeachers === true;
      state.qualifiedTeachersDraft = cloneQualifiedTeacherRows(body.items);
      renderQualifiedTeachersManageList();
    } finally {
      if (!silent) qs('tpsaProgramQualifiedTeachersLoading')?.classList.add('d-none');
    }
  }

  function beginTpsaQualifiedTeachersSaveLoading(partialSave) {
    if (typeof global.showLoading !== 'function') return null;
    return global.showLoading({
      title: 'Qualified teachers',
      note: partialSave ? 'Saving qualification…' : 'Saving qualified teachers…',
      operation: 'Saving'
    });
  }

  function endTpsaQualifiedTeachersSaveLoading(loadingToken) {
    if (typeof global.hideLoading !== 'function') return;
    global.hideLoading(loadingToken != null ? loadingToken : { force: true });
  }

  function syncQualifiedTeachersManageChrome() {
    const canEdit = state.qualifiedTeachersManageCanEdit === true;
    qs('tpsaProgramQualifiedTeachersReadOnlyHint')?.classList.toggle('d-none', canEdit);
    qs('tpsaProgramQualifiedTeachersManageHint')?.classList.toggle('d-none', !canEdit);
    qs('tpsaProgramQualifiedTeachersAddBtn')?.classList.toggle('d-none', !canEdit);
    qs('tpsaProgramQualifiedTeachersSaveBtn')?.classList.toggle('d-none', !canEdit);
    const subtitle = qs('tpsaProgramQualifiedTeachersSubtitle');
    if (subtitle) {
      const dept = String(state.departmentName || '').trim();
      const prog = String(state.programLabel || state.programId || '').trim();
      subtitle.textContent = dept ? `${dept} · ${prog}` : prog;
    }
  }

  function openQualifiedTeacherPicker(targetIndex) {
    if (!global.GenericPicker || !global.GenericPickerPresets?.teacher) return;
    global.GenericPicker.open(global.GenericPickerPresets.teacher({
      title: 'Select qualified teacher',
      context: global.GenericPickerContexts
        ? global.GenericPickerContexts.activeOrganizationScope({ label: 'Active Organization' })
        : undefined,
      onSelect: (selected) => {
        const item = Array.isArray(selected) ? selected[0] : selected;
        if (!item) return;
        const teacherId = String(item.id || '').trim();
        if (!teacherId) return;
        const teacherName = String(
          item.displayName || item.name
          || `${String(item.firstName || '').trim()} ${String(item.lastName || '').trim()}`.trim()
          || teacherId
        ).trim();
        const row = state.qualifiedTeachersDraft[targetIndex];
        if (!row) return;
        row.teacherId = teacherId;
        row.teacherName = teacherName;
        row._draftDirty = true;
        renderQualifiedTeachersManageList();
      }
    }));
  }

  function addQualifiedTeacherRow() {
    state.qualifiedTeachersDraft.push({
      qualificationId: '',
      teacherId: '',
      teacherName: '',
      effectiveFrom: '',
      effectiveTo: '',
      notes: '',
      teacherStatus: 'Active',
      activeForCheckRange: true
    });
    renderQualifiedTeachersManageList();
    openQualifiedTeacherPicker(state.qualifiedTeachersDraft.length - 1);
  }

  async function handleManageQualifiedTeachersClick() {
    if (!state.programId) {
      void showTpsaMessage(
        'Pick a program first, then you can manage which teachers are qualified for it.',
        'Teacher availability',
        { icon: 'info' }
      );
      return;
    }
    await openQualifiedTeachersManageModal();
  }

  async function openQualifiedTeachersManageModal() {
    if (!state.programId) return;
    setQualifiedTeachersManageError('');
    syncQualifiedTeachersManageChrome();
    const el = qs('tpsaProgramQualifiedTeachersModal');
    getQualifiedTeachersModal()?.show();
    raiseNestedModal(el);
    await loadQualifiedTeachersForManage();
    syncQualifiedTeachersManageChrome();
  }

  function qualifiedTeacherRowPayload(row) {
    return {
      teacherId: row.teacherId,
      qualificationId: row.qualificationId,
      effectiveFrom: row.effectiveFrom,
      effectiveTo: row.effectiveTo,
      notes: row.notes
    };
  }

  async function saveQualifiedTeachersManage(options = {}) {
    if (!state.qualifiedTeachersManageCanEdit) return;
    setQualifiedTeachersManageError('');
    const partialSave = options.partialSave === true
      || (typeof options.rowIndex === 'number' && Number.isFinite(options.rowIndex));
    const rowIndex = typeof options.rowIndex === 'number' ? options.rowIndex : -1;
    const draftRows = partialSave && rowIndex >= 0
      ? [state.qualifiedTeachersDraft[rowIndex]].filter((row) => row && row.teacherId)
      : state.qualifiedTeachersDraft.filter((row) => row.teacherId);
    const payload = {
      programId: state.programId,
      departmentId: state.departmentId,
      partialSave,
      qualifiedTeachers: draftRows.map(qualifiedTeacherRowPayload)
    };
    const saveBtn = qs('tpsaProgramQualifiedTeachersSaveBtn');
    const rowSaveBtn = rowIndex >= 0
      ? qs('tpsaProgramQualifiedTeachersList')?.querySelectorAll('.tpsa-qualified-save-row')?.[rowIndex]
      : null;
    if (saveBtn) saveBtn.disabled = true;
    if (rowSaveBtn) rowSaveBtn.disabled = true;
    const loadingToken = beginTpsaQualifiedTeachersSaveLoading(partialSave);
    try {
      const res = await fetch(QUALIFIED_TEACHERS_URL, {
        method: 'PUT',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(payload)
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || body.status === 'error') {
        const err = new Error(body.message || 'Unable to save qualified teachers.');
        if (Array.isArray(body.errors) && body.errors.length) err.details = body.errors;
        throw err;
      }
      await loadQualifiedTeachersForManage({ silent: true });
      if (partialSave) {
        void showTpsaMessage('Qualification saved for this teacher.', 'Qualified teachers', { icon: 'success' });
        return;
      }
      getQualifiedTeachersModal()?.hide();
      if (typeof global.showMessageModal === 'function' && global.document.getElementById('messageModal')) {
        const rerun = await global.showMessageModal({
          title: 'Qualified teachers',
          icon: 'success',
          message: 'Qualified teachers were saved.',
          buttons: [
            { text: 'Not now', class: 'btn-secondary btn-md' },
            { text: 'Re-run check', class: 'btn-primary btn-md' }
          ]
        });
        if (rerun === 'Re-run check') await runCheck();
      } else if (global.confirm('Qualified teachers were saved. Re-run the availability check now?')) {
        await runCheck();
      }
    } catch (error) {
      const errors = Array.isArray(error?.details) && error.details.length
        ? error.details
        : [error?.message || 'Unable to save qualified teachers.'];
      setQualifiedTeachersManageError(errors[0], { errors, title: 'Could not save qualified teachers' });
    } finally {
      endTpsaQualifiedTeachersSaveLoading(loadingToken);
      if (saveBtn) saveBtn.disabled = false;
      if (rowSaveBtn) rowSaveBtn.disabled = false;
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
    const gearBtn = qs('tpsaManageQualifiedTeachersBtn');
    const formGearBtn = qs('tpsaManageQualifiedTeachersFormBtn');
    const canManage = state.canManageProgramQualifiedTeachers === true;
    checkBtn?.classList.toggle('d-none', state.step !== 'form');
    backBtn?.classList.toggle('d-none', state.step !== 'results');
    formGearBtn?.classList.toggle('d-none', state.step !== 'form' || !canManage);
    gearBtn?.classList.toggle('d-none', state.step !== 'results' || !canManage || !state.programId);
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
        updateChrome();
        setError('');
      }
    });
    raiseProgramPickerModal();
  }

  function buildBarSegmentsForDisplay(daySegments, displayDates, holidayDates) {
    const dates = Array.isArray(displayDates) ? displayDates : [];
    if (!dates.length) return Array.isArray(daySegments) ? daySegments : [];
    const holidaySet = new Set(Array.isArray(holidayDates) ? holidayDates : []);
    const byDate = new Map();
    (Array.isArray(daySegments) ? daySegments : []).forEach((seg) => {
      const date = String(seg?.date || '').trim();
      if (date) byDate.set(date, seg);
    });
    return dates.map((date) => {
      if (holidaySet.has(date)) {
        return {
          date,
          isHoliday: true,
          slotMinutes: 1,
          conflictMinutes: 0,
          freeMinutes: 0
        };
      }
      const row = byDate.get(date);
      if (row) return { ...row, isHoliday: false };
      return {
        date,
        isHoliday: false,
        slotMinutes: 1,
        conflictMinutes: 0,
        freeMinutes: 1
      };
    });
  }

  function renderAvailabilityBar(daySegments, { holidayDates } = {}) {
    const segments = Array.isArray(daySegments) ? daySegments : [];
    if (!segments.length) {
      return '<div class="tpsa-avail-bar" aria-hidden="true"></div>';
    }
    const holidaySet = new Set(Array.isArray(holidayDates) ? holidayDates : []);
    const segmentDates = segments.map((seg) => String(seg?.date || '').trim());
    const weekFlags = weekBoundaryFlagsForDates(segmentDates);
    const inner = segments.map((seg, index) => {
      const date = String(seg?.date || '').trim();
      const isHoliday = Boolean(seg?.isHoliday) || holidaySet.has(date);
      const slotMin = Math.max(1, Number(seg.slotMinutes) || 1);
      const conflictMin = Math.max(0, Number(seg.conflictMinutes) || 0);
      const freeMin = Math.max(0, slotMin - conflictMin);
      const freePct = isHoliday ? 0 : (freeMin / slotMin) * 100;
      const conflictPct = isHoliday ? 100 : 100 - freePct;
      const flags = weekFlags[index] || {};
      const weekCls = [
        flags.weekStart ? 'tpsa-avail-segment-week-start' : '',
        flags.weekEnd ? 'tpsa-avail-segment-week-end' : ''
      ].filter(Boolean).join(' ');
      const holidayCls = isHoliday ? ' tpsa-avail-segment-holiday' : '';
      return ''
        + `<div class="tpsa-avail-segment${weekCls ? ` ${weekCls}` : ''}${holidayCls}">`
        + (freePct > 0 ? `<div class="tpsa-avail-segment-free" style="width:${freePct}%"></div>` : '')
        + (conflictPct > 0 ? `<div class="tpsa-avail-segment-conflict${isHoliday ? ' tpsa-avail-segment-conflict-holiday' : ''}" style="width:${conflictPct}%"></div>` : '')
        + '</div>';
    }).join('');
    return `<div class="tpsa-avail-bar" role="img" aria-label="Availability by class day">${inner}</div>`;
  }

  function renderDayWindowScheduleGrid(teacher, { dateColumns, timeChunks }) {
    const busyByDate = teacher?.windowBusyByDate || {};
    if (!dateColumns.length || !timeChunks.length) {
      return '<div class="text-muted small">No class days or time chunks to display.</div>';
    }
  const timeRows = timeChunks.map((chunk, chunkIdx) => {
      const startTime = String(chunk?.startTime || '');
      const endTime = String(chunk?.endTime || '');
      const onHour = startTime.endsWith(':00');
      const timeRange = `${startTime}–${endTime}`;
      const timeTitle = escapeHtml(timeRange);
      const label = onHour ? escapeHtml(startTime.slice(0, 5)) : '';
      return { chunkIdx, timeRange, timeTitle, label, onHour };
    });
    const columnHtml = dateColumns.map(({ header, date, dateTitle, weekStart, weekEnd, isHoliday }) => {
      const weekCls = [
        weekStart ? 'tpsa-schedule-grid-week-start' : '',
        weekEnd ? 'tpsa-schedule-grid-week-end' : ''
      ].filter(Boolean).join(' ');
      const holidayCls = isHoliday ? ' tpsa-schedule-grid-col-holiday' : '';
      let col = `<div class="tpsa-schedule-grid-col${weekCls ? ` ${weekCls}` : ''}${holidayCls}">`;
      col += `<div class="tpsa-schedule-grid-date${isHoliday ? ' tpsa-schedule-grid-date-holiday' : ''}" title="${dateTitle}"><span class="tpsa-schedule-grid-date-label">${header}</span></div>`;
      timeRows.forEach(({ chunkIdx, timeRange }) => {
        const flags = Array.isArray(busyByDate[date]) ? busyByDate[date] : [];
        const chunkEntry = flags[chunkIdx];
        const isBusy = !isHoliday && isWindowChunkBusy(chunkEntry);
        let cls = 'tpsa-schedule-grid-cell-free';
        if (isHoliday) cls = 'tpsa-schedule-grid-cell-holiday';
        else if (isBusy) cls = 'tpsa-schedule-grid-cell-busy';
        const title = formatScheduleGridCellTooltip({
          dateTitle,
          timeRange,
          chunkEntry,
          isHoliday
        });
        col += `<div class="tpsa-schedule-grid-cell ${cls}" title="${title}" aria-label="${title}"></div>`;
      });
      col += '</div>';
      return col;
    }).join('');
    const timeCol = timeRows.map(({ label, onHour, timeTitle }) => (
      `<div class="tpsa-schedule-grid-time${onHour ? ' tpsa-schedule-grid-time-hour' : ''}" title="${timeTitle}">${label}</div>`
    )).join('');
    return ''
      + '<div class="tpsa-schedule-grid-wrap">'
      + `<div class="tpsa-schedule-grid-layout" role="img" aria-label="Time by day grid in 30 minute blocks">`
      + `<div class="tpsa-schedule-grid-time-col"><div class="tpsa-schedule-grid-corner" aria-hidden="true"></div>${timeCol}</div>`
      + `<div class="tpsa-schedule-grid-dates">${columnHtml}</div>`
      + '</div></div>';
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

  function readProgramAvailabilityViewRange() {
    const startFromResults = String(state.results?.startDate || '').trim();
    const endFromResults = String(state.results?.endDate || '').trim();
    if (startFromResults && endFromResults) {
      return { startDate: startFromResults, endDate: endFromResults };
    }
    const startDate = String(qs('tpsaStartDate')?.value || '').trim();
    if (readTpsaLimitMode() === 'endDate') {
      const endDate = String(qs('tpsaEndDate')?.value || '').trim();
      if (startDate && endDate) return { startDate, endDate };
    }
    return { startDate: '', endDate: '' };
  }

  function resolveTeacherScheduleViewRange() {
    return readProgramAvailabilityViewRange();
  }

  function captureAvailabilityCheckContext() {
    return {
      programId: state.programId,
      departmentId: state.departmentId,
      programLabel: state.programLabel,
      limitMode: readTpsaLimitMode(),
      sessionCount: Number(qs('tpsaSessionCount')?.value || 4),
      skipHolidays: Boolean(qs('tpsaSkipHolidays')?.checked),
      weekdays: selectedWeekdays(),
      evaluationMode: hasSlotStartTime() ? 'slot' : 'dayWindow',
      startTime: String(qs('tpsaStartTime')?.value || '').trim(),
      durationMinutes: readTpsaDurationMinutes(),
      dayWindowStart: String(qs('tpsaDayWindowStart')?.value || '').trim(),
      dayWindowEnd: String(qs('tpsaDayWindowEnd')?.value || '').trim()
    };
  }

  function buildTeacherAvailabilityEnrollContext(teacher) {
    const results = state.results || {};
    const { startDate, endDate } = resolveTeacherScheduleViewRange();
    const checkContext = results.checkContext || state.lastCheckContext || captureAvailabilityCheckContext();
    return {
      teacherPersonId: String(teacher?.personId || '').trim(),
      teacherDisplayName: String(teacher?.displayName || teacher?.personId || '').trim(),
      startDate,
      endDate,
      programId: checkContext.programId || state.programId,
      departmentId: checkContext.departmentId || state.departmentId,
      displayDates: Array.isArray(results.displayDates) ? results.displayDates : [],
      occurrenceDates: Array.isArray(results.occurrenceDates) ? results.occurrenceDates : [],
      holidayDates: Array.isArray(results.holidayDates) ? results.holidayDates : [],
      ...checkContext
    };
  }

  function canEnrollStudentsFromTeacherAvailability() {
    const enroll = global.MasterScheduleEnrollStudents;
    if (typeof enroll?.startFromTeacherAvailability !== 'function') return false;
    const { startDate, endDate } = resolveTeacherScheduleViewRange();
    return Boolean(startDate && endDate);
  }

  function startTeacherAvailabilityEnroll(teacher) {
    const enroll = global.MasterScheduleEnrollStudents;
    const ctx = buildTeacherAvailabilityEnrollContext(teacher);
    if (typeof enroll?.startFromTeacherAvailability !== 'function') {
      setError('Enroll students is unavailable on this page.');
      return;
    }
    setError('');
    void enroll.startFromTeacherAvailability(ctx);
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
      setError('Run the availability check with a valid program date range before opening the schedule view.');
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
            startTeacherAvailabilityEnroll({ personId, displayName });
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
        if (!loadedEvents.length) {
          global.setTimeout(() => {
            const hintEl = global.document.getElementById('sessionEnrollmentCalendarHint');
            if (!hintEl) return;
            hintEl.textContent = `No class sessions, work sessions, or approved leave for ${displayName} in this program date range.`;
            hintEl.classList.remove('d-none');
          }, 0);
        }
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

  function renderTeacherResult(teacher, windowGrid, gridMeta = {}) {
    let statsSuffix;
    let availability;
    const holidayDates = Array.isArray(gridMeta.holidayDates) ? gridMeta.holidayDates : [];
    if (windowGrid) {
      const activeColumns = windowGrid.dateColumns.filter((col) => !col.isHoliday);
      const { free, total } = countDayWindowGridCells(teacher, activeColumns);
      statsSuffix = total ? `${free}/${total} free 30-min chunks` : 'no schedule grid';
      availability = renderDayWindowScheduleGrid(teacher, windowGrid);
    } else {
      statsSuffix = `${escapeHtml(teacher.conflictPercent ?? 0)}% conflict`;
      const barSegments = buildBarSegmentsForDisplay(
        teacher.daySegments,
        gridMeta.displayDates,
        holidayDates
      );
      availability = renderAvailabilityBar(barSegments, { holidayDates });
    }
    const personId = String(teacher?.personId || '').trim();
    const displayName = escapeHtml(teacher.displayName || personId || 'Teacher');
    const viewDisabled = !personId || !canOpenTeacherScheduleSessionView();
    const enrollDisabled = !personId || !canEnrollStudentsFromTeacherAvailability();
    const viewScheduleBtn = `<button type="button" class="btn btn-outline-primary btn-sm tpsa-view-teacher-schedule flex-shrink-0"`
      + `${viewDisabled ? ' disabled' : ''}`
      + ` data-person-id="${escapeHtml(personId)}"`
      + ` data-teacher-label="${displayName}"`
      + ` title="Open session view for this teacher across the program availability date range"`
      + ` aria-label="View schedule for ${displayName}">`
      + '<i class="bi bi-calendar-week me-1" aria-hidden="true"></i>View schedule</button>';
    const enrollBtn = `<button type="button" class="btn btn-outline-success btn-sm tpsa-enroll-teacher-students flex-shrink-0"`
      + `${enrollDisabled ? ' disabled' : ''}`
      + ` data-person-id="${escapeHtml(personId)}"`
      + ` data-teacher-label="${displayName}"`
      + ` title="Enroll students using this program date range and class days"`
      + ` aria-label="Enroll students for ${displayName}">`
      + '<i class="bi bi-person-plus me-1" aria-hidden="true"></i>Enroll Student(s)</button>';
    return '<div class="tpsa-teacher-row">'
      + '<div class="tpsa-teacher-row-head">'
      + `<div class="tpsa-teacher-head-text min-w-0 flex-grow-1">`
      + `<div class="tpsa-teacher-name">${displayName}</div>`
      + `<div class="tpsa-teacher-stats">${escapeHtml(teacher.freePercent ?? 0)}% free · ${statsSuffix}`
      + (Number.isFinite(teacher.sessionCount) ? ` · ${teacher.sessionCount} session(s) in range` : '')
      + '</div></div>'
      + `<div class="d-flex flex-wrap gap-1 flex-shrink-0">${enrollBtn}${viewScheduleBtn}</div>`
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
    const summaryEl = qs('tpsaResultsSummary');
    if (summaryEl) summaryEl.textContent = '';
    qs('tpsaResultsEmpty')?.classList.add('d-none');
    state.results = null;
    state.lastResultsPayload = null;
  }

  function showTeacherResult(event) {
    const tab = event.target;
    const results = state.results;
    const teacher = results?.teachers[Number(tab.dataset.teacherIndex)];
    const panel = qs(tab.getAttribute('aria-controls'));
    if (!teacher || !panel) return;

    results.activePanel?.replaceChildren();
    panel.innerHTML = renderTeacherResult(teacher, results.windowGrid, {
      displayDates: results.displayDates,
      holidayDates: results.holidayDates
    });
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
    const occurrenceDates = Array.isArray(payload.occurrenceDates) ? payload.occurrenceDates : [];
    const displayDates = (Array.isArray(payload.displayDates) && payload.displayDates.length)
      ? payload.displayDates
      : occurrenceDates;
    const holidaySet = new Set(Array.isArray(payload.holidayDates) ? payload.holidayDates : []);
    const weekFlags = weekBoundaryFlagsForDates(displayDates);
    if (payload.evaluationMode === 'dayWindow') {
      windowGrid = {
        dateColumns: displayDates.map((date, index) => ({
          date,
          header: escapeHtml(formatWeekdayColumnHeader(date)),
          dateTitle: escapeHtml(formatClassDateTooltip(date)),
          weekStart: Boolean(weekFlags[index]?.weekStart),
          weekEnd: Boolean(weekFlags[index]?.weekEnd),
          isHoliday: holidaySet.has(date)
        })),
        timeChunks: Array.isArray(payload.windowTimeChunks) ? payload.windowTimeChunks : []
      };
    }
    state.lastResultsPayload = payload;
    state.results = {
      teachers,
      windowGrid,
      activePanel: null,
      startDate: String(payload.startDate || '').trim(),
      endDate: String(payload.endDate || '').trim(),
      occurrenceDates,
      displayDates,
      holidayDates: Array.from(holidaySet),
      checkContext: state.lastCheckContext || captureAvailabilityCheckContext(),
      evaluationMode: String(payload.evaluationMode || '').trim(),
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

  function hideTeacherProgramSlotAvailabilityPreservingResults() {
    const modalEl = qs('teacherProgramSlotAvailabilityModal');
    if (!modalEl?.classList.contains('show')) return Promise.resolve();
    if (!state.results) {
      getModal()?.hide();
      return Promise.resolve();
    }
    state.preserveResultsOnHide = true;
    return new Promise((resolve) => {
      modalEl.addEventListener('hidden.bs.modal', () => resolve(), { once: true });
      getModal()?.hide();
    });
  }

  function applyBootstrapDefaults(body) {
    state.programChoices = Array.isArray(body.programChoices) ? body.programChoices : [];
    state.canManageProgramQualifiedTeachers = body.canManageProgramQualifiedTeachers === true;
    state.defaultDurationMinutes = Number(body.defaultDurationMinutes) || 180;
    state.defaultDayWindowStart = String(body.defaultDayWindowStart || '09:00').trim() || '09:00';
    state.defaultDayWindowEnd = String(body.defaultDayWindowEnd || '18:30').trim() || '18:30';
    if (qs('tpsaDayWindowStart')) qs('tpsaDayWindowStart').value = state.defaultDayWindowStart;
    if (qs('tpsaDayWindowEnd')) qs('tpsaDayWindowEnd').value = state.defaultDayWindowEnd;
    syncDayWindowFromDisplayHours();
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
    updateChrome();
  }

  async function runCheck() {
    if (state.checkRequest) return;
    setError('');
    syncDayWindowFromDisplayHours();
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
    state.lastCheckContext = captureAvailabilityCheckContext();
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
    qs('tpsaManageQualifiedTeachersBtn')?.addEventListener('click', () => {
      void handleManageQualifiedTeachersClick();
    });
    qs('tpsaManageQualifiedTeachersFormBtn')?.addEventListener('click', () => {
      void handleManageQualifiedTeachersClick();
    });
    qs('tpsaProgramQualifiedTeachersAddBtn')?.addEventListener('click', () => {
      addQualifiedTeacherRow();
    });
    qs('tpsaProgramQualifiedTeachersSaveBtn')?.addEventListener('click', () => {
      void saveQualifiedTeachersManage();
    });
    qs('tpsaTeacherTabs')?.addEventListener('shown.bs.tab', showTeacherResult);
    qs('tpsaTeacherPanels')?.addEventListener('click', (event) => {
      const enrollBtn = event.target.closest('.tpsa-enroll-teacher-students');
      if (enrollBtn && !enrollBtn.disabled) {
        const personId = String(enrollBtn.getAttribute('data-person-id') || '').trim();
        const results = state.results;
        const teacher = (Array.isArray(results?.teachers) ? results.teachers : [])
          .find((row) => String(row?.personId || '').trim() === personId);
        if (!teacher) return;
        startTeacherAvailabilityEnroll(teacher);
        return;
      }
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
      syncDayWindowFromDisplayHours();
      if (state.lastResultsPayload && state.results?.teachers?.length) {
        showStep('results');
        const resultFocus = renderResults(state.lastResultsPayload);
        getModal()?.show();
        resultFocus?.focus({ preventScroll: true });
        return;
      }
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
  global.hideTeacherProgramSlotAvailabilityPreservingResults = hideTeacherProgramSlotAvailabilityPreservingResults;
})(typeof window !== 'undefined' ? window : globalThis);
