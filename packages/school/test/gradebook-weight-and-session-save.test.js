const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const sessionGradebookService = require('../MVC/services/school/sessionGradebookService');
const reportServiceSource = fs.readFileSync(
  path.join(__dirname, '../MVC/services/school/reportService.js'),
  'utf8'
);
const sessionManagerSource = fs.readFileSync(
  path.join(__dirname, '../MVC/views/school/class/sessionManager.ejs'),
  'utf8'
);

test('normalizeSessionGradebooksFromRequest persists weight and sanitized attachments', () => {
  const normalized = sessionGradebookService.normalizeSessionGradebooksFromRequest([
    {
      id: 'gb1',
      name: 'Quiz',
      weight: 25,
      totalScore: 10,
      includeInGradeCalculation: true,
      scores: { p1: 8 },
      attachments: [
        {
          id: 'att1',
          name: 'Test paper.pdf',
          url: '/uploads/test.pdf',
          role: 'test',
          uploadedAt: '2026-01-01T00:00:00.000Z'
        }
      ]
    }
  ], {
    personIds: ['p1'],
    attendanceByPerson: new Map([['p1', 'present']]),
    existingGradebookById: new Map(),
    sessionSkillPolicy: { selectableIds: [], catalog: [] },
    mergeHistoricalGradebookSkills: (_incoming, _existing, _ids) => []
  });

  assert.equal(normalized.length, 1);
  assert.equal(normalized[0].weight, 25);
  assert.equal(normalized[0].totalScore, 10);
  assert.equal(normalized[0].attachments.length, 1);
});

test('normalizeSessionGradebooksFromRequest defaults weight to totalScore when omitted', () => {
  const normalized = sessionGradebookService.normalizeSessionGradebooksFromRequest([
    {
      id: 'gb1',
      name: 'Quiz',
      totalScore: 15,
      includeInGradeCalculation: true,
      scores: { p1: 12 }
    }
  ], {
    personIds: ['p1'],
    attendanceByPerson: new Map([['p1', 'present']]),
    existingGradebookById: new Map(),
    sessionSkillPolicy: { selectableIds: [], catalog: [] },
    mergeHistoricalGradebookSkills: (_incoming, _existing, _ids) => []
  });

  assert.equal(normalized[0].weight, 15);
});

test('reportService period avg_percent uses gradebookWeightService', () => {
  assert.match(reportServiceSource, /gradebookWeightService\.computeWeightedAveragePercent/);
  assert.match(reportServiceSource, /resolveGradebookColumnScore/);
});

test('sessionManager saves gradebooks with weight and total points fields', () => {
  assert.doesNotMatch(sessionManagerSource, /id="btnSaveGradebooks"/);
  assert.match(sessionManagerSource, /markSessionAutosaveGradebookDirty/);
  assert.match(sessionManagerSource, /payload\.gradebooks = JSON\.stringify\(gradebooksState\)/);
  assert.match(sessionManagerSource, /gbModalWeight/);
  assert.match(sessionManagerSource, /gbGradePercentContribution/);
  assert.match(sessionManagerSource, /gbFormatWeightContribution/);
  assert.match(sessionManagerSource, /Worth <strong>/);
  assert.match(sessionManagerSource, /of grade/);
  assert.match(sessionManagerSource, /periodGradebookOtherWeightTotal/);
  assert.doesNotMatch(sessionManagerSource, /gbWeightedContribution/);
  assert.match(sessionManagerSource, /gbModalAttachmentsList/);
  assert.match(sessionManagerSource, /String\(g\.id\) === String\(editId\)/);
});

test('sessionManager attendance roster includes order column and name sort', () => {
  assert.match(sessionManagerSource, /attendance-order-cell/);
  assert.match(sessionManagerSource, /id="attendanceSortName"/);
  assert.match(sessionManagerSource, /sortAttendanceRosterByName/);
  assert.match(sessionManagerSource, /refreshAttendanceOrderNumbers/);
});

test('sessionManager details modal supports removable excuse attachment chip', () => {
  assert.match(sessionManagerSource, /renderExcuseAttachmentPreview/);
  assert.match(sessionManagerSource, /att-excuse-chip-remove/);
  assert.match(sessionManagerSource, /excuseAttachmentId/);
});

