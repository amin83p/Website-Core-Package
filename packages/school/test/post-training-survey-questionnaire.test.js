'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const questionnaireService = require('../MVC/services/school/postTrainingSurveyQuestionnaireService');
const surveyModel = require('../MVC/models/school/schoolPostTrainingSurveyModel');
const fs = require('fs');
const path = require('path');
const accessServiceSrc = fs.readFileSync(
  path.join(__dirname, '..', 'MVC', 'services', 'school', 'postTrainingSurveyQuestionnaireAccessService.js'),
  'utf8'
);
const questionnaireModelSrc = fs.readFileSync(
  path.join(__dirname, '..', 'MVC', 'models', 'school', 'schoolPostTrainingSurveyQuestionnaireModel.js'),
  'utf8'
);
const mongoIndexes = require('../config/mongoIndexes');
const surveyRepoSrc = fs.readFileSync(
  path.join(__dirname, '..', 'MVC', 'repositories', 'school', 'index.js'),
  'utf8'
);

test('computeOverallMark averages rating questions only', () => {
  assert.equal(questionnaireService.computeOverallMark([
    { answerType: 'rating_10', mark: 8 },
    { answerType: 'rating_10', mark: 6 },
    { answerType: 'yes_no', value: 'no' }
  ]), 7);
  assert.equal(questionnaireService.computeOverallMark([{ answerType: 'yes_no', value: 'yes' }]), null);
});

test('rating comment rule supports admin threshold and mandatory validation', () => {
  const questionnaire = {
    version: 1,
    questions: [{
      id: 'R1',
      sortOrder: 0,
      prompt: 'Quality',
      answerType: 'rating_10',
      options: [],
      commentRule: {
        enabled: true,
        mode: 'mandatory',
        conditionType: 'rating_lt',
        ratingThreshold: 7
      }
    }]
  };
  assert.equal(questionnaireService.commentRuleTriggered(questionnaire.questions[0], 6), true);
  assert.equal(questionnaireService.commentRuleTriggered(questionnaire.questions[0], 8), false);
  assert.throws(
    () => questionnaireService.validateSubmissionPayload(questionnaire, {
      questionnaireVersion: 1,
      answers: [{ questionId: 'R1', value: '6' }]
    }),
    /comment is required/i
  );
  const ok = questionnaireService.validateSubmissionPayload(questionnaire, {
    questionnaireVersion: 1,
    answers: [{ questionId: 'R1', value: '6', comment: 'More practice please' }]
  });
  assert.equal(ok.answers[0].mark, 6);
});

test('validateSubmissionPayload enforces version and mandatory comments', () => {
  const questionnaire = {
    version: 2,
    questions: [{
      id: 'Q1',
      sortOrder: 0,
      prompt: 'Satisfied?',
      answerType: 'yes_no',
      options: [{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }],
      commentRule: { enabled: true, whenValues: ['no'], mode: 'mandatory' }
    }]
  };
  assert.throws(
    () => questionnaireService.validateSubmissionPayload(questionnaire, {
      questionnaireVersion: 1,
      answers: [{ questionId: 'Q1', value: 'no' }]
    }),
    /updated/
  );
  assert.throws(
    () => questionnaireService.validateSubmissionPayload(questionnaire, {
      questionnaireVersion: 2,
      answers: [{ questionId: 'Q1', value: 'no' }]
    }),
    /comment is required/i
  );
  const ok = questionnaireService.validateSubmissionPayload(questionnaire, {
    questionnaireVersion: 2,
    answers: [{ questionId: 'Q1', value: 'no', comment: 'Needs help' }]
  });
  assert.equal(ok.overallMark, null);
  assert.equal(ok.answers[0].comment, 'Needs help');
});

test('normalizeStudentResponse stores marks and snapshot', () => {
  const row = surveyModel.normalizeStudentResponse({
    questionnaireVersion: 3,
    submittedAt: '2026-01-01T00:00:00.000Z',
    overallMark: 8.5,
    answers: [{ questionId: 'Q1', answerType: 'rating_10', value: '9', mark: 9 }],
    questionsSnapshot: [{ id: 'Q1', prompt: 'Rate us', answerType: 'rating_10' }]
  });
  assert.equal(row.questionnaireVersion, 3);
  assert.equal(row.overallMark, 8.5);
  assert.equal(row.answers[0].mark, 9);
});

test('questionnaire model uses repository backend selector with mongo persistence', () => {
  assert.match(questionnaireModelSrc, /runByRepositoryBackend/);
  assert.match(questionnaireModelSrc, /mongo:\s*async/);
  assert.match(questionnaireModelSrc, /schoolPostTrainingSurveyQuestionnaires/);
  assert.match(questionnaireModelSrc, /getMongoCollection/);
  assert.ok(mongoIndexes.schoolPostTrainingSurveyQuestionnaires?.length >= 1);
});

test('post training survey repository normalizes studentResponse for mongo reads and writes', () => {
  assert.match(surveyRepoSrc, /transformItem:\s*\(row\)\s*=>\s*schoolPostTrainingSurveyModel\.normalizeStoredSurvey/);
  assert.match(surveyRepoSrc, /normalizeStudentResponse/);
});

test('questionnaire access service encodes admin scope helpers', () => {
  assert.match(accessServiceSrc, /evaluateCanManageQuestionnaire/);
  assert.match(accessServiceSrc, /OPERATIONS\.CREATE/);
  assert.match(accessServiceSrc, /OPERATIONS\.UPDATE/);
  assert.match(accessServiceSrc, /isFamilyBReadAllOrgOrAdminScope/);
});