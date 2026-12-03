'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.manifest.json'), 'utf8'));
const mainRoute = fs.readFileSync(path.join(ROOT, 'MVC', 'routes', 'schoolMainRoute.js'), 'utf8');
const surveyRoutes = fs.readFileSync(path.join(ROOT, 'MVC', 'routes', 'schoolPostTrainingSurveyRoutes.js'), 'utf8');
const surveyModel = require('../MVC/models/school/schoolPostTrainingSurveyModel');
const { SCHOOL_SECTIONS } = require('../config/accessConstants');

function sectionByName(name) {
  return (manifest.sections || []).find((row) => row.name === name);
}

test('manifest activates post training surveys section and mongo entity', () => {
  const surveys = sectionByName('SCHOOL_STUDENT_SURVEYS');
  assert.equal(surveys?.id, '446121');
  assert.equal(surveys?.active, true);
  assert.equal(surveys?.homeURL, '/school/post-training-surveys');
  assert.ok((surveys?.operations || []).length >= 4);

  const entity = (manifest.dataEntities || []).find((row) => row.entityType === 'postTrainingSurveys');
  assert.equal(entity?.collectionName, 'schoolPostTrainingSurveys');

  const seedTask = (manifest.seeders || []).find((row) => row.id === 'school-post-training-survey-section');
  assert.ok(seedTask);
  assert.equal(seedTask.version, '0.1.8');
});

test('routes mount post training survey APIs', () => {
  assert.match(mainRoute, /\/post-training-surveys['"]/);
  assert.match(surveyRoutes, /SCHOOL_STUDENT_SURVEYS/);
  assert.match(surveyRoutes, /\/api\/planner/);
  assert.match(surveyRoutes, /\/api\/by-student/);
  assert.match(surveyRoutes, /mark-read/);
  assert.equal(SCHOOL_SECTIONS.SCHOOL_STUDENT_SURVEYS, 'SCHOOL_STUDENT_SURVEYS');
});

test('survey model normalizes programs and instructor inclusion', () => {
  const program = surveyModel.normalizeProgramRow({
    programId: 'PRG1',
    programLabel: 'Program A',
    instructors: [
      { key: 'k1', personId: 'P1', name: 'Teacher One', included: true },
      { key: 'k2', personId: 'P2', name: 'Teacher Two', included: false }
    ]
  });
  assert.equal(program.programId, 'PRG1');
  assert.equal(program.instructors.length, 2);
  assert.equal(program.instructors[0].included, true);
  assert.equal(program.instructors[1].included, false);
  assert.ok(surveyModel.POST_TRAINING_SURVEY_STATUSES.includes('new'));
  assert.ok(surveyModel.POST_TRAINING_SURVEY_STATUSES.includes('read'));
});