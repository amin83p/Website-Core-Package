const { requireCoreModule } = require('./schoolCoreContracts');
const { buildSchoolListScope, SCOPE_MODES } = require('./schoolDataScopeBuilder');
const schoolRepositories = require('../../repositories/school/index');
const schoolDataService = require('./schoolDataService');
const { idsEqual, toPublicId } = requireCoreModule('MVC/utils/idAdapter');

const REPORT_INSTANCE_SCOPE_OPTIONS = Object.freeze({ assignmentScopeKind: 'teacherId' });
const { isRecordVisibleUnderScope } = schoolRepositories.__scopeTestHelpers;

function isAssignedReportInstanceParticipant(instance = {}, reqUser = {}, options = {}) {
  const personId = toPublicId(reqUser?.personId || reqUser?.id || '');
  if (!personId) return false;
  const teacherAliasIds = new Set(
    [personId, ...(Array.isArray(options?.delivererAliasIds) ? options.delivererAliasIds : [])]
      .map((id) => toPublicId(id))
      .filter(Boolean)
  );
  const recordTeacherId = toPublicId(instance?.teacherId);
  if (recordTeacherId && teacherAliasIds.has(recordTeacherId)) return true;
  const studentAliasIds = new Set(
    [personId, ...(Array.isArray(options?.studentRecordIds) ? options.studentRecordIds : [])]
      .map((id) => toPublicId(id))
      .filter(Boolean)
  );
  const recordStudentId = toPublicId(instance?.studentId);
  if (recordStudentId && studentAliasIds.has(recordStudentId)) return true;
  return false;
}

async function isViewerAssignedReportInstanceParticipant(instance = {}, reqUser = {}) {
  const personId = toPublicId(reqUser?.personId || reqUser?.id || '');
  if (!personId || !instance) return false;
  const scope = { personId };
  const delivererAliasIds = await schoolDataService.resolveLinkedTeacherRecordIdsForPerson(reqUser, scope);
  const students = await schoolDataService.fetchAllData('students', {}, reqUser);
  const studentRecordIds = (Array.isArray(students) ? students : [])
    .filter((row) => idsEqual(row?.personId, personId))
    .map((row) => toPublicId(row?.id))
    .filter(Boolean);
  return isAssignedReportInstanceParticipant(instance, reqUser, { delivererAliasIds, studentRecordIds });
}

/**
 * Enforce access-profile scope (OP UPDATE) against a concrete report instance row.
 */
async function isReportInstanceVisibleForUpdate(instance = {}, reqUser = {}, scopeId = '') {
  if (!instance || !reqUser) return false;

  const scope = buildSchoolListScope(reqUser, { accessContext: { scopeId } });
  if (scope.denyAll) return false;
  if (scope.canViewAll) return true;

  if (scope.scopeMode === SCOPE_MODES.ORG_WIDE) {
    return true;
  }

  if (scope.scopeMode === SCOPE_MODES.ASSIGNMENT || scope.scopeMode === SCOPE_MODES.OWNER) {
    scope.delivererAliasIds = await schoolDataService.resolveLinkedTeacherRecordIdsForPerson(reqUser, scope);
  }

  if (isRecordVisibleUnderScope(instance, scope, REPORT_INSTANCE_SCOPE_OPTIONS)) {
    return true;
  }

  if (scope.scopeMode === SCOPE_MODES.OWNER && isAssignedReportInstanceParticipant(instance, reqUser, scope)) {
    return true;
  }

  return false;
}

module.exports = {
  isReportInstanceVisibleForUpdate,
  isAssignedReportInstanceParticipant,
  isViewerAssignedReportInstanceParticipant,
  REPORT_INSTANCE_SCOPE_OPTIONS
};