const dataService = require('./schoolDataService');
const { requireCoreModule } = require('./schoolCoreContracts');
const schoolRepositories = require('../../repositories/school');
const programTransactionService = require('./programTransactionService');
const registrationIntegrityService = require('./registrationIntegrityService');
const programRegistrationDraftService = require('./programRegistrationDraftService');
const programRegistrationClassEnrollmentReviewService = require('./programRegistrationClassEnrollmentReviewService');
const schoolPersonAccessService = require('./schoolPersonAccessService');
const { normalizeTransactionSummary } = require('../../models/school/registrationTransactionSummary');
const { idsEqual, toPublicId } = requireCoreModule('MVC/utils/idAdapter');
const { recordMatchesMultiFieldSearch } = requireCoreModule('MVC/utils/multiFieldSearch');

const {
  normalizeDraftTransactionItems,
  buildDraftPreviewRowsFromItems
} = programRegistrationDraftService;

function asIdArray(value) {
  return Array.from(new Set((Array.isArray(value) ? value : [])
    .map((item) => String(item || '').trim())
    .filter(Boolean)));
}

function resolveStudentName(person, student) {
  return schoolPersonAccessService.formatPersonName(person, String(student?.id || ''));
}

/** Fields exposed in the program registration list UI and advanced DB search modal. */
const PROGRAM_REGISTRATION_LIST_SEARCHABLE_FIELDS = Object.freeze([
  'id',
  'studentId',
  'studentName',
  'programId',
  'programLabel',
  'feeCategorySnapshot',
  'note',
  'status',
  'verificationStatus',
  'registrationDate'
]);

function buildProgramRegistrationSearchHaystack(row) {
  return [
    row.id,
    row.studentId,
    row.studentName,
    row.programId,
    row.programLabel,
    row.feeCategorySnapshot,
    row.note,
    row.status,
    row.verificationStatus,
    row.registrationDate
  ]
    .map((value) => String(value ?? '').trim().toLowerCase())
    .filter(Boolean)
    .join(' ');
}

function rowMatchesQuery(row, query, type, searchField) {
  return recordMatchesMultiFieldSearch(row, { q: query, type, searchFields: searchField }, {
    getHaystack: (record) => buildProgramRegistrationSearchHaystack(record),
    readFieldValues: (record, fieldToken) => {
      if (Object.prototype.hasOwnProperty.call(record || {}, fieldToken)) {
        return [record[fieldToken]];
      }
      return [];
    }
  });
}

function getVerificationBadgeClass(status) {
  if (status === 'verified') return 'bg-success';
  if (status === 'partial') return 'bg-warning text-dark';
  if (['rolled_back', 'reversed', 'voided'].includes(status)) return 'bg-secondary';
  if (status === 'draft') return 'bg-info text-dark';
  if (status === 'failed') return 'bg-danger';
  return 'bg-info text-dark';
}

function resolveFinanceLifecycleState(registrationStatus, activeCycle, postingCycles, unresolvedTransactionIds) {
  const normalizedRegistrationStatus = normalizeStatus(registrationStatus);
  const cycleStatus = normalizeStatus(activeCycle?.status);
  const hasErrors = unresolvedTransactionIds.length > 0
    || postingCycles.some((row) => ['error', 'reversal_error', 'reversing'].includes(normalizeStatus(row.status)));
  if (hasErrors) return 'unresolved';
  if (normalizedRegistrationStatus === 'void' || cycleStatus === 'voided') return 'voided';
  if (cycleStatus === 'reversed') return 'reversed';
  if (['draft', 'posting', 'returned_to_draft'].includes(cycleStatus)) return 'draft';
  if (cycleStatus === 'posted') return 'posted';
  return 'none';
}

function normalizeStatus(status) {
  return String(status || '').trim().toLowerCase();
}

function isRolledBackStatus(status) {
  return normalizeStatus(status) === 'rolled_back';
}

function buildStudentProgramKey(studentId, programId) {
  const studentKey = toPublicId(studentId);
  const programKey = toPublicId(programId);
  if (!studentKey || !programKey) return '';
  return `${studentKey}::${programKey}`;
}

