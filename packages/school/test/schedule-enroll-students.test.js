const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const repoRoot = path.join(root, '..', '..');
const {
  readPersonScheduleAdminBundle,
  readPersonScheduleSelfBundle
} = require('./helpers/scheduleViewerSource');
const scheduleEnrollStudentsService = require('../MVC/services/school/scheduleEnrollStudentsService');
const schoolDataService = require('../MVC/services/school/schoolDataService');
const classEnrollmentPeriodService = require('../MVC/services/school/classEnrollmentPeriodService');
const schoolRepositories = require('../MVC/repositories/school');

function read(relPath) {
  return fs.readFileSync(path.join(root, relPath), 'utf8');
}

test('schedule routes expose schedule viewer session refresh endpoint', () => {
  const routeSource = read('MVC/routes/scheduleRoutes.js');
  assert.match(routeSource, /\/api\/schedule-viewer\/refresh-sessions/);
  assert.match(routeSource, /postScheduleViewerRefreshSessions/);
});

test('schedule routes expose enroll-students API endpoints', () => {
  const routeSource = read('MVC/routes/scheduleRoutes.js');
  assert.match(routeSource, /\/api\/enroll-students\/program-choices/);
  assert.match(routeSource, /getEnrollStudentsProgramChoices/);
  assert.match(routeSource, /\/api\/enroll-students\/prepare/);
  assert.match(routeSource, /postEnrollStudentsPrepare/);
  assert.match(routeSource, /\/api\/enroll-students\/session-capacity-check/);
  assert.match(routeSource, /\/api\/enroll-students\/student-picker-exclusions/);
  assert.match(routeSource, /\/api\/enroll-students\/program-registrations/);
  assert.match(routeSource, /\/api\/enroll-students\/program-registrations\/finalize/);
  assert.match(routeSource, /\/api\/enroll-students\/program-registrations\/auto-ensure/);
  assert.match(routeSource, /postEnrollStudentsProgramRegistrationsAutoEnsure/);
  assert.match(
    routeSource,
    /\/api\/enroll-students\/program-registrations'[\s\S]*SCHOOL_PROGRAM_REGISTRATIONS,\s*OPERATIONS\.CREATE[\s\S]*requireToken:\s*false/
  );
  assert.match(
    routeSource,
    /\/api\/enroll-students\/program-registrations\/auto-ensure'[\s\S]*enrollStudentsProgramMutationActionState/
  );
  assert.match(
    routeSource,
    /\/api\/enroll-students\/program-registrations\/finalize'[\s\S]*enrollStudentsProgramMutationActionState/
  );
});

test('personSchedule loads enroll students modals and client scripts for admin viewer', () => {
  const view = readPersonScheduleAdminBundle();
  const selfView = readPersonScheduleSelfBundle();
  assert.match(view, /scheduleEnrollStudentsModals/);
  assert.match(view, /masterScheduleEnrollStudents\.js/);
  assert.match(view, /studentClaimNumbersManager\.js/);
  assert.match(view, /studentClaimNumbersModal/);
  assert.match(view, /rollingEnrollmentGroupClient\.js/);
  assert.doesNotMatch(selfView, /masterScheduleEnrollStudents\.js/);
});

test('master schedule viewer wires enroll students rail handler', () => {
  const viewer = read('public/scripts/masterScheduleViewer.js');
  const enroll = read('public/scripts/masterScheduleEnrollStudents.js');
  const staging = read('public/scripts/masterScheduleViewerStaging.js');
  const draftWork = read('public/scripts/masterScheduleDraftSaveWork.js');
  assert.match(viewer, /installMasterScheduleEnrollStudents/);
  assert.match(viewer, /bindEnrollStudentsRail/);
  assert.match(viewer, /enroll-students[\s\S]*enrollStudentsRailHandler/);
  assert.match(viewer, /bindClaimNumbersRail/);
  assert.match(viewer, /claim-numbers[\s\S]*claimNumbersRailHandler/);
  assert.match(viewer, /pendingEnrollStudentsByClassId/);
  assert.match(viewer, /resolveScheduleClassDisplayLabel/);
  assert.match(enroll, /bindEnrollStudentsRail\?\.\(startEnrollStudentsFlow\)/);
  assert.match(enroll, /resolveScheduleEnrollActionStateId/);
  assert.match(enroll, /rolling-enrollment\/execute[\s\S]*X-Action-State-Id/);
  assert.match(enroll, /bindClaimNumbersRail\?\.\(startClaimNumbersFlow\)/);
  assert.match(enroll, /startClaimNumbersFlow/);
  assert.match(enroll, /StudentClaimNumbersManager/);
  assert.match(enroll, /refreshEnrolledSessionsInView/);
  assert.match(enroll, /applyScheduleSessionChangesInView/);
  assert.match(enroll, /session-capacity-check[\s\S]*sessionMode:\s*flowState\.prepare\.sessionMode/);
  assert.match(enroll, /savedCount >= 1/);
  assert.match(enroll, /startEnrollStudentsFromClass/);
  assert.match(enroll, /ensureIntendedProgramForFlow/);
  assert.match(enroll, /intendedProgramId/);
  assert.match(enroll, /onlyShowProgramCompatible/);
  assert.match(enroll, /startFromSession/);
  assert.match(viewer, /MasterScheduleEnrollStudents\.startFromSession/);
  assert.match(enroll, /shouldQueueEnrollmentDraft/);
  assert.match(enroll, /isOneOnOnePrepareCapacity/);
  assert.match(enroll, /sessionMode\) === 'class_only'/);
  assert.match(enroll, /suppressQueueModalRender/);
  assert.match(enroll, /draftPendingOnly/);
  assert.match(draftWork, /resolvePendingEnrollmentStudentLabel/);
  assert.match(enroll, /openScheduleClassPickerForEnroll/);
  assert.match(enroll, /startFromTeacherAvailability/);
  assert.match(enroll, /prepareScheduleTeacherForAvailabilityEnroll/);
  assert.match(viewer, /prepareScheduleTeacherForAvailabilityEnroll/);
  assert.match(enroll, /hideTeacherProgramSlotAvailabilityPreservingResults/);
  assert.match(enroll, /buildStagedSessionsFromTpsaDates/);
  assert.match(enroll, /openTeacherAvailabilityTpsaStageFlow/);
  assert.match(enroll, /btn_scheduleEnrollQueueTpsaStage/);
  assert.match(viewer, /openTeacherAvailabilityTpsaStageFlow/);
  assert.match(staging, /tpsaAvailabilityDates/);
  assert.match(viewer, /linkClassOnlyPendingEnrollmentsToStagedSessions\(classId, studentId/);
  assert.match(enroll, /linkClassOnlyPendingEnrollmentsToStagedSessions\?\.\(classId, clean\(row\?\.studentId\)\)/);
  assert.match(viewer, /countActivePersonDraftSessions[\s\S]*installMasterScheduleEnrollStudents/);
  assert.doesNotMatch(enroll, /Select at least two class sessions/);
  assert.match(viewer, /applyScheduleSessionChangesInView[\s\S]*installMasterScheduleEnrollStudents/);
});

