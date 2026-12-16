'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { buildOpenAttendanceNoteHref } = require('../MVC/services/school/attendanceMentionChatService');

test('buildOpenAttendanceNoteHref encodes deep-link params', () => {
  const href = buildOpenAttendanceNoteHref({
    classId: 'CLS-1',
    studentPersonId: 'PER-9',
    sessionId: 'SES-2',
    sessionDate: '2026-03-15',
    commentId: 'cmt_123',
    studentName: 'Ada Lovelace'
  });
  const url = new URL(href, 'http://localhost');
  assert.equal(url.pathname, '/school/attendances');
  assert.equal(url.searchParams.get('classId'), 'CLS-1');
  assert.equal(url.searchParams.get('studentId'), 'PER-9');
  assert.equal(url.searchParams.get('sessionId'), 'SES-2');
  assert.equal(url.searchParams.get('sessionDate'), '2026-03-15');
  assert.equal(url.searchParams.get('commentId'), 'cmt_123');
  assert.equal(url.searchParams.get('openNote'), '1');
  assert.equal(url.searchParams.get('studentName'), 'Ada Lovelace');
});

test('buildOpenAttendanceNoteHref returns base path without classId', () => {
  assert.equal(buildOpenAttendanceNoteHref({}), '/school/attendances');
});