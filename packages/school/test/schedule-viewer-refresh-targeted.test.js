'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT_DIR = path.resolve(__dirname, '..');

function read(relativePath) {
  return fs.readFileSync(path.join(ROOT_DIR, relativePath), 'utf8');
}

function extractFunctionSource(source, name) {
  const fnPattern = new RegExp(`async function ${name}\\s*\\(`);
  const fnMatch = fnPattern.exec(source);
  assert.ok(fnMatch, `missing function ${name}`);
  const start = fnMatch.index;
  const headerEnd = Math.min(source.length, start + 25000);
  const header = source.slice(start, headerEnd);
  const bodyOpenRel = header.search(/\)\s*\{/);
  assert.ok(bodyOpenRel >= 0, `missing body for ${name}`);
  const bodyOpen = start + bodyOpenRel + header.slice(bodyOpenRel).indexOf('{');
  let depth = 0;
  for (let i = bodyOpen; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  throw new Error(`could not parse ${name}`);
}

test('buildEventsForPersonAndRange supports targeted session refresh path', () => {
  const controller = read('MVC/controllers/school/scheduleController.js');
  const buildFn = extractFunctionSource(controller, 'buildEventsForPersonAndRange');
  assert.match(buildFn, /targetSessionRefs/);
  assert.match(buildFn, /targetedSessionRefresh/);
  assert.match(buildFn, /scheduleTargetSessionRefMatches/);
  assert.match(buildFn, /targetedSessionRefresh: true/);
  assert.match(buildFn, /if \(!targetedSessionRefresh\) \{[\s\S]*seedScheduleCandidatesWhenIndexEmpty/);
});

test('buildPersonScheduleEventsForSessions passes targetSessionRefs and omits fingerprint', () => {
  const controller = read('MVC/controllers/school/scheduleController.js');
  const buildFn = extractFunctionSource(controller, 'buildPersonScheduleEventsForSessions');
  assert.match(buildFn, /targetSessionRefs: refs/);
  assert.match(buildFn, /fingerprint: ''/);
});

const scheduleController = require('../MVC/controllers/school/scheduleController');
const schoolDataService = require('../MVC/services/school/schoolDataService');
const schoolRepositories = require('../MVC/repositories/school');
const schoolIdentityLookupService = require('../MVC/services/school/schoolIdentityLookupService');
const leaveRequestService = require('../MVC/services/school/leaveRequestService');
const activityService = require('../MVC/services/school/activityService');
const sessionStudentCaseService = require('../MVC/services/school/sessionStudentCaseService');
const sessionManagementService = require('../MVC/services/school/sessionManagementService');

async function withPatched(target, replacements, callback) {
  const originals = {};
  Object.entries(replacements).forEach(([key, value]) => {
    originals[key] = target[key];
    target[key] = value;
  });
  try {
    return await callback();
  } finally {
    Object.entries(originals).forEach(([key, value]) => {
      target[key] = value;
    });
  }
}

function buildStatusMap() {
  return new Map([
    ['scheduled', { key: 'scheduled', teacherVisible: true, studentVisible: true }]
  ]);
}

test('targeted refresh scans only referenced class ids', async () => {
  const classA = {
    id: 'CLS-A',
    orgId: 'ORG-1',
    title: 'Class A',
    instructors: [{ personId: 'PER-MAIN' }],
    sessions: [{
      sessionId: 'SES-A',
      date: '2026-08-04',
      startTime: '09:00',
      endTime: '10:00',
      delivery: { deliveredBy: 'PER-MAIN' },
      status: 'scheduled'
    }]
  };
  const classB = {
    id: 'CLS-B',
    orgId: 'ORG-1',
    title: 'Class B',
    instructors: [{ personId: 'PER-MAIN' }],
    sessions: [{
      sessionId: 'SES-B',
      date: '2026-08-05',
      startTime: '11:00',
      endTime: '12:00',
      delivery: { deliveredBy: 'PER-MAIN' },
      status: 'scheduled'
    }]
  };
  const teachers = [{ id: 'T-1', personId: 'PER-MAIN', orgId: 'ORG-1' }];
  let classesFetchAllCount = 0;

  await withPatched(schoolDataService, {
    getStudentIndex: async () => ({}),
    getTeacherIndex: async () => ({}),
    getClassSessions: async (_classId, classRow) => (
      Array.isArray(classRow?.sessions) ? classRow.sessions : []
    ),
    getClassEnrollmentPeriodsByStudentId: async () => [],
    fetchData: async (entityType) => {
      if (entityType === 'classes') return [classA, classB];
      if (entityType === 'teachers') return teachers;
      return [];
    },
    fetchAllData: async (entityType) => {
      if (entityType === 'classes') {
        classesFetchAllCount += 1;
        return [classA, classB];
      }
      if (entityType === 'teachers') return teachers;
      if (entityType === 'students') return [];
      if (entityType === 'departments') return [];
      return [];
    },
    getDataById: async (type, id) => {
      if (type === 'classes' && id === 'CLS-A') return classA;
      if (type === 'classes' && id === 'CLS-B') return classB;
      return null;
    }
  }, async () => {
    await withPatched(schoolIdentityLookupService, {
      listSchoolPersonRecords: async () => ({
        allRows: [{
          id: 'PER-MAIN',
          name: { first: 'Main', last: 'Teacher' },
          organizations: [{ orgId: 'ORG-1', memberStatus: 'active', roles: ['school_teacher'] }]
        }]
      })
    }, async () => {
      await withPatched(schoolRepositories.reportAssignments, { list: async () => [] }, async () => {
        await withPatched(sessionManagementService, {
          buildSessionManagementFlagsForClassSessions: async () => new Map([
            ['SES-A', { canDelete: true, canResize: true, canDrag: true }]
          ])
        }, async () => {
          await withPatched(leaveRequestService, { getApprovedLeaveEventsForPerson: async () => [] }, async () => {
            await withPatched(activityService, { getScheduleEventsForPerson: async () => [] }, async () => {
              await withPatched(sessionStudentCaseService, {
                listSessionCaseSummaries: async () => new Map()
              }, async () => {
                const result = await scheduleController.buildPersonScheduleEventsForSessions({
                  personId: 'PER-MAIN',
                  startDate: '2026-08-01',
                  endDate: '2026-08-31',
                  role: 'teacher',
                  sessionRefs: [{ classId: 'CLS-A', sessionId: 'SES-A', date: '2026-08-04' }],
                  reqUser: { id: 'USER-1', activeOrgId: 'ORG-1', orgToday: '2026-08-04' },
                  accessContext: { scopeId: 'SCP_ORG' },
                  includeSessionManagement: true,
                  skipEnrichment: true
                });

                assert.equal(result.fingerprint, '');
                assert.equal(result.events.length, 1);
                assert.equal(result.events[0].sessionId, 'SES-A');
                assert.equal(result.events[0].className, 'Class A');
                assert.equal(classesFetchAllCount, 0);
              });
            });
          });
        });
      });
    });
  });
});