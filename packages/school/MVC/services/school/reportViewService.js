const schoolDataService = require('./schoolDataService');
const reportRuleEngineService = require('./reportRuleEngineService');
const schoolIdentityLookupService = require('./schoolIdentityLookupService');
const { requireCoreModule } = require('./schoolCoreContracts');
const paginate = requireCoreModule('MVC/utils/paginationHelper');
const { resolveDefaultPageSize } = require('./schoolPaginationUtils');
const { assertUniqueSessionIds } = require('./sessionIdService');
const uploadStorage = requireCoreModule('MVC/services/uploadStorageService');
const schoolFileService = require('./schoolFileService');
const schoolAdminAccessService = require('./schoolAdminAccessService');
const accessService = requireCoreModule('MVC/services/security');
const { SECTIONS, OPERATIONS } = require('../../../config/accessConstants');
const reportAssignmentModel = require('../../models/school/reportAssignmentModel');
const classEnrollmentReadService = require('./classEnrollmentReadService');
const schoolStudentProfileLinkService = require('./schoolStudentProfileLinkService');
const schoolPersonAccessService = require('./schoolPersonAccessService');
const reportFunderDocxService = require('./reportFunderDocxService');
const reportFunderPdfService = require('./reportFunderPdfService');
const sessionDeliveryTeamService = require('./sessionDeliveryTeamService');
const reportScopePolicy = require('./reportScopePolicy');
const reportPeriodBasePolicy = require('./reportPeriodBasePolicy');
const reportTargetDepartmentPolicy = require('./reportTargetDepartmentPolicy');
const reportRosterService = require('./reportRosterService');
const reportTemplateAiBindingService = require('./reportTemplateAiBindingService');
const reportAssignmentStudentEligibilityService = require('./reportAssignmentStudentEligibilityService');
const { idsEqual, toPublicId } = requireCoreModule('MVC/utils/idAdapter');

function isSchoolReportAdminViewer(reqUser) {
  return schoolAdminAccessService.isReportsInstancesAdminViewer(reqUser);
}

/**
 * Admins who may edit submitted reports and reopen them to draft for teachers.
 */
async function isReportInstanceAdminEditor(reqUser) {
  if (schoolAdminAccessService.isSuperAdmin(reqUser)) return true;
  const assignmentAdmin = await schoolAdminAccessService.isAdminForRequestAsync(
    reqUser,
    SECTIONS.SCHOOL_REPORTS_ASSIGNMENT,
    OPERATIONS.UPDATE
  );
  if (assignmentAdmin) return true;
  return schoolAdminAccessService.isAdminForRequestAsync(
    reqUser,
    SECTIONS.SCHOOL_REPORTS_INSTANCES,
    OPERATIONS.UPDATE
  );
}

/**
 * Status-based editability (caller still enforces route/access).
 * locked → nobody; submitted → admin editors only; draft → allowed.
 */
async function canEditReportInstanceAnswers(instance, reqUser) {
  const status = String(instance?.status || '').trim().toLowerCase();
  if (status === 'locked') return false;
  if (status === 'submitted') {
    return isReportInstanceAdminEditor(reqUser);
  }
  return true;
}

/** Super users only: unlock locked reports back to submitted. */
async function canUnlockReportInstance(reqUser) {
  return schoolAdminAccessService.isSuperAdmin(reqUser);
}

/** Admins (Family A/B) may lock reports or reopen submitted reports to draft for teachers. */
async function canLockReportInstance(reqUser) {
  return schoolAdminAccessService.canLockAndReopenReportInstancesAsync(reqUser);
}

/** Admins may reopen submitted reports to draft for teachers. */
async function canReopenReportInstanceToDraft(reqUser) {
  return schoolAdminAccessService.canLockAndReopenReportInstancesAsync(reqUser);
}

async function canRemoveReportInstancesFromMatrix(reqUser, matrixContext = {}) {
  if (schoolAdminAccessService.isSuperAdmin(reqUser)) return true;
  const classId = String(matrixContext.classId || '').trim();
  const sessionId = String(matrixContext.sessionId || '').trim();
  if (classId && sessionId) {
    const evaluation = await accessService.evaluateAccess({
      user: reqUser,
      sectionId: SECTIONS.SCHOOL_SESSIONS,
      operationId: OPERATIONS.UPDATE
    }).catch(() => null);
    return Boolean(evaluation?.allowed);
  }
  const deleteEval = await accessService.evaluateAccess({
    user: reqUser,
    sectionId: SECTIONS.SCHOOL_REPORTS_INSTANCES,
    operationId: OPERATIONS.DELETE
  }).catch(() => null);
  return Boolean(deleteEval?.allowed);
}

async function assertCanRemoveReportInstancesFromMatrix(reqUser, matrixContext = {}) {
  const allowed = await canRemoveReportInstancesFromMatrix(reqUser, matrixContext);
  if (!allowed) {
    throw new Error('You do not have permission to remove report instances from this matrix.');
  }
  return true;
}

async function canOpenClassSessionManager(reqUser, ipAddress = '') {
  if (schoolAdminAccessService.isSuperAdmin(reqUser)) return true;
  const operations = [OPERATIONS.READ_ALL, OPERATIONS.READ, OPERATIONS.UPDATE];
  for (const operationId of operations) {
    // eslint-disable-next-line no-await-in-loop
    const evaluation = await accessService.evaluateAccess({
      user: reqUser,
      sectionId: SECTIONS.SCHOOL_SESSIONS,
      operationId,
      ipAddress
    }).catch(() => null);
    if (evaluation?.allowed) return true;
  }
  return false;
}

/**
 * Removes a report assignment target row when no instances remain for that rowId.
 */
async function removeAssignmentTargetRowIfNoInstances(assignmentId, assignmentRowId, reqUser) {
  const normalizedAssignmentId = toPublicId(assignmentId);
  const normalizedRowId = String(assignmentRowId || '').trim();
  if (!normalizedAssignmentId || !normalizedRowId) {
    return { removed: false };
  }

  const instances = await schoolDataService.fetchData(
    'reportInstances',
    { page: 1, limit: 10000, assignmentId__eq: normalizedAssignmentId },
    reqUser
  );
  const stillOnRow = (Array.isArray(instances) ? instances : []).some((row) => {
    const rowId = String(row?.assignmentRowId || row?.rowId || '').trim();
    if (!rowId) return false;
    return rowId === normalizedRowId || idsEqual(rowId, normalizedRowId);
  });
  if (stillOnRow) return { removed: false };

  const assignment = await schoolDataService.getDataById('reportAssignments', normalizedAssignmentId, reqUser);
  if (!assignment) return { removed: false };

  const effectiveRows = reportAssignmentModel.getEffectiveTargetRows(assignment);
  const nextTargetRows = effectiveRows.filter((row) => {
    const rowId = String(row?.rowId || '').trim();
    if (!rowId) return true;
    return !(rowId === normalizedRowId || idsEqual(rowId, normalizedRowId));
  });
  if (nextTargetRows.length === effectiveRows.length) return { removed: false };

  const now = new Date().toISOString();
  await schoolDataService.updateData('reportAssignments', normalizedAssignmentId, {
    targetRows: nextTargetRows,
    audit: {
      ...(assignment.audit && typeof assignment.audit === 'object' ? assignment.audit : {}),
      lastUpdateUser: reqUser?.id || '',
      lastUpdateDateTime: now
    }
  }, reqUser);

  return { removed: true };
}

/**
 * After an instance is deleted, drop the student from explicit assignment targets so
 * instance lists do not show a synthetic pending row for the same slot.
 */
async function removeStudentFromAssignmentTargetAfterInstanceDelete(
  assignmentId,
  assignmentRowId,
  studentId,
  reqUser
) {
  const normalizedAssignmentId = toPublicId(assignmentId);
  const normalizedStudentId = toPublicId(studentId);
  const normalizedRowId = String(assignmentRowId || '').trim();
  if (!normalizedAssignmentId || !normalizedStudentId) {
    return { removedStudentFromTarget: false };
  }

  const students = await schoolDataService.fetchAllData('students', {}, reqUser);
  const optOutTokens = reportRosterService.expandStudentIdentityTokens(normalizedStudentId, students);
  const studentTokenSet = optOutTokens.length ? optOutTokens : [normalizedStudentId];
  const instanceMatchesDeletedStudent = (row) => {
    const instanceStudentId = toPublicId(row?.studentId);
    if (!instanceStudentId) return false;
    return studentTokenSet.some((token) => idsEqual(instanceStudentId, token));
  };

  const instances = await schoolDataService.fetchData(
    'reportInstances',
    { page: 1, limit: 10000, assignmentId__eq: normalizedAssignmentId },
    reqUser
  );
  const studentStillHasInstance = (Array.isArray(instances) ? instances : []).some((row) => {
    if (!instanceMatchesDeletedStudent(row)) return false;
    if (!normalizedRowId) return true;
    const rowId = String(row?.assignmentRowId || '').trim();
    return rowId === normalizedRowId || idsEqual(rowId, normalizedRowId);
  });
  if (studentStillHasInstance) return { removedStudentFromTarget: false };

  const assignment = await schoolDataService.getDataById('reportAssignments', normalizedAssignmentId, reqUser);
  if (!assignment) return { removedStudentFromTarget: false };

  const effectiveRows = reportAssignmentModel.getEffectiveTargetRows(assignment);
  let changed = false;
  let removedStudentFromTarget = false;
  const nextTargetRows = [];

  const rowMatchesDeleteTarget = (row) => {
    const rowId = String(row?.rowId || '').trim();
    if (!normalizedRowId) return true;
    return rowId === normalizedRowId || idsEqual(rowId, normalizedRowId);
  };

  effectiveRows.forEach((row) => {
  let nextRow = row;
  let rowChanged = false;

  const currentIds = Array.isArray(row?.targetStudentIds)
    ? row.targetStudentIds.map((id) => toPublicId(id)).filter(Boolean)
    : [];
  if (rowMatchesDeleteTarget(row) && currentIds.some((id) => studentTokenSet.some((token) => idsEqual(id, token)))) {
    removedStudentFromTarget = true;
    rowChanged = true;
    const nextIds = currentIds.filter((id) => !studentTokenSet.some((token) => idsEqual(id, token)));
    nextRow = { ...row, targetStudentIds: nextIds };
  }

  const optOut = reportRosterService.mergeReportOptOutStudentIds(nextRow, studentTokenSet);
  if (optOut.added) {
    nextRow = optOut.row;
    rowChanged = true;
    removedStudentFromTarget = true;
  }
  if (rowChanged) changed = true;
  nextTargetRows.push(nextRow);
  });

  let legacyTargetStudentIds = Array.isArray(assignment.targetStudentIds)
    ? assignment.targetStudentIds.map((id) => toPublicId(id)).filter(Boolean)
    : [];
  const hadInLegacy = legacyTargetStudentIds.some((id) => studentTokenSet.some((token) => idsEqual(id, token)));
  if (hadInLegacy) {
    removedStudentFromTarget = true;
    changed = true;
    legacyTargetStudentIds = legacyTargetStudentIds.filter(
      (id) => !studentTokenSet.some((token) => idsEqual(id, token))
    );
  }

  let legacyOptOutStudentIds = Array.isArray(assignment.reportOptOutStudentIds)
    ? assignment.reportOptOutStudentIds.map((id) => toPublicId(id)).filter(Boolean)
    : [];
  const assignmentOptOut = reportRosterService.mergeReportOptOutStudentIds(
    { reportOptOutStudentIds: legacyOptOutStudentIds },
    studentTokenSet
  );
  if (assignmentOptOut.added) {
    legacyOptOutStudentIds = assignmentOptOut.row.reportOptOutStudentIds;
    removedStudentFromTarget = true;
    changed = true;
  }

  if (!changed) return { removedStudentFromTarget: false };

  const now = new Date().toISOString();
  await schoolDataService.updateData('reportAssignments', normalizedAssignmentId, {
    targetRows: nextTargetRows,
    ...(hadInLegacy ? { targetStudentIds: legacyTargetStudentIds } : {}),
    ...(assignmentOptOut.added ? { reportOptOutStudentIds: legacyOptOutStudentIds } : {}),
    audit: {
      ...(assignment.audit && typeof assignment.audit === 'object' ? assignment.audit : {}),
      lastUpdateUser: reqUser?.id || '',
      lastUpdateDateTime: now
    }
  }, reqUser);

  return { removedStudentFromTarget };
}

function isVisualOnlyReportField(field = {}) {
  const type = String(field?.type || '').trim().toLowerCase();
  return type === 'section' || type === 'subheader' || type === 'row_break';
}

/** Teacher-modifiable status for shared-field sibling gates (draft only). */
function isTeacherModifiableInstanceStatus(status) {
  return String(status || '').trim().toLowerCase() === 'draft';
}

function templateHasSharedStudentFields(template) {
  const fields = Array.isArray(template?.schema?.fields) ? template.schema.fields : [];
  return fields.some((field) => (
    field?.sharedAcrossStudents === true
    && field?.id
    && !isVisualOnlyReportField(field)
  ));
}

/**
 * Shared assignment answers may be written only when every other instance
 * on the assignment is draft (or there are no siblings / no shared fields).
 */
function cleanAssignmentRowId(value) {
  return String(value || '').trim();
}

function filterInstancesForAssignmentRow(instances = [], assignmentRowId = '') {
  const rowScope = cleanAssignmentRowId(assignmentRowId);
  if (!rowScope) return Array.isArray(instances) ? instances : [];
  return (Array.isArray(instances) ? instances : []).filter(
    (inst) => cleanAssignmentRowId(inst?.assignmentRowId) === rowScope
  );
}

