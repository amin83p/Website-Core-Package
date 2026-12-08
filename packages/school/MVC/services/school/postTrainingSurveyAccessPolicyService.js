'use strict';

const crypto = require('crypto');
const { requireCoreModule } = require('./schoolCoreContracts');
const { getMongoCollection } = requireCoreModule('MVC/infrastructure/mongo/mongoConnection');

const POLICY_COLLECTION = 'schoolPostTrainingSurveyAccessPolicies';
const ATTEMPT_COLLECTION = 'schoolPostTrainingSurveyVerificationAttempts';
const SERVICE_KEY = 'POST_TRAINING_SURVEY';
const SCHEMA_VERSION = 1;
const DEFAULT_VALIDITY_DAYS = 14;
const MIN_VALIDITY_DAYS = 1;
const MAX_VALIDITY_DAYS = 365;
const FAILED_ATTEMPT_LIMIT = 5;
const ATTEMPT_WINDOW_MS = 15 * 60 * 1000;
const LOCKOUT_MS = 15 * 60 * 1000;
const VERIFICATION_SESSION_MS = 30 * 60 * 1000;

const FIELD_CATALOG = Object.freeze([
  Object.freeze({
    key: 'PHONE',
    label: 'Phone Number',
    description: 'The phone number saved on the student profile.',
    inputType: 'tel',
    autocomplete: 'tel'
  }),
  Object.freeze({
    key: 'POSTAL_CODE',
    label: 'Postal Code',
    description: 'The postal code saved on the student profile.',
    inputType: 'text',
    autocomplete: 'postal-code'
  }),
  Object.freeze({
    key: 'FIRST_NAME',
    label: 'First Name',
    description: 'The student’s first name.',
    inputType: 'text',
    autocomplete: 'given-name'
  }),
  Object.freeze({
    key: 'FAMILY_NAME',
    label: 'Family Name',
    description: 'The student’s family name.',
    inputType: 'text',
    autocomplete: 'family-name'
  }),
  Object.freeze({
    key: 'EMAIL',
    label: 'Email',
    description: 'The email address associated with the student.',
    inputType: 'email',
    autocomplete: 'email'
  })
]);

const DEFAULT_POLICY = Object.freeze({
  serviceKey: SERVICE_KEY,
  validityDays: DEFAULT_VALIDITY_DAYS,
  minimumSwagAverageMark: null,
  authentication: Object.freeze({
    enabled: false,
    fields: Object.freeze([])
  }),
  schemaVersion: SCHEMA_VERSION
});

function text(value) {
  return String(value == null ? '' : value).trim();
}

function orgKey(value) {
  return text(value);
}

function nowIso() {
  return new Date().toISOString();
}

function newId(prefix = 'PTS-POLICY') {
  return `${prefix}-${crypto.randomUUID().replace(/-/g, '').slice(0, 24).toUpperCase()}`;
}

function hashValue(value) {
  return crypto.createHash('sha256').update(text(value), 'utf8').digest('hex');
}

function catalogMap() {
  return new Map(FIELD_CATALOG.map((row) => [row.key, row]));
}

function normalizeFieldKeys(fields) {
  const known = catalogMap();
  const source = Array.isArray(fields) ? fields : [];
  return [...new Set(source
    .map((value) => text(value).toUpperCase())
    .filter((value) => known.has(value)))]
    .filter((value) => known.has(value));
}

function parseValidityDays(value) {
  const parsed = Number.parseInt(text(value), 10);
  if (!Number.isFinite(parsed) || parsed < MIN_VALIDITY_DAYS || parsed > MAX_VALIDITY_DAYS) {
    const error = new Error(`Survey validity must be between ${MIN_VALIDITY_DAYS} and ${MAX_VALIDITY_DAYS} days.`);
    error.statusCode = 400;
    throw error;
  }
  return parsed;
}

