const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const schoolSemiMonthlyReportService = require('../packages/school/MVC/services/school/schoolSemiMonthlyReportService');
const { listSchoolSettingsGroups } = require('../packages/school/MVC/config/schoolSettingsCatalog');

test('filterReportInstancesForClass matches template, date, class, and student', () => {
  const templateIdSet = schoolSemiMonthlyReportService.buildTemplateIdSet(['TPL-1']);
  const instances = [
    {
      id: 'INS-1',
      classId: 'CLS-1',
      templateId: 'TPL-1',
      sessionDate: '2026-01-10',
      studentId: 'STU-1',
      status: 'submitted'
    },
    {
      id: 'INS-2',
      classId: 'CLS-1',
      templateId: 'TPL-2',
      sessionDate: '2026-01-10',
      studentId: 'STU-1',
      status: 'draft'
    },
    {
      id: 'INS-3',
      classId: 'CLS-1',
      templateId: 'TPL-1',
      sessionDate: '2026-02-01',
      studentId: 'STU-1',
      status: 'draft'
    },
    {
      id: 'INS-4',
      classId: 'CLS-1',
      templateId: 'TPL-1',
      sessionDate: '2026-01-12',
      studentId: '',
      status: 'draft'
    }
  ];
  const matched = schoolSemiMonthlyReportService.filterReportInstancesForClass({
    instances,
    templateIdSet,
    startDate: '2026-01-01',
    endDate: '2026-01-31',
    classId: 'CLS-1',
    studentRecordId: 'STU-1',
    personId: 'STU-1'
  });
  assert.deepEqual(matched.map((row) => row.id).sort(), ['INS-1', 'INS-4']);
});

test('instanceMatchesStudent allows class-level instances without studentId', () => {
  assert.equal(schoolSemiMonthlyReportService.instanceMatchesStudent({ studentId: '' }, 'STU-9'), true);
  assert.equal(schoolSemiMonthlyReportService.instanceMatchesStudent({ studentId: 'STU-9' }, 'STU-9'), true);
  assert.equal(schoolSemiMonthlyReportService.instanceMatchesStudent({ studentId: 'STU-1' }, 'STU-9'), false);
});

test('instanceMatchesStudent matches person id on instance studentId', () => {
  assert.equal(
    schoolSemiMonthlyReportService.instanceMatchesStudent({ studentId: '663857' }, 'STU28435', '663857'),
    true
  );
  assert.equal(
    schoolSemiMonthlyReportService.instanceMatchesStudent({
      studentId: '995578',
      prefillSnapshot: { student_record_id: 'STU16893' }
    }, 'STU16893'),
    true
  );
});

test('semi-monthly report header shortcut targets reports dashboard', () => {
  const view = fs.readFileSync(
    path.join(__dirname, '../packages/school/MVC/views/school/report/semiMonthlyReportViewer.ejs'),
    'utf8'
  );
  assert.match(view, /school-navigator-reports-dashboard/);
  assert.match(view, /\/dashboard\/section-nav\/SCHOOL_REPORTS/);
  assert.doesNotMatch(view, /SCHOOL_ACADEMIA/);
  assert.match(view, /aria-keyshortcuts="Alt\+Shift\+R"/);
});

test('semi-monthly report toolbar second row links Report By Funder, Review Reports, and settings', () => {
  const view = fs.readFileSync(
    path.join(__dirname, '../packages/school/MVC/views/school/report/semiMonthlyReportViewer.ejs'),
    'utf8'
  );
  const manageBlock = view.slice(view.indexOf('const manageBtns = ['), view.indexOf('];', view.indexOf('const manageBtns = [')) + 2);
  assert.match(manageBlock, /Report By Funder/);
  assert.match(manageBlock, /Review Reports/);
  assert.match(manageBlock, /btn btn-outline-primary btn-md mb-2/);
  assert.match(manageBlock, /id="btn_openReportByFunderModal"/);
  assert.match(manageBlock, /id="btn_openReviewReportsModal"/);
  assert.doesNotMatch(manageBlock, /\/school\/reports\/semi-monthly\/by-funder/);
  assert.doesNotMatch(manageBlock, /Report Instances/);
  assert.doesNotMatch(manageBlock, /School Reports/);
});