function evaluateSharedFieldsEditability({
  assignment,
  template,
  instances,
  currentInstanceId = '',
  assignmentRowId = '',
  allowAdminOverride = false
} = {}) {
  const reportService = require('./reportService');
  const studentTargeted = reportService.isStudentTargetedScope(assignment?.reportScope);
  const hasSharedFields = studentTargeted && templateHasSharedStudentFields(template);
  const empty = {
    hasSharedFields: Boolean(hasSharedFields),
    sharedFieldsEditable: true,
    blockingSiblingCount: 0,
    blockingSiblings: [],
    reason: '',
    adminOverride: false
  };
  if (!hasSharedFields) return empty;

  const currentId = String(currentInstanceId || '').trim();
  const assignmentId = toPublicId(assignment?.id || '');
  const siblings = (Array.isArray(instances) ? instances : []).filter((inst) => {
    const id = String(inst?.id || '').trim();
    if (!id) return false;
    if (currentId && idsEqual(id, currentId)) return false;
    if (assignmentId && toPublicId(inst?.assignmentId) && !idsEqual(inst.assignmentId, assignmentId)) {
      return false;
    }
    return true;
  });
  const scopedSiblings = filterInstancesForAssignmentRow(siblings, assignmentRowId);

  const blockingSiblings = scopedSiblings
    .filter((inst) => !isTeacherModifiableInstanceStatus(inst?.status))
    .map((inst) => ({
      id: String(inst.id || '').trim(),
      status: String(inst.status || '').trim().toLowerCase() || 'unknown',
      studentId: toPublicId(inst.studentId || '')
    }));

  if (!blockingSiblings.length) {
    return {
      ...empty,
      hasSharedFields: true,
      sharedFieldsEditable: true
    };
  }

  // Admins may edit shared values on submitted/locked sibling sets; teachers stay gated to draft-only peers.
  if (allowAdminOverride === true) {
    return {
      hasSharedFields: true,
      sharedFieldsEditable: true,
      blockingSiblingCount: blockingSiblings.length,
      blockingSiblings,
      reason: '',
      adminOverride: true
    };
  }

  const statuses = [...new Set(blockingSiblings.map((row) => row.status))].join(', ');
  const reason = blockingSiblings.length === 1
    ? `Shared fields are read-only because another student report on this assignment is ${blockingSiblings[0].status}. Reopen that report to draft (or Reopen All) before editing shared values.`
    : `Shared fields are read-only because ${blockingSiblings.length} other student reports on this assignment are not draft (${statuses}). Reopen those reports to draft before editing shared values.`;

  return {
    hasSharedFields: true,
    sharedFieldsEditable: false,
    blockingSiblingCount: blockingSiblings.length,
    blockingSiblings,
    reason,
    adminOverride: false
  };
}

async function loadAssignmentInstancesForSharedGate(assignmentId, reqUser, options = {}) {
  const id = toPublicId(assignmentId);
  if (!id) return [];
  const rows = await schoolDataService.fetchData('reportInstances', {
    assignmentId__eq: id,
    page: 1,
    limit: 10000
  }, reqUser);
  const list = Array.isArray(rows) ? rows : [];
  return filterInstancesForAssignmentRow(list, options?.assignmentRowId);
}

/**
 * Preview whether shared fields will stay locked after reopening one submitted instance to draft.
 */
function evaluateSharedFieldsLockAfterReopen({
  assignment,
  template,
  instances,
  reopeningInstanceId = '',
  assignmentRowId = ''
} = {}) {
  const evaluation = evaluateSharedFieldsEditability({
    assignment,
    template,
    instances,
    currentInstanceId: reopeningInstanceId,
    assignmentRowId
  });
  return {
    ...evaluation,
    sharedFieldsWillBeLocked: evaluation.hasSharedFields && !evaluation.sharedFieldsEditable
  };
}

async function canExportReportInstance(reqUser) {
  if (schoolAdminAccessService.isSuperAdmin(reqUser)) return true;
  const evaluation = await accessService.evaluateAccess({
    user: reqUser,
    sectionId: SECTIONS.SCHOOL_REPORTS_INSTANCES,
    operationId: OPERATIONS.EXPORT
  }).catch(() => null);
  return Boolean(evaluation?.allowed);
}

function parseJsonSafe(v, fallback) {
  if (v === undefined || v === null || v === '') return fallback;
  try {
    return JSON.parse(v);
  } catch (_) {
    return fallback;
  }
}

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function parseStringArrayField(rawValue) {
  const pushClean = (acc, value) => {
    const clean = String(value || '').trim();
    if (clean) acc.push(clean);
    return acc;
  };

  if (Array.isArray(rawValue)) {
    return rawValue.reduce(pushClean, []);
  }

  if (rawValue === undefined || rawValue === null) return [];

  const text = String(rawValue).trim();
  if (!text) return [];

  if (text.startsWith('[')) {
    const parsed = parseJsonSafe(text, []);
    if (Array.isArray(parsed)) return parsed.reduce(pushClean, []);
  }

  return text.split(',').reduce(pushClean, []);
}

function parseDateOnlyList(rawValue) {
  const seen = new Set();
  return parseStringArrayField(rawValue)
    .filter((date) => /^\d{4}-\d{2}-\d{2}$/.test(date))
    .filter((date) => {
      if (seen.has(date)) return false;
      seen.add(date);
      return true;
    });
}

function parseDateOnlyValue(rawValue) {
  const value = String(rawValue || '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : '';
}

function parseTimeValue(rawValue) {
  const value = String(rawValue || '').trim();
  if (!/^\d{2}:\d{2}$/.test(value)) return '';
  const [hRaw, mRaw] = value.split(':');
  const hour = Number(hRaw);
  const minute = Number(mRaw);
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) return '';
  if (!Number.isInteger(minute) || minute < 0 || minute > 59) return '';
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

function parseBooleanFlag(rawValue, fallback = false) {
  if (typeof rawValue === 'boolean') return rawValue;
  if (rawValue === undefined || rawValue === null || rawValue === '') return Boolean(fallback);
  const value = String(rawValue).trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(value)) return true;
  if (['0', 'false', 'no', 'off'].includes(value)) return false;
  return Boolean(fallback);
}

function parseRequiredGradebookSkillsFromBody(body = {}, existingTemplate = null) {
  const raw = body.requiredGradebookSkillsJson;
  if (raw === undefined || raw === null || raw === '') {
    return Array.isArray(existingTemplate?.requiredGradebookSkills)
      ? [...existingTemplate.requiredGradebookSkills]
      : [];
  }
  let parsed = raw;
  if (typeof parsed === 'string') {
    try {
      parsed = JSON.parse(parsed);
    } catch {
      parsed = String(parsed).split(/[,|\n]/).map((item) => String(item || '').trim()).filter(Boolean);
    }
  }
  return Array.isArray(parsed) ? parsed : [];
}

function parseTargetRowsField(rawValue) {
  const parsed = Array.isArray(rawValue) ? rawValue : parseJsonSafe(rawValue, []);
  if (!Array.isArray(parsed)) return [];
  return parsed
    .filter((row) => row && typeof row === 'object' && !Array.isArray(row))
    .map((row) => ({
      rowId: String(row.rowId || '').trim(),
      targetType: String(row.targetType || 'session').trim().toLowerCase() || 'session',
      sessionId: String(row.sessionId || '').trim(),
      sessionDate: parseDateOnlyValue(row.sessionDate),
      dueDate: parseDateOnlyValue(row.dueDate),
      reportStartDate: parseDateOnlyValue(row.reportStartDate),
      reportDueDate: parseDateOnlyValue(row.reportDueDate),
      taskStartTime: parseTimeValue(row.taskStartTime),
      taskEndTime: parseTimeValue(row.taskEndTime),
      conflictPermitted: parseBooleanFlag(row.conflictPermitted, false),
      timesheetReflection: parseBooleanFlag(row.timesheetReflection, false),
      conductRequiredBeforeFill: parseBooleanFlag(row.conductRequiredBeforeFill, true),
      allocatedHours: (() => {
        const n = parseFloat(row.allocatedHours);
        return Number.isFinite(n) ? n : 0;
      })(),
      teacherId: String(row.teacherId || '').trim(),
      status: String(row.status || 'active').trim().toLowerCase() || 'active',
      notes: String(row.notes || '').trim(),
      targetStudentIds: [...new Set(parseStringArrayField(row.targetStudentIds))],
      templateId: String(row.templateId || '').trim(),
      templateVersion: (() => {
        const n = Number(row.templateVersion);
        return Number.isFinite(n) && n >= 1 ? Math.min(1000, Math.floor(n)) : 0;
      })()
    }));
}

function getEffectiveAssignmentRows(assignment = {}) {
  if (reportAssignmentModel && typeof reportAssignmentModel.getEffectiveTargetRows === 'function') {
    return reportAssignmentModel.getEffectiveTargetRows(assignment);
  }
  return [];
}

function applyAssignmentRow(assignment = {}, row = null) {
  if (reportAssignmentModel && typeof reportAssignmentModel.applyTargetRowToAssignment === 'function') {
    return reportAssignmentModel.applyTargetRowToAssignment(assignment, row);
  }
  return assignment;
}

function resolveInstanceReportDueDate(instance = {}, assignment = {}, targetRow = findAssignmentRow(assignment, instance.assignmentRowId || '')) {
  return parseDateOnlyValue(
    targetRow?.reportDueDate ||
    targetRow?.dueDate ||
    assignment?.reportDueDate ||
    assignment?.dueDate ||
    instance?.sessionDate ||
    ''
  );
}

function parseFilterIdList(value) {
  if (Array.isArray(value)) {
    return value.map((item) => toPublicId(item)).filter(Boolean);
  }
  return String(value || '')
    .split(',')
    .map((item) => toPublicId(item.trim()))
    .filter(Boolean);
}

function findAssignmentRow(assignment = {}, rowId = '') {
  if (reportAssignmentModel && typeof reportAssignmentModel.findEffectiveTargetRow === 'function') {
    return reportAssignmentModel.findEffectiveTargetRow(assignment, rowId);
  }
  return null;
}

function resolveReportPeriod({ requestedStartDate = '', requestedDueDate = '', selectedSessionIds = [], selectedDateTargets = [], sessions = [] }) {
  const start = parseDateOnlyValue(requestedStartDate);
  const due = parseDateOnlyValue(requestedDueDate);
  if (start && due) return { reportStartDate: start, reportDueDate: due };

  const dates = [];
  const sessionIdSet = new Set((Array.isArray(selectedSessionIds) ? selectedSessionIds : []).map((id) => String(id || '').trim()).filter(Boolean));
  (Array.isArray(sessions) ? sessions : []).forEach((session) => {
    const sid = String(session?.sessionId || '').trim();
    if (!sid || !sessionIdSet.has(sid)) return;
    const date = parseDateOnlyValue(session?.date);
    if (date) dates.push(date);
  });
  (Array.isArray(selectedDateTargets) ? selectedDateTargets : []).forEach((date) => {
    const clean = parseDateOnlyValue(date);
    if (clean) dates.push(clean);
  });

  if (!dates.length) return { reportStartDate: '', reportDueDate: '' };
  dates.sort();
  return {
    reportStartDate: dates[0],
    reportDueDate: dates[dates.length - 1]
  };
}

function inferAssignmentTargetType(row) {
  const explicit = String(row?.targetType || '').trim().toLowerCase();
  if (explicit === 'date') return 'date';
  if (explicit === 'session') return 'session';
  return String(row?.sessionId || '').trim() ? 'session' : 'date';
}

function inferAssignmentReportScope(row) {
  try {
    return reportScopePolicy.normalizeReportScope(row?.reportScope);
  } catch (_) {
    return 'class';
  }
}

function getClassStudentIds(classData, sessions = []) {
  const out = new Set();
  const sessionRows = Array.isArray(sessions) ? sessions : [];
  sessionRows.forEach((session) => {
    const roster = Array.isArray(session?.roster) ? session.roster : [];
    roster.forEach((row) => {
      const personId = String(row?.personId || '').trim();
      if (personId) out.add(personId);
    });
  });

  return [...out];
}

function normalizeDateOnly(value) {
  const token = String(value || '').trim();
  if (!token) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(token)) return token;
  const parsed = new Date(token);
  if (Number.isNaN(parsed.getTime())) return '';
  return parsed.toISOString().slice(0, 10);
}

function normalizeClassRegistrationMode(value) {
  return String(value || '').trim().toLowerCase() === 'rolling' ? 'rolling' : 'term_based';
}

function buildClassLifecycleSnapshot(classRow = {}) {
  const registrationMode = normalizeClassRegistrationMode(classRow?.registrationMode);
  const parsedCycleNo = Number.parseInt(String(classRow?.cycleNo || '').trim(), 10);
  const cycleNo = Number.isFinite(parsedCycleNo) && parsedCycleNo > 0 ? parsedCycleNo : 1;
  return {
    registrationMode,
    cycleNo,
    cycleGroupId: String(classRow?.cycleGroupId || '').trim(),
    cycleStartDate: String(classRow?.cycleStartDate || '').trim(),
    cycleEndDate: String(classRow?.cycleEndDate || '').trim(),
    isClosedForNewEnrollment: classRow?.isClosedForNewEnrollment === true || String(classRow?.isClosedForNewEnrollment || '').trim().toLowerCase() === 'true',
    previousClassId: String(classRow?.previousClassId || '').trim(),
    nextClassId: String(classRow?.nextClassId || '').trim()
  };
}

async function resolveClassStudentIds({
  classData, sessions = [], reqUser, referenceDate = '', students = [],
  prefetchedPeriods, studentRecordToPersonId, sessionDates
} = {}) {
  const classId = String(classData?.id || '').trim();
  if (!classId) return [];
  const snapshot = await classEnrollmentReadService.listActiveStudentIdsForClass({
    classId,
    classItem: classData,
    reqUser,
    activeOrgId: classData?.orgId,
    prefetchedPeriods,
    sessionDates: sessionDates || (Array.isArray(sessions) ? sessions : []).map((row) => String(row?.date || '').trim()).filter(Boolean),
    startDate: referenceDate,
    endDate: referenceDate,
    canonicalStatuses: classEnrollmentReadService.getReportRosterStatusesForClass(classData)
  });
  const activeStudentIds = snapshot?.studentIds instanceof Set ? [...snapshot.studentIds] : [];
  if (!activeStudentIds.length) return [];

  const studentToPersonMap = studentRecordToPersonId || buildRecordIdToPersonIdMaps({
    students: Array.isArray(students) && students.length
      ? students
      : await schoolDataService.fetchAllData('students', {}, reqUser)
  }).studentRecordToPersonId;

  const personIds = new Set();
  activeStudentIds.forEach((studentId) => {
    const resolved = String(studentToPersonMap.get(String(studentId || '').trim()) || '').trim();
    if (resolved) personIds.add(resolved);
  });
  return [...personIds];
}

