const schoolDataService = require('./schoolDataService');
const schoolRepositories = require('../../repositories/school');
const reportAssignmentModel = require('../../models/school/reportAssignmentModel');
const classEnrollmentReadService = require('./classEnrollmentReadService');
const { requireCoreModule } = require('./schoolCoreContracts');
const {
  isRecordAccessibleByOrg,
  canBypassOrgScope
} = require('./schoolDataScopeBuilder');
const sessionDeliveryTeamService = require('./sessionDeliveryTeamService');
const sessionStatusPolicyService = require('./sessionStatusPolicyService');
const reportScopePolicy = require('./reportScopePolicy');
const reportTargetDepartmentPolicy = require('./reportTargetDepartmentPolicy');
const reportRosterService = require('./reportRosterService');
const reportAssignmentStudentEligibilityService = require('./reportAssignmentStudentEligibilityService');
const schoolPersonAccessService = require('./schoolPersonAccessService');
const classEnrollmentDeleteService = require('./classEnrollmentDeleteService');
const { idsEqual, toPublicId } = requireCoreModule('MVC/utils/idAdapter');

function resolveInstanceExpectedTemplateFields(instance = {}, assignment = {}) {
  const assignmentRow = reportAssignmentModel.findEffectiveTargetRow(
    assignment,
    instance?.assignmentRowId || ''
  );
  const rowTemplate = reportAssignmentModel.resolveTargetRowTemplateFields(assignment, assignmentRow);
  return {
    assignmentRowId: toPublicId(assignmentRow?.rowId || instance?.assignmentRowId),
    expectedTemplateId: toPublicId(rowTemplate?.templateId) || toPublicId(assignment?.templateId),
    expectedTemplateVersion: Number(rowTemplate?.templateVersion || assignment?.templateVersion || 1) || 1
  };
}

async function relinkInstanceTemplateFromAssignmentRow(instance, assignment, reqUser) {
  if (!instance || !assignment) return instance;
  const { expectedTemplateId, expectedTemplateVersion } = resolveInstanceExpectedTemplateFields(instance, assignment);
  const instanceTemplateId = toPublicId(instance?.templateId);
  const instanceTemplateVersion = Number(instance?.templateVersion || 0) || 0;
  const templateMatches = idsEqual(instanceTemplateId, expectedTemplateId)
    && (!expectedTemplateVersion || instanceTemplateVersion === expectedTemplateVersion);
  if (templateMatches) return instance;

  const now = new Date().toISOString();
  const patch = {
    templateId: expectedTemplateId,
    templateVersion: expectedTemplateVersion,
    renderCache: null,
    audit: {
      ...(instance?.audit && typeof instance.audit === 'object' ? instance.audit : {}),
      lastUpdateUser: reqUser?.id || '',
      lastUpdateDateTime: now,
      templateRelinkedAt: now
    }
  };
  const updated = await schoolDataService.updateData('reportInstances', instance.id, patch, reqUser);
  return updated || { ...instance, ...patch };
}

function resolveRowValidationScope({
  rowValidationMode = '',
  validateOnlyRowIds = null,
  enrollmentValidationRowIds = null
} = {}) {
  const explicit = String(rowValidationMode || '').trim().toLowerCase();
  let mode = explicit;
  if (!['all', 'listed', 'none'].includes(mode)) {
    if (validateOnlyRowIds != null) {
      mode = Array.isArray(validateOnlyRowIds) && validateOnlyRowIds.length ? 'listed' : 'none';
    } else if (Array.isArray(enrollmentValidationRowIds) && enrollmentValidationRowIds.length) {
      mode = 'listed';
    } else {
      mode = 'all';
    }
  }
  if (mode === 'none') {
    return { mode, skipAllRowValidation: true, validateRowIdFilter: new Set() };
  }
  if (mode === 'all') {
    return { mode, skipAllRowValidation: false, validateRowIdFilter: null };
  }
  const idSource = Array.isArray(validateOnlyRowIds) && validateOnlyRowIds.length
    ? validateOnlyRowIds
    : (Array.isArray(enrollmentValidationRowIds) ? enrollmentValidationRowIds : []);
  const validateRowIdFilter = new Set(
    idSource.map((id) => String(id || '').trim()).filter(Boolean)
  );
  return {
    mode: 'listed',
    skipAllRowValidation: validateRowIdFilter.size === 0,
    validateRowIdFilter
  };
}

function inferAssignmentReportScope(row) {
  try {
    return reportScopePolicy.normalizeReportScope(row?.reportScope);
  } catch (_) {
    return 'class';
  }
}

function resolveTeacherTargetAgainstList(requestedId = '', teacherIds = [], teachers = []) {
  const clean = toPublicId(requestedId);
  if (!clean) return '';
  const targets = (Array.isArray(teacherIds) ? teacherIds : [])
    .map((id) => toPublicId(id))
    .filter(Boolean);
  if (!targets.length) return '';
  if (targets.some((targetId) => idsEqual(targetId, clean))) return clean;
  const teacherRows = Array.isArray(teachers) ? teachers : [];
  const row = teacherRows.find((teacher) => idsEqual(teacher?.id, clean) || idsEqual(teacher?.personId, clean));
  if (!row) return '';
  const personId = toPublicId(row?.personId);
  const recordId = toPublicId(row?.id);
  return targets.find((targetId) => idsEqual(targetId, personId) || idsEqual(targetId, recordId)) || '';
}

function resolveStudentTargetAgainstList(requestedId = '', targetStudentIds = [], students = []) {
  const clean = toPublicId(requestedId);
  if (!clean) return '';
  const targets = (Array.isArray(targetStudentIds) ? targetStudentIds : [])
    .map((id) => toPublicId(id))
    .filter(Boolean);
  if (!targets.length) return '';
  if (targets.some((targetId) => idsEqual(targetId, clean))) return clean;
  const studentRows = Array.isArray(students) ? students : [];
  const row = studentRows.find((student) => idsEqual(student?.id, clean) || idsEqual(student?.personId, clean));
  if (!row) return '';
  const personId = toPublicId(row?.personId);
  const recordId = toPublicId(row?.id);
  const matched = targets.find((targetId) => idsEqual(targetId, personId) || idsEqual(targetId, recordId));
  return matched || '';
}

function normalizeDateOnly(value) {
  const token = String(value || '').trim();
  if (!token) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(token)) return token;
  const parsed = new Date(token);
  if (Number.isNaN(parsed.getTime())) return '';
  return parsed.toISOString().slice(0, 10);
}

async function resolveClassStudentIds({
  classData,
  sessions = [],
  reqUser,
  startDate = '',
  endDate = '',
  referenceDate = '',
  strictCanonical = false,
  canonicalStatuses = null
} = {}) {
  const classId = String(classData?.id || '').trim();
  if (!classId) return [];
  const enrollmentStartDate = normalizeDateOnly(startDate) || normalizeDateOnly(referenceDate) || normalizeDateOnly(endDate);
  const enrollmentEndDate = normalizeDateOnly(endDate) || normalizeDateOnly(referenceDate) || normalizeDateOnly(startDate);
  const statusList = Array.isArray(canonicalStatuses) && canonicalStatuses.length
    ? canonicalStatuses
    : classEnrollmentReadService.getReportRosterStatusesForClass(classData);
  const snapshot = await classEnrollmentReadService.listActiveStudentIdsForClass({
    classId,
    classItem: classData,
    reqUser,
    activeOrgId: classData?.orgId,
    sessionDates: (Array.isArray(sessions) ? sessions : []).map((row) => String(row?.date || '').trim()).filter(Boolean),
    startDate: enrollmentStartDate,
    endDate: enrollmentEndDate,
    canonicalStatuses: statusList
  });
  const activeStudentIds = snapshot?.studentIds instanceof Set ? [...snapshot.studentIds] : [];
  if (!activeStudentIds.length) return [];

  const allStudents = await schoolDataService.fetchAllData('students', {}, reqUser);
  const studentToPersonMap = new Map(
    (Array.isArray(allStudents) ? allStudents : [])
      .map((student) => [String(student?.id || '').trim(), String(student?.personId || '').trim()])
      .filter(([studentId, personId]) => Boolean(studentId && personId))
  );

  const resolvedSet = new Set();
  activeStudentIds.forEach((studentId) => {
    const personId = String(studentToPersonMap.get(String(studentId || '').trim()) || '').trim();
    if (personId) resolvedSet.add(personId);
  });

  return [...resolvedSet];
}

