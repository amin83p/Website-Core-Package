'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT_DIR = path.resolve(__dirname, '..');

function read(relativePath) {
  return fs.readFileSync(path.join(ROOT_DIR, relativePath), 'utf8');
}

test('person schedule build uses scoped identity fetches and class hydration helpers', () => {
  const controller = read('MVC/controllers/school/scheduleController.js');
  assert.match(controller, /runWithConcurrency/);
  assert.match(controller, /hydrateClassMapForScheduleCandidates/);
  assert.match(controller, /resolveClassSessionsForScheduleScan/);
  assert.match(controller, /readEmbeddedClassSessions/);
  assert.match(controller, /personId__eq: normalizedPersonIdInput/);
  assert.match(controller, /personId__eq: normalizedPersonId/);
  assert.doesNotMatch(controller, /fetchAllData\('classes', \{\}, reqUser, accessContext\),\s*\n\s*schoolRepositories\.reportAssignments/);
});

test('person schedule API supports request capability cache, status cache, and minimal enrichment', () => {
  const controller = read('MVC/controllers/school/scheduleController.js');
  const access = read('MVC/services/school/scheduleAccessService.js');
  assert.match(controller, /resolveScheduleCapabilitiesForRequest/);
  assert.match(controller, /getScheduleClientStatusMetaForRequest/);
  assert.match(controller, /enrichment.*minimal/);
  assert.match(controller, /createPersonScheduleBuildTimer/);
  assert.match(controller, /scheduleBuildTimingService/);
  assert.match(controller, /isSchedulePersonBuildTimingEnabled/);
  assert.match(controller, /resolveScheduleDataBackendLabel/);
  assert.match(controller, /dataBackend: resolveScheduleDataBackendLabel/);
  assert.match(access, /precomputedCapabilities/);
});

test('schedule read path gates session management flags and caches org book covering', () => {
  const controller = read('MVC/controllers/school/scheduleController.js');
  const sessionMgmt = read('MVC/services/school/sessionManagementService.js');
  assert.match(controller, /includeSessionManagement/);
  assert.match(controller, /DEFAULT_SCHEDULE_SESSION_MANAGEMENT/);
  assert.match(controller, /buildScheduleAccessContext/);
  assert.match(controller, /scheduleBuildContext/);
  assert.match(sessionMgmt, /resolveOrgBookCoveringRows/);
  assert.match(sessionMgmt, /bookCoveringRowsCache/);
});

test('session case summaries query by class instead of list-all scope', () => {
  const cases = read('MVC/services/school/sessionStudentCaseService.js');
  assert.match(cases, /classId__eq: classId/);
  assert.doesNotMatch(cases, /sessionStudentCases\.list\(normalizeScope\(reqUser, \{\}\)\)/);
});

test('my schedule builds selected period range not full year', () => {
  const controller = read('MVC/controllers/school/scheduleController.js');
  assert.match(controller, /startDate: selectedRange\.start/);
  assert.match(controller, /endDate: selectedRange\.end/);
  assert.doesNotMatch(controller, /const scanRange = ranges\.year/);
});

test('master schedule viewer requests minimal enrichment on load', () => {
  const viewer = read('public/scripts/masterScheduleViewer.js');
  assert.match(viewer, /params\.set\('enrichment', 'minimal'\)/);
  assert.doesNotMatch(viewer, /person-schedule\?[\s\S]*includeSessionManagement/);
  assert.match(viewer, /SCHEDULE_PERSON_SESSION_MANAGEMENT_API/);
  assert.match(viewer, /fetchSessionManagementFlagsForPerson/);
});

test('person schedule build scopes session management to in-range sessions', () => {
  const controller = read('MVC/controllers/school/scheduleController.js');
  assert.match(controller, /inRangeSessions/);
  assert.match(controller, /sessionIds: inRangeSessionIds/);
  assert.match(controller, /sessionManagementOnly/);
  assert.match(controller, /getPersonScheduleSessionManagement/);
  assert.match(controller, /sessionManagementFastPath/);
});

test('session management org book covering uses org-scoped fetch when orgId is known', () => {
  const sessionMgmt = read('MVC/services/school/sessionManagementService.js');
  assert.match(sessionMgmt, /async function resolveOrgBookCoveringRows/);
  assert.match(sessionMgmt, /if \(resolvedOrgId\)[\s\S]*orgId__eq: resolvedOrgId/);
});

test('merge link expansion reuses embedded class sessions when classMap is populated', () => {
  const controller = read('MVC/controllers/school/scheduleController.js');
  assert.match(controller, /expandScheduleCandidateClassIdsForMergeLinks\([\s\S]*classMap/);
  assert.match(controller, /resolveClassSessionsForScheduleScan\(classId, classDef/);
});

test('runWithConcurrency preserves result order', async () => {
  const { runWithConcurrency } = require('../MVC/controllers/school/scheduleController');
  const input = [1, 2, 3, 4, 5];
  const results = await runWithConcurrency(input, 2, async (value) => value * 2);
  assert.deepEqual(results, [2, 4, 6, 8, 10]);
});

test('schedule build timing reads SCHEDULE_PERSON_BUILD_TIMING from integration variables', () => {
  const settingService = require('../../../MVC/services/settingService');
  const integrationVariableService = require('../../../MVC/services/integrationVariableService');
  const { isSchedulePersonBuildTimingEnabled } = require('../MVC/services/school/scheduleBuildTimingService');
  const originalGet = settingService.get;
  settingService.get = () => ({
    app: {
      integrationVariables: [{
        key: 'SCHEDULE_PERSON_BUILD_TIMING',
        isSecret: false,
        value: '1'
      }]
    }
  });
  delete process.env.SCHEDULE_PERSON_BUILD_TIMING;
  try {
    assert.equal(integrationVariableService.validateIntegrationVariable('SCHEDULE_PERSON_BUILD_TIMING').linked, true);
    assert.equal(isSchedulePersonBuildTimingEnabled(), true);
  } finally {
    settingService.get = originalGet;
  }
});