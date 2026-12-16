'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const classListHubService = require('../MVC/services/school/classListHubService');
const classListHubScheduleSlotService = require('../MVC/services/school/classListHubScheduleSlotService');
const classListHubClassClbService = require('../MVC/services/school/classListHubClassClbService');
const enrollmentCompletionsHubService = require('../MVC/services/school/enrollmentCompletionsHubService');
const { getApplicabilityState } = require('../MVC/services/school/classEnrollmentSessionApplicabilityService');

const reportHubView = fs.readFileSync(
  path.join(__dirname, '..', 'MVC', 'views', 'school', 'reportHub.ejs'),
  'utf8'
);
const reportHubService = fs.readFileSync(
  path.join(__dirname, '..', 'MVC', 'services', 'school', 'schoolReportHubService.js'),
  'utf8'
);

test('normalizeEnrollmentScope defaults to valid_in_month', () => {
  assert.equal(classListHubService.normalizeEnrollmentScope(''), classListHubService.VALID_IN_MONTH_SCOPE);
  assert.equal(classListHubService.normalizeEnrollmentScope('all'), classListHubService.ALL_ENROLLMENTS_SCOPE);
  assert.equal(classListHubService.normalizeEnrollmentScope('ALL'), classListHubService.ALL_ENROLLMENTS_SCOPE);
  assert.equal(
    classListHubService.normalizeEnrollmentScope('valid_on_date'),
    classListHubService.VALID_ON_DATE_SCOPE
  );
});

test('isPlanningIncludedOnDate checks planning window only', () => {
  const planning = { status: 'planning', startDate: '2026-06-01', endDate: '2026-06-30' };
  assert.equal(classListHubService.isPlanningIncludedOnDate(planning, '2026-06-15'), true);
  assert.equal(classListHubService.isPlanningIncludedOnDate(planning, '2026-07-01'), false);
  assert.equal(classListHubService.isPlanningIncludedOnDate({ status: 'active', startDate: '2026-06-01' }, '2026-06-15'), false);
});

test('hasApplicableSessionOnDate respects applicability on sessions that day', () => {
  const daySessions = [{ id: 'SES/1', date: '2026-06-15' }];
  const stateByKey = new Map();
  const personId = 'PERSON/1';
  const periodId = 'PER/1';
  stateByKey.set(`${personId}::SES/1`, { expected: true, periodId });

  assert.equal(
    classListHubService.hasApplicableSessionOnDate({
      stateByKey,
      daySessions,
      studentPersonId: personId,
      periodId
    }),
    true
  );

  stateByKey.set(`${personId}::SES/1`, { expected: false, periodId });
  assert.equal(
    classListHubService.hasApplicableSessionOnDate({
      stateByKey,
      daySessions,
      studentPersonId: personId,
      periodId
    }),
    false
  );
});

test('isValidEnrollmentOnAsOfDate uses enrollment window when no session that day', () => {
  const period = {
    id: 'PER/1',
    status: 'active',
    startDate: '2026-06-01',
    endDate: '2026-12-31',
    studentId: 'STU/1'
  };
  const enrichedPeriods = [period];
  const studentToPersonMap = new Map([['STU/1', 'PERSON/1']]);
  const args = {
    period,
    asOfDate: '2026-06-15',
    daySessions: [],
    stateByKey: new Map(),
    studentPersonId: 'PERSON/1',
    enrichedPeriods,
    studentToPersonMap,
    activeOrgId: ''
  };
  assert.equal(classListHubService.isValidEnrollmentOnAsOfDate(args), true);
  assert.equal(classListHubService.isValidEnrollmentOnAsOfDate({ ...args, asOfDate: '2025-12-31' }), false);
});

test('isValidEnrollmentOnAsOfDate requires applicability when a session exists that day', () => {
  const period = {
    id: 'PER/1',
    status: 'active',
    startDate: '2026-06-01',
    endDate: '2026-12-31',
    studentId: 'STU/1'
  };
  const daySessions = [{ id: 'SES/1', date: '2026-06-15' }];
  const stateByKey = new Map();
  const args = {
    period,
    asOfDate: '2026-06-15',
    daySessions,
    stateByKey,
    studentPersonId: 'PERSON/1',
    enrichedPeriods: [period],
    studentToPersonMap: new Map([['STU/1', 'PERSON/1']]),
    activeOrgId: ''
  };
  assert.equal(classListHubService.isValidEnrollmentOnAsOfDate(args), false);

  stateByKey.set('PERSON/1::SES/1', { expected: true, periodId: 'PER/1' });
  assert.equal(classListHubService.isValidEnrollmentOnAsOfDate({ ...args, stateByKey }), true);
});

