'use strict';

const schoolDataService = require('./schoolDataService');
const enrollmentSessionMarksService = require('./enrollmentSessionMarksService');
const classEnrollmentSessionApplicabilityService = require('./classEnrollmentSessionApplicabilityService');
const rollingEnrollmentSessionAlignmentService = require('./rollingEnrollmentSessionAlignmentService');
const rollingEnrollmentWorkspaceService = require('./rollingEnrollmentWorkspaceService');
const rollingEnrollmentFunderService = require('./rollingEnrollmentFunderService');
const sessionConflictDetectionService = require('./sessionConflictDetectionService');
const sessionStatusPolicyService = require('./sessionStatusPolicyService');
const classSessionCapacityService = require('./classSessionCapacityService');
const classEnrollmentPeriodModel = require('../../models/school/classEnrollmentPeriodModel');
const classEnrollmentPlanningService = require('./classEnrollmentPlanningService');
const studentClaimNumberService = require('./studentClaimNumberService');
const classEnrollmentPeriodService = require('./classEnrollmentPeriodService');
const classEnrollmentReadService = require('./classEnrollmentReadService');
const { requireCoreModule } = require('./schoolCoreContracts');
const { idsEqual, toPublicId } = requireCoreModule('MVC/utils/idAdapter');

const ENROLLMENT_MODES = Object.freeze({
  DATE_WINDOW: 'date_window',
  SESSION_CAP: 'session_cap',
  HOUR_CAP: 'hour_cap'
});

function sessionScheduleSlotKey(session = {}) {
  const dateToken = String(session?.date || session?.sessionDate || '').trim();
  const date = /^\d{4}-\d{2}-\d{2}$/.test(dateToken) ? dateToken : dateToken.slice(0, 10);
  return [
    date,
    String(session?.startTime || session?.start || '').trim(),
    String(session?.endTime || session?.end || '').trim()
  ].join('|');
}

async function assertOneOnOneActiveSessionsAvailable({
  classData,
  sessionIds = [],
  excludeStudentId = '',
  reqUser
} = {}) {
  const occupiedSessionIds = await rollingEnrollmentWorkspaceService.listOccupiedSessionIdsAmongCandidates({
    classData,
    candidateSessionIds: sessionIds,
    excludeStudentId,
    reqUser
  });
  if (occupiedSessionIds.length) {
    const error = new Error(
      'One or more sessions already have another student assigned. '
      + 'One-on-one classes allow only one student per session.'
    );
    error.code = 'session_occupied';
    error.occupiedSessionIds = occupiedSessionIds;
    throw error;
  }
  return { ok: true, occupiedSessionIds: [] };
}

function parseBoolean(value, fallback = false) {
  if (value === undefined || value === null || value === '') return fallback;
  if (typeof value === 'boolean') return value;
  const token = String(value).trim().toLowerCase();
  if (['1', 'true', 'yes', 'y', 'on'].includes(token)) return true;
  if (['0', 'false', 'no', 'n', 'off'].includes(token)) return false;
  return fallback;
}

function normalizeClassBillingMode(value) {
  const token = String(value || '').trim().toLowerCase();
  if (token === 'no_charge' || token === 'chargeable') return token;
  return 'chargeable';
}

function inferEnrollmentModeFromFields(input = {}) {
  const targetSessionCount = classEnrollmentSessionApplicabilityService.normalizeTargetSessionCount(input.targetSessionCount);
  const targetHours = classEnrollmentSessionApplicabilityService.normalizeTargetHours(input.targetHours);
  if (targetSessionCount > 0 && targetHours > 0) {
    throw new Error('Set either a session target or an hour target, not both.');
  }
  if (targetHours > 0) return ENROLLMENT_MODES.HOUR_CAP;
  if (targetSessionCount > 0) return ENROLLMENT_MODES.SESSION_CAP;
  return ENROLLMENT_MODES.DATE_WINDOW;
}

function normalizeStudentEntries(input = {}, classData = null) {
  const defaultSessionCapacityType = classSessionCapacityService.resolveEffectiveSessionCapacityType(
    classData,
    classEnrollmentPeriodModel.sanitizeSessionCapacityType(input.sessionCapacityType, { defaultValue: 'group' })
  );
  const defaultUnmarkSessionIds = rollingEnrollmentSessionAlignmentService.sanitizePlannedNaSessionIds(
    input.unmarkSessionIds
  );
  if (Array.isArray(input.students) && input.students.length) {
    return input.students.map((row) => {
      const studentId = toPublicId(row?.studentId || '');
      if (!studentId) return null;
      return {
        studentId,
        programId: toPublicId(row?.programId || ''),
        termId: toPublicId(row?.termId || ''),
        programRegistrationId: toPublicId(row?.programRegistrationId || ''),
        notes: String(row?.notes || '').trim(),
        sessionCapacityType: classSessionCapacityService.resolveEffectiveSessionCapacityType(
          classData,
          classEnrollmentPeriodModel.sanitizeSessionCapacityType(
            row?.sessionCapacityType || defaultSessionCapacityType,
            { defaultValue: 'group' }
          )
        ),
        unmarkSessionIds: rollingEnrollmentSessionAlignmentService.sanitizePlannedNaSessionIds(
          row?.unmarkSessionIds || defaultUnmarkSessionIds
        )
      };
    }).filter(Boolean);
  }
  const studentId = toPublicId(input.studentId || '');
  if (!studentId) return [];
  return [{
    studentId,
    programId: toPublicId(input.programId || ''),
    termId: toPublicId(input.termId || ''),
    programRegistrationId: toPublicId(input.programRegistrationId || ''),
    notes: String(input.notes || '').trim(),
    sessionCapacityType: defaultSessionCapacityType,
    unmarkSessionIds: defaultUnmarkSessionIds
  }];
}

/**
 * Normalize rolling enrollment engine input into a validated request contract.
 */
