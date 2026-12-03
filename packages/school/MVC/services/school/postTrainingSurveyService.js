'use strict';

const schoolDataService = require('./schoolDataService');
const schoolPersonAccessService = require('./schoolPersonAccessService');
const {
  POST_TRAINING_SURVEY_STATUSES,
  normalizeProgramRow
} = require('../../models/school/schoolPostTrainingSurveyModel');
const { requireCoreModule } = require('./schoolCoreContracts');
const { idsEqual, toPublicId } = requireCoreModule('MVC/utils/idAdapter');
const adminAuthorityService = requireCoreModule('MVC/services/adminAuthorityService');
const { SCHOOL_SECTIONS, OPERATIONS } = require('../../../config/accessConstants');

function normalizeText(value) {
  return String(value || '').trim();
}

function statusLabel(status) {
  const token = normalizeText(status).toLowerCase();
  if (token === 'read') return 'Read';
  return 'New';
}

function assertOrgRow(row, orgId) {
  if (!row || !idsEqual(row.orgId, orgId)) {
    throw new Error('<b>Security Violation</b><br>Unauthorized organization access.');
  }
}

function getActorPersonId(user) {
  return toPublicId(user?.personId || user?.person?.id || '');
}

async function userHasReadAll(user) {
  return adminAuthorityService.isAdminForRequestAsync(
    user,
    SCHOOL_SECTIONS.SCHOOL_STUDENT_SURVEYS,
    OPERATIONS.READ_ALL,
    { orgId: user?.activeOrgId, section: { id: SCHOOL_SECTIONS.SCHOOL_STUDENT_SURVEYS, category: 'SCHOOL' } }
  );
}

function countIncludedInstructors(programs) {
  let count = 0;
  (Array.isArray(programs) ? programs : []).forEach((program) => {
    (Array.isArray(program?.instructors) ? program.instructors : []).forEach((row) => {
      if (row?.included !== false) count += 1;
    });
  });
  return count;
}

function decorateListRow(row) {
  const created = row?.audit?.createDateTime || '';
  const programs = Array.isArray(row?.programs) ? row.programs : [];
  const primaryProgram = programs[0]?.programLabel || '';
  return {
    ...row,
    statusLabel: statusLabel(row.status),
    createdDateTimeLabel: created ? String(created).replace('T', ' ').slice(0, 19) : '',
    programCount: programs.length,
    primaryProgramLabel: primaryProgram,
    includedInstructorCount: countIncludedInstructors(programs)
  };
}

async function listOrgSurveys(orgId, reqUser, filters = {}) {
  const rows = await schoolDataService.fetchAllData(
    'postTrainingSurveys',
    {},
    reqUser,
    schoolDataService.buildRouteAccessContext({ user: reqUser })
  );
  const readAll = await userHasReadAll(reqUser);
  const actorPersonId = getActorPersonId(reqUser);

  let scoped = (Array.isArray(rows) ? rows : []).filter((row) => idsEqual(row.orgId, orgId));
  if (!readAll && actorPersonId) {
    scoped = scoped.filter((row) => (
      idsEqual(row.assigneePersonId, actorPersonId)
      || idsEqual(row.createdByPersonId, actorPersonId)
    ));
  }

  const status = normalizeText(filters.status).toLowerCase();
  if (status && POST_TRAINING_SURVEY_STATUSES.includes(status)) {
    scoped = scoped.filter((row) => normalizeText(row.status).toLowerCase() === status);
  }
  const studentId = toPublicId(filters.studentId);
  if (studentId) {
    scoped = scoped.filter((row) => idsEqual(row.studentId, studentId));
  }
  const assigneePersonId = toPublicId(filters.assigneePersonId);
  if (assigneePersonId) {
    scoped = scoped.filter((row) => idsEqual(row.assigneePersonId, assigneePersonId));
  }

  scoped.sort((a, b) => {
    const aTime = String(a?.audit?.createDateTime || '');
    const bTime = String(b?.audit?.createDateTime || '');
    return bTime.localeCompare(aTime);
  });

  return scoped.map(decorateListRow);
}