function parseSwagMinimum(value) {
  if (value == null || (typeof value === 'string' && !value.trim())) return null;
  const mark = typeof value === 'string' || typeof value === 'number' ? Number(value) : NaN;
  if (mark >= 1 && mark <= 10 && Number.isInteger(mark * 10)) return mark;
  const error = new Error('Enter a SWAG minimum from 1 to 10 with up to one decimal place.');
  error.statusCode = 400;
  throw error;
}

function normalizePolicyInput(input = {}, { allowDefaults = true } = {}) {
  const source = input && typeof input === 'object' ? input : {};
  const authentication = source.authentication && typeof source.authentication === 'object'
    ? source.authentication
    : source;
  const validityDays = source.validityDays == null && allowDefaults
    ? DEFAULT_VALIDITY_DAYS
    : parseValidityDays(source.validityDays);
  const enabled = authentication.enabled === true
    || String(authentication.enabled || '').trim().toLowerCase() === 'true'
    || String(authentication.enabled || '').trim() === '1';
  const fields = normalizeFieldKeys(authentication.fields || source.authenticationFields || source.fields);
  if (enabled && fields.length === 0) {
    const error = new Error('Select at least one identity field when survey authentication is enabled.');
    error.statusCode = 400;
    throw error;
  }
  return {
    serviceKey: SERVICE_KEY,
    validityDays,
    minimumSwagAverageMark: parseSwagMinimum(source.minimumSwagAverageMark),
    authentication: {
      enabled,
      fields: enabled ? fields : []
    },
    schemaVersion: SCHEMA_VERSION
  };
}

function normalizeStoredPolicy(row, orgId) {
  const source = row && typeof row === 'object' ? row : {};
  let normalized;
  try {
    normalized = normalizePolicyInput({
      validityDays: source.validityDays,
      authentication: source.authentication
    });
  } catch (_) {
    normalized = normalizePolicyInput(DEFAULT_POLICY);
  }
  try {
    normalized.minimumSwagAverageMark = parseSwagMinimum(source.minimumSwagAverageMark);
  } catch (_) {
    normalized.minimumSwagAverageMark = null;
  }
  return {
    ...normalized,
    id: text(source.id) || `${SERVICE_KEY}-${orgKey(orgId)}`,
    orgId: orgKey(orgId),
    stored: Boolean(row),
    createdBy: text(source.createdBy),
    updatedBy: text(source.updatedBy),
    audit: source.audit && typeof source.audit === 'object' ? source.audit : {},
    createdAt: text(source.createdAt),
    updatedAt: text(source.updatedAt)
  };
}

async function getPolicyForOrg(orgId) {
  const key = orgKey(orgId);
  if (!key) throw new Error('Organization is required to load survey access settings.');
  const row = await getMongoCollection(POLICY_COLLECTION).findOne({ orgId: key, serviceKey: SERVICE_KEY });
  return normalizeStoredPolicy(row, key);
}

async function savePolicyForOrg(orgId, input, auditUserId) {
  const key = orgKey(orgId);
  if (!key) throw new Error('Organization is required to save survey access settings.');
  const collection = getMongoCollection(POLICY_COLLECTION);
  const existing = await collection.findOne({ orgId: key, serviceKey: SERVICE_KEY });
  const normalized = normalizePolicyInput(input, { allowDefaults: false });
  if (input?.minimumSwagAverageMark === undefined) delete normalized.minimumSwagAverageMark;
  const now = nowIso();
  const audit = {
    ...(existing?.audit && typeof existing.audit === 'object' ? existing.audit : {}),
    lastUpdateUser: text(auditUserId) || 'system',
    lastUpdateDateTime: now
  };
  const document = {
    id: text(existing?.id) || newId(),
    orgId: key,
    serviceKey: SERVICE_KEY,
    ...normalized,
    createdBy: text(existing?.createdBy) || text(auditUserId) || 'system',
    updatedBy: text(auditUserId) || 'system',
    audit,
    createdAt: text(existing?.createdAt) || now,
    updatedAt: now
  };
  await collection.updateOne(
    { orgId: key, serviceKey: SERVICE_KEY },
    { $set: document },
    { upsert: true }
  );
  return normalizeStoredPolicy({ ...existing, ...document }, key);
}

