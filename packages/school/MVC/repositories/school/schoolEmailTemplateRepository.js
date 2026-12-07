'use strict';

const crypto = require('crypto');
const { requireCoreModule } = require('../../services/school/schoolCoreContracts');
const { getMongoCollection } = requireCoreModule('MVC/infrastructure/mongo/mongoConnection');

const COLLECTION_NAME = 'schoolEmailTemplates';

function text(value) { return String(value == null ? '' : value).trim(); }
function now() { return new Date().toISOString(); }
function newId() { return `SET-${crypto.randomUUID().replace(/-/g, '').slice(0, 20).toUpperCase()}`; }
function normalize(doc) {
  if (!doc) return null;
  const { _id, ...row } = doc;
  return row;
}

function scopeFilter({ orgId, serviceKey, subsectionKey } = {}) {
  const filter = {};
  if (text(orgId)) filter.orgId = text(orgId);
  if (text(serviceKey)) filter.serviceKey = text(serviceKey).toUpperCase();
  if (text(subsectionKey)) filter.subsectionKey = text(subsectionKey).toUpperCase();
  return filter;
}

function duplicateError(error) {
  if (Number(error?.code) === 11000) {
    const duplicate = new Error('An email template with this name already exists in this subsection.');
    duplicate.statusCode = 409;
    return duplicate;
  }
  return error;
}

async function list(options = {}) {
  const filter = scopeFilter(options);
  if (options.includeInactive !== true) filter.isActive = { $ne: false };
  if (text(options.search)) filter.$or = [
    { name: { $regex: text(options.search), $options: 'i' } },
    { description: { $regex: text(options.search), $options: 'i' } }
  ];
  const rows = await getMongoCollection(COLLECTION_NAME)
    .find(filter)
    .sort({ nameKey: 1, updatedAt: -1 })
    .toArray();
  return rows.map(normalize);
}

async function getById(id, options = {}) {
  const filter = { id: text(id), ...scopeFilter(options) };
  return normalize(await getMongoCollection(COLLECTION_NAME).findOne(filter));
}

async function create(payload = {}) {
  const timestamp = now();
  const doc = {
    ...payload,
    id: text(payload.id) || newId(),
    orgId: text(payload.orgId),
    serviceKey: text(payload.serviceKey).toUpperCase(),
    subsectionKey: text(payload.subsectionKey).toUpperCase(),
    createdAt: payload.createdAt || timestamp,
    updatedAt: payload.updatedAt || timestamp
  };
  try {
    await getMongoCollection(COLLECTION_NAME).insertOne(doc);
    return normalize(doc);
  } catch (error) {
    throw duplicateError(error);
  }
}

async function update(id, payload = {}, options = {}) {
  const collection = getMongoCollection(COLLECTION_NAME);
  const current = await collection.findOne({ id: text(id), ...scopeFilter(options) });
  if (!current) {
    const error = new Error('Email template not found.');
    error.statusCode = 404;
    throw error;
  }
  const next = { ...payload, id: current.id, orgId: current.orgId, updatedAt: now() };
  delete next._id;
  try {
    await collection.replaceOne({ _id: current._id }, next);
    return normalize(await collection.findOne({ _id: current._id }));
  } catch (error) {
    throw duplicateError(error);
  }
}

async function remove(id, options = {}) {
  const result = await getMongoCollection(COLLECTION_NAME).deleteOne({ id: text(id), ...scopeFilter(options) });
  if (!result.deletedCount) {
    const error = new Error('Email template not found.');
    error.statusCode = 404;
    throw error;
  }
  return true;
}

module.exports = { COLLECTION_NAME, list, getById, create, update, remove };