async function getSurveyById(id, orgId, reqUser) {
  const row = await schoolDataService.getDataById('postTrainingSurveys', id, reqUser);
  assertOrgRow(row, orgId);
  return row;
}

async function listSurveysForStudent(orgId, studentId, reqUser) {
  const rows = await listOrgSurveys(orgId, reqUser, { studentId });
  return rows;
}

async function resolvePersonDisplayName(reqUser, personId, fallback = '') {
  const id = toPublicId(personId);
  if (!id) return normalizeText(fallback);
  try {
    const person = await schoolPersonAccessService.getPersonById({ reqUser, personId: id });
    return schoolPersonAccessService.formatPersonName(person, normalizeText(fallback) || id);
  } catch (_) {
    return normalizeText(fallback) || id;
  }
}

function parseProgramsFromBody(body = {}) {
  let programs = [];
  if (Array.isArray(body.programs)) {
    programs = body.programs;
  } else if (typeof body.programsJson === 'string') {
    try {
      programs = JSON.parse(body.programsJson);
    } catch (_) {
      programs = [];
    }
  }
  return (Array.isArray(programs) ? programs : []).map(normalizeProgramRow);
}

async function createSurvey(orgId, body, reqUser) {
  const studentId = toPublicId(body.studentId);
  const assigneePersonId = toPublicId(body.assigneePersonId);
  if (!studentId) throw new Error('Student is required.');
  if (!assigneePersonId) throw new Error('Select a staff assignee for follow-up.');

  const student = await schoolDataService.getDataById('students', studentId, reqUser);
  if (!student) throw new Error('Student not found or inaccessible.');

  const programs = parseProgramsFromBody(body);
  if (!programs.length) throw new Error('At least one program is required.');
  const includedCount = countIncludedInstructors(programs);
  if (includedCount < 1) throw new Error('Include at least one instructor on the survey.');

  const studentName = await resolvePersonDisplayName(
    reqUser,
    student.personId,
    studentId
  );
  const assigneeName = await resolvePersonDisplayName(reqUser, assigneePersonId, assigneePersonId);
  const createdByPersonId = getActorPersonId(reqUser);
  const createdByName = await resolvePersonDisplayName(reqUser, createdByPersonId, String(reqUser?.id || ''));
  const userId = String(reqUser?.id || 'SYSTEM');

  return schoolDataService.addData('postTrainingSurveys', {
    orgId,
    studentId,
    studentNameSnapshot: studentName,
    status: 'new',
    assigneePersonId,
    assigneeNameSnapshot: assigneeName,
    createdByPersonId,
    createdByNameSnapshot: createdByName,
    readAt: '',
    readByPersonId: '',
    programs,
    audit: { createUser: userId, lastUpdateUser: userId }
  }, reqUser);
}

async function markReadIfAssignee(surveyId, orgId, reqUser) {
  const row = await getSurveyById(surveyId, orgId, reqUser);
  const actorPersonId = getActorPersonId(reqUser);
  if (!actorPersonId || !idsEqual(row.assigneePersonId, actorPersonId)) {
    return row;
  }
  if (normalizeText(row.status).toLowerCase() !== 'new') {
    return row;
  }
  const userId = String(reqUser?.id || 'SYSTEM');
  const now = new Date().toISOString();
  return schoolDataService.updateData('postTrainingSurveys', surveyId, {
    status: 'read',
    readAt: now,
    readByPersonId: actorPersonId,
    audit: { ...row.audit, lastUpdateUser: userId }
  }, reqUser);
}

function buildViewerUrl(_survey) {
  return null;
}

module.exports = {
  POST_TRAINING_SURVEY_STATUSES,
  statusLabel,
  listOrgSurveys,
  getSurveyById,
  listSurveysForStudent,
  createSurvey,
  markReadIfAssignee,
  buildViewerUrl,
  parseProgramsFromBody,
  userHasReadAll,
  decorateListRow
};