test('attach sessions reconciles sibling one-on-one enrollment marks', () => {
  const serviceSource = read('MVC/services/school/scheduleEnrollStudentsService.js');
  const alignmentSource = read('MVC/services/school/rollingEnrollmentSessionAlignmentService.js');
  const engineSource = read('MVC/services/school/rollingEnrollmentEngineService.js');
  assert.match(serviceSource, /reconcileOneOnOneSiblingSessionMarks/);
  assert.match(alignmentSource, /async function reconcileOneOnOneSiblingSessionMarks/);
  assert.match(engineSource, /reconcileSiblingOneOnOneSessionMarks/);
});

test('staging save opens draft work selection modal instead of inline commit', () => {
  const staging = read('public/scripts/masterScheduleViewerStaging.js');
  assert.match(staging, /MasterScheduleDraftSaveWork\.openSaveDraftWorkModal/);
  assert.doesNotMatch(staging, /pendingEnrollments:\s*pendingEnrollments/);
});

test('class picker supports teacher availability enroll overrides', () => {
  const staging = read('public/scripts/masterScheduleViewerStaging.js');
  const enroll = read('public/scripts/masterScheduleEnrollStudents.js');
  const pickerView = read('MVC/views/school/schedule/partials/scheduleClassPickerModal.ejs');
  const enrollModals = read('MVC/views/school/schedule/partials/scheduleEnrollStudentsModals.ejs');
  assert.match(staging, /instructorPersonId/);
  assert.match(staging, /requiredProgramId/);
  assert.match(staging, /if \(!terms\.length && !ids\.length\) return false/);
  assert.match(read('MVC/controllers/school/scheduleController.js'), /allowedProgramIds/);
  assert.match(staging, /schedule-class-picker-item--disabled/);
  assert.match(staging, /allowedProgramTerms/);
  assert.match(staging, /pickerIdsEqual/);
  assert.match(staging, /requireLoadedSchedule/);
  assert.match(staging, /allowCreateClass/);
  assert.match(staging, /openTeacherAvailabilityStagedReview/);
  assert.match(pickerView, /btn_scheduleClassPickerCreateClass/);
  assert.match(enrollModals, /btn_scheduleEnrollQueueTpsaStage/);
  assert.match(enrollModals, /btn_scheduleEnrollQueueTpsaSaveDraft/);
  assert.match(enrollModals, /btn_scheduleEnrollQueueTpsaCreateSessions/);
  assert.match(enroll, /tpsaCreateSessionsForEnrollments/);
  assert.match(enroll, /confirmDiscardTpsaEnrollQueue/);
  assert.match(enroll, /forceExecute/);
  assert.match(enroll, /precheckStagedSessionsBeforeTpsaGroupSave/);
  assert.match(staging, /enrollmentStartDate/);
  assert.match(staging, /allowEmptyStartTime/);
  assert.match(staging, /confirmTpsaStageDismissFromEnrollQueue/);
  const stageModal = read('public/scripts/sessionEnrollmentStageModal.js');
  assert.match(stageModal, /onDismissConfirm/);
  assert.doesNotMatch(enroll, /buildStagedSessionsFromTpsaDates[\s\S]*'09:00'/);
});

test('staged save orchestration is wired for admin master schedule', () => {
  const viewer = read('public/scripts/masterScheduleViewer.js');
  const personSchedule = readPersonScheduleAdminBundle();
  const draftWork = read('public/scripts/masterScheduleDraftSaveWork.js');
  const orchestrator = read('public/scripts/masterScheduleDraftSaveOrchestrator.js');
  const modal = read('MVC/views/school/schedule/partials/scheduleSaveDraftWorkModal.ejs');
  const routeSource = read('MVC/routes/scheduleRoutes.js');
  const clientConfig = read('MVC/services/school/masterScheduleViewerClientConfig.js');
  assert.match(personSchedule, /scheduleSaveDraftWorkModal/);
  assert.match(personSchedule, /masterScheduleDraftSaveWork\.js/);
  assert.match(personSchedule, /masterScheduleDraftSaveOrchestrator\.js/);
  assert.match(viewer, /MasterScheduleDraftSaveOrchestrator\.install/);
  assert.match(viewer, /MasterScheduleDraftSaveWork\.install/);
  assert.match(viewer, /SCHEDULE_COMMIT_STAGED_PRECHECK_API/);
  assert.match(draftWork, /canSelectEnrollmentRow/);
  assert.match(draftWork, /openSaveDraftWorkModal/);
  assert.match(orchestrator, /runSelectedDraftSave/);
  assert.match(orchestrator, /resolveClassWorkLabel/);
  assert.match(orchestrator, /formatStudentScheduleConflictTableHtml/);
  assert.match(orchestrator, /resolvePipelineErrorModalSize/);
  assert.match(
    fs.readFileSync(path.join(repoRoot, 'MVC/views/partials/modal.ejs'), 'utf8'),
    /size === "xl"/
  );
  assert.match(orchestrator, /<p class="mb-2"><strong>\$\{escapeHtml\(stepLabel\)\}<\/strong>/);
  assert.match(read('MVC/services/school/scheduleEnrollStudentsService.js'), /const conflicts = Array\.isArray\(row\?\.conflicts\)/);
  assert.match(orchestrator, /global\.location\.reload/);
  assert.match(modal, /btn_scheduleSaveDraftWorkApply/);
  assert.match(modal, /schedule-save-draft-work-modal/);
  assert.match(draftWork, /buildStagedSessionsCalendarHtmlFromSessions/);
  assert.match(draftWork, /buildStagedSessionsCalendarHtml/);
  assert.match(draftWork, /h targeted/);
  assert.match(draftWork, /draft-save-cal-grid/);
  assert.match(draftWork, /data-staged-session-ids/);
  assert.doesNotMatch(draftWork, /js-draft-save-session/);
  const pkgAdminCss = read('public/styles/schedule-viewer-admin.css');
  const servedAdminCss = fs.readFileSync(path.join(repoRoot, 'public/styles/schedule-viewer-admin.css'), 'utf8');
  assert.match(pkgAdminCss, /draft-save-cal-grid/);
  assert.match(pkgAdminCss, /rolling-claim-actions/);
  assert.equal(pkgAdminCss, servedAdminCss);
  assert.match(draftWork, /draft-save-enrollment-summary-line1/);
  assert.match(draftWork, /js-draft-save-enrollment-remove/);
  assert.match(draftWork, /draftSaveWorkClassAccordion/);
  assert.match(routeSource, /\/api\/commit-staged-sessions\/precheck/);
  assert.match(routeSource, /postCommitStagedSessionsPrecheck/);
  assert.match(routeSource, /\/api\/enroll-students\/validate-pending-commit/);
  assert.match(routeSource, /\/api\/enroll-students\/execute-pending-commit/);
  assert.match(clientConfig, /commitStagedSessionsPrecheck/);
  assert.match(clientConfig, /validatePendingEnrollmentsCommit/);
});

test('parseSessionsFromBody accepts a single session', () => {
  const parsed = scheduleEnrollStudentsService.parseSessionsFromBody({
    sessionMode: 'saved',
    sessions: [{ classId: 'C1', sessionId: 'S1', date: '2026-04-01' }]
  });
  assert.equal(parsed.sessionMode, 'saved');
  assert.equal(parsed.sessions.length, 1);
});

test('parseSessionsFromBody accepts class_only with empty sessions', () => {
  const parsed = scheduleEnrollStudentsService.parseSessionsFromBody({
    sessionMode: 'class_only',
    sessions: []
  });
  assert.equal(parsed.sessionMode, 'class_only');
  assert.equal(parsed.sessions.length, 0);
});

