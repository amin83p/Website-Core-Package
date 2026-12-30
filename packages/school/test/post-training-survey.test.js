'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ejs = require('ejs');

const ROOT = path.join(__dirname, '..');
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.manifest.json'), 'utf8'));
const mainRoute = fs.readFileSync(path.join(ROOT, 'MVC', 'routes', 'schoolMainRoute.js'), 'utf8');
const surveyRoutes = fs.readFileSync(path.join(ROOT, 'MVC', 'routes', 'schoolPostTrainingSurveyRoutes.js'), 'utf8');
const controllerSrc = fs.readFileSync(
  path.join(ROOT, 'MVC', 'controllers', 'school', 'postTrainingSurveyController.js'),
  'utf8'
);
const composerModal = fs.readFileSync(
  path.join(ROOT, 'MVC', 'views', 'school', 'survey', 'partials', 'postTrainingSurveyComposerModal.ejs'),
  'utf8'
);
const composerFields = fs.readFileSync(
  path.join(ROOT, 'MVC', 'views', 'school', 'survey', 'partials', 'postTrainingSurveyComposerFields.ejs'),
  'utf8'
);
const composerActions = fs.readFileSync(
  path.join(ROOT, 'MVC', 'views', 'school', 'survey', 'partials', 'postTrainingSurveyComposerActions.ejs'),
  'utf8'
);
const surveyFormPage = fs.readFileSync(
  path.join(ROOT, 'MVC', 'views', 'school', 'survey', 'postTrainingSurveyDetail.ejs'),
  'utf8'
);
const composerJs = fs.readFileSync(path.join(ROOT, 'public', 'scripts', 'postTrainingSurveyComposer.js'), 'utf8');
const listJs = fs.readFileSync(path.join(ROOT, 'public', 'scripts', 'postTrainingSurveyList.js'), 'utf8');
const surveyModel = require('../MVC/models/school/schoolPostTrainingSurveyModel');
const surveyService = require('../MVC/services/school/postTrainingSurveyService');
const surveyActivityService = require('../MVC/services/school/postTrainingSurveyActivityService');
const surveyTimelineService = require('../MVC/services/school/postTrainingSurveyTimelineService');
const schoolTimelineShared = require('../MVC/services/school/schoolTimelineShared');
const plannerService = require('../MVC/services/school/postTrainingSurveyPlannerService');
const schoolDataService = require('../MVC/services/school/schoolDataService');
const schoolPersonAccessService = require('../MVC/services/school/schoolPersonAccessService');
const questionnaireAccess = require('../MVC/services/school/postTrainingSurveyQuestionnaireAccessService');
const surveyDeleteAccess = require('../MVC/services/school/postTrainingSurveyDeleteAccessService');
const assistedResponseService = require('../MVC/services/school/postTrainingSurveyAssistedResponseService');
const postTrainingSurveySwagService = require('../MVC/services/school/postTrainingSurveySwagService');
const surveyServiceSrc = fs.readFileSync(
  path.join(ROOT, 'MVC', 'services', 'school', 'postTrainingSurveyService.js'),
  'utf8'
);
const { SCHOOL_SECTIONS } = require('../config/accessConstants');
const listView = fs.readFileSync(
  path.join(ROOT, 'MVC', 'views', 'school', 'survey', 'postTrainingSurveyList.ejs'),
  'utf8'
);
const emailTemplatesModal = fs.readFileSync(
  path.join(ROOT, 'MVC', 'views', 'school', 'survey', 'partials', 'postTrainingSurveyEmailTemplatesModal.ejs'),
  'utf8'
);
const emailTemplatesJs = fs.readFileSync(
  path.join(ROOT, 'public', 'scripts', 'postTrainingSurveyEmailTemplatesModal.js'),
  'utf8'
);
const emailTemplateService = require('../MVC/services/school/postTrainingSurveyEmailTemplateService');
const emailTemplateModel = require('../MVC/models/school/schoolPostTrainingSurveyEmailTemplateModel');
const surveyModalStyles = fs.readFileSync(
  path.join(ROOT, 'MVC', 'views', 'school', 'survey', 'partials', 'postTrainingSurveyModalStyles.ejs'),
  'utf8'
);
const updateModalPartial = fs.readFileSync(
  path.join(ROOT, 'MVC', 'views', 'school', 'survey', 'partials', 'postTrainingSurveyUpdateModal.ejs'),
  'utf8'
);
const updateModalJs = fs.readFileSync(
  path.join(ROOT, 'public', 'scripts', 'postTrainingSurveyUpdateModal.js'),
  'utf8'
);
const updateAccessServiceSrc = fs.readFileSync(
  path.join(ROOT, 'MVC', 'services', 'school', 'postTrainingSurveyUpdateAccessService.js'),
  'utf8'
);
const updateReasonPolicyService = require('../MVC/services/school/postTrainingSurveyUpdateReasonPolicyService');
const surveyEmailDeliveryService = require('../MVC/services/school/postTrainingSurveyEmailDeliveryService');

function sectionByName(name) {
  return (manifest.sections || []).find((row) => row.name === name);
}

test('manifest activates post training surveys section and mongo entity', () => {
  const surveys = sectionByName('SCHOOL_STUDENT_SURVEYS');
  assert.equal(surveys?.id, '446121');
  assert.equal(surveys?.active, true);
  assert.equal(surveys?.homeURL, '/school/post-training-surveys');
  assert.ok((surveys?.operations || []).length >= 4);

  const entity = (manifest.dataEntities || []).find((row) => row.entityType === 'postTrainingSurveys');
  assert.equal(entity?.collectionName, 'schoolPostTrainingSurveys');
  const templateEntity = (manifest.dataEntities || []).find((row) => row.entityType === 'postTrainingSurveyEmailTemplates');
  assert.equal(templateEntity?.collectionName, 'schoolPostTrainingSurveyEmailTemplates');

  const seedTask = (manifest.seeders || []).find((row) => row.id === 'school-post-training-survey-section');
  assert.ok(seedTask);
  assert.equal(seedTask.version, '0.1.8');
});

