'use strict';

const assert = require('assert');
const path = require('path');
const fs = require('fs');

const ROOT = path.resolve(__dirname, '../../..');

const {
  mapUsageAccessFromGate,
  isCatalogEntryVisible,
  canRunCatalogEntry,
  enrichReportAiAssistCatalogWithUsageAccess
} = require(path.join(ROOT, 'packages/school/MVC/services/school/reportAiAssistUsageAccessService'));

const schoolAiUsageLimitService = require(path.join(ROOT, 'packages/school/MVC/services/school/schoolAiUsageLimitService'));

function testMapUsageAccessFromGate() {
  const mapped = mapUsageAccessFromGate({
    hasAssignedLimit: true,
    allowed: false,
    superAdminBypass: false,
    message: 'Quota exceeded',
    serviceAssignmentConfigured: true,
    serviceAssignmentMessage: ''
  });
  assert.strictEqual(mapped.hasAssignedLimit, true);
  assert.strictEqual(mapped.allowed, false);
  assert.strictEqual(mapped.message, 'Quota exceeded');
}

function testIsCatalogEntryVisible() {
  assert.strictEqual(isCatalogEntryVisible({ hasAssignedLimit: true, allowed: false }), true);
  assert.strictEqual(isCatalogEntryVisible({ hasAssignedLimit: false, allowed: true }), true);
  assert.strictEqual(isCatalogEntryVisible({ superAdminBypass: true }), true);
  assert.strictEqual(isCatalogEntryVisible({ hasAssignedLimit: false, allowed: false }), false);
}

function testCanRunCatalogEntry() {
  assert.strictEqual(canRunCatalogEntry({ allowed: true, serviceAssignmentConfigured: true }), true);
  assert.strictEqual(canRunCatalogEntry({ allowed: false, serviceAssignmentConfigured: true }), false);
  assert.strictEqual(canRunCatalogEntry({ allowed: true, serviceAssignmentConfigured: false }), false);
}

async function testEnrichFiltersAndFlags() {
  const original = schoolAiUsageLimitService.evaluateServiceAccess;
  schoolAiUsageLimitService.evaluateServiceAccess = async ({ serviceKey }) => {
    if (serviceKey === 'school.visible_blocked') {
      return {
        hasAssignedLimit: true,
        allowed: false,
        message: 'No quota',
        serviceAssignmentConfigured: true
      };
    }
    if (serviceKey === 'school.visible_runnable') {
      return {
        hasAssignedLimit: true,
        allowed: true,
        serviceAssignmentConfigured: true
      };
    }
    if (serviceKey === 'school.hidden_no_limit') {
      return {
        hasAssignedLimit: false,
        allowed: false,
        serviceAssignmentConfigured: true
      };
    }
    return { hasAssignedLimit: false, allowed: false };
  };
  try {
    const catalog = [
      { bindingRowId: '1', serviceKey: 'school.visible_blocked' },
      { bindingRowId: '2', serviceKey: 'school.visible_runnable' },
      { bindingRowId: '3', serviceKey: 'school.hidden_no_limit' }
    ];
    const reqUser = { id: 'U1', activeOrgId: '900000' };
    const out = await enrichReportAiAssistCatalogWithUsageAccess(catalog, { reqUser, accessContext: {} });
    assert.strictEqual(out.catalog.length, 2);
    assert.strictEqual(out.showPanel, true);
    assert.strictEqual(out.canRunAny, true);
    const blocked = out.catalog.find((r) => r.serviceKey === 'school.visible_blocked');
    assert.strictEqual(blocked.canRunService, false);
    const runnable = out.catalog.find((r) => r.serviceKey === 'school.visible_runnable');
    assert.strictEqual(runnable.canRunService, true);
  } finally {
    schoolAiUsageLimitService.evaluateServiceAccess = original;
  }
}

function testStaticWiring() {
  const controllerSource = fs.readFileSync(
    path.join(ROOT, 'packages/school/MVC/controllers/school/reportController.js'),
    'utf8'
  );
  assert.match(controllerSource, /showPanel/);
  assert.match(controllerSource, /canRunAny/);
  assert.match(controllerSource, /attachReportAiAssistPanelContext/);
  const reportAiAssistServiceSource = fs.readFileSync(
    path.join(ROOT, 'packages/school/MVC/services/school/reportAiAssistService.js'),
    'utf8'
  );
  assert.match(reportAiAssistServiceSource, /reportAiAssistUsageAccessService/);

  const matrixSource = fs.readFileSync(
    path.join(ROOT, 'packages/school/MVC/views/school/report/instanceMatrix.ejs'),
    'utf8'
  );
  assert.match(matrixSource, /showPanel/);

  const editorSource = fs.readFileSync(
    path.join(ROOT, 'packages/school/MVC/views/school/report/instanceEditor.ejs'),
    'utf8'
  );
  assert.match(editorSource, /showPanel/);

  const modalSource = fs.readFileSync(
    path.join(ROOT, 'packages/school/MVC/views/school/report/partials/reportAiAssistModal.ejs'),
    'utf8'
  );
  assert.match(modalSource, /reportAiAssistQuotaNotice/);

  const panelSource = fs.readFileSync(
    path.join(ROOT, 'packages/school/public/scripts/reportAiAssistPanel.js'),
    'utf8'
  );
  assert.match(panelSource, /syncRunAvailability/);
  assert.match(panelSource, /canRunService/);
  assert.match(panelSource, /usageAccess/);
}

async function run() {
  testMapUsageAccessFromGate();
  testIsCatalogEntryVisible();
  testCanRunCatalogEntry();
  await testEnrichFiltersAndFlags();
  testStaticWiring();
  console.log('report-ai-assist-usage-access.test.js: ok');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});