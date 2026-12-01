const test = require('node:test');
const assert = require('node:assert/strict');

const reportInstanceUpdateScopeService = require('../MVC/services/school/reportInstanceUpdateScopeService');
const reportIntegrityService = require('../MVC/services/school/reportIntegrityService');
const schoolRepositories = require('../MVC/repositories/school/index');
const { SCOPE_MODES } = require('../MVC/services/school/schoolDataScopeBuilder');
const { isRecordVisibleUnderScope } = schoolRepositories.__scopeTestHelpers;
const routeSource = require('node:fs').readFileSync(
  require('node:path').join(__dirname, '../MVC/routes/reportRoutes.js'),
  'utf8'
);

const toniUser = {
  id: '802034',
  personId: '765082',
  activeOrgId: '900000'
};

const elaheInstance = {
  id: 'RPTINS-2026-YGUM2',
  orgId: '900000',
  teacherId: '760360',
  studentId: '517611'
};

test('OWNER update scope denies non-assigned teacher for another teachers instance', async () => {
  const allowed = await reportInstanceUpdateScopeService.isReportInstanceVisibleForUpdate(
    elaheInstance,
    toniUser,
    'SCP_OWNER'
  );
  assert.equal(allowed, false);
});

test('OWNER update scope allows assigned teacher', async () => {
  const allowed = await reportInstanceUpdateScopeService.isReportInstanceVisibleForUpdate(
    elaheInstance,
    { ...toniUser, personId: '760360' },
    'SCP_OWNER'
  );
  assert.equal(allowed, true);
});

test('report instance teacherId scope matches linked teacher record id', () => {
  const scope = {
    scopeMode: SCOPE_MODES.OWNER,
    personId: '765082',
    delivererAliasIds: ['207257']
  };
  const instance = { teacherId: '207257', studentId: '789246', orgId: '900000' };
  assert.equal(
    isRecordVisibleUnderScope(
      instance,
      scope,
      reportInstanceUpdateScopeService.REPORT_INSTANCE_SCOPE_OPTIONS
    ),
    true
  );
});

test('isAssignedReportInstanceParticipant accepts teacher record id aliases', () => {
  const allowed = reportInstanceUpdateScopeService.isAssignedReportInstanceParticipant(
    { teacherId: '207257', studentId: '789246' },
    { personId: '765082' },
    { delivererAliasIds: ['207257'] }
  );
  assert.equal(allowed, true);
});

test('edit-v2 middleware enforces instance scope after UPDATE grant', () => {
  assert.match(routeSource, /isReportInstanceVisibleForUpdate/);
  assert.match(routeSource, /getAccessibleInstanceOrThrow\(\s*\r?\n?\s*req\.params\.id,\s*\r?\n?\s*req\.user\s*\)/);
});

test('getAccessibleInstanceOrThrow accepts accessContext for scoped loads', () => {
  assert.match(
    String(reportIntegrityService.getAccessibleInstanceOrThrow),
    /accessContext/
  );
});