test('routes mount post training survey APIs', () => {
  assert.match(mainRoute, /\/post-training-surveys['"]/);
  assert.match(surveyRoutes, /SCHOOL_STUDENT_SURVEYS/);
  assert.match(surveyRoutes, /\/api\/planner/);
  assert.match(surveyRoutes, /\/api\/by-student/);
  assert.match(surveyRoutes, /\/api\/swag-options/);
  assert.match(surveyRoutes, /router\.get\('\/api\/:id'/);
  assert.match(surveyRoutes, /router\.post\('\/api\/:id'/);
  assert.match(surveyRoutes, /router\.delete\('\/api\/:id'/);
  assert.match(surveyRoutes, /\/api\/email-templates/);
  assert.match(surveyRoutes, /previewEmailTemplateApi/);
  assert.match(surveyRoutes, /OPERATIONS\.UPDATE[\s\S]*createEmailTemplateApi/);
  assert.match(surveyRoutes, /requireToken:\s*false/);
  assert.match(surveyRoutes, /mark-read/);
  assert.match(surveyRoutes, /mark-swag-sent/);
  assert.match(surveyRoutes, /\/:id\/print-address/);
  assert.match(surveyRoutes, /\/:id\/print/);
  assert.match(surveyRoutes, /printSurveyAddress/);
  assert.match(surveyRoutes, /printSurvey/);
  assert.match(surveyRoutes, /markSwagSentApi/);
  assert.match(surveyRoutes, /\/api\/:id\/updates/);
  assert.match(surveyRoutes, /\/api\/:id\/email\/preview[\s\S]*OPERATIONS\.READ/);
  assert.match(controllerSrc, /assertCanPerformSurveyEmailOutreach/);
  assert.match(surveyRoutes, /\/api\/update-reasons/);
  assert.match(surveyRoutes, /addSurveyUpdateApi/);
  assert.equal(SCHOOL_SECTIONS.SCHOOL_STUDENT_SURVEYS, 'SCHOOL_STUDENT_SURVEYS');
});

test('survey model normalizes enrollments delivery swag and statuses', () => {
  const enrollment = surveyModel.normalizeEnrollmentRow({
    enrollmentPeriodId: 'ENR1',
    programId: 'PRG1',
    classTitle: 'Math 10',
    programLabel: 'Program A',
    teacherName: 'Teacher One',
    included: true
  });
  assert.equal(enrollment.classTitle, 'Math 10');
  assert.equal(enrollment.teacherName, 'Teacher One');

  const normalized = surveyModel.normalizeStoredSurvey({
    id: 'PTS-1',
    orgId: 'ORG_1',
    studentId: 'STU1',
    status: 'draft',
    notes: 'Follow up',
    offerSwagAfterCompletion: true,
    eligibleSwagIds: ['SWAG1'],
    deliveryMethods: [{ channel: 'email', enabled: true, maxAttempts: 2, sortOrder: 0 }],
    enrollments: [enrollment]
  });
  assert.equal(normalized.status, 'draft');
  assert.equal(normalized.notes, 'Follow up');
  assert.ok(normalized.programs.length >= 1);
  assert.ok(surveyModel.POST_TRAINING_SURVEY_STATUSES.includes('draft'));
  assert.ok(surveyModel.POST_TRAINING_SURVEY_STATUSES.includes('in_progress'));
  assert.ok(surveyModel.POST_TRAINING_SURVEY_STATUSES.includes('completed'));
  assert.ok(surveyModel.POST_TRAINING_SURVEY_STATUSES.includes('closed'));
  assert.ok(surveyModel.POST_TRAINING_SURVEY_STATUSES.includes('swag_sent'));
  const swagSentRow = surveyModel.normalizeStoredSurvey({
    id: 'PTS-2',
    orgId: 'ORG_1',
    studentId: 'STU1',
    status: 'swag_sent',
    swagSentAt: '2026-01-02T12:00:00.000Z',
    swagSentByPersonId: 'P_STAFF'
  });
  assert.equal(swagSentRow.status, 'swag_sent');
  assert.equal(swagSentRow.swagSentByPersonId, 'P_STAFF');
  assert.ok(surveyModel.POST_TRAINING_SURVEY_DELETABLE_STATUSES.includes('new'));
  assert.ok(surveyModel.POST_TRAINING_SURVEY_DELETABLE_STATUSES.includes('completed'));
  assert.ok(surveyModel.POST_TRAINING_SURVEY_DELETABLE_STATUSES.includes('closed'));
  assert.equal(surveyModel.defaultDeliveryMethods().length, 3);
});

test('formatSurveyCreatedDateTimeLabel uses org timezone not raw UTC slice', () => {
  const tz = 'America/Vancouver';
  const label = surveyService.formatSurveyCreatedDateTimeLabel('2026-06-15T07:30:00.000Z', {
    activeOrgTimeZone: tz
  });
  assert.notEqual(label, '2026-06-15 07:30:00');
  assert.match(label, /Jun 15, 2026/);
  assert.match(label, /12:30:00/);
});

test('resolveSurveyStatusForSave preserves status on save and blocks draft after assign', () => {
  assert.equal(surveyService.resolveSurveyStatusForSave('new', 'save'), 'new');
  assert.equal(surveyService.resolveSurveyStatusForSave('in_progress', 'save'), 'in_progress');
  assert.equal(surveyService.resolveSurveyStatusForSave('draft', 'assign'), 'new');
  assert.equal(surveyService.resolveSurveyStatusForSave('new', 'assign'), 'new');
  assert.equal(surveyService.resolveSurveyStatusForSave('in_progress', 'assign'), 'in_progress');
  assert.equal(surveyService.resolveSaveMode({ saveMode: 'save' }), 'save');
});

test('assertSaveModeAllowed rejects draft save after assign', () => {
  assert.throws(
    () => surveyService.assertSaveModeAllowed('new', 'draft', { isCreate: false }),
    /Save Draft is only available/
  );
  assert.throws(
    () => surveyService.assertSaveModeAllowed('new', 'assign', { isCreate: false }),
    /already been assigned/
  );
});

test('assignee history normalizes legacy single assignee', () => {
  const synced = surveyModel.normalizeAssigneeHistory([], {
    assigneePersonId: 'P1',
    assigneeNameSnapshot: 'Alex',
    audit: { createDateTime: '2026-01-01T12:00:00.000Z' }
  });
  assert.equal(synced.activePersonId, 'P1');
  assert.equal(synced.history.length, 1);
  assert.equal(synced.history[0].active, true);
});

test('parseEnrollmentsFromBody reads enrollmentsJson from composer save payload', () => {
  const rows = surveyService.parseEnrollmentsFromBody({
    enrollmentsJson: JSON.stringify([{
      enrollmentPeriodId: 'ENR-1',
      classTitle: 'Algebra',
      programLabel: 'STEM',
      teacherName: 'Taylor',
      included: true
    }])
  });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].classTitle, 'Algebra');
  assert.equal(rows[0].teacherName, 'Taylor');
});

test('assign without enrollments requires notes instead of blocking outright', () => {
  assert.throws(
    () => surveyService.validateSurveyAssignEnrollmentRules('assign', 0, '   '),
  );
  assert.throws(
    () => surveyService.validateSurveyAssignEnrollmentRules('assign', 0, ''),
    /notes describing/i
  );
  surveyService.validateSurveyAssignEnrollmentRules('assign', 0, 'Student completed training off-system in 2024.');
  surveyService.validateSurveyAssignEnrollmentRules('assign', 1, '');
  surveyService.validateSurveyAssignEnrollmentRules('draft', 0, '');
  assert.match(composerJs, /ensureAssignAllowedWithoutEnrollments/);
  assert.doesNotMatch(surveyServiceSrc, /Include at least one class enrollment on the survey/);
});

test('survey service labels delivery channels and modes', () => {
  assert.equal(surveyService.statusLabel('draft'), 'Draft');
  assert.equal(surveyService.statusLabel('in_progress'), 'In Progress');
  assert.equal(surveyService.deliveryChannelLabel('in_person'), 'In Person');
  assert.equal(surveyService.resolveSaveMode({ saveMode: 'draft' }), 'draft');
  assert.equal(surveyService.resolveSaveMode({ saveMode: 'assign' }), 'assign');
  const readTheme = surveyService.statusPresentation('read');
  assert.equal(readTheme.chipClass, 'pts-status-chip--read');
  assert.equal(readTheme.iconClass, 'bi-check-circle-fill');
});

test('existing surveys open with their saved enrollment snapshot, including an empty snapshot', async (t) => {
  const snapshots = [
    [{ enrollmentPeriodId: 'enr-1', classTitle: 'Saved class', programLabel: 'Saved program', teacherName: 'Saved teacher' }],
    []
  ];
  t.mock.method(questionnaireAccess, 'evaluateSurveySectionAdminAccess', async () => true);
  t.mock.method(surveyDeleteAccess, 'evaluateSurveyDeleteAccess', async () => ({}));
  t.mock.method(plannerService, 'buildComposerPayload', () => assert.fail('Existing surveys must never load the planner'));
  t.mock.method(schoolDataService, 'getClassEnrollmentPeriodsByStudentId', async () => []);
  let stored;
  const lookup = t.mock.method(schoolDataService, 'getDataById', async (entityType) => {
    assert.equal(entityType, 'postTrainingSurveys');
    return stored;
  });
  const user = { id: 'admin', activeOrgId: 'org' };
  for (const enrollments of snapshots) {
    stored = surveyModel.normalizeStoredSurvey({ id: 'survey-1', orgId: 'org', studentId: 'student', enrollments });
    const result = await surveyService.getSurveyForEdit('survey-1', 'org', user);
    assert.deepEqual(result.enrollments, stored.enrollments);
  }
  assert.equal(lookup.mock.callCount(), snapshots.length);
});

test('later edits can change which snapshot rows are included without replacing saved class details', async (t) => {
  const saved = surveyModel.normalizeStoredSurvey({
    id: 'survey-1', orgId: 'org', studentId: 'student', status: 'new', studentNameSnapshot: 'Student name',
    enrollments: [{ enrollmentPeriodId: 'enr-1', classId: 'cls-1', classTitle: 'Saved class', teacherName: 'Saved teacher' }]
  });
  t.mock.method(questionnaireAccess, 'evaluateSurveySectionAdminAccess', async () => true);
  t.mock.method(schoolDataService, 'getDataById', async (entityType) => {
    if (entityType === 'postTrainingSurveys') return saved;
    if (entityType === 'students') return { id: 'student' };
    assert.fail('Unexpected lookup for ' + entityType);
  });
  t.mock.method(schoolDataService, 'updateData', async (_type, _id, payload) => payload);
  const user = { id: 'admin', activeOrgId: 'org' };
  const updated = await surveyService.updateSurvey('survey-1', 'org', {
    saveMode: 'save',
    enrollments: [
      { enrollmentPeriodId: 'enr-1', classTitle: 'Replaced class', included: false },
      { enrollmentPeriodId: 'enr-2', classTitle: 'A new live class' }
    ]
  }, user);
  assert.deepEqual(updated.enrollments, [{ ...saved.enrollments[0], included: false }]);
  const notesOnly = await surveyService.updateSurvey('survey-1', 'org', { saveMode: 'save', notes: 'Follow up' }, user);
  assert.deepEqual(notesOnly.enrollments, saved.enrollments);
});

test('planner payload includes org default assignee from delivery defaults policy', async (t) => {
  const deliveryDefaultsModel = require('../MVC/models/school/postTrainingSurveyDeliveryDefaultsPolicyModel');
  const termRegistrationViewService = require('../MVC/services/school/termRegistrationViewService');
  const studentAcademicOverviewService = require('../MVC/services/school/studentAcademicOverviewService');
  const hubEnrollmentListingVisibilityService = require('../MVC/services/school/hubEnrollmentListingVisibilityService');
  t.mock.method(deliveryDefaultsModel, 'getPolicyForOrg', async () => ({
    deliveryMethods: [{ channel: 'email', enabled: true, maxAttempts: 1, sortOrder: 0 }],
    usesCustomDefaults: true,
    defaultAssigneePersonId: 'staff-default',
    defaultAssigneeNameSnapshot: 'Default Assignee'
  }));
  t.mock.method(schoolDataService, 'getDataById', async () => ({ id: 'student-1', personId: 'person-1' }));
  t.mock.method(schoolPersonAccessService, 'getPersonById', async () => ({ name: { first: 'Sam' } }));
  t.mock.method(schoolDataService, 'fetchAllData', async () => []);
  t.mock.method(termRegistrationViewService, 'buildRegistrationSummaries', async () => []);
  t.mock.method(studentAcademicOverviewService, 'buildClassEnrollmentRows', async () => []);
  t.mock.method(hubEnrollmentListingVisibilityService, 'filterClassEnrollmentsForHubListing', (rows) => rows);

  const payload = await plannerService.buildComposerPayload('student-1', { activeOrgId: 'org' });
  assert.equal(payload.defaultAssigneePersonId, 'staff-default');
  assert.equal(payload.defaultAssigneeNameSnapshot, 'Default Assignee');
});

test('staff assignee options resolve Person records in one scoped batch', async (t) => {
  const reqUser = { activeOrgId: 'org' };
  t.mock.method(schoolDataService, 'fetchAllData', async () => [
    { orgId: 'org', personId: 'staff-1' }, { orgId: 'org', personId: 'staff-2' },
    { orgId: 'org', personId: 'staff-2' }, { orgId: 'other', personId: 'external' }
  ]);
  const batch = t.mock.method(schoolPersonAccessService, 'buildPersonByIdMap', async (options) => {
    assert.deepEqual(options, { reqUser, personIds: ['staff-1', 'staff-2'] });
    return new Map([['staff-2', { name: { first: 'Ada' } }]]);
  });
  assert.deepEqual(await plannerService.listStaffAssigneeOptions(reqUser), [
    { personId: 'staff-2', name: 'Ada' }, { personId: 'staff-1', name: 'staff-1' }
  ]);
  assert.equal(batch.mock.callCount(), 1);
});

test('survey form renders from its saved data and fetches options only when their sections open', async () => {
  const section = () => ({
    open: false,
    addEventListener(_event, handler) { this.toggle = handler; }
  });
  const assigneeSection = section();
  const swagSection = section();
  const fields = {
    ptsComposerForm: {},
    ptsComposerEnrollments: { addEventListener() {} },
    ptsComposerAssignee: {},
    ptsComposerOfferSwag: { addEventListener() {} },
    ptsComposerSwagList: { addEventListener() {} },
    ptsSectionAssigneeTitle: { closest: () => assigneeSection },
    ptsSectionSwagTitle: { closest: () => swagSection }
  };
  const document = {
    getElementById: (id) => fields[id] || null,
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {}
  };
  const requests = [];
  const window = {};
  const fetch = async (url, options) => {
    requests.push({ url, body: options.body });
    const list = url.endsWith('/swag-options') ? [{ id: 'swag-1', name: 'Hoodie' }] : [];
    return { ok: true, text: async () => JSON.stringify({ options: list }) };
  };
  vm.runInNewContext(composerJs, { window, document, fetch, Headers, URLSearchParams });
  const composer = window.postTrainingSurveyComposer;
  await composer.mountSurveyFormPage({ survey: {
    id: 'survey-1', status: 'draft', studentId: 'student-1',
    assigneePersonId: 'staff-1', assigneeNameSnapshot: 'Saved assignee',
    enrollments: [{ enrollmentPeriodId: 'enr-1', classTitle: 'Saved class' }],
    offerSwagAfterCompletion: true, eligibleSwagIds: ['swag-1']
  } });
  composer.bindComposerEvents();
  assert.equal(requests.length, 0);
  assert.match(fields.ptsComposerEnrollments.innerHTML, /Saved class/);
  assert.match(fields.ptsComposerAssignee.innerHTML, /Saved assignee/);
  await composer.submitComposer({ onSaved() {} });
  assert.equal(new URLSearchParams(requests[0].body).get('eligibleSwagIds'), 'swag-1');
  assert.equal(new URLSearchParams(requests[0].body).get('assigneePersonId'), 'staff-1');
  assigneeSection.open = true;
  assigneeSection.toggle();
  swagSection.open = true;
  swagSection.toggle();
  await new Promise(setImmediate);
  assert.deepEqual(requests.slice(1).map(({ url }) => url.split('/').at(-1)), ['staff-assignees', 'swag-options']);
  assert.match(fields.ptsComposerSwagList.innerHTML, /data-swag-id="swag-1" checked/);
});

test('show detail route does not auto mark surveys read on open', () => {
  const ctrlSrc = fs.readFileSync(
    path.join(ROOT, 'MVC', 'controllers', 'school', 'postTrainingSurveyController.js'),
    'utf8'
  );
  assert.doesNotMatch(ctrlSrc, /showDetail[\s\S]*markReadIfAssignee/);
  assert.match(ctrlSrc, /markSurveyAsRead/);
});

test('survey list capabilities retire mark read and open completed or closed', () => {
  const row = { status: 'new', createdByPersonId: 'P1', assigneePersonId: 'P2' };
  const caps = surveyService.resolveSurveyListCapabilities(row, { personId: 'P2' }, false);
  assert.equal(caps.canMarkRead, false);
  assert.equal(
    surveyService.resolveSurveyListCapabilities({ ...row, status: 'completed' }, { personId: 'P2' }, false).canOpen,
    true
  );
  assert.equal(
    surveyService.resolveSurveyListCapabilities({ ...row, status: 'closed' }, { personId: 'P2' }, false).canOpen,
    true
  );
  assert.equal(
    surveyService.resolveSurveyListCapabilities({ ...row, status: 'swag_sent' }, { personId: 'P2' }, false).canOpen,
    true
  );
  assert.equal(
    surveyService.resolveSurveyListCapabilities({ ...row, status: 'read' }, { personId: 'P2' }, false).canOpen,
    true
  );
});

test('survey list capabilities gate open; delete uses async delete access service', () => {
  const row = {
    status: 'completed',
    createdByPersonId: 'P_CREATOR',
    assigneePersonId: 'P_ASSIGNEE'
  };
  const creatorCaps = surveyService.resolveSurveyListCapabilities(row, { personId: 'P_CREATOR' }, false);
  assert.equal(creatorCaps.canOpen, true);
  assert.equal(creatorCaps.canDelete, false);
  const assigneeCaps = surveyService.resolveSurveyListCapabilities(row, { personId: 'P_ASSIGNEE' }, false);
  assert.equal(assigneeCaps.canOpen, true);
  assert.equal(assigneeCaps.canDelete, false);
  const outsiderCaps = surveyService.resolveSurveyListCapabilities(row, { personId: 'P_OTHER' }, false);
  assert.equal(outsiderCaps.canOpen, false);
  const adminCaps = surveyService.resolveSurveyListCapabilities(row, { personId: 'P_OTHER' }, true);
  assert.equal(adminCaps.canOpen, true);
});

test('survey delete access service encodes creator and admin-scope rules', () => {
  const src = fs.readFileSync(
    path.join(ROOT, 'MVC', 'services', 'school', 'postTrainingSurveyDeleteAccessService.js'),
    'utf8'
  );
  assert.match(src, /isSurveyCreator/);
  assert.match(src, /OPERATIONS\.DELETE/);
  assert.match(src, /canDeleteSurvey/);
  assert.match(surveyServiceSrc, /assertCanDeleteSurvey/);
  assert.doesNotMatch(surveyServiceSrc, /assertDeletableStatus/);
});

test('survey list view exposes row actions and student open control', () => {
  assert.match(listView, /pts-list-action-timeline/);
  assert.match(listView, /bi-clock-history/);
  assert.match(listView, /studentFileTimeline\/partials\/assets/);
  assert.match(listView, /data-survey-id="<%= row.id %>"/);
  assert.doesNotMatch(listView, /rowStatus !== 'read'/);
  assert.match(listView, /SchoolTimeline\.init/);
  assert.match(surveyModalStyles, /studentFileTimeline\/partials\/styles/);
  assert.match(listView, /pts-list-action-open/);
  assert.match(listView, /pts-list-action-delete/);
  assert.match(listView, /Print survey/);
  assert.match(listView, /Print address/);
  assert.match(listView, /pts-list-action-swag-sent/);
  assert.match(listView, /swag_sent/);
  assert.match(listView, /pts-list-student-open/);
  assert.match(listView, /btn-row-actions-toggle/);
  assert.match(listView, /row-actions-menu/);
  assert.match(listView, /btn-outline-primary btn-sm pts-list-action-open/);
  assert.match(listView, /btn-outline-danger btn-sm pts-list-action-delete/);
  assert.match(listView, /bi-three-dots-vertical/);
  assert.match(listView, /pts-status-chip/);
  assert.doesNotMatch(surveyModalStyles, /\.pts-list-btn-open/);
  assert.match(surveyRoutes, /requireAccess\(SURVEYS, OPERATIONS\.READ\)/);
  assert.match(surveyRoutes, /\/api\/:id\/timeline\/load-options/);
  assert.match(surveyRoutes, /\/api\/:id\/timeline/);
  assert.match(surveyRoutes, /getSurveyTimelineApi/);
  assert.match(surveyRoutes, /getSurveyTimelineLoadOptionsApi/);
  assert.match(listJs, /pts-list-action-timeline/);
  assert.match(listJs, /timeline\.open\(/);
  assert.match(listJs, /window\.SchoolTimeline/);
  assert.match(listJs, /timeline\/load-options/);
  assert.match(listJs, /post-training-surveys\/api/);
  assert.match(listJs, /pts-list-action-swag-sent/);
  assert.match(listJs, /markSwagSentById/);
  assert.match(listJs, /\/timeline/);
  assert.match(listView, /href="\/school\/post-training-surveys\/new"/);
  assert.doesNotMatch(listView, /postTrainingSurveyStudentSearchModal/);
  assert.doesNotMatch(listView, /postTrainingSurveyComposerModal/);
  assert.doesNotMatch(listJs, /btnPtsNewSurvey/);
  assert.match(surveyRoutes, /router\.get\('\/new'/);
  assert.match(surveyRoutes, /showNewForm/);
  assert.match(controllerSrc, /exports\.showNewForm/);
  assert.match(controllerSrc, /assigneePersonId: String\(payload\.defaultAssigneePersonId/);
  assert.match(composerJs, /defaultAssigneePersonId/);
  assert.match(surveyServiceSrc, /deliveryDefaults\?\.defaultAssigneePersonId/);
});

test('new survey form page uses inline student search and composer form', () => {
  const newView = fs.readFileSync(
    path.join(ROOT, 'MVC', 'views', 'school', 'survey', 'postTrainingSurveyNew.ejs'),
    'utf8'
  );
  const newPageJs = fs.readFileSync(
    path.join(ROOT, 'public', 'scripts', 'postTrainingSurveyNewPage.js'),
    'utf8'
  );
  assert.match(newView, /postTrainingSurveyStudentSearchPanel/);
  assert.match(newView, /ptsSectionsStartOpen:\s*true/);
  assert.match(newView, /ptsSurveyFormBoot/);
  const newFormHtml = ejs.render(newView, {
    showComposerForm: true,
    survey: { id: '', studentId: 'STU1', status: 'draft', canOpen: true, enrollments: [] }
  }, {
    filename: path.join(ROOT, 'MVC', 'views', 'school', 'survey', 'postTrainingSurveyNew.ejs'),
    views: [path.join(ROOT, 'MVC', 'views')]
  });
  assert.match(newFormHtml, /<details class="pts-survey-section pts-survey-section--enrollments"[^>]*\bopen\b/);
  assert.match(newFormHtml, /<details class="pts-survey-section pts-survey-section--assignee"[^>]*\bopen\b/);
  assert.match(newPageJs, /ptsNewStudentSearchInput/);
  assert.match(newPageJs, /studentId/);
});

test('survey status chip styles apply on list page not only inside modals', () => {
  assert.match(surveyModalStyles, /\.pts-status-chip--draft\s*\{/);
  assert.match(surveyModalStyles, /\.pts-status-chip--new\s*\{/);
  assert.match(surveyModalStyles, /\.pts-status-chip--progress\s*\{/);
  assert.match(surveyModalStyles, /\.pts-status-chip--read\s*\{/);
  assert.match(surveyModalStyles, /\.pts-status-chip--completed\s*\{/);
  assert.match(surveyModalStyles, /\.pts-status-chip--closed\s*\{/);
  assert.match(surveyModalStyles, /\.pts-status-chip--swag-sent\s*\{/);
  assert.doesNotMatch(surveyModalStyles, /\.pts-survey-modal \.pts-status-chip--draft/);
});

test('composer fields use tinted section headers and assignee after swag', () => {
  const enrollIdx = composerFields.indexOf('ptsSectionEnrollmentsTitle');
  const assigneeIdx = composerFields.indexOf('ptsSectionAssigneeTitle');
  const swagIdx = composerFields.indexOf('ptsSectionSwagTitle');
  assert.ok(enrollIdx >= 0 && swagIdx > enrollIdx && assigneeIdx > swagIdx);
  assert.match(composerFields, /pts-survey-section--enrollments/);
  assert.match(composerFields, /pts-survey-section--assignee/);
});

test('survey form sections start collapsed with space before the open response summary', () => {
  const schoolViews = path.join(ROOT, 'MVC', 'views');
  const html = ejs.render(surveyFormPage, {
    survey: {
      id: 'survey-1',
      status: 'completed',
      canOpen: true,
      canAddSurveyUpdate: true,
      studentResponse: { answers: [], overallMark: 8 }
    }
  }, {
    filename: path.join(schoolViews, 'school', 'survey', 'postTrainingSurveyDetail.ejs'),
    views: [schoolViews]
  });
  for (const section of ['enrollments', 'notes', 'delivery', 'swag', 'assignee']) {
    assert.match(html, new RegExp(`<details class="pts-survey-section pts-survey-section--${section}"[^>]*>\\s*<summary\\b`));
  }
  assert.match(html, /<\/details>\s*<\/div>\s*<div class="mt-4">\s*<details open[^>]*>\s*<summary[^>]*>\s*<span[^>]*>Student survey response/);
  assert.match(html, /<a[^>]*id="ptsOpenSurveyFromForm"[^>]*target="_blank"[^>]*rel="noopener noreferrer"/);
  assert.equal((html.match(/id="ptsOpenSurveyFromForm"/g) || []).length, 1);
  assert.doesNotMatch(ejs.render(composerFields), /<details\b/);
});

test('Open Survey uses new-tab links and respects the survey status', () => {
  const document = { readyState: 'loading', addEventListener() {} };
  const window = {};
  vm.runInNewContext(updateModalJs, { window, document });
  const { syncOpenSurveyLink } = window.postTrainingSurveyUpdateModal;
  const attributes = new Map();
  const classes = new Set();
  const link = {
    setAttribute: (key, value) => attributes.set(key, value),
    removeAttribute: (key) => attributes.delete(key),
    classList: { toggle: (key, on) => on ? classes.add(key) : classes.delete(key) }
  };
  for (const status of ['new', 'read', 'in_progress', 'completed']) {
    syncOpenSurveyLink(link, { surveyId: 'survey-1', surveyStatus: status });
    assert.equal(attributes.get('href'), '/school/post-training-surveys/survey-1/assisted-response?mode=collect');
    assert.equal(classes.has('d-none'), false);
  }
  syncOpenSurveyLink(link, { surveyId: 'survey-1', surveyStatus: 'completed', canAdminEditCompletedSurvey: true });
  assert.match(attributes.get('href'), /mode=admin_edit$/);
  syncOpenSurveyLink(link, { surveyId: 'survey-1', surveyStatus: 'in_progress', canAdminEditCompletedSurvey: true });
  assert.match(attributes.get('href'), /mode=admin_edit$/);
  syncOpenSurveyLink(link, { surveyId: 'survey-1', surveyStatus: 'in_progress', canAdminEditCompletedSurvey: false });
  assert.match(attributes.get('href'), /mode=collect$/);
  for (const status of ['draft', 'closed']) {
    syncOpenSurveyLink(link, { surveyId: 'survey-1', surveyStatus: status });
    assert.equal(attributes.has('href'), false);
    assert.equal(classes.has('d-none'), true);
  }
  assert.match(updateModalPartial, /<a[^>]*id="ptsOpenAssistedSurvey"[^>]*target="_blank"[^>]*rel="noopener noreferrer"/);
  assert.doesNotMatch(updateModalJs, /global\.open\(|global\.location\.assign\(/);
  assert.match(updateModalJs, /SchoolModalStack\.raiseAboveOpenModals/);
  assert.match(updateModalJs, /SchoolModalStack\.mountModalToBody/);
});

test('email preview modal exposes editable recipient and primary action row', () => {
  assert.match(updateModalPartial, /id="ptsSurveyEmailRecipientInput"/);
  assert.doesNotMatch(updateModalPartial, /id="ptsSurveyEmailCopyLink"/);
  assert.doesNotMatch(updateModalPartial, /ptsSurveyEmailLinkNotice/);
  assert.doesNotMatch(updateModalPartial, /ptsSurveyEmailPreviewLink/);
  assert.match(updateModalPartial, /pts-survey-primary-actions/);
  assert.match(updateModalPartial, /btnPtsViewSurveyTimeline/);
  assert.match(updateModalJs, /pts-email-recipient::/);
});

test('survey primary action row separates outreach buttons from save actions', () => {
  assert.match(composerActions, /pts-survey-primary-actions/);
  assert.doesNotMatch(composerActions, /pts-survey-primary-actions[\s\S]*btn-lg/);
  const primaryPos = composerActions.indexOf('pts-survey-primary-actions');
  const secondaryPos = composerActions.indexOf('pts-survey-secondary-actions');
  assert.ok(primaryPos >= 0 && secondaryPos > primaryPos);
  assert.match(surveyFormPage, /pts-survey-primary-actions/);
});

test('delivery recipient selection accepts custom staff-entered emails', () => {
  const onFile = ['student@school.test'];
  assert.deepEqual(
    surveyEmailDeliveryService.selectRecipientEmails(onFile, ['custom@family.test']),
    ['custom@family.test']
  );
  assert.deepEqual(
    surveyEmailDeliveryService.selectRecipientEmails(onFile, ['student@school.test']),
    ['student@school.test']
  );
  assert.throws(
    () => surveyEmailDeliveryService.selectRecipientEmails(onFile, ['bad-address']),
    (error) => error.statusCode === 400
  );
});

test('student survey engagement activity entries and timeline source', () => {
  const opened = surveyActivityService.buildSurveyInvitationOpenedEntry({ tokenId: 'tok-1' });
  assert.equal(opened.type, 'survey_invitation_opened');
  assert.equal(opened.email.attemptId, 'tok-1');
  const started = surveyActivityService.buildSurveyStartedEntry({ tokenId: 'tok-1' });
  assert.equal(started.type, 'survey_started');
  const failed = surveyActivityService.buildSurveyAuthFailedEntry({ tokenId: 'tok-1', locked: true });
  assert.match(failed.detail, /locked/i);
  assert.equal(surveyTimelineService.resolveSurveyEventSource({ type: 'survey_auth_failed' }), 'student');
  assert.ok(surveyTimelineService.SURVEY_TIMELINE_SOURCE_KEYS.includes('student'));
});

test('survey update modal and detail wiring', () => {
  assert.match(updateModalPartial, /ptsUpdateNotes/);
  assert.match(updateModalPartial, /id="ptsUpdateSaveAction"/);
  assert.match(composerActions, /ptsComposerAddUpdate/);
  assert.match(surveyFormPage, /postTrainingSurveyUpdateModal/);
  assert.match(surveyFormPage, /attendanceExcuseReasonPickerClient/);
  assert.match(surveyFormPage, /surveyUpdateReasons/);
  assert.match(updateModalJs, /\/updates/);
  assert.doesNotMatch(listView, /pts-list-action-mark-read/);
});

test('survey update reason policy exposes outreach defaults', () => {
  const policy = updateReasonPolicyService.resolvePolicy(updateReasonPolicyService.DEFAULT_POLICY);
  assert.ok(policy.reasons.length >= 5);
  assert.ok(policy.reasons.some((row) => /email/i.test(row)));
  assert.ok(policy.notesByOutcome.in_progress.length >= 3);
  assert.ok(policy.notesByOutcome.completed.length >= 1);
});

test('survey update notesByOutcome policy migrates legacy reasons', () => {
  const migrated = updateReasonPolicyService.normalizePolicyFromStored({ reasons: ['Email sent manually.'] });
  assert.ok(migrated.notesByOutcome.in_progress.some((row) => /email sent manually/i.test(row)));
  assert.equal(Array.isArray(migrated.notesByOutcome.closed), true);
});

test('survey update activity and timeline channel mapping', () => {
  const entry = surveyActivityService.buildSurveyUpdateActivityEntry({
    updateChannel: 'phone',
    notes: 'Left voicemail.',
    outcome: 'in_progress',
    recordedAt: '2026-02-01T15:00:00.000Z'
  }, { id: 'U1', name: 'Staff' });
  assert.equal(entry.type, 'survey_update');
  assert.equal(entry.updateChannel, 'phone');
  assert.equal(
    surveyTimelineService.resolveSurveyEventSource({ type: 'survey_update', updateChannel: 'meeting' }),
    'meeting'
  );
  assert.equal(
    surveyTimelineService.resolveSurveyEventSource({ type: 'survey_update', updateChannel: 'email' }),
    'email'
  );
  assert.ok(surveyTimelineService.SURVEY_TIMELINE_SOURCE_KEYS.includes('email'));
  assert.ok(surveyTimelineService.SURVEY_TIMELINE_SOURCE_KEYS.includes('phone'));
  assert.ok(surveyTimelineService.SURVEY_TIMELINE_SOURCE_KEYS.includes('meeting'));
});

test('survey update access service encodes assignee and draft rules', () => {
  assert.match(updateAccessServiceSrc, /surveyAllowsUpdates/);
  assert.match(updateAccessServiceSrc, /isActiveAssignee/);
  assert.match(updateAccessServiceSrc, /canAddSurveyUpdate/);
  assert.match(updateAccessServiceSrc, /canEditSurveyUpdateTimestamp/);
  assert.match(updateAccessServiceSrc, /canManageSurveyUpdateReasons/);
});

test('survey list view formats created column with formatOrgDateTime', () => {
  assert.match(listView, /formatOrgDateTime\(row\.audit\.createDateTime\)/);
});

test('composer hub formats created dates with AppOrgDateTime', () => {
  assert.match(composerJs, /formatSurveyCreatedDisplay/);
  assert.match(composerJs, /AppOrgDateTime\.formatInstant/);
});

test('composer shows save only after survey leaves draft status', () => {
  assert.match(composerJs, /ptsComposerSave/);
  assert.match(composerJs, /surveyIsDraftPhase/);
  assert.match(composerJs, /saveComposer\('save'/);
  assert.match(composerJs, /reassignAssigneePersonId/);
});

test('composer mutations use global waiting modal via showLoading', () => {
  assert.match(composerJs, /beginSurveyOperation/);
  assert.match(composerJs, /showLoading/);
  assert.match(composerJs, /saveOperationLabel\(saveMode\)/);
  assert.match(composerJs, /beginSurveyOperation\('Delete'/);
  assert.match(listJs, /beginSurveyOperation/);
});

test('composer modal uses xl layout and save draft assign without assignee search', () => {
  assert.match(composerModal, /modal-xl/);
  assert.match(composerActions, /id="ptsComposerSaveDraft"/);
  assert.match(composerActions, /id="ptsComposerSaveAssign"/);
  assert.match(composerFields, /id="ptsComposerDeliveryList"/);
  assert.match(composerFields, /id="ptsComposerEnrollments"/);
  assert.doesNotMatch(composerFields, /ptsComposerAssigneeSearch/);
  assert.match(surveyFormPage, /ptsSurveyFormBoot/);
  assert.match(surveyFormPage, /postTrainingSurveyFormPage\.js/);
  assert.match(composerJs, /openComposerForSurvey/);
  assert.match(composerJs, /mountSurveyFormPage/);
  assert.match(composerJs, /promptInlineSaveSuccess/);
  assert.match(composerJs, /messageModalReady/);
  assert.match(composerJs, /saveMode/);
  assert.match(composerJs, /ptsComposerDelete/);
  assert.match(composerJs, /state\.canDelete/);
  assert.doesNotMatch(composerJs, /DELETABLE_STATUSES/);
  assert.match(composerJs, /ptsComposerAddUpdate/);
  assert.match(composerJs, /addSurveyUpdate|openSurveyUpdateModalFromState/);
});

test('email template service renders placeholders and branded preview html', () => {
  const reqUser = { activeOrg: { name: 'Test Org' } };
  const preview = emailTemplateService.buildTemplatePreview(reqUser, {
    subjectTemplate: 'Survey for {{STUDENT_NAME}}',
    bodyTextTemplate: 'Link: {{SURVEY_LINK}}',
    bodyHtmlTemplate: '<p>Hi {{STUDENT_FIRST_NAME}}</p>'
  });
  assert.match(preview.subject, /Alex Student/);
  assert.match(preview.plainText, /sample-preview-link/);
  assert.ok(preview.htmlBody.length > 50);
  assert.match(preview.htmlBody, /<html/i);
  assert.equal(emailTemplateService.PLACEHOLDER_DEFINITIONS.some((row) => row.token === 'SURVEY_LINK'), true);
});

test('email template model requires template name', () => {
  assert.throws(() => emailTemplateModel.sanitizeInput({ orgId: '900000' }), /name is required/i);
});

test('survey activity timeline synthesizes legacy assignee and read events', () => {
  const timeline = surveyActivityService.buildSurveyActivityTimeline({
    id: 'PTS-2026-ABC',
    studentId: 'STU-1',
    studentNameSnapshot: 'Alex Student',
    status: 'read',
    createdByNameSnapshot: 'Creator One',
    audit: { createDateTime: '2026-01-10T12:00:00.000Z' },
    assigneeHistory: [{
      personId: 'P1',
      nameSnapshot: 'Staff A',
      assignedAt: '2026-01-10T12:05:00.000Z',
      disabledAt: '2026-01-11T09:00:00.000Z',
      active: false
    }],
    readAt: '2026-01-12T15:00:00.000Z',
    activityLog: []
  }, {}, (iso) => iso);

  assert.ok(timeline.events.length >= 3);
  assert.equal(timeline.surveyId, 'PTS-2026-ABC');
  assert.ok(timeline.events.some((row) => row.type === 'created'));
  assert.ok(timeline.events.some((row) => row.type === 'assignee_changed'));
  assert.ok(timeline.events.some((row) => row.type === 'status_changed' && row.title === 'Marked as read'));
});

test('survey activity log merges with synthesis and dedupes created', () => {
  const at = '2026-01-10T12:00:00.000Z';
  const entry = surveyActivityService.buildCreatedActivityEntry({
    status: 'new',
    assigneeNameSnapshot: 'Staff A',
    audit: { createDateTime: at }
  }, { id: 'U1', name: 'Creator' });
  const timeline = surveyActivityService.buildSurveyActivityTimeline({
    id: 'PTS-X',
    studentNameSnapshot: 'Student',
    status: 'new',
    createdByNameSnapshot: 'Creator',
    audit: { createDateTime: at },
    activityLog: [entry]
  }, {}, (iso) => iso);

  const createdEvents = timeline.events.filter((row) => row.type === 'created');
  assert.equal(createdEvents.length, 1);
});

test('status changed activity entry records new to read', () => {
  const entry = surveyActivityService.buildStatusChangedActivityEntry('new', 'read', { id: 'U2', name: 'Reader' }, '2026-01-12T15:00:00.000Z');
  assert.ok(entry);
  assert.equal(entry.type, 'status_changed');
  assert.equal(entry.changes[0].from, 'New');
  assert.equal(entry.changes[0].to, 'Read (legacy)');
});

test('survey timeline resolveSurveyEventSource classifies notes and assignee', () => {
  assert.equal(surveyTimelineService.resolveSurveyEventSource({ type: 'created' }), 'creation');
  assert.equal(surveyTimelineService.resolveSurveyEventSource({ type: 'assignee_changed' }), 'assignee');
  assert.equal(surveyTimelineService.resolveSurveyEventSource({
    type: 'updated',
    changes: [{ path: 'notes' }]
  }), 'notes');
  assert.equal(surveyTimelineService.resolveSurveyEventSource({
    type: 'updated',
    changes: [{ path: 'notes' }, { path: 'status' }]
  }), 'modifications');
});

test('schoolTimelineShared normalizeTimelineSources respects custom key lists', () => {
  const keys = ['creation', 'notes'];
  assert.deepEqual(schoolTimelineShared.normalizeTimelineSources(['notes'], keys), ['notes']);
  assert.deepEqual(schoolTimelineShared.normalizeTimelineSources([], keys), keys);
});

test('survey model normalizes activity log entries', () => {
  const log = surveyModel.normalizeActivityLog([
    { at: '2026-01-01T00:00:00.000Z', type: 'updated', title: 'Survey updated', actorName: 'A', changes: [] },
    {
      at: '2026-01-02T00:00:00.000Z',
      type: 'survey_update',
      title: 'Email update',
      actorName: 'B',
      updateChannel: 'email',
      outcome: 'in_progress',
      changes: []
    },
    { type: 'invalid' }
  ]);
  assert.equal(log.length, 2);
  assert.equal(log[0].type, 'updated');
  assert.equal(log[1].updateChannel, 'email');
  assert.equal(log[1].outcome, 'in_progress');
});

test('survey list exposes email templates toolbar and modal wiring', () => {
  assert.match(listView, /optionalToolbarSecondRow: ptsEmailTemplatesSecondRow/);
  assert.match(listView, /btnPtsEmailTemplates/);
  assert.match(listView, /canManageEmailTemplates/);
  assert.match(listView, /postTrainingSurveyEmailTemplatesModal/);
  assert.match(emailTemplatesModal, /ptsEtplPlainPane/);
  assert.match(emailTemplatesModal, /ptsEtplHtmlPane/);
  assert.match(emailTemplatesModal, /ptsEtplPreviewPane/);
  assert.match(emailTemplatesJs, /API_BASE \+ '\/preview'/);
  assert.match(emailTemplatesJs, /NotificationCenterEmailPreviewDevices/);
  assert.match(emailTemplatesJs, /SchoolModalStack/);
  assert.match(emailTemplatesJs, /showEtplModal/);
  assert.match(listView, /schoolModalStack\.js/);
});

test('survey update modal exposes email delivery, timeline, and responsive preview actions', () => {
  assert.match(updateModalPartial, /Add Updates\/Actions to Survey/);
  assert.match(updateModalPartial, /ptsUpdateSaveAction/);
  assert.match(updateModalPartial, /ptsSurveyEmailCopyForClient/);
  assert.match(updateModalJs, /copyEmailPreviewForClient/);
  assert.match(composerActions, /pts-survey-page-timeline-btn/);
  assert.match(updateModalPartial, /btnPtsViewSurveyTimeline/);
  assert.match(updateModalPartial, /ptsEmailSentCount/);
  assert.match(updateModalPartial, /ptsEmailPendingCount/);
  assert.match(updateModalPartial, /ptsEmailFailedCount/);
  assert.match(updateModalPartial, /ptsEmailTemplateSelect/);
  assert.match(updateModalPartial, /ptsSurveyEmailPreviewFrame/);
  assert.match(updateModalPartial, /data-pts-email-device="mobile"/);
  assert.match(updateModalJs, /email\/status/);
  assert.match(updateModalJs, /email\/preview/);
  assert.match(updateModalJs, /email\/send/);
  assert.match(updateModalJs, /ptsSurveyEmailSchedule/);
  assert.match(surveyRoutes, /email\/status/);
  assert.match(surveyRoutes, /email\/preview/);
  assert.match(surveyRoutes, /email\/send/);
});

test('survey email activity is recorded as an email timeline event', () => {
  const entry = surveyActivityService.buildSurveyEmailActivityEntry({
    attemptId: 'PST-ATTEMPT',
    outboxId: 'EMOBX-1',
    templateName: 'Student invitation',
    recipient: 'alex@example.com',
    status: 'sent'
  }, { id: 'U1', name: 'Staff' });
  assert.equal(entry.type, 'survey_email');
  assert.equal(entry.email.status, 'sent');
  assert.equal(surveyTimelineService.resolveSurveyEventSource(entry), 'email');
  assert.equal(surveyTimelineService.resolveSurveyEventSource({ type: 'survey_response' }), 'status_changes');
});

test('public survey completion route is mounted outside authenticated survey routes', () => {
  const publicRoutes = fs.readFileSync(
    path.join(ROOT, 'MVC', 'routes', 'schoolPostTrainingSurveyPublicRoutes.js'),
    'utf8'
  );
  assert.match(mainRoute, /post-training-surveys\/public/);
  assert.match(publicRoutes, /respond\/:token/);
  assert.match(publicRoutes, /verify/);
  assert.match(publicRoutes, /complete/);
  assert.match(publicRoutes, /respond\/:token\/questionnaire/);
  assert.match(publicRoutes, /respond\/:token\/swag/);
  assert.match(fs.readFileSync(path.join(ROOT, 'MVC', 'views', 'school', 'survey', 'partials', 'postTrainingSurveyVerification.ejs'), 'utf8'), /postTrainingSurveyVerificationForm/);
  assert.match(surveyRoutes, /\/api\/questionnaire/);
  assert.match(surveyRoutes, /\/questionnaire\/preview/);
  assert.match(fs.readFileSync(path.join(ROOT, 'MVC', 'services', 'school', 'postTrainingSurveyEmailDeliveryService.js'), 'utf8'), /verifyPublicSurvey/);
  assert.match(surveyFormPage, /notificationCenterEmailPreviewDevices/);
});

test('manifest registers post training survey questionnaire entity', () => {
  const entity = (manifest.dataEntities || []).find((row) => row.entityType === 'postTrainingSurveyQuestionnaire');
  assert.equal(entity?.collectionName, 'schoolPostTrainingSurveyQuestionnaires');
});

test('survey list exposes questionnaire manager when permitted', () => {
  assert.match(listView, /canManageQuestionnaire/);
  assert.match(listView, /btnPtsSurveyQuestions/);
  assert.match(listView, /postTrainingSurveyQuestionnaireModal/);
  assert.match(surveyFormPage, /postTrainingSurveyStudentResponseSummary/);
});

test('survey update channels and authoritative server rules', () => {
  assert.ok(surveyModel.POST_TRAINING_SURVEY_UPDATE_CHANNELS.includes('phone_survey'));
  assert.match(surveyServiceSrc, /EMAIL_UPDATE_BLOCKED_STATUSES/);
  assert.match(surveyServiceSrc, /recordEmailOutreachFromPlatform/);
  assert.match(surveyServiceSrc, /revokeActiveInvitationsForSurvey/);
  assert.match(updateAccessServiceSrc, /token !== 'closed'/);
  assert.match(updateAccessServiceSrc, /canAdminEditCompletedSurvey/);
  assert.match(
    fs.readFileSync(path.join(ROOT, 'MVC', 'services', 'school', 'postTrainingSurveyEmailDeliveryService.js'), 'utf8'),
    /recordEmailOutreachFromPlatform/
  );
});

test('staff display student response merges pending swag drafts for summary', async (t) => {
  const survey = {
    orgId: 'org-1',
    eligibleSwagIds: ['shirt'],
    studentResponse: {
      submittedAt: '2026-12-27T12:00:00.000Z',
      answers: [],
      swagOffer: { status: 'pending', itemIds: ['shirt'] }
    },
    publicInviteDraft: {
      swagDraft: {
        itemId: 'shirt',
        sizeId: 'large',
        colorId: 'navy',
        savedAt: '2026-12-27T21:00:00.000Z'
      }
    }
  };
  t.mock.method(postTrainingSurveySwagService, 'listAvailableItems', async () => [{
    id: 'shirt',
    name: 'Training shirt',
    sizes: [{ id: 'large', name: 'Large' }],
    colors: [{ id: 'navy', name: 'Navy' }]
  }]);
  const display = await assistedResponseService.buildStaffDisplayStudentResponse(survey);
  assert.equal(display.swagOffer.selection.itemName, 'Training shirt');
  assert.equal(display.swagOffer.selection.sizeName, 'Large');
});

test('detail composer boot prefers displayStatus over stored completed status', () => {
  assert.match(composerJs, /displayStatus/);
  assert.match(composerJs, /resolveSurveyStatusToken/);
});

test('completed surveys with pending SWAG display as in progress', () => {
  const surveyService = require('../MVC/services/school/postTrainingSurveyService');
  const survey = {
    status: 'completed',
    offerSwagAfterCompletion: true,
    studentResponse: {
      submittedAt: '2026-12-27T12:00:00.000Z',
      swagOffer: { status: 'pending', itemIds: ['shirt'] }
    }
  };
  assert.equal(surveyService.effectiveSurveyStatus(survey), 'in_progress');
  assert.equal(surveyService.statusLabel(surveyService.effectiveSurveyStatus(survey)), 'In Progress');
});

test('questionnaire save resets swag draft to item step before continuing to SWAG', () => {
  const preserved = assistedResponseService.preserveSwagDraftsAfterQuestionnaireSave({
    eligibleSwagIds: ['shirt'],
    assistedSwagDraft: { itemId: 'shirt', showAddressPage: true },
    publicInviteDraft: {
      swagDraft: { itemId: 'shirt', showAddressPage: true }
    }
  }, ['shirt']);
  assert.equal(preserved.assistedSwagDraft.showAddressPage, false);
  assert.equal(preserved.publicInviteDraft.swagDraft.showAddressPage, false);
});

test('assisted swag draft includes student email swag progress from publicInviteDraft', () => {
  const survey = {
    assistedSwagDraft: null,
    publicInviteDraft: {
      swagDraft: {
        itemId: 'shirt',
        sizeId: 'large',
        colorId: 'navy',
        showAddressPage: true,
        savedAt: '2026-12-27T21:00:00.000Z',
        deliveryAddress: { line1: '15 Training Avenue', city: 'Metro', state: 'CO', postalCode: '80202', country: 'US' }
      }
    }
  };
  const draft = assistedResponseService.resolveAssistedSwagDraft(survey);
  assert.equal(draft.itemId, 'shirt');
  assert.equal(draft.sizeId, 'large');
  assert.equal(draft.deliveryAddress.line1, '15 Training Avenue');
  assert.equal(draft.showAddressPage, true);
});

test('assisted collect draft includes student email progress from publicInviteDraft', () => {
  const questionnaire = {
    version: 3,
    questions: [
      { id: 'q1', type: 'text' },
      { id: 'q2', type: 'text' }
    ]
  };
  const survey = {
    assistedCollectDraft: null,
    publicInviteDraft: {
      savedAt: '2026-12-27T20:00:00.000Z',
      answers: [
        { questionId: 'q1', value: 'Student answer', comment: '' },
        { questionId: 'q2', value: '8', comment: 'Good' }
      ]
    }
  };
  const answers = assistedResponseService.resolveCollectDraftAnswers(survey, questionnaire);
  assert.equal(answers.length, 2);
  assert.equal(answers[0].value, 'Student answer');
  assert.equal(answers[1].value, '8');
  assert.equal(answers[1].comment, 'Good');
});

test('assisted response routes and update modal UX wiring', () => {
  assert.match(surveyRoutes, /assisted-response\/swag/);
  assert.match(surveyRoutes, /assisted-response\/complete/);
  assert.match(surveyRoutes, /assisted-response\/swag/);
  assert.match(controllerSrc, /showAssistedResponse/);
  assert.match(controllerSrc, /showAssistedSwag/);
  assert.match(controllerSrc, /submitAssistedSwagApi/);
  assert.match(controllerSrc, /completeAssistedResponseApi/);
  assert.match(controllerSrc, /renderStudentSurvey\(req, res, responseContext, \{ assistedSurveyId: id \}\)/);
  assert.match(fs.readFileSync(path.join(ROOT, 'public', 'scripts', 'postTrainingSurveyPublicForm.js'), 'utf8'), /boot\.mode/);
  assert.doesNotMatch(controllerSrc, /postTrainingSurveyAssistedForm\.js/);
  assert.match(updateModalPartial, /Pick Note/);
  assert.match(updateModalPartial, /ptsOpenAssistedSurvey/);
  assert.doesNotMatch(updateModalPartial, /ptsUpdateSaveCompleted/);
  assert.match(updateModalJs, /assisted-response/);
  assert.match(surveyRoutes, /assisted-response\/save-progress/);
  assert.match(surveyFormPage, /ptsMarkSurveyClosed/);
  assert.match(composerJs, /notesByOutcome/);
  assert.match(surveyFormPage, /notesByOutcome/);
});

test('phone_survey timeline source maps to phone', () => {
  assert.equal(
    surveyTimelineService.resolveSurveyEventSource({ type: 'survey_update', updateChannel: 'phone_survey' }),
    'phone'
  );
  assert.match(surveyActivityService.updateChannelLabel('phone_survey'), /phone/i);
});

test('survey email send uses delivery HTML render without in-app base64 inlining', () => {
  const deliverySrc = fs.readFileSync(
    path.join(ROOT, 'MVC', 'services', 'school', 'postTrainingSurveyEmailDeliveryService.js'),
    'utf8'
  );
  assert.match(deliverySrc, /forInAppPreview:\s*false/);
  assert.match(deliverySrc, /prepareEmailHtmlForDelivery/);
  assert.match(deliverySrc, /surveyLink/);
  assert.match(deliverySrc, /recordPublicSurveyEngagement/);
});

test('survey fulfillment capabilities expose print and SWAG Sent actions', () => {
  const submittedRow = {
    status: 'completed',
    assigneePersonId: 'P2',
    studentResponse: {
      submittedAt: '2026-01-01T00:00:00.000Z',
      swagOffer: {
        deliveryAddress: { line1: '100 Main St', city: 'Calgary', province: 'AB', postalCode: 'T2P 1A1', country: 'Canada' }
      }
    }
  };
  const caps = surveyService.resolveSurveyFulfillmentCapabilities(
    submittedRow,
    { canAddSurveyUpdate: true, canManageSurveySwagDelivery: false },
    { personId: 'P2' }
  );
  assert.equal(caps.canPrintSurvey, true);
  assert.equal(caps.canPrintAddress, true);
  assert.equal(caps.canMarkSwagSent, true);
  const decorated = surveyService.decorateListRow(
    submittedRow,
    surveyService.resolveSurveyListCapabilities(submittedRow, { personId: 'P2' }, false),
    { personId: 'P2' },
    { canAddSurveyUpdate: true, canManageSurveySwagDelivery: false },
    null
  );
  assert.equal(decorated.canPrintSurvey, true);
  assert.equal(decorated.canMarkSwagSent, true);
  assert.equal(surveyService.isSurveyFulfillmentLocked('swag_sent'), true);
  assert.equal(surveyService.isSurveyFulfillmentLocked('closed'), true);
  assert.equal(surveyService.isSurveyFulfillmentLocked('completed'), false);
  assert.equal(surveyService.statusLabel('swag_sent'), 'SWAG Sent');
});

test('surveyAllowsUpdates rejects swag_sent status', () => {
  const updateAccess = require('../MVC/services/school/postTrainingSurveyUpdateAccessService');
  assert.equal(updateAccess.surveyAllowsUpdates('swag_sent'), false);
  assert.equal(updateAccess.surveyAllowsUpdates('closed'), false);
  assert.equal(updateAccess.surveyAllowsUpdates('in_progress'), true);
});

test('composer actions and script wire print and SWAG Sent controls', () => {
  assert.match(composerActions, /ptsPrintSurvey/);
  assert.match(composerActions, /ptsPrintAddress/);
  assert.match(composerActions, /ptsMarkSwagSent/);
  assert.match(composerJs, /markSwagSentById/);
  assert.match(composerJs, /swag_sent/);
  assert.match(controllerSrc, /markSurveyAsSwagSent/);
  assert.match(controllerSrc, /buildSurveyPrintContext/);
  const printView = fs.readFileSync(
    path.join(ROOT, 'MVC', 'views', 'school', 'survey', 'postTrainingSurveyPrint.ejs'),
    'utf8'
  );
  const printMeta = fs.readFileSync(
    path.join(ROOT, 'MVC', 'views', 'school', 'survey', 'partials', 'postTrainingSurveyPrintSurveyMeta.ejs'),
    'utf8'
  );
  assert.match(printView, /print-logo/);
  assert.match(printMeta, /Marked classes/);
  assert.match(printMeta, /SWAG items assigned/);
  assert.match(printMeta, /print-swag-inline/);
  assert.match(surveyServiceSrc, /assignedSwagItems/);
  assert.match(surveyServiceSrc, /includedEnrollments/);
});

test('survey email recipient resolves the linked person instead of treating student record ID as person ID', () => {
  assert.equal(
    surveyEmailDeliveryService.resolveRecipientPersonId({
      survey: { studentId: 'STU-REC-1' },
      student: { id: 'STU-REC-1', personId: 'PERSON-1' }
    }),
    'PERSON-1'
  );
  assert.match(
    fs.readFileSync(path.join(ROOT, 'MVC', 'services', 'school', 'postTrainingSurveyEmailDeliveryService.js'), 'utf8'),
    /getDataById\('students', survey\?\.studentId/
  );
});