test('schedule routes expose class-first enroll student endpoints', () => {
  const routeSource = read('MVC/routes/scheduleRoutes.js');
  assert.match(routeSource, /\/api\/enroll-students\/one-on-one-staging-eval/);
  assert.match(routeSource, /postEnrollStudentsOneOnOneStagingEval/);
  assert.match(routeSource, /\/api\/enroll-students\/attach-sessions/);
  assert.match(routeSource, /postEnrollStudentsAttachSessions/);
});

test('summarizeSessionWindow returns first and last dates', () => {
  const window = scheduleEnrollStudentsService.summarizeSessionWindow([
    { date: '2026-04-10' },
    { date: '2026-04-02' },
    { date: '2026-04-05' }
  ]);
  assert.equal(window.startDate, '2026-04-02');
  assert.equal(window.endDate, '2026-04-10');
  assert.equal(window.sessionCount, 3);
});

test('sumSelectedSessionDurationHours totals session durations from times', () => {
  const total = scheduleEnrollStudentsService.sumSelectedSessionDurationHours([
    { start: '09:00', end: '10:30' },
    { start: '14:00', end: '15:00' }
  ]);
  assert.equal(total, 2.5);
});

test('resolveFirstSessionDateForPendingEntry falls back to selectedSessions after id rewrite', async () => {
  const originalGetSessions = schoolDataService.getClassSessions;
  schoolDataService.getClassSessions = async () => ([
    { sessionId: 'SES-271684-0001', date: '2026-04-01', startTime: '09:00', endTime: '10:00' },
    { sessionId: 'SES-271684-0002', date: '2026-04-02', startTime: '09:00', endTime: '10:00' }
  ]);
  try {
    const date = await scheduleEnrollStudentsService.resolveFirstSessionDateForPendingEntry(
      { id: 'CLASS/1' },
      {
        studentId: 'STU/1',
        selectedSessionIds: ['DRAFT_1', 'DRAFT_2'],
        selectedSessions: [
          { sessionId: 'DRAFT_1', date: '2026-04-01', start: '09:00', end: '10:00' },
          { sessionId: 'DRAFT_2', date: '2026-04-02', start: '09:00', end: '10:00' }
        ]
      },
      { id: 'USER-1' }
    );
    assert.equal(date, '2026-04-01');
    const resolved = await scheduleEnrollStudentsService.resolvePersistedSessionsForPendingEntry(
      { id: 'CLASS/1' },
      {
        selectedSessionIds: ['DRAFT_1', 'DRAFT_2'],
        selectedSessions: [
          { sessionId: 'DRAFT_1', date: '2026-04-01', start: '09:00', end: '10:00' },
          { sessionId: 'DRAFT_2', date: '2026-04-02', start: '09:00', end: '10:00' }
        ]
      },
      { id: 'USER-1' }
    );
    assert.deepEqual(resolved.remappedSessionIds, ['DRAFT_1', 'DRAFT_2']);
  } finally {
    schoolDataService.getClassSessions = originalGetSessions;
  }
});

test('resolvePersistedSessionsForPendingEntry keeps new draft ids when a slot already has another session', async () => {
  const originalGetSessions = schoolDataService.getClassSessions;
  schoolDataService.getClassSessions = async () => ([
    { sessionId: 'SES_EXISTING_A', date: '2026-06-03', startTime: '09:00', endTime: '12:00' },
    { sessionId: 'SES_EXISTING_B', date: '2026-06-05', startTime: '09:00', endTime: '12:00' },
    { sessionId: 'SES_NEW_WED', date: '2026-06-03', startTime: '09:00', endTime: '12:00' },
    { sessionId: 'SES_NEW_FRI', date: '2026-06-05', startTime: '09:00', endTime: '12:00' }
  ]);
  try {
    const resolved = await scheduleEnrollStudentsService.resolvePersistedSessionsForPendingEntry(
      { id: 'CLASS/1' },
      {
        selectedSessionIds: ['DRAFT_WED', 'DRAFT_FRI'],
        selectedSessions: [
          { sessionId: 'DRAFT_WED', date: '2026-06-03', start: '09:00', end: '12:00' },
          { sessionId: 'DRAFT_FRI', date: '2026-06-05', start: '09:00', end: '12:00' }
        ]
      },
      { id: 'USER-1' }
    );
    assert.deepEqual(resolved.remappedSessionIds, ['DRAFT_WED', 'DRAFT_FRI']);
  } finally {
    schoolDataService.getClassSessions = originalGetSessions;
  }
});

test('buildEngineRawRequestFromPendingEntry uses staged create ids for one-on-one unmarks', async () => {
  const originalGetSessions = schoolDataService.getClassSessions;
  schoolDataService.getClassSessions = async () => ([
    { sessionId: 'SES_OCCUPIED', date: '2026-06-03', startTime: '09:00', endTime: '12:00' }
  ]);
  try {
    const classData = { id: 'CLASS/1', registrationMode: 'rolling', maxCapacity: 1, enrollment: { maxCapacity: 1 } };
    const raw = await scheduleEnrollStudentsService.buildEngineRawRequestFromPendingEntry(
      'CLASS/1',
      {
        studentId: 'STU/3',
        selectedSessionIds: ['SES_OCCUPIED'],
        selectedSessions: [{
          sessionId: 'DRAFT_WED',
          date: '2026-06-03',
          start: '09:00',
          end: '12:00'
        }]
      },
      {
        classData,
        reqUser: { id: 'USER-1' },
        pendingStagedSessions: [{
          sessionId: 'DRAFT_WED',
          date: '2026-06-03',
          startTime: '09:00',
          endTime: '12:00'
        }]
      }
    );
    assert.deepEqual(raw.unmarkSessionIds, ['DRAFT_WED']);
    assert.equal(raw.sessionsToCreate?.length, 1);
  } finally {
    schoolDataService.getClassSessions = originalGetSessions;
  }
});

test('validatePendingEnrollmentsClassEnrollment skips DB session lookup for pending staged sessions', async () => {
  const scheduleSessionContextService = require('../MVC/services/school/scheduleSessionContextService');
  const sessionStatusPolicyService = require('../MVC/services/school/sessionStatusPolicyService');
  const originalGetSessions = schoolDataService.getClassSessions;
  const originalBuild = scheduleSessionContextService.buildSessionEnrollmentList;
  const originalStatusMap = sessionStatusPolicyService.getStatusMap;
  schoolDataService.getClassSessions = async () => [];
  sessionStatusPolicyService.getStatusMap = async () => new Map([
    ['scheduled', { code: 'scheduled', countable: true }]
  ]);
  scheduleSessionContextService.buildSessionEnrollmentList = async () => {
    throw new Error('Session not found.');
  };
  const classData = {
    id: 'CLASS/1',
    orgId: 'ORG-1',
    registrationMode: 'rolling',
    enrollment: { maxCapacity: 1 },
    maxCapacity: 1
  };
  const pendingStagedSessions = [{
    sessionId: 'DRAFT-1',
    date: '2027-01-04',
    startTime: '09:00',
    endTime: '10:00'
  }];
  try {
    const result = await scheduleEnrollStudentsService.validatePendingEnrollmentsClassEnrollment({
      classData,
      pendingEnrollments: [{
        studentId: 'STU/1',
        studentLabel: 'Student One',
        startDate: '2027-01-04',
        selectedSessionIds: ['DRAFT-1'],
        selectedSessions: [{
          sessionId: 'DRAFT-1',
          date: '2027-01-04',
          start: '09:00',
          end: '10:00'
        }],
        enrollmentMode: 'date_window',
        status: 'active',
        funderType: 'self',
        funderId: 'self'
      }],
      reqUser: { id: 'USER-1', activeOrgId: 'ORG-1' },
      accessContext: {},
      pendingStagedSessions
    });
    assert.equal(result.ok, true, JSON.stringify(result.issues));
  } finally {
    schoolDataService.getClassSessions = originalGetSessions;
    scheduleSessionContextService.buildSessionEnrollmentList = originalBuild;
    sessionStatusPolicyService.getStatusMap = originalStatusMap;
  }
});