function buildClassStudentOptionsFromIds(studentIds = [], sessions = [], personMap = new Map()) {
  const ids = Array.isArray(studentIds) ? studentIds : [];
  const rosterNameMap = new Map();
  (Array.isArray(sessions) ? sessions : []).forEach((session) => {
    const roster = Array.isArray(session?.roster) ? session.roster : [];
    roster.forEach((row) => {
      const personId = String(row?.personId || '').trim();
      const label = String(row?.name || '').trim();
      if (personId && label && !rosterNameMap.has(personId)) rosterNameMap.set(personId, label);
    });
  });
  return ids
    .map((personId) => ({
      id: personId,
      name: personMap.get(personId) || rosterNameMap.get(personId) || personId
    }))
    .sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
}

function buildClassStudentOptions(classData, sessions, personMap) {
  const ids = getClassStudentIds(classData, sessions);
  const rosterNameMap = new Map();
  (Array.isArray(sessions) ? sessions : []).forEach((session) => {
    const roster = Array.isArray(session?.roster) ? session.roster : [];
    roster.forEach((row) => {
      const personId = String(row?.personId || '').trim();
      const label = String(row?.name || '').trim();
      if (personId && label && !rosterNameMap.has(personId)) rosterNameMap.set(personId, label);
    });
  });
  return ids
    .map((personId) => ({
      id: personId,
      name: personMap.get(personId) || rosterNameMap.get(personId) || personId
    }))
    .sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
}

function getScopedActiveOrgId(reqUser) {
  if (!reqUser) return '';
  return toPublicId(reqUser.activeOrgId);
}

function getActiveOrgRoleSet(reqUser) {
  const activeOrgId = getScopedActiveOrgId(reqUser);
  if (!activeOrgId) return new Set();
  const memberships = Array.isArray(reqUser?.allowedOrgs) ? reqUser.allowedOrgs : [];
  const membership = memberships.find((row) => idsEqual(row?.orgId, activeOrgId)) || null;
  const rawRoles = Array.isArray(membership?.roles) ? membership.roles : (membership?.role ? [membership.role] : []);
  return new Set(rawRoles.map((role) => String(role || '').trim().toLowerCase()).filter(Boolean));
}

function canBypassOrgScope(reqUser) {
  if (!reqUser) return false;
  if (!schoolAdminAccessService.isSuperAdmin(reqUser)) return false;
  return String(getScopedActiveOrgId(reqUser) || '').toUpperCase() === 'SYSTEM';
}

function isRecordAccessibleByOrg(record, reqUser) {
  if (!record) return false;
  if (canBypassOrgScope(reqUser)) return true;
  const activeOrgId = getScopedActiveOrgId(reqUser);
  if (!activeOrgId) return false;
  return idsEqual(record.orgId, activeOrgId);
}

function filterRecordsByOrg(rows, reqUser) {
  const list = Array.isArray(rows) ? rows : [];
  if (canBypassOrgScope(reqUser)) return list;
  const activeOrgId = getScopedActiveOrgId(reqUser);
  if (!activeOrgId) return [];
  return list.filter((row) => idsEqual(row?.orgId, activeOrgId));
}

function normalizeStoredUploadRef(storedPath = '', storedUrl = '') {
  const uploadUrl = String(storedUrl || '').trim();
  const pathToken = String(storedPath || '').trim();
  if (uploadUrl && uploadStorage.isUploadReference(uploadUrl)) return uploadUrl;
  if (pathToken && uploadStorage.isUploadReference(pathToken)) return pathToken;
  const combined = pathToken || uploadUrl;
  if (!combined) return '';
  try {
    return uploadStorage.normalizeReference(combined);
  } catch (error) {
    if (uploadStorage.isRemoteUploadBackend()) {
      throw new Error('Uploaded file must be stored as an /uploads/ URL when using remote upload storage.');
    }
    return combined;
  }
}

function resolveUploadedFileRecord(file) {
  if (!file) return null;
  try {
    const canonicalRef = schoolFileService.resolveMulterStoredRef(file);
    return {
      fileName: String(file.filename),
      originalName: String(file.originalname || file.filename),
      path: canonicalRef,
      url: canonicalRef,
      uploadedAt: new Date().toISOString()
    };
  } catch (_) {
    return null;
  }
}

function buildSchemaFromBuilderPayload(body) {
  const schemaFromHidden = parseJsonSafe(body.schemaJson, null);
  if (schemaFromHidden && Array.isArray(schemaFromHidden.fields)) return schemaFromHidden;
  return {
    version: Number(body.schemaVersion || 1) || 1,
    fields: []
  };
}

function buildPlaceholderMapFromPayload(body) {
  const mapFromHidden = parseJsonSafe(body.placeholderMapJson, null);
  return mapFromHidden && typeof mapFromHidden === 'object' ? mapFromHidden : {};
}

function buildPdfFieldMapFromPayload(body) {
  const mapFromHidden = parseJsonSafe(body.pdfFieldMapJson || body.pdfFieldMap, null);
  return isPlainObject(mapFromHidden) ? mapFromHidden : {};
}

function findDuplicateTopLevelJsonKeys(text) {
  const trimmed = String(text || '').trim();
  if (!trimmed) return [];
  const seen = new Set();
  const duplicates = [];
  const keyPattern = /"((?:\\.|[^"\\])*)"\s*:/g;
  let match;
  while ((match = keyPattern.exec(trimmed)) !== null) {
    let key = match[1];
    try {
      key = JSON.parse(`"${match[1]}"`);
    } catch (_) {}
    if (seen.has(key)) {
      if (!duplicates.includes(key)) duplicates.push(key);
    } else {
      seen.add(key);
    }
  }
  return duplicates;
}

function parsePdfFieldMapText(text) {
  const trimmed = String(text || '').trim();
  if (!trimmed) return { map: {}, duplicates: [] };
  const duplicates = findDuplicateTopLevelJsonKeys(trimmed);
  if (duplicates.length) return { map: null, duplicates };
  let map;
  try {
    map = JSON.parse(trimmed);
  } catch (error) {
    throw new Error(error?.message || 'PDF Field Map must be valid JSON.');
  }
  if (!isPlainObject(map)) {
    throw new Error('PDF Field Map must be a JSON object.');
  }
  return { map, duplicates: [] };
}

async function buildPersonNameMap(reqUser) {
  const payload = await schoolIdentityLookupService.listSchoolPersonRecords({
    reqUser,
    requireSchoolRole: false,
    query: { limit: 1000 }
  });
  const persons = payload.allRows || payload.rows || [];
  const map = new Map();
  persons.forEach((person) => {
    const id = toPublicId(person?.id);
    if (!id) return;
    const fullName = `${person?.name?.first || ''} ${person?.name?.last || ''}`.trim();
    const preferred = String(person?.name?.preferred || '').trim();
    map.set(id, preferred || fullName || id);
  });
  return map;
}

function formatPersonDisplayName(person = {}, fallback = '') {
  const preferred = String(person?.name?.preferred || person?.preferredName || '').trim();
  if (preferred) return preferred;
  const first = String(person?.name?.first || person?.firstName || '').trim();
  const last = String(person?.name?.last || person?.lastName || '').trim();
  const combined = `${first} ${last}`.trim();
  if (combined) return combined;
  return String(person?.displayName || person?.fullName || fallback || '').trim();
}

function buildRecordIdToPersonIdMaps({ students = [], teachers = [], orgId = '' } = {}) {
  const orgToken = String(orgId || '').trim();
  const studentRecordToPersonId = new Map();
  const teacherRecordToPersonId = new Map();
  (Array.isArray(students) ? students : []).forEach((row) => {
    const recordId = toPublicId(row?.id);
    const personId = toPublicId(row?.personId);
    if (!recordId || !personId) return;
    if (orgToken && toPublicId(row?.orgId) && toPublicId(row.orgId) !== orgToken) return;
    studentRecordToPersonId.set(recordId, personId);
  });
  (Array.isArray(teachers) ? teachers : []).forEach((row) => {
    const recordId = toPublicId(row?.id);
    const personId = toPublicId(row?.personId);
    if (!recordId || !personId) return;
    if (orgToken && toPublicId(row?.orgId) && toPublicId(row.orgId) !== orgToken) return;
    teacherRecordToPersonId.set(recordId, personId);
  });
  return { studentRecordToPersonId, teacherRecordToPersonId };
}

function resolvePersonIdFromParticipantToken(rawId = '', maps = {}) {
  const token = toPublicId(rawId);
  if (!token) return '';
  return maps.studentRecordToPersonId?.get(token)
    || maps.teacherRecordToPersonId?.get(token)
    || token;
}

function readReportPrefillName(snapshot = {}, keys = []) {
  const source = snapshot && typeof snapshot === 'object' ? snapshot : {};
  for (const key of keys) {
    const value = String(source?.[key] || '').trim();
    if (value) return value;
  }
  return '';
}

function resolveReportParticipantDisplay({
  rawId = '',
  nameByPersonId = new Map(),
  studentRecordToPersonId = new Map(),
  teacherRecordToPersonId = new Map(),
  prefillName = ''
} = {}) {
  const token = toPublicId(rawId);
  if (!token) return { personId: '', displayName: '-' };
  const personId = resolvePersonIdFromParticipantToken(token, { studentRecordToPersonId, teacherRecordToPersonId });
  const mappedName = String(nameByPersonId.get(personId) || '').trim();
  const cleanPrefill = String(prefillName || '').trim();
  const displayName = mappedName
    || (cleanPrefill && cleanPrefill !== token && cleanPrefill !== personId ? cleanPrefill : '')
    || personId
    || token;
  return { personId, displayName };
}

async function buildReportParticipantNameContext({
  reqUser,
  students = [],
  teachers = [],
  participantTokens = [],
  recordMaps = null,
  targeted = false
} = {}) {
  const { studentRecordToPersonId, teacherRecordToPersonId } = recordMaps || buildRecordIdToPersonIdMaps({
    students,
    teachers,
    orgId: reqUser?.activeOrgId || ''
  });
  const personIds = new Set();
  if (!targeted) {
    for (const rows of [students, teachers]) {
      for (const row of Array.isArray(rows) ? rows : []) {
        const personId = toPublicId(row?.personId);
        if (personId) personIds.add(personId);
      }
    }
  }
  (Array.isArray(participantTokens) ? participantTokens : []).forEach((token) => {
    const personId = resolvePersonIdFromParticipantToken(token, { studentRecordToPersonId, teacherRecordToPersonId });
    if (personId) personIds.add(personId);
  });

  const [personRowMap, legacyNameMap] = await Promise.all([
    targeted && !personIds.size ? new Map() : schoolPersonAccessService.buildPersonByIdMap({
      reqUser,
      personIds: [...personIds],
      namesOnly: targeted,
      requireSchoolRole: false
    }),
    targeted ? new Map() : buildPersonNameMap(reqUser)
  ]);

  const nameByPersonId = new Map();
  personIds.forEach((personId) => {
    const person = personRowMap.get(personId);
    const directName = person ? formatPersonDisplayName(person, '') : '';
    const legacyName = String(legacyNameMap.get(personId) || '').trim();
    const name = directName || legacyName;
    if (name && name !== personId) nameByPersonId.set(personId, name);
  });
  legacyNameMap.forEach((name, personId) => {
    const cleanName = String(name || '').trim();
    if (!nameByPersonId.has(personId) && cleanName && cleanName !== personId) {
      nameByPersonId.set(personId, cleanName);
    }
  });

  return {
    nameByPersonId,
    studentRecordToPersonId,
    teacherRecordToPersonId,
    resolveTeacher(rawId, prefillName = '') {
      return resolveReportParticipantDisplay({
        rawId,
        nameByPersonId,
        studentRecordToPersonId,
        teacherRecordToPersonId,
        prefillName
      });
    },
    resolveStudent(rawId, prefillName = '') {
      return resolveReportParticipantDisplay({
        rawId,
        nameByPersonId,
        studentRecordToPersonId,
        teacherRecordToPersonId,
        prefillName
      });
    }
  };
}

function mapReportInstanceParticipantFields({
  row = {},
  participantNames,
  personToStudentMap = new Map()
} = {}) {
  const teacherId = toPublicId(row?.teacherId);
  const studentId = toPublicId(row?.studentId);
  const teacherPrefill = readReportPrefillName(row?.prefillSnapshot, ['teacher_name'])
    || readReportPrefillName(row?.answers, ['teacher_name']);
  const studentPrefill = readReportPrefillName(row?.prefillSnapshot, ['student_full_name', 'student_name'])
    || readReportPrefillName(row?.answers, ['student_full_name', 'student_name']);
  const teacherResolved = participantNames.resolveTeacher(teacherId, teacherPrefill);
  const studentResolved = studentId
    ? participantNames.resolveStudent(studentId, studentPrefill)
    : { personId: '', displayName: 'Whole class' };
  return {
    teacherId: teacherResolved.personId || teacherId,
    teacherName: teacherResolved.displayName || '-',
    studentId: studentResolved.personId || studentId,
    studentName: studentResolved.displayName || 'Whole class',
    studentRecordId: studentResolved.personId
      ? schoolStudentProfileLinkService.resolveStudentRecordId({
        personId: studentResolved.personId,
        personToStudentMap
      })
      : ''
  };
}

function withResolvedReportTemplateFields(row) {
  return reportTargetDepartmentPolicy.withResolvedTargetDepartments(
    reportPeriodBasePolicy.withResolvedReportPeriod(
      reportScopePolicy.withResolvedAllowedReportScopes(row)
    )
  );
}

