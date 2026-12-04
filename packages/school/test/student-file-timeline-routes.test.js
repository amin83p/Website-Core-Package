'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const mainRoute = fs.readFileSync(path.join(ROOT, 'MVC', 'routes', 'schoolMainRoute.js'), 'utf8');
const timelineRoutes = fs.readFileSync(path.join(ROOT, 'MVC', 'routes', 'schoolStudentFileTimelineRoutes.js'), 'utf8');
const managementRoutes = fs.readFileSync(path.join(ROOT, 'MVC', 'routes', 'schoolStudentManagementRoutes.js'), 'utf8');
const timelineController = fs.readFileSync(
  path.join(ROOT, 'MVC', 'controllers', 'school', 'studentFileTimelineController.js'),
  'utf8'
);

test('student file timeline routes are mounted and expose canonical API', () => {
  assert.match(mainRoute, /\/student-timeline/);
  assert.match(timelineRoutes, /SECTIONS\.SCHOOL_STUDENTS/);
  assert.match(timelineRoutes, /OPERATIONS\.READ_ALL/);
  assert.match(timelineRoutes, /showTimelinePage/);
  assert.match(timelineRoutes, /\/api\/students\/:studentId\/timeline\/load-options/);
  assert.match(timelineRoutes, /\/api\/students\/:studentId\/timeline/);
  assert.match(timelineController, /studentFileTimelineService/);
  assert.match(timelineController, /school\/studentFileTimeline\/studentFileTimelinePage/);
});

test('student management timeline routes alias shared timeline controller', () => {
  assert.match(managementRoutes, /studentFileTimelineController/);
  assert.match(managementRoutes, /timelineCtrl\.getTimelineLoadOptions/);
  assert.match(managementRoutes, /timelineCtrl\.getTimeline/);
  assert.match(managementRoutes, /\/api\/students\/:studentId\/timeline\/load-options/);
  assert.match(managementRoutes, /\/api\/students\/:studentId\/timeline/);
});