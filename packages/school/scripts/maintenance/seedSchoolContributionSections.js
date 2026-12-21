'use strict';

const ROOT_SCHOOL_ID = '122740';
const ROOT_SCHOOL_NAME = 'SCHOOL';

const PARENT_SECTION_ID = '446122';
const PARENT_SECTION_NAME = 'SCHOOL_CONTRIBUTION';

const CHILD_WORD_ID = '445588';
const CHILD_WISDOM_ID = '445589';
const CHILD_PAY_IT_FORWARD_ID = '446123';
const LEGACY_ROOT_CHILD_IDS = Object.freeze([CHILD_WORD_ID, CHILD_WISDOM_ID]);

const ACTOR = 'SYS_ROOT_001';

const PARENT_BLUEPRINT = Object.freeze({
  id: PARENT_SECTION_ID,
  name: PARENT_SECTION_NAME,
  label: 'School Contribution',
  description: 'Navigator for daily vocabulary and wisdom contributions from staff and teachers.',
  navigatorSection: true,
  homeURL: '/dashboard/section-nav/SCHOOL_CONTRIBUTION',
  trackState: false,
  dashboardDisplay: true,
  active: true,
  operations: [],
  childSectionIds: [CHILD_WORD_ID, CHILD_WISDOM_ID, CHILD_PAY_IT_FORWARD_ID],
  symbolId: 'SYM_SCHOOL_CONTRIBUTION_001',
  symbolIcon: 'bi bi-easel',
  grantStaff: true,
  staffOperationNames: ['READ']
});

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
    operations: Array.isArray(existing?.operations) ? existing.operations : [],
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

const STAFF_ACCESS_OPERATIONS_FALLBACK = Object.freeze([
  { operationId: 'OP1001', scopeId: 'SCP_OWNER' }
]);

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

async function upsertParentSection(sections, nowIso) {
  const blueprint = PARENT_BLUEPRINT;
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

async function relinkSchoolRootSubsections(sections, nowIso) {
  const root =
    await sections.findOne({ id: ROOT_SCHOOL_ID })
    || await sections.findOne({ name: { $regex: sectionNamePattern(ROOT_SCHOOL_NAME) } });
  if (!root) {
    return { updated: false, message: `${ROOT_SCHOOL_NAME} was not found.` };
  }
  const refs = Array.isArray(root.subsections) ? root.subsections : [];
  const filtered = refs.filter((row) => {
    const id = String(row?.id || row || '').trim();
    return id && !LEGACY_ROOT_CHILD_IDS.includes(id);
  });
  const hasParent = filtered.some((row) => String(row?.id || row || '').trim() === PARENT_SECTION_ID);
  const next = hasParent ? filtered : [...filtered, { id: PARENT_SECTION_ID }];
  await sections.updateOne(
    { _id: root._id },
    {
      $set: {
        subsections: next,
        'audit.lastUpdateUser': ACTOR,
        'audit.lastUpdateDateTime': nowIso
      }
    }
  );
  return { updated: true, message: `School root subsections now reference ${PARENT_SECTION_NAME} (${PARENT_SECTION_ID}).` };
}

async function upsertSymbol(symbols, nowIso) {
  const blueprint = PARENT_BLUEPRINT;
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

async function seedSchoolContributionSections(db, options = {}) {
  if (!db || typeof db.collection !== 'function') {
    throw new Error('A MongoDB database handle is required.');
  }
  const nowIso = options.now instanceof Date ? options.now.toISOString() : new Date().toISOString();
  const sections = db.collection('sections');
  const symbols = db.collection('symbols');
  const accesses = db.collection('accesses');
  const operations = db.collection('operations');

  const parentResult = await upsertParentSection(sections, nowIso);
  const symbolResult = await upsertSymbol(symbols, nowIso);
  const rootResult = await relinkSchoolRootSubsections(sections, nowIso);

  const childLinks = [];
  for (const childId of LEGACY_ROOT_CHILD_IDS) {
    childLinks.push(await linkChildUnderParent(sections, PARENT_SECTION_ID, PARENT_SECTION_NAME, childId, nowIso));
  }

  const staffOps = await resolveStaffAccessOperations(operations, PARENT_BLUEPRINT.staffOperationNames);
  const staffAccessResult = await upsertProfileAccess(
    accesses,
    'SCHOOL_STAFF',
    buildGrant(PARENT_SECTION_ID, staffOps),
    nowIso,
    { force: true }
  );

  return {
    status: 'success',
    parentSectionId: PARENT_SECTION_ID,
    parentSectionName: PARENT_SECTION_NAME,
    section: parentResult,
    symbol: symbolResult,
    schoolRoot: rootResult,
    childLinks,
    access: { staff: staffAccessResult }
  };
}

module.exports = {
  ROOT_SCHOOL_ID,
  ROOT_SCHOOL_NAME,
  PARENT_SECTION_ID,
  PARENT_SECTION_NAME,
  CHILD_WORD_ID,
  CHILD_WISDOM_ID,
  CHILD_PAY_IT_FORWARD_ID,
  seedSchoolContributionSections
};