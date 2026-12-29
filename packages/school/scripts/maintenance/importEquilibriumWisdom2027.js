'use strict';

/**
 * Import Equilibrium 2027 Wisdom of the Day from DOCX into MongoDB (via school repositories).
 * Requires DATA_BACKEND=mongo (loaded from repo-root .env when present).
 * Run from repository root:
 *   node packages/school/scripts/maintenance/importEquilibriumWisdom2027.js --dry-run
 *   node packages/school/scripts/maintenance/importEquilibriumWisdom2027.js --apply
 *
 * Each DOCX row is written to the display schedule for that date (use --no-force-date to skip overwriting).
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '../../../..');

const {
  parseEquilibriumWisdomDocx,
  validateParsedRows
} = require('./parseEquilibriumWisdomDocx');

const IMPORT_ACTOR = 'WISDOM_2027_IMPORT';
const DEFAULT_DOCX = path.join(
  process.env.USERPROFILE || process.env.HOME || '',
  'Downloads',
  'Equilibrium_School_2027_Wisdom_and_Facts.docx'
);

function loadLocalEnvFile() {
  const envPath = path.join(ROOT, '.env');
  if (!fs.existsSync(envPath)) return;
  fs.readFileSync(envPath, 'utf8').split(/\r?\n/).forEach((line) => {
    const trimmed = String(line || '').trim();
    if (!trimmed || trimmed.startsWith('#')) return;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx <= 0) return;
    const key = trimmed.slice(0, eqIdx).trim();
    if (!key || Object.prototype.hasOwnProperty.call(process.env, key)) return;
    let value = trimmed.slice(eqIdx + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"'))
      || (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    process.env[key] = value;
  });
}

function parseArgs(argv) {
  const args = {
    docx: process.env.EQUILIBRIUM_WISDOM_DOCX_PATH || DEFAULT_DOCX,
    orgId: '900000',
    dryRun: true,
    // DOCX is the source of truth for which quote belongs on which calendar day.
    forceDate: true
  };

  const tokens = Array.isArray(argv) ? argv.slice(2) : [];
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (token === '--apply') {
      args.dryRun = false;
    } else if (token === '--dry-run') {
      args.dryRun = true;
    } else if (token === '--force-date') {
      args.forceDate = true;
    } else if (token === '--no-force-date') {
      args.forceDate = false;
    } else if (token === '--org' && tokens[i + 1]) {
      args.orgId = String(tokens[++i]).trim();
    } else if (token === '--docx' && tokens[i + 1]) {
      args.docx = String(tokens[++i]).trim();
    }
  }
  return args;
}

function idsEqual(left, right) {
  return String(left || '').trim().toLowerCase() === String(right || '').trim().toLowerCase();
}

function buildWisdomListScope(orgId) {
  const activeOrgId = String(orgId || '').trim();
  if (!activeOrgId) {
    return { denyAll: true, canViewAll: false, activeOrgId: null, scopeMode: 'user' };
  }
  return {
    denyAll: false,
    canViewAll: false,
    activeOrgId,
    scopeMode: 'orgWide'
  };
}

async function initializeMongoImportRuntime() {
  loadLocalEnvFile();
  const dataBackendRuntimeService = require(path.join(ROOT, 'MVC/services/dataBackendRuntimeService'));
  const { registerCoreEntityQueryExecutors } = require(path.join(ROOT, 'MVC/models/queryExecutorBootstrap'));
  const { disconnectMongo } = require(path.join(ROOT, 'MVC/infrastructure/mongo/mongoConnection'));

  const backend = await dataBackendRuntimeService.initializeDataBackend(process.env);
  registerCoreEntityQueryExecutors({ backendMode: backend.mode });
  console.log(`Data backend: ${backend.mode}`);

  if (backend.mode !== 'mongo') {
    throw new Error(
      'This import writes to MongoDB only. Set DATA_BACKEND=mongo in .env and ensure MongoDB is reachable.'
    );
  }

  const wisdomOfDayModel = require('../../MVC/models/school/wisdomOfDayModel');
  const wisdomOfDayDisplayScheduleModel = require('../../MVC/models/school/wisdomOfDayDisplayScheduleModel');
  const schoolRepositories = require('../../MVC/repositories/school');

  return {
    wisdomOfDayModel,
    wisdomOfDayDisplayScheduleModel,
    schoolRepositories,
    async shutdown() {
      await disconnectMongo().catch(() => {});
    }
  };
}

async function loadExistingApprovedByQuoteKey(orgId, { wisdomOfDayModel, schoolRepositories }) {
  const rows = await schoolRepositories.wisdomOfDay.list({
    query: { status: 'approved' },
    scope: buildWisdomListScope(orgId)
  });
  const map = new Map();
  (Array.isArray(rows) ? rows : []).forEach((row) => {
    if (!idsEqual(row?.orgId, orgId)) return;
    if (String(row?.status || '').toLowerCase() !== 'approved') return;
    const key = wisdomOfDayModel.normalizeQuoteKey(row.quoteText);
    if (key && !map.has(key)) map.set(key, row);
  });
  return map;
}

async function findEntryIdOnDate(orgId, dateKey, { wisdomOfDayDisplayScheduleModel }) {
  return wisdomOfDayDisplayScheduleModel.getScheduledEntryId(orgId, dateKey);
}

async function runImport(options) {
  const orgId = String(options.orgId || '').trim();
  if (!orgId) throw new Error('Organization id is required.');

  const rows = parseEquilibriumWisdomDocx(options.docx, { year: 2027 });
  const validation = validateParsedRows(rows);
  if (!validation.valid) {
    console.error('Parse validation failed:');
    validation.issues.forEach((issue) => console.error(`  - ${issue}`));
    process.exitCode = 1;
    return null;
  }

  console.log(`Parsed ${rows.length} wisdom rows from:\n  ${path.resolve(options.docx)}`);
  console.log(`Organization: ${orgId}`);
  console.log(`Mode: ${options.dryRun ? 'DRY RUN' : 'APPLY'}`);
  if (options.forceDate) console.log('Force date: will overwrite existing schedule slots.');

  const samples = rows.slice(0, 4).map((row) => (
    `${row.dateKey} | ${row.quoteText.slice(0, 50)}… | ${row.attributionName || '(no attribution)'}`
  ));
  console.log('Sample rows:');
  samples.forEach((line) => console.log(`  ${line}`));

  if (options.dryRun) {
    console.log('\nDry run complete. Re-run with --apply to write entries and schedule (MongoDB).');
    return { dryRun: true, rows: rows.length };
  }

  const runtime = await initializeMongoImportRuntime();
  try {
    const { wisdomOfDayModel, wisdomOfDayDisplayScheduleModel, schoolRepositories } = runtime;

    const existingByQuote = await loadExistingApprovedByQuoteKey(orgId, runtime);
    const now = new Date().toISOString();
    const summary = {
      created: 0,
      reused: 0,
      scheduled: 0,
      skippedDate: 0,
      errors: 0
    };

    for (const row of rows) {
      try {
        const quoteKey = wisdomOfDayModel.normalizeQuoteKey(row.quoteText);
        let entry = quoteKey ? existingByQuote.get(quoteKey) : null;

        const displaySuggestion = {
          startDate: row.dateKey,
          endDate: row.dateKey,
          source: 'manual_calendar',
          matchedTitle: row.weekday ? `${row.weekday} ${row.dateKey}` : row.dateKey
        };

        if (!entry) {
          const payload = wisdomOfDayModel.sanitizeWisdomOfDayInput({
            orgId,
            quoteText: row.quoteText,
            attributionName: row.attributionName || '',
            status: 'approved',
            authorName: 'Equilibrium School',
            authorUserId: IMPORT_ACTOR,
            displaySuggestion,
            workflow: {
              approvedAt: now,
              approvedBy: IMPORT_ACTOR,
              approvedByName: 'Equilibrium 2027 import'
            },
            audit: {
              createdBy: IMPORT_ACTOR,
              updatedBy: IMPORT_ACTOR
            }
          }, { isUpdate: false });
          entry = await schoolRepositories.wisdomOfDay.create(payload, { orgId });
          summary.created += 1;
          if (quoteKey) existingByQuote.set(quoteKey, entry);
          console.log(`Created ${entry.id} for ${row.dateKey}`);
        } else {
          summary.reused += 1;
          const currentStart = String(entry?.displaySuggestion?.startDate || '').trim();
          const currentEnd = String(entry?.displaySuggestion?.endDate || '').trim();
          if (currentStart !== row.dateKey || currentEnd !== row.dateKey) {
            entry = await schoolRepositories.wisdomOfDay.update(entry.id, {
              displaySuggestion
            }, { orgId });
            if (quoteKey) existingByQuote.set(quoteKey, entry);
          }
          console.log(`Reused ${entry.id} for ${row.dateKey}`);
        }

        const existingOnDate = await findEntryIdOnDate(orgId, row.dateKey, runtime);
        if (
          existingOnDate
          && !options.forceDate
          && !idsEqual(existingOnDate, entry.id)
        ) {
          summary.skippedDate += 1;
          console.warn(`Skip schedule ${row.dateKey}: already assigned to ${existingOnDate} (use --force-date to overwrite)`);
          continue;
        }

        await wisdomOfDayDisplayScheduleModel.assignDate(orgId, row.dateKey, entry.id, IMPORT_ACTOR);
        summary.scheduled += 1;
        console.log(`Scheduled ${entry.id} on ${row.dateKey}`);
      } catch (error) {
        summary.errors += 1;
        console.error(`Error on ${row.dateKey}: ${error.message || error}`);
      }
    }

    console.log('\nImport summary:');
    console.log(JSON.stringify(summary, null, 2));
    return summary;
  } finally {
    await runtime.shutdown();
  }
}

if (require.main === module) {
  const options = parseArgs(process.argv);
  runImport(options).catch((error) => {
    console.error(error.stack || error.message || error);
    process.exitCode = 1;
  });
}

module.exports = {
  parseArgs,
  runImport,
  IMPORT_ACTOR,
  initializeMongoImportRuntime,
  buildWisdomListScope
};