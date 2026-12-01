const test = require('node:test');
const assert = require('node:assert/strict');

const reportInstanceUpdateScopeService = require('../MVC/services/school/reportInstanceUpdateScopeService');
const reportIntegrityService = require('../MVC/services/school/reportIntegrityService');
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

test('OWNER update scope denies non-assigned teacher for another teachers instance', () => {
  const allowed = reportInstanceUpdateScopeService.isReportInstanceVisibleForUpdate(
    elaheInstance,
    toniUser,
    'SCP_OWNER'
  );
  assert.equal(allowed, false);
});

test('OWNER update scope allows assigned teacher', () => {
  const allowed = reportInstanceUpdateScopeService.isReportInstanceVisibleForUpdate(
    elaheInstance,
    { ...toniUser, personId: '760360' },
    'SCP_OWNER'
  );
  assert.equal(allowed, true);
});

test('edit-v2 middleware enforces instance scope after UPDATE grant', () => {
  assert.match(routeSource, /isReportInstanceVisibleForUpdate/);
  assert.match(routeSource, /accessContext:\s*\{\s*scopeId:\s*updateScopeId\s*\}/);
});

test('getAccessibleInstanceOrThrow accepts accessContext for scoped loads', () => {
  assert.match(
    String(reportIntegrityService.getAccessibleInstanceOrThrow),
    /accessContext/
  );
});