'use strict';

const schoolDataService = require('./schoolDataService');
const schoolPersonAccessService = require('./schoolPersonAccessService');
const termRegistrationViewService = require('./termRegistrationViewService');
const { buildClassEnrollmentRows } = require('./studentAcademicOverviewService');
const { defaultDeliveryMethods, normalizeEnrollmentRow } = require('../../models/school/schoolPostTrainingSurveyModel');
const { requireCoreModule } = require('./schoolCoreContracts');
const { idsEqual, toPublicId } = requireCoreModule('MVC/utils/idAdapter');
const { getActiveOrgIdOrThrow } = requireCoreModule('MVC/utils/orgContextUtils');

function normalizeText(value) {
  return String(value || '').trim();
}

function enrollmentRowsFromClassEnrollments(enrollmentRows) {
  return (Array.isArray(enrollmentRows) ? enrollmentRows : []).map((row) => normalizeEnrollmentRow({
    enrollmentPeriodId: toPublicId(row?.enrollmentPeriodId || row?.id),
    classId: toPublicId(row?.classId),
    classTitle: normalizeText(row?.classTitle),
    programId: toPublicId(row?.programId),
    programLabel: normalizeText(row?.programLabel),
    teacherName: normalizeText(row?.teacherName),
    termLabel: normalizeText(row?.termLabel),
    included: true
  }));
}

function mergeEnrollmentsForEdit(plannerEnrollments, savedEnrollments) {
  const savedMap = new Map();
  (Array.isArray(savedEnrollments) ? savedEnrollments : []).forEach((row) => {
    const id = normalizeText(row?.enrollmentPeriodId);
    if (id) savedMap.set(id, row);
  });
  const merged = [];
  const seen = new Set();
  (Array.isArray(plannerEnrollments) ? plannerEnrollments : []).forEach((row) => {
    const id = normalizeText(row?.enrollmentPeriodId);
    if (!id) return;
    seen.add(id);
    const saved = savedMap.get(id);
    merged.push(normalizeEnrollmentRow(saved ? {
      ...row,
      enrollmentPeriodId: saved.enrollmentPeriodId || row.enrollmentPeriodId,
      classId: saved.classId || row.classId,
      classTitle: saved.classTitle || row.classTitle,
      programId: saved.programId || row.programId,
      programLabel: saved.programLabel || row.programLabel,
      teacherName: saved.teacherName || row.teacherName,
      termLabel: saved.termLabel || row.termLabel,
      included: saved.included
    } : row));
  });
  (Array.isArray(savedEnrollments) ? savedEnrollments : []).forEach((row) => {
    const id = normalizeText(row?.enrollmentPeriodId);
    if (!id || seen.has(id)) return;
    merged.push(normalizeEnrollmentRow(row));
  });
  return merged;
}

async function buildComposerPayload(studentId, reqUser) {
  const activeOrgId = getActiveOrgIdOrThrow(reqUser);
  const normalizedStudentId = toPublicId(studentId);
  if (!normalizedStudentId) throw new Error('Student is required.');

  const student = await schoolDataService.getDataById('students', normalizedStudentId, reqUser);
  if (!student) throw new Error('Student not found or inaccessible.');

  const person = student.personId
    ? await schoolPersonAccessService.getPersonById({ reqUser, personId: student.personId })
    : null;
  const studentName = schoolPersonAccessService.formatPersonName(person, String(student.id || ''));

  const [programs, terms, classes, subjects, termRows] = await Promise.all([
    schoolDataService.fetchAllData('programs', {}, reqUser),
    schoolDataService.fetchAllData('terms', {}, reqUser),
    schoolDataService.fetchAllData('classes', {}, reqUser),
    schoolDataService.fetchAllData('subjects', {}, reqUser),
    termRegistrationViewService.buildRegistrationSummaries(reqUser, activeOrgId, {
      filters: { studentId: normalizedStudentId }
    })
  ]);

  const enrollmentRows = await buildClassEnrollmentRows({
    reqUser,
    activeOrgId,
    studentId: normalizedStudentId,
    programs,
    terms,
    classes,
    subjects,
    termRows
  });

  const enrollments = enrollmentRowsFromClassEnrollments(enrollmentRows);

  return {
    studentId: normalizedStudentId,
    studentName,
    enrollments,
    deliveryMethods: defaultDeliveryMethods()
  };
}

async function listStaffAssigneeOptions(reqUser) {
  const activeOrgId = getActiveOrgIdOrThrow(reqUser);
  const staffRows = await schoolDataService.fetchAllData('staff', {}, reqUser);
  const orgStaff = (Array.isArray(staffRows) ? staffRows : [])
    .filter((row) => idsEqual(row?.orgId, activeOrgId));

  const options = [];
  for (const row of orgStaff) {
    const personId = toPublicId(row?.personId);
    if (!personId) continue;
    let name = '';
    try {
      const person = await schoolPersonAccessService.getPersonById({ reqUser, personId });
      name = schoolPersonAccessService.formatPersonName(person, personId);
    } catch (_) {
      name = personId;
    }
    options.push({ personId, name });
  }

  return options.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
}

module.exports = {
  buildComposerPayload,
  listStaffAssigneeOptions,
  mergeEnrollmentsForEdit,
  enrollmentRowsFromClassEnrollments
};