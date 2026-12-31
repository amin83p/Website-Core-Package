'use strict';

const schoolDataService = require('./schoolDataService');
const classEnrollmentReadService = require('./classEnrollmentReadService');
const classSessionCapacityService = require('./classSessionCapacityService');
const classEnrollmentSessionApplicabilityService = require('./classEnrollmentSessionApplicabilityService');
const scheduleSessionContextService = require('./scheduleSessionContextService');
const rollingEnrollmentSessionAlignmentService = require('./rollingEnrollmentSessionAlignmentService');
const rollingEnrollmentFunderService = require('./rollingEnrollmentFunderService');
const schoolPersonAccessService = require('./schoolPersonAccessService');
const programRegistrationApplyService = require('./programRegistrationApplyService');
const registrationIntegrityService = require('./registrationIntegrityService');
const classCycleEnrollmentPolicyService = require('./classCycleEnrollmentPolicyService');
const programRegistrationController = require('../../controllers/school/programRegistrationController');
const enrollmentSessionMarksService = require('./enrollmentSessionMarksService');
const sessionStatusPolicyService = require('./sessionStatusPolicyService');
const { requireCoreModule } = require('./schoolCoreContracts');
const { idsEqual, toPublicId } = requireCoreModule('MVC/utils/idAdapter');
const { resolveOrgTodayFromContext } = requireCoreModule('MVC/utils/timezoneUtils');

function normalizeDateOnly(value) {
  const token = String(value || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(token)) return '';
  return token;
}

function buildRollingProgramChoices(classData = {}) {
  const rows = Array.isArray(classData?.allowedProgramTerms) ? classData.allowedProgramTerms : [];
  const out = [];
  rows.forEach((row, index) => {
    const programId = toPublicId(row?.programId);
    if (!programId) return;
    const termId = toPublicId(row?.termId);
    const programName = String(row?.programName || '').trim();
    const programCode = String(row?.programCode || '').trim();
    const termName = String(row?.termName || '').trim();
    const termCode = String(row?.termCode || '').trim();
    let label = programName || programId;
    if (programCode) label += ` (${programCode})`;
    label += termId ? ` — ${termName || termCode || termId}` : ' — Any term';
    out.push({ programId, termId: termId || '', label, order: Number(row?.order) || index + 1 });
  });
  out.sort((a, b) => a.order - b.order);
  return out;
}

function buildDistinctEnrollProgramOptions(classData = {}) {
  const rows = Array.isArray(classData?.allowedProgramTerms) ? classData.allowedProgramTerms : [];
  const byProgram = new Map();
  rows.forEach((row, index) => {
    const programId = toPublicId(row?.programId);
    if (!programId || byProgram.has(programId)) return;
    const programName = String(row?.programName || '').trim();
    const programCode = String(row?.programCode || '').trim();
    let label = programName || programId;
    if (programCode) label += ` (${programCode})`;
    byProgram.set(programId, {
      programId,
      label,
      order: Number(row?.order) || index + 1
    });
  });
  return [...byProgram.values()].sort((a, b) => a.order - b.order);
}

function resolveAllowedProgramIdSet(classData) {
  return new Set(
    buildRollingProgramChoices(classData).map((c) => c.programId).filter(Boolean)
  );
}

function parseSessionsFromBody(body = {}) {
  const mode = String(body?.sessionMode || body?.mode || '').trim().toLowerCase();
  const normalizedMode = mode === 'staged'
    ? 'staged'
    : (mode === 'saved' ? 'saved' : (mode === 'class_only' ? 'class_only' : ''));
  const raw = Array.isArray(body?.sessions) ? body.sessions : [];
  const sessions = raw.map((row) => ({
    classId: toPublicId(row?.classId),
    sessionId: toPublicId(row?.sessionId || row?.id),
    date: normalizeDateOnly(row?.date),
    start: String(row?.start || '').trim(),
    end: String(row?.end || '').trim()
  })).filter((row) => row.classId && row.sessionId && row.date);
  return { sessionMode: normalizedMode, sessions };
}

function assertRollingClass(classData) {
  if (!classEnrollmentReadService.isRollingClassItem(classData)) {
    throw new Error('Enroll Students is only available for rolling enrollment classes.');
  }
}

async function loadClassOrThrow(classId, reqUser, accessContext) {
  const id = toPublicId(classId);
  if (!id) throw new Error('classId is required.');
  const classData = await schoolDataService.getDataById('classes', id, reqUser, accessContext);
  if (!classData) throw new Error('Class not found.');
  assertRollingClass(classData);
  return classData;
}

async function loadActiveFunderOptions(reqUser, orgId) {
  const orgToken = toPublicId(orgId);
  if (!orgToken) return [];
  const rows = await schoolDataService.fetchAllData('funders', {}, reqUser);
  const scoped = (Array.isArray(rows) ? rows : []).filter((row) => {
    if (!idsEqual(row?.orgId, orgToken)) return false;
    return String(row?.status || '').trim().toLowerCase() === 'active';
  });
  const personById = await schoolPersonAccessService.buildPersonByIdMap({
    reqUser,
    personIds: scoped.map((row) => row.personId)
  });
  return scoped
    .map((row) => {
      const id = toPublicId(row?.id);
      if (!id) return null;
      const personId = toPublicId(row?.personId);
      const label = schoolPersonAccessService.formatPersonName(personById.get(personId), id)
        || String(personById.get(personId)?.organizationProfile?.legalName || '').trim()
        || id;
      return { id, label, personId };
    })
    .filter(Boolean)
    .sort((a, b) => String(a.label || '').localeCompare(String(b.label || '')));
}

function summarizeSessionWindow(sessions = []) {
  const dates = sessions.map((row) => row.date).filter(Boolean).sort();
  return {
    startDate: dates[0] || '',
    endDate: dates[dates.length - 1] || '',
    sessionCount: sessions.length
  };
}

function sumSelectedSessionDurationHours(sessions = []) {
  const total = (Array.isArray(sessions) ? sessions : []).reduce(
    (sum, row) => sum + classEnrollmentSessionApplicabilityService.resolveSessionDurationHours({
      durationHours: row?.durationHours,
      start: row?.start,
      end: row?.end,
      startTime: row?.startTime || row?.start,
      endTime: row?.endTime || row?.end
    }),
    0
  );
  return classEnrollmentSessionApplicabilityService.normalizeTargetHours(total);
}

function buildPrepareClassMetadata(classData, sessionMode, sessions, windowExtras = {}) {
  const sessionCapacityType = classSessionCapacityService.resolveEffectiveSessionCapacityType(classData, null);
  const maxCapacity = classSessionCapacityService.resolveClassMaxCapacity(classData);
  const cycleStart = normalizeDateOnly(classData?.enrollment?.cycleStartDate || classData?.cycleStartDate);
  const cycleEnd = normalizeDateOnly(classData?.enrollment?.cycleEndDate || classData?.cycleEndDate);
  return {
    sessionMode,
    classId: toPublicId(classData.id),
    className: String(classData?.name || classData?.className || classData.id || '').trim(),
    sessionCapacityType,
    maxCapacity,
    multiselectStudents: sessionCapacityType !== 'one_on_one' && maxCapacity !== 1,
    cycleStartDate: cycleStart,
    cycleEndDate: cycleEnd,
    sessions: Array.isArray(sessions) ? sessions : [],
    enrollProgramOptions: buildDistinctEnrollProgramOptions(classData),
    ...windowExtras
  };
}