test('semi-monthly report viewer includes Report By Funder modal and API', () => {
  const view = fs.readFileSync(
    path.join(__dirname, '../packages/school/MVC/views/school/report/semiMonthlyReportViewer.ejs'),
    'utf8'
  );
  const modalPartial = fs.readFileSync(
    path.join(__dirname, '../packages/school/MVC/views/school/report/partials/reportByFunderModal.ejs'),
    'utf8'
  );
  const modalJs = fs.readFileSync(
    path.join(__dirname, '../packages/school/public/scripts/reportByFunderModal.js'),
    'utf8'
  );
  assert.match(view, /reportByFunderModal/);
  assert.match(view, /reportByFunderModal\.js/);
  assert.match(view, /apiUrl: '\/school\/reports\/semi-monthly\/api\/funder-students'/);
  assert.match(modalPartial, /id="reportByFunderModal"/);
  assert.match(modalPartial, /report-by-funder-range-chip/);
  assert.match(modalPartial, /data-range="thisMonth"/);
  assert.match(modalPartial, /data-range="lastMonth"/);
  assert.match(modalPartial, /js-report-by-funder-sort/);
  assert.match(modalJs, /defaultOpenDateRange/);
  assert.match(modalJs, /report-by-funder-modal-dialog--expanded/);
  assert.match(modalJs, /ctx\?\.apiUrl/);
});

test('Report By Funder modal date range helpers use calendar half-months', () => {
  const vm = require('node:vm');
  const modalJs = fs.readFileSync(
    path.join(__dirname, '../packages/school/public/scripts/reportByFunderModal.js'),
    'utf8'
  );
  const sandbox = { window: {}, bootstrap: { Modal: { getOrCreateInstance: () => ({ show() {}, hide() {} }) } } };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(modalJs, sandbox);
  const api = sandbox.ReportByFunderModal.dateRangeApi;
  const ref = new Date(2026, 9, 29);
  const fullMonth = api.defaultOpenDateRange(ref);
  assert.equal(fullMonth.start, '2026-10-01');
  assert.equal(fullMonth.end, '2026-10-31');
  const curFirst = api.resolveRangeChip('currentMonthFirstHalf', ref);
  assert.equal(curFirst.start, '2026-10-01');
  assert.equal(curFirst.end, '2026-10-15');
  const curSecond = api.resolveRangeChip('currentMonthSecondHalf', ref);
  assert.equal(curSecond.start, '2026-10-16');
  assert.equal(curSecond.end, '2026-10-31');
  const lastFirst = api.resolveRangeChip('lastMonthFirstHalf', ref);
  assert.equal(lastFirst.start, '2026-09-01');
  assert.equal(lastFirst.end, '2026-09-15');
  const lastSecond = api.resolveRangeChip('lastMonthSecondHalf', ref);
  assert.equal(lastSecond.start, '2026-09-16');
  assert.equal(lastSecond.end, '2026-09-30');
  const thisMonth = api.resolveRangeChip('thisMonth', ref);
  assert.equal(thisMonth.start, '2026-10-01');
  assert.equal(thisMonth.end, '2026-10-31');
  const lastMonth = api.resolveRangeChip('lastMonth', ref);
  assert.equal(lastMonth.start, '2026-09-01');
  assert.equal(lastMonth.end, '2026-09-30');
});

test('semi-monthly report viewer wires picker and data API', () => {
  const view = fs.readFileSync(
    path.join(__dirname, '../packages/school/MVC/views/school/report/semiMonthlyReportViewer.ejs'),
    'utf8'
  );
  assert.match(view, /id="btn_openStudentPicker"/);
  assert.match(view, /id="btn_openSchoolStudentPicker"/);
  assert.match(view, /\/school\/reports\/semi-monthly\/api\/data/);
  assert.match(view, /student-report-table/);
  assert.match(view, /matrix-sticky-class/);
  assert.match(view, /sar-matrix-link/);
  assert.match(view, /include\('partials\/modal_GenericPicker'\)/);
  assert.match(view, /include\('school\/partials\/modal_SchoolEntityPicker'\)/);
  assert.match(view, /id="btn_exportSmmr"/);
  assert.match(view, /id="smmrExportModal"/);
  assert.match(view, /\/school\/reports\/semi-monthly\/api\/report-plan/);
});

