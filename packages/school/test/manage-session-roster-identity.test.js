const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const classControllerSource = fs.readFileSync(
  path.join(__dirname, '../MVC/controllers/school/classController.js'),
  'utf8'
);
const sessionManagerSource = fs.readFileSync(
  path.join(__dirname, '../MVC/views/school/class/sessionManager.ejs'),
  'utf8'
);

test('loadSessionRosterIdentityData scopes students by enrollment and roster', () => {
  assert.match(classControllerSource, /async function loadSessionRosterIdentityData\(reqUser,\s*\{/);
  assert.match(classControllerSource, /fetchData\('students',\s*\{[\s\S]*id__in/);
  assert.match(classControllerSource, /personId__in/);
  assert.match(classControllerSource, /async function loadPersonRecordsForSessionManage/);
  assert.match(classControllerSource, /if \(!ids\.length\) \{[\s\S]*personFetchPath: 'none'/);
  assert.doesNotMatch(classControllerSource, /persons = allRows/);
});

test('empty person id lookup does not load entire org directory', () => {
  assert.match(
    classControllerSource,
    /loadPersonRecordsForSessionManage\(personIdsForLookup,\s*reqUser\)/
  );
  assert.match(classControllerSource, /personFetchPath: 'targeted'/);
  assert.match(classControllerSource, /'filtered_fallback'/);
});

test('sessionManager defers gradebook render and lazy loads panels', () => {
  assert.match(sessionManagerSource, /deferSessionStudentCasesLoad/);
  assert.match(sessionManagerSource, /deferSessionBookCoveringSummary/);
  assert.match(sessionManagerSource, /deferSessionConductPrefill/);
  assert.match(sessionManagerSource, /ensureTeachingOutlineContext/);
  assert.match(sessionManagerSource, /gbCollapseAllActivities\(\);\s*\r?\n\r?\n\s*if \(!contentReadOnly\)/);
  assert.match(sessionManagerSource, /id === 'gradebook'[\s\S]*gbRenderList\(\)/);
  assert.doesNotMatch(
    sessionManagerSource,
    /renderSessionReportInstances\(\);[\s\S]{0,120}if \(hasSessionReportsAssigned\)[\s\S]*fetchSessionGradebookSkillCoverage/
  );
  assert.match(sessionManagerSource, /sessionBookCoveringNavHintInitial/);
  assert.match(sessionManagerSource, /data-session-nav-loading/);
});