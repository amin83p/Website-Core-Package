'use strict';

const crypto = require('crypto');
const { requireCoreModule } = require('../../services/school/schoolCoreContracts');
const { getMongoCollection } = requireCoreModule('MVC/infrastructure/mongo/mongoConnection');
const { encrypt, decrypt } = requireCoreModule('MVC/utils/encyptors');

const COLLECTION_NAME = 'schoolPostTrainingSurveyAccessTokens';

function text(value) {
  return String(value == null ? '' : value).trim();
}

function nowIso() {
  return new Date().toISOString();
}

function newId() {
  return `PST-${crypto.randomUUID().replace(/-/g, '').slice(0, 24).toUpperCase()}`;
}

function hashToken(value) {
  return crypto.createHash('sha256').update(text(value), 'utf8').digest('hex');
}

function normalize(doc, { includeCipher = false } = {}) {
  if (!doc) return null;
  const { _id, tokenCipher, ...row } = doc;
  if (includeCipher) row.tokenCipher = text(tokenCipher);
  return row;
}

function scopeFilter({ orgId, surveyId } = {}) {
  const filter = {};
  if (text(orgId)) filter.orgId = text(orgId);
  if (text(surveyId)) filter.surveyId = text(surveyId);
  return filter;
}

function buildRecord(input = {}) {
  const rawToken = text(input.token);
  if (!rawToken) throw new Error('Survey access token is required.');
  const createdAt = text(input.createdAt) || nowIso();
  return {
    id: text(input.id) || newId(),
    orgId: text(input.orgId),
    surveyId: text(input.surveyId),
    tokenHash: hashToken(rawToken),
    tokenCipher: encrypt(rawToken),
    status: text(input.status).toLowerCase() || 'prepared',
    templateId: text(input.templateId),
    templateName: text(input.templateName),
    recipient: text(input.recipient),
    outboxId: text(input.outboxId),
    issuedAt: text(input.issuedAt),
    expiresAt: text(input.expiresAt),
    draftExpiresAt: text(input.draftExpiresAt),
    completedAt: text(input.completedAt),
    createdAt,
    updatedAt: nowIso(),
    audit: input.audit && typeof input.audit === 'object' ? input.audit : {}
  };
}

async function create(input = {}) {
  const collection = getMongoCollection(COLLECTION_NAME);
  const record = buildRecord(input);
  await collection.insertOne(record);
  return normalize(record, { includeCipher: true });
}

async function getById(id, options = {}) {
  const row = await getMongoCollection(COLLECTION_NAME).findOne({
    id: text(id),
    ...scopeFilter(options)
  });
  return normalize(row, { includeCipher: true });
}

async function getByToken(token) {
  const row = await getMongoCollection(COLLECTION_NAME).findOne({
    tokenHash: hashToken(token)
  });
  return normalize(row);
}

async function revealToken(row) {
  if (!row?.tokenCipher) return '';
  return decrypt(row.tokenCipher, null, { silent: true }) || '';
}

async function updateById(id, patch = {}, options = {}) {
  const collection = getMongoCollection(COLLECTION_NAME);
  const current = await collection.findOne({ id: text(id), ...scopeFilter(options) });
  if (!current) throw new Error('Survey access token not found.');
  const next = {
    ...current,
    ...patch,
    id: current.id,
    orgId: current.orgId,
    surveyId: current.surveyId,
    updatedAt: nowIso()
  };
  delete next._id;
  await collection.replaceOne({ _id: current._id }, next);
  return normalize(next, { includeCipher: true });
}

async function promotePrepared(id, patch = {}, options = {}) {
  const collection = getMongoCollection(COLLECTION_NAME);
  const filter = {
    id: text(id),
    status: 'prepared',
    ...scopeFilter(options)
  };
  const current = await collection.findOne(filter);
  if (!current) throw new Error('Survey email preview has expired or was already used.');
  const next = {
    ...current,
    ...patch,
    status: options.status || 'issued',
    id: current.id,
    orgId: current.orgId,
    surveyId: current.surveyId,
    updatedAt: nowIso()
  };
  delete next._id;
  const result = await collection.replaceOne({ _id: current._id, status: 'prepared' }, next);
  if (!result.modifiedCount) throw new Error('Survey email preview has expired or was already used.');
  return normalize(next, { includeCipher: true });
}

async function completeByToken(token, options = {}) {
  const collection = getMongoCollection(COLLECTION_NAME);
  const now = nowIso();
  const completedAt = text(options.completedAt) || now;
  const validityBoundary = text(options.issuedAtAfter);
  const expiryFilter = validityBoundary
    ? { issuedAt: { $gt: validityBoundary } }
    : { expiresAt: { $gt: completedAt } };
  const result = await collection.updateOne(
    {
      tokenHash: hashToken(token),
      ...(options.invitationId
        ? { id: text(options.invitationId), status: { $in: ['issued', 'queued', 'copied', 'completed'] } }
        : { status: 'issued', completedAt: { $in: ['', null] }, ...expiryFilter })
    },
    {
      $set: {
        status: 'completed',
        completedAt,
        updatedAt: now
      }
    }
  );
  if (!result.modifiedCount) return null;
  return getByToken(token);
}

async function listBySurvey(orgId, surveyId) {
  const rows = await getMongoCollection(COLLECTION_NAME)
    .find(scopeFilter({ orgId, surveyId }))
    .sort({ createdAt: -1 })
    .toArray();
  return rows.map(normalize).filter(Boolean);
}

async function recordSent(id, { orgId, surveyId, outboxId, recipient, subject, sentAt }) {
  const collection = getMongoCollection(COLLECTION_NAME);
  const filter = { id: text(id), ...scopeFilter({ orgId, surveyId }) };
  const updated = await collection.findOneAndUpdate(
    { ...filter, sentAt: { $in: ['', null] } },
    { $set: { outboxId: text(outboxId), recipient: text(recipient), subject: text(subject), sentAt: text(sentAt) } },
    { returnDocument: 'after' }
  );
  return normalize(updated || await collection.findOne(filter));
}

async function hasCompleted(orgId, surveyId) {
  const row = await getMongoCollection(COLLECTION_NAME).findOne({
    ...scopeFilter({ orgId, surveyId }),
    status: 'completed',
    completedAt: { $nin: ['', null] }
  });
  return Boolean(row);
}

async function revokeActiveInvitationsForSurvey(orgId, surveyId) {
  const collection = getMongoCollection(COLLECTION_NAME);
  const now = nowIso();
  const result = await collection.updateMany(
    {
      ...scopeFilter({ orgId, surveyId }),
      status: { $in: ['prepared', 'issued', 'queued', 'copied'] }
    },
    {
      $set: {
        status: 'revoked',
        expiresAt: now,
        draftExpiresAt: '',
        updatedAt: now
      }
    }
  );
  return result.modifiedCount || 0;
}

module.exports = {
  COLLECTION_NAME,
  hashToken,
  create,
  getById,
  getByToken,
  revealToken,
  updateById,
  promotePrepared,
  completeByToken,
  listBySurvey,
  recordSent,
  hasCompleted,
  revokeActiveInvitationsForSurvey
};