function nameLooksLikeUnresolvedId(name, personId) {
  const token = String(name || '').trim();
  const pid = String(personId || '').trim();
  if (!token) return true;
  if (pid && token === pid) return true;
  return /^\d+$/.test(token);
}

async function resolveTargetPersonDisplayName(personId, reqUser, studentRowByPersonId, personById) {
  const pid = String(personId || '').trim();
  if (!pid) return 'Unknown student';
  const studentRow = studentRowByPersonId.get(pid);
  const studentId = toPublicId(studentRow?.id);
  let person = personById.get(pid);
  if (!person) {
    person = await schoolPersonAccessService.getPersonById({ reqUser, personId: pid });
    if (person) personById.set(pid, person);
  }
  let name = schoolPersonAccessService.formatPersonName(person, '');
  if (nameLooksLikeUnresolvedId(name, pid) && studentId) {
    const studentLabel = await classEnrollmentDeleteService.resolveStudentLabel(studentId, reqUser);
    if (studentLabel && !nameLooksLikeUnresolvedId(studentLabel, studentId)) {
      name = studentLabel;
    }
  }
  if (nameLooksLikeUnresolvedId(name, pid)) {
    const fallback = String(studentRow?.displayName || studentRow?.name || studentRow?.fullName || '').trim();
    if (fallback && !nameLooksLikeUnresolvedId(fallback, pid)) name = fallback;
  }
  return nameLooksLikeUnresolvedId(name, pid) ? 'Unknown student' : name;
}

async function formatInvalidTargetStudentLabels(personIds = [], reqUser) {
  const ids = [...new Set(
    (Array.isArray(personIds) ? personIds : [])
      .map((id) => String(id || '').trim())
      .filter(Boolean)
  )];
  if (!ids.length) return [];
  const students = await schoolDataService.fetchAllData('students', {}, reqUser);
  const studentRowByPersonId = new Map();
  (Array.isArray(students) ? students : []).forEach((student) => {
    const personId = String(student?.personId || '').trim();
    if (personId) studentRowByPersonId.set(personId, student);
  });
  const personById = new Map();
  const labels = [];
  for (let index = 0; index < ids.length; index += 1) {
    const personId = ids[index];
    // eslint-disable-next-line no-await-in-loop
    labels.push(await resolveTargetPersonDisplayName(personId, reqUser, studentRowByPersonId, personById));
  }
  return labels;
}

function buildTargetRowDisplayLabel(targetRow, rowIndex, rowStart, rowEnd) {
  const sessionId = String(targetRow?.sessionId || '').trim();
  const sessionDate = normalizeDateOnly(targetRow?.sessionDate);
  const period = rowStart && rowEnd ? `${rowStart} – ${rowEnd}` : `Row ${Number(rowIndex) + 1}`;
  if (sessionId) {
    return `Session ${sessionId}${sessionDate ? ` (${sessionDate})` : ''} · Report period ${period}`;
  }
  return `Report period ${period}`;
}

function buildAttendanceEligibilityForRowError({
  rowId,
  targetRow,
  rowIndex,
  rowStart,
  rowEnd,
  invalidLabels
}) {
  const names = (Array.isArray(invalidLabels) ? invalidLabels : [])
    .map((name) => String(name || '').trim())
    .filter(Boolean);
  const listed = names.join('\n');
  const rowLabel = buildTargetRowDisplayLabel(targetRow, rowIndex, rowStart, rowEnd);
  const periodHint = rowStart && rowEnd
    ? `${rowStart} through ${rowEnd}`
    : '';
  return [
    'ATTENDANCE_ELIGIBILITY_ROW',
    String(rowId || targetRow?.rowId || '').trim(),
    rowLabel,
    periodHint,
    listed
  ].join('|');
}

function buildInactiveEnrollmentForRowError({
  rowLabel,
  rowStart,
  rowEnd,
  invalidLabels
}) {
  const names = (Array.isArray(invalidLabels) ? invalidLabels : [])
    .map((name) => String(name || '').trim())
    .filter(Boolean);
  const listed = names.join('\n');
  const periodHint = rowStart && rowEnd
    ? `${rowStart} through ${rowEnd}`
    : String(rowLabel || '').trim();
  return [
    'INACTIVE_ENROLLMENT_ROW',
    String(rowLabel || '').trim(),
    periodHint,
    listed
  ].join('|');
}

function resolveAssignmentDurationFromTargetRows(targetRows = []) {
  const rows = Array.isArray(targetRows) ? targetRows : [];
  const startDates = [];
  const endDates = [];
  rows.forEach((row) => {
    const start = normalizeDateOnly(row?.reportStartDate);
    const end = normalizeDateOnly(row?.reportDueDate || row?.dueDate || row?.sessionDate);
    if (start) startDates.push(start);
    if (end) endDates.push(end);
  });
  startDates.sort();
  endDates.sort();
  return {
    startDate: startDates[0] || '',
    endDate: endDates[endDates.length - 1] || ''
  };
}

function getTargetDatesForValidation({
  hasSessionTargets = false,
  selectedSessionIds = [],
  sessions = [],
  selectedDateTargets = [],
  requestedReportDueDate = ''
} = {}) {
  const unique = new Set();
  const targetDates = [];
  const pushDate = (raw) => {
    const clean = normalizeDateOnly(raw);
    if (!clean || unique.has(clean)) return;
    unique.add(clean);
    targetDates.push(clean);
  };

  if (hasSessionTargets) {
    const selectedSessionSet = new Set(
      (Array.isArray(selectedSessionIds) ? selectedSessionIds : [])
        .map((id) => String(id || '').trim())
        .filter(Boolean)
    );
    selectedSessionSet.forEach((sessionId) => {
      const session = (Array.isArray(sessions) ? sessions : [])
        .find((row) => String(row?.sessionId || '').trim() === sessionId);
      if (!session) throw new Error(`Selected session ${sessionId} was not found in this class.`);
      const sessionDate = normalizeDateOnly(session?.date);
      if (!sessionDate) throw new Error(`Selected session ${sessionId} is missing a valid date.`);
      pushDate(sessionDate);
    });
    return targetDates;
  }

  (Array.isArray(selectedDateTargets) ? selectedDateTargets : []).forEach((date) => pushDate(date));
  if (!targetDates.length && requestedReportDueDate) pushDate(requestedReportDueDate);
  return targetDates;
}

function normalizeTimeValue(value) {
  const raw = String(value || '').trim();
  if (!/^\d{2}:\d{2}$/.test(raw)) return '';
  const [hRaw, mRaw] = raw.split(':');
  const hour = Number(hRaw);
  const minute = Number(mRaw);
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) return '';
  if (!Number.isInteger(minute) || minute < 0 || minute > 59) return '';
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

function toMinutes(timeValue) {
  const normalized = normalizeTimeValue(timeValue);
  if (!normalized) return null;
  const [hRaw, mRaw] = normalized.split(':');
  return (Number(hRaw) * 60) + Number(mRaw);
}