test('checkOneOnOneSessionOccupancy skips persisted lookup for staged sessions', async () => {
  const scheduleSessionContextService = require('../MVC/services/school/scheduleSessionContextService');
  const originalBuild = scheduleSessionContextService.buildSessionEnrollmentList;
  scheduleSessionContextService.buildSessionEnrollmentList = async () => {
    throw new Error('Session not found.');
  };
  try {
    const classData = { id: 'CLASS/1', registrationMode: 'rolling', maxCapacity: 1 };
    const result = await scheduleEnrollStudentsService.checkOneOnOneSessionOccupancy({
      classData,
      sessionMode: 'staged',
      sessions: [
        { sessionId: 'STAGED/1', date: '2026-04-01', start: '09:00', end: '10:00' },
        { sessionId: 'STAGED/2', date: '2026-04-02', start: '09:00', end: '10:00' }
      ],
      reqUser: { id: 'USER-1' }
    });
    assert.equal(result.blocked, false);
    assert.deepEqual(result.conflicts, []);
  } finally {
    scheduleSessionContextService.buildSessionEnrollmentList = originalBuild;
  }
});

test('prepareEnrollStudents accepts a single selected session', async () => {
  const originalGet = schoolDataService.getDataById;
  const originalFetch = schoolDataService.fetchAllData;
  schoolDataService.getDataById = async (entityType) => {
    if (entityType === 'classes') {
      return {
        id: 'CLASS/1',
        orgId: 'ORG-1',
        registrationMode: 'rolling',
        name: 'Rolling',
        enrollment: { cycleStartDate: '2026-01-01', cycleEndDate: '2026-12-31' }
      };
    }
    return null;
  };
  schoolDataService.fetchAllData = async () => [];
  try {
    const payload = await scheduleEnrollStudentsService.prepareEnrollStudents({
      sessionMode: 'saved',
      sessions: [
        { classId: 'CLASS/1', sessionId: 'SES/1', date: '2026-04-01', start: '09:00', end: '10:00' }
      ],
      reqUser: { id: 'USER-1', activeOrgId: 'ORG-1' },
      accessContext: {}
    });
    assert.equal(payload.sessionCount, 1);
    assert.equal(payload.startDate, '2026-04-01');
    assert.equal(payload.endDate, '2026-04-01');
  } finally {
    schoolDataService.getDataById = originalGet;
    schoolDataService.fetchAllData = originalFetch;
  }
});

test('prepareEnrollStudents class_only returns metadata without sessions', async () => {
  const originalGet = schoolDataService.getDataById;
  const originalFetch = schoolDataService.fetchAllData;
  schoolDataService.getDataById = async (entityType) => {
    if (entityType === 'classes') {
      return {
        id: 'CLASS/1',
        orgId: 'ORG-1',
        registrationMode: 'rolling',
        name: 'Group rolling',
        maxCapacity: 10,
        enrollment: { cycleStartDate: '2026-01-01', cycleEndDate: '2026-12-31' }
      };
    }
    return null;
  };
  schoolDataService.fetchAllData = async () => [];
  try {
    const payload = await scheduleEnrollStudentsService.prepareEnrollStudents({
      classId: 'CLASS/1',
      sessionMode: 'class_only',
      sessions: [],
      startDate: '2026-04-01',
      endDate: '2026-04-30',
      reqUser: { id: 'USER-1', activeOrgId: 'ORG-1' },
      accessContext: {}
    });
    assert.equal(payload.sessionMode, 'class_only');
    assert.equal(payload.sessionCount, 0);
    assert.equal(payload.sessions.length, 0);
    assert.equal(payload.multiselectStudents, true);
    assert.equal(payload.startDate, '2026-04-01');
    assert.equal(payload.endDate, '2026-04-30');
  } finally {
    schoolDataService.getDataById = originalGet;
    schoolDataService.fetchAllData = originalFetch;
  }
});

test('prepareEnrollStudents class_only sets single-student for one-on-one class', async () => {
  const originalGet = schoolDataService.getDataById;
  const originalFetch = schoolDataService.fetchAllData;
  schoolDataService.getDataById = async (entityType) => {
    if (entityType === 'classes') {
      return {
        id: 'CLASS/OO',
        orgId: 'ORG-1',
        registrationMode: 'rolling',
        name: '1:1 rolling',
        maxCapacity: 1,
        sessionCapacityType: 'one_on_one',
        enrollment: { cycleStartDate: '2026-01-01', cycleEndDate: '2026-12-31' }
      };
    }
    return null;
  };
  schoolDataService.fetchAllData = async () => [];
  try {
    const payload = await scheduleEnrollStudentsService.prepareEnrollStudents({
      classId: 'CLASS/OO',
      sessionMode: 'class_only',
      sessions: [],
      startDate: '2026-04-01',
      endDate: '2026-04-30',
      reqUser: { id: 'USER-1', activeOrgId: 'ORG-1' },
      accessContext: {}
    });
    assert.equal(payload.multiselectStudents, false);
    assert.equal(payload.sessionCapacityType, 'one_on_one');
  } finally {
    schoolDataService.getDataById = originalGet;
    schoolDataService.fetchAllData = originalFetch;
  }
});

test('evaluateOneOnOnePostEnrollStaging needs staging when no sessions in range', async () => {
  const originalGet = schoolDataService.getDataById;
  const originalSessions = schoolDataService.getClassSessions;
  schoolDataService.getDataById = async (entityType) => {
    if (entityType === 'classes') {
      return {
        id: 'CLASS/OO',
        orgId: 'ORG-1',
        registrationMode: 'rolling',
        maxCapacity: 1,
        sessionCapacityType: 'one_on_one'
      };
    }
    return null;
  };
  schoolDataService.getClassSessions = async () => [];
  try {
    const result = await scheduleEnrollStudentsService.evaluateOneOnOnePostEnrollStaging({
      classId: 'CLASS/OO',
      studentId: 'STU/1',
      startDate: '2026-04-01',
      endDate: '2026-04-30',
      targetHours: 2,
      reqUser: { id: 'USER-1', activeOrgId: 'ORG-1' },
      accessContext: {}
    });
    assert.equal(result.needsStaging, true);
    assert.equal(result.reason, 'no_sessions');
  } finally {
    schoolDataService.getDataById = originalGet;
    schoolDataService.getClassSessions = originalSessions;
  }
});