async function prepareEnrollStudents({
  classId,
  sessionMode,
  sessions,
  startDate,
  endDate,
  reqUser,
  accessContext
}) {
  const mode = String(sessionMode || '').trim().toLowerCase();
  if (!mode) throw new Error('sessionMode must be saved, staged, or class_only.');

  if (mode === 'class_only') {
    const resolvedClassId = toPublicId(classId);
    if (!resolvedClassId) throw new Error('classId is required.');
    const classData = await loadClassOrThrow(resolvedClassId, reqUser, accessContext);
    const cycleStart = normalizeDateOnly(classData?.enrollment?.cycleStartDate || classData?.cycleStartDate);
    const cycleEnd = normalizeDateOnly(classData?.enrollment?.cycleEndDate || classData?.cycleEndDate);
    const windowStart = normalizeDateOnly(startDate) || cycleStart || '';
    const windowEnd = normalizeDateOnly(endDate) || cycleEnd || windowStart || '';
    const funderOptions = await loadActiveFunderOptions(reqUser, classData.orgId);
    return {
      ...buildPrepareClassMetadata(classData, 'class_only', [], {
        startDate: windowStart,
        endDate: windowEnd,
        sessionCount: 0,
        minTargetHours: 0
      }),
      funderOptions
    };
  }

  if (!Array.isArray(sessions) || sessions.length < 1) {
    throw new Error('Select at least one session in the same rolling class.');
  }
  const classIds = new Set(sessions.map((row) => row.classId).filter(Boolean));
  if (classIds.size !== 1) throw new Error('Selected sessions must belong to one class.');
  const resolvedClassId = [...classIds][0];
  if (classId && !idsEqual(classId, resolvedClassId)) {
    throw new Error('Selected sessions do not match the requested class.');
  }
  const classData = await loadClassOrThrow(resolvedClassId, reqUser, accessContext);
  const window = summarizeSessionWindow(sessions);
  const minTargetHours = sumSelectedSessionDurationHours(sessions);
  const funderOptions = await loadActiveFunderOptions(reqUser, classData.orgId);
  return {
    ...buildPrepareClassMetadata(classData, sessionMode, sessions, {
      ...window,
      minTargetHours
    }),
    funderOptions
  };
}

async function evaluateOneOnOnePostEnrollStaging({
  classId,
  studentId,
  startDate,
  endDate,
  targetHours,
  targetSessionCount,
  periodId,
  reqUser,
  accessContext
} = {}) {
  const classData = await loadClassOrThrow(classId, reqUser, accessContext);
  if (!classSessionCapacityService.isRollingCapacityOneClass(classData)) {
    return { needsStaging: false, reason: 'none', vacantSessionIds: [], occupiedSessionIds: [] };
  }

  let enrollmentStart = normalizeDateOnly(startDate);
  let enrollmentEnd = normalizeDateOnly(endDate);
  if (periodId) {
    const period = await schoolDataService.getDataById('classEnrollmentPeriods', periodId, reqUser, accessContext);
    if (period) {
      enrollmentStart = normalizeDateOnly(period.startDate) || enrollmentStart;
      enrollmentEnd = normalizeDateOnly(period.endDate) || enrollmentEnd;
    }
  }

  const student = await schoolDataService.getDataById('students', studentId, reqUser, accessContext);
  const excludePersonId = toPublicId(student?.personId || '');

  let sessions = Array.isArray(classData?.sessions) ? classData.sessions : [];
  if (!sessions.length) {
    sessions = await schoolDataService.getClassSessions(classData.id, reqUser);
  }

  const activeOrgId = toPublicId(classData?.orgId || reqUser?.activeOrgId || '');
  const statusMap = await sessionStatusPolicyService.getStatusMap(activeOrgId, { includeInactive: true });

  const listed = rollingEnrollmentSessionAlignmentService.listSessionsInWindow({
    sessions,
    startDate: enrollmentStart,
    endDate: enrollmentEnd,
    statusMap
  });
  const countableInWindow = Array.isArray(listed?.countableSessions) ? listed.countableSessions : [];

  if (!countableInWindow.length) {
    return {
      needsStaging: true,
      reason: 'no_sessions',
      vacantSessionIds: [],
      occupiedSessionIds: [],
      enrollmentStart,
      enrollmentEnd
    };
  }

  const hourTarget = classEnrollmentSessionApplicabilityService.normalizeTargetHours(targetHours);
  const sessionTarget = classEnrollmentSessionApplicabilityService.normalizeTargetSessionCount(targetSessionCount);
  const occupiedSessionIds = rollingEnrollmentSessionAlignmentService.resolveOccupiedSessionIdsFromSessions(
    sessions,
    { excludePersonId }
  );
  const occupiedList = [...occupiedSessionIds];

  const allocation = rollingEnrollmentSessionAlignmentService.computeOneOnOneUnmarkSessionIdsForCap({
    sessions,
    startDate: enrollmentStart,
    endDate: enrollmentEnd,
    targetHours: hourTarget,
    targetSessionCount: sessionTarget,
    statusMap,
    occupiedSessionIds
  });

  const vacantSessionIds = rollingEnrollmentSessionAlignmentService.sanitizePlannedNaSessionIds(
    allocation.sessionIds || []
  );

  const warnings = Array.isArray(allocation.warnings) ? allocation.warnings : [];
  const gapCount = Number(allocation.gapCount || 0);
  const gapHours = Number(allocation.gapHours || 0);

  if (!hourTarget && !sessionTarget) {
    const selectableCount = countableInWindow.filter((row) => {
      const sessionId = toPublicId(row?.sessionId);
      return sessionId && !occupiedSessionIds.has(sessionId);
    }).length;
    if (!selectableCount) {
      return {
        needsStaging: true,
        reason: occupiedList.length ? 'occupied_sessions' : 'no_sessions',
        vacantSessionIds: [],
        occupiedSessionIds: occupiedList,
        enrollmentStart,
        enrollmentEnd
      };
    }
    return {
      needsStaging: false,
      reason: 'none',
      vacantSessionIds: countableInWindow
        .map((row) => toPublicId(row?.sessionId))
        .filter((id) => id && !occupiedSessionIds.has(id)),
      occupiedSessionIds: occupiedList,
      enrollmentStart,
      enrollmentEnd
    };
  }

  if (warnings.includes('no_selectable_sessions') || !vacantSessionIds.length) {
    return {
      needsStaging: true,
      reason: countableInWindow.length ? 'occupied_sessions' : 'no_sessions',
      vacantSessionIds: [],
      occupiedSessionIds: occupiedList,
      enrollmentStart,
      enrollmentEnd
    };
  }

  if (gapCount > 0 || gapHours > 0) {
    return {
      needsStaging: true,
      reason: 'occupied_sessions',
      vacantSessionIds,
      occupiedSessionIds: occupiedList,
      enrollmentStart,
      enrollmentEnd
    };
  }

  return {
    needsStaging: false,
    reason: 'none',
    vacantSessionIds,
    occupiedSessionIds: occupiedList,
    enrollmentStart,
    enrollmentEnd
  };
}

async function attachSessionsToEnrollmentPeriod({
  classId,
  studentId,
  periodId,
  sessionIds,
  reqUser,
  accessContext
} = {}) {
  const classData = await loadClassOrThrow(classId, reqUser, accessContext);
  if (!classSessionCapacityService.isRollingCapacityOneClass(classData)) {
    throw new Error('Attach sessions is only supported for one-on-one rolling classes.');
  }
  const normalizedPeriodId = toPublicId(periodId);
  if (!normalizedPeriodId) throw new Error('periodId is required.');
  const period = await schoolDataService.getDataById('classEnrollmentPeriods', normalizedPeriodId, reqUser, accessContext);
  if (!period) throw new Error('Enrollment period not found.');
  const normalizedStudentId = toPublicId(studentId);
  if (normalizedStudentId && !idsEqual(period?.studentId, normalizedStudentId)) {
    throw new Error('Enrollment period does not match the student.');
  }
  if (!idsEqual(period?.classId, classData?.id)) {
    throw new Error('Enrollment period does not match the class.');
  }

  const activeIds = rollingEnrollmentSessionAlignmentService.sanitizePlannedNaSessionIds(sessionIds);
  if (!activeIds.length) throw new Error('At least one session id is required.');

  let sessions = Array.isArray(classData?.sessions) ? classData.sessions : [];
  if (!sessions.length) {
    sessions = await schoolDataService.getClassSessions(classData.id, reqUser);
  }

  const excludedIds = rollingEnrollmentSessionAlignmentService.computeOneOnOneExcludedSessionIds({
    sessions,
    startDate: period.startDate,
    endDate: period.endDate,
    activeSessionIds: activeIds
  });

  const changes = [
    ...activeIds.map((sessionId) => ({ sessionId, action: 'unmark' })),
    ...excludedIds.map((sessionId) => ({ sessionId, action: 'mark_na' }))
  ];

  const updatedPeriod = await enrollmentSessionMarksService.applySessionMarks(
    normalizedPeriodId,
    changes,
    reqUser
  );

  const rollingEnrollmentEngineService = require('./rollingEnrollmentEngineService');
  if (typeof rollingEnrollmentEngineService.persistOneOnOneOwnerEnrollmentSessionMarks === 'function') {
    const normalized = {
      startDate: period.startDate,
      endDate: period.endDate,
      unmarkSessionIds: activeIds,
      sessionCapacityType: 'one_on_one'
    };
    await rollingEnrollmentEngineService.persistOneOnOneOwnerEnrollmentSessionMarks({
      classData,
      period,
      normalized,
      reqUser
    });
  }

  await rollingEnrollmentSessionAlignmentService.reconcileOneOnOneSiblingSessionMarks({
    classId: classData.id,
    ownerPeriodId: normalizedPeriodId,
    activeSessionIds: activeIds,
    reqUser,
    accessContext
  });

  return {
    periodId: normalizedPeriodId,
    attachedSessionIds: activeIds,
    period: updatedPeriod
  };
}