function computeEffectiveExpiry(issuedAt, validityDays) {
  const date = new Date(issuedAt);
  const days = Number.isFinite(Number(validityDays)) ? Number(validityDays) : DEFAULT_VALIDITY_DAYS;
  if (Number.isNaN(date.getTime())) return new Date(0).toISOString();
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString();
}

function getFieldCatalog() {
  return FIELD_CATALOG.map((row) => ({ ...row }));
}

function getVerificationFields(policy) {
  if (!policy.authentication.enabled) return [];
  const catalog = catalogMap();
  return policy.authentication.fields.map((key) => catalog.get(key)).filter(Boolean);
}

function normalizeIdentityValue(fieldKey, value) {
  const key = text(fieldKey).toUpperCase();
  const raw = text(value);
  if (!raw) return '';
  if (key === 'PHONE') {
    const digits = raw.replace(/[^0-9]/g, '');
    return digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits;
  }
  if (key === 'POSTAL_CODE') return raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return raw.normalize('NFKC').replace(/\s+/g, ' ').toLocaleLowerCase();
}

function readNamePart(person, part) {
  return text(person?.name?.[part] || person?.[`${part}Name`] || person?.[`${part}_name`]);
}

function readPhone(person) {
  const phones = Array.isArray(person?.contact?.phones) ? person.contact.phones : [];
  const firstPhone = phones.find((row) => text(row?.number || row?.phone || row?.value));
  return text(
    person?.contact?.phone
    || person?.contact?.primaryPhone
    || person?.phone
    || person?.phoneNumber
    || firstPhone?.number
    || firstPhone?.phone
    || firstPhone?.value
  );
}

function readPostalCode(person) {
  const addresses = Array.isArray(person?.addresses) ? person.addresses : [];
  const address = addresses.find((row) => text(row?.postalCode || row?.zipCode || row?.postal_code));
  return text(
    person?.contact?.postalCode
    || person?.contact?.zipCode
    || person?.postalCode
    || person?.zipCode
    || address?.postalCode
    || address?.zipCode
    || address?.postal_code
  );
}

function readEmail(person) {
  const emails = Array.isArray(person?.contact?.emails) ? person.contact.emails : [];
  return text(person?.contact?.email || person?.contact?.primaryEmail || person?.email || emails[0]?.email);
}

function buildIdentityValues({ person = {}, student = {} } = {}) {
  return {
    PHONE: readPhone(person) || readPhone(student),
    POSTAL_CODE: readPostalCode(person) || readPostalCode(student),
    FIRST_NAME: readNamePart(person, 'first') || readNamePart(student, 'first'),
    FAMILY_NAME: readNamePart(person, 'last') || readNamePart(person, 'family') || readNamePart(student, 'last') || readNamePart(student, 'family'),
    EMAIL: readEmail(person) || readEmail(student)
  };
}

function compareIdentity(policy, storedValues, submittedValues = {}) {
  const fields = policy?.authentication?.enabled === true
    ? normalizeFieldKeys(policy.authentication.fields)
    : [];
  let usableCount = 0;
  for (const field of fields) {
    const stored = normalizeIdentityValue(field, storedValues?.[field]);
    if (!stored) continue;
    usableCount += 1;
    const submitted = normalizeIdentityValue(field, submittedValues?.[field]);
    if (!submitted || submitted !== stored) return { ok: false, usableCount, reason: 'mismatch' };
  }
  if (!usableCount) return { ok: false, usableCount, reason: 'unavailable' };
  return { ok: true, usableCount, reason: 'matched' };
}

function attemptKey(token, sessionId) {
  return {
    tokenHash: hashValue(token),
    sessionHash: hashValue(sessionId || 'anonymous')
  };
}

async function getAttemptState(token, sessionId) {
  return getMongoCollection(ATTEMPT_COLLECTION).findOne(attemptKey(token, sessionId));
}

