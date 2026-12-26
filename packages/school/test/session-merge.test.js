const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const policy = require('../MVC/services/school/sessionStatusPolicyService');
const sessionMergeService = require('../MVC/services/school/sessionMergeService');
const sessionDeliveryTeamService = require('../MVC/services/school/sessionDeliveryTeamService');
const { DEFAULT_SESSION_STATUS_TEMPLATES } = require('../MVC/models/school/sessionStatusModel');

const ROOT = path.resolve(__dirname, '../../..');

function readPackage(relativePath) {
  return fs.readFileSync(path.join(ROOT, 'packages/school', relativePath), 'utf8');
}

function buildStatusMap(definition) {
  return new Map([[policy.normalizeStatusCode(definition.code), definition]]);
}

test('DEFAULT_SESSION_STATUS_TEMPLATES includes merged_session with mergedSessionRequired', () => {
  const merged = DEFAULT_SESSION_STATUS_TEMPLATES.find((row) => row.code === 'merged_session');
  assert.ok(merged);
  assert.equal(merged.mergedSessionRequired, true);
  assert.equal(merged.makeUpRequired, false);
  assert.equal(merged.timesheetFormula, 'duration');
});

test('isMergedSessionRequiredByMap detects merged session policy flag', () => {
  const statusMap = buildStatusMap({
    code: 'merged_session',
    mergedSessionRequired: true,
    makeUpRequired: false,
    isFinal: true
  });
  assert.equal(policy.isMergedSessionRequiredByMap(statusMap, { status: 'merged_session' }), true);
  assert.equal(policy.isMergedSessionRequiredByMap(statusMap, { status: 'scheduled' }), false);
});

test('buildClientStatusMeta exposes mergedSessionRequired', () => {
  const meta = policy.buildClientStatusMeta([{
    code: 'merged_session',
    label: 'Merged Session',
    mergedSessionRequired: true,
    makeUpRequired: false,
    makeupDurationPercent: 100,
    timesheetFormula: 'duration',
    isFinal: true,
    excludeFromAttendance: false,
    excludeFromTeacherIndex: false,
    excludeFromStudentIndex: false,
    active: true,
    sortOrder: 50,
    colorBg: '#e8eaf6',
    colorText: '#3f51b5',
    colorBorder: '#c5cae9'
  }]);
  assert.equal(meta[0].mergedSessionRequired, true);
});

test('isSessionCompletionStatusByMap excludes mergedSessionRequired statuses', () => {
  const statusMap = buildStatusMap({
    code: 'merged_session',
    mergedSessionRequired: true,
    makeUpRequired: false,
    isFinal: true,
    excludeFromAttendance: false
  });
  assert.equal(policy.isSessionCompletionStatusByMap(statusMap, { status: 'merged_session' }), false);
});

test('areMergeLinkedSessions links source merged metadata to partner session', () => {
  const source = {
    sessionId: 'SRC-1',
    merged: {
      isMergedSession: true,
      partnerClassId: 'CLASS-B',
      partnerSessionId: 'PART-1'
    }
  };
  const partner = {
    sessionId: 'PART-1',
    mergedPartner: {
      linkedClassId: 'CLASS-A',
      linkedSessionId: 'SRC-1',
      ignoreScheduleConflict: true
    }
  };
  assert.equal(sessionMergeService.areMergeLinkedSessions(source, 'CLASS-A', partner, 'CLASS-B'), true);
  assert.equal(sessionMergeService.areMergeLinkedSessions(source, 'CLASS-A', { sessionId: 'OTHER' }, 'CLASS-B'), false);
});

test('normalizeClock normalizes HH:MM for merge time comparison', () => {
  assert.equal(sessionMergeService.normalizeClock('9:05'), '09:05');
  assert.equal(sessionMergeService.normalizeClock('09:05'), '09:05');
  assert.equal(sessionMergeService.normalizeClock('12:30:00'), '12:30');
  assert.equal(sessionMergeService.normalizeClock('invalid'), '');
});

test('partnerSessionCoversMergingWindow accepts wider partner windows and exact matches', () => {
  const { partnerSessionCoversMergingWindow } = sessionMergeService;
  const source = { sourceStart: '09:00', sourceEnd: '10:30' };

  assert.equal(partnerSessionCoversMergingWindow({
    ...source,
    partnerStart: '08:30',
    partnerEnd: '11:00'
  }), true);
  assert.equal(partnerSessionCoversMergingWindow({
    ...source,
    partnerStart: '09:00',
    partnerEnd: '10:30'
  }), true);
});