async function buildRegistrationSummaries(reqUser, activeOrgId, { limit = null, registrationId = '', filters = {} } = {}) {
  const [registrations, students, programs, classes, allTransactions, allEntries, termRegistrations, classEnrollmentPeriods] = await Promise.all([
    schoolRepositories.studentProgramRegistrations.list({ query: {}, scope: { canViewAll: true } }),
    dataService.fetchAllData('students', {}, reqUser),
    dataService.fetchAllData('programs', {}, reqUser),
    dataService.fetchAllData('classes', {}, reqUser),
    schoolRepositories.globalTransactions.list({ query: {}, scope: { canViewAll: true } }),
    schoolRepositories.academicLedger.list({ query: {}, scope: { canViewAll: true } }),
    schoolRepositories.studentTermRegistrations.list({ query: {}, scope: { canViewAll: true } }),
    schoolRepositories.classEnrollmentPeriods.list({ query: {}, scope: { canViewAll: true } })
  ]);

  const studentMap = new Map(students.map((row) => [toPublicId(row.id), row]));
  const personMap = await schoolPersonAccessService.buildPersonByIdMap({
    reqUser,
    personIds: (Array.isArray(students) ? students : []).map((student) => student.personId)
  });
  const programMap = new Map(programs.map((row) => [toPublicId(row.id), row]));
  const classMap = new Map((Array.isArray(classes) ? classes : []).map((row) => [toPublicId(row.id), row]));
  const transactionMap = new Map(allTransactions.map((row) => [toPublicId(row.id), row]));
  const academicMap = new Map(allEntries.map((row) => [toPublicId(row.id), row]));

  const termRegCountsByProgramRegId = new Map();
  (termRegistrations || [])
    .filter((row) => idsEqual(row?.orgId, activeOrgId))
    .forEach((row) => {
      const prId = toPublicId(row?.programRegistrationId);
      if (!prId) return;
      if (isRolledBackStatus(row?.status)) return;
      termRegCountsByProgramRegId.set(prId, (termRegCountsByProgramRegId.get(prId) || 0) + 1);
    });

  const classEnrollmentCountsByStudentProgram = new Map();
  (classEnrollmentPeriods || [])
    .filter((row) => idsEqual(row?.orgId, activeOrgId))
    .forEach((row) => {
      const key = buildStudentProgramKey(row?.studentId, row?.programId);
      if (!key) return;
      if (!programRegistrationClassEnrollmentReviewService.enrollmentPeriodBlocksProgramRollback(
        row,
        row?.programId,
        classMap
      )) return;
      classEnrollmentCountsByStudentProgram.set(
        key,
        (classEnrollmentCountsByStudentProgram.get(key) || 0) + 1
      );
    });

  const normalizedStatus = String(filters.status || '').trim().toLowerCase();
  const normalizedVerification = String(filters.verificationStatus || '').trim().toLowerCase();
  const normalizedProgramId = String(filters.programId || '').trim();
  const normalizedStudentId = String(filters.studentId || '').trim();
  const searchQuery = String(filters.q || '').trim();
  const searchType = String(filters.type || 'contains').trim();
  const searchFields = String(filters.searchFields || '').trim();

  let rows = registrations
    .filter((row) => idsEqual(row.orgId, activeOrgId))
    .filter((row) => !registrationId || idsEqual(row.id, registrationId))
    .sort((a, b) => {
      const aTime = new Date(a?.audit?.lastUpdateDateTime || a?.audit?.createDateTime || a?.registrationDate || 0).getTime();
      const bTime = new Date(b?.audit?.lastUpdateDateTime || b?.audit?.createDateTime || b?.registrationDate || 0).getTime();
      return bTime - aTime;
    })
    .map((registration) => {
      const student = studentMap.get(toPublicId(registration.studentId)) || null;
      const person = student?.personId ? personMap.get(toPublicId(student.personId)) : null;
      const program = programMap.get(toPublicId(registration.programId)) || null;

      const normalizedFinance = normalizeTransactionSummary(registration?.transactionSummary, {
        registrationType: 'program', registrationId: registration.id
      });
      const postingCycles = normalizedFinance.postingCycles.map((cycle) => ({
        ...cycle,
        transactionIds: asIdArray([
          ...cycle.transactionIds,
          ...cycle.reversalIds.map((id) => transactionMap.get(id)?.reversalOfTransactionId)
        ])
      }));
      const activeCycle = postingCycles.find((row) => row.cycleNo === normalizedFinance.activePostingCycleNo)
        || postingCycles[postingCycles.length - 1];
      const currentTransactionIds = asIdArray(activeCycle?.transactionIds || normalizedFinance.transactionIds);
      const transactionIds = asIdArray(postingCycles.flatMap((row) => row.transactionIds));
      const reversalIds = asIdArray(postingCycles.flatMap((row) => row.reversalIds));
      const unresolvedTransactionIds = asIdArray(postingCycles.flatMap((row) => row.unresolvedTransactionIds));
      const academicEntryIds = asIdArray(registration?.academicSummary?.entryIds);
      const voidedEntryIds = asIdArray(registration?.academicSummary?.voidedEntryIds);

      const financeExpected = Math.max(currentTransactionIds.length, Number(registration?.transactionSummary?.postedCount || 0));
      const academicExpected = Math.max(academicEntryIds.length, Number(registration?.academicSummary?.entryCount || 0));
      const postedTransactions = currentTransactionIds.filter((id) => String(transactionMap.get(id)?.status || '').toLowerCase() === 'posted').length;
      const draftTransactions = currentTransactionIds.filter((id) => String(transactionMap.get(id)?.status || '').toLowerCase() === 'draft').length;
      const voidedTransactions = currentTransactionIds.filter((id) => String(transactionMap.get(id)?.status || '').toLowerCase() === 'voided').length;
      const reversedTransactions = reversalIds.filter((id) => String(transactionMap.get(id)?.status || '').toLowerCase() === 'posted').length;
      const postedAcademicEntries = academicEntryIds.filter((id) => String(academicMap.get(id)?.status || '').toLowerCase() === 'posted').length;
      const voidedAcademicEntries = voidedEntryIds.filter((id) => String(academicMap.get(id)?.status || '').toLowerCase() === 'void').length;
      const financeState = resolveFinanceLifecycleState(
        registration.status,
        activeCycle,
        postingCycles,
        unresolvedTransactionIds
      );

      let verificationStatus = 'pending';
      if (financeState === 'unresolved' || String(registration.status || '').toLowerCase() === 'error') {
        verificationStatus = 'failed';
      } else if (['registered', 'completed'].includes(String(registration.status || '').toLowerCase())) {
        verificationStatus = postedTransactions === financeExpected && postedAcademicEntries === academicExpected
          ? 'verified'
          : 'partial';
      } else if (financeState === 'draft') {
        verificationStatus = 'draft';
      } else if (financeState === 'voided') {
        verificationStatus = 'voided';
      } else if (financeState === 'reversed') {
        verificationStatus = 'reversed';
      }

      const termRegistrationsCount = termRegCountsByProgramRegId.get(toPublicId(registration.id)) || 0;
      const classEnrollmentsCount = classEnrollmentCountsByStudentProgram.get(
        buildStudentProgramKey(registration.studentId, registration.programId)
      ) || 0;
      const rollbackEligibleStatus = ['registered', 'error'].includes(String(registration.status || '').toLowerCase());

      return {
        id: registration.id,
        status: registration.status,
        verificationStatus,
        registrationDate: registration.registrationDate,
        studentId: registration.studentId,
        studentRecordId: toPublicId(registration.studentId),
        studentName: resolveStudentName(person, student || registration),
        programId: registration.programId,
        programLabel: [String(program?.code || registration.programId || ''), String(program?.name || '')].filter(Boolean).join(' - '),
        feeCategorySnapshot: registration.feeCategorySnapshot || '',
        note: registration.note || '',
        finance: {
          state: financeState,
          activeCycleStatus: String(activeCycle?.status || ''),
          expected: financeExpected,
          posted: postedTransactions,
          draft: draftTransactions,
          reversed: reversedTransactions,
          voided: voidedTransactions,
          cycleCount: postingCycles.length,
          unresolved: unresolvedTransactionIds.length
        },
        academic: {
          expected: academicExpected,
          posted: postedAcademicEntries,
          voided: voidedAcademicEntries
        },
        statusBadgeClass: getVerificationBadgeClass(verificationStatus),
        canApprove: String(registration.status || '').toLowerCase() === 'draft' && unresolvedTransactionIds.length === 0,
        canDeleteDraft: String(registration.status || '').toLowerCase() === 'draft',
        canRollback: rollbackEligibleStatus
          && termRegistrationsCount === 0
          && classEnrollmentsCount === 0,
        termRegistrationsCount,
        classEnrollmentsCount,
        transactionIds,
        reversalIds,
        postingCycles,
        unresolvedTransactionIds,
        academicEntryIds,
        voidedEntryIds
      };
    });

  rows = rows.filter((row) => {
    if (normalizedStatus && String(row.status || '').toLowerCase() !== normalizedStatus) return false;
    if (normalizedVerification && String(row.verificationStatus || '').toLowerCase() !== normalizedVerification) return false;
    if (normalizedProgramId && !idsEqual(row.programId, normalizedProgramId)) return false;
    if (normalizedStudentId && !idsEqual(row.studentId, normalizedStudentId)) return false;
    if (!rowMatchesQuery(row, searchQuery, searchType, searchFields)) return false;
    return true;
  });

  if (Number.isFinite(limit) && limit > 0) rows = rows.slice(0, limit);
  return rows;
}

