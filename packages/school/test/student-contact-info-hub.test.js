'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const studentContactInfoHubService = require('../MVC/services/school/studentContactInfoHubService');
const reportHubView = fs.readFileSync(
  path.join(__dirname, '..', 'MVC', 'views', 'school', 'reportHub.ejs'),
  'utf8'
);
const reportHubService = fs.readFileSync(
  path.join(__dirname, '..', 'MVC', 'services', 'school', 'schoolReportHubService.js'),
  'utf8'
);

test('parseCommaCityList trims and lowercases tokens', () => {
  assert.deepEqual(studentContactInfoHubService.parseCommaCityList(' Calgary , Edmonton '), ['calgary', 'edmonton']);
  assert.deepEqual(studentContactInfoHubService.parseCommaCityList(['Toronto']), ['toronto']);
});

test('parseGenderFilterList accepts only hub gender buckets', () => {
  assert.deepEqual(studentContactInfoHubService.parseGenderFilterList('female,male,invalid'), ['female', 'male']);
});

test('collectLabeledContactEmails preserves type labels', () => {
  const person = {
    contact: {
      emails: [
        { type: 'work', email: 'work@example.com' },
        { type: 'home', email: 'home@example.com' }
      ]
    }
  };
  const emails = studentContactInfoHubService.collectLabeledContactEmails(person);
  assert.equal(emails.length, 2);
  assert.equal(emails[0].label, 'Work');
  assert.equal(emails[0].value, 'work@example.com');
  assert.equal(emails[1].label, 'Home');
});

test('collectLabeledContactAddresses formats typed addresses', () => {
  const person = {
    contact: {
      addresses: [
        { type: 'home', line1: '1 Main St', city: 'Calgary', province: 'AB' }
      ]
    }
  };
  const addresses = studentContactInfoHubService.collectLabeledContactAddresses(person);
  assert.equal(addresses.length, 1);
  assert.equal(addresses[0].label, 'Home');
  assert.match(addresses[0].value, /Calgary/);
});

test('personMatchesCityFilter is case-insensitive OR across tokens', () => {
  const person = {
    contact: {
      addresses: [{ city: 'Calgary' }]
    }
  };
  assert.equal(studentContactInfoHubService.personMatchesCityFilter(person, ['calgary']), true);
  assert.equal(studentContactInfoHubService.personMatchesCityFilter(person, ['edmonton']), false);
  assert.equal(studentContactInfoHubService.personMatchesCityFilter(person, []), true);
});

test('studentPassesFilters applies gender and fee category', () => {
  const indexes = {
    funderIdsByStudent: new Map(),
    programIdsByStudent: new Map(),
    teacherPersonIdsByStudent: new Map()
  };
  const student = { id: 'STU/1', feeCategory: 'Domestic' };
  const person = { demographics: { gender: 'F' }, contact: { addresses: [] } };
  const filters = {
    genders: ['female'],
    funderIds: [],
    programIds: [],
    teacherPersonIds: [],
    cities: [],
    feeCategories: ['Domestic']
  };
  assert.equal(
    studentContactInfoHubService.studentPassesFilters({ student, person, filters, indexes }),
    true
  );
  assert.equal(
    studentContactInfoHubService.studentPassesFilters({
      student,
      person,
      filters: Object.assign({}, filters, { feeCategories: ['International'] }),
      indexes
    }),
    false
  );
});

test('studentPassesFilters matches funder and program indexes', () => {
  const indexes = {
    funderIdsByStudent: new Map([['STU/1', new Set(['FUNDER/A'])]]),
    programIdsByStudent: new Map([['STU/1', new Set(['PROG/1'])]]),
    teacherPersonIdsByStudent: new Map()
  };
  const student = { id: 'STU/1' };
  const person = { contact: { addresses: [] } };
  const pass = studentContactInfoHubService.studentPassesFilters({
    student,
    person,
    filters: {
      genders: [],
      funderIds: ['FUNDER/A'],
      programIds: ['PROG/1'],
      teacherPersonIds: [],
      cities: [],
      feeCategories: []
    },
    indexes
  });
  assert.equal(pass, true);
});

test('report hub view and service expose student-contact-info workspace', () => {
  assert.match(reportHubView, /data-hub-workspace-section="student-contact-info"/);
  assert.match(reportHubView, /renderStudentContactInfoWorkspace/);
  assert.match(reportHubView, /hubStudentContactExportCsv/);
  assert.match(reportHubView, /hub-student-contact-data-table/);
  assert.match(reportHubView, /hub-student-contact-table-wrap/);
  assert.match(reportHubService, /key === 'student-contact-info'/);
  assert.match(reportHubService, /studentContactInfoHubService/);
});