test('prepareEnrollStudents rejects non-rolling class', async () => {
  const original = schoolDataService.getDataById;
  schoolDataService.getDataById = async (entityType) => {
    if (entityType === 'classes') {
      return { id: 'CLASS/1', orgId: 'ORG-1', registrationMode: 'term_based', name: 'Term class' };
    }
    return null;
  };
  try {
    await assert.rejects(
      () => scheduleEnrollStudentsService.prepareEnrollStudents({
        sessionMode: 'saved',
        sessions: [
          { classId: 'CLASS/1', sessionId: 'SES/1', date: '2026-04-01' },
          { classId: 'CLASS/1', sessionId: 'SES/2', date: '2026-04-02' }
        ],
        reqUser: { id: 'USER-1', activeOrgId: 'ORG-1' },
        accessContext: {}
      }),
      /rolling enrollment/i
    );
  } finally {
    schoolDataService.getDataById = original;
  }
});

test('prepareEnrollStudents rejects mixed class ids', async () => {
  const original = schoolDataService.getDataById;
  schoolDataService.getDataById = async (entityType, id) => {
    if (entityType === 'classes') {
      return { id, orgId: 'ORG-1', registrationMode: 'rolling', name: 'Rolling' };
    }
    return null;
  };
  try {
    await assert.rejects(
      () => scheduleEnrollStudentsService.prepareEnrollStudents({
        sessionMode: 'saved',
        sessions: [
          { classId: 'CLASS/1', sessionId: 'SES/1', date: '2026-04-01' },
          { classId: 'CLASS/2', sessionId: 'SES/2', date: '2026-04-02' }
        ],
        reqUser: { id: 'USER-1', activeOrgId: 'ORG-1' },
        accessContext: {}
      }),
      /one class/i
    );
  } finally {
    schoolDataService.getDataById = original;
  }
});

test('finalizeProgramRegistration rejects registration date after first session', async () => {
  const original = schoolDataService.getDataById;
  schoolDataService.getDataById = async (entityType) => {
    if (entityType === 'classes') {
      return { id: 'CLASS/1', orgId: 'ORG-1', registrationMode: 'rolling', allowedProgramTerms: [] };
    }
    if (entityType === 'students') {
      return { id: 'STU/1', orgId: 'ORG-1', name: 'Student' };
    }
    return null;
  };
  try {
    await assert.rejects(
      () => scheduleEnrollStudentsService.finalizeProgramRegistration({
        classId: 'CLASS/1',
        studentId: 'STU/1',
        programId: 'PROG/1',
        registrationDate: '2026-04-10',
        reqUser: { id: 'USER-1', activeOrgId: 'ORG-1' },
        req: { body: { firstSessionDate: '2026-04-01' } }
      }),
      /cannot be after/i
    );
  } finally {
    schoolDataService.getDataById = original;
  }
});

test('parsePendingEnrollmentsFromBody normalizes student entries', () => {
  const rows = scheduleEnrollStudentsService.parsePendingEnrollmentsFromBody({
    pendingEnrollments: [
      { studentId: 'STU/1', startDate: '2026-04-01' },
      { studentId: '', startDate: '2026-04-02' }
    ]
  });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].studentId, 'STU/1');
});

test('validatePendingEnrollmentsProgramRegistration rejects registration after first session', async () => {
  const originalGetById = schoolDataService.getDataById;
  const originalGetSessions = schoolDataService.getClassSessions;
  const originalFetch = schoolDataService.fetchData;
  const classData = {
    id: 'CLASS/1',
    orgId: 'ORG-1',
    registrationMode: 'rolling',
    allowedProgramTerms: [{ programId: 'PROG/1', programName: 'Program A' }]
  };
  schoolDataService.getDataById = async (entityType) => {
    if (entityType === 'students') {
      return { id: 'STU/1', orgId: 'ORG-1', name: 'Student One' };
    }
    return null;
  };
  schoolDataService.getClassSessions = async () => ([
    { sessionId: 'SES/1', date: '2026-04-01' },
    { sessionId: 'SES/2', date: '2026-04-08' }
  ]);
  schoolDataService.fetchData = async (entityType) => {
    if (entityType !== 'studentProgramRegistrations') return [];
    return [{
      id: 'REG/1',
      orgId: 'ORG-1',
      programId: 'PROG/1',
      status: 'registered',
      registrationDate: '2026-04-10'
    }];
  };
  try {
    const result = await scheduleEnrollStudentsService.validatePendingEnrollmentsProgramRegistration({
      classData,
      pendingEnrollments: [{
        studentId: 'STU/1',
        studentLabel: 'Student One',
        selectedSessionIds: ['SES/1', 'SES/2']
      }],
      reqUser: { id: 'USER-1', activeOrgId: 'ORG-1' },
      accessContext: {}
    });
    assert.equal(result.ok, false);
    assert.match(result.issues[0].message, /after the first selected session/i);
  } finally {
    schoolDataService.getDataById = originalGetById;
    schoolDataService.getClassSessions = originalGetSessions;
    schoolDataService.fetchData = originalFetch;
  }
});

test('validatePendingEnrollmentsProgramRegistration rejects registration outside class cycle', async () => {
  const originalGetById = schoolDataService.getDataById;
  const originalGetSessions = schoolDataService.getClassSessions;
  const originalFetch = schoolDataService.fetchData;
  const classData = {
    id: 'CLASS/1',
    orgId: 'ORG-1',
    registrationMode: 'rolling',
    cycleStartDate: '2026-01-01',
    cycleEndDate: '2026-03-31',
    allowedProgramTerms: [{ programId: 'PROG/1', programName: 'Program A' }]
  };
  schoolDataService.getDataById = async (entityType) => {
    if (entityType === 'students') {
      return { id: 'STU/1', orgId: 'ORG-1', name: 'Student One' };
    }
    return null;
  };
  schoolDataService.getClassSessions = async () => [];
  schoolDataService.fetchData = async (entityType) => {
    if (entityType !== 'studentProgramRegistrations') return [];
    return [{
      id: 'REG/1',
      orgId: 'ORG-1',
      programId: 'PROG/1',
      status: 'registered',
      registrationDate: '2026-07-01'
    }];
  };
  try {
    const result = await scheduleEnrollStudentsService.validatePendingEnrollmentsProgramRegistration({
      classData,
      pendingEnrollments: [{
        studentId: 'STU/1',
        studentLabel: 'Student One',
        selectedSessions: [{ date: '2026-04-01', start: '09:00', end: '10:00' }]
      }],
      reqUser: { id: 'USER-1', activeOrgId: 'ORG-1' },
      accessContext: {}
    });
    assert.equal(result.ok, false);
    assert.match(result.issues[0].message, /after the class cycle end/i);
    assert.equal(result.issues[0].code, 'program_registration_outside_cycle');
    assert.equal(result.issues[0].details.registrationDate, '2026-07-01');
    assert.equal(result.issues[0].details.classCycleEndDate, '2026-03-31');
    assert.ok(Array.isArray(result.issues[0].requiredActions) && result.issues[0].requiredActions.length);
  } finally {
    schoolDataService.getDataById = originalGetById;
    schoolDataService.getClassSessions = originalGetSessions;
    schoolDataService.fetchData = originalFetch;
  }
});