async function validateTargetDepartmentIdsForSave(targetDepartmentIds, reqUser) {
  const ids = reportTargetDepartmentPolicy.normalizeTargetDepartmentIds(targetDepartmentIds);
  for (const departmentId of ids) {
    const dept = await schoolDataService.getDataById('departments', departmentId, reqUser);
    if (!dept) {
      throw new Error(`Target department not found or inaccessible: ${departmentId}.`);
    }
  }
  return ids;
}

async function listAllReportTemplates(reqUser) {
  const rows = await schoolDataService.fetchAllData('reportTemplates', {}, reqUser);
  return (Array.isArray(rows) ? rows : []).map(withResolvedReportTemplateFields);
}

async function listAllReportAssignments(reqUser) {
  return await schoolDataService.fetchAllData('reportAssignments', {}, reqUser);
}

async function listAllReportInstances(reqUser) {
  return await schoolDataService.fetchAllData('reportInstances', {}, reqUser);
}

function buildHomeSummary(allTemplates, allAssignments, allInstances, reqUser) {
  const templates = filterRecordsByOrg(allTemplates, reqUser);
  const assignments = filterRecordsByOrg(allAssignments, reqUser);
  const assignmentIds = new Set(assignments.map((row) => toPublicId(row?.id)).filter(Boolean));
  const instances = filterRecordsByOrg(allInstances, reqUser)
    .filter(isActiveReportInstance)
    .filter((row) => assignmentIds.has(toPublicId(row?.assignmentId)));

  return {
    templateCount: templates.length,
    assignmentCount: assignments.length,
    instanceCount: instances.length,
    draftCount: instances.filter((row) => String(row.status || '') === 'draft').length,
    submittedCount: instances.filter((row) => String(row.status || '') === 'submitted').length
  };
}

function isActiveReportInstance(row) {
  return String(row?.status || '').trim().toLowerCase() !== 'archived';
}

function isActiveReportAssignment(row) {
  return String(row?.status || '').trim().toLowerCase() === 'active';
}

function buildInstanceIdentityKey(assignmentId = '', teacherId = '', targetKey = 'class') {
  return [
    toPublicId(assignmentId),
    '',
    toPublicId(teacherId),
    String(targetKey || 'class').trim() || 'class'
  ].join('|');
}

function buildInstanceIdentityKeyForRow(assignmentId = '', assignmentRowId = '', teacherId = '', targetKey = 'class') {
  return [
    toPublicId(assignmentId),
    toPublicId(assignmentRowId),
    toPublicId(teacherId),
    String(targetKey || 'class').trim() || 'class'
  ].join('|');
}

function normalizeInstanceTargetKey(row = {}) {
  const targetKey = String(row?.targetKey || '').trim();
  if (targetKey) return targetKey;
  const studentId = toPublicId(row?.studentId);
  return studentId ? `student:${studentId}` : 'class';
}

function isSameReportReviewTarget(left = {}, right = {}) {
  const leftStudentId = toPublicId(left?.studentId);
  const rightStudentId = toPublicId(right?.studentId);
  const leftTargetKey = normalizeInstanceTargetKey(left);
  const rightTargetKey = normalizeInstanceTargetKey(right);

  if (!leftStudentId && !rightStudentId) {
    return leftTargetKey === 'class' && rightTargetKey === 'class';
  }

  return Boolean(leftStudentId && rightStudentId)
    && idsEqual(leftStudentId, rightStudentId)
    && leftTargetKey === rightTargetKey;
}

function isReportInstanceAssignmentConsistent(instance = {}, assignment = {}) {
  if (!assignment) return false;
  return idsEqual(instance?.orgId, assignment?.orgId)
    && idsEqual(instance?.classId, assignment?.classId)
    && idsEqual(instance?.templateId, assignment?.templateId);
}

function resolveReviewNavigatorSortDate(instance = {}, assignment = {}) {
  return String(
    instance?.sessionDate
    || assignment?.reportDueDate
    || assignment?.dueDate
    || assignment?.sessionDate
    || ''
  ).trim();
}

function canParticipantReviewInstance(row = {}, viewerPersonId = '') {
  if (!viewerPersonId) return false;
  return idsEqual(row?.teacherId, viewerPersonId) || idsEqual(row?.studentId, viewerPersonId);
}

function resolveAssignmentTargetDate(assignment = {}) {
  const row = findAssignmentRow(assignment, assignment.assignmentRowId || assignment.rowId || '');
  if (row) return String(row.reportDueDate || row.dueDate || row.sessionDate || '').trim();
  return String(
    assignment?.reportDueDate ||
    assignment?.dueDate ||
    assignment?.sessionDate ||
    ''
  ).trim();
}

// Cache only inside this request. Enrollment is class-specific and membership varies by date.
function createListRosterResolver(reqUser, studentRecordToPersonId) {
  const rosters = new Map();
  return (classItem, referenceDate) => {
    const classId = toPublicId(classItem.id);
    if (!rosters.has(classId)) {
      const sessions = Array.isArray(classItem.sessions) ? classItem.sessions : [];
      assertUniqueSessionIds(sessions, 'class ' + classId);
      rosters.set(classId, {
        sessionDates: sessions.map((row) => String(row?.date || '').trim()).filter(Boolean),
        periods: schoolDataService.getClassEnrollmentPeriodsByClassId(classId, reqUser),
        byDate: new Map()
      });
    }
    const roster = rosters.get(classId);
    if (!roster.byDate.has(referenceDate)) {
      roster.byDate.set(referenceDate, Promise.resolve(roster.periods).then(async (periods) => {
        const ids = await resolveClassStudentIds({
          classData: classItem, reqUser, referenceDate, studentRecordToPersonId,
          sessionDates: roster.sessionDates, prefetchedPeriods: periods || []
        });
        return { ids, members: new Set(ids) };
      }));
    }
    return roster.byDate.get(referenceDate);
  };
}

async function resolvePendingAssignmentStudentTargets({
  assignment, classItem, students, targetRow, resolveRoster
}) {
  const reportScope = inferAssignmentReportScope(assignment);
  if (reportScope === 'class') return [''];
  if (!classItem) return [];
  const referenceDate = normalizeDateOnly(targetRow.reportDueDate || assignment.reportDueDate)
    || String(targetRow.reportDueDate || targetRow.dueDate || targetRow.sessionDate || resolveAssignmentTargetDate(assignment)).trim();
  const enrollmentResolver = async () => (await resolveRoster(classItem, referenceDate)).ids;
  if (reportScope === 'selected_students') {
    const { members: classStudentSet } = await resolveRoster(classItem, referenceDate);
    return reportRosterService.resolveSelectedStudentTargetPersonIds({
      assignment,
      targetRow,
      classStudentSet,
      resolveEnrollmentPersonIds: enrollmentResolver,
      students
    });
  }
  return reportRosterService.resolveEachStudentTargetPersonIds({
    assignment,
    targetRow,
    resolveEnrollmentPersonIds: enrollmentResolver,
    students
  });
}

function buildTemplateSavePayload({
  body,
  existingTemplate,
  activeOrgId,
  reqUser,
  uploadedFile,
  uploadedFiles = []
}) {
  const submittedAllowedScopes = body.allowedReportScopes === undefined
    && String(body.allowedReportScopesPresent || '').trim()
    ? []
    : body.allowedReportScopes;
  const periodFields = reportPeriodBasePolicy.parseReportPeriodFieldsFromBody(body, existingTemplate);
  const targetDepartmentIds = reportTargetDepartmentPolicy.parseTargetDepartmentIdsFromBody(body, existingTemplate);
  const payload = {
    orgId: existingTemplate?.orgId || activeOrgId,
    type: String(body.type || '').trim().toLowerCase(),
    version: Number(body.version || 1) || 1,
    title: String(body.title || '').trim(),
    status: String(body.status || 'draft').trim().toLowerCase(),
    description: String(body.description || '').trim(),
    allowedReportScopes: reportScopePolicy.normalizeAllowedReportScopes(submittedAllowedScopes),
    reportPeriodBase: periodFields.reportPeriodBase,
    reportPeriodOffset: periodFields.reportPeriodOffset,
    targetDepartmentIds,
    conductRequiredBeforeFill: String(body.conductRequiredBeforeFillPresent || '').trim()
      ? parseBooleanFlag(body.conductRequiredBeforeFill, false)
      : (existingTemplate?.conductRequiredBeforeFill !== undefined
        ? parseBooleanFlag(existingTemplate.conductRequiredBeforeFill, true)
        : true),
    requiredGradebookSkills: parseRequiredGradebookSkillsFromBody(body, existingTemplate),
    requireGradebookSkillsBeforeFill: String(body.requireGradebookSkillsBeforeFillPresent || '').trim()
      ? parseBooleanFlag(body.requireGradebookSkillsBeforeFill, false)
      : (existingTemplate?.requireGradebookSkillsBeforeFill !== undefined
        ? parseBooleanFlag(existingTemplate.requireGradebookSkillsBeforeFill, true)
        : true),
    schema: buildSchemaFromBuilderPayload(body),
    placeholderMap: buildPlaceholderMapFromPayload(body),
    audit: {
      createUser: existingTemplate?.audit?.createUser || reqUser?.id || '',
      createDateTime: existingTemplate?.audit?.createDateTime || new Date().toISOString(),
      lastUpdateUser: reqUser?.id || '',
      lastUpdateDateTime: new Date().toISOString()
    }
  };

  const defaultUpload = uploadedFile
    || (Array.isArray(uploadedFiles) ? uploadedFiles : []).find((file) => String(file?.fieldname || '') === 'docxTemplate')
    || null;
  const uploadedDocx = resolveUploadedFileRecord(defaultUpload);
  if (uploadedDocx) payload.docxTemplate = uploadedDocx;
  else if (existingTemplate?.docxTemplate) payload.docxTemplate = existingTemplate.docxTemplate;

  const defaultPdfUpload = (Array.isArray(uploadedFiles) ? uploadedFiles : [])
    .find((file) => String(file?.fieldname || '') === 'pdfTemplate')
    || null;
  const uploadedPdf = resolveUploadedFileRecord(defaultPdfUpload);
  if (uploadedPdf) payload.pdfTemplate = uploadedPdf;
  else if (existingTemplate?.pdfTemplate) payload.pdfTemplate = existingTemplate.pdfTemplate;

  payload.docxTemplatesByFunder = buildDocxTemplatesByFunderFromUpload({
    body,
    existingTemplate,
    uploadedFiles
  });
  payload.pdfTemplatesByFunder = buildPdfTemplatesByFunderFromUpload({
    body,
    existingTemplate,
    uploadedFiles
  });
  payload.pdfFieldMap = buildPdfFieldMapFromPayload(body);

  let snapshotKeys = body.snapshotKeys;
  if (typeof snapshotKeys === 'string' && snapshotKeys.trim()) {
    try {
      snapshotKeys = JSON.parse(snapshotKeys);
    } catch {
      snapshotKeys = snapshotKeys.split(/[,|\n]/).map((item) => String(item || '').trim()).filter(Boolean);
    }
  }
  if (Array.isArray(snapshotKeys)) {
    payload.snapshotKeys = snapshotKeys;
  } else if (Array.isArray(existingTemplate?.snapshotKeys)) {
    payload.snapshotKeys = existingTemplate.snapshotKeys;
  } else {
    payload.snapshotKeys = [];
  }

  let snapshotKeyLabels = body.snapshotKeyLabels;
  if (typeof snapshotKeyLabels === 'string' && snapshotKeyLabels.trim()) {
    try {
      snapshotKeyLabels = JSON.parse(snapshotKeyLabels);
    } catch {
      snapshotKeyLabels = {};
    }
  }
  if (snapshotKeyLabels && typeof snapshotKeyLabels === 'object' && !Array.isArray(snapshotKeyLabels)) {
    payload.snapshotKeyLabels = snapshotKeyLabels;
  } else if (existingTemplate?.snapshotKeyLabels && typeof existingTemplate.snapshotKeyLabels === 'object') {
    payload.snapshotKeyLabels = existingTemplate.snapshotKeyLabels;
  } else {
    payload.snapshotKeyLabels = {};
  }

  let snapshotKeyDocxAliases = body.snapshotKeyDocxAliases;
  if (typeof snapshotKeyDocxAliases === 'string' && snapshotKeyDocxAliases.trim()) {
    try {
      snapshotKeyDocxAliases = JSON.parse(snapshotKeyDocxAliases);
    } catch {
      snapshotKeyDocxAliases = {};
    }
  }
  if (snapshotKeyDocxAliases && typeof snapshotKeyDocxAliases === 'object' && !Array.isArray(snapshotKeyDocxAliases)) {
    payload.snapshotKeyDocxAliases = snapshotKeyDocxAliases;
  } else if (existingTemplate?.snapshotKeyDocxAliases && typeof existingTemplate.snapshotKeyDocxAliases === 'object') {
    payload.snapshotKeyDocxAliases = existingTemplate.snapshotKeyDocxAliases;
  } else {
    payload.snapshotKeyDocxAliases = {};
  }

  let snapshotKeyRefreshOnOpen = body.snapshotKeyRefreshOnOpen;
  if (typeof snapshotKeyRefreshOnOpen === 'string' && snapshotKeyRefreshOnOpen.trim()) {
    try {
      snapshotKeyRefreshOnOpen = JSON.parse(snapshotKeyRefreshOnOpen);
    } catch {
      snapshotKeyRefreshOnOpen = {};
    }
  }
  if (snapshotKeyRefreshOnOpen && typeof snapshotKeyRefreshOnOpen === 'object' && !Array.isArray(snapshotKeyRefreshOnOpen)) {
    payload.snapshotKeyRefreshOnOpen = snapshotKeyRefreshOnOpen;
  } else if (
    existingTemplate?.snapshotKeyRefreshOnOpen
    && typeof existingTemplate.snapshotKeyRefreshOnOpen === 'object'
  ) {
    payload.snapshotKeyRefreshOnOpen = existingTemplate.snapshotKeyRefreshOnOpen;
  } else {
    payload.snapshotKeyRefreshOnOpen = {};
  }

  payload.aiServices = reportTemplateAiBindingService.normalizeAiServicesFromBody(body, existingTemplate);

  return payload;
}

