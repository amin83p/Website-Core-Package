'use strict';

const { requireCoreModule } = require('./schoolCoreModuleResolver');
const schoolAdminAccessService = require('./schoolAdminAccessService');
const { SECTIONS, OPERATIONS } = require('../../../config/accessConstants');

const accessService = requireCoreModule('MVC/services/security/index');

const SECTION_ID = SECTIONS.SCHOOL_PAY_IT_FORWARD;

async function evaluateOperation(user, operationId, ipAddress) {
  if (!user) {
    return { allowed: false, reason: 'Authentication required.' };
  }
  try {
    return await accessService.evaluateAccess({
      user,
      sectionId: SECTION_ID,
      operationId,
      ipAddress
    });
  } catch (error) {
    return {
      allowed: false,
      reason: error?.message || 'Pay It Forward access evaluation failed.'
    };
  }
}

async function buildPayItForwardAccess(user, ipAddress) {
  if (!user) {
    return {
      canOpenList: false,
      canViewEntries: false,
      canCreate: false,
      canUpdate: false,
      canDelete: false,
      evaluations: {},
      adminFlags: {}
    };
  }

  const opIds = [
    OPERATIONS.READ,
    OPERATIONS.READ_ALL,
    OPERATIONS.CREATE,
    OPERATIONS.UPDATE,
    OPERATIONS.DELETE
  ];
  const evals = await Promise.all(
    opIds.map((operationId) => evaluateOperation(user, operationId, ipAddress))
  );
  const [read, readAll, create, update, del] = evals;

  const adminFlags = {
    read: schoolAdminAccessService.isAdminForRequest(user, SECTION_ID, OPERATIONS.READ),
    readAll: schoolAdminAccessService.isAdminForRequest(user, SECTION_ID, OPERATIONS.READ_ALL),
    create: schoolAdminAccessService.isAdminForRequest(user, SECTION_ID, OPERATIONS.CREATE),
    update: schoolAdminAccessService.isAdminForRequest(user, SECTION_ID, OPERATIONS.UPDATE),
    delete: schoolAdminAccessService.isAdminForRequest(user, SECTION_ID, OPERATIONS.DELETE)
  };

  const evaluations = {
    read,
    readAll,
    create,
    update,
    del
  };

  const canOpenList = Boolean(read.allowed || adminFlags.read);
  const canViewEntries = Boolean(readAll.allowed || adminFlags.readAll);
  const canCreate = Boolean(create.allowed || adminFlags.create);
  const canUpdate = Boolean(update.allowed || adminFlags.update);
  const canDelete = Boolean(del.allowed || adminFlags.delete);

  return {
    canOpenList,
    canViewEntries,
    canCreate,
    canUpdate,
    canDelete,
    evaluations,
    adminFlags
  };
}

async function getPayItForwardAccessForRequest(req) {
  const access = await buildPayItForwardAccess(req.user, req.ip);
  req._payItForwardAccess = access;
  return access;
}

function buildEntryCapabilities(_row, access) {
  return {
    canEdit: Boolean(access?.canUpdate || access?.adminFlags?.update),
    canDelete: Boolean(access?.canDelete || access?.adminFlags?.delete)
  };
}

function assertListVisible(access) {
  if (!access?.canViewEntries && !access?.adminFlags?.readAll) {
    const error = new Error('You do not have permission to view Pay It Forward entries.');
    error.statusCode = 403;
    throw error;
  }
}

function assertCreateAllowed(access) {
  if (!access?.canCreate && !access?.adminFlags?.create) {
    const error = new Error('You do not have permission to create Pay It Forward entries.');
    error.statusCode = 403;
    throw error;
  }
}

function assertUpdateAllowed(access) {
  if (!access?.canUpdate && !access?.adminFlags?.update) {
    const error = new Error('You do not have permission to update Pay It Forward entries.');
    error.statusCode = 403;
    throw error;
  }
}

function assertDeleteAllowed(access) {
  if (!access?.canDelete && !access?.adminFlags?.delete) {
    const error = new Error('You do not have permission to delete Pay It Forward entries.');
    error.statusCode = 403;
    throw error;
  }
}

module.exports = {
  buildPayItForwardAccess,
  getPayItForwardAccessForRequest,
  buildEntryCapabilities,
  assertListVisible,
  assertCreateAllowed,
  assertUpdateAllowed,
  assertDeleteAllowed
};