async function checkOneOnOneSessionOccupancy({ classData, sessions, reqUser, sessionMode = '' }) {
  if (String(sessionMode || '').trim().toLowerCase() === 'staged') {
    return { blocked: false, conflicts: [] };
  }
  if (!classSessionCapacityService.isRollingCapacityOneClass(classData)) {
    return { blocked: false, conflicts: [] };
  }
  const conflicts = [];
  for (const row of sessions) {
    const payload = await scheduleSessionContextService.buildSessionEnrollmentList({
      classId: classData.id,
      sessionId: row.sessionId,
      reqUser,
      asOfDate: row.date
    });
    const students = Array.isArray(payload?.students) ? payload.students : [];
    if (!students.length) continue;
    conflicts.push({
      sessionId: row.sessionId,
      date: row.date,
      start: String(payload?.session?.start || row.start || '').trim(),
      end: String(payload?.session?.end || row.end || '').trim(),
      students: students.map((s) => ({
        personId: toPublicId(s?.personId),
        name: String(s?.name || '').trim()
      })).filter((s) => s.name || s.personId)
    });
  }
  return { blocked: conflicts.length > 0, conflicts };
}

async function listStudentPickerExclusions() {
  // Enrollment overlap (date + program), session conflicts, and re-entry rules are enforced at
  // execute/preflight time — do not hide students who already have a non-conflicting period.
  return [];
}

async function findApprovedProgramRegistration(classData, student, reqUser, selectedProgramId = '') {
  const choices = buildRollingProgramChoices(classData);
  if (!choices.length) return null;
  const studentId = toPublicId(student?.id);
  const classOrgId = toPublicId(classData?.orgId);
  const requestedProgramId = toPublicId(selectedProgramId);
  const progRegRows = await schoolDataService.fetchData('studentProgramRegistrations', {
    studentId__eq: studentId,
    page: 1,
    limit: 200
  }, reqUser);
  const allowed = new Set(choices.map((c) => c.programId));
  const match = (Array.isArray(progRegRows) ? progRegRows : []).find((row) => {
    const programId = toPublicId(row?.programId);
    if (!idsEqual(row?.orgId, classOrgId)) return false;
    if (!registrationIntegrityService.isApprovedProgramRegistrationStatus(row?.status)) return false;
    if (!allowed.has(programId)) return false;
    if (requestedProgramId && !idsEqual(programId, requestedProgramId)) return false;
    return true;
  });
  if (!match) return null;
  const choice = choices.find((c) => idsEqual(c.programId, match.programId));
  return {
    registrationId: toPublicId(match.id),
    programId: toPublicId(match.programId),
    registrationDate: normalizeDateOnly(match.registrationDate),
    label: choice?.label || match.programId,
    status: 'registered'
  };
}

async function resolveStudentDisplayLabel(student, reqUser) {
  if (!student) return '';
  const studentId = toPublicId(student.id);
  const person = await schoolPersonAccessService.getPersonById({
    reqUser,
    personId: student.personId
  });
  const personName = person ? schoolPersonAccessService.formatPersonName(person, '') : '';
  if (personName) return personName;
  const legacy = String(
    student.displayName || student.fullName || student.name || student.customStudentId || ''
  ).trim();
  if (legacy && studentId && legacy !== studentId) return legacy;
  if (legacy && !studentId) return legacy;
  return studentId || legacy;
}

async function buildProgramRegistrationRows({
  classId,
  studentIds,
  firstSessionDate,
  selectedProgramId,
  reqUser,
  accessContext
}) {
  const classData = await loadClassOrThrow(classId, reqUser, accessContext);
  const choices = buildRollingProgramChoices(classData);
  const distinctOptions = buildDistinctEnrollProgramOptions(classData);
  const allowedProgramIds = resolveAllowedProgramIdSet(classData);
  const requestedProgramId = toPublicId(selectedProgramId);
  if (requestedProgramId && !allowedProgramIds.has(requestedProgramId)) {
    throw new Error('The selected program is not allowed for this class.');
  }
  const defaultProgramId = requestedProgramId || choices[0]?.programId || '';
  const defaultProgramLabel = distinctOptions.find((o) => idsEqual(o.programId, defaultProgramId))?.label
    || choices.find((c) => idsEqual(c.programId, defaultProgramId))?.label
    || '';
  const maxDate = normalizeDateOnly(firstSessionDate);
  const rows = [];
  for (const rawId of studentIds) {
    const studentId = toPublicId(rawId);
    if (!studentId) continue;
    const student = await schoolDataService.getDataById('students', studentId, reqUser, accessContext);
    if (!student) {
      rows.push({ studentId, status: 'error', message: 'Student not found.' });
      continue;
    }
    const studentLabel = await resolveStudentDisplayLabel(student, reqUser);
    const existing = await findApprovedProgramRegistration(classData, student, reqUser, requestedProgramId);
    if (existing) {
      rows.push({
        studentId,
        studentLabel,
        status: 'registered',
        programId: existing.programId,
        programLabel: existing.label,
        registrationDate: existing.registrationDate,
        registrationId: existing.registrationId
      });
      continue;
    }
    rows.push({
      studentId,
      studentLabel,
      status: 'missing',
      programId: defaultProgramId,
      programLabel: defaultProgramLabel,
      registrationDate: maxDate,
      suggestedRegistrationDate: maxDate
    });
  }
  return { classId: toPublicId(classData.id), firstSessionDate: maxDate, rows };
}

