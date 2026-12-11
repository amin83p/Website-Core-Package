'use strict';

const { requireCoreModule } = require('./schoolCoreContracts');
const { idsEqual, toPublicId } = requireCoreModule('MVC/utils/idAdapter');

const UNASSIGNED_DEPARTMENT_ID = '__unassigned__';
const UNASSIGNED_DEPARTMENT_NAME = 'Unassigned';

function normalizePublicId(value) {
  return String(toPublicId(value) || value || '').trim();
}

function compareAlpha(a, b) {
  return String(a || '').localeCompare(String(b || ''), undefined, { sensitivity: 'base' });
}

function buildProgramLookup(programs) {
  const map = new Map();
  (Array.isArray(programs) ? programs : []).forEach((program) => {
    const programId = normalizePublicId(program?.id);
    if (!programId) return;
    map.set(programId, program);
    const rawId = String(program?.id || '').trim();
    if (rawId && rawId !== programId) map.set(rawId, program);
  });
  return map;
}

function resolveDepartmentMeta(program) {
  const departmentId = String(program?.departmentId || '').trim();
  const departmentName = String(program?.departmentName || '').trim();
  const departmentCode = String(program?.departmentCode || '').trim();
  if (departmentId) {
    return {
      departmentId,
      departmentName: departmentName || departmentCode || departmentId,
      departmentCode
    };
  }
  return {
    departmentId: UNASSIGNED_DEPARTMENT_ID,
    departmentName: UNASSIGNED_DEPARTMENT_NAME,
    departmentCode: ''
  };
}

function enrichProgramChoices(choices, programLookup) {
  const lookup = programLookup instanceof Map ? programLookup : buildProgramLookup(programLookup);
  return (Array.isArray(choices) ? choices : []).map((row) => {
    const programId = normalizePublicId(row?.programId || row?.id);
    if (!programId) return null;
    const label = String(row?.label || row?.name || programId).trim();
    const program = lookup.get(programId) || lookup.get(String(row?.programId || '').trim());
    const dept = resolveDepartmentMeta(program || row);
    const sortLabel = label || programId;
    return {
      programId,
      label: label || sortLabel,
      termId: String(row?.termId || '').trim(),
      order: Number(row?.order) || 0,
      departmentId: dept.departmentId,
      departmentName: dept.departmentName,
      departmentCode: dept.departmentCode,
      sortLabel
    };
  }).filter(Boolean);
}

function groupChoicesByDepartment(enrichedChoices) {
  const groups = new Map();
  (Array.isArray(enrichedChoices) ? enrichedChoices : []).forEach((row) => {
    if (!row || !row.programId) return;
    const key = String(row.departmentId || UNASSIGNED_DEPARTMENT_ID);
    if (!groups.has(key)) {
      groups.set(key, {
        departmentId: key,
        departmentName: row.departmentName || UNASSIGNED_DEPARTMENT_NAME,
        departmentCode: row.departmentCode || '',
        programs: []
      });
    }
    groups.get(key).programs.push(row);
  });
  const list = Array.from(groups.values());
  list.forEach((group) => {
    group.programs.sort((a, b) => compareAlpha(a.sortLabel || a.label, b.sortLabel || b.label));
  });
  list.sort((a, b) => compareAlpha(a.departmentName, b.departmentName));
  return list;
}

function buildHubProgramChoicesFromPrograms(programs, activeOrgId) {
  const rows = (Array.isArray(programs) ? programs : [])
    .filter((program) => idsEqual(program.orgId || '', activeOrgId))
    .map((program) => {
      const programId = normalizePublicId(program.id);
      const code = String(program.code || '').trim();
      const name = String(program.name || '').trim();
      const label = [code, name].filter(Boolean).join(' — ') || programId || 'Program';
      return { programId, label };
    })
    .filter((row) => row.programId);
  return enrichProgramChoices(rows, buildProgramLookup(programs));
}

module.exports = {
  UNASSIGNED_DEPARTMENT_ID,
  UNASSIGNED_DEPARTMENT_NAME,
  compareAlpha,
  buildProgramLookup,
  enrichProgramChoices,
  groupChoicesByDepartment,
  buildHubProgramChoicesFromPrograms
};