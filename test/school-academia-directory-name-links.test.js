'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

function read(relativePath) {
  return fs.readFileSync(path.join(ROOT, relativePath), 'utf8');
}

const ACADEMIA_LISTS = [
  { view: 'packages/school/MVC/views/school/department/departmentList.ejs', editPath: '/school/departments/edit' },
  { view: 'packages/school/MVC/views/school/program/programList.ejs', editPath: '/school/programs/edit' },
  { view: 'packages/school/MVC/views/school/subject/subjects.ejs', editPath: '/school/subjects/edit' },
  { view: 'packages/school/MVC/views/school/class/classes.ejs', editPath: '/school/classes/edit' },
  { view: 'packages/school/MVC/views/school/class/classTemplateList.ejs', editPath: '/school/class-templates/edit' }
];

test('academia list pages link primary name to edit form in same tab', () => {
  for (const entry of ACADEMIA_LISTS) {
    const source = read(entry.view);
    assert.match(source, /directoryEditNameLink/, entry.view);
    assert.match(source, new RegExp(`editBasePath: '${entry.editPath}'`), entry.view);
    assert.match(source, /openInNewTab: false/, entry.view);
  }
});