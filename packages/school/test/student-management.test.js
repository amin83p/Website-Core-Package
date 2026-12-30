'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ejs = require('ejs');
const reportHubStudentDirectoryService = require('../MVC/services/school/reportHubStudentDirectoryService');

const ROOT = path.join(__dirname, '..');
const reportHubView = fs.readFileSync(path.join(ROOT, 'MVC', 'views', 'school', 'reportHub.ejs'), 'utf8');
const studentManagementView = fs.readFileSync(path.join(ROOT, 'MVC', 'views', 'school', 'studentManagement.ejs'), 'utf8');
const studentManagementScript = fs.readFileSync(
  path.join(ROOT, 'public', 'scripts', 'schoolStudentManagement.js'),
  'utf8'
);
const studentFileTimelineClient = fs.readFileSync(
  path.join(ROOT, 'public', 'scripts', 'studentFileTimelineClient.js'),
  'utf8'
);
const timelineModalsPartial = fs.readFileSync(
  path.join(ROOT, 'MVC', 'views', 'school', 'studentFileTimeline', 'partials', 'modals.ejs'),
  'utf8'
);
const timelineStylesPartial = fs.readFileSync(
  path.join(ROOT, 'MVC', 'views', 'school', 'studentFileTimeline', 'partials', 'styles.ejs'),
  'utf8'
);
const managementRoutes = fs.readFileSync(path.join(ROOT, 'MVC', 'routes', 'schoolStudentManagementRoutes.js'), 'utf8');
const managementController = fs.readFileSync(
  path.join(ROOT, 'MVC', 'controllers', 'school', 'schoolStudentManagementController.js'),
  'utf8'
);
const studentFileTimelineService = fs.readFileSync(
  path.join(ROOT, 'MVC', 'services', 'school', 'studentFileTimelineService.js'),
  'utf8'
);
const reportController = fs.readFileSync(
  path.join(ROOT, 'MVC', 'controllers', 'school', 'reportController.js'),
  'utf8'
);
const mainRoute = fs.readFileSync(path.join(ROOT, 'MVC', 'routes', 'schoolMainRoute.js'), 'utf8');
const reportHubRoutes = fs.readFileSync(path.join(ROOT, 'MVC', 'routes', 'schoolReportHubRoutes.js'), 'utf8');
const reportHubService = fs.readFileSync(path.join(ROOT, 'MVC', 'services', 'school', 'schoolReportHubService.js'), 'utf8');
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.manifest.json'), 'utf8'));

