const { requireCoreModule } = require('./schoolCoreContracts');
const { buildSchoolListScope, SCOPE_MODES } = require('./schoolDataScopeBuilder');
const schoolRepositories = require('../../repositories/school/index');
const { idsEqual, toPublicId } = requireCoreModule('MVC/utils/idAdapter');

const REPORT_INSTANCE_SCOPE_OPTIONS = Object.freeze({ assignmentScopeKind: 'teacherId' });
const { isRecordVisibleUnderScope } = schoolRepositories.__scopeTestHelpers;

function isAssignedReportInstanceParticipant(instance = {}, reqUser = {}) {
  const personId = toPublicId(reqUser?.personId || reqUser?.id || '');
  if (!personId) return false;
  if (idsEqual(instance?.teacherId, personId)) return true;
  if (idsEqual(instance?.studentId, personId)) return true;
  return false;
}

/**
 * Enforce access-profile scope (OP UPDATE) against a concrete report instance row.
 */
function isReportInstanceVisibleForUpdate(instance = {}, reqUser = {}, scopeId = '') {
  if (!instance || !reqUser) return false;

  const scope = buildSchoolListScope(reqUser, { accessContext: { scopeId } });
  if (scope.denyAll) return false;
  if (scope.canViewAll) return true;

  if (scope.scopeMode === SCOPE_MODES.ORG_WIDE) {
    return true;
  }

  if (isRecordVisibleUnderScope(instance, scope, REPORT_INSTANCE_SCOPE_OPTIONS)) {
    return true;
  }

  if (scope.scopeMode === SCOPE_MODES.OWNER && isAssignedReportInstanceParticipant(instance, reqUser)) {
    return true;
  }

  return false;
}

module.exports = {
  isReportInstanceVisibleForUpdate,
  isAssignedReportInstanceParticipant,
  REPORT_INSTANCE_SCOPE_OPTIONS
};