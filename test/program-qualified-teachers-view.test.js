'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

function read(relativePath) {
  return fs.readFileSync(path.join(ROOT, relativePath), 'utf8');
}

test('program form exposes qualified teachers tab and hidden sync field', () => {
  const programForm = read('packages/school/MVC/views/school/program/programForm.ejs');
  assert.match(programForm, /tab-qualified-teachers/);
  assert.match(programForm, /Qualified Teachers/);
  assert.match(programForm, /hid_programQualifiedTeachers/);
  assert.match(programForm, /programQualifiedTeachersList/);
  assert.match(programForm, /btnAddProgramQualifiedTeacher/);
  assert.match(programForm, /GenericPickerPresets\.teacher/);
  assert.match(programForm, /canManageProgramQualifiedTeachers/);

  const controller = read('packages/school/MVC/controllers/school/programController.js');
  assert.match(controller, /programQualifiedTeachers/);
  assert.match(controller, /buildProgramQualifiedTeacherUpdates/);
  assert.match(controller, /evaluateCanManageProgramQualifiedTeachers/);

  const wizard = read('packages/school/MVC/views/school/program/programWizardForm.ejs');
  assert.match(wizard, /#tab-qualified-teachers/);
});