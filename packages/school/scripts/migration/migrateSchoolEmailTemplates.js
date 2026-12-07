'use strict';

const { requireCoreModule } = require('../../MVC/services/school/schoolCoreContracts');
const { connectMongo, disconnectMongo } = requireCoreModule('MVC/infrastructure/mongo/mongoConnection');
const { migratePostTrainingSurveyTemplates } = require('../../MVC/services/school/schoolEmailTemplateMigrationService');

(async () => {
  const apply = process.argv.includes('--apply');
  await connectMongo();
  try {
    const result = await migratePostTrainingSurveyTemplates({ apply, logger: (message) => console.log(message) });
    console.log(JSON.stringify({ mode: apply ? 'apply' : 'dry-run', ...result }, null, 2));
    if (result.errors.length) process.exitCode = 1;
  } finally {
    await disconnectMongo();
  }
})().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
