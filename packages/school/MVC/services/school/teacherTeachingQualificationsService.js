'use strict';

const { requireCoreModule } = require('./schoolCoreContracts');
const { idsEqual } = requireCoreModule('MVC/utils/idAdapter');
const { sanitizeTeachingQualifications } = require('../../models/school/teacherModel');

function buildRangeStart(value) {
  return value || '0001-01-01';
}

function buildRangeEnd(value) {
  return value || '9999-12-31';
}

function rangesOverlap(aFrom, aTo, bFrom, bTo) {
  return buildRangeStart(aFrom) <= buildRangeEnd(bTo) && buildRangeStart(bFrom) <= buildRangeEnd(aTo);
}

function normalizeDateOnly(value) {
  const token = String(value || '').trim();
  if (!token) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(token)) return token;
  const parsed = new Date(token);
  if (Number.isNaN(parsed.getTime())) return '';
  return parsed.toISOString().slice(0, 10);
}

function programsForOrg(programs = [], orgId = '') {
  return (Array.isArray(programs) ? programs : []).filter((row) => {
    if (!orgId) return true;
    return idsEqual(row?.orgId, orgId);
  });
}

function departmentsForOrg(departments = [], orgId = '') {
  return (Array.isArray(departments) ? departments : []).filter((row) => {
    if (!orgId) return true;
    return idsEqual(row?.orgId, orgId);
  });
}

function validateTeachingQualificationsAgainstCatalog(qualifications, { orgId = '', programs = [], departments = [] } = {}) {
  const scopedPrograms = programsForOrg(programs, orgId);
  const scopedDepartments = departmentsForOrg(departments, orgId);
  const deptIds = new Set(scopedDepartments.map((row) => String(row?.id || '').trim()).filter(Boolean));
  const programById = new Map(
    scopedPrograms.map((row) => [String(row?.id || '').trim(), row]).filter(([id]) => id)
  );

  (Array.isArray(qualifications) ? qualifications : []).forEach((row, index) => {
    const label = `Teaching qualification #${index + 1}`;
    const departmentId = String(row?.departmentId || '').trim();
    const programId = String(row?.programId || '').trim();
    if (!deptIds.has(departmentId)) {
      const error = new Error(`${label}: department not found for this organization.`);
      error.statusCode = 400;
      throw error;
    }
    const program = programById.get(programId);
    if (!program) {
      const error = new Error(
        `${label}: program not found for this organization (programId: ${programId || '—'}).`
      );
      error.statusCode = 400;
      throw error;
    }
    const programDept = String(program?.departmentId || '').trim();
    if (programDept && !idsEqual(programDept, departmentId)) {
      const error = new Error(`${label}: program does not belong to the selected department.`);
      error.statusCode = 400;
      throw error;
    }
  });
}

function validateAndSanitize(rawQualifications, catalogContext = {}) {
  validateTeachingQualificationsAgainstCatalog(rawQualifications, catalogContext);
  return sanitizeTeachingQualifications(rawQualifications);
}

function qualificationActiveInRange(row, startDate = '', endDate = '') {
  const start = normalizeDateOnly(startDate);
  const end = normalizeDateOnly(endDate) || start;
  if (!start) return true;
  return rangesOverlap(row?.effectiveFrom, row?.effectiveTo, start, end);
}

function teacherMatchesQualificationFilter(teacher, { departmentId = '', programId = '', startDate = '', endDate = '' } = {}) {
  const deptFilter = String(departmentId || '').trim();
  const programFilter = String(programId || '').trim();
  if (!deptFilter && !programFilter) return true;
  const rows = Array.isArray(teacher?.teachingQualifications) ? teacher.teachingQualifications : [];
  return rows.some((row) => {
    if (deptFilter && !idsEqual(row?.departmentId, deptFilter)) return false;
    if (programFilter && !idsEqual(row?.programId, programFilter)) return false;
    return qualificationActiveInRange(row, startDate, endDate);
  });
}

function isActiveTeacherRecord(teacher) {
  const status = String(teacher?.status || 'Active').trim();
  return status === 'Active';
}

function scopedProgramQualificationSnapshots(rows, programId, departmentId) {
  const progId = String(programId || '').trim();
  const deptId = String(departmentId || '').trim();
  return (Array.isArray(rows) ? rows : [])
    .filter((row) => matchesProgramDepartmentScope(row, progId, deptId))
    .map((row) => ({
      id: String(row?.id || row?.qualificationId || '').trim(),
      effectiveFrom: normalizeDateOnly(row?.effectiveFrom),
      effectiveTo: normalizeDateOnly(row?.effectiveTo),
      notes: String(row?.notes || '').trim()
    }))
    .sort((a, b) => {
      const byId = a.id.localeCompare(b.id);
      if (byId !== 0) return byId;
      return a.effectiveFrom.localeCompare(b.effectiveFrom);
    });
}

