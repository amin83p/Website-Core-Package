const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ejs = require('ejs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '../../..');
const VIEW_PATH = path.join(ROOT, 'packages/school/MVC/views/school/activity/activityWorkSessionManager.ejs');

test('activity work session manager view uses session manager roster table and radio controls', () => {
  const source = fs.readFileSync(VIEW_PATH, 'utf8');

  assert.match(source, /session-manager-page-header/);
  assert.match(source, /id="workSessionAssigneeTable"/);
  assert.match(source, /class="roster-row work-session-assignee-form/);
  assert.match(source, /ws-role-radio/);
  assert.match(source, /ws-completion-radio/);
  assert.match(source, /ws-assignee-lock-icon/);
  assert.match(source, /Locked because timesheet was submitted/);
  assert.match(source, /Work Session Locked/);
  assert.match(source, /allVisibleAssigneesLocked/);
  assert.match(source, /btnWsAllAttended/);
  assert.match(source, /id="workSessionBulkAttendanceActions"/);
  assert.match(source, /showBulkAttendanceActions/);
  assert.match(source, /attendanceRecordedCount/);
  assert.match(source, /allAttendanceRecorded/);
  assert.doesNotMatch(source, /capRowPaidHoursToAssigneeSpan/);
  assert.match(source, /WorkSessionPaidHours\.confirmChanges/);
  assert.match(source, /prepareVisibleAssigneeRowsForSave/);
  assert.match(source, /canMarkAssigneeExcusedFlag/);
  assert.match(source, /assignee\.canMarkExcused/);
  assert.match(source, /ws-att-label/);
  assert.match(source, /js-ws-assignee-details-btn/);
  assert.match(source, /id="workSessionAssigneeNotesModal"/);
  assert.match(source, /workSessionAssigneeDetailsStart/);
  assert.doesNotMatch(source, /ws-assignee-timing-row|ws-person-id/);
  assert.doesNotMatch(source, /<th class="ws-notes-col">Notes<\/th>/);
  assert.match(source, /buildAdminAssigneeRow/);
  assert.match(source, /buildRoleRadios/);
  assert.match(source, /buildCompletionRadios/);

  assert.doesNotMatch(source, /ws-role-input/);
  assert.doesNotMatch(source, /ws-completion-status-input/);
  assert.doesNotMatch(source, /Evaluation type is locked/);
  assert.doesNotMatch(source, /btn-ws-pending/);
  assert.doesNotMatch(source, /buildAdminAssigneeCard/);
  assert.doesNotMatch(source, /id="workSessionAssigneeForms"/);
});

test('activity work session manager view preserves per-assignee paid hours', () => {
  const source = fs.readFileSync(VIEW_PATH, 'utf8');

  assert.match(source, /<th class="text-end">Paid hours<\/th>/);
  assert.match(source, /payments\.get\(row\)\.fields\(\)/);
  assert.match(source, /data-paid-hours-mode/);
  assert.match(source, /max="24" step="0\.01"/);
  assert.match(source, /assignee\.paidHours \?\? entryRow\.durationHours/);
  assert.match(source, /ws-paid-hours-edit/);
  assert.match(source, /updateCapabilities/);
  assert.match(source, /canManageAssigneeRoster/);
  assert.match(source, /assignee\.canEditTiming/);
  assert.match(source, /function validateVisibleAssigneeRowsClient/);
  assert.doesNotMatch(source, /row\.setAttribute\('data-paid-hours', hours\.toFixed\(2\)\)/);
});

function renderRoster(assignee, canRemoveAssignees = false) {
  const html = ejs.render(fs.readFileSync(VIEW_PATH, 'utf8'), {
    activity: { id: 'A', paid: true },
    entry: {
      entryId: 'ENTRY-1', startTime: '08:00', endTime: '17:00',
      assignees: [{ personName: 'Taylor', personId: 'P-7', isSelf: true,
        startTime: '09:15', endTime: '13:45', ...assignee }]
    },
    evaluationType: 'attendance', evaluationTypeLabel: 'Attendance', siblingSessions: [],
    visibilityScope: 'school', overviewUrl: '/overview', actionStateId: 'token', canViewAllAssignees: true,
    canRemoveAssignees, include: () => ''
  });
  const body = html.match(/<tbody id="workSessionAssigneeTableBody">([\s\S]*?)<\/tbody>/)[1];
  const cells = [...body.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/g)].map(([, cell]) => cell);
  const times = cells[2].match(/<input type="time"[^>]*>/g);
  assert.equal(times.length, 2);
  assert.match(times[0], /ws-assignee-start-input.*value="09:15"/);
  assert.match(times[1], /ws-assignee-end-input.*value="13:45"/);
  assert.match(cells[1], />Taylor<\/span>/);
  assert.doesNotMatch(cells[1], />P-7</);
  return { body, cells, times };
}

test('managers can edit other assignees inline and removal is the last cell', () => {
  const { times, cells } = renderRoster({ isSelf: false, editable: true, canEditTiming: true }, true);
  for (const input of times) assert.doesNotMatch(input, /readonly/);
  assert.doesNotMatch(cells[0], /js-remove-work-assignee/);
  assert.match(cells.at(-1), /js-remove-work-assignee.*aria-label="Remove Taylor"/);
});

test('assignee times stay visible and read-only without timing access or on locked rows', () => {
  for (const row of [
    { isSelf: true, editable: true, canEditTiming: true },
    { isSelf: false, editable: false, canEditTiming: false },
    { editable: true, canEditTiming: false },
    { editable: true, canEditTiming: true, locked: true }
  ]) {
    const { body, times } = renderRoster(row, Boolean(row.locked));
    for (const input of times) assert.match(input, /readonly/);
    assert.doesNotMatch(body, /js-remove-work-assignee/);
  }
});