test('validatePendingEnrollmentsProgramRegistration passes when registration is on or before first session', async () => {
  const originalGetById = schoolDataService.getDataById;
  const originalGetSessions = schoolDataService.getClassSessions;
  const originalFetch = schoolDataService.fetchData;
  const classData = {
    id: 'CLASS/1',
    orgId: 'ORG-1',
    registrationMode: 'rolling',
    allowedProgramTerms: [{ programId: 'PROG/1', programName: 'Program A' }]
  };
  schoolDataService.getDataById = async (entityType) => {
    if (entityType === 'students') {
      return { id: 'STU/1', orgId: 'ORG-1', name: 'Student One' };
    }
    return null;
  };
  schoolDataService.getClassSessions = async () => ([
    { sessionId: 'SES/1', date: '2026-04-05' }
  ]);
  schoolDataService.fetchData = async (entityType) => {
    if (entityType !== 'studentProgramRegistrations') return [];
    return [{
      id: 'REG/1',
      orgId: 'ORG-1',
      programId: 'PROG/1',
      status: 'registered',
      registrationDate: '2026-04-01'
    }];
  };
  try {
    const result = await scheduleEnrollStudentsService.validatePendingEnrollmentsProgramRegistration({
      classData,
      pendingEnrollments: [{
        studentId: 'STU/1',
        studentLabel: 'Student One',
        selectedSessionIds: ['SES/1']
      }],
      reqUser: { id: 'USER-1', activeOrgId: 'ORG-1' },
      accessContext: {}
    });
    assert.equal(result.ok, true);
    assert.deepEqual(result.issues, []);
  } finally {
    schoolDataService.getDataById = originalGetById;
    schoolDataService.getClassSessions = originalGetSessions;
    schoolDataService.fetchData = originalFetch;
  }
});

test('rollingEnrollmentGroupClient builds session_cap payload', () => {
  const client = require('../public/scripts/rollingEnrollmentGroupClient.js');
  const payload = client.buildGroupEnginePayload('CLASS/1', 'STU/1', {
    startDate: '2026-04-01',
    endDate: '2026-04-30',
    targetSessionCount: '3',
    sessionCapacityType: 'group',
    status: 'active',
    funderType: 'self',
    funderId: 'self'
  });
  assert.equal(payload.classId, 'CLASS/1');
  assert.equal(payload.enrollmentMode, 'session_cap');
  assert.equal(payload.targetSessionCount, 3);
  assert.equal(payload.students[0].studentId, 'STU/1');
});

test('rollingEnrollmentGroupClient builds master schedule hour_cap settings from selected sessions', () => {
  const client = require('../public/scripts/rollingEnrollmentGroupClient.js');
  assert.equal(client.sumSelectedSessionHours([
    { start: '09:00', end: '10:00' },
    { start: '11:00', end: '12:30' }
  ]), 2.5);
  const settings = client.buildMasterScheduleEnrollmentSettings({
    startDate: '2026-04-01',
    endDate: '2026-04-30',
    sessionCapacityType: 'group',
    sessions: [
      { start: '09:00', end: '10:00' },
      { start: '11:00', end: '12:00' }
    ]
  });
  assert.equal(settings.targetSessionCount, '');
  assert.equal(settings.targetHours, '2');
  assert.equal(settings.minTargetHours, 2);
  const payload = client.buildGroupEnginePayload('CLASS/1', 'STU/1', settings);
  assert.equal(payload.enrollmentMode, 'hour_cap');
  assert.equal(payload.targetHours, 2);
  assert.equal(payload.targetSessionCount, undefined);
  const raised = client.buildMasterScheduleEnrollmentSettings({
    startDate: '2026-04-01',
    endDate: '2026-04-30',
    sessions: [{ start: '09:00', end: '10:00' }],
    minTargetHours: 1,
    targetHoursOverride: 3
  });
  assert.equal(raised.targetHours, '3');
});

test('rollingEnrollmentGroupClient applyEnrollmentCapModeToSettings enforces mutual exclusion', () => {
  const client = require('../public/scripts/rollingEnrollmentGroupClient.js');
  const sessionMode = client.applyEnrollmentCapModeToSettings('session_cap', {
    startDate: '2026-04-01',
    endDate: '2026-04-30',
    targetHours: '5',
    targetSessionCount: ''
  }, { minSessionCount: 2, defaultEndDate: '2026-04-30' });
  assert.equal(sessionMode.enrollmentCapMode, 'session_cap');
  assert.equal(sessionMode.targetHours, '');
  assert.equal(sessionMode.targetSessionCount, '2');
  const dateMode = client.applyEnrollmentCapModeToSettings('date_window', {
    targetHours: '3',
    targetSessionCount: '4'
  }, { defaultEndDate: '2026-05-01' });
  assert.equal(dateMode.targetHours, '');
  assert.equal(dateMode.targetSessionCount, '');
  assert.equal(dateMode.endDate, '2026-05-01');
});

test('rollingEnrollmentGroupClient builds date_window payload from master schedule settings', () => {
  const client = require('../public/scripts/rollingEnrollmentGroupClient.js');
  const settings = client.buildMasterScheduleEnrollmentSettings({
    startDate: '2026-04-01',
    endDate: '2026-04-30',
    enrollmentCapMode: 'date_window',
    sessions: [{ start: '09:00', end: '10:00' }]
  });
  assert.equal(settings.enrollmentCapMode, 'date_window');
  assert.equal(settings.targetHours, '');
  const payload = client.buildGroupEnginePayload('CLASS/1', 'STU/1', settings);
  assert.equal(payload.enrollmentMode, 'date_window');
  assert.equal(payload.targetHours, undefined);
  assert.equal(payload.targetSessionCount, undefined);
});

