'use strict';

const schoolDataService = require('./schoolDataService');
const schoolPersonAccessService = require('./schoolPersonAccessService');
const termRegistrationViewService = require('./termRegistrationViewService');
const { buildClassEnrollmentRows } = require('./studentAcademicOverviewService');
const { normalizeEnrollmentRow } = require('../../models/school/schoolPostTrainingSurveyModel');
const postTrainingSurveyDeliveryDefaultsPolicyModel = require('../../models/school/postTrainingSurveyDeliveryDefaultsPolicyModel');
const { filterClassEnrollmentsForHubListing } = require('./hubEnrollmentListingVisibilityService');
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

  const enrollmentRows = filterClassEnrollmentsForHubListing(await buildClassEnrollmentRows({
    reqUser,
    activeOrgId,
    studentId: normalizedStudentId,
    programs,
    terms,
    classes,
    subjects,
    termRows
  }));

  const enrollments = enrollmentRowsFromClassEnrollments(enrollmentRows);
  const deliveryDefaultsPolicy = await postTrainingSurveyDeliveryDefaultsPolicyModel.getPolicyForOrg(activeOrgId);

  return {
    studentId: normalizedStudentId,
    studentName,
    enrollments,
    deliveryMethods: Array.isArray(deliveryDefaultsPolicy?.deliveryMethods)
      ? deliveryDefaultsPolicy.deliveryMethods
      : await postTrainingSurveyDeliveryDefaultsPolicyModel.getDeliveryMethodsForOrg(activeOrgId),
    defaultAssigneePersonId: normalizeText(deliveryDefaultsPolicy?.defaultAssigneePersonId),
    defaultAssigneeNameSnapshot: normalizeText(deliveryDefaultsPolicy?.defaultAssigneeNameSnapshot)
  };
}

async function listStaffAssigneeOptions(reqUser) {
  const activeOrgId = getActiveOrgIdOrThrow(reqUser);
  const staffRows = await schoolDataService.fetchAllData('staff', {}, reqUser);
  const personIds = [...new Set((Array.isArray(staffRows) ? staffRows : [])
    .filter((row) => idsEqual(row?.orgId, activeOrgId))
    .map((row) => toPublicId(row.personId))
    .filter(Boolean))];
  if (!personIds.length) return [];
  const people = await schoolPersonAccessService.buildPersonByIdMap({ reqUser, personIds }).catch(() => new Map());
  return personIds
    .map((personId) => ({ personId, name: schoolPersonAccessService.formatPersonName(people.get(personId), personId) }))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
}

module.exports = {
  buildComposerPayload,
  listStaffAssigneeOptions,
  enrollmentRowsFromClassEnrollments
};