function buildTemplateComplianceDraft({
  body,
  existingTemplate = null,
  activeOrgId,
  reqUser,
  uploadedFiles = []
}) {
  return buildTemplateSavePayload({
    body,
    existingTemplate,
    activeOrgId,
    reqUser,
    uploadedFiles
  });
}

function buildDocxTemplatesByFunderFromUpload({ body = {}, existingTemplate = null, uploadedFiles = [] } = {}) {
  const existingByKey = new Map(
    (Array.isArray(existingTemplate?.docxTemplatesByFunder) ? existingTemplate.docxTemplatesByFunder : [])
      .map((row) => [String(row?.funderKey || '').trim().toLowerCase(), row])
      .filter(([key]) => key)
  );

  let keys = body.funderDocxKeys;
  if (typeof keys === 'string') keys = [keys];
  if (!Array.isArray(keys)) keys = [];
  keys = keys.map((key) => String(key || '').trim()).filter(Boolean);

  let labels = body.funderDocxLabels;
  if (typeof labels === 'string') labels = [labels];
  if (!Array.isArray(labels)) labels = [];

  const filesByField = new Map();
  (Array.isArray(uploadedFiles) ? uploadedFiles : []).forEach((file) => {
    const field = String(file?.fieldname || '').trim();
    if (!field.startsWith('funderDocxFile_')) return;
    const key = field.slice('funderDocxFile_'.length);
    if (key) filesByField.set(key, file);
  });

  const out = [];
  const seen = new Set();
  keys.forEach((rawKey, index) => {
    const funderKey = rawKey.toLowerCase() === 'self' ? 'self' : rawKey;
    const keyNorm = funderKey.toLowerCase();
    if (seen.has(keyNorm)) return;
    seen.add(keyNorm);
    const uploaded = resolveUploadedFileRecord(filesByField.get(rawKey) || filesByField.get(funderKey));
    const existing = existingByKey.get(keyNorm) || null;
    const docxTemplate = uploaded || existing?.docxTemplate || null;
    if (!docxTemplate) return;
    out.push({
      funderKey,
      label: String(labels[index] || existing?.label || (funderKey === 'self' ? 'Self Fund' : funderKey)).trim(),
      docxTemplate
    });
  });
  return out;
}

function buildPdfTemplatesByFunderFromUpload({ body = {}, existingTemplate = null, uploadedFiles = [] } = {}) {
  const existingByKey = new Map(
    (Array.isArray(existingTemplate?.pdfTemplatesByFunder) ? existingTemplate.pdfTemplatesByFunder : [])
      .map((row) => [String(row?.funderKey || '').trim().toLowerCase(), row])
      .filter(([key]) => key)
  );

  let keys = body.funderPdfKeys;
  if (typeof keys === 'string') keys = [keys];
  if (!Array.isArray(keys)) keys = [];
  keys = keys.map((key) => String(key || '').trim()).filter(Boolean);

  let labels = body.funderPdfLabels;
  if (typeof labels === 'string') labels = [labels];
  if (!Array.isArray(labels)) labels = [];

  const filesByField = new Map();
  (Array.isArray(uploadedFiles) ? uploadedFiles : []).forEach((file) => {
    const field = String(file?.fieldname || '').trim();
    if (!field.startsWith('funderPdfFile_')) return;
    const key = field.slice('funderPdfFile_'.length);
    if (key) filesByField.set(key, file);
  });

  const out = [];
  const seen = new Set();
  keys.forEach((rawKey, index) => {
    const funderKey = rawKey.toLowerCase() === 'self' ? 'self' : rawKey;
    const keyNorm = funderKey.toLowerCase();
    if (seen.has(keyNorm)) return;
    seen.add(keyNorm);
    const uploaded = resolveUploadedFileRecord(filesByField.get(rawKey) || filesByField.get(funderKey));
    const existing = existingByKey.get(keyNorm) || null;
    const pdfTemplate = uploaded || existing?.pdfTemplate || null;
    if (!pdfTemplate) return;
    out.push({
      funderKey,
      label: String(labels[index] || existing?.label || (funderKey === 'self' ? 'Self Fund' : funderKey)).trim(),
      pdfTemplate
    });
  });
  return out;
}

function parseAssignmentSaveRequest(body) {
  const targetRows = parseTargetRowsField(body.targetRowsJson || body.targetRows);
  return {
    classId: String(body.classId || '').trim(),
    templateId: String(body.templateId || '').trim(),
    selectedSessionIds: [...new Set(parseStringArrayField(body.sessionIdsJson || body.sessionIds || body.sessionId))],
    selectedDateTargets: parseDateOnlyList(body.dateTargetsJson || body.dateTargets || body.dueDate),
    requestedReportStartDate: parseDateOnlyValue(body.reportStartDate),
    requestedReportDueDate: parseDateOnlyValue(body.reportDueDate),
    requestedTaskStartTime: parseTimeValue(body.taskStartTime),
    requestedTaskEndTime: parseTimeValue(body.taskEndTime),
    conflictPermitted: parseBooleanFlag(body.conflictPermitted, false),
    selectedTargetStudentIds: [...new Set(parseStringArrayField(body.targetStudentIdsJson || body.targetStudentIds))],
    reportScope: String(body.reportScope || 'class').trim().toLowerCase() || 'class',
    teacherIds: [...new Set((Array.isArray(body.teacherIds)
      ? body.teacherIds
      : (body.teacherIds ? [body.teacherIds] : []))
      .map((item) => String(item || '').trim())
      .filter(Boolean))],
    status: String(body.status || 'active').trim().toLowerCase(),
    notes: String(body.notes || '').trim(),
    timesheetReflection: parseBooleanFlag(body.timesheetReflection, false),
    conductRequiredBeforeFill: parseBooleanFlag(body.conductRequiredBeforeFill, true),
    allocatedHours: (() => {
      const n = parseFloat(body.allocatedHours);
      return Number.isFinite(n) ? n : 0;
    })(),
    clientDirtyRowIds: [...new Set(parseStringArrayField(body.dirtyRowIdsJson))],
    targetRows
  };
}

async function buildAssignmentListContext({
  reqUser,
  classFilter = '',
  classIds = [],
  teacherPersonId = '',
  reportScope = '',
  q = ''
}) {
  const requestedClassIds = [...new Set(
    [...parseStringArrayField(classIds), ...parseStringArrayField(classFilter)]
      .map((id) => toPublicId(id))
      .filter(Boolean)
  )];
  const requestedTeacherPersonId = toPublicId(teacherPersonId);
  const normalizedReportScope = String(reportScope || '').trim().toLowerCase();
  const requestedReportScope = reportAssignmentModel.ASSIGNMENT_REPORT_SCOPES?.includes(normalizedReportScope)
    ? normalizedReportScope
    : '';

  const [allAssignments, allTemplates, classes, personMap] = await Promise.all([
    listAllReportAssignments(reqUser),
    listAllReportTemplates(reqUser),
    schoolDataService.fetchAllData('classes', {}, reqUser),
    buildPersonNameMap(reqUser)
  ]);

  const classMap = new Map(
    (Array.isArray(classes) ? classes : [])
      .map((row) => [toPublicId(row?.id), row])
      .filter(([id]) => Boolean(id))
  );
  const templateMap = new Map(
    (Array.isArray(allTemplates) ? allTemplates : [])
      .map((row) => [toPublicId(row?.id), row])
      .filter(([id]) => Boolean(id))
  );
  const classTitleMap = new Map();
  const classLifecycleMap = new Map();
  classMap.forEach((classItem, id) => {
    classTitleMap.set(id, classItem?.title || id);
    classLifecycleMap.set(id, buildClassLifecycleSnapshot(classItem || {}));
  });

  const scopedAssignments = filterRecordsByOrg(allAssignments, reqUser)
    .filter((row) => {
      const rowClassId = toPublicId(row?.classId);
      if (requestedClassIds.length && !requestedClassIds.some((id) => idsEqual(id, rowClassId))) return false;

      if (requestedTeacherPersonId) {
        const rowTeacherIds = (Array.isArray(row?.teacherIds) ? row.teacherIds : [])
          .map((id) => toPublicId(id))
          .filter(Boolean);
        if (!rowTeacherIds.some((id) => idsEqual(id, requestedTeacherPersonId))) return false;
      }

      if (requestedReportScope && inferAssignmentReportScope(row) !== requestedReportScope) return false;
      return true;
    });

  const rows = scopedAssignments
    .map((row) => {
      const template = templateMap.get(toPublicId(row?.templateId)) || null;
      const targetRows = getEffectiveAssignmentRows(row);
      const activeTargetRows = targetRows.filter((targetRow) => String(targetRow?.status || '').trim().toLowerCase() === 'active');
      const firstRow = activeTargetRows[0] || targetRows[0] || {};
      const targetType = firstRow.targetType || inferAssignmentTargetType(row);
      const targetDate = String(firstRow.sessionDate || firstRow.dueDate || row.sessionDate || row.dueDate || '').trim();
      const taskTimeRange = String(firstRow.taskStartTime || '').trim() && String(firstRow.taskEndTime || '').trim()
        ? `${firstRow.taskStartTime} - ${firstRow.taskEndTime}`
        : '';
      const resolvedReportScope = inferAssignmentReportScope(row);
      const classId = toPublicId(row?.classId) || String(row?.classId || '').trim();
      const teacherNames = (Array.isArray(row?.teacherIds) ? row.teacherIds : [])
        .map((id) => {
          const token = toPublicId(id);
          return personMap.get(token) || String(id || '').trim();
        })
        .filter(Boolean)
        .join(', ');
      return {
        ...row,
        targetRows,
        targetRowCount: targetRows.length,
        targetType,
        targetDate,
        taskTimeRange,
        reportScope: resolvedReportScope,
        targetStudentCount: Array.isArray(row.targetStudentIds) ? row.targetStudentIds.length : 0,
        classTitle: classTitleMap.get(classId) || classId,
        classLifecycle: classLifecycleMap.get(classId) || buildClassLifecycleSnapshot({}),
        templateTitle: template?.title || row.templateId,
        teacherNames
      };
    })
    .filter((row) => {
      if (!q) return true;
      return [
        row.id,
        row.classTitle,
        row.templateTitle,
        row.targetDate,
        row.targetType,
        row.reportScope,
        row.status,
        row.reportStartDate,
        row.reportDueDate,
        row.taskStartTime,
        row.taskEndTime,
        row.taskTimeRange,
        Array.isArray(row.targetRows) ? row.targetRows.map((targetRow) => [
          targetRow.sessionId,
          targetRow.sessionDate,
          targetRow.reportStartDate,
          targetRow.reportDueDate,
          targetRow.taskStartTime,
          targetRow.taskEndTime,
          targetRow.teacherId,
          targetRow.status
        ].join(' ')).join(' ') : '',
        Array.isArray(row.teacherIds) ? row.teacherIds.join(' ') : '',
        row.teacherNames
      ]
        .map((v) => String(v || '').toLowerCase())
        .some((v) => v.includes(q));
    })
    .sort((a, b) => String(b.targetDate || '').localeCompare(String(a.targetDate || '')));

  const selectedClasses = requestedClassIds.map((id) => ({
    id,
    name: classTitleMap.get(id) || id
  }));

  return {
    rows,
    selectedClassTitle: selectedClasses.length === 1 ? selectedClasses[0].name : '',
    selectedClassIds: requestedClassIds,
    selectedClasses,
    selectedTeacherPersonId: requestedTeacherPersonId,
    selectedTeacherName: requestedTeacherPersonId ? (personMap.get(requestedTeacherPersonId) || requestedTeacherPersonId) : '',
    selectedReportScope: requestedReportScope
  };
}