async function finalizeProgramRegistration({
  classId,
  studentId,
  programId,
  registrationDate,
  note,
  reqUser,
  req
}) {
  const accessContext = schoolDataService.buildRouteAccessContext(req);
  const classData = await loadClassOrThrow(classId, reqUser, accessContext);
  const effectiveDate = normalizeDateOnly(registrationDate);
  const firstSessionDate = normalizeDateOnly(req.body?.firstSessionDate || registrationDate);
  if (!effectiveDate) throw new Error('Registration date is required.');
  if (firstSessionDate && effectiveDate > firstSessionDate) {
    throw new Error('Registration date cannot be after the first selected session date.');
  }
  const student = await schoolDataService.getDataById('students', studentId, reqUser, accessContext);
  if (!student) throw new Error('Student not found.');
  const activeOrgId = toPublicId(reqUser?.activeOrgId || classData?.orgId);
  const result = await programRegistrationApplyService.processSingleStudentProgramRegistration({
    student,
    programId,
    registrationDate: effectiveDate,
    note: String(note || 'Registered from Master Schedule Enroll Students').trim(),
    externalReference: '',
    activeOrgId,
    reqUser,
    autoApproveZeroFee: true
  });
  if (result.status === 'error') {
    return { status: 'error', message: result.message || 'Program registration failed.', issues: result.issues || [] };
  }
  if (result.status === 'finalized' || result.status === 'registered') {
    return {
      status: 'registered',
      registrationId: result.registrationId,
      message: result.message || 'Program registration finalized.',
      programId: result.programId,
      studentId: result.studentId
    };
  }
  if (result.registrationId && result.status === 'draft') {
    let approvePayload = null;
    const mockRes = {
      status() { return this; },
      json(payload) { approvePayload = payload; return payload; }
    };
    await programRegistrationController.approveRegistration({
      ...req,
      user: reqUser,
      params: { id: result.registrationId },
      body: { note: String(note || 'Approved from Master Schedule Enroll Students').trim(), registrationDate: effectiveDate }
    }, mockRes);
    if (String(approvePayload?.status || '').toLowerCase() !== 'success') {
      return {
        status: 'error',
        message: approvePayload?.message || 'Program registration was saved as draft but could not be finalized.',
        registrationId: result.registrationId
      };
    }
    return {
      status: 'registered',
      registrationId: result.registrationId,
      message: approvePayload?.message || 'Program registration finalized.',
      programId: result.programId,
      studentId: result.studentId
    };
  }
  return { status: 'error', message: 'Unexpected program registration result.' };
}

async function autoEnsureProgramRegistrationsForStudents({
  classId = '',
  studentIds = [],
  firstSessionDate = '',
  programId = '',
  reqUser = null,
  req = null
} = {}) {
  const accessContext = schoolDataService.buildRouteAccessContext(req);
  const sessionDate = normalizeDateOnly(firstSessionDate);
  const built = await buildProgramRegistrationRows({
    classId,
    studentIds,
    firstSessionDate: sessionDate,
    selectedProgramId: programId,
    reqUser,
    accessContext
  });
  const alreadyRegistered = [];
  const created = [];
  const failed = [];
  const rows = Array.isArray(built?.rows) ? built.rows : [];
  const effectiveFirstSession = normalizeDateOnly(built.firstSessionDate) || sessionDate;
  const autoNote = 'Auto-registered from Master Schedule Enroll Students';

  for (const row of rows) {
    const studentId = toPublicId(row?.studentId);
    const studentLabel = String(row?.studentLabel || studentId || '').trim();
    if (!studentId) continue;
    if (String(row?.status || '').trim() === 'error') {
      failed.push({
        studentId,
        studentLabel,
        message: String(row?.message || 'Student could not be processed.').trim()
      });
      continue;
    }
    if (String(row?.status || '').trim() === 'registered') {
      alreadyRegistered.push({
        studentId,
        studentLabel,
        programId: toPublicId(row?.programId),
        programLabel: String(row?.programLabel || '').trim(),
        registrationDate: normalizeDateOnly(row?.registrationDate),
        registrationId: toPublicId(row?.registrationId)
      });
      continue;
    }
    const programId = toPublicId(row?.programId);
    const registrationDate = normalizeDateOnly(row?.registrationDate || row?.suggestedRegistrationDate)
      || effectiveFirstSession;
    if (!programId) {
      failed.push({
        studentId,
        studentLabel,
        message: 'No allowed program is configured for this class.'
      });
      continue;
    }
    try {
      const result = await finalizeProgramRegistration({
        classId: built.classId || classId,
        studentId,
        programId,
        registrationDate,
        note: autoNote,
        reqUser,
        req: {
          ...req,
          body: {
            ...(req?.body && typeof req.body === 'object' ? req.body : {}),
            firstSessionDate: effectiveFirstSession
          }
        }
      });
      if (result.status === 'registered') {
        created.push({
          studentId,
          studentLabel,
          programId: toPublicId(result.programId) || programId,
          programLabel: String(row?.programLabel || '').trim(),
          registrationDate,
          registrationId: toPublicId(result.registrationId),
          message: String(result.message || 'Program registration finalized.').trim()
        });
      } else {
        failed.push({
          studentId,
          studentLabel,
          programId,
          programLabel: String(row?.programLabel || '').trim(),
          message: String(result?.message || 'Program registration failed.').trim(),
          issues: Array.isArray(result?.issues) ? result.issues : []
        });
      }
    } catch (error) {
      failed.push({
        studentId,
        studentLabel,
        programId,
        programLabel: String(row?.programLabel || '').trim(),
        message: error?.message || 'Program registration failed.'
      });
    }
  }

  const eligibleStudentIds = [
    ...alreadyRegistered.map((row) => row.studentId),
    ...created.map((row) => row.studentId)
  ].filter(Boolean);

  return {
    classId: built.classId || toPublicId(classId),
    firstSessionDate: effectiveFirstSession,
    eligibleStudentIds,
    alreadyRegistered,
    created,
    failed
  };
}

function parsePendingEnrollmentsFromBody(body = {}) {
  const raw = body?.pendingEnrollments ?? body?.pendingEnrollmentDrafts;
  if (!Array.isArray(raw)) return [];
  return raw.map((row) => ({ ...(row || {}) })).filter((row) => pendingEntryStudentId(row));
}

function pendingEntryStudentId(entry = {}) {
  return toPublicId(entry?.studentId || entry?.students?.[0]?.studentId);
}

function pendingEntryProgramId(entry = {}) {
  return toPublicId(entry?.programId || entry?.students?.[0]?.programId);
}

function pendingEntryProgramRegistrationId(entry = {}) {
  return toPublicId(entry?.programRegistrationId || entry?.students?.[0]?.programRegistrationId);
}

function pendingEntryStudentLabel(entry = {}) {
  const label = String(entry?.studentLabel || '').trim();
  if (label) return label;
  return pendingEntryStudentId(entry);
}

function sessionScheduleMatchKey(session = {}) {
  return [
    normalizeDateOnly(session?.date || session?.sessionDate),
    String(session?.start || session?.startTime || '').trim(),
    String(session?.end || session?.endTime || '').trim()
  ].join('|');
}

function buildSessionRowsBySchedule(rows = []) {
  const bySchedule = new Map();
  (Array.isArray(rows) ? rows : []).forEach((row) => {
    const key = sessionScheduleMatchKey(row);
    if (!key || key === '||') return;
    if (!bySchedule.has(key)) bySchedule.set(key, []);
    bySchedule.get(key).push(row);
  });
  return bySchedule;
}

function virtualSessionFromSelectedHint(hint = {}) {
  const sessionId = toPublicId(hint.sessionId);
  if (!sessionId) return null;
  return {
    sessionId,
    id: sessionId,
    date: normalizeDateOnly(hint.date),
    startTime: String(hint.start || hint.startTime || '').trim(),
    endTime: String(hint.end || hint.endTime || '').trim(),
    start: String(hint.start || hint.startTime || '').trim(),
    end: String(hint.end || hint.endTime || '').trim()
  };
}

function pendingEntrySelectedSessions(entry = {}) {
  if (Array.isArray(entry?.selectedSessions) && entry.selectedSessions.length) {
    return entry.selectedSessions
      .map((row) => ({
        sessionId: toPublicId(row?.sessionId || row?.id),
        date: normalizeDateOnly(row?.date),
        start: String(row?.start || row?.startTime || '').trim(),
        end: String(row?.end || row?.endTime || '').trim()
      }))
      .filter((row) => row.date);
  }
  return [];
}

function resolveFirstSessionDateFromEntryFallback(entry = {}) {
  const fromSelected = pendingEntrySelectedSessions(entry)
    .map((row) => row.date)
    .filter(Boolean)
    .sort();
  if (fromSelected.length) return fromSelected[0];
  return normalizeDateOnly(entry?.startDate || entry?.firstSessionDate || entry?.minSessionDate || '');
}