test('partnerSessionCoversMergingWindow rejects partial or non-covering partner windows', () => {
  const { partnerSessionCoversMergingWindow } = sessionMergeService;
  const source = { sourceStart: '09:00', sourceEnd: '10:30' };

  assert.equal(partnerSessionCoversMergingWindow({
    ...source,
    partnerStart: '09:00',
    partnerEnd: '10:00'
  }), false);
  assert.equal(partnerSessionCoversMergingWindow({
    ...source,
    partnerStart: '09:30',
    partnerEnd: '11:00'
  }), false);
  assert.equal(partnerSessionCoversMergingWindow({
    ...source,
    partnerStart: '08:00',
    partnerEnd: '10:00'
  }), false);
  assert.equal(partnerSessionCoversMergingWindow({
    ...source,
    partnerStart: '',
    partnerEnd: '11:00'
  }), false);
});

function buildPartnerCandidate({
  sessionId = 'PART-1',
  mainTeacherId = 'TAYLOR-1',
  startTime = '08:30',
  endTime = '11:00',
  sourceStart = '09:00',
  sourceEnd = '10:30'
} = {}) {
  return {
    classId: 'CLASS-B',
    session: {
      sessionId,
      status: 'scheduled',
      startTime,
      endTime,
      delivery: { deliveredBy: mainTeacherId }
    },
    sourceClassId: 'CLASS-A',
    sourceSessionId: 'SRC-1',
    sourceStart,
    sourceEnd,
    resolvedMergingId: mainTeacherId,
    teacherIdentityLookup: null,
    statusMap: null
  };
}

test('evaluatePartnerSessionCandidate accepts partner sessions that fully cover the merging window', () => {
  const wider = sessionMergeService.evaluatePartnerSessionCandidate(buildPartnerCandidate({
    startTime: '08:30',
    endTime: '11:00'
  }));
  assert.ok(wider);
  assert.equal(wider.sessionId, 'PART-1');

  const exact = sessionMergeService.evaluatePartnerSessionCandidate(buildPartnerCandidate({
    startTime: '09:00',
    endTime: '10:30'
  }));
  assert.ok(exact);
  assert.equal(exact.sessionId, 'PART-1');
});

test('evaluatePartnerSessionCandidate rejects partner sessions outside the merging window', () => {
  const scan = { rejectCounts: { timeMismatch: 0 }, partialMatches: [] };
  const endsEarly = sessionMergeService.evaluatePartnerSessionCandidate({
    ...buildPartnerCandidate({ startTime: '09:00', endTime: '10:00' }),
    scan
  });
  assert.equal(endsEarly, null);
  assert.equal(scan.rejectCounts.timeMismatch, 1);
  assert.equal(scan.partialMatches[0].reason, 'outside_merging_window');

  const startsLate = sessionMergeService.evaluatePartnerSessionCandidate(
    buildPartnerCandidate({ startTime: '09:30', endTime: '11:00' })
  );
  assert.equal(startsLate, null);

  const doesNotReachEnd = sessionMergeService.evaluatePartnerSessionCandidate(
    buildPartnerCandidate({ startTime: '08:00', endTime: '10:00' })
  );
  assert.equal(doesNotReachEnd, null);
});

test('explainPartnerSessionMergeFailure is available for merge preview diagnostics', () => {
  assert.equal(typeof sessionMergeService.explainPartnerSessionMergeFailure, 'function');
});

test('unpaid previous teacher co-teacher row yields zero timesheet hours', () => {
  const session = {
    delivery: {
      deliveredBy: 'NEW-TEACHER',
      coTeachers: [{
        personId: 'OLD-TEACHER',
        name: 'Previous Teacher',
        paid: false,
        paidHours: 0
      }]
    }
  };
  assert.equal(sessionDeliveryTeamService.resolveCoTeacherTimesheetHours({
    session,
    personId: 'OLD-TEACHER',
    formulaHours: 2
  }), 0);
  assert.equal(sessionDeliveryTeamService.resolveCoTeacherTimesheetHours({
    session,
    personId: 'NEW-TEACHER',
    formulaHours: 2
  }), 2);
});

