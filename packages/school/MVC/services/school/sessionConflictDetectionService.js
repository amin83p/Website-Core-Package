const schoolDataService = require('./schoolDataService');
const schoolPersonAccessService = require('./schoolPersonAccessService');
const { requireCoreModule } = require('./schoolCoreContracts');
const sessionStatusPolicyService = require('./sessionStatusPolicyService');
const leaveRequestService = require('./leaveRequestService');
const activityService = require('./activityService');
const classEnrollmentReadService = require('./classEnrollmentReadService');
const classSessionCapacityService = require('./classSessionCapacityService');
const sessionDeliveryTeamService = require('./sessionDeliveryTeamService');
const schoolRepositories = require('../../repositories/school');

function resolveSessionMergeService() {
  return require('./sessionMergeService');
}

function resolveScheduleController() {
  return require('../../controllers/school/scheduleController');
}
const { idsEqual, toPublicId } = requireCoreModule('MVC/utils/idAdapter');
const reportAssignmentSessionUtils = requireCoreModule('MVC/utils/reportAssignmentSessionUtils');

function cleanPersonId(id) {
  return toPublicId(id);
}

function parseBoolean(value, fallback = false) {
  if (value === undefined || value === null || value === '') return fallback;
  if (typeof value === 'boolean') return value;
  const token = String(value).trim().toLowerCase();
  if (['1', 'true', 'yes', 'y', 'on'].includes(token)) return true;
  if (['0', 'false', 'no', 'n', 'off'].includes(token)) return false;
  return fallback;
}

function normalizeDateOnlyValue(value) {
  const token = String(value || '').trim();
  if (!token) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(token)) return token;
  const parsed = new Date(token);
  if (Number.isNaN(parsed.getTime())) return '';
  return parsed.toISOString().slice(0, 10);
}

function normalizeClockTime(value) {
  const token = String(value || '').trim();
  if (!token) return '';
  const match = token.match(/^(\d{1,2}):(\d{2})/);
  if (!match) return '';
  const hh = String(Math.max(0, Math.min(23, Number(match[1] || 0)))).padStart(2, '0');
  const mm = String(Math.max(0, Math.min(59, Number(match[2] || 0)))).padStart(2, '0');
  return `${hh}:${mm}`;
}

function resolveSessionTeacherId(sessionRow = {}, fallbackTeacherId = '') {
  return cleanPersonId(
    sessionRow?.delivery?.deliveredBy
    || sessionRow?.deliveredBy
    || sessionRow?.teacherId
    || sessionRow?.instructorId
    || fallbackTeacherId
  );
}

function resolveSessionDeliveryPersonIds(sessionRow = {}, fallbackTeacherId = '', teacherIdentityLookup = {}) {
  const rawIds = [...sessionDeliveryTeamService.getSessionDeliveryPersonIds(sessionRow)];
  if (!rawIds.length) {
    const fallback = cleanPersonId(fallbackTeacherId || resolveSessionTeacherId(sessionRow, fallbackTeacherId));
    if (fallback) rawIds.push(fallback);
  }
  const out = [];
  rawIds.forEach((rawId) => {
    const resolved = resolveTeacherPersonId(rawId, teacherIdentityLookup);
    if (!resolved) return;
    if (out.some((id) => idsEqual(id, resolved))) return;
    out.push(resolved);
  });
  return out;
}

function resolveDeliveryPersonDisplayName(sessionRow = {}, personId = '') {
  const normalizedPersonId = cleanPersonId(personId);
  if (!normalizedPersonId) return '';
  if (sessionDeliveryTeamService.isPersonSessionMainTeacher(sessionRow, normalizedPersonId)) {
    return String(sessionRow?.delivery?.deliveredByName || normalizedPersonId).trim() || normalizedPersonId;
  }
  const coTeacher = sessionDeliveryTeamService.findCoTeacherEntry(sessionRow, normalizedPersonId);
  if (coTeacher) {
    const role = String(coTeacher.roleLabel || 'Co-Teacher').trim() || 'Co-Teacher';
    const name = String(coTeacher.name || normalizedPersonId).trim() || normalizedPersonId;
    return `${name} (${role})`;
  }
  return normalizedPersonId;
}

function isSessionDeliveryConflictRelevantForPerson(sessionRow = {}, personId = '', teacherIdentityLookup = {}) {
  const teacherPersonMap = teacherIdentityLookup?.teacherToPerson instanceof Map
    ? teacherIdentityLookup.teacherToPerson
    : teacherIdentityLookup;
  return !sessionDeliveryTeamService.isPersonPreviousTeacher(sessionRow, personId, teacherPersonMap);
}

// Central schedule-conflict policy: previous-teacher delivery rows are visible,
// but they do not reserve the teacher's time for conflict detection.
function isSessionConflictExcludedForPerson(sessionRow = {}, personId = '', teacherIdentityLookup = {}) {
  return !isSessionDeliveryConflictRelevantForPerson(sessionRow, personId, teacherIdentityLookup);
}

async function buildTeacherIdentityLookup({ activeOrgId = '', reqUser } = {}) {
  const rows = await schoolDataService.fetchAllData('teachers', {}, reqUser).catch(() => []);
  const teacherToPerson = new Map();
  const personToTeacherIds = new Map();
  (Array.isArray(rows) ? rows : []).forEach((row) => {
    if (activeOrgId && row?.orgId && !idsEqual(row.orgId, activeOrgId)) return;
    const teacherId = cleanPersonId(row?.id);
    const personId = cleanPersonId(row?.personId);
    if (!personId) return;
    if (teacherId) teacherToPerson.set(teacherId, personId);
    if (!personToTeacherIds.has(personId)) personToTeacherIds.set(personId, new Set());
    if (teacherId) personToTeacherIds.get(personId).add(teacherId);
  });
  return { teacherToPerson, personToTeacherIds };
}

function resolveTeacherPersonId(value, teacherIdentityLookup = {}) {
  const clean = cleanPersonId(value);
  if (!clean) return '';
  return teacherIdentityLookup?.teacherToPerson?.get(clean) || clean;
}

async function buildStudentDisplayNameMap(studentRows = [], reqUser) {
  const rows = Array.isArray(studentRows) ? studentRows : [];
  const personIds = rows.map((student) => toPublicId(student?.personId)).filter(Boolean);
  const personById = await schoolPersonAccessService.buildPersonByIdMap({ reqUser, personIds });
  return new Map(
    rows.map((student) => {
      const studentId = toPublicId(student?.id);
      const personId = toPublicId(student?.personId);
      if (!studentId) return null;
      return [
        studentId,
        schoolPersonAccessService.formatPersonName(personById.get(personId), studentId)
      ];
    }).filter(Boolean)
  );
}