test('formatAsOfDateLabel formats UTC calendar dates', () => {
  assert.match(classListHubService.formatAsOfDateLabel('2026-06-15'), /June 15, 2026/);
});

test('periodOverlapsMonth checks enrollment window against calendar month', () => {
  const month = enrollmentCompletionsHubService.parseMonthKey('2026-06');
  assert.ok(month);
  assert.equal(
    classListHubService.periodOverlapsMonth('2026-06-01', '2026-06-30', month.monthStart, month.monthEnd),
    true
  );
  assert.equal(
    classListHubService.periodOverlapsMonth('2026-07-01', '2026-07-15', month.monthStart, month.monthEnd),
    false
  );
  assert.equal(
    classListHubService.periodOverlapsMonth('2026-05-20', '2026-06-10', month.monthStart, month.monthEnd),
    true
  );
});

test('hasApplicableSessionInMonth respects applicability state in month sessions', () => {
  const monthSessions = [{ id: 'SES/1', date: '2026-06-15' }];
  const stateByKey = new Map();
  const personId = 'PERSON/1';
  const periodId = 'PER/1';
  const key = `${personId}::SES/1`;
  stateByKey.set(key, { expected: true, periodId });

  assert.equal(
    classListHubService.hasApplicableSessionInMonth({
      stateByKey,
      monthSessions,
      studentPersonId: personId,
      periodId
    }),
    true
  );

  stateByKey.set(key, { expected: false, periodId });
  assert.equal(
    classListHubService.hasApplicableSessionInMonth({
      stateByKey,
      monthSessions,
      studentPersonId: personId,
      periodId
    }),
    false
  );

  assert.equal(getApplicabilityState instanceof Function, true);
});

test('isPeriodIncludedForClassList excludes planning and supports all scope completed', () => {
  assert.equal(
    classListHubService.isPeriodIncludedForClassList({ status: 'planning' }, classListHubService.VALID_IN_MONTH_SCOPE),
    false
  );
  assert.equal(
    classListHubService.isPeriodIncludedForClassList({ status: 'planning' }, classListHubService.ALL_ENROLLMENTS_SCOPE),
    false
  );
  assert.equal(
    classListHubService.isPeriodIncludedForClassList({ status: 'completed' }, classListHubService.ALL_ENROLLMENTS_SCOPE),
    true
  );
  assert.equal(
    classListHubService.isPeriodIncludedForClassList({ status: 'planned' }, classListHubService.ALL_ENROLLMENTS_SCOPE),
    true
  );
  assert.equal(
    classListHubService.isPeriodIncludedForClassList({ status: 'draft' }, classListHubService.ALL_ENROLLMENTS_SCOPE),
    false
  );
});

test('hasActiveClassListTeacherAssignment excludes Unassigned rows', () => {
  assert.equal(classListHubService.hasActiveClassListTeacherAssignment('Jane Doe'), true);
  assert.equal(classListHubService.hasActiveClassListTeacherAssignment('Unassigned'), false);
  assert.equal(classListHubService.hasActiveClassListTeacherAssignment(''), false);
});

test('normalizeReportLayout defaults to student_list', () => {
  assert.equal(classListHubService.normalizeReportLayout(''), classListHubService.STUDENT_LIST_LAYOUT);
  assert.equal(
    classListHubService.normalizeReportLayout('class_summary'),
    classListHubService.CLASS_SUMMARY_LAYOUT
  );
  assert.equal(
    classListHubService.normalizeReportLayout('class_summary_schedule'),
    classListHubService.CLASS_SUMMARY_SCHEDULE_LAYOUT
  );
});