function normalizeEnrollmentEngineRequest(input = {}, classData = null) {
  const classId = toPublicId(input.classId || '');
  const startDate = String(input.startDate || '').trim();
  if (!classId) throw new Error('classId is required.');
  if (!startDate) throw new Error('startDate is required.');

  const students = normalizeStudentEntries(input, classData);
  if (!students.length) throw new Error('At least one student is required.');

  const explicitMode = String(input.enrollmentMode || '').trim().toLowerCase();
  const enrollmentMode = explicitMode && Object.values(ENROLLMENT_MODES).includes(explicitMode)
    ? explicitMode
    : inferEnrollmentModeFromFields(input);

  let targetSessionCount = 0;
  let targetHours = 0;
  if (enrollmentMode === ENROLLMENT_MODES.SESSION_CAP) {
    targetSessionCount = classEnrollmentSessionApplicabilityService.normalizeTargetSessionCount(input.targetSessionCount);
    if (!targetSessionCount) throw new Error('targetSessionCount is required for session_cap enrollment mode.');
  } else if (enrollmentMode === ENROLLMENT_MODES.HOUR_CAP) {
    targetHours = classEnrollmentSessionApplicabilityService.normalizeTargetHours(input.targetHours);
    if (!targetHours) throw new Error('targetHours is required for hour_cap enrollment mode.');
  } else if (
    classEnrollmentSessionApplicabilityService.normalizeTargetSessionCount(input.targetSessionCount) > 0
    || classEnrollmentSessionApplicabilityService.normalizeTargetHours(input.targetHours) > 0
  ) {
    throw new Error('date_window mode cannot include targetSessionCount or targetHours.');
  }

  const sessionsToCreate = rollingEnrollmentSessionAlignmentService.parsePendingStagedSessions({
    pendingStagedSessions: input.sessionsToCreate || input.pendingStagedSessions
  });
  const plannedNotApplicableSessionIds = rollingEnrollmentSessionAlignmentService.sanitizePlannedNaSessionIds(
    input.plannedNotApplicableSessionIds
      ?? input.plannedNaSessionIds
      ?? rollingEnrollmentSessionAlignmentService.parsePlannedNaSessionIdsFromBody(input)
  );

  const funder = rollingEnrollmentFunderService.normalizeEnrollmentFunderSelection(
    input.funder && typeof input.funder === 'object'
      ? input.funder
      : { funderId: input.funderId, funderType: input.funderType }
  );

  const applyPlanningPeriodId = toPublicId(input.applyPlanningPeriodId || '');
  let planningMode = parseBoolean(input.planningMode, false)
    || classEnrollmentPlanningService.isPlanningStatus(input.status);
  let resolvedStatus = planningMode
    ? classEnrollmentPlanningService.PLANNING_STATUS
    : String(input.status || 'active').trim();
  if (applyPlanningPeriodId) {
    planningMode = false;
    resolvedStatus = 'active';
  }

  return {
    classId,
    students,
    applyPlanningPeriodId,
    enrollmentMode,
    startDate,
    endDate: String(input.endDate || '').trim(),
    targetSessionCount,
    targetHours,
    sessionsToCreate,
    plannedNotApplicableSessionIds,
    extendCycleEndDate: parseBoolean(input.extendCycleEndDate, false),
    skipClassCycleUpdate: parseBoolean(input.skipClassCycleUpdate, false)
      || String(input.enrollmentSource || '').trim().toLowerCase() === 'master_schedule',
    pendingGapBatch: rollingEnrollmentSessionAlignmentService.parseGapBatchSpec(input),
    funder,
    status: resolvedStatus,
    planningMode,
    reasonStart: String(input.reasonStart || '').trim(),
    reasonEnd: String(input.reasonEnd || '').trim(),
    claimNumber: String(input.claimNumber || '').trim(),
    claimNumberId: String(input.claimNumberId || '').trim(),
    sessionCountPolicy: classEnrollmentSessionApplicabilityService.normalizeSessionCountPolicy(input.sessionCountPolicy),
    notes: String(input.notes || '').trim(),
    enrollmentSource: String(input.enrollmentSource || 'rolling_enrollment').trim(),
    sessionCapacityType: classSessionCapacityService.resolveEffectiveSessionCapacityType(
      classData,
      classEnrollmentPeriodModel.sanitizeSessionCapacityType(input.sessionCapacityType, { defaultValue: 'group' })
    ),
    unmarkSessionIds: rollingEnrollmentSessionAlignmentService.sanitizePlannedNaSessionIds(input.unmarkSessionIds),
    allowOverlap: parseBoolean(input.allowOverlap, false),
    finance: input.finance && typeof input.finance === 'object' ? input.finance : null
  };
}

async function buildAlignmentPayload(classData, body = {}, reqUser) {
  const startDate = String(body?.startDate || '').trim();
  const endDate = String(body?.endDate || '').trim();
  const targetSessionCount = classEnrollmentSessionApplicabilityService.normalizeTargetSessionCount(body?.targetSessionCount);
  const targetHours = classEnrollmentSessionApplicabilityService.normalizeTargetHours(body?.targetHours);
  if (targetSessionCount > 0 && targetHours > 0) {
    throw new Error('Set either a session target or an hour target, not both.');
  }

  const pendingStagedSessions = rollingEnrollmentSessionAlignmentService.parsePendingStagedSessions(body);
  const pendingBatch = pendingStagedSessions.length
    ? null
    : rollingEnrollmentSessionAlignmentService.parseGapBatchSpec(body);

  const [sessions, statusMap] = await Promise.all([
    schoolDataService.getClassSessions(classData.id, reqUser),
    sessionStatusPolicyService.getStatusMap(classData?.orgId || reqUser?.activeOrgId || '', { includeInactive: true })
  ]);

  let mergedSessions = Array.isArray(sessions) ? sessions : [];
  if (pendingStagedSessions.length) {
    mergedSessions = [...mergedSessions, ...pendingStagedSessions];
  } else if (pendingBatch) {
    const preview = await rollingEnrollmentSessionAlignmentService.previewGapBatchSessions({
      classData,
      batchSpec: pendingBatch,
      reqUser
    });
    mergedSessions = [...mergedSessions, ...(preview.proposedSessions || [])];
  }

  const alignment = rollingEnrollmentSessionAlignmentService.evaluateAlignment({
    sessions: mergedSessions,
    startDate,
    endDate,
    targetSessionCount,
    targetHours,
    statusMap
  });

  return {
    ...alignment,
    startDate,
    endDate,
    targetSessionCount,
    targetHours
  };
}

function buildAlignmentBodyFromRequest(normalized, { includeSessionsToCreate = false } = {}) {
  const body = {
    startDate: normalized.startDate,
    endDate: normalized.endDate,
    targetSessionCount: normalized.targetSessionCount,
    targetHours: normalized.targetHours,
    plannedNotApplicableSessionIds: normalized.plannedNotApplicableSessionIds
  };
  if (includeSessionsToCreate && normalized.sessionsToCreate.length) {
    body.pendingStagedSessions = normalized.sessionsToCreate;
  } else if (normalized.pendingGapBatch) {
    body.pendingGapBatch = normalized.pendingGapBatch;
  }
  return body;
}

