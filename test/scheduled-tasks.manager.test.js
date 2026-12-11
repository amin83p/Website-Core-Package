const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ejs = require('ejs');

const ROOT_DIR = path.resolve(__dirname, '..');

function readRoot(relativePath) {
  return fs.readFileSync(path.join(ROOT_DIR, relativePath), 'utf8');
}

test('scheduled task definition model can resume after pause', () => {
  const model = require('../MVC/models/scheduledTaskDefinitionModel');
  const paused = model.normalizeScheduledTaskDefinition(
    { paused: true },
    { id: 'STDEF1', taskKey: 'core.emailOutbox.dispatch', label: 'Dispatch', runAtTime: '09:00', paused: false },
    { strict: false }
  );
  assert.equal(paused.paused, true);

  const resumed = model.normalizeScheduledTaskDefinition(
    { paused: false },
    paused,
    { strict: false }
  );
  assert.equal(resumed.paused, false);
});

test('scheduled task definition model preserves createdBy fields', () => {
  const model = require('../MVC/models/scheduledTaskDefinitionModel');
  const normalized = model.normalizeScheduledTaskDefinition({
    taskKey: 'core.emailOutbox.dispatch',
    label: 'Dispatch emails',
    createdByUserId: 'USR-1',
    createdByDisplayName: 'Alex Admin'
  }, null, { strict: false });

  assert.equal(normalized.createdByUserId, 'USR-1');
  assert.equal(normalized.createdByDisplayName, 'Alex Admin');
});

test('scheduled task run model preserves organizedBy fields', () => {
  const model = require('../MVC/models/scheduledTaskRunModel');
  const normalized = model.normalizeScheduledTaskRun({
    taskKey: 'core.emailOutbox.dispatch',
    organizedByUserId: 'USR-2',
    organizedByDisplayName: 'Sam Scheduler'
  });

  assert.equal(normalized.organizedByUserId, 'USR-2');
  assert.equal(normalized.organizedByDisplayName, 'Sam Scheduler');
});

test('scheduled task actor utils resolves user and organizer fields', () => {
  const actorUtils = require('../MVC/utils/scheduledTaskActorUtils');
  const actor = actorUtils.resolveActorFromUser({
    id: 'USR-9',
    name: { first: 'Pat', last: 'Lee' }
  });
  assert.equal(actor.userId, 'USR-9');
  assert.equal(actor.displayName, 'Pat Lee');

  const organizer = actorUtils.resolveOrganizerFields({
    createdByUserId: 'USR-1',
    createdByDisplayName: 'Alex'
  });
  assert.equal(organizer.organizedByUserId, 'USR-1');
  assert.equal(organizer.organizedByDisplayName, 'Alex');
});

test('manager service formats remaining and duration labels', () => {
  const managerService = require('../MVC/services/scheduledTaskManagerService');
  assert.equal(managerService.formatRemainingLabel(30 * 60 * 1000), 'in 30m');
  assert.equal(managerService.formatDurationMs(65000), '1m 5s');
});