async function buildPersonDisplayNameMap(personIds = [], reqUser) {
  const ids = [...new Set((Array.isArray(personIds) ? personIds : []).map((id) => toPublicId(id)).filter(Boolean))];
  if (!ids.length) return new Map();
  const personById = await schoolPersonAccessService.buildPersonByIdMap({ reqUser, personIds: ids });
  return new Map(ids.map((personId) => [
    personId,
    schoolPersonAccessService.formatPersonName(personById.get(personId), personId)
  ]));
}

function resolveConflictPersonDisplayName(rawName, personId, personDisplayMap = new Map()) {
  const fromMap = personDisplayMap.get(toPublicId(personId));
  if (fromMap) return fromMap;
  const cleaned = String(rawName || '').trim();
  if (cleaned && !idsEqual(cleaned, personId)) return cleaned;
  return personDisplayMap.get(toPublicId(cleaned)) || cleaned || toPublicId(personId);
}

async function enrichConflictRowsWithDisplayNames(conflicts = [], reqUser) {
  const rows = Array.isArray(conflicts) ? conflicts : [];
  if (!rows.length) return rows;
  const personIds = rows.flatMap((row) => {
    const ids = [row?.personId];
    const teacherToken = String(row?.teacherName || '').trim();
    if (teacherToken && (idsEqual(teacherToken, row?.personId) || !row?.studentId)) {
      ids.push(teacherToken);
    }
    return ids;
  }).map((id) => toPublicId(id)).filter(Boolean);
  const personDisplayMap = await buildPersonDisplayNameMap(personIds, reqUser);
  return rows.map((row) => {
    const personId = toPublicId(row?.personId);
    const teacherToken = String(row?.teacherName || '').trim();
    const teacherName = resolveConflictPersonDisplayName(
      row?.teacherName,
      personId || teacherToken,
      personDisplayMap
    );
    const studentDisplayName = row?.studentId
      ? resolveConflictPersonDisplayName(row?.teacherName, personId, personDisplayMap)
      : undefined;
    return {
      ...row,
      teacherName,
      ...(studentDisplayName ? { studentDisplayName } : {})
    };
  });
}

function clockTimeToMinutes(value) {
  const normalized = normalizeClockTime(value);
  if (!normalized) return null;
  const [hour, minute] = normalized.split(':').map(Number);
  return (hour * 60) + minute;
}

function clockWindowsOverlap(aStart, aEnd, bStart, bEnd) {
  const aStartMinutes = clockTimeToMinutes(aStart);
  const aEndMinutes = clockTimeToMinutes(aEnd);
  const bStartMinutes = clockTimeToMinutes(bStart);
  const bEndMinutes = clockTimeToMinutes(bEnd);
  if ([aStartMinutes, aEndMinutes, bStartMinutes, bEndMinutes].some((value) => !Number.isInteger(value))) return false;
  if (aEndMinutes <= aStartMinutes || bEndMinutes <= bStartMinutes) return false;
  return aStartMinutes < bEndMinutes && aEndMinutes > bStartMinutes;
}

function getSessionByIdFromMap(classSessionsById = new Map(), classId = '', sessionId = '') {
  const normalizedClassId = toPublicId(classId);
  const normalizedSessionId = toPublicId(sessionId);
  if (!normalizedClassId || !normalizedSessionId) return null;
  const sessions = classSessionsById.get(normalizedClassId) || [];
  return (Array.isArray(sessions) ? sessions : [])
    .find((row) => idsEqual(row?.sessionId || row?.id, normalizedSessionId)) || null;
}

function resolveReportAssignmentConflictDate(assignment = {}, classSessionsById = new Map()) {
  const explicitDate = normalizeDateOnlyValue(reportAssignmentSessionUtils.resolveAssignmentTargetDate(assignment));
  if (explicitDate) return explicitDate;
  const sourceSession = getSessionByIdFromMap(classSessionsById, assignment?.classId, assignment?.sessionId);
  return normalizeDateOnlyValue(sourceSession?.date);
}

function resolveReportAssignmentConflictWindow(assignment = {}, classSessionsById = new Map()) {
  const start = normalizeClockTime(assignment?.taskStartTime);
  const end = normalizeClockTime(assignment?.taskEndTime);
  if (start && end) return { start, end };

  const sourceSession = getSessionByIdFromMap(classSessionsById, assignment?.classId, assignment?.sessionId);
  return {
    start: normalizeClockTime(sourceSession?.startTime),
    end: normalizeClockTime(sourceSession?.endTime)
  };
}

function buildReportAssignmentLabel(assignment = {}, classIdTitleMap = new Map()) {
  const classTitle = classIdTitleMap.get(toPublicId(assignment?.classId)) || toPublicId(assignment?.classId) || 'Class';
  const assignmentId = toPublicId(assignment?.id);
  const target = toPublicId(assignment?.assignmentRowId || assignment?.rowId || assignment?.sessionId || assignment?.dueDate);
  return `Report: ${classTitle}${assignmentId ? ` ${assignmentId}` : ''}${target ? ` (${target})` : ''}`;
}