async function buildAssignmentFormContext({ assignment = null, requestedClassId = '', reqUser }) {
  const [allTemplates, classes, allStudents, personMap] = await Promise.all([
    listAllReportTemplates(reqUser),
    schoolDataService.fetchAllData('classes', {}, reqUser),
    schoolDataService.fetchAllData('students', {}, reqUser),
    buildPersonNameMap(reqUser)
  ]);

  const orgTemplates = filterRecordsByOrg(allTemplates, reqUser);
  const templates = orgTemplates.filter((row) => row.status !== 'archived');
  const selectedClassId = String(requestedClassId || assignment?.classId || '').trim();
  const selectedClass = classes.find((row) => idsEqual(row.id, selectedClassId)) || null;
  const sessionsRaw = selectedClassId
    ? await schoolDataService.getClassSessions(selectedClassId, reqUser)
    : [];
  const sessions = [...sessionsRaw].sort((a, b) => {
    const left = `${String(a?.date || '')}T${String(a?.startTime || '00:00')}`;
    const right = `${String(b?.date || '')}T${String(b?.startTime || '00:00')}`;
    return right.localeCompare(left);
  });

  const selectedTemplateId = String(assignment?.templateId || '').trim();
  const selectedTemplate = orgTemplates.find((tpl) => idsEqual(tpl.id, selectedTemplateId)) || null;
  const selectedTemplatePeriod = selectedTemplate
    ? reportPeriodBasePolicy.resolveReportPeriodFields(selectedTemplate)
    : { reportPeriodBase: 'none', reportPeriodOffset: null };

  const selectedSessionIds = [];
  const selectedDateTargets = [];
  const selectedTargetRows = [];
  const selectedReportScope = inferAssignmentReportScope(assignment);
  const selectedTargetStudentIds = [];
  const selectedTaskStartTime = String(assignment?.taskStartTime || '').trim();
  const selectedTaskEndTime = String(assignment?.taskEndTime || '').trim();
  const selectedConflictPermitted = assignment?.targetType === 'session'
    ? true
    : Boolean(assignment?.conflictPermitted);
  const selectedReportStartDate = String(assignment?.reportStartDate || '').trim();
  const selectedReportDueDate = String(assignment?.reportDueDate || '').trim();
  const canReuseAssignmentTargets = assignment && idsEqual(assignment?.classId, selectedClassId);
  const legacyAssignmentStudentIds = canReuseAssignmentTargets && Array.isArray(assignment?.targetStudentIds)
    ? assignment.targetStudentIds.map((id) => toPublicId(id)).filter(Boolean)
    : [];
  if (canReuseAssignmentTargets) {
    const effectiveRows = getEffectiveAssignmentRows(assignment);
    effectiveRows.forEach((targetRow) => {
      const rowStudentIds = Array.isArray(targetRow?.targetStudentIds)
        ? targetRow.targetStudentIds.map((id) => toPublicId(id)).filter(Boolean)
        : [];
      const migratedStudentIds = rowStudentIds.length
        ? rowStudentIds
        : (legacyAssignmentStudentIds.length ? [...legacyAssignmentStudentIds] : []);
      selectedTargetRows.push({
        ...targetRow,
        targetStudentIds: migratedStudentIds
      });
      migratedStudentIds.forEach((id) => {
        if (!selectedTargetStudentIds.includes(id)) selectedTargetStudentIds.push(id);
      });
      const sid = String(targetRow?.sessionId || '').trim();
      if (sid) selectedSessionIds.push(sid);
      const dateTarget = String(targetRow?.dueDate || targetRow?.sessionDate || '').trim();
      if (dateTarget) selectedDateTargets.push(dateTarget);
    });
  }

  const teacherOptionsMap = new Map();
  if (selectedClass && Array.isArray(selectedClass.instructors)) {
    selectedClass.instructors.forEach((inst) => {
      const personId = toPublicId(inst?.personId);
      if (!personId) return;
      const label = personMap.get(personId) || personId;
      teacherOptionsMap.set(personId, { id: personId, name: label });
    });
  }
  sessions.forEach((session) => {
    sessionDeliveryTeamService.getSessionDeliveryPersonIds(session).forEach((personId) => {
      const id = toPublicId(personId);
      if (!id || teacherOptionsMap.has(id)) return;
      teacherOptionsMap.set(id, {
        id,
        name: personMap.get(id) || id
      });
    });
  });

  const resolvedStudentIds = selectedClass
    ? await resolveClassStudentIds({
      classData: selectedClass,
      sessions,
      reqUser,
      referenceDate: selectedReportDueDate || '',
      students: allStudents
    })
    : [];
  const studentOptions = selectedClass
    ? buildClassStudentOptionsFromIds(resolvedStudentIds, sessions, personMap)
      .map((student) => ({ ...student, eligibleSessionCount: 0 }))
    : [];

  return {
    classes,
    templates,
    sessions,
    selectedClassId,
    selectedClassTitle: selectedClass?.title || '',
    selectedClassDeliveryDepartmentId: reportTargetDepartmentPolicy.resolveClassDeliveryDepartmentId(selectedClass),
    selectedTemplateId,
    selectedTemplateTitle: selectedTemplate?.title || '',
    selectedTemplateAllowedReportScopes: selectedTemplate
      ? reportScopePolicy.resolveAllowedReportScopes(selectedTemplate)
      : [],
    selectedTemplateReportPeriodBase: selectedTemplatePeriod.reportPeriodBase,
    selectedTemplateReportPeriodOffset: selectedTemplatePeriod.reportPeriodOffset,
    selectedSessionIds,
    selectedDateTargets,
    selectedTaskStartTime,
    selectedTaskEndTime,
    selectedConflictPermitted,
    selectedReportStartDate,
    selectedReportDueDate,
    selectedTargetRows,
    selectedReportScope,
    selectedTargetStudentIds,
    teacherOptions: Array.from(teacherOptionsMap.values()).sort((a, b) => a.name.localeCompare(b.name)),
    studentOptions
  };
}

function buildInstanceScheduleFilters(input = {}) {
  const teacherIds = parseFilterIdList(
    input.teacherIds || input.teacherPersonId || input.teacherFilter || input.teacherId || ''
  );
  const studentIds = parseFilterIdList(
    input.studentIds || input.studentPersonId || input.studentFilter || input.studentId || ''
  );
  const classIds = parseFilterIdList(input.classIds || input.classId || '');
  return {
    assignmentId: toPublicId(input.assignmentFilter || input.assignmentId || ''),
    assignmentRowId: toPublicId(input.assignmentRowFilter || input.assignmentRowId || input.rowId || ''),
    sessionId: toPublicId(input.sessionFilter || input.sessionId || ''),
    sessionDate: parseDateOnlyValue(input.sessionDateFilter || input.sessionDate || ''),
    teacherId: teacherIds[0] || toPublicId(input.teacherFilter || input.teacherId || ''),
    studentId: studentIds[0] || toPublicId(input.studentFilter || input.studentId || ''),
    templateId: toPublicId(input.templateId || input.templateFilter || ''),
    classIds,
    teacherIds,
    studentIds,
    dueDateStart: parseDateOnlyValue(input.dueDateStart || input.startDate || ''),
    dueDateEnd: parseDateOnlyValue(input.dueDateEnd || input.endDate || ''),
    status: String(input.status || '').trim().toLowerCase()
  };
}

function rowMatchesSessionFilter(row = {}, sessionId = '', sessionDate = '') {
  const cleanSessionId = toPublicId(sessionId);
  const cleanSessionDate = parseDateOnlyValue(sessionDate);
  if (cleanSessionId && idsEqual(row?.sessionId, cleanSessionId)) return true;
  const rowDate = parseDateOnlyValue(row?.sessionDate);
  return Boolean(cleanSessionDate && rowDate && rowDate === cleanSessionDate);
}

function rowMatchesInstanceFilters(row = {}, filters = {}) {
  if (filters.assignmentId && !idsEqual(row.assignmentId, filters.assignmentId)) return false;
  if (filters.assignmentRowId) {
    if (row.assignmentRowId && !idsEqual(row.assignmentRowId, filters.assignmentRowId)) return false;
    if (!row.assignmentRowId && !filters.sessionId && !filters.sessionDate) return false;
  }
  if (filters.sessionId) {
    if (!rowMatchesSessionFilter(row, filters.sessionId, filters.sessionDate)) return false;
  } else if (filters.sessionDate && parseDateOnlyValue(row.sessionDate || '') !== filters.sessionDate) {
    return false;
  }
  if (filters.templateId && !idsEqual(row.templateId || '', filters.templateId)) return false;
  if (filters.classIds?.length && !filters.classIds.some((id) => idsEqual(row.classId || '', id))) return false;
  if (filters.teacherIds?.length) {
    if (!filters.teacherIds.some((id) => idsEqual(row.teacherId || '', id))) return false;
  } else if (filters.teacherId && !idsEqual(row.teacherId || '', filters.teacherId)) {
    return false;
  }
  if (filters.studentIds?.length) {
    if (!row.studentId) return false;
    if (!filters.studentIds.some((id) => idsEqual(row.studentId || '', id))) return false;
  } else if (filters.studentId && !idsEqual(row.studentId || '', filters.studentId)) {
    return false;
  }
  if (filters.status) {
    if (filters.status === 'pending') {
      if (!row.isPendingAssignment) return false;
    } else {
      if (row.isPendingAssignment) return false;
      if (String(row.status || '').toLowerCase() !== filters.status) return false;
    }
  }
  if (filters.dueDateStart || filters.dueDateEnd) {
    const dueDate = parseDateOnlyValue(row.reportDueDate || '');
    if (!dueDate) return false;
    if (filters.dueDateStart && dueDate < filters.dueDateStart) return false;
    if (filters.dueDateEnd && dueDate > filters.dueDateEnd) return false;
  }
  return true;
}

// Paged screens need identity, schedule and presentation data only. Other callers
// (including session reconciliation) still receive full records.
const participantProjection = { id: 1, orgId: 1, personId: 1 };
const listProjections = {
  students: participantProjection,
  teachers: participantProjection,
  reportInstances: {
    id: 1, orgId: 1, assignmentId: 1, assignmentRowId: 1, classId: 1,
    templateId: 1, templateVersion: 1, teacherId: 1, studentId: 1, targetKey: 1,
    status: 1, sessionId: 1, sessionDate: 1, 'audit.createDateTime': 1,
    'prefillSnapshot.teacher_name': 1, 'prefillSnapshot.student_full_name': 1, 'prefillSnapshot.student_name': 1,
    'answers.teacher_name': 1, 'answers.student_full_name': 1, 'answers.student_name': 1
  },
  reportAssignments: {
    id: 1, orgId: 1, classId: 1, templateId: 1, templateVersion: 1,
    teacherId: 1, teacherIds: 1, reportScope: 1, status: 1, 'audit.createDateTime': 1,
    'targetRows.rowId': 1, 'targetRows.status': 1, 'targetRows.teacherId': 1, 'targetRows.targetType': 1,
    'targetRows.sessionId': 1, 'targetRows.sessionDate': 1, 'targetRows.dueDate': 1,
    'targetRows.reportStartDate': 1, 'targetRows.reportDueDate': 1,
    'targetRows.targetStudentIds': 1, 'targetRows.reportOptOutStudentIds': 1,
    assignmentRowId: 1, rowId: 1, sessionId: 1, sessionDate: 1,
    targetType: 1, dueDate: 1, reportStartDate: 1, reportDueDate: 1,
    targetStudentIds: 1, reportOptOutStudentIds: 1
  },
  classes: {
    id: 1, orgId: 1, title: 1, registrationMode: 1, cycleNo: 1, cycleGroupId: 1,
    cycleStartDate: 1, cycleEndDate: 1, isClosedForNewEnrollment: 1, previousClassId: 1, nextClassId: 1,
    'sessions.date': 1, 'sessions.sessionId': 1, 'sessions.id': 1, 'sessions._id': 1
  },
  reportTemplates: {
    id: 1, orgId: 1, title: 1, version: 1,
    'schema.fields.id': 1, 'schema.fields.type': 1, 'schema.fields.sharedAcrossStudents': 1,
    'docxTemplate.path': 1, 'docxTemplatesByFunder.funderKey': 1, 'docxTemplatesByFunder.docxTemplate.path': 1,
    'pdfTemplate.path': 1, 'pdfTemplatesByFunder.funderKey': 1, 'pdfTemplatesByFunder.pdfTemplate.path': 1
  }
};

function listIdQuery(field, ids) {
  if (!ids.length) return {};
  return ids.length === 1 ? { [field + '__eq']: ids[0] } : { [field + '__in']: ids.join(',') };
}

async function loadReportListSourceData(reqUser, instanceFilters = {}, options = {}) {
  const read = (entity, query = {}) => schoolDataService.fetchAllData(
    entity, query, reqUser, options.compact ? { projection: listProjections[entity] } : {}
  );
  const classIds = instanceFilters.classIds || [];
  const instanceQuery = listIdQuery('classId', classIds);
  const assignmentQuery = { ...instanceQuery };
  if (instanceFilters.assignmentId) {
    instanceQuery.assignmentId__eq = instanceFilters.assignmentId;
    assignmentQuery.id__eq = instanceFilters.assignmentId;
  }
  // With a date, legacy instances may match by date even when their session ID differs.
  if (instanceFilters.sessionId && !instanceFilters.sessionDate) {
    instanceQuery.sessionId__eq = instanceFilters.sessionId;
  }
  const scoped = Boolean(instanceFilters.assignmentId || classIds.length || instanceFilters.sessionId);
  const loadReferencedClasses = instanceFilters.assignmentId && !classIds.length;
  const [allInstances, allAssignments, students, classRows, templates, teachers] = await Promise.all([
    read('reportInstances', instanceQuery),
    read('reportAssignments', assignmentQuery),
    Array.isArray(options.prefetchedStudents) ? options.prefetchedStudents : read('students'),
    options.prefetchedClass ? [options.prefetchedClass] : (loadReferencedClasses ? null : read('classes', listIdQuery('id', classIds))),
    !scoped || options.includeTemplateOptions ? read('reportTemplates') : null,
    scoped ? null : read('teachers')
  ]);

  const templateIds = new Set();
  const teacherIds = new Set();
  const referencedClasses = new Set();
  if (scoped) {
    for (const rows of [allInstances, allAssignments]) {
      for (const row of rows) {
        referencedClasses.add(toPublicId(row.classId));
        templateIds.add(toPublicId(row.templateId));
        teacherIds.add(toPublicId(row.teacherId));
        if (Array.isArray(row.teacherIds)) row.teacherIds.forEach((id) => teacherIds.add(toPublicId(id)));
        if (Array.isArray(row.targetRows)) row.targetRows.forEach((target) => teacherIds.add(toPublicId(target?.teacherId)));
      }
    }
  }
  const readReferenced = (entity, ids) => {
    const values = [...ids].filter(Boolean);
    return values.length ? read(entity, listIdQuery('id', values)) : [];
  };
  const [classes, templateRows, teacherRows] = await Promise.all([
    classRows || readReferenced('classes', referencedClasses),
    templates || readReferenced('reportTemplates', templateIds),
    teachers || readReferenced('teachers', teacherIds)
  ]);
  return {
    allInstances, allAssignments, classes, students, teachers: teacherRows,
    allTemplates: options.compact ? templateRows : templateRows.map(withResolvedReportTemplateFields)
  };
}

function indexAssignmentTargets(assignment) {
  const rows = getEffectiveAssignmentRows(assignment);
  const active = rows.filter((row) => row.status === 'active');
  const targets = active.length ? active : rows;
  const byId = new Map(rows.map((row) => [row.rowId, row]));
  return {
    targets,
    find: (id) => (id && byId.get(cleanAssignmentRowId(id))) || targets[0] || null
  };
}

function compareListRows(a, b) {
  const dateCompare = String(b.sessionDate || '').localeCompare(String(a.sessionDate || ''));
  if (dateCompare) return dateCompare;
  if (a.isPendingAssignment !== b.isPendingAssignment) return a.isPendingAssignment ? -1 : 1;
  return String(b.audit?.createDateTime || '').localeCompare(String(a.audit?.createDateTime || ''));
}

