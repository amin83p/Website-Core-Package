'use strict';

const fs = require('fs');
const path = require('path');
const { loadEnvFileIntoProcessEnv } = require('../../../../MVC/utils/envFileUtils');

loadEnvFileIntoProcessEnv(path.resolve(__dirname, '../../../../.env'), { fsModule: fs });

const { requireCoreModule } = require('../../MVC/services/school/schoolCoreContracts');
const { connectMongo, disconnectMongo } = requireCoreModule('MVC/infrastructure/mongo/mongoConnection');
const uploadStorage = requireCoreModule('MVC/services/uploadStorageService');
const { provisionTemplate } = require('../../MVC/services/school/postTrainingSurveyEmailTemplateSeedService');

const TEMPLATE_FOLDER = 'school/settings/email_templates';

function parseArgs(argv = []) {
  const args = {};
  for (let index = 0; index < argv.length; index += 1) {
    const token = String(argv[index] || '').trim();
    if (token === '--apply') args.apply = true;
    else if (token === '--org') args.orgId = String(argv[index + 1] || '').trim(), index += 1;
    else if (token === '--hero') args.heroPath = String(argv[index + 1] || '').trim(), index += 1;
    else if (token === '--actor') args.actor = String(argv[index + 1] || '').trim(), index += 1;
  }
  return args;
}

function mimeTypeFor(filePath) {
  const extension = path.extname(filePath).toLowerCase();
  return ({
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
    '.gif': 'image/gif',
    '.webp': 'image/webp'
  })[extension] || '';
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.apply) throw new Error('Refusing to write without --apply.');
  if (!args.orgId) throw new Error('Pass --org <active organization id>.');
  if (!args.heroPath) throw new Error('Pass --hero <path to the attached hero image>.');

  const heroPath = path.resolve(args.heroPath);
  if (!fs.existsSync(heroPath)) throw new Error(`Hero image was not found: ${heroPath}`);
  const mimeType = mimeTypeFor(heroPath);
  if (!mimeType) throw new Error('Hero image must be JPG, JPEG, PNG, GIF, or WEBP.');

  const source = await fs.promises.readFile(heroPath);
  const extension = path.extname(heroPath).toLowerCase() || '.jpg';
  const saved = await uploadStorage.saveBuffer({
    scopeKey: args.orgId,
    relativeDir: TEMPLATE_FOLDER,
    fileName: `post-training-survey-hero${extension}`,
    originalName: path.basename(heroPath),
    mimeType,
    buffer: source,
    overwrite: true
  });
  const heroUrl = String(saved?.url || saved?.path || '').trim();
  if (!heroUrl) throw new Error('The hero image upload did not return a public URL.');

  const result = await provisionTemplate({
    orgId: args.orgId,
    heroUrl,
    reqUser: { id: args.actor || 'SYSTEM', activeOrgId: args.orgId }
  });
  console.log(JSON.stringify({
    action: result.action,
    orgId: args.orgId,
    heroUrl,
    template: result.template
  }, null, 2));
}

(async () => {
  await connectMongo();
  try {
    await main();
  } finally {
    await disconnectMongo();
  }
})().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
