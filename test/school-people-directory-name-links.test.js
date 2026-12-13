const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

function read(relativePath) {
  return fs.readFileSync(path.join(ROOT, relativePath), 'utf8');
}

const PEOPLE_LISTS = [
  {
    view: 'packages/school/MVC/views/school/referral/referralList.ejs',
    editPath: '/school/referrals/edit',
    kind: 'referral'
  },
  {
    view: 'packages/school/MVC/views/school/teacher/teacherList.ejs',
    editPath: '/school/teachers/edit',
    kind: 'teacher'
  },
  {
    view: 'packages/school/MVC/views/school/staff/staffList.ejs',
    editPath: '/school/staff/edit',
    kind: 'staff'
  },
  {
    view: 'packages/school/MVC/views/school/funder/funderList.ejs',
    editPath: '/school/funders/edit',
    kind: 'funder'
  }
];

test('people directory lists use directoryEditNameLink partial and standard row action menu', () => {
  const partial = read('packages/school/MVC/views/school/partials/directoryEditNameLink.ejs');
  assert.match(partial, /encodeURIComponent\(_recordId\)/);
  assert.match(partial, /target="_blank"/);
  for (const entry of PEOPLE_LISTS) {
    const source = read(entry.view);
    assert.match(source, /directoryEditNameLink/, `${entry.view} should include directoryEditNameLink`);
    assert.match(source, new RegExp(`editBasePath: '${entry.editPath}'`), entry.view);
    assert.match(source, /data-floating-row-actions="true"/, entry.view);
    assert.match(source, /row-actions-wrap/, entry.view);
    assert.match(source, /btn-row-actions-toggle/, entry.view);
    assert.match(source, /bi-three-dots-vertical/, entry.view);
    assert.match(source, /row-actions-menu d-none/, entry.view);
  }
});