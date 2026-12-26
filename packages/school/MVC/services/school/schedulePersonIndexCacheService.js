'use strict';

const schoolDataService = require('./schoolDataService');
const teacherIdentityService = require('./teacherIdentityService');

function normalizeId(value) {
  return String(value || '').trim();
}

async function ensureScheduleIndexCache(accessContext = {}) {
  if (accessContext?.scheduleIndexCache) return accessContext.scheduleIndexCache;
  const [students, teachers] = await Promise.all([
    schoolDataService.getStudentIndex().catch(() => ({})),
    schoolDataService.getTeacherIndex().catch(() => ({}))
  ]);
  const cache = { students, teachers };
  if (accessContext && typeof accessContext === 'object') {
    accessContext.scheduleIndexCache = cache;
  }
  return cache;
}

function buildSchedulePersonIndexViews(personId, teacherPersonMap = new Map(), accessContext = {}) {
  const cache = accessContext?.scheduleIndexCache || {};
  const normalizedPersonId = normalizeId(personId);
  const studentRoot = cache.students && typeof cache.students === 'object' ? cache.students : {};
  const teacherRoot = cache.teachers && typeof cache.teachers === 'object' ? cache.teachers : {};

  const studentSlice = studentRoot[normalizedPersonId] || { enrolled: [], waitlisted: [] };
  const studentIndexView = { [normalizedPersonId]: studentSlice };

  const teacherKeys = teacherIdentityService.collectTeacherRecordIdsForPerson(normalizedPersonId, teacherPersonMap);
  const teacherIndexView = {};
  (Array.isArray(teacherKeys) ? teacherKeys : []).forEach((key) => {
    const normalizedKey = normalizeId(key);
    if (!normalizedKey) return;
    if (teacherRoot[normalizedKey]) {
      teacherIndexView[normalizedKey] = teacherRoot[normalizedKey];
    }
  });

  return {
    studentIndexView,
    teacherIndexView,
    studentKeyCount: 1,
    teacherKeyCount: Object.keys(teacherIndexView).length
  };
}

module.exports = {
  ensureScheduleIndexCache,
  buildSchedulePersonIndexViews
};