test('parseClassScheduleSlotFromClassName reads AM PM O/ I/ and /1 vs /G from title', () => {
  assert.deepEqual(
    classListHubScheduleSlotService.parseClassScheduleSlotFromClassName('EAL-AM-O/1-SAM'),
    {
      period: 'AM',
      delivery: 'ONLINE',
      classFormat: 'ONE_ON_ONE',
      sectionKey: 'AM_ONLINE_ONE_ON_ONE',
      classified: true
    }
  );
  assert.deepEqual(
    classListHubScheduleSlotService.parseClassScheduleSlotFromClassName('EAL-PM-I/G-JANE'),
    {
      period: 'PM',
      delivery: 'IN_PERSON',
      classFormat: 'GROUP',
      sectionKey: 'PM_IN_PERSON_GROUP',
      classified: true
    }
  );
  assert.equal(
    classListHubScheduleSlotService.parseClassScheduleSlotFromClassName('EAL-AM-PM-I/G').sectionKey,
    'OTHER_GROUP'
  );
  assert.equal(classListHubScheduleSlotService.parseClassFormatFromClassName('EAL-AM-O/1-X'), 'ONE_ON_ONE');
  assert.equal(classListHubScheduleSlotService.parseClassFormatFromClassName('EAL-PM-I/G-X'), 'GROUP');
});

test('formatClassListDisplayName keeps only the curriculum class title', () => {
  assert.equal(
    classListHubScheduleSlotService.parseEncodedTeacherLabelFromClassName('EAL/High Intermediate Conversation-AM-O/G-ALISON'),
    'ALISON'
  );
  assert.equal(
    classListHubScheduleSlotService.parseEncodedTeacherLabelFromClassName(
      'EAL/Low Intermediate Reading & Writing-PM-I/G-TAYLOR R'
    ),
    'TAYLOR R'
  );
  assert.equal(
    classListHubScheduleSlotService.formatClassListDisplayName('EAL/High Intermediate Conversation-AM-O/G-ALISON', {
      teacherStripTokens: ['ALISON']
    }),
    'High Intermediate Conversation'
  );
  assert.equal(
    classListHubScheduleSlotService.formatClassListDisplayName(
      'EAL/Low Intermediate Reading & Writing-PM-I/G-TAYLOR R',
      { teacherStripTokens: ['TAYLOR R', 'Taylor', 'Taylor R'] }
    ),
    'Low Intermediate Reading & Writing'
  );
  assert.equal(
    classListHubScheduleSlotService.formatClassListDisplayName('EAL/classname-AM-I/G-Teacher', {
      teacherFirstNames: ['Teacher']
    }),
    'classname'
  );
  assert.equal(
    classListHubScheduleSlotService.formatClassListDisplayName('EAL/listening-PM-O/1-Sam', {
      teacherFirstNames: ['Sam']
    }),
    'listening'
  );
});

test('SCHEDULE_SECTION_ORDER lists all group time slots before one-on-one slots', () => {
  const order = classListHubScheduleSlotService.SCHEDULE_SECTION_ORDER;
  const firstOneOnOneIndex = order.findIndex((section) => section.classFormat === 'ONE_ON_ONE');
  const lastGroupIndex = order.reduce((max, section, index) => (
    section.classFormat === 'GROUP' ? index : max
  ), -1);
  assert.ok(firstOneOnOneIndex > lastGroupIndex);
  assert.equal(order[0].sectionKey, 'AM_ONLINE_GROUP');
  assert.equal(order[6].sectionKey, 'OTHER_GROUP');
  assert.equal(order[7].sectionKey, 'AM_ONLINE_ONE_ON_ONE');
});

test('shouldIncludeClassInScheduleSection drops zero-count one-on-one only', () => {
  const oneOnOneSection = { classFormat: 'ONE_ON_ONE' };
  const groupSection = { classFormat: 'GROUP' };
  assert.equal(
    classListHubScheduleSlotService.shouldIncludeClassInScheduleSection({ studentCount: 0, classFormat: 'ONE_ON_ONE' }, oneOnOneSection),
    false
  );
  assert.equal(
    classListHubScheduleSlotService.shouldIncludeClassInScheduleSection({ studentCount: 0, classFormat: 'GROUP' }, groupSection),
    true
  );
});

test('parseClbLabelSortKey parses single and range labels', () => {
  assert.deepEqual(classListHubClassClbService.parseClbLabelSortKey('4'), { sortMin: 4, sortMax: 4, hasLevel: true });
  assert.deepEqual(classListHubClassClbService.parseClbLabelSortKey('2-4'), { sortMin: 2, sortMax: 4, hasLevel: true });
  assert.equal(classListHubClassClbService.parseClbLabelSortKey('—').hasLevel, false);
  assert.equal(classListHubClassClbService.parseClbLabelSortKey('').hasLevel, false);
});