function buildEnrollmentPayloadForStudent(classData, normalized, student, studentEntry = {}, resolution = {}) {
  return {
    orgId: classData.orgId,
    classId: classData.id,
    classRow: classData,
    studentId: studentEntry.studentId || student.id,
    startDate: normalized.startDate,
    endDate: normalized.endDate,
    status: normalized.status,
    funderType: normalized.funder.funderType,
    funderId: normalized.funder.funderId,
    claimNumber: normalized.claimNumber,
    claimNumberId: normalized.claimNumberId,
    reasonStart: normalized.reasonStart,
    reasonEnd: normalized.reasonEnd,
    targetSessionCount: normalized.targetSessionCount,
    targetHours: normalized.targetHours,
    sessionCountPolicy: normalized.sessionCountPolicy,
    plannedNotApplicableSessionIds: normalized.plannedNotApplicableSessionIds,
    personId: toPublicId(student?.personId || ''),
    programRegistrationId: toPublicId(
      resolution.programRegistrationId || studentEntry.programRegistrationId || ''
    ),
    programId: toPublicId(resolution.programId || studentEntry.programId || ''),
    termId: toPublicId(resolution.termId || studentEntry.termId || ''),
    enrollmentSource: normalized.enrollmentSource,
    sessionCapacityType: classSessionCapacityService.resolveEffectiveSessionCapacityType(
      classData,
      classEnrollmentPeriodModel.sanitizeSessionCapacityType(
        studentEntry.sessionCapacityType || normalized.sessionCapacityType,
        { defaultValue: 'group' }
      )
    ),
    feeCategory: String(student?.feeCategory || '').trim(),
    notes: String(studentEntry.notes || normalized.notes || '').trim(),
    allowOverlap: normalized.allowOverlap
  };
}

async function augmentEnrollmentPayloadForSessionCapacity({
  classData,
  normalized,
  studentEntry = {},
  enrollmentPayload = {},
  reqUser
} = {}) {
  const effectiveSessionCapacityType = classSessionCapacityService.resolveEffectiveSessionCapacityType(
    classData,
    enrollmentPayload.sessionCapacityType
  );
  enrollmentPayload.sessionCapacityType = effectiveSessionCapacityType;
  if (effectiveSessionCapacityType !== 'one_on_one') return enrollmentPayload;

  let activeSessionIds = rollingEnrollmentSessionAlignmentService.sanitizePlannedNaSessionIds(
    studentEntry?.unmarkSessionIds || normalized?.unmarkSessionIds || []
  );
  const targetHours = classEnrollmentSessionApplicabilityService.normalizeTargetHours(
    normalized?.targetHours || enrollmentPayload?.targetHours
  );
  const targetSessionCount = classEnrollmentSessionApplicabilityService.normalizeTargetSessionCount(
    normalized?.targetSessionCount || enrollmentPayload?.targetSessionCount
  );

  let sessions = Array.isArray(classData?.sessions) ? classData.sessions : [];
  if (!sessions.length) {
    sessions = await schoolDataService.getClassSessions(classData?.id, reqUser);
  }

  if (!activeSessionIds.length && (targetHours > 0 || targetSessionCount > 0)) {
    const activeOrgId = toPublicId(classData?.orgId || reqUser?.activeOrgId || '');
    const statusMap = await sessionStatusPolicyService.getStatusMap(activeOrgId, { includeInactive: true });
    const occupiedSessionIds = rollingEnrollmentSessionAlignmentService.resolveOccupiedSessionIdsFromSessions(
      sessions,
      { excludePersonId: enrollmentPayload?.personId || studentEntry?.personId || '' }
    );
    const allocation = rollingEnrollmentSessionAlignmentService.computeOneOnOneUnmarkSessionIdsForCap({
      sessions,
      startDate: normalized.startDate,
      endDate: normalized.endDate,
      targetHours,
      targetSessionCount,
      statusMap,
      occupiedSessionIds
    });
    activeSessionIds = rollingEnrollmentSessionAlignmentService.sanitizePlannedNaSessionIds(allocation.sessionIds);
    if (activeSessionIds.length) {
      if (studentEntry && typeof studentEntry === 'object') {
        studentEntry.unmarkSessionIds = activeSessionIds;
      }
      normalized.unmarkSessionIds = activeSessionIds;
    }
  }

  if (!activeSessionIds.length) return enrollmentPayload;
  const plannedNotApplicableSessionIds = rollingEnrollmentSessionAlignmentService.computeOneOnOneExcludedSessionIds({
    sessions,
    startDate: normalized.startDate,
    endDate: normalized.endDate,
    activeSessionIds
  });
  enrollmentPayload.plannedNotApplicableSessionIds = plannedNotApplicableSessionIds;
  normalized.plannedNotApplicableSessionIds = plannedNotApplicableSessionIds;
  return enrollmentPayload;
}

async function evaluateCommitSessionConflicts({
  classData,
  normalized,
  reqUser,
  enrollingStudentId = ''
} = {}) {
  const sessionsToCreate = Array.isArray(normalized?.sessionsToCreate) ? normalized.sessionsToCreate : [];
  if (sessionsToCreate.length) {
    const teacherId = toPublicId(
      sessionsToCreate[0]?.delivery?.deliveredBy
      || normalized?.pendingGapBatch?.teacherId
      || ''
    );
    const conflictResult = await sessionConflictDetectionService.evaluateEnrollmentGapBatchConflicts({
      classData,
      proposedSessions: sessionsToCreate,
      teacherId,
      enrollingStudentId: enrollingStudentId || normalized?.students?.[0]?.studentId || '',
      reqUser
    });
    if (conflictResult.hasConflicts) {
      const enrollingId = enrollingStudentId || normalized?.students?.[0]?.studentId || '';
      throw sessionConflictDetectionService.buildEnrollmentPreflightConflictError(conflictResult, {
        enrollingStudentId: enrollingId
      });
    }
    return;
  }

  const batchSpec = normalized?.pendingGapBatch;
  if (!batchSpec) return;

  const preview = await rollingEnrollmentSessionAlignmentService.previewGapBatchSessions({
    classData,
    batchSpec,
    reqUser
  });
  const proposedSessions = preview.proposedSessions || [];
  if (!proposedSessions.length) return;

  const resolvedTeacher = rollingEnrollmentSessionAlignmentService.resolveDefaultTeacherFromClass(classData, batchSpec);
  const conflictResult = await sessionConflictDetectionService.evaluateEnrollmentGapBatchConflicts({
    classData,
    proposedSessions,
    teacherId: resolvedTeacher.teacherId,
    enrollingStudentId: enrollingStudentId || normalized?.students?.[0]?.studentId || '',
    reqUser
  });
  if (conflictResult.hasConflicts) {
    const enrollingId = enrollingStudentId || normalized?.students?.[0]?.studentId || '';
    throw sessionConflictDetectionService.buildEnrollmentPreflightConflictError(conflictResult, {
      enrollingStudentId: enrollingId
    });
  }
}