function dedupeSessionConflictRows(conflicts = []) {
  const seen = new Set();
  return (Array.isArray(conflicts) ? conflicts : []).filter((row) => {
    const key = [
      row?.sessionIndex,
      row?.date,
      row?.teacherName,
      row?.conflictClass,
      row?.existTime,
      row?.conflictType
    ].join('|');
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

async function appendActivitySessionConflicts({
  conflicts,
  session,
  sessionIndex,
  activeOrgId,
  reqUser
}) {
  const teacherId = cleanPersonId(session?.resolvedPersonId);
  const date = normalizeDateOnlyValue(session?.date);
  const startTime = normalizeClockTime(session?.startTime);
  const endTime = normalizeClockTime(session?.endTime);
  if (!teacherId || !date || !startTime || !endTime) return;

  const activityEvents = await activityService.getScheduleEventsForPerson({
    orgId: activeOrgId,
    personId: teacherId,
    startDate: date,
    endDate: date,
    reqUser
  });

  (Array.isArray(activityEvents) ? activityEvents : []).forEach((event) => {
    const eventDate = normalizeDateOnlyValue(event?.date);
    const eventStart = normalizeClockTime(event?.start || event?.startTime);
    const eventEnd = normalizeClockTime(event?.end || event?.endTime);
    if (eventDate !== date || !clockWindowsOverlap(startTime, endTime, eventStart, eventEnd)) return;

    const label = String(event?.title || event?.className || 'Work session').trim();
    conflicts.push({
      sessionIndex,
      date,
      teacherName: resolveDeliveryPersonDisplayName(session, teacherId) || teacherId,
      personId: teacherId,
      conflictClass: `Activity: ${label}`,
      existTime: `${eventStart} - ${eventEnd}`,
      conflictType: 'activity_work_session',
      activityId: toPublicId(event?.activityId),
      activityEntryId: toPublicId(event?.activityEntryId)
    });
  });
}

async function appendReportAssignmentConflicts({
  conflicts,
  session,
  sessionIndex,
  activeOrgId,
  classSessionsById,
  classIdTitleMap,
  teacherIdentityLookup
}) {
  const teacherId = cleanPersonId(session?.resolvedPersonId);
  const date = normalizeDateOnlyValue(session?.date);
  const startTime = normalizeClockTime(session?.startTime);
  const endTime = normalizeClockTime(session?.endTime);
  if (!teacherId || !date || !startTime || !endTime) return;

  const assignments = await schoolRepositories.reportAssignments.list({
    query: {},
    scope: { canViewAll: true }
  });

  const expandedAssignments = [];
  (Array.isArray(assignments) ? assignments : []).forEach((assignment) => {
    if (activeOrgId && !idsEqual(assignment?.orgId, activeOrgId)) return;
    if (String(assignment?.status || '').trim().toLowerCase() !== 'active') return;
    const rows = reportAssignmentSessionUtils.getEffectiveTargetRows(assignment);
    (rows.length ? rows : [{}]).forEach((row) => {
      if (String(row?.status || 'active').trim().toLowerCase() !== 'active') return;
      expandedAssignments.push(reportAssignmentSessionUtils.applyTargetRow(assignment, row));
    });
  });

  expandedAssignments.forEach((assignment) => {
    if (parseBoolean(assignment?.conflictPermitted, false)) return;
    const teacherIds = Array.isArray(assignment?.teacherIds)
      ? assignment.teacherIds.map((id) => resolveTeacherPersonId(id, teacherIdentityLookup)).filter(Boolean)
      : [];
    if (!teacherIds.includes(teacherId)) return;

    const reportDate = resolveReportAssignmentConflictDate(assignment, classSessionsById);
    if (reportDate !== date) return;

    const window = resolveReportAssignmentConflictWindow(assignment, classSessionsById);
    if (!clockWindowsOverlap(startTime, endTime, window.start, window.end)) return;

    conflicts.push({
      sessionIndex,
      date,
      teacherName: resolveDeliveryPersonDisplayName(session, teacherId) || teacherId,
      personId: teacherId,
      conflictClass: buildReportAssignmentLabel(assignment, classIdTitleMap),
      existTime: `${window.start} - ${window.end}`,
      conflictType: 'report_assignment',
      reportAssignmentId: toPublicId(assignment?.id),
      reportAssignmentRowId: toPublicId(assignment?.assignmentRowId || assignment?.rowId)
    });
  });
}

function isPersonInstructorOnClass(classRow = {}, personId = '') {
  const pid = cleanPersonId(personId);
  if (!pid) return false;
  const rows = Array.isArray(classRow?.instructors) ? classRow.instructors : [];
  return rows.some((row) => (
    idsEqual(row?.personId, pid)
    && String(row?.status || 'active').trim().toLowerCase() !== 'inactive'
  ));
}

function sessionDateInWindow(sessionDate = '', startDate = '', endDate = '') {
  const date = normalizeDateOnlyValue(sessionDate);
  const start = normalizeDateOnlyValue(startDate);
  const end = normalizeDateOnlyValue(endDate);
  if (!date) return false;
  if (start && date < start) return false;
  if (end && date > end) return false;
  return true;
}

function filterSessionsForConflictWindow(sessions = [], startDate = '', endDate = '') {
  const rows = Array.isArray(sessions) ? sessions : [];
  if (!startDate && !endDate) return rows;
  return rows.filter((row) => sessionDateInWindow(row?.date, startDate, endDate));
}

function buildTeacherDayMapFromClassSessions({
  scopedClasses = [],
  classSessionsById = new Map(),
  statusMap = {},
  teacherIdentityLookup = new Map()
} = {}) {
  const teacherDayMap = new Map();
  (Array.isArray(scopedClasses) ? scopedClasses : []).forEach((sourceClassRow) => {
    const sourceClassId = toPublicId(sourceClassRow?.id);
    if (!sourceClassId) return;
    const classFallbackTeacherId = cleanPersonId(sourceClassRow?.instructors?.[0]?.personId);
    const sessionRows = classSessionsById.get(sourceClassId) || [];
    sessionRows.forEach((sessionRow) => {
      if (sessionStatusPolicyService.shouldExcludeFromTeacherIndexByMap(statusMap, {
        status: sessionRow?.status,
        notes: sessionRow?.notes
      })) return;
      const date = String(sessionRow?.date || '').trim();
      const startTime = String(sessionRow?.startTime || '').trim();
      const endTime = String(sessionRow?.endTime || '').trim();
      if (!date || !startTime || !endTime) return;
      const deliveryPersonIds = resolveSessionDeliveryPersonIds(
        sessionRow,
        classFallbackTeacherId,
        teacherIdentityLookup
      );
      deliveryPersonIds.forEach((tid) => {
        if (!tid) return;
        if (isSessionConflictExcludedForPerson(sessionRow, tid, teacherIdentityLookup)) return;
        const key = `${tid}::${date}`;
        if (!teacherDayMap.has(key)) teacherDayMap.set(key, []);
        teacherDayMap.get(key).push({
          classId: sourceClassId,
          sessionId: toPublicId(sessionRow?.sessionId || sessionRow?.id),
          startTime,
          endTime
        });
      });
    });
  });
  return teacherDayMap;
}

async function buildTeacherScheduleConflictPrefetch({
  activeOrgId = '',
  reqUser,
  instructorPersonId = '',
  startDate = '',
  endDate = ''
} = {}) {
  const statusMap = await sessionStatusPolicyService.getStatusMap(activeOrgId, { includeInactive: true });
  const teacherIdentityLookup = await buildTeacherIdentityLookup({ activeOrgId, reqUser });
  const scopedInstructorId = cleanPersonId(instructorPersonId);
  const allClasses = await schoolDataService.fetchAllData('classes', {}, reqUser);
  let scopedClasses = (Array.isArray(allClasses) ? allClasses : []).filter((row) => {
    if (!activeOrgId) return true;
    return idsEqual(row?.orgId, activeOrgId);
  });
  if (scopedInstructorId) {
    scopedClasses = scopedClasses.filter((row) => isPersonInstructorOnClass(row, scopedInstructorId));
  }
  const classIdTitleMap = new Map(
    scopedClasses.map((row) => [toPublicId(row?.id), String(row?.title || row?.id || '').trim()])
  );
  const classSessionsBundle = await Promise.all(
    scopedClasses.map(async (row) => ({
      classId: toPublicId(row?.id),
      sessions: filterSessionsForConflictWindow(
        await schoolDataService.getClassSessions(row?.id, reqUser),
        startDate,
        endDate
      )
    }))
  );
  const classSessionsById = new Map(
    classSessionsBundle.map((bundle) => [toPublicId(bundle?.classId), Array.isArray(bundle?.sessions) ? bundle.sessions : []])
  );
  const teacherDayMap = buildTeacherDayMapFromClassSessions({
    scopedClasses,
    classSessionsById,
    statusMap,
    teacherIdentityLookup
  });
  return {
    statusMap,
    teacherIdentityLookup,
    scopedClasses,
    classIdTitleMap,
    classSessionsById,
    teacherDayMap
  };
}

async function detectSessionConflicts({
  classId = '',
  sessions = [],
  activeOrgId = '',
  reqUser,
  fallbackTeacherId = '',
  includeExternalScheduleConflicts = false,
  externalFocusSessionIds = [],
  excludeSessionKeys = [],
  instructorPersonId = '',
  startDate = '',
  endDate = '',
  teacherConflictPrefetch = null
} = {}) {
  const parsedSessions = Array.isArray(sessions) ? sessions : [];
  const scopedInstructorId = cleanPersonId(instructorPersonId || fallbackTeacherId);
  let statusMap;
  let teacherIdentityLookup;
  let scopedClasses;
  let classIdTitleMap;
  let classSessionsById;
  let teacherDayMap;
  if (teacherConflictPrefetch && typeof teacherConflictPrefetch === 'object') {
    ({
      statusMap,
      teacherIdentityLookup,
      scopedClasses,
      classIdTitleMap,
      classSessionsById,
      teacherDayMap
    } = teacherConflictPrefetch);
  } else {
    const loaded = await buildTeacherScheduleConflictPrefetch({
      activeOrgId,
      reqUser,
      instructorPersonId: scopedInstructorId,
      startDate,
      endDate
    });
    statusMap = loaded.statusMap;
    teacherIdentityLookup = loaded.teacherIdentityLookup;
    scopedClasses = loaded.scopedClasses;
    classIdTitleMap = loaded.classIdTitleMap;
    classSessionsById = loaded.classSessionsById;
    teacherDayMap = loaded.teacherDayMap;
  }
  const excludeSessionKeySet = new Set(
    (Array.isArray(excludeSessionKeys) ? excludeSessionKeys : [])
      .map((key) => String(key || '').trim())
      .filter(Boolean)
  );
  const conflicts = [];

  const normalizedSessions = parsedSessions.map((session, index) => {
    const resolvedDeliveryPersonIds = resolveSessionDeliveryPersonIds(
      session,
      fallbackTeacherId,
      teacherIdentityLookup
    );
    return {
      ...session,
      _rowIndex: index,
      resolvedPersonId: resolvedDeliveryPersonIds[0]
        || resolveTeacherPersonId(resolveSessionTeacherId(session, fallbackTeacherId), teacherIdentityLookup),
      resolvedDeliveryPersonIds
    };
  });

  const leaveConflictWindows = [];
  normalizedSessions
    .filter((ses) => !sessionStatusPolicyService.shouldExcludeFromTeacherIndexByMap(statusMap, {
      status: ses?.status,
      notes: ses?.notes
    }))
    .filter((ses) => ses.date && ses.startTime && ses.endTime)
    .forEach((ses) => {
      (Array.isArray(ses.resolvedDeliveryPersonIds) ? ses.resolvedDeliveryPersonIds : [])
        .forEach((personId) => {
          if (!personId) return;
          leaveConflictWindows.push({
            sessionIndex: ses._rowIndex,
            personId,
            personName: resolveDeliveryPersonDisplayName(ses, personId) || personId,
            date: ses.date,
            startTime: ses.startTime,
            endTime: ses.endTime
          });
        });
    });

  const leaveConflicts = await leaveRequestService.findApprovedLeaveConflicts({
    orgId: activeOrgId,
    windows: leaveConflictWindows,
    reqUser
  });
  leaveConflicts.forEach((conflict) => {
    conflicts.push({
      sessionIndex: conflict.sessionIndex,
      date: conflict.date,
      teacherName: conflict.personName || conflict.personId,
      conflictClass: 'Approved leave request',
      existTime: conflict.leaveLabel || `${conflict.startTime || ''}${conflict.endTime ? ` - ${conflict.endTime}` : ''}`,
      conflictType: 'approved_leave',
      leaveRequestId: conflict.leaveRequestId
    });
  });

  if (classId) {
    const targetClassRow = scopedClasses.find((row) => idsEqual(row?.id, classId)) || null;
    const sessionDates = normalizedSessions.map((ses) => ses.date).filter(Boolean);
    const activeRosterResult = await classEnrollmentReadService.listActiveStudentIdsForClass({
      classId,
      classItem: targetClassRow,
      reqUser,
      activeOrgId,
      sessionDates
    });
    const activeStudentIds = activeRosterResult?.studentIds instanceof Set
      ? [...activeRosterResult.studentIds]
      : [];
    if (activeStudentIds.length) {
      const allStudents = await schoolDataService.fetchAllData('students', {}, reqUser);
      const studentRows = (Array.isArray(allStudents) ? allStudents : [])
        .filter((student) => activeStudentIds.some((id) => idsEqual(id, student?.id)));
      const studentDisplayNameMap = await buildStudentDisplayNameMap(studentRows, reqUser);
      const studentPersonMap = new Map(
        studentRows
          .map((student) => {
            const studentId = toPublicId(student?.id);
            const personId = toPublicId(student?.personId);
            if (!studentId || !personId) return null;
            return [studentId, {
              personId,
              name: studentDisplayNameMap.get(studentId) || studentId
            }];
          })
          .filter(Boolean)
      );
      const studentLeaveWindows = [];
      normalizedSessions
        .filter((ses) => !sessionStatusPolicyService.shouldExcludeFromStudentIndexByMap(statusMap, {
          status: ses?.status,
          notes: ses?.notes
        }))
        .filter((ses) => ses.date && ses.startTime && ses.endTime)
        .forEach((ses) => {
          activeStudentIds.forEach((studentId) => {
            const info = studentPersonMap.get(toPublicId(studentId));
            if (!info?.personId) return;
            studentLeaveWindows.push({
              sessionIndex: ses._rowIndex,
              personId: info.personId,
              personName: info.name,
              date: ses.date,
              startTime: ses.startTime,
              endTime: ses.endTime
            });
          });
        });
      const studentLeaveConflicts = await leaveRequestService.findApprovedLeaveConflicts({
        orgId: activeOrgId,
        windows: studentLeaveWindows,
        reqUser
      });
      studentLeaveConflicts.forEach((conflict) => {
        conflicts.push({
          sessionIndex: conflict.sessionIndex,
          date: conflict.date,
          teacherName: conflict.personName || conflict.personId,
          conflictClass: 'Student approved leave request',
          existTime: conflict.leaveLabel || `${conflict.startTime || ''}${conflict.endTime ? ` - ${conflict.endTime}` : ''}`,
          conflictType: 'student_approved_leave',
          leaveRequestId: conflict.leaveRequestId
        });
      });
    }
  }

  normalizedSessions.forEach((ses, index) => {
    if (sessionStatusPolicyService.shouldExcludeFromTeacherIndexByMap(statusMap, {
      status: ses?.status,
      notes: ses?.notes
    })) return;

    const deliveryPersonIds = Array.isArray(ses.resolvedDeliveryPersonIds)
      ? ses.resolvedDeliveryPersonIds
      : [ses.resolvedPersonId].filter(Boolean);
    if (!deliveryPersonIds.length || !ses.date || !ses.startTime || !ses.endTime) return;

    const newStart = new Date(`${ses.date}T${ses.startTime}`);
    const newEnd = new Date(`${ses.date}T${ses.endTime}`);
    if (Number.isNaN(newStart.getTime()) || Number.isNaN(newEnd.getTime())) return;

    deliveryPersonIds.forEach((tid) => {
      if (!tid) return;
      const teacherDay = teacherDayMap.get(`${tid}::${ses.date}`) || [];
      teacherDay.forEach((existingSes) => {
        const existingSessionKey = `${toPublicId(existingSes.classId)}::${toPublicId(existingSes.sessionId)}`;
        if (excludeSessionKeySet.has(existingSessionKey)) return;
        if (!excludeSessionKeySet.size && classId && idsEqual(existingSes.classId, classId)) return;

        const existStart = new Date(`${ses.date}T${existingSes.startTime}`);
        const existEnd = new Date(`${ses.date}T${existingSes.endTime}`);
        if (Number.isNaN(existStart.getTime()) || Number.isNaN(existEnd.getTime())) return;

        if (newStart < existEnd && newEnd > existStart) {
          const existingClassId = toPublicId(existingSes.classId);
          const existingSessionId = toPublicId(existingSes.sessionId);
          const existingSessionRows = classSessionsById.get(existingClassId) || [];
          const existingFullSession = existingSessionId
            ? existingSessionRows.find((row) => idsEqual(row?.sessionId || row?.id, existingSessionId))
            : null;
          if (existingFullSession && resolveSessionMergeService().areMergeLinkedSessions(
            ses,
            classId,
            existingFullSession,
            existingClassId
          )) {
            return;
          }
          const conflictClassTitle = classIdTitleMap.get(existingClassId) || existingSes.classId;
          conflicts.push({
            sessionIndex: index,
            date: ses.date,
            teacherName: resolveDeliveryPersonDisplayName(ses, tid) || tid,
            personId: tid,
            conflictClass: conflictClassTitle,
            existTime: `${existingSes.startTime} - ${existingSes.endTime}`,
            conflictType: 'teacher_schedule'
          });
        }
      });

      for (let j = 0; j < normalizedSessions.length; j++) {
        if (index === j) continue;
        const otherSes = normalizedSessions[j];

        if (sessionStatusPolicyService.shouldExcludeFromTeacherIndexByMap(statusMap, {
          status: otherSes?.status,
          notes: otherSes?.notes
        })) continue;
        const otherPersonIds = Array.isArray(otherSes.resolvedDeliveryPersonIds)
          ? otherSes.resolvedDeliveryPersonIds
          : [otherSes.resolvedPersonId].filter(Boolean);
        if (!otherPersonIds.some((otherId) => (
          idsEqual(otherId, tid)
          && !isSessionConflictExcludedForPerson(otherSes, otherId, teacherIdentityLookup)
        ))) continue;
        if (otherSes.date !== ses.date) continue;
        if (!otherSes.startTime || !otherSes.endTime) continue;

        const otherStart = new Date(`${otherSes.date}T${otherSes.startTime}`);
        const otherEnd = new Date(`${otherSes.date}T${otherSes.endTime}`);
        if (Number.isNaN(otherStart.getTime()) || Number.isNaN(otherEnd.getTime())) continue;

        if (newStart < otherEnd && newEnd > otherStart) {
          if (resolveSessionMergeService().areMergeLinkedSessions(ses, classId, otherSes, classId)) continue;
          conflicts.push({
            sessionIndex: index,
            date: ses.date,
            teacherName: resolveDeliveryPersonDisplayName(ses, tid) || tid,
            personId: tid,
            conflictClass: 'Another unsaved session in this list',
            existTime: `${otherSes.startTime} - ${otherSes.endTime}`,
            conflictType: 'teacher_schedule'
          });
        }
      }
    });
  });

  if (includeExternalScheduleConflicts) {
    const focusedSessionIds = new Set(
      (Array.isArray(externalFocusSessionIds) ? externalFocusSessionIds : [])
        .map((id) => toPublicId(id))
        .filter(Boolean)
    );
    for (let index = 0; index < normalizedSessions.length; index += 1) {
      const ses = normalizedSessions[index];
      const normalizedSessionId = toPublicId(ses?.sessionId || ses?.id);
      if (focusedSessionIds.size && !focusedSessionIds.has(normalizedSessionId)) continue;
      if (sessionStatusPolicyService.shouldExcludeFromTeacherIndexByMap(statusMap, {
        status: ses?.status,
        notes: ses?.notes
      })) continue;

      const deliveryPersonIds = Array.isArray(ses.resolvedDeliveryPersonIds)
        ? ses.resolvedDeliveryPersonIds
        : [ses.resolvedPersonId].filter(Boolean);
      for (let p = 0; p < deliveryPersonIds.length; p += 1) {
        const personId = deliveryPersonIds[p];
        if (!personId) continue;
        const personScopedSession = { ...ses, resolvedPersonId: personId };
        // eslint-disable-next-line no-await-in-loop
        await appendActivitySessionConflicts({
          conflicts,
          session: personScopedSession,
          sessionIndex: index,
          activeOrgId,
          reqUser
        });
        // eslint-disable-next-line no-await-in-loop
        await appendReportAssignmentConflicts({
          conflicts,
          session: personScopedSession,
          sessionIndex: index,
          activeOrgId,
          classSessionsById,
          classIdTitleMap,
          teacherIdentityLookup
        });
      }
    }
  }

  return enrichConflictRowsWithDisplayNames(dedupeSessionConflictRows(conflicts), reqUser);
}

function buildStudentPersonEntries(studentPersonIds = [], studentPersonMap = new Map()) {
  const entries = [];
  const seen = new Set();
  (Array.isArray(studentPersonIds) ? studentPersonIds : []).forEach((row) => {
    const personId = cleanPersonId(row?.personId || row);
    const studentId = toPublicId(row?.studentId || '');
    if (!personId || seen.has(personId)) return;
    seen.add(personId);
    const fromMap = studentId ? studentPersonMap.get(studentId) : null;
    entries.push({
      personId,
      studentId,
      name: row?.name || fromMap?.name || personId
    });
  });
  return entries;
}

async function detectStudentScheduleConflicts({
  orgId = '',
  classId = '',
  proposedSessions = [],
  studentPersonEntries = [],
  excludeClassIds = [],
  reqUser,
  studentEventsCache = null
} = {}) {
  const sessions = Array.isArray(proposedSessions) ? proposedSessions : [];
  const entries = Array.isArray(studentPersonEntries) ? studentPersonEntries : [];
  if (!sessions.length || !entries.length) return [];

  const dates = sessions.map((row) => normalizeDateOnlyValue(row?.date)).filter(Boolean);
  if (!dates.length) return [];

  const startDate = dates.reduce((min, d) => (min < d ? min : d));
  const endDate = dates.reduce((max, d) => (max > d ? max : d));
  const normalizedClassId = toPublicId(classId);
  const excludedClassIds = (Array.isArray(excludeClassIds) ? excludeClassIds : [])
    .map((id) => toPublicId(id))
    .filter(Boolean);
  const conflicts = [];

  const scheduleController = resolveScheduleController();
  const eventCache = studentEventsCache instanceof Map ? studentEventsCache : null;
  for (const entry of entries) {
    const cacheKey = cleanPersonId(entry.personId);
    let studentEvents;
    if (cacheKey && eventCache?.has(cacheKey)) {
      studentEvents = eventCache.get(cacheKey);
    } else {
      // eslint-disable-next-line no-await-in-loop
      const scheduleResult = await scheduleController.buildEventsForPersonAndRange({
        personId: entry.personId,
        startDate,
        endDate,
        reqUser,
        activeOrgId: orgId
      });
      studentEvents = scheduleController.filterScheduleEventsForRole(scheduleResult?.events, 'student');
      if (cacheKey && eventCache) {
        eventCache.set(cacheKey, studentEvents);
      }
    }

    sessions.forEach((session, sessionIndex) => {
      const date = normalizeDateOnlyValue(session?.date);
      const startTime = normalizeClockTime(session?.startTime);
      const endTime = normalizeClockTime(session?.endTime);
      if (!date || !startTime || !endTime) return;

      studentEvents.forEach((event) => {
        const eventDate = normalizeDateOnlyValue(event?.date);
        const eventStart = normalizeClockTime(event?.start || event?.startTime);
        const eventEnd = normalizeClockTime(event?.end || event?.endTime);
        if (eventDate !== date || !clockWindowsOverlap(startTime, endTime, eventStart, eventEnd)) return;

        if (String(event?.eventType || '').trim() === 'class_session') {
          if (event?.viewerExpectedOnSession === false) return;
          const entryPersonId = toPublicId(entry?.personId);
          if (
            event?.viewerExpectedOnSession === undefined
            && event?.hasExpectedEnrollment === false
            && entryPersonId
            && idsEqual(event?.soloStudentPersonId, entryPersonId)
          ) return;
        }

        const eventClassId = toPublicId(event?.classId || event?.sourceClassId || '');
        if (normalizedClassId && eventClassId && idsEqual(eventClassId, normalizedClassId)) return;
        if (eventClassId && excludedClassIds.some((excludedId) => idsEqual(eventClassId, excludedId))) return;

        const label = String(event?.title || event?.className || event?.classTitle || 'Class session').trim();
        const conflictTeacherName = String(event?.mainTeacherName || event?.teacherName || '').trim();
        const conflictRow = {
          sessionIndex,
          date,
          proposedTime: `${startTime} - ${endTime}`,
          teacherName: entry.name || entry.personId,
          studentDisplayName: String(entry.name || entry.personId || '').trim(),
          conflictClass: label,
          conflictClassId: eventClassId,
          conflictTeacherName,
          existTime: `${eventStart} - ${eventEnd}`,
          conflictType: 'student_schedule',
          personId: entry.personId,
          studentId: entry.studentId || ''
        };
        conflicts.push(conflictRow);
      });
    });
  }

  return dedupeSessionConflictRows(conflicts);
}

async function evaluateEnrollmentGapBatchConflicts({
  classData = {},
  proposedSessions = [],
  teacherId = '',
  enrollingStudentId = '',
  reqUser,
  teacherConflictPrefetch = null,
  studentsPreload = null,
  studentEventsCache = null,
  conflictStartDate = '',
  conflictEndDate = ''
} = {}) {
  const classId = toPublicId(classData?.id);
  const activeOrgId = String(classData?.orgId || reqUser?.activeOrgId || '').trim();
  const fallbackTeacherId = cleanPersonId(teacherId);

  const teacherConflicts = await detectSessionConflicts({
    classId,
    sessions: proposedSessions,
    activeOrgId,
    reqUser,
    fallbackTeacherId,
    includeExternalScheduleConflicts: true,
    instructorPersonId: fallbackTeacherId,
    startDate: normalizeDateOnlyValue(conflictStartDate),
    endDate: normalizeDateOnlyValue(conflictEndDate),
    teacherConflictPrefetch
  });

  const sessionDates = (Array.isArray(proposedSessions) ? proposedSessions : [])
    .map((row) => normalizeDateOnlyValue(row?.date))
    .filter(Boolean);

  const activeRosterResult = await classEnrollmentReadService.listActiveStudentIdsForClass({
    classId,
    classItem: classData,
    reqUser,
    activeOrgId,
    sessionDates
  });
  const rosterStudentIds = activeRosterResult?.studentIds instanceof Set
    ? [...activeRosterResult.studentIds]
    : [];

  let studentRows;
  if (Array.isArray(studentsPreload)) {
    studentRows = studentsPreload;
  } else {
    const allStudents = await schoolDataService.fetchAllData('students', {}, reqUser);
    studentRows = Array.isArray(allStudents) ? allStudents : [];
  }
  const studentDisplayNameMap = await buildStudentDisplayNameMap(studentRows, reqUser);
  const studentPersonMap = new Map(
    studentRows
      .map((student) => {
        const studentId = toPublicId(student?.id);
        const personId = toPublicId(student?.personId);
        if (!studentId || !personId) return null;
        return [studentId, {
          personId,
          name: studentDisplayNameMap.get(studentId) || studentId
        }];
      })
      .filter(Boolean)
  );

  const enrollingStudentToken = toPublicId(enrollingStudentId);
  const rosterEntries = rosterStudentIds
    .map((studentId) => {
      const sid = toPublicId(studentId);
      const info = studentPersonMap.get(sid);
      if (!info?.personId) return null;
      return { studentId: sid, personId: info.personId, name: info.name };
    })
    .filter(Boolean);

  const enrollingEntry = enrollingStudentToken
    ? (() => {
      const info = studentPersonMap.get(enrollingStudentToken);
      if (!info?.personId) return null;
      return { studentId: enrollingStudentToken, personId: info.personId, name: info.name };
    })()
    : null;

  const effectiveSessionCapacityType = classSessionCapacityService.resolveEffectiveSessionCapacityType(classData, '');
  // One-on-one classes allow multiple enrollments; each session is assigned to a single student.
  const skipRosterStudentScheduleConflicts = effectiveSessionCapacityType === 'one_on_one';

  const rosterStudentConflicts = skipRosterStudentScheduleConflicts
    ? []
    : await detectStudentScheduleConflicts({
      orgId: activeOrgId,
      classId,
      proposedSessions,
      studentPersonEntries: rosterEntries,
      reqUser,
      studentEventsCache
    });

  const enrollingStudentConflicts = enrollingEntry
    ? await detectStudentScheduleConflicts({
      orgId: activeOrgId,
      classId,
      proposedSessions,
      studentPersonEntries: [enrollingEntry],
      reqUser,
      studentEventsCache
    })
    : [];

  const allConflicts = dedupeSessionConflictRows([
    ...teacherConflicts,
    ...rosterStudentConflicts,
    ...enrollingStudentConflicts
  ]);

  return {
    teacherConflicts,
    rosterStudentConflicts,
    enrollingStudentConflicts,
    allConflicts,
    hasConflicts: allConflicts.length > 0
  };
}

async function evaluateMasterScheduleStagedSessionConflicts({
  classData = {},
  proposedSessions = [],
  teacherId = '',
  reqUser
} = {}) {
  const classId = toPublicId(classData?.id);
  const activeOrgId = String(classData?.orgId || reqUser?.activeOrgId || '').trim();
  const fallbackTeacherId = cleanPersonId(teacherId);
  const dates = (Array.isArray(proposedSessions) ? proposedSessions : [])
    .map((row) => normalizeDateOnlyValue(row?.date))
    .filter(Boolean);
  const startDate = dates.length ? dates.reduce((min, date) => (min < date ? min : date)) : '';
  const endDate = dates.length ? dates.reduce((max, date) => (max > date ? max : date)) : '';

  const teacherConflicts = await detectSessionConflicts({
    classId,
    sessions: proposedSessions,
    activeOrgId,
    reqUser,
    fallbackTeacherId,
    includeExternalScheduleConflicts: true,
    instructorPersonId: fallbackTeacherId,
    startDate,
    endDate
  });

  return {
    teacherConflicts,
    allConflicts: teacherConflicts,
    hasConflicts: teacherConflicts.length > 0
  };
}

function formatScheduleConflictSummaryLine(conflict = {}) {
  const date = normalizeDateOnlyValue(conflict?.date);
  const proposedTime = String(conflict?.proposedTime || '').trim();
  const existTime = String(conflict?.existTime || '').trim();
  const conflictClass = String(conflict?.conflictClass || 'another session').trim();
  const proposedLabel = proposedTime ? `New session ${proposedTime}` : 'New session';
  const existingLabel = existTime ? `${conflictClass} (${existTime})` : conflictClass;
  const conflictType = String(conflict?.conflictType || '').trim();
  const studentLabel = String(conflict?.teacherName || '').trim();
  const studentId = toPublicId(conflict?.studentId);
  const whoPrefix = conflictType === 'student_schedule' && (studentLabel || studentId)
    ? `${studentLabel || studentId}: `
    : '';
  const body = date
    ? `${date}: ${proposedLabel} conflicts with ${existingLabel}`
    : `${proposedLabel} conflicts with ${existingLabel}`;
  return `${whoPrefix}${body}`;
}

function uniqueConflictStudentIds(conflicts = []) {
  return [...new Set(
    (Array.isArray(conflicts) ? conflicts : [])
      .map((row) => toPublicId(row?.studentId))
      .filter(Boolean)
  )];
}

function rosterStudentDisplayNames(studentIds = [], rosterConflicts = []) {
  const names = new Set();
  studentIds.forEach((studentId) => {
    const row = (Array.isArray(rosterConflicts) ? rosterConflicts : [])
      .find((candidate) => idsEqual(candidate?.studentId, studentId));
    const label = String(row?.teacherName || studentId).trim();
    if (label) names.add(label);
  });
  return [...names];
}

/**
 * Builds a preflight Error that distinguishes enrolling-student vs existing-roster conflicts.
 */
function buildEnrollmentPreflightConflictError(conflictResult = {}, { enrollingStudentId = '' } = {}) {
  const enrollingId = toPublicId(enrollingStudentId);
  const roster = Array.isArray(conflictResult.rosterStudentConflicts) ? conflictResult.rosterStudentConflicts : [];
  const enrolling = Array.isArray(conflictResult.enrollingStudentConflicts) ? conflictResult.enrollingStudentConflicts : [];
  const all = Array.isArray(conflictResult.allConflicts) ? conflictResult.allConflicts : [];

  const enrollingConflictIds = uniqueConflictStudentIds(enrolling);
  const rosterIds = uniqueConflictStudentIds(roster);
  const rosterOnlyIds = rosterIds.filter((studentId) => !idsEqual(studentId, enrollingId));

  let intro;
  if (rosterOnlyIds.length && !enrollingConflictIds.length) {
    const names = rosterStudentDisplayNames(rosterOnlyIds, roster);
    const who = names.length ? names.join(', ') : rosterOnlyIds.join(', ');
    intro = `Students already on this class roster (${who}) have overlapping classes elsewhere. The student you are enrolling may have a clear schedule, but the new sessions still conflict for them.`;
  } else if (enrollingConflictIds.length && !rosterOnlyIds.length) {
    intro = 'The student you are enrolling has scheduling conflicts with existing classes.';
  } else {
    intro = 'Scheduling conflicts detected. Resolve the overlaps before saving.';
  }

  const err = new Error(intro);
  err.conflicts = all;
  err.rosterConflictStudentIds = rosterOnlyIds;
  err.enrollingConflictStudentIds = enrollingConflictIds;
  err.conflictStudentIds = uniqueConflictStudentIds(
    all.filter((row) => String(row?.conflictType || '').trim() === 'student_schedule')
  );
  return err;
}

function buildConflictBlockingMessage(conflicts = []) {
  if (!Array.isArray(conflicts) || !conflicts.length) return '';
  const lines = conflicts.slice(0, 5).map((row) => formatScheduleConflictSummaryLine(row));
  const suffix = conflicts.length > 5 ? ` (+${conflicts.length - 5} more)` : '';
  return `Scheduling conflicts detected. Resolve the overlaps before saving. ${lines.join(' | ')}${suffix}`;
}

const TEACHER_CONFLICT_TYPES = new Set([
  'teacher_schedule',
  'approved_leave',
  'activity_work_session',
  'report_assignment'
]);

function sessionScheduleKey(session = {}) {
  return [
    normalizeDateOnlyValue(session?.date),
    normalizeClockTime(session?.startTime || session?.start),
    normalizeClockTime(session?.endTime || session?.end)
  ].join('|');
}

function dateInStudentWindow(date, windowStart, windowEnd) {
  const day = normalizeDateOnlyValue(date);
  const start = normalizeDateOnlyValue(windowStart);
  const end = normalizeDateOnlyValue(windowEnd) || '9999-12-31';
  return Boolean(day && start && start <= day && end >= day);
}

/**
 * Pure builder for Plan A conflict-review UI payload.
 * studentWindows: [{ studentId, displayName, role, windowStart, windowEnd }]
 */
function buildEnrollmentGapConflictReview({
  stagedSessions = [],
  conflictResult = {},
  studentWindows = []
} = {}) {
  const sessions = Array.isArray(stagedSessions) ? stagedSessions : [];
  const windows = Array.isArray(studentWindows) ? studentWindows : [];
  const teacherConflicts = (Array.isArray(conflictResult?.teacherConflicts) ? conflictResult.teacherConflicts : [])
    .filter((row) => TEACHER_CONFLICT_TYPES.has(String(row?.conflictType || '').trim()));
  const studentConflictRows = [
    ...(Array.isArray(conflictResult?.rosterStudentConflicts) ? conflictResult.rosterStudentConflicts : []),
    ...(Array.isArray(conflictResult?.enrollingStudentConflicts) ? conflictResult.enrollingStudentConflicts : [])
  ];
  const studentLeaveConflicts = (Array.isArray(conflictResult?.teacherConflicts) ? conflictResult.teacherConflicts : [])
    .filter((row) => String(row?.conflictType || '').trim() === 'student_approved_leave');

  const conflictsByStudentAndKey = new Map();
  studentConflictRows.forEach((row) => {
    const studentId = toPublicId(row?.studentId || '');
    if (!studentId) return;
    const key = [
      normalizeDateOnlyValue(row?.date),
      String(row?.sessionIndex ?? '')
    ].join('|');
    const list = conflictsByStudentAndKey.get(studentId) || [];
    list.push({ ...row, _matchKey: key });
    conflictsByStudentAndKey.set(studentId, list);
  });

  const students = windows.map((windowRow) => {
    const studentId = toPublicId(windowRow?.studentId || '');
    const displayName = String(windowRow?.displayName || studentId).trim();
    const windowStart = normalizeDateOnlyValue(windowRow?.windowStart);
    const windowEnd = normalizeDateOnlyValue(windowRow?.windowEnd) || '9999-12-31';
    const studentConflicts = [
      ...(conflictsByStudentAndKey.get(studentId) || []),
      ...studentLeaveConflicts.filter((row) => {
        const leaveName = String(row?.teacherName || '').trim().toLowerCase();
        return leaveName && leaveName === displayName.toLowerCase();
      })
    ];
    const allowedSessions = sessions
      .map((session, sessionIndex) => {
        const date = normalizeDateOnlyValue(session?.date);
        const startTime = normalizeClockTime(session?.startTime || session?.start);
        const endTime = normalizeClockTime(session?.endTime || session?.end);
        if (!dateInStudentWindow(date, windowStart, windowEnd)) return null;
        const matched = studentConflicts.find((row) => Number(row?.sessionIndex) === sessionIndex)
          || studentConflicts.find((row) => normalizeDateOnlyValue(row?.date) === date);
        const conflictStudentLabel = String(
          matched?.studentDisplayName || displayName || studentId
        ).trim();
        return {
          sessionId: String(session?.sessionId || '').trim(),
          date,
          startTime,
          endTime,
          hasConflict: Boolean(matched),
          conflictType: matched ? String(matched.conflictType || '') : '',
          studentDisplayName: conflictStudentLabel,
          conflictDetail: matched
            ? `${conflictStudentLabel} — ${matched.conflictClass || 'Conflict'} (${matched.existTime || ''})`.trim()
            : '',
          conflict: matched
            ? {
              proposedTime: String(matched.proposedTime || `${startTime} - ${endTime}`).trim(),
              conflictClass: String(matched.conflictClass || '').trim(),
              existTime: String(matched.existTime || '').trim(),
              conflictTeacherName: String(matched.conflictTeacherName || '').trim(),
              conflictType: String(matched.conflictType || '').trim(),
              studentDisplayName: conflictStudentLabel
            }
            : null
        };
      })
      .filter(Boolean);

    return {
      studentId,
      displayName,
      role: windowRow?.role === 'enrolling' ? 'enrolling' : 'enrolled',
      windowStart,
      windowEnd,
      sessions: allowedSessions,
      hasConflicts: allowedSessions.some((row) => row.hasConflict)
    };
  });

  const hasStudentConflicts = students.some((row) => row.hasConflicts);
  const hasTeacherConflicts = teacherConflicts.length > 0;

  return {
    hasConflicts: hasStudentConflicts || hasTeacherConflicts,
    teacherConflicts,
    students,
    stagedSessionCount: sessions.length
  };
}

module.exports = {
  detectSessionConflicts,
  buildTeacherScheduleConflictPrefetch,
  isSessionConflictExcludedForPerson,
  detectStudentScheduleConflicts,
  evaluateEnrollmentGapBatchConflicts,
  evaluateMasterScheduleStagedSessionConflicts,
  isPersonInstructorOnClass,
  sessionDateInWindow,
  filterSessionsForConflictWindow,
  resolveSessionDeliveryPersonIds,
  resolveDeliveryPersonDisplayName,
  buildEnrollmentGapConflictReview,
  buildConflictBlockingMessage,
  buildEnrollmentPreflightConflictError,
  formatScheduleConflictSummaryLine,
  buildTeacherIdentityLookup,
  resolveTeacherPersonId,
  resolveSessionTeacherId,
  dedupeSessionConflictRows,
  TEACHER_CONFLICT_TYPES,
  sessionScheduleKey
};