function desiredProgramQualificationSnapshots(programDesired) {
  return (Array.isArray(programDesired) ? programDesired : [])
    .map((row) => ({
      id: String(row?.id || row?.qualificationId || '').trim(),
      effectiveFrom: normalizeDateOnly(row?.effectiveFrom),
      effectiveTo: normalizeDateOnly(row?.effectiveTo),
      notes: String(row?.notes || '').trim()
    }))
    .sort((a, b) => {
      const byId = a.id.localeCompare(b.id);
      if (byId !== 0) return byId;
      return a.effectiveFrom.localeCompare(b.effectiveFrom);
    });
}

function programQualificationsUnchangedForTeacher(existing, programDesired, programId, departmentId) {
  if (!Array.isArray(programDesired) || !programDesired.length) return false;
  const left = scopedProgramQualificationSnapshots(existing, programId, departmentId);
  const right = desiredProgramQualificationSnapshots(programDesired);
  return JSON.stringify(left) === JSON.stringify(right);
}

function matchesProgramDepartmentScope(row, programId, departmentId) {
  const progId = String(programId || '').trim();
  const deptId = String(departmentId || '').trim();
  if (!progId || !idsEqual(row?.programId, progId)) return false;
  if (deptId && !idsEqual(row?.departmentId, deptId)) return false;
  return true;
}

function listQualificationRowsForProgram(teachers, { programId = '', departmentId = '', teacherNameById = {} } = {}) {
  const nameMap = teacherNameById && typeof teacherNameById === 'object' ? teacherNameById : {};
  const rows = [];
  (Array.isArray(teachers) ? teachers : []).forEach((teacher) => {
    const teacherId = String(teacher?.id || '').trim();
    if (!teacherId) return;
    const qualifications = Array.isArray(teacher?.teachingQualifications) ? teacher.teachingQualifications : [];
    qualifications.forEach((qualification) => {
      if (!matchesProgramDepartmentScope(qualification, programId, departmentId)) return;
      rows.push({
        qualificationId: String(qualification?.id || '').trim(),
        teacherId,
        teacherName: String(nameMap[teacherId] || '').trim(),
        effectiveFrom: String(qualification?.effectiveFrom || '').trim(),
        effectiveTo: String(qualification?.effectiveTo || '').trim(),
        notes: String(qualification?.notes || '').trim()
      });
    });
  });
  return rows;
}

function migrateProgramQualificationDepartment(teachers, programId, newDepartmentId) {
  const progId = String(programId || '').trim();
  const deptId = String(newDepartmentId || '').trim();
  if (!progId || !deptId) return Array.isArray(teachers) ? teachers : [];
  return (Array.isArray(teachers) ? teachers : []).map((teacher) => {
    const qualifications = Array.isArray(teacher?.teachingQualifications) ? teacher.teachingQualifications : [];
    let changed = false;
    const nextQualifications = qualifications.map((row) => {
      if (!idsEqual(row?.programId, progId)) return row;
      if (idsEqual(row?.departmentId, deptId)) return row;
      changed = true;
      return { ...row, departmentId: deptId };
    });
    if (!changed) return teacher;
    return { ...teacher, teachingQualifications: nextQualifications };
  });
}

function teacherDisplayName(teacherId, teacherNameById = {}) {
  const map = teacherNameById && typeof teacherNameById === 'object' ? teacherNameById : {};
  const name = String(map[teacherId] || '').trim();
  return name || String(teacherId || '').trim() || 'Teacher';
}

