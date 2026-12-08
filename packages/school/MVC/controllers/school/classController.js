// MVC/controllers/school/classController.js
const fs = require('fs').promises;
const path = require('path');
const schoolDataService = require('../../services/school/schoolDataService');
const { requireCoreModule } = require('../../services/school/schoolCoreContracts');
const { resolveCoreRoot } = require('../../services/school/schoolCoreModuleResolver');
const dataService = requireCoreModule('MVC/services/dataService'); 
const paginate = requireCoreModule('MVC/utils/paginationHelper');
const indexService = require('../../services/school/schoolIndexService');
const { isAjax, buildDataServiceQuery, inferSearchableFields } = requireCoreModule('MVC/utils/generalTools');
const settingService = requireCoreModule('MVC/services/settingService'); // Use Dynamic Service
const uploadStorage = requireCoreModule('MVC/services/uploadStorageService');
const uploadFolderSettingsService = requireCoreModule('MVC/services/uploadFolderSettingsService');
const adminAuthorityService = requireCoreModule('MVC/services/adminAuthorityService');
const schoolAdminAccessService = require('../../services/school/schoolAdminAccessService');
const { ALL_FEE_CATEGORIES_KEY } = require('../../models/school/feeCategoryCatalog');
const {
    getFeeCategories,
    isValidFeeCategory,
    ALL_FEE_CATEGORIES_LABEL
} = require('../../models/school/feeCategoryCatalog');
const {
    normalizePostingPolicyRows,
    resolvePostingPoliciesOrThrow,
    resolveInheritedPostingPolicy
} = require('../../services/school/postingPolicyService');
const transactionDefinitionPreviewService = require('../../services/school/transactionDefinitionPreviewService');
const programRegistrationDraftService = require('../../services/school/programRegistrationDraftService');
const sessionStatusPolicyService = require('../../services/school/sessionStatusPolicyService');
const sessionAttendanceEditAccessService = require('../../services/school/sessionAttendanceEditAccessService');
const classSessionCapacityService = require('../../services/school/classSessionCapacityService');
const rollingEnrollmentWorkspaceService = require('../../services/school/rollingEnrollmentWorkspaceService');
const makeupSessionAllocationService = require('../../services/school/makeupSessionAllocationService');
const sessionMergeService = require('../../services/school/sessionMergeService');
const skillCatalogService = require('../../services/school/skillCatalogService');
const { normalizeSkillCode } = require('../../../config/skillDefinitions');
const sessionDeliveryTeamService = require('../../services/school/sessionDeliveryTeamService');
const sessionDeliveryEscalatedAccessService = require('../../services/school/sessionDeliveryEscalatedAccessService');
const idempotencyGuardService = require('../../services/school/idempotencyGuardService');
const registrationIntegrityService = require('../../services/school/registrationIntegrityService');
const schoolDependencyService = require('../../services/school/schoolDependencyService');
const schoolDeletionGuardService = require('../../services/school/schoolDeletionGuardService');
const sessionDeletePreparationService = require('../../services/school/sessionDeletePreparationService');
const sessionManagementService = require('../../services/school/sessionManagementService');
const { respondSchoolDeleteError } = require('../../utils/schoolDeleteErrorResponse');
const academicLedgerService = require('../../services/school/academicLedgerService');
const academicSnapshotService = require('../../services/school/academicSnapshotService');
const classEnrollmentReadService = require('../../services/school/classEnrollmentReadService');
const classAttendanceRosterOrderService = require('../../services/school/classAttendanceRosterOrderService');
const classEnrollmentSessionApplicabilityService = require('../../services/school/classEnrollmentSessionApplicabilityService');
const enrollmentSessionMarksService = require('../../services/school/enrollmentSessionMarksService');
const attendanceEnrollmentNaLockService = require('../../services/school/attendanceEnrollmentNaLockService');
const attendanceNaMarkingAccessService = require('../../services/school/attendanceNaMarkingAccessService');
const sessionAccessPolicyModel = require('../../models/school/sessionAccessPolicyModel');
const sessionNaVisibilityService = require('../../services/school/sessionNaVisibilityService');
const sessionEnrollmentContextService = require('../../services/school/sessionEnrollmentContextService');
const scheduleEnrollStudentsService = require('../../services/school/scheduleEnrollStudentsService');
const enrollmentFinishAlertPolicyModel = require('../../models/school/enrollmentFinishAlertPolicyModel');
const gradesMatrixController = require('./gradesMatrixController');
const accessService = requireCoreModule('MVC/services/security/index');
const finalGradesWorkflowService = require('../../services/school/finalGradesWorkflowService');
const leaveRequestService = require('../../services/school/leaveRequestService');
const activityService = require('../../services/school/activityService');
const sessionStudentCaseService = require('../../services/school/sessionStudentCaseService');
const sessionStudentCaseAccessService = require('../../services/school/sessionStudentCaseAccessService');
const sessionStudentCaseReviewService = require('../../services/school/sessionStudentCaseReviewService');
const { getPresetConfig } = require('../../services/school/sessionStudentCasePresetService');
const sessionStudentCaseResultVisibilityService = require('../../services/school/sessionStudentCaseResultVisibilityService');
const sessionReportAssignmentService = require('../../services/school/sessionReportAssignmentService');
const bookCoveringReportService = require('../../services/school/bookCoveringReportService');
const bookCoveringAccessService = require('../../services/school/bookCoveringAccessService');
const sessionNavigationService = require('../../services/school/sessionNavigationService');
const sessionIdService = require('../../services/school/sessionIdService');
const sessionConductService = require('../../services/school/sessionConductService');
const sessionConductReportLockService = require('../../services/school/sessionConductReportLockService');
const reportRosterService = require('../../services/school/reportRosterService');
const schoolFileService = require('../../services/school/schoolFileService');
const schoolIdentityLookupService = require('../../services/school/schoolIdentityLookupService');
const schoolPersonAccessService = require('../../services/school/schoolPersonAccessService');
const sessionRosterContactService = require('../../services/school/sessionRosterContactService');
const schoolRepositories = require('../../repositories/school');
const schoolRollingEnrollmentAccessService = require('../../services/school/schoolRollingEnrollmentAccessService');
const classCycleLinkResolutionService = require('../../services/school/classCycleLinkResolutionService');
const classDeletePreparationService = require('../../services/school/classDeletePreparationService');
const classDeleteCascadeService = require('../../services/school/classDeleteCascadeService');
const classStorageIntegrityService = require('../../services/school/classStorageIntegrityService');
const programSubjectScopeService = require('../../services/school/programSubjectScopeService');
const classTemplateNamingService = require('../../services/school/classTemplateNamingService');
const {
  applyStartDateToSnapshot,
  snapshotToClassFormBody
} = require('../../services/school/classTemplateSnapshotService');
const { sanitizeAppReturnUrl } = requireCoreModule('MVC/utils/pagePathUtils');
const classFolderPaths = require('../../services/school/classFolderPaths');
const { SECTIONS, OPERATIONS } = require('../../../config/accessConstants');
const { isRollingClassWorkflowEnabledForClass } = require('../../services/school/phase2FeatureFlagService');
const {
    getActiveOrgIdOrThrow: getActiveOrgIdOrThrowShared,
    assertCreateOrgContextOrThrow: assertCreateOrgContextOrThrowShared,
    canCreateOrgScopedItem,
    assertOrgAccess
} = requireCoreModule('MVC/utils/orgContextUtils');
const { idsEqual, toPublicId } = requireCoreModule('MVC/utils/idAdapter');
const { resolveOrgTodayFromRequest, resolveOrgTodayFromContext } = requireCoreModule('MVC/utils/timezoneUtils');
const reportAssignmentSessionUtils = requireCoreModule('MVC/utils/reportAssignmentSessionUtils');
const sessionReportInstanceService = require('../../services/school/sessionReportInstanceService');
const reportIntegrityService = require('../../services/school/reportIntegrityService');
const classReferenceSyncService = require('../../services/school/classReferenceSyncService');
const schoolRecordAccessService = require('../../services/school/schoolRecordAccessService');
const attendanceMatrixPolicyModel = require('../../models/school/attendanceMatrixPolicyModel');
const conductRatingScalePolicyModel = require('../../models/school/conductRatingScalePolicyModel');
const autosavePolicyModel = require('../../models/school/autosavePolicyModel');
const attendanceMatrixMetricsService = require('../../services/school/attendanceMatrixMetricsService');
const sessionAttendanceTimingDetailService = require('../../services/school/sessionAttendanceTimingDetailService');
const attendanceChangeLogService = require('../../services/school/attendanceChangeLogService');
const schoolStudentProfileLinkService = require('../../services/school/schoolStudentProfileLinkService');
const gradebookSkillCatalogService = require('../../services/school/gradebookSkillCatalogService');
const gradebookWeightService = require('../../services/school/gradebookWeightService');
const sessionGradebookService = require('../../services/school/sessionGradebookService');
const sessionGradebookMakeupService = require('../../services/school/sessionGradebookMakeupService');
const reportPeriodGradebookSkillCoverageService = require('../../services/school/reportPeriodGradebookSkillCoverageService');
const teachingOutlineSuggestionService = require('../../services/school/teachingOutlineSuggestionService');
const teachingOutlineCatalogService = require('../../services/school/teachingOutlineCatalogService');
const sessionConflictDetectionService = require('../../services/school/sessionConflictDetectionService');
const oneOnOneSessionScheduleService = require('../../services/school/oneOnOneSessionScheduleService');
const { userCanOpenAttendanceMatrix, getAttendanceAccessForRequest } = require('../../services/school/attendanceMatrixAccessService');
const attendanceAccessService = require('../../services/school/attendanceAccessService');
const attendanceExcuseReasonPolicyModel = require('../../models/school/attendanceExcuseReasonPolicyModel');
const studentListSearchService = require('../../services/school/studentListSearchService');
const { userCanViewSchoolSettings } = require('../../services/school/schoolSettingsAccessService');

function isSafeChildPath(basePath, targetPath) {
    const normalizedBase = path.resolve(basePath);
    const normalizedTarget = path.resolve(targetPath);
    return normalizedTarget === normalizedBase || normalizedTarget.startsWith(`${normalizedBase}${path.sep}`);
}

async function pathExists(targetPath) {
    try {
        await fs.access(targetPath);
        return true;
    } catch (_) {
        return false;
    }
}

async function deleteDirectoryIfExists(basePath, relativeSegments = []) {
    const safeSegments = (Array.isArray(relativeSegments) ? relativeSegments : [])
        .map((segment) => String(segment || '').trim())
        .filter(Boolean);
    const targetPath = path.resolve(basePath, ...safeSegments);
    if (!isSafeChildPath(basePath, targetPath)) {
        throw new Error('Security Violation: Refusing to delete path outside allowed base directory.');
    }
    const existed = await pathExists(targetPath);
    if (!existed) {
        return { existed: false, removed: false, path: targetPath };
    }
    await fs.rm(targetPath, { recursive: true, force: true });
    const stillExists = await pathExists(targetPath);
    return {
        existed: true,
        removed: !stillExists,
        path: targetPath
    };
}

async function cleanupClassRelatedFolders(classData) {
    return classFolderPaths.deleteClassFolderTargets(classData);
}

function roundMoney(value) {
    const num = Number(value || 0);
    if (!Number.isFinite(num)) return 0;
    return Number(num.toFixed(2));
}

function parseData(input) {
  try { return typeof input === 'string' ? JSON.parse(input) : input; } catch { return null; }
}

function parseBoolean(value, fallback = false) {
    if (value === undefined || value === null || value === '') return fallback;
    if (typeof value === 'boolean') return value;
    const token = String(value).trim().toLowerCase();
    if (['1', 'true', 'yes', 'y', 'on'].includes(token)) return true;
    if (['0', 'false', 'no', 'n', 'off'].includes(token)) return false;
    return fallback;
}

function parsePositiveAttendanceMinute(value) {
    const n = Number(String(value ?? '').trim());
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

function clampAttendanceMinuteForSession(value, maxMinutes) {
    const max = Math.max(0, Math.floor(Number(maxMinutes) || 0));
    const n = Number(String(value ?? '').trim());
    if (!Number.isFinite(n) || n < 0) return 0;
    return Math.min(max, Math.floor(n));
}

function createLateMinutesRequiredError(personId = '') {
    const suffix = personId ? ` for ${personId}` : '';
    const error = new Error(`Late attendance${suffix} requires Late Arrival minutes or Left Early minutes.`);
    error.code = 'LATE_MINUTES_REQUIRED';
    error.statusCode = 400;
    return error;
}

function assertLateAttendanceMinutesPresent(record = {}) {
    const attendance = attendanceMatrixMetricsService.normalizeAttendanceStatusForSave(
        record.attendance,
        attendanceMatrixMetricsService.ATTENDANCE_STATUS.ABSENT
    );
    if (attendance !== attendanceMatrixMetricsService.ATTENDANCE_STATUS.LATE) return;
    const late = parsePositiveAttendanceMinute(record.lateMinutes);
    const early = parsePositiveAttendanceMinute(record.earlyLeaveMinutes);
    if (late <= 0 && early <= 0) {
        throw createLateMinutesRequiredError(toPublicId(record.personId || ''));
    }
}

function resolveExcuseAttachmentForRosterMerge(incRec = {}, existRec = {}, canDeleteFiles = false) {
    if (incRec.excuseAttachment === undefined) {
        return existRec.excuseAttachment && typeof existRec.excuseAttachment === 'object'
            ? existRec.excuseAttachment
            : null;
    }
    const incomingAttachment = incRec.excuseAttachment && typeof incRec.excuseAttachment === 'object'
        ? incRec.excuseAttachment
        : null;
    const hadAttachment = existRec.excuseAttachment && typeof existRec.excuseAttachment === 'object';
    if (!incomingAttachment && hadAttachment && !canDeleteFiles) {
        return existRec.excuseAttachment;
    }
    return incomingAttachment;
}

function resolveAttendanceExcuseFieldsForSave({ canOverride, canMarkExcused = false, incoming = {}, existing = {} }) {
    if (canOverride || canMarkExcused) {
        return {
            lateExcused: incoming.lateExcused === undefined ? existing.lateExcused : incoming.lateExcused,
            earlyLeaveExcused: incoming.earlyLeaveExcused === undefined ? existing.earlyLeaveExcused : incoming.earlyLeaveExcused,
            absenceExcused: incoming.absenceExcused === undefined ? existing.absenceExcused : incoming.absenceExcused
        };
    }
    return {
        lateExcused: existing.lateExcused,
        earlyLeaveExcused: existing.earlyLeaveExcused,
        absenceExcused: existing.absenceExcused
    };
}

function resolveRosterStudentNoteForSave({
    canOverride = false,
    canEditStudentRosterNote = false,
    incoming = {},
    existing = {}
}) {
    const existingNote = String(existing.notes || '').trim();
    if (!canOverride && !canEditStudentRosterNote) {
        return existingNote;
    }
    if (incoming.notes === undefined) return existingNote;
    const nextNote = String(incoming.notes || '').trim();
    if (nextNote === existingNote) return existingNote;
    return nextNote;
}

function resolveRosterExcuseRefForSave({
    canOverride = false,
    canMarkExcused = false,
    canEditExcuseReference = false,
    incoming = {},
    existing = {}
}) {
    const existingRef = String(existing.excuseRef || '').trim();
    if (incoming.excuseRef === undefined) return existingRef;
    const nextRef = String(incoming.excuseRef || '').trim();
    if (nextRef === existingRef) return existingRef;
    if (!canOverride && !canMarkExcused && !canEditExcuseReference) {
        const error = new Error('You do not have permission to edit excuse reference notes.');
        error.statusCode = 403;
        throw error;
    }
    return nextRef;
}

function normalizeSessionRatingPercent(value, fallback = null) {
    if (value === null || value === undefined || value === '') {
        if (fallback === null || fallback === undefined || fallback === '') return null;
        return normalizeSessionRatingPercent(fallback, null);
    }
    const token = String(value).trim().toLowerCase();
    if (token === 'n/a' || token === 'na' || token === 'null') {
        if (fallback === null || fallback === undefined || fallback === '') return null;
        return normalizeSessionRatingPercent(fallback, null);
    }
    const n = Number(value);
    if (!Number.isFinite(n)) {
        if (fallback === null || fallback === undefined || fallback === '') return null;
        const fallbackNumber = Number(fallback);
        if (!Number.isFinite(fallbackNumber)) return null;
        return Math.max(0, Math.min(100, Math.round(fallbackNumber * 100) / 100));
    }
    return Math.max(0, Math.min(100, Math.round(n * 100) / 100));
}

function emptyConductPercents() {
    return {
        classEffortPercent: null,
        classParticipationPercent: null,
        respectsTeachersPercent: null,
        respectsStudentsPercent: null
    };
}

function resolveConductSavedAtForRosterMerge(incRec, existRec) {
    const conductTouched = [
        'classEffortPercent',
        'classParticipationPercent',
        'respectsTeachersPercent',
        'respectsStudentsPercent'
    ].some((key) => Object.prototype.hasOwnProperty.call(incRec || {}, key));
    if (conductTouched) return new Date().toISOString();
    return existRec?.conductSavedAt || null;
}

function toArrayOfStrings(value) {
    if (Array.isArray(value)) {
        return value.map((row) => String(row || '').trim()).filter(Boolean);
    }
    if (typeof value === 'string') {
        return value.split(',').map((row) => String(row || '').trim()).filter(Boolean);
    }
    return [];
}

function sendGuardedResponse(req, res, guardResult, duplicateMessage, duplicateStatus = 409) {
    if (!guardResult || guardResult.status === 'acquired') return false;
    if (guardResult.status === 'busy') {
        const payload = {
            status: 'warning',
            message: duplicateMessage,
            idempotency: {
                state: 'busy',
                retryAfterMs: Number(guardResult.retryAfterMs || 0)
            }
        };
        if (isAjax(req)) {
            res.status(duplicateStatus).json(payload);
        } else {
            res.status(duplicateStatus).render('error', { title: 'Error', message: payload.message, user: req.user });
        }
        return true;
    }
    if (guardResult.status === 'replay') {
        const payload = guardResult.payload && typeof guardResult.payload === 'object'
            ? { ...guardResult.payload }
            : { status: 'success', message: 'Class operation already completed.' };
        payload.idempotency = { state: 'replayed' };
        if (isAjax(req)) {
            res.json(payload);
        } else {
            res.redirect('/school/classes');
        }
        return true;
    }
    return false;
}

function normalizeClassBillingMode(value) {
    return String(value || '').trim().toLowerCase() === 'no_charge' ? 'no_charge' : 'chargeable';
}

function normalizeClassRegistrationMode(value, fallback = 'term_based') {
    const normalized = String(value || '').trim().toLowerCase();
    if (normalized === 'rolling') return 'rolling';
    if (normalized === 'term_based') return 'term_based';
    return String(fallback || '').trim().toLowerCase() === 'rolling' ? 'rolling' : 'term_based';
}

/**
 * Rolling classes: final grade uses only attendance + assignments (sessions' gradebooks,
 * quizzes, and assignments roll into the assignments bucket in the grades matrix). Midterm
 * and final exam weights are not applicable and must be zero.
 */
function normalizeEvaluationForRegistrationMode(evaluation, registrationMode) {
    const ev = evaluation && typeof evaluation === 'object' ? evaluation : {};
    const w = ev.weights && typeof ev.weights === 'object' ? ev.weights : {};
    const passingScore = Number(ev.passingScore);
    const base = {
        passingScore: Number.isFinite(passingScore) ? passingScore : 60,
        weights: {
            attendance: Number(w.attendance) || 0,
            assignments: Number(w.assignments) || 0,
            midterm: Number(w.midterm) || 0,
            finalExam: Number(w.finalExam) || 0
        }
    };
    if (String(registrationMode || '').trim().toLowerCase() === 'rolling') {
        base.weights.midterm = 0;
        base.weights.finalExam = 0;
    }
    return base;
}

function normalizeDateOnlyOrEmpty(value) {
    const trimmed = String(value || '').trim();
    if (!trimmed) return '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
        throw new Error('Cycle dates must use YYYY-MM-DD format.');
    }
    return trimmed;
}

function extractProgramIdFromRequest(req) {
    return toPublicId(req?.body?.programId || req?.query?.programId || '');
}

function assertRollingWorkflowEnabledForClass(req, classData) {
    const enabled = isRollingClassWorkflowEnabledForClass({
        classRow: classData,
        orgId: classData?.orgId,
        programId: extractProgramIdFromRequest(req)
    });
    if (!enabled) {
        throw new Error('Rolling class workflow is disabled for this organization/program scope.');
    }
}

function getClassRegistrationModeKey(classData) {
    return String(classData?.registrationMode || 'term_based').trim().toLowerCase() === 'rolling' ? 'rolling' : 'term_based';
}

function isSchoolRequestAdmin(reqUser, sectionId, operationId = OPERATIONS.READ_ALL) {
    return schoolAdminAccessService.isAdminForRequest(reqUser, sectionId, operationId);
}

/**
 * Rolling enrollment periods that have ended (or are closed) but have no Pass/Continue/Withdraw decision yet.
 * Excludes draft/planned/cancelled/archived/error rows.
 */
function periodNeedsCompletionDecision(period, today = '') {
    const day = String(today || '').trim() || resolveOrgTodayFromContext({ orgToday: today });
    const d = String(period.completionDecision || '').trim().toLowerCase();
    if (d === 'pass' || d === 'continue' || d === 'withdraw') return false;
    const status = String(period.status || '').trim().toLowerCase();
    if (['cancelled', 'archived', 'error', 'draft', 'planned', 'to_be_confirmed', 'waiting_list'].includes(status)) return false;
    if (status === 'completed' || status === 'withdrawn') return true;
    const end = String(period.endDate || '').trim();
    if (end && end <= day) return true;
    return false;
}

function isUserInstructorOnClass(classData, personId) {
    const pid = String(personId || '').trim();
    if (!pid) return false;
    const rows = Array.isArray(classData?.instructors) ? classData.instructors : [];
    return rows.some((r) => idsEqual(r.personId, pid) && String(r.status || 'active').toLowerCase() !== 'inactive');
}

async function resolveActorDisplayName(reqUser) {
    const pid = reqUser?.personId;
    if (!pid) return String(reqUser?.username || reqUser?.email || 'User').trim().slice(0, 160) || 'User';
    try {
        const payload = await schoolIdentityLookupService.listSchoolPersonRecords({
            reqUser,
            q: String(pid || '').trim(),
            query: { q: String(pid || '').trim(), limit: 200 },
            requireSchoolRole: false
        });
        const persons = payload?.allRows || payload?.rows || [];
        const person = persons.find((row) => idsEqual(row?.id, pid)) || null;
        if (person?.name) {
            const label = `${person.name.first || ''} ${person.name.last || ''}`.trim();
            if (label) return label.slice(0, 160);
        }
    } catch (e) { /* ignore */ }
    return String(reqUser?.username || pid).slice(0, 160);
}

async function buildFinalGradeWorkflowCapabilities(req, classData) {
    const ip = req.ip;
    const isSuper = isSchoolRequestAdmin(req.user, SECTIONS.SCHOOL_GRADEBOOK, OPERATIONS.UPDATE);
    const [gbUp, depUp, clsUp] = await Promise.all([
        accessService.evaluateAccess({ user: req.user, sectionId: SECTIONS.SCHOOL_GRADEBOOK, operationId: OPERATIONS.UPDATE, ipAddress: ip }),
        accessService.evaluateAccess({ user: req.user, sectionId: SECTIONS.SCHOOL_DEPARTMENTS, operationId: OPERATIONS.UPDATE, ipAddress: ip }),
        accessService.evaluateAccess({ user: req.user, sectionId: SECTIONS.SCHOOL_CLASSES, operationId: OPERATIONS.UPDATE, ipAddress: ip })
    ]);
    const instructor = isUserInstructorOnClass(classData, req.user?.personId);
    return {
        canTeacher: isSuper || (instructor && gbUp.allowed),
        canDeptApprove: isSuper || depUp.allowed,
        canSeniorLock: isSuper || clsUp.allowed,
        canReleaseLock: isSuper || depUp.allowed || clsUp.allowed
    };
}

async function assertFinalGradeWorkflowAccess(req, classData, action) {
    const ip = req.ip;
    if (isSchoolRequestAdmin(req.user, SECTIONS.SCHOOL_GRADEBOOK, OPERATIONS.UPDATE)) return;
    if (action === 'teacher_draft' || action === 'teacher_finalize') {
        if (!isUserInstructorOnClass(classData, req.user?.personId)) {
            throw new Error('Only assigned class instructors can edit or submit final grades for this class.');
        }
        const ev = await accessService.evaluateAccess({
            user: req.user,
            sectionId: SECTIONS.SCHOOL_GRADEBOOK,
            operationId: OPERATIONS.UPDATE,
            ipAddress: ip
        });
        if (!ev.allowed) throw new Error('You do not have permission to update gradebook data.');
        return;
    }
    if (action === 'dept_approve') {
        const ev = await accessService.evaluateAccess({
            user: req.user,
            sectionId: SECTIONS.SCHOOL_DEPARTMENTS,
            operationId: OPERATIONS.UPDATE,
            ipAddress: ip
        });
        if (!ev.allowed) throw new Error('Department administrator permission is required for this approval step.');
        return;
    }
    if (action === 'senior_lock') {
        const ev = await accessService.evaluateAccess({
            user: req.user,
            sectionId: SECTIONS.SCHOOL_CLASSES,
            operationId: OPERATIONS.UPDATE,
            ipAddress: ip
        });
        if (!ev.allowed) throw new Error('School class administrator permission is required to lock final grades.');
        return;
    }
    if (action === 'release_lock') {
        const dep = await accessService.evaluateAccess({
            user: req.user,
            sectionId: SECTIONS.SCHOOL_DEPARTMENTS,
            operationId: OPERATIONS.UPDATE,
            ipAddress: ip
        });
        const cls = await accessService.evaluateAccess({
            user: req.user,
            sectionId: SECTIONS.SCHOOL_CLASSES,
            operationId: OPERATIONS.UPDATE,
            ipAddress: ip
        });
        if (!dep.allowed && !cls.allowed) {
            throw new Error('Only a department or school class administrator can release a lock.');
        }
        return;
    }
    throw new Error('Invalid workflow action.');
}

function assertRollingClassConfigAllowed(req, classData, fallbackOrgId = '') {
    const registrationMode = String(classData?.registrationMode || '').trim().toLowerCase();
    if (registrationMode !== 'rolling') return;
    const enabled = isRollingClassWorkflowEnabledForClass({
        classRow: classData,
        orgId: String(fallbackOrgId || classData?.orgId || '').trim(),
        programId: extractProgramIdFromRequest(req)
    });
    if (!enabled) {
        throw new Error('Rolling class mode is disabled for this organization/program scope.');
    }
}

function normalizeWeight(value) {
    const num = Number(value);
    if (!Number.isFinite(num)) return 0;
    return Number(num.toFixed(2));
}

function normalizeCredits(value) {
    const num = Number(value);
    if (!Number.isFinite(num) || num < 0) return 0;
    return Number(num.toFixed(2));
}

function normalizeCurriculum(curriculumInput) {
    const curriculum = curriculumInput && typeof curriculumInput === 'object' ? curriculumInput : {};
    const subjects = Array.isArray(curriculum.subjects) ? curriculum.subjects : [];
    const normalizedSubjects = subjects.map((subject, index) => ({
        subjectId: String(subject?.subjectId || '').trim(),
        code: String(subject?.code || subject?.subjectId || '').trim(),
        name: String(subject?.name || '').trim(),
        allocatedHours: Number(subject?.allocatedHours || 0),
        weight: normalizeWeight(subject?.weight)
    })).filter((subject) => subject.subjectId);

    if (normalizedSubjects.length) {
        const totalWeight = normalizeWeight(normalizedSubjects.reduce((sum, subject) => sum + Number(subject.weight || 0), 0));
        if (Math.abs(totalWeight - 100) > 0.01) {
            throw new Error(`Curriculum subject fee weights must total 100. Current total is ${totalWeight.toFixed(2)}.`);
        }
    }

    return {
        subjects: normalizedSubjects,
        totalHours: Number(curriculum.totalHours || 0)
    };
}

function normalizeClassPricing(pricingInput) {
    const pricing = pricingInput && typeof pricingInput === 'object' ? pricingInput : {};
    const feeRules = Array.isArray(pricing.feeRules) ? pricing.feeRules : [];
    const seen = new Set();

    return {
        mode: String(pricing.mode || 'auto').trim().toLowerCase() === 'manual' ? 'manual' : 'auto',
        feeRules: feeRules.map((rule) => ({
            feeCategory: String(rule?.feeCategory || '').trim(),
            suggestedAmount: roundMoney(rule?.suggestedAmount),
            amount: roundMoney(rule?.amount),
            currency: String(rule?.currency || 'CAD').trim().toUpperCase() || 'CAD',
            transactionDefinitionId: String(rule?.transactionDefinitionId || '').trim(),
            transactionDefinitionCode: String(rule?.transactionDefinitionCode || rule?.code || '').trim().toUpperCase(),
            transactionDefinitionName: String(rule?.transactionDefinitionName || rule?.label || '').trim(),
            notes: String(rule?.notes || '').trim(),
            active: rule?.active !== false && String(rule?.active) !== 'false',
            manualOverride: rule?.manualOverride === true || String(rule?.manualOverride) === 'true'
        })).filter((rule) => {
            if (!isValidFeeCategory(rule.feeCategory, { includeAll: true })) return false;
            if (seen.has(rule.feeCategory)) return false;
            seen.add(rule.feeCategory);
            return true;
        })
    };
}

function buildEffectiveSubjectWeights(subjects) {
    const rows = Array.isArray(subjects) ? subjects : [];
    if (!rows.length) return [];

    const rawTotal = rows.reduce((sum, subject) => sum + Number(subject?.weight || 0), 0);
    if (rawTotal <= 0) {
        const evenWeight = Number((100 / rows.length).toFixed(2));
        return rows.map((subject, index) => ({
            subjectId: String(subject?.subjectId || '').trim(),
            weight: index === rows.length - 1
                ? Number((100 - evenWeight * (rows.length - 1)).toFixed(2))
                : evenWeight
        }));
    }

    let running = 0;
    return rows.map((subject, index) => {
        const normalized = index === rows.length - 1
            ? Number((100 - running).toFixed(2))
            : Number(((Number(subject?.weight || 0) / rawTotal) * 100).toFixed(2));
        running += normalized;
        return {
            subjectId: String(subject?.subjectId || '').trim(),
            weight: normalized
        };
    });
}

function selectSubjectFeeRuleForProposal(subject, feeCategory, effectiveDate) {
    const rules = Array.isArray(subject?.feeRules) ? subject.feeRules : [];
    const isActiveRule = (rule) => rule && rule.active !== false && String(rule.active) !== 'false';
    const isEffectiveRule = (rule) => {
        if (!isActiveRule(rule)) return false;
        const validFrom = String(rule.validFrom || '').trim();
        const validTo = String(rule.validTo || '').trim();
        if (validFrom && effectiveDate < validFrom) return false;
        if (validTo && effectiveDate > validTo) return false;
        return true;
    };
    const sortRules = (rows) => rows.sort((a, b) => String(b.validFrom || '').localeCompare(String(a.validFrom || '')));
    const normalizedCategory = String(feeCategory || '').trim();

    const specificEffective = sortRules(rules.filter((rule) => isEffectiveRule(rule) && String(rule.feeCategory || '').trim() === normalizedCategory));
    if (specificEffective[0]) return specificEffective[0];

    const fallbackEffective = sortRules(rules.filter((rule) => isEffectiveRule(rule) && String(rule.feeCategory || '').trim() === ALL_FEE_CATEGORIES_KEY));
    if (fallbackEffective[0]) return fallbackEffective[0];

    const specificActive = sortRules(rules.filter((rule) => isActiveRule(rule) && String(rule.feeCategory || '').trim() === normalizedCategory));
    if (specificActive[0]) return specificActive[0];

    const fallbackActive = sortRules(rules.filter((rule) => isActiveRule(rule) && String(rule.feeCategory || '').trim() === ALL_FEE_CATEGORIES_KEY));
    return fallbackActive[0] || null;
}

async function buildClassFeeProposal({ curriculumSubjects, reqUser, effectiveDate }) {
    const subjectCatalog = await schoolDataService.fetchAllData('subjects', {}, reqUser);
    const subjectMap = new Map(subjectCatalog.map((subject) => [String(subject.id || ''), subject]));
    const effectiveWeightMap = new Map(buildEffectiveSubjectWeights(curriculumSubjects).map((item) => [item.subjectId, item.weight]));
    const categories = getFeeCategories({ includeAll: true });

    const feeRules = categories.map((feeCategory) => {
        const breakdown = [];
        const warnings = [];
        let currency = 'CAD';
        let suggestedAmount = 0;

        curriculumSubjects.forEach((curriculumItem) => {
            const subjectId = String(curriculumItem?.subjectId || '').trim();
            if (!subjectId) return;
            const subject = subjectMap.get(subjectId);
            if (!subject) {
                warnings.push(`Subject ${subjectId} was not found and was excluded from pricing.`);
                return;
            }
            const matchedRule = selectSubjectFeeRuleForProposal(subject, feeCategory, effectiveDate);
            if (!matchedRule) {
                warnings.push(`No fee rule was found for ${subject.title || subjectId} in ${feeCategory === ALL_FEE_CATEGORIES_KEY ? ALL_FEE_CATEGORIES_LABEL : feeCategory}.`);
                return;
            }

            const lineCurrency = String(matchedRule.currency || currency || 'CAD').trim().toUpperCase() || 'CAD';
            if (breakdown.length === 0) currency = lineCurrency;
            if (lineCurrency !== currency) {
                warnings.push(`Skipped ${subject.title || subjectId} because its currency ${lineCurrency} does not match ${currency}.`);
                return;
            }

            const weight = normalizeWeight(effectiveWeightMap.get(subjectId));
            const baseAmount = roundMoney(matchedRule.amount);
            const amount = roundMoney(baseAmount * (weight / 100));
            suggestedAmount += amount;
            breakdown.push({
                subjectId,
                subjectCode: subject.code || curriculumItem.code || subjectId,
                subjectTitle: subject.title || curriculumItem.name || subjectId,
                weight,
                baseAmount,
                amount,
                currency
            });
        });

        return {
            feeCategory,
            suggestedAmount: roundMoney(suggestedAmount),
            amount: roundMoney(suggestedAmount),
            currency,
            notes: '',
            active: breakdown.length > 0,
            manualOverride: false,
            warnings,
            breakdown
        };
    });

    return { feeRules };
}

function selectClassFeeRule(classData, feeCategory) {
    const rules = Array.isArray(classData?.pricing?.feeRules) ? classData.pricing.feeRules : [];
    const normalizedCategory = String(feeCategory || '').trim();
    const activeRules = rules.filter((rule) => rule && rule.active !== false && String(rule.active) !== 'false');
    return activeRules.find((rule) => String(rule.feeCategory || '').trim() === normalizedCategory)
        || activeRules.find((rule) => String(rule.feeCategory || '').trim() === ALL_FEE_CATEGORIES_KEY)
        || null;
}

function sanitizeCurrency(value) {
    const code = String(value || 'CAD').trim().toUpperCase();
    return /^[A-Z]{3}$/.test(code) ? code : null;
}

function normalizeAddedRows(rowsInput) {
    const rows = Array.isArray(rowsInput) ? rowsInput : [];
    return rows
        .map((row) => ({
            include: !(row?.include === false || String(row?.include || '').toLowerCase() === 'false' || String(row?.include || '') === '0'),
            debitAccountId: toPublicId(row?.debitAccountId || row?.debitAccount?.id || ''),
            creditAccountId: toPublicId(row?.creditAccountId || row?.creditAccount?.id || ''),
            amount: Number(row?.amount),
            currency: sanitizeCurrency(row?.currency || 'CAD'),
            memo: String(row?.memo || '').trim()
        }))
        .filter((row) => row.include);
}

async function buildPostableAccountMap(reqUser, activeOrgId) {
    const allowedOrgIds = new Set([toPublicId(activeOrgId), 'SYSTEM']);
    const rows = await schoolDataService.fetchAllData('schoolAccounts', {}, reqUser);
    const map = new Map();
    (Array.isArray(rows) ? rows : []).forEach((account) => {
        const accountId = toPublicId(account?.id);
        if (!accountId) return;
        if (!allowedOrgIds.has(toPublicId(account?.orgId))) return;
        if (!Boolean(account?.allowPost)) return;
        if (String(account?.status || '').toLowerCase() !== 'active') return;
        map.set(accountId, account);
    });
    return map;
}

function enrichEditedRowsWithAccountSnapshots(rowsInput, accountMap, labelPrefix = 'Draft row') {
    const rows = Array.isArray(rowsInput) ? rowsInput : [];
    return rows.map((row, index) => {
        const next = { ...(row || {}) };
        const debitAccountId = toPublicId(next?.debitAccountId || next?.debitAccount?.id || '');
        const creditAccountId = toPublicId(next?.creditAccountId || next?.creditAccount?.id || '');
        if (!debitAccountId && !creditAccountId) return next;

        if (debitAccountId && creditAccountId && debitAccountId === creditAccountId) {
            throw new Error(`${labelPrefix} #${index + 1} cannot use the same account for debit and credit.`);
        }

        if (debitAccountId) {
            const debitAccount = accountMap.get(debitAccountId);
            if (!debitAccount) throw new Error(`${labelPrefix} #${index + 1} debit account is invalid or not postable.`);
            next.debitAccount = {
                id: toPublicId(debitAccount.id),
                code: String(debitAccount.code || '').trim(),
                name: String(debitAccount.name || '').trim()
            };
        }

        if (creditAccountId) {
            const creditAccount = accountMap.get(creditAccountId);
            if (!creditAccount) throw new Error(`${labelPrefix} #${index + 1} credit account is invalid or not postable.`);
            next.creditAccount = {
                id: toPublicId(creditAccount.id),
                code: String(creditAccount.code || '').trim(),
                name: String(creditAccount.name || '').trim()
            };
        }

        return next;
    });
}

function buildManualClassEnrollmentAdjustmentPair({
    classData,
    student,
    feeCategory,
    debitAccount,
    creditAccount,
    amount,
    currency,
    memo,
    lineKey,
    startDate,
    externalReference,
    requestUser
}) {
    const nowIso = new Date().toISOString();
    const effectiveDate = String(startDate || '').trim() || nowIso.slice(0, 10);
    const orgId = toPublicId(classData?.orgId || '');
    const generatedBy = toPublicId(requestUser?.id) || String(requestUser?.username || 'system');
    const classId = toPublicId(classData?.id || '');
    const studentId = toPublicId(student?.id || '');

    const base = {
        orgId,
        status: 'posted',
        postedAt: nowIso,
        effectiveDate,
        transactionType: 'charge',
        party: {
            studentId,
            personId: toPublicId(student?.personId || ''),
            programId: toPublicId(classData?.programId || ''),
            feeCategory: String(feeCategory || '').trim()
        },
        fee: {
            category: String(feeCategory || '').trim(),
            code: 'CLASS_MANUAL_ADJUSTMENT',
            label: `Class Enrollment Manual Adjustment (${classId})`,
            frequency: 'one_time',
            isOptional: false
        },
        amount: {
            value: roundMoney(amount),
            currency
        },
        memo: memo || 'Manual class enrollment adjustment',
        externalReference: String(externalReference || '').trim(),
        internalNote: `Manual class enrollment adjustment (${classId})`,
        metadata: {
            sourceType: 'manual_class_enrollment_adjustment',
            classId,
            studentId,
            generatedBy,
            isManualAdjustment: true
        }
    };

    return [
        {
            ...base,
            source: {
                module: 'school_class_enrollment',
                eventType: 'class_enrollment_manual_adjustment',
                eventId: `CLSENRMAN-${classId}-${studentId}-${lineKey}-DR`,
                idempotencyKey: `CLSENRMAN|${classId}|${studentId}|${lineKey}|DR`
            },
            amount: {
                ...base.amount,
                direction: 'debit'
            },
            metadata: {
                ...base.metadata,
                ledgerSide: 'debit',
                accountId: toPublicId(debitAccount?.id || ''),
                accountCode: String(debitAccount?.code || '').trim(),
                accountName: String(debitAccount?.name || '').trim()
            }
        },
        {
            ...base,
            source: {
                module: 'school_class_enrollment',
                eventType: 'class_enrollment_manual_adjustment',
                eventId: `CLSENRMAN-${classId}-${studentId}-${lineKey}-CR`,
                idempotencyKey: `CLSENRMAN|${classId}|${studentId}|${lineKey}|CR`
            },
            amount: {
                ...base.amount,
                direction: 'credit'
            },
            metadata: {
                ...base.metadata,
                ledgerSide: 'credit',
                accountId: toPublicId(creditAccount?.id || ''),
                accountCode: String(creditAccount?.code || '').trim(),
                accountName: String(creditAccount?.name || '').trim()
            }
        }
    ];
}

function normalizeEnrollmentTransactionDraftState({
    draftTransactionItems = [],
    editedRows = [],
    addedRows = [],
    accountMap,
    classData,
    student,
    feeCategory,
    startDate,
    externalReference,
    requestUser
}) {
    const currentItems = programRegistrationDraftService.normalizeDraftTransactionItems(draftTransactionItems || []);
    if (!currentItems.length) {
        throw new Error('Transaction draft rows are missing. Rebuild the preview and try again.');
    }

    const enrichedEdits = enrichEditedRowsWithAccountSnapshots(editedRows, accountMap, 'Draft row');
    const edited = programRegistrationDraftService.applyDraftRowEditsToItems(currentItems, enrichedEdits);
    const parsedAddedRows = normalizeAddedRows(addedRows);

    const appendedManualItems = [];
    parsedAddedRows.forEach((row, index) => {
        if (!row.debitAccountId || !row.creditAccountId) {
            throw new Error(`Manual row #${index + 1} requires both debit and credit accounts.`);
        }
        if (row.debitAccountId === row.creditAccountId) {
            throw new Error(`Manual row #${index + 1} cannot use the same account for debit and credit.`);
        }
        if (!Number.isFinite(row.amount) || row.amount <= 0) {
            throw new Error(`Manual row #${index + 1} amount must be greater than zero.`);
        }
        if (!row.currency) {
            throw new Error(`Manual row #${index + 1} currency must be a valid ISO code (for example CAD).`);
        }

        const debitAccount = accountMap.get(row.debitAccountId);
        const creditAccount = accountMap.get(row.creditAccountId);
        if (!debitAccount) throw new Error(`Manual row #${index + 1} debit account is invalid or not postable.`);
        if (!creditAccount) throw new Error(`Manual row #${index + 1} credit account is invalid or not postable.`);

        const lineKey = `${Date.now()}-${index + 1}-${Math.floor(Math.random() * 1000)}`;
        appendedManualItems.push(...buildManualClassEnrollmentAdjustmentPair({
            classData,
            student,
            feeCategory,
            debitAccount,
            creditAccount,
            amount: row.amount,
            currency: row.currency,
            memo: row.memo,
            lineKey,
            startDate,
            externalReference,
            requestUser
        }));
    });

    const items = edited.items.concat(appendedManualItems);
    const previewRows = programRegistrationDraftService.buildDraftPreviewRowsFromItems(items);
    const totalAmount = roundMoney(previewRows.reduce((sum, row) => sum + Number(row.amount || 0), 0));
    if (!items.length || !previewRows.length) {
        throw new Error('At least one valid transaction row is required for chargeable enrollment.');
    }

    return {
        items,
        previewRows,
        totalAmount
    };
}

async function buildClassEnrollmentTransactionDraft({
    classData,
    student,
    startDate,
    externalReference,
    reqUser,
    programIdForPosting = ''
}) {
    const billingMode = normalizeClassBillingMode(classData?.billingMode);
    if (billingMode === 'no_charge') {
        return {
            billingMode: 'no_charge',
            isChargeable: false,
            feeCategory: String(student?.feeCategory || '').trim() || '',
            draftTransactionItems: [],
            draftPreviewRows: [],
            totalAmount: 0
        };
    }

    const feeCategory = String(student?.feeCategory || '').trim();
    if (!feeCategory) {
        throw new Error('Student fee category is required for chargeable class enrollment.');
    }

    const classFeeRule = selectClassFeeRule(classData, feeCategory);
    if (!classFeeRule) {
        throw new Error(`No class fee rule matches student fee category "${feeCategory}".`);
    }

    const classFeeAmount = roundMoney(classFeeRule?.amount);
    if (!(classFeeAmount > 0)) {
        throw new Error(`Class fee for fee category "${feeCategory}" must be greater than zero for chargeable enrollment.`);
    }

    const inheritedPostingPolicy = resolveInheritedPostingPolicy({
        feeCategory,
        classItem: classData
    });
    const transactionDefinitionId = toPublicId(
        classFeeRule?.transactionDefinitionId || inheritedPostingPolicy?.transactionDefinitionId || ''
    );
    if (!transactionDefinitionId) {
        throw new Error(`Transaction template is missing for fee category "${feeCategory}".`);
    }

    const definition = await schoolDataService.getDataById('transactionTemplates', transactionDefinitionId, reqUser);
    if (!definition) {
        throw new Error(`Transaction template ${transactionDefinitionId} was not found.`);
    }
    if (String(definition?.status || '').trim().toLowerCase() !== 'active') {
        throw new Error(`Transaction template ${definition?.code || definition?.id} must be active.`);
    }

    const allowedOrgIds = new Set([toPublicId(classData?.orgId || ''), 'SYSTEM']);
    const allAccounts = await schoolDataService.fetchAllData('schoolAccounts', {}, reqUser);
    const postingAccounts = (Array.isArray(allAccounts) ? allAccounts : []).filter((account) => {
        if (!allowedOrgIds.has(toPublicId(account?.orgId))) return false;
        if (!Boolean(account?.allowPost)) return false;
        return String(account?.status || '').trim().toLowerCase() === 'active';
    });

    const previewRows = transactionDefinitionPreviewService.buildPreviewRows(
        definition,
        postingAccounts,
        classData?.orgId,
        {
            amount: classFeeAmount,
            studentAccountId: toPublicId(student?.studentAccountId || ''),
            studentId: toPublicId(student?.id || ''),
            personId: toPublicId(student?.personId || ''),
            feeCategory
        }
    );

    const items = transactionDefinitionPreviewService.buildPostingItemsFromPreview({
        definition,
        previewRows,
        orgId: classData?.orgId,
        requestBody: {
            studentId: toPublicId(student?.id || ''),
            personId: toPublicId(student?.personId || ''),
            programId: toPublicId(programIdForPosting || classData?.programId || ''),
            feeCategory,
            effectiveDate: String(startDate || '').trim(),
            externalReference: String(externalReference || '').trim(),
            sourceEventType: 'class_enrollment_fee',
            sourceEventId: `CLSENR-${toPublicId(classData?.id || '')}-${toPublicId(student?.id || '')}-${Date.now()}`,
            idempotencyKey: `CLSENR|${toPublicId(classData?.id || '')}|${toPublicId(student?.id || '')}|${String(startDate || '').trim()}|${toPublicId(programIdForPosting || '')}`
        },
        reqUser
    });

    const draftTransactionItems = programRegistrationDraftService.normalizeDraftTransactionItems(items);
    const draftPreviewRows = programRegistrationDraftService.buildDraftPreviewRowsFromItems(draftTransactionItems);
    const totalAmount = roundMoney(draftPreviewRows.reduce((sum, row) => sum + Number(row.amount || 0), 0));

    if (!draftTransactionItems.length || !draftPreviewRows.length) {
        throw new Error('No transaction rows were generated for this chargeable class enrollment.');
    }

    return {
        billingMode,
        isChargeable: true,
        feeCategory,
        classFeeRule: {
            feeCategory: String(classFeeRule?.feeCategory || '').trim(),
            amount: classFeeAmount,
            currency: String(classFeeRule?.currency || 'CAD').trim().toUpperCase() || 'CAD',
            transactionDefinitionId,
            transactionDefinitionCode: String(definition?.code || '').trim().toUpperCase(),
            transactionDefinitionName: String(definition?.name || definition?.id || '').trim()
        },
        draftTransactionItems,
        draftPreviewRows,
        totalAmount
    };
}

function cleanPersonId(id) {
    return toPublicId(id);
}

/**
 * Add roster rows for any personId present in saved gradebook scores so the session manager
 * can show gradebooks (and attendance rows) when enrollment produced an empty roster.
 * If allowedPersonIds is provided, gradebook-only rows outside this set are ignored.
 */
function mergeGradebookScorePersonsIntoEnrichedRoster(enrichedRoster, session, persons, options = {}) {
    if (!Array.isArray(enrichedRoster)) return;
    const allowedPersonIds = options?.allowedPersonIds instanceof Set ? options.allowedPersonIds : null;
    const seen = new Set(enrichedRoster.map((r) => String(cleanPersonId(r.personId))));
    const idsFromGb = new Set();
    (session.gradebooks || []).forEach((gb) => {
        if (!gb || !gb.scores || typeof gb.scores !== 'object') return;
        Object.keys(gb.scores).forEach((k) => {
            const pid = cleanPersonId(k);
            if (pid) idsFromGb.add(pid);
        });
    });
    idsFromGb.forEach((pid) => {
        if (allowedPersonIds && !allowedPersonIds.has(String(pid))) return;
        if (seen.has(String(pid))) return;
        seen.add(String(pid));
        const person = persons.find((p) => idsEqual(p.id, pid));
        const displayName = schoolPersonAccessService.formatPersonName(person, '') || 'Unknown Student';
        enrichedRoster.push({
            personId: pid,
            attendance: 'absent',
            notes: '',
            comments: [],
            name: displayName,
            studentRecordId: schoolStudentProfileLinkService.resolveStudentRecordId({
                personId: pid,
                personToStudentMap: options?.personToStudentMap
            })
        });
    });
}

async function getSessionStatusMetaForOrg(orgId) {
    const definitions = await sessionStatusPolicyService.getStatusDefinitions(orgId, { includeInactive: true });
    return sessionStatusPolicyService.buildClientStatusMeta(definitions);
}

function getActiveSessionStatusMeta(statusMeta = []) {
    const rows = (Array.isArray(statusMeta) ? statusMeta : []).filter((row) => row?.active !== false);
    return rows.length ? rows : (Array.isArray(statusMeta) ? statusMeta : []);
}

function getSelectableSessionStatusMeta(statusMeta = [], options = {}) {
    const allowAdminStatuses = options?.allowAdminStatuses === true;
    const capacityMode = String(options?.capacityMode || '').trim().toLowerCase();
    let rows = sessionStatusPolicyService.filterSelectableStatusMeta(
        getActiveSessionStatusMeta(statusMeta),
        { allowAdminStatuses }
    );
    if (capacityMode) {
        rows = sessionStatusPolicyService.filterSelectableStatusMetaByCapacity(rows, { capacityMode });
    }
    return rows;
}

async function resolveSessionCapacityModeForClassSession({
    classData,
    session,
    reqUser,
    students = []
} = {}) {
    const studentToPersonMap = new Map(
        (Array.isArray(students) ? students : [])
            .map((row) => [toPublicId(row?.id), toPublicId(row?.personId)])
            .filter(([studentId, personId]) => Boolean(studentId && personId))
    );
    const activeOrgId = getActiveOrgIdOrThrow(reqUser);
    let enrollmentPeriods = null;
    if (classSessionCapacityService.getClassRegistrationModeKey(classData) === 'rolling') {
        enrollmentPeriods = await schoolDataService.getClassEnrollmentPeriodsByClassId(classData?.id, reqUser);
    }
    const context = await classSessionCapacityService.resolveSessionOneOnOneContext({
        classData,
        session,
        reqUser,
        activeOrgId,
        studentToPersonMap,
        enrollmentPeriods
    });
    return context?.capacityMode || 'group';
}

async function getSessionStatusMetaBundleForUser(orgId, reqUser) {
    const sessionStatusMeta = await getSessionStatusMetaForOrg(orgId);
    const allowAdminStatuses = await schoolAdminAccessService.canSelectAdminSessionStatuses(reqUser);
    return {
        sessionStatusMeta,
        selectableSessionStatusMeta: getSelectableSessionStatusMeta(sessionStatusMeta, { allowAdminStatuses }),
        allowAdminStatuses
    };
}

function resolveDefaultSessionStatusCode(statusMeta = []) {
    const activeRows = getActiveSessionStatusMeta(statusMeta);
    if (!activeRows.length) return 'scheduled';
    const scheduled = activeRows.find((row) => row.code === 'scheduled');
    if (scheduled) return 'scheduled';
    return String(activeRows[0].code || 'scheduled');
}

function getActiveOrgIdOrThrow(reqUser) {
    return getActiveOrgIdOrThrowShared(reqUser);
}

async function assertCreateOrgContextOrThrow(reqUser) {
    return assertCreateOrgContextOrThrowShared(reqUser, { scopeLabel: 'classes' });
}

function assertClassOrgAccess(classData, activeOrgId, reqUser) {
    assertOrgAccess(classData, activeOrgId, reqUser, { orgField: 'orgId', allowSystemBypass: true });
}

function buildRouteAccessContext(req) {
    return schoolRecordAccessService.buildRouteAccessContext(req);
}

function renderSchoolPageError(res, req, error) {
    if (schoolRecordAccessService.isAccessDeniedError(error)) {
        return res.status(403).render('error', {
            title: 'Access Denied',
            statusCode: 403,
            message: String(error?.message || schoolRecordAccessService.DATA_ACCESS_DENIED),
            user: req.user
        });
    }
    const statusCode = Number(error?.statusCode);
    const status = Number.isFinite(statusCode) && statusCode >= 400 && statusCode < 600 ? statusCode : 500;
    return res.status(status).render('error', {
        title: status === 404 ? 'Not Found' : 'Error',
        statusCode: status,
        message: error.message,
        user: req.user
    });
}

function assertSessionScopeForRequest(req, classData, session, context = 'manageSession') {
    schoolRecordAccessService.assertSessionAccessible({
        classRow: classData,
        session,
        access: schoolRecordAccessService.resolveAccessFromRequest(req),
        context
    });
}

async function getClassByIdWithOrgCheck(classId, reqUser, accessContext = {}) {
    const activeOrgId = getActiveOrgIdOrThrow(reqUser);
    const classData = await schoolDataService.getDataById('classes', classId, reqUser, accessContext);
    if (!classData) {
        throw schoolRecordAccessService.createAccessDeniedError(schoolRecordAccessService.CLASS_ACCESS_DENIED);
    }
    assertClassOrgAccess(classData, activeOrgId, reqUser);
    return { classData, activeOrgId };
}

async function getClassByIdForSessionManage(classId, req, { sessionId = '', sessionDate = '' } = {}) {
    const { classData, activeOrgId } = await sessionDeliveryEscalatedAccessService.loadClassForSessionManage(req, classId, {
        sessionId,
        sessionDate
    });
    return { classData, activeOrgId };
}

const SESSION_MANAGE_ORG_ACCESS_CONTEXT = sessionDeliveryEscalatedAccessService.SESSION_DELIVERY_ORG_ACCESS_CONTEXT;

async function loadSessionManageScope(classId, req, { sessionId = '', sessionDate = '' } = {}) {
    const ctx = await sessionDeliveryEscalatedAccessService.loadSessionManageContext(req, {
        classId,
        sessionId,
        sessionDate
    });
    return {
        classData: ctx.classData,
        activeOrgId: ctx.activeOrgId,
        sessions: ctx.sessions,
        persistAccessContext: ctx.persistAccessContext
    };
}

function normalizeDateOnlyValue(value) {
    const token = String(value || '').trim();
    if (!token) return '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(token)) return token;
    const parsed = new Date(token);
    if (Number.isNaN(parsed.getTime())) return '';
    return parsed.toISOString().slice(0, 10);
}

function normalizeClassSessionsForForm(sessions = []) {
    return (Array.isArray(sessions) ? sessions : []).map((session) => {
        if (!session || typeof session !== 'object') return session;
        const normalizedDate = normalizeDateOnlyValue(session.date || session.sessionDate || session.startDate);
        if (!normalizedDate) return session;
        return { ...session, date: normalizedDate };
    });
}

function isActivePeriodOnDate(row, referenceDate = '', orgToday = '') {
    const day = normalizeDateOnlyValue(referenceDate) || normalizeDateOnlyValue(orgToday) || resolveOrgTodayFromContext({ orgToday });
    const start = normalizeDateOnlyValue(row?.startDate);
    if (start && start > day) return false;
    const applicabilityService = require('../../services/school/classEnrollmentSessionApplicabilityService');
    const effectiveEnd = normalizeDateOnlyValue(applicabilityService.periodEffectiveEndDate(row))
        || normalizeDateOnlyValue(row?.endDate);
    if (effectiveEnd && effectiveEnd < day) return false;
    if (applicabilityService.isManualCloseBeforeCapTargetSatisfied(row)) return true;
    const status = String(row?.status || '').trim().toLowerCase();
    if (!['active', 'planned'].includes(status)) return false;
    const end = normalizeDateOnlyValue(row?.endDate);
    if (end && end < day) return false;
    return true;
}

function normalizeClockTime(value) {
    const token = String(value || '').trim();
    if (!token) return '';
    const match = token.match(/^(\d{1,2}):(\d{2})/);
    if (!match) return '';
    const hh = String(Math.max(0, Math.min(23, Number(match[1] || 0)))).padStart(2, '0');
    const mm = String(Math.max(0, Math.min(59, Number(match[2] || 0)))).padStart(2, '0');
    return `${hh}:${mm}`;
}

function toContentSortKey(item = {}, fallback = '') {
    const type = String(item?.type || '').trim().toLowerCase();
    const time = normalizeClockTime(item?.time || '');
    if (time) return `${time}__${type}__${fallback}`;
    return `99:99__${type}__${fallback}`;
}

function normalizeSessionContentItems(raw = []) {
    const rows = Array.isArray(raw) ? raw : [];
    const out = [];
    const used = new Set();
    rows.forEach((row, index) => {
        if (!row || typeof row !== 'object') return;
        const type = String(row.type || '').trim().toLowerCase();
        if (!['html', 'file'].includes(type)) return;
        const title = String(row.title || '').trim() || (type === 'html' ? 'HTML Content' : 'File Content');
        const idRaw = String(row.id || '').trim() || `CNT_${Date.now()}_${index}`;
        const id = used.has(idRaw) ? `${idRaw}_${index}` : idRaw;
        used.add(id);
        out.push({
            id,
            type,
            title: title.slice(0, 200),
            time: normalizeClockTime(row.time || ''),
            html: type === 'html' ? String(row.html || '').trim().slice(0, 120000) : '',
            fileUrl: type === 'file' ? String(row.fileUrl || '').trim().slice(0, 2000) : '',
            file: type === 'file' && row.file && typeof row.file === 'object' ? schoolFileService.normalizeExistingAttachment(row.file) : null,
            notes: String(row.notes || '').trim().slice(0, 2000)
        });
    });
    return out;
}

function normalizeSessionContentOrder(raw = []) {
    return Array.from(new Set((Array.isArray(raw) ? raw : [])
        .map((row) => String(row || '').trim())
        .filter(Boolean)));
}

async function cleanupRemovedExcuseAttachments(existingRoster, incomingRoster, { canDeleteFiles = false } = {}) {
    const existing = Array.isArray(existingRoster) ? existingRoster : [];
    const incoming = Array.isArray(incomingRoster) ? incomingRoster : [];
    for (const incRec of incoming) {
        const incomingPersonId = cleanPersonId(incRec?.personId);
        const existRec = existing.find((row) => idsEqual(row.personId, incomingPersonId)) || {};
        const hadAttachment = existRec.excuseAttachment && typeof existRec.excuseAttachment === 'object';
        const incomingClears = incRec.excuseAttachment !== undefined && !incRec.excuseAttachment;
        if (hadAttachment && incomingClears) {
            if (!canDeleteFiles) {
                throw new Error('You do not have permission to delete attendance files.');
            }
            await schoolFileService.deleteAttachmentFile(existRec.excuseAttachment).catch(() => {});
        }
    }
}

function sortSessionContentItemsByOrder(items = [], order = []) {
    const orderMap = new Map((Array.isArray(order) ? order : []).map((id, index) => [String(id || '').trim(), index]));
    return [...(Array.isArray(items) ? items : [])].sort((a, b) => {
        const aId = String(a?.id || '').trim();
        const bId = String(b?.id || '').trim();
        const aOrder = orderMap.has(aId) ? orderMap.get(aId) : Number.MAX_SAFE_INTEGER;
        const bOrder = orderMap.has(bId) ? orderMap.get(bId) : Number.MAX_SAFE_INTEGER;
        if (aOrder !== bOrder) return aOrder - bOrder;
        return toContentSortKey(a, aId).localeCompare(toContentSortKey(b, bId));
    });
}

async function resolveSessionRosterPersonIds({
    classData,
    session,
    reqUser,
    students = [],
    prefetchedSessions = null,
    prefetchedPeriodRows = null,
    prefetchedNaVisibility = null,
    prefetchedStatusMap = null
} = {}) {
    const activeOrgId = String(reqUser?.activeOrgId || classData?.orgId || '').trim();
    const sessionDate = normalizeDateOnlyValue(session?.date);
    const rosterStatuses = getClassRegistrationModeKey(classData) === 'rolling'
        ? classEnrollmentReadService.HISTORICAL_ROLLING_ROSTER_STATUSES
        : ['active'];
    const studentRows = Array.isArray(students) ? students : [];
    const studentToPersonMap = new Map(
        studentRows
            .map((row) => [toPublicId(row?.id), cleanPersonId(row?.personId)])
            .filter(([studentId, personId]) => Boolean(studentId && personId))
    );

    if (getClassRegistrationModeKey(classData) === 'rolling') {
        const periodRows = Array.isArray(prefetchedPeriodRows)
            ? prefetchedPeriodRows
            : await schoolDataService.getClassEnrollmentPeriodsByClassId(classData?.id, reqUser);
        const allSessions = Array.isArray(prefetchedSessions)
            ? prefetchedSessions
            : await schoolDataService.getClassSessions(classData?.id, reqUser);
        const effectiveSessions = Array.isArray(allSessions) && allSessions.length ? allSessions : [session];
        const statusMapForApplicability = prefetchedStatusMap
            || await sessionStatusPolicyService.getStatusMap(classData?.orgId || activeOrgId, { includeInactive: true });
        const naVisibility = prefetchedNaVisibility
            || await sessionAccessPolicyModel.getPolicyForOrg(classData?.orgId || activeOrgId)
                .then((policy) => policy?.naAttendanceVisibility || {});
        const applicability = await classEnrollmentSessionApplicabilityService.resolveRollingEnrollmentApplicabilityWithLeaves({
            sessions: effectiveSessions,
            periodRows,
            studentToPersonMap,
            activeOrgId,
            orgId: classData?.orgId || activeOrgId,
            reqUser,
            allowedStatuses: classEnrollmentSessionApplicabilityService.ROLLING_ATTENDANCE_WINDOW_STATUSES,
            forceNotApplicableSessionKeys: sessionStatusPolicyService.buildForceNotApplicableAttendanceSessionKeys(statusMapForApplicability, effectiveSessions)
        });
        const personIds = new Set();
        const applicabilityByPersonId = new Map();
        applicability.personIds.forEach((personId) => {
            const state = classEnrollmentSessionApplicabilityService.getApplicabilityState(
                applicability.stateByKey,
                personId,
                session,
                session?.sessionId || session?.id
            );
            if (!state) return;
            if (sessionNaVisibilityService.shouldIncludeApplicabilityState(state, naVisibility)) {
                const normalizedPersonId = cleanPersonId(personId);
                personIds.add(normalizedPersonId);
                applicabilityByPersonId.set(normalizedPersonId, state);
            }
        });

        (Array.isArray(periodRows) ? periodRows : []).forEach((period) => {
            if (!classEnrollmentSessionApplicabilityService.isManualScheduledCloseForAttendance(period)) return;
            const personId = classEnrollmentSessionApplicabilityService.resolveStudentPersonId(period, studentToPersonMap);
            if (!personId) return;
            const window = classEnrollmentSessionApplicabilityService.resolveRollingEnrollmentWindowForPerson({
                periodRows,
                studentToPersonMap,
                personId,
                session,
                activeOrgId,
                allowedStatuses: classEnrollmentSessionApplicabilityService.ROLLING_ATTENDANCE_WINDOW_STATUSES
            });
            if (!window.withinEnrollmentWindow) return;
            const normalizedPersonId = cleanPersonId(personId);
            if (personIds.has(normalizedPersonId)) return;
            const state = classEnrollmentSessionApplicabilityService.getApplicabilityState(
                applicability.stateByKey,
                personId,
                session,
                session?.sessionId || session?.id
            ) || {
                expected: true,
                reason: 'date_window',
                periodId: window.periodId
            };
            personIds.add(normalizedPersonId);
            applicabilityByPersonId.set(normalizedPersonId, state);
        });

        return {
            personIds,
            source: 'canonical_session_applicability',
            applicabilityByPersonId,
            periodRows: Array.isArray(periodRows) ? periodRows : [],
            naVisibility
        };
    }

    const enrollmentSnapshot = await classEnrollmentReadService.listActiveStudentIdsForClass({
        classId: classData?.id,
        classItem: classData,
        reqUser,
        activeOrgId,
        sessionDates: sessionDate ? [sessionDate] : [],
        startDate: sessionDate,
        endDate: sessionDate,
        canonicalStatuses: rosterStatuses
    });

    const snapshotIds = enrollmentSnapshot?.studentIds instanceof Set
        ? enrollmentSnapshot.studentIds
        : new Set();
    const personIds = new Set();
    snapshotIds.forEach((id) => {
        const sid = toPublicId(id);
        if (!sid) return;
        const pid = cleanPersonId(studentToPersonMap.get(sid));
        if (pid) personIds.add(pid);
    });

    return {
        personIds,
        source: String(enrollmentSnapshot?.source || 'canonical'),
        applicabilityByPersonId: new Map()
    };
}

async function assertSessionRosterEnrollmentWindows({
    classData,
    session,
    incomingRoster,
    reqUser,
    existingRoster = [],
    reqIp = ''
}) {
    if (getClassRegistrationModeKey(classData) !== 'rolling') return;
    const rows = Array.isArray(incomingRoster) ? incomingRoster : [];
    if (!rows.length) return;

    const [periodRows, students, attendanceAccess] = await Promise.all([
        schoolDataService.getClassEnrollmentPeriodsByClassId(classData?.id, reqUser),
        schoolDataService.fetchAllData('students', {}, reqUser),
        attendanceEnrollmentNaLockService.buildAttendanceAccessForUser(reqUser, reqIp)
    ]);
    const existing = Array.isArray(existingRoster) ? existingRoster : [];
    if (!attendanceAccess.canOverrideSessionLock) {
        const blockedRow = rows.find((row) => {
            const personId = cleanPersonId(row?.personId);
            if (!personId) return false;
            const priorRec = existing.find((item) => idsEqual(item?.personId, personId)) || {};
            const lockActive = attendanceEnrollmentNaLockService.isEnrollmentNaLockActive({
                periodRows,
                classId: classData?.id,
                session,
                personId,
                rosterRow: priorRec
            });
            return attendanceEnrollmentNaLockService.requiresOverrideForEnrollmentNaLockedEdit({
                lockActive,
                priorAttendance: priorRec?.attendance,
                nextAttendance: row?.attendance,
                priorRow: priorRec,
                nextRow: row
            });
        });
        if (blockedRow) {
            throw new Error(attendanceEnrollmentNaLockService.LEAVE_NA_ERROR);
        }
    }
    const studentToPersonMap = new Map(
        (Array.isArray(students) ? students : [])
            .map((row) => [toPublicId(row?.id), cleanPersonId(row?.personId)])
            .filter(([studentId, personId]) => Boolean(studentId && personId))
    );
    const activeOrgId = String(classData?.orgId || reqUser?.activeOrgId || '').trim();
    const outsideWindow = rows.find((row) => {
        const personId = cleanPersonId(row?.personId);
        if (!personId) return false;
        const enrollmentWindow = classEnrollmentSessionApplicabilityService.resolveRollingEnrollmentWindowForPerson({
            periodRows: Array.isArray(periodRows) ? periodRows : [],
            studentToPersonMap,
            personId,
            session,
            activeOrgId,
            allowedStatuses: classEnrollmentSessionApplicabilityService.ROLLING_ATTENDANCE_WINDOW_STATUSES
        });
        return enrollmentWindow.withinEnrollmentWindow !== true;
    });
    if (!outsideWindow) return;

    const sessionDate = normalizeDateOnlyValue(session?.date) || 'this session date';
    throw new Error(`Attendance cannot be updated because a roster student was not enrolled in the class on ${sessionDate}.`);
}

function findSessionInList(sessions, sessionId, sessionDate = '') {
    const list = Array.isArray(sessions) ? sessions : [];
    const normalizedDate = sessionNavigationService.normalizeSessionDate(sessionDate);
    if (normalizedDate) {
        const datedIndex = list.findIndex((row) => sessionNavigationService.sessionMatchesIdentity(row, sessionId, normalizedDate));
        if (datedIndex >= 0) return { index: datedIndex, session: list[datedIndex] };
    }
    const index = list.findIndex((row) => idsEqual(row?.sessionId || row?.id, sessionId));
    return { index, session: index >= 0 ? list[index] : null };
}

function resolveSessionDateFromRequest(req) {
    return sessionNavigationService.normalizeSessionDate(
        req?.query?.sessionDate
        || req?.body?.sessionDate
        || req?.body?.date
        || ''
    );
}

async function loadPersonRecordsForSessionManage(personIds = [], reqUser) {
    const ids = [...new Set((Array.isArray(personIds) ? personIds : [])
        .map((id) => cleanPersonId(id))
        .filter(Boolean))];
    if (!ids.length) {
        return { persons: [], personFetchPath: 'none', personIdsRequested: 0 };
    }
    const personRepository = requireCoreModule('MVC/repositories/personRepository');
    const rows = await Promise.all(ids.map((id) => personRepository.getById(id, {
        enrichment: { includeSchoolRoles: false }
    }).catch(() => null)));
    const persons = rows.filter(Boolean);
    if (persons.length) {
        return {
            persons,
            personFetchPath: 'targeted',
            personIdsRequested: ids.length
        };
    }
    const wanted = new Set(ids);
    const payload = await schoolIdentityLookupService.listSchoolPersonRecords({
        reqUser,
        requireSchoolRole: false,
        query: { limit: Math.min(Math.max(ids.length, 1), 500) }
    });
    const allRows = payload.allRows || payload.rows || [];
    const filtered = allRows.filter((row) => wanted.has(cleanPersonId(row?.id || row?.personId)));
    return {
        persons: filtered,
        personFetchPath: filtered.length ? 'filtered_fallback' : 'none',
        personIdsRequested: ids.length
    };
}

async function loadCurriculumSubjectsForClass(classData, reqUser) {
    const subjectIds = [...new Set(
        (Array.isArray(classData?.curriculum?.subjects) ? classData.curriculum.subjects : [])
            .map((row) => toPublicId(row?.subjectId))
            .filter(Boolean)
    )];
    if (!subjectIds.length) return [];
    const rows = await schoolDataService.fetchData('subjects', {
        id__in: subjectIds.join(','),
        page: 1,
        limit: Math.max(subjectIds.length, 1)
    }, reqUser);
    return Array.isArray(rows) ? rows : [];
}

/**
 * Same effective roster Manage Session shows (enrollment + persisted roster + gradebook scores).
 */
async function loadSessionRosterIdentityData(reqUser, {
    classData = null,
    session = null,
    prefetchedPeriodRows = null
} = {}) {
    if (!classData || !session) {
        const [persons, students] = await Promise.all([
            schoolIdentityLookupService.listSchoolPersonRecords({
                reqUser,
                requireSchoolRole: false,
                query: { limit: 2000 }
            }).then((payload) => payload.allRows || payload.rows || []),
            schoolDataService.fetchAllData('students', {}, reqUser)
        ]);
        return {
            persons: Array.isArray(persons) ? persons : [],
            students: Array.isArray(students) ? students : []
        };
    }

    const activeOrgId = String(classData?.orgId || reqUser?.activeOrgId || '').trim();
    const sessionDate = normalizeDateOnlyValue(session?.date);
    const rosterPersonIds = new Set(
        (Array.isArray(session?.roster) ? session.roster : [])
            .map((row) => cleanPersonId(row?.personId))
            .filter(Boolean)
    );
    const studentIdSet = new Set();
    const periodRows = Array.isArray(prefetchedPeriodRows) ? prefetchedPeriodRows : [];
    const isRolling = getClassRegistrationModeKey(classData) === 'rolling';

    if (isRolling && periodRows.length) {
        periodRows.forEach((period) => {
            const sid = toPublicId(period?.studentId);
            if (sid) studentIdSet.add(sid);
        });
    } else if (sessionDate) {
        const enrollmentSnapshot = await classEnrollmentReadService.listActiveStudentIdsForClass({
            classId: classData?.id,
            classItem: classData,
            reqUser,
            activeOrgId,
            sessionDates: [sessionDate],
            startDate: sessionDate,
            endDate: sessionDate,
            canonicalStatuses: isRolling
                ? classEnrollmentReadService.HISTORICAL_ROLLING_ROSTER_STATUSES
                : ['active']
        });
        const snapshotIds = enrollmentSnapshot?.studentIds instanceof Set
            ? enrollmentSnapshot.studentIds
            : new Set();
        snapshotIds.forEach((id) => {
            const sid = toPublicId(id);
            if (sid) studentIdSet.add(sid);
        });
    }

    let students = [];
    const studentIds = [...studentIdSet];
    if (studentIds.length) {
        students = await schoolDataService.fetchData('students', {
            id__in: studentIds.join(','),
            page: 1,
            limit: Math.max(studentIds.length, 1)
        }, reqUser);
    }
    (Array.isArray(students) ? students : []).forEach((row) => {
        const pid = cleanPersonId(row?.personId);
        if (pid) rosterPersonIds.add(pid);
    });

    const personIdList = [...rosterPersonIds];
    if (personIdList.length) {
        const byPerson = await schoolDataService.fetchData('students', {
            personId__in: personIdList.join(','),
            page: 1,
            limit: Math.max(personIdList.length, 1)
        }, reqUser).catch(() => []);
        const seen = new Set((Array.isArray(students) ? students : []).map((row) => toPublicId(row?.id)));
        (Array.isArray(byPerson) ? byPerson : []).forEach((row) => {
            const id = toPublicId(row?.id);
            if (id && !seen.has(id)) {
                students.push(row);
                seen.add(id);
            }
        });
    }

    if (isRolling && !(Array.isArray(students) ? students : []).length) {
        students = await schoolDataService.fetchAllData('students', {}, reqUser);
    }

    const personIdsForLookup = [...new Set([
        ...rosterPersonIds,
        ...(Array.isArray(students) ? students : []).map((row) => cleanPersonId(row?.personId)).filter(Boolean)
    ])];
    const personLoad = await loadPersonRecordsForSessionManage(personIdsForLookup, reqUser);

    return {
        persons: personLoad.persons,
        students: Array.isArray(students) ? students : [],
        personFetchPath: personLoad.personFetchPath,
        personIdsRequested: personLoad.personIdsRequested
    };
}

async function assertRollingCapacityOneSessionRosterOrThrow({
    classData,
    session,
    roster,
    reqUser,
    prefetchedPeriodRows = null,
    prefetchedStudents = null
}) {
    if (!classSessionCapacityService.isRollingCapacityOneClass(classData)) return;
    const activeOrgId = toPublicId(classData?.orgId || reqUser?.activeOrgId || '');
    let periodRows = prefetchedPeriodRows;
    let students = prefetchedStudents;
    if (!Array.isArray(periodRows) || !Array.isArray(students)) {
        [periodRows, students] = await Promise.all([
            schoolDataService.getClassEnrollmentPeriodsByClassId(classData.id, reqUser),
            schoolDataService.fetchAllData('students', {}, reqUser)
        ]);
    }
    const statusMap = await sessionStatusPolicyService.getStatusMap(activeOrgId, { includeInactive: true });
    const studentToPersonMap = rollingEnrollmentWorkspaceService.buildStudentToPersonMap(students, activeOrgId);
    const forceNotApplicableSessionKeys = sessionStatusPolicyService.buildForceNotApplicableAttendanceSessionKeys(
        statusMap,
        [session]
    );
    rollingEnrollmentWorkspaceService.assertRollingSessionRosterWithinCapacity({
        classData,
        session,
        roster,
        periodRows: Array.isArray(periodRows) ? periodRows : [],
        studentToPersonMap,
        statusMap,
        forceNotApplicableSessionKeys,
        activeOrgId
    });
}

async function buildEnrichedSessionRosterForMutation({
    classData,
    session,
    reqUser,
    prefetchedPersons = null,
    prefetchedStudents = null,
    prefetchedSessions = null,
    prefetchedPeriodRows = null,
    prefetchedNaVisibility = null,
    prefetchedStatusMap = null,
    enrollmentFinishAlertPolicy = null,
    prefetchedFunderOptions = null
} = {}) {
    const hasPrefetch = Array.isArray(prefetchedPersons) && Array.isArray(prefetchedStudents);
    const identityData = hasPrefetch
        ? { persons: prefetchedPersons, students: prefetchedStudents }
        : await loadSessionRosterIdentityData(reqUser);
    const { persons, students } = identityData;
    const orgId = classData?.orgId || reqUser?.activeOrgId || '';
    const naVisibility = prefetchedNaVisibility
        || (await sessionAccessPolicyModel.getPolicyForOrg(orgId))?.naAttendanceVisibility
        || {};

    const workingSession = {
        ...session,
        roster: Array.isArray(session?.roster) ? session.roster.map((row) => ({ ...row })) : []
    };

    const rosterResolution = await resolveSessionRosterPersonIds({
        classData,
        session: workingSession,
        reqUser,
        students,
        prefetchedSessions,
        prefetchedPeriodRows,
        prefetchedNaVisibility: naVisibility,
        prefetchedStatusMap
    });
    const activePersonIds = rosterResolution?.personIds instanceof Set ? rosterResolution.personIds : new Set();
    const activeApplicabilityByPersonId = rosterResolution?.applicabilityByPersonId instanceof Map ? rosterResolution.applicabilityByPersonId : new Map();
    const periodRows = Array.isArray(rosterResolution?.periodRows)
        ? rosterResolution.periodRows
        : (Array.isArray(prefetchedPeriodRows) ? prefetchedPeriodRows : []);

    if (getClassRegistrationModeKey(classData) === 'rolling') {
        workingSession.roster = workingSession.roster.filter((row) => {
            const pid = cleanPersonId(row?.personId);
            return pid && activePersonIds.has(pid);
        });
    }
    const statusMapForSession = await sessionStatusPolicyService.getStatusMap(orgId, { includeInactive: true });
    const forceSessionNotApplicable = sessionStatusPolicyService.shouldForceNotApplicableAttendanceByMap(statusMapForSession, {
        status: workingSession?.status,
        notes: workingSession?.notes
    });
    const getApplicabilityForPerson = (pid) => activeApplicabilityByPersonId.get(cleanPersonId(pid)) || null;
    const hasApprovedLeaveFor = (pid) => getApplicabilityForPerson(pid)?.reason === 'approved_leave';
    const hasEnrollmentExcludedFor = (pid) => getApplicabilityForPerson(pid)?.reason === 'enrollment_excluded';

    activePersonIds.forEach((pid) => {
        if (!workingSession.roster.find((r) => idsEqual(r.personId, pid))) {
            const defaultAttendance = (forceSessionNotApplicable
                || hasApprovedLeaveFor(pid)
                || hasEnrollmentExcludedFor(pid))
                ? attendanceMatrixMetricsService.ATTENDANCE_STATUS.NOT_APPLICABLE
                : '';
            workingSession.roster.push({
                personId: pid,
                attendance: defaultAttendance,
                notes: '',
                comments: [],
                ...emptyConductPercents()
            });
        }
    });

    workingSession.roster = workingSession.roster.map((row) => {
        const pid = cleanPersonId(row?.personId);
        if (!pid) return row;
        if (forceSessionNotApplicable) {
            return { ...row, attendance: attendanceMatrixMetricsService.ATTENDANCE_STATUS.NOT_APPLICABLE, lateMinutes: 0, earlyLeaveMinutes: 0, lateExcused: false, earlyLeaveExcused: false, absenceExcused: false };
        }
        if (hasEnrollmentExcludedFor(pid)) {
            return { ...row, attendance: attendanceMatrixMetricsService.ATTENDANCE_STATUS.NOT_APPLICABLE, lateMinutes: 0, earlyLeaveMinutes: 0, lateExcused: false, earlyLeaveExcused: false, absenceExcused: false };
        }
        if (!hasApprovedLeaveFor(pid)) return row;
        const normalized = attendanceMatrixMetricsService.normalizeAttendanceStatusForSave(row?.attendance, attendanceMatrixMetricsService.ATTENDANCE_STATUS.ABSENT);
        if (!attendanceMatrixMetricsService.isAbsentLikeStatus(normalized)
            && normalized !== attendanceMatrixMetricsService.ATTENDANCE_STATUS.NOT_APPLICABLE) {
            return row;
        }
        return { ...row, attendance: attendanceMatrixMetricsService.ATTENDANCE_STATUS.NOT_APPLICABLE, lateMinutes: 0, earlyLeaveMinutes: 0, lateExcused: false, earlyLeaveExcused: false, absenceExcused: false };
    });

    const approvedLeaveNoteByPersonId = new Map();
    if (getClassRegistrationModeKey(classData) === 'rolling' && activePersonIds.size) {
        const leaveRequestService = require('../../services/school/leaveRequestService');
        const windows = [...activePersonIds].map((personId) => ({
            personId,
            date: workingSession?.date,
            startTime: workingSession?.startTime || workingSession?.start,
            endTime: workingSession?.endTime || workingSession?.end,
            sessionIndex: classEnrollmentSessionApplicabilityService.buildApplicabilityKey(
                personId,
                workingSession,
                workingSession?.sessionId || workingSession?.id
            )
        }));
        const leaveConflicts = await leaveRequestService.findApprovedLeaveConflicts({
            orgId,
            windows,
            reqUser
        }).catch(() => []);
        (Array.isArray(leaveConflicts) ? leaveConflicts : []).forEach((row) => {
            const personId = cleanPersonId(row?.personId);
            if (!personId) return;
            approvedLeaveNoteByPersonId.set(personId, String(row?.reason || '').trim());
        });
    }

    const personToStudentMap = schoolStudentProfileLinkService.buildPersonIdToStudentRecordIdMap(
        students,
        orgId
    );

    const contextByPersonId = new Map();
    const enrichedRoster = workingSession.roster.map((r) => {
        const pid = cleanPersonId(r.personId);
        const person = persons.find((p) => idsEqual(p.id, pid));
        const displayName = schoolPersonAccessService.formatPersonName(person, '') || 'Unknown Student';
        const baseRow = {
            ...attendanceMatrixMetricsService.normalizeLegacyAbsenceExcusedRecord(r),
            personId: pid,
            name: displayName,
            studentRecordId: schoolStudentProfileLinkService.resolveStudentRecordId({
                personId: pid,
                personToStudentMap
            }),
            classEffortPercent: normalizeSessionRatingPercent(r.classEffortPercent, null),
            classParticipationPercent: normalizeSessionRatingPercent(r.classParticipationPercent, null),
            respectsTeachersPercent: normalizeSessionRatingPercent(r.respectsTeachersPercent, null),
            respectsStudentsPercent: normalizeSessionRatingPercent(r.respectsStudentsPercent, null)
        };
        const naContext = sessionNaVisibilityService.resolveNaStatusContext({
            personId: pid,
            session: workingSession,
            rosterRow: baseRow,
            applicabilityState: getApplicabilityForPerson(pid),
            periodRows,
            classId: classData?.id,
            approvedLeaveNote: approvedLeaveNoteByPersonId.get(pid) || '',
            forceSessionMakeup: forceSessionNotApplicable
        });
        contextByPersonId.set(pid, naContext);
        return sessionNaVisibilityService.attachNaContextToRosterRow(baseRow, naContext);
    });

    mergeGradebookScorePersonsIntoEnrichedRoster(enrichedRoster, workingSession, persons, {
        allowedPersonIds: getClassRegistrationModeKey(classData) === 'rolling'
            ? new Set(Array.from(activePersonIds).map((id) => String(id)))
            : null,
        personToStudentMap
    });

    const filteredRoster = sessionNaVisibilityService.filterRosterByNaVisibilityPolicy(
        enrichedRoster,
        naVisibility,
        contextByPersonId
    );

    const attendanceRosterPersonOrder = classAttendanceRosterOrderService.normalizeAttendanceRosterPersonOrder(
        classData?.attendanceRosterPersonOrder
    );
    if (attendanceRosterPersonOrder.length) {
        const sortedRoster = classAttendanceRosterOrderService.sortRosterRowsByPersonOrder(
            filteredRoster,
            attendanceRosterPersonOrder
        );
        filteredRoster.splice(0, filteredRoster.length, ...sortedRoster);
    } else {
        filteredRoster.sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
    }

    const enrollmentContextByPersonId = await sessionEnrollmentContextService.buildRosterEnrollmentContextBatch({
        personIds: filteredRoster.map((row) => cleanPersonId(row?.personId)).filter(Boolean),
        session: workingSession,
        classData,
        periodRows,
        students,
        sessions: Array.isArray(prefetchedSessions) ? prefetchedSessions : [workingSession],
        reqUser,
        registrationMode: getClassRegistrationModeKey(classData),
        alertPolicy: enrollmentFinishAlertPolicy,
        funderOptions: prefetchedFunderOptions
    });
    filteredRoster.forEach((row) => {
        const pid = cleanPersonId(row?.personId);
        const enrollmentContext = enrollmentContextByPersonId.get(pid);
        if (!enrollmentContext) return;
        Object.assign(row, enrollmentContext);
    });

    await assertRollingCapacityOneSessionRosterOrThrow({
        classData,
        session: workingSession,
        roster: filteredRoster,
        reqUser,
        prefetchedPeriodRows: periodRows,
        prefetchedStudents: students
    });
    return filteredRoster;
}

function classMaxCapacityValue(classRow = {}) {
    const raw = classRow?.enrollment?.maxCapacity ?? classRow?.maxCapacity;
    const value = Number(raw);
    return Number.isFinite(value) ? value : 0;
}

function periodRecency(row = {}) {
    const endDate = String(row?.endDate || '').trim();
    const startDate = String(row?.startDate || '').trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(endDate)) return { date: endDate, kind: 'ended' };
    if (/^\d{4}-\d{2}-\d{2}$/.test(startDate)) return { date: startDate, kind: 'started' };
    return { date: '', kind: '' };
}

function selectRecentEnrollmentStudents(periodRows = [], classIds = new Set()) {
    const skippedStatuses = new Set(['void', 'voided', 'cancelled', 'canceled']);
    const byClass = new Map();
    (Array.isArray(periodRows) ? periodRows : []).forEach((row) => {
        const classId = toPublicId(row?.classId);
        if (!classId || (classIds.size && !classIds.has(classId))) return;
        const status = String(row?.status || '').trim().toLowerCase();
        if (skippedStatuses.has(status)) return;
        const studentId = toPublicId(row?.studentId);
        const personId = toPublicId(row?.personId);
        const studentKey = studentId || personId;
        const recency = periodRecency(row);
        if (!studentKey || !recency.date) return;
        const list = byClass.get(classId) || [];
        list.push({ studentKey, studentId, personId, date: recency.date, kind: recency.kind });
        byClass.set(classId, list);
    });
    const picks = new Map();
    byClass.forEach((list, classId) => {
        list.sort((left, right) => right.date.localeCompare(left.date));
        const seen = new Set();
        const top = [];
        list.forEach((item) => {
            if (seen.has(item.studentKey) || top.length >= 3) return;
            seen.add(item.studentKey);
            top.push(item);
        });
        if (top.length) picks.set(classId, top);
    });
    return picks;
}

async function buildCapacityOneRecentStudentLabels(classes = [], periodRows = [], reqUser = null) {
    const capacityOneIds = new Set();
    (Array.isArray(classes) ? classes : []).forEach((row) => {
        if (classMaxCapacityValue(row) !== 1) return;
        const classId = toPublicId(row?.id);
        if (classId) capacityOneIds.add(classId);
    });
    if (!capacityOneIds.size) return new Map();

    const picks = selectRecentEnrollmentStudents(periodRows, capacityOneIds);
    const missingStudentIds = new Set();
    picks.forEach((rows) => {
        rows.forEach((row) => {
            if (!row.personId && row.studentId) missingStudentIds.add(row.studentId);
        });
    });
    if (missingStudentIds.size) {
        const students = await schoolDataService.fetchAllData('students', {}, reqUser);
        const personByStudentId = new Map();
        (Array.isArray(students) ? students : []).forEach((student) => {
            const studentId = toPublicId(student?.id);
            const personId = toPublicId(student?.personId);
            if (studentId && personId && missingStudentIds.has(studentId)) personByStudentId.set(studentId, personId);
        });
        picks.forEach((rows) => {
            rows.forEach((row) => {
                if (!row.personId && row.studentId) row.personId = personByStudentId.get(row.studentId) || '';
            });
        });
    }

    const personIds = [];
    picks.forEach((rows) => rows.forEach((row) => { if (row.personId) personIds.push(row.personId); }));
    const personById = await schoolPersonAccessService.buildPersonByIdMap({ reqUser, personIds });
    const labels = new Map();
    picks.forEach((rows, classId) => {
        const parts = rows.map((row) => {
            const person = row.personId ? personById.get(row.personId) : null;
            const name = schoolPersonAccessService.formatPersonName(person, '') || row.studentId || row.personId;
            const when = row.kind === 'ended' ? `ended ${row.date}` : `started ${row.date}`;
            return `${name} (${when})`;
        }).filter(Boolean);
        if (parts.length) labels.set(classId, `Recent students: ${parts.join(', ')}`);
    });
    return labels;
}

async function buildClassEnrollmentPeriodMetrics(reqUser, classIds = [], orgToday = '', prefetchedRows = null) {
    const idSet = new Set((Array.isArray(classIds) ? classIds : []).map((id) => toPublicId(id)).filter(Boolean));
    const rows = Array.isArray(prefetchedRows)
        ? prefetchedRows
        : await schoolDataService.getAccessibleClassEnrollmentPeriods(reqUser);
    const periodRows = Array.isArray(rows) ? rows : [];
    const today = String(orgToday || '').trim() || resolveOrgTodayFromContext({ orgToday });
    const map = new Map();

    periodRows.forEach((row) => {
        const classId = toPublicId(row?.classId);
        if (!classId) return;
        if (idSet.size && !idSet.has(classId)) return;
        const status = String(row?.status || '').trim().toLowerCase();
        const metrics = map.get(classId) || { openPeriodCount: 0, activePeriodCount: 0, totalPeriodCount: 0 };
        metrics.totalPeriodCount += 1;
        if (['draft', 'planned', 'to_be_confirmed', 'waiting_list', 'active'].includes(status)) metrics.openPeriodCount += 1;
        if (isActivePeriodOnDate(row, today)) metrics.activePeriodCount += 1;
        map.set(classId, metrics);
    });

    return map;
}

async function buildClassLifecycleContext(classData, reqUser, orgToday = '') {
    const classId = toPublicId(classData?.id);
    const metricsMap = await buildClassEnrollmentPeriodMetrics(reqUser, [classId], orgToday);
    const metrics = metricsMap.get(classId) || { openPeriodCount: 0, activePeriodCount: 0, totalPeriodCount: 0 };

    let previousClass = null;
    let nextClass = null;
    const previousClassId = toPublicId(classData?.previousClassId);
    const nextClassId = toPublicId(classData?.nextClassId);

    if (previousClassId) {
        try {
            previousClass = await schoolDataService.getDataById('classes', previousClassId, reqUser);
        } catch (_) { /* ignore */ }
    }
    if (nextClassId) {
        try {
            nextClass = await schoolDataService.getDataById('classes', nextClassId, reqUser);
        } catch (_) { /* ignore */ }
    }

    return {
        isRolling: String(classData?.registrationMode || '').trim().toLowerCase() === 'rolling',
        activePeriodCount: Number(metrics.activePeriodCount || 0),
        openPeriodCount: Number(metrics.openPeriodCount || 0),
        totalPeriodCount: Number(metrics.totalPeriodCount || 0),
        previousClass: previousClass ? { id: toPublicId(previousClass.id), title: String(previousClass.title || previousClass.id || '').trim() } : null,
        nextClass: nextClass ? { id: toPublicId(nextClass.id), title: String(nextClass.title || nextClass.id || '').trim() } : null
    };
}

function normalizeIncomingSessions(rawSessions = [], classId = '') {
    const sessions = Array.isArray(rawSessions) ? rawSessions : [];
    const normalized = sessions.map((session) => {
        const normalized = session && typeof session === 'object' ? { ...session } : {};
        if (!normalized.delivery || typeof normalized.delivery !== 'object') normalized.delivery = {};
        const resolvedDeliveredBy = cleanPersonId(
            normalized.delivery?.deliveredBy
            || normalized.deliveredBy
            || normalized.teacherId
            || normalized.instructorId
        );
        if (resolvedDeliveredBy) {
            normalized.delivery.deliveredBy = resolvedDeliveredBy;
        }
        const resolvedDeliveredByName = String(
            normalized.delivery?.deliveredByName
            || normalized.deliveredByName
            || normalized.teacherName
            || normalized.instructorName
            || normalized.delivery?.deliveredBy
            || ''
        ).trim();
        if (resolvedDeliveredByName) {
            normalized.delivery.deliveredByName = resolvedDeliveredByName;
        }
        normalized.delivery.coTeachers = sessionDeliveryTeamService.normalizeSessionCoTeachers(
            normalized.delivery?.coTeachers || normalized.coTeachers,
            { mainTeacherId: resolvedDeliveredBy || '' }
        );
        if (Array.isArray(normalized.roster)) {
            normalized.roster = normalized.roster.map((row) => ({ ...row, personId: cleanPersonId(row?.personId) }));
        }
        return normalized;
    });
    const classToken = toPublicId(classId);
    if (!classToken) return normalized;
    return sessionIdService.ensureClassSessionIds(classToken, normalized).sessions;
}

function resolveSessionTeacherId(sessionRow = {}, fallbackTeacherId = '') {
    return cleanPersonId(
        sessionRow?.delivery?.deliveredBy
        || sessionRow?.deliveredBy
        || sessionRow?.teacherId
        || sessionRow?.instructorId
        || fallbackTeacherId
    );
}

function resolveFallbackTeacherIdFromBody(body = {}) {
    const fromBody = cleanPersonId(body?.defaultTeacherId || body?.primaryTeacherId || body?.instructorId);
    if (fromBody) return fromBody;
    const parsedInstructors = parseData(body?.instructors);
    if (Array.isArray(parsedInstructors) && parsedInstructors.length) {
        const firstInstructorId = cleanPersonId(parsedInstructors[0]?.personId);
        if (firstInstructorId) return firstInstructorId;
    }
    return '';
}

async function normalizeSessionMetadataTeacherInput(body = {}, { activeOrgId = '', reqUser } = {}) {
    if (body?.teacherId === undefined) return body;
    const teacherIdentityLookup = await sessionConflictDetectionService.buildTeacherIdentityLookup({ activeOrgId, reqUser });
    return {
        ...body,
        teacherId: sessionConflictDetectionService.resolveTeacherPersonId(body.teacherId, teacherIdentityLookup) || cleanPersonId(body.teacherId)
    };
}

function detectSessionConflicts(options = {}) {
    return sessionConflictDetectionService.detectSessionConflicts(options);
}

function normalizeTeacherAssignmentTarget(value, fallback = '') {
    const raw = String(value || '').trim();
    if (raw === 'all') return 'all';
    return sessionStatusPolicyService.normalizeStatusCode(raw) || sessionStatusPolicyService.normalizeStatusCode(fallback) || 'scheduled';
}

function sessionMatchesTeacherAssignmentCriteria(session = {}, criteria = {}) {
    const oldTeacherId = cleanPersonId(criteria.oldTeacherId || criteria.oldTeacher || '');
    const oldTeacherName = String(criteria.oldTeacherName || criteria.oldTeacher || '').trim();
    const currentTeacherId = cleanPersonId(session?.delivery?.deliveredBy || '');
    const currentTeacherName = String(session?.delivery?.deliveredByName || '').trim();
    const selectedSessionIds = new Set((Array.isArray(criteria.sessionIds) ? criteria.sessionIds : [])
        .map((id) => toPublicId(id))
        .filter(Boolean));

    if (selectedSessionIds.size) {
        const sid = toPublicId(session?.sessionId || session?.id);
        if (!sid || !selectedSessionIds.has(sid)) return false;
    } else {
        const teacherMatches = (oldTeacherId && currentTeacherId && idsEqual(currentTeacherId, oldTeacherId))
            || (oldTeacherName && currentTeacherName === oldTeacherName)
            || (!currentTeacherId && oldTeacherName && currentTeacherName === oldTeacherName);
        if (!teacherMatches) return false;
    }

    const target = normalizeTeacherAssignmentTarget(criteria.targetStatus, 'scheduled');
    const sessionStatus = sessionStatusPolicyService.normalizeStatusCode(session?.status) || sessionStatusPolicyService.normalizeStatusCode('scheduled');
    if (target !== 'all' && sessionStatus !== target) return false;
    if (!parseBoolean(criteria.includeLocked, false) && (session?.locked === true || String(session?.locked) === 'true')) return false;
    return true;
}

function summarizeImpactRows(rows = [], label = 'item', limit = 5, mapper = null) {
    const list = Array.isArray(rows) ? rows : [];
    return {
        label,
        count: list.length,
        samples: list.slice(0, limit).map((row) => (typeof mapper === 'function' ? mapper(row) : {
            id: toPublicId(row?.id || row?._id || row?.sessionId || ''),
            title: String(row?.title || row?.name || row?.status || '').trim()
        }))
    };
}

function rowReferencesAnySession(row = {}, refs = []) {
    if (!row || typeof row !== 'object') return false;
    const text = JSON.stringify(row);
    return refs.some((ref) => {
        const classId = String(ref?.classId || '').trim();
        const sessionId = String(ref?.sessionId || '').trim();
        if (!classId || !sessionId) return false;
        return text.includes(classId) && text.includes(sessionId);
    });
}

async function listImpactRows(entityType, repositoryName, reqUser) {
    try {
        const rows = await schoolDataService.fetchAllData(entityType, {}, reqUser);
        if (Array.isArray(rows)) return rows;
    } catch (_) { /* fallback below */ }
    try {
        const repo = schoolRepositories?.[repositoryName];
        if (repo && typeof repo.list === 'function') {
            const rows = await repo.list({ query: {}, scope: { canViewAll: true } });
            if (Array.isArray(rows)) return rows;
        }
    } catch (_) { /* no-op */ }
    return [];
}

async function previewTeacherAssignmentImpact(req, res) {
    try {
        const classId = toPublicId(req.params.classId || req.body.classId || '');
        if (!classId) throw new Error('Class id is required.');
        const { classData, activeOrgId } = await getClassByIdWithOrgCheck(classId, req.user, buildRouteAccessContext(req));
        const sessions = await schoolDataService.getClassSessions(classId, req.user);
        const criteria = {
            oldTeacher: req.body.oldTeacher || '',
            oldTeacherId: req.body.oldTeacherId || req.body.oldTeacher || '',
            oldTeacherName: req.body.oldTeacherName || '',
            newTeacherId: req.body.newTeacherId || '',
            newTeacherName: req.body.newTeacherName || '',
            targetStatus: req.body.targetStatus || 'scheduled',
            includeLocked: req.body.includeLocked,
            sessionIds: parseData(req.body.sessionIds) || []
        };

        const affectedSessions = (Array.isArray(sessions) ? sessions : [])
            .filter((session) => sessionMatchesTeacherAssignmentCriteria(session, criteria))
            .map((session) => ({
                classId,
                sessionId: toPublicId(session?.sessionId || session?.id),
                date: String(session?.date || '').trim(),
                startTime: String(session?.startTime || '').trim(),
                endTime: String(session?.endTime || '').trim(),
                status: sessionStatusPolicyService.normalizeStatusCode(session?.status) || String(session?.status || '').trim(),
                locked: session?.locked === true || String(session?.locked) === 'true',
                rosterCount: Array.isArray(session?.roster) ? session.roster.length : 0,
                gradebookCount: Array.isArray(session?.gradebook) ? session.gradebook.length : 0,
                coTeacherCount: sessionDeliveryTeamService.getSessionCoTeachers(session).length,
                hasAttendanceOrGradebook: Array.isArray(session?.roster) && session.roster.some((row) => (
                    String(row?.attendanceStatus || row?.attendance || row?.comment || row?.notes || '').trim()
                    || row?.classEffortPercent !== undefined
                    || row?.classParticipationPercent !== undefined
                ))
            }));

        const oldTeacherId = cleanPersonId(criteria.oldTeacherId || criteria.oldTeacher || '');
        const coTeacherMembershipSessions = (Array.isArray(sessions) ? sessions : [])
            .filter((session) => {
                if (!oldTeacherId) return false;
                if (sessionDeliveryTeamService.isPersonSessionMainTeacher(session, oldTeacherId)) return false;
                return sessionDeliveryTeamService.isPersonOnSessionDelivery(session, oldTeacherId);
            })
            .map((session) => ({
                classId,
                sessionId: toPublicId(session?.sessionId || session?.id),
                date: String(session?.date || '').trim(),
                startTime: String(session?.startTime || '').trim(),
                endTime: String(session?.endTime || '').trim(),
                roleLabel: sessionDeliveryTeamService.findCoTeacherEntry(session, oldTeacherId)?.roleLabel || 'Co-Teacher'
            }));

        const refs = affectedSessions.map((session) => ({ classId, sessionId: session.sessionId })).filter((ref) => ref.sessionId);
        const [timesheets, reportAssignments, reportInstances, cases, tasks] = await Promise.all([
            listImpactRows('timesheets', 'timesheets', req.user),
            listImpactRows('reportAssignments', 'reportAssignments', req.user),
            listImpactRows('reportInstances', 'reportInstances', req.user),
            listImpactRows('sessionStudentCases', 'sessionStudentCases', req.user),
            listImpactRows('tasks', 'tasks', req.user)
        ]);

        const newTeacherId = cleanPersonId(criteria.newTeacherId);
        const impactedAssignments = (Array.isArray(reportAssignments) ? reportAssignments : []).filter((row) => {
            if (activeOrgId && row?.orgId && !idsEqual(row.orgId, activeOrgId)) return false;
            const teacherIds = Array.isArray(row?.teacherIds) ? row.teacherIds.map((id) => cleanPersonId(id)).filter(Boolean) : [];
            const teacherMatch = oldTeacherId && teacherIds.some((id) => idsEqual(id, oldTeacherId));
            const sessionMatch = affectedSessions.some((session) => reportAssignmentSessionUtils.reportAssignmentMatchesSession(row, {
                classId,
                sessionId: session.sessionId,
                sessionDate: session.date
            }));
            return teacherMatch || sessionMatch;
        });
        const impactedCases = (Array.isArray(cases) ? cases : []).filter((row) => refs.some((ref) => idsEqual(row?.classId, ref.classId) && idsEqual(row?.sessionId, ref.sessionId)));
        const impactedTimesheets = (Array.isArray(timesheets) ? timesheets : []).filter((row) => {
            if (activeOrgId && row?.orgId && !idsEqual(row.orgId, activeOrgId)) return false;
            const teacherId = cleanPersonId(row?.teacherId || row?.personId || row?.ownerPersonId || '');
            const teacherMatch = oldTeacherId && (!teacherId || idsEqual(teacherId, oldTeacherId));
            return teacherMatch && rowReferencesAnySession(row, refs);
        });
        const impactedInstances = (Array.isArray(reportInstances) ? reportInstances : []).filter((row) => rowReferencesAnySession(row, refs)
            || impactedAssignments.some((assignment) => idsEqual(row?.assignmentId, assignment?.id)));
        const impactedTasks = (Array.isArray(tasks) ? tasks : []).filter((row) => rowReferencesAnySession(row, refs)
            || impactedCases.some((caseRow) => idsEqual(row?.sourceId, caseRow?.id)));
        const sessionsWithAttendanceOrGradebook = affectedSessions.filter((session) => session.hasAttendanceOrGradebook || session.rosterCount || session.gradebookCount);

        let leaveConflicts = [];
        if (newTeacherId && affectedSessions.length) {
            leaveConflicts = await leaveRequestService.findApprovedLeaveConflicts({
                orgId: activeOrgId || classData?.orgId || '',
                windows: affectedSessions
                    .filter((session) => session.date && session.startTime && session.endTime)
                    .map((session, index) => ({
                        sessionIndex: index,
                        personId: newTeacherId,
                        personName: String(criteria.newTeacherName || newTeacherId),
                        date: session.date,
                        startTime: session.startTime,
                        endTime: session.endTime
                    })),
                reqUser: req.user
            });
        }

        return res.json({
            status: 'success',
            message: 'Teacher assignment impact preview is ready.',
            impact: {
                classId,
                classTitle: String(classData?.title || classId).trim(),
                oldTeacherId,
                oldTeacherName: String(criteria.oldTeacherName || criteria.oldTeacher || oldTeacherId).trim(),
                newTeacherId,
                newTeacherName: String(criteria.newTeacherName || newTeacherId).trim(),
                affectedSessions,
                coTeacherMembershipSessions,
                summaries: {
                    timesheets: summarizeImpactRows(impactedTimesheets, 'timesheet', 5, (row) => ({
                        id: toPublicId(row?.id),
                        title: [row?.periodName || row?.periodId, row?.status].filter(Boolean).join(' | ')
                    })),
                    coTeacherMembership: summarizeImpactRows(coTeacherMembershipSessions, 'co-teacher session', 5, (row) => ({
                        id: toPublicId(row?.sessionId),
                        title: [row?.date, row?.startTime && row?.endTime ? `${row.startTime}-${row.endTime}` : '', row?.roleLabel].filter(Boolean).join(' | ')
                    })),
                    reportAssignments: summarizeImpactRows(impactedAssignments, 'report assignment', 5, (row) => ({
                        id: toPublicId(row?.id),
                        title: [row?.title || row?.templateId || 'Report assignment', row?.status].filter(Boolean).join(' | ')
                    })),
                    reportInstances: summarizeImpactRows(impactedInstances, 'report instance', 5, (row) => ({
                        id: toPublicId(row?.id),
                        title: [row?.title || row?.assignmentId || 'Report instance', row?.status].filter(Boolean).join(' | ')
                    })),
                    sessionCases: summarizeImpactRows(impactedCases, 'student case', 5, (row) => ({
                        id: toPublicId(row?.id),
                        title: [row?.summary || row?.category || 'Student case', row?.status].filter(Boolean).join(' | ')
                    })),
                    tasks: summarizeImpactRows(impactedTasks, 'task', 5, (row) => ({
                        id: toPublicId(row?.id),
                        title: [row?.title || row?.sourceType || 'Task', row?.status].filter(Boolean).join(' | ')
                    })),
                    attendanceGradebook: summarizeImpactRows(sessionsWithAttendanceOrGradebook, 'session with attendance/gradebook', 5, (row) => ({
                        id: row.sessionId,
                        title: `${row.date || ''} ${row.startTime || ''}-${row.endTime || ''}`.trim()
                    })),
                    newTeacherLeaveConflicts: summarizeImpactRows(leaveConflicts, 'approved leave conflict', 5, (row) => ({
                        id: toPublicId(row?.leaveRequestId),
                        title: `${row.date || ''} ${row.leaveLabel || ''}`.trim()
                    }))
                }
            }
        });
    } catch (error) {
        return res.status(400).json({ status: 'error', message: error.message });
    }
}

function buildConflictBlockingMessage(conflicts = []) {
    return sessionConflictDetectionService.buildConflictBlockingMessage(conflicts);
}

function collectRollingSessionDateViolations({
    registrationMode = 'term_based',
    cycleStartDate = '',
    cycleEndDate = '',
    sessions = []
} = {}) {
    const mode = String(registrationMode || '').trim().toLowerCase();
    if (mode !== 'rolling') return [];

    const normalizedStart = normalizeDateOnlyValue(cycleStartDate);
    const normalizedEnd = normalizeDateOnlyValue(cycleEndDate);
    const rows = Array.isArray(sessions) ? sessions : [];
    const violations = [];

    if (!normalizedStart) {
        violations.push({
            type: 'missing_cycle_start',
            message: 'Cycle Start Date is required for rolling classes before generating/saving sessions.'
        });
        return violations;
    }

    rows.forEach((row, index) => {
        const dateToken = String(row?.date || '').trim();
        if (!dateToken) return;
        const normalizedDate = normalizeDateOnlyValue(dateToken);
        if (!normalizedDate) {
            violations.push({
                type: 'invalid_session_date',
                index,
                date: dateToken,
                sessionId: String(row?.sessionId || '').trim()
            });
            return;
        }
        if (normalizedDate < normalizedStart || (normalizedEnd && normalizedDate > normalizedEnd)) {
            violations.push({
                type: 'out_of_cycle_window',
                index,
                date: normalizedDate,
                sessionId: String(row?.sessionId || '').trim()
            });
        }
    });

    return violations;
}

function assertRollingSessionsWithinCycleWindowOrThrow(input = {}) {
    const violations = collectRollingSessionDateViolations(input);
    if (!violations.length) return;

    const missingCycleStart = violations.find((row) => row.type === 'missing_cycle_start');
    if (missingCycleStart) {
        throw new Error(String(missingCycleStart.message || 'Cycle Start Date is required for rolling classes.'));
    }

    const invalidDateCount = violations.filter((row) => row.type === 'invalid_session_date').length;
    const outsideRows = violations.filter((row) => row.type === 'out_of_cycle_window');
    const outsideSample = outsideRows.slice(0, 5).map((row) => {
        const sid = String(row?.sessionId || '').trim();
        return sid ? `${row.date} (${sid})` : row.date;
    }).join(', ');
    const outsideSuffix = outsideRows.length > 5 ? ` (+${outsideRows.length - 5} more)` : '';
    const parts = [
        `Rolling class sessions must stay within cycle dates.`
    ];
    if (invalidDateCount > 0) {
        parts.push(`${invalidDateCount} session(s) have invalid date format.`);
    }
    if (outsideRows.length > 0) {
        parts.push(`Out-of-window session date(s): ${outsideSample}${outsideSuffix}.`);
    }
    throw new Error(parts.join(' '));
}

function resolveTermInstructionWindow(term = {}) {
    const start = normalizeDateOnlyValue(term?.classesStartDate) || normalizeDateOnlyValue(term?.startDate);
    const end = normalizeDateOnlyValue(term?.classesEndDate) || normalizeDateOnlyValue(term?.endDate);
    return {
        start,
        end,
        label: [term?.code || term?.termCode || term?.id, term?.name || term?.termName].filter(Boolean).join(' - ') || String(term?.id || 'Term')
    };
}

async function resolveTermBasedSessionWindowOrThrow(classData = {}, reqUser) {
    const allowedRows = Array.isArray(classData?.allowedProgramTerms) ? classData.allowedProgramTerms : [];
    const termIds = [...new Set(allowedRows.map((row) => toPublicId(row?.termId)).filter(Boolean))];
    if (!termIds.length) {
        throw new Error('Term-based classes require at least one allowed program-term row before sessions can be scheduled.');
    }

    const activeOrgId = toPublicId(classData?.orgId || getActiveOrgIdOrThrow(reqUser));
    const terms = await schoolDataService.fetchAllData('terms', {}, reqUser);
    const termMap = new Map((Array.isArray(terms) ? terms : []).map((term) => [toPublicId(term?.id), term]));
    const windows = termIds.map((termId) => {
        const term = termMap.get(termId);
        if (!term) throw new Error(`Selected term ${termId} is not accessible for session date validation.`);
        if (activeOrgId && term?.orgId && !idsEqual(term.orgId, activeOrgId)) {
            throw new Error(`Selected term ${termId} belongs to another organization.`);
        }
        const window = resolveTermInstructionWindow(term);
        if (!window.start || !window.end) {
            throw new Error(`Term ${window.label} needs start and end dates before sessions can be scheduled.`);
        }
        return { ...window, termId };
    });

    const startToken = windows.reduce((max, row) => (!max || row.start > max ? row.start : max), '');
    const endToken = windows.reduce((min, row) => (!min || row.end < min ? row.end : min), '');
    if (startToken && endToken && startToken > endToken) {
        throw new Error('Term-based class session window has no overlap across the selected allowed terms. Review the Program / terms tab.');
    }

    return {
        mode: 'term_based',
        startToken,
        endToken,
        termCount: windows.length
    };
}

async function assertClassSessionsWithinDateWindowOrThrow(classData = {}, sessions = [], reqUser) {
    const rows = Array.isArray(sessions) ? sessions : [];
    const hasSessionDates = rows.some((row) => String(row?.date || '').trim());
    const mode = String(classData?.registrationMode || 'term_based').trim().toLowerCase() === 'rolling' ? 'rolling' : 'term_based';

    if (mode === 'rolling') {
        assertRollingSessionsWithinCycleWindowOrThrow({
            registrationMode: classData?.registrationMode || 'term_based',
            cycleStartDate: classData?.cycleStartDate || '',
            cycleEndDate: classData?.cycleEndDate || '',
            sessions: rows
        });
        return;
    }

    if (!hasSessionDates) return;

    const window = await resolveTermBasedSessionWindowOrThrow(classData, reqUser);
    const violations = [];
    rows.forEach((row, index) => {
        const dateToken = String(row?.date || '').trim();
        if (!dateToken) return;
        const normalizedDate = normalizeDateOnlyValue(dateToken);
        if (!normalizedDate) {
            violations.push({
                type: 'invalid_session_date',
                index,
                date: dateToken,
                sessionId: String(row?.sessionId || '').trim()
            });
            return;
        }
        if (normalizedDate < window.startToken || normalizedDate > window.endToken) {
            violations.push({
                type: 'out_of_term_window',
                index,
                date: normalizedDate,
                sessionId: String(row?.sessionId || '').trim()
            });
        }
    });

    if (!violations.length) return;

    const invalidDateCount = violations.filter((row) => row.type === 'invalid_session_date').length;
    const outsideRows = violations.filter((row) => row.type === 'out_of_term_window');
    const outsideSample = outsideRows.slice(0, 5).map((row) => {
        const sid = String(row?.sessionId || '').trim();
        return sid ? `${row.date} (${sid})` : row.date;
    }).join(', ');
    const outsideSuffix = outsideRows.length > 5 ? ` (+${outsideRows.length - 5} more)` : '';
    const parts = [
        `Term-based class sessions must stay within the selected term instructional window (${window.startToken} to ${window.endToken}).`
    ];
    if (invalidDateCount > 0) {
        parts.push(`${invalidDateCount} session(s) have invalid date format.`);
    }
    if (outsideRows.length > 0) {
        parts.push(`Out-of-window session date(s): ${outsideSample}${outsideSuffix}.`);
    }
    throw new Error(parts.join(' '));
}

async function assertSessionManagerSessionWithinClassWindowOrThrow(classData = {}, session = {}, reqUser) {
    await assertClassSessionsWithinDateWindowOrThrow(classData, [session], reqUser);
}

function assertSessionManagerSessionWithinCycleWindowOrThrow(classData = {}, session = {}) {
    assertRollingSessionsWithinCycleWindowOrThrow({
        registrationMode: classData?.registrationMode || 'term_based',
        cycleStartDate: classData?.cycleStartDate || '',
        cycleEndDate: classData?.cycleEndDate || '',
        sessions: [session]
    });
}

function calculateSessionDurationHours(startTime = '', endTime = '', fallback = 0) {
    const start = normalizeClockTime(startTime);
    const end = normalizeClockTime(endTime);
    if (!start || !end || start >= end) {
        const fallbackNumber = Number(fallback);
        return Number.isFinite(fallbackNumber) && fallbackNumber > 0 ? Number(fallbackNumber.toFixed(2)) : 0;
    }
    const [sh, sm] = start.split(':').map(Number);
    const [eh, em] = end.split(':').map(Number);
    const minutes = ((eh * 60) + em) - ((sh * 60) + sm);
    return minutes > 0 ? Number((minutes / 60).toFixed(2)) : 0;
}

function sessionMetadataFieldsPresentInBody(body = {}) {
    return ['date', 'startTime', 'endTime', 'teacherId', 'teacherName', 'coTeachers'].some((key) => body[key] !== undefined);
}

function applyAdminSessionMetadataUpdate(session = {}, body = {}, canOverrideOrOptions = false) {
    const options = (canOverrideOrOptions && typeof canOverrideOrOptions === 'object')
        ? canOverrideOrOptions
        : { canOverride: canOverrideOrOptions === true };
    const canOverride = options.canOverride === true;
    const canManageCoTeachers = options.canManageCoTeachers === true || canOverride;
    const canToggleCoTeacherEdit = options.canToggleCoTeacherEdit === true || canManageCoTeachers;
    if (!sessionMetadataFieldsPresentInBody(body)) {
        return { changed: false };
    }
    const hasScheduleFields = ['date', 'startTime', 'endTime', 'teacherId', 'teacherName']
        .some((key) => body[key] !== undefined);
    if (hasScheduleFields && !canOverride) {
        return { changed: false };
    }
    const mayUpdateCoTeachers = body.coTeachers !== undefined && (canManageCoTeachers || canToggleCoTeacherEdit);
    if (!canOverride && !mayUpdateCoTeachers) {
        return { changed: false };
    }

    const priorDate = normalizeDateOnlyValue(session.date);
    const priorStart = normalizeClockTime(session.startTime);
    const priorEnd = normalizeClockTime(session.endTime);
    const priorTeacherId = cleanPersonId(session?.delivery?.deliveredBy);
    const priorTeacherName = String(session?.delivery?.deliveredByName || '').trim();
    const priorCoTeachers = sessionDeliveryTeamService.getSessionCoTeachers(session);
    const priorCoTeachersJson = JSON.stringify(priorCoTeachers);

    let date = priorDate;
    let startTime = priorStart;
    let endTime = priorEnd;
    let teacherId = priorTeacherId;
    let teacherName = priorTeacherName || priorTeacherId || '';

    if (canOverride) {
        date = body.date !== undefined ? normalizeDateOnlyValue(body.date) : priorDate;
        startTime = body.startTime !== undefined ? normalizeClockTime(body.startTime) : priorStart;
        endTime = body.endTime !== undefined ? normalizeClockTime(body.endTime) : priorEnd;
        if (!date) throw new Error('Session date is required.');
        if (!startTime || !endTime || startTime >= endTime) {
            throw new Error('Session start time must be before end time.');
        }

        teacherId = body.teacherId !== undefined
            ? cleanPersonId(body.teacherId)
            : priorTeacherId;
        teacherName = body.teacherName !== undefined
            ? String(body.teacherName || teacherId || '').trim().slice(0, 180)
            : (priorTeacherName || teacherId || '');

        session.date = date;
        session.startTime = startTime;
        session.endTime = endTime;
        session.durationHours = calculateSessionDurationHours(startTime, endTime, session.durationHours);
        if (!session.delivery || typeof session.delivery !== 'object') session.delivery = {};
        session.delivery.deliveredBy = teacherId;
        session.delivery.deliveredByName = teacherName;
    } else if (!session.delivery || typeof session.delivery !== 'object') {
        session.delivery = {};
    }

    const mainTeacherId = teacherId || cleanPersonId(session?.delivery?.deliveredBy) || '';
    if (canManageCoTeachers && body.coTeachers !== undefined) {
        const parsedCoTeachers = typeof body.coTeachers === 'string'
            ? (() => { try { return JSON.parse(body.coTeachers); } catch (_error) { return []; } })()
            : body.coTeachers;
        session.delivery.coTeachers = sessionDeliveryTeamService.normalizeSessionCoTeachers(parsedCoTeachers, {
            mainTeacherId
        });
    } else if (canToggleCoTeacherEdit && body.coTeachers !== undefined) {
        const parsedCoTeachers = typeof body.coTeachers === 'string'
            ? (() => { try { return JSON.parse(body.coTeachers); } catch (_error) { return []; } })()
            : body.coTeachers;
        const incomingById = new Map();
        (Array.isArray(parsedCoTeachers) ? parsedCoTeachers : []).forEach((row) => {
            const personId = cleanPersonId(row?.personId || row?.teacherId || row?.id);
            if (!personId) return;
            incomingById.set(personId, row?.canEdit === true);
        });
        session.delivery.coTeachers = sessionDeliveryTeamService.normalizeSessionCoTeachers(
            priorCoTeachers.map((row) => ({
                ...row,
                canEdit: incomingById.has(row.personId) ? incomingById.get(row.personId) === true : row.canEdit === true
            })),
            { mainTeacherId }
        );
    } else {
        session.delivery.coTeachers = sessionDeliveryTeamService.normalizeSessionCoTeachers(
            session.delivery.coTeachers,
            { mainTeacherId }
        );
    }

    const nextCoTeachersJson = JSON.stringify(sessionDeliveryTeamService.getSessionCoTeachers(session));
    const changed = date !== priorDate
        || startTime !== priorStart
        || endTime !== priorEnd
        || !idsEqual(teacherId, priorTeacherId)
        || teacherName !== priorTeacherName
        || nextCoTeachersJson !== priorCoTeachersJson;

    return { changed };
}

function generateMakeupSessionId(classId, existingSessions = []) {
    return sessionIdService.buildNextSessionId(classId, existingSessions);
}

function resetRosterForMakeup(roster = []) {
    return (Array.isArray(roster) ? roster : [])
        .map((row) => {
            const personId = cleanPersonId(row?.personId);
            if (!personId) return null;
            return {
                personId,
                attendance: 'present',
                lateMinutes: null,
                earlyLeaveMinutes: null,
                excuseRef: '',
                excuseAttachment: null,
                notes: '',
                comments: [],
                ...emptyConductPercents()
            };
        })
        .filter(Boolean);
}

function sumPeriodGradebookWeightsExcludingSession(sessions, sessionId, startDate, endDate) {
    let sum = 0;
    const start = String(startDate || '').trim();
    const end = String(endDate || '').trim();
    (Array.isArray(sessions) ? sessions : []).forEach((ses) => {
        if (idsEqual(ses?.sessionId, sessionId)) return;
        const date = String(ses?.date || '').trim();
        if (start && date < start) return;
        if (end && date > end) return;
        (Array.isArray(ses?.gradebooks) ? ses.gradebooks : []).forEach((gb) => {
            if (gb?.includeInGradeCalculation === false) return;
            const w = gradebookWeightService.resolveActivityWeight(gb);
            if (Number.isFinite(w) && w > 0) sum += w;
        });
    });
    return sum;
}

function resetGradebooksForMakeup(gradebooks = []) {
    return (Array.isArray(gradebooks) ? gradebooks : []).map((row, index) => {
        const { skills, skillFocus } = gradebookSkillCatalogService.normalizeGradebookActivitySkills(row);
        return {
            id: String(row?.id || `GB_${Date.now()}_${index}`).trim(),
            name: String(row?.name || '').trim(),
            skills,
            skillFocus,
            totalScore: Number(row?.totalScore || 0),
            weight: gradebookWeightService.resolveActivityWeight(row),
            activityContent: String(row?.activityContent || ''),
            includeInGradeCalculation: Boolean(row?.includeInGradeCalculation),
            scores: {},
            scoreComments: {}
        };
    });
}

async function assertCanCreateMakeupSession(req, classData, originalSession) {
    assertSessionScopeForRequest(req, classData, originalSession, 'manageSession');
}

function buildMakeupSession({
    originalSession,
    classId,
    input,
    reqUser,
    defaultStatus,
    allocationSummary,
    allocationProjection
}) {
    const now = new Date().toISOString();
    const date = normalizeDateOnlyValue(input?.date);
    const startTime = normalizeClockTime(input?.startTime || originalSession?.startTime);
    const endTime = normalizeClockTime(input?.endTime);
    if (!date) throw new Error('Make-up session date is required.');
    if (!startTime || !endTime || startTime >= endTime) throw new Error('Make-up session start time must be before end time.');

    const teacherId = cleanPersonId(input?.teacherId || originalSession?.delivery?.deliveredBy || '');
    const teacherName = String(input?.teacherName || originalSession?.delivery?.deliveredByName || teacherId || '').trim().slice(0, 180);
    const originalSessionId = toPublicId(originalSession?.sessionId || originalSession?.id);
    const originalDurationMinutes = Number(allocationSummary?.originalDurationMinutes || 0);
    const proposedDurationMinutes = Number(allocationProjection?.proposedDurationMinutes || 0);
    const makeupDurationHours = Number((proposedDurationMinutes / 60).toFixed(4));
    const makeupDurationPercent = originalDurationMinutes > 0
        ? Number(((proposedDurationMinutes / originalDurationMinutes) * 100).toFixed(2))
        : 0;
    const newSession = {
        sessionId: '',
        date,
        startTime,
        endTime,
        durationHours: makeupDurationHours,
        status: String(defaultStatus || 'scheduled').trim() || 'scheduled',
        notes: String(input?.notes || '').trim().slice(0, 2000),
        room: String(input?.room || originalSession?.room || '').trim().slice(0, 200),
        delivery: {
            ...(originalSession?.delivery && typeof originalSession.delivery === 'object' ? originalSession.delivery : {}),
            deliveredBy: teacherId,
            deliveredByName: teacherName,
            coTeachers: sessionDeliveryTeamService.normalizeSessionCoTeachers(
                originalSession?.delivery?.coTeachers,
                { mainTeacherId: teacherId || '' }
            )
        },
        roster: resetRosterForMakeup(originalSession?.roster),
        contentItems: normalizeSessionContentItems(originalSession?.contentItems || []),
        contentOrder: normalizeSessionContentOrder(originalSession?.contentOrder || []),
        gradebooks: resetGradebooksForMakeup(originalSession?.gradebooks || []),
        locked: false,
        makeup: {
            isMakeup: true,
            originalClassId: toPublicId(classId),
            originalSessionId,
            originalStatus: sessionStatusPolicyService.normalizeSessionStatus(originalSession?.status, originalSession?.notes),
            originalDurationHours: Number(allocationSummary?.originalDurationHours || 0),
            durationPercent: makeupDurationPercent,
            makeupDurationHours,
            allowedDurationPercent: Number(allocationSummary?.allowedDurationPercent || 100),
            allowedDurationHours: Number(allocationSummary?.allowedDurationHours || 0),
            allocatedDurationHours: Number(allocationProjection?.allocatedAfterHours || 0),
            remainingDurationHours: Number(allocationProjection?.remainingAfterHours || 0),
            createdAt: now,
            createdBy: toPublicId(reqUser?.id || reqUser?.username || ''),
            createdByPersonId: cleanPersonId(reqUser?.personId),
            reason: String(input?.reason || '').trim().slice(0, 1000)
        },
        audit: {
            createUser: toPublicId(reqUser?.id || reqUser?.username || ''),
            createDateTime: now,
            lastUpdateUser: toPublicId(reqUser?.id || reqUser?.username || ''),
            lastUpdateDateTime: now
        }
    };
    if (!newSession.notes) newSession.notes = `Make-up for session ${originalSessionId}`;
    return newSession;
}

function isMakeUpRequiredSessionByMap(statusMap, session = {}) {
    const resolved = sessionStatusPolicyService.resolveStatusDefinition(statusMap, {
        status: session?.status,
        notes: session?.notes
    });
    return resolved?.definition?.makeUpRequired === true;
}

function isMergedSessionRequiredSessionByMap(statusMap, session = {}) {
    const resolved = sessionStatusPolicyService.resolveStatusDefinition(statusMap, {
        status: session?.status,
        notes: session?.notes
    });
    return resolved?.definition?.mergedSessionRequired === true;
}

async function assertSessionInstructionalActiveForRequest(classId, sessionId, req) {
    const sessionDate = resolveSessionDateFromRequest(req);
    const result = await sessionDeliveryEscalatedAccessService.assertSessionInstructionalActive(req, {
        classId,
        sessionId,
        sessionDate
    });
    return {
        classData: result.classData,
        sessions: result.sessions,
        sessionIndex: result.sessionIndex,
        session: result.session,
        statusMap: result.statusMap,
        persistAccessContext: result.persistAccessContext
    };
}

function normalizePostedSkillIds(value) {
    const parsed = typeof value === 'string' ? parseData(value) : value;
    const source = Array.isArray(parsed) ? parsed : (parsed ? [parsed] : []);
    return [...new Set(source.map((entry) => normalizeSkillCode(entry)).filter(Boolean))];
}

async function resolveClassSkillIdsOrThrow(skillIds, activeOrgId, reqUser, options = {}) {
    const requested = normalizePostedSkillIds(skillIds);
    if (!requested.length) return [];
    const catalog = await skillCatalogService.loadOrgSkillCatalog(activeOrgId, reqUser?.id || 'SYSTEM', {
        includeInactive: true,
        allowFallback: false
    });
    const byCode = new Map(catalog.map((row) => [normalizeSkillCode(row?.code), row]));
    const preserveInactive = new Set(normalizePostedSkillIds(options?.preserveInactiveSkillIds));
    requested.forEach((code) => {
        const row = byCode.get(code);
        if (!row || !idsEqual(row.orgId, activeOrgId)) {
            throw new Error(`Selected skill "${code}" is not available in this organization.`);
        }
        if (row.active === false && !preserveInactive.has(code)) {
            throw new Error(`Selected skill "${row.label || code}" is inactive and cannot be newly assigned.`);
        }
    });
    return requested;
}

async function loadClassFormSkillCatalog(activeOrgId, reqUser, assignedSkillIds = []) {
    const assigned = new Set(normalizePostedSkillIds(assignedSkillIds));
    const catalog = await skillCatalogService.loadOrgSkillCatalog(activeOrgId, reqUser?.id || 'SYSTEM', {
        includeInactive: true,
        allowFallback: true
    });
    return catalog.filter((row) => row?.active !== false || assigned.has(normalizeSkillCode(row?.code)));
}

function collectSessionSkillCodes(session = {}) {
    const codes = new Set();
    (Array.isArray(session?.skillsCovered) ? session.skillsCovered : []).forEach((row) => {
        const code = normalizeSkillCode(row?.skillId || row?.id || row?.skill);
        if (code) codes.add(code);
    });
    (Array.isArray(session?.gradebooks) ? session.gradebooks : []).forEach((row) => {
        (Array.isArray(row?.skills) ? row.skills : []).forEach((value) => {
            const code = normalizeSkillCode(value);
            if (code) codes.add(code);
        });
    });
    return codes;
}

async function loadSessionSkillPolicy(classData, session, reqUser) {
    const orgId = classData?.orgId || getActiveOrgIdOrThrow(reqUser);
    const orgRows = await skillCatalogService.loadOrgSkillCatalog(orgId, reqUser?.id || 'SYSTEM', {
        includeInactive: true,
        allowFallback: true
    });
    const catalog = skillCatalogService.toGradebookSkillCatalog(orgRows);
    const catalogById = new Map(catalog.map((row) => [normalizeSkillCode(row.id), row]));
    const assignedIds = new Set(normalizePostedSkillIds(classData?.skillIds || []));
    const selectable = catalog
        .filter((row) => row.active !== false && assignedIds.has(normalizeSkillCode(row.id)))
        .map((row) => ({ ...row, selectable: true }));
    const selectableIds = new Set(selectable.map((row) => normalizeSkillCode(row.id)));
    const historicalIds = collectSessionSkillCodes(session);
    const renderCatalog = [...selectable];
    historicalIds.forEach((code) => {
        if (selectableIds.has(code)) return;
        const existingCoverage = (Array.isArray(session?.skillsCovered) ? session.skillsCovered : [])
            .find((row) => normalizeSkillCode(row?.skillId) === code);
        let catalogRow = catalogById.get(code);
        if (!catalogRow) {
            catalogRow = {
                id: code,
                label: String(existingCoverage?.skillLabel || existingCoverage?.label || code).trim(),
                kind: '',
                supportsTeachingOutline: false,
                active: false,
                sortOrder: 9999
            };
            catalog.push(catalogRow);
            catalogById.set(code, catalogRow);
        }
        renderCatalog.push({
            ...catalogRow,
            selectable: false,
            legacy: true
        });
    });
    return {
        orgId,
        catalog,
        catalogById,
        assignedIds,
        selectable,
        selectableIds,
        historicalIds,
        renderCatalog
    };
}

function parseSessionSkillsCoveredRows(raw) {
    if (typeof raw !== 'string') return Array.isArray(raw) ? raw : [];
    try {
        const parsed = JSON.parse(raw || '[]');
        return Array.isArray(parsed) ? parsed : [];
    } catch (_error) {
        throw new Error('Invalid skillsCovered payload.');
    }
}

function mergeHistoricalSessionSkills(incomingRaw, existingRows, selectableIds) {
    const incoming = parseSessionSkillsCoveredRows(incomingRaw);
    const existing = Array.isArray(existingRows) ? existingRows : [];
    const existingHistoricalById = new Map(
        existing
            .map((row) => [normalizeSkillCode(row?.skillId || row?.id || row?.skill), row])
            .filter(([code]) => code && !selectableIds.has(code))
    );
    const mergedById = new Map();
    incoming.forEach((row) => {
        const code = normalizeSkillCode(row?.skillId || row?.id || row?.skill);
        if (!code) return;
        if (!selectableIds.has(code) && !existingHistoricalById.has(code)) {
            throw new Error(`Skill "${code}" is not assigned and active for this class.`);
        }
        mergedById.set(code, existingHistoricalById.get(code) || row);
    });
    existingHistoricalById.forEach((row, code) => {
        if (!mergedById.has(code)) mergedById.set(code, row);
    });
    return [...mergedById.values()];
}

function mergeHistoricalGradebookSkills(incomingGradebook, existingGradebook, selectableIds) {
    const existingSkills = new Set(
        (Array.isArray(existingGradebook?.skills) ? existingGradebook.skills : [])
            .map((value) => normalizeSkillCode(value))
            .filter(Boolean)
    );
    const historical = new Set([...existingSkills].filter((code) => !selectableIds.has(code)));
    const requested = (Array.isArray(incomingGradebook?.skills) ? incomingGradebook.skills : [])
        .map((value) => normalizeSkillCode(value))
        .filter(Boolean);
    requested.forEach((code) => {
        if (!selectableIds.has(code) && !historical.has(code)) {
            throw new Error(`Skill "${code}" is not assigned and active for this class.`);
        }
    });
    return [...new Set([...requested.filter((code) => selectableIds.has(code)), ...historical])];
}

function buildClassFromBody(body, reqUserId, isNew = false, activeOrgId = '', existingRecord = null) {
  const now = new Date().toISOString();
  const curriculum = normalizeCurriculum(parseData(body.curriculum) || { subjects: [], totalHours: 0 });
  const pricing = normalizeClassPricing(parseData(body.pricing) || { feeRules: [] });
  const billingMode = normalizeClassBillingMode(body.billingMode);
  const postingTemplates = normalizePostingPolicyRows(parseData(body.postingTemplates) || []);
  const schedule = parseData(body.schedule) || { current: {}, history: [] };
  const instructors = parseData(body.instructors) || [];
  const enrollment = parseData(body.enrollment) || { maxCapacity: 30, students: [] };
  const allowedProgramTerms = parseData(body.allowedProgramTerms) || [];
  const deliveryDepartmentId = String(body.deliveryDepartmentId || '').trim();
  const deliveryDepartmentName = String(body.deliveryDepartmentName || '').trim();
  const hasBodyField = (field) => Object.prototype.hasOwnProperty.call(body || {}, field);
  const fromBodyOrExisting = (field, fallback = '') => {
      if (hasBodyField(field)) return body[field];
      if (existingRecord && Object.prototype.hasOwnProperty.call(existingRecord, field)) return existingRecord[field];
      return fallback;
  };
  const registrationMode = normalizeClassRegistrationMode(fromBodyOrExisting('registrationMode', 'term_based'), existingRecord?.registrationMode || 'term_based');
  const evaluation = normalizeEvaluationForRegistrationMode(
      parseData(body.evaluation) || { passingScore: 60, weights: {} },
      registrationMode
  );
  const enabledAttendanceStatuses = attendanceMatrixMetricsService.normalizeEnabledAttendanceStatuses(
      parseData(body.enabledAttendanceStatuses) != null
          ? parseData(body.enabledAttendanceStatuses)
          : (hasBodyField('enabledAttendanceStatuses')
              ? body.enabledAttendanceStatuses
              : (existingRecord?.enabledAttendanceStatuses || null))
  );
  const cycleGroupId = String(fromBodyOrExisting('cycleGroupId', '') || '').trim();
  const cycleStartDate = normalizeDateOnlyOrEmpty(fromBodyOrExisting('cycleStartDate', ''));
  const cycleEndDate = normalizeDateOnlyOrEmpty(fromBodyOrExisting('cycleEndDate', ''));
  if (cycleStartDate && cycleEndDate && cycleEndDate < cycleStartDate) {
    throw new Error('Cycle end date cannot be before cycle start date.');
  }
  const rawIsClosedForNewEnrollment = fromBodyOrExisting('isClosedForNewEnrollment', false);
  const isClosedForNewEnrollment = rawIsClosedForNewEnrollment === true || String(rawIsClosedForNewEnrollment).trim().toLowerCase() === 'true';
  const previousEnforceEnrollmentSessionCount = existingRecord?.enforceEnrollmentSessionCount === true
    || String(existingRecord?.enforceEnrollmentSessionCount || '').trim().toLowerCase() === 'true';
  const enforceEnrollmentSessionCount = isNew ? false : previousEnforceEnrollmentSessionCount;
  const previousClassId = String(fromBodyOrExisting('previousClassId', '') || '').trim();
  const nextClassId = String(fromBodyOrExisting('nextClassId', '') || '').trim();
  const parsedCycleNo = Number.parseInt(String(fromBodyOrExisting('cycleNo', existingRecord?.cycleNo || '') || '').trim(), 10);
  const cycleNo = Number.isFinite(parsedCycleNo) && parsedCycleNo > 0 ? parsedCycleNo : 1;
  const skillIds = hasBodyField('skillIds')
      ? normalizePostedSkillIds(body.skillIds)
      : normalizePostedSkillIds(existingRecord?.skillIds || []);

  if (isNew && Array.isArray(instructors)) {
      instructors.forEach(inst => { inst.status = 'active'; inst.assignedAt = now; inst.unassignedAt = null; });
  }

  return {
    orgId: String(activeOrgId || '').trim(),
    deliveryDepartmentId,
    deliveryDepartmentName,
    title: (body.title || '').trim(),
    status: (body.status || 'active'),
    registrationMode,
    cycleGroupId,
    cycleStartDate,
    cycleEndDate,
    isClosedForNewEnrollment,
    enforceEnrollmentSessionCount,
    previousClassId,
    nextClassId,
    cycleNo,
    billingMode,
    credits: normalizeCredits(body.credits),
    skillIds,
    allowedProgramTerms,
    statusHistory: isNew ? [{ status: (body.status || 'active'), date: now, updatedBy: reqUserId, reason: 'Initial creation' }] : [],
    curriculum, pricing, postingTemplates, schedule, instructors, enrollment, evaluation,
    enabledAttendanceStatuses,
    audit: { lastUpdateUser: reqUserId, lastUpdateDateTime: now }
  };
}

function validateChargeablePostingTemplatesOrThrow(rowsInput) {
    const rows = Array.isArray(rowsInput) ? rowsInput : [];
    if (!rows.length) {
        throw new Error('At least one Posting Policy is required when Class Billing Mode is Chargeable.');
    }
    const allRow = rows.find((row) => String(row?.feeCategory || '').trim() === ALL_FEE_CATEGORIES_KEY);
    if (!allRow) {
        throw new Error('Missing All Categories Posting Policy. Add it as the fallback for Chargeable classes.');
    }
    const missingTemplate = rows.find((row) => !String(row?.transactionDefinitionId || '').trim());
    if (missingTemplate) {
        const category = String(missingTemplate?.feeCategory || ALL_FEE_CATEGORIES_LABEL).trim() || ALL_FEE_CATEGORIES_LABEL;
        throw new Error(`Posting Policy for ${category} requires a Transaction Template.`);
    }
}

async function assertClassCurriculumSubjectsInProgramScopeForClass(classItem, reqUser) {
    const programIds = programSubjectScopeService.collectProgramIdsFromAllowedProgramTerms(classItem?.allowedProgramTerms);
    const programs = programIds.length
        ? await programSubjectScopeService.resolveProgramsForProgramIds(programIds, reqUser)
        : [];
    programSubjectScopeService.assertClassCurriculumSubjectsInProgramScope(classItem, programs, {
        requireProgramsWhenSubjects: true
    });
}

async function resolveAllowedProgramTermsOrThrow(rows, activeOrgId, reqUser, options = {}) {
    const requestedRows = Array.isArray(rows) ? rows : [];
    if (!requestedRows.length) return [];

    const registrationMode = String(options.registrationMode || 'term_based').trim().toLowerCase();
    const allowProgramOnlyRows = registrationMode === 'rolling';

    const [programs, terms] = await Promise.all([
        schoolDataService.fetchAllData('programs', {}, reqUser),
        schoolDataService.fetchAllData('terms', {}, reqUser)
    ]);

    const programMap = new Map(programs.map((program) => [toPublicId(program.id), program]));
    const termMap = new Map(terms.map((term) => [toPublicId(term.id), term]));
    const pairSet = new Set();

    return requestedRows.map((row, index) => {
        const programId = toPublicId(row?.programId);
        const termId = toPublicId(row?.termId);
        if (!programId) throw new Error('Each program row requires a selected program.');
        if (!termId && !allowProgramOnlyRows) {
            throw new Error('Each class eligibility row requires both program and term for term-based classes.');
        }

        const pairKey = termId ? `${programId}::${termId}` : `${programId}::__program_only__`;
        if (pairSet.has(pairKey)) throw new Error(`Duplicate class eligibility pair detected: ${programId} / ${termId || '(program only)'}`);
        pairSet.add(pairKey);

        const program = programMap.get(programId);
        if (!program) throw new Error(`Selected program ${programId} is not accessible.`);
        if (!idsEqual(program.orgId, activeOrgId)) {
            throw new Error(`Selected program ${programId} belongs to another organization.`);
        }

        if (!termId) {
            return {
                programId,
                termId: '',
                order: Number(row?.order || (index + 1)),
                programCode: String(program.code || row?.programCode || '').trim().toUpperCase(),
                programName: String(program.name || row?.programName || programId).trim(),
                termCode: String(row?.termCode || '').trim().toUpperCase(),
                termName: String(row?.termName || '').trim(),
                notes: String(row?.notes || '').trim()
            };
        }

        const term = termMap.get(termId);
        if (!term) throw new Error(`Selected term ${termId} is not accessible.`);
        if (!idsEqual(term.orgId, activeOrgId)) {
            throw new Error(`Selected term ${termId} belongs to another organization.`);
        }

        const allowedOnProgram = Array.isArray(program.terms)
            ? program.terms.find((entry) => idsEqual(entry?.termId, termId))
            : null;
        if (!allowedOnProgram) {
            throw new Error(`Term ${termId} is not assigned to program ${program.name || programId}.`);
        }

        return {
            programId,
            termId,
            order: Number(row?.order || (index + 1)),
            programCode: String(program.code || row?.programCode || '').trim().toUpperCase(),
            programName: String(program.name || row?.programName || programId).trim(),
            termCode: String(allowedOnProgram.termCode || term.code || row?.termCode || '').trim().toUpperCase(),
            termName: String(allowedOnProgram.termName || term.name || row?.termName || termId).trim(),
            startDate: String(term.startDate || row?.startDate || '').trim(),
            endDate: String(term.endDate || row?.endDate || '').trim(),
            classesStartDate: String(term.classesStartDate || row?.classesStartDate || '').trim(),
            classesEndDate: String(term.classesEndDate || row?.classesEndDate || '').trim(),
            notes: String(row?.notes || '').trim()
        };
    }).sort((a, b) => a.order - b.order).map((item, index) => ({ ...item, order: index + 1 }));
}

function assertRollingClassHasAllowedProgramOrThrow(classPayload) {
    const mode = String(classPayload?.registrationMode || '').trim().toLowerCase();
    if (mode !== 'rolling') return;
    const rows = Array.isArray(classPayload?.allowedProgramTerms) ? classPayload.allowedProgramTerms : [];
    const hasProgram = rows.some((r) => toPublicId(r?.programId));
    if (!hasProgram) {
        throw new Error('Rolling classes require at least one program on the Program Terms tab. Add a program without a term, or a full program–term pair. This is required for academic ledger and enrollment defaults.');
    }
}

async function resolveDeliveryDepartmentFromBody(body, reqUser) {
    const deliveryDepartmentId = String(body.deliveryDepartmentId || '').trim();
    if (!deliveryDepartmentId) throw new Error('Delivery Department is required.');

    const dept = await schoolDataService.getDataById('departments', deliveryDepartmentId, reqUser);
    if (!dept) throw new Error('Selected Delivery Department was not found.');

    return {
        deliveryDepartmentId: toPublicId(dept.id),
        deliveryDepartmentName: `${dept.code || ''} ${dept.name || ''}`.trim() || toPublicId(dept.id)
    };
}

async function listClasses(req, res) {
  try {
    let query = await buildDataServiceQuery(req.query);
    const searchDefaultKeyword = settingService.getValue('app', 'searchDefaultKeyword') || 'aaa';
    if(query.q===searchDefaultKeyword) query={};
    const canCreateClasses = await canCreateOrgScopedItem(req.user, { scopeLabel: 'classes' });

    const paged = await schoolDataService.fetchDataPaged('classes', query, req.user, buildRouteAccessContext(req));
    const classes = paged.rows;
    const orgs = await dataService.fetchData('organizations', {}, req.user);
    const classIds = (Array.isArray(classes) ? classes : []).map((row) => toPublicId(row?.id)).filter(Boolean);
    const accessiblePeriods = await schoolDataService.getAccessibleClassEnrollmentPeriods(req.user);
    const periodRows = Array.isArray(accessiblePeriods) ? accessiblePeriods : [];
    const periodMetricsMap = await buildClassEnrollmentPeriodMetrics(req.user, classIds, resolveOrgTodayFromRequest(req), periodRows);
    const recentStudentLabels = await buildCapacityOneRecentStudentLabels(classes, periodRows, req.user);
    const searchableFields = await inferSearchableFields(classes, { exclude: ['audit', 'attachments'] });
    const classTitleMap = new Map((Array.isArray(classes) ? classes : []).map((row) => [toPublicId(row?.id), String(row?.title || '').trim()]));

    const enriched = classes.map(c => {
        const org = orgs.find((o) => idsEqual(o.id, c.orgId));
        const classId = toPublicId(c?.id);
        const metrics = periodMetricsMap.get(classId) || { activePeriodCount: 0, openPeriodCount: 0 };
        const previousClassId = toPublicId(c?.previousClassId);
        const nextClassId = toPublicId(c?.nextClassId);
        return {
            ...c,
            orgName: org ? org.identity?.displayName || org.name : `Unknown Org (#${c.orgId})`,
            activePeriodCount: Number(metrics.activePeriodCount || 0),
            openPeriodCount: Number(metrics.openPeriodCount || 0),
            previousClassTitle: previousClassId ? (classTitleMap.get(previousClassId) || previousClassId) : '',
            nextClassTitle: nextClassId ? (classTitleMap.get(nextClassId) || nextClassId) : '',
            recentStudentsLabel: recentStudentLabels.get(classId) || ''
        };
    });

    const data = enriched;
    const pagination = paged.pagination;

    if (isAjax(req)) return res.json({ status: 'success', results: data, pagination });

    res.render('school/class/classes', {
      title: 'Class Management', 
      tableName: 'Classes_Management',
      data, searchableFields, 
      newUrl: 'school/classes', 
      newLabel: canCreateClasses ? 'Add Class' : null,
      includeModal: true,
      includeModal_Table: true,
      includeModal_FileImport: true,
      includeClassCreateFromTemplateModal: canCreateClasses,
      print: true,
      pagination,
      filters: req.query,
      user: req.user,
      actionStateId: req.actionStateId
    });
  } catch (error) {
    if (isAjax(req)) return res.status(500).json({ status: 'error', error, message: error.message });
    res.status(500).render('error', { title: 'Error', error, message: error.message, user: req.user });
  }
}

async function showAddForm(req, res) {
  try {
    await assertCreateOrgContextOrThrow(req.user);
    const activeOrgId = getActiveOrgIdOrThrow(req.user);
    const subjects = await schoolDataService.fetchAllData('subjects', {}, req.user);
    const { sessionStatusMeta, selectableSessionStatusMeta } = await getSessionStatusMetaBundleForUser(activeOrgId, req.user);
    const skillCatalog = await loadClassFormSkillCatalog(activeOrgId, req.user);
    const subjectFeeCatalog = subjects.map((subject) => ({
      id: String(subject.id || ''),
      code: String(subject.code || '').trim(),
      title: String(subject.title || '').trim(),
      credits: normalizeCredits(subject?.configuration?.credits),
      feeRules: Array.isArray(subject.feeRules) ? subject.feeRules : []
    }));
    res.render('school/class/classForm', {
      title: 'Add Class', classData: null, includeModal: true, user: req.user,
      orgToday: resolveOrgTodayFromRequest(req),
      lifecycleContext: {},
      feeCategories: getFeeCategories({ includeAll: false }),
      allFeeCategoryKey: ALL_FEE_CATEGORIES_KEY,
      allFeeCategoryLabel: ALL_FEE_CATEGORIES_LABEL,
      sessionStatusMeta,
      selectableSessionStatusMeta,
      defaultSessionStatusCode: resolveDefaultSessionStatusCode(sessionStatusMeta),
      skillCatalog,
      subjectFeeCatalog,
      actionStateId: req.actionStateId
    });
  } catch (error) {
    res.status(500).render('error', { title: 'Error', error, message: error.message, user: req.user });
  }
}

async function showAddWizardForm(req, res) {
  try {
    await assertCreateOrgContextOrThrow(req.user);
    const activeOrgId = getActiveOrgIdOrThrow(req.user);
    const subjects = await schoolDataService.fetchAllData('subjects', {}, req.user);
    const { sessionStatusMeta, selectableSessionStatusMeta } = await getSessionStatusMetaBundleForUser(activeOrgId, req.user);
    const skillCatalog = await loadClassFormSkillCatalog(activeOrgId, req.user);
    const subjectFeeCatalog = subjects.map((subject) => ({
      id: String(subject.id || ''),
      code: String(subject.code || '').trim(),
      title: String(subject.title || '').trim(),
      credits: normalizeCredits(subject?.configuration?.credits),
      feeRules: Array.isArray(subject.feeRules) ? subject.feeRules : []
    }));
    res.render('school/class/classWizardForm', {
      title: 'Class Setup Wizard',
      classData: null,
      includeModal: true,
      user: req.user,
      feeCategories: getFeeCategories({ includeAll: false }),
      allFeeCategoryKey: ALL_FEE_CATEGORIES_KEY,
      allFeeCategoryLabel: ALL_FEE_CATEGORIES_LABEL,
      sessionStatusMeta,
      selectableSessionStatusMeta,
      defaultSessionStatusCode: resolveDefaultSessionStatusCode(sessionStatusMeta),
      skillCatalog,
      subjectFeeCatalog,
      actionStateId: req.actionStateId
    });
  } catch (error) {
    res.status(500).render('error', { title: 'Error', error, message: error.message, user: req.user });
  }
}

async function showEditForm(req, res) {
  try {
    const { classData } = await getClassByIdWithOrgCheck(req.params.id, req.user, buildRouteAccessContext(req));
    const lifecycleContext = await buildClassLifecycleContext(classData, req.user, resolveOrgTodayFromRequest(req));
    const { sessionStatusMeta, selectableSessionStatusMeta } = await getSessionStatusMetaBundleForUser(
      classData?.orgId || getActiveOrgIdOrThrow(req.user),
      req.user
    );
    const subjects = await schoolDataService.fetchAllData('subjects', {}, req.user);
    const skillCatalog = await loadClassFormSkillCatalog(classData?.orgId || getActiveOrgIdOrThrow(req.user), req.user, classData?.skillIds);
    const subjectFeeCatalog = subjects.map((subject) => ({
      id: String(subject.id || ''),
      code: String(subject.code || '').trim(),
      title: String(subject.title || '').trim(),
      credits: normalizeCredits(subject?.configuration?.credits),
      feeRules: Array.isArray(subject.feeRules) ? subject.feeRules : []
    }));

    // Data Service handles all file logic now!
    let sessionsData = normalizeClassSessionsForForm(
        await schoolDataService.getClassSessions(req.params.id, req.user)
    );

    if (classData.instructors) {
        classData.instructors.forEach(inst => {
            inst.personId = cleanPersonId(inst.personId);
        });
    }
    if (classData.enrollment?.students) {
        classData.enrollment.students.forEach(stu => {
            stu.personId = cleanPersonId(stu.personId);
        });
    }
    if (sessionsData) {
        sessionsData.forEach(s => {
            if (Array.isArray(s.roster)) {
                s.roster.forEach(r => { r.personId = cleanPersonId(r.personId); });
            }
            if (s.delivery?.deliveredBy) s.delivery.deliveredBy = cleanPersonId(s.delivery.deliveredBy);
            if (s.delivery) {
                s.delivery.coTeachers = sessionDeliveryTeamService.normalizeSessionCoTeachers(
                    s.delivery.coTeachers,
                    { mainTeacherId: s.delivery.deliveredBy || '' }
                );
            }
        });
    }

    const canonicalTeachers = await schoolPersonAccessService.applyCanonicalTeacherNamesToClassSessions({
        classData,
        sessions: sessionsData,
        reqUser: req.user,
        fillMissingTeacher: true
    });
    sessionsData = canonicalTeachers.sessions;
    if (Array.isArray(canonicalTeachers.instructors) && canonicalTeachers.instructors.length) {
        classData.instructors = canonicalTeachers.instructors;
    }

    const canAccessRollingEnrollmentPage = await schoolRollingEnrollmentAccessService.canAccessRollingEnrollment(req.user);

    res.render('school/class/classForm', {
      title: 'Edit Class', 
      classData, 
      lifecycleContext,
      orgToday: resolveOrgTodayFromRequest(req),
      sessionsData, 
      includeModal: true, 
      feeCategories: getFeeCategories({ includeAll: false }),
      allFeeCategoryKey: ALL_FEE_CATEGORIES_KEY,
      allFeeCategoryLabel: ALL_FEE_CATEGORIES_LABEL,
      sessionStatusMeta,
      selectableSessionStatusMeta,
      defaultSessionStatusCode: resolveDefaultSessionStatusCode(sessionStatusMeta),
      skillCatalog,
      subjectFeeCatalog,
      user: req.user,
      canAccessRollingEnrollment: canAccessRollingEnrollmentPage,
      actionStateId: req.actionStateId
    });
  } catch (error) {
    res.status(500).render('error', { title: 'Error', error, message: error.message, user: req.user });
  }
}

async function showEditWizardForm(req, res) {
  try {
    const { classData } = await getClassByIdWithOrgCheck(req.params.id, req.user, buildRouteAccessContext(req));
    const lifecycleContext = await buildClassLifecycleContext(classData, req.user, resolveOrgTodayFromRequest(req));
    const { sessionStatusMeta, selectableSessionStatusMeta } = await getSessionStatusMetaBundleForUser(
      classData?.orgId || getActiveOrgIdOrThrow(req.user),
      req.user
    );
    const subjects = await schoolDataService.fetchAllData('subjects', {}, req.user);
    const skillCatalog = await loadClassFormSkillCatalog(classData?.orgId || getActiveOrgIdOrThrow(req.user), req.user, classData?.skillIds);
    const subjectFeeCatalog = subjects.map((subject) => ({
      id: String(subject.id || ''),
      code: String(subject.code || '').trim(),
      title: String(subject.title || '').trim(),
      credits: normalizeCredits(subject?.configuration?.credits),
      feeRules: Array.isArray(subject.feeRules) ? subject.feeRules : []
    }));

    const sessionsData = normalizeClassSessionsForForm(
        await schoolDataService.getClassSessions(req.params.id, req.user)
    );

    if (classData.instructors) {
        classData.instructors.forEach(inst => {
            inst.personId = cleanPersonId(inst.personId);
        });
    }
    if (classData.enrollment?.students) {
        classData.enrollment.students.forEach(stu => {
            stu.personId = cleanPersonId(stu.personId);
        });
    }
    if (sessionsData) {
        sessionsData.forEach(s => {
            if (Array.isArray(s.roster)) {
                s.roster.forEach(r => { r.personId = cleanPersonId(r.personId); });
            }
            if (s.delivery?.deliveredBy) s.delivery.deliveredBy = cleanPersonId(s.delivery.deliveredBy);
            if (s.delivery) {
                s.delivery.coTeachers = sessionDeliveryTeamService.normalizeSessionCoTeachers(
                    s.delivery.coTeachers,
                    { mainTeacherId: s.delivery.deliveredBy || '' }
                );
            }
        });
    }

    res.render('school/class/classWizardForm', {
      title: 'Class Setup Wizard',
      classData,
      lifecycleContext,
      sessionsData,
      includeModal: true,
      feeCategories: getFeeCategories({ includeAll: false }),
      allFeeCategoryKey: ALL_FEE_CATEGORIES_KEY,
      allFeeCategoryLabel: ALL_FEE_CATEGORIES_LABEL,
      sessionStatusMeta,
      selectableSessionStatusMeta,
      defaultSessionStatusCode: resolveDefaultSessionStatusCode(sessionStatusMeta),
      skillCatalog,
      subjectFeeCatalog,
      user: req.user,
      actionStateId: req.actionStateId
    });
  } catch (error) {
    res.status(500).render('error', { title: 'Error', error, message: error.message, user: req.user });
  }
}

async function getClassTemplate(req, res) {
  try {
    const sourceClassId = String(req.params.id || '').trim();
    if (!sourceClassId) throw new Error('Class id is required.');

    const { classData } = await getClassByIdWithOrgCheck(sourceClassId, req.user, buildRouteAccessContext(req));

    const template = {
      id: String(classData.id || ''),
      title: String(classData.title || '').trim(),
      status: String(classData.status || 'draft').trim().toLowerCase() || 'draft',
      registrationMode: getClassRegistrationModeKey(classData),
      billingMode: normalizeClassBillingMode(classData.billingMode),
      credits: normalizeCredits(classData.credits),
      deliveryDepartmentId: String(classData.deliveryDepartmentId || '').trim(),
      deliveryDepartmentName: String(classData.deliveryDepartmentName || '').trim(),
      skillIds: normalizePostedSkillIds(classData.skillIds || []),
      curriculum: {
        subjects: Array.isArray(classData?.curriculum?.subjects)
          ? classData.curriculum.subjects.map((subject) => ({
            subjectId: String(subject?.subjectId || '').trim(),
            code: String(subject?.code || subject?.subjectId || '').trim(),
            name: String(subject?.name || '').trim(),
            allocatedHours: Number(subject?.allocatedHours || 0),
            weight: normalizeWeight(subject?.weight)
          })).filter((subject) => subject.subjectId)
          : [],
        totalHours: Number(classData?.curriculum?.totalHours || 0)
      },
      pricing: normalizeClassPricing(classData.pricing || { mode: 'auto', feeRules: [] }),
      postingTemplates: normalizePostingPolicyRows(classData.postingTemplates || []),
      allowedProgramTerms: Array.isArray(classData.allowedProgramTerms)
        ? classData.allowedProgramTerms.map((row, index) => ({
          programId: String(row?.programId || '').trim(),
          termId: String(row?.termId || '').trim(),
          order: Number(row?.order || (index + 1)),
          programCode: String(row?.programCode || '').trim().toUpperCase(),
          programName: String(row?.programName || '').trim(),
          termCode: String(row?.termCode || '').trim().toUpperCase(),
          termName: String(row?.termName || '').trim(),
          notes: String(row?.notes || '').trim()
        })).filter((row) => row.programId && (String(classData.registrationMode || '').trim().toLowerCase() === 'rolling' || row.termId))
        : [],
      enrollment: {
        maxCapacity: Number(classData?.enrollment?.maxCapacity || 30)
      },
      evaluation: normalizeEvaluationForRegistrationMode(
        {
          passingScore: Number(classData?.evaluation?.passingScore || 60),
          weights: {
            attendance: Number(classData?.evaluation?.weights?.attendance || 0),
            assignments: Number(classData?.evaluation?.weights?.assignments || 0),
            midterm: Number(classData?.evaluation?.weights?.midterm || 0),
            finalExam: Number(classData?.evaluation?.weights?.finalExam || 0)
          }
        },
        classData?.registrationMode || 'term_based'
      ),
      enabledAttendanceStatuses: attendanceMatrixMetricsService.resolveEnabledAttendanceStatuses(classData),
      // Intentionally do not copy session ledger from source class.
      // New class sessions must be generated/rebuilt for the new lifecycle.
      sessions: []
    };

    return res.json({ status: 'success', template });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message });
  }
}

async function addClass(req, res) {
  let guardKey = '';
  try {
    const activeOrgId = await assertCreateOrgContextOrThrow(req.user);
    guardKey = idempotencyGuardService.createGuardKey([
        'class_add',
        String(activeOrgId || '').trim(),
        req.body || {}
    ]);
    const guardResult = idempotencyGuardService.beginGuard({
        key: guardKey,
        runningTtlMs: 180000,
        replayTtlMs: 15000
    });
    if (sendGuardedResponse(req, res, guardResult, 'Class creation is already in progress. Please wait.')) return;
    const incomingSessionsRaw = req.body.sessions ? JSON.parse(req.body.sessions) : [];
    const postedInstructors = parseData(req.body.instructors) || [];
    const canonicalTeachers = await schoolPersonAccessService.applyCanonicalTeacherNamesToClassSessions({
        classData: { instructors: postedInstructors },
        sessions: normalizeIncomingSessions(incomingSessionsRaw),
        reqUser: req.user,
        fillMissingTeacher: true
    });
    const sessions = canonicalTeachers.sessions;
    const fallbackTeacherId = resolveFallbackTeacherIdFromBody(req.body);
    const createConflicts = await detectSessionConflicts({
        classId: '',
        sessions,
        activeOrgId,
        reqUser: req.user,
        fallbackTeacherId
    });
    if (createConflicts.length) {
        throw new Error(buildConflictBlockingMessage(createConflicts));
    }

    const resolvedDeliveryDepartment = await resolveDeliveryDepartmentFromBody(req.body, req.user);
    req.body.deliveryDepartmentId = resolvedDeliveryDepartment.deliveryDepartmentId;
    req.body.deliveryDepartmentName = resolvedDeliveryDepartment.deliveryDepartmentName;
    const item = buildClassFromBody(req.body, req.user?.id, true, activeOrgId);
    item.skillIds = await resolveClassSkillIdsOrThrow(item.skillIds, activeOrgId, req.user);
    item.allowedProgramTerms = await resolveAllowedProgramTermsOrThrow(item.allowedProgramTerms, activeOrgId, req.user, {
        registrationMode: item.registrationMode
    });
    await assertClassCurriculumSubjectsInProgramScopeForClass(item, req.user);
    assertRollingClassHasAllowedProgramOrThrow(item);
    assertRollingClassConfigAllowed(req, item, activeOrgId);
    await assertClassSessionsWithinDateWindowOrThrow(item, sessions, req.user);
    if (item.billingMode === 'chargeable') {
        validateChargeablePostingTemplatesOrThrow(item.postingTemplates);
        item.postingTemplates = await resolvePostingPoliciesOrThrow(item.postingTemplates, activeOrgId, req.user);
    } else {
        item.postingTemplates = [];
    }
    item.audit.createUser = req.user?.id;
    item.audit.createDateTime = new Date().toISOString();

    const instructorNameById = new Map(
        (Array.isArray(canonicalTeachers.instructors) ? canonicalTeachers.instructors : [])
            .map((row) => [cleanPersonId(row?.personId), String(row?.name || '').trim()])
            .filter(([personId, name]) => personId && name)
    );
    for (let inst of item.instructors) {
        inst.personId = cleanPersonId(inst.personId);
        const canonicalName = instructorNameById.get(inst.personId);
        if (canonicalName) inst.name = canonicalName;
    }

    const createdClass = await schoolDataService.addData('classes', item, req.user);
    
    // Data Service handles the save queue
    await schoolDataService.saveClassSessions(createdClass.id, sessions, req.user);
    await indexService.rebuildIndexesForClass(createdClass.id);

    const payloadOut = { status: 'success', message: 'Class created successfully.' };
    idempotencyGuardService.completeGuard(guardKey, payloadOut);
    if (isAjax(req)) return res.json(payloadOut);
    res.redirect('/school/classes');
  } catch (error) {
    if (guardKey) idempotencyGuardService.failGuard(guardKey);
    if (isAjax(req)) return res.status(400).json({ status: 'error', error, message: error.message });
    res.status(400).render('error', { title: 'Error', error, message: error.message, user: req.user });
  }
}

async function editClass(req, res) {
  let guardKey = '';
  try {
    const classId = req.params.id;
    const { classData: existing, activeOrgId } = await getClassByIdWithOrgCheck(classId, req.user, buildRouteAccessContext(req));
    guardKey = idempotencyGuardService.createGuardKey([
        'class_edit',
        String(existing?.orgId || activeOrgId || '').trim(),
        String(classId || '').trim(),
        req.body || {}
    ]);
    const guardResult = idempotencyGuardService.beginGuard({
        key: guardKey,
        runningTtlMs: 180000,
        replayTtlMs: 15000
    });
    if (sendGuardedResponse(req, res, guardResult, 'Class update is already in progress. Please wait.')) return;
    const incomingSessionsRaw = req.body.sessions ? JSON.parse(req.body.sessions) : [];
    const postedInstructors = parseData(req.body.instructors) || existing?.instructors || [];
    const canonicalTeachers = await schoolPersonAccessService.applyCanonicalTeacherNamesToClassSessions({
        classData: { id: classId, instructors: postedInstructors },
        sessions: normalizeIncomingSessions(incomingSessionsRaw, classId),
        reqUser: req.user,
        fillMissingTeacher: true
    });
    const sessions = canonicalTeachers.sessions;
    const fallbackTeacherId = resolveFallbackTeacherIdFromBody(req.body);
    const updateConflicts = await detectSessionConflicts({
        classId,
        sessions,
        activeOrgId: existing?.orgId || activeOrgId,
        reqUser: req.user,
        fallbackTeacherId
    });
    if (updateConflicts.length) {
        throw new Error(buildConflictBlockingMessage(updateConflicts));
    }

    const resolvedDeliveryDepartment = await resolveDeliveryDepartmentFromBody(req.body, req.user);
    req.body.deliveryDepartmentId = resolvedDeliveryDepartment.deliveryDepartmentId;
    req.body.deliveryDepartmentName = resolvedDeliveryDepartment.deliveryDepartmentName;

    const updates = buildClassFromBody(req.body, req.user?.id, false, existing?.orgId || activeOrgId, existing);
    updates.skillIds = await resolveClassSkillIdsOrThrow(updates.skillIds, existing?.orgId || activeOrgId, req.user, {
        preserveInactiveSkillIds: existing?.skillIds || []
    });
    updates.allowedProgramTerms = await resolveAllowedProgramTermsOrThrow(updates.allowedProgramTerms, existing?.orgId || activeOrgId, req.user, {
        registrationMode: updates.registrationMode
    });
    await assertClassCurriculumSubjectsInProgramScopeForClass(updates, req.user);
    assertRollingClassHasAllowedProgramOrThrow(updates);
    assertRollingClassConfigAllowed(req, updates, existing?.orgId || activeOrgId);
    await assertClassSessionsWithinDateWindowOrThrow(updates, sessions, req.user);
    const existingSessions = await schoolDataService.getClassSessions(classId, req.user);
    await schoolDependencyService.assertClassSessionLedgerPreservesTimesheetLocks({
      classId,
      orgId: existing?.orgId || activeOrgId,
      existingSessions,
      incomingSessions: sessions,
      reqUser: req.user,
      label: 'This class session ledger'
    });
    for (const lockedSession of (Array.isArray(existingSessions) ? existingSessions : [])) {
        if (!schoolDependencyService.isSessionTimesheetApprovedLock(lockedSession)) continue;
        const lockedSessionId = toPublicId(lockedSession?.sessionId || lockedSession?.id);
        if (!lockedSessionId) continue;
        const incomingLockedSession = (Array.isArray(sessions) ? sessions : [])
            .find((row) => idsEqual(row?.sessionId || row?.id, lockedSessionId));
        if (!incomingLockedSession) continue;
        const restrictedScopes = schoolDependencyService.collectSessionTimesheetRestrictedMutationScopes({
            previousSession: lockedSession,
            nextSession: incomingLockedSession
        });
        schoolDependencyService.assertSessionTimesheetLockAllowsMutationScopes(
            lockedSession,
            restrictedScopes,
            `Session ${lockedSessionId}`
        );
    }
    if (updates.billingMode === 'chargeable') {
        validateChargeablePostingTemplatesOrThrow(updates.postingTemplates);
        updates.postingTemplates = await resolvePostingPoliciesOrThrow(updates.postingTemplates, existing?.orgId || activeOrgId, req.user);
    } else {
        updates.postingTemplates = [];
    }
    const existingAudit = existing?.audit && typeof existing.audit === 'object' ? existing.audit : {};
    updates.audit.createUser = existingAudit.createUser || existing?.createUser || req.user?.id || '';
    updates.audit.createDateTime = existingAudit.createDateTime || existing?.createDateTime || new Date().toISOString();
    updates.statusHistory = existing.statusHistory || [];
    if (updates.status !== existing.status) updates.statusHistory.push({ status: updates.status, date: new Date().toISOString(), updatedBy: req.user?.id, reason: 'Updated via form' });
    updates.enrollment.students = existing.enrollment?.students || [];

    const instructorNameById = new Map(
        (Array.isArray(canonicalTeachers.instructors) ? canonicalTeachers.instructors : [])
            .map((row) => [cleanPersonId(row?.personId), String(row?.name || '').trim()])
            .filter(([personId, name]) => personId && name)
    );
    for (let inst of updates.instructors) {
        inst.personId = cleanPersonId(inst.personId);
        const canonicalName = instructorNameById.get(inst.personId);
        if (canonicalName) inst.name = canonicalName;
    }

    await schoolDataService.updateData('classes', classId, updates, req.user);

    const sessionStatusMeta = await getSessionStatusMetaForOrg(existing?.orgId || activeOrgId);
    makeupSessionAllocationService.assertIncomingSessionsHonorMakeupRemovalRules({
        existingSessions: existingSessions,
        incomingSessions: sessions,
        classId,
        statusDefinitions: sessionStatusMeta
    });
    const cleanedSessions = makeupSessionAllocationService.cleanupMakeupHistoryForRemovedSessions(existingSessions, sessions);

    await schoolDataService.saveClassSessions(classId, cleanedSessions, req.user);
    await indexService.rebuildIndexesForClass(classId);

    const payloadOut = { status: 'success', message: 'Class updated.' };
    idempotencyGuardService.completeGuard(guardKey, payloadOut);
    if (isAjax(req)) return res.json(payloadOut);
    res.redirect('/school/classes');
  } catch (error) {
    if (guardKey) idempotencyGuardService.failGuard(guardKey);
    if (error?.name === 'MakeupAllocationError' || String(error?.code || '').startsWith('MAKEUP_')) {
      const payload = {
        status: 'error',
        code: String(error?.code || 'MAKEUP_DELETE_FAILED'),
        message: error.message,
        data: error?.data || undefined
      };
      if (isAjax(req)) return res.status(Number(error?.statusCode) || 409).json(payload);
      return res.status(Number(error?.statusCode) || 409).render('error', { title: 'Error', message: error.message, user: req.user });
    }
    console.log(error);
    if (isAjax(req)) return res.status(400).json({ status: 'error', error, message: error.message });
    res.status(400).render('error', { title: 'Error', error, message: error.message, user: req.user });
  }
}

async function showResolveCycleLinksPage(req, res) {
  try {
    const classId = String(req.params.id || '').trim();
    await getClassByIdWithOrgCheck(classId, req.user, buildRouteAccessContext(req));
    const returnTo = String(req.query?.returnTo || 'delete').trim();
    const focusClassId = toPublicId(req.query?.highlight || req.query?.focus || '');
    const href = classDeletePreparationService.buildDeletePreparationHref(classId, focusClassId, returnTo);
    return res.redirect(href);
  } catch (error) {
    if (isAjax(req)) return res.status(400).json({ status: 'error', message: error.message });
    res.status(400).render('error', { title: 'Error', error, message: error.message, user: req.user });
  }
}

async function showDeletePreparationPage(req, res) {
  try {
    const classId = String(req.params.id || '').trim();
    await getClassByIdWithOrgCheck(classId, req.user, buildRouteAccessContext(req));
    const plan = await classDeletePreparationService.buildDeletePreparationPlan(classId, req.user);
    const returnTo = String(req.query?.returnTo || 'delete').trim();
    const focusClassId = toPublicId(req.query?.focus || '');

    res.render('school/class/classDeletePreparation', {
      title: `Delete Preparation: ${plan.targetClass?.title || classId}`,
      plan,
      returnTo,
      focusClassId,
      user: req.user,
      actionStateId: req.actionStateId
    });
  } catch (error) {
    if (isAjax(req)) return res.status(400).json({ status: 'error', message: error.message });
    res.status(400).render('error', { title: 'Error', error, message: error.message, user: req.user });
  }
}

async function getDeletePreparationApi(req, res) {
  try {
    const classId = String(req.params.id || req.params.classId || '').trim();
    await getClassByIdWithOrgCheck(classId, req.user, buildRouteAccessContext(req));
    const plan = await classDeletePreparationService.buildDeletePreparationPlan(classId, req.user);
    return res.json({ status: 'success', data: plan });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message });
  }
}

async function showClassStorageIntegrityPage(req, res) {
  try {
    const activeOrgId = getActiveOrgIdOrThrow(req.user);
    res.render('school/class/classStorageIntegrity', {
      title: 'Class Storage & Integrity',
      scan: null,
      orgId: activeOrgId,
      user: req.user,
      actionStateId: req.actionStateId,
      includeModal: true
    });
  } catch (error) {
    if (isAjax(req)) return res.status(400).json({ status: 'error', message: error.message });
    res.status(400).render('error', { title: 'Error', error, message: error.message, user: req.user });
  }
}

async function getClassStorageIntegrityScanApi(req, res) {
  try {
    const activeOrgId = getActiveOrgIdOrThrow(req.user);
    const scan = await classStorageIntegrityService.scanClassStorageIntegrity(activeOrgId, req.user);
    return res.json({ status: 'success', data: scan });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message });
  }
}

async function postClassStorageIntegrityApplyApi(req, res) {
  let guardKey = '';
  try {
    const activeOrgId = getActiveOrgIdOrThrow(req.user);
    const mode = String(req.body?.mode || '').trim();
    const selected = req.body?.selected && typeof req.body.selected === 'object' ? req.body.selected : {};

    guardKey = idempotencyGuardService.createGuardKey([
      'class_storage_integrity_apply',
      activeOrgId,
      mode,
      selected
    ]);
    const guardResult = idempotencyGuardService.beginGuard({
      key: guardKey,
      runningTtlMs: 120000,
      replayTtlMs: 15000
    });
    if (sendGuardedResponse(req, res, guardResult, 'Storage integrity apply is already in progress. Please wait.')) return;

    const result = await classStorageIntegrityService.applyClassStorageIntegrity({
      orgId: activeOrgId,
      reqUser: req.user,
      mode,
      selected
    });
    const scan = await classStorageIntegrityService.scanClassStorageIntegrity(activeOrgId, req.user);
    const applyErrors = Array.isArray(result?.errors) ? result.errors : [];
    const deletedCount = Object.values(result?.deleted || {}).reduce((sum, count) => sum + Number(count || 0), 0);
    const skippedCount = Object.values(result?.skipped || {}).reduce((sum, count) => sum + Number(count || 0), 0);
    const payloadOut = {
      status: applyErrors.length && !deletedCount ? 'error' : 'success',
      message: mode === 'safe_fixes'
        ? 'Safe fixes applied.'
        : (applyErrors.length
          ? `Processed with ${applyErrors.length} issue(s). Deleted ${deletedCount}, skipped ${skippedCount}.`
          : `Deleted ${deletedCount} selected record(s).`),
      data: result,
      scan
    };
    idempotencyGuardService.completeGuard(guardKey, payloadOut);
    return res.json(payloadOut);
  } catch (error) {
    if (guardKey) idempotencyGuardService.failGuard(guardKey);
    return res.status(400).json({ status: 'error', message: error.message });
  }
}

async function getCycleLinkBlockersApi(req, res) {
  try {
    const classId = String(req.params.id || req.params.classId || '').trim();
    await getClassByIdWithOrgCheck(classId, req.user, buildRouteAccessContext(req));
    const snapshot = await classCycleLinkResolutionService.collectCycleLinkBlockers(classId, req.user);
    return res.json({ status: 'success', data: snapshot });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message });
  }
}

async function unlinkCycleLinkApi(req, res) {
  try {
    const classId = String(req.params.id || req.params.classId || '').trim();
    await getClassByIdWithOrgCheck(classId, req.user, buildRouteAccessContext(req));
    const referencingClassId = toPublicId(req.body?.referencingClassId || req.body?.referencingClass || '');
    const linkType = String(req.body?.linkType || '').trim();
    const result = await classCycleLinkResolutionService.unlinkCycleReference({
      targetClassId: classId,
      referencingClassId,
      linkType,
      reqUser: req.user
    });
    return res.json({
      status: 'success',
      message: 'Cycle link removed.',
      data: result
    });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message });
  }
}

async function unlinkAllCycleLinksApi(req, res) {
  try {
    const classId = String(req.params.id || req.params.classId || '').trim();
    await getClassByIdWithOrgCheck(classId, req.user, buildRouteAccessContext(req));
    const result = await classCycleLinkResolutionService.unlinkAllCycleReferences(classId, req.user);
    const hasIssues = Array.isArray(result?.issues) && result.issues.length > 0;
    return res.json({
      status: hasIssues ? 'warning' : 'success',
      message: hasIssues
        ? `Unlinked ${result.unlinked.length} reference(s) with ${result.issues.length} issue(s).`
        : `Unlinked ${result.unlinked.length} reference(s).`,
      data: result
    });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message });
  }
}

async function deleteClass(req, res) {
  let guardKey = '';
  try {
    const classId = String(req.params.id || '').trim();
    const { classData, activeOrgId } = await getClassByIdWithOrgCheck(classId, req.user, buildRouteAccessContext(req));
    guardKey = idempotencyGuardService.createGuardKey([
        'class_delete',
        String(classData?.orgId || activeOrgId || '').trim(),
        classId
    ]);
    const guardResult = idempotencyGuardService.beginGuard({
        key: guardKey,
        runningTtlMs: 90000,
        replayTtlMs: 12000
    });
    if (sendGuardedResponse(req, res, guardResult, 'Class delete is already in progress. Please wait.')) return;

    try {
      await classDeletePreparationService.assertClassDeleteAllowed(classId, req.user);
    } catch (prepError) {
      if (prepError?.name === 'ClassDeleteNotAllowedError') {
        const message = String(prepError.message || 'Class cannot be deleted yet.');
        const preparationHref = String(prepError.preparationHref || classDeletePreparationService.buildDeletePreparationHref(classId)).trim();
        if (isAjax(req)) {
          return res.status(409).json({
            status: 'error',
            code: 'DELETE_BLOCKED',
            message,
            preparationHref,
            blockers: prepError.blockers || []
          });
        }
        return res.status(409).render('error', {
          title: 'Delete blocked',
          statusCode: 409,
          message,
          preparationHref,
          error: prepError,
          user: req.user
        });
      }
      throw prepError;
    }

    await schoolDataService.deleteData('classes', req.params.id, req.user);
    await indexService.rebuildIndexesForClass(req.params.id);
    const payloadOut = {
        status: 'success',
        operation: 'void',
        previousStatus: String(classData?.status || 'active'),
        newStatus: 'void',
        message: 'Class voided. Its stored workspace and history were preserved.'
    };
    idempotencyGuardService.completeGuard(guardKey, payloadOut);
    if (isAjax(req)) return res.json(payloadOut);
    res.redirect('/school/classes');
  } catch (error) {
    if (guardKey) idempotencyGuardService.failGuard(guardKey);
    return respondSchoolDeleteError(req, res, error, { user: req.user });
  }
}

async function checkConflicts(req, res) {
  try {
    const { classId, id, sessions, defaultTeacherId, primaryTeacherId } = req.body;
    const resolvedClassId = String(classId || id || '').trim();
    const activeOrgId = getActiveOrgIdOrThrow(req.user);
    let conflictScopeOrgId = activeOrgId;
    let classData = null;
    if (resolvedClassId) {
        const scopedResult = await getClassByIdWithOrgCheck(resolvedClassId, req.user, buildRouteAccessContext(req));
        classData = scopedResult.classData;
        conflictScopeOrgId = String(classData?.orgId || activeOrgId || '').trim();
    }
    const parsedSessions = normalizeIncomingSessions(
        typeof sessions === 'string' ? JSON.parse(sessions) : sessions,
        resolvedClassId
    );
    const requestedMode = String(req.body?.registrationMode || classData?.registrationMode || 'term_based').trim().toLowerCase();
    const requestedCycleStart = String(req.body?.cycleStartDate || classData?.cycleStartDate || '').trim();
    const requestedCycleEnd = String(req.body?.cycleEndDate || classData?.cycleEndDate || '').trim();
    const requestedAllowedProgramTerms = parseData(req.body?.allowedProgramTerms) || classData?.allowedProgramTerms || [];
    await assertClassSessionsWithinDateWindowOrThrow({
        ...(classData || {}),
        registrationMode: requestedMode,
        cycleStartDate: requestedCycleStart,
        cycleEndDate: requestedCycleEnd,
        orgId: classData?.orgId || activeOrgId,
        allowedProgramTerms: requestedAllowedProgramTerms
    }, parsedSessions, req.user);
    const fallbackTeacherId = cleanPersonId(defaultTeacherId || primaryTeacherId || resolveFallbackTeacherIdFromBody(req.body));
    const conflicts = await detectSessionConflicts({
        classId: resolvedClassId,
        sessions: parsedSessions,
        activeOrgId: conflictScopeOrgId,
        reqUser: req.user,
        fallbackTeacherId
    });
    const unresolvedTeacherSessions = parsedSessions.reduce((count, row) => {
        const hasSchedulingFields = Boolean(String(row?.date || '').trim() && String(row?.startTime || '').trim() && String(row?.endTime || '').trim());
        if (!hasSchedulingFields) return count;
        const resolvedTeacher = resolveSessionTeacherId(row, fallbackTeacherId);
        return resolvedTeacher ? count : count + 1;
    }, 0);

    const diagnostics = {
        sessionsReceived: parsedSessions.length,
        unresolvedTeacherSessions
    };

    res.json({
        status: 'success',
        conflicts,
        diagnostics
    });
  } catch (error) {
    res.status(400).json({ status: 'error', message: error.message });
  }
}

// --- SESSION EXECUTION & ATTENDANCE ---

async function manageSession1(req, res) {
    try {
        const { id: classId, sessionId } = req.params;
        
        // 1. Fetch Core Data
        const classData = await schoolDataService.getDataById('classes', classId, req.user);
        if (!classData) throw new Error('Class not found');
        
        const sessions = await schoolDataService.getClassSessions(classId, req.user);
        const session = sessions.find(s => s.sessionId === sessionId);
        if (!session) throw new Error('Session not found');

        // --- NEW: Calculate Previous and Next Sessions for Navigation ---
        const sortedSessions = [...sessions].sort((a, b) => new Date(`${a.date}T${a.startTime}`) - new Date(`${b.date}T${b.startTime}`));
        const currentIndex = sortedSessions.findIndex(s => s.sessionId === sessionId);
        
        const prevSessionId = currentIndex > 0 ? sortedSessions[currentIndex - 1].sessionId : null;
        const nextSessionId = currentIndex < sortedSessions.length - 1 ? sortedSessions[currentIndex + 1].sessionId : null;
        // ----------------------------------------------------------------

        // 2. Resolve Student Names for Attendance
        const [persons, students] = await Promise.all([
            schoolIdentityLookupService.listSchoolPersonRecords({
                reqUser: req.user,
                requireSchoolRole: false,
                query: { limit: 2000 }
            }).then((payload) => payload.allRows || payload.rows || []),
            schoolDataService.fetchAllData('students', {}, req.user)
        ]);
        
        if (!session.roster) session.roster = [];
        const rosterResolution = await resolveSessionRosterPersonIds({
            classData,
            session,
            reqUser: req.user,
            students
        });
        const activePersonIds = rosterResolution?.personIds instanceof Set ? rosterResolution.personIds : new Set();

        // For rolling classes, keep roster aligned with canonical enrollment windows for session date.
        if (getClassRegistrationModeKey(classData) === 'rolling') {
            session.roster = (Array.isArray(session.roster) ? session.roster : [])
                .filter((row) => {
                    const pid = cleanPersonId(row?.personId);
                    return pid && activePersonIds.has(pid);
                });
        }
        
        activePersonIds.forEach((pid) => {
            if (!session.roster.find((r) => idsEqual(r.personId, pid))) {
                session.roster.push({
                    personId: pid,
                    attendance: '',
                    notes: '',
                    comments: [],
                    ...emptyConductPercents()
                }); 
            }
        });

        const personToStudentMap = schoolStudentProfileLinkService.buildPersonIdToStudentRecordIdMap(
            students,
            classData?.orgId || getActiveOrgIdOrThrow(req.user)
        );

        const enrichedRoster = session.roster.map(r => {
            const pid = cleanPersonId(r.personId);
        const person = persons.find((p) => idsEqual(p.id, pid));
        const displayName = schoolPersonAccessService.formatPersonName(person, '') || 'Unknown Student';
            return {
                ...r,
                personId: pid,
                name: displayName,
                studentRecordId: schoolStudentProfileLinkService.resolveStudentRecordId({
                    personId: pid,
                    personToStudentMap
                }),
                classEffortPercent: normalizeSessionRatingPercent(r.classEffortPercent, null),
                classParticipationPercent: normalizeSessionRatingPercent(r.classParticipationPercent, null),
                respectsTeachersPercent: normalizeSessionRatingPercent(r.respectsTeachersPercent, null),
                respectsStudentsPercent: normalizeSessionRatingPercent(r.respectsStudentsPercent, null)
            };
        });

        mergeGradebookScorePersonsIntoEnrichedRoster(enrichedRoster, session, persons, {
            allowedPersonIds: getClassRegistrationModeKey(classData) === 'rolling'
                ? new Set(Array.from(activePersonIds).map((id) => String(id)))
                : null,
            personToStudentMap
        });

        enrichedRoster.sort((a, b) => a.name.localeCompare(b.name));
        session.roster = enrichedRoster;

        // 3. Fetch Curriculum Content
        const allSubjects = await schoolDataService.fetchAllData('subjects', {}, req.user);
        const classSubjects = (classData.curriculum?.subjects || []).map(subMap => {
            const fullSubject = allSubjects.find((s) => idsEqual(s.id, subMap.subjectId));
            return {
                ...subMap,
                description: fullSubject ? fullSubject.description : 'No description available.',
                modules: fullSubject ? (fullSubject.modules || []) : []
            };
        });

        const orgPolicyCatalogSm1 = await attendanceMatrixPolicyModel.getPolicyCatalogForOrg(
            classData?.orgId || getActiveOrgIdOrThrow(req.user)
        );
        const sessionMinutesSm1 = attendanceMatrixMetricsService.scheduledMinutesFromSession(
            session,
            attendanceMatrixPolicyModel.DEFAULT_POLICY.scheduledMinutes
        );
        const orgPolicyLayerSm1 = attendanceMatrixMetricsService.pickOrgPolicyLayerForMinutes(
            orgPolicyCatalogSm1,
            sessionMinutesSm1
        );
        const attendanceMatrixPolicyResolved = attendanceMatrixMetricsService.resolvePolicy(classData, orgPolicyLayerSm1);
        const enabledAttendanceStatuses = attendanceMatrixMetricsService.resolveEnabledAttendanceStatuses(classData);
        session.roster = session.roster.map((record) => ({
            ...record,
            attendance: attendanceMatrixMetricsService.resolveEffectiveAttendanceStatus(
                record,
                attendanceMatrixPolicyResolved,
                enabledAttendanceStatuses
            )
        }));
        const canViewSchoolSettings = await userCanViewSchoolSettings(req.user, req.ip);
        const attendanceAccessSm1 = await attendanceAccessService.buildAttendanceAccess(req.user, req.ip);
        const canonicalSessionTeacher = await schoolPersonAccessService.applyCanonicalTeacherNamesToClassSessions({
            classData,
            sessions: [session],
            reqUser: req.user,
            fillMissingTeacher: true
        });
        if (canonicalSessionTeacher.sessions[0]?.delivery) {
            session.delivery = canonicalSessionTeacher.sessions[0].delivery;
        }

        res.render('school/class/sessionManager', {
            title: `Manage Session: ${session.date}`,
            classData,
            session,
            classSubjects,
            prevSessionId,    // Passed to EJS
            nextSessionId,    // Passed to EJS
            attendanceMatrixPolicyResolved,
            enabledAttendanceStatuses,
            canViewSchoolSettings,
            canOpenAttendanceMatrix: Boolean(attendanceAccessSm1.canOpenMatrix),
            canViewAttendanceFields: Boolean(attendanceAccessSm1.canViewRosterFields),
            canEditAttendanceRoster: Boolean(attendanceAccessSm1.canEditRoster),
            canUploadAttendanceFiles: Boolean(attendanceAccessSm1.canUploadFiles),
            canDeleteAttendanceFiles: Boolean(attendanceAccessSm1.canDeleteFiles),
            showAttendanceAccessAlert: !attendanceAccessSm1.canViewRosterFields,
            user: req.user
        });
    } catch (error) {
        res.status(500).render('error', { title: 'Error', message: error.message, user: req.user });
    }
}

async function saveSession1(req, res) {
    try {
        const { id: classId, sessionId } = req.params;
        const { status, notes, room, roster } = req.body; // <--- EXTRACT ROOM 

        const { classData } = await getClassByIdWithOrgCheck(classId, req.user, buildRouteAccessContext(req));
        const sessions = await schoolDataService.getClassSessions(classId, req.user);
        const sessionIndex = sessions.findIndex(s => s.sessionId === sessionId);
        if (sessionIndex === -1) throw new Error('Session not found');
        await assertSessionManagerSessionWithinClassWindowOrThrow(classData, sessions[sessionIndex], req.user);

        // Update general session data
        sessions[sessionIndex].status = status || sessions[sessionIndex].status;
        sessions[sessionIndex].notes = notes !== undefined ? notes : sessions[sessionIndex].notes;
        // --- NEW: Save the room update ---
        if (room !== undefined) sessions[sessionIndex].room = room.trim();

        if (roster) {
            const incomingRoster = typeof roster === 'string' ? JSON.parse(roster) : roster;
            const existingRoster = sessions[sessionIndex].roster || [];
            
            // FIX: Merge the new attendance data with the existing records to preserve comments!
            const enabledAttendanceStatuses = attendanceMatrixMetricsService.resolveEnabledAttendanceStatuses(classData);
            const orgPolicyCatalogSave1 = await attendanceMatrixPolicyModel.getPolicyCatalogForOrg(
                classData?.orgId || getActiveOrgIdOrThrow(req.user)
            );
            const sessionMinutesSave1 = attendanceMatrixMetricsService.scheduledMinutesFromSession(
                sessions[sessionIndex],
                attendanceMatrixPolicyModel.DEFAULT_POLICY.scheduledMinutes
            );
            const orgPolicyLayerSave1 = attendanceMatrixMetricsService.pickOrgPolicyLayerForMinutes(
                orgPolicyCatalogSave1,
                sessionMinutesSave1
            );
            const matrixPolicySave1 = attendanceMatrixMetricsService.resolvePolicy(classData, orgPolicyLayerSave1);
            const attendanceAccessSave1 = await attendanceAccessService.buildAttendanceAccess(req.user, req.ip);
            const canDeleteAttendanceFilesSave1 = Boolean(attendanceAccessSave1.canDeleteFiles);
            const canOverrideSave1 = await adminAuthorityService.isAdminForRequestAsync(
                req.user,
                SECTIONS.SCHOOL_ATTENDANCES,
                OPERATIONS.UPDATE,
                { section: { id: SECTIONS.SCHOOL_ATTENDANCES } }
            );
            const canMarkExcusedSave1 = Boolean(attendanceAccessSave1.canMarkExcused);
            const canEditExcuseReferenceSave1 = Boolean(attendanceAccessSave1.canEditExcuseReference);
            const canEditStudentRosterNoteSave1 = Boolean(attendanceAccessSave1.canEditStudentRosterNote);
            await cleanupRemovedExcuseAttachments(existingRoster, incomingRoster, {
                canDeleteFiles: canDeleteAttendanceFilesSave1
            });
            sessions[sessionIndex].roster = incomingRoster.map(incRec => {
                const incomingPersonId = cleanPersonId(incRec.personId);
                const existRec = existingRoster.find((r) => idsEqual(r.personId, incomingPersonId)) || {};
                const attendance = attendanceMatrixMetricsService.assertAttendanceStatusAllowedForSave({
                    status: incRec.attendance,
                    enabledStatuses: enabledAttendanceStatuses,
                    previousStatus: existRec.attendance,
                    allowSystemNotApplicable: true
                });
                assertLateAttendanceMinutesPresent({
                    ...incRec,
                    personId: incomingPersonId,
                    attendance
                });
                const existingClassEffort = normalizeSessionRatingPercent(existRec.classEffortPercent, null);
                const existingClassParticipation = normalizeSessionRatingPercent(existRec.classParticipationPercent, null);
                const existingRespectsTeachers = normalizeSessionRatingPercent(existRec.respectsTeachersPercent, null);
                const existingRespectsStudents = normalizeSessionRatingPercent(existRec.respectsStudentsPercent, null);
                const excuseFields = resolveAttendanceExcuseFieldsForSave({
                    canOverride: canOverrideSave1,
                    canMarkExcused: canMarkExcusedSave1,
                    incoming: incRec,
                    existing: existRec
                });
                const timingFields = sessionAttendanceTimingDetailService.resolveAttendanceTimingFieldsForSave(
                    incRec,
                    existRec,
                    sessions[sessionIndex],
                    sessionMinutesSave1
                );
                const merged = {
                    personId: incomingPersonId,
                    attendance,
                    ...timingFields,
                    lateExcused: excuseFields.lateExcused,
                    earlyLeaveExcused: excuseFields.earlyLeaveExcused,
                    absenceExcused: excuseFields.absenceExcused,
                    excuseRef: resolveRosterExcuseRefForSave({
                        canOverride: canOverrideSave1,
                        canMarkExcused: canMarkExcusedSave1,
                        canEditExcuseReference: canEditExcuseReferenceSave1,
                        incoming: incRec,
                        existing: existRec
                    }),
                    excuseAttachment: resolveExcuseAttachmentForRosterMerge(
                        incRec,
                        existRec,
                        canDeleteAttendanceFilesSave1
                    ),
                    classEffortPercent: incRec.classEffortPercent === undefined
                        ? existingClassEffort
                        : normalizeSessionRatingPercent(incRec.classEffortPercent, null),
                    classParticipationPercent: incRec.classParticipationPercent === undefined
                        ? existingClassParticipation
                        : normalizeSessionRatingPercent(incRec.classParticipationPercent, null),
                    respectsTeachersPercent: incRec.respectsTeachersPercent === undefined
                        ? existingRespectsTeachers
                        : normalizeSessionRatingPercent(incRec.respectsTeachersPercent, null),
                    respectsStudentsPercent: incRec.respectsStudentsPercent === undefined
                        ? existingRespectsStudents
                        : normalizeSessionRatingPercent(incRec.respectsStudentsPercent, null),
                    conductSavedAt: resolveConductSavedAtForRosterMerge(incRec, existRec),
                    notes: resolveRosterStudentNoteForSave({
                        canOverride: canOverrideSave1,
                        canEditStudentRosterNote: canEditStudentRosterNoteSave1,
                        incoming: incRec,
                        existing: existRec
                    }),
                    comments: existRec.comments || []  // PRESERVE the interactive admin comments!
                };
                const ruled = attendanceMatrixMetricsService.applyAttendanceMatrixRosterRules(
                    merged,
                    matrixPolicySave1,
                    enabledAttendanceStatuses
                );
                return {
                    ...ruled,
                    attendance: attendanceMatrixMetricsService.coerceAttendanceStatusToEnabled(
                        ruled.attendance,
                        enabledAttendanceStatuses
                    )
                };
            });
        }

        // Save back to file via Data Service
        await schoolDataService.saveClassSessions(classId, sessions, req.user);
        await classEnrollmentSessionApplicabilityService.recomputeSessionCappedEnrollmentCompletionsForClass({
            classData,
            sessions,
            reqUser: req.user,
            activeOrgId: classData?.orgId || getActiveOrgIdOrThrow(req.user)
        });
        
        // Rebuild index in case the session was cancelled
        const indexService = require('../../services/school/schoolIndexService');
        await indexService.rebuildIndexesForClass(classId);

        if (req.headers['x-ajax-request']) return res.json({ status: 'success', message: 'Session data saved successfully.' });
        res.redirect(`/school/classes/sessions/${classId}/${sessionId}`);
    } catch (error) {
        if (req.headers['x-ajax-request']) return res.status(400).json({ status: 'error', message: error.message });
        res.status(400).render('error', { title: 'Error', message: error.message, user: req.user });
    }
}

// --- SESSION EXECUTION & ATTENDANCE ---

function logManageSessionStep(req, label, startMs, meta = null) {
    const manageSessionPerfService = require('../../services/school/manageSessionPerfService');
    if (!manageSessionPerfService.isManageSessionPerfEnabled()) return;
    const requestId = String(req?.requestId || '').trim();
    const elapsedMs = Date.now() - Number(startMs || 0);
    const suffix = meta && typeof meta === 'object' && Object.keys(meta).length
        ? ` ${JSON.stringify(meta)}`
        : '';
    console.log(`[manageSession][${requestId || 'no-id'}] ${label}: ${elapsedMs}ms${suffix}`);
}

async function manageSession(req, res) {
    try {
        const { id: classId, sessionId } = req.params;

        // 1. Fetch Core Data
        const requestedSessionDateEarly = sessionNavigationService.normalizeSessionDate(req.query?.sessionDate || req.query?.date);
        const { classData, sessions } = await loadSessionManageScope(classId, req, {
            sessionId,
            sessionDate: requestedSessionDateEarly
        });
        const { sessionStatusMeta, selectableSessionStatusMeta, allowAdminStatuses } = await getSessionStatusMetaBundleForUser(
            classData?.orgId || getActiveOrgIdOrThrow(req.user),
            req.user
        );

        const requestedSessionDate = sessionNavigationService.normalizeSessionDate(req.query?.sessionDate || req.query?.date);
        const { session } = findSessionInList(sessions, sessionId, requestedSessionDate);
        if (!session) throw new Error('Session not found');
        const sessionAccess = schoolRecordAccessService.resolveAccessFromRequest(req);
        let canEditSession = true;
        try {
            schoolRecordAccessService.assertSessionAccessible({
                classRow: classData,
                session,
                access: sessionAccess,
                context: 'manageSession'
            });
        } catch (manageError) {
            schoolRecordAccessService.assertSessionAccessible({
                classRow: classData,
                session,
                access: sessionAccess,
                context: 'viewSession'
            });
            canEditSession = false;
        }
        const {
            sortedSessions,
            currentIndex,
            prevSessionId,
            prevSessionDate,
            nextSessionId,
            nextSessionDate
        } = sessionNavigationService.resolveAdjacentSessionIds(sessions, sessionId, session?.date || requestedSessionDate);
        const prevSessionHref = prevSessionId
            ? sessionNavigationService.buildManageSessionHref(classId, { sessionId: prevSessionId, date: prevSessionDate })
            : '';
        const nextSessionHref = nextSessionId
            ? sessionNavigationService.buildManageSessionHref(classId, { sessionId: nextSessionId, date: nextSessionDate })
            : '';

        // --- Lock Security Check ---
        const manageSessionStart = Date.now();
        const isRollingClass = getClassRegistrationModeKey(classData) === 'rolling';
        const [canOverride, canOverrideMakeupDuration, canDeleteSessionAdmin] = await Promise.all([
            adminAuthorityService.isAdminForRequestAsync(
                req.user,
                SECTIONS.SCHOOL_CLASSES,
                OPERATIONS.UPDATE,
                { section: { id: SECTIONS.SCHOOL_CLASSES } }
            ),
            adminAuthorityService.isAdminForRequestAsync(
                req.user,
                SECTIONS.SCHOOL_SESSIONS,
                OPERATIONS.UPDATE,
                { section: { id: SECTIONS.SCHOOL_SESSIONS } }
            ),
            adminAuthorityService.isAdminForRequestAsync(
                req.user,
                SECTIONS.SCHOOL_SESSIONS,
                OPERATIONS.DELETE,
                { section: { id: SECTIONS.SCHOOL_SESSIONS } }
            )
        ]);
        const canDeleteSession = canDeleteSessionAdmin;
        logManageSessionStep(req, 'admin_checks', manageSessionStart);
        const makeupSummary = makeupSessionAllocationService.buildMakeupAllocationSummary({
            classId,
            originalSession: session,
            sessions,
            statusDefinitions: sessionStatusMeta
        });
        const makeupOriginalSessionReference = (() => {
            if (session?.makeup?.isMakeup !== true) return null;
            const originalClassId = toPublicId(session?.makeup?.originalClassId || classId);
            const originalSessionId = toPublicId(session?.makeup?.originalSessionId);
            const baseReference = {
                classId: originalClassId,
                className: String(classData?.title || classData?.name || originalClassId || '').trim(),
                sessionId: originalSessionId,
                found: false,
                manageUrl: ''
            };
            if (!originalClassId || !originalSessionId || !idsEqual(originalClassId, classId)) {
                return baseReference;
            }
            const originalSession = sessions.find((row) => idsEqual(row?.sessionId || row?.id, originalSessionId)) || null;
            if (!originalSession) return baseReference;
            return {
                ...makeupSessionAllocationService.buildSessionReference(originalSession, {
                    classId: originalClassId,
                    statusDefinitions: sessionStatusMeta
                }),
                className: baseReference.className,
                found: true
            };
        })();
        const mergedPartnerSessionReference = await (async () => {
            if (!sessionMergeService.isMergedSessionRow(session)) return null;
            const partnerClassId = toPublicId(session?.merged?.partnerClassId);
            const partnerSessionId = toPublicId(session?.merged?.partnerSessionId);
            if (!partnerClassId || !partnerSessionId) return null;
            const partnerSessions = idsEqual(partnerClassId, classId)
                ? sessions
                : await schoolDataService.getClassSessions(partnerClassId, req.user).catch(() => []);
            const partnerSession = (Array.isArray(partnerSessions) ? partnerSessions : [])
                .find((row) => idsEqual(row?.sessionId || row?.id, partnerSessionId)) || null;
            const partnerClassData = idsEqual(partnerClassId, classId)
                ? classData
                : await schoolDataService.getDataById('classes', partnerClassId, req.user).catch(() => null);
            const className = String(partnerClassData?.title || partnerClassData?.name || partnerClassId || '').trim();
            if (!partnerSession) {
                return {
                    classId: partnerClassId,
                    className,
                    sessionId: partnerSessionId,
                    found: false,
                    manageUrl: `/school/classes/${encodeURIComponent(String(partnerClassId))}/sessions/${encodeURIComponent(String(partnerSessionId))}`
                };
            }
            return {
                ...sessionMergeService.buildPartnerReference({
                    classId: partnerClassId,
                    session: partnerSession,
                    classTitle: className,
                    statusDefinitions: sessionStatusMeta
                }),
                className,
                found: true
            };
        })();
        const isSessionLocked = session.locked === true || String(session.locked) === 'true';
        const isTimesheetSessionLock = schoolDependencyService.isSessionTimesheetApprovedLock(session);
        const isAdministrativeSessionLock = isSessionLocked && !isTimesheetSessionLock;
        const orgIdForPolicies = classData?.orgId || getActiveOrgIdOrThrow(req.user);
        const completedSessionStatusMap = await sessionStatusPolicyService.getStatusMap(orgIdForPolicies, { includeInactive: true });
        const attendanceEditAccess = await sessionAttendanceEditAccessService.resolveSessionSectionEditAccess({
            orgId: orgIdForPolicies,
            session,
            orgTimeZone: req.orgTimeZone || req.user?.activeOrgTimeZone || '',
            target: 'attendance',
            statusMap: completedSessionStatusMap
        });
        const completedSessionEditPolicy = attendanceEditAccess?.policy || null;
        const completedSessionTimesheetPeriod = attendanceEditAccess?.timesheetPeriod;
        const [notesEditAccess, gradebookEditAccess, conductEditAccess, curriculumEditAccess, studentCasesEditAccess] = await Promise.all([
            sessionAttendanceEditAccessService.resolveSessionSectionEditAccess({
                orgId: orgIdForPolicies,
                session,
                policy: completedSessionEditPolicy,
                orgTimeZone: req.orgTimeZone || req.user?.activeOrgTimeZone || '',
                timesheetPeriod: completedSessionTimesheetPeriod,
                target: 'notes',
                statusMap: completedSessionStatusMap
            }),
            sessionAttendanceEditAccessService.resolveSessionSectionEditAccess({
                orgId: orgIdForPolicies,
                session,
                policy: completedSessionEditPolicy,
                orgTimeZone: req.orgTimeZone || req.user?.activeOrgTimeZone || '',
                timesheetPeriod: completedSessionTimesheetPeriod,
                target: 'gradebook',
                statusMap: completedSessionStatusMap
            }),
            sessionAttendanceEditAccessService.resolveSessionSectionEditAccess({
                orgId: orgIdForPolicies,
                session,
                policy: completedSessionEditPolicy,
                orgTimeZone: req.orgTimeZone || req.user?.activeOrgTimeZone || '',
                timesheetPeriod: completedSessionTimesheetPeriod,
                target: 'conduct',
                statusMap: completedSessionStatusMap
            }),
            sessionAttendanceEditAccessService.resolveSessionSectionEditAccess({
                orgId: orgIdForPolicies,
                session,
                policy: completedSessionEditPolicy,
                orgTimeZone: req.orgTimeZone || req.user?.activeOrgTimeZone || '',
                timesheetPeriod: completedSessionTimesheetPeriod,
                target: 'curriculum',
                statusMap: completedSessionStatusMap
            }),
            sessionAttendanceEditAccessService.resolveSessionSectionEditAccess({
                orgId: orgIdForPolicies,
                session,
                policy: completedSessionEditPolicy,
                orgTimeZone: req.orgTimeZone || req.user?.activeOrgTimeZone || '',
                timesheetPeriod: completedSessionTimesheetPeriod,
                target: 'studentcases',
                statusMap: completedSessionStatusMap
            })
        ]);
        const attendanceAccess = await attendanceAccessService.buildAttendanceAccess(req.user, req.ip);
        const attendanceExcuseReasonPolicy = await attendanceExcuseReasonPolicyModel.getPolicyForOrg(orgIdForPolicies);
        const attendanceExcuseReasons = Array.isArray(attendanceExcuseReasonPolicy?.reasons)
            ? attendanceExcuseReasonPolicy.reasons
            : [];
        const canManageAttendanceExcuseReasons = attendanceAccessService.canManageExcuseReasonCatalog(attendanceAccess);
        const canOverrideAttendanceEdit = canOverride || Boolean(attendanceAccess.canOverrideSessionLock);
        const canOverrideCompletedSections = Boolean(canOverride);
        const attendanceEditLocked = !attendanceAccess.canEditRoster
            || (!attendanceEditAccess.editable && !canOverrideAttendanceEdit);
        const notesEditLocked = !notesEditAccess.editable && !canOverrideCompletedSections;
        const gradebookEditLocked = !gradebookEditAccess.editable && !canOverrideCompletedSections;
        const conductEditLocked = !conductEditAccess.editable && !canOverrideCompletedSections;
        const curriculumEditLocked = !curriculumEditAccess.editable && !canOverrideCompletedSections;
        const studentCasesEditLocked = !studentCasesEditAccess.editable && !canOverrideCompletedSections;
        const canRevertCompletedSessionStatus = await schoolAdminAccessService.canRevertCompletedSessionStatusAsync(req.user);
        const isCompletedSessionForStatusPolicy = sessionStatusPolicyService.isSessionCompletionStatusByMap(
            completedSessionStatusMap,
            session
        );
        const anyCompletedSectionEditWindowExpired = !attendanceEditAccess.editable
            || !notesEditAccess.editable
            || !gradebookEditAccess.editable
            || !conductEditAccess.editable
            || !curriculumEditAccess.editable
            || !studentCasesEditAccess.editable;
        const completedStatusRevertLocked = Boolean(
            isCompletedSessionForStatusPolicy
            && !canRevertCompletedSessionStatus
            && anyCompletedSectionEditWindowExpired
        );
        const timesheetMetadataLockActive = isTimesheetSessionLock;
        const timesheetDeletionLockActive = isTimesheetSessionLock;
        const isReadOnly = !canEditSession || (isAdministrativeSessionLock && !canOverride);

        // 2. Prefetch enrollment periods, then scoped identity + curriculum subjects.
        const prefetchStart = Date.now();
        const [enrollmentPeriodRows, enrollmentFinishAlertPolicy, enrollmentFunderOptions] = await Promise.all([
            isRollingClass
                ? schoolDataService.getClassEnrollmentPeriodsByClassId(classId, req.user)
                : Promise.resolve(null),
            enrollmentFinishAlertPolicyModel.getPolicyForOrg(orgIdForPolicies),
            isRollingClass
                ? scheduleEnrollStudentsService.loadActiveFunderOptions(req.user, orgIdForPolicies).catch(() => [])
                : Promise.resolve([])
        ]);
        const [allSubjects, rosterIdentityData] = await Promise.all([
            loadCurriculumSubjectsForClass(classData, req.user),
            loadSessionRosterIdentityData(req.user, {
                classData,
                session,
                prefetchedPeriodRows: enrollmentPeriodRows
            })
        ]);
        logManageSessionStep(req, 'prefetch', prefetchStart, {
            subjectCount: Array.isArray(allSubjects) ? allSubjects.length : 0,
            studentCount: Array.isArray(rosterIdentityData?.students) ? rosterIdentityData.students.length : 0,
            personCount: Array.isArray(rosterIdentityData?.persons) ? rosterIdentityData.persons.length : 0,
            personIdsRequested: rosterIdentityData?.personIdsRequested || 0,
            personFetchPath: rosterIdentityData?.personFetchPath || ''
        });

        // 3. Resolve effective session roster (same rules as Manage Session display)
        const rosterStart = Date.now();
        const sessionAccessPolicyForRoster = await sessionAccessPolicyModel.getPolicyForOrg(orgIdForPolicies);
        const prefetchedNaVisibilityForRoster = sessionAccessPolicyForRoster?.naAttendanceVisibility || {};
        const persistedSessionRoster = (Array.isArray(session?.roster) ? session.roster : [])
            .map((row) => ({ ...row }));
        session.roster = await buildEnrichedSessionRosterForMutation({
            classData,
            session,
            reqUser: req.user,
            prefetchedPersons: rosterIdentityData.persons,
            prefetchedStudents: rosterIdentityData.students,
            prefetchedSessions: sessions,
            prefetchedPeriodRows: enrollmentPeriodRows,
            prefetchedNaVisibility: prefetchedNaVisibilityForRoster,
            prefetchedStatusMap: completedSessionStatusMap,
            enrollmentFinishAlertPolicy,
            prefetchedFunderOptions: enrollmentFunderOptions
        });
        const attendanceRosterNicknamesForClass = classAttendanceRosterOrderService.normalizeAttendanceRosterNicknames(
            classData?.attendanceRosterNicknames
        );
        const sessionPersonsById = new Map(
            (Array.isArray(rosterIdentityData.persons) ? rosterIdentityData.persons : [])
                .map((person) => [String(person?.id || '').trim(), person])
                .filter(([id]) => id)
        );
        session.roster = (Array.isArray(session.roster) ? session.roster : []).map((row) => {
            const person = sessionPersonsById.get(String(row?.personId || '').trim());
            const legalName = classAttendanceRosterOrderService.readPersonLegalName(person)
                || String(row?.legalName || row?.name || '').trim();
            return classAttendanceRosterOrderService.decorateRowWithRosterNickname(
                { ...row, legalName },
                attendanceRosterNicknamesForClass,
                { applyDisplayName: true }
            );
        });
        logManageSessionStep(req, 'roster', rosterStart, {
            rosterCount: Array.isArray(session?.roster) ? session.roster.length : 0,
            rollingClass: isRollingClass
        });

        // 4. Build curriculum subjects for class curriculum panel
        const classSubjects = (classData.curriculum?.subjects || []).map(subMap => {
            const fullSubject = allSubjects.find((s) => idsEqual(s.id, subMap.subjectId));
            return {
                ...subMap,
                description: fullSubject ? fullSubject.description : 'No description available.',
                modules: fullSubject ? (fullSubject.modules || []) : []
            };
        });

        const sessionContentItems = normalizeSessionContentItems(session?.contentItems || []);
        const sessionContentOrder = normalizeSessionContentOrder(session?.contentOrder || []);
        const combinedSessionContent = sortSessionContentItemsByOrder(
            sessionContentItems,
            sessionContentOrder
        );

        const isReportAdminViewer = isSchoolRequestAdmin(req.user, SECTIONS.SCHOOL_REPORTS_INSTANCES, OPERATIONS.READ_ALL);

        const parallelStart = Date.now();
        const [
            sessionReportViewerContext,
            orgPolicyCatalogMs,
            canViewSchoolSettings,
            conductRatingScaleResolved,
            autosavePolicyResolved,
            sessionStudentCaseNavSummary,
            sessionSkillPolicy,
            reportAssignmentCreateAccess,
            bookCoveringCreateAccess,
            bookCoveringReadAccess,
            bookCoveringReadAllAccess,
            bookCoveringDeleteAccess,
            studentCaseCapabilities
        ] = await Promise.all([
            sessionReportInstanceService.buildSessionReportViewerContext({
                classId,
                sessionRoster: session.roster,
                reqUser: req.user,
                isReportAdminViewer,
                prefetchedStudents: rosterIdentityData.students
            }),
            attendanceMatrixPolicyModel.getPolicyCatalogForOrg(orgIdForPolicies),
            userCanViewSchoolSettings(req.user, req.ip),
            conductRatingScalePolicyModel.getPolicyForOrg(orgIdForPolicies),
            autosavePolicyModel.getPolicyForOrg(orgIdForPolicies),
            sessionStudentCaseService.summarizeCasesForSession({ classId, sessionId, reqUser: req.user }),
            loadSessionSkillPolicy(classData, session, req.user),
            accessService.evaluateAccess({
                user: req.user,
                sectionId: SECTIONS.SCHOOL_REPORTS_ASSIGNMENT,
                operationId: OPERATIONS.CREATE,
                ipAddress: req.ip
            }).catch(() => null),
            accessService.evaluateAccess({
                user: req.user,
                sectionId: SECTIONS.SCHOOL_LIBRARY_BOOK_COVERING,
                operationId: OPERATIONS.CREATE,
                ipAddress: req.ip
            }).catch(() => null),
            accessService.evaluateAccess({
                user: req.user,
                sectionId: SECTIONS.SCHOOL_LIBRARY_BOOK_COVERING,
                operationId: OPERATIONS.READ,
                ipAddress: req.ip
            }).catch(() => null),
            accessService.evaluateAccess({
                user: req.user,
                sectionId: SECTIONS.SCHOOL_LIBRARY_BOOK_COVERING,
                operationId: OPERATIONS.READ_ALL,
                ipAddress: req.ip
            }).catch(() => null),
            accessService.evaluateAccess({
                user: req.user,
                sectionId: SECTIONS.SCHOOL_LIBRARY_BOOK_COVERING,
                operationId: OPERATIONS.DELETE,
                ipAddress: req.ip
            }).catch(() => null),
            sessionStudentCaseAccessService.resolveCaseCapabilities(req, { classData, session })
        ]);
        logManageSessionStep(req, 'parallel_context', parallelStart);

        const canViewStudentCaseFields = Boolean(studentCaseCapabilities?.canReadAll);
        const showStudentCaseAccessAlert = Boolean(
            studentCaseCapabilities?.canRead
            && !studentCaseCapabilities?.canReadAll
        );
        const emptyStudentCaseSummary = sessionStudentCaseService.summarizeSessionCases([]);
        const sessionStudentCaseSummaryResolved = canViewStudentCaseFields
            ? (sessionStudentCaseNavSummary || emptyStudentCaseSummary)
            : emptyStudentCaseSummary;
        const visibleSessionStudentCases = [];
        const deferSessionReportsPanelLoad = true;

        const assignedOutlineSkillIds = sessionSkillPolicy.selectable
            .filter((skill) => skill.supportsTeachingOutline === true)
            .map((skill) => skill.id);
        const teachingOutlineContext = null;

        const reportsStart = Date.now();
        const reportBundle = await sessionReportInstanceService.buildSessionReportManageBundle({
            classId,
            sessionId,
            sessionDate: session?.date,
            reqUser: req.user,
            viewerContext: sessionReportViewerContext,
            sessionRoster: session.roster,
            prefetchedStudents: rosterIdentityData.students,
            prefetchedClass: classData,
            isReportAdminViewer,
            onPerfStep: (label, startMs) => logManageSessionStep(req, `reports_${label}`, startMs)
        });
        const sessionReportInstanceRows = reportBundle.sessionReportInstanceRows;
        const sessionRosterReconciliation = reportBundle.sessionRosterReconciliation;
        logManageSessionStep(req, 'reports_outline', reportsStart, {
            reportRowCount: Array.isArray(sessionReportInstanceRows) ? sessionReportInstanceRows.length : 0,
            reportInstanceSourceCount: Array.isArray(reportBundle?.loadedSource?.allInstances)
                ? reportBundle.loadedSource.allInstances.length
                : 0,
            reconciliationCount: Array.isArray(sessionRosterReconciliation) ? sessionRosterReconciliation.length : 0,
            outlineDeferred: assignedOutlineSkillIds.length > 0
        });
        const conductBookStart = Date.now();
        const canViewBookCoveringReport = Boolean(
            bookCoveringReadAccess?.allowed
            || bookCoveringReadAllAccess?.allowed
            || bookCoveringCreateAccess?.allowed
        );
        const deferSessionBookCoveringSummary = true;
        let sessionBookCoveringSummary = null;
        let sessionBookCoveringNavHint = { hasReport: false, status: '', submitted: false };
        if (canViewBookCoveringReport) {
            try {
                const bookCoveringAccessContext = bookCoveringAccessService.buildRouteAccessContext(req);
                sessionBookCoveringNavHint = await bookCoveringReportService.getSessionBookCoveringNavHint(
                    classData,
                    session,
                    req.user,
                    bookCoveringAccessContext
                );
            } catch (_) {
                sessionBookCoveringNavHint = { hasReport: false, status: '', submitted: false };
            }
        }
        const sessionContext = {
            classId,
            sessionId,
            sessionDate: session?.date
        };
        const sessionMatchedAssignments = [...sessionReportViewerContext.assignmentMap.values()]
            .filter((assignment) => reportAssignmentSessionUtils.reportAssignmentMatchesSession(assignment, sessionContext));
        const hasSessionReportsAssigned = (Array.isArray(sessionReportInstanceRows) ? sessionReportInstanceRows : []).length > 0
            || sessionMatchedAssignments.length > 0;
        const sessionHasConductRequiredByAssignment = (Array.isArray(sessionReportInstanceRows) ? sessionReportInstanceRows : [])
            .some((row) => row?.conductRequiredBeforeFill)
            || sessionMatchedAssignments.some((assignment) => {
                const activeRows = reportAssignmentSessionUtils.getEffectiveTargetRows(assignment)
                    .filter((row) => String(row?.status || 'active').trim().toLowerCase() === 'active');
                if (!activeRows.length) {
                    return sessionConductService.assignmentRequiresConductBeforeFill(assignment);
                }
                return activeRows.some((targetRow) => {
                    const rowAssignment = reportAssignmentSessionUtils.applyTargetRow(assignment, targetRow);
                    if (!reportAssignmentSessionUtils.reportAssignmentMatchesSession(rowAssignment, sessionContext)) {
                        return false;
                    }
                    return sessionConductService.assignmentRequiresConductBeforeFill(
                        assignment,
                        { assignmentRowId: targetRow?.rowId }
                    );
                });
            });
        const conductReportStepEnabled = sessionConductService.parseConductReportStepEnabled(session);
        const sessionHasConductRequiredReports = sessionConductService.sessionShowsReportConductStep(
            session,
            sessionHasConductRequiredByAssignment
        );
        const reportAssignmentCreateAccessResolved = reportAssignmentCreateAccess;
        const sessionConductReadyForReportsNav = sessionConductService.isSessionConductReady(session);
        const sessionReportPendingCount = (Array.isArray(sessionReportInstanceRows) ? sessionReportInstanceRows : [])
            .filter((row) => !sessionReportInstanceService.isReportRowSubmitted(row))
            .length;
        const sessionReportNavSummary = {
            instanceCount: Array.isArray(sessionReportInstanceRows) ? sessionReportInstanceRows.length : 0,
            pendingCount: sessionReportPendingCount,
            hasAssignments: hasSessionReportsAssigned,
            sessionHasConductRequiredReports,
            conductReadyForReports: sessionConductReadyForReportsNav
        };

        const sessionConductReportPeriod = sessionConductService.resolveReportPeriodForSession(
            sessionReportViewerContext.assignmentMap,
            sessionContext
        );
        const deferSessionConductPrefill = true;
        let reportConductPersonIds = sessionConductService.resolveSessionReportConductPersonIds({
            assignments: sessionMatchedAssignments,
            sessionContext,
            sessionRoster: session.roster
        });
        if (!sessionHasConductRequiredByAssignment && conductReportStepEnabled && !deferSessionConductPrefill) {
            reportConductPersonIds = await sessionConductService.resolveVoluntaryConductPersonIds({
                reqUser: req.user,
                classData,
                classId,
                session
            });
        }
        const reportConductRoster = sessionHasConductRequiredByAssignment || !deferSessionConductPrefill
            ? sessionConductService.buildReportConductRoster({
                personIds: reportConductPersonIds,
                sessionRoster: session.roster,
                prefetchedStudents: rosterIdentityData.students,
                prefetchedPersons: rosterIdentityData.persons,
                attendanceRosterPersonOrder: classAttendanceRosterOrderService.normalizeAttendanceRosterPersonOrder(
                    classData?.attendanceRosterPersonOrder
                ),
                attendanceRosterNicknames: attendanceRosterNicknamesForClass
            })
            : [];
        const conductPrefillByPersonId = {};

        logManageSessionStep(req, 'conduct_book', conductBookStart, {
            bookCoveringDeferred: Boolean(canViewBookCoveringReport && deferSessionBookCoveringSummary),
            conductPrefillDeferred: deferSessionConductPrefill,
            reportConductCount: reportConductRoster.length
        });

        const renderPrepStart = Date.now();
        const periodGradebookOtherWeightTotal = sumPeriodGradebookWeightsExcludingSession(
            sessions,
            sessionId,
            sessionConductReportPeriod.startDate,
            sessionConductReportPeriod.dueDate
        );

        const sessionMinutesMs = attendanceMatrixMetricsService.scheduledMinutesFromSession(
            session,
            attendanceMatrixPolicyModel.DEFAULT_POLICY.scheduledMinutes
        );
        const orgPolicyLayerMs = attendanceMatrixMetricsService.pickOrgPolicyLayerForMinutes(
            orgPolicyCatalogMs,
            sessionMinutesMs
        );
        const attendanceMatrixPolicyResolved = attendanceMatrixMetricsService.resolvePolicy(classData, orgPolicyLayerMs);
        const enabledAttendanceStatuses = attendanceMatrixMetricsService.resolveEnabledAttendanceStatuses(classData);
        session.roster = session.roster.map((record) => ({
            ...record,
            attendance: attendanceMatrixMetricsService.resolveEffectiveAttendanceStatus(
                record,
                attendanceMatrixPolicyResolved,
                enabledAttendanceStatuses
            )
        }));

        const sessionCoTeachers = sessionDeliveryTeamService.getSessionCoTeachers(session);
        const viewerPersonId = String(req.user?.personId || '').trim();
        const canManageCoTeachers = Boolean(canOverride);
        const canToggleCoTeacherEdit = Boolean(
            canOverride
            || (canEditSession && sessionDeliveryTeamService.isPersonSessionMainTeacher(session, viewerPersonId))
        );
        const canCreateMakeupWhileLocked = Boolean(
            canEditSession
            && (!isSessionLocked || canOverride || String(session?.lockReason || '') === 'timesheet_approved')
        );
        const canUndoSessionMerge = sessionMergeService.canUserUndoSessionMerge(session, viewerPersonId, {
            isClassAdmin: Boolean(canOverride),
            isSessionAdmin: Boolean(canOverrideMakeupDuration)
        });

        let enrollmentLockedAttendancePersonIds = [];
        if (isRollingClass) {
            const periodRows = Array.isArray(enrollmentPeriodRows) ? enrollmentPeriodRows : [];
            enrollmentLockedAttendancePersonIds = attendanceEnrollmentNaLockService.listEnrollmentNaLockedPersonIdsForSession({
                periodRows,
                classId,
                session,
                roster: persistedSessionRoster.length ? persistedSessionRoster : (session.roster || [])
            });
        }

        const sessionCapacityMode = await resolveSessionCapacityModeForClassSession({
            classData,
            session,
            reqUser: req.user,
            students: rosterIdentityData.students
        });
        const canEditOneOnOneSessionSchedule = await oneOnOneSessionScheduleService.resolveCanEditOneOnOneSessionSchedule(
            req,
            classData,
            session,
            { canOverride, canEditSession }
        );
        const selectableSessionStatusMetaForSession = getSelectableSessionStatusMeta(
            sessionStatusMeta,
            { allowAdminStatuses, capacityMode: sessionCapacityMode }
        );
        const sessionStudentCaseRoster = studentListSearchService.buildSessionStudentCaseRosterEntries(
            session.roster || [],
            rosterIdentityData
        );
        const { inline: sessionGradebooksInline } = sessionGradebookMakeupService.partitionGradebooksForSessionManagerClient(
            session.gradebooks
        );
        const sessionGradebookActivityCount = Array.isArray(sessionGradebooksInline)
            ? sessionGradebooksInline.length
            : (Array.isArray(session.gradebooks) ? session.gradebooks : []).length;
        const canonicalSessionTeacher = await schoolPersonAccessService.applyCanonicalTeacherNamesToClassSessions({
            classData,
            sessions: [session],
            reqUser: req.user,
            fillMissingTeacher: true
        });
        if (canonicalSessionTeacher.sessions[0]?.delivery) {
            session.delivery = canonicalSessionTeacher.sessions[0].delivery;
        }
        const attendanceRosterPersonOrder = classAttendanceRosterOrderService.normalizeAttendanceRosterPersonOrder(
            classData?.attendanceRosterPersonOrder
        );
        const hasAttendanceRosterOrder = attendanceRosterPersonOrder.length > 0;
        const attendanceRosterEmailByPersonId = sessionRosterContactService.buildAttendanceRosterEmailMap(
            session.roster,
            sessionPersonsById
        );
        let canEditClassConductViaMatrix = false;
        try {
            const matrixConductEval = await accessService.evaluateAccess({
                user: req.user,
                sectionId: SECTIONS.SCHOOL_CLASS_CONDUCT_MATRIX,
                operationId: OPERATIONS.UPDATE,
                ipAddress: req.ip
            });
            canEditClassConductViaMatrix = matrixConductEval?.allowed === true;
        } catch (_) {
            canEditClassConductViaMatrix = false;
        }
        const canOverrideReportLinkedConductLock = await sessionConductReportLockService.canOverrideReportLinkedConductLock(
            req.user,
            req.ip
        );
        const submittedConductLockPersonIdSet = await sessionConductReportLockService.buildSubmittedConductLockPersonIdSet({
            classId,
            sessionId,
            reqUser: req.user,
            prefetchedInstances: reportBundle?.loadedSource?.allInstances,
            prefetchedAssignments: reportBundle?.loadedSource?.allAssignments,
            prefetchedStudents: rosterIdentityData.students
        });
        const submittedConductLockPersonIds = [...submittedConductLockPersonIdSet];
        const hasReportLinkedConductLocked = submittedConductLockPersonIdSet.size > 0
            || (Array.isArray(session?.roster) ? session.roster : [])
                .some((row) => sessionConductReportLockService.isRosterConductLockedByReport(row));
        logManageSessionStep(req, 'render_prep', renderPrepStart, {
            enrollmentNaLockCount: enrollmentLockedAttendancePersonIds.length,
            conductLockPersonCount: submittedConductLockPersonIdSet.size
        });
        logManageSessionStep(req, 'total', manageSessionStart, {
            rosterCount: Array.isArray(session?.roster) ? session.roster.length : 0
        });
        const naMarkingPolicyForSession = await attendanceNaMarkingAccessService.loadNaMarkingPolicyForOrg(
            classData?.orgId || getActiveOrgIdOrThrow(req.user)
        );
        const canMarkManualNa = await attendanceNaMarkingAccessService.canMarkManualNa({
            reqUser: req.user,
            ipAddress: req.ip,
            policy: naMarkingPolicyForSession
        });
        res.render('school/class/sessionManager', {
            title: `Manage Session: ${session.date}`,
            classData,
            session,
            classSubjects,
            sessionContentItems,
            sessionContentOrder,
            combinedSessionContent,
            sessionReportInstanceRows,
            sessionRosterReconciliation,
            hasSessionReportsAssigned,
            sessionHasConductRequiredReports,
            canAssignSessionReports: Boolean(reportAssignmentCreateAccessResolved?.allowed),
            canCreateBookCoveringReport: Boolean(bookCoveringCreateAccess?.allowed),
            canViewBookCoveringReport,
            canDeleteBookCoveringReport: Boolean(bookCoveringDeleteAccess?.allowed),
            hasSessionBookCoveringReport: Boolean(sessionBookCoveringNavHint?.hasReport),
            sessionBookCoveringNavHint,
            sessionBookCoveringSummary,
            sessionReportNavSummary,
            sessionGradebookActivityCount,
            deferSessionReportsPanelLoad,
            sessionReportPanelBootstrap: deferSessionReportsPanelLoad
                ? {
                    rows: sessionReportInstanceRows,
                    rosterReconciliation: sessionRosterReconciliation,
                    refreshedAt: new Date().toISOString()
                }
                : null,
            conductPrefillByPersonId,
            reportConductRoster,
            sessionConductReportPeriod,
            sessionStatusMeta: getActiveSessionStatusMeta(sessionStatusMeta),
            selectableSessionStatusMeta: selectableSessionStatusMetaForSession,
            sessionCapacityMode,
            defaultSessionStatusCode: resolveDefaultSessionStatusCode(sessionStatusMeta),
            prevSessionId,
            prevSessionDate,
            nextSessionId,
            nextSessionDate,
            prevSessionHref,
            nextSessionHref,
            isSessionLocked, 
            isReadOnly,
            attendanceEditAccess,
            attendanceEditLocked,
            notesEditAccess,
            notesEditLocked,
            gradebookEditAccess,
            gradebookEditLocked,
            conductEditAccess,
            conductEditLocked,
            curriculumEditAccess,
            curriculumEditLocked,
            studentCasesEditAccess,
            studentCasesEditLocked,
            canRevertCompletedSessionStatus,
            completedStatusRevertLocked,
            timesheetMetadataLockActive,
            timesheetDeletionLockActive,
            canEditSessionMetadata: canOverride,
            canEditOneOnOneSessionSchedule,
            canManageClassConduct: Boolean(canOverride) || Boolean(canEditSession) || canEditClassConductViaMatrix,
            canOverrideReportLinkedConductLock,
            hasReportLinkedConductLocked,
            submittedConductLockPersonIds,
            canOverrideMakeupDuration,
            canCreateMakeupWhileLocked,
            canDeleteMakeupSessions: Boolean(canEditSession && !isReadOnly),
            makeupSummary,
            makeupOriginalSessionReference,
            mergedPartnerSessionReference,
            canUndoSessionMerge,
            canViewSchoolSettings,
            canDeleteStudentCases: Boolean(studentCaseCapabilities?.canDelete),
            sessionStudentCaseRoster,
            studentCaseCapabilities,
            canDeleteSession,
            sessionCoTeachers,
            canManageCoTeachers,
            canToggleCoTeacherEdit,
            attendanceMatrixPolicyResolved,
            enabledAttendanceStatuses,
            canOpenAttendanceMatrix: Boolean(attendanceAccess.canOpenMatrix),
            enrollmentFinishAlertPolicy,
            canViewAttendanceFields: Boolean(attendanceAccess.canViewRosterFields),
            canEditAttendanceRoster: Boolean(attendanceAccess.canEditRoster),
            canUploadAttendanceFiles: Boolean(attendanceAccess.canUploadFiles),
            canDeleteAttendanceFiles: Boolean(attendanceAccess.canDeleteFiles),
            showAttendanceAccessAlert: !attendanceAccess.canViewRosterFields,
            canViewStudentCaseFields,
            showStudentCaseAccessAlert,
            conductRatingScaleResolved,
            autosavePolicyResolved,
            sessionStudentCases: visibleSessionStudentCases,
            sessionStudentCaseSummary: sessionStudentCaseSummaryResolved,
            studentCaseDetailPresets: getPresetConfig(),
            gradebookSkills: sessionSkillPolicy.renderCatalog,
            sessionGradebooksInline,
            teachingOutlineContext,
            teachingOutlineSkillIds: assignedOutlineSkillIds,
            deferSessionStudentCasesLoad: true,
            deferSessionBookCoveringSummary,
            deferSessionConductPrefill,
            enrollmentLockedAttendancePersonIds,
            canMarkManualNa: Boolean(canMarkManualNa),
            canOverrideEnrollmentNaLock: Boolean(canOverrideAttendanceEdit),
            periodGradebookOtherWeightTotal,
            attendanceRosterPersonOrder,
            hasAttendanceRosterOrder,
            attendanceRosterNicknames: attendanceRosterNicknamesForClass,
            attendanceRosterEmailByPersonId,
            attendanceExcuseReasons,
            canManageAttendanceExcuseReasons,
            includeModal: true,  
            user: req.user,
            actionStateId: req.actionStateId
        });
    } catch (error) {
        return renderSchoolPageError(res, req, error);
    }
}

function parseAttendanceRosterPersonOrderBody(raw) {
    if (raw === undefined || raw === null || raw === '') return [];
    if (Array.isArray(raw)) return raw;
    const text = String(raw).trim();
    if (!text) return [];
    try {
        const parsed = JSON.parse(text);
        return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
        throw new Error('Invalid attendance roster order payload.');
    }
}

function parseAttendanceRosterNicknamesBody(raw) {
    if (raw === undefined || raw === null || raw === '') return {};
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw;
    const text = String(raw).trim();
    if (!text) return {};
    try {
        const parsed = JSON.parse(text);
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch (_) {
        throw new Error('Invalid attendance roster nicknames payload.');
    }
}

async function loadAttendanceRosterOrderEditorContext(classId, req) {
    const reqUser = req.user;
    const { classData } = await getClassByIdWithOrgCheck(classId, reqUser, buildRouteAccessContext(req));
    const identityData = await loadSessionRosterIdentityData(reqUser);
    const eligibleRows = await classAttendanceRosterOrderService.listEligibleRosterRowsForToday({
        classData,
        reqUser,
        students: identityData.students,
        persons: identityData.persons
    });
    const savedOrder = classAttendanceRosterOrderService.normalizeAttendanceRosterPersonOrder(
        classData?.attendanceRosterPersonOrder
    );
    const editorRows = classAttendanceRosterOrderService.buildEditorRows({ savedOrder, eligibleRows });
    const eligiblePersonIdSet = new Set(
        eligibleRows.map((row) => cleanPersonId(row?.personId)).filter(Boolean)
    );
    return { classData, editorRows, eligiblePersonIdSet, orgToday: classAttendanceRosterOrderService.resolveOrgToday(reqUser) };
}

async function showAttendanceRosterOrderEditor(req, res) {
    try {
        const classId = toPublicId(req.params.id);
        const sessionId = toPublicId(req.query?.sessionId || '');
        const { classData, editorRows, orgToday } = await loadAttendanceRosterOrderEditorContext(classId, req);
        const backHref = sessionId
            ? `/school/classes/${encodeURIComponent(classId)}/sessions/${encodeURIComponent(sessionId)}`
            : `/school/classes/edit/${encodeURIComponent(classId)}`;
        res.render('school/class/attendanceRosterOrder', {
            title: 'Attendance Display Order',
            tableName: 'School_AttendanceRosterOrder',
            classData,
            editorRows,
            sessionId,
            backHref,
            orgToday,
            user: req.user,
            actionStateId: req.actionStateId,
            includeModal: true,
            print: false,
            btn_export: false
        });
    } catch (error) {
        return renderSchoolPageError(res, req, error);
    }
}

async function saveAttendanceRosterOrder(req, res) {
    try {
        const classId = toPublicId(req.params.id);
        const sessionId = toPublicId(req.body?.sessionId || req.query?.sessionId || '');
        const { eligiblePersonIdSet } = await loadAttendanceRosterOrderEditorContext(classId, req);
        const rawOrder = parseAttendanceRosterPersonOrderBody(req.body?.personOrder);
        const nextOrder = classAttendanceRosterOrderService.normalizeOrderForSave({
            order: rawOrder,
            eligiblePersonIdSet
        });
        const rawNicknames = parseAttendanceRosterNicknamesBody(req.body?.rosterNicknames);
        const nextNicknames = classAttendanceRosterOrderService.normalizeNicknamesForSave({
            nicknames: rawNicknames,
            eligiblePersonIdSet
        });
        await schoolDataService.updateData(
            'classes',
            classId,
            {
                attendanceRosterPersonOrder: nextOrder,
                attendanceRosterNicknames: nextNicknames
            },
            req.user
        );
        const redirectHref = sessionId
            ? `/school/classes/${encodeURIComponent(classId)}/sessions/${encodeURIComponent(sessionId)}`
            : `/school/classes/${encodeURIComponent(classId)}/attendance-roster-order`;
        if (isAjax(req) || req.headers['x-ajax-request']) {
            return res.json({ status: 'success', message: 'Attendance display order saved.', redirectHref });
        }
        return res.redirect(redirectHref);
    } catch (error) {
        if (isAjax(req) || req.headers['x-ajax-request']) {
            return res.status(400).json({ status: 'error', message: error.message });
        }
        return res.status(400).render('error', { title: 'Error', message: error.message, user: req.user });
    }
}

async function resetAttendanceRosterOrder(req, res) {
    try {
        const classId = toPublicId(req.params.id);
        const sessionId = toPublicId(req.body?.sessionId || req.query?.sessionId || '');
        await getClassByIdWithOrgCheck(classId, req.user, buildRouteAccessContext(req));
        await schoolDataService.updateData(
            'classes',
            classId,
            { attendanceRosterPersonOrder: [] },
            req.user
        );
        const redirectHref = sessionId
            ? `/school/classes/${encodeURIComponent(classId)}/sessions/${encodeURIComponent(sessionId)}`
            : `/school/classes/${encodeURIComponent(classId)}/attendance-roster-order`;
        if (isAjax(req) || req.headers['x-ajax-request']) {
            return res.json({ status: 'success', message: 'Attendance display order reset to alphabetical.', redirectHref });
        }
        return res.redirect(redirectHref);
    } catch (error) {
        if (isAjax(req) || req.headers['x-ajax-request']) {
            return res.status(400).json({ status: 'error', message: error.message });
        }
        return res.status(400).render('error', { title: 'Error', message: error.message, user: req.user });
    }
}

async function prepareSessionReportAssignment(req, res) {
    try {
        const { id: classId, sessionId } = req.params;
        const { classData } = await getClassByIdWithOrgCheck(classId, req.user, buildRouteAccessContext(req));
        const sessions = await schoolDataService.getClassSessions(classId, req.user);
        const { session } = findSessionInList(sessions, sessionId, resolveSessionDateFromRequest(req));
        if (!session) throw new Error('Session not found.');
        assertSessionScopeForRequest(req, classData, session);
        return res.json({
            status: 'success',
            actionStateId: req.actionStateId
        });
    } catch (error) {
        return res.status(400).json({ status: 'error', message: error.message });
    }
}

async function assignReportToSession(req, res) {
    try {
        const { id: classId, sessionId } = req.params;
        const { classData } = await getClassByIdWithOrgCheck(classId, req.user, buildRouteAccessContext(req));
        const sessions = await schoolDataService.getClassSessions(classId, req.user);
        const { session } = findSessionInList(sessions, sessionId, resolveSessionDateFromRequest(req));
        if (!session) throw new Error('Session not found.');
        assertSessionScopeForRequest(req, classData, session);

        const enrichedRoster = await buildEnrichedSessionRosterForMutation({
            classData,
            session,
            reqUser: req.user
        });

        const result = await sessionReportAssignmentService.upsertSessionTargetRowForAssignment({
            classData,
            session,
            sessionRoster: enrichedRoster,
            input: req.body || {},
            reqUser: req.user
        });

        const viewerContext = await sessionReportInstanceService.buildSessionReportViewerContext({
            classId,
            sessionRoster: enrichedRoster,
            reqUser: req.user,
            isReportAdminViewer: true
        });
        const rows = await sessionReportInstanceService.buildSessionReportInstanceRows({
            classId,
            sessionId,
            sessionDate: session?.date,
            reqUser: req.user,
            viewerContext,
            sessionRoster: enrichedRoster
        });

        const conduct = await sessionConductService.buildSessionReportConductUiPayload({
            session,
            sessions,
            sessionRoster: enrichedRoster,
            assignmentMap: viewerContext.assignmentMap,
            instanceRows: rows,
            sessionId,
            classId,
            reqUser: req.user,
            classData
        });

        return res.json({
            status: 'success',
            message: result.message || 'Report assigned to this session.',
            assignmentId: result.assignment?.id || '',
            createdAssignment: Boolean(result.createdAssignment),
            rows,
            conduct,
            actionStateId: req.actionStateId
        });
    } catch (error) {
        return res.status(400).json({ status: 'error', message: error.message });
    }
}

async function getBookCoveringSummaryForSession(req, res) {
    try {
        const { classData, session, accessContext } = await resolveSessionBookCoveringContext(req);

        const summary = await bookCoveringReportService.getSessionBookCoveringSummary(
            classData,
            session,
            req.user,
            accessContext
        );

        return res.json({
            status: 'success',
            summary: summary || null,
            actionStateId: req.actionStateId
        });
    } catch (error) {
        return res.status(400).json({ status: 'error', message: error.message });
    }
}

async function deleteBookCoveringForSession(req, res) {
    try {
        const { id: classId, sessionId, reportId } = req.params;
        const {
            classData,
            session,
            accessContext,
            sessionDeliveryContext
        } = await resolveSessionBookCoveringContext(req);

        const report = await schoolDataService.getDataById('bookCoveringReports', reportId, req.user, accessContext);
        if (!report) throw new Error('Book coverage report not found.');
        if (!idsEqual(report.classId, classId)) {
            throw new Error('Book coverage report does not belong to this class.');
        }
        if (String(report.sessionId || '').trim() && !idsEqual(report.sessionId, sessionId)) {
            throw new Error('Book coverage report is not linked to this session.');
        }
        bookCoveringAccessService.assertCanMutateReport(req, report, accessContext, null, sessionDeliveryContext);

        await bookCoveringReportService.deleteReport(reportId, req.user, accessContext);

        return res.json({
            status: 'success',
            message: 'Book coverage report deleted.',
            summary: null,
            actionStateId: req.actionStateId
        });
    } catch (error) {
        return res.status(400).json({ status: 'error', message: error.message });
    }
}

async function createBookCoveringForSession(req, res) {
    try {
        const {
            classData,
            session,
            accessContext,
            sessionDeliveryContext
        } = await resolveSessionBookCoveringContext(req);
        const teacherId = sessionReportAssignmentService.resolveTeacherId(session, classData);
        if (teacherId) {
            bookCoveringAccessService.assertCanCreateForTeacher(
                req,
                teacherId,
                accessContext,
                sessionDeliveryContext
            );
        }

        const result = await bookCoveringReportService.createDraftForSession({
            classData,
            session,
            input: req.body || {},
            reqUser: req.user,
            accessContext
        });

        let summary = null;
        if (result.report) {
            summary = await bookCoveringReportService.buildReportSummary(result.report, req.user, accessContext);
        }

        return res.json({
            status: 'success',
            message: result.message || 'Book coverage report draft created.',
            reportId: result.report?.id || '',
            editUrl: result.editUrl || '',
            summary,
            alreadyExists: Boolean(result.alreadyExists),
            actionStateId: req.actionStateId
        });
    } catch (error) {
        return res.status(400).json({ status: 'error', message: error.message });
    }
}

async function resolveSessionBookCoveringContext(req) {
    const { id: classId, sessionId } = req.params;
    const sessionDate = resolveSessionDateFromRequest(req);
    const ctx = await sessionDeliveryEscalatedAccessService.loadSessionManageContext(req, {
        classId,
        sessionId,
        sessionDate
    });
    const { session } = findSessionInList(ctx.sessions, sessionId, sessionDate);
    if (!session) throw new Error('Session not found.');
    assertSessionScopeForRequest(req, ctx.classData, session);
    const routeAccessContext = bookCoveringAccessService.buildRouteAccessContext(req);
    const accessContext = ctx.persistAccessContext || routeAccessContext;
    const sessionDeliveryContext = {
        accessCategory: sessionDeliveryEscalatedAccessService.ACCESS_CHECK_CATEGORY,
        session,
        classData: ctx.classData
    };
    return {
        classData: ctx.classData,
        session,
        accessContext,
        sessionDeliveryContext
    };
}

async function listSessionBookCoveringAssignedBooks(req, res) {
    try {
        const { classData, accessContext } = await resolveSessionBookCoveringContext(req);
        const books = await bookCoveringReportService.listAssignedBooksForSession(
            classData,
            req.user,
            accessContext
        );
        return res.json({ status: 'success', books, actionStateId: req.actionStateId });
    } catch (error) {
        return res.status(400).json({ status: 'error', message: error.message });
    }
}

async function getSessionBookCoveringAssignedBookDetail(req, res) {
    try {
        const { classData, accessContext } = await resolveSessionBookCoveringContext(req);
        const book = await bookCoveringReportService.getAssignedBookDetailForSession(
            classData,
            req.params.bookId,
            req.user,
            accessContext
        );
        return res.json({ status: 'success', book, actionStateId: req.actionStateId });
    } catch (error) {
        return res.status(400).json({ status: 'error', message: error.message });
    }
}

async function upsertSessionBookCoveringEntry(req, res) {
    try {
        const { classData, session, accessContext } = await resolveSessionBookCoveringContext(req);
        const body = req.body && typeof req.body === 'object' ? req.body : {};
        const report = await bookCoveringReportService.upsertSessionReportEntry({
            classData,
            session,
            entryPayload: body.entry || body,
            reqUser: req.user,
            accessContext
        });
        const summary = await bookCoveringReportService.buildReportSummary(report, req.user, accessContext);
        const submitted = String(report?.status || '').toLowerCase() === 'submitted';
        return res.json({
            status: 'success',
            message: submitted ? 'Book coverage submitted.' : 'Book coverage saved.',
            summary,
            actionStateId: req.actionStateId
        });
    } catch (error) {
        return res.status(400).json({ status: 'error', message: error.message });
    }
}

async function deleteSessionBookCoveringEntry(req, res) {
    try {
        const { classData, session, accessContext } = await resolveSessionBookCoveringContext(req);
        const report = await bookCoveringReportService.removeSessionReportEntry({
            classData,
            session,
            bookId: req.params.bookId,
            reqUser: req.user,
            accessContext
        });
        const summary = report
            ? await bookCoveringReportService.buildReportSummary(report, req.user, accessContext)
            : null;
        return res.json({
            status: 'success',
            message: 'Book coverage removed.',
            summary,
            actionStateId: req.actionStateId
        });
    } catch (error) {
        return res.status(400).json({ status: 'error', message: error.message });
    }
}

async function deleteSessionReportInstance(req, res) {
    try {
        const { id: classId, sessionId, instanceId } = req.params;
        const normalizedInstanceId = String(instanceId || '').trim();
        const sessionDate = resolveSessionDateFromRequest(req);
        const body = req.body && typeof req.body === 'object' ? req.body : {};
        let assignmentId = toPublicId(body.assignmentId);
        let assignmentRowId = String(body.assignmentRowId || '').trim();
        let studentId = toPublicId(body.studentId);

        const { classData, sessions } = await loadSessionManageScope(classId, req, {
            sessionId,
            sessionDate
        });
        const { session } = findSessionInList(sessions, sessionId, sessionDate);
        if (!session) throw new Error('Session not found.');
        assertSessionScopeForRequest(req, classData, session, 'manageSession');
        const enrichedRoster = await buildEnrichedSessionRosterForMutation({
            classData,
            session,
            reqUser: req.user
        });

        const isPendingSlot = normalizedInstanceId.startsWith('pending-');
        if (!isPendingSlot) {
            await sessionReportAssignmentService.removeReportInstanceFromAssignmentContext({
                instanceId: normalizedInstanceId,
                assignmentId,
                assignmentRowId,
                studentId,
                reqUser: req.user,
                sessionUnassignContext: {
                    classData,
                    session,
                    sessions,
                    sessionRoster: enrichedRoster,
                    expectedClassId: classId,
                    expectedSessionId: sessionId
                }
            });
            return res.json({
                status: 'success',
                message: 'Report removed from this session.',
                actionStateId: req.actionStateId || ''
            });
        }
        if (!assignmentId || !studentId) {
            throw new Error('Assignment context is required to remove this report from the session.');
        }

        await sessionReportAssignmentService.removeStudentFromSessionReportAssignment({
            assignmentId,
            assignmentRowId,
            studentId,
            classData,
            session,
            sessions,
            sessionRoster: enrichedRoster,
            reqUser: req.user
        });

        return res.json({
            status: 'success',
            message: 'Report removed from this session.',
            actionStateId: req.actionStateId || ''
        });
    } catch (error) {
        return schoolDeletionGuardService.handleDeleteError(req, res, error);
    }
}

async function getSessionTeachingOutlineContext(req, res) {
    try {
        const { id: classId, sessionId } = req.params;
        const sessionDate = resolveSessionDateFromRequest(req);
        const { classData, sessions } = await loadSessionManageScope(classId, req, {
            sessionId,
            sessionDate
        });
        const { session } = findSessionInList(sessions, sessionId, sessionDate);
        if (!session) throw new Error('Session not found.');
        assertSessionScopeForRequest(req, classData, session);
        const isRollingClass = getClassRegistrationModeKey(classData) === 'rolling';
        const enrollmentPeriodRows = isRollingClass
            ? await schoolDataService.getClassEnrollmentPeriodsByClassId(classId, req.user)
            : null;
        const rosterIdentityData = await loadSessionRosterIdentityData(req.user, {
            classData,
            session,
            prefetchedPeriodRows: enrollmentPeriodRows
        });
        const enrichedRoster = await buildEnrichedSessionRosterForMutation({
            classData,
            session,
            reqUser: req.user,
            prefetchedPersons: rosterIdentityData.persons,
            prefetchedStudents: rosterIdentityData.students,
            prefetchedSessions: sessions,
            prefetchedPeriodRows: enrollmentPeriodRows
        });
        const sessionSkillPolicy = await loadSessionSkillPolicy(classData, session, req.user);
        const assignedOutlineSkillIds = sessionSkillPolicy.selectable
            .filter((skill) => skill.supportsTeachingOutline === true)
            .map((skill) => skill.id);
        if (!assignedOutlineSkillIds.length) {
            return res.json({ status: 'success', context: null });
        }
        const context = await teachingOutlineSuggestionService.loadSessionOutlineContext(req.user, {
            classId,
            sessionId,
            roster: enrichedRoster || [],
            skillIds: assignedOutlineSkillIds,
            prefetchedSessions: sessions
        });
        return res.json({ status: 'success', context });
    } catch (error) {
        return res.status(400).json({ status: 'error', message: error.message });
    }
}

function parseIncludeSkillCoverageFromRequest(req) {
    const raw = String(req.query?.includeSkillCoverage ?? '0').trim().toLowerCase();
    return raw === '1' || raw === 'true' || raw === 'yes';
}

async function listSessionReportInstances(req, res) {
    try {
        const { id: classId, sessionId } = req.params;
        const sessionDate = resolveSessionDateFromRequest(req);
        const includeSkillCoverage = parseIncludeSkillCoverageFromRequest(req);
        const { classData, sessions } = await loadSessionManageScope(classId, req, {
            sessionId,
            sessionDate
        });
        const { session } = findSessionInList(sessions, sessionId, sessionDate);
        if (!session) throw new Error('Session not found.');

        assertSessionScopeForRequest(req, classData, session);

        const isRollingClass = getClassRegistrationModeKey(classData) === 'rolling';
        const orgIdForPolicies = classData?.orgId || req.user?.activeOrgId || '';
        const completedSessionStatusMap = await sessionStatusPolicyService.getStatusMap(orgIdForPolicies, { includeInactive: true });
        const enrollmentPeriodRows = isRollingClass
            ? await schoolDataService.getClassEnrollmentPeriodsByClassId(classId, req.user)
            : null;
        const rosterIdentityData = await loadSessionRosterIdentityData(req.user, {
            classData,
            session,
            prefetchedPeriodRows: enrollmentPeriodRows
        });
        const sessionAccessPolicyForRoster = await sessionAccessPolicyModel.getPolicyForOrg(orgIdForPolicies);
        const prefetchedNaVisibilityForRoster = sessionAccessPolicyForRoster?.naAttendanceVisibility || {};
        const enrichedRoster = await buildEnrichedSessionRosterForMutation({
            classData,
            session,
            reqUser: req.user,
            prefetchedPersons: rosterIdentityData.persons,
            prefetchedStudents: rosterIdentityData.students,
            prefetchedSessions: sessions,
            prefetchedPeriodRows: enrollmentPeriodRows,
            prefetchedNaVisibility: prefetchedNaVisibilityForRoster,
            prefetchedStatusMap: completedSessionStatusMap
        });

        const isReportAdminViewer = isSchoolRequestAdmin(req.user, SECTIONS.SCHOOL_REPORTS_INSTANCES, OPERATIONS.READ_ALL);
        const reportBundle = await sessionReportInstanceService.buildSessionReportManageBundle({
            classId,
            sessionId,
            sessionDate: session?.date,
            reqUser: req.user,
            sessionRoster: enrichedRoster,
            prefetchedStudents: rosterIdentityData.students,
            prefetchedClass: classData,
            isReportAdminViewer
        });
        const rows = reportBundle.sessionReportInstanceRows;
        const rosterReconciliation = reportBundle.sessionRosterReconciliation;
        const viewerContext = reportBundle.viewerContext;
        let skillCoverage = null;
        if (includeSkillCoverage) {
            skillCoverage = await buildSessionReportGradebookSkillCoveragePayload(req, {
                classId,
                sessionId,
                session,
                sessions,
                viewerContext,
                instanceRows: rows
            });
        }
        return res.json({
            status: 'success',
            rows,
            rosterReconciliation,
            ...(skillCoverage || {}),
            skillCoverageReady: skillCoverage ? skillCoverage.ready !== false : undefined,
            skillCoverageGateActive: skillCoverage ? Boolean(skillCoverage.gateActive) : undefined,
            skillCoverageMissingCount: skillCoverage && Array.isArray(skillCoverage.missingSkills)
                ? skillCoverage.missingSkills.length
                : undefined,
            refreshedAt: new Date().toISOString()
        });
    } catch (error) {
        return res.status(400).json({ status: 'error', message: error.message });
    }
}

async function getSessionReportGradebookSkillCoverage(req, res) {
    try {
        const { id: classId, sessionId } = req.params;
        const sessionDate = resolveSessionDateFromRequest(req);
        const { classData, sessions } = await loadSessionManageScope(classId, req, {
            sessionId,
            sessionDate
        });
        const { session } = findSessionInList(sessions, sessionId, sessionDate);
        if (!session) throw new Error('Session not found.');
        assertSessionScopeForRequest(req, classData, session);

        const isRollingClass = getClassRegistrationModeKey(classData) === 'rolling';
        const orgIdForPolicies = classData?.orgId || req.user?.activeOrgId || '';
        const completedSessionStatusMap = await sessionStatusPolicyService.getStatusMap(orgIdForPolicies, { includeInactive: true });
        const enrollmentPeriodRows = isRollingClass
            ? await schoolDataService.getClassEnrollmentPeriodsByClassId(classId, req.user)
            : null;
        const rosterIdentityData = await loadSessionRosterIdentityData(req.user, {
            classData,
            session,
            prefetchedPeriodRows: enrollmentPeriodRows
        });
        const sessionAccessPolicyForRoster = await sessionAccessPolicyModel.getPolicyForOrg(orgIdForPolicies);
        const prefetchedNaVisibilityForRoster = sessionAccessPolicyForRoster?.naAttendanceVisibility || {};
        const enrichedRoster = await buildEnrichedSessionRosterForMutation({
            classData,
            session,
            reqUser: req.user,
            prefetchedPersons: rosterIdentityData.persons,
            prefetchedStudents: rosterIdentityData.students,
            prefetchedSessions: sessions,
            prefetchedPeriodRows: enrollmentPeriodRows,
            prefetchedNaVisibility: prefetchedNaVisibilityForRoster,
            prefetchedStatusMap: completedSessionStatusMap
        });
        const isReportAdminViewer = isSchoolRequestAdmin(req.user, SECTIONS.SCHOOL_REPORTS_INSTANCES, OPERATIONS.READ_ALL);
        const reportBundle = await sessionReportInstanceService.buildSessionReportManageBundle({
            classId,
            sessionId,
            sessionDate: session?.date,
            reqUser: req.user,
            sessionRoster: enrichedRoster,
            prefetchedStudents: rosterIdentityData.students,
            prefetchedClass: classData,
            isReportAdminViewer
        });
        const skillCoverage = await buildSessionReportGradebookSkillCoveragePayload(req, {
            classId,
            sessionId,
            session,
            sessions,
            viewerContext: reportBundle.viewerContext,
            instanceRows: reportBundle.sessionReportInstanceRows
        });
        return res.json({
            status: 'success',
            ...skillCoverage
        });
    } catch (error) {
        return res.status(400).json({ status: 'error', message: error.message });
    }
}

async function getSessionConductPrefill(req, res) {
    try {
        const { id: classId, sessionId } = req.params;
        const sessionDate = resolveSessionDateFromRequest(req);
        const { classData, sessions } = await loadSessionManageScope(classId, req, {
            sessionId,
            sessionDate
        });
        const { session } = findSessionInList(sessions, sessionId, sessionDate);
        if (!session) throw new Error('Session not found.');
        assertSessionScopeForRequest(req, classData, session);

        const isRollingClass = getClassRegistrationModeKey(classData) === 'rolling';
        const orgIdForPolicies = classData?.orgId || req.user?.activeOrgId || '';
        const completedSessionStatusMap = await sessionStatusPolicyService.getStatusMap(orgIdForPolicies, { includeInactive: true });
        const enrollmentPeriodRows = isRollingClass
            ? await schoolDataService.getClassEnrollmentPeriodsByClassId(classId, req.user)
            : null;
        const rosterIdentityData = await loadSessionRosterIdentityData(req.user, {
            classData,
            session,
            prefetchedPeriodRows: enrollmentPeriodRows
        });
        const sessionAccessPolicyForRoster = await sessionAccessPolicyModel.getPolicyForOrg(orgIdForPolicies);
        const prefetchedNaVisibilityForRoster = sessionAccessPolicyForRoster?.naAttendanceVisibility || {};
        const enrichedRoster = await buildEnrichedSessionRosterForMutation({
            classData,
            session,
            reqUser: req.user,
            prefetchedPersons: rosterIdentityData.persons,
            prefetchedStudents: rosterIdentityData.students,
            prefetchedSessions: sessions,
            prefetchedPeriodRows: enrollmentPeriodRows,
            prefetchedNaVisibility: prefetchedNaVisibilityForRoster,
            prefetchedStatusMap: completedSessionStatusMap
        });
        const isReportAdminViewer = isSchoolRequestAdmin(req.user, SECTIONS.SCHOOL_REPORTS_INSTANCES, OPERATIONS.READ_ALL);
        const reportBundle = await sessionReportInstanceService.buildSessionReportManageBundle({
            classId,
            sessionId,
            sessionDate: session?.date,
            reqUser: req.user,
            sessionRoster: enrichedRoster,
            prefetchedStudents: rosterIdentityData.students,
            prefetchedClass: classData,
            isReportAdminViewer
        });
        const viewerContext = reportBundle.viewerContext;
        const sessionContext = {
            classId,
            sessionId,
            sessionDate: session?.date
        };
        const sessionMatchedAssignments = [...(viewerContext?.assignmentMap || new Map()).values()]
            .filter((assignment) => reportAssignmentSessionUtils.reportAssignmentMatchesSession(assignment, sessionContext));
        const sessionHasConductRequiredByAssignment = (Array.isArray(reportBundle.sessionReportInstanceRows)
            ? reportBundle.sessionReportInstanceRows
            : [])
            .some((row) => row?.conductRequiredBeforeFill)
            || sessionMatchedAssignments.some((assignment) => {
                const activeRows = reportAssignmentSessionUtils.getEffectiveTargetRows(assignment)
                    .filter((row) => String(row?.status || 'active').trim().toLowerCase() === 'active');
                if (!activeRows.length) {
                    return sessionConductService.assignmentRequiresConductBeforeFill(assignment);
                }
                return activeRows.some((targetRow) => {
                    const rowAssignment = reportAssignmentSessionUtils.applyTargetRow(assignment, targetRow);
                    if (!reportAssignmentSessionUtils.reportAssignmentMatchesSession(rowAssignment, sessionContext)) {
                        return false;
                    }
                    return sessionConductService.assignmentRequiresConductBeforeFill(
                        assignment,
                        { assignmentRowId: targetRow?.rowId }
                    );
                });
            });
        const conductReportStepEnabled = sessionConductService.parseConductReportStepEnabled(session);
        const sessionConductReportPeriod = sessionConductService.resolveReportPeriodForSession(
            viewerContext?.assignmentMap,
            sessionContext
        );
        let reportConductPersonIds = sessionConductService.resolveSessionReportConductPersonIds({
            assignments: sessionMatchedAssignments,
            sessionContext,
            sessionRoster: enrichedRoster
        });
        if (!sessionHasConductRequiredByAssignment && conductReportStepEnabled) {
            reportConductPersonIds = await sessionConductService.resolveVoluntaryConductPersonIds({
                reqUser: req.user,
                classData,
                classId,
                session
            });
        }
        const attendanceRosterNicknamesForClass = classAttendanceRosterOrderService.normalizeAttendanceRosterNicknames(
            classData?.attendanceRosterNicknames
        );
        const reportConductRoster = sessionConductService.buildReportConductRoster({
            personIds: reportConductPersonIds,
            sessionRoster: enrichedRoster,
            prefetchedStudents: rosterIdentityData.students,
            prefetchedPersons: rosterIdentityData.persons,
            attendanceRosterPersonOrder: classAttendanceRosterOrderService.normalizeAttendanceRosterPersonOrder(
                classData?.attendanceRosterPersonOrder
            ),
            attendanceRosterNicknames: attendanceRosterNicknamesForClass
        });
        const persistedSessionRoster = (Array.isArray(session?.roster) ? session.roster : [])
            .map((row) => ({ ...row }));
        const conductPrefillByPersonId = Object.fromEntries(
            sessionConductService.buildConductPrefillMap({
                roster: Array.isArray(enrichedRoster) ? enrichedRoster : [],
                currentSession: {
                    ...(sessions.find((row) => idsEqual(row?.sessionId, sessionId)) || session),
                    roster: persistedSessionRoster
                },
                allSessions: sessions,
                periodStart: sessionConductReportPeriod.startDate,
                periodDue: sessionConductReportPeriod.dueDate
            })
        );
        return res.json({
            status: 'success',
            conductPrefillByPersonId,
            reportConductRoster,
            sessionHasConductRequiredReports: sessionConductService.sessionShowsReportConductStep(
                session,
                sessionHasConductRequiredByAssignment
            )
        });
    } catch (error) {
        return res.status(400).json({ status: 'error', message: error.message });
    }
}

async function buildSessionReportGradebookSkillCoveragePayload(req, {
    classId,
    sessionId,
    session,
    sessions,
    viewerContext,
    instanceRows = []
} = {}) {
    const sessionContext = {
        classId: String(classId || '').trim(),
        sessionId: String(sessionId || '').trim(),
        sessionDate: session?.date
    };
    const assignments = [...(viewerContext?.assignmentMap instanceof Map
        ? viewerContext.assignmentMap.values()
        : [])]
        .filter((assignment) => reportAssignmentSessionUtils.reportAssignmentMatchesSession(assignment, sessionContext));

    const templateIds = new Set();
    assignments.forEach((assignment) => {
        const templateId = toPublicId(assignment?.templateId);
        if (templateId) templateIds.add(templateId);
    });
    (Array.isArray(instanceRows) ? instanceRows : []).forEach((row) => {
        const templateId = toPublicId(row?.templateId);
        if (templateId) templateIds.add(templateId);
    });

    const templatesById = new Map();
    await Promise.all([...templateIds].map(async (templateId) => {
        const template = await schoolDataService.getDataById('reportTemplates', templateId, req.user);
        if (template) templatesById.set(toPublicId(template.id), template);
    }));

    const period = sessionConductService.resolveReportPeriodForSession(
        viewerContext?.assignmentMap,
        sessionContext
    );

    return reportPeriodGradebookSkillCoverageService.buildSessionSkillCoveragePayload({
        assignments,
        sessionContext,
        templatesById,
        instanceRows,
        sessions,
        periodStart: period.startDate,
        periodDue: period.dueDate
    });
}

async function listSessionStudentCases(req, res) {
    try {
        const { id: classId, sessionId } = req.params;
        await assertSessionInstructionalActiveForRequest(classId, sessionId, req);
        const cases = await sessionStudentCaseService.listCasesForSession({ classId, sessionId, reqUser: req.user });
        const { classData, session } = await sessionStudentCaseReviewService.loadClassSessionContext(req, classId, sessionId);
        const capabilities = await sessionStudentCaseAccessService.resolveCaseCapabilities(req, { classData, session });
        const redactedCases = (Array.isArray(cases) ? cases : []).map((row) => (
            sessionStudentCaseResultVisibilityService.redactCaseForViewer(row, {
                reqUser: req.user,
                capabilities
            })
        ));
        return res.json({ status: 'success', cases: redactedCases });
    } catch (error) {
        return res.status(400).json({ status: 'error', message: error.message });
    }
}

async function saveSessionStudentCase(req, res) {
    try {
        const { id: classId, sessionId, caseId = '' } = req.params;
        const { classData, session, statusMap } = await assertSessionInstructionalActiveForRequest(classId, sessionId, req);
        const body = req.body || {};
        const shouldResolve = String(body.status || '').trim().toLowerCase() === 'resolved';
        const isCreateRequest = !caseId;
        if (isCreateRequest) {
            const canOverrideCompletedSections = await adminAuthorityService.isAdminForRequestAsync(
                req.user,
                SECTIONS.SCHOOL_CLASSES,
                OPERATIONS.UPDATE,
                { section: { id: SECTIONS.SCHOOL_CLASSES } }
            );
            await sessionAttendanceEditAccessService.assertSessionSectionEditable({
                orgId: classData?.orgId || getActiveOrgIdOrThrow(req.user),
                session,
                orgTimeZone: req.orgTimeZone || req.user?.activeOrgTimeZone || '',
                canOverride: canOverrideCompletedSections,
                target: 'studentcases',
                statusMap
            });
        }
        await sessionStudentCaseAccessService.assertCanSave(req, classData, session, {
            isCreate: isCreateRequest,
            resolve: shouldResolve
        });
        const capabilities = await sessionStudentCaseAccessService.resolveCaseCapabilities(req, { classData, session });
        const saveOptions = {
            classId,
            sessionId,
            reqUser: req.user,
            canManageResultFields: capabilities.canResolve === true,
            capabilities
        };
        const redactSaved = (saved) => sessionStudentCaseResultVisibilityService.redactCaseForViewer(saved, {
            reqUser: req.user,
            capabilities
        });
        if (caseId) {
            const saved = await sessionStudentCaseService.saveCase({
                ...saveOptions,
                caseId,
                input: body
            });
            const message = String(saved?.status || '').toLowerCase() === 'resolved'
                ? 'Student case saved and resolved.'
                : 'Student case saved.';
            return res.json({ status: 'success', message, case: redactSaved(saved) });
        }

        const studentPersonIds = [...new Set(
            (Array.isArray(body.studentPersonIds) ? body.studentPersonIds : [])
                .map((id) => toPublicId(id))
                .filter(Boolean)
        )];
        if (studentPersonIds.length > 1) {
            const result = await sessionStudentCaseService.saveCasesBulk({
                ...saveOptions,
                input: body
            });
            const count = Number(result?.createdCount || 0);
            const message = count === 1
                ? 'Student case saved.'
                : `${count} student cases saved.`;
            return res.json({
                status: 'success',
                message,
                cases: (result.cases || []).map(redactSaved),
                createdCount: count
            });
        }

        const saved = await sessionStudentCaseService.saveCase({
            ...saveOptions,
            caseId: '',
            input: {
                ...body,
                studentPersonId: studentPersonIds[0] || body.studentPersonId || body.personId || ''
            }
        });
        const message = String(saved?.status || '').toLowerCase() === 'resolved'
            ? 'Student case saved and resolved.'
            : 'Student case saved.';
        return res.json({ status: 'success', message, case: redactSaved(saved) });
    } catch (error) {
        return res.status(error.statusCode || 400).json({ status: 'error', message: error.message });
    }
}

async function updateSessionStudentCaseStatus(req, res) {
    try {
        const { id: classId, sessionId, caseId } = req.params;
        await assertSessionInstructionalActiveForRequest(classId, sessionId, req);
        const { classData, session } = await sessionStudentCaseReviewService.loadClassSessionContext(req, classId, sessionId);
        const status = String(req.body?.status || '').trim().toLowerCase();
        if (status === 'resolved') {
            await sessionStudentCaseAccessService.assertCanResolve(req, classData, session);
        } else if (status === 'reopened') {
            await sessionStudentCaseAccessService.assertCanUpdate(req, classData, session);
        } else {
            await sessionStudentCaseAccessService.assertCanUpdate(req, classData, session);
        }
        const capabilities = await sessionStudentCaseAccessService.resolveCaseCapabilities(req, { classData, session });
        const saved = await sessionStudentCaseService.updateStatus({
            classId,
            sessionId,
            caseId,
            status: req.body?.status,
            note: req.body?.note || '',
            resultNote: req.body?.resultNote,
            revealResultToCreator: req.body?.revealResultToCreator,
            locked: req.body?.locked,
            reqUser: req.user,
            canManageResultFields: capabilities.canResolve === true,
            capabilities
        });
        const redacted = sessionStudentCaseResultVisibilityService.redactCaseForViewer(saved, {
            reqUser: req.user,
            capabilities
        });
        return res.json({ status: 'success', message: 'Student case updated.', case: redacted });
    } catch (error) {
        return res.status(error.statusCode || 400).json({ status: 'error', message: error.message });
    }
}

async function deleteSessionStudentCase(req, res) {
    try {
        const { id: classId, sessionId, caseId } = req.params;
        await assertSessionInstructionalActiveForRequest(classId, sessionId, req);
        const { classData, session } = await sessionStudentCaseReviewService.loadClassSessionContext(req, classId, sessionId);
        await sessionStudentCaseAccessService.assertCanDelete(req, classData, session);
        const capabilities = await sessionStudentCaseAccessService.resolveCaseCapabilities(req, { classData, session });
        const deleted = await sessionStudentCaseService.deleteCase({
            classId,
            sessionId,
            caseId,
            reqUser: req.user,
            capabilities
        });
        return res.json({ status: 'success', message: 'Student case deleted.', deleted });
    } catch (error) {
        return res.status(error.statusCode || 400).json({ status: 'error', message: error.message });
    }
}

async function deleteSessionDependencies(classId, sessionId, reqUser, orgId) {
    const [cases, instances, assignments] = await Promise.all([
        schoolDataService.fetchData('sessionStudentCases', { classId__eq: classId, sessionId__eq: sessionId, page: 1, limit: 10000 }, reqUser),
        schoolDataService.fetchData('reportInstances', { classId__eq: classId, sessionId__eq: sessionId, page: 1, limit: 10000 }, reqUser),
        schoolDataService.fetchData('reportAssignments', { classId__eq: classId, sessionId__eq: sessionId, page: 1, limit: 10000 }, reqUser)
    ]);
    for (const row of [...(cases || []), ...(instances || [])]) {
        const entityType = (cases || []).includes(row) ? 'sessionStudentCases' : 'reportInstances';
        // eslint-disable-next-line no-await-in-loop
        await schoolDataService.deleteData(entityType, row.id, reqUser, { skipDeletionGuard: true });
    }
    for (const row of (assignments || [])) {
        // eslint-disable-next-line no-await-in-loop
        await schoolDataService.deleteData('reportAssignments', row.id, reqUser, { skipDeletionGuard: true });
    }
    await schoolDeletionGuardService.assertCanDelete({
        entityKey: 'session',
        id: sessionId,
        orgId,
        reqUser,
        context: { classId }
    });
    return {
        sessionStudentCases: (cases || []).length,
        reportInstances: (instances || []).length,
        reportAssignments: (assignments || []).length
    };
}

async function previewClassSessionDelete(req, res) {
    try {
        const classId = toPublicId(req.params.id);
        const sessionId = toPublicId(req.params.sessionId);
        const isAdmin = await adminAuthorityService.isAdminForRequestAsync(
            req.user,
            SECTIONS.SCHOOL_SESSIONS,
            OPERATIONS.DELETE,
            { section: { id: SECTIONS.SCHOOL_SESSIONS } }
        );
        if (!isAdmin) {
            return res.status(403).json({ status: 'error', message: 'Only administrators can delete class sessions.' });
        }
        const { classData } = await getClassByIdWithOrgCheck(classId, req.user, buildRouteAccessContext(req));
        const preview = await sessionDeletePreparationService.buildSessionDeletePreview({
            classId,
            sessionId,
            reqUser: req.user,
            orgId: classData?.orgId
        });
        return res.json({
            status: 'success',
            preview,
            actionStateId: req.actionStateId || ''
        });
    } catch (error) {
        return res.status(error.statusCode || 400).json({ status: 'error', message: error.message });
    }
}

async function deleteClassSession(req, res) {
  try {
    const classId = toPublicId(req.params.id);
    const sessionId = toPublicId(req.params.sessionId);
    const { classData } = await getClassByIdWithOrgCheck(classId, req.user, buildRouteAccessContext(req));
    const sessions = await schoolDataService.getClassSessions(classId, req.user);
    const target = (Array.isArray(sessions) ? sessions : []).find((row) => idsEqual(row?.sessionId || row?.id, sessionId));
    if (!target) throw new Error('Session not found.');

    await sessionManagementService.assertSessionCanDeleteOrThrow({
      classId,
      sessionId,
      session: target,
      classData,
      allSessions: sessions,
      reqUser: req.user,
      source: 'session_manager',
      orgId: classData.orgId
    });

    const sessionStatusMeta = await getSessionStatusMetaForOrg(classData?.orgId || getActiveOrgIdOrThrow(req.user));
    const survivingSessions = sessions.filter((row) => !idsEqual(row?.sessionId || row?.id, sessionId));
    makeupSessionAllocationService.assertSessionRemovalAllowed({
      sessions: survivingSessions,
      allSessions: sessions,
      classId,
      sessionToRemove: target,
      statusDefinitions: sessionStatusMeta
    });

    let sessionsToSave = survivingSessions;
    if (target?.makeup?.isMakeup === true) {
        ({ sessions: sessionsToSave } = makeupSessionAllocationService.removeMakeupSessionFromLedger({
            sessions,
            classId,
            originalSessionId: target?.makeup?.originalSessionId,
            makeupSessionId: sessionId
        }));
    }
    await schoolDataService.saveClassSessions(classId, sessionsToSave, req.user);
    await indexService.rebuildIndexesForClass(classId);
    return res.json({
      status: 'success', operation: 'physical-delete', entityType: 'classSession', id: sessionId,
      deletedCounts: { classSessions: 1 }
    });
  } catch (error) {
    if (error?.name === 'SessionOperationBlockedError') {
      return res.status(Number(error?.statusCode) || 409).json({
        status: 'error',
        code: error.code,
        message: error.message,
        blockers: error.blockers || []
      });
    }
    if (error?.name === 'MakeupAllocationError' || error?.code?.startsWith?.('MAKEUP_')) {
      return res.status(Number(error?.statusCode) || 409).json({
        status: 'error',
        code: String(error?.code || 'MAKEUP_DELETE_FAILED'),
        message: error.message,
        data: error?.data || undefined
      });
    }
    return schoolDeletionGuardService.handleDeleteError(req, res, error);
  }
}

async function deleteLinkedMakeupSession(req, res) {
    try {
        const classId = toPublicId(req.params.id);
        const originalSessionId = toPublicId(req.params.sessionId);
        const makeupSessionId = toPublicId(req.params.makeupSessionId);
        const { classData } = await getClassByIdWithOrgCheck(classId, req.user, buildRouteAccessContext(req));

        return await makeupSessionAllocationService.withMakeupAllocationLock(classId, originalSessionId, async () => {
            const sessions = await schoolDataService.getClassSessions(classId, req.user);
            const { session: originalSession } = findSessionInList(sessions, originalSessionId);
            if (!originalSession) throw new Error('Original session not found.');
            assertSessionScopeForRequest(req, classData, originalSession);

            const makeupSession = sessions.find((row) => idsEqual(row?.sessionId || row?.id, makeupSessionId));
            if (!makeupSession) throw new Error('Make-up session not found.');
            schoolDependencyService.assertSessionTimesheetLockAllowsMutationScopes(
                makeupSession,
                [schoolDependencyService.SESSION_TIMESHEET_LOCK_MUTATION_SCOPE.DELETE],
                'This make-up session'
            );

            const sessionStatusMeta = await getSessionStatusMetaForOrg(classData?.orgId || getActiveOrgIdOrThrow(req.user));
            const survivingSessions = sessions.filter((row) => !idsEqual(row?.sessionId || row?.id, makeupSessionId));
            makeupSessionAllocationService.assertSessionRemovalAllowed({
                sessions: survivingSessions,
                allSessions: sessions,
                classId,
                sessionToRemove: makeupSession,
                statusDefinitions: sessionStatusMeta
            });

            await sessionManagementService.assertSessionCanDeleteOrThrow({
                classId,
                sessionId: makeupSessionId,
                session: makeupSession,
                classData,
                allSessions: sessions,
                reqUser: req.user,
                source: 'session_manager',
                orgId: classData.orgId
            });
            const { sessions: sessionsToSave } = makeupSessionAllocationService.removeMakeupSessionFromLedger({
                sessions,
                classId,
                originalSessionId,
                makeupSessionId
            });
            await schoolDataService.saveClassSessions(classId, sessionsToSave, req.user);
            await indexService.rebuildIndexesForClass(classId);

            const updatedSummary = makeupSessionAllocationService.buildMakeupAllocationSummary({
                classId,
                originalSession: sessionsToSave.find((row) => idsEqual(row?.sessionId || row?.id, originalSessionId)) || originalSession,
                sessions: sessionsToSave,
                statusDefinitions: sessionStatusMeta
            });

            return res.json({
                status: 'success',
                message: 'Make-up session deleted.',
                data: {
                    classId,
                    originalSessionId,
                    makeupSessionId,
                    makeupSummary: updatedSummary
                }
            });
        });
    } catch (error) {
        return res.status(Number(error?.statusCode) || 400).json({
            status: 'error',
            code: String(error?.code || ''),
            message: error.message,
            data: error?.data || undefined
        });
    }
}

const ATTENDANCE_SESSION_UPLOAD_KINDS = new Set(['excuse', 'attendance', 'comment']);

async function assertSessionFileUploadAccess(req, kind) {
    const normalizedKind = String(kind || 'file').trim().toLowerCase() || 'file';
    if (ATTENDANCE_SESSION_UPLOAD_KINDS.has(normalizedKind)) {
        const attendanceAccess = await getAttendanceAccessForRequest(req.user, req.ip);
        attendanceAccessService.assertAttendanceAccessFlag(
            attendanceAccess,
            'canUploadFiles',
            'You do not have permission to upload attendance files.'
        );
        return;
    }

    const evaluation = await accessService.evaluateAccess({
        user: req.user,
        sectionId: SECTIONS.SCHOOL_SESSIONS,
        operationId: OPERATIONS.UPDATE,
        ipAddress: req.ip
    });
    if (!evaluation?.allowed) {
        const error = new Error(evaluation?.reason || 'You do not have permission to upload session files.');
        error.statusCode = 403;
        throw error;
    }
}

async function uploadSessionFile(req, res) {
    try {
        const { id: classId, sessionId } = req.params;
        const studentPersonId = String(req.body?.studentPersonId || req.body?.personId || '').trim();
        const kind = String(req.body?.kind || 'file').trim() || 'file';
        if (!classId || !sessionId) throw new Error('classId and sessionId are required.');
        if (!req.file) throw new Error('No file was uploaded.');

        await assertSessionFileUploadAccess(req, kind);

        const { classData, session } = await assertSessionInstructionalActiveForRequest(classId, sessionId, req);
        await assertSessionManagerSessionWithinClassWindowOrThrow(classData, session, req.user);
        const canOverrideUpload = await adminAuthorityService.isAdminForRequestAsync(
            req.user,
            SECTIONS.SCHOOL_CLASSES,
            OPERATIONS.UPDATE,
            { section: { id: SECTIONS.SCHOOL_CLASSES } }
        );
        await sessionManagementService.assertSessionOperationAllowed({
            classId,
            sessionId,
            session,
            classData,
            reqUser: req.user,
            source: 'session_manager',
            operation: sessionManagementService.SESSION_OPERATIONS.UPLOAD_FILE,
            orgId: classData?.orgId,
            orgTimeZone: req.orgTimeZone || req.user?.activeOrgTimeZone || '',
            canOverride: canOverrideUpload
        });

        const file = schoolFileService.normalizeUploadedFile(req.file, {
            kind,
            classId,
            sessionId,
            studentPersonId,
            uploadedBy: req.user?.id
        });

        return res.json({ status: 'success', message: 'File uploaded.', file });
    } catch (error) {
        return res.status(error.statusCode || 400).json({ status: 'error', message: error.message });
    }
}

async function createMakeupSession(req, res) {
    try {
        const { id: classId, sessionId } = req.params;
        const { classData } = await getClassByIdWithOrgCheck(classId, req.user, buildRouteAccessContext(req));
        const canOverrideMakeupDuration = await adminAuthorityService.isAdminForRequestAsync(
            req.user,
            SECTIONS.SCHOOL_SESSIONS,
            OPERATIONS.UPDATE,
            { section: { id: SECTIONS.SCHOOL_SESSIONS } }
        );

        return await makeupSessionAllocationService.withMakeupAllocationLock(classId, sessionId, async () => {
            const sessions = await schoolDataService.getClassSessions(classId, req.user);
            const originalIndex = (Array.isArray(sessions) ? sessions : [])
                .findIndex((row) => idsEqual(row?.sessionId || row?.id, sessionId));
            if (originalIndex < 0) throw new Error('Original session not found.');

            const originalSession = sessions[originalIndex];
            await assertCanCreateMakeupSession(req, classData, originalSession);
            const originalIsLocked = originalSession?.locked === true || String(originalSession?.locked) === 'true';
            if (
                originalIsLocked
                && String(originalSession?.lockReason || '') !== 'timesheet_approved'
                && !canOverrideMakeupDuration
            ) {
                throw new Error('This session is locked and cannot be used to create a make-up session.');
            }

            const statusMap = await sessionStatusPolicyService.getStatusMap(classData?.orgId || getActiveOrgIdOrThrow(req.user), {
                includeInactive: true
            });
            const resolvedStatus = sessionStatusPolicyService.resolveStatusDefinition(statusMap, {
                status: originalSession?.status,
                notes: originalSession?.notes
            });
            const statusDefinition = resolvedStatus.definition || null;
            if (statusDefinition?.makeUpRequired !== true) {
                throw new Error(`Session status "${statusDefinition?.label || resolvedStatus.normalized || 'Unknown'}" does not allow a make-up session.`);
            }

            const allowedDurationPercent = makeupSessionAllocationService.resolveAllowedDurationPercent({
                originalSession,
                statusDefinition,
                requestedPercent: req.body?.makeupDurationPercent,
                allowOverride: canOverrideMakeupDuration
            });
            const allocationSummary = makeupSessionAllocationService.buildMakeupAllocationSummary({
                classId,
                originalSession,
                sessions,
                statusDefinitions: statusMap,
                allowedDurationPercent
            });
            makeupSessionAllocationService.assertAllowedPercentCoversAllocated(allocationSummary);
            const proposedDurationMinutes = makeupSessionAllocationService.calculateDurationMinutes({
                startTime: req.body?.startTime,
                endTime: req.body?.endTime
            });
            const allocationProjection = makeupSessionAllocationService.assertMakeupAllocationAvailable(
                allocationSummary,
                proposedDurationMinutes
            );

            const statusMeta = await getSessionStatusMetaForOrg(classData?.orgId || getActiveOrgIdOrThrow(req.user));
            const makeupSession = buildMakeupSession({
                originalSession,
                classId,
                input: req.body || {},
                reqUser: req.user,
                defaultStatus: resolveDefaultSessionStatusCode(statusMeta),
                allocationSummary,
                allocationProjection
            });
            makeupSession.sessionId = generateMakeupSessionId(classId, sessions);
            await assertSessionManagerSessionWithinClassWindowOrThrow(classData, makeupSession, req.user);

            if (!canOverrideMakeupDuration) {
                const currentPersonId = cleanPersonId(req.user?.personId);
                const targetTeacherId = cleanPersonId(makeupSession?.delivery?.deliveredBy);
                if (targetTeacherId && currentPersonId && !idsEqual(targetTeacherId, currentPersonId)) {
                    throw new Error('Teachers can create make-up sessions only for themselves. Ask an administrator to assign another teacher.');
                }
            }

            const warnings = [];
            try {
                const conflicts = await detectSessionConflicts({
                    classId,
                    sessions: [makeupSession],
                    activeOrgId: classData?.orgId || getActiveOrgIdOrThrow(req.user),
                    reqUser: req.user,
                    fallbackTeacherId: cleanPersonId(makeupSession?.delivery?.deliveredBy)
                });
                if (Array.isArray(conflicts) && conflicts.length) {
                    warnings.push(...conflicts.slice(0, 6).map((row) => `${row.teacherName || 'Teacher'} has a conflict on ${row.date || makeupSession.date}: ${row.conflictClass || 'schedule conflict'} ${row.existTime ? `(${row.existTime})` : ''}`.trim()));
                    if (conflicts.length > 6) warnings.push(`${conflicts.length - 6} more conflict warning(s) were detected.`);
                }
            } catch (warningError) {
                warnings.push(`Conflict preview was not available: ${warningError.message}`);
            }

            if (warnings.length && !parseBoolean(req.body?.force, false)) {
                return res.status(409).json({
                    status: 'warning',
                    code: 'MAKEUP_SESSION_WARNINGS',
                    message: 'Review make-up session warnings before creating this session.',
                    data: {
                        requiresConfirmation: true,
                        warnings,
                        makeupSummary: allocationSummary
                    }
                });
            }

            const historyRow = {
                makeupSessionId: makeupSession.sessionId,
                makeupDate: makeupSession.date,
                makeupStartTime: makeupSession.startTime,
                makeupEndTime: makeupSession.endTime,
                makeupDurationPercent: makeupSession.makeup?.durationPercent || null,
                makeupDurationHours: makeupSession.makeup?.makeupDurationHours || makeupSession.durationHours || null,
                allowedDurationPercent: allocationSummary.allowedDurationPercent,
                allowedDurationHours: allocationSummary.allowedDurationHours,
                allocatedDurationHours: allocationProjection.allocatedAfterHours,
                remainingDurationHours: allocationProjection.remainingAfterHours,
                teacherId: makeupSession.delivery?.deliveredBy || '',
                teacherName: makeupSession.delivery?.deliveredByName || '',
                createdAt: makeupSession.makeup.createdAt,
                createdBy: makeupSession.makeup.createdBy,
                reason: makeupSession.makeup.reason
            };
            originalSession.makeupScheduling = {
                ...(originalSession.makeupScheduling || {}),
                durationPercent: allocationSummary.allowedDurationPercent,
                allowedDurationHours: allocationSummary.allowedDurationHours,
                allocatedDurationHours: allocationProjection.allocatedAfterHours,
                remainingDurationHours: allocationProjection.remainingAfterHours,
                configuredAt: makeupSession.makeup.createdAt,
                configuredBy: makeupSession.makeup.createdBy,
                configuredByPersonId: makeupSession.makeup.createdByPersonId
            };
            originalSession.makeupHistory = Array.isArray(originalSession.makeupHistory)
                ? [...originalSession.makeupHistory, historyRow]
                : [historyRow];
            originalSession.audit = {
                ...(originalSession.audit || {}),
                lastUpdateUser: toPublicId(req.user?.id || req.user?.username || ''),
                lastUpdateDateTime: new Date().toISOString()
            };

            sessions.push(makeupSession);
            const updatedSummary = makeupSessionAllocationService.buildMakeupAllocationSummary({
                classId,
                originalSession,
                sessions,
                statusDefinitions: statusMap,
                allowedDurationPercent: allocationSummary.allowedDurationPercent
            });
            await schoolDataService.saveClassSessions(classId, sessions, req.user);
            await indexService.rebuildIndexesForClass(classId);

            return res.json({
                status: 'success',
                message: 'Make-up session created.',
                data: {
                    classId: toPublicId(classId),
                    originalSessionId: toPublicId(sessionId),
                    makeupSession,
                    makeupHistory: originalSession.makeupHistory,
                    makeupSummary: updatedSummary,
                    warnings
                }
            });
        });
    } catch (error) {
        return res.status(Number(error?.statusCode) || 400).json({
            status: 'error',
            code: String(error?.code || ''),
            message: error.message,
            data: error?.data || undefined
        });
    }
}

async function listMergeEligibleTeachers(req, res) {
    try {
        const { id: classId, sessionId } = req.params;
        const { classData } = await getClassByIdWithOrgCheck(classId, req.user, buildRouteAccessContext(req));
        const sessions = await schoolDataService.getClassSessions(classId, req.user);
        const { session } = findSessionInList(sessions, sessionId, resolveSessionDateFromRequest(req));
        if (!session) throw new Error('Session not found.');
        assertSessionScopeForRequest(req, classData, session);

        let query = await buildDataServiceQuery(req.query);
        const searchDefaultKeyword = settingService.getValue('app', 'searchDefaultKeyword') || 'aaa';
        if (query.q === searchDefaultKeyword) query.q = '';

        const payload = await schoolIdentityLookupService.listSchoolPersons({
            reqUser: req.user,
            q: query.q || '',
            query,
            requireSchoolRole: true,
            allowedSchoolRoles: ['school_teacher']
        });
        const persons = payload.allRows || payload.rows || [];
        const results = persons.map((person) => {
            const personId = toPublicId(person?.personId || person?.id || '');
            const displayName = String(person?.displayName || person?.name || personId).trim();
            return {
                id: personId,
                personId,
                name: displayName,
                label: displayName,
                firstName: String(person?.firstName || '').trim(),
                lastName: String(person?.lastName || '').trim(),
                email: String(person?.email || '').trim()
            };
        }).filter((row) => row.personId);

        const { data, pagination } = paginate(results, query);
        return res.json({ status: 'success', results: data, pagination });
    } catch (error) {
        return res.status(Number(error?.statusCode) || 400).json({
            status: 'error',
            message: error.message
        });
    }
}

async function previewSessionMerge(req, res) {
    try {
        const { id: classId, sessionId } = req.params;
        const { classData } = await getClassByIdWithOrgCheck(classId, req.user, buildRouteAccessContext(req));
        const sessions = await schoolDataService.getClassSessions(classId, req.user);
        const { session } = findSessionInList(sessions, sessionId, resolveSessionDateFromRequest(req));
        if (!session) throw new Error('Session not found.');
        assertSessionScopeForRequest(req, classData, session);

        const mergingTeacherId = cleanPersonId(req.body?.teacherId || req.body?.mergingTeacherId);
        if (!mergingTeacherId) throw new Error('Teacher is required.');

        const partner = await sessionMergeService.findPartnerSessionForMerge({
            orgId: classData?.orgId || getActiveOrgIdOrThrow(req.user),
            sourceClassId: classId,
            sourceSession: session,
            mergingTeacherId,
            reqUser: req.user
        });

        if (!partner) {
            const failure = await sessionMergeService.explainPartnerSessionMergeFailure({
                orgId: classData?.orgId || getActiveOrgIdOrThrow(req.user),
                sourceClassId: classId,
                sourceSession: session,
                mergingTeacherId,
                reqUser: req.user
            });
            return res.status(409).json({
                status: 'error',
                code: failure?.code || 'MERGE_PARTNER_NOT_FOUND',
                message: failure?.message || 'This teacher cannot take over this session and merge it to their class.',
                data: failure?.scan ? { scan: failure.scan } : undefined
            });
        }

        return res.json({
            status: 'success',
            data: {
                partner,
                mergingTeacherId,
                mergingTeacherName: await sessionMergeService.resolvePersonDisplayName(mergingTeacherId, req.user)
            }
        });
    } catch (error) {
        return res.status(Number(error?.statusCode) || 400).json({
            status: 'error',
            code: String(error?.code || ''),
            message: error.message,
            data: error?.data || undefined
        });
    }
}

async function executeSessionMerge(req, res) {
    try {
        const { id: classId, sessionId } = req.params;
        const { classData } = await getClassByIdWithOrgCheck(classId, req.user, buildRouteAccessContext(req));
        const sessions = await schoolDataService.getClassSessions(classId, req.user);
        const { session } = findSessionInList(sessions, sessionId, resolveSessionDateFromRequest(req));
        if (!session) throw new Error('Session not found.');
        assertSessionScopeForRequest(req, classData, session);
        schoolDependencyService.assertSessionNotTimesheetLocked(session, 'This session');

        const mergingTeacherId = cleanPersonId(req.body?.teacherId || req.body?.mergingTeacherId);
        const partnerClassId = toPublicId(req.body?.partnerClassId);
        const partnerSessionId = toPublicId(req.body?.partnerSessionId);
        const mergedStatusCode = sessionStatusPolicyService.normalizeStatusCode(
            req.body?.mergedStatusCode || req.body?.status || 'merged_session'
        );

        const result = await sessionMergeService.executeSessionMerge({
            sourceClassId: classId,
            sourceSessionId: sessionId,
            mergingTeacherId,
            partnerClassId,
            partnerSessionId,
            mergedStatusCode,
            reqUser: req.user
        });

        return res.json({
            status: 'success',
            message: 'Session merged successfully.',
            data: result
        });
    } catch (error) {
        return res.status(Number(error?.statusCode) || 400).json({
            status: 'error',
            code: String(error?.code || ''),
            message: error.message,
            data: error?.data || undefined
        });
    }
}

async function unmergeSession(req, res) {
    try {
        const { id: classId, sessionId } = req.params;
        const { classData } = await getClassByIdWithOrgCheck(classId, req.user, buildRouteAccessContext(req));
        const sessions = await schoolDataService.getClassSessions(classId, req.user);
        const { session } = findSessionInList(sessions, sessionId, resolveSessionDateFromRequest(req));
        if (!session) throw new Error('Session not found.');
        assertSessionScopeForRequest(req, classData, session, 'viewSession');
        schoolDependencyService.assertSessionNotTimesheetLocked(session, 'This session');

        const viewerPersonId = String(req.user?.personId || '').trim();
        const [isClassAdmin, isSessionAdmin] = await Promise.all([
            adminAuthorityService.isAdminForRequestAsync(
                req.user,
                SECTIONS.SCHOOL_CLASSES,
                OPERATIONS.UPDATE,
                { section: { id: SECTIONS.SCHOOL_CLASSES } }
            ),
            adminAuthorityService.isAdminForRequestAsync(
                req.user,
                SECTIONS.SCHOOL_SESSIONS,
                OPERATIONS.UPDATE,
                { section: { id: SECTIONS.SCHOOL_SESSIONS } }
            )
        ]);
        const canUndo = sessionMergeService.canUserUndoSessionMerge(session, viewerPersonId, {
            isClassAdmin: Boolean(isClassAdmin),
            isSessionAdmin: Boolean(isSessionAdmin)
        });
        if (!canUndo) {
            const denied = new Error('You do not have permission to undo this session merge.');
            denied.statusCode = 403;
            throw denied;
        }

        const result = await sessionMergeService.executeSessionUnmerge({
            sourceClassId: classId,
            sourceSessionId: sessionId,
            reqUser: req.user
        });

        return res.json({
            status: 'success',
            message: 'Session merge undone. Status restored to Scheduled and the original main teacher was reinstated.',
            data: result
        });
    } catch (error) {
        return res.status(Number(error?.statusCode) || 400).json({
            status: 'error',
            code: String(error?.code || ''),
            message: error.message,
            data: error?.data || undefined
        });
    }
}

async function saveSession(req, res) {
    try {
        const { id: classId, sessionId } = req.params;
        const { status, notes, room, roster, contentItems, contentOrder, skillsCovered } = req.body; 
        const forceRemoveMakeups = parseBoolean(req.body?.forceRemoveMakeups, false);
        const forceMetadataConflicts = parseBoolean(req.body?.force, false);
        const sessionDate = resolveSessionDateFromRequest(req);
        const { classData, sessions, persistAccessContext } = await loadSessionManageScope(classId, req, {
            sessionId,
            sessionDate
        });
        const { index: sessionIndex } = findSessionInList(sessions, sessionId, sessionDate);
        if (sessionIndex === -1) throw new Error('Session not found');
        assertSessionScopeForRequest(req, classData, sessions[sessionIndex]);
        const originalSession = sessions[sessionIndex];

        const statusMap = await sessionStatusPolicyService.getStatusMap(classData?.orgId || getActiveOrgIdOrThrow(req.user), {
            includeInactive: true
        });

        // --- Backend Save Protection ---
        const isSessionLocked = sessions[sessionIndex].locked === true || String(sessions[sessionIndex].locked) === 'true';
        const isTimesheetApprovedLock = schoolDependencyService.isSessionTimesheetApprovedLock(sessions[sessionIndex]);
        const isAdministrativeSessionLock = isSessionLocked && !isTimesheetApprovedLock;
        let canOverride = await adminAuthorityService.isAdminForRequestAsync(
            req.user,
            SECTIONS.SCHOOL_CLASSES,
            OPERATIONS.UPDATE,
            { section: { id: SECTIONS.SCHOOL_CLASSES } }
        );

        if (isAdministrativeSessionLock && !canOverride) {
            throw new Error('This session is locked and cannot be edited. Please contact an administrator.');
        }
        if (forceMetadataConflicts && !canOverride) {
            const overrideMessage = 'You cannot override schedule conflicts for this session.';
            if (req.headers['x-ajax-request']) {
                return res.status(403).json({ status: 'error', message: overrideMessage });
            }
            throw new Error(overrideMessage);
        }

        const canEditOneOnOneSessionSchedule = !canOverride
            && await oneOnOneSessionScheduleService.resolveCanEditOneOnOneSessionSchedule(
                req,
                classData,
                originalSession,
                { canOverride, canEditSession: true }
            );
        let teacherOneOnOneScheduleAccess = null;
        if (canEditOneOnOneSessionSchedule) {
            teacherOneOnOneScheduleAccess = await oneOnOneSessionScheduleService.resolveTeacherOneOnOneScheduleEditAccess(
                req,
                classData,
                originalSession
            );
            if (!teacherOneOnOneScheduleAccess?.allowed) {
                teacherOneOnOneScheduleAccess = null;
            }
        }

        // Validate and normalize payload before persisting.
        const normalizedStatus = sessionStatusPolicyService.normalizeStatusCode(status || originalSession.status || '');
        if (!normalizedStatus || !statusMap.has(normalizedStatus)) {
            throw new Error('Invalid session status.');
        }
        sessionStatusPolicyService.assertStatusSelectableByAccess(
            normalizedStatus,
            statusMap,
            {
                allowAdminStatuses: await schoolAdminAccessService.canSelectAdminSessionStatuses(req.user),
                capacityMode: await resolveSessionCapacityModeForClassSession({
                    classData,
                    session: originalSession,
                    reqUser: req.user,
                    students: await schoolDataService.fetchAllData('students', {}, req.user).catch(() => [])
                })
            }
        );
        const nextMergedSessionRequired = sessionStatusPolicyService.isMergedSessionRequiredByMap(statusMap, {
            status: normalizedStatus,
            notes: notes !== undefined ? String(notes || '').trim() : originalSession.notes
        });
        if (nextMergedSessionRequired && !sessionMergeService.isMergedSessionRow(originalSession)) {
            const mergeMessage = 'This session status requires completing the merge workflow before it can be saved.';
            if (req.headers['x-ajax-request']) {
                return res.status(400).json({
                    status: 'error',
                    code: 'MERGE_REQUIRED',
                    message: mergeMessage
                });
            }
            throw new Error(mergeMessage);
        }
        const leavingMergedSessionRow = sessionMergeService.isMergedSessionRow(originalSession)
            && !sessionStatusPolicyService.isMergedSessionRequiredByMap(statusMap, {
                status: normalizedStatus,
                notes: notes !== undefined ? String(notes || '').trim() : originalSession.notes
            });
        if (leavingMergedSessionRow) {
            const unmergeMessage = 'Use Undo merge to return this session to Scheduled. Changing status alone does not undo a merged session.';
            if (req.headers['x-ajax-request']) {
                return res.status(400).json({
                    status: 'error',
                    code: 'UNMERGE_REQUIRED',
                    message: unmergeMessage
                });
            }
            throw new Error(unmergeMessage);
        }
        const wasCompletion = sessionStatusPolicyService.isSessionCompletionStatusByMap(statusMap, originalSession);
        const willBeCompletion = sessionStatusPolicyService.isSessionCompletionStatusByMap(statusMap, {
            ...originalSession,
            status: normalizedStatus
        });
        if (!wasCompletion && willBeCompletion) {
            const enrichedRosterForReports = await buildEnrichedSessionRosterForMutation({
                classData,
                session: originalSession,
                reqUser: req.user
            });
            const pendingReports = await sessionReportInstanceService.listUnsubmittedSessionReports({
                classId,
                sessionId,
                sessionDate: originalSession?.date,
                reqUser: req.user,
                sessionRoster: enrichedRosterForReports
            });
            if (pendingReports.length) {
                const blockMessage = 'This session cannot be marked completed until all assigned reports are submitted.';
                if (req.headers['x-ajax-request']) {
                    return res.status(400).json({
                        status: 'error',
                        code: 'PENDING_REPORTS_BLOCK_COMPLETION',
                        message: blockMessage,
                        data: { pendingReports }
                    });
                }
                throw new Error(blockMessage);
            }
        }
        const currentMakeupInactive = isMakeUpRequiredSessionByMap(statusMap, originalSession);
        const nextMakeupInactive = isMakeUpRequiredSessionByMap(statusMap, {
            ...originalSession,
            status: normalizedStatus
        });
        const removingMakeupRequirement = currentMakeupInactive && !nextMakeupInactive;
        const linkedMakeupSessions = removingMakeupRequirement
            ? sessions.filter((row, idx) => idx !== sessionIndex
                && row?.makeup?.isMakeup === true
                && idsEqual(row?.makeup?.originalClassId, classId)
                && idsEqual(row?.makeup?.originalSessionId, sessionId))
            : [];
        const linkedMakeupRows = linkedMakeupSessions.map((row) => ({
            sessionId: toPublicId(row?.sessionId || row?.id),
            date: normalizeDateOnlyValue(row?.date),
            startTime: normalizeClockTime(row?.startTime),
            endTime: normalizeClockTime(row?.endTime),
            teacherId: cleanPersonId(row?.delivery?.deliveredBy),
            teacherName: String(row?.delivery?.deliveredByName || '').trim(),
            room: String(row?.room || '').trim(),
            status: sessionStatusPolicyService.normalizeSessionStatus(row?.status, row?.notes)
        }));
        if (linkedMakeupRows.length && !forceRemoveMakeups) {
            const warningMessage = 'You already have make-up sessions scheduled for this original session. Changing to a status that does not require make-up is not allowed until all linked make-up sessions are removed.';
            if (req.headers['x-ajax-request']) {
                return res.status(409).json({
                    status: 'warning',
                    code: 'MAKEUP_SESSIONS_EXIST',
                    message: warningMessage,
                    data: {
                        requiresConfirmation: true,
                        originalSessionId: toPublicId(sessionId),
                        makeupSessions: linkedMakeupRows
                    }
                });
            }
            throw new Error(warningMessage);
        }
        let removedMakeupCount = 0;
        if (linkedMakeupRows.length && forceRemoveMakeups) {
            const removedIds = new Set(linkedMakeupRows.map((row) => toPublicId(row.sessionId)).filter(Boolean));
            const activeOrgId = getActiveOrgIdOrThrow(req.user);
            for (let idx = sessions.length - 1; idx >= 0; idx -= 1) {
                const row = sessions[idx];
                if (idx === sessionIndex) continue;
                if (row?.makeup?.isMakeup !== true) continue;
                if (!idsEqual(row?.makeup?.originalClassId, classId)) continue;
                if (!idsEqual(row?.makeup?.originalSessionId, sessionId)) continue;
                const makeupSessionId = toPublicId(row?.sessionId || row?.id);
                if (makeupSessionId) {
                    // eslint-disable-next-line no-await-in-loop
                    await schoolDeletionGuardService.assertCanDelete({
                        entityKey: 'session',
                        id: makeupSessionId,
                        orgId: activeOrgId,
                        reqUser: req.user,
                        context: { classId }
                    });
                }
                sessions.splice(idx, 1);
                removedMakeupCount += 1;
            }
            if (Array.isArray(originalSession.makeupHistory)) {
                originalSession.makeupHistory = originalSession.makeupHistory.filter((row) => {
                    const linkedId = toPublicId(row?.makeupSessionId || row?.sessionId || '');
                    return !linkedId || !removedIds.has(linkedId);
                });
            } else {
                originalSession.makeupHistory = [];
            }
            originalSession.audit = {
                ...(originalSession.audit || {}),
                lastUpdateUser: toPublicId(req.user?.id || req.user?.username || ''),
                lastUpdateDateTime: new Date().toISOString()
            };
        }
        const shouldSkipInstructionalPayload = currentMakeupInactive || nextMakeupInactive;
        let pendingAttendanceChangeLog = null;
        let rosterForCompletionAttendanceCheck = null;

        const orgIdForPolicies = classData?.orgId || getActiveOrgIdOrThrow(req.user);
        const orgTimeZoneForPolicies = req.orgTimeZone || req.user?.activeOrgTimeZone || '';
        const normalizedMetadataBody = await normalizeSessionMetadataTeacherInput(req.body || {}, {
            activeOrgId: orgIdForPolicies,
            reqUser: req.user
        });
        const viewerPersonId = String(req.user?.personId || '').trim();
        const canManageCoTeachers = Boolean(canOverride);
        const canToggleCoTeacherEdit = Boolean(
            canOverride
            || sessionDeliveryTeamService.isPersonSessionMainTeacher(originalSession, viewerPersonId)
        );
        const saveSessionAttendanceAccess = await attendanceAccessService.buildAttendanceAccess(req.user, req.ip);
        const canOverrideAttendanceEdit = canOverride || Boolean(saveSessionAttendanceAccess.canOverrideSessionLock);
        let completedSessionEditPolicy = null;
        let completedSessionTimesheetPeriod = undefined;
        if (wasCompletion) {
            const attendanceEditAccess = await sessionAttendanceEditAccessService.resolveSessionSectionEditAccess({
                orgId: orgIdForPolicies,
                session: originalSession,
                orgTimeZone: orgTimeZoneForPolicies,
                target: 'attendance',
                statusMap
            });
            completedSessionEditPolicy = attendanceEditAccess?.policy || null;
            completedSessionTimesheetPeriod = attendanceEditAccess?.timesheetPeriod;
        }
        const assertCompletedSessionSectionEditable = async (target, canOverrideSection) => {
            if (!wasCompletion) return;
            await sessionAttendanceEditAccessService.assertSessionSectionEditable({
                orgId: orgIdForPolicies,
                session: originalSession,
                policy: completedSessionEditPolicy,
                orgTimeZone: orgTimeZoneForPolicies,
                canOverride: canOverrideSection,
                timesheetPeriod: completedSessionTimesheetPeriod,
                target,
                statusMap
            });
        };
        const normalizedNotes = notes !== undefined ? String(notes || '').trim() : originalSession.notes;
        const normalizedRoom = room !== undefined ? String(room || '').trim() : originalSession.room;
        const probeSessionForTimesheetLock = JSON.parse(JSON.stringify(originalSession || {}));
        probeSessionForTimesheetLock.status = normalizedStatus;
        probeSessionForTimesheetLock.room = normalizedRoom;
        if (canOverride) {
            applyAdminSessionMetadataUpdate(
                probeSessionForTimesheetLock,
                normalizedMetadataBody,
                { canOverride, canManageCoTeachers, canToggleCoTeacherEdit }
            );
        } else if (canEditOneOnOneSessionSchedule) {
            oneOnOneSessionScheduleService.applyTeacherOneOnOneScheduleFields(
                probeSessionForTimesheetLock,
                normalizedMetadataBody
            );
        }
        const restrictedTimesheetMutationScopes = schoolDependencyService.collectSessionTimesheetRestrictedMutationScopes({
            previousSession: originalSession,
            nextSession: probeSessionForTimesheetLock
        });
        if (isTimesheetApprovedLock) {
            schoolDependencyService.assertSessionTimesheetLockAllowsMutationScopes(
                originalSession,
                restrictedTimesheetMutationScopes,
                'This session'
            );
        }
        const existingNotes = String(originalSession.notes || '').trim();
        const notesChanged = notes !== undefined && normalizedNotes !== existingNotes;
        const statusChanged = normalizedStatus !== sessionStatusPolicyService.normalizeStatusCode(originalSession.status || '');
        const existingRoom = String(originalSession.room || '').trim();
        const roomChanged = room !== undefined && normalizedRoom !== existingRoom;
        const sessionManagementBase = {
            classId,
            sessionId,
            session: originalSession,
            classData,
            allSessions: sessions,
            reqUser: req.user,
            source: 'session_manager',
            orgId: orgIdForPolicies,
            orgTimeZone: orgTimeZoneForPolicies,
            statusMap
        };
        if (statusChanged) {
            await sessionManagementService.assertSessionOperationAllowed({
                ...sessionManagementBase,
                operation: sessionManagementService.SESSION_OPERATIONS.CHANGE_STATUS,
                proposedChanges: { status: normalizedStatus },
                canOverride
            });
        }
        if (!wasCompletion && willBeCompletion) {
            await sessionManagementService.assertSessionOperationAllowed({
                ...sessionManagementBase,
                operation: sessionManagementService.SESSION_OPERATIONS.MARK_COMPLETE,
                canOverride
            });
        }
        if (sessionMetadataFieldsPresentInBody(normalizedMetadataBody)) {
            await sessionManagementService.assertSessionScheduleUpdateAllowed({
                ...sessionManagementBase,
                proposedChanges: {
                    date: normalizedMetadataBody.date,
                    startTime: normalizedMetadataBody.startTime,
                    endTime: normalizedMetadataBody.endTime
                },
                canOverride
            });
        }
        if (roomChanged) {
            await sessionManagementService.assertSessionOperationAllowed({
                ...sessionManagementBase,
                operation: sessionManagementService.SESSION_OPERATIONS.CHANGE_ROOM,
                proposedChanges: { room: normalizedRoom },
                canOverride
            });
        }
        if (notesChanged) {
            await sessionManagementService.assertSessionOperationAllowed({
                ...sessionManagementBase,
                operation: sessionManagementService.SESSION_OPERATIONS.SAVE_NOTES,
                canOverride
            });
        }
        if (!shouldSkipInstructionalPayload && skillsCovered !== undefined) {
            await sessionManagementService.assertSessionOperationAllowed({
                ...sessionManagementBase,
                operation: sessionManagementService.SESSION_OPERATIONS.SAVE_CURRICULUM,
                canOverride
            });
        }
        if (!shouldSkipInstructionalPayload && req.body?.gradebooks !== undefined) {
            await sessionManagementService.assertSessionOperationAllowed({
                ...sessionManagementBase,
                operation: sessionManagementService.SESSION_OPERATIONS.SAVE_GRADEBOOK,
                canOverride
            });
        }
        if (!shouldSkipInstructionalPayload && roster !== undefined) {
            await sessionManagementService.assertSessionOperationAllowed({
                ...sessionManagementBase,
                operation: sessionManagementService.SESSION_OPERATIONS.SAVE_ATTENDANCE,
                canOverride: canOverrideAttendanceEdit
            });
        }

        originalSession.status = normalizedStatus;
        originalSession.notes = normalizedNotes;
        originalSession.room = normalizedRoom;
        if (!shouldSkipInstructionalPayload && contentItems !== undefined) {
            const parsed = typeof contentItems === 'string' ? JSON.parse(contentItems || '[]') : contentItems;
            originalSession.contentItems = normalizeSessionContentItems(parsed);
        }
        if (!shouldSkipInstructionalPayload && contentOrder !== undefined) {
            const parsedOrder = typeof contentOrder === 'string' ? JSON.parse(contentOrder || '[]') : contentOrder;
            originalSession.contentOrder = normalizeSessionContentOrder(parsedOrder);
        }
        if (!shouldSkipInstructionalPayload && skillsCovered !== undefined) {
            const sessionSkillPolicy = await loadSessionSkillPolicy(classData, originalSession, req.user);
            const mergedSkillsCovered = mergeHistoricalSessionSkills(
                skillsCovered,
                originalSession.skillsCovered,
                sessionSkillPolicy.selectableIds
            );
            let outlineCatalogItems = [];
            let outlineLevels = [];
            let outlineTemplates = [];
            try {
                const orgId = classData?.orgId || getActiveOrgIdOrThrow(req.user);
                await teachingOutlineCatalogService.ensureOrgTeachingOutlineDefaults(orgId, req.user?.id || 'SYSTEM');
                const [allOutlineItems, allOutlineLevels, allOutlineTemplates] = await Promise.all([
                    schoolDataService.fetchAllData('teachingOutlineItems', {}, req.user),
                    schoolDataService.fetchAllData('teachingOutlineLevels', {}, req.user),
                    schoolDataService.fetchAllData('teachingOutlineSectionTemplates', {}, req.user)
                ]);
                outlineCatalogItems = (allOutlineItems || []).filter((row) => idsEqual(row?.orgId, orgId));
                outlineLevels = (allOutlineLevels || []).filter((row) => idsEqual(row?.orgId, orgId));
                outlineTemplates = (allOutlineTemplates || []).filter((row) => idsEqual(row?.orgId, orgId));
            } catch (_e) {
                outlineCatalogItems = [];
                outlineLevels = [];
                outlineTemplates = [];
            }
            const preserveOutlineItemIdsBySkill = {};
            (Array.isArray(originalSession.skillsCovered) ? originalSession.skillsCovered : []).forEach((row) => {
                const skillId = String(row?.skillId || '').trim().toLowerCase();
                if (!skillId) return;
                preserveOutlineItemIdsBySkill[skillId] = (Array.isArray(row?.outlineItems) ? row.outlineItems : [])
                    .map((item) => String(item?.itemId || item?.id || '').trim())
                    .filter(Boolean);
            });
            originalSession.skillsCovered = gradebookSkillCatalogService.normalizeSessionSkillsCovered(mergedSkillsCovered, {
                skillCatalog: sessionSkillPolicy.catalog,
                catalogItems: outlineCatalogItems,
                levels: outlineLevels,
                templates: outlineTemplates,
                preserveOutlineItemIdsBySkill
            });
        }

        if (!wasCompletion && willBeCompletion) {
            originalSession.completedAt = new Date().toISOString();
        } else if (wasCompletion && !willBeCompletion) {
            originalSession.completedAt = '';
        }

        if (!shouldSkipInstructionalPayload && roster !== undefined) {
            let incomingRoster = typeof roster === 'string' ? JSON.parse(roster) : roster;
            if (!Array.isArray(incomingRoster)) {
                throw new Error('Invalid roster payload.');
            }
            const sessionForAttendanceWindow = {
                ...originalSession,
                date: canOverride && req.body?.date !== undefined
                    ? normalizeDateOnlyValue(req.body.date)
                    : originalSession.date
            };
            const existingRoster = originalSession.roster || [];
            if (getClassRegistrationModeKey(classData) === 'rolling') {
                const periodRowsForSave = await schoolDataService.getClassEnrollmentPeriodsByClassId(classId, req.user);
                incomingRoster = sessionNaVisibilityService.stripDisplayOnlyEnrollmentExcludedFromSave({
                    incomingRoster,
                    existingRoster,
                    periodRows: periodRowsForSave,
                    classId,
                    sessionId: originalSession?.sessionId || originalSession?.id
                });
            }
            await assertSessionRosterEnrollmentWindows({
                classData,
                session: sessionForAttendanceWindow,
                incomingRoster,
                reqUser: req.user,
                existingRoster: existingRoster,
                reqIp: req.ip
            });
            await assertRollingCapacityOneSessionRosterOrThrow({
                classData,
                session: sessionForAttendanceWindow,
                roster: incomingRoster,
                reqUser: req.user
            });
            const orgPolicyCatalogSave = await attendanceMatrixPolicyModel.getPolicyCatalogForOrg(
                classData?.orgId || getActiveOrgIdOrThrow(req.user)
            );
            const sessionMinutesSave = attendanceMatrixMetricsService.scheduledMinutesFromSession(
                sessionForAttendanceWindow,
                attendanceMatrixPolicyModel.DEFAULT_POLICY.scheduledMinutes
            );
            const orgPolicyLayerSave = attendanceMatrixMetricsService.pickOrgPolicyLayerForMinutes(
                orgPolicyCatalogSave,
                sessionMinutesSave
            );
            const matrixPolicySave = attendanceMatrixMetricsService.resolvePolicy(classData, orgPolicyLayerSave);
            const enabledAttendanceStatuses = attendanceMatrixMetricsService.resolveEnabledAttendanceStatuses(classData);
            const attendanceAccessSave = await attendanceAccessService.buildAttendanceAccess(req.user, req.ip);
            const canDeleteAttendanceFilesSave = Boolean(attendanceAccessSave.canDeleteFiles);
            const canMarkExcusedSave = Boolean(attendanceAccessSave.canMarkExcused);
            const canEditExcuseReferenceSave = Boolean(attendanceAccessSave.canEditExcuseReference);
            const canEditStudentRosterNoteSave = Boolean(attendanceAccessSave.canEditStudentRosterNote);

            await cleanupRemovedExcuseAttachments(existingRoster, incomingRoster, {
                canDeleteFiles: canDeleteAttendanceFilesSave
            });
            const canOverrideReportConduct = await sessionConductReportLockService.canOverrideReportLinkedConductLock(
                req.user,
                req.ip
            );
            const submittedConductLockPersonIdSet = await sessionConductReportLockService.buildSubmittedConductLockPersonIdSet({
                classId,
                sessionId,
                reqUser: req.user
            });
            const naMarkingPolicyForSave = await attendanceNaMarkingAccessService.loadNaMarkingPolicyForOrg(
                classData?.orgId || getActiveOrgIdOrThrow(req.user)
            );
            for (const incRec of incomingRoster) {
                const incomingPersonId = cleanPersonId(incRec?.personId);
                if (!incomingPersonId) continue;
                const existRec = existingRoster.find((r) => idsEqual(r.personId, incomingPersonId)) || {};
                if (attendanceNaMarkingAccessService.isManualNaStatusChange({
                    priorStatus: existRec.attendance,
                    nextStatus: incRec.attendance
                })) {
                    await attendanceNaMarkingAccessService.assertCanMarkManualNa({
                        reqUser: req.user,
                        ipAddress: req.ip,
                        policy: naMarkingPolicyForSave
                    });
                }
            }
            const mergedSessionRoster = incomingRoster.map((incRec) => {
                const incomingPersonId = cleanPersonId(incRec.personId);
                if (!incomingPersonId) return null;
                const existRec = existingRoster.find((r) => idsEqual(r.personId, incomingPersonId)) || {};
                const attendance = attendanceMatrixMetricsService.assertAttendanceStatusAllowedForSave({
                    status: incRec.attendance,
                    enabledStatuses: enabledAttendanceStatuses,
                    previousStatus: existRec.attendance,
                    allowSystemNotApplicable: true
                });
                assertLateAttendanceMinutesPresent({
                    ...incRec,
                    personId: incomingPersonId,
                    attendance
                });
                const existingClassEffort = normalizeSessionRatingPercent(existRec.classEffortPercent, null);
                const existingClassParticipation = normalizeSessionRatingPercent(existRec.classParticipationPercent, null);
                const existingRespectsTeachers = normalizeSessionRatingPercent(existRec.respectsTeachersPercent, null);
                const existingRespectsStudents = normalizeSessionRatingPercent(existRec.respectsStudentsPercent, null);
                const conductLockedByReport = !canOverrideReportConduct && (
                    sessionConductReportLockService.isRosterConductLockedByReport(existRec)
                    || submittedConductLockPersonIdSet.has(incomingPersonId)
                );
                const excuseFields = resolveAttendanceExcuseFieldsForSave({
                    canOverride,
                    canMarkExcused: canMarkExcusedSave,
                    incoming: incRec,
                    existing: existRec
                });
                const timingFields = sessionAttendanceTimingDetailService.resolveAttendanceTimingFieldsForSave(
                    incRec,
                    existRec,
                    sessionForAttendanceWindow,
                    sessionMinutesSave
                );
                const merged = {
                    personId: incomingPersonId,
                    attendance,
                    ...timingFields,
                    lateExcused: excuseFields.lateExcused,
                    earlyLeaveExcused: excuseFields.earlyLeaveExcused,
                    absenceExcused: excuseFields.absenceExcused,
                    excuseRef: resolveRosterExcuseRefForSave({
                        canOverride,
                        canMarkExcused: canMarkExcusedSave,
                        canEditExcuseReference: canEditExcuseReferenceSave,
                        incoming: incRec,
                        existing: existRec
                    }),
                    excuseAttachment: resolveExcuseAttachmentForRosterMerge(
                        incRec,
                        existRec,
                        canDeleteAttendanceFilesSave
                    ),
                    classEffortPercent: conductLockedByReport
                        ? existingClassEffort
                        : (canOverride
                            ? (incRec.classEffortPercent === undefined
                                ? existingClassEffort
                                : normalizeSessionRatingPercent(incRec.classEffortPercent, null))
                            : (incRec.classEffortPercent === undefined
                                ? existingClassEffort
                                : normalizeSessionRatingPercent(incRec.classEffortPercent, null))),
                    classParticipationPercent: conductLockedByReport
                        ? existingClassParticipation
                        : (canOverride
                            ? (incRec.classParticipationPercent === undefined
                                ? existingClassParticipation
                                : normalizeSessionRatingPercent(incRec.classParticipationPercent, null))
                            : (incRec.classParticipationPercent === undefined
                                ? existingClassParticipation
                                : normalizeSessionRatingPercent(incRec.classParticipationPercent, null))),
                    respectsTeachersPercent: conductLockedByReport
                        ? existingRespectsTeachers
                        : (canOverride
                            ? (incRec.respectsTeachersPercent === undefined
                                ? existingRespectsTeachers
                                : normalizeSessionRatingPercent(incRec.respectsTeachersPercent, null))
                            : (incRec.respectsTeachersPercent === undefined
                                ? existingRespectsTeachers
                                : normalizeSessionRatingPercent(incRec.respectsTeachersPercent, null))),
                    respectsStudentsPercent: conductLockedByReport
                        ? existingRespectsStudents
                        : (canOverride
                            ? (incRec.respectsStudentsPercent === undefined
                                ? existingRespectsStudents
                                : normalizeSessionRatingPercent(incRec.respectsStudentsPercent, null))
                            : (incRec.respectsStudentsPercent === undefined
                                ? existingRespectsStudents
                                : normalizeSessionRatingPercent(incRec.respectsStudentsPercent, null))),
                    conductSavedAt: conductLockedByReport
                        ? (existRec.conductSavedAt || resolveConductSavedAtForRosterMerge(incRec, existRec))
                        : resolveConductSavedAtForRosterMerge(incRec, existRec),
                    ...(conductLockedByReport ? {
                        conductLockedByReportAt: existRec.conductLockedByReportAt,
                        conductLockedByReportInstanceId: existRec.conductLockedByReportInstanceId
                    } : {}),
                    notes: resolveRosterStudentNoteForSave({
                        canOverride,
                        canEditStudentRosterNote: canEditStudentRosterNoteSave,
                        incoming: incRec,
                        existing: existRec
                    }),
                    comments: existRec.comments || []
                };
                const ruled = attendanceMatrixMetricsService.applyAttendanceMatrixRosterRules(
                    merged,
                    matrixPolicySave,
                    enabledAttendanceStatuses
                );
                return {
                    ...ruled,
                    attendance: attendanceMatrixMetricsService.coerceAttendanceStatusToEnabled(
                        ruled.attendance,
                        enabledAttendanceStatuses
                    )
                };
            }).filter(Boolean);
            const incomingIdSet = new Set(
                mergedSessionRoster.map((row) => cleanPersonId(row?.personId)).filter(Boolean)
            );
            const preservedConductRosterRows = [];
            existingRoster.forEach((existRec) => {
                const pid = cleanPersonId(existRec?.personId);
                if (!pid || incomingIdSet.has(pid)) return;
                if (!sessionConductService.rosterRowHasSavedConduct(existRec)
                    && !sessionConductService.rosterRowHasRatedConduct(existRec)) {
                    return;
                }
                preservedConductRosterRows.push({ ...existRec });
            });
            rosterForCompletionAttendanceCheck = mergedSessionRoster;
            originalSession.roster = mergedSessionRoster.concat(preservedConductRosterRows);
            pendingAttendanceChangeLog = {
                beforeRoster: existingRoster,
                afterRoster: originalSession.roster,
                sessionId,
                sessionDate: String(originalSession?.date || '').trim()
            };
        }

        if (!wasCompletion && willBeCompletion && !shouldSkipInstructionalPayload) {
            const rosterToCheck = rosterForCompletionAttendanceCheck
                ?? (Array.isArray(originalSession.roster) ? originalSession.roster : []);
            const unmarkedStudents = attendanceMatrixMetricsService.listRosterRowsWithUnmarkedAttendance(rosterToCheck);
            if (unmarkedStudents.length) {
                const blockMessage = 'This session cannot be marked completed until attendance is recorded for every student on the roster.';
                if (req.headers['x-ajax-request']) {
                    return res.status(400).json({
                        status: 'error',
                        code: 'UNMARKED_ATTENDANCE_BLOCK_COMPLETION',
                        message: blockMessage,
                        data: { unmarkedStudents }
                    });
                }
                throw new Error(blockMessage);
            }
        }

        if (!shouldSkipInstructionalPayload && req.body?.gradebooks !== undefined) {
            let rawGradebooks = req.body.gradebooks;
            if (typeof rawGradebooks === 'string') {
                rawGradebooks = JSON.parse(rawGradebooks || '[]');
            }
            originalSession.gradebooks = await normalizeSessionGradebooksForSave(
                classData,
                originalSession,
                rawGradebooks,
                req.user
            );
        }
        let metadataChanged = false;
        if (canOverride) {
            ({ changed: metadataChanged } = applyAdminSessionMetadataUpdate(
                originalSession,
                normalizedMetadataBody,
                { canOverride, canManageCoTeachers, canToggleCoTeacherEdit }
            ));
        } else if (canEditOneOnOneSessionSchedule && teacherOneOnOneScheduleAccess?.allowed) {
            ({ changed: metadataChanged } = oneOnOneSessionScheduleService.applyTeacherOneOnOneScheduleFields(
                originalSession,
                normalizedMetadataBody
            ));
        }
        await assertSessionManagerSessionWithinClassWindowOrThrow(classData, originalSession, req.user);
        if (metadataChanged) {
            assertSessionManagerSessionWithinCycleWindowOrThrow(classData, originalSession);

            const mergedSessions = sessions.map((row, idx) => (idx === sessionIndex ? originalSession : row));
            if (canEditOneOnOneSessionSchedule && !canOverride && teacherOneOnOneScheduleAccess?.allowed) {
                try {
                    await oneOnOneSessionScheduleService.validateTeacherOneOnOneScheduleChange({
                        classData,
                        sessions: mergedSessions,
                        sessionId,
                        workingSession: originalSession,
                        reqUser: req.user,
                        oneOnOneContext: teacherOneOnOneScheduleAccess.oneOnOneContext,
                        studentToPersonMap: teacherOneOnOneScheduleAccess.studentToPersonMap
                    });
                } catch (scheduleError) {
                    if (scheduleError?.name === 'OneOnOneSessionScheduleBlockedError') {
                        const payload = {
                            status: 'error',
                            code: scheduleError.code,
                            message: scheduleError.message
                        };
                        if (scheduleError.code === oneOnOneSessionScheduleService.ERROR_CODES.METADATA_CONFLICTS) {
                            payload.data = {
                                conflicts: oneOnOneSessionScheduleService.mapConflictsForClient(
                                    scheduleError.conflicts,
                                    originalSession
                                )
                            };
                        }
                        if (req.headers['x-ajax-request']) {
                            return res.status(409).json(payload);
                        }
                        throw scheduleError;
                    }
                    throw scheduleError;
                }
            } else {
                const conflicts = await detectSessionConflicts({
                    classId,
                    sessions: mergedSessions,
                    activeOrgId: classData?.orgId || getActiveOrgIdOrThrow(req.user),
                    reqUser: req.user,
                    fallbackTeacherId: resolveSessionTeacherId(originalSession),
                    includeExternalScheduleConflicts: true,
                    externalFocusSessionIds: [sessionId]
                });
                if (Array.isArray(conflicts) && conflicts.length && !forceMetadataConflicts) {
                    const warningMessage = 'Schedule conflicts were detected for the updated session date, time, or teacher.';
                    if (req.headers['x-ajax-request']) {
                        return res.status(409).json({
                            status: 'warning',
                            code: 'SESSION_METADATA_CONFLICTS',
                            message: warningMessage,
                            data: {
                                requiresConfirmation: true,
                                conflicts: conflicts.slice(0, 12).map((row) => ({
                                    date: row?.date || originalSession.date,
                                    teacherName: row?.teacherName || '',
                                    conflictClass: row?.conflictClass || 'schedule conflict',
                                    existTime: row?.existTime || ''
                                }))
                            }
                        });
                    }
                    throw new Error(warningMessage);
                }
            }
            originalSession.audit = {
                ...(originalSession.audit || {}),
                lastUpdateUser: toPublicId(req.user?.id || req.user?.username || ''),
                lastUpdateDateTime: new Date().toISOString()
            };
        }

        await schoolDataService.saveClassSessions(classId, sessions, req.user, persistAccessContext);

        if (pendingAttendanceChangeLog) {
            const rosterChanges = attendanceChangeLogService.diffRosterAttendanceChanges(
                pendingAttendanceChangeLog.beforeRoster,
                pendingAttendanceChangeLog.afterRoster
            );
            if (rosterChanges.length) {
                await attendanceChangeLogService.appendChanges({
                    orgId: classData?.orgId || getActiveOrgIdOrThrow(req.user),
                    classId,
                    sessionId: pendingAttendanceChangeLog.sessionId,
                    sessionDate: pendingAttendanceChangeLog.sessionDate,
                    source: 'session_save',
                    changes: rosterChanges,
                    reqUser: req.user
                });
            }
        }

        await classEnrollmentSessionApplicabilityService.recomputeSessionCappedEnrollmentCompletionsForClass({
            classData,
            sessions,
            reqUser: req.user,
            activeOrgId: classData?.orgId || getActiveOrgIdOrThrow(req.user)
        });

        const isAutosaveRequest = String(req.body?.trigger || '').trim() === 'autosave';
        if (!isAutosaveRequest) {
            const indexService = require('../../services/school/schoolIndexService');
            await indexService.rebuildIndexesForClass(classId);
        }

        if (req.headers['x-ajax-request']) {
            const message = removedMakeupCount > 0
                ? `Removed ${removedMakeupCount} linked make-up session(s) and saved session data successfully.`
                : 'Session data saved successfully.';
            return res.json({ status: 'success', message });
        }
        res.redirect(`/school/classes/sessions/${classId}/${sessionId}`);
    } catch (error) {
        if (req.headers['x-ajax-request']) {
            const payload = { status: 'error', message: error.message };
            if (error.code) payload.code = error.code;
            return res.status(error.statusCode || 400).json(payload);
        }
        res.status(error.statusCode || 400).render('error', { title: 'Error', message: error.message, user: req.user });
    }
}

async function normalizeSessionGradebooksForSave(classData, session, rawList, reqUser) {
    const sessionSkillPolicy = await loadSessionSkillPolicy(classData, session, reqUser);
    const existingGradebookById = new Map(
        (Array.isArray(session?.gradebooks) ? session.gradebooks : [])
            .map((row) => [String(row?.id || '').trim(), row])
            .filter(([id]) => id)
    );
    const enrichedRoster = await buildEnrichedSessionRosterForMutation({
        classData,
        session,
        reqUser
    });
    const personIds = [...new Set(enrichedRoster.map((r) => cleanPersonId(r.personId)).filter(Boolean))];
    const attendanceByPerson = new Map();
    enrichedRoster.forEach((r) => {
        const pid = cleanPersonId(r.personId);
        if (pid) {
            attendanceByPerson.set(
                pid,
                attendanceMatrixMetricsService.normalizeStatus(
                    r.attendance,
                    ''
                )
            );
        }
    });
    const classIdForSessions = toPublicId(classData?.id);
    const allClassSessions = classIdForSessions
        ? await schoolDataService.getClassSessions(classIdForSessions, reqUser)
        : [];
    const sourceSessionsById = new Map(
        (Array.isArray(allClassSessions) ? allClassSessions : [])
            .map((row) => [String(row?.sessionId || row?.id || '').trim(), row])
            .filter(([id]) => id)
    );
    const accessPolicy = await sessionAccessPolicyModel.getPolicyForOrg(classData?.orgId || '');
    const gradebookActivityMakeup = accessPolicy?.gradebookActivityMakeup || {};
    return sessionGradebookService.normalizeSessionGradebooksFromRequest(rawList, {
        personIds,
        attendanceByPerson,
        existingGradebookById,
        sessionSkillPolicy,
        mergeHistoricalGradebookSkills,
        sourceSessionsById,
        currentSessionDate: String(session?.date || '').trim(),
        gradebookActivityMakeup
    });
}

async function assertSessionGradebookEditable(req, { classId, sessionId }) {
    const { classData, sessions, persistAccessContext } = await loadSessionManageScope(classId, req, {
        sessionId,
        sessionDate: resolveSessionDateFromRequest(req)
    });
    const { index: sessionIndex } = findSessionInList(sessions, sessionId, resolveSessionDateFromRequest(req));
    if (sessionIndex === -1) throw new Error('Session not found');
    assertSessionScopeForRequest(req, classData, sessions[sessionIndex]);
    await assertSessionManagerSessionWithinClassWindowOrThrow(classData, sessions[sessionIndex], req.user);

    const statusMap = await sessionStatusPolicyService.getStatusMap(classData?.orgId || getActiveOrgIdOrThrow(req.user), {
        includeInactive: true
    });
    if (isMakeUpRequiredSessionByMap(statusMap, sessions[sessionIndex])) {
        throw new Error('This original session is inactive because its status requires a make-up session. Gradebook is not available for this session. Create or open the make-up session instead.');
    }

    const isSessionLocked = sessions[sessionIndex].locked === true || String(sessions[sessionIndex].locked) === 'true';
    const isTimesheetApprovedLock = schoolDependencyService.isSessionTimesheetApprovedLock(sessions[sessionIndex]);
    const isAdministrativeSessionLock = isSessionLocked && !isTimesheetApprovedLock;
    let canOverride = await adminAuthorityService.isAdminForRequestAsync(
        req.user,
        SECTIONS.SCHOOL_CLASSES,
        OPERATIONS.UPDATE,
        { section: { id: SECTIONS.SCHOOL_CLASSES } }
    );

    if (isAdministrativeSessionLock && !canOverride) {
        throw new Error('This session is locked and cannot be edited.');
    }
    await sessionManagementService.assertSessionOperationAllowed({
        classId,
        sessionId,
        session: sessions[sessionIndex],
        classData,
        allSessions: sessions,
        reqUser: req.user,
        source: 'session_manager',
        operation: sessionManagementService.SESSION_OPERATIONS.SAVE_GRADEBOOK,
        orgId: classData?.orgId,
        orgTimeZone: req.orgTimeZone || req.user?.activeOrgTimeZone || '',
        canOverride,
        statusMap
    });

    return {
        classData,
        sessions,
        sessionIndex,
        session: sessions[sessionIndex],
        persistAccessContext
    };
}

async function getGradebookMakeupSources(req, res) {
    try {
        const { id: classId, sessionId } = req.params;
        const { classData, sessions, session } = await assertSessionGradebookEditable(req, { classId, sessionId });
        const accessPolicy = await sessionAccessPolicyModel.getPolicyForOrg(classData?.orgId || getActiveOrgIdOrThrow(req.user));
        const makeupPolicy = accessPolicy?.gradebookActivityMakeup || {};
        const rows = sessionGradebookMakeupService.listMakeupPickerRows({
            allSessions: sessions,
            currentSession: session,
            makeupPolicy
        });
        const description = sessionGradebookMakeupService.describeGradebookActivityMakeupWindow(makeupPolicy);
        return res.json({
            status: 'success',
            rows,
            lookbackDays: makeupPolicy.windowType === 'last_n_days'
                ? (Number(makeupPolicy.lookbackDays) || sessionGradebookMakeupService.MAKEUP_SOURCE_LOOKBACK_DAYS)
                : null,
            makeupWindow: {
                windowType: makeupPolicy.windowType || 'last_n_days',
                lookbackDays: makeupPolicy.lookbackDays ?? null,
                description
            }
        });
    } catch (error) {
        return res.status(400).json({ status: 'error', message: error.message });
    }
}

async function getGradebookMakeupActivities(req, res) {
    try {
        const { id: classId, sessionId } = req.params;
        const { session } = await assertSessionInstructionalActiveForRequest(classId, sessionId, req);
        const { makeupLinked } = sessionGradebookMakeupService.partitionGradebooksForSessionManagerClient(
            session.gradebooks
        );
        return res.json({ status: 'success', gradebooks: makeupLinked });
    } catch (error) {
        return res.status(400).json({ status: 'error', message: error.message });
    }
}

async function postGradebookMakeupFrom(req, res) {
    try {
        const { id: classId, sessionId } = req.params;
        const body = req.body && typeof req.body === 'object' ? req.body : {};
        const sourceSessionId = String(body.sourceSessionId || '').trim();
        const sourceGradebookId = String(body.sourceGradebookId || '').trim();
        if (!sourceSessionId || !sourceGradebookId) {
            throw new Error('Source session and activity are required.');
        }

        const { classData, sessions, session } = await assertSessionGradebookEditable(req, { classId, sessionId });
        const accessPolicy = await sessionAccessPolicyModel.getPolicyForOrg(classData?.orgId || getActiveOrgIdOrThrow(req.user));
        const makeupPolicy = accessPolicy?.gradebookActivityMakeup || {};
        const enrichedRoster = await buildEnrichedSessionRosterForMutation({
            classData,
            session,
            reqUser: req.user
        });
        const currentPersonIds = [...new Set(enrichedRoster.map((r) => cleanPersonId(r.personId)).filter(Boolean))];

        const preview = sessionGradebookMakeupService.previewMakeupGradebook({
            allSessions: sessions,
            currentSession: session,
            sourceSessionId,
            sourceGradebookId,
            currentPersonIds,
            makeupPolicy
        });

        return res.json({
            status: 'success',
            previewStatus: preview.status,
            messages: preview.messages || [],
            cohort: preview.cohort || null,
            gradebook: preview.gradebook || null
        });
    } catch (error) {
        return res.status(400).json({ status: 'error', message: error.message });
    }
}

async function saveSessionGradebooks(req, res) {
    try {
        const { id: classId, sessionId } = req.params;
        const { classData, sessions, sessionIndex, persistAccessContext } = await assertSessionGradebookEditable(req, { classId, sessionId });

        let rawList = req.body?.gradebooks;
        if (typeof rawList === 'string') {
            rawList = JSON.parse(rawList);
        }

        const normalized = await normalizeSessionGradebooksForSave(
            classData,
            sessions[sessionIndex],
            rawList,
            req.user
        );

        sessions[sessionIndex].gradebooks = normalized;
        await schoolDataService.saveClassSessions(classId, sessions, req.user, persistAccessContext);

        const indexService = require('../../services/school/schoolIndexService');
        await indexService.rebuildIndexesForClass(classId);

        if (req.headers['x-ajax-request']) {
            return res.json({ status: 'success', message: 'Gradebook activities saved.', gradebooks: normalized });
        }
        res.redirect(`/school/classes/${classId}/sessions/${sessionId}`);
    } catch (error) {
        if (req.headers['x-ajax-request']) return res.status(400).json({ status: 'error', message: error.message });
        res.status(400).render('error', { title: 'Error', message: error.message, user: req.user });
    }
}

async function showFinalGradesPage(req, res) {
    try {
        const classId = toPublicId(req.params.id);
        const { classData } = await getClassByIdWithOrgCheck(classId, req.user, buildRouteAccessContext(req));
        if (getClassRegistrationModeKey(classData) === 'rolling') {
            return res.redirect(`/school/classes/${encodeURIComponent(classId)}/enrollment-outcomes`);
        }
        const matrixPayload = await gradesMatrixController.buildGradesMatrixPayload(req, { classId, startDate: '', endDate: '' }, { includeAttendanceInFinal: true });
        const rawOfficial = classData.officialFinalGrades && typeof classData.officialFinalGrades === 'object' ? classData.officialFinalGrades : {};
        const official = finalGradesWorkflowService.normalizeOfficialFinalGradesMap(rawOfficial);
        const finalGradesCapabilities = await buildFinalGradeWorkflowCapabilities(req, classData);
        res.render('school/class/finalGrades', {
            title: `Final Grades: ${classData.title || ''}`,
            classData,
            matrixPayload,
            officialFinalGradesWorkflow: official,
            finalGradesCapabilities,
            user: req.user,
            actionStateId: req.actionStateId,
            includeModal: true
        });
    } catch (error) {
        res.status(500).render('error', { title: 'Error', message: error.message, user: req.user });
    }
}

async function postOfficialFinalGradesWorkflow(req, res) {
    try {
        const classId = toPublicId(req.params.id);
        const { classData } = await getClassByIdWithOrgCheck(classId, req.user, buildRouteAccessContext(req));
        if (getClassRegistrationModeKey(classData) === 'rolling') {
            return res.status(400).json({ status: 'error', message: 'Official final grades apply to term-based classes only.' });
        }
        const action = String(req.body?.action || '').trim();
        const personId = toPublicId(req.body?.personId || '');
        if (!personId) throw new Error('personId is required.');
        const scoreRaw = req.body?.score;
        const score = scoreRaw === undefined || scoreRaw === null || scoreRaw === '' ? null : Number(scoreRaw);
        const reason = String(req.body?.reason || '').trim();

        await assertFinalGradeWorkflowAccess(req, classData, action);

        const displayName = await resolveActorDisplayName(req.user);
        const actor = {
            userId: String(req.user?.id || req.user?.username || '').trim(),
            displayName
        };

        const existing = classData.officialFinalGrades && typeof classData.officialFinalGrades === 'object' ? classData.officialFinalGrades : {};
        const nextMap = finalGradesWorkflowService.applyWorkflowAction(existing, {
            action,
            personId,
            score,
            reason,
            actor
        });

        await schoolDataService.updateData('classes', classId, { officialFinalGrades: nextMap }, req.user);
        res.json({ status: 'success', message: 'Final grade workflow updated.', data: { personId, action } });
    } catch (error) {
        res.status(400).json({ status: 'error', message: error.message });
    }
}

async function saveSessionConduct(req, res) {
    try {
        const { id: classId, sessionId } = req.params;
        const sessionDate = resolveSessionDateFromRequest(req);
        const { classData, sessions, persistAccessContext } = await loadSessionManageScope(classId, req, {
            sessionId,
            sessionDate
        });
        const { index: sessionIndex } = findSessionInList(sessions, sessionId, sessionDate);
        if (sessionIndex === -1) {
            return res.status(404).json({ status: 'error', message: 'Session not found.' });
        }

        const session = sessions[sessionIndex];
        let canEditViaConductMatrix = false;
        try {
            const matrixEval = await accessService.evaluateAccess({
                user: req.user,
                sectionId: SECTIONS.SCHOOL_CLASS_CONDUCT_MATRIX,
                operationId: OPERATIONS.UPDATE,
                ipAddress: req.ip
            });
            canEditViaConductMatrix = matrixEval?.allowed === true;
        } catch (_) {
            canEditViaConductMatrix = false;
        }
        try {
            assertSessionScopeForRequest(req, classData, session, 'manageSession');
        } catch (scopeError) {
            if (!canEditViaConductMatrix) throw scopeError;
            schoolRecordAccessService.assertClassAccessible(
                classData,
                schoolRecordAccessService.resolveAccessFromRequest(req)
            );
        }
        await assertSessionManagerSessionWithinClassWindowOrThrow(classData, session, req.user);

        const isLocked = session.locked === true || String(session.locked) === 'true';
        const canOverride = await adminAuthorityService.isAdminForRequestAsync(
            req.user,
            SECTIONS.SCHOOL_CLASSES,
            OPERATIONS.UPDATE,
            { section: { id: SECTIONS.SCHOOL_CLASSES } }
        );
        const sessionAccess = schoolRecordAccessService.resolveAccessFromRequest(req);
        let canEditSessionForConduct = false;
        try {
            schoolRecordAccessService.assertSessionAccessible({
                classRow: classData,
                session,
                access: sessionAccess,
                context: 'manageSession'
            });
            canEditSessionForConduct = true;
        } catch (_accessError) {
            canEditSessionForConduct = false;
        }
        if (!canOverride && !canEditSessionForConduct && !canEditViaConductMatrix) {
            return res.status(403).json({ status: 'error', message: 'You do not have permission to manage class conduct for this session.' });
        }
        const isTimesheetApprovedLock = schoolDependencyService.isSessionTimesheetApprovedLock(session);
        const isAdministrativeSessionLock = isLocked && !isTimesheetApprovedLock;
        if (isAdministrativeSessionLock && !canOverride) {
            return res.status(403).json({ status: 'error', message: 'This session is locked. Class conduct cannot be changed.' });
        }
        await sessionManagementService.assertSessionOperationAllowed({
            classId,
            sessionId,
            session,
            classData,
            allSessions: sessions,
            reqUser: req.user,
            source: 'session_manager',
            operation: sessionManagementService.SESSION_OPERATIONS.SAVE_CONDUCT,
            orgId: classData?.orgId,
            orgTimeZone: req.orgTimeZone || req.user?.activeOrgTimeZone || '',
            canOverride
        });

        let incomingRoster = req.body?.roster;
        if (typeof incomingRoster === 'string') {
            try {
                incomingRoster = JSON.parse(incomingRoster);
            } catch (_) {
                throw new Error('Invalid conduct roster payload.');
            }
        }
        if (!Array.isArray(incomingRoster)) {
            throw new Error('Conduct roster is required.');
        }

        const canOverrideReportConduct = await sessionConductReportLockService.canOverrideReportLinkedConductLock(
            req.user,
            req.ip
        );
        const submittedConductLockPersonIdSet = await sessionConductReportLockService.buildSubmittedConductLockPersonIdSet({
            classId,
            sessionId,
            reqUser: req.user
        });
        const existingByPerson = new Map(
            (Array.isArray(session?.roster) ? session.roster : [])
                .map((row) => [String(row?.personId || '').trim(), row])
                .filter(([personId]) => Boolean(personId))
        );
        for (const inc of incomingRoster) {
            const personId = String(inc?.personId || '').trim();
            if (!personId) continue;
            await sessionConductReportLockService.assertCanEditRosterConduct({
                existingRow: existingByPerson.get(personId) || null,
                incomingRow: inc,
                reqUser: req.user,
                ipAddress: req.ip,
                classId,
                sessionId,
                submittedLockSet: submittedConductLockPersonIdSet
            });
        }

        if (sessionConductService.parseConductRequiredFlag(req.body?.enableReportStep, false)) {
            session.conductReportStepEnabled = true;
        }

        sessionConductService.applyConductRosterToSession(session, incomingRoster, {
            ready: sessionConductService.parseConductReadyFlag(req.body?.ready, true),
            userId: req.user?.id,
            canEditPersonConduct: (personId) => {
                const existing = existingByPerson.get(personId) || null;
                if (submittedConductLockPersonIdSet.has(String(personId || '').trim())) {
                    return canOverrideReportConduct;
                }
                if (!sessionConductReportLockService.isRosterConductLockedByReport(existing)) return true;
                return canOverrideReportConduct;
            }
        });
        sessions[sessionIndex] = session;
        await schoolDataService.saveClassSessions(classId, sessions, req.user, persistAccessContext);

        const ready = sessionConductService.isSessionConductReady(session);
        const savedConductCount = (session?.roster || []).filter((row) => sessionConductService.rosterRowHasRatedConduct(row)).length;
        return res.json({
            status: 'success',
            message: ready
                ? 'Class conduct saved. You can now fill reports for this session.'
                : 'Optional class conduct saved for the selected students.',
            conductReadyForReports: ready,
            conductReadyAt: session.conductReadyAt || null,
            conductReportStepEnabled: sessionConductService.parseConductReportStepEnabled(session)
        });
    } catch (error) {
        const statusCode = Number(error?.statusCode) || 400;
        return res.status(statusCode).json({ status: 'error', message: error.message || 'Failed to save class conduct.' });
    }
}

async function setSessionLock(req, res) {
    try {
        const { id: classId, sessionId } = req.params;
        const locked = parseBoolean(req.body?.locked, null);
        if (locked === null) {
            return res.status(400).json({ status: 'error', message: 'locked is required (true or false).' });
        }

        const canOverride = await adminAuthorityService.isAdminForRequestAsync(
            req.user,
            SECTIONS.SCHOOL_CLASSES,
            OPERATIONS.UPDATE,
            { section: { id: SECTIONS.SCHOOL_CLASSES } }
        );
        if (!canOverride) {
            return res.status(403).json({ status: 'error', message: 'You do not have permission to lock or unlock sessions.' });
        }

        const { classData } = await getClassByIdWithOrgCheck(classId, req.user, buildRouteAccessContext(req));
        const sessions = await schoolDataService.getClassSessions(classId, req.user);
        const { index: sessionIndex } = findSessionInList(sessions, sessionId, resolveSessionDateFromRequest(req));
        if (sessionIndex === -1) {
            return res.status(404).json({ status: 'error', message: 'Session not found.' });
        }
        assertSessionScopeForRequest(req, classData, sessions[sessionIndex]);
        await sessionManagementService.assertSessionOperationAllowed({
            classId,
            sessionId,
            session: sessions[sessionIndex],
            classData,
            allSessions: sessions,
            reqUser: req.user,
            source: 'session_manager',
            operation: locked
                ? sessionManagementService.SESSION_OPERATIONS.LOCK_SESSION
                : sessionManagementService.SESSION_OPERATIONS.UNLOCK_SESSION,
            orgId: classData?.orgId,
            canOverride
        });

        schoolDependencyService.applySessionAdminLock(sessions[sessionIndex], locked, req.user);
        await schoolDataService.saveClassSessions(classId, sessions, req.user);

        const updated = sessions[sessionIndex];
        return res.json({
            status: 'success',
            message: locked ? 'Session locked.' : 'Session unlocked.',
            locked: updated.locked === true || String(updated.locked) === 'true',
            lockReason: String(updated.lockReason || '')
        });
    } catch (error) {
        return res.status(400).json({ status: 'error', message: error.message });
    }
}

async function listActiveClassDefinitionTemplates(reqUser, activeOrgId) {
  const allTemplates = await schoolDataService.fetchAllData('classTemplates', {}, reqUser);
  return (Array.isArray(allTemplates) ? allTemplates : [])
    .filter((row) => String(row?.status || '').trim().toLowerCase() === 'active')
    .filter((row) => String(row?.orgId || '') === String(activeOrgId))
    .sort((a, b) => String(a?.name || '').localeCompare(String(b?.name || '')));
}

function mapClassDefinitionTemplateOption(template) {
  const snapshot = template?.snapshot && typeof template.snapshot === 'object' ? template.snapshot : {};
  const registrationMode = String(snapshot.registrationMode || 'term_based').trim().toLowerCase();
  return {
    id: String(template?.id || '').trim(),
    code: String(template?.code || '').trim(),
    name: String(template?.name || '').trim(),
    titlePattern: String(template?.titlePattern || '').trim(),
    registrationMode
  };
}

async function listTeachersForCreateFromTemplate(reqUser, activeOrgId) {
  const accessContext = schoolDataService.buildRouteAccessContext({ user: reqUser });
  const teachers = await schoolDataService.fetchAllData('teachers', {}, reqUser, accessContext);
  const persons = await schoolPersonAccessService.listActiveOrgPersons({
    reqUser,
    query: { limit: 5000 }
  });
  const personMap = new Map((Array.isArray(persons) ? persons : []).map((person) => [
    String(person?.id || person?.personId || '').trim(),
    person
  ]));
  const seen = new Set();
  const items = [];
  (Array.isArray(teachers) ? teachers : []).forEach((teacher) => {
    const orgId = String(teacher?.orgId || '').trim();
    if (orgId && orgId !== String(activeOrgId)) return;
    const status = String(teacher?.status || 'active').trim().toLowerCase();
    if (status && !['active', ''].includes(status)) return;
    const personId = String(teacher?.personId || '').trim();
    if (!personId || seen.has(personId)) return;
    seen.add(personId);
    const person = personMap.get(personId) || { id: personId };
    const picker = schoolPersonAccessService.toPickerRow(person);
    const firstName = picker.firstName || String(teacher?.firstName || '').trim();
    const lastName = picker.lastName || String(teacher?.lastName || '').trim();
    const displayName = picker.displayName || personId;
    items.push({
      personId,
      firstName,
      lastName,
      label: displayName
    });
  });
  items.sort((a, b) => String(a.label || '').localeCompare(String(b.label || '')));
  return items;
}

async function resolveTeacherForTemplateTitle(req, teacherPersonId) {
  const personId = String(teacherPersonId || '').trim();
  if (!personId) throw new Error('Select a teacher for this class.');
  const person = await schoolPersonAccessService.getPersonById({ reqUser: req.user, personId });
  const displayName = schoolPersonAccessService.formatPersonName(person || {}, personId) || personId;
  const titleToken = classTemplateNamingService.normalizeTeacherTitleToken(person || { firstName: displayName });
  if (!titleToken) throw new Error('Teacher name is required for the class title.');
  return { personId, displayName, titleToken };
}

function buildTitlePatternInputs(reqBody, teacherTitleToken) {
  return {
    teacherName: teacherTitleToken,
    period: reqBody?.period,
    studentCount: reqBody?.studentCount,
    format: reqBody?.format,
    startDate: reqBody?.startDate
  };
}

async function showCreateClassFromTemplate(req, res) {
  return res.redirect('/school/classes');
}

async function bootstrapCreateClassFromTemplate(req, res) {
  try {
    await assertCreateOrgContextOrThrow(req.user);
    const activeOrgId = getActiveOrgIdOrThrow(req.user);
    const templates = (await listActiveClassDefinitionTemplates(req.user, activeOrgId))
      .map(mapClassDefinitionTemplateOption);
    const teachers = await listTeachersForCreateFromTemplate(req.user, activeOrgId);
    return res.json({
      status: 'success',
      orgToday: resolveOrgTodayFromRequest(req),
      actionStateId: req.actionStateId || '',
      templates,
      teachers
    });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message });
  }
}

async function previewClassTemplateTitle(req, res) {
  try {
    const templateId = String(req.body?.templateId || req.query?.templateId || '').trim();
    const template = templateId
      ? await schoolDataService.getDataById('classTemplates', templateId, req.user)
      : null;
    const pattern = String(template?.titlePattern || req.body?.titlePattern || '').trim();
    const teacherPersonId = String(req.body?.teacherPersonId || '').trim();
    let teacherTitleToken = '';
    if (teacherPersonId) {
      const teacher = await resolveTeacherForTemplateTitle(req, teacherPersonId);
      teacherTitleToken = teacher.titleToken;
    } else if (req.body?.teacherName) {
      teacherTitleToken = classTemplateNamingService.normalizeTeacherTitleToken(req.body.teacherName);
    }
    const title = classTemplateNamingService.previewTitle(pattern, buildTitlePatternInputs(req.body, teacherTitleToken));
    return res.json({ status: 'success', title });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message });
  }
}

async function createClassFromTemplate(req, res) {
  const priorBody = req.body;
  try {
    await assertCreateOrgContextOrThrow(req.user);
    const activeOrgId = getActiveOrgIdOrThrow(req.user);
    const templateId = String(req.body?.templateId || '').trim();
    if (!templateId) throw new Error('Select a class template.');

    const template = await schoolDataService.getDataById('classTemplates', templateId, req.user);
    if (!template) throw new Error('Class template not found.');
    assertOrgAccess(template, activeOrgId, req.user, { orgField: 'orgId' });
    if (String(template?.status || '').trim().toLowerCase() !== 'active') {
      throw new Error('Selected template is not active.');
    }

    const studentCount = classTemplateNamingService.normalizeStudentCount(
      req.body?.studentCount ?? req.body?.maxCapacity
    );
    const teacher = await resolveTeacherForTemplateTitle(req, req.body?.teacherPersonId || req.body?.instructorId);
    const teacherPersonId = teacher.personId;
    const teacherName = teacher.displayName;

    const registrationMode = String(template?.snapshot?.registrationMode || 'term_based').trim().toLowerCase();
    const startDate = String(req.body?.startDate || '').trim();
    if (registrationMode === 'rolling' && !startDate) {
      throw new Error('Start date is required for rolling templates.');
    }

    const titleOverride = String(req.body?.title || '').trim();
    const computedTitle = classTemplateNamingService.applyTitlePattern(
      template.titlePattern,
      buildTitlePatternInputs(req.body, teacher.titleToken)
    );
    const title = titleOverride || computedTitle;

    const snapshotBase = { ...(template.snapshot && typeof template.snapshot === 'object' ? template.snapshot : {}) };
    snapshotBase.enrollment = {
      ...(snapshotBase.enrollment && typeof snapshotBase.enrollment === 'object' ? snapshotBase.enrollment : {}),
      maxCapacity: studentCount,
      students: []
    };
    const snapshotWithDates = applyStartDateToSnapshot(snapshotBase, registrationMode === 'rolling' ? startDate : '');
    const mergedBody = snapshotToClassFormBody(snapshotWithDates, {
      title,
      cycleStartDate: registrationMode === 'rolling' ? startDate : (snapshotWithDates.cycleStartDate || '')
    });
    mergedBody.enrollment = JSON.stringify({
      maxCapacity: studentCount,
      students: []
    });
    mergedBody.instructors = JSON.stringify([{
      personId: teacherPersonId,
      name: teacherName || teacherPersonId,
      role: 'Primary',
      status: 'active'
    }]);
    mergedBody.sessions = '[]';
    mergedBody.actionStateId = priorBody?.actionStateId || req.actionStateId || '';

    req.body = mergedBody;
    await addClass(req, res);
  } catch (error) {
    req.body = priorBody;
    if (isAjax(req)) return res.status(400).json({ status: 'error', message: error.message });
    return res.status(400).render('error', { title: 'Error', message: error.message, user: req.user });
  }
}

module.exports = {
  listClasses, showAddForm, showAddWizardForm, addClass, showCreateClassFromTemplate, bootstrapCreateClassFromTemplate, createClassFromTemplate, previewClassTemplateTitle, showEditForm, showEditWizardForm, editClass, deleteClass,
  showResolveCycleLinksPage, showDeletePreparationPage, getDeletePreparationApi,
  showClassStorageIntegrityPage, getClassStorageIntegrityScanApi, postClassStorageIntegrityApplyApi,
  getCycleLinkBlockersApi, unlinkCycleLinkApi, unlinkAllCycleLinksApi,
  getClassTemplate,
  checkConflicts,
  previewTeacherAssignmentImpact,
  saveSession, saveSessionGradebooks, getGradebookMakeupSources, getGradebookMakeupActivities, postGradebookMakeupFrom, manageSession, showAttendanceRosterOrderEditor, saveAttendanceRosterOrder, resetAttendanceRosterOrder, previewClassSessionDelete, uploadSessionFile, createMakeupSession, deleteLinkedMakeupSession, listMergeEligibleTeachers, previewSessionMerge, executeSessionMerge, unmergeSession, prepareSessionReportAssignment, assignReportToSession, getBookCoveringSummaryForSession, createBookCoveringForSession, deleteBookCoveringForSession, listSessionBookCoveringAssignedBooks, getSessionBookCoveringAssignedBookDetail, upsertSessionBookCoveringEntry, deleteSessionBookCoveringEntry, getSessionTeachingOutlineContext, listSessionReportInstances, deleteSessionReportInstance, getSessionReportGradebookSkillCoverage, getSessionConductPrefill, listSessionStudentCases, saveSessionStudentCase, updateSessionStudentCaseStatus, deleteSessionStudentCase, deleteClassSession,
  saveSessionConduct,
  setSessionLock,
  showFinalGradesPage,
  postOfficialFinalGradesWorkflow,
  _skillAccessTest: {
    normalizePostedSkillIds,
    resolveClassSkillIdsOrThrow,
    loadSessionSkillPolicy,
    mergeHistoricalSessionSkills,
    mergeHistoricalGradebookSkills
  }
};




