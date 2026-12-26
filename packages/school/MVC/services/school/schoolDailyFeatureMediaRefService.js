'use strict';

const wordOfDayModel = require('../../models/school/wordOfDayModel');
const wisdomOfDayModel = require('../../models/school/wisdomOfDayModel');
const schoolRepositories = require('../../repositories/school');
const { SCOPE_MODES } = require('./schoolDataScopeBuilder');
const schoolFileService = require('./schoolFileService');
const { requireCoreModule } = require('./schoolCoreContracts');
const { idsEqual } = requireCoreModule('MVC/utils/idAdapter');

function storageKeyForRef(ref) {
  return schoolFileService.normalizeAttachmentDownloadRef(ref) || String(ref?.url || '').trim();
}

function entryUsesStorageKey(entry, storageKey) {
  if (!entry || !storageKey) return false;
  const kinds = ['photo', 'audio'];
  return kinds.some((kind) => storageKeyForRef(entry[kind]) === storageKey);
}

async function countMediaRefUsage(orgId, storageKey, { excludeEntryId = '' } = {}) {
  const key = String(storageKey || '').trim();
  if (!key || !orgId) return 0;
  const [wordRows, wisdomRows, payItForwardRows] = await Promise.all([
    wordOfDayModel.getWordOfDayEntriesByOrg(orgId).catch(() => []),
    wisdomOfDayModel.getWisdomOfDayEntriesByOrg(orgId).catch(() => []),
    // The active backend can be MongoDB. A failed lookup must not authorize deletion.
    schoolRepositories.payItForward.list({
      scope: { activeOrgId: orgId, scopeMode: SCOPE_MODES.ORG_WIDE, canViewAll: false, denyAll: false },
      projection: { id: 1, orgId: 1, photo: 1, audio: 1 }
    })
  ]);
  let count = 0;
  const all = [...(wordRows || []), ...(wisdomRows || []), ...(payItForwardRows.items || payItForwardRows)];
  for (const row of all) {
    if (!row) continue;
    if (excludeEntryId && idsEqual(row.id, excludeEntryId)) continue;
    if (entryUsesStorageKey(row, key)) count += 1;
  }
  return count;
}

async function deleteAttachmentFileIfUnreferenced(ref, { orgId, excludeEntryId = '' } = {}) {
  const key = storageKeyForRef(ref);
  if (!key || !orgId) return false;
  const usage = await countMediaRefUsage(orgId, key, { excludeEntryId });
  if (usage > 0) return false;
  await schoolFileService.deleteAttachmentFile(ref).catch(() => {});
  return true;
}

module.exports = {
  countMediaRefUsage,
  deleteAttachmentFileIfUnreferenced,
  storageKeyForRef
};