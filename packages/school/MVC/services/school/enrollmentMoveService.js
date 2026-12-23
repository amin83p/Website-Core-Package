'use strict';

const crypto = require('crypto');
const schoolRepositories = require('../../repositories/school');
const schoolDataService = require('./schoolDataService');
const classEnrollmentPeriodService = require('./classEnrollmentPeriodService');
const classCycleEnrollmentPolicyService = require('./classCycleEnrollmentPolicyService');
const classSessionCapacityService = require('./classSessionCapacityService');
const registrationStatusLifecycleService = require('./registrationStatusLifecycleService');
const rollingEnrollmentEngineService = require('./rollingEnrollmentEngineService');
const rollingEnrollmentFunderService = require('./rollingEnrollmentFunderService');
const classEnrollmentSessionApplicabilityService = require('./classEnrollmentSessionApplicabilityService');
const enrollmentMoveOneOnOneService = require('./enrollmentMoveOneOnOneService');
const enrollmentMoveCompensationService = require('./enrollmentMoveCompensationService');
const scheduleMoveSessionsService = require('./scheduleMoveSessionsService');
const { addDaysToDateKey } = require('./sessionAttendanceEditAccessService');
const { requireCoreModule } = require('./schoolCoreContracts');
const { idsEqual, toPublicId } = requireCoreModule('MVC/utils/idAdapter');

const OPEN_STATUSES = new Set(['draft', 'planned', 'to_be_confirmed', 'waiting_list', 'active']);
const CLOSE_STATUSES = new Set(['completed']);

let dependencies = {
  repositories: schoolRepositories,
  enrollmentPeriodService: classEnrollmentPeriodService,
  schoolDataService,
  registrationStatusLifecycleService,
  rollingEnrollmentEngineService,
  scheduleMoveSessionsService
};

function normalizeDateOnly(value) {
  const token = String(value || '').trim();
  if (!token) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(token)) return token;
  const parsed = new Date(token);
  if (Number.isNaN(parsed.getTime())) return '';
  return parsed.toISOString().slice(0, 10);
}

function normalizeClassBillingMode(value) {
  const token = String(value || '').trim().toLowerCase();
  if (token === 'no_charge' || token === 'chargeable') return token;
  return 'chargeable';
}

function isRollingClass(classRow) {
  return classSessionCapacityService.getClassRegistrationModeKey(classRow) === 'rolling';
}

function isClosedForNewEnrollment(classRow) {
  return classRow?.isClosedForNewEnrollment === true
    || String(classRow?.isClosedForNewEnrollment || '').trim().toLowerCase() === 'true';
}

function buildPreviewHash(normalizedPayload) {
  return crypto.createHash('sha256').update(JSON.stringify(normalizedPayload)).digest('hex');
}