async function resolvePersistedSessionsForPendingEntry(classData, entry, reqUser) {
  const sessions = await schoolDataService.getClassSessions(classData.id, reqUser);
  const rows = Array.isArray(sessions) ? sessions : [];
  const byId = new Map(
    rows
      .map((row) => [toPublicId(row?.sessionId || row?.id), row])
      .filter(([id]) => Boolean(id))
  );
  const bySchedule = buildSessionRowsBySchedule(rows);
  const hintsBySessionId = new Map();
  pendingEntrySelectedSessions(entry).forEach((hint) => {
    const sid = toPublicId(hint.sessionId);
    if (sid && !hintsBySessionId.has(sid)) hintsBySessionId.set(sid, hint);
  });

  const selectedSessionIds = (Array.isArray(entry?.selectedSessionIds) ? entry.selectedSessionIds : [])
    .map((id) => toPublicId(id))
    .filter(Boolean);
  const selectedSessions = pendingEntrySelectedSessions(entry);
  const resolved = [];
  const used = new Set();
  const oneOnOne = classSessionCapacityService.isRollingCapacityOneClass(classData);

  function pushResolvedSession(match) {
    const sid = toPublicId(match?.sessionId || match?.id);
    if (!sid || used.has(sid)) return false;
    used.add(sid);
    resolved.push(match);
    return true;
  }

  function resolveFromSelectedSessionHints() {
    selectedSessions.forEach((hint) => {
      const hintId = toPublicId(hint.sessionId);
      const byHintId = hintId ? byId.get(hintId) : null;
      if (byHintId) {
        pushResolvedSession(byHintId);
        return;
      }
      if (hintId) {
        const virtual = virtualSessionFromSelectedHint(hint);
        if (virtual) pushResolvedSession(virtual);
        return;
      }
      const candidates = bySchedule.get(sessionScheduleMatchKey(hint)) || [];
      if (candidates.length === 1) {
        pushResolvedSession(candidates[0]);
      }
    });
  }

  if (oneOnOne && selectedSessions.length) {
    resolveFromSelectedSessionHints();
    return {
      sessions: rows,
      resolvedSessions: resolved,
      remappedSessionIds: resolved
        .map((row) => toPublicId(row?.sessionId || row?.id))
        .filter(Boolean)
    };
  }

  selectedSessionIds.forEach((id) => {
    const persisted = byId.get(id);
    if (persisted && pushResolvedSession(persisted)) return;
    const virtual = virtualSessionFromSelectedHint(hintsBySessionId.get(id) || { sessionId: id });
    if (virtual) pushResolvedSession(virtual);
  });

  if (resolved.length < Math.max(selectedSessionIds.length, selectedSessions.length)) {
    selectedSessions.forEach((hint) => {
      const hintId = toPublicId(hint.sessionId);
      const byHintId = hintId ? byId.get(hintId) : null;
      if (byHintId) {
        pushResolvedSession(byHintId);
        return;
      }
      if (hintId) {
        const virtual = virtualSessionFromSelectedHint(hint);
        if (virtual) pushResolvedSession(virtual);
        return;
      }
      const candidates = bySchedule.get(sessionScheduleMatchKey(hint)) || [];
      if (candidates.length === 1) {
        pushResolvedSession(candidates[0]);
      }
    });
  }

  return {
    sessions: rows,
    resolvedSessions: resolved,
    remappedSessionIds: resolved
      .map((row) => toPublicId(row?.sessionId || row?.id))
      .filter(Boolean)
  };
}

async function resolveFirstSessionDateForSelectedIds(classData, selectedSessionIds, reqUser) {
  const idSet = new Set(
    (Array.isArray(selectedSessionIds) ? selectedSessionIds : [])
      .map((id) => toPublicId(id))
      .filter(Boolean)
  );
  if (!idSet.size) return '';
  const sessions = await schoolDataService.getClassSessions(classData.id, reqUser);
  const dates = (Array.isArray(sessions) ? sessions : [])
    .filter((row) => idSet.has(toPublicId(row?.sessionId || row?.id)))
    .map((row) => normalizeDateOnly(row?.date))
    .filter(Boolean)
    .sort();
  return dates[0] || '';
}

async function resolveFirstSessionDateForPendingEntry(classData, entry, reqUser) {
  const resolved = await resolvePersistedSessionsForPendingEntry(classData, entry, reqUser);
  const fromPersisted = resolved.resolvedSessions
    .map((row) => normalizeDateOnly(row?.date))
    .filter(Boolean)
    .sort();
  if (fromPersisted.length) return fromPersisted[0];
  return resolveFirstSessionDateFromEntryFallback(entry);
}

function remapPendingEnrollmentSessionIds(entry, remappedSessionIds = []) {
  const ids = (Array.isArray(remappedSessionIds) ? remappedSessionIds : [])
    .map((id) => toPublicId(id))
    .filter(Boolean);
  if (!ids.length) return entry;
  return {
    ...entry,
    selectedSessionIds: ids,
    unmarkSessionIds: ids
  };
}

function augmentRawRequestWithOneOnOneSessionScope(rawRequest = {}, classData = {}, remappedSessionIds = []) {
  if (!classSessionCapacityService.isRollingCapacityOneClass(classData)) return rawRequest;
  const unmarkSessionIds = rollingEnrollmentSessionAlignmentService.sanitizePlannedNaSessionIds(
    remappedSessionIds.length
      ? remappedSessionIds
      : (rawRequest?.unmarkSessionIds || rawRequest?.selectedSessionIds || [])
  );
  if (!unmarkSessionIds.length) return rawRequest;
  const studentId = toPublicId(rawRequest?.studentId || '');
  const students = Array.isArray(rawRequest?.students) && rawRequest.students.length
    ? rawRequest.students.map((row) => ({
      ...row,
      sessionCapacityType: 'one_on_one',
      unmarkSessionIds
    }))
    : (studentId ? [{ studentId, sessionCapacityType: 'one_on_one', unmarkSessionIds }] : []);
  return {
    ...rawRequest,
    sessionCapacityType: 'one_on_one',
    unmarkSessionIds,
    ...(students.length ? { students } : {})
  };
}

function normalizePendingStagedSessionsList(raw = []) {
  return rollingEnrollmentSessionAlignmentService.parsePendingStagedSessions({
    pendingStagedSessions: raw
  });
}

function pendingEntrySelectedSessionIdSet(entry = {}) {
  return new Set(
    (Array.isArray(entry?.selectedSessionIds) ? entry.selectedSessionIds : [])
      .map((id) => toPublicId(id))
      .filter(Boolean)
  );
}

function stagedSessionsForPendingEntry(entry = {}, pendingStagedSessions = []) {
  const staged = normalizePendingStagedSessionsList(pendingStagedSessions);
  if (!staged.length) return [];
  const idSet = pendingEntrySelectedSessionIdSet(entry);
  if (!idSet.size) return staged;
  const scheduleHints = pendingEntrySelectedSessions(entry);
  const byId = new Map();
  staged.forEach((row) => {
    const sid = toPublicId(row?.sessionId || row?.id);
    if (sid) byId.set(sid, row);
  });
  const picked = [];
  const used = new Set();
  idSet.forEach((id) => {
    const row = byId.get(id);
    if (row) {
      picked.push(row);
      used.add(id);
    }
  });
  if (picked.length >= idSet.size) return picked;
  scheduleHints.forEach((hint) => {
    const key = sessionScheduleMatchKey(hint);
    const match = staged.find((row) => !used.has(toPublicId(row?.sessionId || row?.id))
      && sessionScheduleMatchKey(row) === key);
    if (!match) return;
    const sid = toPublicId(match?.sessionId || match?.id);
    if (sid) used.add(sid);
    picked.push(match);
  });
  return picked.length ? picked : staged;
}

function mapRowToSessionsToCreate(row = {}) {
  return {
    date: normalizeDateOnly(row?.date),
    startTime: String(row?.startTime || row?.start || '').trim(),
    endTime: String(row?.endTime || row?.end || '').trim(),
    sessionId: toPublicId(row?.sessionId || row?.id) || ''
  };
}

