const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const reportViewService = require('../MVC/services/school/reportViewService');

const reportViewServiceSource = fs.readFileSync(
  path.join(__dirname, '../MVC/services/school/reportViewService.js'),
  'utf8'
);

const sessionReportInstanceSource = fs.readFileSync(
  path.join(__dirname, '../MVC/services/school/sessionReportInstanceService.js'),
  'utf8'
);
const classControllerSource = fs.readFileSync(
  path.join(__dirname, '../MVC/controllers/school/classController.js'),
  'utf8'
);
const outlineServiceSource = fs.readFileSync(
  path.join(__dirname, '../MVC/services/school/teachingOutlineSuggestionService.js'),
  'utf8'
);
const sessionStudentCaseServiceSource = fs.readFileSync(
  path.join(__dirname, '../MVC/services/school/sessionStudentCaseService.js'),
  'utf8'
);
const sessionConductLockSource = fs.readFileSync(
  path.join(__dirname, '../MVC/services/school/sessionConductReportLockService.js'),
  'utf8'
);
const manageSessionPerfSource = fs.readFileSync(
  path.join(__dirname, '../MVC/services/school/manageSessionPerfService.js'),
  'utf8'
);

test('buildSessionReportManageBundle loads report list source once', () => {
  assert.match(sessionReportInstanceSource, /async function buildSessionReportManageBundle/);
  assert.match(sessionReportInstanceSource, /loadReportListSourceData/);
  assert.match(sessionReportInstanceSource, /prefetchedLoaded:\s*loadedSource/);
  assert.match(sessionReportInstanceSource, /prefetchedListRows:\s*listRows/);
});

test('buildSessionReportInstanceRows passes session and class filters to buildInstanceListRows', () => {
  assert.match(sessionReportInstanceSource, /sessionFilter:\s*cleanSessionId/);
  assert.match(sessionReportInstanceSource, /sessionDateFilter:\s*sessionDate/);
  assert.match(sessionReportInstanceSource, /classIds:\s*\[cleanClassId\]/);
  assert.match(sessionReportInstanceSource, /prefetchedStudents/);
  assert.match(sessionReportInstanceSource, /prefetchedClass/);
});