function normalizeMovePayload(raw = {}, sourcePeriod = {}) {
  const funder = rollingEnrollmentFunderService.normalizeEnrollmentFunderSelection(
    raw?.target?.funder && typeof raw.target.funder === 'object'
      ? raw.target.funder
      : { funderId: raw?.target?.funderId || raw?.funderId, funderType: raw?.target?.funderType || raw?.funderType }
  );
  const targetClassId = toPublicId(raw?.target?.classId || raw?.targetClassId || '');
  const closeEffectiveDate = normalizeDateOnly(raw?.close?.effectiveDate || raw?.closeEffectiveDate || raw?.effectiveDate || '');
  const closeReason = String(raw?.close?.reason || raw?.closeReason || raw?.reasonEnd || '').trim();
  const targetStartDate = normalizeDateOnly(raw?.target?.startDate || raw?.targetStartDate || raw?.startDate || '');
  const targetEndDate = normalizeDateOnly(raw?.target?.endDate || raw?.targetEndDate || raw?.endDate || '');
  const targetReasonStart = String(raw?.target?.reasonStart || raw?.reasonStart || '').trim();
  const targetNotes = String(raw?.target?.notes || raw?.notes || '').trim();
  const targetStatus = String(raw?.target?.status || raw?.targetStatus || 'active').trim().toLowerCase() || 'active';
  const claimNumber = String(raw?.target?.claimNumber || raw?.claimNumber || sourcePeriod?.claimNumber || '').trim();
  const claimNumberId = String(
    raw?.target?.claimNumberId || raw?.claimNumberId || sourcePeriod?.claimNumberId || ''
  ).trim();
  const sessionCountPolicy = classEnrollmentSessionApplicabilityService.normalizeSessionCountPolicy(
    raw?.target?.sessionCountPolicy || raw?.sessionCountPolicy || sourcePeriod?.sessionCountPolicy || 'all_non_na'
  );

  return {
    close: {
      effectiveDate: closeEffectiveDate,
      targetStatus: 'completed',
      reason: closeReason
    },
    target: {
      classId: targetClassId,
      studentId: toPublicId(sourcePeriod?.studentId || raw?.target?.studentId || raw?.studentId || ''),
      startDate: targetStartDate,
      endDate: targetEndDate,
      targetSessionCount: raw?.target?.targetSessionCount ?? raw?.targetSessionCount ?? 0,
      targetHours: raw?.target?.targetHours ?? raw?.targetHours ?? 0,
      funder,
      reasonStart: targetReasonStart,
      notes: targetNotes,
      status: targetStatus,
      claimNumber,
      claimNumberId,
      sessionCountPolicy,
      programId: toPublicId(raw?.target?.programId || raw?.programId || sourcePeriod?.programId || ''),
      termId: toPublicId(raw?.target?.termId || raw?.termId || sourcePeriod?.termId || ''),
      programRegistrationId: toPublicId(raw?.target?.programRegistrationId || raw?.programRegistrationId || sourcePeriod?.programRegistrationId || ''),
      sessionCapacityType: raw?.target?.sessionCapacityType || raw?.sessionCapacityType || sourcePeriod?.sessionCapacityType || 'group'
    }
  };
}

function assertMovePayloadBasics(normalized, sourcePeriod, sourceClass, targetClass) {
  const blockers = [];
  if (!normalized.close.effectiveDate) blockers.push({ code: 'CLOSE_DATE_REQUIRED', message: 'Close end date is required.' });
  if (!normalized.close.reason) blockers.push({ code: 'CLOSE_REASON_REQUIRED', message: 'Close reason is required.' });
  if (!CLOSE_STATUSES.has(normalized.close.targetStatus)) {
    blockers.push({ code: 'CLOSE_STATUS_INVALID', message: 'Move enrollment always closes the source enrollment as completed.' });
  }
  if (!normalized.target.classId) blockers.push({ code: 'TARGET_CLASS_REQUIRED', message: 'Target class is required.' });
  if (!normalized.target.startDate) blockers.push({ code: 'TARGET_START_REQUIRED', message: 'Target enrollment start date is required.' });
  if (!normalized.target.reasonStart) blockers.push({ code: 'TARGET_REASON_REQUIRED', message: 'Target enrollment reason is required.' });
  const sourceStart = normalizeDateOnly(sourcePeriod?.startDate);
  if (normalized.close.effectiveDate && sourceStart && normalized.close.effectiveDate < sourceStart) {
    blockers.push({ code: 'CLOSE_BEFORE_START', message: 'Close end date cannot be before the enrollment start date.' });
  }
  if (normalized.target.startDate && normalized.close.effectiveDate) {
    const minTargetStart = addDaysToDateKey(normalized.close.effectiveDate, 1);
    if (minTargetStart && normalized.target.startDate < minTargetStart) {
      const sameDay = normalized.target.startDate === normalized.close.effectiveDate;
      blockers.push({
        code: 'TARGET_START_GAP_REQUIRED',
        message: sameDay
          ? `The new enrollment cannot start on the same day the current one ends (${normalized.close.effectiveDate}). Set the close end date to the student's last day in this class, then set the new start date to ${minTargetStart} or later.`
          : `The new enrollment start date (${normalized.target.startDate}) is too early. It must be ${minTargetStart} or later — at least one full day after the close end date (${normalized.close.effectiveDate}).`
      });
    }
  }
  if (!OPEN_STATUSES.has(String(sourcePeriod?.status || '').trim().toLowerCase())) {
    blockers.push({ code: 'SOURCE_NOT_OPEN', message: 'Only open enrollment periods can be moved.' });
  }
  if (targetClass && !isRollingClass(targetClass)) {
    blockers.push({ code: 'TARGET_NOT_ROLLING', message: 'Target class must use rolling enrollment.' });
  }
  if (targetClass && sourceClass && !idsEqual(targetClass.orgId, sourceClass.orgId)) {
    blockers.push({ code: 'ORG_MISMATCH', message: 'Target class must belong to the same organization.' });
  }
  if (targetClass && isClosedForNewEnrollment(targetClass)) {
    blockers.push({ code: 'TARGET_CLOSED', message: 'Target class cycle is closed for new enrollment.' });
  }
  return blockers;
}

