'use strict';

const assert = require('assert');
const { formatProviderErrorForUser, isTemporaryCapacityIssue } = require('../MVC/services/school/schoolAiProviderErrorService');

const rawJson = '{"error":{"code":503,"message":"This model is currently experiencing high demand. Spikes in demand are usually temporary. Please try again later.","status":"UNAVAILABLE"}}';

assert.ok(isTemporaryCapacityIssue({ code: 503, status: 'UNAVAILABLE' }, rawJson));

const formatted = formatProviderErrorForUser(rawJson);
assert.ok(!formatted.trim().startsWith('{'), 'should not show raw JSON');
assert.match(formatted, /high demand/i);
assert.match(formatted, /Gemini 2\.5 Flash/i);

const fromError = formatProviderErrorForUser(new Error(rawJson));
assert.match(fromError, /try again/i);

console.log('school-ai-provider-error.test.js: ok');