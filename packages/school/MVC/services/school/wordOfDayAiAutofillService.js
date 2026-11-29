'use strict';

const schoolAiServiceExecutionService = require('./schoolAiServiceExecutionService');
const schoolAiServiceDefinitionDataService = require('./schoolAiServiceDefinitionDataService');
const schoolAiOutputBindingService = require('./schoolAiOutputBindingService');
const { getAiServiceByKey } = require('../../config/schoolAiServiceRegistry');

const SERVICE_KEY = 'school.word_of_day_autofill';
const USAGE_SOURCE = 'word_of_day_autofill';
const FORM_CONSUMER_KEY = 'word_of_day.form';

let dependencies = {
  schoolAiServiceExecutionService,
  schoolAiServiceDefinitionDataService,
  schoolAiOutputBindingService,
  getAiServiceByKey
};

function mapAutofillPayload(data, definition) {
  return dependencies.schoolAiOutputBindingService.mapAiResultToFormValues(data, {
    serviceKey: SERVICE_KEY,
    consumerKey: FORM_CONSUMER_KEY,
    definition
  });
}

function assignmentHintMessage(error) {
  const message = String(error?.message || '');
  if (/assignment|provider|model|resolve/i.test(message)) {
    return `${message} Assign a provider and model in AI Assist → Service assignments for Word of the Day Autofill.`;
  }
  return message;
}

async function autofill({ word, requestingUser, accessContext = {} } = {}) {
  const token = String(word || '').trim();
  if (!token) throw new Error('Word is required for AI autofill.');
  if (token.length > 200) throw new Error('Word must be 200 characters or fewer.');
  if (!dependencies.getAiServiceByKey(SERVICE_KEY)) {
    throw new Error('Word of the Day autofill service is not registered.');
  }

  let definition;
  try {
    definition = await dependencies.schoolAiServiceDefinitionDataService.getDefinitionForRun(
      SERVICE_KEY,
      requestingUser,
      accessContext
    );
  } catch (error) {
    const wrapped = new Error(assignmentHintMessage(error));
    wrapped.statusCode = error?.statusCode || 400;
    throw wrapped;
  }
  if (!definition) {
    const err = new Error('No active Word of the Day AI definition in MongoDB. Sync or configure it under School AI Assist → Service definitions.');
    err.statusCode = 400;
    throw err;
  }

  let result;
  try {
    result = await dependencies.schoolAiServiceExecutionService.run({
      serviceKey: SERVICE_KEY,
      inputs: { word: token },
      requestingUser,
      accessContext,
      usageMeta: { usageSource: USAGE_SOURCE }
    });
  } catch (error) {
    const wrapped = new Error(assignmentHintMessage(error));
    wrapped.statusCode = error?.statusCode || 400;
    throw wrapped;
  }

  if (!result?.ok) {
    const err = new Error(assignmentHintMessage(new Error(
      result?.error || 'AI autofill failed. Check the service definition and try again.'
    )));
    err.statusCode = 400;
    throw err;
  }

  const fields = mapAutofillPayload(result.data, definition);
  return {
    ok: true,
    fields,
    traceId: result.traceId || null,
    usageRecordId: result.usageRecordId || null,
    modelId: result.modelId || null
  };
}

function __setDependenciesForTest(next = {}) {
  dependencies = { ...dependencies, ...next };
}

function __resetDependenciesForTest() {
  dependencies = {
    schoolAiServiceExecutionService,
    schoolAiServiceDefinitionDataService,
    schoolAiOutputBindingService,
    getAiServiceByKey
  };
}

module.exports = {
  SERVICE_KEY,
  USAGE_SOURCE,
  FORM_CONSUMER_KEY,
  mapAutofillPayload,
  autofill,
  __setDependenciesForTest,
  __resetDependenciesForTest
};