function classAllowsProgramId(classRow = {}, programId = '') {
  const requiredProgramId = toPublicId(programId);
  if (!requiredProgramId) return true;
  const rows = Array.isArray(classRow?.allowedProgramTerms) ? classRow.allowedProgramTerms : [];
  return rows.some((entry) => idsEqual(entry?.programId, requiredProgramId));
}

async function listMoveTargetClasses({
  sourceClassId,
  studentId = '',
  programId = '',
  orgId,
  reqUser
} = {}) {
  const normalizedSourceClassId = toPublicId(sourceClassId);
  const normalizedOrgId = toPublicId(orgId);
  if (!normalizedSourceClassId || !normalizedOrgId) return [];
  const requiredProgramId = toPublicId(programId);

  const classes = await dependencies.schoolDataService.fetchAllData('classes', {}, reqUser);
  return (Array.isArray(classes) ? classes : [])
    .filter((row) => idsEqual(row?.orgId, normalizedOrgId))
    .filter((row) => isRollingClass(row))
    .filter((row) => !idsEqual(row?.id, normalizedSourceClassId))
    .filter((row) => !isClosedForNewEnrollment(row))
    .filter((row) => classAllowsProgramId(row, requiredProgramId))
    .map((row) => {
      const billingMode = normalizeClassBillingMode(row?.billingMode);
      let enrollmentMode = 'date_window';
      const targetSessionCount = Number(row?.defaultTargetSessionCount || 0);
      const targetHours = Number(row?.defaultTargetHours || 0);
      if (targetHours > 0) enrollmentMode = 'hour_cap';
      else if (targetSessionCount > 0) enrollmentMode = 'session_cap';
      return {
        id: toPublicId(row.id),
        title: String(row?.title || row.id || '').trim(),
        enrollmentMode,
        isChargeable: billingMode === 'chargeable',
        maxCapacity: classSessionCapacityService.resolveClassMaxCapacity(row),
        cycleStartDate: normalizeDateOnly(row?.cycleStartDate),
        cycleEndDate: normalizeDateOnly(row?.cycleEndDate)
      };
    })
    .sort((a, b) => String(a.title || '').localeCompare(String(b.title || '')));
}

async function getSourcePeriodOrThrow(periodId, options = {}) {
  const id = toPublicId(periodId);
  if (!id) throw new Error('sourcePeriodId is required.');
  const prefetched = options.prefetchedPeriods?.get(id);
  if (prefetched) return prefetched;
  const period = await dependencies.repositories.classEnrollmentPeriods.getById(id, options);
  if (!period) throw new Error('Source enrollment period not found.');
  return period;
}

async function previewSourceClose(normalized, sourcePeriod, orgId, options = {}) {
  const close = normalized.close;
  const preview = await dependencies.registrationStatusLifecycleService.previewTransition({
    registrationType: 'class',
    registrationId: sourcePeriod.id,
    targetStatus: close.targetStatus,
    effectiveDate: close.effectiveDate,
    reason: close.reason,
    orgId
  }, options);
  const blockers = (preview.blockers || []).map((row) => ({
    code: String(row?.code || 'CLOSE_BLOCKED').trim(),
    message: String(row?.message || 'Close transition is blocked.').trim()
  }));
  if (!preview.canApply) {
    if (!blockers.length && preview.unresolvedFinancialOperations) {
      blockers.push({ code: 'FINANCE_UNRESOLVED', message: 'Resolve financial reconciliation issues before closing this enrollment.' });
    } else if (!blockers.length) {
      blockers.push({ code: 'CLOSE_BLOCKED', message: 'This enrollment cannot be closed with the selected status.' });
    }
  }
  return {
    ...preview,
    blockers,
    summary: `Complete enrollment on ${close.effectiveDate} (moved).`
  };
}

