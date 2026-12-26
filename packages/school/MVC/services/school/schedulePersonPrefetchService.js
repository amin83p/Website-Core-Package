'use strict';

const schoolRepositories = require('../../repositories/school');
const { SCOPE_MODES } = require('./schoolDataScopeBuilder');
const { requireCoreModule } = require('./schoolCoreContracts');
const reportAssignmentSessionUtils = requireCoreModule('MVC/utils/reportAssignmentSessionUtils');

function normalizeId(value) {
  return String(value || '').trim();
}

function normalizeDateOnly(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  return raw.length >= 10 ? raw.slice(0, 10) : raw;
}

function collectAssignmentScheduleDates(assignment) {
  const dates = [
    assignment?.sessionDate,
    assignment?.dueDate,
    assignment?.targetDate,
    assignment?.scheduledDate
  ]
    .map(normalizeDateOnly)
    .filter(Boolean);
  reportAssignmentSessionUtils.getEffectiveTargetRows(assignment).forEach((row) => {
    [row?.sessionDate, row?.dueDate, row?.reportStartDate, row?.reportDueDate]
      .map(normalizeDateOnly)
      .filter(Boolean)
      .forEach((date) => dates.push(date));
  });
  return [...new Set(dates)];
}

function assignmentOverlapsScheduleRange(assignment, startDate, endDate) {
  const rangeStart = normalizeDateOnly(startDate);
  const rangeEnd = normalizeDateOnly(endDate);
  if (!rangeStart || !rangeEnd) return true;
  const candidates = collectAssignmentScheduleDates(assignment);
  if (!candidates.length) return true;
  return candidates.some((date) => date >= rangeStart && date <= rangeEnd);
}

function buildDelivererAliasIds(teacherRows = []) {
  return (Array.isArray(teacherRows) ? teacherRows : [])
    .map((row) => normalizeId(row?.id))
    .filter(Boolean);
}

function buildScheduleSubjectPersonScope(listScope = {}, subjectPersonId = '', teacherRows = []) {
  const personId = normalizeId(subjectPersonId);
  return {
    ...(listScope && typeof listScope === 'object' ? listScope : {}),
    personId,
    delivererAliasIds: buildDelivererAliasIds(teacherRows)
  };
}

async function listReportAssignmentsForPersonSchedule({
  classIds = [],
  assignmentListScope = {},
  subjectPersonScope = {},
  accessContext = {},
  startDate = '',
  endDate = ''
} = {}) {
  const normalizedIds = [...new Set((Array.isArray(classIds) ? classIds : []).map(normalizeId).filter(Boolean))];
  if (!normalizedIds.length) return [];

  const cache = accessContext?.scheduleListCache;
  const cacheKey = `assignments:${normalizedIds.sort().join(',')}:${startDate}:${endDate}:${JSON.stringify(subjectPersonScope?.personId || '')}`;
  if (cache?.assignments?.has(cacheKey)) {
    return cache.assignments.get(cacheKey);
  }

  const mergedScope = {
    ...assignmentListScope,
    ...subjectPersonScope
  };
  const query = {
    classId__in: normalizedIds.join(','),
    limit: 0
  };
  const rows = await schoolRepositories.reportAssignments.list({
    query, scope: mergedScope,
    projection: {
      id: 1, orgId: 1, classId: 1, templateId: 1, status: 1, targetRows: 1, targetType: 1,
      teacherIds: 1, teacherId: 1, sessionId: 1, sessionDate: 1, dueDate: 1, reportScope: 1,
      targetDate: 1, scheduledDate: 1, targetStudentIds: 1, assignmentRowId: 1, rowId: 1, reportStartDate: 1, reportDueDate: 1,
      taskStartTime: 1, taskEndTime: 1, conflictPermitted: 1, timesheetReflection: 1, allocatedHours: 1
    }
  });
  const filtered = (Array.isArray(rows) ? rows : []).filter((row) => assignmentOverlapsScheduleRange(row, startDate, endDate));
  if (cache?.assignments) {
    cache.assignments.set(cacheKey, filtered);
  }
  return filtered;
}

function buildTemplateTitleMapSeed(assignments = []) {
  return new Map();
}

function buildScheduleInstructorListScope(activeOrgId = '', subjectPersonId = '', teacherRows = [], listScope = {}) {
  const org = normalizeId(activeOrgId || listScope?.activeOrgId || listScope?.orgId);
  return {
    ...(listScope && typeof listScope === 'object' ? listScope : {}),
    scopeMode: SCOPE_MODES.ASSIGNMENT,
    activeOrgId: org,
    personId: normalizeId(subjectPersonId),
    delivererAliasIds: buildDelivererAliasIds(teacherRows)
  };
}

async function listInstructorClassesForSchedulePerson({
  subjectPersonId = '',
  activeOrgId = '',
  teacherRows = [],
  listScope = {},
  reqUser
} = {}) {
  const scope = buildScheduleInstructorListScope(activeOrgId, subjectPersonId, teacherRows, listScope);
  const rows = await schoolRepositories.classes.list({
    query: { page: 1, limit: 10000 },
    scope,
    requestingUser: reqUser
  });
  return Array.isArray(rows) ? rows : [];
}

module.exports = {
  buildScheduleSubjectPersonScope,
  buildScheduleInstructorListScope,
  buildDelivererAliasIds,
  listReportAssignmentsForPersonSchedule,
  listInstructorClassesForSchedulePerson,
  assignmentOverlapsScheduleRange,
  collectAssignmentScheduleDates,
  buildTemplateTitleMapSeed
};