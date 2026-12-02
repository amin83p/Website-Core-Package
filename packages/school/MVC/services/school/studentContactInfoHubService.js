'use strict';

const schoolDataService = require('./schoolDataService');
const schoolPersonAccessService = require('./schoolPersonAccessService');
const weeklyReportsHubService = require('./weeklyReportsHubService');
const enrollmentCompletionsHubService = require('./enrollmentCompletionsHubService');
const programRegistrationViewService = require('./programRegistrationViewService');
const reportHubStudentDirectoryService = require('./reportHubStudentDirectoryService');
const rollingEnrollmentFunderService = require('./rollingEnrollmentFunderService');
const { getFeeCategories } = require('../../models/school/feeCategoryCatalog');
const { requireCoreModule } = require('./schoolCoreContracts');
const { getActiveOrgIdOrThrow } = requireCoreModule('MVC/utils/orgContextUtils');
const { idsEqual, toPublicId } = requireCoreModule('MVC/utils/idAdapter');

function normalizeText(value = '') {
  return String(value || '').trim();
}

function formatContactLabel(raw = '', fallback = 'Contact') {
  const token = normalizeText(raw);
  if (!token) return fallback;
  const lower = token.toLowerCase();
  if (lower === 'primary') return 'Primary';
  if (lower === 'work') return 'Work';
  if (lower === 'home') return 'Home';
  if (lower === 'other') return 'Other';
  return token.charAt(0).toUpperCase() + token.slice(1);
}

function listAddressObjects(person) {
  const out = [];
  const push = (addr) => {
    if (!addr || typeof addr !== 'object') return;
    out.push(addr);
  };
  push(person?.address);
  (Array.isArray(person?.addresses) ? person.addresses : []).forEach(push);
  (Array.isArray(person?.contact?.addresses) ? person.contact.addresses : []).forEach(push);
  push(person?.contact?.address);
  return out;
}

function formatAddressFromObject(addr) {
  if (!addr || typeof addr !== 'object') return '';
  const preformatted = normalizeText(
    addr.formatted
    || addr.formattedAddress
    || addr.fullAddress
    || addr.display
    || addr.label
  );
  if (preformatted) return preformatted;
  const parts = [
    normalizeText(addr.line1 || addr.street || addr.addressLine1),
    normalizeText(addr.line2 || addr.addressLine2),
    normalizeText(addr.city),
    normalizeText(addr.province || addr.state),
    normalizeText(addr.postalCode || addr.zipCode),
    normalizeText(addr.country)
  ].filter(Boolean);
  return parts.join(', ');
}

function collectLabeledContactEmails(person) {
  const out = [];
  const seen = new Set();
  const push = (label, value) => {
    const email = normalizeText(value);
    if (!email) return;
    const key = email.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ label: formatContactLabel(label, 'Email'), value: email });
  };
  const list = Array.isArray(person?.contact?.emails) ? person.contact.emails : [];
  list.forEach((row) => {
    push(row?.type || (row?.isPrimary ? 'primary' : ''), row?.email || row?.address || row?.value);
  });
  const primary = schoolPersonAccessService.readPersonEmail(person);
  if (primary) push('primary', primary);
  push('', person?.contact?.email);
  push('', person?.email);
  return out;
}

function collectLabeledContactAddresses(person) {
  const out = [];
  const seen = new Set();
  listAddressObjects(person).forEach((addr) => {
    const value = formatAddressFromObject(addr);
    if (!value) return;
    const key = value.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    const label = formatContactLabel(addr?.type || addr?.label, 'Address');
    out.push({ label, value });
  });
  return out;
}

function parseCommaCityList(value) {
  if (Array.isArray(value)) {
    return value.map((item) => normalizeText(item).toLowerCase()).filter(Boolean);
  }
  return String(value || '')
    .split(',')
    .map((item) => normalizeText(item).toLowerCase())
    .filter(Boolean);
}

function parseGenderFilterList(value) {
  const allowed = new Set(['female', 'male', 'other']);
  const raw = Array.isArray(value) ? value : String(value || '').split(',');
  return raw
    .map((item) => normalizeText(item).toLowerCase())
    .filter((item) => allowed.has(item));
}

function parseFeeCategoryFilterList(value) {
  const categories = new Set(getFeeCategories());
  const raw = Array.isArray(value) ? value : String(value || '').split(',');
  return raw
    .map((item) => normalizeText(item))
    .filter((item) => categories.has(item));
}

function parseFunderFilterList(value) {
  return enrollmentCompletionsHubService.parseFunderFilterIdList(value);
}