test('session status form exposes mergedSessionRequired control', () => {
  const form = readPackage('MVC/views/school/sessionStatus/sessionStatusForm.ejs');
  assert.match(form, /mergedSessionRequired/);
  assert.match(form, /Merged Session Required/);
});

test('session status save treats unchecked Active switch as inactive', () => {
  const controller = readPackage('MVC/controllers/school/sessionStatusController.js');
  const form = readPackage('MVC/views/school/sessionStatus/sessionStatusForm.ejs');
  assert.match(controller, /active: toBoolean\(reqBody\.active, false\)/);
  assert.match(form, /if \(!params\.has\('active'\)\) params\.set\('active', 'false'\)/);
});

test('session manager includes merge modal and status hook markers', () => {
  const sessionManager = readPackage('MVC/views/school/class/sessionManager.ejs');
  assert.match(sessionManager, /ensureMergedSessionModal/);
  assert.match(sessionManager, /isSessionStatusMergedRequired/);
  assert.match(sessionManager, /mergedSessionModal/);
  assert.match(sessionManager, /merge\/preview/);
  assert.match(sessionManager, /merge\/eligible-teachers/);
  assert.match(sessionManager, /openMergedSessionModal/);
});

test('class routes register merge preview and execute endpoints', () => {
  const routes = readPackage('MVC/routes/classRoutes.js');
  assert.match(routes, /merge\/preview/);
  assert.match(routes, /merge\/eligible-teachers/);
  assert.match(routes, /previewSessionMerge/);
  assert.match(routes, /listMergeEligibleTeachers/);
  assert.match(routes, /executeSessionMerge/);
  assert.match(routes, /merge\/unmerge/);
  assert.match(routes, /unmergeSession/);
});

test('removeMergeAddedCoTeachers strips merge-added previous teacher row', () => {
  const coTeachers = [
    { personId: 'CO-1', name: 'Co One', roleLabel: 'Co-Teacher', paid: true },
    { personId: 'OLD-TEACHER', name: 'Previous Teacher', roleLabel: 'Previous Teacher', paid: false, paidHours: 0 },
    { personId: 'NEW-TEACHER', name: 'Merging Teacher', roleLabel: 'Co-Teacher', paid: true }
  ];
  const next = sessionMergeService.removeMergeAddedCoTeachers(coTeachers, 'OLD-TEACHER', 'NEW-TEACHER');
  assert.equal(next.length, 1);
  assert.equal(next[0].personId, 'CO-1');
  assert.equal(sessionMergeService.isMergeAddedPreviousTeacherCoTeacher({
    personId: 'OLD-TEACHER',
    roleLabel: 'Previous Teacher'
  }, 'OLD-TEACHER'), true);
  assert.equal(sessionMergeService.isMergeAddedPreviousTeacherCoTeacher({
    personId: 'OLD-TEACHER',
    roleLabel: 'Co-Teacher'
  }, 'OLD-TEACHER'), false);
});

test('executeSessionUnmerge is exported for undo merge workflow', () => {
  assert.equal(typeof sessionMergeService.executeSessionUnmerge, 'function');
});

test('canUserUndoSessionMerge allows host teacher, previous teacher, and admins', () => {
  const mergedSession = buildMergedSessionFixture();
  assert.equal(sessionMergeService.canUserUndoSessionMerge(mergedSession, 'HOST-1'), true);
  assert.equal(sessionMergeService.canUserUndoSessionMerge(mergedSession, 'PREV-1'), true);
  assert.equal(sessionMergeService.canUserUndoSessionMerge(mergedSession, 'OTHER-1'), false);
  assert.equal(sessionMergeService.canUserUndoSessionMerge(mergedSession, 'OTHER-1', { isClassAdmin: true }), true);
  assert.equal(sessionMergeService.canUserUndoSessionMerge(mergedSession, 'OTHER-1', { isSessionAdmin: true }), true);
  assert.equal(sessionMergeService.canUserUndoSessionMerge({ status: 'scheduled' }, 'HOST-1'), false);
});

function buildMergedSessionFixture() {
  return {
    status: 'merged_session',
    merged: {
      isMergedSession: true,
      mergingTeacherId: 'HOST-1',
      previousTeacherId: 'PREV-1'
    },
    delivery: {
      deliveredBy: 'HOST-1',
      coTeachers: [{
        personId: 'PREV-1',
        roleLabel: 'Previous Teacher',
        paid: false,
        canEdit: false
      }]
    }
  };
}

