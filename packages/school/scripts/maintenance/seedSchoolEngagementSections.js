'use strict';

const ROOT_SCHOOL_ID = '122740';
const ROOT_SCHOOL_NAME = 'SCHOOL';

const PARENT_SECTION_ID = '446118';
const PARENT_SECTION_NAME = 'SCHOOL_ENGAGEMENT';

const ACTOR = 'SYS_ROOT_001';

const SWAG_OPS = Object.freeze([
  { id: 'OP1001', sessionAttempts: 10, sessionTime: 30, active: true },
  { id: 'OP1002', sessionAttempts: 10, sessionTime: 30, active: true },
  { id: 'OP1003', sessionAttempts: 10, sessionTime: 30, active: true },
  { id: 'OP1004', sessionAttempts: 10, sessionTime: 30, active: true },
  { id: 'OP1005', sessionAttempts: 10, sessionTime: 30, active: true }
]);

const INVENTORY_OPS = Object.freeze([
  { id: 'OP1001', sessionAttempts: 10, sessionTime: 30, active: true },
  { id: 'OP1002', sessionAttempts: 10, sessionTime: 30, active: true },
  { id: 'OP1003', sessionAttempts: 10, sessionTime: 30, active: true },
  { id: 'OP1004', sessionAttempts: 10, sessionTime: 30, active: true }
]);

const SURVEY_OPS = Object.freeze([
  { id: 'OP1001', sessionAttempts: 10, sessionTime: 30, active: true },
  { id: 'OP1002', sessionAttempts: 10, sessionTime: 30, active: true },
  { id: 'OP1003', sessionAttempts: 10, sessionTime: 30, active: true },
  { id: 'OP1004', sessionAttempts: 10, sessionTime: 30, active: true }
]);

const SECTION_BLUEPRINTS = Object.freeze([
  {
    id: PARENT_SECTION_ID,
    name: PARENT_SECTION_NAME,
    label: 'School Engagement',
    description: 'Navigator for school swag merchandise, inventory, and future student surveys.',
    navigatorSection: true,
    homeURL: '/dashboard/section-nav/SCHOOL_ENGAGEMENT',
    trackState: false,
    dashboardDisplay: true,
    active: true,
    operations: [],
    childSectionIds: ['446119', '446120', '446121'],
    symbolId: 'SYM_SCHOOL_ENGAGEMENT_001',
    symbolIcon: 'bi bi-bag-heart',
    grantStaff: true,
    staffOperationNames: ['READ']
  },
  {
    id: '446119',
    name: 'SCHOOL_SWAG',
    label: 'School Swag',
    description: 'Manage school swag catalog items, images, sizes, and colors.',
    navigatorSection: false,
    homeURL: '/school/swag',
    trackState: true,
    dashboardDisplay: true,
    active: true,
    operations: SWAG_OPS,
    childSectionIds: [],
    symbolId: 'SYM_SCHOOL_SWAG_001',
    symbolIcon: 'bi bi-box-seam',
    grantStaff: true,
    staffOperationNames: ['READ', 'READ_ALL', 'CREATE', 'UPDATE', 'DELETE']
  },
  {
    id: '446120',
    name: 'SCHOOL_SWAG_INVENTORY',
    label: 'School Swag Inventory',
    description: 'Record swag stock in and out transactions by size and color.',
    navigatorSection: false,
    homeURL: '/school/swag/inventory',
    trackState: true,
    dashboardDisplay: true,
    active: true,
    operations: INVENTORY_OPS,
    childSectionIds: [],
    symbolId: 'SYM_SCHOOL_SWAG_INVENTORY_001',
    symbolIcon: 'bi bi-arrow-left-right',
    grantStaff: true,
    staffOperationNames: ['READ', 'READ_ALL', 'CREATE', 'UPDATE']
  },
  {
    id: '446121',
    name: 'SCHOOL_STUDENT_SURVEYS',
    label: 'Post Training Surveys',
    description: 'Post training survey follow-up tasks for students after program training.',
    navigatorSection: false,
    homeURL: '/school/post-training-surveys',
    trackState: true,
    dashboardDisplay: true,
    active: true,
    operations: SURVEY_OPS,
    childSectionIds: [],
    symbolId: 'SYM_SCHOOL_STUDENT_SURVEYS_001',
    symbolIcon: 'bi bi-ui-checks',
    grantStaff: true,
    staffOperationNames: ['READ', 'READ_ALL', 'CREATE', 'UPDATE']
  }
]);