async function buildRegistrationDetail(reqUser, activeOrgId, registrationId) {
  const rows = await buildRegistrationSummaries(reqUser, activeOrgId, { registrationId, limit: 1 });
  const summary = rows[0] || null;
  if (!summary) return null;
  const registrationRecord = await schoolRepositories.studentProgramRegistrations.getById(registrationId);

  const [allTransactions, allEntries] = await Promise.all([
    schoolRepositories.globalTransactions.list({ query: {}, scope: { canViewAll: true } }),
    schoolRepositories.academicLedger.list({ query: {}, scope: { canViewAll: true } })
  ]);

  const transactionMap = new Map(allTransactions.map((row) => [toPublicId(row.id), row]));
  const academicMap = new Map(allEntries.map((row) => [toPublicId(row.id), row]));

  const recordedTransactions = summary.transactionIds
    .map((id) => transactionMap.get(toPublicId(id)))
    .filter(Boolean);
  const recordedTransactionIds = new Set(recordedTransactions.map((row) => toPublicId(row.id)));
  const draftTransactionItems = normalizeDraftTransactionItems(registrationRecord?.transactionSummary?.draftTransactionItems || []);
  const draftPreviewRows = buildDraftPreviewRowsFromItems(draftTransactionItems);
  const pendingDraftTransactions = draftTransactionItems
    .filter((row) => {
      const materializedId = toPublicId(row?.metadata?.globalTransactionId);
      return !materializedId || !recordedTransactionIds.has(materializedId);
    })
    .map((row, index) => ({
      ...row,
      id: String(row?.id || row?.source?.eventId || row?.source?.idempotencyKey || `DRAFT-TX-${index + 1}`),
      status: 'draft',
      __isPendingDraft: true
    }));
  const financialTransactions = recordedTransactions
    .map((row) => ({ ...row, __isPendingDraft: false }))
    .concat(pendingDraftTransactions);
  const reversalTransactions = summary.reversalIds
    .map((id) => transactionMap.get(toPublicId(id)))
    .filter(Boolean);
  const academicEntries = summary.academicEntryIds
    .map((id) => academicMap.get(toPublicId(id)))
    .filter(Boolean);
  const voidedAcademicEntries = summary.voidedEntryIds
    .map((id) => academicMap.get(toPublicId(id)))
    .filter(Boolean);

  const [programsForReview, classesForReview] = await Promise.all([
    dataService.fetchAllData('programs', {}, reqUser),
    dataService.fetchAllData('classes', {}, reqUser)
  ]);
  const programMapForReview = new Map((Array.isArray(programsForReview) ? programsForReview : [])
    .map((row) => [toPublicId(row.id), row]));
  const classMapForReview = new Map((Array.isArray(classesForReview) ? classesForReview : [])
    .map((row) => [toPublicId(row.id), row]));
  const classEnrollmentRollbackReview = await programRegistrationClassEnrollmentReviewService
    .reviewClassEnrollmentsForProgramRollback(
      summary.studentId,
      summary.programId,
      {
        orgId: activeOrgId,
        reqUser,
        programMap: programMapForReview,
        classById: classMapForReview
      }
    );

  return {
    ...summary,
    classEnrollmentRollbackReview,
    classEnrollmentsStaleCount: classEnrollmentRollbackReview.staleCount || 0,
    postedTransactions: recordedTransactions.filter((row) => normalizeStatus(row.status) === 'posted'),
    currentTransactions: recordedTransactions,
    pendingDraftTransactions,
    financialTransactions,
    reversalTransactions,
    academicEntries,
    voidedAcademicEntries,
    draftTransactionItems,
    draftPreviewRows
  };
}

