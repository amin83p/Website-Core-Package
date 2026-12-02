'use strict';

const { requireCoreModule } = require('./schoolCoreModuleResolver');
const { toPublicId } = requireCoreModule('MVC/utils/idAdapter');
const wisdomOfDayPolicyModel = require('../../models/school/wisdomOfDayPolicyModel');
const wisdomOfDayDisplayService = require('./wisdomOfDayDisplayService');
const wisdomOfDayService = require('./wisdomOfDayService');
const wisdomOfDayController = require('../../controllers/school/wisdomOfDayController');

function isUsableWisdomOfDayOrgId(orgId) {
  const id = String(orgId || '').trim();
  return Boolean(id) && id.toUpperCase() !== 'SYSTEM';
}

function resolveWisdomOfDayDashboardOrgId(user) {
  const fromActive = wisdomOfDayService.getActiveOrgId(user);
  if (isUsableWisdomOfDayOrgId(fromActive)) {
    return { orgId: fromActive, source: 'active' };
  }
  const pools = [
    ...(Array.isArray(user?.allowedOrgs) ? user.allowedOrgs : []),
    ...(Array.isArray(user?.organizations) ? user.organizations : [])
  ];
  for (const row of pools) {
    const candidate = toPublicId(row?.orgId ?? row?.id ?? '');
    if (isUsableWisdomOfDayOrgId(candidate)) {
      return { orgId: candidate, source: 'membership' };
    }
  }
  return { orgId: '', source: 'none' };
}

async function resolveWisdomOfDayDashboardPayload(req) {
  if (!req?.user) return null;
  try {
    const { orgId } = resolveWisdomOfDayDashboardOrgId(req.user);
    if (!orgId) return null;
    const policy = await wisdomOfDayPolicyModel.getPolicyForOrg(orgId);
    if (policy.schoolDashboardEnabled === false) return null;
    const dateKey = await wisdomOfDayController.resolveOrgDateKey(req.user, orgId);
    return await wisdomOfDayDisplayService.resolveDailyDisplay({
      orgId,
      dateKey,
      recordAnalytics: true,
      policy
    });
  } catch (_err) {
    return null;
  }
}

function getWisdomOfDayUiConstants() {
  return require('./wisdomOfDayUiConstants');
}

module.exports = {
  resolveWisdomOfDayDashboardPayload,
  getWisdomOfDayUiConstants,
  resolveWisdomOfDayDashboardOrgId,
  isUsableWisdomOfDayOrgId
};