test('manager service builds upcoming and completed windows', async () => {
  const managerService = require('../MVC/services/scheduledTaskManagerService');
  const definitionService = require('../MVC/services/scheduledTaskDefinitionService');
  const runService = require('../MVC/services/scheduledTaskRunService');

  const now = new Date('2026-08-31T18:00:00.000Z');
  const originalListDefinitions = definitionService.listDefinitions;
  const originalListRuns = runService.listRuns;

  definitionService.listDefinitions = async (query = {}) => {
    if (query.id__in) {
      return [{
        id: 'STDEF-1',
        label: 'Dispatch emails',
        taskKey: 'core.emailOutbox.dispatch',
        createdByUserId: 'USR-1',
        createdByDisplayName: 'Alex'
      }];
    }
    return [{
      id: 'STDEF-1',
      label: 'Dispatch emails',
      taskKey: 'core.emailOutbox.dispatch',
      nextRunAt: '2026-08-31T20:00:00.000Z',
      createdByUserId: 'USR-1',
      createdByDisplayName: 'Alex'
    }];
  };

  let runQueryCount = 0;
  runService.listRuns = async (query = {}) => {
    runQueryCount += 1;
    if (query.finishedAt__gte) {
      return [{
        id: 'STRUN-1',
        definitionId: 'STDEF-1',
        taskKey: 'core.emailOutbox.dispatch',
        status: 'succeeded',
        scheduledFor: '2026-08-31T17:30:00.000Z',
        startedAt: '2026-08-31T17:30:00.000Z',
        finishedAt: '2026-08-31T17:31:00.000Z',
        resultSummary: 'Sent 3 emails.',
        organizedByUserId: 'USR-1',
        organizedByDisplayName: 'Alex'
      }];
    }
    return [{
      id: 'STRUN-2',
      definitionId: 'STDEF-2',
      taskKey: 'core.smsOutbox.dispatch',
      status: 'pending',
      scheduledFor: '2026-08-31T19:00:00.000Z',
      organizedByUserId: 'SYSTEM',
      organizedByDisplayName: 'System'
    }];
  };

  try {
    const payload = await managerService.getManagerWindow(
      { id: 'USR-1', allowedOrgs: [{ orgId: 'ORG-1', name: 'Acme' }] },
      { now, windowHours: 24 }
    );

    assert.equal(runQueryCount, 2);
    assert.equal(payload.upcoming.length, 2);
    assert.equal(payload.completed.length, 1);
    assert.ok(payload.upcoming.some((row) => row.remainingLabel === 'in 2h'));
    assert.ok(payload.upcoming.some((row) => row.remainingLabel === 'in 1h'));
    assert.equal(payload.completed[0].resultSummary, 'Sent 3 emails.');
    assert.equal(payload.completed[0].organizedByDisplayName, 'Alex');
  } finally {
    definitionService.listDefinitions = originalListDefinitions;
    runService.listRuns = originalListRuns;
  }
});

test('orchestrator copies organizer fields from manual run actor onto runs', async () => {
  const orchestratorService = require('../MVC/services/scheduledTaskOrchestratorService');
  const definitionRepository = require('../MVC/repositories/scheduledTaskDefinitionRepository');
  const runRepository = require('../MVC/repositories/scheduledTaskRunRepository');
  const registry = require('../MVC/services/scheduledTaskRegistry');

  const originalGetById = definitionRepository.getById;
  const originalCreate = runRepository.create;
  const originalUpdate = runRepository.update;
  const originalDefinitionUpdate = definitionRepository.update;
  const originalGetHandler = registry.getScheduledTaskHandler;

  const taskKey = `test.manager.task.${Date.now()}`;
  registry.registerCoreScheduledTaskHandler({
    taskKey,
    label: 'Test manager task',
    handler: async () => ({ resultSummary: 'ok' })
  });

  definitionRepository.getById = async () => ({
    id: 'STDEF-9',
    taskKey,
    packageName: 'CORE',
    orgId: '',
    nextRunAt: '2026-08-31T18:00:00.000Z',
    createdByUserId: 'USR-55',
    createdByDisplayName: 'Organizer Pat'
  });
  let definitionUpdate = null;
  definitionRepository.update = async (id, patch) => {
    definitionUpdate = patch;
    return { id, ...patch };
  };

  let createdRun = null;
  runRepository.create = async (payload) => {
    createdRun = payload;
    return { id: 'STRUN-9', ...payload };
  };
  runRepository.update = async (id, patch) => ({ id, ...createdRun, ...patch });

  try {
    await orchestratorService.runDefinitionNow('STDEF-9', {
      now: new Date('2026-08-31T18:00:00.000Z'),
      reqUser: { id: 'USR-99', name: { first: 'Manual', last: 'Runner' } }
    });
    assert.equal(createdRun.organizedByUserId, 'USR-99');
    assert.equal(createdRun.organizedByDisplayName, 'Manual Runner');
    assert.equal(definitionUpdate.lastRunAt, createdRun.startedAt);
  } finally {
    definitionRepository.getById = originalGetById;
    definitionRepository.update = originalDefinitionUpdate;
    runRepository.create = originalCreate;
    runRepository.update = originalUpdate;
    if (originalGetHandler) registry.getScheduledTaskHandler = originalGetHandler;
  }
});