function applyCreatedSessionsToOneOnOneUnmarks(normalized, createdSessions = [], classData = {}) {
  const capacityType = classSessionCapacityService.resolveEffectiveSessionCapacityType(
    classData,
    normalized?.sessionCapacityType
  );
  if (capacityType !== 'one_on_one') return;
  const createdIds = (Array.isArray(createdSessions) ? createdSessions : [])
    .map((row) => toPublicId(row?.sessionId || row?.id))
    .filter(Boolean);
  if (!createdIds.length) return;
  const merged = rollingEnrollmentSessionAlignmentService.sanitizePlannedNaSessionIds([
    ...(normalized?.unmarkSessionIds || []),
    ...createdIds
  ]);
  normalized.unmarkSessionIds = merged;
  (Array.isArray(normalized.students) ? normalized.students : []).forEach((entry) => {
    if (!entry || typeof entry !== 'object') return;
    entry.unmarkSessionIds = merged;
  });
}

async function syncOneOnOnePlannedNaFromActiveSessions({
  normalized,
  classData,
  reqUser
} = {}) {
  const capacityType = classSessionCapacityService.resolveEffectiveSessionCapacityType(
    classData,
    normalized?.sessionCapacityType
  );
  if (capacityType !== 'one_on_one') return;
  const activeSessionIds = rollingEnrollmentSessionAlignmentService.sanitizePlannedNaSessionIds(
    normalized?.unmarkSessionIds || []
  );
  if (!activeSessionIds.length) return;
  let sessions = Array.isArray(classData?.sessions) ? classData.sessions : [];
  if (!sessions.length) {
    sessions = await schoolDataService.getClassSessions(classData?.id, reqUser);
  }
  const plannedNotApplicableSessionIds = rollingEnrollmentSessionAlignmentService.computeOneOnOneExcludedSessionIds({
    sessions,
    startDate: normalized.startDate,
    endDate: normalized.endDate,
    activeSessionIds
  });
  normalized.plannedNotApplicableSessionIds = plannedNotApplicableSessionIds;
  (Array.isArray(normalized.students) ? normalized.students : []).forEach((entry) => {
    if (!entry || typeof entry !== 'object') return;
    entry.unmarkSessionIds = activeSessionIds;
  });
}

async function persistOneOnOneOwnerEnrollmentSessionMarks({
  classData,
  period,
  normalized,
  reqUser
} = {}) {
  const capacityType = classSessionCapacityService.resolveEffectiveSessionCapacityType(
    classData,
    period?.sessionCapacityType || normalized?.sessionCapacityType
  );
  if (capacityType !== 'one_on_one' || !period?.id) return { markCount: 0 };
  const activeIds = rollingEnrollmentSessionAlignmentService.sanitizePlannedNaSessionIds(
    normalized?.unmarkSessionIds || period?.unmarkSessionIds || []
  );
  if (!activeIds.length) return { markCount: 0 };

  await assertOneOnOneActiveSessionsAvailable({
    classData,
    sessionIds: activeIds,
    excludeStudentId: period?.studentId || normalized?.students?.[0]?.studentId || '',
    reqUser
  });

  let sessions = Array.isArray(classData?.sessions) ? classData.sessions : [];
  if (!sessions.length) {
    sessions = await schoolDataService.getClassSessions(classData?.id || period?.classId, reqUser);
  }
  const plannedIds = rollingEnrollmentSessionAlignmentService.computeOneOnOneExcludedSessionIds({
    sessions,
    startDate: period.startDate || normalized.startDate,
    endDate: period.endDate || normalized.endDate,
    activeSessionIds: activeIds
  });
  const changes = [
    ...plannedIds.map((sessionId) => ({
      sessionId,
      action: 'mark_na',
      note: 'Not part of this one-on-one enrollment.',
      locked: true
    })),
    ...activeIds.map((sessionId) => ({ sessionId, action: 'unmark' }))
  ];
  await enrollmentSessionMarksService.applySessionMarks(period.id, changes, reqUser);
  return { markCount: changes.length, activeIds, plannedIds };
}

async function commitSessionsBeforeEnrollment({
  classData,
  normalized,
  reqUser,
  enrollingStudentId = ''
} = {}) {
  await evaluateCommitSessionConflicts({
    classData,
    normalized,
    reqUser,
    enrollingStudentId
  });

  const sessionsToCreate = Array.isArray(normalized?.sessionsToCreate) ? normalized.sessionsToCreate : [];
  if (sessionsToCreate.length) {
    const appendResult = await rollingEnrollmentSessionAlignmentService.commitStagedSessions({
      classData,
      sessionsToAdd: sessionsToCreate,
      extendCycleEndDate: normalized.extendCycleEndDate === true,
      skipClassCycleUpdate: normalized.skipClassCycleUpdate === true,
      reqUser
    });

    return {
      committed: appendResult.createdCount > 0,
      createdCount: Number(appendResult.createdCount || 0),
      cycleExtended: Boolean(appendResult.cycleEndDateExtended),
      classData: appendResult.classData || classData,
      appendResult,
      createdSessions: Array.isArray(appendResult.createdSessions) ? appendResult.createdSessions : []
    };
  }

  const batchSpec = normalized?.pendingGapBatch;
  if (!batchSpec) {
    return {
      committed: false,
      createdCount: 0,
      cycleExtended: false,
      classData
    };
  }

  const preview = await rollingEnrollmentSessionAlignmentService.previewGapBatchSessions({
    classData,
    batchSpec,
    reqUser
  });
  const proposedSessions = preview.proposedSessions || [];
  if (!proposedSessions.length) {
    return {
      committed: false,
      createdCount: 0,
      cycleExtended: false,
      classData
    };
  }

  const appendResult = await rollingEnrollmentSessionAlignmentService.commitGapBatchSessions({
    classData,
    batchSpec,
    extendCycleEndDate: batchSpec.extendCycleEndDate === true || normalized.extendCycleEndDate === true,
    skipClassCycleUpdate: normalized.skipClassCycleUpdate === true,
    reqUser
  });

  return {
    committed: true,
    createdCount: Number(appendResult.createdCount || 0),
    cycleExtended: Boolean(appendResult.cycleEndDateExtended),
    classData: appendResult.classData || classData,
    appendResult
  };
}

async function materializeEnrollmentPlannedNa({ classData, period, student, reqUser } = {}) {
  const sessionIds = rollingEnrollmentSessionAlignmentService.sanitizePlannedNaSessionIds(
    period?.plannedNotApplicableSessionIds
  );
  const personId = toPublicId(period?.personId || student?.personId || '');
  if (!sessionIds.length || !personId) return { updatedCount: 0, sessionIds: [] };
  return rollingEnrollmentSessionAlignmentService.materializePlannedNaAttendance({
    classId: classData?.id || period?.classId,
    personId,
    sessionIds,
    reqUser
  });
}

