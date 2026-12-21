'use strict';

const wordOfDayModel = require('../../models/school/wordOfDayModel');
const wisdomOfDayModel = require('../../models/school/wisdomOfDayModel');
const payItForwardModel = require('../../models/school/payItForwardModel');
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
    payItForwardModel.getPayItForwardEntriesByOrg(orgId).catch(() => [])
  ]);
  let count = 0;
  const all = [...(wordRows || []), ...(wisdomRows || []), ...(payItForwardRows || [])];
  for (const row of all) {
    if (!row) continue;
    if (excludeEntryId && idsEqual(row.id, excludeEntryId)) continue;
    if (entryUsesStorageKey(row, key)) count += 1;
  }
  return count;
}

async function deleteAttachmentFileIfUnreferenced(ref, { orgId, excludeEntryId = '' } = {}) {
  const key = storageKeyForRef(ref);
  if (!key) return false;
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