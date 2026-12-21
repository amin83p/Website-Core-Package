const SECTION_ID = '445589';
const SECTION_NAME = 'SCHOOL_WISDOM_OF_THE_DAY';
const SECTION_LABEL = 'Wisdom of the Day';
const PARENT_SECTION_ID = '446122';
const PARENT_SECTION_NAME = 'SCHOOL_CONTRIBUTION';
const SYMBOL_ID = 'SYM_SCHOOL_WISDOM_OF_THE_DAY_001';
const HOME_URL = '/school/wisdom-of-day';
const ACTOR = 'SYS_ROOT_001';

const OP_BUNDLE = Object.freeze([
  { id: 'OP1001', sessionAttempts: 10, sessionTime: 30, active: true },
  { id: 'OP1002', sessionAttempts: 10, sessionTime: 30, active: true },
  { id: 'OP1003', sessionAttempts: 10, sessionTime: 30, active: true },
  { id: 'OP1004', sessionAttempts: 10, sessionTime: 30, active: true },
  { id: 'OP1005', sessionAttempts: 10, sessionTime: 30, active: true },
  { id: 'OP1006', sessionAttempts: 10, sessionTime: 30, active: true },
  { id: 'OP1014', sessionAttempts: 10, sessionTime: 30, active: true }
]);

const SECTION_DOC = Object.freeze({
  id: SECTION_ID,
  name: SECTION_NAME,
  category: 'SCHOOL',
  description: 'Submit wisdom quotes for approval and display one approved quote per day on the school dashboard.',
  active: true,
  trackState: true,
  minimumAccessRequirement: 7,
  dashboardDisplay: true,
  mainDashboardDisplay: false,
  navigatorSection: false,
  homeURL: HOME_URL,
  inactiveMessage: '',
  message: '',
  operations: OP_BUNDLE,
  subsections: [],
  related: [],
  adoptExisting: true
});

const SYMBOL_DOC = Object.freeze({
  id: SYMBOL_ID,
  name: SECTION_NAME,
  type: 'class',
  value: 'bi bi-book-half',
  tags: [SECTION_NAME, SECTION_ID],
  orgId: 'SYSTEM',
  adoptExisting: true
});

const STAFF_ACCESS_OPERATION_NAMES = Object.freeze([
  'READ',
  'READ_ALL',
  'CREATE',
  'UPDATE',
  'DELETE',
  'RESOLVE'
]);

const STAFF_ACCESS_OPERATIONS_FALLBACK = Object.freeze([
  { operationId: 'OP1001', scopeId: 'SCP_OWNER' },
  { operationId: 'OP1002', scopeId: 'SCP_OWNER' },
  { operationId: 'OP1003', scopeId: 'SCP_OWNER' },
  { operationId: 'OP1004', scopeId: 'SCP_OWNER' },
  { operationId: 'OP1005', scopeId: 'SCP_OWNER' },
  { operationId: 'OP1006', scopeId: 'SCP_OWNER' }
]);

async function resolveStaffAccessOperations(operations) {
  const rows = await operations.find({ name: { $in: [...STAFF_ACCESS_OPERATION_NAMES] } }).toArray();
  const byName = new Map(rows.map((row) => [String(row.name || '').trim(), String(row.id || '').trim()]));
  const resolved = STAFF_ACCESS_OPERATION_NAMES
    .map((name) => {
      const operationId = byName.get(name);
      return operationId ? { operationId, scopeId: 'SCP_OWNER' } : null;
    })
    .filter(Boolean);
  return resolved.length ? resolved : [...STAFF_ACCESS_OPERATIONS_FALLBACK];
}