test('semi-monthly export routes are registered', () => {
  const routes = fs.readFileSync(
    path.join(__dirname, '../packages/school/MVC/routes/reportRoutes.js'),
    'utf8'
  );
  assert.match(routes, /\/semi-monthly\/api\/report-plan/);
  assert.match(routes, /\/semi-monthly\/api\/data-async/);
  assert.match(routes, /\/semi-monthly\/api\/report-jobs\/:jobId/);
  assert.match(routes, /\/semi-monthly\/api\/export/);
  assert.match(routes, /\/semi-monthly\/api\/funder-students/);
  assert.match(routes, /semiMonthlyCtrl\.getExportPlan/);
  assert.match(routes, /semiMonthlyCtrl\.startSemiMonthlyReportDataJob/);
  assert.match(routes, /semiMonthlyCtrl\.getSemiMonthlyReportJob/);
  assert.match(routes, /semiMonthlyCtrl\.getFunderStudentSelection/);
  assert.match(routes, /semiMonthlyCtrl\.exportSelections/);
  assert.match(routes, /\/semi-monthly\/api\/review-assignments/);
  assert.match(routes, /semiMonthlyCtrl\.getReviewAssignments/);
  assert.match(routes, /\/semi-monthly\/api\/review-assignments\/lock/);
  assert.match(routes, /\/semi-monthly\/api\/review-assignments\/unlock/);
  assert.match(routes, /semiMonthlyCtrl\.lockReviewAssignmentRow/);
  assert.match(routes, /semiMonthlyCtrl\.unlockReviewAssignmentRow/);
  assert.match(routes, /\/semi-monthly\/api\/review-instance-book/);
  assert.match(routes, /semiMonthlyCtrl\.getReviewInstanceBookIndex/);
  assert.match(routes, /semiMonthlyCtrl\.getReviewInstanceBookPage/);
  assert.match(routes, /semiMonthlyCtrl\.getReviewInstanceBookPrevious/);
});