test('student management view and client expose workspace', () => {
  assert.match(studentManagementView, /schoolStudentManagementWorkspace/);
  assert.match(studentManagementView, /Student File Management/);
  assert.match(studentManagementView, /school-student-management-toolbar-row/);
  assert.match(studentManagementView, /href="\/school\/student-timeline"/);
  assert.match(studentManagementView, /school-student-management-banner/);
  assert.doesNotMatch(studentManagementView, /school-student-management-root sections-page/);
  assert.doesNotMatch(
    studentManagementView,
    /school-student-management-banner[\s\S]*href="\/school\/student-timeline"/
  );
  assert.match(studentManagementView, /schoolStudentManagement\.js/);
  assert.match(studentManagementView, /programRegistrationProgramPicker\.js/);
  assert.match(studentManagementView, /programRegistrationShortcutClient\.js/);
  assert.match(studentManagementView, /__HUB_STUDENTS_CAN_CREATE_PROGRAM_REG__/);
  assert.match(studentManagementView, /__HUB_PROGRAM_CHOICES__/);
  assert.match(studentManagementView, /__HUB_STUDENTS_WAIT_SYMBOL__/);
  assert.match(studentManagementView, /__HUB_ENROLLMENT_CLOSE_REASONS__/);
  assert.match(studentManagementView, /__HUB_STUDENTS_ACTION_STATE_ID__/);
  assert.match(studentManagementView, /hubStudentsEnrollmentPeriodEdit\.js/);
  assert.match(studentManagementView, /studentClaimNumbersManager\.js/);
  assert.match(studentManagementView, /studentReferralLinksManager\.js/);
  assert.match(studentManagementView, /rollingStudentClbManager\.js/);
  assert.match(studentManagementScript, /data-hub-students-card="claims"/);
  assert.match(studentManagementScript, /data-hub-students-card="clb"/);
  assert.match(studentManagementScript, /data-hub-students-card="referrals"/);
  const filename = path.join(ROOT, 'MVC', 'views', 'school', 'partials', 'studentManagementModals.ejs');
  const managementModals = fs.readFileSync(filename, 'utf8');
  const renderedModals = ejs.render(managementModals, { user: {}, genderOptions: [], personGenderOptions: [] }, {
    filename, views: [path.join(ROOT, '..', '..', 'MVC', 'views'), path.join(ROOT, 'MVC', 'views')]
  });
  assert.match(managementModals, /personProfileEditModal/);
  assert.match(managementModals, /programRegistrationShortcutModal/);
  const shortcutModal = fs.readFileSync(
    path.join(ROOT, 'MVC', 'views', 'school', 'partials', 'programRegistrationShortcutModal.ejs'),
    'utf8'
  );
  assert.match(shortcutModal, /btn_shortcutPickProgram/);
  assert.match(shortcutModal, /shortcut_programIds/);
  assert.match(renderedModals, /id="programRegistrationProgramPickerModal"/);
  const shortcutClient = fs.readFileSync(
    path.join(ROOT, 'public', 'scripts', 'programRegistrationShortcutClient.js'),
    'utf8'
  );
  assert.match(shortcutClient, /ProgramRegistrationProgramPicker/);
  assert.match(shortcutClient, /layout: 'columns'/);
  assert.match(shortcutClient, /registerOneProgram/);
  assert.match(managementModals, /hubStudentsClaimDetailModal/);
  assert.match(studentManagementScript, /data-hub-students-claim-id/);
  assert.match(studentManagementScript, /hubStudentsAddProgramBtn/);
  assert.match(studentManagementScript, /hub-students-collapsible-panel is-open/);
  assert.match(studentManagementScript, /aria-expanded="true"/);
  assert.doesNotMatch(studentManagementScript, /hub-students-quick-actions-row-break/);
  assert.match(studentManagementScript, /\/school\/programs\/register-students\/preview/);
  assert.match(studentManagementScript, /ProgramRegistrationShortcut/);
  assert.match(managementController, /hubProgramChoices/);
  assert.match(managementController, /buildHubProgramChoicesFromPrograms/);
  assert.match(managementController, /resolveSearchWaitSymbol/);
  assert.match(studentManagementScript, /hub-students-wait-scene-wrap/);
  assert.match(studentManagementScript, /hubStudentsHeroLoadingSceneHtml/);
  assert.match(studentManagementScript, /__HUB_STUDENTS_WAIT_SYMBOL__/);
  assert.match(managementController, /canCreateProgramRegistrations/);
  assert.match(studentManagementScript, /data-hub-students-person-focus/);
  assert.match(studentManagementScript, /SchoolPersonProfileModal/);
  assert.match(studentManagementScript, /hubStudentsProgramRegsCard/);
  assert.match(studentManagementScript, /programRegistrations/);
  const directoryService = fs.readFileSync(
    path.join(ROOT, 'MVC', 'services', 'school', 'reportHubStudentDirectoryService.js'),
    'utf8'
  );
  assert.match(directoryService, /programRegistrations/);
  assert.match(directoryService, /programRegistrationViewService/);
  assert.match(directoryService, /hubEnrollmentListingVisibilityService/);
  assert.match(directoryService, /filterProgramRegistrationsForHubListing/);
  assert.match(directoryService, /filterClassEnrollmentsForHubListing/);
  assert.match(directoryService, /classEnrollments/);
  assert.match(directoryService, /referralLinks/);
  assert.match(directoryService, /buildClassEnrollmentRows/);
  assert.match(studentManagementScript, /hubStudentsEnrollmentsCard/);
  assert.match(studentManagementScript, /hubStudentsOnHoldsCard/);
  assert.match(studentManagementScript, /hubStudentsCollectAppliedOnHolds/);
  assert.match(studentManagementScript, /data-hub-students-open-on-hold/);
  assert.match(studentManagementScript, /hubStudentsEmptyHero/);
  assert.match(studentManagementScript, /SchoolStudentManagementEnrollmentClose/);
  assert.match(studentManagementScript, /data-hub-students-edit-enrollment/);
  assert.match(studentManagementScript, /HubStudentsEnrollmentPeriodEdit/);
  assert.match(studentManagementScript, /__HUB_ENROLLMENT_CLOSE_REASONS__/);
  assert.match(studentManagementScript, /btnPickEditCloseReasonEnd/);
  assert.match(studentManagementScript, /X-Action-State-Id/);
  assert.match(studentManagementScript, /hubStudentsEnrollmentActionStateId/);
  assert.match(studentManagementScript, /hubStudentsIsRollingEnrollmentAncillaryUrl/);
  assert.match(studentManagementScript, /applyHubStudentProfile/);
  assert.match(studentManagementScript, /hubStudentsRefreshProfileSections/);
  assert.match(studentManagementScript, /hubStudentsSearchRefresh/);
  assert.match(studentManagementScript, /hubStudentsRefreshSelectedProfile/);
  assert.match(studentManagementScript, /HUB_STUDENTS_URL_STUDENT_ID/);
  assert.match(studentManagementScript, /HUB_STUDENTS_URL_STUDENT_NAME/);
  assert.match(studentManagementScript, /hubStudentsSyncSelectionUrl/);
  assert.match(studentManagementScript, /showWaitingModal:\s*true/);
  assert.match(studentManagementScript, /hubStudentsFinishWaitingModalAfterPaint/);
  assert.match(studentManagementScript, /mode:\s*'refresh'/);
  assert.match(studentManagementScript, /hubStudentsShowBusy/);
  assert.match(studentManagementScript, /hub-students-referral-chip-meta/);
  assert.match(studentManagementScript, /programLabel/);
  const enrollmentCloseScript = fs.readFileSync(
    path.join(ROOT, '..', '..', 'public', 'scripts', 'schoolStudentManagementEnrollmentClose.js'),
    'utf8'
  );
  const enrollmentEditScript = fs.readFileSync(
    path.join(ROOT, 'public', 'scripts', 'hubStudentsEnrollmentPeriodEdit.js'),
    'utf8'
  );
  assert.match(enrollmentCloseScript, /showBusy/);
  assert.match(enrollmentEditScript, /Loading enrollment/);
  assert.match(managementModals, /enrollmentPeriodEditModal/);
  assert.match(managementRoutes, /SCHOOL_ROLLING_ENROLLMENT[\s\S]*?OPERATIONS\.UPDATE/);
  assert.match(managementController, /enrollmentCloseReasonPolicyModel/);
  assert.match(managementController, /actionStateId:\s*req\.actionStateId/);
  assert.match(studentManagementScript, /\/school\/student-management\/api/);
  assert.match(studentManagementScript, /mountStudentManagementWorkspace/);
  assert.match(studentManagementScript, /hub-students-quick-actions/);
  assert.match(studentManagementScript, /data-hub-students-open="attendance-report"/);
  assert.match(studentManagementScript, /data-hub-students-open="grades-matrix"/);
  assert.match(studentManagementScript, /data-hub-students-open="class-conduct-report"/);
  assert.match(studentManagementScript, /data-hub-students-open="person-reports"/);
  assert.match(studentManagementScript, /data-hub-students-open="session-cases"/);
  assert.match(studentManagementScript, /data-hub-students-open="referral-links"/);
  assert.match(studentManagementScript, /data-hub-students-open="timeline"/);
  assert.match(studentManagementScript, /data-hub-students-open="wcb-summary-attendance"/);
  assert.match(studentManagementScript, /data-hub-students-open="final-statement"/);
  assert.match(studentManagementScript, /hubStudentsFinalStatementModal/);
  assert.match(managementModals, /hubStudentsFinalStatementModal/);
  assert.match(renderedModals, /id="hubStudentsFinalStatementStudentLabel"/);
  assert.match(renderedModals, /id="hubStudentsFinalStatementSelectAll"/);
  for (const [, id] of studentManagementScript.matchAll(/getElementById\('(hubStudentsFinalStatement\w+)'\)/g)) {
    assert.equal(renderedModals.split('id="' + id + '"').length, 2, 'Expected one element for ' + id);
  }
  assert.match(studentManagementScript, /hubStudentsSyncFinalStatementSelectionUi/);
  assert.match(studentManagementScript, /hubStudentsFormatFinalStatementLabel/);
  assert.match(studentManagementScript, /hubStudentsFinalStatementEnrollmentStatusBadgeClass/);
  assert.match(studentManagementScript, /hubStudentsRenderFinalStatementCombinedMarksTable/);
  assert.match(studentManagementScript, /hubStudentsRenderFinalStatementBandSummaryTable/);
  assert.match(studentManagementScript, /hubStudentsRenderFinalStatementAttendanceTable/);
  assert.match(studentManagementScript, /hubStudentsFinalStatementActiveBandMetas/);
  assert.match(studentManagementScript, /Start date/);
  assert.match(renderedModals, /fs-band-marks-combined-table/);
  assert.match(renderedModals, /fs-attendance-table/);
  assert.match(studentManagementScript, /Analyzing final statement selections/);
  assert.match(studentManagementScript, /Generating Final Statement DOCX/);
  assert.match(renderedModals, /fs-semi-monthly-grid/);
  const enrollmentTable = renderedModals.match(/<table class="fs-enrollment-table"[^>]*>[\s\S]*?<\/table>/)[0];
  assert.doesNotMatch(enrollmentTable, /<th\b[^>]*>Program<\/th>/);
  assert.match(managementRoutes, /final-statement\/enrollments/);
  assert.match(managementRoutes, /final-statement\/analyze/);
  assert.match(managementRoutes, /final-statement\/generate/);
  assert.match(managementController, /getFinalStatementEnrollments/);
  assert.match(managementController, /generateFinalStatement/);
  assert.match(studentManagementScript, /data-hub-students-clb-entry-id/);
  assert.match(studentManagementScript, /data-hub-students-referral-link-id/);
  assert.match(studentManagementScript, /wcbSummaryAttendanceReport/);
  assert.match(studentManagementScript, /hubStudentsWcbSummaryModal/);
  assert.match(studentManagementScript, /buildHubWcbSummaryPeriodGroups/);
  assert.match(studentManagementScript, /__HUB_STUDENTS_CAN_EXPORT_ATTENDANCE_EXCEL__/);
  assert.match(managementModals, /id="hubStudentsWcbSummaryModal"/);
  assert.match(managementModals, /hubStudentsWcbSummaryCustomStart/);
  assert.match(managementModals, /hubStudentsWcbSummaryShortcuts/);
  assert.match(studentManagementScript, /hubStudentsApplyWcbSummaryCustomRange/);
  assert.match(studentManagementView, /__HUB_STUDENTS_CAN_EXPORT_ATTENDANCE_EXCEL__/);
  assert.match(managementController, /canExportStudentAttendanceExcel/);
  const rollingClbManager = fs.readFileSync(
    path.join(ROOT, '..', '..', 'public', 'scripts', 'rollingStudentClbManager.js'),
    'utf8'
  );
  const referralLinksManager = fs.readFileSync(
    path.join(ROOT, '..', '..', 'public', 'scripts', 'studentReferralLinksManager.js'),
    'utf8'
  );
  assert.match(rollingClbManager, /editEntryId/);
  assert.match(referralLinksManager, /editLinkId/);
  assert.match(studentManagementScript, /StudentFileTimeline\.openForStudent/);
  assert.match(studentFileTimelineClient, /global\.SchoolTimeline/);
  assert.match(studentManagementScript, /\/school\/student-timeline\/api/);
  assert.match(studentManagementView, /studentFileTimelineClient\.js/);
  assert.match(managementModals, /studentFileTimeline\/partials\/modals/);
  assert.match(studentFileTimelineClient, /hubStudentsHandleTimelineEventAction/);
  assert.doesNotMatch(
    studentFileTimelineClient,
    /function hubStudentsHandleTimelineEventAction[\s\S]*?hubStudentsHideTimelineModal/
  );
  assert.match(studentFileTimelineClient, /hubStudentsTimelineTrack/);
  assert.match(studentFileTimelineClient, /hub-students-timeline-elbow-corner/);
  assert.match(studentFileTimelineClient, /hub-students-timeline-event-date/);
  assert.match(studentFileTimelineClient, /hubStudentsOptimizeTimelineLayouts/);
  assert.match(studentFileTimelineClient, /data-hub-timeline-draggable/);
  assert.match(studentFileTimelineClient, /hubStudentsTimelineLayoutPrefsKey/);
  assert.match(studentFileTimelineClient, /HUB_TIMELINE_ZOOM/);
  assert.match(studentFileTimelineClient, /hubStudentsTimelinePanState/);
  assert.match(studentFileTimelineClient, /hubStudentsRenderTimelineMonthMarkers/);
  assert.match(studentFileTimelineClient, /data-hub-timeline-month/);
  assert.match(studentFileTimelineClient, /track-scroll--zoomed/);
  assert.match(studentFileTimelineClient, /ctrlKey/);
  assert.match(timelineModalsPartial, /hubStudentsTimelineHelpBtn/);
  assert.match(timelineModalsPartial, /hubStudentsTimelineHelpPanel/);
  assert.match(timelineModalsPartial, /hubStudentsTimelineHelpClose/);
  assert.match(timelineModalsPartial, /hub-students-timeline-legend-bar/);
  assert.match(timelineModalsPartial, /Ctrl\+wheel/);
  assert.match(studentFileTimelineClient, /hubStudentsBindTimelineHelpPanel/);
  assert.match(studentFileTimelineClient, /hubStudentsSetTimelineHelpOpen/);
  assert.doesNotMatch(studentFileTimelineClient, /hub-students-timeline-dot-date/);
  assert.doesNotMatch(studentFileTimelineClient, /hub-students-timeline-vline/);
  assert.doesNotMatch(studentFileTimelineClient, /hub-students-timeline-joint-h/);
  assert.match(studentFileTimelineClient, /elbowWPx/);
  const managementStyles = fs.readFileSync(
    path.join(ROOT, 'MVC', 'views', 'school', 'partials', 'studentManagementStyles.ejs'),
    'utf8'
  );
  assert.match(managementStyles, /hub-students-referral-chip-line/);
  assert.match(managementStyles, /studentFileTimeline\/partials\/styles/);
  assert.match(timelineStylesPartial, /hub-students-timeline-month-marker/);
  assert.match(timelineStylesPartial, /hub-students-timeline-elbow-corner/);
  assert.match(timelineStylesPartial, /--elbow-w/);
  assert.match(timelineStylesPartial, /hub-students-timeline-event-date/);
  assert.match(timelineStylesPartial, /hub-students-timeline-track-scroll--zoomed/);
  assert.match(timelineModalsPartial, /hubStudentsTimelineRangeSync/);
  assert.match(timelineModalsPartial, /id="hubStudentsTimelineModal"/);
  assert.match(timelineModalsPartial, /id="hubStudentsTimelineLoadModal"/);
  assert.match(timelineModalsPartial, /hub-students-timeline-load-dialog/);
  assert.match(timelineStylesPartial, /hub-students-timeline-source-row/);
  assert.match(timelineStylesPartial, /hub-students-timeline-type--enrollment/);
  assert.match(managementStyles, /hub-students-onhold-list/);
  assert.match(timelineModalsPartial, /id="hubStudentsTimelineSourceList"/);
  assert.match(timelineModalsPartial, /id="hubStudentsTimelineLegend"/);
  assert.match(timelineModalsPartial, /data-timeline-source="clb"/);
  assert.match(timelineModalsPartial, /data-timeline-layer="month-markers"/);
  assert.match(studentFileTimelineClient, /hubStudentsSetTimelineMonthMarkersVisible/);
  assert.match(timelineModalsPartial, /hubStudentsTimelineChangeFilters/);
  assert.match(timelineStylesPartial, /hub-students-timeline-filters-btn/);
  assert.match(timelineModalsPartial, /id="hubStudentsTimelineLoadStatus"/);
  assert.match(studentFileTimelineClient, /hubStudentsOpenTimelineLoadModal/);
  assert.match(studentFileTimelineClient, /timeline\/load-options/);
  assert.match(studentFileTimelineClient, /sources\.join/);
  assert.match(studentFileTimelineClient, /hubStudentsFilterTimelineEventsByVisibility/);
  assert.match(studentFileTimelineClient, /hub-students-timeline-source-row/);
  assert.match(studentFileTimelineClient, /hubStudentsTimelineSourceTypeClass/);
  assert.match(studentFileTimelineClient, /hubStudentsUpdateTimelineAxisProgress/);
  assert.match(managementModals, /studentReferralLinksModal/);
  assert.match(managementModals, /referralQuickCreateModal/);
  assert.match(managementModals, /modal_GenericPicker/);
  assert.match(studentManagementView, /schoolReferralQuickCreate\.js/);
  assert.match(studentManagementScript, /hubStudentsBuildAttendanceReportUrl/);
  assert.match(studentManagementScript, /HUB_STUDENTS_EMBED_QUERY/);
  assert.match(studentManagementScript, /smEmbed/);
  assert.match(studentManagementScript, /hubStudentsWithEmbedParams/);
  assert.match(studentFileTimelineClient, /hubStudentsRenderTimelineSpan/);
  assert.match(studentFileTimelineClient, /hub-students-timeline-span/);
  assert.match(timelineModalsPartial, /hubStudentsTimelineViewport/);
  assert.match(timelineModalsPartial, /hub-students-timeline-viewport-handle--start/);
  assert.match(studentFileTimelineClient, /hubStudentsTimelineViewRange/);
  assert.match(studentFileTimelineClient, /hubStudentsTimelineEventInView/);
  assert.match(studentFileTimelineClient, /hubStudentsSyncTimelineViewportUi/);
  assert.match(studentFileTimelineClient, /hubStudentsCommitTimelineViewport/);
  assert.match(timelineStylesPartial, /hub-students-timeline-viewport-shade/);
  assert.match(timelineModalsPartial, /Axis handles/);
  assert.match(timelineModalsPartial, /hubStudentsTimelineViewportReset/);
  assert.match(studentFileTimelineClient, /hubStudentsResetTimelineViewportToLoaded/);
  assert.match(studentFileTimelineClient, /viewportDragFullAxis/);
  assert.match(studentFileTimelineClient, /enrollment_on_hold_embed/);
  assert.match(timelineStylesPartial, /hub-students-timeline-type--on-hold/);
  assert.match(studentFileTimelineService, /class_enrollment_on_hold/);
  assert.match(directoryService, /enrollmentHoldPeriods/);
  const academicOverviewService = fs.readFileSync(
    path.join(ROOT, 'MVC', 'services', 'school', 'studentAcademicOverviewService.js'),
    'utf8'
  );
  assert.match(academicOverviewService, /buildEnrollmentOnHoldDeepLinkUrl/);
  assert.match(academicOverviewService, /enrollmentHoldPeriods/);
  assert.match(studentManagementScript, /hubStudentsBuildSessionCasesUrl/);
  assert.match(studentManagementScript, /hubStudentsEmbedFrame/);
  assert.match(studentManagementView, /schoolDateRangeShortcuts\.js/);
  assert.match(managementModals, /id="hubStudentsDateRangeModal"/);
  assert.match(managementModals, /id="hubStudentsEmbedModal"/);
  assert.match(managementStyles, /#hubStudentsReportsModal[\s\S]*z-index:\s*1065/);
  assert.match(timelineStylesPartial, /#hubStudentsTimelineModal\.hub-students-timeline-modal[\s\S]*z-index:\s*1055/);
  assert.match(managementStyles, /hub-students-embed-dim/);
  assert.match(managementStyles, /--sections-page-max-width[\s\S]*\* 1\.1/);
  assert.match(studentManagementScript, /hub-students-embed-dim/);
  assert.match(managementModals, /id="hubStudentsReportsModal"/);
  assert.match(managementModals, /hub-students-reports-dialog/);
  assert.match(studentManagementScript, /data-hub-students-embed-open/);
  assert.match(studentManagementScript, /hubStudentsSideBtnEmbed/);
  assert.match(managementStyles, /hub-students-reports-dialog/);
  assert.match(managementModals, /id="hubStudentsReportsList"/);
  assert.match(studentManagementScript, /hubStudentsOpenReportsModal/);
  assert.match(studentManagementScript, /hubStudentsBuildReportInstanceV2EmbedUrl/);
  assert.match(studentFileTimelineClient, /report_instance_v2/);
  assert.match(studentManagementScript, /edit-v2/);
  assert.match(studentManagementScript, /report-instances/);
  assert.match(studentFileTimelineService, /kind: 'report_instance_v2'/);
  assert.match(reportController, /embedRenderLocals\(req, renderContext\)/);
  assert.match(managementModals, /id="hubStudentsEmbedFrame"/);
  assert.match(managementModals, /data-hub-students-range-token="year"/);
  assert.match(managementModals, /data-hub-students-range-token="last-6-months"/);
  assert.match(studentManagementScript, /hubStudentsPriorMonthsRange/);
});

test('report hub no longer exposes Students segment', () => {
  assert.doesNotMatch(reportHubView, /data-hub-workspace-section="students"/);
  assert.doesNotMatch(reportHubView, /const hubReportSectionCount = 5 \+/);
  assert.match(reportHubView, /const hubReportSectionCount = 7 \+/);
  assert.match(reportHubView, /data-hub-workspace-section="student-contact-info"/);
  assert.match(reportHubService, /key === 'student-contact-info'/);
  assert.doesNotMatch(reportHubView, /HUB_STUDENTS_MIN_SEARCH/);
});

test('student management routes and controller are registered', () => {
  assert.match(mainRoute, /\/student-management/);
  assert.match(managementRoutes, /SECTIONS\.SCHOOL_STUDENT_MANAGEMENT/);
  assert.match(managementRoutes, /\/api\/students\/search/);
  assert.match(managementRoutes, /\/api\/students\/summary/);
  assert.match(managementRoutes, /\/api\/students\/:studentId\/profile/);
  assert.match(managementRoutes, /\/api\/students\/:studentId\/timeline\/load-options/);
  assert.match(managementRoutes, /\/api\/students\/:studentId\/timeline/);
  assert.match(managementRoutes, /\/api\/students\/:studentId\/report-instances/);
  assert.match(managementController, /getHubStudentTimelineLoadOptions/);
  assert.match(managementController, /getHubStudentTimeline/);
  assert.match(managementController, /studentFileTimelineController/);
  assert.match(managementController, /exports\.getHubStudentReportInstances/);
  assert.match(managementController, /listStudentReportInstancesForForm/);
  assert.match(managementController, /exports\.showStudentManagementPage/);
  assert.match(managementController, /school\/studentManagement/);
  assert.doesNotMatch(reportHubRoutes, /\/api\/students\/search/);
  assert.doesNotMatch(reportHubService, /key === 'students'/);
});

test('package manifest declares SCHOOL_STUDENT_MANAGEMENT section', () => {
  const section = (manifest.sections || []).find((row) => row.name === 'SCHOOL_STUDENT_MANAGEMENT');
  assert.ok(section, 'section should exist in manifest');
  assert.equal(section.id, '445587');
  assert.equal(section.homeURL, '/school/student-management');
  const school = (manifest.sections || []).find((row) => row.name === 'SCHOOL');
  assert.ok((school.subsections || []).some((row) => row.id === '445587'));
  assert.ok((manifest.dashboardEntries || []).some((row) => row.href === '/school/student-management'));
});

test('student directory service enforces minimum search length constant', () => {
  assert.equal(reportHubStudentDirectoryService.MIN_SEARCH_LENGTH, 3);
});

test('student directory service classifies gender buckets for population summary', () => {
  assert.equal(reportHubStudentDirectoryService.classifyHubStudentGender('female'), 'female');
  assert.equal(reportHubStudentDirectoryService.classifyHubStudentGender('Male'), 'male');
  assert.equal(reportHubStudentDirectoryService.classifyHubStudentGender('other'), 'other');
  assert.equal(reportHubStudentDirectoryService.classifyHubStudentGender('unknown'), 'unknown');
  assert.equal(reportHubStudentDirectoryService.classifyHubStudentGender('unspecified'), 'unknown');
});
