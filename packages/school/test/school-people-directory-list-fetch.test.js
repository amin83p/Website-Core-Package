const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const controllersDir = path.join(__dirname, '../MVC/controllers/school');

function readController(name) {
  return fs.readFileSync(path.join(controllersDir, name), 'utf8');
}

test('school people directory lists load unbounded data before in-memory search', () => {
  const studentSource = readController('studentController.js');
  assert.match(studentSource, /fetchAllData\('students', fetchQuery/);
  assert.match(studentSource, /fetchAllData\('students', archivedQuery/);
  assert.doesNotMatch(studentSource, /fetchData\('students', fetchQuery/);
  assert.doesNotMatch(studentSource, /fetchData\('students', archivedQuery/);

  const teacherSource = readController('teacherController.js');
  assert.match(teacherSource, /fetchAllData\('teachers', fetchQuery/);
  assert.match(teacherSource, /fetchAllData\('teachers', archivedQuery/);

  const staffSource = readController('staffController.js');
  assert.match(staffSource, /fetchAllData\('staff', fetchQuery/);
  assert.match(staffSource, /fetchAllData\('staff', archivedQuery/);

  const referralSource = readController('referralController.js');
  assert.match(referralSource, /fetchAllData\('referrals', fetchQuery/);
});

test('funders list uses fetchAllData before client filtering', () => {
  const source = readController('funderController.js');
  assert.match(source, /fetchAllData\('funders'/);
});