test('semi-monthly report viewer includes Review Reports modal and API', () => {
  const view = fs.readFileSync(
    path.join(__dirname, '../packages/school/MVC/views/school/report/semiMonthlyReportViewer.ejs'),
    'utf8'
  );
  const reviewPartial = fs.readFileSync(
    path.join(__dirname, '../packages/school/MVC/views/school/report/partials/reviewReportsModal.ejs'),
    'utf8'
  );
  const reviewJs = fs.readFileSync(
    path.join(__dirname, '../packages/school/public/scripts/reviewReportsModal.js'),
    'utf8'
  );
  assert.match(view, /reviewReportsModal/);
  assert.match(view, /reviewReportsModal\.js/);
  assert.match(view, /ReviewReportsModal\.init/);
  assert.match(view, /apiUrl: '\/school\/reports\/semi-monthly\/api\/review-assignments'/);
  assert.match(reviewPartial, /id="reviewReportsModal"/);
  assert.match(reviewPartial, /btn_reviewReportsLoad/);
  assert.match(reviewJs, /review-assignments/);
  assert.match(reviewJs, /fillReportsUrl/);
  assert.match(reviewJs, /sessionManageUrl/);
  assert.match(reviewJs, /review-reports-icon-btn/);
  assert.match(reviewJs, /Open report assignment/);
  assert.match(reviewJs, /Open linked class session/);
  assert.match(reviewJs, /js-review-open-instance-book/);
  assert.match(reviewJs, /btn_reviewAllInstances/);
  assert.match(reviewPartial, /btn_reviewAllInstances/);
  assert.match(reviewJs, /openInstanceBookWithQueue/);
  assert.match(reviewJs, /reviewBookQueueStartIndex/);
  const instanceBookPartial = fs.readFileSync(
    path.join(__dirname, '../packages/school/MVC/views/school/report/partials/reviewInstanceBookModal.ejs'),
    'utf8'
  );
  const instanceBookJs = fs.readFileSync(
    path.join(__dirname, '../packages/school/public/scripts/reviewInstanceBookModal.js'),
    'utf8'
  );
  assert.match(instanceBookPartial, /id="ribHeaderAside"/);
  assert.match(instanceBookPartial, /id="ribHeaderAssignment"/);
  assert.match(instanceBookPartial, /id="ribHeaderPeriod"/);
  assert.match(instanceBookPartial, /id="ribMatrixLabelScroll"/);
  assert.match(instanceBookPartial, /id="ribHeaderNav"/);
  assert.match(instanceBookPartial, /id="ribStudentPickBtn"/);
  assert.match(instanceBookPartial, /id="ribTemplateSelect"/);
  assert.match(instanceBookPartial, /id="ribClassName"/);
  assert.doesNotMatch(instanceBookPartial, /ribClassSelectHost/);
  assert.doesNotMatch(instanceBookPartial, /id="ribHeaderTeacher"/);
  assert.match(instanceBookPartial, /rib-matrix-labels/);
  assert.match(instanceBookJs, /applyDefaultReviewInstancePreviousCount/);
  assert.match(view, /SMMR_REVIEW_INSTANCE_PREVIOUS_COUNT/);
  assert.match(instanceBookPartial, /id="ribFieldChartClose"/);
  assert.match(instanceBookPartial, /z-index: 1075/);
  assert.match(instanceBookJs, /mountChartDialog/);
  assert.match(instanceBookJs, /renderMatrixLabels/);
  assert.match(instanceBookJs, /highlightFieldRow/);
  assert.match(instanceBookJs, /syncMatrixRowHeights/);
  assert.match(instanceBookJs, /syncHeaderAside/);
  assert.match(instanceBookPartial, /id="ribPageTeacher"/);
  assert.match(instanceBookPartial, /id="ribFieldChartBar"/);
  assert.match(instanceBookPartial, /id="ribTextFieldDialog"/);
  assert.match(instanceBookJs, /js-rib-text-expand/);
  assert.match(instanceBookJs, /openTextFieldDialog/);
  assert.match(instanceBookJs, /buildBarSeriesLayout/);
  assert.match(instanceBookJs, /js-rib-text-inline-toggle/);
  assert.match(instanceBookJs, /isTemplateHiddenField/);
  assert.match(instanceBookPartial, /rib-chart-type-toggle/);
  assert.match(instanceBookPartial, /id="ribFieldCustomizeBtn"/);
  assert.match(instanceBookPartial, /rib-open-editor-btn/);
  assert.match(instanceBookJs, /field-preferences/);
  assert.match(instanceBookJs, /fitHeaderSelectWidth/);
  assert.match(instanceBookJs, /studentInstanceNav/);
  assert.match(instanceBookJs, /ribStudentPickBtn/);
  assert.match(instanceBookJs, /ribTemplateSelect/);
  assert.match(instanceBookJs, /applySlot/);
  assert.match(instanceBookPartial, /ribStudentPickModal/);
  assert.match(instanceBookPartial, /ribClassName/);
  assert.match(reviewJs, /studentInstanceNav/);
  assert.match(reviewJs, /resolveNavSlotForContext/);
  assert.match(instanceBookJs, /updateMatrixColumnLayout/);
  assert.match(instanceBookJs, /MATRIX_MAX_VISIBLE_COLUMNS/);
  const reportRoutes = fs.readFileSync(
    path.join(__dirname, '../packages/school/MVC/routes/reportRoutes.js'),
    'utf8'
  );
  assert.match(reportRoutes, /review-instance-book\/field-preferences/);
  assert.match(reportRoutes, /review-instance-book\/save/);
  assert.match(instanceBookPartial, /rib-current-save/);
  assert.match(instanceBookJs, /ribBtnSaveHeader/);
  assert.match(instanceBookJs, /ribBtnNext/);
  assert.match(instanceBookJs, /ribOverallTemplateSelect/);
  assert.match(instanceBookJs, /runRibExport/);
  assert.match(instanceBookPartial, /ribFooterExportWrap/);
  assert.match(instanceBookPartial, /id="ribOverallTemplateSelect"/);
  assert.doesNotMatch(instanceBookPartial, /ribExportInstanceSelect/);
  assert.doesNotMatch(instanceBookJs, /ribExportInstanceSelect/);
  assert.doesNotMatch(instanceBookJs, /ribOverallExportWrap/);
  assert.match(instanceBookPartial, /id="ribBtnNext"/);
  assert.doesNotMatch(instanceBookPartial, /ribBtnSaveNext/);
  assert.match(reviewJs, /reviewPeriodFromModal/);
  assert.match(instanceBookJs, /\$\{API_BASE\}\/save/);
  assert.match(instanceBookJs, /withSaveWaiting/);
  assert.match(view, /reviewInstanceBookModal/);
  assert.match(view, /reviewInstanceBookModal\.js/);
  assert.match(view, /ReviewInstanceBookModal\.init/);
  assert.match(view, /canExportReport/);
  assert.match(reviewJs, /js-review-lock-submitted/);
  assert.match(reviewJs, /js-review-unlock-locked/);
  assert.match(reviewJs, /refreshSingleReviewRow/);
  assert.match(reviewJs, /data-review-assignment-id/);
  assert.match(reviewJs, /withReviewOperationWaiting/);
  assert.match(reviewJs, /title: 'Review Reports'/);
  assert.match(view, /reportAssignmentDelete\.js/);
});