test('compareClassListClbLabels orders levels and sends unknown labels last', () => {
  assert.ok(classListHubClassClbService.compareClassListClbLabels('2', '4') < 0);
  assert.ok(classListHubClassClbService.compareClassListClbLabels('2-4', '3') < 0);
  assert.ok(classListHubClassClbService.compareClassListClbLabels('4', '—') < 0);
  assert.ok(classListHubClassClbService.compareClassListClbLabels('—', '4') > 0);
});

test('compareClassListClassesByClbThenName tie-breaks by class name', () => {
  assert.ok(classListHubClassClbService.compareClassListClassesByClbThenName(
    { clbLabel: '3', className: 'Zebra' },
    { clbLabel: '3', className: 'Alpha' }
  ) > 0);
});

test('formatClassCurriculumClbLabel aggregates subject CLB levels', () => {
  const catalog = classListHubClassClbService.buildSubjectCatalogMap([
    { id: 'SUB/1', code: 'EAL-CLB5-6', configuration: { clb: { level: 5 } } },
    { id: 'SUB/2', code: 'EAL-CLB3-4', configuration: { clb: { level: 3 } } }
  ]);
  const label = classListHubClassClbService.formatClassCurriculumClbLabel({
    curriculum: {
      subjects: [{ subjectId: 'SUB/1' }, { subjectId: 'SUB/2' }]
    }
  }, catalog);
  assert.equal(label, '3-5');
  assert.equal(
    classListHubClassClbService.formatClbLevelsRangeLabel([4, 2, 3]),
    '2-4'
  );
});

test('buildClassSummaryScheduleSections orders schedule buckets and splits group vs 1-on-1', () => {
  const sections = classListHubService.buildClassSummaryScheduleSections([
    {
      className: 'Class A',
      scheduleClassName: 'EAL-PM-O/1-A',
      teacherNames: 'T1',
      studentCount: 2,
      clbLabel: '3',
      scheduleSectionKey: 'PM_ONLINE_ONE_ON_ONE',
      scheduleClassFormat: 'ONE_ON_ONE'
    },
    {
      className: 'Class Empty',
      scheduleClassName: 'EAL-PM-O/1-EMPTY',
      teacherNames: 'T3',
      studentCount: 0,
      clbLabel: '3',
      scheduleSectionKey: 'PM_ONLINE_ONE_ON_ONE',
      scheduleClassFormat: 'ONE_ON_ONE'
    },
    {
      className: 'Class B',
      scheduleClassName: 'EAL-AM-I/G-B',
      teacherNames: 'T2',
      studentCount: 0,
      clbLabel: '2',
      scheduleSectionKey: 'AM_IN_PERSON_GROUP',
      scheduleClassFormat: 'GROUP'
    }
  ]);
  assert.equal(sections.length, 2);
  assert.equal(sections[0].sectionKey, 'AM_IN_PERSON_GROUP');
  assert.equal(sections[0].classCount, 1);
  assert.equal(sections[0].teacherGroups[0].classes[0].className, 'Class B');
  assert.equal(sections[1].sectionKey, 'PM_ONLINE_ONE_ON_ONE');
  assert.equal(sections[1].classCount, 1);
});

test('buildClassSummaryTeacherGroups includes clbLabel on class rows', () => {
  const groups = classListHubService.buildClassSummaryTeacherGroups([
    { teacherNames: 'Amy', className: 'Class A', classId: 'C/1', studentCount: 1, clbLabel: '2-4' }
  ]);
  assert.equal(groups[0].classes[0].clbLabel, '2-4');
});

test('buildClassSummaryTeacherGroups groups by teacher with rowspan metadata', () => {
  const groups = classListHubService.buildClassSummaryTeacherGroups([
    { teacherNames: 'Zoe', className: 'PM Class', classId: 'C/2', studentCount: 2, clbLabel: '3' },
    { teacherNames: 'Amy', className: 'AM Class', classId: 'C/1', studentCount: 5, clbLabel: '2' },
    { teacherNames: 'Amy', className: 'Noon Class', classId: 'C/3', studentCount: 0, clbLabel: '4' }
  ]);
  assert.equal(groups.length, 2);
  assert.equal(groups[0].teacherLabel, 'Amy');
  assert.equal(groups[0].teacherRowSpan, 2);
  assert.equal(groups[0].classes[0].className, 'AM Class');
  assert.equal(groups[0].classes[0].clbLabel, '2');
  assert.equal(groups[0].classes[1].className, 'Noon Class');
  assert.equal(groups[0].classes[1].clbLabel, '4');
  assert.equal(groups[1].teacherLabel, 'Zoe');
  assert.equal(groups[1].classes[0].studentCount, 2);
});