function buildSessionsToCreateForPendingEntry(entry = {}, pendingStagedSessions = []) {
  const staged = stagedSessionsForPendingEntry(entry, pendingStagedSessions);
  const selectedHints = pendingEntrySelectedSessions(entry);
  if (!staged.length && selectedHints.length) {
    return selectedHints
      .map((row) => mapRowToSessionsToCreate({
        date: row.date,
        startTime: row.start,
        endTime: row.end,
        sessionId: row.sessionId
      }))
      .filter((row) => row.date && row.startTime && row.endTime);
  }
  return staged
    .map((row) => mapRowToSessionsToCreate(row))
    .filter((row) => row.date && row.startTime && row.endTime);
}

async function buildEngineRawRequestFromPendingEntry(
  classId,
  entry = {},
  { pendingStagedSessions = [], classData = null, reqUser = null } = {}
) {
  let scopedEntry = entry;
  if (classData && reqUser) {
    const resolved = await resolvePersistedSessionsForPendingEntry(classData, entry, reqUser);
    if (resolved.remappedSessionIds.length) {
      scopedEntry = remapPendingEnrollmentSessionIds(entry, resolved.remappedSessionIds);
    }
  }
  const studentId = pendingEntryStudentId(scopedEntry);
  const sessionsToCreate = buildSessionsToCreateForPendingEntry(scopedEntry, pendingStagedSessions);
  const intendedProgramId = pendingEntryProgramId(scopedEntry);
  const intendedProgramRegistrationId = pendingEntryProgramRegistrationId(scopedEntry);
  const students = (Array.isArray(scopedEntry?.students) && scopedEntry.students.length
    ? scopedEntry.students
    : [{ studentId, ...(scopedEntry.studentEntry || {}) }]
  ).map((row) => ({
    ...row,
    programId: toPublicId(row?.programId) || intendedProgramId,
    programRegistrationId: toPublicId(row?.programRegistrationId) || intendedProgramRegistrationId
  }));
  const raw = {
    classId: toPublicId(classId),
    ...scopedEntry,
    studentId,
    programId: intendedProgramId || toPublicId(scopedEntry?.programId),
    programRegistrationId: intendedProgramRegistrationId || toPublicId(scopedEntry?.programRegistrationId),
    students,
    enrollmentSource: String(scopedEntry?.enrollmentSource || 'master_schedule').trim(),
    extendCycleEndDate: false,
    skipClassCycleUpdate: true,
    pendingStagedSessions: []
  };
  if (sessionsToCreate.length) {
    raw.sessionsToCreate = sessionsToCreate;
  }
  if (classData) {
    let unmarkIds = scopedEntry?.unmarkSessionIds || scopedEntry?.selectedSessionIds || [];
    if (classSessionCapacityService.isRollingCapacityOneClass(classData)) {
      const fromCreate = sessionsToCreate
        .map((row) => toPublicId(row?.sessionId))
        .filter(Boolean);
      if (fromCreate.length) unmarkIds = fromCreate;
    }
    return augmentRawRequestWithOneOnOneSessionScope(raw, classData, unmarkIds);
  }
  return raw;
}

async function resolveSessionsForPendingEntryValidation(classData, entry, reqUser, pendingStagedSessions = []) {
  const persisted = await resolvePersistedSessionsForPendingEntry(classData, entry, reqUser);
  if (persisted.remappedSessionIds.length) {
    return { ...persisted, sessionSource: 'persisted' };
  }
  const staged = stagedSessionsForPendingEntry(entry, pendingStagedSessions);
  if (!staged.length) return persisted;
  const virtualSessions = staged.map((row) => ({
    sessionId: toPublicId(row?.sessionId || row?.id),
    date: normalizeDateOnly(row?.date),
    startTime: String(row?.startTime || row?.start || '').trim(),
    endTime: String(row?.endTime || row?.end || '').trim(),
    status: 'scheduled'
  }));
  return {
    sessions: persisted.sessions,
    resolvedSessions: virtualSessions,
    remappedSessionIds: virtualSessions.map((row) => row.sessionId).filter(Boolean),
    sessionSource: 'staged'
  };
}

function buildProgramRegistrationCycleIssuePayload(classData, registration, entry, firstSessionDate) {
  const cycle = classCycleEnrollmentPolicyService.normalizeCycleWindow(classData);
  const regDate = normalizeDateOnly(registration?.registrationDate);
  const enrollmentStartDate = normalizeDateOnly(entry?.startDate || entry?.firstSessionDate || firstSessionDate);
  const classLabel = String(classData?.title || classData?.className || classData?.name || classData?.id || '').trim();
  let violation = 'outside_cycle';
  let conflictSummary = 'Program registration date does not fit this class cycle window.';
  if (cycle.cycleEndDate && regDate && regDate > cycle.cycleEndDate) {
    violation = 'registration_after_cycle_end';
    conflictSummary = `Program registration date (${regDate}) is after the class cycle end (${cycle.cycleEndDate}).`;
  } else if (cycle.cycleStartDate && regDate && regDate < cycle.cycleStartDate) {
    violation = 'registration_before_cycle_start';
    conflictSummary = `Program registration date (${regDate}) is before the class cycle start (${cycle.cycleStartDate}).`;
  }
  const requiredActions = [
    violation === 'registration_after_cycle_end'
      ? `Set the program registration date to on or before the class cycle end (${cycle.cycleEndDate || 'cycle end'}), or extend the class cycle to include ${regDate || 'that date'}.`
      : 'Align the program registration date with this class cycle window.',
    firstSessionDate
      ? `Enrollment and sessions must respect the cycle; the first selected session is ${firstSessionDate}.`
      : 'Link staged sessions to this enrollment so dates can be validated.',
    'Update program registration (or class cycle) in the student/class records, then re-open Enroll Students, refresh the draft, and retry Save staged work.'
  ];
  return {
    message: conflictSummary,
    remediation: requiredActions[0],
    details: {
      violation,
      studentLabel: pendingEntryStudentLabel(entry),
      classLabel,
      classId: toPublicId(classData?.id),
      programLabel: String(registration?.label || registration?.programId || '').trim(),
      programId: toPublicId(registration?.programId),
      programRegistrationId: toPublicId(registration?.registrationId),
      registrationDate: regDate,
      registrationStatus: String(registration?.status || 'registered').trim(),
      classCycleStartDate: cycle.cycleStartDate || '',
      classCycleEndDate: cycle.cycleEndDate || '',
      enrollmentStartDate,
      firstSelectedSessionDate: normalizeDateOnly(firstSessionDate)
    },
    requiredActions
  };
}

