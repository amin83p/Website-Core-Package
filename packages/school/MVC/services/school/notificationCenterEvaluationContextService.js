'use strict';

const attendanceOperationPolicyService = require('./attendanceOperationPolicyService');

const INTERNAL_EVALUATION_USER_IDS = new Set(['scheduled-task', 'system']);

function cleanText(value) {
  return String(value || '').trim();
}

function isInternalNotificationCenterEvaluationUser(user = {}) {
  if (user?.notificationCenterInternalEvaluation === true) return true;
  const id = cleanText(user?.id || user?.userId);
  return INTERNAL_EVALUATION_USER_IDS.has(id);
}

function buildOrgWideAttendanceAccessForEvaluation() {
  const adminFlags = {
    read: true,
    readAll: true,
    update: false,
    delete: false,
    upload: false,
    export: false,
    print: false
  };
  const evaluations = {
    read: { allowed: true, scopeId: 'SCP_ORG' },
    readAll: { allowed: true, scopeId: 'SCP_ORG' },
    update: { allowed: false, scopeId: null },
    del: { allowed: false, scopeId: null },
    upload: { allowed: false, scopeId: null },
    export: { allowed: false, scopeId: null },
    print: { allowed: false, scopeId: null }
  };
  return {
    ...attendanceOperationPolicyService.deriveAccessFlags(evaluations, adminFlags),
    evaluations,
    adminFlags
  };
}

function buildAttendanceMatrixRequest(reqUser, query = {}) {
  const req = {
    user: reqUser,
    query: query && typeof query === 'object' ? query : {}
  };
  if (isInternalNotificationCenterEvaluationUser(reqUser)) {
    req._attendanceAccess = buildOrgWideAttendanceAccessForEvaluation();
  }
  return req;
}

module.exports = {
  isInternalNotificationCenterEvaluationUser,
  buildOrgWideAttendanceAccessForEvaluation,
  buildAttendanceMatrixRequest
};