test('buildClassSummaryTeacherGroups orders teachers by lowest class CLB in section', () => {
  const groups = classListHubService.buildClassSummaryTeacherGroups([
    { teacherNames: 'Debbie Benko', className: 'High Intermediate', classId: 'C/1', studentCount: 5, clbLabel: '2-4' },
    { teacherNames: 'Donna Judd', className: 'Beginner', classId: 'C/2', studentCount: 13, clbLabel: '1-2' },
    { teacherNames: 'Hashir Majoka', className: 'Advanced', classId: 'C/3', studentCount: 12, clbLabel: '6-8' },
    { teacherNames: 'Taylor Reimer', className: 'Intermediate', classId: 'C/4', studentCount: 13, clbLabel: '3-5' }
  ]);
  assert.deepEqual(
    groups.map((g) => [g.teacherLabel, g.classes[0].clbLabel]),
    [
      ['Donna Judd', '1-2'],
      ['Debbie Benko', '2-4'],
      ['Taylor Reimer', '3-5'],
      ['Hashir Majoka', '6-8']
    ]
  );
});

test('buildClassSummaryTeacherGroups sorts classes by CLB within the same teacher', () => {
  const groups = classListHubService.buildClassSummaryTeacherGroups([
    { teacherNames: 'Amy', className: 'Zebra', classId: 'C/2', studentCount: 1, clbLabel: '4' },
    { teacherNames: 'Amy', className: 'Alpha', classId: 'C/1', studentCount: 1, clbLabel: '2' }
  ]);
  assert.equal(groups[0].classes[0].clbLabel, '2');
  assert.equal(groups[0].classes[1].clbLabel, '4');
});

test('countUniqueStudentsInClassListRows counts distinct person ids', () => {
  const rows = [
    { studentPersonId: 'PERSON/1' },
    { studentPersonId: 'PERSON/1' },
    { studentPersonId: 'PERSON/2' }
  ];
  assert.equal(classListHubService.countUniqueStudentsInClassListRows(rows), 2);
});

test('formatConsumedLabel mirrors rolling consumed display', () => {
  assert.equal(classListHubService.formatConsumedLabel({ consumedSessionCount: 3, targetHours: 0 }), '3');
  assert.equal(
    classListHubService.formatConsumedLabel({
      consumedSessionCount: 3,
      consumedHours: 12,
      targetHours: 40
    }),
    '3 (12.0 hr)'
  );
  assert.equal(classListHubService.formatConsumedLabel({}), '—');
});

test('report hub wires Class List workspace', () => {
  assert.match(reportHubView, /data-hub-workspace-section="class-list"/);
  assert.match(reportHubView, /renderClassListWorkspace/);
  assert.match(reportHubView, /hubClassListAsOfDate/);
  assert.match(reportHubView, /valid_on_date/);
  assert.match(reportHubView, /Summary by teacher/);
  assert.match(reportHubView, /Summary by schedule/);
  assert.match(reportHubView, /data-hub-class-list-layout="class_summary"/);
  assert.match(reportHubView, /data-hub-class-list-layout="class_summary_schedule"/);
  assert.match(reportHubView, /col-cls-clb/);
  assert.match(reportHubView, /renderClassListSummaryResults/);
  assert.match(reportHubView, /printClassListHub/);
  assert.match(reportHubView, /hub-class-list-print-page/);
  assert.match(reportHubView, /AppPrintManager\.openHtmlPreview/);
  assert.match(reportHubService, /key === 'class-list'/);
  assert.match(reportHubService, /classListHubService\.buildClassListReport/);
  assert.match(reportHubService, /asOfDate/);
  assert.match(reportHubService, /reportLayout/);
  assert.match(reportHubService, /teacherGroups/);
  assert.match(reportHubService, /scheduleSections/);
});