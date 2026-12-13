'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const qualificationsService = require('../MVC/services/school/teacherTeachingQualificationsService');

const catalog = {
  orgId: 'ORG1',
  departments: [{ id: 'DEPT_A', orgId: 'ORG1' }, { id: 'DEPT_B', orgId: 'ORG1' }],
  programs: [
    { id: 'PROG_1', orgId: 'ORG1', departmentId: 'DEPT_A' },
    { id: 'PROG_2', orgId: 'ORG1', departmentId: 'DEPT_B' }
  ]
};

test('listQualificationRowsForProgram flattens matching teacher rows', () => {
  const teachers = [
    {
      id: 'TCH_1',
      teachingQualifications: [
        { id: 'Q1', departmentId: 'DEPT_A', programId: 'PROG_1', effectiveFrom: '2026-01-01', notes: 'a' },
        { id: 'Q2', departmentId: 'DEPT_B', programId: 'PROG_2' }
      ]
    },
    {
      id: 'TCH_2',
      teachingQualifications: [
        { id: 'Q3', departmentId: 'DEPT_A', programId: 'PROG_1' }
      ]
    }
  ];
  const rows = qualificationsService.listQualificationRowsForProgram(teachers, {
    programId: 'PROG_1',
    departmentId: 'DEPT_A',
    teacherNameById: { TCH_1: 'Alpha Teacher', TCH_2: 'Beta Teacher' }
  });
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0], {
    qualificationId: 'Q1',
    teacherId: 'TCH_1',
    teacherName: 'Alpha Teacher',
    effectiveFrom: '2026-01-01',
    effectiveTo: '',
    notes: 'a'
  });
  assert.equal(rows[1].teacherId, 'TCH_2');
});

test('reconcileProgramQualifications replaces program rows only and removes dropped teachers', () => {
  const teachers = [
    {
      id: 'TCH_1',
      orgId: 'ORG1',
      status: 'Active',
      teachingQualifications: [
        { id: 'Q1', departmentId: 'DEPT_A', programId: 'PROG_1', effectiveFrom: '2026-01-01', effectiveTo: '' },
        { id: 'Q_KEEP', departmentId: 'DEPT_B', programId: 'PROG_2', effectiveFrom: '', effectiveTo: '' }
      ]
    },
    {
      id: 'TCH_2',
      orgId: 'ORG1',
      status: 'Active',
      teachingQualifications: [
        { id: 'Q_OLD', departmentId: 'DEPT_A', programId: 'PROG_1' }
      ]
    }
  ];

  const updates = qualificationsService.reconcileProgramQualifications({
    teachers,
    programId: 'PROG_1',
    departmentId: 'DEPT_A',
    desiredRows: [
      {
        qualificationId: 'Q1',
        teacherId: 'TCH_1',
        effectiveFrom: '2026-02-01',
        effectiveTo: '2026-12-31',
        notes: 'updated'
      }
    ],
    catalogContext: catalog
  });

  assert.equal(updates.length, 2);
  const byId = new Map(updates.map((row) => [row.teacherId, row.teachingQualifications]));
  const tch1 = byId.get('TCH_1');
  assert.equal(tch1.length, 2);
  assert.equal(tch1[0].id, 'Q_KEEP');
  assert.equal(tch1[1].programId, 'PROG_1');
  assert.equal(tch1[1].effectiveFrom, '2026-02-01');
  assert.equal(tch1[1].notes, 'updated');
  assert.equal(byId.get('TCH_2').length, 0);
});

test('reconcileProgramQualifications rejects overlapping rows for same teacher and program', () => {
  const teachers = [{
    id: 'TCH_1',
    orgId: 'ORG1',
    status: 'Active',
    teachingQualifications: []
  }];
  assert.throws(
    () => qualificationsService.reconcileProgramQualifications({
      teachers,
      programId: 'PROG_1',
      departmentId: 'DEPT_A',
      desiredRows: [
        { teacherId: 'TCH_1', effectiveFrom: '2026-01-01', effectiveTo: '2026-06-30' },
        { teacherId: 'TCH_1', effectiveFrom: '2026-03-01', effectiveTo: '2026-12-31' }
      ],
      catalogContext: catalog
    }),
    /conflict/i
  );
});

test('migrateProgramQualificationDepartment rewrites department on program rows', () => {
  const teachers = [{
    id: 'TCH_1',
    teachingQualifications: [
      { id: 'Q1', departmentId: 'DEPT_A', programId: 'PROG_1' },
      { id: 'Q2', departmentId: 'DEPT_B', programId: 'PROG_2' }
    ]
  }];
  const migrated = qualificationsService.migrateProgramQualificationDepartment(teachers, 'PROG_1', 'DEPT_B');
  assert.equal(migrated[0].teachingQualifications[0].departmentId, 'DEPT_B');
  assert.equal(migrated[0].teachingQualifications[1].departmentId, 'DEPT_B');
});