async function buildInstanceListRows({
  reqUser, pageQuery = null, includeTemplateOptions = false, includeReopenWarnings = true, q = '',
  prefetchedStudents, prefetchedClass, prefetchedLoaded, ...input
} = {}) {
  const filters = buildInstanceScheduleFilters(input);
  const loaded = prefetchedLoaded || await loadReportListSourceData(reqUser, filters, {
    prefetchedStudents, prefetchedClass, compact: Boolean(pageQuery), includeTemplateOptions
  });
  const { allTemplates, classes, students, teachers } = loaded;
  const byId = (rows) => new Map(rows.map((row) => [toPublicId(row.id), row]));
  const assignments = filterRecordsByOrg(loaded.allAssignments, reqUser);
  const assignmentMap = byId(assignments);
  const templateMap = byId(allTemplates);
  const classMap = byId(classes);
  const orgId = reqUser?.activeOrgId || '';
  const recordMaps = buildRecordIdToPersonIdMaps({ students, teachers, orgId });
  const personId = (id) => resolvePersonIdFromParticipantToken(id, recordMaps);
  const targetIndex = new Map();
  function targetsFor(assignment) {
    if (!targetIndex.has(assignment)) targetIndex.set(assignment, indexAssignmentTargets(assignment));
    return targetIndex.get(assignment);
  }

  // Index every accessible sibling before display filters, including off-page blockers.
  const siblings = new Map();
  const existing = new Set();
  let rows = [];
  for (const instance of filterRecordsByOrg(loaded.allInstances, reqUser)) {
    const assignmentId = toPublicId(instance.assignmentId);
    const assignment = assignmentMap.get(assignmentId);
    if (!assignment) continue;
    if (includeReopenWarnings && !isTeacherModifiableInstanceStatus(instance.status)) {
      if (!siblings.has(assignmentId)) siblings.set(assignmentId, { all: [], byRow: new Map() });
      const group = siblings.get(assignmentId);
      group.all.push(instance);
      const rowId = cleanAssignmentRowId(instance.assignmentRowId);
      if (rowId) {
        if (!group.byRow.has(rowId)) group.byRow.set(rowId, []);
        group.byRow.get(rowId).push(instance);
      }
    }
    if (!isActiveReportInstance(instance)) continue;
    const teacherId = personId(instance.teacherId);
    existing.add(buildInstanceIdentityKeyForRow(assignmentId, instance.assignmentRowId, teacherId, instance.targetKey || 'class'));
    if (filters.status === 'pending') continue;
    const target = targetsFor(assignment).find(instance.assignmentRowId);
    const row = {
      id: instance.id, orgId: instance.orgId, assignmentId, assignmentRowId: instance.assignmentRowId,
      classId: instance.classId, templateId: instance.templateId, templateVersion: instance.templateVersion,
      sessionId: instance.sessionId, sessionDate: instance.sessionDate, status: instance.status,
      teacherId, studentId: personId(instance.studentId), targetKey: instance.targetKey,
      isPendingAssignment: false, reportDueDate: resolveInstanceReportDueDate(instance, assignment, target),
      audit: instance.audit, source: instance
    };
    if (rowMatchesInstanceFilters(row, filters)) rows.push(row);
  }

  if (!filters.status || filters.status === 'pending') {
    const resolveRoster = createListRosterResolver(reqUser, recordMaps.studentRecordToPersonId);
    const studentIndex = reportRosterService.buildStudentIdentityIndex(students);
    const wantedStudents = new Set(filters.studentIds);
    const targetFilters = { ...filters, studentIds: [], studentId: '' };
    const pending = [];
    for (const assignment of assignments) {
      const assignmentId = toPublicId(assignment.id);
      if (!assignmentId || !isActiveReportAssignment(assignment)) continue;
      if (filters.assignmentId && !idsEqual(filters.assignmentId, assignmentId)) continue;
      const classItem = classMap.get(toPublicId(assignment.classId));
      const template = templateMap.get(toPublicId(assignment.templateId));
      const defaultTeacher = Array.isArray(assignment.teacherIds) && assignment.teacherIds.map(toPublicId).find(Boolean);
      const classScope = inferAssignmentReportScope(assignment) === 'class';
      if (wantedStudents.size && classScope) continue;
      for (const targetRow of targetsFor(assignment).targets) {
        const teacherId = toPublicId(targetRow.teacherId) || defaultTeacher;
        if (!teacherId) continue;
        const assignmentRowId = cleanAssignmentRowId(targetRow.rowId);
        const row = {
          isPendingAssignment: true, status: 'pending', orgId: assignment.orgId,
          assignmentId, assignmentRowId, classId: assignment.classId,
          sessionId: targetRow.sessionId,
          sessionDate: String(targetRow.sessionDate || targetRow.reportDueDate || targetRow.dueDate || '').trim(),
          templateId: assignment.templateId, templateVersion: assignment.templateVersion || template?.version || 1,
          teacherId: personId(teacherId), audit: assignment.audit || {}
        };
        row.reportDueDate = resolveInstanceReportDueDate(row, {}, targetRow);
        if (!rowMatchesInstanceFilters(row, targetFilters)) continue;
        if (wantedStudents.size && targetRow.targetStudentIds?.length
          && !targetRow.targetStudentIds.some((id) => wantedStudents.has(personId(id)))) continue;
        const rowAssignment = applyAssignmentRow(assignment, targetRow);
        pending.push({ row, teacherId, assignment: rowAssignment, classItem, targetRow });
      }
    }

    // Bound concurrent class reads and keep target order for rows tied on both dates.
    const results = [];
    let next = 0;
    async function resolveTargets() {
      while (next < pending.length) {
        const index = next++;
        const task = pending[index];
        const ids = await resolvePendingAssignmentStudentTargets({
          ...task, students: studentIndex, resolveRoster
        });
        const { row, teacherId } = task;
        const { assignmentId, assignmentRowId } = row;
        results[index] = [];
        for (const studentId of ids) {
          const targetKey = studentId ? `student:${studentId}` : 'class';
          if (existing.has(buildInstanceIdentityKeyForRow(assignmentId, assignmentRowId, row.teacherId, targetKey))) continue;
          const candidate = { ...row, studentId: personId(studentId), targetKey };
          if (!rowMatchesInstanceFilters(candidate, filters)) continue;
          candidate.id = `pending-${assignmentId}-${assignmentRowId || 'legacy'}-${teacherId}-${targetKey}`.replace(/[^A-Za-z0-9_-]/g, '-');
          results[index].push(candidate);
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(6, pending.length) }, resolveTargets));
    for (const group of results) for (const row of group) rows.push(row);
  }

  const personToStudentMap = schoolStudentProfileLinkService.buildPersonIdToStudentRecordIdMap(students, orgId);
  async function addNames(candidates) {
    const participantNames = await buildReportParticipantNameContext({
      reqUser, recordMaps, targeted: true,
      participantTokens: candidates.flatMap((row) => [row.teacherId, row.studentId])
    });
    for (const row of candidates) {
      Object.assign(row, mapReportInstanceParticipantFields({
        row: row.source || row, participantNames, personToStudentMap
      }));
      row.classTitle = classMap.get(toPublicId(row.classId))?.title || row.classId;
      row.templateTitle = templateMap.get(toPublicId(row.templateId))?.title || row.templateId;
    }
  }

  // Name searches must run before pagination. Ordinary loads only resolve the visible people.
  if (q) {
    await addNames(rows);
    rows = rows.filter((row) => [
      row.id, row.assignmentId, row.classTitle, row.templateTitle, row.status,
      row.sessionDate, row.reportDueDate, row.teacherId, row.teacherName, row.studentId, row.studentName
    ].some((value) => String(value || '').toLowerCase().includes(q)));
  }
  rows.sort(compareListRows);
  const { data, pagination } = pageQuery ? paginate(rows, {
    page: pageQuery.page,
    limit: parseInt(pageQuery.limit, 10) > 0 ? pageQuery.limit : resolveDefaultPageSize()
  }) : { data: rows };
  if (!q) await addNames(data);

  const lifecycle = new Map();
  const exportsByTemplate = new Map();
  const decorated = data.map(({ source, audit, ...row }) => {
    const assignment = assignmentMap.get(row.assignmentId);
    const template = templateMap.get(toPublicId(row.templateId));
    const classItem = classMap.get(toPublicId(row.classId));
    if (!lifecycle.has(classItem)) lifecycle.set(classItem, buildClassLifecycleSnapshot(classItem || {}));
    if (!exportsByTemplate.has(template)) {
      exportsByTemplate.set(template, {
        hasDocxTemplate: reportFunderDocxService.templateHasAnyDocx(template),
        hasPdfTemplate: reportFunderPdfService.templateHasAnyPdf(template)
      });
    }
    if (source && includeReopenWarnings) {
      const group = siblings.get(row.assignmentId);
      const rowId = cleanAssignmentRowId(row.assignmentRowId);
      const blockers = rowId ? group?.byRow.get(rowId) : group?.all;
      const preview = evaluateSharedFieldsLockAfterReopen({
        assignment, template, instances: blockers || [],
        reopeningInstanceId: row.id, assignmentRowId: row.assignmentRowId
      });
      row.sharedFieldsWillBeLockedOnReopen = Boolean(preview.sharedFieldsWillBeLocked);
      row.sharedFieldsReopenWarning = preview.sharedFieldsWillBeLocked ? preview.reason || '' : '';
    }
    const record = pageQuery ? row : (source || { ...row, audit });
    return {
      ...record,
      isPendingAssignment: row.isPendingAssignment,
      classTitle: row.classTitle, classLifecycle: lifecycle.get(classItem),
      templateTitle: row.templateTitle, ...exportsByTemplate.get(template),
      teacherId: row.teacherId, teacherName: row.teacherName,
      studentId: row.studentId, studentName: row.studentName, studentRecordId: row.studentRecordId,
      assignmentStatus: assignment.status || '', reportDueDate: row.reportDueDate,
      ...(source && {
        sharedFieldsWillBeLockedOnReopen: row.sharedFieldsWillBeLockedOnReopen,
        sharedFieldsReopenWarning: row.sharedFieldsReopenWarning
      })
    };
  });
  if (!pageQuery) return decorated;
  return { data: decorated, pagination, ...(includeTemplateOptions && { allTemplates, classes }) };
}

async function buildReportReviewNavigator({ currentInstance, reqUser, participantOnly = false } = {}) {
  const currentId = toPublicId(currentInstance?.id);
  if (!currentId) {
    return { rows: [], currentIndex: -1, olderCount: 0, olderHref: '', newerHref: '' };
  }

  const [allInstances, allAssignments, teachers, students] = await Promise.all([
    listAllReportInstances(reqUser),
    listAllReportAssignments(reqUser),
    schoolDataService.fetchAllData('teachers', {}, reqUser),
    schoolDataService.fetchAllData('students', {}, reqUser)
  ]);
  const assignmentMap = new Map(
    (Array.isArray(allAssignments) ? allAssignments : [])
      .map((row) => [toPublicId(row?.id), row])
      .filter(([id]) => Boolean(id))
  );
  const viewerPersonId = toPublicId(reqUser?.personId || reqUser?.id || '');

  const matchedInstances = filterRecordsByOrg(allInstances, reqUser)
    .filter(isActiveReportInstance)
    .filter((row) => idsEqual(row?.orgId, currentInstance?.orgId))
    .filter((row) => idsEqual(row?.classId, currentInstance?.classId))
    .filter((row) => idsEqual(row?.templateId, currentInstance?.templateId))
    .filter((row) => isSameReportReviewTarget(row, currentInstance))
    .filter((row) => {
      const assignment = assignmentMap.get(toPublicId(row?.assignmentId)) || null;
      return isReportInstanceAssignmentConsistent(row, assignment);
    })
    .filter((row) => !participantOnly || canParticipantReviewInstance(row, viewerPersonId));

  const participantTokens = [];
  matchedInstances.forEach((row) => {
    const teacherId = toPublicId(row?.teacherId);
    const studentId = toPublicId(row?.studentId);
    if (teacherId) participantTokens.push(teacherId);
    if (studentId) participantTokens.push(studentId);
  });
  const participantNames = await buildReportParticipantNameContext({
    reqUser,
    students,
    teachers,
    participantTokens
  });

  const rows = matchedInstances
    .map((row) => {
      const assignment = assignmentMap.get(toPublicId(row?.assignmentId)) || null;
      const sortDate = resolveReviewNavigatorSortDate(row, assignment);
      const id = toPublicId(row?.id);
      const participants = mapReportInstanceParticipantFields({ row, participantNames });
      return {
        id,
        href: `/school/reports/instances/edit-v2/${encodeURIComponent(id)}`,
        sessionDate: sortDate,
        status: String(row?.status || '').trim(),
        teacherId: participants.teacherId,
        teacherName: participants.teacherName,
        isCurrent: idsEqual(id, currentId),
        _sortDate: sortDate,
        _createdAt: String(row?.audit?.createDateTime || '').trim()
      };
    })
    .filter((row) => row.id)
    .sort((a, b) => {
      const dateCompare = String(b._sortDate || '').localeCompare(String(a._sortDate || ''));
      if (dateCompare) return dateCompare;
      const createdCompare = String(b._createdAt || '').localeCompare(String(a._createdAt || ''));
      if (createdCompare) return createdCompare;
      return String(b.id || '').localeCompare(String(a.id || ''));
    })
    .map((row) => {
      const { _sortDate, _createdAt, ...safeRow } = row;
      return safeRow;
    });

  const currentIndex = rows.findIndex((row) => row.isCurrent);
  const olderRow = currentIndex >= 0 ? rows[currentIndex + 1] : null;
  const newerRow = currentIndex > 0 ? rows[currentIndex - 1] : null;

  return {
    rows,
    currentIndex,
    olderCount: currentIndex >= 0 ? Math.max(0, rows.length - currentIndex - 1) : 0,
    olderHref: olderRow?.href || '',
    newerHref: newerRow?.href || ''
  };
}

