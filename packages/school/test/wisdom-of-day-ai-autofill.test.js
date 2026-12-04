'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '../../..');

const { getAiServiceByKey } = require(path.join(ROOT, 'packages/school/MVC/config/schoolAiServiceRegistry'));
const { getDefinitionSeed, SEED_DIR } = require(path.join(ROOT, 'packages/school/MVC/config/schoolAiServiceDefinitionSeeds'));
const wisdomOfDayAiAutofillService = require(path.join(ROOT, 'packages/school/MVC/services/school/wisdomOfDayAiAutofillService'));

const SERVICE_KEY = 'school.wisdom_of_day_autofill';

function testRegistryEntry() {
  const row = getAiServiceByKey(SERVICE_KEY);
  assert.ok(row, 'registry row');
  assert.strictEqual(row.status, 'implemented');
  assert.strictEqual(row.category, 'wisdom_of_day');
}

function wotdMongoDefinition() {
  const seed = getDefinitionSeed(SERVICE_KEY);
  assert.ok(seed, 'maintenance seed definition');
  return seed;
}

function testSeedContract() {
  const seedPath = path.join(SEED_DIR, `${SERVICE_KEY}.json`);
  assert.ok(fs.existsSync(seedPath));
  const preset = wotdMongoDefinition();
  assert.strictEqual(preset.output.mode, 'json');
  assert.strictEqual(preset.invokeOptions?.useGeminiGrounding, true);
  assert.ok(preset.inputs.some((row) => row.id === 'idea'));
  assert.ok(preset.output.jsonSchema.properties.quoteText);
  assert.match(preset.prompt.userPromptTemplate, /\{\{idea\}\}/);
}

function testMapAutofillPayload() {
  const fields = wisdomOfDayAiAutofillService.mapAutofillPayload({
    quoteText: 'Education is the passport to the future.',
    attributionName: 'Malcolm X',
    contextNote: 'This quote encourages lifelong learning.'
  }, wotdMongoDefinition());
  assert.strictEqual(fields.quoteText, 'Education is the passport to the future.');
  assert.strictEqual(fields.attributionName, 'Malcolm X');
}

async function testAutofillUsesIdeaInput() {
  const run = async ({ serviceKey, inputs, usageMeta }) => {
    assert.strictEqual(serviceKey, SERVICE_KEY);
    assert.strictEqual(inputs.idea, 'kindness');
    assert.strictEqual(usageMeta.usageSource, 'wisdom_of_day_autofill');
    return {
      ok: true,
      data: {
        quoteText: 'No act of kindness, no matter how small, is ever wasted.',
        attributionName: 'Aesop',
        contextNote: 'Use this when talking about helping others.'
      },
      traceId: 'trace-wotd',
      groundingCitations: [{ title: 'Example', uri: 'https://example.com', source: 'google_search' }]
    };
  };
  const getDefinitionForRun = async () => wotdMongoDefinition();
  wisdomOfDayAiAutofillService.__setDependenciesForTest({
    schoolAiServiceExecutionService: { run },
    schoolAiServiceDefinitionDataService: { getDefinitionForRun },
    getAiServiceByKey
  });
  const result = await wisdomOfDayAiAutofillService.autofill({
    idea: 'kindness',
    requestingUser: { id: 'U1', activeOrgId: '900000' }
  });
  assert.ok(result.fields.quoteText.length > 0);
  wisdomOfDayAiAutofillService.__resetDependenciesForTest();
}

function testAiDefinitionSeederWiring() {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'packages/school/package.manifest.json'), 'utf8'));
  const seeder = (manifest.seeders || []).find((row) => row.id === 'school-wisdom-of-day-ai-autofill');
  assert.ok(seeder, 'package seeder school-wisdom-of-day-ai-autofill');
  assert.ok(fs.existsSync(path.join(ROOT, 'packages/school', seeder.run)));
  assert.doesNotMatch(
    fs.readFileSync(path.join(ROOT, 'packages/school', seeder.run), 'utf8'),
    /disconnectMongo\s*\(/
  );
  assert.match(
    fs.readFileSync(path.join(ROOT, 'packages/school/scripts/maintenance/sync-wisdom-of-day-ai-service-definition.js'), 'utf8'),
    /school\.wisdom_of_day_autofill/
  );
}

function run() {
  testRegistryEntry();
  testSeedContract();
  testMapAutofillPayload();
  testAiDefinitionSeederWiring();
  return testAutofillUsesIdeaInput();
}

run()
  .then(() => {
    console.log('wisdom-of-day-ai-autofill.test.js: ok');
  })
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });