(function (global) {
  'use strict';

  let deps = {
    requestJson: null,
    showMsg: null,
    onSaved: null,
    showBusy: null,
    hideBusy: null
  };
  let editRow = null;
  let approvedEditCloseStatusPayload = null;
  let wired = false;

  function qs(id) {
    return document.getElementById(id);
  }

  function clean(value) {
    return String(value || '').trim();
  }

  function todayIso() {
    if (global.AppOrgDateTime && global.AppOrgDateTime.today) {
      return String(global.AppOrgDateTime.today);
    }
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  }

  function isOpenEditableEnrollmentStatus(status) {
    return ['active', 'to_be_confirmed', 'waiting_list'].includes(clean(status).toLowerCase());
  }

  function formatStatusLabel(status) {
    const key = clean(status).toLowerCase();
    if (key === 'to_be_confirmed') return 'To be Confirmed';
    if (key === 'waiting_list') return 'Waiting list';
    if (!key) return '—';
    return key.replace(/_/g, ' ').replace(/\b\w/g, (ch) => ch.toUpperCase());
  }

  function showModal(el) {
    if (!el || !global.bootstrap?.Modal) return;
    if (el.parentElement !== document.body) document.body.appendChild(el);
    global.bootstrap.Modal.getOrCreateInstance(el).show();
  }

  function hideModal(el) {
    if (!el || !global.bootstrap?.Modal) return;
    global.bootstrap.Modal.getInstance(el)?.hide();
  }

  async function loadPeriodDetail(classId, periodId) {
    const data = await deps.requestJson(
      `/school/classes/api/${encodeURIComponent(classId)}/enrollment-periods`,
      'GET'
    );
    const items = Array.isArray(data.items) ? data.items : [];
    const row = items.find((item) => clean(item?.id) === clean(periodId));
    if (!row) throw new Error('Enrollment period not found.');
    return row;
  }

  async function loadFunderOptionsForClass(classId) {
    const id = clean(classId);
    if (!id) return [];
    try {
      const data = await deps.requestJson(
        `/school/schedules/api/manage-enrollments/funder-options?classId=${encodeURIComponent(id)}`,
        'GET'
      );
      return Array.isArray(data.data?.funderOptions) ? data.data.funderOptions : [];
    } catch (error) {
      return [];
    }
  }

  function populateEditFunderSelect(funderOptions, periodRow) {
    const select = qs('edit_funder');
    if (!select) return;
    const selectedId = clean(periodRow?.funderId);
    const selectedType = clean(periodRow?.funderType).toLowerCase();
    const isSelf = !selectedId || selectedId.toLowerCase() === 'self' || selectedType === 'self';
    const parts = ['<option value="self">Self Fund</option>'];
    const seen = new Set(['self']);
    (Array.isArray(funderOptions) ? funderOptions : []).forEach((opt) => {
      const id = clean(opt?.id);
      if (!id || seen.has(id)) return;
      seen.add(id);
      parts.push(`<option value="${id.replace(/"/g, '&quot;')}">${String(opt.label || id)}</option>`);
    });
    select.innerHTML = parts.join('');
    select.value = isSelf || !seen.has(selectedId) ? 'self' : selectedId;
  }

  function setFunderLocked(locked) {
    const select = qs('edit_funder');
    const help = qs('edit_funder_help');
    if (select) select.disabled = locked === true;
    if (help) {
      help.textContent = locked === true
        ? 'Funder is locked because finance transactions are attached to this enrollment.'
        : 'Self Fund posts to the student account. Other funders post to the funder account with student detail.';
    }
  }

  function syncEditStatusUi(row) {
    const currentStatus = clean(row?.status).toLowerCase() || 'active';
    const editable = isOpenEditableEnrollmentStatus(currentStatus);
    qs('wrap_edit_status')?.classList.toggle('d-none', !editable);
    qs('wrap_edit_statusReadonly')?.classList.toggle('d-none', editable);
    if (!editable) {
      if (qs('edit_statusReadonly')) qs('edit_statusReadonly').value = formatStatusLabel(currentStatus);
      qs('wrap_edit_closeReason')?.classList.add('d-none');
      qs('wrap_edit_closeFields')?.classList.add('d-none');
      return;
    }
    const selectedStatus = clean(qs('edit_status')?.value || 'active').toLowerCase();
    const isClose = selectedStatus === 'close';
    qs('wrap_edit_closeReason')?.classList.toggle('d-none', !isClose);
    qs('wrap_edit_closeFields')?.classList.toggle('d-none', !isClose);
    if (isClose) {
      approvedEditCloseStatusPayload = null;
      const closeReason = clean(qs('edit_closeReason')?.value || 'completed').toLowerCase();
      const isWithdrawn = closeReason === 'withdrawn';
      qs('btn_previewEditClosePeriod')?.classList.toggle('d-none', isWithdrawn);
      qs('edit_closeStatusPreview')?.classList.toggle('d-none', isWithdrawn);
    }
  }

  function readEditStatusPayload() {
    const row = editRow || {};
    const currentStatus = clean(row?.status).toLowerCase() || 'active';
    if (!isOpenEditableEnrollmentStatus(currentStatus)) {
      return { mode: 'readonly', status: currentStatus };
    }
    const selectedStatus = clean(qs('edit_status')?.value || 'active').toLowerCase();
    if (selectedStatus === 'close') {
      return {
        mode: 'close',
        closeReason: clean(qs('edit_closeReason')?.value || 'completed').toLowerCase(),
        effectiveDate: clean(qs('edit_closeEndDate')?.value),
        reason: clean(qs('edit_closeReasonEnd')?.value)
      };
    }
    return { mode: 'open', status: selectedStatus };
  }

  function resolveFunderSelection() {
    const value = clean(qs('edit_funder')?.value) || 'self';
    if (value === 'self') return { funderId: 'self', funderType: 'self' };
    return { funderId: value, funderType: 'funder' };
  }

  function readClaimPayload() {
    const select = qs('edit_claimNumber');
    const mgr = global.StudentClaimNumbersManager;
    if (mgr && typeof mgr.readClaimNumberSelectValue === 'function') {
      const value = clean(mgr.readClaimNumberSelectValue(select));
      if (value === '__add_new__') return { claimNumberId: '', claimNumber: '' };
      return value ? { claimNumberId: value, claimNumber: '' } : { claimNumberId: '', claimNumber: '' };
    }
    const value = clean(select?.value);
    if (!value || value === '__add_new__') return { claimNumberId: '', claimNumber: '' };
    return { claimNumberId: value, claimNumber: '' };
  }

  async function refreshEditClaimSelect(studentId, token) {
    const select = qs('edit_claimNumber');
    const mgr = global.StudentClaimNumbersManager;
    if (!select || !mgr || typeof mgr.refreshClaimNumberSelect !== 'function' || !studentId) {
      if (select) select.innerHTML = '<option value="">— None —</option><option value="__add_new__">+ Add New...</option>';
      return;
    }
    await mgr.refreshClaimNumberSelect(select, studentId, token || '');
    if (select.dataset.hubEnrollClaimBound === '1') return;
    select.dataset.hubEnrollClaimBound = '1';
    select.addEventListener('change', () => {
      if (typeof mgr.handleClaimNumberSelectChange === 'function') {
        void mgr.handleClaimNumberSelectChange(select, studentId, studentId);
      }
    });
  }

  function enrollmentHasAttachedTransactions(row) {
    const posted = Array.isArray(row?.transactionSummary?.postedTransactionIds)
      ? row.transactionSummary.postedTransactionIds.length
      : 0;
    return posted > 0 || row?.hasPostedTransactions === true;
  }

  async function openForEnrollmentRow(summaryRow, studentId) {
    if (!summaryRow || !summaryRow.id) return;
    const classId = clean(summaryRow.classId);
    const periodId = clean(summaryRow.id);
    if (!classId || !periodId) {
      if (deps.showMsg) await deps.showMsg('Edit enrollment', 'warning', 'Class id is missing for this enrollment.');
      return;
    }
    if (typeof deps.showBusy === 'function') deps.showBusy('Loading enrollment…');
    try {
      const detail = await loadPeriodDetail(classId, periodId);
      editRow = {
        ...summaryRow,
        ...detail,
        id: clean(detail.id || periodId),
        classId: classId,
        studentId: clean(detail.studentId || studentId)
      };
      approvedEditCloseStatusPayload = null;
      if (qs('edit_periodId')) qs('edit_periodId').value = clean(editRow.id);
      if (qs('edit_startDate')) qs('edit_startDate').value = clean(editRow.startDate);
      if (qs('edit_endDate')) qs('edit_endDate').value = clean(editRow.endDate);
      const currentStatus = clean(editRow.status).toLowerCase() || 'active';
      if (isOpenEditableEnrollmentStatus(currentStatus) && qs('edit_status')) {
        qs('edit_status').value = currentStatus;
      }
      if (qs('edit_closeReason')) qs('edit_closeReason').value = 'completed';
      if (qs('edit_closeEndDate')) qs('edit_closeEndDate').value = clean(editRow.endDate) || todayIso();
      if (qs('edit_closeReasonEnd')) qs('edit_closeReasonEnd').value = '';
      if (qs('edit_sessionCapacityType')) {
        qs('edit_sessionCapacityType').value = clean(editRow.sessionCapacityType) === 'one_on_one' ? 'one_on_one' : 'group';
      }
      const funderOptions = await loadFunderOptionsForClass(classId);
      populateEditFunderSelect(funderOptions, editRow);
      setFunderLocked(enrollmentHasAttachedTransactions(editRow));
      if (qs('edit_reasonStart')) qs('edit_reasonStart').value = clean(editRow.reasonStart);
      if (qs('edit_targetSessionCount')) {
        qs('edit_targetSessionCount').value = editRow.targetSessionCount ? String(editRow.targetSessionCount) : '';
      }
      if (qs('edit_targetHours')) {
        qs('edit_targetHours').value = editRow.targetHours ? String(editRow.targetHours) : '';
      }
      syncEditStatusUi(editRow);
      await refreshEditClaimSelect(
        clean(editRow.studentId || studentId),
        clean(editRow.claimNumberId || editRow.claimNumber)
      );
      showModal(qs('editPeriodModal'));
    } catch (error) {
      if (deps.showMsg) {
        await deps.showMsg('Edit enrollment', 'warning', error.message || 'Unable to open enrollment editor.');
      }
    } finally {
      if (typeof deps.hideBusy === 'function') deps.hideBusy();
    }
  }

  async function previewEditClosePeriod() {
    const periodId = clean(qs('edit_periodId')?.value);
    const statusPayload = readEditStatusPayload();
    if (statusPayload.mode !== 'close' || statusPayload.closeReason === 'withdrawn') return;
    if (!periodId || !statusPayload.effectiveDate || !statusPayload.reason) {
      if (deps.showMsg) await deps.showMsg('Edit enrollment', 'warning', 'Period, end date, and reason are required.');
      return;
    }
    const payload = {
      targetStatus: statusPayload.closeReason,
      effectiveDate: statusPayload.effectiveDate,
      reason: statusPayload.reason
    };
    try {
      const result = await deps.requestJson(
        `/school/classes/api/enrollment-periods/${encodeURIComponent(periodId)}/status/preview`,
        'POST',
        payload
      );
      approvedEditCloseStatusPayload = payload;
      const preview = result.preview || {};
      const previewEl = qs('edit_closeStatusPreview');
      if (previewEl) {
        previewEl.className = 'alert alert-info mb-0';
        previewEl.textContent = payload.targetStatus === 'cancelled'
          ? `Cancellation will reverse ${(preview.sourceTransactions || []).length} charge transaction(s), total ${Number(preview.adjustmentTotal || 0).toFixed(2)}. Payments will remain unchanged.`
          : (payload.targetStatus === 'archived'
            ? 'Archival will leave financial transactions unchanged.'
            : 'Completion will leave financial transactions unchanged.');
      }
    } catch (error) {
      approvedEditCloseStatusPayload = null;
      if (deps.showMsg) await deps.showMsg('Edit enrollment', 'warning', error.message || 'Unable to prepare status preview.');
    }
  }

  async function submitEditPeriod() {
    const periodId = clean(qs('edit_periodId')?.value);
    const startDate = clean(qs('edit_startDate')?.value);
    const endDate = clean(qs('edit_endDate')?.value);
    if (!periodId || !startDate) {
      if (deps.showMsg) await deps.showMsg('Edit enrollment', 'warning', 'Period and Start Date are required.');
      return;
    }
    const row = editRow || {};
    const priorStatus = clean(row.status).toLowerCase() || 'active';
    const statusPayload = readEditStatusPayload();
    const nextOpenStatus = statusPayload.mode === 'open' ? statusPayload.status : priorStatus;
    const sessionCount = clean(qs('edit_targetSessionCount')?.value);
    const hours = clean(qs('edit_targetHours')?.value);
    if (sessionCount && hours) {
      if (deps.showMsg) await deps.showMsg('Edit enrollment', 'warning', 'Set either a session target or an hour target, not both.');
      return;
    }
    if (statusPayload.mode === 'close') {
      if (!statusPayload.effectiveDate || !statusPayload.reason) {
        if (deps.showMsg) await deps.showMsg('Edit enrollment', 'warning', 'End date and reason are required to close the enrollment.');
        return;
      }
      if (statusPayload.closeReason !== 'withdrawn') {
        const approved = approvedEditCloseStatusPayload;
        if (!approved
          || approved.targetStatus !== statusPayload.closeReason
          || approved.effectiveDate !== statusPayload.effectiveDate
          || approved.reason !== statusPayload.reason) {
          if (deps.showMsg) await deps.showMsg('Edit enrollment', 'warning', 'Preview the close reason, date, and reason before applying.');
          return;
        }
      }
    }
    if (typeof deps.showBusy === 'function') deps.showBusy('Saving enrollment…');
    try {
      const funderLocked = qs('edit_funder')?.disabled === true;
      const funder = funderLocked
        ? {
            funderId: clean(row.funderId) || 'self',
            funderType: (!row.funderId || clean(row.funderId).toLowerCase() === 'self')
              ? 'self'
              : (clean(row.funderType) || 'funder')
          }
        : resolveFunderSelection();
      const editPayload = {
        startDate,
        endDate,
        status: priorStatus,
        funderType: funder.funderType,
        funderId: funder.funderId,
        ...readClaimPayload(),
        reasonStart: clean(qs('edit_reasonStart')?.value),
        sessionCountPolicy: 'all_non_na',
        sessionCapacityType: clean(qs('edit_sessionCapacityType')?.value) === 'one_on_one' ? 'one_on_one' : 'group',
        targetSessionCount: sessionCount,
        targetHours: hours
      };
      if (statusPayload.mode === 'open') editPayload.status = nextOpenStatus;
      await deps.requestJson(
        `/school/classes/api/enrollment-periods/${encodeURIComponent(periodId)}/edit`,
        'POST',
        editPayload
      );
      if (statusPayload.mode === 'close') {
        if (statusPayload.closeReason === 'withdrawn') {
          await deps.requestJson(`/school/classes/api/enrollment-periods/${encodeURIComponent(periodId)}/close`, 'POST', {
            status: 'withdrawn',
            endDate: statusPayload.effectiveDate,
            reasonEnd: statusPayload.reason
          });
        } else {
          await deps.requestJson(
            `/school/classes/api/enrollment-periods/${encodeURIComponent(periodId)}/status/apply`,
            'POST',
            approvedEditCloseStatusPayload
          );
        }
      }
      hideModal(qs('editPeriodModal'));
      editRow = null;
      approvedEditCloseStatusPayload = null;
      if (deps.showMsg) await deps.showMsg('Edit enrollment', 'success', 'Enrollment period saved.');
      if (typeof deps.onSaved === 'function') await deps.onSaved();
    } catch (error) {
      if (deps.showMsg) await deps.showMsg('Edit enrollment', 'warning', error.message || 'Unable to save enrollment changes.');
    } finally {
      if (typeof deps.hideBusy === 'function') deps.hideBusy();
    }
  }

  function wireEventsOnce() {
    if (wired) return;
    wired = true;
    qs('btn_previewEditClosePeriod')?.addEventListener('click', () => { void previewEditClosePeriod(); });
    qs('btn_confirmEditPeriod')?.addEventListener('click', () => { void submitEditPeriod(); });
    qs('edit_status')?.addEventListener('change', () => syncEditStatusUi(editRow));
    qs('edit_closeReason')?.addEventListener('change', () => syncEditStatusUi(editRow));
  }

  function configure(nextDeps) {
    deps = { ...deps, ...nextDeps };
    wireEventsOnce();
  }

  global.HubStudentsEnrollmentPeriodEdit = {
    configure,
    openForEnrollmentRow
  };
})(typeof window !== 'undefined' ? window : global);