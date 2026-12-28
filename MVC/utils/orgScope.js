const { idsEqual, toPublicId } = require('./idAdapter');

const SYSTEM_ORG_ID = 'SYSTEM';

function resolveActiveOrgId(user) {
  const raw = toPublicId(user?.activeOrgId) || SYSTEM_ORG_ID;
  return String(raw).trim() || SYSTEM_ORG_ID;
}

function normalizeRecordOrgId(value) {
  const raw = toPublicId(value) || SYSTEM_ORG_ID;
  return String(raw).trim() || SYSTEM_ORG_ID;
}

function normalizeOrgToken(value) {
  const id = toPublicId(value);
  if (!id) return '';
  const upper = id.toUpperCase();
  if (upper === SYSTEM_ORG_ID) return SYSTEM_ORG_ID;
  const stripped = id.replace(/^ORG[_-]/i, '');
  return stripped || id;
}

function orgIdsEquivalent(left, right) {
  const a = normalizeOrgToken(left);
  const b = normalizeOrgToken(right);
  if (!a || !b) return false;
  return a.toLowerCase() === b.toLowerCase();
}

function canAccessOrgRecord(recordOrgId, activeOrgId) {
  const scopedOrgId = resolveActiveOrgId({ activeOrgId });
  if (String(scopedOrgId).toUpperCase() === SYSTEM_ORG_ID) return true;
  const targetOrgId = normalizeRecordOrgId(recordOrgId);
  if (String(targetOrgId).toUpperCase() === SYSTEM_ORG_ID) return true;
  return orgIdsEquivalent(targetOrgId, scopedOrgId);
}

function filterRowsByOrg(rows, activeOrgId) {
  const list = Array.isArray(rows) ? rows : [];
  const scopedOrgId = resolveActiveOrgId({ activeOrgId });
  return list.filter((row) => canAccessOrgRecord(row?.orgId, scopedOrgId));
}

function assignPayloadOrgId(payload, activeOrgId, fallbackOrgId = null) {
  const scopedOrgId = resolveActiveOrgId({ activeOrgId });
  const fallback = fallbackOrgId ? normalizeRecordOrgId(fallbackOrgId) : null;
  return {
    ...(payload || {}),
    orgId: fallback || scopedOrgId
  };
}

module.exports = {
  SYSTEM_ORG_ID,
  resolveActiveOrgId,
  normalizeRecordOrgId,
  normalizeOrgToken,
  orgIdsEquivalent,
  canAccessOrgRecord,
  filterRowsByOrg,
  assignPayloadOrgId
};