async function recordFailedAttempt(token, sessionId) {
  const collection = getMongoCollection(ATTEMPT_COLLECTION);
  const key = attemptKey(token, sessionId);
  const existing = await collection.findOne(key);
  const now = Date.now();
  const existingWindow = new Date(existing?.windowStartedAt || 0).getTime();
  const withinWindow = Number.isFinite(existingWindow) && now - existingWindow < ATTEMPT_WINDOW_MS;
  const failedCount = withinWindow ? Number(existing?.failedCount || 0) + 1 : 1;
  const lockedUntil = failedCount >= FAILED_ATTEMPT_LIMIT
    ? new Date(now + LOCKOUT_MS).toISOString()
    : text(existing?.lockedUntil);
  const document = {
    id: text(existing?.id) || newId('PTS-VERIFY'),
    ...key,
    failedCount,
    windowStartedAt: withinWindow && existing?.windowStartedAt ? existing.windowStartedAt : new Date(now).toISOString(),
    lockedUntil,
    expiresAt: new Date(now + ATTEMPT_WINDOW_MS + LOCKOUT_MS),
    updatedAt: new Date(now).toISOString()
  };
  await collection.updateOne(key, { $set: document }, { upsert: true });
  return {
    failedCount,
    locked: failedCount >= FAILED_ATTEMPT_LIMIT,
    lockedUntil
  };
}

async function clearFailedAttempts(token, sessionId) {
  await getMongoCollection(ATTEMPT_COLLECTION).deleteOne(attemptKey(token, sessionId));
}

function isLocked(attempt) {
  const lockedUntil = new Date(attempt?.lockedUntil || 0).getTime();
  return Number.isFinite(lockedUntil) && lockedUntil > Date.now();
}

function sessionVerificationKey(token) {
  return hashValue(token);
}

function isSessionVerified(req, token) {
  const key = sessionVerificationKey(token);
  const record = req?.session?.postTrainingSurveyVerification?.[key];
  const expiresAt = new Date(record?.expiresAt || 0).getTime();
  return Number.isFinite(expiresAt) && expiresAt > Date.now();
}

async function markSessionVerified(req, token) {
  if (!req?.session) return false;
  if (!req.session.postTrainingSurveyVerification || typeof req.session.postTrainingSurveyVerification !== 'object') {
    req.session.postTrainingSurveyVerification = {};
  }
  const now = Date.now();
  Object.keys(req.session.postTrainingSurveyVerification).forEach((key) => {
    const expiresAt = new Date(req.session.postTrainingSurveyVerification[key]?.expiresAt || 0).getTime();
    if (!Number.isFinite(expiresAt) || expiresAt <= now) delete req.session.postTrainingSurveyVerification[key];
  });
  req.session.postTrainingSurveyVerification[sessionVerificationKey(token)] = {
    expiresAt: new Date(now + VERIFICATION_SESSION_MS).toISOString()
  };
  if (typeof req.session.save === 'function') {
    await new Promise((resolve, reject) => req.session.save((error) => (error ? reject(error) : resolve())));
  }
  return true;
}

module.exports = {
  POLICY_COLLECTION,
  ATTEMPT_COLLECTION,
  SERVICE_KEY,
  DEFAULT_POLICY,
  DEFAULT_VALIDITY_DAYS,
  MIN_VALIDITY_DAYS,
  MAX_VALIDITY_DAYS,
  FAILED_ATTEMPT_LIMIT,
  ATTEMPT_WINDOW_MS,
  LOCKOUT_MS,
  VERIFICATION_SESSION_MS,
  FIELD_CATALOG,
  getFieldCatalog,
  getVerificationFields,
  normalizePolicyInput,
  getPolicyForOrg,
  savePolicyForOrg,
  computeEffectiveExpiry,
  normalizeIdentityValue,
  buildIdentityValues,
  compareIdentity,
  getAttemptState,
  recordFailedAttempt,
  clearFailedAttempts,
  isLocked,
  isSessionVerified,
  markSessionVerified,
  hashValue
};
