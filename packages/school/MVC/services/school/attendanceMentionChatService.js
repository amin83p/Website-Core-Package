'use strict';

function cleanToken(value) {
  return String(value ?? '').trim();
}

function buildOpenAttendanceNoteHref({
  classId = '',
  studentPersonId = '',
  sessionId = '',
  sessionDate = '',
  commentId = '',
  studentName = ''
} = {}) {
  const params = new URLSearchParams();
  const cid = cleanToken(classId);
  if (!cid) return '/school/attendances';

  params.set('classId', cid);
  params.set('openNote', '1');

  const studentId = cleanToken(studentPersonId);
  if (studentId) params.set('studentId', studentId);

  const sid = cleanToken(sessionId);
  if (sid) params.set('sessionId', sid);

  const date = cleanToken(sessionDate);
  if (date) params.set('sessionDate', date);

  const cmt = cleanToken(commentId);
  if (cmt) params.set('commentId', cmt);

  const name = cleanToken(studentName);
  if (name) params.set('studentName', name);

  return `/school/attendances?${params.toString()}`;
}

module.exports = {
  buildOpenAttendanceNoteHref
};