function windowsOverlap(aStart, aEnd, bStart, bEnd) {
  const aStartMin = toMinutes(aStart);
  const aEndMin = toMinutes(aEnd);
  const bStartMin = toMinutes(bStart);
  const bEndMin = toMinutes(bEnd);
  if ([aStartMin, aEndMin, bStartMin, bEndMin].some((v) => !Number.isInteger(v))) return false;
  if (aEndMin <= aStartMin || bEndMin <= bStartMin) return false;
  return aStartMin < bEndMin && bStartMin < aEndMin;
}

function inferAssignmentTargetType(row) {
  const explicit = String(row?.targetType || '').trim().toLowerCase();
  if (explicit === 'date') return 'date';
  if (explicit === 'session') return 'session';
  return String(row?.sessionId || '').trim() ? 'session' : 'date';
}

function resolveAssignmentDate(row) {
  const targetRow = reportAssignmentModel.findEffectiveTargetRow(row, row?.assignmentRowId || row?.rowId || '');
  if (targetRow) return String(targetRow.reportDueDate || targetRow.dueDate || targetRow.sessionDate || '').trim();
  const targetType = inferAssignmentTargetType(row);
  if (targetType === 'session') return String(row?.sessionDate || row?.dueDate || '').trim();
  return String(row?.dueDate || row?.sessionDate || '').trim();
}

function resolveAssignmentTimeWindow(row, classSessionsMap = new Map()) {
  const targetRow = reportAssignmentModel.findEffectiveTargetRow(row, row?.assignmentRowId || row?.rowId || '');
  if (targetRow) {
    return {
      start: normalizeTimeValue(targetRow.taskStartTime),
      end: normalizeTimeValue(targetRow.taskEndTime)
    };
  }
  const fromRecordStart = normalizeTimeValue(row?.taskStartTime);
  const fromRecordEnd = normalizeTimeValue(row?.taskEndTime);
  if (fromRecordStart && fromRecordEnd) return { start: fromRecordStart, end: fromRecordEnd };

  const classId = String(row?.classId || '').trim();
  const sessionId = String(row?.sessionId || '').trim();
  if (!classId || !sessionId) return { start: '', end: '' };

  const sessions = classSessionsMap.get(classId) || [];
  const session = sessions.find((item) => String(item?.sessionId || '').trim() === sessionId) || null;
  return {
    start: normalizeTimeValue(session?.startTime),
    end: normalizeTimeValue(session?.endTime)
  };
}

function isActiveAssignmentStatus(status) {
  const normalized = String(status || '').trim().toLowerCase();
  return normalized === 'active';
}

function getClassSessionDateBounds(sessions = []) {
  const dates = (Array.isArray(sessions) ? sessions : [])
    .map((row) => normalizeDateOnly(row?.date))
    .filter(Boolean)
    .sort();
  return {
    firstSessionDate: dates[0] || '',
    lastSessionDate: dates[dates.length - 1] || ''
  };
}

function validateAssignmentTargetRowsAgainstSessions({ targetRows = [], sessions = [], requireTeacher = true } = {}) {
  const sessionMap = new Map(
    (Array.isArray(sessions) ? sessions : [])
      .map((row) => [String(row?.sessionId || '').trim(), row])
      .filter(([id]) => Boolean(id))
  );
  const { firstSessionDate, lastSessionDate } = getClassSessionDateBounds(sessions);
  const rows = Array.isArray(targetRows) ? targetRows : [];
  if (!rows.length) throw new Error('Add at least one report assignment target row.');

  rows.forEach((row, index) => {
    const label = `Target row ${index + 1}`;
    const targetType = String(row?.targetType || '').trim().toLowerCase();
    const sessionId = String(row?.sessionId || '').trim();
    const teacherId = String(row?.teacherId || '').trim();
    if (requireTeacher && !teacherId) throw new Error(`${label}: select one teacher.`);
    if (targetType !== 'date') {
      if (!sessionId) throw new Error(`${label}: select exactly one class session.`);
      const session = sessionMap.get(sessionId);
      if (!session) throw new Error(`${label}: selected session was not found in this class.`);
      const sessionDate = normalizeDateOnly(session?.date);
      if (!sessionDate) throw new Error(`${label}: selected session is missing a valid date.`);
      if (String(row?.sessionDate || '').trim() && normalizeDateOnly(row?.sessionDate) !== sessionDate) {
        throw new Error(`${label}: session date does not match the selected class session.`);
      }
    }
    const reportStartDate = normalizeDateOnly(row?.reportStartDate);
    const reportDueDate = normalizeDateOnly(row?.reportDueDate);
    if (!reportStartDate || !reportDueDate) throw new Error(`${label}: report start date and due date are required.`);
    if (reportStartDate > reportDueDate) throw new Error(`${label}: report start date cannot be after due date.`);
    if (firstSessionDate && reportStartDate < firstSessionDate) {
      throw new Error(`${label}: report start date cannot be before the first class session (${firstSessionDate}).`);
    }
    if (lastSessionDate && reportDueDate > lastSessionDate) {
      throw new Error(`${label}: report due date cannot be beyond the last class session (${lastSessionDate}).`);
    }
    const start = normalizeTimeValue(row?.taskStartTime);
    const end = normalizeTimeValue(row?.taskEndTime);
    if (targetType !== 'date' || start || end) {
      if (!start || !end) throw new Error(`${label}: task start/end time are required.`);
      if (start >= end) throw new Error(`${label}: task end time must be later than task start time.`);
    }
    if (row?.timesheetReflection === true) {
      const allocated = Number(row?.allocatedHours);
      if (!Number.isFinite(allocated) || allocated <= 0) {
        throw new Error(`${label}: allocated hours must be greater than zero when Timesheet reflection is enabled.`);
      }
    }
  });
}

function buildFallbackAssignmentTargetRows({
  sessions = [],
  hasSessionTargets,
  selectedSessionIds = [],
  selectedDateTargets = [],
  requestedReportStartDate = '',
  requestedReportDueDate = '',
  requestedTaskStartTime = '',
  requestedTaskEndTime = '',
  conflictPermitted = false,
  teacherIds = []
} = {}) {
  const sessionMap = new Map(
    (Array.isArray(sessions) ? sessions : [])
      .map((row) => [String(row?.sessionId || '').trim(), row])
      .filter(([id]) => Boolean(id))
  );
  if (hasSessionTargets) {
    return [...new Set((Array.isArray(selectedSessionIds) ? selectedSessionIds : [])
      .map((id) => String(id || '').trim())
      .filter(Boolean))]
      .map((sessionId) => {
        const sessionDate = normalizeDateOnly(sessionMap.get(sessionId)?.date);
        return {
          targetType: 'session',
          sessionId,
          sessionDate,
          dueDate: '',
          reportStartDate: normalizeDateOnly(requestedReportStartDate) || sessionDate,
          reportDueDate: normalizeDateOnly(requestedReportDueDate) || sessionDate,
          taskStartTime: normalizeTimeValue(requestedTaskStartTime),
          taskEndTime: normalizeTimeValue(requestedTaskEndTime),
          conflictPermitted: true,
          timesheetReflection: false,
          allocatedHours: 0,
          teacherId: String((Array.isArray(teacherIds) ? teacherIds[0] : '') || '').trim(),
          status: 'active'
        };
      });
  }

  const dates = [...new Set((Array.isArray(selectedDateTargets) ? selectedDateTargets : [])
    .map((date) => normalizeDateOnly(date))
    .filter(Boolean))];
  if (!dates.length && requestedReportDueDate) dates.push(normalizeDateOnly(requestedReportDueDate));
  return dates.filter(Boolean).map((date) => ({
    targetType: 'date',
    sessionId: '',
    sessionDate: date,
    dueDate: date,
    reportStartDate: normalizeDateOnly(requestedReportStartDate) || date,
    reportDueDate: normalizeDateOnly(requestedReportDueDate) || date,
    taskStartTime: normalizeTimeValue(requestedTaskStartTime),
    taskEndTime: normalizeTimeValue(requestedTaskEndTime),
    conflictPermitted: Boolean(conflictPermitted),
    timesheetReflection: false,
    allocatedHours: 0,
    teacherId: String((Array.isArray(teacherIds) ? teacherIds[0] : '') || '').trim(),
    status: 'active'
  }));
}