test('normalizeSessionGradebooksFromRequest keeps explicit weight distinct from auto default', () => {
  const explicit = sessionGradebookService.normalizeSessionGradebooksFromRequest([
    {
      id: 'gb1',
      name: 'Quiz',
      weight: 25,
      totalScore: 15,
      includeInGradeCalculation: true,
      scores: { p1: 12 }
    }
  ], {
    personIds: ['p1'],
    attendanceByPerson: new Map([['p1', 'present']]),
    existingGradebookById: new Map(),
    sessionSkillPolicy: { selectableIds: [], catalog: [] },
    mergeHistoricalGradebookSkills: (_incoming, _existing, _ids) => []
  });
  assert.equal(explicit[0].weight, 25);
  assert.notEqual(explicit[0].weight, explicit[0].totalScore);
});

test('normalizeSessionGradebooksFromRequest persists trimmed scoreComments', () => {
  const normalized = sessionGradebookService.normalizeSessionGradebooksFromRequest([
    {
      id: 'gb1',
      name: 'Quiz',
      weight: 10,
      totalScore: 10,
      includeInGradeCalculation: true,
      scores: { p1: 8, p2: 7 },
      scoreComments: {
        p1: '  Great work  ',
        p2: 'Needs review'
      }
    }
  ], {
    personIds: ['p1', 'p2'],
    attendanceByPerson: new Map([['p1', 'present'], ['p2', 'present']]),
    existingGradebookById: new Map(),
    sessionSkillPolicy: { selectableIds: [], catalog: [] },
    mergeHistoricalGradebookSkills: (_incoming, _existing, _ids) => []
  });

  assert.equal(normalized[0].scoreComments.p1, 'Great work');
  assert.equal(normalized[0].scoreComments.p2, 'Needs review');
});

test('normalizeSessionGradebooksFromRequest clears scoreComments for absent students', () => {
  const normalized = sessionGradebookService.normalizeSessionGradebooksFromRequest([
    {
      id: 'gb1',
      name: 'Quiz',
      weight: 10,
      totalScore: 10,
      includeInGradeCalculation: true,
      scores: { p1: null, p2: 9 },
      scoreComments: { p1: 'Should be removed', p2: 'Keep me' }
    }
  ], {
    personIds: ['p1', 'p2'],
    attendanceByPerson: new Map([['p1', 'absent'], ['p2', 'present']]),
    existingGradebookById: new Map(),
    sessionSkillPolicy: { selectableIds: [], catalog: [] },
    mergeHistoricalGradebookSkills: (_incoming, _existing, _ids) => []
  });

  assert.equal(normalized[0].scoreComments.p1, undefined);
  assert.equal(normalized[0].scoreComments.p2, 'Keep me');
});

test('normalizeSessionGradebooksFromRequest persists period log scores for person ids not on session roster', () => {
  const normalized = sessionGradebookService.normalizeSessionGradebooksFromRequest([
    {
      id: 'gb1',
      name: 'Period summary',
      weight: 10,
      totalScore: 10,
      includeInGradeCalculation: true,
      periodPerformanceLog: true,
      scores: { 'REPORT-ONLY-PID': 8, p1: 9 }
    }
  ], {
    personIds: ['p1'],
    attendanceByPerson: new Map([['p1', 'present']]),
    existingGradebookById: new Map(),
    sessionSkillPolicy: { selectableIds: [], catalog: [] },
    mergeHistoricalGradebookSkills: (_incoming, _existing, _ids) => []
  });

  assert.equal(normalized[0].scores['REPORT-ONLY-PID'], 8);
  assert.equal(normalized[0].scores.p1, 9);
});

test('normalizeSessionGradebooksFromRequest persists periodLogExcludedPersonIds for period log activities', () => {
  const normalized = sessionGradebookService.normalizeSessionGradebooksFromRequest([
    {
      id: 'gb1',
      name: 'Period summary',
      weight: 10,
      totalScore: 10,
      includeInGradeCalculation: true,
      periodPerformanceLog: true,
      periodLogExcludedPersonIds: ['p2', ''],
      scores: { p1: 7 }
    }
  ], {
    personIds: ['p1', 'p2'],
    attendanceByPerson: new Map([['p1', 'present'], ['p2', 'present']]),
    existingGradebookById: new Map(),
    sessionSkillPolicy: { selectableIds: [], catalog: [] },
    mergeHistoricalGradebookSkills: (_incoming, _existing, _ids) => []
  });

  assert.deepEqual(normalized[0].periodLogExcludedPersonIds, ['p2']);
  assert.equal(normalized[0].scores.p1, 7);
});

