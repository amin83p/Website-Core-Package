const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const repoPublicRoot = path.resolve(__dirname, '../../../public');

function read(relPath) {
  return fs.readFileSync(path.join(root, relPath), 'utf8');
}

test('create class from template rail is wired on master schedule', () => {
  const view = read('MVC/views/school/schedule/partials/personScheduleCalendarShell.ejs');
  const controller = read('MVC/controllers/school/scheduleController.js');
  const viewer = read('public/scripts/masterScheduleViewer.js');
  const script = read('public/scripts/masterScheduleCreateClassFromTemplate.js');
  const modalScript = fs.readFileSync(path.join(repoPublicRoot, 'scripts/classCreateFromTemplateModal.js'), 'utf8');

  const toggleAt = view.indexOf('data-schedule-admin-action="toggle-on-screen-manage"');
  const createAt = view.indexOf('data-schedule-admin-action="create-class-from-template"');
  const teacherClassesAt = view.indexOf('data-schedule-admin-action="list-teacher-classes"');
  const enrollAt = view.indexOf('data-schedule-admin-action="enroll-students"');
  const addCoAt = view.indexOf('data-schedule-admin-action="add-co-teacher"');
  const claimAt = view.indexOf('data-schedule-admin-action="claim-numbers"');
  assert.ok(toggleAt >= 0);
  assert.ok(createAt > toggleAt);
  assert.ok(teacherClassesAt > createAt);
  assert.ok(enrollAt > teacherClassesAt);
  assert.ok(addCoAt > enrollAt);
  assert.ok(claimAt > addCoAt);

  const adminBundle = [
    read('MVC/views/school/schedule/personScheduleAdmin.ejs'),
    read('MVC/views/school/schedule/partials/personScheduleScriptsAdmin.ejs')
  ].join('\n');
  assert.match(adminBundle, /showCreateClassFromTemplateModal/);
  assert.match(adminBundle, /classCreateFromTemplateModal/);
  assert.match(adminBundle, /masterScheduleGroupClassSessionGeneration\.js/);
  assert.match(adminBundle, /masterScheduleCreateClassFromTemplate\.js/);

  assert.match(controller, /resolveScheduleClassCreateFromTemplateForViewer/);
  assert.match(controller, /includeClassCreateFromTemplateModal:\s*canCreateClasses/);
  assert.match(controller, /canCreateClassFromTemplate:\s*canCreateClasses/);

  const clientConfig = read('MVC/services/school/masterScheduleViewerClientConfig.js');
  assert.match(clientConfig, /canCreateClassFromTemplate/);
  assert.match(controller, /canCreateOrgScopedItem/);

  assert.match(viewer, /create-class-from-template/);
  assert.match(viewer, /list-teacher-classes/);
  assert.match(viewer, /bindTeacherClassesRail/);
  assert.match(viewer, /toggle-on-screen-manage/);
  assert.match(viewer, /isScheduleOnScreenManageEnabled/);
  assert.match(viewer, /installMasterScheduleCreateClassFromTemplate/);
  assert.match(viewer, /bindCreateClassFromTemplateRail/);

  assert.match(script, /selectedScheduleRole/);
  assert.match(script, /activeSchedulePerson/);
  assert.match(script, /teacherPersonId/);
  assert.match(script, /redirectOnSuccess:\s*false/);
  assert.match(script, /bindTeacherClassesRail/);
  assert.match(script, /openTeacherClassesList/);

  assert.match(modalScript, /openOptions\.teacherPersonId/);
  assert.match(modalScript, /pickProgramFirst/);
  assert.match(modalScript, /ProgramRegistrationProgramPicker/);
  assert.match(modalScript, /pickProgram:\s*openProgramPickerForCreate/);
  assert.match(modalScript, /programId/);

  assert.match(script, /pickProgramFirst:\s*true/);
  assert.match(script, /useMasterScheduleClassTemplateApi:\s*true/);
  assert.match(modalScript, /createFromTemplateApiUrls/);
  assert.match(modalScript, /createFromTemplatePreview/);
  const scheduleRoutes = read('MVC/routes/scheduleRoutes.js');
  assert.match(scheduleRoutes, /\/api\/create-from-template\/preview-title/);
  assert.match(scheduleRoutes, /requireMasterScheduleCreateClassFromTemplate/);
  assert.match(script, /offerGroupClassSessionGeneration/);
  assert.match(script, /showSessionGenerationUi:\s*true/);

  const groupSessionGen = read('public/scripts/masterScheduleGroupClassSessionGeneration.js');
  assert.match(groupSessionGen, /openMasterScheduleSessionCreatorModal/);
  assert.match(groupSessionGen, /knownClass:/);
  assert.match(groupSessionGen, /setupDefaults:/);

  const staging = read('public/scripts/masterScheduleViewerStaging.js');
  assert.match(staging, /commitOnApprove/);
  assert.match(staging, /handleGroupClassCreateApproveCommit/);
  assert.match(staging, /viewPreset:\s*isGroupClassCreateCommit \? 'week'/);

  const calendarModal = read('public/scripts/sessionEnrollmentCalendarModal.js');
  assert.match(calendarModal, /commitOnApprove/);
  assert.match(calendarModal, /onApproveCommit/);
  assert.match(calendarModal, /Approve saves sessions to the class/);

  const classController = read('MVC/controllers/school/classController.js');
  assert.match(classController, /req\.query\?\.programId/);
  assert.match(classController, /collectProgramIdsFromClassDefinitionTemplate/);
  assert.match(classController, /programChoices/);

  const modalPartial = read('MVC/views/school/class/partials/classCreateFromTemplateModal.ejs');
  assert.match(modalPartial, /cft_programWrap/);
  assert.match(modalPartial, /class-create-from-template-dialog/);
  assert.match(modalPartial, /overflow-y:\s*auto/);
  assert.match(modalPartial, /overflow-x:\s*auto/);
  assert.match(modalPartial, /cft_sessionGenerationWrap/);
  assert.match(modalPartial, /cft_promptSessionGeneration/);
  assert.match(modalScript, /syncSessionGenerationSectionVisibility/);
  assert.match(modalScript, /collectOnSuccessContext/);
  assert.match(modalScript, /promptSessionGeneration/);

  assert.match(classController, /_createFromTemplateAjaxMeta/);
  assert.match(classController, /isGroupClass/);
});

/*
Manual checklist (Master Schedule, group class session generation):
- On-screen manage enabled; teacher schedule loaded.
- Create group class from template (e.g. student count 8); session generation block visible; prompt checkbox on.
- After create: "Create sessions" opens Session Creator on Schedule step (known class); Preview sessions goes to Review; "Not now" leaves schedule unchanged.
- Preview opens in week view; Approve saves sessions (reload shows saved sessions, no draft badges).
- Create 1-student class: no session-generation prompt.
*/