async function buildPersonReportListContext({ reqUser, requestedScope = '', requestedPersonId = '', q = '' }) {
  const validScopes = new Set(['teacher', 'staff', 'student']);
  const requestedValidScope = validScopes.has(requestedScope) ? requestedScope : '';
  const isAdminViewer = isSchoolReportAdminViewer(reqUser);
  const viewerPersonId = toPublicId(reqUser?.personId);

  const [
    allInstances,
    allAssignments,
    allTemplates,
    classes,
    teachers,
    staffRows,
    students
  ] = await Promise.all([
    listAllReportInstances(reqUser),
    listAllReportAssignments(reqUser),
    listAllReportTemplates(reqUser),
    schoolDataService.fetchAllData('classes', {}, reqUser),
    schoolDataService.fetchAllData('teachers', {}, reqUser),
    schoolDataService.fetchAllData('staff', {}, reqUser),
    schoolDataService.fetchAllData('students', {}, reqUser)
  ]);
  const participantTokens = [];
  filterRecordsByOrg(allInstances, reqUser).forEach((row) => {
    const teacherId = toPublicId(row?.teacherId);
    const studentId = toPublicId(row?.studentId);
    if (teacherId) participantTokens.push(teacherId);
    if (studentId) participantTokens.push(studentId);
  });
  const participantNames = await buildReportParticipantNameContext({
    reqUser,
    students,
    teachers,
    participantTokens
  });
  const assignmentMap = new Map(
    (Array.isArray(allAssignments) ? allAssignments : [])
      .map((row) => [toPublicId(row?.id), row])
      .filter(([id]) => Boolean(id))
  );
  const templateMap = new Map(
    (Array.isArray(allTemplates) ? allTemplates : [])
      .map((row) => [toPublicId(row?.id), row])
      .filter(([id]) => Boolean(id))
  );
  const classMap = new Map(
    (Array.isArray(classes) ? classes : [])
      .map((row) => [toPublicId(row?.id), row])
      .filter(([id]) => Boolean(id))
  );

  const teacherPersonSet = new Set((teachers || []).map((row) => toPublicId(row?.personId)).filter(Boolean));
  const staffPersonSet = new Set((staffRows || []).map((row) => toPublicId(row?.personId)).filter(Boolean));
  const studentPersonSet = new Set((students || []).map((row) => toPublicId(row?.personId)).filter(Boolean));
  const personToStudentMap = schoolStudentProfileLinkService.buildPersonIdToStudentRecordIdMap(
    students,
    reqUser?.activeOrgId || ''
  );
  const activeOrgRoles = getActiveOrgRoleSet(reqUser);

  const viewerRoles = [];
  if (teacherPersonSet.has(viewerPersonId) || activeOrgRoles.has('school_teacher')) viewerRoles.push('teacher');
  if (staffPersonSet.has(viewerPersonId) || activeOrgRoles.has('school_staff')) viewerRoles.push('staff');
  if (studentPersonSet.has(viewerPersonId) || activeOrgRoles.has('school_student')) viewerRoles.push('student');

  let effectiveScope = requestedValidScope;
  let effectivePersonId = toPublicId(requestedPersonId);
  if (!isAdminViewer) {
    effectiveScope = '';
    effectivePersonId = viewerPersonId;
  }

  const rows = filterRecordsByOrg(allInstances, reqUser)
    .filter(isActiveReportInstance)
    .filter((row) => assignmentMap.has(toPublicId(row?.assignmentId)))
    .filter((row) => {
      const rowTeacherId = toPublicId(row?.teacherId);
      const rowStudentId = toPublicId(row?.studentId);
      if (isAdminViewer) {
        if (!effectivePersonId) return true;
        if (effectiveScope === 'teacher' || effectiveScope === 'staff') return idsEqual(rowTeacherId, effectivePersonId);
        if (effectiveScope === 'student') return idsEqual(rowStudentId, effectivePersonId);
        return idsEqual(rowTeacherId, effectivePersonId) || idsEqual(rowStudentId, effectivePersonId);
      }

      if (!effectivePersonId || !viewerRoles.length) return false;
      const teacherStaffMatch = (viewerRoles.includes('teacher') || viewerRoles.includes('staff')) && idsEqual(rowTeacherId, effectivePersonId);
      const studentMatch = viewerRoles.includes('student') && idsEqual(rowStudentId, effectivePersonId);
      return teacherStaffMatch || studentMatch;
    })
    .map((row) => {
      const assignment = assignmentMap.get(toPublicId(row?.assignmentId)) || null;
      const template = templateMap.get(toPublicId(row?.templateId)) || null;
      const classItem = classMap.get(toPublicId(row?.classId)) || null;
      const participants = mapReportInstanceParticipantFields({
        row,
        participantNames,
        personToStudentMap
      });
      return {
        ...row,
        classTitle: classItem?.title || row.classId,
        classLifecycle: buildClassLifecycleSnapshot(classItem || {}),
        templateTitle: template?.title || row.templateId,
        assignmentStatus: assignment?.status || '',
        teacherId: participants.teacherId,
        teacherName: participants.teacherName,
        studentId: participants.studentId,
        studentName: participants.studentName,
        studentRecordId: participants.studentRecordId
      };
    })
    .filter((row) => {
      if (!q) return true;
      return [
        row.id,
        row.assignmentId,
        row.classTitle,
        row.templateTitle,
        row.teacherId,
        row.teacherName,
        row.studentId,
        row.studentName,
        row.status,
        row.sessionDate
      ]
        .map((v) => String(v || '').toLowerCase())
        .some((v) => v.includes(q));
    })
    .sort((a, b) => String(b.audit?.createDateTime || '').localeCompare(String(a.audit?.createDateTime || '')));

  return {
    rows,
    isAdminViewer,
    viewerRoles,
    selectedScope: effectiveScope,
    selectedPersonId: effectivePersonId,
    selectedPersonLabel: effectivePersonId
      ? (participantNames.resolveTeacher(effectivePersonId).displayName || effectivePersonId)
      : ''
  };
}

function buildInstanceAnswers(template, body = {}, existingMerged = {}) {
  const fields = Array.isArray(template?.schema?.fields) ? template.schema.fields : [];
  const answers = {};
  const issues = [];
  const existing = existingMerged && typeof existingMerged === 'object' ? existingMerged : {};

  fields.forEach((field) => {
    const fieldType = String(field?.type || '').trim().toLowerCase();
    const visualOnly = fieldType === 'section' || fieldType === 'subheader' || fieldType === 'row_break';
    if (visualOnly || !field?.id) return;
    const calculatedField = reportRuleEngineService.isCalculatedField(field);
    if (calculatedField || field.readOnly === true) {
      const prev = existing[field.id];
      if (field.type === 'checkbox') {
        answers[field.id] = prev === true || String(prev).toLowerCase() === 'true';
      } else if (field.type === 'number') {
        if (prev === undefined || prev === null || prev === '') answers[field.id] = '';
        else {
          const n = Number(prev);
          answers[field.id] = Number.isFinite(n) ? n : '';
        }
      } else {
        answers[field.id] = prev === undefined || prev === null ? '' : String(prev).trim();
      }
      return;
    }

    const key = `field__${field.id}`;
    if (!Object.prototype.hasOwnProperty.call(body, key)) {
      const prev = existing[field.id];
      if (field.type === 'checkbox') {
        answers[field.id] = false;
      } else if (field.type === 'number') {
        if (prev === undefined || prev === null || prev === '') answers[field.id] = '';
        else {
          const n = Number(prev);
          answers[field.id] = Number.isFinite(n) ? n : '';
        }
      } else {
        answers[field.id] = prev === undefined || prev === null ? '' : String(prev).trim();
      }
      return;
    }
    const rawValue = body[key];
    let value;

    if (field.type === 'checkbox') {
      value = rawValue === 'on' || rawValue === 'true' || rawValue === '1';
    } else if (field.type === 'number') {
      if (rawValue === undefined || rawValue === null || rawValue === '') value = '';
      else {
        const n = Number(rawValue);
        if (!Number.isFinite(n)) {
          value = '';
          issues.push({
            fieldId: String(field.id || '').trim(),
            fieldLabel: String(field.label || field.id || 'Field').trim(),
            severity: 'error',
            message: `Invalid numeric value for "${field.label}".`,
            source: 'parse'
          });
        } else value = n;
      }
    } else {
      value = rawValue === undefined || rawValue === null ? '' : String(rawValue).trim();
    }

    answers[field.id] = value;
  });

  return { answers, issues };
}

function resolveInstanceNextStatus(instance, submitActionRaw) {
  const submitAction = String(submitActionRaw || 'save').trim().toLowerCase();
  let nextStatus = String(instance?.status || 'draft').toLowerCase();
  if (submitAction === 'submit') nextStatus = 'submitted';
  if (!['draft', 'submitted', 'locked'].includes(nextStatus)) nextStatus = 'draft';
  return nextStatus;
}

function mapAssignmentDeletePreviewInstances(instanceRows, options = {}) {
  const allowUnlock = options.canUnlockAssignmentInstances === true;
  return (Array.isArray(instanceRows) ? instanceRows : [])
    .filter((row) => !row?.isPendingAssignment)
    .map((row) => {
      const status = String(row?.status || '').trim().toLowerCase();
      const instanceId = toPublicId(row?.id);
      return {
        id: instanceId,
        teacherName: String(row?.teacherName || row?.teacherId || '-').trim(),
        studentName: String(row?.studentName || 'Whole class').trim(),
        sessionDate: String(row?.sessionDate || row?.reportDueDate || '-').trim(),
        status,
        editUrl: instanceId ? `/school/reports/instances/edit-v2/${encodeURIComponent(instanceId)}` : '',
        canDelete: status !== 'locked',
        canUnlock: status === 'locked' && allowUnlock
      };
    });
}

function partitionAssignmentDeleteBlockers(blockers) {
  const rows = Array.isArray(blockers) ? blockers : [];
  const timesheetBlockers = rows.filter((blocker) => {
    const code = String(blocker?.code || '').toUpperCase();
    const section = String(blocker?.section || '').toLowerCase();
    return code.includes('TIMESHEET') || section === 'timesheets';
  });
  return {
    blockers: rows,
    timesheetBlockers
  };
}

async function buildAssignmentDeletePreview({ reqUser, activeOrgId, assignmentId }) {
  const reportIntegrityService = require('./reportIntegrityService');
  const schoolDeletionGuardService = require('./schoolDeletionGuardService');
  const normalizedAssignmentId = toPublicId(assignmentId);
  if (!normalizedAssignmentId) throw new Error('Assignment is required.');

  await reportIntegrityService.assertAssignmentAccessible(normalizedAssignmentId, reqUser);
  const assignment = await schoolDataService.getDataById('reportAssignments', normalizedAssignmentId, reqUser);
  if (!assignment) throw new Error('Assignment not found.');

  const orgId = String(activeOrgId || assignment?.orgId || reqUser?.activeOrgId || '').trim();
  const preview = await schoolDeletionGuardService.previewDelete({
    entityKey: 'reportAssignment',
    id: normalizedAssignmentId,
    orgId,
    reqUser
  });
  const classItem = assignment?.classId
    ? await schoolDataService.getDataById('classes', assignment.classId, reqUser)
    : null;
  const instanceRows = await buildInstanceListRows({
    reqUser,
    assignmentFilter: normalizedAssignmentId
  });
  const partitioned = partitionAssignmentDeleteBlockers(preview?.blockers || []);
  const canUnlockAssignmentInstances = await canUnlockReportInstance(reqUser);

  return {
    canDelete: preview?.canDelete === true,
    assignment: {
      id: normalizedAssignmentId,
      title: String(assignment?.title || assignment?.name || normalizedAssignmentId).trim(),
      classTitle: String(classItem?.title || assignment?.classId || '').trim()
    },
    instances: mapAssignmentDeletePreviewInstances(instanceRows, { canUnlockAssignmentInstances }),
    blockers: partitioned.blockers,
    timesheetBlockers: partitioned.timesheetBlockers,
    preview
  };
}

module.exports = {
  parseBooleanFlag,
  parseDateOnlyValue,
  parseDateOnlyList,
  parseStringArrayField,
  resolveReportPeriod,
  inferAssignmentTargetType,
  inferAssignmentReportScope,
  getEffectiveAssignmentRows,
  findAssignmentRow,
  applyAssignmentRow,
  getClassStudentIds,
  buildClassStudentOptions,
  isRecordAccessibleByOrg,
  filterRecordsByOrg,
  buildHomeSummary,
  withResolvedReportTemplateFields,
  validateTargetDepartmentIdsForSave,
  buildTemplateSavePayload,
  buildTemplateComplianceDraft,
  resolveUploadedFileRecord,
  normalizeStoredUploadRef,
  buildDocxTemplatesByFunderFromUpload,
  buildPdfTemplatesByFunderFromUpload,
  buildPdfFieldMapFromPayload,
  findDuplicateTopLevelJsonKeys,
  parsePdfFieldMapText,
  parseAssignmentSaveRequest,
  parseTargetRowsField,
  buildAssignmentListContext,
  buildAssignmentFormContext,
  buildInstanceListRows,
  buildInstanceScheduleFilters,
  loadReportListSourceData,
  rowMatchesInstanceFilters,
  rowMatchesSessionFilter,
  resolveInstanceReportDueDate,
  buildReportReviewNavigator,
  buildPersonReportListContext,
  buildInstanceAnswers,
  buildAssignmentDeletePreview,
  mapAssignmentDeletePreviewInstances,
  partitionAssignmentDeleteBlockers,
  resolveInstanceNextStatus,
  isReportInstanceAdminEditor,
  isSchoolReportAdminViewer,
  canEditReportInstanceAnswers,
  canUnlockReportInstance,
  canLockReportInstance,
  canReopenReportInstanceToDraft,
  canRemoveReportInstancesFromMatrix,
  assertCanRemoveReportInstancesFromMatrix,
  canOpenClassSessionManager,
  removeAssignmentTargetRowIfNoInstances,
  removeStudentFromAssignmentTargetAfterInstanceDelete,
  canExportReportInstance,
  isTeacherModifiableInstanceStatus,
  templateHasSharedStudentFields,
  evaluateSharedFieldsEditability,
  evaluateSharedFieldsLockAfterReopen,
  loadAssignmentInstancesForSharedGate,
  buildPersonNameMap
};