async function validatePendingEnrollmentsProgramRegistration({
  classData,
  pendingEnrollments,
  reqUser,
  accessContext
}) {
  const issues = [];
  const choices = buildRollingProgramChoices(classData);
  const allowedProgramIds = new Set(choices.map((c) => c.programId));

  for (const entry of Array.isArray(pendingEnrollments) ? pendingEnrollments : []) {
    const studentId = pendingEntryStudentId(entry);
    if (!studentId) continue;
    const studentLabel = pendingEntryStudentLabel(entry);
    let firstSessionDate = await resolveFirstSessionDateForPendingEntry(classData, entry, reqUser);
    if (!firstSessionDate) {
      firstSessionDate = resolveFirstSessionDateFromEntryFallback(entry);
    }
    if (!firstSessionDate) {
      issues.push({
        studentId,
        studentLabel,
        code: 'missing_sessions',
        message: `Could not determine the first session date for ${studentLabel}.`,
        remediation: 'Save the linked staged sessions with this enrollment, or re-open Enroll Students and queue the enrollment against the correct sessions.'
      });
      continue;
    }
    const student = await schoolDataService.getDataById('students', studentId, reqUser, accessContext);
    if (!student) {
      issues.push({
        studentId,
        studentLabel,
        code: 'student_not_found',
        message: `Student ${studentLabel} was not found.`,
        remediation: 'Remove this enrollment from your selection or choose a valid student using Enroll Students.'
      });
      continue;
    }
    const intendedProgramId = pendingEntryProgramId(entry);
    const registration = await findApprovedProgramRegistration(
      classData,
      student,
      reqUser,
      intendedProgramId
    );
    if (!registration) {
      issues.push({
        studentId,
        studentLabel,
        code: 'program_registration_missing',
        message: `No approved program registration is on file for ${studentLabel}.`,
        remediation: 'Open Enroll Students, complete program registration for this student, queue the draft again, then retry saving.'
      });
      continue;
    }
    if (!allowedProgramIds.has(registration.programId)) {
      issues.push({
        studentId,
        studentLabel,
        code: 'program_not_allowed',
        message: `Program registration for ${studentLabel} (${registration.label || registration.programId}) is no longer allowed for this class.`,
        remediation: 'Update the student\'s program registration to an allowed program for this class, then retry.'
      });
      continue;
    }
    if (registration.registrationDate
      && !classCycleEnrollmentPolicyService.isProgramRegistrationDateWithinCycle(classData, registration.registrationDate)) {
      const cycleIssue = buildProgramRegistrationCycleIssuePayload(classData, registration, entry, firstSessionDate);
      issues.push({
        studentId,
        studentLabel,
        code: 'program_registration_outside_cycle',
        message: cycleIssue.message,
        remediation: cycleIssue.remediation,
        details: cycleIssue.details,
        requiredActions: cycleIssue.requiredActions
      });
      continue;
    }
    if (registration.registrationDate && firstSessionDate && registration.registrationDate > firstSessionDate) {
      const cycle = classCycleEnrollmentPolicyService.normalizeCycleWindow(classData);
      issues.push({
        studentId,
        studentLabel,
        code: 'registration_date_after_session',
        message: `Program registration date (${registration.registrationDate}) is after the first selected session (${firstSessionDate}).`,
        remediation: 'Set the program registration date on or before the first session date, then retry.',
        details: {
          violation: 'registration_after_first_session',
          programLabel: String(registration.label || registration.programId || '').trim(),
          programRegistrationId: toPublicId(registration.registrationId),
          registrationDate: registration.registrationDate,
          registrationStatus: String(registration.status || 'registered').trim(),
          firstSelectedSessionDate: firstSessionDate,
          classCycleStartDate: cycle.cycleStartDate || '',
          classCycleEndDate: cycle.cycleEndDate || '',
          enrollmentStartDate: normalizeDateOnly(entry?.startDate || entry?.firstSessionDate)
        },
        requiredActions: [
          `Change the program registration date to ${firstSessionDate} or earlier.`,
          'Retry Save staged work after updating program registration in Enroll Students or the student record.'
        ]
      });
    }
  }

  return issues.length ? { ok: false, issues } : { ok: true, issues: [] };
}

async function validatePendingEnrollmentsClassEnrollment({
  classData,
  pendingEnrollments,
  reqUser,
  accessContext,
  pendingStagedSessions = []
}) {
  const rollingEnrollmentEngineService = require('./rollingEnrollmentEngineService');
  const issues = [];
  const classId = toPublicId(classData?.id);

  for (const entry of Array.isArray(pendingEnrollments) ? pendingEnrollments : []) {
    const studentId = pendingEntryStudentId(entry);
    if (!studentId) continue;
    const studentLabel = pendingEntryStudentLabel(entry);
    try {
      const resolved = await resolveSessionsForPendingEntryValidation(
        classData,
        entry,
        reqUser,
        pendingStagedSessions
      );
      const remappedEntry = remapPendingEnrollmentSessionIds(entry, resolved.remappedSessionIds);
      if (!resolved.remappedSessionIds.length) {
        issues.push({
          studentId,
          studentLabel,
          code: 'missing_sessions',
          message: `Could not match saved class sessions for ${studentLabel}'s drafted enrollment.`,
          remediation: 'Save the linked staged sessions first (they must remain selected with this enrollment), then retry. If sessions were already saved, re-draft the enrollment against those saved sessions.'
        });
        continue;
      }
      const sessionsToCreate = buildSessionsToCreateForPendingEntry(entry, pendingStagedSessions);
      const rawRequest = {
        classId,
        ...remappedEntry,
        studentId,
        pendingStagedSessions: [],
        ...(sessionsToCreate.length ? { sessionsToCreate } : {})
      };
      const normalized = rollingEnrollmentEngineService.normalizeEnrollmentEngineRequest(rawRequest, classData);
      await rollingEnrollmentEngineService.assertEnrollmentAlignmentForCreate(
        classData,
        normalized,
        reqUser,
        sessionsToCreate.length ? { includePendingSessions: true } : {}
      );

      const capSessions = resolved.resolvedSessions
        .map((row) => ({
          classId,
          sessionId: toPublicId(row?.sessionId || row?.id),
          date: normalizeDateOnly(row?.date),
          start: String(row?.startTime || row?.start || '').trim(),
          end: String(row?.endTime || row?.end || '').trim()
        }))
        .filter((row) => row.sessionId && row.date);
      if (capSessions.length) {
        const occupancySessionMode = resolved.sessionSource === 'staged'
          || buildSessionsToCreateForPendingEntry(entry, pendingStagedSessions).length > 0
          ? 'staged'
          : '';
        const capResult = await checkOneOnOneSessionOccupancy({
          classData,
          sessions: capSessions,
          reqUser,
          sessionMode: occupancySessionMode
        });
        if (capResult?.blocked) {
          const conflict = (capResult.conflicts || [])[0];
          issues.push({
            studentId,
            studentLabel,
            code: 'session_capacity',
            message: conflict
              ? `Session capacity conflict for ${studentLabel} on ${conflict.date || 'a selected session'}.`
              : `Session capacity conflict for ${studentLabel}.`,
            remediation: 'Remove occupied sessions from the enrollment selection, choose different sessions, or adjust enrollments on those sessions before retrying.'
          });
        }
      }
    } catch (error) {
      const sessionNotFound = /session not found/i.test(String(error?.message || ''));
      issues.push({
        studentId,
        studentLabel,
        code: sessionNotFound ? 'staged_session_lookup' : 'enrollment_validation',
        message: sessionNotFound
          ? 'One or more selected sessions are still drafts and could not be loaded from the saved class schedule.'
          : (error.message || `Class enrollment check failed for ${studentLabel}.`),
        remediation: sessionNotFound
          ? 'Keep staged sessions selected with this enrollment and retry Save staged work so sessions commit after validation.'
          : 'Review enrollment dates, session targets, and class rules in Enroll Students, update the draft, then retry saving.',
        details: sessionNotFound ? {
          violation: 'staged_session_not_persisted',
          firstSelectedSessionDate: resolveFirstSessionDateFromEntryFallback(entry),
          enrollmentStartDate: normalizeDateOnly(entry?.startDate || entry?.firstSessionDate),
          selectedSessionCount: (Array.isArray(entry?.selectedSessionIds) ? entry.selectedSessionIds : []).length
        } : undefined,
        requiredActions: sessionNotFound ? [
          'Confirm staged sessions for this class are still on the timeline and selected for save.',
          'Retry Save staged work; sessions are committed only after all checks pass.'
        ] : undefined
      });
    }
  }

  return issues.length ? { ok: false, issues } : { ok: true, issues: [] };
}

