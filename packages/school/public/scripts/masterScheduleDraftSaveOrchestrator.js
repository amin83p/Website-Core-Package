(function (global) {
  'use strict';

  const STEP_TITLES = {
    sessionConflicts: 'Session conflict check',
    saveSessions: 'Save staged sessions',
    programRegistration: 'Program registration check',
    classEnrollment: 'Class enrollment check',
    preflight: 'Enrollment preflight',
    applyEnrollment: 'Apply enrollments'
  };

  function installMasterScheduleDraftSaveOrchestrator(deps) {
    if (!deps || typeof deps !== 'object') return null;

    function clean(value) {
      return String(value || '').trim();
    }

    function resolveClassWorkLabel(classWork, person) {
      const classId = clean(classWork?.classId);
      if (!classId) return '';
      if (typeof deps.resolveScheduleClassDisplayLabel === 'function') {
        const resolved = clean(deps.resolveScheduleClassDisplayLabel(classId, person?.id));
        if (resolved && resolved !== classId) return resolved;
        if (resolved) return resolved;
      }
      const hint = clean(classWork?.classLabel);
      if (hint && hint !== classId) return hint;
      if (typeof deps.getPendingEnrollMetaForClass === 'function') {
        const metaName = clean(deps.getPendingEnrollMetaForClass(classId)?.className);
        if (metaName && metaName !== classId) return metaName;
      }
      return hint || classId;
    }

    function setLoadingNote(note, operation) {
      if (typeof global.showLoading === 'function') {
        global.showLoading({
          title: 'Saving staged work',
          note: note || 'Working…',
          operation: operation || 'Save staged work'
        });
      }
    }

    function hideLoading() {
      if (typeof global.hideLoading === 'function') {
        global.hideLoading({ force: true });
      }
    }

    async function postJson(url, body) {
      const res = await deps.fetchWithScheduleTimeout(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-AJAX-Request': 'true',
          Accept: 'application/json'
        },
        credentials: 'same-origin',
        body: JSON.stringify(body || {})
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || (data.status !== 'success' && data.status !== 'warning')) {
        const error = new Error(data.message || `Request failed (${res.status}).`);
        error.step = data.step || 'saveSessions';
        error.remediation = data.remediation || '';
        error.issues = Array.isArray(data.issues) ? data.issues : [];
        error.warnings = Array.isArray(data.warnings) ? data.warnings : [];
        throw error;
      }
      return data;
    }

    function formatDetailValue(value) {
      const token = clean(value);
      return token || '—';
    }

    function normalizeStudentScheduleConflictRow(row) {
      if (!row || typeof row !== 'object') return null;
      const conflict = row.conflict && typeof row.conflict === 'object' ? row.conflict : null;
      return {
        date: clean(row.date || conflict?.date),
        proposedTime: clean(
          row.proposedTime
          || conflict?.proposedTime
          || [row.startTime, row.endTime].filter(Boolean).join(' - ')
        ),
        conflictClass: clean(row.conflictClass || conflict?.conflictClass || 'Another session'),
        conflictTeacherName: clean(row.conflictTeacherName || conflict?.conflictTeacherName),
        existTime: clean(row.existTime || conflict?.existTime)
      };
    }

    function formatStudentScheduleConflictTableHtml(conflicts, options = {}) {
      const list = (Array.isArray(conflicts) ? conflicts : [])
        .map(normalizeStudentScheduleConflictRow)
        .filter((row) => row && (row.date || row.conflictClass || row.proposedTime));
      if (!list.length) return '';
      const maxRows = Number.isFinite(Number(options.maxRows)) ? Number(options.maxRows) : list.length;
      const slice = list.slice(0, Math.max(1, maxRows));
      const body = slice.map((row) => (
        `<tr class="table-danger">`
        + `<td class="align-middle text-nowrap fw-semibold">${escapeHtml(row.date || '—')}</td>`
        + `<td class="align-middle text-nowrap"><span class="badge text-bg-primary border">${escapeHtml(row.proposedTime || '—')}</span></td>`
        + `<td class="align-middle"><div class="fw-semibold">${escapeHtml(row.conflictClass || '—')}</div></td>`
        + `<td class="align-middle text-nowrap small">${escapeHtml(row.conflictTeacherName || '—')}</td>`
        + `<td class="align-middle text-nowrap small text-muted">${escapeHtml(row.existTime || '—')}</td>`
        + `</tr>`
      )).join('');
      const more = list.length > slice.length
        ? `<tr><td colspan="5" class="small text-muted text-center py-2">+${list.length - slice.length} more conflict(s)</td></tr>`
        : '';
      return (
        `<div class="table-responsive border rounded mt-2">`
        + `<table class="table table-sm align-middle mb-0 schedule-save-conflict-table">`
        + `<thead class="table-light"><tr>`
        + `<th>Date</th><th>New session</th><th>Existing class</th><th>Teacher</th><th>Existing time</th>`
        + `</tr></thead><tbody>${body}${more}</tbody></table></div>`
      );
    }

    function formatEnrollmentIssueDetailsHtml(issue) {
      const details = issue?.details && typeof issue.details === 'object' ? issue.details : null;
      if (!details) return '';
      const rows = [
        ['Program', details.programLabel || details.programId],
        ['Registration status', details.registrationStatus],
        ['Registration date', details.registrationDate],
        ['Registration record', details.programRegistrationId],
        ['Class cycle', [details.classCycleStartDate, details.classCycleEndDate].filter(Boolean).join(' → ') || details.classLabel],
        ['Enrollment start', details.enrollmentStartDate],
        ['First selected session', details.firstSelectedSessionDate]
      ].filter((row) => row[1] !== undefined && row[1] !== null && String(row[1]).trim() !== '');
      if (!rows.length) return '';
      const rowHtml = rows.map(([label, value]) => (
        `<div class="d-flex gap-2 py-1 border-bottom border-light-subtle"><span class="text-muted" style="min-width:9.5rem">${escapeHtml(label)}</span><span class="fw-medium">${escapeHtml(formatDetailValue(value))}</span></div>`
      )).join('');
      const actions = Array.isArray(issue?.requiredActions) ? issue.requiredActions : [];
      const actionsHtml = actions.length
        ? `<div class="fw-semibold mt-2 mb-1">What to do</div><ul class="mb-0 ps-3">${actions.map((line) => `<li>${escapeHtml(line)}</li>`).join('')}</ul>`
        : (issue?.remediation ? `<div class="fw-semibold mt-2 mb-1">What to do</div><p class="mb-0">${escapeHtml(issue.remediation)}</p>` : '');
      return `<div class="schedule-save-issue-detail border rounded p-2 mt-2 mb-1 bg-light-subtle text-start small">`
        + `<div class="fw-semibold mb-1">Current status</div>${rowHtml}${actionsHtml}</div>`;
    }

    function resolvePipelineErrorModalSize(error) {
      const issues = Array.isArray(error?.issues) ? error.issues : [];
      const hasConflictTable = issues.some((issue) => (
        String(issue?.code || '').trim() === 'session_conflict'
        || (Array.isArray(issue?.conflicts) && issue.conflicts.length > 0)
      ));
      if (hasConflictTable) return 'xl';
      if (issues.length > 1) return 'lg';
      return 'md';
    }

    function formatPipelineError(error) {
      const stepLabel = STEP_TITLES[error?.step] || 'Save staged work';
      const lines = [
        `<p class="mb-2"><strong>${escapeHtml(stepLabel)}</strong> ${escapeHtml(error?.message || 'The operation failed.')}</p>`
      ];
      if (error?.remediation) {
        lines.push(`<p class="text-muted mb-2">${escapeHtml(error.remediation)}</p>`);
      }
      const issues = Array.isArray(error?.issues) ? error.issues : [];
      const warnings = Array.isArray(error?.warnings) ? error.warnings : [];
      if (issues.length) {
        lines.push('<div class="mt-2"><strong>Errors</strong></div>');
        lines.push('<div class="d-flex flex-column gap-2 mt-1">');
        issues.forEach((issue) => {
          const student = issue?.studentLabel || issue?.studentId || '';
          const header = student
            ? `<div class="fw-semibold">${escapeHtml(student)}</div>`
            : '';
          const conflicts = Array.isArray(issue?.conflicts) ? issue.conflicts : [];
          const conflictTable = (issue?.code === 'session_conflict' || conflicts.length)
            ? formatStudentScheduleConflictTableHtml(conflicts, { maxRows: 15 })
            : '';
          lines.push(`<div class="schedule-save-issue-card border rounded p-2">${header}`
            + `<div>${escapeHtml(issue?.message || '')}</div>`
            + `${conflictTable}`
            + `${formatEnrollmentIssueDetailsHtml(issue)}`
            + `</div>`);
        });
        lines.push('</div>');
      }
      if (warnings.length) {
        lines.push('<div class="mt-2"><strong>Warnings</strong></div>');
        lines.push('<ul class="mb-0 mt-1 ps-3">');
        warnings.forEach((issue) => {
          const student = issue?.studentLabel || issue?.studentId || '';
          const prefix = student ? `<strong>${escapeHtml(student)}:</strong> ` : '';
          lines.push(`<li>${prefix}${escapeHtml(issue?.message || '')}${issue?.remediation ? ` <span class="text-muted">${escapeHtml(issue.remediation)}</span>` : ''}</li>`);
        });
        lines.push('</ul>');
      }
      return lines.join('\n');
    }

    function escapeHtml(value) {
      if (typeof deps.escapeHtml === 'function') return deps.escapeHtml(value);
      return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
    }

    function draftEventsToStagedSessions(classId, sessionIds, person) {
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

    function removeSavedDraftSessionsForClass(personId, classId, sessionIds) {
      const pid = clean(personId);
      const cid = clean(classId);
      const idSet = new Set((sessionIds || []).map((id) => clean(id)).filter(Boolean));
      if (!pid || !idSet.size) return;
      const drafts = Array.isArray(deps.scheduleState?.draftEventsByPersonId?.[pid])
        ? deps.scheduleState.draftEventsByPersonId[pid]
        : [];
      deps.scheduleState.draftEventsByPersonId[pid] = drafts.filter((ev) => {
        if (clean(ev?.classId) !== cid) return true;
        const sid = clean(ev?.sessionId || ev?.id);
        return !idSet.has(sid);
      });
      idSet.forEach((sid) => deps.getActiveDraftSelectionSet?.().delete(sid));
      if (typeof deps.schedulePersistDraftBackup === 'function') deps.schedulePersistDraftBackup();
    }

    function removeSavedPendingEnrollmentsForClass(classId, enrollmentIndexes) {
      const cid = clean(classId);
      const indexes = new Set((enrollmentIndexes || []).filter((idx) => Number.isFinite(Number(idx))).map(Number));
      if (!cid || !indexes.size) return;
      const rows = typeof deps.getPendingEnrollStudentsForClass === 'function'
        ? deps.getPendingEnrollStudentsForClass(cid)
        : [];
      const next = rows.filter((row, index) => !indexes.has(index));
      if (typeof deps.replacePendingEnrollStudentsForClass === 'function') {
        deps.replacePendingEnrollStudentsForClass(cid, next);
      }
    }

    function normalizeExplicitPendingStagedSessions(rows, person) {
      const pid = clean(person?.id);
      return (Array.isArray(rows) ? rows : []).map((row) => ({
        sessionId: clean(row?.sessionId || row?.id),
        date: clean(row?.date),
        startTime: clean(row?.startTime || row?.start),
        endTime: clean(row?.endTime || row?.end),
        delivery: row?.delivery && typeof row.delivery === 'object'
          ? row.delivery
          : {
            deliveredBy: pid,
            deliveredByName: person?.name || pid
          }
      })).filter((row) => row.sessionId && row.date && row.startTime && row.endTime);
    }

    async function commitSessionsForClass({
      person,
      classId,
      classLabel,
      sessionIds,
      pendingStagedSessions: explicitPending,
      extendCycleEndDate,
      startDate: explicitStartDate,
      endDate: explicitEndDate
    }) {
      const pendingStagedSessions = Array.isArray(explicitPending) && explicitPending.length
        ? normalizeExplicitPendingStagedSessions(explicitPending, person)
        : draftEventsToStagedSessions(classId, sessionIds, person);
      if (!pendingStagedSessions.length) return { createdCount: 0 };
      const range = typeof deps.getScheduleRange === 'function' ? deps.getScheduleRange() : {};
      const commitRole = typeof deps.selectedScheduleRole === 'function'
        ? deps.selectedScheduleRole() || person?.selectedRole || ''
        : '';
      const payload = {
        classId,
        personId: person.id,
        pendingStagedSessions,
        extendCycleEndDate: extendCycleEndDate === true,
        startDate: clean(explicitStartDate) || range.startDate,
        endDate: clean(explicitEndDate) || range.endDate,
        role: commitRole
      };
      const result = await postJson(deps.SCHEDULE_COMMIT_STAGED_API, payload);
      const createdCount = Number(result?.data?.createdCount || 0);
      if (createdCount > 0) {
        removeSavedDraftSessionsForClass(person.id, classId, sessionIds);
        deps.appendSavedClassSessionsToState?.(person.id, result?.data?.events || []);
        const fp = clean(result?.data?.fingerprint);
        if (fp && typeof deps.acknowledgeLocalScheduleMutation === 'function') {
          await deps.acknowledgeLocalScheduleMutation(person, fp);
        }
      }
      return {
        createdCount,
        data: result?.data || {},
        sessionIdRemap: Array.isArray(result?.data?.sessionIdRemap) ? result.data.sessionIdRemap : [],
        createdSessions: Array.isArray(result?.data?.createdSessions) ? result.data.createdSessions : [],
        pendingStagedSessions
      };
    }

    function remapEnrollmentEntriesAfterSessionCommit(enrollmentEntries, commitResult) {
      const rows = Array.isArray(enrollmentEntries) ? enrollmentEntries : [];
      if (!rows.length) return rows;
      const idMap = new Map();
      (Array.isArray(commitResult?.sessionIdRemap) ? commitResult.sessionIdRemap : []).forEach((row) => {
        const previousId = clean(row?.previousId);
        const nextId = clean(row?.sessionId);
        if (previousId && nextId) idMap.set(previousId, nextId);
      });
      const bySchedule = new Map();
      (Array.isArray(commitResult?.createdSessions) ? commitResult.createdSessions : []).forEach((row) => {
        const key = [clean(row?.date), clean(row?.startTime || row?.start), clean(row?.endTime || row?.end)].join('|');
        const nextId = clean(row?.sessionId || row?.id);
        if (key !== '||' && nextId) bySchedule.set(key, nextId);
      });
      (Array.isArray(commitResult?.pendingStagedSessions) ? commitResult.pendingStagedSessions : []).forEach((staged) => {
        const previousId = clean(staged?.sessionId);
        const key = [clean(staged?.date), clean(staged?.startTime || staged?.start), clean(staged?.endTime || staged?.end)].join('|');
        const nextId = bySchedule.get(key);
        if (previousId && nextId) idMap.set(previousId, nextId);
      });
      if (!idMap.size && !bySchedule.size) return rows;
      return rows.map((entry) => {
        const selectedSessions = (Array.isArray(entry?.selectedSessions) ? entry.selectedSessions : []).map((sessionRow) => {
          const previousId = clean(sessionRow?.sessionId);
          const key = [clean(sessionRow?.date), clean(sessionRow?.start), clean(sessionRow?.end)].join('|');
          const nextId = idMap.get(previousId) || bySchedule.get(key) || previousId;
          return { ...sessionRow, sessionId: nextId };
        });
        const selectedSessionIds = (Array.isArray(entry?.selectedSessionIds) ? entry.selectedSessionIds : [])
          .map((id) => idMap.get(clean(id)) || clean(id))
          .filter(Boolean);
        const fromSelectedSessions = selectedSessions.map((sessionRow) => clean(sessionRow?.sessionId)).filter(Boolean);
        return {
          ...entry,
          selectedSessionIds: fromSelectedSessions.length ? fromSelectedSessions : selectedSessionIds,
          selectedSessions
        };
      });
    }

    async function confirmDraftSavePreflightWarnings(warnings = []) {
      const rows = Array.isArray(warnings) ? warnings : [];
      if (!rows.length) return true;
      const lines = rows.map((row) => clean(row?.message)).filter(Boolean);
      if (!lines.length) return true;
      const message = ['Please confirm before saving:', ...lines].join('\n');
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

    async function validatePendingEnrollmentsForClassWork({
      classLabel,
      baseBody,
      pendingStagedSessions = []
    }) {
      const stagedPayload = pendingStagedSessions.length
        ? { pendingStagedSessions }
        : {};
      setLoadingNote(`Running enrollment preflight for ${classLabel}…`, 'Enrollment preflight');
      const preflightRes = await postJson(deps.SCHEDULE_VALIDATE_PENDING_ENROLL_API, {
        ...baseBody,
        ...stagedPayload,
        phase: 'all'
      });
      return Array.isArray(preflightRes?.data?.warnings) ? preflightRes.data.warnings : [];
    }

    async function runSelectedDraftSave(selection) {
      const person = typeof deps.activeSchedulePerson === 'function' ? deps.activeSchedulePerson() : null;
      if (!person?.id) return;
      const classes = Array.isArray(selection?.classes) ? selection.classes : [];
      if (!classes.length) return;

      setLoadingNote('Preparing save…', 'Save staged work');
      try {
        const range = typeof deps.getScheduleRange === 'function' ? deps.getScheduleRange() : {};
        const commitRole = typeof deps.selectedScheduleRole === 'function'
          ? deps.selectedScheduleRole() || person?.selectedRole || ''
          : '';
        const collectedWarnings = [];

        for (const classWork of classes) {
          const classId = clean(classWork.classId);
          const classLabel = resolveClassWorkLabel(classWork, person);
          const sessionIds = Array.isArray(classWork.sessionIds) ? classWork.sessionIds : [];
          const enrollmentEntries = Array.isArray(classWork.enrollmentEntries) ? classWork.enrollmentEntries : [];
          if (!enrollmentEntries.length) continue;
          const pendingStagedSessions = sessionIds.length
            ? draftEventsToStagedSessions(classId, sessionIds, person)
            : [];
          const baseBody = {
            classId,
            personId: person.id,
            pendingEnrollments: enrollmentEntries,
            startDate: range.startDate,
            endDate: range.endDate,
            role: commitRole
          };
          if (pendingStagedSessions.length) {
            setLoadingNote(`Checking staged session conflicts for ${classLabel}…`, 'Session conflict check');
            await postJson(deps.SCHEDULE_COMMIT_STAGED_PRECHECK_API, {
              classId,
              personId: person.id,
              pendingStagedSessions
            });
          }
          const warnings = await validatePendingEnrollmentsForClassWork({
            classLabel,
            baseBody,
            pendingStagedSessions
          });
          collectedWarnings.push(...warnings);
        }

        if (collectedWarnings.length && !await confirmDraftSavePreflightWarnings(collectedWarnings)) {
          hideLoading();
          return;
        }

        for (const classWork of classes) {
          const classId = clean(classWork.classId);
          const classLabel = resolveClassWorkLabel(classWork, person);
          const sessionIds = Array.isArray(classWork.sessionIds) ? classWork.sessionIds : [];
          const enrollmentEntries = Array.isArray(classWork.enrollmentEntries) ? classWork.enrollmentEntries : [];
          const enrollmentIndexes = Array.isArray(classWork.enrollmentIndexes) ? classWork.enrollmentIndexes : [];

          let remappedEnrollmentEntries = enrollmentEntries;
          if (sessionIds.length) {
            const pendingStagedSessions = draftEventsToStagedSessions(classId, sessionIds, person);
            if (!enrollmentEntries.length) {
              setLoadingNote(`Checking staged session conflicts for ${classLabel}…`, 'Session conflict check');
              await postJson(deps.SCHEDULE_COMMIT_STAGED_PRECHECK_API, {
                classId,
                personId: person.id,
                pendingStagedSessions
              });
            }

            setLoadingNote(`Saving staged sessions for ${classLabel}…`, 'Save staged sessions');
            const commitResult = await commitSessionsForClass({
              person,
              classId,
              classLabel,
              sessionIds,
              extendCycleEndDate: false
            });
            remappedEnrollmentEntries = remapEnrollmentEntriesAfterSessionCommit(enrollmentEntries, commitResult);
            if (typeof deps.replacePendingEnrollStudentsForClass === 'function' && remappedEnrollmentEntries.length) {
              const currentRows = typeof deps.getPendingEnrollStudentsForClass === 'function'
                ? deps.getPendingEnrollStudentsForClass(classId)
                : [];
              const nextRows = currentRows.map((row, index) => {
                const selectedIndex = enrollmentIndexes.indexOf(index);
                if (selectedIndex < 0) return row;
                return remappedEnrollmentEntries[selectedIndex] || row;
              });
              deps.replacePendingEnrollStudentsForClass(classId, nextRows);
            }
          }

          if (remappedEnrollmentEntries.length) {
            const baseBody = {
              classId,
              personId: person.id,
              pendingEnrollments: remappedEnrollmentEntries,
              startDate: range.startDate,
              endDate: range.endDate,
              role: commitRole
            };
            setLoadingNote(`Applying enrollments for ${classLabel}…`, 'Apply enrollments');
            await postJson(deps.SCHEDULE_EXECUTE_PENDING_ENROLL_API, baseBody);
            removeSavedPendingEnrollmentsForClass(classId, enrollmentIndexes);
          }
        }

        hideLoading();
        if (typeof deps.clearScheduleDraftBackup === 'function' && deps.countAllPendingDraftSessions?.() <= 0) {
          deps.clearScheduleDraftBackup();
        }
        if (typeof deps.refreshScheduleAfterEnrollmentPipelineApply === 'function') {
          await deps.refreshScheduleAfterEnrollmentPipelineApply();
        } else if (typeof global.location?.reload === 'function') {
          global.location.reload();
        }
      } catch (error) {
        hideLoading();
        await deps.uiAlert?.(formatPipelineError(error), 'Save staged work failed', {
          icon: 'error',
          html: true,
          size: resolvePipelineErrorModalSize(error)
        });
      }
    }

    return { runSelectedDraftSave, commitSessionsForClass };
  }

  global.MasterScheduleDraftSaveOrchestrator = {
    install: installMasterScheduleDraftSaveOrchestrator,
    runSelectedDraftSave: null
  };
})(typeof window !== 'undefined' ? window : globalThis);