test('buildSessionReportViewerContext accepts prefetched students', () => {
  assert.match(sessionReportInstanceSource, /prefetchedStudents\s*=\s*null/);
  assert.match(
    sessionReportInstanceSource,
    /Array\.isArray\(prefetchedStudents\)\s*\?\s*prefetchedStudents\s*:\s*await schoolDataService\.fetchAllData\('students'/
  );
});

test('buildSessionRosterReconciliation accepts prefetched list rows', () => {
  assert.match(sessionReportInstanceSource, /prefetchedListRows/);
  assert.match(sessionReportInstanceSource, /prefetchedReportAssignments/);
});

test('reportViewService uses scoped load when session or class filters are present', () => {
  assert.match(reportViewServiceSource, /function shouldUseScopedReportListLoad/);
  assert.match(reportViewServiceSource, /instanceFilters\.sessionId/);
  assert.match(reportViewServiceSource, /instanceFilters\.classIds/);
  assert.match(reportViewServiceSource, /prefetchedLoaded/);
  assert.match(reportViewServiceSource, /getDataById\('reportTemplates'/);
  assert.match(reportViewServiceSource, /fetchData\('teachers',\s*\{[\s\S]*id__in/);
  assert.equal(typeof reportViewService.loadReportListSourceData, 'function');
});

test('manageSession uses report bundle and scoped prefetch', () => {
  assert.match(classControllerSource, /function logManageSessionStep/);
  assert.match(classControllerSource, /loadCurriculumSubjectsForClass/);
  assert.match(classControllerSource, /buildSessionReportManageBundle/);
  assert.match(classControllerSource, /loadSessionRosterIdentityData\(req\.user,\s*\{/);
  assert.match(classControllerSource, /enrollmentPeriodRows/);
  assert.match(classControllerSource, /prefetchedSessions:\s*sessions/);
  assert.match(classControllerSource, /prefetchedPeriodRows:\s*enrollmentPeriodRows/);
  assert.match(classControllerSource, /prefetchedStudents:\s*rosterIdentityData\.students/);
  assert.match(classControllerSource, /prefetchedInstances:\s*reportBundle/);
  assert.match(classControllerSource, /prefetchedStatusMap:\s*completedSessionStatusMap/);
  assert.match(classControllerSource, /personFetchPath:/);
  assert.match(classControllerSource, /getSessionTeachingOutlineContext/);
  assert.match(classControllerSource, /deferSessionStudentCasesLoad:\s*true/);
  assert.match(classControllerSource, /deferSessionBookCoveringSummary/);
  assert.match(classControllerSource, /deferSessionConductPrefill/);
  assert.match(classControllerSource, /summarizeCasesForSession/);
  assert.match(classControllerSource, /getSessionBookCoveringNavHint/);
  assert.match(classControllerSource, /sessionReportNavSummary/);
  assert.match(classControllerSource, /sessionGradebookActivityCount/);
  assert.match(classControllerSource, /deferSessionReportsPanelLoad/);
  assert.match(classControllerSource, /sessionReportPanelBootstrap/);
  assert.match(classControllerSource, /parseIncludeSkillCoverageFromRequest/);
  assert.match(classControllerSource, /includeSkillCoverage/);
});

test('sessionManager lazy tabs expose nav badges and loading helpers', () => {
  const sessionManagerSource = fs.readFileSync(
    path.join(__dirname, '../MVC/views/school/class/sessionManager.ejs'),
    'utf8'
  );
  assert.match(sessionManagerSource, /function setSessionNavLoading/);
  assert.match(sessionManagerSource, /function runLazyPanelLoad/);
  assert.match(sessionManagerSource, /SESSION_LAZY_PANEL_LOAD_MESSAGES/);
  assert.match(sessionManagerSource, /function hydrateSessionReportsFromBootstrap/);
  assert.match(
    sessionManagerSource,
    /function hydrateSessionReportsFromBootstrap[\s\S]{0,600}sessionReportInstancesState\.length\s*>\s*0/
  );
  assert.match(
    sessionManagerSource,
    /onSuccess:[\s\S]{0,800}sessionReportsPanelHydrated\s*=\s*true[\s\S]{0,400}renderSessionReportInstances/
  );
  assert.match(sessionManagerSource, /showGlobalLoading:\s*false/);
  assert.doesNotMatch(
    sessionManagerSource,
    /async function refreshSessionReportInstances[\s\S]{0,800}gbRenderList\(\)/
  );
  assert.match(sessionManagerSource, /id="sessionGradebookNavBadge"/);
  assert.match(sessionManagerSource, /deferSessionReportsPanelLoad/);
  assert.match(
    sessionManagerSource,
    /if \(!deferSessionReportsPanelLoad\)[\s\S]*renderSessionReportInstances/
  );
});

test('getSessionReportGradebookSkillCoverage uses report manage bundle', () => {
  assert.match(
    classControllerSource,
    /async function getSessionReportGradebookSkillCoverage[\s\S]*buildSessionReportManageBundle/
  );
  assert.match(
    classControllerSource,
    /async function getSessionReportGradebookSkillCoverage[\s\S]*loadSessionRosterIdentityData/
  );
});

test('manageSession logs conduct_book and render_prep steps', () => {
  assert.match(classControllerSource, /logManageSessionStep\(req, 'conduct_book'/);
  assert.match(classControllerSource, /logManageSessionStep\(req, 'render_prep'/);
  assert.match(sessionReportInstanceSource, /onPerfStep/);
});

test('manageSession parallelizes independent context loading', () => {
  assert.match(classControllerSource, /parallel_context/);
  assert.match(classControllerSource, /reports_outline/);
  assert.match(
    classControllerSource,
    /Promise\.all\(\[[\s\S]*buildSessionReportViewerContext[\s\S]*loadSessionSkillPolicy/
  );
});

test('loadSessionOutlineContext accepts prefetched sessions', () => {
  assert.match(outlineServiceSource, /prefetchedSessions\s*=\s*null/);
  assert.match(
    outlineServiceSource,
    /Array\.isArray\(prefetchedSessions\)\s*\?\s*Promise\.resolve\(prefetchedSessions\)/
  );
});

test('listCasesForSession queries with class and session equality filters', () => {
  assert.match(sessionStudentCaseServiceSource, /classId__eq:\s*classId/);
  assert.match(sessionStudentCaseServiceSource, /sessionId__eq:\s*sessionId/);
});

test('conduct lock reuses prefetched report instances when provided', () => {
  assert.match(sessionConductLockSource, /prefetchedInstances/);
  assert.match(sessionConductLockSource, /prefetchedAssignments/);
});

test('manage session perf reads MANAGE_SESSION_PERF integration variable', () => {
  assert.match(manageSessionPerfSource, /getIntegrationVariable\('MANAGE_SESSION_PERF'\)/);
  assert.match(classControllerSource, /manageSessionPerfService\.isManageSessionPerfEnabled/);
});