function escapeRegex(value) {
  return String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function sectionNamePattern() {
  return new RegExp(`^${escapeRegex(SECTION_NAME)}$`, 'i');
}

function buildAudit(existingAudit, nowIso) {
  const current = existingAudit && typeof existingAudit === 'object' ? existingAudit : {};
  return {
    createUser: String(current.createUser || ACTOR),
    createDateTime: String(current.createDateTime || nowIso),
    lastUpdateUser: ACTOR,
    lastUpdateDateTime: nowIso
  };
}

function mergeOperations(existingOps = []) {
  const byId = new Map();
  for (const op of Array.isArray(existingOps) ? existingOps : []) {
    const id = String(op?.id || '').trim();
    if (id) byId.set(id, { ...op, id });
  }
  for (const op of OP_BUNDLE) {
    const current = byId.get(op.id);
    byId.set(op.id, current ? { ...op, ...current, active: current.active !== false } : { ...op });
  }
  return Array.from(byId.values());
}

function buildGrant(sectionId, operations) {
  return {
    sectionId,
    adminAccess: false,
    operations: operations.map((row) => ({
      operationId: row.operationId,
      scopeId: row.scopeId,
      maxAttemptsPerSession: null,
      maxSessionDurationMinutes: null,
      maxFetchUploadVolumeKB: null
    }))
  };
}

function upsertSectionGrant(sections, grant) {
  const sectionId = String(grant?.sectionId || '').trim();
  if (!sectionId) return sections;
  const list = Array.isArray(sections) ? sections : [];
  const filtered = list.filter((row) => String(row?.sectionId || '').trim() !== sectionId);
  return [...filtered, grant];
}

async function upsertSection(sections, nowIso) {
  const existing =
    await sections.findOne({ id: SECTION_ID })
    || await sections.findOne({ name: { $regex: sectionNamePattern() } });
  const next = {
    ...SECTION_DOC,
    id: SECTION_ID,
    active: existing?.active !== false,
    audit: buildAudit(existing?.audit, nowIso),
    operations: mergeOperations(existing?.operations),
    related: Array.isArray(existing?.related) ? existing.related : SECTION_DOC.related,
    subsections: Array.isArray(existing?.subsections) ? existing.subsections : SECTION_DOC.subsections
  };
  if (!existing) {
    await sections.insertOne(next);
    return { action: 'inserted', section: next };
  }
  await sections.updateOne({ _id: existing._id }, { $set: next });
  return { action: 'updated', section: { ...existing, ...next } };
}

async function linkUnderParent(sections, childSection, nowIso) {
  const childId = String(childSection?.id || '').trim();
  const parent =
    await sections.findOne({ id: PARENT_SECTION_ID })
    || await sections.findOne({ name: { $regex: new RegExp(`^${escapeRegex(PARENT_SECTION_NAME)}$`, 'i') } });
  if (!parent) {
    return { linked: false, message: `${PARENT_SECTION_NAME} was not found.` };
  }
  const refs = Array.isArray(parent.subsections) ? parent.subsections : [];
  const alreadyLinked = refs.some((row) => String(row?.id || row || '').trim() === childId);
  if (alreadyLinked) {
    return { linked: true, message: `${SECTION_NAME} is already linked under ${PARENT_SECTION_NAME}.` };
  }
  await sections.updateOne(
    { _id: parent._id },
    {
      $push: { subsections: { id: childId } },
      $set: {
        'audit.lastUpdateUser': ACTOR,
        'audit.lastUpdateDateTime': nowIso
      }
    }
  );
  return { linked: true, message: `Linked ${SECTION_NAME} (${childId}) under ${PARENT_SECTION_NAME}.` };
}

async function upsertSymbol(symbols, nowIso) {
  const existing =
    await symbols.findOne({ id: SYMBOL_ID })
    || await symbols.findOne({
      name: { $regex: sectionNamePattern() },
      $or: [{ orgId: 'SYSTEM' }, { orgId: { $exists: false } }, { orgId: null }, { orgId: '' }]
    });
  const next = {
    ...SYMBOL_DOC,
    id: String(existing?.id || SYMBOL_DOC.id),
    tags: Array.from(new Set([SECTION_NAME, SECTION_ID, ...(Array.isArray(existing?.tags) ? existing.tags : [])])),
    audit: buildAudit(existing?.audit, nowIso)
  };
  if (!existing) {
    await symbols.insertOne(next);
    return { action: 'inserted', symbol: next };
  }
  await symbols.updateOne({ _id: existing._id }, { $set: next });
  return { action: 'updated', symbol: { ...existing, ...next } };
}

async function upsertProfileAccess(accesses, profileName, grant, nowIso, { force = false } = {}) {
  const profiles = await accesses.find({ name: profileName }).toArray();
  let updated = 0;
  for (const profile of profiles) {
    const sections = upsertSectionGrant(Array.isArray(profile.sections) ? profile.sections : [], grant);
    const changed = JSON.stringify(profile.sections || []) !== JSON.stringify(sections);
    if (!changed && !force) continue;
    await accesses.updateOne(
      { _id: profile._id },
      {
        $set: {
          sections,
          lastUpdateDateTime: nowIso,
          lastUpdateUser: ACTOR
        }
      }
    );
    updated += 1;
  }
  return { profileName, updatedProfiles: updated };
}

async function seedSchoolWisdomOfDaySection(db, options = {}) {
  if (!db || typeof db.collection !== 'function') {
    throw new Error('A MongoDB database handle is required.');
  }
  const nowIso = options.now instanceof Date ? options.now.toISOString() : new Date().toISOString();
  const sections = db.collection('sections');
  const symbols = db.collection('symbols');
  const accesses = db.collection('accesses');
  const operations = db.collection('operations');

  const sectionResult = await upsertSection(sections, nowIso);
  const parentResult = await linkUnderParent(sections, sectionResult.section, nowIso);
  const symbolResult = await upsertSymbol(symbols, nowIso);
  const staffOps = await resolveStaffAccessOperations(operations);
  const staffAccessResult = await upsertProfileAccess(
    accesses,
    'SCHOOL_STAFF',
    buildGrant(SECTION_ID, staffOps),
    nowIso,
    { force: true }
  );

  return {
    status: 'success',
    sectionId: SECTION_ID,
    sectionName: SECTION_NAME,
    sectionLabel: SECTION_LABEL,
    homeURL: HOME_URL,
    section: sectionResult,
    parent: parentResult,
    symbol: symbolResult,
    access: { staff: staffAccessResult }
  };
}

module.exports = {
  SECTION_ID,
  SECTION_NAME,
  SECTION_LABEL,
  PARENT_SECTION_ID,
  PARENT_SECTION_NAME,
  SYMBOL_ID,
  HOME_URL,
  seedSchoolWisdomOfDaySection
};