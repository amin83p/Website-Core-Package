const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const RUNTIME_PATH = path.join(ROOT, 'packages/school/MVC/services/school/schoolAiRuntimeService.js');

const ASSIGNMENT_DS_PATH = path.join(
  ROOT,
  'packages/school/MVC/services/school/schoolAiServiceAssignmentDataService.js'
);
const DEFINITION_DS_PATH = path.join(
  ROOT,
  'packages/school/MVC/services/school/schoolAiServiceDefinitionDataService.js'
);
const EXECUTION_PATH = path.join(ROOT, 'packages/school/MVC/services/school/schoolAiServiceExecutionService.js');
const TOKEN_USAGE_DS_PATH = path.join(
  ROOT,
  'packages/school/MVC/services/school/schoolAiTokenUsageDataService.js'
);

test('runtime does not fall back to org default provider when assignment is missing', () => {
  const source = fs.readFileSync(RUNTIME_PATH, 'utf8');
  assert.doesNotMatch(source, /org_default/);
  assert.doesNotMatch(source, /default_fallback/);
  assert.match(source, /resolveAssignedProviderModel/);
  assert.match(source, /is not assigned to a provider and model yet/);
});

test('service assignment lookup for runtime uses org-wide scope (teachers lack admin data scope)', () => {
  const source = fs.readFileSync(ASSIGNMENT_DS_PATH, 'utf8');
  assert.match(source, /getAssignmentForService/);
  assert.match(source, /SCOPE_MODES\.ORG_WIDE/);
  assert.match(source, /schoolRepositories\.schoolAiServiceAssignments\.list/);
  assert.match(source, /without School AI admin data scope/i);
});

test('active service definition lookup for run uses org-wide scope (teachers lack admin data scope)', () => {
  const source = fs.readFileSync(DEFINITION_DS_PATH, 'utf8');
  assert.match(source, /getActiveDefinition/);
  assert.match(source, /getDefinitionForRun/);
  assert.match(source, /schoolRepositories\.schoolAiServiceDefinitions\.list/);
  assert.match(source, /can run AI without School AI admin data scope/i);
});

test('report assist token usage history and enrich use org-wide reads', () => {
  const source = fs.readFileSync(TOKEN_USAGE_DS_PATH, 'utf8');
  assert.match(source, /listReportAiAssistHistory/);
  assert.match(source, /schoolRepositories\.schoolAiTokenUsage\.list/);
  assert.match(source, /getUsageRowForOrgById/);
  assert.match(source, /SCOPE_MODES\.ORG_WIDE/);
});

test('JSON service runs use a longer provider timeout than markdown', () => {
  const { resolveInvokeTimeoutMs } = require(EXECUTION_PATH);
  const jsonTimeout = resolveInvokeTimeoutMs({ output: { mode: 'json' } });
  const mdTimeout = resolveInvokeTimeoutMs({ output: { mode: 'markdown' } });
  assert.ok(jsonTimeout > mdTimeout);
  assert.strictEqual(mdTimeout, 60000);
  assert.strictEqual(jsonTimeout, 180000);
});