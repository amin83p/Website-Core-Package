'use strict';

const crypto = require('crypto');

const ANSWER_TYPES = Object.freeze(['rating_10', 'yes_no', 'single_choice', 'text']);
const SELECTIVE_TYPES = Object.freeze(['yes_no', 'single_choice']);
const COMMENT_MODES = Object.freeze(['optional', 'mandatory']);
const RATING_CONDITION_TYPES = Object.freeze([
  'rating_lt',
  'rating_lte',
  'rating_gt',
  'rating_gte',
  'rating_eq'
]);
const COMMENT_CONDITION_ANSWER_IN = 'answer_in';

const YES_NO_OPTIONS = Object.freeze([
  Object.freeze({ value: 'yes', label: 'Yes' }),
  Object.freeze({ value: 'no', label: 'No' })
]);

const DEFAULT_QUESTIONNAIRE = Object.freeze({
  version: 0,
  questions: []
});

function cleanText(value, max = 4000) {
  return String(value == null ? '' : value).trim().slice(0, max);
}

function newQuestionId() {
  return `PTS-Q-${crypto.randomUUID().replace(/-/g, '').slice(0, 20).toUpperCase()}`;
}

function normalizeOption(row = {}) {
  if (!row || typeof row !== 'object') return null;
  const value = cleanText(row.value, 80).toLowerCase();
  const label = cleanText(row.label, 200);
  if (!value || !label) return null;
  return { value, label };
}

function selectiveOptionValues(answerType, options) {
  if (answerType === 'yes_no') return YES_NO_OPTIONS.map((row) => row.value);
  return (Array.isArray(options) ? options : []).map((row) => row.value);
}

function parseRatingThreshold(value) {
  const parsed = Number.parseInt(String(value == null ? '' : value).trim(), 10);
  if (!Number.isFinite(parsed) || parsed < 1 || parsed > 10) return null;
  return parsed;
}

function normalizeCommentRule(row, answerType, options) {
  if (answerType === 'text') return null;
  const source = row && typeof row === 'object' ? row : {};
  const enabled = source.enabled === true
    || String(source.enabled || '').trim().toLowerCase() === 'true'
    || String(source.enabled || '').trim() === '1';
  if (!enabled) return null;
  const modeRaw = cleanText(source.mode, 20).toLowerCase();
  const mode = COMMENT_MODES.includes(modeRaw) ? modeRaw : 'optional';
  const conditionTypeRaw = cleanText(source.conditionType, 40).toLowerCase();

  if (answerType === 'rating_10') {
    const conditionType = RATING_CONDITION_TYPES.includes(conditionTypeRaw)
      ? conditionTypeRaw
      : 'rating_lt';
    const ratingThreshold = parseRatingThreshold(
      source.ratingThreshold != null ? source.ratingThreshold : source.threshold
    );
    if (ratingThreshold == null) return null;
    return { enabled: true, mode, conditionType, ratingThreshold };
  }

  if (!SELECTIVE_TYPES.includes(answerType)) return null;
  const allowed = new Set(selectiveOptionValues(answerType, options));
  const whenValues = [...new Set((Array.isArray(source.whenValues) ? source.whenValues : [])
    .map((value) => cleanText(value, 80).toLowerCase())
    .filter((value) => allowed.has(value)))];
  if (!whenValues.length) return null;
  return {
    enabled: true,
    mode,
    conditionType: COMMENT_CONDITION_ANSWER_IN,
    whenValues
  };
}

function normalizeQuestion(row = {}, index = 0) {
  if (!row || typeof row !== 'object') return null;
  const prompt = cleanText(row.prompt, 2000);
  if (!prompt) return null;
  const typeRaw = cleanText(row.answerType, 40).toLowerCase();
  const answerType = ANSWER_TYPES.includes(typeRaw) ? typeRaw : 'rating_10';
  let options = [];
  if (answerType === 'yes_no') {
    options = YES_NO_OPTIONS.map((opt) => ({ ...opt }));
  } else if (answerType === 'single_choice') {
    options = (Array.isArray(row.options) ? row.options : [])
      .map(normalizeOption)
      .filter(Boolean);
    if (options.length < 2) return null;
  }
  const sortOrderRaw = Number(row.sortOrder);
  const sortOrder = Number.isFinite(sortOrderRaw) ? Math.round(sortOrderRaw) : index;
  const id = cleanText(row.id, 80) || newQuestionId();
  const commentRule = normalizeCommentRule(row.commentRule, answerType, options);
  const out = { id, sortOrder, prompt, answerType, options };
  if (commentRule) out.commentRule = commentRule;
  return out;
}