async function reconcileSiblingOneOnOneSessionMarks({
  classData,
  period,
  normalized,
  studentEntry = {},
  reqUser
} = {}) {
  if (!classData?.id || !period?.id) return { updatedPeriodIds: [], markCount: 0 };
  const effectiveType = classSessionCapacityService.resolveEffectiveSessionCapacityType(
    classData,
    classEnrollmentPeriodModel.sanitizeSessionCapacityType(
      period?.sessionCapacityType || normalized?.sessionCapacityType,
      { defaultValue: 'group' }
    )
  );
  if (effectiveType !== 'one_on_one') return { updatedPeriodIds: [], markCount: 0 };

  let activeIds = rollingEnrollmentSessionAlignmentService.sanitizePlannedNaSessionIds(
    studentEntry?.unmarkSessionIds || normalized?.unmarkSessionIds || []
  );
  if (!activeIds.length) {
    let sessions = Array.isArray(classData?.sessions) ? classData.sessions : [];
    if (!sessions.length) {
      sessions = await schoolDataService.getClassSessions(classData.id, reqUser);
    }
    const excluded = new Set(
      rollingEnrollmentSessionAlignmentService.sanitizePlannedNaSessionIds(
        period?.plannedNotApplicableSessionIds
      )
    );
    activeIds = rollingEnrollmentSessionAlignmentService
      .filterSessionsInEnrollmentWindow(sessions, period.startDate, period.endDate)
      .map((session) => toPublicId(session?.sessionId || session?.id))
      .filter((sessionId) => sessionId && !excluded.has(sessionId));
  }
  if (!activeIds.length) return { updatedPeriodIds: [], markCount: 0 };

  return rollingEnrollmentSessionAlignmentService.reconcileOneOnOneSiblingSessionMarks({
    classId: classData.id,
    ownerPeriodId: period.id,
    activeSessionIds: activeIds,
    reqUser
  });
}

async function materializeEnrollmentSessionUnmarks({
  classData,
  period,
  student,
  studentEntry = {},
  normalized = {},
  reqUser
} = {}) {
  const sessionCapacityType = classSessionCapacityService.resolveEffectiveSessionCapacityType(
    classData,
    classEnrollmentPeriodModel.sanitizeSessionCapacityType(
      studentEntry?.sessionCapacityType || normalized?.sessionCapacityType || period?.sessionCapacityType,
      { defaultValue: 'group' }
    )
  );
  const personId = toPublicId(period?.personId || student?.personId || '');
  if (!personId) return { updatedCount: 0, sessionIds: [] };

  let sessionIds = [];
  if (sessionCapacityType === 'group') {
    let sessions = Array.isArray(classData?.sessions) ? classData.sessions : [];
    if (!sessions.length) {
      sessions = await schoolDataService.getClassSessions(classData?.id || period?.classId, reqUser);
    }
    sessionIds = (Array.isArray(sessions) ? sessions : [])
      .map((session) => toPublicId(session?.sessionId || session?.id || ''))
      .filter(Boolean);
  } else {
    sessionIds = rollingEnrollmentSessionAlignmentService.sanitizePlannedNaSessionIds(
      studentEntry?.unmarkSessionIds || normalized?.unmarkSessionIds || []
    );
    if (!sessionIds.length) {
      return { updatedCount: 0, sessionIds: [], skippedMaterialize: true };
    }
  }

  if (sessionCapacityType === 'one_on_one' && sessionIds.length) {
    await assertOneOnOneActiveSessionsAvailable({
      classData,
      sessionIds,
      excludeStudentId: student?.id || studentEntry?.studentId || period?.studentId || '',
      reqUser
    });
  }

  if (!sessionIds.length) return { updatedCount: 0, sessionIds: [] };
  return enrollmentSessionMarksService.clearRosterNaForSessions({
    classId: classData?.id || period?.classId,
    personId,
    sessionIds,
    requestingUser: reqUser
  });
}

async function refreshTargetSessionEnrollmentProgress({ classData, period, reqUser } = {}) {
  if (!classData || !period) return [];
  const hasSessionCap = classEnrollmentSessionApplicabilityService.normalizeTargetSessionCount(period.targetSessionCount) > 0;
  const hasHourCap = classEnrollmentSessionApplicabilityService.normalizeTargetHours(period.targetHours) > 0;
  if (!hasSessionCap && !hasHourCap) return [];
  if (String(period.status || '').trim().toLowerCase() !== 'active') return [];
  const sessions = await schoolDataService.getClassSessions(classData.id, reqUser);
  return classEnrollmentSessionApplicabilityService.recomputeSessionCappedEnrollmentCompletionsForClass({
    classData,
    sessions,
    reqUser,
    activeOrgId: classData?.orgId || reqUser?.activeOrgId || ''
  });
}

async function assertEnrollmentAlignmentForCreate(classData, normalized, reqUser, { includePendingSessions = false } = {}) {
  const payload = await buildAlignmentPayload(
    classData,
    buildAlignmentBodyFromRequest(normalized, { includeSessionsToCreate: includePendingSessions }),
    reqUser
  );
  return rollingEnrollmentSessionAlignmentService.assertEnrollmentSessionAlignmentForCreate({
    classData,
    payload,
    plannedNaSessionIds: normalized.plannedNotApplicableSessionIds
  });
}

async function resolveProgramRegistrationDate(programRegistrationId, reqUser) {
  const id = toPublicId(programRegistrationId);
  if (!id) return '';
  const reg = await schoolDataService.getDataById('studentProgramRegistrations', id, reqUser).catch(() => null);
  return String(reg?.registrationDate || '').trim();
}

/**
 * Read-only validation for rolling enrollment before sessions are committed or periods created.
 */
