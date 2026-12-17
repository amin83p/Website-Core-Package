const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const sessionConductReportLockService = require('../MVC/services/school/sessionConductReportLockService');
const sessionConductService = require('../MVC/services/school/sessionConductService');

test('instanceLinksConductForLock requires session scope and conductRequiredBeforeFill', () => {
  const assignment = {
    targetType: 'session',
    sessionId: 'SES-1',
    conductRequiredBeforeFill: true
  };
  const instance = { sessionId: 'SES-1', assignmentRowId: '' };
  assert.equal(sessionConductReportLockService.instanceLinksConductForLock(assignment, instance), true);

  const noConduct = { ...assignment, conductRequiredBeforeFill: false };
  assert.equal(sessionConductReportLockService.instanceLinksConductForLock(noConduct, instance), false);

  const notSession = { conductRequiredBeforeFill: true, targetType: 'class' };
  assert.equal(sessionConductReportLockService.instanceLinksConductForLock(notSession, {}), false);
});

test('isRosterConductLockedByReport uses conductLockedByReportAt', () => {
  assert.equal(sessionConductReportLockService.isRosterConductLockedByReport({}), false);
  assert.equal(
    sessionConductReportLockService.isRosterConductLockedByReport({ conductLockedByReportAt: '2026-01-01T00:00:00.000Z' }),
    true
  );
});

test('applyLockFieldsToRosterRow sets audit fields', () => {
  const row = sessionConductReportLockService.applyLockFieldsToRosterRow(
    { personId: 'P1', classEffortPercent: 80 },
    { instanceId: 'INST-1', lockedAt: '2026-02-01T12:00:00.000Z' }
  );
  assert.equal(row.conductLockedByReportInstanceId, 'INST-1');
  assert.equal(row.conductLockedByReportAt, '2026-02-01T12:00:00.000Z');
  assert.equal(row.classEffortPercent, 80);
});

test('applyConductRosterToSession skips locked persons when canEditPersonConduct returns false', () => {
  const session = {
    roster: [{
      personId: 'P_LOCKED',
      classEffortPercent: 90,
      conductLockedByReportAt: '2026-01-01T00:00:00.000Z'
    }]
  };
  sessionConductService.applyConductRosterToSession(session, [{
    personId: 'P_LOCKED',
    classEffortPercent: 10
  }], {
    canEditPersonConduct: () => false
  });
  assert.equal(session.roster[0].classEffortPercent, 90);
});

test('applyConductRosterToSession updates when canEditPersonConduct returns true', () => {
  const session = {
    roster: [{
      personId: 'P_LOCKED',
      classEffortPercent: 90,
      conductLockedByReportAt: '2026-01-01T00:00:00.000Z'
    }]
  };
  sessionConductService.applyConductRosterToSession(session, [{
    personId: 'P_LOCKED',
    classEffortPercent: 10
  }], {
    canEditPersonConduct: () => true
  });
  assert.equal(session.roster[0].classEffortPercent, 10);
});

test('isReportInstanceStatusConductLocking treats submitted and locked as locking', () => {
  assert.equal(sessionConductReportLockService.isReportInstanceStatusConductLocking('submitted'), true);
  assert.equal(sessionConductReportLockService.isReportInstanceStatusConductLocking('locked'), true);
  assert.equal(sessionConductReportLockService.isReportInstanceStatusConductLocking('draft'), false);
});

test('parseSessionIdFromAssignmentRowId extracts session id from row key', () => {
  assert.equal(
    sessionConductService.parseSessionIdFromAssignmentRowId('session:SES-776633-0083:2026-12-01'),
    'SES-776633-0083'
  );
});

test('assertCanEditRosterConduct throws when locked and values change', async () => {
  await assert.rejects(
    () => sessionConductReportLockService.assertCanEditRosterConduct({
      existingRow: { personId: 'P1', conductLockedByReportAt: '2026-01-01', classEffortPercent: 80 },
      incomingRow: { classEffortPercent: 50 },
      submittedLockSet: new Set(['P1']),
      reqUser: null,
      ipAddress: ''
    }),
    (err) => err.code === 'CONDUCT_LOCKED_BY_REPORT'
  );
});

test('assertCanEditRosterConduct allows edit when roster lock is stale and lock set empty', async () => {
  await sessionConductReportLockService.assertCanEditRosterConduct({
    existingRow: { personId: 'P1', conductLockedByReportAt: '2026-01-01', classEffortPercent: 80 },
    incomingRow: { classEffortPercent: 50 },
    submittedLockSet: new Set(),
    reqUser: null,
    ipAddress: ''
  });
});

test('assertCanEditRosterConduct allows no-op when locked', async () => {
  await sessionConductReportLockService.assertCanEditRosterConduct({
    existingRow: { conductLockedByReportAt: '2026-01-01', classEffortPercent: 80 },
    incomingRow: { classEffortPercent: 80 },
    submittedLockSet: new Set(['P1']),
    reqUser: null,
    ipAddress: ''
  });
});

test('saveSession uses originalSession for conduct lock lookup (not undefined session)', () => {
  const controllerPath = path.join(__dirname, '../MVC/controllers/school/classController.js');
  const src = fs.readFileSync(controllerPath, 'utf8');
  const start = src.indexOf('async function saveSession(req, res)');
  const end = src.indexOf('async function normalizeSessionGradebooksForSave');
  assert.ok(start >= 0 && end > start);
  const block = src.slice(start, end);
  assert.match(
    block,
    /buildEffectiveConductLockPersonIdSet\(\{[\s\S]*?session:\s*originalSession/
  );
  assert.doesNotMatch(
    block,
    /buildEffectiveConductLockPersonIdSet\(\{\s*\n\s*classId,\s*\n\s*sessionId,\s*\n\s*session,\s*\n\s*reqUser/
  );
});

test('canOverrideReportLinkedConductLock checks SCHOOL_CLASSES and conduct matrix sections', () => {
  const servicePath = path.join(__dirname, '../MVC/services/school/sessionConductReportLockService.js');
  const src = fs.readFileSync(servicePath, 'utf8');
  const block = src.slice(src.indexOf('async function canOverrideConductLockForSection'));
  assert.match(block, /SECTIONS\.SCHOOL_CLASS_CONDUCT_MATRIX/);
  assert.match(src, /SECTIONS\.SCHOOL_CLASSES/);
  assert.match(block, /adminFamily === 'A'/);
});

test('normalizeConductIncomingRoster maps student record tokens to session personId', () => {
  const roster = [{
    personId: 'PERSON-1',
    studentRecordId: 'REG-99',
    classEffortPercent: 80
  }];
  const incoming = [{
    personId: 'REG-99',
    classEffortPercent: 95,
    classParticipationPercent: 90,
    respectsTeachersPercent: 88,
    respectsStudentsPercent: 92
  }];
  const normalized = sessionConductService.normalizeConductIncomingRoster(roster, incoming);
  assert.equal(normalized.length, 1);
  assert.equal(normalized[0].personId, 'PERSON-1');
  assert.equal(normalized[0].classEffortPercent, 95);
});

test('conductPayloadDiffers detects percent changes only when incoming includes key', () => {
  assert.equal(
    sessionConductReportLockService.conductPayloadDiffers(
      { classEffortPercent: 80 },
      {}
    ),
    false
  );
  assert.equal(
    sessionConductReportLockService.conductPayloadDiffers(
      { classEffortPercent: 80 },
      { classEffortPercent: 50 }
    ),
    true
  );
});