function buildEngineRawRequestFromMove(normalized, sessionTransferPlan = null) {
  const target = normalized.target;
  const unmarkSessionIds = Array.isArray(sessionTransferPlan?.targetUnmarkSessionIds)
    ? sessionTransferPlan.targetUnmarkSessionIds
    : [];
  return {
    classId: target.classId,
    studentId: target.studentId,
    startDate: target.startDate,
    endDate: target.endDate,
    targetSessionCount: target.targetSessionCount,
    targetHours: target.targetHours,
    funderId: target.funder.funderId,
    funderType: target.funder.funderType,
    status: target.status,
    reasonStart: target.reasonStart,
    notes: target.notes,
    programId: target.programId,
    termId: target.termId,
    programRegistrationId: target.programRegistrationId,
    sessionCapacityType: target.sessionCapacityType,
    claimNumber: target.claimNumber,
    claimNumberId: target.claimNumberId,
    sessionCountPolicy: target.sessionCountPolicy,
    enrollmentSource: 'enrollment_move',
    ...(unmarkSessionIds.length ? { unmarkSessionIds } : {})
  };
}

async function previewTargetEnrollment(normalized, sourcePeriod, sourceClass, targetClass, reqUser, options = {}) {
  const warnings = [];
  const blockers = [];
  const notices = [];
  const target = normalized.target;
  let sessionTransferPlan = normalized.sessionTransferPlan || null;

  if (
    options.sessionsTransferredByScheduleMove
    && options.prefilledSessionTransferPlan
  ) {
    sessionTransferPlan = options.prefilledSessionTransferPlan;
    normalized.sessionTransferPlan = sessionTransferPlan;
    warnings.push({
      code: 'SESSION_TRANSFER_ALREADY_APPLIED',
      message: 'Sessions were already moved on the master schedule; continuing enrollment on the target class.'
    });
  } else if (
    sourceClass
    && targetClass
    && enrollmentMoveOneOnOneService.requiresIntegratedSessionMove({
      sourcePeriod,
      sourceClass,
      targetClass,
      normalized
    })
  ) {
    const sessionPlan = await enrollmentMoveOneOnOneService.planOneOnOneEnrollmentMove({
      sourcePeriod,
      sourceClass,
      targetClass,
      normalized,
      reqUser,
      options
    });
    blockers.push(...(sessionPlan.blockers || []));
    warnings.push(...(sessionPlan.warnings || []));
    notices.push(...(sessionPlan.notices || []));
    sessionTransferPlan = sessionPlan.sessionTransferPlan || null;
    normalized.sessionTransferPlan = sessionTransferPlan;
  }

  const rawRequest = {
    classId: target.classId,
    studentId: target.studentId,
    startDate: target.startDate,
    endDate: target.endDate,
    targetSessionCount: target.targetSessionCount,
    targetHours: target.targetHours,
    funderId: target.funder.funderId,
    funderType: target.funder.funderType,
    status: target.status,
    reasonStart: target.reasonStart,
    notes: target.notes,
    programId: target.programId,
    termId: target.termId,
    programRegistrationId: target.programRegistrationId,
    sessionCapacityType: target.sessionCapacityType,
    claimNumber: target.claimNumber,
    claimNumberId: target.claimNumberId,
    sessionCountPolicy: target.sessionCountPolicy,
    enrollmentSource: 'enrollment_move',
    ...(Array.isArray(sessionTransferPlan?.targetUnmarkSessionIds) && sessionTransferPlan.targetUnmarkSessionIds.length
      ? { unmarkSessionIds: sessionTransferPlan.targetUnmarkSessionIds }
      : {})
  };

  let engineRequest;
  try {
    engineRequest = dependencies.rollingEnrollmentEngineService.normalizeEnrollmentEngineRequest(rawRequest, targetClass);
  } catch (error) {
    blockers.push({ code: 'TARGET_PAYLOAD_INVALID', message: error.message || 'Target enrollment fields are invalid.' });
    return {
      blockers,
      warnings,
      notices,
      engineRequest: null,
      draftRequired: false,
      sessionTransferPlan
    };
  }

  try {
    classCycleEnrollmentPolicyService.assertEnrollmentDatesWithinCycle({
      classRow: targetClass,
      startDate: engineRequest.startDate,
      endDate: engineRequest.endDate
    });
    classCycleEnrollmentPolicyService.assertNewEnrollmentAllowed({
      classRow: targetClass,
      targetStatus: engineRequest.status
    });
  } catch (error) {
    blockers.push({ code: 'TARGET_CYCLE_POLICY', message: error.message });
  }

  try {
    const overlap = await dependencies.enrollmentPeriodService.checkOverlap({
      classId: target.classId,
      studentId: target.studentId,
      startDate: engineRequest.startDate,
      endDate: engineRequest.endDate
    }, options);
    if (overlap?.hasOverlap) {
      blockers.push({ code: 'TARGET_OVERLAP', message: 'Student already has an overlapping enrollment period in the target class.' });
    }
  } catch (error) {
    blockers.push({ code: 'TARGET_OVERLAP', message: error.message });
  }

  if (typeof options.assertPrerequisites === 'function') {
    try {
      const student = await dependencies.schoolDataService.getDataById('students', target.studentId, reqUser);
      await options.assertPrerequisites(student, target.programId, target.termId, engineRequest.startDate);
    } catch (error) {
      blockers.push({ code: 'PREREQUISITES', message: error.message || 'Prerequisite requirements are not met.' });
    }
  }

  let alignment = null;
  try {
    await dependencies.rollingEnrollmentEngineService.assertEnrollmentAlignmentForCreate(targetClass, engineRequest, reqUser);
    alignment = await dependencies.rollingEnrollmentEngineService.buildAlignmentPayload(
      targetClass,
      dependencies.rollingEnrollmentEngineService.buildAlignmentBodyFromRequest(engineRequest),
      reqUser
    );
  } catch (error) {
    blockers.push({ code: 'TARGET_ALIGNMENT', message: error.message || 'Target enrollment session alignment failed.' });
  }

  let scheduleConflicts = null;
  if (typeof options.detectScheduleConflicts === 'function') {
    try {
      const studentToken = toPublicId(target.studentId);
      const student = options.studentLookup?.get(studentToken)
        || (studentToken
          ? await dependencies.schoolDataService.getDataById('students', studentToken, reqUser)
          : null);
      if (!student) {
        blockers.push({ code: 'STUDENT_NOT_FOUND', message: 'Student not found for schedule conflict review.' });
      } else {
        scheduleConflicts = await options.detectScheduleConflicts({
          targetClass,
          student,
          startDate: engineRequest.startDate,
          endDate: engineRequest.endDate,
          sourcePeriod,
          sourceClass: options.sourceClass || null
        });
        if (scheduleConflicts?.hasConflicts) {
          blockers.push({
            code: 'TARGET_SCHEDULE_CONFLICT',
            message: scheduleConflicts.message || "Scheduling conflicts detected with the student's existing schedule."
          });
        }
      }
    } catch (error) {
      blockers.push({
        code: 'TARGET_SCHEDULE_CONFLICT',
        message: error.message || 'Unable to evaluate target enrollment schedule conflicts.'
      });
    }
  }

  const billingMode = normalizeClassBillingMode(targetClass?.billingMode);
  const draftRequired = billingMode === 'chargeable';
  if (draftRequired) {
    warnings.push({ code: 'DRAFT_REQUIRED', message: 'Target class is chargeable. A draft enrollment will be created for finance review after the move is applied.' });
  }

  let summary = `Enroll in ${String(targetClass?.title || target.classId || '').trim()} starting ${engineRequest.startDate}.`;
  if (sessionTransferPlan?.sourceSessionIds?.length) {
    summary = `Move ${sessionTransferPlan.sourceSessionIds.length} session(s) to ${String(targetClass?.title || target.classId || '').trim()} and enroll starting ${engineRequest.startDate}.`;
  }

  return {
    blockers,
    warnings,
    notices,
    engineRequest,
    alignment,
    draftRequired,
    scheduleConflicts,
    sessionTransferPlan,
    classTitle: String(targetClass?.title || target.classId || '').trim(),
    summary
  };
}