async function preflightRollingEnrollmentExecute({
  classData,
  reqUser,
  normalized,
  hooks = {}
} = {}) {
  if (!classData?.id) throw new Error('classData is required.');
  if (!normalized?.students?.length) throw new Error('At least one student is required.');

  const blockers = [];
  const warnings = [];
  const resolved = [];
  const includePendingSessions = (Array.isArray(normalized.sessionsToCreate) && normalized.sessionsToCreate.length > 0)
    || Boolean(normalized.pendingGapBatch);

  try {
    await evaluateCommitSessionConflicts({
      classData,
      normalized,
      reqUser,
      enrollingStudentId: normalized.students[0]?.studentId || ''
    });
  } catch (error) {
    blockers.push({
      code: 'session_conflict',
      message: String(error?.message || error || 'Session scheduling conflicts blocked enrollment.'),
      conflicts: Array.isArray(error?.conflicts) ? error.conflicts : [],
      conflictStudentIds: Array.isArray(error?.conflictStudentIds) ? error.conflictStudentIds : [],
      rosterConflictStudentIds: Array.isArray(error?.rosterConflictStudentIds) ? error.rosterConflictStudentIds : [],
      enrollingConflictStudentIds: Array.isArray(error?.enrollingConflictStudentIds) ? error.enrollingConflictStudentIds : []
    });
  }

  if (classSessionCapacityService.isRollingCapacityOneClass(classData)) {
    const sessionsToCreate = Array.isArray(normalized?.sessionsToCreate) ? normalized.sessionsToCreate : [];
    const createSessionIds = new Set(
      sessionsToCreate
        .map((row) => toPublicId(row?.sessionId || row?.id))
        .filter(Boolean)
    );
    const createScheduleKeys = new Set(
      sessionsToCreate
        .map((row) => sessionScheduleSlotKey(row))
        .filter((key) => key && key !== '||')
    );
    let persistedSessionIds = null;
    let sessionById = null;
    for (const studentEntry of normalized.students) {
      const activeIds = rollingEnrollmentSessionAlignmentService.sanitizePlannedNaSessionIds(
        studentEntry?.unmarkSessionIds || normalized?.unmarkSessionIds || []
      );
      if (!activeIds.length) continue;
      if (!persistedSessionIds) {
        let sessionRows = Array.isArray(classData?.sessions) ? classData.sessions : [];
        if (!sessionRows.length) {
          sessionRows = await schoolDataService.getClassSessions(classData.id, reqUser);
        }
        persistedSessionIds = new Set(
          (Array.isArray(sessionRows) ? sessionRows : [])
            .map((row) => toPublicId(row?.sessionId || row?.id))
            .filter(Boolean)
        );
        sessionById = new Map(
          (Array.isArray(sessionRows) ? sessionRows : [])
            .map((row) => [toPublicId(row?.sessionId || row?.id), row])
            .filter(([sessionId]) => Boolean(sessionId))
        );
      }
      let activeIdsToCheck = activeIds.filter((sessionId) => persistedSessionIds.has(sessionId));
      if (createSessionIds.size || createScheduleKeys.size) {
        activeIdsToCheck = activeIdsToCheck.filter((sessionId) => {
          if (createSessionIds.has(sessionId)) return false;
          const session = sessionById.get(sessionId);
          if (session && createScheduleKeys.has(sessionScheduleSlotKey(session))) return false;
          return true;
        });
      }
      if (!activeIdsToCheck.length) continue;
      try {
        // eslint-disable-next-line no-await-in-loop
        await assertOneOnOneActiveSessionsAvailable({
          classData,
          sessionIds: activeIdsToCheck,
          excludeStudentId: studentEntry?.studentId || '',
          reqUser
        });
      } catch (error) {
        blockers.push({
          code: String(error?.code || 'session_occupied').trim(),
          studentId: studentEntry?.studentId || '',
          message: String(error?.message || error || 'Session is already assigned to another student.')
        });
      }
    }
  }

  for (const studentEntry of normalized.students) {
    const studentId = studentEntry.studentId;
    try {
      const student = await schoolDataService.getDataById('students', studentId, reqUser);
      if (!student) throw new Error('Student not found.');
      if (!idsEqual(student?.orgId, classData?.orgId)) {
        throw new Error('Student organization does not match the class organization.');
      }

      let resolution = {
        programId: studentEntry.programId,
        termId: studentEntry.termId,
        programRegistrationId: studentEntry.programRegistrationId
      };
      if (hooks.applyResolution) {
        resolution = await hooks.applyResolution(student, studentEntry, resolution) || resolution;
      }

      const programRegistrationId = toPublicId(
        resolution.programRegistrationId || studentEntry.programRegistrationId || ''
      );
      const registrationDate = await resolveProgramRegistrationDate(programRegistrationId, reqUser);
      resolved.push({
        studentId,
        programId: toPublicId(resolution.programId || studentEntry.programId || ''),
        termId: toPublicId(resolution.termId || studentEntry.termId || ''),
        programRegistrationId,
        registrationDate
      });

      const programId = toPublicId(resolution.programId || studentEntry.programId || '');
      const termId = toPublicId(resolution.termId || studentEntry.termId || '');
      const isPlanningEnrollment = normalized.planningMode === true
        || classEnrollmentPlanningService.isPlanningStatus(normalized.status);

      if (!isPlanningEnrollment && hooks.assertPrerequisites) {
        await hooks.assertPrerequisites(student, programId, termId, normalized.startDate);
      }

      if (!isPlanningEnrollment) {
        await assertEnrollmentAlignmentForCreate(classData, normalized, reqUser, { includePendingSessions });
      }

      if (!normalized.applyPlanningPeriodId) {
        const claimFields = await studentClaimNumberService.resolveEnrollmentClaimFieldsForStudent(
          studentId,
          {
            claimNumberId: studentEntry.claimNumberId || normalized.claimNumberId,
            claimNumber: studentEntry.claimNumber || normalized.claimNumber
          },
          reqUser
        );
        const enrollmentPayload = await augmentEnrollmentPayloadForSessionCapacity({
          classData,
          normalized,
          studentEntry,
          enrollmentPayload: {
            ...buildEnrollmentPayloadForStudent(
              classData,
              normalized,
              student,
              studentEntry,
              resolution
            ),
            ...claimFields
          },
          reqUser
        });
        const createOptions = classEnrollmentPlanningService.shouldSkipEnrollmentGuards({
          status: enrollmentPayload?.status || normalized?.status,
          mode: 'create'
        })
          ? { skipEnrollmentGuards: true, skipCyclePolicyCheck: true }
          : {};
        await classEnrollmentPeriodService.assertCanCreateEnrollmentPeriod(
          enrollmentPayload,
          reqUser,
          createOptions
        );
      }

      const overlapPreview = await classEnrollmentPeriodService.checkOverlap({
        classId: classData.id,
        studentId,
        startDate: normalized.startDate,
        endDate: normalized.endDate,
        programId
      });
      if (overlapPreview?.hasOverlap) {
        const row = overlapPreview.overlaps?.[0] || {};
        const periodId = toPublicId(row?.id || row?.enrollmentId || '');
        const start = String(row?.startDate || '').trim();
        const end = String(row?.endDate || '').trim();
        warnings.push({
          code: 'existing_enrollment',
          studentId,
          message: 'This enrollment overlaps an existing period for this class and program.'
            + (periodId ? ` (period ${periodId}` + (start ? `, ${start}${end ? ` → ${end}` : ''}` : '') + ')' : '.'),
          details: { periodId, startDate: start, endDate: end, status: String(row?.status || '').trim() }
        });
      }
    } catch (error) {
      blockers.push({
        code: 'student_preflight',
        studentId,
        message: String(error?.message || error || 'Enrollment preflight failed for this student.')
      });
    }
  }

  return {
    ok: blockers.length === 0,
    blockers,
    warnings,
    resolved
  };
}

