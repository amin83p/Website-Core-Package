'use strict';

/**
 * Phase A helper: compares minimal vs sessionManagementOnly session ids on a fixture.
 * Run with: SCHEDULE_PERSON_BUILD_TIMING=1 node --test packages/school/test/schedule-session-management-fast-path.integration.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');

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
    ['scheduled', { key: 'scheduled', teacherVisible: true, studentVisible: true }],
    ['completed', { key: 'completed', teacherVisible: true, studentVisible: true }]
  ]);
}

test('sessionManagementOnly returns same visible session ids as minimal load on fixture', async () => {
  const people = [{
    id: 'PER-MAIN',
    name: { first: 'Main', last: 'Teacher' },
    organizations: [{ orgId: 'ORG-1', memberStatus: 'active', roles: ['school_teacher'] }]
  }];
  const classRow = {
    id: 'CLS-1',
    orgId: 'ORG-1',
    title: 'Fixture class',
    instructors: [{ personId: 'PER-MAIN' }],
    sessions: [{
      sessionId: 'SES-1',
      date: '2026-08-04',
      startTime: '09:00',
      endTime: '11:00',
      delivery: { deliveredBy: 'PER-MAIN' },
      status: 'scheduled'
    }]
  };
  const teachers = [{ id: 'T-1', personId: 'PER-MAIN', orgId: 'ORG-1' }];
  const buildBase = {
    personId: 'PER-MAIN',
    startDate: '2026-08-04',
    endDate: '2026-08-10',
    reqUser: { id: 'USER-1', activeOrgId: 'ORG-1', orgToday: '2026-08-04' },
    activeOrgId: 'ORG-1',
    statusMap: buildStatusMap(),
    skipEnrichment: true
  };

  await withPatched(schoolDataService, {
    getStudentIndex: async () => ({}),
    getTeacherIndex: async () => ({}),
    getClassSessions: async () => classRow.sessions,
    getClassEnrollmentPeriodsByStudentId: async () => [],
    fetchData: async (entityType) => {
      if (entityType === 'classes') return [classRow];
      if (entityType === 'teachers') return teachers;
      if (entityType === 'students') return [];
      return [];
    },
    fetchAllData: async (entityType) => {
      if (entityType === 'teachers') return teachers;
      if (entityType === 'students') return [];
      if (entityType === 'departments') return [];
      if (entityType === 'classes') return [classRow];
      return [];
    }
  }, async () => {
    await withPatched(schoolIdentityLookupService, {
      listSchoolPersonRecords: async () => ({ allRows: people })
    }, async () => {
      await withPatched(schoolRepositories.reportAssignments, { list: async () => [] }, async () => {
        await withPatched(sessionManagementService, {
          buildSessionManagementFlagsForClassSessions: async () => new Map([
            ['SES-1', { canDelete: true, canResize: true, canDrag: true }]
          ])
        }, async () => {
          await withPatched(leaveRequestService, { getApprovedLeaveEventsForPerson: async () => [] }, async () => {
            await withPatched(activityService, { getScheduleEventsForPerson: async () => [] }, async () => {
              await withPatched(sessionStudentCaseService, {
                listSessionCaseSummaries: async () => new Map()
              }, async () => {
                const minimal = await scheduleController.buildEventsForPersonAndRange({
                  ...buildBase,
                  includeSessionManagement: false
                });
                const manageOnly = await scheduleController.buildEventsForPersonAndRange({
                  ...buildBase,
                  includeSessionManagement: true,
                  sessionManagementOnly: true
                });

                const sessionIds = (events) => events
                  .filter((e) => e.eventType === 'class_session')
                  .map((e) => e.sessionId)
                  .sort();

                assert.ok(minimal.events.length >= 1, 'fixture should yield class sessions');
                assert.deepEqual(sessionIds(manageOnly.events), sessionIds(minimal.events));
                assert.ok(manageOnly.events.every((e) => e.sessionManagement?.canDelete === true));
                assert.equal(manageOnly.events[0]?.className, undefined);
                assert.ok(
                  manageOnly.events[0]?.roleLabel,
                  'fast path stubs include role labels for API role filter'
                );
              });
            });
          });
        });
      });
    });
  });
});