test('Auto Scheduled Tasks shows a label-only trigger and an Info action with exact timestamps for read access', async (t) => {
  const controller = require('../MVC/controllers/scheduledTaskController');
  const definitionService = require('../MVC/services/scheduledTaskDefinitionService');
  const uiService = require('../MVC/services/scheduledTaskUiService');
  t.mock.method(definitionService, 'listDefinitions', async () => [{
    id: 'STDEF-1', label: 'Attendance Monitoring', taskKey: 'school.notificationCenter.prepare',
    description: 'Checks the selected students & periods.', orgId: 'ORG-1', packageName: 'SCHOOL',
    source: 'school.notificationCenter', sourceRef: 'rule:1', enabled: true, paused: false,
    scheduleType: 'weekly', runAtTime: '02:05', timezone: 'America/Toronto',
    nextRunAt: '2026-06-20T06:05:09.000Z', lastRunAt: '2026-06-13T06:08:13.000Z',
    input: { daysOfWeek: [6], note: '</template><script>alert(1)</script>' },
    createdByDisplayName: 'Morgan', createdByUserId: 'USR-1',
    createdAt: '2026-05-20T15:00:00.000Z', updatedAt: '2026-06-18T15:00:00.000Z'
  }]);
  t.mock.method(definitionService, 'countDefinitions', async () => 1);
  t.mock.method(uiService, 'buildDefinitionAccessFlags', async () => ({ canRead: true }));
  t.mock.method(uiService, 'buildNavButtons', async () => []);
  const html = await controller.showDefinitionList({ query: {}, user: {}, orgTimeZone: 'America/Edmonton' }, {
    render(view, locals) {
      assert.equal(view, 'scheduledTasks/definitionList');
      return ejs.renderFile(path.join(ROOT_DIR, 'MVC/views', `${view}.ejs`), locals);
    }
  });
  const [, titleCell] = html.match(/data-print-value="Attendance Monitoring">([\s\S]*?)<template id="scheduledTaskDefinitionInfo-0">/);
  assert.match(titleCell, /data-task-info-template="scheduledTaskDefinitionInfo-0"[^>]*>Attendance Monitoring<\/button>/);
  assert.doesNotMatch(titleCell, /SCHOOL|periods|notificationCenter/);
  assert.match(html, /scheduled-task-info-menu-btn[\s\S]*?data-task-info-template="scheduledTaskDefinitionInfo-0"[\s\S]*?<\/i>Info/);
  assert.match(html, /class="scheduled-task-next-run-text text-nowrap" datetime="2026-06-20T06:05:09\.000Z">Jun 20, 2026, 12:05:09 AM/);
  assert.match(html, /Last recorded execution[\s\S]*?Jun 13, 2026, 12:08:13 AM/);
  assert.match(html, /Weekly 02:05 · Sat/);
  assert.match(html, /Checks the selected students &amp; periods\./);
  assert.match(html, /Task input[\s\S]*?&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.doesNotMatch(html, /class="[^"]*scheduled-task-run-btn"/);
});

test('Email Outbox provides dated Info for all rows and Send Now for queued rows with update access', async (t) => {
  const controller = require('../MVC/controllers/scheduledTaskController');
  const outbox = require('../MVC/services/emailOutboxService');
  const uiService = require('../MVC/services/scheduledTaskUiService');
  const queued = { id: 'OUT-1', subject: 'Queued message', to: 'one@example.invalid', status: 'queued', sendAt: '2026-06-20T06:05:09.000Z' };
  const sent = {
    id: 'OUT-2', subject: 'Sent message', to: 'two@example.invalid', status: 'sent',
    sendAt: '2026-06-20T06:05:09.000Z', sentAt: '2026-06-20T06:06:27.000Z',
    lastError: '<script>alert(1)</script>'
  };
  let canCancel = true;
  t.mock.method(outbox, 'listEntries', async () => [queued, sent]);
  t.mock.method(outbox, 'countEntries', async () => 2);
  t.mock.method(uiService, 'buildOutboxAccessFlags', async () => ({ canCancel }));
  t.mock.method(uiService, 'buildNavButtons', async () => []);
  const req = { query: {}, user: {}, orgTimeZone: 'America/Edmonton' };
  const res = { render: (view, locals) => ejs.renderFile(path.join(ROOT_DIR, 'MVC/views', `${view}.ejs`), locals) };
  const html = await controller.showOutboxList(req, res);
  const [, queuedRow] = html.match(/data-entity-row-id="OUT-1"([\s\S]*?)<\/tr>/);
  const [, sentRow] = html.match(/data-entity-row-id="OUT-2"([\s\S]*?)<\/tr>/);
  assert.match(html, /<th class="table-selection[^>]*>[\s\S]*?id="emailOutboxSelectAll"/);
  assert.match(queuedRow, /<td class="table-selection[^>]*>[\s\S]*?class="form-check-input email-outbox-row-checkbox"/);
  const fields = ['to', 'subject', 'orgId', 'eventKey', 'sendAt', 'status'];
  assert.deepEqual(Array.from(html.matchAll(/<th[^>]*data-column="([^"]+)"/g), ([, key]) => key), fields);
  assert.deepEqual(Array.from(queuedRow.matchAll(/<td[^>]*data-column="([^"]+)"/g), ([, key]) => key), fields);
  assert.match(queuedRow, /email-outbox-send-at[\s\S]*?data-bs-target="#emailOutboxInfoModal"[\s\S]*?Jun 20, 2026, 12:05:09 AM/);
  assert.equal((queuedRow.match(/email-outbox-send-now-btn/g) || []).length, 2);
  assert.match(sentRow, /email-outbox-info-menu-btn[\s\S]*?data-task-info-template="emailOutboxInfo-1"[\s\S]*?<\/i>Info/);
  assert.match(sentRow, /Sent at[\s\S]*?Jun 20, 2026, 12:06:27 AM/);
  assert.match(sentRow, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.doesNotMatch(sentRow, /email-outbox-send-now-btn/);

  canCancel = false;
  const readOnly = await controller.showOutboxList(req, res);
  assert.match(readOnly, /email-outbox-info-menu-btn/);
  assert.doesNotMatch(readOnly, /class="[^"]*email-outbox-send-now-btn"/);
  assert.doesNotMatch(readOnly, /class="table-selection/);

  const send = t.mock.method(outbox, 'sendNow', async () => queued);
  const result = await controller.sendOutboxEntryNow({ params: { id: ' OUT-1 ' }, headers: { accept: 'application/json' } }, { json: (value) => value });
  assert.deepEqual(send.mock.calls[0].arguments, ['OUT-1']);
  assert.equal(result.status, 'success');
  assert.match(result.message, /next dispatch pass/);
});

test('scheduled task manager routes and UI are registered', () => {
  const routes = readRoot('MVC/routes/scheduledTaskRoutes.js');
  const controller = readRoot('MVC/controllers/scheduledTaskController.js');
  const managerView = readRoot('MVC/views/scheduledTasks/manager.ejs');
  const header = readRoot('MVC/views/partials/header.ejs');
  const panelScript = readRoot('public/scripts/scheduledTaskManagerPanel.js');
  const loaderScript = readRoot('public/scripts/scheduledTaskManagerLoader.js');
  const seedScript = readRoot('scripts/seed-auto-scheduled-tasks-section.js');
  const accessConstants = readRoot('config/accessConstants.js');

  assert.match(routes, /\/api\/manager-window/);
  assert.match(routes, /\/manager/);
  assert.match(routes, /SCHEDULED_TASK_MANAGER/);
  assert.match(controller, /showManagerPage/);
  assert.match(controller, /getManagerWindow/);
  assert.match(managerView, /scheduledTaskManagerPanel/);
  assert.match(header, /scheduledTaskManagerHeaderTrigger/);
  assert.match(panelScript, /ScheduledTaskManagerPanel/);
  assert.match(loaderScript, /ScheduledTaskManagerLoader/);
  assert.match(seedScript, /SCHEDULED_TASK_MANAGER/);
  assert.match(accessConstants, /SCHEDULED_TASK_MANAGER/);
});