async function previewMoveEnrollment({
  sourcePeriodId,
  payload = {},
  reqUser,
  orgId,
  options = {}
} = {}) {
  const sourcePeriod = await getSourcePeriodOrThrow(sourcePeriodId, options);
  const sourceClass = options.sourceClass
    || await dependencies.repositories.classes.getById(sourcePeriod.classId, options);
  const normalized = normalizeMovePayload(payload, sourcePeriod);
  const targetClass = normalized.target.classId
    ? (options.targetClass && idsEqual(options.targetClass?.id, normalized.target.classId)
      ? options.targetClass
      : await dependencies.repositories.classes.getById(normalized.target.classId, options))
    : null;

  const blockers = assertMovePayloadBasics(normalized, sourcePeriod, sourceClass, targetClass);
  const warnings = [];
  let sourceClosePreview = null;
  let targetEnrollmentPreview = null;

  if (!blockers.length) {
    sourceClosePreview = await previewSourceClose(normalized, sourcePeriod, orgId, { ...options, requestingUser: reqUser });
    blockers.push(...(sourceClosePreview.blockers || []));
  }

  if (!blockers.length && targetClass) {
    targetEnrollmentPreview = await previewTargetEnrollment(
      normalized,
      sourcePeriod,
      sourceClass,
      targetClass,
      reqUser,
      {
        ...options,
        sourceClass
      }
    );
    blockers.push(...(targetEnrollmentPreview.blockers || []));
    warnings.push(...(targetEnrollmentPreview.warnings || []));
    if (targetEnrollmentPreview.sessionTransferPlan) {
      normalized.sessionTransferPlan = targetEnrollmentPreview.sessionTransferPlan;
    }
  }

  const previewHash = buildPreviewHash(normalized);
  const summaryLines = [];
  if (sourceClosePreview?.summary) summaryLines.push(sourceClosePreview.summary);
  if (targetEnrollmentPreview?.summary) summaryLines.push(targetEnrollmentPreview.summary);

  return {
    canApply: blockers.length === 0,
    blockers,
    warnings,
    previewHash,
    normalizedPayload: normalized,
    sourceClosePreview,
    scheduleConflicts: targetEnrollmentPreview?.scheduleConflicts || null,
    targetEnrollmentPreview: targetEnrollmentPreview ? {
      classId: normalized.target.classId,
      classTitle: targetEnrollmentPreview.classTitle,
      startDate: normalized.target.startDate,
      endDate: normalized.target.endDate,
      status: normalized.target.status,
      draftRequired: targetEnrollmentPreview.draftRequired,
      alignment: targetEnrollmentPreview.alignment || null,
      scheduleConflicts: targetEnrollmentPreview.scheduleConflicts || null,
      sessionTransferPlan: targetEnrollmentPreview.sessionTransferPlan || null
    } : null,
    sessionTransferPlan: normalized.sessionTransferPlan || null,
    summaryLines
  };
}

