const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const scriptPath = path.join(__dirname, '../public/scripts/studentDirectoryTypeahead.js');
const source = fs.readFileSync(scriptPath, 'utf8');

test('studentDirectoryTypeahead uses hub search endpoint and minimum length', () => {
  assert.match(source, /\/school\/student-management\/api\/students\/search/);
  assert.match(source, /DEFAULT_MIN_CHARS = 3/);
  assert.match(source, /bindStudentDirectoryTypeahead/);
  assert.match(source, /roll-enroll-student-suggest-item/);
});