test('semi-monthly viewer wires shared-link prompt and report load progress', () => {
  const view = fs.readFileSync(
    path.join(__dirname, '../packages/school/MVC/views/school/report/semiMonthlyReportViewer.ejs'),
    'utf8'
  );
  assert.match(view, /promptLoadReportFromUrlLink/);
  assert.match(view, /runWhenReportMessageModalReady/);
  assert.match(view, /\/semi-monthly\/api\/data-async/);
  assert.match(view, /\/semi-monthly\/api\/report-jobs\//);
  assert.match(view, /showSmmrReportWaiting/);
  assert.match(view, /SMMR_REPORT_ASYNC_MIN_STUDENTS/);
  assert.match(view, /buildSmmrSharedLinkConfirmHtml/);
  assert.match(view, /smmrHasUrlShareQuery\(\) && selectedStudents\.length > 0/);
  assert.match(view, /showValidationMessages/);
});

test('school settings semi-monthly panel includes overall templates and export toggles', () => {
  const settings = fs.readFileSync(
    path.join(__dirname, '../packages/school/MVC/views/school/settings/index.ejs'),
    'utf8'
  );
  assert.match(settings, /id="smmrOverallTemplatesTable"/);
  assert.match(settings, /js-smmr-report-export-docx/);
  assert.match(settings, /js-smmr-overall-export-docx/);
  assert.match(settings, /initializeSmmrOverallTemplates/);
  assert.match(settings, /id="smmrReviewInstancePreviousCount"/);
  assert.match(settings, /reviewInstancePreviousCount/);
});

test('school settings catalog includes semi-monthly report group', () => {
  const groups = listSchoolSettingsGroups();
  assert.ok(groups.some((row) => row.key === 'school-semi-monthly-report'));
});

test('serializeInstanceRow exposes edit-v2 URL for semi-monthly instance rows', () => {
  const row = schoolSemiMonthlyReportService.serializeInstanceRow({ id: '362935', templateId: 'TPL-1' }, new Map([['TPL-1', 'Progress']]));
  assert.equal(row.editV2Url, '/school/reports/instances/edit-v2/362935');
  assert.match(row.editUrl, /\/school\/reports\/instances\/edit\/362935/);
});

test('report matrix classifyMatrixFields excludes template hiddenFromDisplay fields', () => {
  const { classifyMatrixFields } = require('../packages/school/MVC/services/school/reportMatrixService');
  const matrix = classifyMatrixFields({
    schema: {
      fields: [
        { id: 'visible_note', label: 'Visible', type: 'text' },
        { id: 'hidden_note', label: 'Hidden', type: 'text', hiddenFromDisplay: true }
      ]
    }
  }, [{ answers: {} }], {});
  const ids = (matrix.tableFields || []).map((field) => field.id);
  assert.deepEqual(ids, ['visible_note']);
});

test('review instance book field preferences normalize hidden field ids per template', () => {
  const { createService } = require('../packages/school/MVC/services/school/reviewInstanceBookFieldPreferencesService');
  const normalized = createService().normalizeHiddenFieldsByTemplate({
    ' TPL-1 ': ['a', 'a', ' b ', ''],
    'TPL-2': ['c']
  });
  assert.deepEqual(normalized, {
    'TPL-1': ['a', 'b'],
    'TPL-2': ['c']
  });
});

test('semi-monthly instance list renders Review button for Report Instance V2', () => {
  const view = fs.readFileSync(
    path.join(__dirname, '../packages/school/MVC/views/school/report/semiMonthlyReportViewer.ejs'),
    'utf8'
  );
  const fnBlock = view.slice(view.indexOf('function buildInstanceListHtml'), view.indexOf('function buildStudentSection'));
  assert.match(fnBlock, /editV2Url/);
  assert.match(fnBlock, />Review</);
  assert.match(fnBlock, /Report Instance \(V2\)/);
  assert.match(fnBlock, /bi-layout-text-window-reverse/);
});