async function buildStudentRegistrationPreview(program, student, reqUser, requestBody = {}) {
  const person = student.personId
    ? await schoolPersonAccessService.getPersonById({ reqUser, personId: student.personId })
    : null;
  const preview = {
    studentId: String(student.id || ''),
    personId: String(student.personId || ''),
    studentName: resolveStudentName(person, student),
    feeCategory: String(student.feeCategory || ''),
    studentAccountId: String(student.studentAccountId || ''),
    status: 'ready',
    issues: [],
    previewTransactions: [],
    totalAmount: 0,
    transactionCount: 0
  };

  const dependencyState = await registrationIntegrityService.evaluateProgramPreviewDependencies(program, student);
  if (dependencyState.status === 'error') {
    preview.status = 'error';
    preview.issues.push(...dependencyState.issues);
    return preview;
  }

  const transactionDefinitions = await dataService.fetchAllData('transactionDefinitions', {}, reqUser);
  const allAccounts = await dataService.fetchAllData('schoolAccounts', {}, reqUser);
  const txResult = programTransactionService.buildProgramTransactionsForStudent({
    program,
    student,
    transactionDefinitions,
    allAccounts,
    reqUser,
    requestBody
  });

  preview.previewTransactions = programTransactionService.buildPreviewRowsFromTransactions(txResult.items);
  preview.transactionCount = txResult.items.length;
  preview.totalAmount = Number(
    preview.previewTransactions.reduce((sum, row) => sum + Number(row.amount || 0), 0).toFixed(2)
  );
  registrationIntegrityService.applyProgramPreviewTransactionResult(preview, txResult);

  preview.transactionItems = txResult.items;
  return preview;
}

async function buildBatchPreview(studentIds, programId, reqUser, requestBody = {}) {
  const program = await dataService.getDataById('programs', programId, reqUser);
  if (!program) throw new Error('Program not found or inaccessible.');
  const previews = [];
  for (const studentId of studentIds) {
    const student = await dataService.getDataById('students', studentId, reqUser);
    if (!student) {
      previews.push({
        studentId,
        personId: '',
        studentName: studentId,
        feeCategory: '',
        studentAccountId: '',
        status: 'error',
        issues: ['Student not found or inaccessible.'],
        previewTransactions: [],
        transactionItems: [],
        totalAmount: 0,
        transactionCount: 0
      });
      continue;
    }
    previews.push(await buildStudentRegistrationPreview(program, student, reqUser, requestBody));
  }
  return {
    program,
    previews
  };
}

module.exports = {
  PROGRAM_REGISTRATION_LIST_SEARCHABLE_FIELDS,
  rowMatchesQuery,
  normalizeDraftTransactionItems,
  buildDraftPreviewRowsFromItems,
  buildRegistrationSummaries,
  buildRegistrationDetail,
  buildStudentRegistrationPreview,
  buildBatchPreview
};
