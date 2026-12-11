'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  enrichProgramChoices,
  buildProgramLookup,
  groupChoicesByDepartment,
  buildHubProgramChoicesFromPrograms,
  UNASSIGNED_DEPARTMENT_NAME
} = require('../MVC/services/school/programRegistrationChoiceUtils');

test('enrichProgramChoices attaches department metadata from program catalog', () => {
  const programs = [
    {
      id: 'PROG/1',
      orgId: 'ORG/1',
      code: 'EAL101',
      name: 'Intro',
      departmentId: 'DEP/1',
      departmentName: 'Language',
      departmentCode: 'LANG'
    }
  ];
  const lookup = buildProgramLookup(programs);
  const enriched = enrichProgramChoices([{ programId: 'PROG/1', label: 'EAL101 — Intro' }], lookup);
  assert.equal(enriched.length, 1);
  assert.equal(enriched[0].departmentId, 'DEP/1');
  assert.equal(enriched[0].departmentName, 'Language');
});

test('groupChoicesByDepartment buckets unassigned programs and sorts alphabetically', () => {
  const choices = [
    { programId: 'P2', label: 'Zebra Program', departmentId: 'D1', departmentName: 'Beta Dept', sortLabel: 'Zebra Program' },
    { programId: 'P1', label: 'Alpha Program', departmentId: 'D1', departmentName: 'Beta Dept', sortLabel: 'Alpha Program' },
    { programId: 'P3', label: 'Lonely Program', departmentName: UNASSIGNED_DEPARTMENT_NAME, sortLabel: 'Lonely Program' }
  ];
  const groups = groupChoicesByDepartment(choices);
  assert.equal(groups.length, 2);
  assert.equal(groups[0].departmentName, 'Beta Dept');
  assert.deepEqual(groups[0].programs.map((row) => row.programId), ['P1', 'P2']);
  assert.equal(groups[1].departmentName, UNASSIGNED_DEPARTMENT_NAME);
});

test('buildHubProgramChoicesFromPrograms filters by org and enriches rows', () => {
  const rows = buildHubProgramChoicesFromPrograms([
    { id: 'PROG/1', orgId: 'ORG/1', code: 'A', name: 'One', departmentId: 'DEP/1', departmentName: 'Dept A' },
    { id: 'PROG/2', orgId: 'ORG/2', code: 'B', name: 'Two', departmentId: 'DEP/2', departmentName: 'Dept B' }
  ], 'ORG/1');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].programId, 'PROG/1');
  assert.equal(rows[0].departmentName, 'Dept A');
});