function normalizePeriodFunderId(period = {}) {
  const raw = String(period?.funderId || '').trim();
  if (rollingEnrollmentFunderService.isSelfFund(raw)) return 'self';
  return toPublicId(raw) || raw;
}

function addToStudentSet(map, studentId, value) {
  const key = toPublicId(studentId);
  const token = normalizeText(value);
  if (!key || !token) return;
  let set = map.get(key);
  if (!set) {
    set = new Set();
    map.set(key, set);
  }
  set.add(token);
}

async function buildStudentContactIndexes(reqUser, orgId) {
  const orgToken = toPublicId(orgId);
  const [periods, classes, registrations] = await Promise.all([
    schoolDataService.getClassEnrollmentPeriodsByOrg(orgToken, reqUser).catch(() => []),
    schoolDataService.fetchAllData('classes', {}, reqUser),
    programRegistrationViewService.buildRegistrationSummaries(reqUser, orgToken, { filters: {} }).catch(() => [])
  ]);
  const classById = new Map();
  (Array.isArray(classes) ? classes : []).forEach((row) => {
    const id = toPublicId(row?.id);
    if (id) classById.set(id, row);
  });
  const teachers = await schoolDataService.fetchAllData('teachers', {}, reqUser).catch(() => []);
  const teacherIdToPersonId = weeklyReportsHubService.buildTeacherRecordLookup(teachers);

  const funderIdsByStudent = new Map();
  const programIdsByStudent = new Map();
  const teacherPersonIdsByStudent = new Map();

  (Array.isArray(periods) ? periods : []).forEach((period) => {
    const status = String(period?.status || '').trim().toLowerCase();
    if (status === 'void' || status === 'voided') return;
    const studentId = toPublicId(period?.studentId);
    if (!studentId) return;
    addToStudentSet(funderIdsByStudent, studentId, normalizePeriodFunderId(period));
    const classId = toPublicId(period?.classId);
    const classRow = classId ? classById.get(classId) : null;
    if (classRow) {
      weeklyReportsHubService.collectClassProgramIds(classRow).forEach((programId) => {
        addToStudentSet(programIdsByStudent, studentId, programId);
      });
      const instructors = Array.isArray(classRow.instructors) ? classRow.instructors : [];
      instructors.forEach((instructorRow) => {
        if (!weeklyReportsHubService.isActiveClassInstructor(instructorRow)) return;
        const personId = toPublicId(instructorRow?.personId);
        if (personId) addToStudentSet(teacherPersonIdsByStudent, studentId, personId);
        const teacherId = toPublicId(instructorRow?.teacherId || instructorRow?.id);
        const mapped = teacherId ? teacherIdToPersonId.get(teacherId) : '';
        if (mapped) addToStudentSet(teacherPersonIdsByStudent, studentId, mapped);
      });
    }
  });

  (Array.isArray(registrations) ? registrations : []).forEach((row) => {
    const studentId = toPublicId(row?.studentId);
    const programId = toPublicId(row?.programId);
    if (studentId && programId) addToStudentSet(programIdsByStudent, studentId, programId);
  });

  return { funderIdsByStudent, programIdsByStudent, teacherPersonIdsByStudent };
}

function setIntersects(setA, filterList) {
  if (!filterList.length) return true;
  if (!(setA instanceof Set) || !setA.size) return false;
  return filterList.some((token) => setA.has(token));
}

function personMatchesCityFilter(person, cityTokens) {
  if (!cityTokens.length) return true;
  return listAddressObjects(person).some((addr) => {
    const city = normalizeText(addr?.city).toLowerCase();
    return city && cityTokens.includes(city);
  });
}

function studentPassesFilters({
  student,
  person,
  filters,
  indexes
}) {
  const studentId = toPublicId(student?.id);
  if (!studentId) return false;

  if (filters.genders.length) {
    const demographics = person?.demographics && typeof person.demographics === 'object' ? person.demographics : {};
    const bucket = reportHubStudentDirectoryService.classifyHubStudentGender(
      demographics.gender || person?.gender
    );
    if (!filters.genders.includes(bucket)) return false;
  }

  if (filters.funderIds.length) {
    const funders = indexes.funderIdsByStudent.get(studentId);
    if (!setIntersects(funders, filters.funderIds)) return false;
  }

  if (filters.programIds.length) {
    const programs = indexes.programIdsByStudent.get(studentId);
    if (!setIntersects(programs, filters.programIds)) return false;
  }

  if (filters.teacherPersonIds.length) {
    const teachers = indexes.teacherPersonIdsByStudent.get(studentId);
    if (!setIntersects(teachers, filters.teacherPersonIds)) return false;
  }

  if (filters.feeCategories.length) {
    const fee = normalizeText(student?.feeCategory);
    if (!fee || !filters.feeCategories.includes(fee)) return false;
  }

  if (!personMatchesCityFilter(person, filters.cities)) return false;

  return true;
}