function buildClassInstructorSet(classRow) {
  const set = new Set();
  (Array.isArray(classRow?.instructors) ? classRow.instructors : []).forEach((inst) => {
    const personId = String(inst?.personId || '').trim();
    if (personId) set.add(personId);
  });
  return set;
}

function isArchivedInstance(instance) {
  return String(instance?.status || '').trim().toLowerCase() === 'archived';
}

function assertInstanceAssignmentConsistency(instance, assignment) {
  if (!assignment) {
    throw new Error('Report assignment for this instance is no longer available.');
  }
  if (!idsEqual(instance?.orgId, assignment?.orgId)) {
    throw new Error('Report instance no longer matches its assignment organization.');
  }
  if (!idsEqual(instance?.classId, assignment?.classId)) {
    throw new Error('Report instance no longer matches its assignment class.');
  }
  const { expectedTemplateId } = resolveInstanceExpectedTemplateFields(instance, assignment);
  if (!idsEqual(instance?.templateId, expectedTemplateId)) {
    throw new Error('Report instance no longer matches its assignment template.');
  }
}

async function assertNoAssignmentScheduleConflicts({
  reqUser,
  classData,
  sessions = [],
  selectedSessionIds = [],
  selectedDateTargets = [],
  teacherIds = [],
  requestedTaskStartTime = '',
  requestedTaskEndTime = '',
  conflictPermitted = false,
  excludeAssignmentId = ''
}) {
  const taskStartTime = normalizeTimeValue(requestedTaskStartTime);
  const taskEndTime = normalizeTimeValue(requestedTaskEndTime);
  if (!taskStartTime || !taskEndTime) {
    throw new Error('Task start/end time are required for schedule conflict validation.');
  }
  if (taskStartTime >= taskEndTime) {
    throw new Error('Task end time must be later than task start time.');
  }
  if (Boolean(conflictPermitted)) return;

  const uniqueTeacherIds = [...new Set((Array.isArray(teacherIds) ? teacherIds : []).map((id) => String(id || '').trim()).filter(Boolean))];
  if (!uniqueTeacherIds.length) return;

  const classId = String(classData?.id || classData?.classId || '').trim();
  const classTitle = String(classData?.title || classId || 'Class').trim() || 'Class';
  const selectedSessionSet = new Set((Array.isArray(selectedSessionIds) ? selectedSessionIds : []).map((id) => String(id || '').trim()).filter(Boolean));

  const candidateTargets = [];
  if (selectedSessionSet.size) {
    for (const sessionId of selectedSessionSet) {
      const session = (Array.isArray(sessions) ? sessions : []).find((row) => String(row?.sessionId || '').trim() === sessionId);
      if (!session) throw new Error(`Selected session ${sessionId} was not found in class ${classTitle}.`);
      const date = String(session?.date || '').trim();
      if (!date) throw new Error(`Selected session ${sessionId} is missing a valid date.`);
      candidateTargets.push({
        label: `${classTitle} ${sessionId}`,
        date,
        classId,
        sessionId,
        start: taskStartTime,
        end: taskEndTime
      });
    }
  } else {
    const uniqueDates = [...new Set((Array.isArray(selectedDateTargets) ? selectedDateTargets : []).map((d) => String(d || '').trim()).filter(Boolean))];
    uniqueDates.forEach((date) => {
      candidateTargets.push({
        label: `${classTitle} due ${date}`,
        date,
        classId,
        sessionId: '',
        start: taskStartTime,
        end: taskEndTime
      });
    });
  }

  if (!candidateTargets.length) return;

  const allClasses = await schoolDataService.fetchAllData('classes', {}, reqUser);
  const orgClasses = (Array.isArray(allClasses) ? allClasses : []).filter((row) => String(row?.orgId || '').trim() === String(classData?.orgId || '').trim());
  const statusMap = await sessionStatusPolicyService.getStatusMap(classData?.orgId || '', { includeInactive: true });

  const classSessionsMap = new Map();
  const classInstructorMap = new Map();
  for (const row of orgClasses) {
    const rowClassId = String(row?.id || '').trim();
    if (!rowClassId) continue;
    classInstructorMap.set(rowClassId, buildClassInstructorSet(row));
    // eslint-disable-next-line no-await-in-loop
    const classSessions = rowClassId === classId ? sessions : await schoolDataService.getClassSessions(rowClassId, reqUser);
    classSessionsMap.set(rowClassId, Array.isArray(classSessions) ? classSessions : []);
  }

  const allAssignments = await schoolRepositories.reportAssignments.list({
    query: {},
    scope: { canViewAll: true }
  });
  const existingAssignments = (Array.isArray(allAssignments) ? allAssignments : [])
    .filter((row) => String(row?.orgId || '').trim() === String(classData?.orgId || '').trim())
    .filter((row) => isActiveAssignmentStatus(row?.status))
    .filter((row) => !excludeAssignmentId || String(row?.id || '').trim() !== String(excludeAssignmentId).trim());

  for (const teacherId of uniqueTeacherIds) {
    for (const target of candidateTargets) {
      for (const row of orgClasses) {
        const rowClassId = String(row?.id || '').trim();
        if (!rowClassId) continue;
        const instructorSet = classInstructorMap.get(rowClassId) || new Set();
        const classSessions = classSessionsMap.get(rowClassId) || [];

        for (const session of classSessions) {
          if (sessionStatusPolicyService.shouldExcludeFromTeacherIndexByMap(statusMap, {
            status: session?.status,
            notes: session?.notes
          })) continue;
          const sessionDate = String(session?.date || '').trim();
          if (!sessionDate || sessionDate !== target.date) continue;
          const teacherAssigned = sessionDeliveryTeamService.isPersonOnSessionDelivery(session, teacherId)
            || (!sessionDeliveryTeamService.getSessionMainTeacherId(session) && instructorSet.has(teacherId));
          if (!teacherAssigned) continue;

          const sessionStart = normalizeTimeValue(session?.startTime);
          const sessionEnd = normalizeTimeValue(session?.endTime);
          if (!sessionStart || !sessionEnd) continue;
          if (!windowsOverlap(target.start, target.end, sessionStart, sessionEnd)) continue;

          throw new Error(
            `Schedule conflict for teacher ${teacherId}: ${target.label} (${target.date} ${target.start}-${target.end}) overlaps class session ` +
            `${row?.title || rowClassId} ${String(session?.sessionId || '').trim() || '(no id)'} (${sessionStart}-${sessionEnd}).`
          );
        }
      }

      for (const existing of existingAssignments) {
        if (Boolean(existing?.conflictPermitted) || inferAssignmentTargetType(existing) === 'session') continue;
        const existingTeachers = Array.isArray(existing?.teacherIds)
          ? existing.teacherIds.map((id) => String(id || '').trim()).filter(Boolean)
          : [];
        if (!existingTeachers.includes(teacherId)) continue;

        const existingDate = resolveAssignmentDate(existing);
        if (!existingDate || existingDate !== target.date) continue;
        const existingWindow = resolveAssignmentTimeWindow(existing, classSessionsMap);
        if (!existingWindow.start || !existingWindow.end) continue;
        if (!windowsOverlap(target.start, target.end, existingWindow.start, existingWindow.end)) continue;

        throw new Error(
          `Schedule conflict for teacher ${teacherId}: ${target.label} (${target.date} ${target.start}-${target.end}) overlaps ` +
          `report assignment ${existing.id} (${existingWindow.start}-${existingWindow.end}).`
        );
      }
    }

    for (let i = 0; i < candidateTargets.length; i += 1) {
      for (let j = i + 1; j < candidateTargets.length; j += 1) {
        const left = candidateTargets[i];
        const right = candidateTargets[j];
        if (left.date !== right.date) continue;
        if (!windowsOverlap(left.start, left.end, right.start, right.end)) continue;
        throw new Error(
          `Schedule conflict in selected targets for teacher ${teacherId}: "${left.label}" overlaps "${right.label}" on ${left.date}.`
        );
      }
    }
  }
}

