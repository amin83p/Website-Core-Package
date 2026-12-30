(function (global) {
  'use strict';

  const deps = {
    canCreate: true,
    programChoices: [],
    cycleWindow: { startDate: '', endDate: '' },
    orgToday: '',
    defaultNote: '',
    approveNoteFallback: 'Approved from program registration shortcut',
    endpoints: {
      preview: '',
      apply: '',
      approvePrefix: ''
    },
    requestJson: null,
    showMsg: null,
    showBusy: null,
    hideBusy: null,
    formatMessage: null,
    htmlEscape: null,
    getStudent: null,
    getRegistrationDate: null,
    getModalController: null,
    onModalHidden: null,
    onAfterOneShotSuccess: null,
    onRetryFinalized: null,
    includeClassIdInPayload: false,
    classId: ''
  };

  let wired = false;
  let actionInProgress = false;
  let step = 'details';
  let previewState = null;
  let modalController = null;

  function qs(id) {
    return document.getElementById(id);
  }

  function escapeHtml(value) {
    if (typeof deps.htmlEscape === 'function') return deps.htmlEscape(value);
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatMessageHtml(message) {
    if (typeof deps.formatMessage === 'function') return deps.formatMessage(message);
    return escapeHtml(message || '');
  }

  async function notifyOutcome(style, message, title) {
    if (!deps.showMsg) return;
    const icon = style === 'success' ? 'success' : (style === 'danger' ? 'error' : (style === 'warning' ? 'warning' : 'info'));
    await deps.showMsg(title || 'Register Student In Program', icon, String(message || '').trim());
  }

  function validateCycleRegistrationDate(registrationDate) {
    const regDate = String(registrationDate || '').trim();
    const minDate = String(deps.cycleWindow?.startDate || '').trim();
    const maxDate = String(deps.cycleWindow?.endDate || '').trim();
    if (minDate && regDate && regDate < minDate) {
      return 'Program registration date cannot be before the cycle start (' + minDate + ').';
    }
    if (maxDate && regDate && regDate > maxDate) {
      return 'Program registration date cannot be after the cycle end (' + maxDate + ').';
    }
    return '';
  }

  function isPreviewReady(rowsOverride) {
    const rows = Array.isArray(rowsOverride)
      ? rowsOverride
      : (Array.isArray(previewState?.rows) ? previewState.rows : []);
    const status = String(rows[0]?.status || '').trim().toLowerCase();
    return rows.length === 1 && ['ready', 'warning'].includes(status);
  }

  function renderPreviewHtml(rows, message) {
    const list = Array.isArray(rows) ? rows : [];
    if (!list.length) {
      return '<div class="text-muted">' + escapeHtml(message || 'No preview rows returned.') + '</div>';
    }
    return list.map(function (row) {
      const issues = Array.isArray(row?.issues) ? row.issues : [];
      const status = String(row?.status || '').trim().toLowerCase();
      const badge = status === 'ready' || status === 'draft' || status === 'success'
        ? 'bg-success'
        : (status === 'warning' ? 'bg-warning text-dark' : 'bg-danger');
      const issueClass = status === 'warning' ? 'text-warning-emphasis' : 'text-danger';
      return ''
        + '<div class="border rounded p-2 bg-white mb-2">'
        + '<div class="d-flex justify-content-between gap-2">'
        + '<div class="fw-semibold">' + escapeHtml(row?.studentName || row?.studentId || 'Student') + '</div>'
        + '<span class="badge ' + badge + '">' + escapeHtml(status || '-') + '</span>'
        + '</div>'
        + '<div class="small text-muted">Fee Category: ' + escapeHtml(row?.feeCategory || '-') + ' | Account: <span class="font-monospace">' + escapeHtml(row?.studentAccountId || '-') + '</span></div>'
        + '<div class="small text-muted">Total Fee: <span class="fw-semibold">' + escapeHtml(Number(row?.totalAmount || 0).toFixed(2)) + '</span> | Transactions: <span class="fw-semibold">' + escapeHtml(row?.transactionCount || 0) + '</span></div>'
        + (row?.registrationId ? '<div class="small text-muted">Draft Registration: <span class="font-monospace">' + escapeHtml(row.registrationId) + '</span></div>' : '')
        + (issues.length ? '<div class="' + issueClass + ' small mt-1">' + issues.map(function (issue) { return formatMessageHtml(issue); }).join('<br>') + '</div>' : '')
        + (row?.message && !issues.length ? '<div class="small mt-1">' + formatMessageHtml(row.message) + '</div>' : '')
        + '</div>';
    }).join('');
  }

  function setHint(message, style) {
    const feedback = qs('shortcut_stepFeedback');
    if (!feedback) return;
    const text = String(message || '').trim();
    if (!text) {
      feedback.classList.add('d-none');
      feedback.textContent = '';
      return;
    }
    const tone = style === 'danger' ? 'alert-danger' : (style === 'warning' ? 'alert-warning' : (style === 'success' ? 'alert-success' : 'alert-light border text-muted'));
    feedback.className = 'alert small ' + tone;
    feedback.textContent = text;
    feedback.classList.remove('d-none');
  }

  function setStep(nextStep) {
    const copy = {
      details: { number: 'Step 1 of 4', label: 'Registration details' },
      preview: { number: 'Step 2 of 4', label: 'Review preview' },
      draft: { number: 'Step 3 of 4', label: 'Review draft' },
      finalized: { number: 'Step 4 of 4', label: 'Registration finalized' }
    };
    const valid = ['details', 'preview', 'draft', 'finalized'].includes(nextStep) ? nextStep : 'details';
    step = valid;
    const meta = copy[valid];
    const isDetails = valid === 'details';
    const isPreview = valid === 'preview';
    const isDraft = valid === 'draft';
    const isFinalized = valid === 'finalized';
    if (qs('shortcut_stepNumber')) qs('shortcut_stepNumber').textContent = meta.number;
    if (qs('shortcut_stepLabel')) qs('shortcut_stepLabel').textContent = meta.label;
    qs('shortcut_stepMeta')?.classList.toggle('d-none', isDetails);
    if (isDetails) setHint('');
    qs('shortcut_stepDetails')?.classList.toggle('d-none', !isDetails);
    qs('shortcut_stepPreview')?.classList.toggle('d-none', !isPreview);
    qs('shortcut_stepDraft')?.classList.toggle('d-none', !isDraft);
    qs('shortcut_stepFinalized')?.classList.toggle('d-none', !isFinalized);
    qs('btn_shortcutBack')?.classList.toggle('d-none', !isPreview);
    qs('btn_shortcutPreview')?.classList.toggle('d-none', !isDetails);
    qs('btn_shortcutSaveDraft')?.classList.toggle('d-none', !isPreview);
    qs('btn_shortcutApprove')?.classList.toggle('d-none', !isDraft);
    qs('btn_shortcutRetry')?.classList.toggle('d-none', !isFinalized);
    if (qs('btn_shortcutSaveDraft')) qs('btn_shortcutSaveDraft').disabled = !isPreviewReady();
    if (qs('btn_shortcutApprove')) {
      qs('btn_shortcutApprove').disabled = !String(qs('shortcut_registrationId')?.value || '').trim();
    }
  }

  function buildProgramLabelMap() {
    const map = {};
    (Array.isArray(deps.programChoices) ? deps.programChoices : []).forEach(function (choice) {
      const programId = String(choice?.programId || choice?.id || '').trim();
      if (!programId) return;
      map[programId] = String(choice?.label || choice?.name || programId).trim();
    });
    return map;
  }

  function readSelectedProgramIds() {
    const raw = String(qs('shortcut_programIds')?.value || '[]').trim();
    try {
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed.map(function (id) { return String(id || '').trim(); }).filter(Boolean);
    } catch (error) {
      return [];
    }
  }

  function writeSelectedProgramIds(ids) {
    const clean = Array.from(new Set((Array.isArray(ids) ? ids : [])
      .map(function (id) { return String(id || '').trim(); })
      .filter(Boolean)));
    if (qs('shortcut_programIds')) qs('shortcut_programIds').value = JSON.stringify(clean);
    refreshProgramSelectionSummary(clean);
  }

  function removeSelectedProgram(programId) {
    const id = String(programId || '').trim();
    if (!id) return;
    writeSelectedProgramIds(readSelectedProgramIds().filter(function (row) { return row !== id; }));
  }

  function refreshProgramSelectionSummary(idsOverride) {
    const ids = Array.isArray(idsOverride) ? idsOverride : readSelectedProgramIds();
    const labels = buildProgramLabelMap();
    const sortedIds = ids.slice().sort(function (a, b) {
      return String(labels[a] || a).localeCompare(String(labels[b] || b), undefined, { sensitivity: 'base' });
    });
    const listEl = qs('shortcut_selectedProgramsList');
    const emptyEl = qs('shortcut_selectedProgramsEmpty');
    if (listEl) {
      listEl.innerHTML = sortedIds.map(function (id) {
        const label = labels[id] || id;
        return ''
          + '<div class="shortcut-program-dropdown__row">'
          + '<span class="shortcut-program-dropdown__label">' + escapeHtml(label) + '</span>'
          + '<button type="button" class="btn btn-sm btn-outline-danger py-0 px-1" data-shortcut-remove-program="'
          + escapeHtml(id) + '" title="Remove" aria-label="Remove ' + escapeHtml(label) + '">'
          + '<i class="bi bi-x-lg" aria-hidden="true"></i></button>'
          + '</div>';
      }).join('');
    }
    if (emptyEl) emptyEl.classList.toggle('d-none', sortedIds.length > 0);
    const pickBtn = qs('btn_shortcutPickProgram');
    if (pickBtn) pickBtn.disabled = !(Array.isArray(deps.programChoices) && deps.programChoices.length);
  }

  function renderReview(payload) {
    const labels = buildProgramLabelMap();
    const programLabel = labels[payload?.programId] || payload?.programId || '-';
    if (qs('shortcut_reviewStudent')) {
      qs('shortcut_reviewStudent').textContent = String(qs('shortcut_studentLabel')?.value || payload?.studentIds?.[0] || '-');
    }
    if (qs('shortcut_reviewProgram')) {
      const allIds = readSelectedProgramIds();
      if (allIds.length > 1) {
        qs('shortcut_reviewProgram').textContent = allIds.map(function (id) { return labels[id] || id; }).join('; ');
      } else {
        qs('shortcut_reviewProgram').textContent = String(programLabel).trim();
      }
    }
    if (qs('shortcut_reviewDate')) qs('shortcut_reviewDate').textContent = String(payload?.effectiveDate || '-');
  }

  function resetPreviewPanels() {
    previewState = null;
    if (qs('shortcut_previewPanel')) qs('shortcut_previewPanel').innerHTML = 'Choose a program and preview the registration.';
  }

  function resolveStudent() {
    if (typeof deps.getStudent === 'function') {
      const row = deps.getStudent() || {};
      return {
        id: String(row.id || '').trim(),
        label: String(row.label || row.id || '').trim()
      };
    }
    return { id: '', label: '' };
  }

  function defaultRegistrationDate() {
    if (typeof deps.getRegistrationDate === 'function') {
      const value = String(deps.getRegistrationDate() || '').trim();
      if (value) return value;
    }
    return String(deps.orgToday || '').trim();
  }

  function buildPayload(programId) {
    const student = resolveStudent();
    const resolvedProgramId = String(programId || readSelectedProgramIds()[0] || '').trim();
    const payload = {
      programId: resolvedProgramId,
      studentIds: student.id ? [student.id] : [],
      effectiveDate: String(qs('shortcut_registrationDate')?.value || '').trim(),
      externalReference: String(qs('shortcut_externalReference')?.value || '').trim(),
      note: String(qs('shortcut_note')?.value || '').trim()
    };
    if (deps.includeClassIdInPayload && deps.classId) {
      payload.classId = deps.classId;
    }
    return payload;
  }

  function previewIssue(rows, result) {
    const issues = Array.isArray(rows?.[0]?.issues) ? rows[0].issues : [];
    if (issues.length) return issues.join(' ');
    return String(rows?.[0]?.message || result?.message || '').trim() || 'Preview validation failed.';
  }

  function resetModal() {
    const student = resolveStudent();
    previewState = null;
    if (qs('shortcut_registrationId')) qs('shortcut_registrationId').value = '';
    if (qs('shortcut_studentLabel')) qs('shortcut_studentLabel').value = student.label || student.id || '';
    if (qs('shortcut_registrationDate')) qs('shortcut_registrationDate').value = defaultRegistrationDate();
    if (qs('shortcut_externalReference')) qs('shortcut_externalReference').value = '';
    if (qs('shortcut_note')) qs('shortcut_note').value = String(deps.defaultNote || '').trim();
    writeSelectedProgramIds([]);
    if (global.ProgramRegistrationProgramPicker) {
      global.ProgramRegistrationProgramPicker.configure({ programChoices: deps.programChoices });
    }
    resetPreviewPanels();
    if (qs('shortcut_draftPanel')) qs('shortcut_draftPanel').innerHTML = 'No draft registration has been saved.';
    if (qs('shortcut_finalizePanel')) qs('shortcut_finalizePanel').innerHTML = 'Program registration finalized.';
    setStep('details');
    setHint('');
  }

  function getModal() {
    if (modalController) return modalController;
    if (typeof deps.getModalController === 'function') {
      modalController = deps.getModalController();
      return modalController;
    }
    const el = qs('programRegistrationShortcutModal');
    if (el && global.bootstrap?.Modal) {
      modalController = global.bootstrap.Modal.getOrCreateInstance(el);
    }
    return modalController;
  }

  async function request(endpoint, method, body, options) {
    if (typeof deps.requestJson !== 'function') {
      throw new Error('Program registration shortcut is not configured.');
    }
    return deps.requestJson(endpoint, method || 'POST', body, options);
  }

  function approveUrl(registrationId) {
    const prefix = String(deps.endpoints.approvePrefix || '').trim();
    return prefix + encodeURIComponent(registrationId);
  }

  async function registerOneProgram(programId, sharedFields) {
    const payload = {
      programId: String(programId || '').trim(),
      studentIds: sharedFields.studentIds,
      effectiveDate: sharedFields.effectiveDate,
      externalReference: sharedFields.externalReference,
      note: sharedFields.note
    };
    if (deps.includeClassIdInPayload && deps.classId) payload.classId = deps.classId;

    if (deps.showBusy) deps.showBusy('Checking program registration…');
    const preview = await request(deps.endpoints.preview, 'POST', payload, { allowErrorResult: true });
    if (!preview) throw new Error('Preview failed.');
    const rows = Array.isArray(preview.preview) ? preview.preview : (Array.isArray(preview.previews) ? preview.previews : []);
    if (!isPreviewReady(rows) || String(preview.status || '').toLowerCase() === 'error') {
      throw new Error(previewIssue(rows, preview));
    }

    if (deps.showBusy) deps.showBusy('Adding program registration…');
    const applied = await request(deps.endpoints.apply, 'POST', payload, { allowErrorResult: true });
    if (!applied || String(applied.status || '').toLowerCase() === 'error') {
      throw new Error(applied?.message || 'Unable to save the program registration.');
    }
    const draft = (Array.isArray(applied.results) ? applied.results : []).find(function (row) {
      return String(row?.status || '').toLowerCase() === 'draft';
    });
    if (!draft?.registrationId) {
      throw new Error(applied.message || 'The registration was not created.');
    }

    if (deps.showBusy) deps.showBusy('Finalizing program registration…');
    const approved = await request(approveUrl(draft.registrationId), 'POST', {
      note: String(qs('shortcut_note')?.value || deps.approveNoteFallback).trim()
    });
    if (!approved) throw new Error('Unable to finalize the program registration.');
    return { approved: approved, draft: draft, payload: payload };
  }

  async function addRegistrationOneShot() {
    if (actionInProgress) return;
    const programIds = readSelectedProgramIds();
    const student = resolveStudent();
    const effectiveDate = String(qs('shortcut_registrationDate')?.value || '').trim();
    if (!programIds.length || !student.id || !effectiveDate) {
      await notifyOutcome('warning', 'Student, at least one allowed program, and registration date are required.', 'Missing Fields');
      return;
    }
    const regDateIssue = validateCycleRegistrationDate(effectiveDate);
    if (regDateIssue) {
      await notifyOutcome('warning', regDateIssue, 'Date out of range');
      return;
    }
    const sharedFields = {
      studentIds: [student.id],
      effectiveDate: effectiveDate,
      externalReference: String(qs('shortcut_externalReference')?.value || '').trim(),
      note: String(qs('shortcut_note')?.value || '').trim()
    };
    const labels = buildProgramLabelMap();
    const successes = [];
    const failures = [];
    actionInProgress = true;
    try {
      for (let i = 0; i < programIds.length; i += 1) {
        const programId = programIds[i];
        const label = labels[programId] || programId;
        try {
          const result = await registerOneProgram(programId, sharedFields);
          successes.push({ programId: programId, label: label, result: result });
        } catch (error) {
          failures.push({ programId: programId, label: label, message: error.message || 'Registration failed.' });
        }
      }
      if (successes.length) {
        getModal()?.hide?.();
        if (typeof deps.onAfterOneShotSuccess === 'function') {
          await deps.onAfterOneShotSuccess(successes[successes.length - 1].result.approved, successes[successes.length - 1].result.draft);
        }
      }
      if (!failures.length) {
        await notifyOutcome(
          'success',
          successes.length === 1
            ? (successes[0].result.approved.message || 'Program registration added.')
            : successes.length + ' program registrations added.',
          'Registration added'
        );
        return;
      }
      const detailLines = failures.map(function (row) {
        return (row.label || row.programId) + ': ' + row.message;
      });
      const summary = (successes.length
        ? successes.length + ' succeeded; ' + failures.length + ' failed.\n'
        : 'No registrations were added.\n') + detailLines.join('\n');
      setHint(summary, successes.length ? 'warning' : 'danger');
      await notifyOutcome(
        successes.length ? 'warning' : 'danger',
        summary,
        successes.length ? 'Some registrations failed' : 'Registration not added'
      );
    } catch (error) {
      await notifyOutcome('danger', error.message || 'Unable to add the program registration.', 'Registration not added');
    } finally {
      actionInProgress = false;
      if (deps.hideBusy) deps.hideBusy();
    }
  }

  async function previewRegistration() {
    if (actionInProgress) return;
    const programIds = readSelectedProgramIds();
    const payload = buildPayload(programIds[0]);
    if (!payload.programId || !payload.studentIds[0] || !payload.effectiveDate) {
      await notifyOutcome('warning', 'Student, at least one allowed program, and registration date are required.', 'Missing Fields');
      return;
    }
    if (programIds.length > 1) {
      await notifyOutcome('info', 'Preview shows the first selected program. Add Registration processes every selected program.');
    }
    const regDateIssue = validateCycleRegistrationDate(payload.effectiveDate);
    if (regDateIssue) {
      await notifyOutcome('warning', regDateIssue, 'Date out of range');
      return;
    }
    actionInProgress = true;
    try {
      if (deps.showBusy) deps.showBusy('Previewing program registration...');
      const result = await request(deps.endpoints.preview, 'POST', payload);
      if (!result) return;
      const rows = Array.isArray(result.preview) ? result.preview : (Array.isArray(result.previews) ? result.previews : []);
      if (qs('shortcut_previewPanel')) qs('shortcut_previewPanel').innerHTML = renderPreviewHtml(rows, result.message);
      const readyFromFreshRows = isPreviewReady(rows);
      const firstStatus = String(rows[0]?.status || '').trim().toLowerCase();
      previewState = { payload: payload, rows: rows };
      renderReview(payload);
      setStep('preview');
      if (!readyFromFreshRows) {
        const detail = previewIssue(rows, result);
        await notifyOutcome('warning', detail + ' Return to details, make corrections, and preview again.');
        return;
      }
      const previewHasWarning = firstStatus === 'warning';
      await notifyOutcome(
        previewHasWarning ? 'warning' : 'success',
        previewHasWarning
          ? 'Review the warning, then save the registration draft to continue. The academic registration will still be recorded.'
          : 'Review the preview, then save the registration draft to continue.'
      );
    } catch (error) {
      resetPreviewPanels();
      await notifyOutcome('danger', error.message || 'Unable to preview program registration.', 'Preview failed');
    } finally {
      actionInProgress = false;
      if (deps.hideBusy) deps.hideBusy();
    }
  }

  async function saveDraft() {
    if (actionInProgress || step !== 'preview') return;
    const payload = previewState?.payload;
    if (!payload || !isPreviewReady()) {
      await notifyOutcome('warning', 'Preview a valid registration before saving the draft.');
      return;
    }
    actionInProgress = true;
    try {
      if (deps.showBusy) deps.showBusy('Saving program registration draft...');
      const result = await request(deps.endpoints.apply, 'POST', payload, { allowErrorResult: true });
      if (!result) return;
      const draft = (Array.isArray(result.results) ? result.results : []).find(function (row) {
        return String(row?.status || '').toLowerCase() === 'draft';
      });
      if (draft?.registrationId && qs('shortcut_registrationId')) {
        qs('shortcut_registrationId').value = String(draft.registrationId);
      }
      if (qs('shortcut_previewPanel')) qs('shortcut_previewPanel').innerHTML = renderPreviewHtml(result.results, result.message);
      if (qs('shortcut_draftPanel')) qs('shortcut_draftPanel').innerHTML = renderPreviewHtml(result.results, result.message);
      if (String(result.status || '').toLowerCase() === 'error') {
        await notifyOutcome('danger', result.message || 'Unable to save program registration draft.', 'Save draft failed');
        return;
      }
      if (!draft?.registrationId) {
        await notifyOutcome('warning', result.message || 'The draft was not created. Review the result and try again.');
        return;
      }
      setStep('draft');
      await notifyOutcome('success', result.message || 'Draft saved. Approve and finalize the registration to continue.', 'Draft saved');
    } catch (error) {
      await notifyOutcome('danger', error.message || 'Unable to save program registration draft.', 'Save draft failed');
    } finally {
      actionInProgress = false;
      if (deps.hideBusy) deps.hideBusy();
    }
  }

  async function approveDraft() {
    if (actionInProgress || step !== 'draft') return;
    const registrationId = String(qs('shortcut_registrationId')?.value || '').trim();
    if (!registrationId) {
      await notifyOutcome('warning', 'Save the draft before approving and finalizing it.');
      return;
    }
    actionInProgress = true;
    try {
      if (deps.showBusy) deps.showBusy('Approving program registration...');
      const result = await request(approveUrl(registrationId), 'POST', {
        note: String(qs('shortcut_note')?.value || deps.approveNoteFallback).trim()
      });
      if (!result) return;
      if (qs('shortcut_finalizePanel')) {
        qs('shortcut_finalizePanel').innerHTML = '<div class="fw-semibold">' + escapeHtml(String(qs('shortcut_studentLabel')?.value || 'Student')) + '</div>'
          + '<div class="small mt-1">' + escapeHtml(result.message || 'Program registration finalized.') + '</div>'
          + '<div class="small text-muted mt-1">Registration: <span class="font-monospace">' + escapeHtml(registrationId) + '</span></div>';
      }
      setStep('finalized');
      await notifyOutcome('success', result.message || 'Program registration finalized.', 'Registration finalized');
    } catch (error) {
      await notifyOutcome('danger', error.message || 'Unable to approve program registration.', 'Finalize failed');
    } finally {
      actionInProgress = false;
      if (deps.hideBusy) deps.hideBusy();
    }
  }

  function returnToDetails() {
    if (actionInProgress || step !== 'preview') return;
    resetPreviewPanels();
    setStep('details');
    setHint('Update the details if needed, then preview the registration again before saving a draft.');
  }

  async function retryFinalized() {
    if (actionInProgress || step !== 'finalized') return;
    if (typeof deps.onRetryFinalized !== 'function') {
      getModal()?.hide?.();
      return;
    }
    actionInProgress = true;
    try {
      await deps.onRetryFinalized();
    } finally {
      actionInProgress = false;
      if (deps.hideBusy) deps.hideBusy();
    }
  }

  function raiseProgramPickerModal() {
    const pickerEl = qs('programRegistrationProgramPickerModal');
    if (!pickerEl) return;
    if (global.SchoolModalStack?.raiseAboveOpenModals) {
      global.SchoolModalStack.raiseAboveOpenModals(pickerEl);
    }
  }

  function openProgramPicker() {
    if (!global.ProgramRegistrationProgramPicker) return;
    global.ProgramRegistrationProgramPicker.configure({ programChoices: deps.programChoices });
    global.ProgramRegistrationProgramPicker.open({
      layout: 'columns',
      title: 'Pick programs',
      selectedIds: readSelectedProgramIds(),
      onDone: function (result) {
        if (!result) return;
        writeSelectedProgramIds(result.programIds || []);
      }
    });
    raiseProgramPickerModal();
  }

  function wireEventsOnce() {
    if (wired) return;
    wired = true;
    qs('btn_shortcutPickProgram')?.addEventListener('click', function (event) {
      event.preventDefault();
      openProgramPicker();
    });
    qs('shortcut_selectedProgramsDropdown')?.addEventListener('click', function (event) {
      const removeBtn = event.target.closest('[data-shortcut-remove-program]');
      if (!removeBtn) return;
      event.preventDefault();
      removeSelectedProgram(removeBtn.getAttribute('data-shortcut-remove-program'));
    });
    qs('btn_shortcutPreview')?.addEventListener('click', function () { void addRegistrationOneShot(); });
    qs('btn_shortcutBack')?.addEventListener('click', returnToDetails);
    qs('btn_shortcutSaveDraft')?.addEventListener('click', function () { void saveDraft(); });
    qs('btn_shortcutApprove')?.addEventListener('click', function () { void approveDraft(); });
    qs('btn_shortcutRetry')?.addEventListener('click', function () { void retryFinalized(); });
    const modalEl = qs('programRegistrationShortcutModal');
    modalEl?.addEventListener('hidden.bs.modal', function () {
      if (typeof deps.onModalHidden === 'function') deps.onModalHidden();
    });
  }

  function configure(options) {
    if (!options || typeof options !== 'object') return;
    Object.assign(deps, options);
    if (options.endpoints) Object.assign(deps.endpoints, options.endpoints);
    if (options.cycleWindow) deps.cycleWindow = { ...deps.cycleWindow, ...options.cycleWindow };
    if (global.ProgramRegistrationProgramPicker && Array.isArray(deps.programChoices)) {
      global.ProgramRegistrationProgramPicker.configure({ programChoices: deps.programChoices });
    }
  }

  async function open(options) {
    if (!deps.canCreate) {
      await notifyOutcome('warning', 'You need Program Registration create access to register the student from here.', 'Access Required');
      return;
    }
    wireEventsOnce();
    resetModal();
    const opts = (options && typeof options === 'object') ? options : {};
    const preferredProgramId = String(opts.preferredProgramId || '').trim();
    const initialProgramIds = Array.isArray(opts.initialProgramIds)
      ? opts.initialProgramIds
      : (preferredProgramId ? [preferredProgramId] : []);
    if (initialProgramIds.length) {
      writeSelectedProgramIds(initialProgramIds);
    }
    getModal()?.show?.();
  }

  global.ProgramRegistrationShortcut = {
    configure: configure,
    install: wireEventsOnce,
    open: open,
    reset: resetModal,
    previewRegistration: previewRegistration,
    addRegistrationOneShot: addRegistrationOneShot
  };
})(typeof window !== 'undefined' ? window : globalThis);