async function enrollStudentNoCharge({
  classData,
  normalized,
  student,
  studentEntry,
  enrollmentPayload,
  reqUser,
  hooks = {}
} = {}) {
  const skipGuards = classEnrollmentPlanningService.shouldSkipEnrollmentGuards({
    status: enrollmentPayload?.status || normalized?.status,
    mode: 'create'
  });
  const createOptions = skipGuards ? { skipEnrollmentGuards: true, skipCyclePolicyCheck: true } : {};
  const result = await schoolDataService.createClassEnrollmentPeriod(enrollmentPayload, reqUser, createOptions);
  const createdPeriod = result?.period || null;
  let academicLedger = null;
  let classAfter = classData;

  if (createdPeriod && String(createdPeriod.status || '').trim().toLowerCase() === 'active') {
    if (hooks.postAcademicLedger) {
      academicLedger = await hooks.postAcademicLedger({
        period: createdPeriod,
        classData: classAfter,
        student,
        effectiveDate: enrollmentPayload.startDate,
        note: enrollmentPayload.notes
      });
    }
    await persistOneOnOneOwnerEnrollmentSessionMarks({
      classData: classAfter,
      period: createdPeriod,
      normalized,
      reqUser
    });
    await materializeEnrollmentPlannedNa({
      classData: classAfter,
      period: createdPeriod,
      student,
      reqUser
    });
    await materializeEnrollmentSessionUnmarks({
      classData: classAfter,
      period: createdPeriod,
      student,
      studentEntry,
      normalized,
      reqUser
    });
    await reconcileSiblingOneOnOneSessionMarks({
      classData: classAfter,
      period: createdPeriod,
      studentEntry,
      normalized,
      reqUser
    });
    await refreshTargetSessionEnrollmentProgress({
      classData: classAfter,
      period: createdPeriod,
      reqUser
    });
  }

  return {
    period: createdPeriod,
    academicLedger,
    mode: 'no_charge'
  };
}

async function applyExistingPlanningEnrollment({
  classData,
  normalized,
  student,
  studentEntry,
  enrollmentPayload,
  reqUser,
  hooks = {}
} = {}) {
  const periodId = toPublicId(normalized?.applyPlanningPeriodId || '');
  if (!periodId) throw new Error('applyPlanningPeriodId is required.');
  if (typeof hooks.activatePlanningPeriod !== 'function') {
    throw new Error('Planning activation is not configured for this enrollment workflow.');
  }

  const period = await schoolDataService.getDataById('classEnrollmentPeriods', periodId, reqUser);
  if (!period) throw new Error('Planning enrollment period not found.');
  if (!classEnrollmentPlanningService.isPlanningStatus(period?.status)) {
    throw new Error('Only planning enrollment periods can be applied from this workflow.');
  }
  if (!idsEqual(period?.studentId, student?.id || studentEntry?.studentId)) {
    throw new Error('Planning enrollment student does not match the selected student.');
  }
  if (!idsEqual(period?.classId, classData?.id)) {
    throw new Error('Planning enrollment does not belong to this class.');
  }

  const updatedPlanning = await schoolDataService.updateClassEnrollmentPeriod(periodId, {
    startDate: enrollmentPayload.startDate,
    endDate: enrollmentPayload.endDate,
    funderType: enrollmentPayload.funderType,
    funderId: enrollmentPayload.funderId,
    claimNumber: enrollmentPayload.claimNumber,
    claimNumberId: enrollmentPayload.claimNumberId,
    reasonStart: enrollmentPayload.reasonStart,
    targetSessionCount: enrollmentPayload.targetSessionCount,
    targetHours: enrollmentPayload.targetHours,
    sessionCountPolicy: enrollmentPayload.sessionCountPolicy,
    sessionCapacityType: enrollmentPayload.sessionCapacityType,
    plannedNotApplicableSessionIds: rollingEnrollmentSessionAlignmentService.sanitizePlannedNaSessionIds(
      normalized.plannedNotApplicableSessionIds
    ),
    notes: enrollmentPayload.notes
  }, reqUser, { skipEnrollmentGuards: true, skipCyclePolicyCheck: true });

  const periodRow = updatedPlanning || period;
  let classAfter = classData;

  await persistOneOnOneOwnerEnrollmentSessionMarks({
    classData: classAfter,
    period: periodRow,
    normalized,
    reqUser
  });
  await materializeEnrollmentPlannedNa({
    classData: classAfter,
    period: periodRow,
    student,
    reqUser
  });
  await materializeEnrollmentSessionUnmarks({
    classData: classAfter,
    period: periodRow,
    student,
    studentEntry,
    normalized,
    reqUser
  });
  await reconcileSiblingOneOnOneSessionMarks({
    classData: classAfter,
    period: periodRow,
    studentEntry,
    normalized,
    reqUser
  });
  await refreshTargetSessionEnrollmentProgress({
    classData: classAfter,
    period: periodRow,
    reqUser
  });

  await schoolDataService.assertClassEnrollmentPeriodGuardsForActivate({
    classRow: classAfter,
    studentId: periodRow.studentId,
    startDate: periodRow.startDate,
    endDate: periodRow.endDate,
    excludePeriodId: periodId,
    programRegistrationId: periodRow?.programRegistrationId,
    previousStatus: periodRow?.status,
    targetStatus: 'active',
    allowOverlap: periodRow?.allowOverlap === true
  });

  const activation = await hooks.activatePlanningPeriod({
    period: periodRow,
    classData: classAfter,
    student,
    enrollmentPayload,
    normalized
  });

  return {
    period: activation?.period || periodRow,
    academicLedger: activation?.academicLedger || null,
    mode: activation?.mode || 'no_charge'
  };
}

async function enrollStudentChargeable({
  classData,
  normalized,
  student,
  enrollmentPayload,
  reqUser,
  hooks = {}
} = {}) {
  if (!hooks.buildChargeableDraft) {
    throw new Error('Chargeable enrollment requires finance draft builder hook.');
  }
  const feeCategory = String(student?.feeCategory || '').trim();
  if (!feeCategory) throw new Error('Student fee category is required for chargeable enrollment.');

  const draftBundle = await hooks.buildChargeableDraft({
    classData,
    student,
    enrollmentPayload,
    finance: normalized.finance
  });

  const result = await schoolDataService.createClassEnrollmentPeriod({
    ...enrollmentPayload,
    feeCategory,
    pricing: draftBundle.pricing,
    notes: enrollmentPayload.notes || `Rolling enrollment with finance posting for class ${classData.id}.`
  }, reqUser);

  const draftPeriod = result?.period || null;
  const draftPeriodId = toPublicId(draftPeriod?.id || '');
  if (!draftPeriodId) throw new Error('Draft enrollment period was not created.');

  const draftFinance = await hooks.ensureDraftTransactions({
    period: draftPeriod,
    draftItems: draftBundle.items,
    classData
  });

  const requestedStatus = String(enrollmentPayload.status || '').trim().toLowerCase();
  const persistStatus = ['waiting_list', 'to_be_confirmed'].includes(requestedStatus)
    ? requestedStatus
    : 'draft';

  const updatedDraft = await schoolDataService.updateClassEnrollmentPeriod(draftPeriodId, {
    status: persistStatus,
    notes: enrollmentPayload.notes || `Draft rolling enrollment for class ${classData.id}.`,
    transactionSummary: {
      ...draftFinance.summary,
      mode: 'chargeable',
      currency: draftBundle.currency,
      totalAmount: draftBundle.totalAmount,
      transactionCount: draftBundle.previewRows.length,
      draftTransactionItems: draftFinance.items,
      draftPreviewRows: draftBundle.previewRows,
      draftTransactionIds: draftFinance.transactionIds,
      draftSavedAt: new Date().toISOString(),
      note: 'Draft generated before posting.',
      pendingGapBatch: null,
      pendingStagedSessions: null,
      extendCycleEndDate: false
    }
  }, reqUser);

  return {
    period: updatedDraft || draftPeriod,
    mode: 'chargeable',
    draft: {
      draftPreviewRows: draftBundle.previewRows,
      draftTransactionItems: draftFinance.items,
      totalAmount: draftBundle.totalAmount
    }
  };
}