async function validateMovePreviewForApply({
  sourcePeriodId,
  payload = {},
  previewHash = '',
  reqUser,
  orgId,
  options = {}
} = {}) {
  void reqUser;
  void orgId;
  const sourcePeriod = await getSourcePeriodOrThrow(sourcePeriodId, options);
  const status = String(sourcePeriod?.status || '').trim().toLowerCase();
  if (!OPEN_STATUSES.has(status)) {
    throw new Error('Source enrollment is no longer open. Preview again before applying.');
  }
  const normalized = normalizeMovePayload(payload, sourcePeriod);
  const hash = buildPreviewHash(normalized);
  const expected = String(previewHash || '').trim();
  if (!expected || hash !== expected) {
    throw new Error('Preview is stale. Preview again before applying.');
  }
  return { ok: true, normalizedPayload: normalized, previewHash: hash };
}

async function applySourceClose(normalized, sourcePeriod, orgId, reqUser, options = {}) {
  const close = normalized.close;
  const result = await dependencies.registrationStatusLifecycleService.applyTransition({
    registrationType: 'class',
    registrationId: sourcePeriod.id,
    targetStatus: close.targetStatus,
    effectiveDate: close.effectiveDate,
    reason: close.reason,
    orgId
  }, { ...options, requestingUser: reqUser });
  return result.registration || result;
}