test('isPersonMergedPreviousTeacherEditor allows previous teacher on merged sessions only', () => {
  const mergedSession = buildMergedSessionFixture();
  assert.equal(sessionMergeService.isPersonMergedPreviousTeacherEditor(mergedSession, 'PREV-1'), true);
  assert.equal(sessionMergeService.isPersonMergedPreviousTeacherEditor(mergedSession, 'HOST-1'), false);
  assert.equal(sessionMergeService.isPersonMergedPreviousTeacherEditor(mergedSession, 'OTHER-1'), false);
  assert.equal(sessionMergeService.isPersonMergedPreviousTeacherEditor({ status: 'scheduled' }, 'PREV-1'), false);
});

test('isPersonSessionEditor allows merged previous teacher instructional edit without canEdit flag', () => {
  const mergedSession = buildMergedSessionFixture();
  assert.equal(sessionDeliveryTeamService.isPersonSessionEditor(mergedSession, 'PREV-1'), true);
  assert.equal(sessionDeliveryTeamService.isPersonSessionEditor(mergedSession, 'HOST-1'), true);
  assert.equal(sessionDeliveryTeamService.isPersonSessionEditor(mergedSession, 'OTHER-1'), false);
  assert.equal(sessionDeliveryTeamService.resolveCoTeacherTimesheetHours({
    session: mergedSession,
    personId: 'PREV-1',
    formulaHours: 2
  }), 0);
});

test('session manager keeps metadata controls behind canEditSessionMetadataFlag', () => {
  const sessionManager = readPackage('MVC/views/school/class/sessionManager.ejs');
  assert.match(sessionManager, /canEditSessionMetadataFlag/);
  assert.match(sessionManager, /id="sessionDate"/);
  assert.match(sessionManager, /canManageCoTeachersFlag/);
});

test('master schedule context menu offers undo merge for merged sessions', () => {
  const view = require('./helpers/scheduleViewerSource').readPersonScheduleAdminBundle();
  const mergeScript = readPackage('public/scripts/masterScheduleMergeSessions.js');
  const viewer = readPackage('public/scripts/masterScheduleViewer.js');
  assert.match(view, /btn_scheduleSessionContextUndoMerge/);
  assert.match(view, /Undo Merge/);
  assert.match(mergeScript, /canUndoMergeScheduleEvent/);
  assert.match(mergeScript, /merge\/unmerge/);
  assert.match(viewer, /canUndoMergeScheduleEvent/);
  assert.match(viewer, /btn_scheduleSessionContextUndoMerge/);
});

test('session manager includes undo merge UI and handler', () => {
  const sessionManager = readPackage('MVC/views/school/class/sessionManager.ejs');
  assert.match(sessionManager, /btnUndoSessionMerge/);
  assert.match(sessionManager, /unmergeSessionFromManager/);
  assert.match(sessionManager, /merge\/unmerge/);
  assert.match(sessionManager, /Undo merge required/);
  assert.match(sessionManager, /canUndoSessionMergeFlag/);
  assert.match(sessionManager, /sessionCanUndoMerge/);
  assert.match(sessionManager, /sessionStatusFrozen/);
  assert.match(sessionManager, /statusControlDisabled/);
  assert.doesNotMatch(sessionManager, /sessionIsMergedRow && sessionCanEditMetadata\)/);
});

test('class controller enforces undo merge access for viewers and eligible users', () => {
  const controller = readPackage('MVC/controllers/school/classController.js');
  assert.match(controller, /canUserUndoSessionMerge/);
  assert.match(controller, /canUndoSessionMerge/);
  assert.match(controller, /viewSession/);
  assert.match(controller, /You do not have permission to undo this session merge/);
  assert.match(controller, /unmergeSession/);
  assert.match(controller, /UNMERGE_REQUIRED/);
  assert.match(controller, /executeSessionUnmerge/);
});

test('ensureOrgDefaultSessionStatuses backfills missing default templates', () => {
  const policySource = readPackage('MVC/services/school/sessionStatusPolicyService.js');
  assert.match(policySource, /templatesToCreate/);
  assert.match(policySource, /!existingCodes\.has\(code\)/);
});
