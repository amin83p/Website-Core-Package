'use strict';

const schoolDataService = require('./schoolDataService');
const schoolPersonAccessService = require('./schoolPersonAccessService');
const termRegistrationViewService = require('./termRegistrationViewService');
const { buildClassEnrollmentRows } = require('./studentAcademicOverviewService');
const { requireCoreModule } = require('./schoolCoreContracts');
const { idsEqual, toPublicId } = requireCoreModule('MVC/utils/idAdapter');
const { getActiveOrgIdOrThrow } = requireCoreModule('MVC/utils/orgContextUtils');

function normalizeText(value) {
  return String(value || '').trim();
}

function resolveInstructorName(instructorRow = {}) {
  return normalizeText(
    instructorRow?.name
    || instructorRow?.displayName
    || instructorRow?.fullName
    || ''
  );
}

function isActiveInstructor(instructorRow = {}) {
  const status = normalizeText(instructorRow?.status).toLowerCase();
  return !['archived', 'inactive', 'deleted', 'removed'].includes(status);
}

function instructorKey(personId, name, classId) {
  const pid = toPublicId(personId);
  if (pid) return `pid:${pid}`;
  return `name:${normalizeText(name)}|class:${toPublicId(classId)}`;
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

  const classMap = new Map((Array.isArray(classes) ? classes : []).map((row) => [toPublicId(row.id), row]));
  const programMap = new Map();

  (Array.isArray(enrollmentRows) ? enrollmentRows : []).forEach((enrollment) => {
    const programId = toPublicId(enrollment.programId);
    const programLabel = normalizeText(enrollment.programLabel) || programId;
    if (!programId) return;

    if (!programMap.has(programId)) {
      programMap.set(programId, {
        programId,
        programLabel,
        instructors: new Map()
      });
    }
    const bucket = programMap.get(programId);
    const classRow = classMap.get(toPublicId(enrollment.classId)) || null;
    const instructors = Array.isArray(classRow?.instructors) ? classRow.instructors : [];
    const activeInstructors = instructors.filter(isActiveInstructor);
    const list = activeInstructors.length ? activeInstructors : instructors;

    if (!list.length) {
      const name = normalizeText(enrollment.teacherName);
      if (!name) return;
      const key = instructorKey('', name, enrollment.classId);
      if (!bucket.instructors.has(key)) {
        bucket.instructors.set(key, {
          key,
          personId: '',
          name,
          classId: toPublicId(enrollment.classId),
          enrollmentPeriodId: toPublicId(enrollment.id),
          included: true
        });
      }
      return;
    }

    list.forEach((instructorRow) => {
      const personId = toPublicId(instructorRow?.personId);
      const name = resolveInstructorName(instructorRow) || normalizeText(enrollment.teacherName);
      const key = instructorKey(personId, name, enrollment.classId);
      if (bucket.instructors.has(key)) return;
      bucket.instructors.set(key, {
        key,
        personId,
        name,
        classId: toPublicId(enrollment.classId),
        enrollmentPeriodId: toPublicId(enrollment.id),
        included: true
      });
    });
  });

  const programsPayload = Array.from(programMap.values())
    .map((row) => ({
      programId: row.programId,
      programLabel: row.programLabel,
      instructors: Array.from(row.instructors.values()).sort((a, b) => a.name.localeCompare(b.name))
    }))
    .sort((a, b) => a.programLabel.localeCompare(b.programLabel));

  return {
    studentId: normalizedStudentId,
    studentName,
    programs: programsPayload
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
  instructorKey
};