function normalizeQuestionsFromForm(raw) {
  const rows = Array.isArray(raw) ? raw : [];
  const normalized = rows
    .map((row, index) => normalizeQuestion(row, index))
    .filter(Boolean)
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((row, index) => ({ ...row, sortOrder: index }));
  return normalized;
}

function normalizeQuestionnaireFromStored(stored) {
  const source = stored && typeof stored === 'object' ? stored : {};
  const versionRaw = Number(source.version);
  const version = Number.isFinite(versionRaw) && versionRaw >= 0 ? Math.floor(versionRaw) : 0;
  const questions = normalizeQuestionsFromForm(source.questions);
  return { version, questions };
}

function normalizeQuestionnaireFromForm(patch, { currentVersion = 0 } = {}) {
  const questions = normalizeQuestionsFromForm(patch?.questions);
  const versionRaw = Number(currentVersion);
  const base = Number.isFinite(versionRaw) && versionRaw >= 0 ? Math.floor(versionRaw) : 0;
  return {
    version: base + 1,
    questions
  };
}

function resolveQuestionnaire(stored) {
  if (!stored || typeof stored !== 'object') {
    return { ...DEFAULT_QUESTIONNAIRE, questions: [] };
  }
  return normalizeQuestionnaireFromStored(stored);
}

function buildPublicQuestionnairePayload(questionnaire) {
  const resolved = resolveQuestionnaire(questionnaire);
  return {
    version: resolved.version,
    questions: resolved.questions.map((row) => ({
      id: row.id,
      sortOrder: row.sortOrder,
      prompt: row.prompt,
      answerType: row.answerType,
      options: row.options,
      commentRule: row.commentRule || null
    }))
  };
}

function buildQuestionsSnapshot(questions) {
  return (Array.isArray(questions) ? questions : []).map((row) => ({
    id: row.id,
    sortOrder: row.sortOrder,
    prompt: row.prompt,
    answerType: row.answerType,
    options: row.options,
    commentRule: row.commentRule || null
  }));
}

function computeOverallMark(answers) {
  const marks = (Array.isArray(answers) ? answers : [])
    .filter((row) => row && row.answerType === 'rating_10' && Number.isFinite(row.mark))
    .map((row) => row.mark);
  if (!marks.length) return null;
  const sum = marks.reduce((acc, value) => acc + value, 0);
  return Math.round((sum / marks.length) * 10) / 10;
}

function ratingMatchesCondition(mark, rule) {
  const threshold = parseRatingThreshold(rule?.ratingThreshold);
  if (!Number.isFinite(mark) || threshold == null) return false;
  const type = cleanText(rule?.conditionType, 40).toLowerCase();
  switch (type) {
    case 'rating_lte':
      return mark <= threshold;
    case 'rating_gt':
      return mark > threshold;
    case 'rating_gte':
      return mark >= threshold;
    case 'rating_eq':
      return mark === threshold;
    case 'rating_lt':
    default:
      return mark < threshold;
  }
}

function commentRuleTriggered(question, answerValue) {
  const rule = question?.commentRule;
  if (!rule?.enabled) return false;
  if (question.answerType === 'rating_10') {
    const mark = Number(answerValue);
    return ratingMatchesCondition(mark, rule);
  }
  const type = cleanText(rule.conditionType, 40).toLowerCase() || COMMENT_CONDITION_ANSWER_IN;
  if (type !== COMMENT_CONDITION_ANSWER_IN) return false;
  const value = cleanText(answerValue, 80).toLowerCase();
  return (Array.isArray(rule.whenValues) ? rule.whenValues : []).includes(value);
}

