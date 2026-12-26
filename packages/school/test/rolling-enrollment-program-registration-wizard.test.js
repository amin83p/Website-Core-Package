const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { readSchoolViewSource } = require('./helpers/scheduleViewerSource');
const viewSource = readSchoolViewSource('school/class/rollingEnrollment.ejs');

assert.match(viewSource, /src="\/scripts\/programRegistrationShortcutClient\.js"/);
const shortcut = fs.readFileSync(path.join(__dirname, '../public/scripts/programRegistrationShortcutClient.js'), 'utf8');

function functionSource(name, nextName) {
  const start = shortcut.search(new RegExp('^  (?:async )?function ' + name + '\\(', 'm'));
  const end = shortcut.search(new RegExp('^  (?:async )?function ' + nextName + '\\(', 'm'));
  assert.notEqual(start, -1, `${name} should exist`);
  assert.ok(end > start, `${nextName} should exist after ${name}`);
  return shortcut.slice(start, end);
}

test('rolling registration loads the shared form with one-click registration and four wizard steps', () => {
  assert.match(viewSource, /id="shortcut_stepNumber"/);
  const steps = functionSource('setStep', 'buildProgramLabelMap');
  for (const [i, key] of ['details', 'preview', 'draft', 'finalized'].entries()) {
    assert.ok(steps.includes(`${key}: { number: 'Step ${i + 1} of 4'`));
  }
  assert.match(shortcut, /qs\('btn_shortcutPreview'\).*addRegistrationOneShot\(\)/);
  assert.match(viewSource, /id="shortcut_stepDetails"/);
  assert.match(viewSource, /id="shortcut_stepPreview" class="d-none"/);
  assert.match(viewSource, /id="shortcut_stepDraft" class="d-none"/);
  assert.match(viewSource, /id="shortcut_stepFinalized" class="d-none"/);
  assert.match(viewSource, /id="btn_shortcutPreview"[^>]*>[^<]*<i[^>]*><\/i>Add Registration/);
  assert.match(viewSource, /class="btn btn-primary btn-sm d-none" id="btn_shortcutSaveDraft"/);
  assert.match(viewSource, /class="btn btn-success btn-sm d-none" id="btn_shortcutApprove"/);
  assert.match(viewSource, /class="btn btn-outline-success btn-sm d-none" id="btn_shortcutRetry"/);
});

test('one-click registration validates before saving a draft and approving it', async () => {
  const requests = [];
  let previewStatus = 'warning';
  const deps = {
    endpoints: { preview: '/preview', apply: '/apply', approvePrefix: '/approve/' },
    requestJson: async (endpoint, method, payload) => {
      assert.equal(method, 'POST');
      requests.push(endpoint);
      if (endpoint === '/preview') return { preview: [{ status: previewStatus }] };
      if (endpoint === '/apply') {
        assert.equal(payload.programId, 'P');
        return { results: [{ status: 'draft', registrationId: 'ID/1' }] };
      }
      return { status: 'success' };
    }
  };
  const register = require('node:vm').runInNewContext([
    functionSource('isPreviewReady', 'renderPreviewHtml'),
    functionSource('request', 'addRegistrationOneShot'),
    'registerOneProgram'
  ].join('\n'), { deps, qs: () => null, previewIssue: () => 'Invalid registration' });
  const fields = { studentIds: ['S'], effectiveDate: '2026-01-01' };
  await register('P', fields);
  assert.deepEqual(requests, ['/preview', '/apply', '/approve/ID%2F1']);
  requests.length = 0;
  previewStatus = 'error';
  await assert.rejects(register('P', fields), /Invalid registration/);
  assert.deepEqual(requests, ['/preview']);
});

