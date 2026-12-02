'use strict';

const { requireCoreModule } = require('./schoolCoreModuleResolver');
const { idsEqual, toPublicId } = requireCoreModule('MVC/utils/idAdapter');

function userHasOrgMembership(user, orgId) {
  const target = toPublicId(orgId);
  if (!user || !target) return false;
  const pools = [
    user?.activeOrgId,
    user?.activeOrganization?.id,
    user?.primaryOrgId,
    ...(Array.isArray(user?.allowedOrgs) ? user.allowedOrgs : []).map((row) => row?.orgId ?? row?.id),
    ...(Array.isArray(user?.organizations) ? user.organizations : []).map((row) => row?.orgId ?? row?.id)
  ];
  return pools.some((candidate) => {
    const id = toPublicId(candidate);
    return id && idsEqual(id, target);
  });
}

/**
 * Resolves which org's Word/Wisdom of the Day content a public request may load,
 * honoring School Settings: public home source org and per-org dashboard visibility.
 */
async function resolveDailyFeaturePublicOrgId(req, policyModel, getActiveOrgIdForUser) {
  const queryOrg = toPublicId(String(req.query?.org || '').trim());
  const globalPolicy = await policyModel.getGlobalPublicPolicy();

  if (queryOrg) {
    const orgPolicy = await policyModel.getPolicyForOrg(queryOrg);
    const isPublicSource = globalPolicy.publicHomeEnabled === true
      && globalPolicy.publicSourceOrgId
      && idsEqual(globalPolicy.publicSourceOrgId, queryOrg);
    if (isPublicSource) return queryOrg;
    const dashboardEnabled = orgPolicy.schoolDashboardEnabled !== false;
    if (req.user && dashboardEnabled && userHasOrgMembership(req.user, queryOrg)) {
      return queryOrg;
    }
    return '';
  }

  if (globalPolicy.publicHomeEnabled && globalPolicy.publicSourceOrgId) {
    return toPublicId(globalPolicy.publicSourceOrgId);
  }

  if (req.user) {
    const activeOrgId = getActiveOrgIdForUser(req.user);
    if (activeOrgId) {
      const policy = await policyModel.getPolicyForOrg(activeOrgId);
      if (policy.schoolDashboardEnabled !== false && userHasOrgMembership(req.user, activeOrgId)) {
        return activeOrgId;
      }
    }
  }
  return '';
}

module.exports = {
  resolveDailyFeaturePublicOrgId,
  userHasOrgMembership
};