const STAFF_ACCESS_OPERATIONS_FALLBACK = Object.freeze([
  { operationId: 'OP1001', scopeId: 'SCP_OWNER' },
  { operationId: 'OP1002', scopeId: 'SCP_OWNER' },
  { operationId: 'OP1003', scopeId: 'SCP_OWNER' },
  { operationId: 'OP1004', scopeId: 'SCP_OWNER' },
  { operationId: 'OP1005', scopeId: 'SCP_OWNER' }
]);

function escapeRegex(value) {
  return String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function sectionNamePattern(name) {
  return new RegExp(`^${escapeRegex(name)}$`, 'i');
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

function mergeOperations(existingOps = [], bundle = []) {
  const byId = new Map();
  for (const op of Array.isArray(existingOps) ? existingOps : []) {
    const id = String(op?.id || '').trim();
    if (id) byId.set(id, { ...op, id });
  }
  for (const op of bundle) {
    const current = byId.get(op.id);
    byId.set(op.id, current ? { ...op, ...current, active: current.active !== false } : { ...op });
  }
  return Array.from(byId.values());
}

function mergeSubsectionRefs(existingRefs = [], desiredChildIds = []) {
  const existing = Array.isArray(existingRefs) ? existingRefs : [];
  const byId = new Map();
  existing.forEach((row) => {
    const id = String(row?.id || row || '').trim();
    if (id) byId.set(id, typeof row === 'object' ? { ...row, id } : { id });
  });
  desiredChildIds.forEach((childId) => {
    const id = String(childId || '').trim();
    if (id && !byId.has(id)) byId.set(id, { id });
  });
  return Array.from(byId.values());
}

function buildSectionDoc(blueprint, existing, nowIso) {
  // Blueprint is authoritative for activation during maintenance seed (re-activate sections in Mongo).
  const active = blueprint.active === false ? false : blueprint.active === true || existing?.active !== false;
  return {
    id: blueprint.id,
    name: blueprint.name,
    category: 'SCHOOL',
    description: blueprint.description,
    active,
    trackState: blueprint.trackState,
    minimumAccessRequirement: 1,
    dashboardDisplay: blueprint.dashboardDisplay,
    mainDashboardDisplay: false,
    navigatorSection: blueprint.navigatorSection,
    homeURL: blueprint.homeURL,
    inactiveMessage: '',
    message: '',
    operations: mergeOperations(existing?.operations, blueprint.operations),
    subsections: mergeSubsectionRefs(existing?.subsections, blueprint.childSectionIds),
    related: Array.isArray(existing?.related) ? existing.related : [],
    adoptExisting: true,
    audit: buildAudit(existing?.audit, nowIso)
  };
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

async function resolveStaffAccessOperations(operations, operationNames) {
  const names = Array.isArray(operationNames) ? operationNames : [];
  const rows = await operations.find({ name: { $in: names } }).toArray();
  const byName = new Map(rows.map((row) => [String(row.name || '').trim(), String(row.id || '').trim()]));
  const resolved = names
    .map((name) => {
      const operationId = byName.get(name);
      return operationId ? { operationId, scopeId: 'SCP_OWNER' } : null;
    })
    .filter(Boolean);
  return resolved.length ? resolved : [...STAFF_ACCESS_OPERATIONS_FALLBACK];
}

async function upsertSection(sections, blueprint, nowIso) {
  const existing =
    await sections.findOne({ id: blueprint.id })
    || await sections.findOne({ name: { $regex: sectionNamePattern(blueprint.name) } });
  const next = buildSectionDoc(blueprint, existing, nowIso);
  if (!existing) {
    await sections.insertOne(next);
    return { action: 'inserted', section: next };
  }
  await sections.updateOne({ _id: existing._id }, { $set: next });
  return { action: 'updated', section: { ...existing, ...next } };
}

async function linkChildUnderParent(sections, parentId, parentName, childId, nowIso) {
  const parent =
    await sections.findOne({ id: parentId })
    || await sections.findOne({ name: { $regex: sectionNamePattern(parentName) } });
  if (!parent) {
    return { linked: false, message: `${parentName} was not found.` };
  }
  const refs = Array.isArray(parent.subsections) ? parent.subsections : [];
  const alreadyLinked = refs.some((row) => String(row?.id || row || '').trim() === childId);
  if (alreadyLinked) {
    return { linked: true, message: `Child ${childId} already linked under ${parentName}.` };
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
  return { linked: true, message: `Linked ${childId} under ${parentName}.` };
}

async function upsertSymbol(symbols, blueprint, nowIso) {
  const existing =
    await symbols.findOne({ id: blueprint.symbolId })
    || await symbols.findOne({
      name: { $regex: sectionNamePattern(blueprint.name) },
      $or: [{ orgId: 'SYSTEM' }, { orgId: { $exists: false } }, { orgId: null }, { orgId: '' }]
    });
  const next = {
    id: blueprint.symbolId,
    name: blueprint.name,
    type: 'class',
    value: blueprint.symbolIcon,
    tags: Array.from(new Set([blueprint.name, blueprint.id, ...(Array.isArray(existing?.tags) ? existing.tags : [])])),
    orgId: 'SYSTEM',
    adoptExisting: true,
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

async function seedSchoolEngagementSections(db, options = {}) {
  if (!db || typeof db.collection !== 'function') {
    throw new Error('A MongoDB database handle is required.');
  }
  const nowIso = options.now instanceof Date ? options.now.toISOString() : new Date().toISOString();
  const sections = db.collection('sections');
  const symbols = db.collection('symbols');
  const accesses = db.collection('accesses');
  const operations = db.collection('operations');

  const sectionResults = [];
  const symbolResults = [];
  for (const blueprint of SECTION_BLUEPRINTS) {
    sectionResults.push({ id: blueprint.id, ...(await upsertSection(sections, blueprint, nowIso)) });
    symbolResults.push({ id: blueprint.id, ...(await upsertSymbol(symbols, blueprint, nowIso)) });
  }

  const rootLink = await linkChildUnderParent(
    sections,
    ROOT_SCHOOL_ID,
    ROOT_SCHOOL_NAME,
    PARENT_SECTION_ID,
    nowIso
  );

  const accessResults = [];
  for (const blueprint of SECTION_BLUEPRINTS) {
    if (!blueprint.grantStaff) continue;
    const staffOps = await resolveStaffAccessOperations(operations, blueprint.staffOperationNames);
    accessResults.push({
      sectionId: blueprint.id,
      ...(await upsertProfileAccess(
        accesses,
        'SCHOOL_STAFF',
        buildGrant(blueprint.id, staffOps),
        nowIso,
        { force: true }
      ))
    });
  }

  try {
    const sectionsOperationsCatalogCacheService = require('../../../MVC/services/cache/sectionsOperationsCatalogCacheService');
    sectionsOperationsCatalogCacheService.clearSectionsOperationsCatalogCache();
  } catch (_) {
    /* optional when seed runs outside the app process */
  }

  return {
    status: 'success',
    parentSectionId: PARENT_SECTION_ID,
    parentSectionName: PARENT_SECTION_NAME,
    sections: sectionResults,
    symbols: symbolResults,
    rootSchoolLink: rootLink,
    access: { staff: accessResults }
  };
}

module.exports = {
  PARENT_SECTION_ID,
  PARENT_SECTION_NAME,
  ROOT_SCHOOL_ID,
  ROOT_SCHOOL_NAME,
  SECTION_BLUEPRINTS,
  seedSchoolEngagementSections
};