function normalizeSubmittedAnswer(question, raw = {}) {
  if (!question) return null;
  const comment = cleanText(raw.comment, 4000);
  if (question.answerType === 'rating_10') {
    const markRaw = Number(raw.value);
    if (!Number.isFinite(markRaw) || markRaw < 1 || markRaw > 10) return null;
    const mark = Math.round(markRaw);
    const out = {
      questionId: question.id,
      answerType: question.answerType,
      value: String(mark),
      mark,
      comment: comment || undefined
    };
    if (commentRuleTriggered(question, mark) && question.commentRule?.mode === 'mandatory' && !comment) {
      return { error: `A comment is required for: ${question.prompt}` };
    }
    return out;
  }
  if (question.answerType === 'text') {
    const value = cleanText(raw.value, 4000);
    if (!value) return null;
    return {
      questionId: question.id,
      answerType: question.answerType,
      value,
      comment: comment || undefined
    };
  }
  const allowed = new Set(selectiveOptionValues(question.answerType, question.options));
  const value = cleanText(raw.value, 80).toLowerCase();
  if (!allowed.has(value)) return null;
  const out = {
    questionId: question.id,
    answerType: question.answerType,
    value,
    comment: comment || undefined
  };
  if (commentRuleTriggered(question, value) && question.commentRule?.mode === 'mandatory' && !comment) {
    return { error: `A comment is required for: ${question.prompt}` };
  }
  return out;
}

function validateSubmissionPayload(questionnaire, payload = {}) {
  const resolved = resolveQuestionnaire(questionnaire);
  const questions = resolved.questions;
  if (!questions.length) {
    const error = new Error('This survey is not ready yet. Please contact your training team.');
    error.statusCode = 422;
    throw error;
  }
  const versionRaw = Number(payload.questionnaireVersion);
  if (!Number.isFinite(versionRaw) || Math.floor(versionRaw) !== resolved.version) {
    const error = new Error('The survey questions were updated. Please reload the page and try again.');
    error.statusCode = 409;
    throw error;
  }
  const answersByQuestion = new Map();
  const incoming = Array.isArray(payload.answers) ? payload.answers : [];
  incoming.forEach((row) => {
    const qid = cleanText(row?.questionId, 80);
    if (qid) answersByQuestion.set(qid, row);
  });

  const answers = [];
  for (const question of questions) {
    const raw = answersByQuestion.get(question.id);
    if (!raw) {
      const error = new Error(`Please answer all questions. Missing: ${question.prompt}`);
      error.statusCode = 400;
      throw error;
    }
    const normalized = normalizeSubmittedAnswer(question, raw);
    if (normalized && normalized.error) {
      const error = new Error(normalized.error);
      error.statusCode = 400;
      throw error;
    }
    if (!normalized) {
      const error = new Error(`Invalid answer for: ${question.prompt}`);
      error.statusCode = 400;
      throw error;
    }
    answers.push(normalized);
  }

  const lowRatingFeedback = cleanText(payload.lowRatingFeedback, 4000);

  return {
    questionnaireVersion: resolved.version,
    submittedAt: new Date().toISOString(),
    answers,
    overallMark: computeOverallMark(answers),
    lowRatingFeedback: lowRatingFeedback || '',
    questionsSnapshot: buildQuestionsSnapshot(questions)
  };
}

module.exports = {
  ANSWER_TYPES,
  SELECTIVE_TYPES,
  COMMENT_MODES,
  RATING_CONDITION_TYPES,
  COMMENT_CONDITION_ANSWER_IN,
  YES_NO_OPTIONS,
  DEFAULT_QUESTIONNAIRE,
  normalizeQuestion,
  normalizeQuestionsFromForm,
  normalizeQuestionnaireFromStored,
  normalizeQuestionnaireFromForm,
  resolveQuestionnaire,
  buildPublicQuestionnairePayload,
  buildQuestionsSnapshot,
  computeOverallMark,
  ratingMatchesCondition,
  commentRuleTriggered,
  validateSubmissionPayload,
  newQuestionId
};