test('normalizeSessionGradebooksFromRequest keeps scores and comments for absent students when periodPerformanceLog', () => {
  const normalized = sessionGradebookService.normalizeSessionGradebooksFromRequest([
    {
      id: 'gb1',
      name: 'Period summary',
      weight: 10,
      totalScore: 10,
      includeInGradeCalculation: true,
      periodPerformanceLog: true,
      scores: { p1: 7, p2: 9 },
      scoreComments: { p1: 'Teacher estimate', p2: 'Keep me' }
    }
  ], {
    personIds: ['p1', 'p2'],
    attendanceByPerson: new Map([['p1', 'absent'], ['p2', 'present']]),
    existingGradebookById: new Map(),
    sessionSkillPolicy: { selectableIds: [], catalog: [] },
    mergeHistoricalGradebookSkills: (_incoming, _existing, _ids) => []
  });

  assert.equal(normalized[0].periodPerformanceLog, true);
  assert.equal(normalized[0].scores.p1, 7);
  assert.equal(normalized[0].scores.p2, 9);
  assert.equal(normalized[0].scoreComments.p1, 'Teacher estimate');
  assert.equal(normalized[0].scoreComments.p2, 'Keep me');
});

test('normalizeSessionGradebooksFromRequest truncates scoreComments to 2000 chars', () => {
  const longComment = 'x'.repeat(2500);
  const normalized = sessionGradebookService.normalizeSessionGradebooksFromRequest([
    {
      id: 'gb1',
      name: 'Quiz',
      weight: 10,
      totalScore: 10,
      includeInGradeCalculation: true,
      scores: { p1: 5 },
      scoreComments: { p1: longComment }
    }
  ], {
    personIds: ['p1'],
    attendanceByPerson: new Map([['p1', 'present']]),
    existingGradebookById: new Map(),
    sessionSkillPolicy: { selectableIds: [], catalog: [] },
    mergeHistoricalGradebookSkills: (_incoming, _existing, _ids) => []
  });

  assert.equal(normalized[0].scoreComments.p1.length, 2000);
});

test('sessionManager gradebook supports per-student activity comments', () => {
  assert.match(sessionManagerSource, /gradebookCommentModal/);
  assert.match(sessionManagerSource, /scoreComments/);
  assert.match(sessionManagerSource, /gbOpenCommentModal/);
  assert.match(sessionManagerSource, /gbCommentModalText/);
});

test('sessionManager supports period performance log activity modal and persistence', () => {
  assert.match(sessionManagerSource, /gbModalPeriodPerformanceLog/);
  assert.match(sessionManagerSource, /periodPerformanceLog/);
  assert.match(sessionManagerSource, /gbIsPersonGradeBlockedForActivity/);
  assert.match(sessionManagerSource, /gbPeriodLogEligibleRoster/);
  assert.match(sessionManagerSource, /periodLogExcludedPersonIds/);
  assert.match(sessionManagerSource, /gb-period-log-exclude/);
});

test('sessionManager period log supports confirmed remove and add-student flow', () => {
  assert.match(sessionManagerSource, /gb-period-log-exclude[\s\S]*sessionConfirmBox/);
  assert.match(sessionManagerSource, /gbPeriodLogAddableStudents/);
  assert.match(sessionManagerSource, /gbIncludePersonInPeriodLog/);
  assert.match(sessionManagerSource, /gb-period-log-add/);
  assert.match(sessionManagerSource, /gradebookPeriodLogAddStudentModal/);
});

test('sessionManager gradebook activities default collapsed on load and gradebook tab', () => {
  assert.match(sessionManagerSource, /function gbCollapseAllActivities/);
  assert.match(sessionManagerSource, /id === 'gradebook'[\s\S]*gbCollapseAllActivities/);
});
