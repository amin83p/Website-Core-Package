'use strict';

const crypto = require('crypto');
const schoolDataService = require('./schoolDataService');
const scheduleSessionContextService = require('./scheduleSessionContextService');
const scheduleMoveSessionsService = require('./scheduleMoveSessionsService');
const classSessionCapacityService = require('./classSessionCapacityService');
const classEnrollmentSessionApplicabilityService = require('./classEnrollmentSessionApplicabilityService');
const rollingEnrollmentSessionAlignmentService = require('./rollingEnrollmentSessionAlignmentService');
const sessionStatusPolicyService = require('./sessionStatusPolicyService');
const classEnrollmentPeriodService = require('./classEnrollmentPeriodService');
const sessionManagementService = require('./sessionManagementService');
const sessionConflictDetectionService = require('./sessionConflictDetectionService');
const sessionIdService = require('./sessionIdService');
const schoolDependencyService = require('./schoolDependencyService');
const schoolPersonAccessService = require('./schoolPersonAccessService');
const schoolIndexService = require('./schoolIndexService');
const makeupSessionAllocationService = require('./makeupSessionAllocationService');
const bookCoveringReportService = require('./bookCoveringReportService');
const classEnrollmentDeleteService = require('./classEnrollmentDeleteService');
const registrationIntegrityService = require('./registrationIntegrityService');
const registrationFinanceLifecycleService = require('./registrationFinanceLifecycleService');
const { buildVoidPatch } = require('../../models/school/voidRecordMetadata');
const { requireCoreModule } = require('./schoolCoreContracts');
const { idsEqual, toPublicId } = requireCoreModule('MVC/utils/idAdapter');
const { getEffectiveTargetRows } = requireCoreModule('MVC/utils/reportAssignmentSessionUtils');

const OPEN_STATUSES = scheduleMoveSessionsService.OPEN_STATUSES;

const defaultDependencies = {
  schoolDataService,
  scheduleSessionContextService,
  scheduleMoveSessionsService,
  classSessionCapacityService,
  classEnrollmentSessionApplicabilityService,
  rollingEnrollmentSessionAlignmentService,
  sessionStatusPolicyService,
  classEnrollmentPeriodService,
  sessionManagementService,
  sessionConflictDetectionService,
  schoolPersonAccessService,
  schoolIndexService,
  classEnrollmentDeleteService,
  registrationIntegrityService,
  registrationFinanceLifecycleService
};
let dependencies = { ...defaultDependencies };
const applyingClasses = new Set();

