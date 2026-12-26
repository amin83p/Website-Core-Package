'use strict';

const sessionIdService = require('./sessionIdService');

// Use only the class just fetched for this operation. Previews and apply calls
// each load their own snapshot, and projected classes may omit the ledger.
async function readScheduleClassSessions(data, classData, classId, reqUser, accessContext) {
  if (!Array.isArray(classData?.sessions)) {
    return data.getClassSessions(classId, reqUser, accessContext);
  }
  sessionIdService.assertUniqueSessionIds(classData.sessions, `class ${classId}`);
  return classData.sessions;
}

module.exports = { readScheduleClassSessions };