async function loadMatrixInstances(assignment, reqUser) {
  const rowId = toPublicId(assignment.assignmentRowId);
  return schoolDataService.fetchAllData('reportInstances', {
    assignmentId__eq: assignment.id,
    ...(rowId && { assignmentRowId__eq: rowId })
  }, reqUser);
}

// An opt-out prevents a new pending report. A saved report for the same configured
// student can still be opened in Fill Reports and the semi-monthly review book.
async function resolveSavedMatrixTargets({
  assignment, targetRow, teacherId, assignmentRowId, reqUser, classStudentSet
}) {
  const rowId = toPublicId(targetRow.rowId);
  if (assignmentRowId && !idsEqual(assignmentRowId, rowId)) return null;
  const optedOut = new Set(reportRosterService.resolveReportOptOutStudentIds(assignment, targetRow));
  if (!optedOut.size) return null;
  const configured = reportRosterService.resolveConfiguredTargetStudentIds(assignment, targetRow) || [];
  const selected = inferAssignmentReportScope(assignment) === 'selected_students';
  const candidates = new Set(configured.filter((id) => optedOut.has(id) && (!selected || classStudentSet.has(id))));
  if (!candidates.size) return null;

  const instances = await loadMatrixInstances(assignment, reqUser);
  const saved = new Map();
  for (const instance of instances) {
    const studentId = toPublicId(instance.studentId);
    if (!candidates.has(studentId) || !toPublicId(instance.id) || isArchivedInstance(instance)) continue;
    if (!idsEqual(instance.orgId, assignment.orgId)
      || !idsEqual(instance.classId, assignment.classId)
      || !idsEqual(instance.templateId, assignment.templateId)
      || !idsEqual(instance.assignmentId, assignment.id)
      || toPublicId(instance.assignmentRowId) !== rowId
      || !idsEqual(instance.teacherId, teacherId)
      || toPublicId(instance.sessionId) !== toPublicId(assignment.sessionId)
      || toPublicId(instance.targetKey) !== 'student:' + studentId) continue;
    if (!saved.has(studentId)) saved.set(studentId, instance);
  }
  // Prefer the verified record if inconsistent duplicates share its target key.
  const verified = new Set(saved.values());
  return {
    instances: [...verified, ...instances.filter((instance) => !verified.has(instance))],
    saved: saved.keys()
  };
}

async function assertTemplateAccessible(templateId, reqUser, { notFoundMessage = 'Template not found.' } = {}) {
  const template = await schoolRepositories.reportTemplates.getById(templateId);
  if (!template) throw new Error(notFoundMessage);
  if (!isRecordAccessibleByOrg(template, reqUser)) {
    throw new Error('Template is not accessible in this organization.');
  }
  return template;
}