test('wizard advances only through preview, draft, finalization, then explicit eligibility retry', () => {
  const preview = functionSource('previewRegistration', 'saveDraft');
  const saveDraft = functionSource('saveDraft', 'approveDraft');
  const approve = functionSource('approveDraft', 'returnToDetails');
  const retry = functionSource('retryFinalized', 'raiseProgramPickerModal');

  assert.match(preview, /Array\.isArray\(result\.preview\)/);
  assert.match(preview, /previewState = \{ payload: payload, rows: rows \}/);
  assert.match(preview, /setStep\('preview'\)/);
  assert.match(saveDraft, /step !== 'preview'/);
  assert.match(saveDraft, /setStep\('draft'\)/);
  assert.match(approve, /step !== 'draft'/);
  assert.match(approve, /setStep\('finalized'\)/);
  assert.doesNotMatch(approve, /refreshRollingEligibility\(\)/);
  assert.match(retry, /step !== 'finalized'/);
  assert.match(retry, /await deps\.onRetryFinalized\(\)/);
  assert.match(viewSource, /onRetryFinalized: async function[\s\S]*await refreshRollingEligibility\(\)/);
});

test('wizard invalidates a preview before returning to editable details', () => {
  const back = functionSource('returnToDetails', 'retryFinalized');
  const stepControl = functionSource('setStep', 'buildProgramLabelMap');

  assert.match(back, /resetPreviewPanels\(\)/);
  assert.match(back, /setStep\('details'\)/);
  assert.match(stepControl, /btn_shortcutBack/);
  assert.match(stepControl, /btn_shortcutSaveDraft/);
  assert.match(stepControl, /btn_shortcutApprove/);
  assert.match(stepControl, /btn_shortcutRetry/);
});

test('wizard allows no-fee warning previews to continue to draft creation', () => {
  const view = functionSource('isPreviewReady', 'setStep');
  const preview = functionSource('previewRegistration', 'saveDraft');

  assert.match(view, /\['ready', 'warning'\]\.includes\(status\)/);
  assert.match(preview, /const previewHasWarning/);
  assert.match(preview, /The academic registration will still be recorded/);
});

test('new enrollment student field uses inline directory search; picker opens from icon only', () => {
  assert.match(viewSource, /id="inp_studentLabel"[^>]*placeholder="Type at least 3 characters to search by name or ID\.\.\."/);
  assert.doesNotMatch(viewSource, /id="inp_studentLabel"[^>]*readonly/);
  assert.match(viewSource, /id="rollEnrollStudentSuggestList"/);
  assert.match(viewSource, /studentDirectoryTypeahead\.js/);
  assert.match(viewSource, /function applyEnrollmentStudentSelection\(/);
  assert.match(viewSource, /initRollEnrollStudentTypeahead/);
  assert.match(viewSource, /function pickStudent\(initialSearchTerm = ''\)/);
  assert.match(viewSource, /qs\('btn_pickStudent'\).*pickStudent/);
  assert.doesNotMatch(viewSource, /pickStudent\(value\)/);
  assert.match(viewSource, /StudentDirectoryTypeahead\.bind/);
});

test('group enrollment student field opens picker only (no typing)', () => {
  assert.match(viewSource, /id="grp_studentLabel"[^>]*readonly/);
  assert.match(viewSource, /Click to choose a student/);
  assert.match(viewSource, /openGroupStudentPickerFromField/);
  assert.match(viewSource, /grp_studentLabel.*addEventListener\('click'/);
  assert.match(viewSource, /grp_studentLabel.*addEventListener\('focus'/);
  assert.doesNotMatch(viewSource, /grp_studentLabel.*addEventListener\('input'/);
});

test('embedded schedule can deep-link into New Enrollment Period wizard', () => {
  assert.match(viewSource, /function maybeOpenNewEnrollmentFromQueryParams/);
  assert.match(viewSource, /autoNewEnrollment/);
  assert.match(viewSource, /maybeOpenNewEnrollmentFromQueryParams\(\)/);
  assert.match(viewSource, /openAddEnrollmentModal\(\)/);
});
