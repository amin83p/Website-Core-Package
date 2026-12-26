'use strict';

const fs = require('node:fs');
const path = require('node:path');

const packageRoot = path.join(__dirname, '..', '..');

function readPackageFile(relPath) {
  return fs.readFileSync(path.join(packageRoot, relPath), 'utf8');
}

// Follow the partials the page actually includes, retaining the include sites for wiring checks.
function readSchoolViewSource(relativePath, seen = new Set()) {
  const file = path.resolve(packageRoot, 'MVC/views', relativePath);
  if (seen.has(file)) return '';
  seen.add(file);
  const source = fs.readFileSync(file, 'utf8');
  const nested = [];
  for (const [, name] of source.matchAll(/<%-\s*include\(['"]([^'"]+)['"]/g)) {
    if (!name.startsWith('school/') && !name.startsWith('.')) continue;
    const child = name.startsWith('.') ? path.resolve(path.dirname(file), name) : name;
    nested.push(readSchoolViewSource(child + '.ejs', seen));
  }
  return [source, ...nested].join('\n');
}

function readMasterScheduleViewerJs() {
  return [
    readPackageFile('public/scripts/masterScheduleViewer.js'),
    readPackageFile('public/scripts/masterScheduleViewerStaging.js')
  ].join('\n');
}

function readPersonScheduleAdminView() {
  return readPackageFile('MVC/views/school/schedule/personScheduleAdmin.ejs');
}

function readPersonScheduleSelfView() {
  return readPackageFile('MVC/views/school/schedule/personScheduleSelf.ejs');
}

function readPersonScheduleFilterPartials() {
  return [
    readPackageFile('MVC/views/school/schedule/partials/personScheduleStartDateWithShortcuts.ejs'),
    readPackageFile('MVC/views/school/schedule/partials/personScheduleDateRangeShortcuts.ejs')
  ].join('\n');
}

function readPersonScheduleAdminBundle() {
  return [
    readPersonScheduleAdminView(),
    readPersonScheduleFilterPartials(),
    readPackageFile('MVC/views/school/schedule/partials/personScheduleCalendarShell.ejs'),
    readPackageFile('MVC/views/school/schedule/partials/personScheduleSharedModals.ejs'),
    readPackageFile('MVC/views/school/schedule/partials/personScheduleSessionContextMenuAdmin.ejs'),
    readPackageFile('MVC/views/school/schedule/partials/personScheduleAdminStagingModals.ejs'),
    readPackageFile('MVC/views/school/schedule/partials/personScheduleScriptsCore.ejs'),
    readPackageFile('MVC/views/school/schedule/partials/personScheduleScriptsAdmin.ejs')
  ].join('\n');
}

function readPersonScheduleSelfBundle() {
  return [
    readPersonScheduleSelfView(),
    readPackageFile('MVC/views/school/schedule/partials/personSchedulePersonalDateToolbar.ejs'),
    readPackageFile('MVC/views/school/schedule/partials/personScheduleDateRangeSaveButton.ejs'),
    readPackageFile('MVC/views/school/schedule/partials/personScheduleDateRangeShortcuts.ejs'),
    readPackageFile('MVC/views/school/schedule/partials/personScheduleSharedModals.ejs'),
    readPackageFile('MVC/views/school/schedule/partials/personScheduleSessionContextMenuSelf.ejs'),
    readPackageFile('MVC/views/school/schedule/partials/personScheduleScriptsCore.ejs')
  ].join('\n');
}

function readPersonScheduleView() {
  return `${readPersonScheduleAdminBundle()}\n${readPersonScheduleSelfBundle()}`;
}

module.exports = {
  readSchoolViewSource,
  readMasterScheduleViewerJs,
  readPersonScheduleAdminView,
  readPersonScheduleSelfView,
  readPersonScheduleAdminBundle,
  readPersonScheduleSelfBundle,
  readPersonScheduleView,
  readPackageFile
};