function normalizeDateOnly(value) {
  const token = String(value || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(token)) return '';
  const parsed = new Date(`${token}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === token ? token : '';
}

function collectHolidayDateStrings(rows = []) {
  return (Array.isArray(rows) ? rows : [])
    .map((row) => normalizeDateOnly(row?.date || row?.holidayDate || row?.startDate))
    .filter(Boolean);
}

function sessionIdentity(session = {}) {
  return scheduleMoveSessionsService.sessionIdentity(session);
}

function sessionDate(session = {}) {
  return scheduleMoveSessionsService.sessionDate(session);
}

function sessionStart(session = {}) {
  return String(session?.startTime || session?.start || '').trim();
}

function sessionEnd(session = {}) {
  return String(session?.endTime || session?.end || '').trim();
}

function programLabelFromClassAllowedTerms(programId, classData = {}) {
  const pid = toPublicId(programId);
  if (!pid) return '';
  const rows = Array.isArray(classData?.allowedProgramTerms) ? classData.allowedProgramTerms : [];
  const matches = rows.filter((row) => idsEqual(row?.programId, pid));
  if (!matches.length) return '';
  const name = String(matches[0]?.programName || '').trim();
  if (!name) return '';
  const termNames = [...new Set(matches.map((row) => String(row?.termName || '').trim()).filter(Boolean))];
  if (!termNames.length) return `${name} — Any term`;
  if (termNames.length === 1) return `${name} — ${termNames[0]}`;
  return name;
}

function collectSourceClassAllowedProgramLabels(classData = {}) {
  const rows = Array.isArray(classData?.allowedProgramTerms) ? classData.allowedProgramTerms : [];
  const labels = [];
  const seen = new Set();
  rows.forEach((row) => {
    const pid = toPublicId(row?.programId);
    if (!pid || seen.has(pid)) return;
    seen.add(pid);
    const label = programLabelFromClassAllowedTerms(pid, classData);
    if (label) labels.push(label);
  });
  return labels;
}

async function resolveEnrollmentProgramDisplayLabel(programId, classData, reqUser, accessContext) {
  const fromClass = programLabelFromClassAllowedTerms(programId, classData);
  if (fromClass) return fromClass;
  const pid = toPublicId(programId);
  if (!pid) return 'not set';
  try {
    const program = await dependencies.schoolDataService.getDataById('programs', pid, reqUser, accessContext);
    const name = String(program?.name || program?.title || program?.programName || '').trim();
    return name || 'Unknown program';
  } catch (_) {
    return 'Unknown program';
  }
}

function buildPreviewHash(payload) {
  return crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

async function loadSessionBundle({ classId, sessionId, reqUser, accessContext }) {
  const ctx = await dependencies.scheduleSessionContextService.loadSessionContext(classId, sessionId, reqUser, accessContext);
  const classData = ctx.classData;
  if (!dependencies.classSessionCapacityService.isRollingCapacityOneClass(classData)) {
    throw new Error('This action is only available for rolling one-on-one classes.');
  }
  const registrationMode = dependencies.classSessionCapacityService.getClassRegistrationModeKey(classData);
  if (registrationMode !== 'rolling') {
    throw new Error('This action is only available for rolling enrollment classes.');
  }
  return ctx;
}

function rosterPersonAttendance(session = {}, personId = '') {
  const roster = Array.isArray(session?.roster) ? session.roster : [];
  const row = roster.find((entry) => idsEqual(entry?.personId, personId));
  if (!row) return '';
  const attendanceMatrixMetricsService = require('./attendanceMatrixMetricsService');
  return attendanceMatrixMetricsService.normalizeAttendanceStatusForSave(row.attendance, '');
}

async function resolveStudentAndPeriod({ ctx, session, reqUser, accessContext }) {
  const applicabilityService = dependencies.classEnrollmentSessionApplicabilityService;
  const sessionId = sessionIdentity(session);
  const periods = await dependencies.schoolDataService.getClassEnrollmentPeriodsByClassId(
    ctx.classData.id,
    reqUser,
    { accessContext }
  );
  const activeOrgId = String(ctx.activeOrgId || '').trim();
  const sessions = Array.isArray(ctx.sessions) ? ctx.sessions : [];
  const statusMap = await dependencies.sessionStatusPolicyService.getStatusMap(activeOrgId, { includeInactive: true });
  const applicability = await applicabilityService.resolveRollingEnrollmentApplicabilityWithLeaves({
    sessions,
    periodRows: periods,
    studentToPersonMap: ctx.studentToPersonMap,
    activeOrgId,
    orgId: ctx.classData?.orgId || activeOrgId,
    reqUser,
    allowedStatuses: OPEN_STATUSES,
    forceNotApplicableSessionKeys: dependencies.sessionStatusPolicyService.buildForceNotApplicableAttendanceSessionKeys(
      statusMap,
      sessions
    )
  });

  const attendanceMatrixMetricsService = require('./attendanceMatrixMetricsService');
  const notApplicableAttendance = attendanceMatrixMetricsService.ATTENDANCE_STATUS.NOT_APPLICABLE;
  const candidates = [];

  (Array.isArray(periods) ? periods : []).forEach((period) => {
    const status = String(period?.status || '').trim().toLowerCase();
    if (!OPEN_STATUSES.has(status)) return;
    if (!applicabilityService.periodCoversSession(period, session)) return;

    const excluded = applicabilityService.getEnrollmentExcludedSessionIds(period);
    if (excluded.has(sessionId)) return;

    const personId = applicabilityService.resolveStudentPersonId(period, ctx.studentToPersonMap);
    if (!personId) return;

    const state = applicabilityService.getApplicabilityState(
      applicability.stateByKey,
      personId,
      session,
      sessionId
    );
    const attendance = rosterPersonAttendance(session, personId);
    const hasRosterRow = Array.isArray(session?.roster)
      && session.roster.some((row) => idsEqual(row?.personId, personId));
    const onRoster = hasRosterRow && attendance !== notApplicableAttendance;
    const expected = state?.expected === true;

    if (!expected && !onRoster) return;

    candidates.push({
      period,
      studentId: toPublicId(period?.studentId),
      studentPersonId: toPublicId(personId),
      expected,
      onRoster
    });
  });

  let chosen = null;
  if (candidates.length === 1) {
    chosen = candidates[0];
  } else if (candidates.length > 1) {
    const rosterMatches = candidates.filter((row) => row.onRoster);
    if (rosterMatches.length === 1) {
      chosen = rosterMatches[0];
    } else {
      const expectedMatches = candidates.filter((row) => row.expected);
      if (expectedMatches.length === 1) {
        chosen = expectedMatches[0];
      } else {
        const labels = [...new Set(candidates.map((row) => row.studentId).filter(Boolean))];
        throw new Error(
          labels.length
            ? `Multiple enrollments are assigned to this session (${labels.join(', ')}). Resolve session marks in Rolling Enrollment first.`
            : 'Multiple enrollments are assigned to this session. Resolve session marks in Rolling Enrollment first.'
        );
      }
    }
  }

  if (!chosen) {
    const oneOnOne = await dependencies.classSessionCapacityService.resolveSessionOneOnOneContext({
      classData: ctx.classData,
      session,
      reqUser,
      activeOrgId,
      studentToPersonMap: ctx.studentToPersonMap,
      enrollmentPeriods: periods,
      statusMap,
      rollingApplicability: applicability
    });
    const studentId = toPublicId(oneOnOne?.singleStudentId || '');
    const studentPersonId = toPublicId(oneOnOne?.singleStudentPersonId || '');
    if (!studentId) {
      throw new Error('Could not resolve the student for this one-on-one session.');
    }
    const matching = (Array.isArray(periods) ? periods : []).filter((period) => (
      OPEN_STATUSES.has(String(period?.status || '').trim().toLowerCase())
      && idsEqual(period?.studentId, studentId)
      && applicabilityService.periodCoversSession(period, session)
    ));
    if (!matching.length) {
      throw new Error('No active enrollment was found for this session.');
    }
    chosen = {
      period: matching[0],
      studentId,
      studentPersonId: studentPersonId || toPublicId(ctx.studentToPersonMap.get(studentId) || '')
    };
  }

  return {
    studentId: chosen.studentId,
    studentPersonId: chosen.studentPersonId || toPublicId(ctx.studentToPersonMap.get(chosen.studentId) || ''),
    period: chosen.period,
    periods
  };
}

function mapSessionRow(session) {
  return {
    sessionId: sessionIdentity(session),
    date: sessionDate(session),
    startTime: sessionStart(session),
    endTime: sessionEnd(session)
  };
}

async function buildEnrollmentScope({ ctx, period, studentPersonId, sessions = [], statusMap: loadedStatusMap }) {
  const applicabilityService = dependencies.classEnrollmentSessionApplicabilityService;
  const alignmentService = dependencies.rollingEnrollmentSessionAlignmentService;
  const enrollmentStartDate = applicabilityService.normalizeDateOnly(period?.startDate);
  const enrollmentEndDate = applicabilityService.normalizeDateOnly(period?.endDate);
  const effectiveEndDate = applicabilityService.periodEffectiveEndDate(period);
  const activeOrgId = String(ctx.activeOrgId || '').trim();
  const statusMap = loadedStatusMap || await dependencies.sessionStatusPolicyService.getStatusMap(activeOrgId, { includeInactive: true });
  const studentToPersonMap = new Map(ctx.studentToPersonMap);
  if (studentPersonId) studentToPersonMap.set(toPublicId(period.studentId), toPublicId(studentPersonId));
  const personId = applicabilityService.resolveStudentPersonId(period, studentToPersonMap);

  const listed = alignmentService.listSessionsInWindow({
    sessions,
    startDate: enrollmentStartDate,
    endDate: effectiveEndDate,
    statusMap
  });
  const occupied = alignmentService.resolveOccupiedSessionIdsFromSessions(sessions, { excludePersonId: personId });
  const excluded = applicabilityService.getEnrollmentExcludedSessionIds(period);
  const candidates = listed.countableSessions.filter(({ sessionId }) => (
    sessionId && !occupied.has(sessionId) && !excluded.has(sessionId)
  ));
  const sessionById = new Map(
    (Array.isArray(sessions) ? sessions : []).map((row) => [sessionIdentity(row), row])
  );
  const applicability = applicabilityService.resolveRollingEnrollmentApplicability({
    sessions: candidates.map(({ sessionId }) => sessionById.get(sessionId)),
    periodRows: [period],
    studentToPersonMap,
    allowedStatuses: OPEN_STATUSES
  });
  const eligible = personId ? candidates.filter((row) => (
    applicabilityService.getApplicabilityState(applicability.stateByKey, personId, row)?.expected === true
  )) : candidates;

  const hourTarget = applicabilityService.normalizeTargetHours(period?.targetHours);
  const sessionTarget = applicabilityService.normalizeTargetSessionCount(period?.targetSessionCount);
  const allocation = hourTarget || sessionTarget ? alignmentService.computeOneOnOneUnmarkSessionIdsForCap({
    sessions: eligible.map(({ sessionId }) => sessionById.get(sessionId)),
    startDate: enrollmentStartDate,
    endDate: effectiveEndDate,
    targetHours: hourTarget,
    targetSessionCount: sessionTarget,
    statusMap,
    occupiedSessionIds: occupied
  }) : null;
  const allocatedIds = allocation ? new Set(allocation.sessionIds) : null;
  const sessionsInScope = eligible
    .filter(({ sessionId }) => !allocatedIds || allocatedIds.has(sessionId))
    .map(({ sessionId, date, startTime, endTime, status }) => ({ sessionId, date, startTime, endTime, status }));

  const firstSessionInScope = sessionsInScope[0] || null;
  const lastSessionInScope = sessionsInScope.length ? sessionsInScope[sessionsInScope.length - 1] : null;
  const summary = applicability.summariesByPeriodId.get(toPublicId(period.id));

  return {
    enrollmentStartDate,
    enrollmentEndDate,
    firstSessionInScope,
    lastSessionInScope,
    sessionsInScope,
    sessionIdsInScope: sessionsInScope.map((row) => row.sessionId).filter(Boolean),
    targetSessionCount: sessionTarget || null,
    targetHours: hourTarget || null,
    consumedCount: summary?.consumedCount ?? null,
    consumedHours: summary?.consumedHours ?? null,
    mayNeedMoreSessions: Boolean(allocation?.gapCount || allocation?.gapHours),
    allocationWarnings: allocation?.warnings || []
  };
}

async function studentDisplayLabel(ctx, studentId, studentPersonId, reqUser, accessContext) {
  const { formatPersonName, buildPersonByIdMap } = dependencies.schoolPersonAccessService;
  const student = ctx.studentRows?.find((row) => idsEqual(row?.id, studentId));
  const personId = toPublicId(studentPersonId || student?.personId);
  let person = ctx.personById?.get(personId);
  if (!person && personId) {
    const people = await buildPersonByIdMap({ reqUser, personIds: [personId] }).catch(() => new Map());
    person = people.get(personId);
  }
  const linkedName = formatPersonName(person);
  if (linkedName && !idsEqual(linkedName, studentId) && !idsEqual(linkedName, personId)) return linkedName;
  const legacy = student || await dependencies.schoolDataService.getDataById('students', studentId, reqUser, accessContext).catch(() => null);
  const legacyName = formatPersonName(legacy);
  return legacyName && !idsEqual(legacyName, studentId) && !idsEqual(legacyName, personId)
    ? legacyName : 'Student name unavailable';
}

async function buildEnrollmentScopePayload({
  classId,
  sessionId,
  reqUser,
  accessContext
} = {}) {
  const ctx = await loadSessionBundle({ classId, sessionId, reqUser, accessContext });
  const enrollment = await resolveStudentAndPeriod({
    ctx,
    session: ctx.session,
    reqUser,
    accessContext
  });
  return describeEnrollment(ctx, enrollment, { reqUser, accessContext });
}

function resolveScheduleDefaults(ctx, scope) {
  const defaults = dependencies.rollingEnrollmentSessionAlignmentService.extractScheduleDefaults(ctx.classData);
  const first = scope.firstSessionInScope || mapSessionRow(ctx.session);
  const weekdays = defaults.daysOfWeek.length ? defaults.daysOfWeek : [...new Set(
    scope.sessionsInScope.map(({ date }) => new Date(`${date}T00:00:00Z`).getUTCDay())
  )];
  const startTime = sessionStart(first) || defaults.startTime;
  const endTime = sessionEnd(first) || defaults.endTime;
  const duration = clockMinutes(endTime) - clockMinutes(startTime);
  return {
    startTime,
    durationMinutes: duration > 0 ? duration : 60,
    weekdays: weekdays.length ? weekdays : [new Date(`${scope.enrollmentStartDate}T00:00:00Z`).getUTCDay()]
  };
}

async function describeEnrollment(ctx, { studentId, studentPersonId, period }, { reqUser, accessContext, statusMap } = {}) {
  let scope = await buildEnrollmentScope({
    ctx,
    period,
    studentPersonId,
    sessions: ctx.sessions,
    statusMap
  });
  const clickedSessionId = sessionIdentity(ctx.session);
  const applicabilityService = dependencies.classEnrollmentSessionApplicabilityService;
  const excludedForPeriod = applicabilityService.getEnrollmentExcludedSessionIds(period);
  if (clickedSessionId
    && !scope.sessionIdsInScope.includes(clickedSessionId)
    && !excludedForPeriod.has(clickedSessionId)) {
    const anchorRow = {
      sessionId: clickedSessionId,
      date: sessionDate(ctx.session),
      startTime: sessionStart(ctx.session),
      endTime: sessionEnd(ctx.session),
      status: String(ctx.session?.status || 'scheduled').trim()
    };
    const merged = [...scope.sessionsInScope, anchorRow].sort((a, b) => {
      const dateCmp = String(a.date || '').localeCompare(String(b.date || ''));
      if (dateCmp !== 0) return dateCmp;
      return String(a.startTime || '').localeCompare(String(b.startTime || ''));
    });
    scope = {
      ...scope,
      sessionsInScope: merged,
      sessionIdsInScope: merged.map((row) => row.sessionId).filter(Boolean),
      firstSessionInScope: merged[0] || scope.firstSessionInScope,
      lastSessionInScope: merged.length ? merged[merged.length - 1] : scope.lastSessionInScope
    };
  }
  const clickedInScope = scope.sessionIdsInScope.includes(clickedSessionId);

  const teacherMeta = scheduleMoveSessionsService.resolveTargetTeacher(ctx.classData);
  let teacherName = String(teacherMeta.teacherName || '').trim();
  if (!teacherName && teacherMeta.teacherId) {
    try {
      const person = await dependencies.schoolDataService.getDataById('persons', teacherMeta.teacherId, reqUser, accessContext);
      teacherName = String(person?.displayName || person?.name || '').trim();
    } catch (_) {
      teacherName = teacherMeta.teacherId;
    }
  }

  const transferClassPickerProgramId = scheduleMoveSessionsService.resolveEffectiveEnrollmentProgramForTargetClass(
    period,
    ctx.classData
  ) || toPublicId(period?.programId);
  const enrollmentProgramLabel = await resolveEnrollmentProgramDisplayLabel(
    period?.programId,
    ctx.classData,
    reqUser,
    accessContext
  );
  const transferClassPickerProgramLabel = idsEqual(transferClassPickerProgramId, period?.programId)
    ? enrollmentProgramLabel
    : await resolveEnrollmentProgramDisplayLabel(
      transferClassPickerProgramId,
      ctx.classData,
      reqUser,
      accessContext
    );
  const sourceClassAllowedProgramLabels = collectSourceClassAllowedProgramLabels(ctx.classData);

  return {
    classId: toPublicId(ctx.classData.id),
    classTitle: String(ctx.classData?.title || ctx.classData.id || '').trim(),
    teacherName,
    sessionId: clickedSessionId,
    sessionDate: sessionDate(ctx.session),
    sessionStart: sessionStart(ctx.session),
    sessionEnd: sessionEnd(ctx.session),
    studentId: toPublicId(studentId),
    studentLabel: await studentDisplayLabel(ctx, studentId, studentPersonId, reqUser, accessContext),
    periodId: toPublicId(period.id),
    enrollmentProgramId: toPublicId(period?.programId),
    enrollmentProgramLabel,
    transferClassPickerProgramId,
    transferClassPickerProgramLabel,
    sourceClassAllowedProgramLabels,
    enrollmentTermId: toPublicId(period?.termId),
    transferClassPickerTermId: toPublicId(period?.termId),
    enrollmentStatus: String(period?.status || '').trim(),
    enrollmentStartDate: scope.enrollmentStartDate,
    enrollmentEndDate: scope.enrollmentEndDate,
    cycleStartDate: normalizeDateOnly(ctx.classData.cycleStartDate),
    cycleEndDate: normalizeDateOnly(ctx.classData.cycleEndDate),
    scheduleDefaults: resolveScheduleDefaults(ctx, scope),
    targetSessionCount: scope.targetSessionCount,
    targetHours: scope.targetHours,
    consumedCount: scope.consumedCount,
    consumedHours: scope.consumedHours,
    firstSessionInScope: scope.firstSessionInScope,
    lastSessionInScope: scope.lastSessionInScope,
    sessionsInScope: scope.sessionsInScope,
    sessionIdsInScope: scope.sessionIdsInScope,
    clickedSessionInScope: clickedInScope,
    mayNeedMoreSessions: scope.mayNeedMoreSessions,
    scopeWarnings: scope.allocationWarnings
  };
}


function clockMinutes(value) {
  const match = /^(\d{1,2}):(\d{2})(?::00)?$/.exec(String(value || '').trim());
  if (!match || Number(match[1]) > 23 || Number(match[2]) > 59) return NaN;
  return Number(match[1]) * 60 + Number(match[2]);
}

function formatClock(minutes) {
  return [Math.floor(minutes / 60), minutes % 60].map((part) => String(part).padStart(2, '0')).join(':');
}

function normalizeTransferStartTime(value) {
  const minutes = clockMinutes(value);
  if (!Number.isFinite(minutes)) return '';
  return formatClock(minutes);
}

function normalizeSettings({ newStartDate, startTime, durationMinutes, weekdays, cap, skipHolidays }) {
  const startDate = normalizeDateOnly(newStartDate);
  const start = clockMinutes(startTime);
  const duration = Number(durationMinutes);
  const days = Array.isArray(weekdays) ? [...new Set(weekdays)].sort() : [];
  const endDate = cap?.type === 'date' ? normalizeDateOnly(cap.value) : '';
  const targetSessionCount = cap?.type === 'sessions' ? Number(cap.value) : 0;
  const targetHours = cap?.type === 'hours' ? Number(cap.value) : 0;
  if (!startDate) throw new Error('Enter a valid enrollment start date.');
  if (!Number.isFinite(start) || !Number.isInteger(duration) || duration <= 0 || start + duration >= 1440) {
    throw new Error('Enter a valid start time and duration that end on the same day.');
  }
  if (!days.length || days.some((day) => !Number.isInteger(day) || day < 0 || day > 6)) {
    throw new Error('Select at least one weekday.');
  }
  if (cap?.type === 'hours') {
    throw new Error('Hour-based enrollment caps are not supported here. Use a session count or through date.');
  }
  const validCap = (cap?.type === 'date' && endDate >= startDate)
    || (cap?.type === 'sessions' && Number.isSafeInteger(targetSessionCount) && targetSessionCount > 0);
  if (!validCap) throw new Error('Select an end date on or after the start date or a positive session count.');
  return {
    startDate,
    startTime: formatClock(start),
    endTime: formatClock(start + duration),
    durationMinutes: duration,
    weekdays: days,
    endDate,
    targetSessionCount,
    targetHours,
    skipHolidays: skipHolidays !== false
  };
}

function compareSessions(left, right) {
  return sessionDate(left).localeCompare(sessionDate(right))
    || sessionStart(left).localeCompare(sessionStart(right))
    || sessionIdentity(left).localeCompare(sessionIdentity(right));
}

function describeSession(session) {
  return { ...mapSessionRow(session), status: String(session?.status || 'scheduled').trim() };
}

function findEnrollmentSessions(ctx, enrollment, scope, statusMap) {
  const { period, periods, studentId, studentPersonId } = enrollment;
  const applicability = dependencies.classEnrollmentSessionApplicabilityService;
  const excluded = applicability.getEnrollmentExcludedSessionIds(period);
  const occupied = dependencies.rollingEnrollmentSessionAlignmentService.resolveOccupiedSessionIdsFromSessions(
    ctx.sessions, { excludePersonId: studentPersonId }
  );
  const allocated = new Set(scope.sessionIdsInScope);
  const capped = Boolean(scope.targetSessionCount || scope.targetHours);
  const capEnd = capped ? scope.lastSessionInScope?.date : applicability.periodEffectiveEndDate(period);
  const otherPeriods = periods.filter((row) => (
    !idsEqual(row.id, period.id) && OPEN_STATUSES.has(String(row.status || '').trim().toLowerCase())
  ));
  const review = new Map();
  const adjustable = [];
  const ambiguous = [];
  for (const session of [...ctx.sessions].sort(compareSessions)) {
    const id = sessionIdentity(session);
    const date = sessionDate(session);
    if (!id || !date || !applicability.periodCoversSession(period, session)) continue;
    const studentRoster = (Array.isArray(session.roster) ? session.roster : []).find((row) => (
      idsEqual(row?.personId, studentPersonId) || idsEqual(row?.studentId, studentId)
    ));
    const otherCoverage = otherPeriods.filter((row) => applicability.periodCoversSession(row, session));
    const positivelyLinked = Boolean(studentRoster) && !otherCoverage.some((row) => idsEqual(row.studentId, studentId));
    const makeup = session?.makeup?.isMakeup === true
      || dependencies.sessionStatusPolicyService.isMakeUpRequiredByMap(statusMap, session);
    const outsideAttendance = dependencies.sessionStatusPolicyService.shouldExcludeFromAttendanceByMap(statusMap, session);
    const solePeriodWithinCap = Boolean(capEnd && date <= capEnd && !otherCoverage.length && !occupied.has(id));
    const belongs = allocated.has(id) || positivelyLinked || (solePeriodWithinCap && (outsideAttendance || makeup));
    if (!belongs) continue;
    review.set(id, session);
    const inAllocatedScope = allocated.has(id);
    const sharedRosterConflict = occupied.has(id);
    const dateOverlapConflict = otherCoverage.length && !positivelyLinked && !inAllocatedScope;
    if (sharedRosterConflict || dateOverlapConflict) {
      ambiguous.push(session);
      continue;
    }
    const attendance = String(studentRoster?.attendanceStatus || studentRoster?.attendance || '').trim().toLowerCase();
    if (!excluded.has(id) && attendance !== 'not_applicable') adjustable.push(session);
  }
  for (const original of [...review.values()]) {
    for (const child of makeupSessionAllocationService.findDirectChildMakeupSessions(
      ctx.sessions, ctx.classData.id, sessionIdentity(original)
    )) {
      review.set(sessionIdentity(child), child);
    }
  }
  return { adjustable, review: [...review.values()].sort(compareSessions), ambiguous, otherPeriods };
}

async function inspectEnrollmentBlockers({ ctx, sessions, statusMap, reqUser, accessContext }) {
  const classId = toPublicId(ctx.classData.id);
  const query = { classId__eq: classId };
  const types = ['reportAssignments', 'reportInstances', 'sessionStudentCases', 'bookCoveringReports'];
  const [assignments, instances, cases, bookReports] = sessions.length
    ? await Promise.all(types.map((type) => dependencies.schoolDataService.fetchAllData(type, query, reqUser, accessContext)))
    : [[], [], [], []];
  const prefetched = new Map();
  const blockers = [];
  const activityCodes = dependencies.sessionManagementService.ACTIVITY_BLOCKER_CODES;

  for (const session of sessions) {
    const row = describeSession(session);
    const bookCoveringReport = bookCoveringReportService.findReportForSessionFromOrgRows({
      classData: ctx.classData,
      session: { ...session, sessionId: row.sessionId },
      orgRows: bookReports,
      reqUser
    });
    const records = { assignments, instances, cases, bookCoveringReport };
    prefetched.set(row.sessionId, records);
    const activity = await dependencies.sessionManagementService.inspectSessionActivity({
      classId, sessionId: row.sessionId, session, classData: ctx.classData, reqUser, accessContext, prefetched: records
    });
    const reportAssigned = assignments.some((assignment) => getEffectiveTargetRows(assignment).some(
      (target) => idsEqual(target.sessionId, row.sessionId)
    ));
    const entries = activity.blockers.filter(({ code }) => code !== activityCodes.SESSION_ATTENDANCE_MARKED && code !== activityCodes.SESSION_NOTES);
    if (reportAssigned && !entries.some(({ code }) => code === activityCodes.REPORT_ASSIGNMENT)) {
      entries.push({ code: activityCodes.REPORT_ASSIGNMENT, label: 'Report assignments' });
    }
    entries.forEach(({ code, label }) => blockers.push({
      ...row, code, message: 'Resolve the attached records in Session Manager (' + label.toLowerCase() + ').'
    }));
    const hasMakeup = makeupSessionAllocationService.findDirectChildMakeupSessions(ctx.sessions, classId, row.sessionId).length > 0;
    if (session?.makeup?.isMakeup === true || hasMakeup || dependencies.sessionStatusPolicyService.isMakeUpRequiredByMap(statusMap, session)) {
      blockers.push({ ...row, code: 'MAKEUP_DEPENDENCY', message: 'This session has a make-up requirement or is linked to a make-up session. Resolve it in Session Manager.' });
    }
    if (schoolDependencyService.isSessionTimesheetApprovedLock(session)) {
      const timesheet = toPublicId(session.lockedTimesheetId);
      blockers.push({
        ...row, code: 'TIMESHEET_APPROVED_LOCK',
        message: 'This session is locked by an approved timesheet. Resolve the lock in Timesheets.',
        timesheetId: timesheet
      });
    }
  }
  return { blockers, prefetched };
}

function countableAfterAdjustment(session, statusMap) {
  const statusPolicy = dependencies.sessionStatusPolicyService;
  return !statusPolicy.isMakeUpRequiredByMap(statusMap, session)
    && !statusPolicy.shouldExcludeFromAttendanceByMap(statusMap, session);
}

function buildSessionChanges({ ctx, adjustable, review, settings, generated, statusMap }) {
  const actions = [];
  const scheduled = [];
  let count = 0;
  let minutes = 0;
  let allocatedHours = 0;
  const applicability = dependencies.classEnrollmentSessionApplicabilityService;
  const meetsCap = () => (settings.targetSessionCount > 0 && count >= settings.targetSessionCount)
    || (settings.targetHours > 0 && allocatedHours >= settings.targetHours);
  for (const slot of generated) {
    if (meetsCap()) break;
    const old = adjustable[scheduled.length];
    const next = old ? {
      ...old, date: slot.date, startTime: slot.startTime, endTime: slot.endTime, durationHours: slot.durationHours
    } : {
      ...slot, sessionId: sessionIdService.buildNextSessionId(ctx.classData.id, [...ctx.sessions, ...scheduled])
    };
    const before = old ? describeSession(old) : null;
    const after = describeSession(next);
    const sameSlot = before && ['date', 'startTime', 'endTime'].every((key) => before[key] === after[key])
      && applicability.resolveSessionDurationHours(old) === slot.durationHours;
    actions.push({ action: !before ? 'add' : sameSlot ? 'keep' : 'reschedule', before, after });
    scheduled.push(sameSlot ? old : next);
    if (countableAfterAdjustment(next, statusMap)) {
      count += 1;
      minutes += settings.durationMinutes;
      allocatedHours = applicability.roundTargetHours(allocatedHours + slot.durationHours);
    }
  }
  for (const old of adjustable.slice(scheduled.length)) {
    actions.push({ action: 'delete', before: describeSession(old), after: null });
  }
  const replacedIds = new Set(adjustable.map(sessionIdentity));
  for (const old of review.filter((row) => !replacedIds.has(sessionIdentity(row)))) {
    actions.push({ action: 'keep', before: describeSession(old), after: describeSession(old) });
  }
  const otherSessions = ctx.sessions.filter((row) => !replacedIds.has(sessionIdentity(row)));
  return {
    actions,
    scheduled,
    nextSessions: [...otherSessions, ...scheduled].sort(compareSessions),
    otherSessions,
    plannedCount: count,
    plannedHours: Math.round(minutes / 60 * 100) / 100,
    sufficient: Boolean(settings.endDate) || meetsCap()
  };
}

async function prepareShiftStart(input) {
  const { classId, periodId, anchorSessionId, reqUser, accessContext, canDeleteSessions } = input;
  const settings = normalizeSettings(input);
  const ctx = await loadSessionBundle({ classId, sessionId: anchorSessionId, reqUser, accessContext });
  const enrollment = await resolveStudentAndPeriod({ ctx, session: ctx.session, reqUser, accessContext });
  const { period, studentPersonId, studentId } = enrollment;
  if (!idsEqual(period.id, periodId) || !studentPersonId) throw new Error('The student and enrollment must match the selected session.');
  const statusMap = await dependencies.sessionStatusPolicyService.getStatusMap(ctx.activeOrgId, { includeInactive: true });
  const scope = await buildEnrollmentScope({ ctx, period, studentPersonId, sessions: ctx.sessions, statusMap });
  const current = findEnrollmentSessions(ctx, enrollment, scope, statusMap);
  const { blockers, prefetched } = await inspectEnrollmentBlockers({
    ctx, sessions: current.review, statusMap, reqUser, accessContext
  });
  current.ambiguous.forEach((row) => blockers.push({
    ...describeSession(row), code: 'OWNERSHIP_CONFLICT', message: 'This session is shared with another enrollment. Resolve its enrollment before continuing.'
  }));
  if (ctx.sessions.some((row) => !sessionIdService.resolveSessionId(row)) || sessionIdService.findDuplicateSessionIds(ctx.sessions).length) {
    blockers.push({ code: 'SESSION_IDS', message: 'Resolve missing or duplicate session IDs in this class before applying changes.' });
  }
  const cycleStart = normalizeDateOnly(ctx.classData.cycleStartDate);
  const cycleEnd = normalizeDateOnly(ctx.classData.cycleEndDate);
  if (!cycleStart || settings.startDate < cycleStart || (cycleEnd && (settings.startDate > cycleEnd || settings.endDate > cycleEnd))) {
    blockers.push({ code: 'CYCLE_WINDOW', message: 'The new enrollment dates must be within the class cycle.' });
  }
  const preview = {
    canContinue: false,
    blockers,
    currentStartDate: normalizeDateOnly(period.startDate),
    newStartDate: settings.startDate,
    proposedEndDate: settings.endDate,
    actions: [],
    previewHash: ''
  };
  if (blockers.some(({ code }) => code === 'CYCLE_WINDOW')) return { preview };

  const holidayRows = settings.skipHolidays
    ? await dependencies.schoolDataService.fetchAllData('holidays', {}, reqUser, accessContext)
    : [];
  const holidayDates = collectHolidayDateStrings(holidayRows);
  const needed = (settings.targetSessionCount || Math.ceil(settings.targetHours * 60 / settings.durationMinutes))
    + current.adjustable.length + holidayDates.length + (ctx.classData.schedule?.current?.exceptionDates?.length || 0);
  const through = settings.endDate || cycleEnd || scheduleMoveSessionsService.addDaysIso(settings.startDate, needed * 7);
  if (!normalizeDateOnly(through)) throw new Error('The selected cap cannot fit in the enrollment calendar.');
  const generated = dependencies.rollingEnrollmentSessionAlignmentService.generateBatchSessionRows({
    classData: ctx.classData,
    batchSpec: {
      startDate: settings.startDate, endDate: through, daysOfWeek: settings.weekdays,
      startTime: settings.startTime, endTime: settings.endTime, exceptionDates: holidayDates
    }
  });
  const changes = buildSessionChanges({ ctx, ...current, settings, generated, statusMap });
  preview.actions = changes.actions;
  preview.proposedEndDate = settings.endDate || changes.scheduled.at(-1)?.date || '';
  preview.plannedCount = changes.plannedCount;
  preview.plannedHours = changes.plannedHours;
  if (!changes.sufficient || !changes.scheduled.length) {
    blockers.push({ code: 'INSUFFICIENT_SLOTS', message: 'The selected weekdays and dates do not provide enough sessions for the new cap.' });
  }

  const applicabilityForOverlap = dependencies.classEnrollmentSessionApplicabilityService;
  const otherPeriod = current.otherPeriods.find((row) => {
    if (!preview.proposedEndDate) return false;
    const datesOverlap = normalizeDateOnly(row.startDate) <= preview.proposedEndDate
      && applicabilityForOverlap.periodEffectiveEndDate(row) >= settings.startDate;
    if (!datesOverlap) return false;
    if (idsEqual(row.studentId, period.studentId)) return true;
    if (dependencies.classSessionCapacityService.isRollingCapacityOneClass(ctx.classData)) {
      return false;
    }
    return true;
  });
  if (otherPeriod) blockers.push({
    code: 'OVERLAPPING_ENROLLMENT', message: 'The new dates overlap another enrollment in this one-on-one class.'
  });

  const operations = changes.actions.filter(({ action }) => action !== 'keep');
  const deleting = operations.some(({ action }) => action === 'delete');
  if (deleting && canDeleteSessions !== true) {
    blockers.push({ code: 'DELETE_PERMISSION', message: 'This change requires permission to delete sessions.' });
  }
  if (!blockers.length) {
    const byId = new Map(ctx.sessions.map((row) => [sessionIdentity(row), row]));
    for (const change of operations.filter(({ before }) => before)) {
      const session = byId.get(change.before.sessionId);
      const check = {
        classId: ctx.classData.id, sessionId: change.before.sessionId, session, classData: ctx.classData,
        allSessions: ctx.sessions, reqUser, accessContext, source: 'session_manager', statusMap,
        prefetched: prefetched.get(change.before.sessionId)
      };
      try {
        if (change.action === 'delete') {
          await dependencies.sessionManagementService.assertSessionCanDeleteOrThrow(check);
        } else {
          await dependencies.sessionManagementService.assertSessionScheduleUpdateAllowed({
            ...check, proposedChanges: change.after
          });
        }
      } catch (error) {
        blockers.push({ ...change.before, code: error.code || 'SESSION_PROTECTED', message: error.message });
      }
    }
  }
  if (!blockers.length && changes.scheduled.length) {
    const overlapping = changes.scheduled.find((row) => (
      dependencies.rollingEnrollmentSessionAlignmentService.findOverlappingClassSession(changes.otherSessions, row)
    ));
    if (overlapping) blockers.push({
      ...describeSession(overlapping), code: 'CLASS_CONFLICT', message: 'A proposed session overlaps another session in this class.'
    });
    if (!blockers.length && operations.some(({ after }) => after)) {
      const changedIds = new Set(operations.map(({ after }) => after?.sessionId).filter(Boolean));
      const proposedSessions = changes.scheduled.filter((row) => changedIds.has(sessionIdentity(row)));
      const defaultTeacherId = dependencies.rollingEnrollmentSessionAlignmentService.resolveDefaultTeacherFromClass(ctx.classData).teacherId;
      const sameTeacher = proposedSessions.every((row) => (
        (!row.delivery?.deliveredBy || idsEqual(row.delivery.deliveredBy, defaultTeacherId)) && !row.delivery?.coTeachers?.length
      ));
      const result = await dependencies.sessionConflictDetectionService.evaluateEnrollmentGapBatchConflicts({
        classData: ctx.classData,
        proposedSessions,
        teacherId: sameTeacher ? defaultTeacherId : '',
        enrollingStudentId: studentId,
        reqUser
      });
      for (const conflict of result.allConflicts || []) {
        blockers.push({
          code: 'SCHEDULE_CONFLICT', date: conflict.date || conflict.sessionDate,
          message: conflict.message || ['A proposed session has a scheduling conflict', conflict.conflictClass, conflict.existTime]
            .filter(Boolean).join(' · ')
        });
      }
    }
  }
  const patch = {
    startDate: settings.startDate,
    endDate: settings.endDate,
    ...dependencies.classEnrollmentSessionApplicabilityService.sanitizeSessionCapFields({
      targetSessionCount: settings.targetSessionCount,
      targetHours: settings.targetHours,
      sessionCountPolicy: period.sessionCountPolicy
    })
  };
  if (!blockers.length) {
    preview.canContinue = true;
    preview.previewHash = buildPreviewHash({ classId, period, settings, sessions: ctx.sessions, actions: changes.actions });
  }
  return { preview, ctx, enrollment, changes, patch, statusMap };
}

async function buildShiftStartPreview(input = {}) {
  return (await prepareShiftStart(input)).preview;
}

function adjustmentError(message, statusCode = 409, preview) {
  return Object.assign(new Error(message), { statusCode, preview });
}

const periodScheduleFields = [
  'startDate', 'endDate', 'targetSessionCount', 'targetHours', 'sessionCountPolicy',
  'completionDate', 'completionSessionId', 'completionReason'
];

function expectedPeriodFields(period) {
  return Object.fromEntries([...periodScheduleFields, 'status', 'audit', 'plannedNotApplicableSessionIds',
    'enrollmentSessionMarks', 'enrollmentHoldPeriods'].map((field) => [field, period[field]]));
}

async function applyShiftStart(input = {}) {
  const { reqUser, accessContext, confirmed, previewHash } = input;
  const key = toPublicId(input.classId);
  if (applyingClasses.has(key)) throw adjustmentError('An enrollment adjustment is already being saved for this class.');
  applyingClasses.add(key);
  try {
    const { preview, ctx, enrollment, changes, patch, statusMap } = await prepareShiftStart(input);
    if (!preview.canContinue) throw adjustmentError('Resolve the listed blockers, then preview the changes again.', 409, preview);
    if (confirmed !== true || !previewHash || previewHash !== preview.previewHash) {
      throw adjustmentError('Review the latest preview and approve the complete session list before applying.', 409, preview);
    }
    const { period } = enrollment;
    const data = dependencies.schoolDataService;
    const periods = dependencies.classEnrollmentPeriodService;
    const updated = { ...period, ...patch };
    const freshScope = await describeEnrollment(
      { ...ctx, sessions: changes.nextSessions, session: changes.scheduled[0] },
      { ...enrollment, period: updated },
      { reqUser, accessContext, statusMap }
    );

    const [liveSessions, livePeriods] = await Promise.all([
      data.getClassSessions(key, reqUser, accessContext),
      data.getClassEnrollmentPeriodsByClassId(key, reqUser, { accessContext })
    ]);
    if (buildPreviewHash(liveSessions) !== buildPreviewHash(ctx.sessions) || buildPreviewHash(livePeriods) !== buildPreviewHash(enrollment.periods)) {
      throw adjustmentError('The enrollment or schedule changed. Run Preview again before applying.');
    }

    const sessionsChanged = changes.actions.some(({ action }) => action !== 'keep');
    let savedSessions;
    try {
      if (sessionsChanged) {
        savedSessions = await data.saveClassSessions(key, changes.nextSessions, reqUser, accessContext, {
          expectedCurrentFields: { sessions: ctx.sessions },
          preserveSessionIds: true
        });
      }
      await periods.updatePeriod(period.id, patch, reqUser, { accessContext, expectedCurrentFields: expectedPeriodFields(period) });
    } catch (error) {
      if (error.code === 'SCHOOL_WRITE_CONFLICT' && sessionsChanged && !savedSessions) throw error;
      try {
        const afterFailure = await data.getClassSessions(key, reqUser, accessContext);
        if (sessionsChanged && buildPreviewHash(afterFailure) === buildPreviewHash(savedSessions || changes.nextSessions)) {
          await data.saveClassSessions(key, ctx.sessions, reqUser, accessContext, {
            expectedCurrentFields: { sessions: afterFailure },
            preserveSessionIds: true
          });
        } else if (sessionsChanged && buildPreviewHash(afterFailure) !== buildPreviewHash(ctx.sessions)) {
          throw new Error('The session ledger changed during the save.');
        }
        if (error.code !== 'SCHOOL_WRITE_CONFLICT') {
          const afterPeriods = await data.getClassEnrollmentPeriodsByClassId(key, reqUser, { accessContext });
          const savedPeriod = afterPeriods.find((row) => idsEqual(row.id, period.id));
          const matches = (left, right) => periodScheduleFields.every((field) => String(left?.[field] ?? '') === String(right?.[field] ?? ''));
          if (savedPeriod && !matches(savedPeriod, period)) {
            if (!matches(savedPeriod, updated)) throw new Error('The enrollment changed during the save.');
            const previous = Object.fromEntries(periodScheduleFields.map((field) => [field, period[field] ?? (field.startsWith('target') ? 0 : '')]));
            await periods.updatePeriod(period.id, previous, reqUser, {
              accessContext, expectedCurrentFields: expectedPeriodFields(savedPeriod), skipCyclePolicyCheck: true
            });
          }
        }
      } catch (rollbackError) {
        console.error('Enrollment adjustment rollback needs review', { classId: key, periodId: period.id, error, rollbackError });
        throw adjustmentError('The save was interrupted and could not be fully rolled back. Reload the class and review the enrollment and sessions before retrying.', 500);
      }
      throw error;
    }

    const warnings = [];
    try {
      await dependencies.schoolIndexService.rebuildIndexesForClass(key);
    } catch (error) {
      console.error('Enrollment adjustment index refresh failed', { classId: key, error });
      warnings.push('The enrollment and sessions were saved. The schedule index could not be refreshed.');
    }
    return {
      periodId: toPublicId(period.id),
      newStartDate: patch.startDate,
      proposedEndDate: preview.proposedEndDate,
      scope: freshScope,
      warnings
    };
  } finally {
    applyingClasses.delete(key);
  }
}

function __setDependenciesForTest(nextDeps = {}) {
  Object.assign(dependencies, nextDeps);
}

function __resetDependenciesForTest() {
  dependencies = { ...defaultDependencies };
}

function resolveSessionStatusLabel(status, statusMap) {
  const key = String(status || 'scheduled').trim().toLowerCase();
  if (statusMap instanceof Map) {
    const meta = statusMap.get(key);
    if (meta?.label) return String(meta.label).trim();
    if (meta?.name) return String(meta.name).trim();
  }
  return key || 'scheduled';
}

function mergeSessionDeleteBlockers(existing = [], incoming = []) {
  const byCode = new Map();
  (Array.isArray(existing) ? existing : []).forEach((row) => {
    const code = String(row?.code || '').trim();
    if (code) byCode.set(code, row);
  });
  (Array.isArray(incoming) ? incoming : []).forEach((row) => {
    const code = String(row?.code || '').trim() || String(row?.label || '').trim();
    if (!code) return;
    if (!byCode.has(code)) byCode.set(code, row);
  });
  return [...byCode.values()];
}

async function prepareEnrollmentDelete(input = {}) {
  const {
    classId,
    sessionId,
    anchorSessionId,
    periodId,
    reqUser,
    accessContext,
    canDeleteSessions
  } = input;
  const anchorId = toPublicId(anchorSessionId || sessionId);
  const expectedPeriodId = toPublicId(periodId);
  const ctx = await loadSessionBundle({
    classId,
    sessionId: anchorId,
    reqUser,
    accessContext
  });
  const enrollment = await resolveStudentAndPeriod({
    ctx,
    session: ctx.session,
    reqUser,
    accessContext
  });
  const { period } = enrollment;
  if (!idsEqual(period.id, expectedPeriodId)) {
    throw new Error('The student and enrollment must match the selected session.');
  }
  const statusMap = await dependencies.sessionStatusPolicyService.getStatusMap(ctx.activeOrgId, { includeInactive: true });
  const scope = await buildEnrollmentScope({
    ctx,
    period: enrollment.period,
    studentPersonId: enrollment.studentPersonId,
    sessions: ctx.sessions,
    statusMap
  });
  const current = findEnrollmentSessions(ctx, enrollment, scope, statusMap);
  const enrollmentEligibility = await dependencies.classEnrollmentDeleteService.assessEnrollmentDeleteEligibility(
    period,
    ctx.classData,
    reqUser
  );

  const sessionRows = [];
  const ambiguousBlockers = [];
  current.ambiguous.forEach((session) => {
    ambiguousBlockers.push({
      ...describeSession(session),
      code: 'OWNERSHIP_CONFLICT',
      message: 'This session is shared with another enrollment. Resolve its enrollment before continuing.'
    });
  });

  const inspectResult = await inspectEnrollmentBlockers({
    ctx,
    sessions: current.review,
    statusMap,
    reqUser,
    accessContext
  });
  const inspectBySessionId = new Map();
  (inspectResult.blockers || []).forEach((row) => {
    const sid = toPublicId(row.sessionId);
    if (!sid) return;
    const list = inspectBySessionId.get(sid) || [];
    list.push({
      code: row.code,
      label: row.message || row.code,
      count: 1,
      detail: row.message || ''
    });
    inspectBySessionId.set(sid, list);
  });

  const deleteTargets = current.review.map((session) => ({
    sessionId: sessionIdentity(session),
    sessionDate: sessionDate(session)
  })).filter((row) => row.sessionId);

  const sessionDeletePlan = deleteTargets.length
    ? await dependencies.sessionManagementService.buildBulkSessionDeletePlan({
      classId: ctx.classData.id,
      targets: deleteTargets,
      reqUser,
      source: 'master_schedule',
      accessContext
    })
    : { classId: toPublicId(ctx.classData.id), deletable: [], blocked: [], summary: { selected: 0, deletable: 0, blocked: 0 } };

  const blockedBySessionId = new Map(
    (Array.isArray(sessionDeletePlan.blocked) ? sessionDeletePlan.blocked : []).map((row) => [
      toPublicId(row.sessionId),
      row.blockers || []
    ])
  );

  for (const session of current.review) {
    const row = describeSession(session);
    const statusKey = String(session?.status || 'scheduled').trim().toLowerCase();
    row.status = statusKey;
    row.statusLabel = resolveSessionStatusLabel(statusKey, statusMap);
    const blockers = [];
    if (statusKey !== 'scheduled') {
      blockers.push({
        code: 'SESSION_STATUS',
        label: 'Session status must be Scheduled',
        count: 1,
        detail: `Current status: ${row.statusLabel}`
      });
    }
    const deleteBlockers = blockedBySessionId.get(row.sessionId) || [];
    deleteBlockers.forEach((blocker) => blockers.push(blocker));
    const inspectBlockers = inspectBySessionId.get(row.sessionId) || [];
    blockers.push(...inspectBlockers);
    row.blockers = mergeSessionDeleteBlockers([], blockers);
    sessionRows.push(row);
  }

  const permissionBlockers = [];
  if (canDeleteSessions !== true) {
    permissionBlockers.push({
      code: 'DELETE_PERMISSION',
      message: 'You do not have permission to delete class sessions.'
    });
  }

  const enrollmentBlockers = [];
  if (!enrollmentEligibility.canDelete) {
    enrollmentBlockers.push({
      code: enrollmentEligibility.blockCode || 'ENROLLMENT_DELETE_BLOCKED',
      message: enrollmentEligibility.blockReason || 'This enrollment cannot be deleted.'
    });
  }

  const sessionBlocked = sessionRows.some((row) => (row.blockers || []).length > 0);
  const selectedCount = Number(sessionDeletePlan.summary?.selected || 0);
  const deletableCount = Number(sessionDeletePlan.summary?.deletable || 0);
  const blockedCount = Number(sessionDeletePlan.summary?.blocked || 0);
  const sessionsReadyForDelete = selectedCount === 0 || (blockedCount === 0 && deletableCount === selectedCount);
  const canDelete = !sessionBlocked
    && !ambiguousBlockers.length
    && !permissionBlockers.length
    && !enrollmentBlockers.length
    && enrollmentEligibility.canDelete === true
    && sessionsReadyForDelete;

  const preview = {
    canDelete,
    sessions: sessionRows,
    sessionDeletePlan,
    enrollmentEligibility,
    ambiguousBlockers,
    permissionBlockers,
    enrollmentBlockers,
    periodId: toPublicId(period.id),
    classId: toPublicId(ctx.classData.id),
    studentId: toPublicId(enrollment.studentId),
    previewHash: ''
  };
  if (canDelete) {
    preview.previewHash = buildPreviewHash({
      kind: 'enrollmentDelete',
      classId: preview.classId,
      periodId: preview.periodId,
      sessionIds: sessionRows.map((row) => row.sessionId).sort()
    });
  }
  return { preview, ctx, enrollment, current, deleteTargets };
}

async function buildEnrollmentDeletePreview(input = {}) {
  const { preview } = await prepareEnrollmentDelete(input);
  return preview;
}

async function voidEnrollmentPeriodForMasterScheduleDelete({ period, classData, reqUser }) {
  const periodId = toPublicId(period?.id);
  const currentStatus = String(period?.status || '').trim().toLowerCase();
  const postedTransactionIds = Array.isArray(period?.transactionSummary?.postedTransactionIds)
    ? period.transactionSummary.postedTransactionIds.map((id) => toPublicId(id)).filter(Boolean)
    : [];
  if (postedTransactionIds.length && currentStatus !== 'draft') {
    throw new Error('Posted enrollment transactions must be rolled back before deleting from Master Schedule.');
  }

  const academicEntryIds = await dependencies.registrationIntegrityService.discoverRollingClassEnrollmentLedgerEntryIds({
    periodId,
    classId: period?.classId,
    studentId: period?.studentId,
    reqUser
  });

  const financeSettlement = await dependencies.registrationFinanceLifecycleService.settleSummaryForVoid(
    period.transactionSummary,
    {
      registrationType: 'class',
      registrationId: periodId,
      orgId: classData.orgId,
      reason: `Class enrollment deleted from master schedule for period ${periodId}.`,
      options: { requestingUser: reqUser }
    }
  );
  if (financeSettlement.issues.length) {
    throw new Error(`Cannot delete this enrollment because financial reconciliation failed: ${financeSettlement.issues.join(' | ')}`);
  }
  if (academicEntryIds.length) {
    const academicRollback = await dependencies.registrationIntegrityService.rollbackRegistrationSideEffects({
      registrationId: periodId,
      transactionIds: [],
      academicEntryIds,
      reqUser,
      reason: `Class enrollment deleted from master schedule for period ${periodId}.`,
      reverseEventPrefix: 'CLSENRREV'
    });
    if (academicRollback.issues.length) {
      throw new Error(`Cannot delete this enrollment because academic reconciliation failed: ${academicRollback.issues.join(' | ')}`);
    }
  }

  const voidPatch = buildVoidPatch(period, reqUser, 'Enrollment deleted from Master Schedule adjust enrollment.');
  voidPatch.transactionSummary = financeSettlement.summary;
  await dependencies.schoolDataService.updateClassEnrollmentPeriod(periodId, voidPatch, reqUser);
  await dependencies.rollingEnrollmentSessionAlignmentService.purgePersonFromEnrollmentWindowRosters({
    classId: period?.classId || classData?.id,
    personId: period?.personId,
    startDate: period?.startDate,
    endDate: period?.endDate,
    reqUser
  });
  return { periodId, newStatus: 'void' };
}

async function applyEnrollmentDelete(input = {}) {
  const { reqUser, accessContext, previewHash, confirmed, canDeleteSessions } = input;
  const key = toPublicId(input.classId);
  if (applyingClasses.has(key)) {
    throw adjustmentError('An enrollment adjustment is already being saved for this class.');
  }
  applyingClasses.add(key);
  try {
    const { preview, ctx, enrollment, deleteTargets } = await prepareEnrollmentDelete(input);
    if (!preview.canDelete) {
      throw adjustmentError('Resolve the listed blockers before deleting this enrollment.', 409, preview);
    }
    if (confirmed !== true || !previewHash || previewHash !== preview.previewHash) {
      throw adjustmentError('Review the latest preview and confirm deletion before applying.', 409, preview);
    }
    if (canDeleteSessions !== true) {
      throw adjustmentError('You do not have permission to delete class sessions.', 403, preview);
    }

    const deleteResult = await dependencies.sessionManagementService.executeBulkSessionDelete({
      classId: key,
      targets: deleteTargets,
      reqUser,
      source: 'master_schedule',
      accessContext
    });
    const blocked = [
      ...(Array.isArray(deleteResult.blocked) ? deleteResult.blocked : []),
      ...(Array.isArray(deleteResult.skipped) ? deleteResult.skipped : [])
    ];
    if (blocked.length) {
      throw adjustmentError('One or more sessions could not be deleted. Reload and review blockers.', 409, preview);
    }
    const expectedCount = deleteTargets.length;
    const deletedCount = Number(deleteResult.deletedCount || (deleteResult.deleted || []).length || 0);
    if (expectedCount && deletedCount < expectedCount) {
      throw adjustmentError('Not all enrollment sessions were deleted. Reload the schedule and try again.', 409, preview);
    }

    const voidResult = await voidEnrollmentPeriodForMasterScheduleDelete({
      period: enrollment.period,
      classData: ctx.classData,
      reqUser
    });

    const warnings = [];
    try {
      await dependencies.schoolIndexService.rebuildIndexesForClass(key);
    } catch (error) {
      console.error('Enrollment delete index refresh failed', { classId: key, error });
      warnings.push('Sessions and enrollment were removed. The schedule index could not be refreshed.');
    }

    return {
      periodId: voidResult.periodId,
      removedEnrollment: true,
      enrollmentStatus: voidResult.newStatus,
      deletedSessions: deleteResult.deleted || [],
      deletedCount,
      warnings
    };
  } finally {
    applyingClasses.delete(key);
  }
}


function transferSessionsFromInput(input = {}) {
  return Array.isArray(input.sessions) ? input.sessions : [];
}

async function buildTransferPreview(input = {}) {
  const classId = toPublicId(input.classId);
  const targetClassId = toPublicId(input.targetClassId);
  const periodId = toPublicId(input.periodId);
  const targetEnrollmentStartDate = normalizeDateOnly(input.targetEnrollmentStartDate);
  if (!classId) throw adjustmentError('Source class is required.', 400);
  if (!targetClassId) throw adjustmentError('Target class is required.', 400);
  if (!periodId) throw adjustmentError('Enrollment period is required.', 400);
  if (!targetEnrollmentStartDate) throw adjustmentError('Move date is required.', 400);
  const startTime = normalizeTransferStartTime(input.startTime);
  if (!startTime) throw adjustmentError('Class start time is required.', 400);
  const sessionIds = dependencies.scheduleMoveSessionsService.parseSelectedSessionIds({
    sessions: transferSessionsFromInput(input)
  });
  if (!sessionIds.length) throw adjustmentError('Select at least one session to transfer.', 400);
  return dependencies.scheduleMoveSessionsService.buildMovePreview({
    classId,
    targetClassId,
    startTime,
    sessionIds,
    targetEnrollmentStartDate,
    scopedPeriodId: periodId,
    transferAnchorDate: targetEnrollmentStartDate,
    knownStudentLabel: String(input.studentLabel || '').trim(),
    reqUser: input.reqUser,
    accessContext: input.accessContext
  });
}

async function applyTransfer(input = {}) {
  const classId = toPublicId(input.classId);
  const targetClassId = toPublicId(input.targetClassId);
  const periodId = toPublicId(input.periodId);
  const targetEnrollmentStartDate = normalizeDateOnly(input.targetEnrollmentStartDate);
  const previewHash = String(input.previewHash || '').trim();
  if (!classId || !targetClassId || !periodId) {
    throw adjustmentError('Transfer request is missing required class or enrollment details.', 400);
  }
  if (!targetEnrollmentStartDate) throw adjustmentError('Move date is required.', 400);
  const startTime = normalizeTransferStartTime(input.startTime);
  if (!startTime) throw adjustmentError('Class start time is required.', 400);
  if (!previewHash) {
    throw adjustmentError('Review the latest preview and approve before applying.', 409);
  }
  const sessionIds = dependencies.scheduleMoveSessionsService.parseSelectedSessionIds({
    sessions: transferSessionsFromInput(input)
  });
  const { buildRollingEnrollmentEngineHooks } = require('../../controllers/school/classRollingEnrollmentController');
  return dependencies.scheduleMoveSessionsService.applyMoveSessions({
    classId,
    targetClassId,
    startTime,
    sessionIds,
    targetEnrollmentStartDate,
    scopedPeriodId: periodId,
    transferAnchorDate: targetEnrollmentStartDate,
    knownStudentLabel: String(input.studentLabel || '').trim(),
    previewHash,
    reqUser: input.reqUser,
    req: input.req,
    accessContext: input.accessContext,
    buildEngineHooks: buildRollingEnrollmentEngineHooks
  });
}

module.exports = {
  buildEnrollmentScopePayload,
  buildShiftStartPreview,
  applyShiftStart,
  buildEnrollmentDeletePreview,
  applyEnrollmentDelete,
  buildTransferPreview,
  applyTransfer,
  buildEnrollmentScope,
  __setDependenciesForTest,
  __resetDependenciesForTest
};