test('draft enrollment manage UI is wired in viewer, staging, and modals', () => {
  const viewer = read('public/scripts/masterScheduleViewer.js');
  const staging = read('public/scripts/masterScheduleViewerStaging.js');
  const enroll = read('public/scripts/masterScheduleEnrollStudents.js');
  const menuPartial = read('MVC/views/school/partials/scheduleDraftSessionContextMenu.ejs');
  const modals = read('MVC/views/school/schedule/partials/scheduleEnrollStudentsModals.ejs');
  const calendar = read('public/scripts/sessionEnrollmentCalendarModal.js');
  assert.match(menuPartial, /btn_scheduleDraftContextManagePendingEnrollments/);
  assert.match(menuPartial, /btn_scheduleDraftContextManagePendingEnrollmentsBulk/);
  assert.match(modals, /scheduleEnrollPendingManageModal/);
  assert.match(viewer, /buildScheduleDraftEnrollmentBadge/);
  assert.match(viewer, /stripDraftSessionSoloDisplayForPendingEnrollments/);
  assert.match(viewer, /suppressSoloForPendingDraftEnrollment/);
  assert.match(viewer, /canManagePendingEnrollmentsForDraftContext/);
  assert.match(viewer, /pendingEnrollMetaByClassId/);
  assert.match(staging, /openPendingEnrollmentManageModal/);
  assert.match(staging, /prunePendingEnrollmentsForClass/);
  assert.match(enroll, /openPendingEnrollmentManageModal/);
  assert.match(enroll, /setPendingEnrollMetaForClass/);
  assert.match(enroll, /showCapacityBlockModal/);
  assert.match(enroll, /buildStagedSessionsCalendarHtmlFromSessions/);
  assert.match(enroll, /draft-save-calendar-host/);
  assert.match(enroll, /buildMasterScheduleEnrollmentSettings/);
  assert.match(enroll, /js-schedule-enroll-cap-mode/);
  assert.match(enroll, /js-schedule-enroll-cap-hours/);
  assert.match(enroll, /js-schedule-enroll-start-date/);
  assert.match(enroll, /resolveFirstSelectedSessionDate/);
  assert.match(enroll, /scheduleEnrollStartNoteModal/);
  assert.match(enroll, /js-schedule-enroll-note-btn/);
  assert.match(enroll, /validateQueueRowCap/);
  assert.match(enroll, /rowSettingsForPayload/);
  assert.doesNotMatch(enroll, /settings\.targetSessionCount = ''/);
  assert.match(modals, /<th>Start date<\/th>/);
  assert.doesNotMatch(enroll, /form-text py-0">Min /);
  assert.match(enroll, /TargetHoursNote/);
  assert.match(modals, /scheduleEnrollQueueTargetHoursNote/);
  assert.match(modals, /scheduleEnrollStartNoteModal/);
  assert.match(modals, /Enrollment cap/);
  assert.match(modals, /btn_scheduleEnrollAll/);
  assert.match(enroll, /runEnrollmentForAll/);
  assert.match(modals, /scheduleEnrollCapacityBlockBody/);
  assert.match(modals, /scheduleEnrollQueueMinTargetHours/);
  assert.match(enroll, /status === 'draft'/);
  assert.match(enroll, /enrollLocked/);
  assert.match(calendar, /context\.buildReviewSessionCardHtml\(resolved \|\| event/);
  assert.match(viewer, /buildReviewSessionCardHtml: buildScheduleReviewSessionCardHtml/);
  assert.match(viewer, /function buildScheduleReviewSessionCardHtml[\s\S]*draftMenu\?\.buildScheduleDraftEnrollmentBadge/);
});

test('masterScheduleEnrollStudents auto-ensures program registrations without manual modal', () => {
  const enroll = read('public/scripts/masterScheduleEnrollStudents.js');
  const modals = read('MVC/views/school/schedule/partials/scheduleEnrollStudentsModals.ejs');
  const controller = read('MVC/controllers/school/scheduleController.js');
  assert.match(enroll, /autoEnsureProgramRegistrationsAndContinue/);
  assert.match(enroll, /startProgramRegistrationStep/);
  assert.match(enroll, /enrollProgramOptionsFromPrepare/);
  assert.doesNotMatch(enroll, /scheduleEnrollProgramPickModal/);
  assert.doesNotMatch(modals, /scheduleEnrollProgramPickModal/);
  assert.match(enroll, /program-registrations\/auto-ensure/);
  assert.match(enroll, /buildProgramRegOutcomeHtml/);
  assert.match(enroll, /schedule-enroll-outcome-summary/);
  assert.match(enroll, /showFinalEnrollmentOutcomeAlert/);
  assert.match(enroll, /programRegOutcome/);
  assert.doesNotMatch(enroll, /showProgramRegOutcomeAlert/);
  assert.doesNotMatch(enroll, /void openProgramRegistrationStep\(\)/);
  assert.match(controller, /postEnrollStudentsProgramRegistrationsAutoEnsure/);
  assert.match(controller, /programId:\s*req\.body\?\.programId/);
  const viewerCss = read('public/styles/schedule-viewer.css');
  assert.match(viewerCss, /\.schedule-enroll-outcome-summary/);
});

test('buildDistinctEnrollProgramOptions dedupes by program and omits term labels', () => {
  const options = scheduleEnrollStudentsService.buildDistinctEnrollProgramOptions({
    allowedProgramTerms: [
      {
        programId: 'PROG/1',
        programName: 'Alpha',
        programCode: 'A',
        termId: 'TERM/1',
        termName: 'Fall',
        order: 2
      },
      {
        programId: 'PROG/1',
        programName: 'Alpha',
        programCode: 'A',
        termId: 'TERM/2',
        termName: 'Spring',
        order: 3
      },
      { programId: 'PROG/2', programName: 'Beta', order: 1 }
    ]
  });
  assert.equal(options.length, 2);
  assert.equal(options[0].programId, 'PROG/2');
  assert.equal(options[0].label, 'Beta');
  assert.equal(options[1].programId, 'PROG/1');
  assert.equal(options[1].label, 'Alpha (A)');
  assert.doesNotMatch(options[1].label, /Fall|Spring/);
});

test('masterScheduleEnrollStudents asks for program before listing classes', () => {
  const enroll = read('public/scripts/masterScheduleEnrollStudents.js');
  const viewer = read('public/scripts/masterScheduleViewer.js');
  const adminScripts = read('MVC/views/school/schedule/partials/personScheduleScriptsAdmin.ejs');
  const adminView = read('MVC/views/school/schedule/personScheduleAdmin.ejs');
  assert.match(enroll, /ensureIntendedProgramForFlow/);
  assert.match(enroll, /ClassCreateFromTemplateModal\?\.pickProgram/);
  assert.match(enroll, /pickProgramLikeClassCreation/);
  assert.match(enroll, /enroll-students\/program-choices/);
  assert.match(enroll, /Select program/);
  assert.match(adminScripts, /classCreateFromTemplateModal\.js/);
  assert.match(enroll, /openClassPickerForIntendedProgram/);
  assert.match(enroll, /onlyShowProgramCompatible:\s*Boolean\(programId\)/);
  assert.match(enroll, /allowCreateClass:\s*true/);
  assert.match(enroll, /rollingOnly:\s*true/);
  assert.match(enroll, /startFromSession/);
  assert.match(enroll, /programId:\s*clean\(ensured\.programId\)/);
  assert.match(adminScripts, /schoolProgramPickerScripts/);
  assert.match(adminView, /schoolProgramPickerAssets/);
  assert.match(viewer, /startFromSession\(event\)/);
});

test('rollingEnrollmentGroupClient includes intended program on execute payload', () => {
  const client = require('../public/scripts/rollingEnrollmentGroupClient.js');
  const payload = client.buildGroupEnginePayload('CLASS/1', 'STU/1', {
    startDate: '2026-04-01',
    endDate: '2026-04-30',
    targetHours: '4',
    sessionCapacityType: 'group',
    status: 'active',
    funderType: 'self',
    funderId: 'self',
    programId: 'PROG/2',
    programRegistrationId: 'REG/9'
  });
  assert.equal(payload.programId, 'PROG/2');
  assert.equal(payload.programRegistrationId, 'REG/9');
  assert.equal(payload.students[0].programId, 'PROG/2');
  assert.equal(payload.students[0].programRegistrationId, 'REG/9');
});

test('buildProgramRegistrationRows honors selectedProgramId for missing rows', async () => {
  const originalGetById = schoolDataService.getDataById;
  const originalFetch = schoolDataService.fetchData;
  const classData = {
    id: 'CLASS/1',
    orgId: 'ORG-1',
    registrationMode: 'rolling',
    allowedProgramTerms: [
      { programId: 'PROG/1', programName: 'Program A', order: 1 },
      { programId: 'PROG/2', programName: 'Program B', order: 2 }
    ]
  };
  schoolDataService.getDataById = async (entityType, id) => {
    if (entityType === 'classes') return classData;
    if (entityType === 'students') return { id, orgId: 'ORG-1', personId: 'PERSON/1' };
    return null;
  };
  schoolDataService.fetchData = async () => [];
  try {
    const built = await scheduleEnrollStudentsService.buildProgramRegistrationRows({
      classId: 'CLASS/1',
      studentIds: ['STU/1'],
      firstSessionDate: '2026-04-01',
      selectedProgramId: 'PROG/2',
      reqUser: { id: 'USER-1', activeOrgId: 'ORG-1' },
      accessContext: {}
    });
    assert.equal(built.rows.length, 1);
    assert.equal(built.rows[0].status, 'missing');
    assert.equal(built.rows[0].programId, 'PROG/2');
    assert.equal(built.rows[0].programLabel, 'Program B');
  } finally {
    schoolDataService.getDataById = originalGetById;
    schoolDataService.fetchData = originalFetch;
  }
});

test('buildProgramRegistrationRows rejects disallowed selectedProgramId', async () => {
  const originalGetById = schoolDataService.getDataById;
  schoolDataService.getDataById = async (entityType) => {
    if (entityType === 'classes') {
      return {
        id: 'CLASS/1',
        orgId: 'ORG-1',
        registrationMode: 'rolling',
        allowedProgramTerms: [{ programId: 'PROG/1', programName: 'Program A' }]
      };
    }
    return null;
  };
  try {
    await assert.rejects(
      () => scheduleEnrollStudentsService.buildProgramRegistrationRows({
        classId: 'CLASS/1',
        studentIds: ['STU/1'],
        firstSessionDate: '2026-04-01',
        selectedProgramId: 'PROG/99',
        reqUser: { id: 'USER-1', activeOrgId: 'ORG-1' },
        accessContext: {}
      }),
      /not allowed for this class/
    );
  } finally {
    schoolDataService.getDataById = originalGetById;
  }
});

test('buildProgramRegistrationRows treats a sibling class program as missing for selectedProgramId', async () => {
  const originalGetById = schoolDataService.getDataById;
  const originalFetch = schoolDataService.fetchData;
  const classData = {
    id: 'CLASS/1',
    orgId: 'ORG-1',
    registrationMode: 'rolling',
    allowedProgramTerms: [
      { programId: 'PROG/1', programName: 'Program A', order: 1 },
      { programId: 'PROG/2', programName: 'Program B', order: 2 }
    ]
  };
  schoolDataService.getDataById = async (entityType, id) => {
    if (entityType === 'classes') return classData;
    if (entityType === 'students') return { id, orgId: 'ORG-1', personId: 'PERSON/1' };
    return null;
  };
  schoolDataService.fetchData = async (entityType) => {
    if (entityType === 'studentProgramRegistrations') {
      return [{
        id: 'REG/1',
        orgId: 'ORG-1',
        studentId: 'STU/1',
        programId: 'PROG/1',
        status: 'registered',
        registrationDate: '2026-04-01'
      }];
    }
    return [];
  };
  try {
    const built = await scheduleEnrollStudentsService.buildProgramRegistrationRows({
      classId: 'CLASS/1',
      studentIds: ['STU/1'],
      firstSessionDate: '2026-04-01',
      selectedProgramId: 'PROG/2',
      reqUser: { id: 'USER-1', activeOrgId: 'ORG-1' },
      accessContext: {}
    });
    assert.equal(built.rows.length, 1);
    assert.equal(built.rows[0].status, 'missing');
    assert.equal(built.rows[0].programId, 'PROG/2');
  } finally {
    schoolDataService.getDataById = originalGetById;
    schoolDataService.fetchData = originalFetch;
  }
});

test('autoEnsureProgramRegistrationsForStudents treats existing registrations as eligible', async () => {
  const originalGetById = schoolDataService.getDataById;
  const originalFetch = schoolDataService.fetchData;
  const classData = {
    id: 'CLASS/1',
    orgId: 'ORG-1',
    registrationMode: 'rolling',
    allowedProgramTerms: [{ programId: 'PROG/1', programName: 'Program A' }]
  };
  schoolDataService.getDataById = async (entityType, id) => {
    if (entityType === 'classes') return classData;
    if (entityType === 'students') {
      return { id, orgId: 'ORG-1', personId: 'PERSON/1' };
    }
    return null;
  };
  schoolDataService.fetchData = async (entityType) => {
    if (entityType === 'studentProgramRegistrations') {
      return [{
        id: 'REG/1',
        orgId: 'ORG-1',
        studentId: 'STU/1',
        programId: 'PROG/1',
        status: 'registered',
        registrationDate: '2026-04-01'
      }];
    }
    return [];
  };
  try {
    const result = await scheduleEnrollStudentsService.autoEnsureProgramRegistrationsForStudents({
      classId: 'CLASS/1',
      studentIds: ['STU/1'],
      firstSessionDate: '2026-04-01',
      reqUser: { id: 'USER-1', activeOrgId: 'ORG-1' },
      req: { body: {} }
    });
    assert.equal(result.alreadyRegistered.length, 1);
    assert.equal(result.created.length, 0);
    assert.equal(result.failed.length, 0);
    assert.equal(result.eligibleStudentIds.length, 1);
  } finally {
    schoolDataService.getDataById = originalGetById;
    schoolDataService.fetchData = originalFetch;
  }
});

test('augmentRawRequestWithOneOnOneSessionScope sets unmarkSessionIds from linked sessions', () => {
  const classData = { registrationMode: 'rolling', enrollment: { maxCapacity: 1 } };
  const scoped = scheduleEnrollStudentsService.augmentRawRequestWithOneOnOneSessionScope({
    classId: 'CLS_1',
    studentId: 'STU_KERRY',
    startDate: '2027-01-01',
    endDate: '2027-03-31'
  }, classData, ['SES_A', 'SES_B']);
  assert.deepEqual(scoped.unmarkSessionIds, ['SES_A', 'SES_B']);
  assert.equal(scoped.sessionCapacityType, 'one_on_one');
  assert.deepEqual(scoped.students[0].unmarkSessionIds, ['SES_A', 'SES_B']);
});

test('listStudentPickerExclusions does not hide students with existing class enrollments', async () => {
  const serviceSource = read('MVC/services/school/scheduleEnrollStudentsService.js');
  assert.match(serviceSource, /listStudentPickerExclusions[\s\S]*return \[\]/);
  const excluded = await scheduleEnrollStudentsService.listStudentPickerExclusions({
    classData: { id: 'CLS_1' },
    startDate: '2026-01-01',
    endDate: '2026-06-01',
    reqUser: {},
    activeOrgId: 'ORG_1'
  });
  assert.deepEqual(excluded, []);
});

test('checkOverlap ignores concurrent periods for a different program on the same class', async () => {
  const classId = 'CLS_MULTI';
  const studentId = 'STU_MULTI';
  const originalFindByClassIdInRange = schoolRepositories.classEnrollmentPeriods.findByClassIdInRange;
  schoolRepositories.classEnrollmentPeriods.findByClassIdInRange = async () => ([{
    id: 'PER_A',
    classId,
    studentId,
    programId: 'PRG_A',
    status: 'active',
    startDate: '2026-01-01',
    endDate: '2026-12-31'
  }]);
  classEnrollmentPeriodService.__setDependenciesForTest({
    repositories: {
      classEnrollmentPeriods: schoolRepositories.classEnrollmentPeriods
    }
  });
  try {
    const differentProgram = await classEnrollmentPeriodService.checkOverlap({
      classId,
      studentId,
      startDate: '2026-02-01',
      endDate: '2026-11-30',
      programId: 'PRG_B'
    });
    assert.equal(differentProgram.hasOverlap, false);

    const sameProgram = await classEnrollmentPeriodService.checkOverlap({
      classId,
      studentId,
      startDate: '2026-02-01',
      endDate: '2026-11-30',
      programId: 'PRG_A'
    });
    assert.equal(sameProgram.hasOverlap, true);
  } finally {
    schoolRepositories.classEnrollmentPeriods.findByClassIdInRange = originalFindByClassIdInRange;
    classEnrollmentPeriodService.__resetDependenciesForTest();
  }
});