const reportIntegrityService = {
  loadMatrixInstances,

  async assertTemplateAccessible(templateId, reqUser, options = {}) {
    return assertTemplateAccessible(templateId, reqUser, options);
  },

  async assertAssignmentAccessible(assignmentId, reqUser) {
    const assignment = await schoolRepositories.reportAssignments.getById(assignmentId);
    if (!assignment) throw new Error('Assignment not found.');
    if (!isRecordAccessibleByOrg(assignment, reqUser)) {
      throw new Error('Assignment is not accessible in this organization.');
    }
    return assignment;
  },

  async assertTemplateScopeChangeCompatible({
    templateId,
    nextAllowedReportScopes,
    reqUser
  }) {
    const template = await assertTemplateAccessible(templateId, reqUser);
    const currentScopes = reportScopePolicy.resolveAllowedReportScopes(template);
    const nextScopes = reportScopePolicy.normalizeAllowedReportScopes(nextAllowedReportScopes);
    const removedScopes = currentScopes.filter((scope) => !nextScopes.includes(scope));
    if (!removedScopes.length) return { removedScopes: [], conflicts: [] };

    const assignments = await schoolDataService.fetchData('reportAssignments', {
      templateId__eq: templateId
    }, reqUser);
    const conflicts = (Array.isArray(assignments) ? assignments : [])
      .filter((assignment) => idsEqual(assignment?.templateId, templateId))
      .filter((assignment) => removedScopes.includes(inferAssignmentReportScope(assignment)));
    if (!conflicts.length) return { removedScopes, conflicts: [] };

    const preview = conflicts.slice(0, 10).map((assignment) => {
      const scope = inferAssignmentReportScope(assignment);
      return `${String(assignment?.id || 'unknown')} (${reportScopePolicy.getReportScopeLabel(scope)})`;
    });
    const remaining = conflicts.length - preview.length;
    const scopeLabels = removedScopes.map(reportScopePolicy.getReportScopeLabel).join(', ');
    throw new Error(
      `Cannot remove approved report scope${removedScopes.length === 1 ? '' : 's'} ${scopeLabels}. ` +
      `${conflicts.length} existing assignment${conflicts.length === 1 ? '' : 's'} use ` +
      `${removedScopes.length === 1 ? 'this scope' : 'these scopes'}: ${preview.join(', ')}` +
      `${remaining > 0 ? `, and ${remaining} more` : ''}.`
    );
  },

  async validateAssignmentCrossEntityContext({
    classId,
    templateId,
    reqUser,
    reportScope,
    hasSessionTargets,
    selectedSessionIds = [],
    selectedDateTargets = [],
    teacherIds = [],
    requestedTaskStartTime = '',
    requestedTaskEndTime = '',
    conflictPermitted = false,
    requestedReportStartDate = '',
    requestedReportDueDate = '',
    selectedTargetStudentIds = [],
    targetRows = [],
    excludeAssignmentId = '',
    validateOnlyRowIds = null,
    enrollmentValidationRowIds = null,
    rowValidationMode = ''
  }) {
    const {
      skipAllRowValidation,
      validateRowIdFilter
    } = resolveRowValidationScope({
      rowValidationMode,
      validateOnlyRowIds,
      enrollmentValidationRowIds
    });

    const [classData, sessions] = await Promise.all([
      schoolDataService.getDataById('classes', classId, reqUser),
      schoolDataService.getClassSessions(classId, reqUser)
    ]);

    if (!classData) throw new Error('Class not found or inaccessible.');

    if (!reportScopePolicy.REPORT_SCOPES.includes(String(reportScope || ''))) {
      throw new Error('Invalid report scope.');
    }

    const effectiveTargetRows = Array.isArray(targetRows) && targetRows.length
      ? targetRows
      : buildFallbackAssignmentTargetRows({
        sessions,
        hasSessionTargets,
        selectedSessionIds,
        selectedDateTargets,
        requestedReportStartDate,
        requestedReportDueDate,
        requestedTaskStartTime,
        requestedTaskEndTime,
        conflictPermitted,
        teacherIds
      });

    const targetRowsProvided = Array.isArray(targetRows) && targetRows.length > 0;
    const rowsToValidate = skipAllRowValidation
      ? []
      : (validateRowIdFilter && validateRowIdFilter.size
        ? effectiveTargetRows.filter((row) => validateRowIdFilter.has(String(row?.rowId || '').trim()))
        : effectiveTargetRows);

    const assignmentTemplateStub = { templateId, templateVersion: null };
    let template = null;
    if (!skipAllRowValidation) {
      const templateRows = rowsToValidate.length ? rowsToValidate : effectiveTargetRows;
      for (let index = 0; index < templateRows.length; index += 1) {
        const targetRow = templateRows[index];
        const rowTemplateFields = reportAssignmentModel.resolveTargetRowTemplateFields(assignmentTemplateStub, targetRow);
        const rowTemplateId = String(rowTemplateFields.templateId || templateId || '').trim();
        if (!rowTemplateId) throw new Error('Template is required for each target row.');
        // eslint-disable-next-line no-await-in-loop
        const loadedTemplate = await assertTemplateAccessible(rowTemplateId, reqUser, {
          notFoundMessage: 'Template not found.'
        });
        const allowedReportScopes = reportScopePolicy.resolveAllowedReportScopes(loadedTemplate);
        if (!allowedReportScopes.includes(String(reportScope || ''))) {
          throw new Error(
            `"${reportScopePolicy.getReportScopeLabel(reportScope)}" is not approved for the report template on target row ${index + 1}.`
          );
        }
        reportTargetDepartmentPolicy.assertTemplateMatchesClass(loadedTemplate, classData);
        if (!template) template = loadedTemplate;
      }
    }

    if (!template) {
      template = await assertTemplateAccessible(templateId, reqUser, { notFoundMessage: 'Template not found.' });
      const allowedReportScopes = reportScopePolicy.resolveAllowedReportScopes(template);
      if (!allowedReportScopes.includes(String(reportScope || ''))) {
        throw new Error(
          `"${reportScopePolicy.getReportScopeLabel(reportScope)}" is not approved for the selected report template.`
        );
      }
      reportTargetDepartmentPolicy.assertTemplateMatchesClass(template, classData);
    }

    if (targetRowsProvided && !skipAllRowValidation) {
      validateAssignmentTargetRowsAgainstSessions({
        targetRows: rowsToValidate.length ? rowsToValidate : effectiveTargetRows,
        sessions,
        requireTeacher: targetRowsProvided
      });
    }

    const effectiveDateTargets = targetRowsProvided
      ? [...new Set(effectiveTargetRows
        .map((row) => String(row?.dueDate || row?.sessionDate || '').trim())
        .filter(Boolean))]
      : (Array.isArray(selectedDateTargets)
        ? selectedDateTargets.map((d) => String(d || '').trim()).filter(Boolean)
        : []);
    if (!targetRowsProvided && !hasSessionTargets && !effectiveDateTargets.length && requestedReportDueDate) {
      effectiveDateTargets.push(String(requestedReportDueDate).trim());
    }
    if (!targetRowsProvided && !hasSessionTargets && !effectiveDateTargets.length) {
      throw new Error('Select at least one session, or provide due date (target date or report due date).');
    }

    if ((requestedReportStartDate && !requestedReportDueDate) || (!requestedReportStartDate && requestedReportDueDate)) {
      throw new Error('Provide both report start date and report due date, or leave both empty.');
    }

    const targetDates = [...new Set(effectiveTargetRows
      .map((row) => String(row?.reportDueDate || row?.dueDate || row?.sessionDate || '').trim())
      .filter(Boolean))];

    const studentScoped = reportScope === 'each_student' || reportScope === 'selected_students';
    const persistedUnionStudentIds = new Set();

    if (studentScoped) {
      if (skipAllRowValidation) {
        effectiveTargetRows.forEach((targetRow) => {
          (Array.isArray(targetRow?.targetStudentIds) ? targetRow.targetStudentIds : [])
            .map((id) => String(id || '').trim())
            .filter(Boolean)
            .forEach((studentId) => persistedUnionStudentIds.add(studentId));
        });
      } else for (let rowIndex = 0; rowIndex < effectiveTargetRows.length; rowIndex += 1) {
        const targetRow = effectiveTargetRows[rowIndex];
        const rowIdToken = String(targetRow?.rowId || '').trim();
        const skipEnrollmentValidation = validateRowIdFilter
          && validateRowIdFilter.size > 0
          && !validateRowIdFilter.has(rowIdToken);
        if (skipEnrollmentValidation) {
          (Array.isArray(targetRow?.targetStudentIds) ? targetRow.targetStudentIds : [])
            .map((id) => String(id || '').trim())
            .filter(Boolean)
            .forEach((studentId) => persistedUnionStudentIds.add(studentId));
          continue;
        }
        const rowStart = normalizeDateOnly(targetRow?.reportStartDate);
        const rowEnd = normalizeDateOnly(targetRow?.reportDueDate || targetRow?.dueDate || targetRow?.sessionDate);
        const rowLabel = buildTargetRowDisplayLabel(targetRow, rowIndex, rowStart, rowEnd);
        const rowPeriodLabel = rowStart && rowEnd ? `${rowStart} to ${rowEnd}` : `row ${rowIndex + 1}`;
        // eslint-disable-next-line no-await-in-loop
        const pickerStatuses = classEnrollmentReadService.getAssignmentPickerRosterStatusesForClass(classData);
        const eligible = await resolveClassStudentIds({
          classData,
          sessions,
          reqUser,
          startDate: rowStart,
          endDate: rowEnd,
          referenceDate: rowEnd,
          strictCanonical: true,
          canonicalStatuses: pickerStatuses
        });
        const eligibleSet = new Set(eligible);
        // eslint-disable-next-line no-await-in-loop
        const selectableForRow = await reportAssignmentStudentEligibilityService.resolveSelectablePersonIdsForTargetRow({
          classData,
          sessions,
          reqUser,
          targetRow
        });
        const selectableSet = new Set(selectableForRow);
        let rowStudentIds = Array.isArray(targetRow?.targetStudentIds)
          ? targetRow.targetStudentIds.map((id) => String(id || '').trim()).filter(Boolean)
          : [];
        // Legacy single-target saves only: do not apply assignment-wide student union to each row.
        if (!rowStudentIds.length && !targetRowsProvided && Array.isArray(selectedTargetStudentIds) && selectedTargetStudentIds.length) {
          rowStudentIds = selectedTargetStudentIds.map((id) => String(id || '').trim()).filter(Boolean);
        }
        if (reportScope === 'each_student' && !rowStudentIds.length) {
          rowStudentIds = [...selectableForRow];
        }
        if (reportScope === 'selected_students' && !rowStudentIds.length) {
          throw new Error(`Select at least one student for target row (${rowPeriodLabel}).`);
        }
        const invalidIds = rowStudentIds.filter((studentId) => !eligibleSet.has(studentId));
        if (invalidIds.length) {
          // eslint-disable-next-line no-await-in-loop
          const invalidLabels = await formatInvalidTargetStudentLabels(invalidIds, reqUser);
          throw new Error(buildInactiveEnrollmentForRowError({
            rowLabel,
            rowStart,
            rowEnd,
            invalidLabels
          }));
        }
        const notAttendanceEligibleIds = rowStudentIds.filter((studentId) => !selectableSet.has(studentId));
        if (notAttendanceEligibleIds.length) {
          if (reportScope === 'each_student') {
            rowStudentIds = rowStudentIds.filter((studentId) => selectableSet.has(studentId));
          } else {
          // eslint-disable-next-line no-await-in-loop
          const invalidLabels = await formatInvalidTargetStudentLabels(notAttendanceEligibleIds, reqUser);
          throw new Error(buildAttendanceEligibilityForRowError({
            rowId: rowIdToken,
            targetRow,
            rowIndex,
            rowStart,
            rowEnd,
            invalidLabels
          }));
          }
        }
        if (reportScope === 'each_student' && !rowStudentIds.length) {
          rowStudentIds = [...selectableForRow];
        }
        rowStudentIds.forEach((studentId) => persistedUnionStudentIds.add(studentId));
        effectiveTargetRows[rowIndex] = {
          ...targetRow,
          targetStudentIds: rowStudentIds
        };
      }
      if (!skipAllRowValidation && reportScope === 'each_student' && !persistedUnionStudentIds.size) {
        throw new Error('No students with active enrollment for any target row for "each student" scope.');
      }
    }

    const conflictRows = skipAllRowValidation
      ? []
      : (validateRowIdFilter && validateRowIdFilter.size
        ? effectiveTargetRows.filter((row) => validateRowIdFilter.has(String(row?.rowId || '').trim()))
        : effectiveTargetRows);
    for (const targetRow of conflictRows) {
      if (Boolean(targetRow?.conflictPermitted)) continue;
      // eslint-disable-next-line no-await-in-loop
      await assertNoAssignmentScheduleConflicts({
        reqUser,
        classData,
        sessions,
        selectedSessionIds: [targetRow.sessionId].filter(Boolean),
        selectedDateTargets: [targetRow.dueDate || targetRow.sessionDate].filter(Boolean),
        teacherIds: [targetRow.teacherId].filter(Boolean),
        requestedTaskStartTime: targetRow.taskStartTime,
        requestedTaskEndTime: targetRow.taskEndTime,
        conflictPermitted: Boolean(targetRow.conflictPermitted),
        excludeAssignmentId
      });
    }

    const classStudentIds = studentScoped ? [...persistedUnionStudentIds] : [];

    return {
      classData,
      sessions,
      template,
      classStudentIds,
      effectiveDateTargets,
      effectiveTargetRows,
      persistedTargetStudentIds: studentScoped ? [...persistedUnionStudentIds] : []
    };
  },

  async verifyReportAssignmentContext({
    assignmentId = '',
    previousAssignment = null,
    nextAssignmentPreview = null,
    validationInput = {}
  } = {}) {
    try {
      const validated = await this.validateAssignmentCrossEntityContext({
        ...validationInput,
        rowValidationMode: 'all',
        validateOnlyRowIds: null
      });
      const classReferenceSyncService = require('./classReferenceSyncService');
      const normalizedAssignmentId = String(
        assignmentId || validationInput.excludeAssignmentId || ''
      ).trim();
      const preview = {
        ...(previousAssignment || {}),
        ...(nextAssignmentPreview && typeof nextAssignmentPreview === 'object' ? nextAssignmentPreview : {}),
        targetRows: validated.effectiveTargetRows,
        templateId: validated.template?.id || validationInput.templateId,
        classId: validationInput.classId,
        reportScope: validationInput.reportScope,
        targetStudentIds: validated.persistedTargetStudentIds?.length
          ? validated.persistedTargetStudentIds
          : (nextAssignmentPreview?.targetStudentIds || previousAssignment?.targetStudentIds)
      };
      let staleInstances = [];
      let removedStudentInstances = [];
      if (normalizedAssignmentId && preview) {
        staleInstances = await classReferenceSyncService.listStaleReportInstancesForAssignmentTargetRows({
          assignmentId: normalizedAssignmentId,
          assignment: preview,
          reqUser: validationInput.reqUser
        });
        if (previousAssignment) {
          removedStudentInstances = await classReferenceSyncService.listReportInstancesForRemovedTargetStudents({
            assignmentId: normalizedAssignmentId,
            previousAssignment,
            nextAssignment: preview,
            reqUser: validationInput.reqUser
          });
        }
      }
      const instanceIssues = [...removedStudentInstances, ...staleInstances];
      const uniqueInstances = new Map();
      instanceIssues.forEach((row) => {
        if (row?.instanceId) uniqueInstances.set(row.instanceId, row);
      });
      const staleList = [...uniqueInstances.values()];
      const deletableInstanceIds = staleList
        .map((row) => String(row?.instanceId || '').trim())
        .filter(Boolean);
      const ok = staleList.length === 0;
      const confirmRequired = Boolean(normalizedAssignmentId && deletableInstanceIds.length);
      return {
        status: 'success',
        ok,
        confirmRequired,
        deletableInstanceIds,
        message: ok
          ? `All ${validated.effectiveTargetRows.length} target row(s) passed verification.`
          : `${staleList.length} report instance issue(s) found across target rows.`,
        validatedRowCount: validated.effectiveTargetRows.length,
        staleInstances: staleList,
        removedStudentInstances,
        effectiveTargetRows: validated.effectiveTargetRows
      };
    } catch (error) {
      return {
        status: 'error',
        ok: false,
        confirmRequired: false,
        deletableInstanceIds: [],
        message: String(error?.message || 'Validation failed.'),
        validatedRowCount: 0,
        staleInstances: [],
        removedStudentInstances: []
      };
    }
  },

  async previewAssignmentTargetRows({
    classId,
    targetRows = [],
    reqUser,
    excludeAssignmentId = ''
  }) {
    const cleanClassId = String(classId || '').trim();
    if (!cleanClassId) throw new Error('Class is required.');

    const [classData, sessions] = await Promise.all([
      schoolDataService.getDataById('classes', cleanClassId, reqUser),
      schoolDataService.getClassSessions(cleanClassId, reqUser)
    ]);
    if (!classData) throw new Error('Class not found or inaccessible.');

    const rows = Array.isArray(targetRows) ? targetRows : [];
    const results = [];

    for (let index = 0; index < rows.length; index += 1) {
      const row = rows[index];
      const errors = [];
      const conflicts = [];

      try {
        validateAssignmentTargetRowsAgainstSessions({
          targetRows: [row],
          sessions,
          requireTeacher: true
        });
      } catch (error) {
        errors.push(String(error?.message || error || 'Validation failed.'));
      }

      if (!errors.length && !Boolean(row?.conflictPermitted)) {
        try {
          // eslint-disable-next-line no-await-in-loop
          await assertNoAssignmentScheduleConflicts({
            reqUser,
            classData,
            sessions,
            selectedSessionIds: [row?.sessionId].filter(Boolean),
            selectedDateTargets: [row?.dueDate || row?.sessionDate].filter(Boolean),
            teacherIds: [row?.teacherId].filter(Boolean),
            requestedTaskStartTime: row?.taskStartTime,
            requestedTaskEndTime: row?.taskEndTime,
            conflictPermitted: Boolean(row?.conflictPermitted),
            excludeAssignmentId
          });
        } catch (error) {
          conflicts.push(String(error?.message || error || 'Schedule conflict detected.'));
        }
      }

      results.push({
        index,
        valid: !errors.length && !conflicts.length,
        errors,
        conflicts
      });
    }

    return { rows: results };
  },

  async resolveStartInstanceContext({
    assignmentId,
    assignmentRowId = '',
    reqUser,
    requestedTeacherId = '',
    fallbackTeacherId = '',
    requestedStudentId = '',
    includeSavedMatrixTargets = false
  }) {
    const baseAssignment = await this.assertAssignmentAccessible(assignmentId, reqUser);
    const targetRow = reportAssignmentModel.findEffectiveTargetRow(baseAssignment, assignmentRowId);
    if (!targetRow) throw new Error('Report assignment target row not found.');
    const assignment = reportAssignmentModel.applyTargetRowToAssignment(baseAssignment, targetRow);
    const rowTemplateFields = reportAssignmentModel.resolveTargetRowTemplateFields(baseAssignment, targetRow);
    const template = await assertTemplateAccessible(rowTemplateFields.templateId || assignment.templateId, reqUser, {
      notFoundMessage: 'Template not found for this assignment.'
    });

    const rowTeacherId = String(assignment?.teacherId || targetRow?.teacherId || '').trim();
    const rawTeacherId = String(
      rowTeacherId || requestedTeacherId || assignment.teacherIds?.[0] || fallbackTeacherId || ''
    ).trim();
    if (!rawTeacherId) throw new Error('Unable to resolve teacher id for report instance.');
    const teachers = await schoolDataService.fetchAllData('teachers', {}, reqUser);
    const teacherId = resolveTeacherTargetAgainstList(rawTeacherId, assignment.teacherIds, teachers) || rawTeacherId;
    if (
      !Array.isArray(assignment.teacherIds)
      || (!resolveTeacherTargetAgainstList(teacherId, assignment.teacherIds, teachers) && !canBypassOrgScope(reqUser))
    ) {
      throw new Error('Teacher is not listed in this assignment.');
    }

    const [classData, sessions] = await Promise.all([
      schoolDataService.getDataById('classes', assignment.classId, reqUser),
      schoolDataService.getClassSessions(assignment.classId, reqUser)
    ]);

    const reportScope = inferAssignmentReportScope(assignment);
    let referenceDate = String(assignment?.reportDueDate || assignment?.dueDate || assignment?.sessionDate || '').trim();
    if (!referenceDate && inferAssignmentTargetType(assignment) === 'session') {
      const sessionId = String(assignment?.sessionId || '').trim();
      if (sessionId) {
        const sessionMatch = (Array.isArray(sessions) ? sessions : [])
          .find((row) => String(row?.sessionId || '').trim() === sessionId);
        referenceDate = String(sessionMatch?.date || '').trim();
      }
    }
    const classStudentIds = await resolveClassStudentIds({
      classData,
      sessions,
      reqUser,
      startDate: normalizeDateOnly(assignment?.reportStartDate) || referenceDate,
      endDate: normalizeDateOnly(assignment?.reportDueDate) || referenceDate,
      referenceDate,
      strictCanonical: true
    });
    const classStudentSet = new Set(classStudentIds);
    const sessionId = String(assignment?.sessionId || '').trim();
    const sessionMatch = sessionId
      ? reportRosterService.findSessionInList(sessions, sessionId)
      : null;

    let targetStudentIds = [];
    if (reportScope === 'class') {
      targetStudentIds = [''];
    } else if (reportScope === 'each_student') {
      targetStudentIds = await reportRosterService.resolveEachStudentTargetPersonIds({
        assignment,
        targetRow,
        classData,
        sessions,
        session: sessionMatch,
        reqUser,
        resolveEnrollmentPersonIds: async () => classStudentIds
      });
    } else {
      targetStudentIds = await reportRosterService.resolveSelectedStudentTargetPersonIds({
        assignment,
        targetRow,
        classStudentSet,
        resolveEnrollmentPersonIds: async () => classStudentIds
      });
    }

    const matrixTargets = includeSavedMatrixTargets && reportScope !== 'class'
      ? await resolveSavedMatrixTargets({ assignment, targetRow, teacherId, assignmentRowId, reqUser, classStudentSet })
      : null;
    if (matrixTargets) targetStudentIds.push(...matrixTargets.saved);
    if (!targetStudentIds.length) {
      throw new Error(reportScope === 'each_student'
        ? 'No students found for this class assignment.'
        : 'No valid selected students are available for this assignment.');
    }

    const cleanRequestedStudentId = String(requestedStudentId || '').trim();
    if (cleanRequestedStudentId) {
      const students = await schoolDataService.fetchAllData('students', {}, reqUser);
      const matchedStudentTarget = resolveStudentTargetAgainstList(
        cleanRequestedStudentId,
        targetStudentIds,
        students
      );
      if (!matchedStudentTarget) {
        throw new Error('Requested student is not part of this assignment target.');
      }
      targetStudentIds = [matchedStudentTarget];
    }

    return {
      assignment,
      assignmentRow: targetRow,
      template,
      classData,
      sessions,
      teacherId,
      ...(matrixTargets && { matrixInstances: matrixTargets.instances }),
      targetStudentIds
    };
  },

  async getAccessibleInstanceOrThrow(instanceId, reqUser, options = {}) {
    const cleanId = toPublicId(instanceId);
    const accessContext = options?.accessContext && typeof options.accessContext === 'object'
      ? options.accessContext
      : {};
    const instance = cleanId
      ? await schoolDataService.getDataById('reportInstances', cleanId, reqUser, accessContext)
      : null;
    if (!instance) throw new Error('Report instance not found.');
    if (isArchivedInstance(instance)) {
      throw new Error('This report instance has been archived and cannot be opened.');
    }
    if (!isRecordAccessibleByOrg(instance, reqUser)) {
      throw new Error('Instance is not accessible in this organization.');
    }
    const assignment = await schoolRepositories.reportAssignments.getById(instance.assignmentId);
    const relinked = await relinkInstanceTemplateFromAssignmentRow(instance, assignment, reqUser);
    assertInstanceAssignmentConsistency(relinked, assignment);
    return relinked;
  },

  async getEditableInstanceOrThrow(instanceId, reqUser) {
    const instance = await this.getAccessibleInstanceOrThrow(instanceId, reqUser);
    const reportViewService = require('./reportViewService');
    const allowed = await reportViewService.canEditReportInstanceAnswers(instance, reqUser);
    if (!allowed) {
      const status = String(instance.status || '').trim().toLowerCase();
      if (status === 'locked') {
        const err = new Error('This report is locked and cannot be edited.');
        err.code = 'REPORT_INSTANCE_LOCKED';
        err.statusCode = 403;
        throw err;
      }
      if (status === 'submitted') {
        const err = new Error(
          'This report is submitted and can only be edited by an administrator. Ask an admin to reopen it as draft.'
        );
        err.code = 'REPORT_INSTANCE_SUBMITTED_READONLY';
        err.statusCode = 403;
        throw err;
      }
      const err = new Error('This report cannot be edited.');
      err.statusCode = 403;
      throw err;
    }
    return instance;
  },

  resolveInstanceDeleteEligibility(status) {
    const normalized = String(status || '').trim().toLowerCase();
    if (normalized === 'locked') {
      return {
        allowed: false,
        reason: 'Locked report instances cannot be deleted.'
      };
    }
    return { allowed: true, reason: '' };
  },

  resolveInstanceUnlockTargetStatus(_instance) {
    return 'submitted';
  },

  async assertInstanceUnlockable(instanceId, reqUser) {
    const instance = await this.getAccessibleInstanceOrThrow(instanceId, reqUser);
    if (String(instance.status || '').trim().toLowerCase() !== 'locked') {
      throw new Error('Only locked report instances can be unlocked.');
    }
    return instance;
  },

  async assertInstanceReopenable(instanceId, reqUser) {
    const instance = await this.getAccessibleInstanceOrThrow(instanceId, reqUser);
    if (String(instance.status || '').trim().toLowerCase() !== 'submitted') {
      throw new Error('Only submitted report instances can be reopened to draft.');
    }
    return instance;
  },

  async assertInstanceDeletable(instanceId, reqUser) {
    const instance = await this.getAccessibleInstanceOrThrow(instanceId, reqUser);
    const eligibility = this.resolveInstanceDeleteEligibility(instance.status);
    if (!eligibility.allowed) {
      throw new Error(eligibility.reason);
    }
    return instance;
  },

  async canViewerStartAssignmentReport({
    assignmentId,
    assignmentRowId = '',
    reqUser,
    requestedTeacherId = ''
  }) {
    const baseAssignment = await this.assertAssignmentAccessible(assignmentId, reqUser);
    const targetRow = reportAssignmentModel.findEffectiveTargetRow(baseAssignment, assignmentRowId);
    const assignment = targetRow
      ? reportAssignmentModel.applyTargetRowToAssignment(baseAssignment, targetRow)
      : baseAssignment;
    const teacherIds = Array.isArray(assignment?.teacherIds) ? assignment.teacherIds : [];
    const fallbackTeacherId = String(requestedTeacherId || reqUser?.personId || '').trim();
    if (!fallbackTeacherId) return false;
    if (canBypassOrgScope(reqUser)) return true;
    const teachers = await schoolDataService.fetchAllData('teachers', {}, reqUser);
    return Boolean(resolveTeacherTargetAgainstList(fallbackTeacherId, teacherIds, teachers));
  }
};

module.exports = reportIntegrityService;