/**
 * Execute rolling enrollment for one or more students.
 * Sessions in sessionsToCreate are committed before any enrollment period is created.
 */
async function execute({
  classData,
  reqUser,
  rawRequest = {},
  hooks = {}
} = {}) {
  if (!classData?.id) throw new Error('classData is required.');
  const normalized = normalizeEnrollmentEngineRequest(
    { ...rawRequest, classId: rawRequest.classId || classData.id },
    classData
  );
  const billingMode = normalizeClassBillingMode(classData?.billingMode);

  const preflight = await preflightRollingEnrollmentExecute({
    classData,
    reqUser,
    normalized,
    hooks
  });
  if (!preflight.ok) {
    const message = preflight.blockers.map((row) => String(row?.message || '').trim()).filter(Boolean).join(' | ')
      || 'Enrollment preflight failed.';
    const err = new Error(message);
    err.preflight = preflight;
    throw err;
  }

  const firstStudentId = normalized.students[0]?.studentId || '';
  let sessionCommit = await commitSessionsBeforeEnrollment({
    classData,
    normalized,
    reqUser,
    enrollingStudentId: firstStudentId
  });
  let classDataCurrent = sessionCommit.classData || classData;
  applyCreatedSessionsToOneOnOneUnmarks(
    normalized,
    sessionCommit.createdSessions || sessionCommit.appendResult?.createdSessions,
    classDataCurrent
  );
  await syncOneOnOnePlannedNaFromActiveSessions({
    normalized,
    classData: classDataCurrent,
    reqUser
  });
  const scopedActiveIds = rollingEnrollmentSessionAlignmentService.sanitizePlannedNaSessionIds(
    normalized?.unmarkSessionIds || []
  );
  if (scopedActiveIds.length && classSessionCapacityService.isRollingCapacityOneClass(classDataCurrent)) {
    await assertOneOnOneActiveSessionsAvailable({
      classData: classDataCurrent,
      sessionIds: scopedActiveIds,
      excludeStudentId: firstStudentId,
      reqUser
    });
  }

  const results = [];
  for (const studentEntry of normalized.students) {
    const studentId = studentEntry.studentId;
    try {
      const student = await schoolDataService.getDataById('students', studentId, reqUser);
      if (!student) throw new Error('Student not found.');
      if (!idsEqual(student?.orgId, classDataCurrent?.orgId)) {
        throw new Error('Student organization does not match the class organization.');
      }

      let resolution = {
        programId: studentEntry.programId,
        termId: studentEntry.termId,
        programRegistrationId: studentEntry.programRegistrationId
      };
      if (hooks.applyResolution) {
        resolution = await hooks.applyResolution(student, studentEntry, resolution) || resolution;
      }

      const programId = toPublicId(resolution.programId || studentEntry.programId || '');
      const termId = toPublicId(resolution.termId || studentEntry.termId || '');
      const isPlanningEnrollment = normalized.planningMode === true
        || classEnrollmentPlanningService.isPlanningStatus(normalized.status);

      if (!isPlanningEnrollment && hooks.assertPrerequisites) {
        await hooks.assertPrerequisites(student, programId, termId, normalized.startDate);
      }

      if (!isPlanningEnrollment) {
        await assertEnrollmentAlignmentForCreate(classDataCurrent, normalized, reqUser);
      }

      const claimFields = await studentClaimNumberService.resolveEnrollmentClaimFieldsForStudent(
        studentId,
        {
          claimNumberId: studentEntry.claimNumberId || normalized.claimNumberId,
          claimNumber: studentEntry.claimNumber || normalized.claimNumber
        },
        reqUser
      );

      const enrollmentPayload = await augmentEnrollmentPayloadForSessionCapacity({
        classData: classDataCurrent,
        normalized,
        studentEntry,
        enrollmentPayload: {
          ...buildEnrollmentPayloadForStudent(
            classDataCurrent,
            normalized,
            student,
            studentEntry,
            resolution
          ),
          ...claimFields
        },
        reqUser
      });

      let enrollResult;
      if (normalized.applyPlanningPeriodId) {
        enrollResult = await applyExistingPlanningEnrollment({
          classData: classDataCurrent,
          normalized,
          student,
          studentEntry,
          enrollmentPayload,
          reqUser,
          hooks
        });
      } else if (billingMode === 'no_charge' || isPlanningEnrollment) {
        enrollResult = await enrollStudentNoCharge({
          classData: classDataCurrent,
          normalized,
          student,
          studentEntry,
          enrollmentPayload,
          reqUser,
          hooks
        });
      } else {
        enrollResult = await enrollStudentChargeable({
          classData: classDataCurrent,
          normalized,
          student,
          enrollmentPayload,
          reqUser,
          hooks
        });
      }

      results.push({
        studentId,
        ok: true,
        period: enrollResult.period || null,
        academicLedger: enrollResult.academicLedger || null,
        mode: enrollResult.mode,
        draft: enrollResult.draft || null
      });
    } catch (error) {
      results.push({
        studentId,
        ok: false,
        error: String(error?.message || error || 'Enrollment failed.')
      });
    }
  }

  const succeeded = results.filter((row) => row.ok).length;
  const failed = results.length - succeeded;

  return {
    sessionCommit: {
      createdCount: sessionCommit.createdCount || 0,
      cycleExtended: sessionCommit.cycleExtended === true,
      committed: sessionCommit.committed === true
    },
    results,
    summary: {
      succeeded,
      failed,
      total: results.length
    },
    classData: classDataCurrent
  };
}

module.exports = {
  ENROLLMENT_MODES,
  normalizeEnrollmentEngineRequest,
  buildAlignmentPayload,
  buildAlignmentBodyFromRequest,
  evaluateCommitSessionConflicts,
  commitSessionsBeforeEnrollment,
  assertEnrollmentAlignmentForCreate,
  preflightRollingEnrollmentExecute,
  persistOneOnOneOwnerEnrollmentSessionMarks,
  assertOneOnOneActiveSessionsAvailable,
  execute
};
