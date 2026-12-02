'use strict';

const schoolAiServiceExecutionService = require('./schoolAiServiceExecutionService');
const schoolAiServiceDefinitionDataService = require('./schoolAiServiceDefinitionDataService');
const schoolAiOutputBindingService = require('./schoolAiOutputBindingService');
const { getAiServiceByKey } = require('../../config/schoolAiServiceRegistry');

const SERVICE_KEY = 'school.wisdom_of_day_autofill';
const USAGE_SOURCE = 'wisdom_of_day_autofill';
const FORM_CONSUMER_KEY = 'wisdom_of_day.form';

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
    return `${message} Assign a provider and model in AI Assist → Service assignments for Wisdom of the Day Autofill.`;
  }
  return message;
}

async function autofill({ idea, word, requestingUser, accessContext = {} } = {}) {
  const token = String(idea ?? word ?? '').trim();
  if (!token) throw new Error('An idea or theme is required for AI autofill.');
  if (token.length > 500) throw new Error('Idea must be 500 characters or fewer.');
  if (!dependencies.getAiServiceByKey(SERVICE_KEY)) {
    throw new Error('Wisdom of the Day autofill service is not registered.');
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
    const err = new Error('No active Wisdom of the Day AI definition in MongoDB. Sync or configure it under School AI Assist → Service definitions.');
    err.statusCode = 400;
    throw err;
  }

  let result;
  try {
    result = await dependencies.schoolAiServiceExecutionService.run({
      serviceKey: SERVICE_KEY,
      inputs: { idea: token },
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
    modelId: result.modelId || null,
    groundingCitations: Array.isArray(result.groundingCitations) ? result.groundingCitations : []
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