function buildContactRow(student, person) {
  const firstName = normalizeText(person?.name?.first || person?.firstName);
  const lastName = normalizeText(person?.name?.last || person?.lastName);
  return {
    studentId: normalizeText(student?.id),
    firstName: firstName || '—',
    lastName: lastName || '—',
    customStudentId: normalizeText(student?.customStudentId),
    emails: collectLabeledContactEmails(person),
    addresses: collectLabeledContactAddresses(person)
  };
}

function parseReportFilters(query = {}) {
  return {
    genders: parseGenderFilterList(query.genders || query.gender),
    funderIds: parseFunderFilterList(query.funderIds || query.funderId),
    programIds: weeklyReportsHubService.parseFilterIdList(query.programIds || query.programId),
    teacherPersonIds: weeklyReportsHubService.parseFilterIdList(
      query.teacherPersonIds || query.teacherPersonId || query.teacherId
    ),
    cities: parseCommaCityList(query.cities || query.city),
    feeCategories: parseFeeCategoryFilterList(query.feeCategories || query.feeCategory)
  };
}

async function resolveFilterOptions(reqUser = {}) {
  const [enrollmentFilters, programOptions, teacherOptions] = await Promise.all([
    enrollmentCompletionsHubService.resolveFilterOptions(reqUser, {}),
    weeklyReportsHubService.resolveWeeklyReportsProgramOptions(reqUser),
    weeklyReportsHubService.resolveWeeklyReportsTeacherOptions(reqUser)
  ]);
  const funderOptions = Array.isArray(enrollmentFilters?.funderOptions) ? enrollmentFilters.funderOptions : [];
  const genderOptions = [
    { id: 'female', name: 'Female', label: 'Female' },
    { id: 'male', name: 'Male', label: 'Male' },
    { id: 'other', name: 'Other', label: 'Other' }
  ];
  const feeCategoryOptions = getFeeCategories().map((name) => ({
    id: name,
    name,
    label: name
  }));
  return {
    genderOptions,
    funderOptions,
    programOptions,
    teacherOptions,
    feeCategoryOptions
  };
}

async function buildStudentContactInfoReport({ reqUser, query = {} } = {}) {
  const orgId = getActiveOrgIdOrThrow(reqUser);
  const filters = parseReportFilters(query);
  const [allStudents, indexes, filterOptions] = await Promise.all([
    schoolDataService.fetchAllData('students', {}, reqUser, schoolDataService.buildRouteAccessContext({ user: reqUser })),
    buildStudentContactIndexes(reqUser, orgId),
    resolveFilterOptions(reqUser)
  ]);
  const students = (Array.isArray(allStudents) ? allStudents : []).filter((row) => {
    const status = normalizeText(row?.academicStatus).toLowerCase();
    return status !== 'archived';
  });
  const personById = await schoolPersonAccessService.buildPersonByIdMap({
    reqUser,
    personIds: students.map((row) => row.personId)
  });

  const rows = [];
  students.forEach((student) => {
    const person = personById.get(toPublicId(student.personId));
    if (!studentPassesFilters({ student, person, filters, indexes })) return;
    rows.push(buildContactRow(student, person));
  });

  rows.sort((a, b) => {
    const last = String(a.lastName || '').localeCompare(String(b.lastName || ''), undefined, { sensitivity: 'base' });
    if (last !== 0) return last;
    return String(a.firstName || '').localeCompare(String(b.firstName || ''), undefined, { sensitivity: 'base' });
  });

  return {
    rows,
    total: rows.length,
    filters,
    genderOptions: filterOptions.genderOptions,
    funderOptions: filterOptions.funderOptions,
    programOptions: filterOptions.programOptions,
    teacherOptions: filterOptions.teacherOptions,
    feeCategoryOptions: filterOptions.feeCategoryOptions,
    refreshedAt: new Date().toISOString()
  };
}

module.exports = {
  parseCommaCityList,
  parseGenderFilterList,
  parseFeeCategoryFilterList,
  parseFunderFilterList,
  parseReportFilters,
  collectLabeledContactEmails,
  collectLabeledContactAddresses,
  personMatchesCityFilter,
  studentPassesFilters,
  normalizePeriodFunderId,
  buildStudentContactIndexes,
  resolveFilterOptions,
  buildStudentContactInfoReport
};