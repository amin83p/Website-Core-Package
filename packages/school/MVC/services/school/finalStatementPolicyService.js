'use strict';

const schoolDataService = require('./schoolDataService');
const semiMonthlyReportPolicyModel = require('../../models/school/semiMonthlyReportPolicyModel');
const semiMonthlyReportPolicyService = require('./semiMonthlyReportPolicyService');
const studentAttendanceReportPolicyService = require('./studentAttendanceReportPolicyService');
const { requireCoreModule } = require('./schoolCoreContracts');
const { idsEqual, toPublicId } = requireCoreModule('MVC/utils/idAdapter');

const {
  normalizeIdList,
  assertReportTemplateAccessible,
  formatTemplateLabel
} = studentAttendanceReportPolicyService;

const DEFAULT_POLICY = Object.freeze({
  approvedPrograms: Object.freeze([]),
  docxTemplateId: '',
  semiMonthlyTemplateIds: Object.freeze([])
});

function cleanId(value = '') {
  return String(value ?? '').trim();
}

function normalizeApprovedPrograms(input = []) {
  let source = input;
  if (typeof source === 'string') {
    const text = source.trim();
    if (!text) {
      source = [];
    } else {
      try {
        const parsed = JSON.parse(text);
        source = Array.isArray(parsed) ? parsed : [];
      } catch {
        source = [];
      }
    }
  }
  const seen = new Set();
  const rows = [];
  (Array.isArray(source) ? source : []).forEach((row, index) => {
    const programId = toPublicId(row?.programId || row?.id || row);
    if (!programId) return;
    const key = programId.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    rows.push({
      programId,
      labelSnapshot: String(row?.labelSnapshot || row?.label || '').trim(),
      sortOrder: Number.isFinite(Number(row?.sortOrder)) ? Number(row.sortOrder) : index
    });
  });
  rows.sort((left, right) => left.sortOrder - right.sortOrder || left.labelSnapshot.localeCompare(right.labelSnapshot));
  return rows.map((row, index) => ({ ...row, sortOrder: index }));
}

function normalizePolicyFromStored(input = {}) {
  return {
    approvedPrograms: normalizeApprovedPrograms(input.approvedPrograms),
    docxTemplateId: cleanId(input.docxTemplateId),
    semiMonthlyTemplateIds: normalizeIdList(input.semiMonthlyTemplateIds)
  };
}

function normalizePolicyFromForm(input = {}) {
  return normalizePolicyFromStored({
    approvedPrograms: input.approvedPrograms ?? input.approvedProgramsJson,
    docxTemplateId: input.docxTemplateId,
    semiMonthlyTemplateIds: input.semiMonthlyTemplateIds ?? input.semiMonthlyTemplateIdsJson
  });
}

function resolvePolicy(input = {}) {
  return normalizePolicyFromStored(input);
}

function approvedProgramIdSet(policy = {}) {
  return new Set(
    (Array.isArray(policy?.approvedPrograms) ? policy.approvedPrograms : [])
      .map((row) => toPublicId(row?.programId))
      .filter(Boolean)
  );
}

async function resolveSemiMonthlyTemplateIds(policy = {}, activeOrgId = '', reqUser = null) {
  const configured = normalizeIdList(policy?.semiMonthlyTemplateIds);
  if (configured.length) return configured;
  if (!activeOrgId || !reqUser) return [];
  const semiPolicy = semiMonthlyReportPolicyService.resolvePolicy(
    await semiMonthlyReportPolicyModel.getPolicyForOrg(activeOrgId)
  );
  return normalizeIdList(semiPolicy.reportTemplateIds);
}

async function validatePolicyInput(input = {}, reqUser) {
  const normalized = normalizePolicyFromForm(input);
  const activeOrgId = cleanId(reqUser?.activeOrgId);
  const programs = await schoolDataService.fetchAllData('programs', {}, reqUser);
  const programMap = new Map((Array.isArray(programs) ? programs : []).map((row) => [toPublicId(row.id), row]));
  const approvedPrograms = [];
  for (const row of normalized.approvedPrograms) {
    const program = programMap.get(row.programId);
    if (!program) {
      const error = new Error(`Program ${row.programId} was not found.`);
      error.statusCode = 400;
      throw error;
    }
    if (activeOrgId && !idsEqual(program.orgId, activeOrgId)) {
      const error = new Error(`Program ${row.programId} is not available for the active organization.`);
      error.statusCode = 400;
      throw error;
    }
    approvedPrograms.push({
      programId: row.programId,
      labelSnapshot: row.labelSnapshot || String(program.title || program.name || row.programId).trim(),
      sortOrder: row.sortOrder
    });
  }
  await assertReportTemplateAccessible(normalized.docxTemplateId, reqUser, { required: false });
  const semiMonthlyTemplateIds = normalizeIdList(normalized.semiMonthlyTemplateIds);
  for (const templateId of semiMonthlyTemplateIds) {
    // eslint-disable-next-line no-await-in-loop
    await assertReportTemplateAccessible(templateId, reqUser, { required: true });
  }
  return {
    approvedPrograms: approvedPrograms.map((row, index) => ({ ...row, sortOrder: index })),
    docxTemplateId: normalized.docxTemplateId,
    semiMonthlyTemplateIds
  };
}

async function assertPolicyConfiguredForStudentHub(policy = {}) {
  const ids = approvedProgramIdSet(policy);
  if (ids.size) return policy;
  const error = new Error(
    'Final Statement approved programs are not configured. Open <a href="/school/settings#final-statement">School Settings → Final Statement</a> to add programs.'
  );
  error.statusCode = 403;
  throw error;
}

function formatProgramLabel(program = {}, fallbackId = '') {
  return String(program?.title || program?.name || program?.labelSnapshot || fallbackId || '').trim();
}

module.exports = {
  DEFAULT_POLICY,
  normalizePolicyFromStored,
  normalizePolicyFromForm,
  resolvePolicy,
  normalizeApprovedPrograms,
  approvedProgramIdSet,
  resolveSemiMonthlyTemplateIds,
  validatePolicyInput,
  assertPolicyConfiguredForStudentHub,
  formatProgramLabel,
  formatTemplateLabel
};