async function validatePendingEnrollmentsRollingPreflight({
  classData,
  pendingEnrollments,
  reqUser,
  hooks = {},
  pendingStagedSessions = []
}) {
  const rollingEnrollmentEngineService = require('./rollingEnrollmentEngineService');
  const issues = [];
  const warnings = [];
  const classId = toPublicId(classData?.id);

  for (const entry of Array.isArray(pendingEnrollments) ? pendingEnrollments : []) {
    const studentId = pendingEntryStudentId(entry);
    if (!studentId) continue;
    const studentLabel = pendingEntryStudentLabel(entry);
    try {
      const rawRequest = await buildEngineRawRequestFromPendingEntry(classId, entry, {
        pendingStagedSessions,
        classData,
        reqUser
      });
      const normalized = rollingEnrollmentEngineService.normalizeEnrollmentEngineRequest(rawRequest, classData);
      const preflight = await rollingEnrollmentEngineService.preflightRollingEnrollmentExecute({
        classData,
        reqUser,
        normalized,
        hooks
      });
      if (!preflight.ok) {
        (preflight.blockers || []).forEach((row) => {
          const code = String(row?.code || 'preflight_blocker').trim();
          const rosterOnly = Array.isArray(row?.rosterConflictStudentIds) ? row.rosterConflictStudentIds : [];
          const enrollingConflictIds = Array.isArray(row?.enrollingConflictStudentIds) ? row.enrollingConflictStudentIds : [];
          const rosterBlocksPendingStudent = code === 'session_conflict'
            && rosterOnly.length > 0
            && !enrollingConflictIds.some((id) => idsEqual(id, studentId));
          const conflicts = Array.isArray(row?.conflicts) ? row.conflicts : [];
          issues.push({
            studentId,
            studentLabel,
            code,
            message: String(row?.message || 'Enrollment preflight failed.').trim(),
            conflicts,
            remediation: code === 'session_conflict' && conflicts.length
              ? (rosterBlocksPendingStudent
                ? 'Another student already enrolled in this class has classes that overlap the new session times. Fix that student’s schedule, change session times, or adjust roster enrollment, then retry saving.'
                : 'The staged session times overlap this student’s existing schedule. Change session times or resolve conflicts on the master schedule, then retry Save staged work.')
              : 'Fix the reported issue in Enroll Students or program registration, update the draft, then retry saving.'
          });
        });
        continue;
      }
      (preflight.warnings || []).forEach((row) => {
        warnings.push({
          studentId: row?.studentId || studentId,
          studentLabel,
          code: String(row?.code || 'preflight_warning').trim(),
          message: String(row?.message || '').trim(),
          details: row?.details
        });
      });
    } catch (error) {
      issues.push({
        studentId,
        studentLabel,
        code: String(error?.code || 'preflight').trim() || 'preflight',
        message: error.message || `Enrollment preflight failed for ${studentLabel}.`,
        conflicts: Array.isArray(error?.conflicts) ? error.conflicts : [],
        remediation: 'Review enrollment dates, program registration, and class rules, then retry saving.'
      });
    }
  }

  return issues.length
    ? { ok: false, issues, warnings }
    : { ok: true, issues: [], warnings };
}

async function validatePendingEnrollmentsForCommit({
  classData,
  pendingEnrollments,
  reqUser,
  accessContext,
  hooks = {},
  pendingStagedSessions = []
}) {
  const programResult = await validatePendingEnrollmentsProgramRegistration({
    classData,
    pendingEnrollments,
    reqUser,
    accessContext
  });
  if (!programResult.ok) {
    return { ok: false, step: 'programRegistration', issues: programResult.issues };
  }
  const enrollmentResult = await validatePendingEnrollmentsClassEnrollment({
    classData,
    pendingEnrollments,
    reqUser,
    accessContext,
    pendingStagedSessions
  });
  if (!enrollmentResult.ok) {
    return { ok: false, step: 'classEnrollment', issues: enrollmentResult.issues };
  }
  const preflightResult = await validatePendingEnrollmentsRollingPreflight({
    classData,
    pendingEnrollments,
    reqUser,
    hooks,
    pendingStagedSessions
  });
  if (!preflightResult.ok) {
    return { ok: false, step: 'preflight', issues: preflightResult.issues, warnings: preflightResult.warnings };
  }
  return { ok: true, issues: [], warnings: preflightResult.warnings || [] };
}

async function executePendingEnrollmentsForCommit({
  classData,
  pendingEnrollments,
  reqUser,
  req,
  buildEngineHooks
}) {
  const rollingEnrollmentEngineService = require('./rollingEnrollmentEngineService');
  const classId = toPublicId(classData?.id);
  const hooks = typeof buildEngineHooks === 'function' ? buildEngineHooks(req, classData) : {};
  let refreshedClass = classData;

  for (const entry of Array.isArray(pendingEnrollments) ? pendingEnrollments : []) {
    const studentId = pendingEntryStudentId(entry);
    if (!studentId) continue;
    refreshedClass = await schoolDataService.getDataById('classes', classId, reqUser, schoolDataService.buildRouteAccessContext(req))
      || refreshedClass;
    const resolved = await resolvePersistedSessionsForPendingEntry(refreshedClass, entry, reqUser);
    const remappedEntry = remapPendingEnrollmentSessionIds(entry, resolved.remappedSessionIds);
    if (!resolved.remappedSessionIds.length) {
      const error = new Error(`Could not match saved class sessions for student ${studentId}.`);
      error.step = 'applyEnrollment';
      error.studentId = studentId;
      error.remediation = 'Save linked staged sessions with this enrollment, or re-draft enrollment against the saved sessions, then retry.';
      error.issues = [{
        studentId,
        studentLabel: pendingEntryStudentLabel(entry),
        code: 'missing_sessions',
        message: error.message,
        remediation: error.remediation
      }];
      throw error;
    }
    if (classSessionCapacityService.isRollingCapacityOneClass(refreshedClass) && resolved.remappedSessionIds.length) {
      await rollingEnrollmentSessionAlignmentService.markNewOneOnOneSessionsNaForSiblingEnrollments({
        classData: refreshedClass,
        createdSessionIds: resolved.remappedSessionIds,
        excludeStudentId: studentId,
        reqUser,
        accessContext: schoolDataService.buildRouteAccessContext(req)
      });
    }
    const rawRequest = augmentRawRequestWithOneOnOneSessionScope({
      classId,
      ...remappedEntry,
      studentId,
      pendingStagedSessions: [],
      enrollmentSource: 'master_schedule',
      extendCycleEndDate: false,
      skipClassCycleUpdate: true
    }, refreshedClass, resolved.remappedSessionIds);
    const engineResult = await rollingEnrollmentEngineService.execute({
      classData: refreshedClass,
      reqUser,
      rawRequest,
      hooks
    });
    if (engineResult?.summary?.failed > 0) {
      const failRow = (engineResult.results || []).find((row) => row?.ok === false);
      const detail = String(failRow?.error || failRow?.message || '').trim();
      const error = new Error(detail || `Enrollment failed for student ${studentId}.`);
      error.step = 'applyEnrollment';
      error.studentId = studentId;
      error.remediation = 'Fix the enrollment issue shown, update the draft if needed, and retry from Save staged work.';
      error.issues = [{
        studentId,
        studentLabel: pendingEntryStudentLabel(entry),
        code: 'enrollment_apply_failed',
        message: detail || error.message,
        remediation: error.remediation
      }];
      throw error;
    }
  }

  return { ok: true, classData: refreshedClass };
}

module.exports = {
  loadActiveFunderOptions,
  parseSessionsFromBody,
  prepareEnrollStudents,
  evaluateOneOnOnePostEnrollStaging,
  attachSessionsToEnrollmentPeriod,
  checkOneOnOneSessionOccupancy,
  listStudentPickerExclusions,
  buildProgramRegistrationRows,
  finalizeProgramRegistration,
  autoEnsureProgramRegistrationsForStudents,
  parsePendingEnrollmentsFromBody,
  pendingEntryStudentId,
  pendingEntryProgramId,
  pendingEntryProgramRegistrationId,
  buildRollingProgramChoices,
  buildDistinctEnrollProgramOptions,
  summarizeSessionWindow,
  sumSelectedSessionDurationHours,
  normalizeDateOnly,
  resolveFirstSessionDateForSelectedIds,
  resolveFirstSessionDateForPendingEntry,
  resolvePersistedSessionsForPendingEntry,
  validatePendingEnrollmentsProgramRegistration,
  validatePendingEnrollmentsClassEnrollment,
  validatePendingEnrollmentsRollingPreflight,
  validatePendingEnrollmentsForCommit,
  executePendingEnrollmentsForCommit,
  buildEngineRawRequestFromPendingEntry,
  augmentRawRequestWithOneOnOneSessionScope,
  buildSessionsToCreateForPendingEntry,
  stagedSessionsForPendingEntry
};
