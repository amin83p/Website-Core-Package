const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT_DIR = path.resolve(__dirname, '..');

function read(relativePath) {
  return fs.readFileSync(path.join(ROOT_DIR, relativePath), 'utf8');
}

test('report instance V2 route and controller wiring are present and access-gated', () => {
  const routeSource = read('packages/school/MVC/routes/reportRoutes.js');
  const controllerSource = read('packages/school/MVC/controllers/school/reportController.js');
  const viewServiceSource = read('packages/school/MVC/services/school/reportViewService.js');

  assert.match(routeSource, /router\.get\('\/instances\/edit-v2\/:id'/);
  assert.match(routeSource, /router\.get\('\/instances\/edit-v2\/:id',[\s\S]*requireReportInstanceEditorAccess,[\s\S]*trackActionState\(REPORT_INSTANCE_SECTION,\s*OPERATIONS\.UPDATE\),[\s\S]*ctrl\.showInstanceEditorV2\);/);
  assert.match(routeSource, /router\.post\('\/instances\/edit-v2\/:id\/delete'/);
  assert.match(routeSource, /router\.post\('\/instances\/dismiss-slot'/);
  assert.match(routeSource, /ctrl\.dismissReportInstanceSlot/);
  assert.match(routeSource, /ctrl\.deleteInstanceFromV2Editor/);

  assert.match(controllerSource, /async function buildInstanceEditorRenderContext\(req\)/);
  assert.match(controllerSource, /async function showInstanceEditorV2\(req,\s*res\)/);
  assert.match(controllerSource, /res\.render\('school\/report\/instanceEditorV2',\s*renderContext\);/);
  assert.match(controllerSource, /linkedSessionHref/);
  assert.match(controllerSource, /canRemoveReportInstance/);
  assert.match(controllerSource, /async function deleteInstanceFromV2Editor/);
  assert.match(controllerSource, /showInstanceEditorV2,/);
  assert.match(controllerSource, /deleteInstanceFromV2Editor,/);
  assert.match(viewServiceSource, /removeAssignmentTargetRowIfNoInstances/);
});

test('instance editor V2 view delegates to shared editor template', () => {
  const v2ViewSource = read('packages/school/MVC/views/school/report/instanceEditorV2.ejs');
  assert.match(v2ViewSource, /include\('school\/report\/instanceEditor',\s*\{\s*editorVariant:\s*'v2'\s*\}\)/);
});

test('shared editor template has V2-only streamlined toolbar and essential details card', () => {
  const viewSource = read('packages/school/MVC/views/school/report/instanceEditor.ejs');

  assert.match(viewSource, /<% if \(!isV2\) { %>[\s\S]*Instances/);
  assert.match(viewSource, /<% if \(!isV2\) { %>[\s\S]*Class Lifecycle/);
  assert.match(viewSource, /<% if \(!isV2\) { %>[\s\S]*Export Payload/);

  const detailsStart = viewSource.indexOf('<div class="instance-details-v2" role="list">');
  const detailsEnd = viewSource.indexOf('<% } else { %>', detailsStart);
  assert.notEqual(detailsStart, -1);
  assert.notEqual(detailsEnd, -1);
  const v2DetailsBlock = viewSource.slice(detailsStart, detailsEnd);
  assert.ok(v2DetailsBlock.includes('Status'));
  assert.ok(v2DetailsBlock.includes('Teacher'));
  assert.ok(v2DetailsBlock.includes('Class'));
  assert.ok(v2DetailsBlock.includes('Session date'));
  assert.ok(v2DetailsBlock.includes('Student'));
  assert.ok(v2DetailsBlock.includes('Assignment'));
  assert.equal(v2DetailsBlock.includes('Template'), false);
  assert.equal(v2DetailsBlock.includes('Target'), false);
  assert.match(viewSource, /include\('partials\/reportSelectField'/);
});

test('shared editor template uses tooltip help markers for V2 instead of inline help text', () => {
  const viewSource = read('packages/school/MVC/views/school/report/instanceEditor.ejs');

  assert.match(viewSource, /if \(isV2 && group\.header\.helpText\)[\s\S]*data-bs-toggle="tooltip"/);
  assert.match(viewSource, /if \(isV2 && field\.helpText\)[\s\S]*data-bs-toggle="tooltip"/);
  assert.match(viewSource, /if \(!isV2 && field\.helpText\)/);
  assert.match(viewSource, /function initializeTooltips\(\)/);
  assert.match(viewSource, /initializeTooltips\(\);/);
});

test('shared editor template has V2 previous report navigator button, modal, and guarded links', () => {
  const viewSource = read('packages/school/MVC/views/school/report/instanceEditor.ejs');

  assert.match(viewSource, /id="reportInstanceContextModal"/);
  assert.match(viewSource, /data-bs-target="#reportInstanceContextModal"/);
  assert.match(viewSource, /<% \} else \{ %>[\s\S]*id="btnReviewPreviousReports"[\s\S]*title="Review previous reports"/);
  assert.match(viewSource, /canOpenLinkedSessionSafe[\s\S]*title="Open session"/);
  assert.match(viewSource, /href="<%= linkedSessionHrefSafe %>"/);
  assert.match(viewSource, /id="btnDeleteReportInstanceV2"/);
  assert.match(viewSource, /deleteReportInstanceFromV2Editor/);
  assert.match(viewSource, /id="btnReviewPrefillUpdates"[\s\S]*title="Preview prefill updates"/);
  assert.match(viewSource, /report-toolbar-icon-btn/);
  assert.match(viewSource, /id="reportReviewNavigatorModal"/);
  assert.match(viewSource, /href="<%= row\.href %>"/);
  assert.match(viewSource, /class="btn btn-outline-primary btn-sm js-report-review-nav-link"[\s\S]*Open V2/);
  assert.match(viewSource, /function bindReportReviewNavigatorLinks\(\)/);
  assert.match(viewSource, /confirmLeave\([\s\S]*Open another report\?/);
  assert.match(viewSource, /bindReportReviewNavigatorLinks\(\);/);
});

test('instance list and master hub report instance actions include Open V2 links', () => {
  const instanceListSource = read('packages/school/MVC/views/school/report/instanceList.ejs');
  const masterHubServiceSource = read('packages/school/MVC/services/school/schoolMasterAcademiaHubService.js');

  assert.match(instanceListSource, /\/school\/reports\/instances\/edit-v2\/<%= row\.id %>/);
  assert.match(instanceListSource, />Open V2</);
  assert.match(instanceListSource, /name="assignmentRowId"/);
  assert.match(instanceListSource, /name="sessionId"/);
  assert.match(instanceListSource, /name="sessionDate"/);
  assert.match(instanceListSource, /name="autoOpenSingle"/);
  assert.match(instanceListSource, /js-dismiss-report-instance-slot/);

  assert.match(masterHubServiceSource, /label:\s*'Open V2'/);
  assert.match(masterHubServiceSource, /\/school\/reports\/instances\/edit-v2\/\$\{encodedInstanceId\}/);
});

test('instance editor export script uses unescaped JSON for instance id', () => {
  const viewSource = read('packages/school/MVC/views/school/report/instanceEditor.ejs');
  assert.match(viewSource, /const instanceExportId = <%- JSON\.stringify\(String\(instance\?\.id \|\| ''\)\) %>;/);
  assert.doesNotMatch(viewSource, /const instanceExportId = String\(<%= JSON\.stringify/);
});

test('instance editor export modals use lazy bootstrap initialization', () => {
  const viewSource = read('packages/school/MVC/views/school/report/instanceEditor.ejs');
  const pdfModalPos = viewSource.indexOf('id="instancePdfExportModal"');
  const exportInitPos = viewSource.indexOf('const instancePdfModalEl');
  assert.notEqual(pdfModalPos, -1);
  assert.notEqual(exportInitPos, -1);
  assert.ok(pdfModalPos < exportInitPos, 'PDF export modal must be in DOM before export script runs');
  assert.match(viewSource, /function getInstancePdfExportModal\(\)/);
  assert.match(viewSource, /getInstancePdfExportModal\(\)\?\.show\(\)/);
  assert.doesNotMatch(viewSource, /const instancePdfModal = instancePdfModalEl && window\.bootstrap\?\.Modal/);
});

test('report instance editor passes student tool access flags from buildInstanceEditorRenderContext', () => {
  const controllerSource = read('packages/school/MVC/controllers/school/reportController.js');
  assert.match(controllerSource, /studentPersonId,/);
  assert.match(controllerSource, /canOpenAttendanceMatrix: Boolean\(attendanceAccess\?\.canOpenMatrix\)/);
  assert.match(controllerSource, /canOpenStudentAttendanceReport: Boolean\(attendanceReportAccess\?\.canOpenReport\)/);
  assert.match(controllerSource, /canOpenGradesMatrix,/);
  assert.match(controllerSource, /canOpenConductMatrix,/);
  assert.match(controllerSource, /canOpenClassConductReport,/);
  assert.match(controllerSource, /reportPeriodStart,/);
  assert.match(controllerSource, /reportPeriodEnd,/);
});

test('report instance editor student context menu is wired in the shared template', () => {
  const viewSource = read('packages/school/MVC/views/school/report/instanceEditor.ejs');
  assert.match(viewSource, /js-report-instance-student-context-target/);
  assert.match(viewSource, /id="reportInstanceStudentContextMenu"/);
  assert.match(viewSource, /__reportInstanceStudentTools/);
  assert.match(viewSource, /reportInstanceStudentContextMenu\.js/);
  assert.match(viewSource, /data-action="attendance-matrix"/);
  assert.match(viewSource, /data-action="class-conduct-report"/);
});

test('V2 instance delete clears assignment targets and shows success flash hooks', () => {
  const editorSource = read('packages/school/MVC/views/school/report/instanceEditor.ejs');
  const messageHelpers = read('packages/school/MVC/views/school/report/partials/reportMessageHelpers.ejs');
  const controllerSource = read('packages/school/MVC/controllers/school/reportController.js');
  const viewServiceSource = read('packages/school/MVC/services/school/reportViewService.js');
  assert.match(editorSource, /buildHrefAfterInstanceDelete/);
  assert.match(editorSource, /showReportInstanceMessage\([\s\S]*Report Deleted[\s\S]*window\.location\.href = target/);
  assert.match(editorSource, /instanceDeleted/);
  assert.match(viewServiceSource, /reportOptOutStudentIds/);
  assert.match(messageHelpers, /consumeInstanceDeletedQueryFlash/);
  assert.match(controllerSource, /removeStudentFromAssignmentTargetAfterInstanceDelete/);
  assert.match(viewServiceSource, /removeStudentFromAssignmentTargetAfterInstanceDelete/);
});

test('matrix delete resolves assignment without student-target roster validation', () => {
  const matrixSource = read('packages/school/MVC/services/school/reportMatrixService.js');
  assert.match(matrixSource, /resolveMatrixAssignmentForInstanceMutation/);
  assert.match(
    matrixSource,
    /deleteMatrixReportInstance[\s\S]*resolveMatrixAssignmentForInstanceMutation/
  );
  assert.doesNotMatch(
    matrixSource,
    /async function deleteMatrixReportInstance[\s\S]*?resolveMatrixBase\(\{ assignmentId, assignmentRowId, reqUser \}\)/
  );
});

test('reportAssignmentDelete exposes V2 editor delete on ReportAssignmentDelete global', () => {
  for (const rel of [
    'public/scripts/reportAssignmentDelete.js',
    'packages/school/public/scripts/reportAssignmentDelete.js'
  ]) {
    const source = read(rel);
    assert.match(source, /async function deleteReportInstanceFromV2Editor\(/);
    assert.match(
      source,
      /global\.ReportAssignmentDelete\s*=\s*\{[\s\S]*deleteReportInstanceFromV2Editor,/
    );
  }
});

test('reportInstanceStudentContextMenu builds period-scoped deep links', () => {
  const scriptSource = read('packages/school/public/scripts/reportInstanceStudentContextMenu.js');
  assert.match(scriptSource, /buildAttendanceMatrixUrl/);
  assert.match(scriptSource, /buildStudentAttendanceReportUrl/);
  assert.match(scriptSource, /buildGradesMatrixUrl/);
  assert.match(scriptSource, /buildConductMatrixUrl/);
  assert.match(scriptSource, /buildClassConductReportUrl/);
  assert.match(scriptSource, /params\.set\('startDate'/);
  assert.match(scriptSource, /params\.set\('endDate'/);
  assert.match(scriptSource, /\/school\/grades-matrix/);
  assert.match(scriptSource, /\/school\/conduct-matrix/);
});