async function applyMoveEnrollment({
  sourcePeriodId,
  payload = {},
  previewHash = '',
  reqUser,
  orgId,
  engineHooks = {},
  options = {}
} = {}) {
  let preview;
  let normalized;
  if (options.trustPreviewHash === true) {
    const validated = await validateMovePreviewForApply({
      sourcePeriodId,
      payload,
      previewHash,
      reqUser,
      orgId,
      options
    });
    normalized = validated.normalizedPayload;
    preview = {
      canApply: true,
      blockers: [],
      warnings: [],
      previewHash: validated.previewHash,
      normalizedPayload: normalized,
      summaryLines: []
    };
  } else {
    preview = await previewMoveEnrollment({
      sourcePeriodId,
      payload,
      reqUser,
      orgId,
      options
    });
    if (!preview.canApply) {
      const message = preview.blockers[0]?.message || 'Move enrollment preview is blocked.';
      const error = new Error(message);
      error.preview = preview;
      throw error;
    }
    if (!previewHash || previewHash !== preview.previewHash) {
      throw new Error('Preview is stale. Preview the move again before applying.');
    }
    normalized = preview.normalizedPayload;
  }

  const sourcePeriod = await getSourcePeriodOrThrow(sourcePeriodId, options);
  const sourceClass = await dependencies.repositories.classes.getById(sourcePeriod.classId, options);
  const targetClass = await dependencies.repositories.classes.getById(normalized.target.classId, options);
  if (!targetClass) throw new Error('Target class not found.');

  const integratedMove = Boolean(
    sourceClass
    && enrollmentMoveOneOnOneService.requiresIntegratedSessionMove({
      sourcePeriod,
      sourceClass,
      targetClass,
      normalized
    })
  );
  const sessionTransferPlan = normalized.sessionTransferPlan || null;
  const accessContext = options.accessContext || null;

  if (!integratedMove) {
    const legacy = await applyMoveEnrollmentGroupLegacy({
      normalized,
      sourcePeriod,
      targetClass,
      orgId,
      reqUser,
      engineHooks,
      options
    });
    const targetPeriod = legacy.firstResult.period || null;
    const draftRequired = preview.targetEnrollmentPreview?.draftRequired
      || normalizeClassBillingMode(targetClass?.billingMode) === 'chargeable';
    const requiresDraftReview = Boolean(
      draftRequired
      && targetPeriod
      && ['draft', 'to_be_confirmed', 'waiting_list'].includes(String(targetPeriod.status || '').trim().toLowerCase())
    );
    return {
      closedSource: legacy.closedSource,
      targetPeriod,
      engineResult: legacy.engineResult,
      sessionTransferResult: null,
      requiresDraftReview,
      preview
    };
  }

  let sessionTransferResult = null;
  let closedSource = null;

  if (integratedMove) {
    if (!sessionTransferPlan?.plans?.length) {
      if (options.sessionsTransferredByScheduleMove) {
        sessionTransferResult = {
          targetUnmarkSessionIds: Array.isArray(sessionTransferPlan?.targetUnmarkSessionIds)
            ? sessionTransferPlan.targetUnmarkSessionIds
            : [],
          rollbackTargetSessions: null
        };
        normalized.sessionTransferPlan = {
          ...(sessionTransferPlan || {}),
          targetUnmarkSessionIds: sessionTransferResult.targetUnmarkSessionIds
        };
      } else {
        throw new Error('Session transfer plan is missing. Preview the move again before applying.');
      }
    } else {
      const [sourceSessions, targetSessions] = await Promise.all([
        dependencies.schoolDataService.getClassSessions(sourceClass.id, reqUser),
        dependencies.schoolDataService.getClassSessions(targetClass.id, reqUser)
      ]);
      sessionTransferResult = await dependencies.scheduleMoveSessionsService.applySessionTransferPlans({
        sourceClass,
        targetClass,
        sourceSessions,
        targetSessions,
        sessionPlans: sessionTransferPlan.plans,
        reqUser,
        accessContext
      });
      normalized.sessionTransferPlan = {
        ...sessionTransferPlan,
        targetUnmarkSessionIds: sessionTransferResult.targetUnmarkSessionIds
      };
    }
  }

  const engineResult = await dependencies.rollingEnrollmentEngineService.execute({
    classData: targetClass,
    reqUser,
    rawRequest: buildEngineRawRequestFromMove(normalized, normalized.sessionTransferPlan),
    hooks: engineHooks
  }).catch(async (error) => {
    if (sessionTransferResult?.rollbackTargetSessions) {
      await dependencies.scheduleMoveSessionsService.rollbackTargetSessionTransfer({
        targetClassId: targetClass.id,
        rollbackTargetSessions: sessionTransferResult.rollbackTargetSessions,
        reqUser,
        accessContext
      });
    }
    throw error;
  });

  const firstResult = (Array.isArray(engineResult.results) ? engineResult.results : [])[0];
  if (!firstResult?.ok) {
    if (sessionTransferResult?.rollbackTargetSessions) {
      await dependencies.scheduleMoveSessionsService.rollbackTargetSessionTransfer({
        targetClassId: targetClass.id,
        rollbackTargetSessions: sessionTransferResult.rollbackTargetSessions,
        reqUser,
        accessContext
      });
    }
    const message = firstResult?.error || 'Target enrollment failed.';
    const error = new Error(message);
    error.partial = { closedSource, engineResult, sessionTransferResult };
    throw error;
  }

  const targetPeriodBeforeClose = firstResult.period || null;
  closedSource = await applySourceClose(normalized, sourcePeriod, orgId, reqUser, options);

  try {
    if (integratedMove && sessionTransferPlan?.sourceSessionIds?.length) {
      const sourceSessions = await dependencies.schoolDataService.getClassSessions(sourceClass.id, reqUser);
      await dependencies.scheduleMoveSessionsService.removeSourceSessionsAfterTransfer({
        sourceClassId: sourceClass.id,
        sourceSessions,
        sourceSessionIdsToRemove: sessionTransferPlan.sourceSessionIds,
        reqUser,
        accessContext
      });
    }
  } catch (cleanupError) {
    const rollback = await enrollmentMoveCompensationService.rollbackCompensationRecord(
      enrollmentMoveCompensationService.buildCompensationRecordFromOutcome({
        closedSource,
        targetPeriod: targetPeriodBeforeClose,
        sessionTransferResult
      }, {
        sourcePeriodId: sourcePeriod.id,
        targetClassId: targetClass.id,
        sourceClassId: sourceClass.id
      }),
      { reqUser, orgId, accessContext }
    );
    const error = new Error(cleanupError.message || 'Move cleanup failed after closing the source enrollment.');
    error.partial = { closedSource, rollbackSummary: rollback };
    throw error;
  }

  const targetPeriod = targetPeriodBeforeClose;
  const draftRequiredIntegrated = preview.targetEnrollmentPreview?.draftRequired
    || normalizeClassBillingMode(targetClass?.billingMode) === 'chargeable';
  const requiresDraftReview = Boolean(
    draftRequiredIntegrated
    && targetPeriod
    && ['draft', 'to_be_confirmed', 'waiting_list'].includes(String(targetPeriod.status || '').trim().toLowerCase())
  );

  return {
    closedSource,
    targetPeriod,
    engineResult,
    sessionTransferResult,
    requiresDraftReview,
    preview
  };
}