function explainProgramQualificationValidationFailure({
  validationError,
  merged = [],
  teacherId = '',
  teacherNameById = {},
  savingProgramId = '',
  savingDepartmentId = ''
} = {}) {
  const displayName = teacherDisplayName(teacherId, teacherNameById);
  const base = String(validationError?.message || 'Validation failed.').trim();
  const indexMatch = base.match(/Teaching qualification #(\d+)/i);
  const qualNumber = indexMatch ? Number(indexMatch[1]) : 0;
  const qualIndex = qualNumber > 0 ? qualNumber - 1 : -1;
  const row = qualIndex >= 0 && merged[qualIndex] ? merged[qualIndex] : null;
  const rowProgramId = row ? String(row.programId || '').trim() : '';
  const rowDeptId = row ? String(row.departmentId || '').trim() : '';
  const touchesSavingProgram = rowProgramId && idsEqual(rowProgramId, savingProgramId);
  const touchesSavingDepartment = rowDeptId && idsEqual(rowDeptId, savingDepartmentId);

  if (/program not found/i.test(base) && row && !touchesSavingProgram) {
    return (
      `${displayName}: Adding or updating this program's qualification is blocked because qualification #${qualNumber} `
      + `on their teacher profile still references program "${rowProgramId}", which is not in this organization's program `
      + `catalog (removed program, wrong organization, or invalid ID). Edit the teacher profile and fix or remove that `
      + `older qualification, then save here again.`
    );
  }
  if (/department not found/i.test(base) && row && !touchesSavingDepartment) {
    return (
      `${displayName}: Saving is blocked because qualification #${qualNumber} on their profile references department `
      + `"${rowDeptId}", which is not valid for this organization. Fix it on the teacher profile first.`
    );
  }
  return `${displayName}: ${base}`;
}

function buildProgramQualificationTeacherUpdates({
  teachers = [],
  programId = '',
  departmentId = '',
  desiredRows = [],
  catalogContext = {},
  teacherNameById = {}
}) {
  const progId = String(programId || '').trim();
  const deptId = String(departmentId || '').trim();
  const orgId = String(catalogContext?.orgId || '').trim();
  const teacherList = Array.isArray(teachers) ? teachers : [];
  const teacherById = new Map(
    teacherList.map((teacher) => [String(teacher?.id || '').trim(), teacher]).filter(([id]) => id)
  );

  const desiredByTeacher = new Map();
  (Array.isArray(desiredRows) ? desiredRows : []).forEach((row) => {
    const teacherId = String(row?.teacherId || '').trim();
    if (!teacherId) return;
    if (!desiredByTeacher.has(teacherId)) desiredByTeacher.set(teacherId, []);
    desiredByTeacher.get(teacherId).push({
      id: String(row?.qualificationId || row?.id || '').trim(),
      departmentId: deptId,
      programId: progId,
      effectiveFrom: String(row?.effectiveFrom || '').trim(),
      effectiveTo: String(row?.effectiveTo || '').trim(),
      notes: String(row?.notes || '').trim()
    });
  });

  const affectedTeacherIds = new Set();
  desiredByTeacher.forEach((_rows, teacherId) => affectedTeacherIds.add(teacherId));
  teacherList.forEach((teacher) => {
    const teacherId = String(teacher?.id || '').trim();
    if (!teacherId) return;
    if (orgId && !idsEqual(teacher?.orgId, orgId)) return;
    const qualifications = Array.isArray(teacher?.teachingQualifications) ? teacher.teachingQualifications : [];
    if (qualifications.some((row) => matchesProgramDepartmentScope(row, progId, deptId))) {
      affectedTeacherIds.add(teacherId);
    }
  });

  const updates = [];
  const validationErrors = [];
  affectedTeacherIds.forEach((teacherId) => {
    const teacher = teacherById.get(teacherId);
    if (!teacher) {
      validationErrors.push(`${teacherDisplayName(teacherId, teacherNameById)}: qualified teacher record not found (${teacherId}).`);
      return;
    }
    if (orgId && !idsEqual(teacher?.orgId, orgId)) return;

    const programDesired = desiredByTeacher.get(teacherId) || [];
    if (programDesired.length && !isActiveTeacherRecord(teacher)) {
      validationErrors.push(
        `${teacherDisplayName(teacherId, teacherNameById)}: only active teachers can be qualified for a program.`
      );
      return;
    }

    const existing = Array.isArray(teacher?.teachingQualifications) ? teacher.teachingQualifications : [];
    if (programQualificationsUnchangedForTeacher(existing, programDesired, progId, deptId)) {
      return;
    }
    const retained = existing.filter((row) => !matchesProgramDepartmentScope(row, progId, deptId));
    const merged = [...retained, ...programDesired];
    let teachingQualifications;
    try {
      teachingQualifications = validateAndSanitize(merged, catalogContext);
    } catch (validationError) {
      validationErrors.push(explainProgramQualificationValidationFailure({
        validationError,
        merged,
        teacherId,
        teacherNameById,
        savingProgramId: progId,
        savingDepartmentId: deptId
      }));
      return;
    }
    const unchanged = existing.length === teachingQualifications.length
      && existing.every((row, index) => JSON.stringify(row) === JSON.stringify(teachingQualifications[index]));
    if (!unchanged) {
      updates.push({ teacherId, teachingQualifications });
    }
  });

  if (validationErrors.length) {
    const error = new Error(validationErrors[0]);
    error.statusCode = 400;
    error.details = validationErrors;
    throw error;
  }

  return updates;
}

function reconcileProgramQualifications(options = {}) {
  return buildProgramQualificationTeacherUpdates(options);
}

module.exports = {
  validateAndSanitize,
  validateTeachingQualificationsAgainstCatalog,
  qualificationActiveInRange,
  teacherMatchesQualificationFilter,
  isActiveTeacherRecord,
  rangesOverlap,
  listQualificationRowsForProgram,
  scopedProgramQualificationSnapshots,
  desiredProgramQualificationSnapshots,
  programQualificationsUnchangedForTeacher,
  migrateProgramQualificationDepartment,
  teacherDisplayName,
  explainProgramQualificationValidationFailure,
  buildProgramQualificationTeacherUpdates,
  reconcileProgramQualifications
};