async function applyMoveEnrollmentGroupLegacy({
  normalized,
  sourcePeriod,
  targetClass,
  orgId,
  reqUser,
  engineHooks,
  options
} = {}) {
  const engineResult = await dependencies.rollingEnrollmentEngineService.execute({
    classData: targetClass,
    reqUser,
    rawRequest: buildEngineRawRequestFromMove(normalized),
    hooks: engineHooks
  });
  const firstResult = (Array.isArray(engineResult.results) ? engineResult.results : [])[0];
  if (!firstResult?.ok) {
    const message = firstResult?.error || 'Target enrollment failed.';
    const error = new Error(message);
    error.partial = { engineResult };
    throw error;
  }
  const closedSource = await applySourceClose(normalized, sourcePeriod, orgId, reqUser, options);
  return { closedSource, engineResult, firstResult };
}

function __setDependenciesForTest(nextDeps = {}) {
  dependencies = { ...dependencies, ...nextDeps };
  if (nextDeps.schoolDataService) {
    enrollmentMoveOneOnOneService.__setDependenciesForTest({
      schoolDataService: nextDeps.schoolDataService
    });
  }
}

function __resetDependenciesForTest() {
  dependencies = {
    repositories: schoolRepositories,
    enrollmentPeriodService: classEnrollmentPeriodService,
    schoolDataService,
    registrationStatusLifecycleService,
    rollingEnrollmentEngineService,
    scheduleMoveSessionsService
  };
  enrollmentMoveOneOnOneService.__resetDependenciesForTest();
}

module.exports = {
  CLOSE_STATUSES,
  OPEN_STATUSES,
  normalizeMovePayload,
  buildPreviewHash,
  listMoveTargetClasses,
  previewMoveEnrollment,
  validateMovePreviewForApply,
  applyMoveEnrollment,
  __setDependenciesForTest,
  __resetDependenciesForTest
};
