// MVC/controllers/school/classRollingEnrollmentController.js
const fs = require('fs').promises;
const path = require('path');
const schoolDataService = require('../../services/school/schoolDataService');
const schoolStudentMgmtEmbedService = require('../../services/school/schoolStudentMgmtEmbedService');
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
const idempotencyGuardService = require('../../services/school/idempotencyGuardService');
const registrationIntegrityService = require('../../services/school/registrationIntegrityService');
const subjectPrerequisiteEngineService = require('../../services/school/subjectPrerequisiteEngineService');
const registrationFinanceLifecycleService = require('../../services/school/registrationFinanceLifecycleService');
const registrationStatusLifecycleService = require('../../services/school/registrationStatusLifecycleService');
const academicLedgerService = require('../../services/school/academicLedgerService');
const academicSnapshotService = require('../../services/school/academicSnapshotService');
const classEnrollmentReadService = require('../../services/school/classEnrollmentReadService');
const classEnrollmentSessionApplicabilityService = require('../../services/school/classEnrollmentSessionApplicabilityService');
const classEnrollmentPeriodModel = require('../../models/school/classEnrollmentPeriodModel');
const classEnrollmentPlanningService = require('../../services/school/classEnrollmentPlanningService');
const rollingEnrollmentSessionAlignmentService = require('../../services/school/rollingEnrollmentSessionAlignmentService');
const rollingEnrollmentWorkspaceService = require('../../services/school/rollingEnrollmentWorkspaceService');
const rollingEnrollmentFunderService = require('../../services/school/rollingEnrollmentFunderService');
const clbPlacementPriorCreditService = require('../../services/school/clbPlacementPriorCreditService');
const studentProgramPriorSubjectController = require('./studentProgramPriorSubjectController');
const rollingEnrollmentPeriodFilterService = require('../../services/school/rollingEnrollmentPeriodFilterService');
const rollingEnrollmentExcelExportService = require('../../services/school/rollingEnrollmentExcelExportService');
const rollingEnrollmentEngineService = require('../../services/school/rollingEnrollmentEngineService');
const enrollmentSessionMarksService = require('../../services/school/enrollmentSessionMarksService');
const enrollmentHoldService = require('../../services/school/enrollmentHoldService');
const rollingEnrollmentAttendanceReportService = require('../../services/school/rollingEnrollmentAttendanceReportService');
const extensionEnrollmentService = require('../../services/school/extensionEnrollmentService');
const enrollmentMoveService = require('../../services/school/enrollmentMoveService');
const enrollmentClassMoveService = require('../../services/school/enrollmentClassMoveService');
const classEnrollmentVoidPurgeService = require('../../services/school/classEnrollmentVoidPurgeService');
const studentClaimNumberService = require('../../services/school/studentClaimNumberService');
const sessionEnrollmentPickerService = require('../../services/school/sessionEnrollmentPickerService');
const sessionConflictDetectionService = require('../../services/school/sessionConflictDetectionService');
const classCycleEnrollmentPolicyService = require('../../services/school/classCycleEnrollmentPolicyService');
const classEnrollmentDeleteService = require('../../services/school/classEnrollmentDeleteService');
const schoolPersonAccessService = require('../../services/school/schoolPersonAccessService');
const { buildVoidPatch } = require('../../models/school/voidRecordMetadata');
const gradesMatrixController = require('./gradesMatrixController');
const accessService = requireCoreModule('MVC/services/security/index');
const finalGradesWorkflowService = require('../../services/school/finalGradesWorkflowService');
const leaveRequestService = require('../../services/school/leaveRequestService');
const classEnrollmentPeriodProgressService = require('../../services/school/classEnrollmentPeriodProgressService');
const sessionEnrollmentContextService = require('../../services/school/sessionEnrollmentContextService');
const sessionAttendanceEditAccessService = require('../../services/school/sessionAttendanceEditAccessService');
const schoolFileService = require('../../services/school/schoolFileService');
const schoolRepositories = require('../../repositories/school');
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
const attendanceMatrixPolicyModel = require('../../models/school/attendanceMatrixPolicyModel');
const attendanceMatrixMetricsService = require('../../services/school/attendanceMatrixMetricsService');
const attendanceAccessService = require('../../services/school/attendanceAccessService');
const enrollmentCloseReasonPolicyModel = require('../../models/school/enrollmentCloseReasonPolicyModel');
const { enrichProgramChoices, buildProgramLookup } = require('../../services/school/programRegistrationChoiceUtils');
const PERSON_QUERY_OPTIONS = Object.freeze({ enrichment: { includeSchoolRoles: false } });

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

function cleanPersonId(id) {
    return toPublicId(id);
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
        const person = await schoolPersonAccessService.getPersonById({ reqUser, personId: pid });
        const label = schoolPersonAccessService.formatPersonName(person, '');
        if (label) return label.slice(0, 160);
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
    programIdForPosting = '',
    billingAccountId = '',
    studentDetail = null,
    enrichStudentMemo = false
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

    const resolvedBillingAccountId = toPublicId(billingAccountId)
      || toPublicId(student?.studentAccountId || '');

    const previewRows = transactionDefinitionPreviewService.buildPreviewRows(
        definition,
        postingAccounts,
        classData?.orgId,
        {
            amount: classFeeAmount,
            studentAccountId: resolvedBillingAccountId,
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

    const memoAwareItems = enrichStudentMemo
      ? rollingEnrollmentFunderService.appendStudentDetailToDraftMemos(items, {
          studentId: studentDetail?.studentId || student?.id,
          studentLabel: studentDetail?.studentLabel || ''
        })
      : items;

    const draftTransactionItems = programRegistrationDraftService.normalizeDraftTransactionItems(memoAwareItems);
    const draftPreviewRows = programRegistrationDraftService.buildDraftPreviewRowsFromItems(draftTransactionItems);
    const totalAmount = roundMoney(draftPreviewRows.reduce((sum, row) => sum + Number(row.amount || 0), 0));

    if (!draftTransactionItems.length || !draftPreviewRows.length) {
        throw new Error('No transaction rows were generated for this chargeable class enrollment.');
    }

    return {
        billingMode,
        isChargeable: true,
        feeCategory,
        billingAccountId: resolvedBillingAccountId,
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

async function getSessionStatusMetaForOrg(orgId) {
    const definitions = await sessionStatusPolicyService.getStatusDefinitions(orgId, { includeInactive: true });
    return sessionStatusPolicyService.buildClientStatusMeta(definitions);
}

function getActiveSessionStatusMeta(statusMeta = []) {
    const rows = (Array.isArray(statusMeta) ? statusMeta : []).filter((row) => row?.active !== false);
    return rows.length ? rows : (Array.isArray(statusMeta) ? statusMeta : []);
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
    return schoolDataService.buildRouteAccessContext(req);
}

async function mergeResolvedClaimFieldsIntoPayload(enrollmentPayload, req) {
    const studentId = toPublicId(enrollmentPayload?.studentId);
    if (!studentId) return enrollmentPayload;
    const body = req.body || {};
    if (body.claimNumberId === undefined && body.claimNumber === undefined) {
        return enrollmentPayload;
    }
    const resolved = await studentClaimNumberService.resolveEnrollmentClaimFieldsForStudent(
        studentId,
        {
            claimNumberId: body.claimNumberId,
            claimNumber: body.claimNumber
        },
        req.user,
        buildRouteAccessContext(req)
    );
    return { ...enrollmentPayload, ...resolved };
}

async function resolveClaimPatchFromRequest(req, studentId, periodRow = null) {
    const sid = toPublicId(studentId);
    const body = req.body || {};
    if (!sid) return {};
    if (body.claimNumberId === undefined && body.claimNumber === undefined) return {};
    const resolved = await studentClaimNumberService.resolveEnrollmentClaimFieldsForStudent(
        sid,
        {
            claimNumberId: body.claimNumberId !== undefined
                ? body.claimNumberId
                : (periodRow?.claimNumberId || ''),
            claimNumber: body.claimNumber !== undefined
                ? body.claimNumber
                : (periodRow?.claimNumber || '')
        },
        req.user,
        buildRouteAccessContext(req)
    );
    return {
        claimNumberId: resolved.claimNumberId,
        claimNumber: resolved.claimNumber
    };
}

async function getClassByIdWithOrgCheck(classId, reqUser, accessContext = {}) {
    const activeOrgId = getActiveOrgIdOrThrow(reqUser);
    const classData = await schoolDataService.getDataById('classes', classId, reqUser, accessContext);
    if (!classData) throw new Error('Class not found');
    assertClassOrgAccess(classData, activeOrgId, reqUser);
    return { classData, activeOrgId };
}

function normalizeDateOnlyValue(value) {
    const token = String(value || '').trim();
    if (!token) return '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(token)) return token;
    const parsed = new Date(token);
    if (Number.isNaN(parsed.getTime())) return '';
    return parsed.toISOString().slice(0, 10);
}

function resolveValidEnrollmentReferenceDate(req) {
    const orgToday = resolveOrgTodayFromRequest(req);
    const asOf = normalizeDateOnlyValue(req.query?.validAsOf);
    return asOf || orgToday;
}

function isActivePeriodOnDate(row, referenceDate = '', orgToday = '') {
    const day = normalizeDateOnlyValue(referenceDate) || normalizeDateOnlyValue(orgToday) || resolveOrgTodayFromContext({ orgToday });
    const start = normalizeDateOnlyValue(row?.startDate);
    if (start && start > day) return false;
    const effectiveEnd = normalizeDateOnlyValue(classEnrollmentSessionApplicabilityService.periodEffectiveEndDate(row))
        || normalizeDateOnlyValue(row?.endDate);
    if (effectiveEnd && effectiveEnd < day) return false;
    if (classEnrollmentSessionApplicabilityService.isManualCloseBeforeCapTargetSatisfied(row)) return true;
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

function resolveSessionExamLinkByDateTime(allocation = {}, session = {}) {
    const sessionDate = normalizeDateOnlyValue(session?.date);
    const sessionStart = normalizeClockTime(session?.startTime);
    const sourceDate = normalizeDateOnlyValue(
        allocation?.extensions?.sourceSession?.sessionDate
        || allocation?.windowStartLocalDate
        || allocation?.scheduling?.windowStartLocalDate
    );
    const sourceStart = normalizeClockTime(
        allocation?.extensions?.sourceSession?.startTime
        || allocation?.windowStartLocalTime
        || allocation?.scheduling?.windowStartLocalTime
    );
    if (!sessionDate || !sourceDate || sessionDate !== sourceDate) return false;
    if (!sessionStart || !sourceStart) return true;
    return sessionStart === sourceStart;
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

async function resolveSessionRosterPersonIds({ classData, session, reqUser, students = [] } = {}) {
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
        source: String(enrollmentSnapshot?.source || 'canonical')
    };
}

async function buildClassEnrollmentPeriodMetrics(reqUser, classIds = [], orgToday = '') {
    const idSet = new Set((Array.isArray(classIds) ? classIds : []).map((id) => toPublicId(id)).filter(Boolean));
    const rows = await schoolDataService.getAccessibleClassEnrollmentPeriods(reqUser);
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

async function buildClassLifecycleContext(classData, reqUser) {
    const classId = toPublicId(classData?.id);
    const metricsMap = await buildClassEnrollmentPeriodMetrics(reqUser, [classId]);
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
        cycleStartDate: String(classData?.cycleStartDate || '').trim(),
        cycleEndDate: String(classData?.cycleEndDate || '').trim(),
        isClosedForNewEnrollment: classData?.isClosedForNewEnrollment === true
            || String(classData?.isClosedForNewEnrollment || '').trim().toLowerCase() === 'true',
        activePeriodCount: Number(metrics.activePeriodCount || 0),
        openPeriodCount: Number(metrics.openPeriodCount || 0),
        totalPeriodCount: Number(metrics.totalPeriodCount || 0),
        previousClass: previousClass ? { id: toPublicId(previousClass.id), title: String(previousClass.title || previousClass.id || '').trim() } : null,
        nextClass: nextClass ? { id: toPublicId(nextClass.id), title: String(nextClass.title || nextClass.id || '').trim() } : null
    };
}

const ROLLING_ENROLLMENT_TABLE_NAME = 'Rolling_Enrollment_Periods_List';
const ROLLING_ENROLLMENT_SEARCHABLE_FIELDS = Object.freeze([
  'studentLabel',
  'studentId',
  'startDate',
  'endDate',
  'status',
  'funderLabel',
  'funderType',
  'funderId'
]);

async function loadActiveFunderOptions(reqUser, orgId) {
  const orgToken = toPublicId(orgId);
  if (!orgToken) return [];
  const rows = await schoolDataService.fetchAllData('funders', {}, reqUser);
  const scoped = (Array.isArray(rows) ? rows : []).filter((row) => {
    if (!idsEqual(row?.orgId, orgToken)) return false;
    return String(row?.status || '').trim().toLowerCase() === 'active';
  });
  const personById = await schoolPersonAccessService.buildPersonByIdMap({
    reqUser,
    personIds: scoped.map((row) => row.personId)
  });
  return scoped
    .map((row) => {
      const id = toPublicId(row?.id);
      if (!id) return null;
      const personId = toPublicId(row?.personId);
      const label = schoolPersonAccessService.formatPersonName(personById.get(personId), id)
        || String(personById.get(personId)?.organizationProfile?.legalName || '').trim()
        || id;
      return {
        id,
        label,
        funderAccountId: toPublicId(row?.funderAccountId || '') || '',
        personId
      };
    })
    .filter(Boolean)
    .sort((a, b) => String(a.label || '').localeCompare(String(b.label || '')));
}

function attachFunderLabelsToPeriodRows(periodRows, funderOptions = []) {
  const labelById = new Map(
    (Array.isArray(funderOptions) ? funderOptions : []).map((row) => [String(row.id), String(row.label || row.id)])
  );
  return (Array.isArray(periodRows) ? periodRows : []).map((row) => ({
    ...row,
    funderLabel: rollingEnrollmentFunderService.resolveEnrollmentFunderLabel(row, labelById)
  }));
}

function formatOrgProgramDisplayLabel(program) {
  if (!program || typeof program !== 'object') return '';
  const code = String(program.code || '').trim();
  const name = String(program.name || program.title || program.programName || '').trim();
  return [code, name].filter(Boolean).join(' - ') || name;
}

function attachProgramLabelsToPeriodRows(periodRows, orgPrograms) {
  const lookup = buildProgramLookup(orgPrograms);
  return (Array.isArray(periodRows) ? periodRows : []).map((row) => {
    const programId = toPublicId(row?.programId);
    if (!programId) return row;
    const existing = String(row?.programLabel || '').trim();
    if (existing && existing !== programId) return row;
    const program = lookup.get(programId);
    const label = formatOrgProgramDisplayLabel(program) || programId;
    return { ...row, programLabel: label };
  });
}

function buildRollingProgramLabelById(orgPrograms) {
  const out = {};
  (Array.isArray(orgPrograms) ? orgPrograms : []).forEach((program) => {
    const programId = toPublicId(program?.id);
    if (!programId) return;
    const label = formatOrgProgramDisplayLabel(program);
    if (label) out[programId] = label;
  });
  return out;
}

async function loadFunderRecordOrThrow(reqUser, orgId, funderId) {
  const id = toPublicId(funderId);
  if (!id) throw new Error('Selected funder was not found.');
  const funder = await schoolDataService.getDataById('funders', id, reqUser);
  if (!funder || !idsEqual(funder?.orgId, orgId)) {
    throw new Error('Selected funder was not found.');
  }
  return funder;
}

async function resolveEnrollmentFunderBillingContext({
  reqUser,
  orgId,
  student,
  funderId,
  funderType,
  chargeable = false,
  studentLabel = ''
} = {}) {
  const normalized = rollingEnrollmentFunderService.normalizeEnrollmentFunderSelection({ funderId, funderType });
  let funderRecord = null;
  if (!rollingEnrollmentFunderService.isSelfFund(normalized.funderId)) {
    funderRecord = await loadFunderRecordOrThrow(reqUser, orgId, normalized.funderId);
  }
  const billingAccountId = rollingEnrollmentFunderService.resolveEnrollmentBillingAccountId({
    funderId: normalized.funderId,
    student,
    funderRecord,
    chargeable
  });
  return {
    ...normalized,
    authorizationRef: '',
    billingAccountId,
    funderRecord,
    studentDetail: {
      studentId: toPublicId(student?.id || ''),
      studentLabel: String(studentLabel || '').trim()
    },
    isSelfFund: rollingEnrollmentFunderService.isSelfFund(normalized.funderId)
  };
}

async function attachStudentLabelsToEnrollmentPeriodRows(periodRows, user, students = null) {
  const studentClaimNumberService = require('../../services/school/studentClaimNumberService');
  const effectiveStudents = Array.isArray(students)
    ? students
    : await schoolDataService.fetchAllData('students', {}, user);
  const personById = await schoolPersonAccessService.buildPersonByIdMap({
    reqUser: user,
    personIds: (Array.isArray(effectiveStudents) ? effectiveStudents : []).map((student) => student.personId)
  });
  const lookup = buildEnrollmentPeriodStudentLabelLookup(effectiveStudents, personById);
  const studentById = new Map(
    (Array.isArray(effectiveStudents) ? effectiveStudents : [])
      .map((student) => [toPublicId(student?.id), student])
      .filter(([id]) => id)
  );
  return (Array.isArray(periodRows) ? periodRows : []).map((row) => {
    const display = resolveEnrollmentPeriodStudentDisplay(row?.studentId, lookup);
    const studentRow = studentById.get(toPublicId(row?.studentId));
    const enriched = studentClaimNumberService.enrichPeriodClaimFields(row, studentRow);
    return {
      ...enriched,
      studentLabel: display.studentLabel,
      studentRecordId: display.studentRecordId,
      studentGender: display.studentGender
    };
  });
}

function resolveStudentGenderToken(person) {
  return String(person?.demographics?.gender || person?.gender || '').trim().toLowerCase();
}

function buildEnrollmentPeriodStudentLabelLookup(students = [], personById = new Map()) {
  const byStudentId = new Map();
  const byPersonId = new Map();
  (Array.isArray(students) ? students : []).forEach((student) => {
    const studentId = toPublicId(student?.id);
    const personId = toPublicId(student?.personId);
    if (!studentId) return;
    const person = personById.get(personId);
    const name = schoolPersonAccessService.formatPersonName(person, studentId);
    const label = student?.studentNumber ? `${name} (${student.studentNumber})` : name;
    const entry = {
      label,
      studentRecordId: studentId,
      studentGender: resolveStudentGenderToken(person)
    };
    byStudentId.set(studentId, entry);
    if (personId) byPersonId.set(personId, entry);
  });
  return { byStudentId, byPersonId };
}

function resolveEnrollmentPeriodStudentDisplay(studentId, lookup = {}) {
  const token = toPublicId(studentId);
  if (!token) return { studentLabel: '', studentRecordId: '', studentGender: '' };
  const direct = lookup.byStudentId?.get(token);
  if (direct) {
    return {
      studentLabel: direct.label || token,
      studentRecordId: direct.studentRecordId || token,
      studentGender: String(direct.studentGender || '').trim().toLowerCase()
    };
  }
  const byPerson = lookup.byPersonId?.get(token);
  if (byPerson) {
    return {
      studentLabel: byPerson.label || token,
      studentRecordId: byPerson.studentRecordId || token,
      studentGender: String(byPerson.studentGender || '').trim().toLowerCase()
    };
  }
  return { studentLabel: token, studentRecordId: token, studentGender: '' };
}

async function attachSessionProgressToEnrollmentPeriodRows(periodRows, classData, user, students = null) {
  return classEnrollmentPeriodProgressService.attachSessionProgressToEnrollmentPeriodRows(
    periodRows,
    classData,
    user,
    students
  );
}

async function enrichCycleRolloverPreviewStudentLabels(preview, user) {
  const studentRows = Array.isArray(preview?.carryForwardPreview?.students)
    ? preview.carryForwardPreview.students
    : [];
  if (!studentRows.length) return preview;

  const students = await schoolDataService.fetchAllData('students', {}, user);
  const personById = await schoolPersonAccessService.buildPersonByIdMap({
    reqUser: user,
    personIds: (Array.isArray(students) ? students : []).map((student) => student.personId)
  });
  const studentLabelMap = new Map((Array.isArray(students) ? students : []).map((student) => {
    const studentId = toPublicId(student?.id);
    const personId = toPublicId(student?.personId);
    const name = schoolPersonAccessService.formatPersonName(personById.get(personId), studentId);
    const studentNumber = String(student?.studentNumber || '').trim();
    return [studentId, studentNumber ? `${name} (${studentNumber})` : name];
  }));

  return {
    ...preview,
    carryForwardPreview: {
      ...preview.carryForwardPreview,
      students: studentRows.map((row) => {
        const studentId = toPublicId(row?.studentId);
        return {
          ...row,
          studentLabel: studentLabelMap.get(studentId) || studentId
        };
      })
    }
  };
}

async function listRollingEnrollmentClasses(req, res) {
  try {
    let query = await buildDataServiceQuery(req.query);
    const searchDefaultKeyword = settingService.getValue('app', 'searchDefaultKeyword') || 'aaa';
    if (query.q === searchDefaultKeyword) query = {};

    const rows = await schoolDataService.fetchData('classes', query, req.user, buildRouteAccessContext(req));
    const rollingClasses = (Array.isArray(rows) ? rows : []).filter((row) => getClassRegistrationModeKey(row) === 'rolling');
    const orgs = await dataService.fetchData('organizations', {}, req.user);
    const classIds = rollingClasses.map((row) => toPublicId(row?.id)).filter(Boolean);
    const periodMetricsMap = await buildClassEnrollmentPeriodMetrics(req.user, classIds, resolveOrgTodayFromRequest(req));
    const searchableFields = await inferSearchableFields(rollingClasses, { exclude: ['audit', 'attachments'] });
    const classTitleMap = new Map(rollingClasses.map((row) => [toPublicId(row?.id), String(row?.title || '').trim()]));

    const enriched = rollingClasses.map((classRow) => {
      const org = orgs.find((o) => idsEqual(o.id, classRow.orgId));
      const classId = toPublicId(classRow?.id);
      const metrics = periodMetricsMap.get(classId) || { activePeriodCount: 0, openPeriodCount: 0 };
      const previousClassId = toPublicId(classRow?.previousClassId);
      const nextClassId = toPublicId(classRow?.nextClassId);
      return {
        ...classRow,
        orgName: org ? org.identity?.displayName || org.name : `Unknown Org (#${classRow.orgId})`,
        activePeriodCount: Number(metrics.activePeriodCount || 0),
        openPeriodCount: Number(metrics.openPeriodCount || 0),
        previousClassTitle: previousClassId ? (classTitleMap.get(previousClassId) || previousClassId) : '',
        nextClassTitle: nextClassId ? (classTitleMap.get(nextClassId) || nextClassId) : ''
      };
    });

    const { data, pagination } = paginate(enriched, req.query);

    if (isAjax(req)) return res.json({ status: 'success', results: data, pagination });

    res.render('school/class/rollingEnrollmentClassList', {
      title: 'Rolling Enrollment',
      tableName: 'Rolling_Enrollment_Classes_List',
      data,
      searchableFields,
      includeModal: true,
      includeModal_Table: true,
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

async function showRollingEnrollmentPage(req, res) {
  try {
    const { classData } = await getClassByIdWithOrgCheck(req.params.id, req.user, buildRouteAccessContext(req));
    assertRollingWorkflowEnabledForClass(req, classData);
    const lifecycleContext = await buildClassLifecycleContext(classData, req.user);

    const [periods, students, funderOptions] = await Promise.all([
      schoolDataService.getClassEnrollmentPeriodsByClassId(classData.id, req.user),
      schoolDataService.fetchAllData('students', {}, req.user),
      loadActiveFunderOptions(req.user, classData.orgId)
    ]);

    const personById = await schoolPersonAccessService.buildPersonByIdMap({
      reqUser: req.user,
      personIds: (Array.isArray(students) ? students : []).map((student) => student.personId)
    });
    const studentLabelLookup = buildEnrollmentPeriodStudentLabelLookup(students, personById);
    const studentOptions = (Array.isArray(students) ? students : [])
      .map((student) => {
        const studentId = toPublicId(student?.id);
        const personId = toPublicId(student?.personId);
        const label = schoolPersonAccessService.formatPersonName(personById.get(personId), studentId);
        return {
          id: studentId,
          personId,
          studentNumber: String(student?.studentNumber || '').trim(),
          label: student?.studentNumber ? `${label} (${student.studentNumber})` : label,
          gender: resolveStudentGenderToken(personById.get(personId))
        };
      })
      .filter((row) => row.id)
      .sort((a, b) => String(a.label || '').localeCompare(String(b.label || '')));

    let periodRows = (Array.isArray(periods) ? periods : [])
      .slice()
      .sort((a, b) => String(a?.startDate || '').localeCompare(String(b?.startDate || '')))
      .map((row) => {
        const display = resolveEnrollmentPeriodStudentDisplay(row?.studentId, studentLabelLookup);
        return {
          ...row,
          studentLabel: display.studentLabel,
          studentRecordId: display.studentRecordId,
          studentGender: display.studentGender
        };
      });
    const orgPrograms = await schoolDataService.fetchAllData('programs', {}, req.user);
    periodRows = attachFunderLabelsToPeriodRows(periodRows, funderOptions);
    periodRows = attachProgramLabelsToPeriodRows(periodRows, orgPrograms);

    periodRows = rollingEnrollmentPeriodFilterService.filterEnrollmentPeriodRows(periodRows, req.query, {
      orgToday: resolveOrgTodayFromRequest(req),
      searchableFields: ROLLING_ENROLLMENT_SEARCHABLE_FIELDS
    });
    periodRows = await attachSessionProgressToEnrollmentPeriodRows(periodRows, classData, req.user, students);
    periodRows = rollingEnrollmentPeriodFilterService.markValidEnrollmentOnPeriodRows(
      periodRows,
      resolveValidEnrollmentReferenceDate(req)
    );

    const orgIdForPolicies = String(classData?.orgId || req.user?.activeOrgId || '').trim();
    const enrollmentCloseReasonPolicy = await enrollmentCloseReasonPolicyModel.getPolicyForOrg(orgIdForPolicies);
    const enrollmentCloseReasons = Array.isArray(enrollmentCloseReasonPolicy?.reasons)
      ? enrollmentCloseReasonPolicy.reasons
      : [];
    const canManageEnrollmentCloseReasons = isSchoolRequestAdmin(
      req.user,
      SECTIONS.SCHOOL_CLASSES,
      OPERATIONS.UPDATE
    );

    const rollingProgramChoicesBase = buildRollingEnrollmentProgramChoices(classData);
    const enrollmentProgramChoices = enrichProgramChoices(rollingProgramChoicesBase, buildProgramLookup(orgPrograms));
    const rollingProgramLabelById = buildRollingProgramLabelById(orgPrograms);

    res.render('school/class/rollingEnrollment', {
      title: `Rolling Enrollment: ${classData?.title || classData?.id || ''}`,
      classData,
      lifecycleContext,
      studentOptions,
      funderOptions,
      periodRows,
      enrollmentProgramChoices,
      rollingProgramLabelById,
      canCreateProgramRegistrations: await canCreateOrgScopedItem(req.user, { scopeLabel: 'program registrations' }),
      canCreatePriorSubjectCredits: await canAccessSchoolOperation(req.user, SECTIONS.SCHOOL_PRIOR_SUBJECT_CREDITS, OPERATIONS.CREATE),
      tableName: ROLLING_ENROLLMENT_TABLE_NAME,
      searchableFields: [...ROLLING_ENROLLMENT_SEARCHABLE_FIELDS],
      includeModal: true,
      includeModal_Table: true,
      print: true,
      filters: req.query,
      hasRollingFiltersApplied: rollingEnrollmentPeriodFilterService.hasRollingEnrollmentFiltersApplied(req.query),
      enrollmentGroupOptions: rollingEnrollmentPeriodFilterService.ENROLLMENT_GROUP_OPTIONS,
      periodStatusOptions: rollingEnrollmentPeriodFilterService.PERIOD_STATUS_OPTIONS,
      targetTypeOptions: rollingEnrollmentPeriodFilterService.TARGET_TYPE_OPTIONS,
      orgToday: resolveOrgTodayFromRequest(req),
      user: req.user,
      actionStateId: req.actionStateId,
      canManageEnrollmentOffice: isSchoolRequestAdmin(req.user, SECTIONS.SCHOOL_CLASSES, OPERATIONS.UPDATE),
      canEditStudentClb: await canAccessSchoolOperation(req.user, SECTIONS.SCHOOL_STUDENTS, OPERATIONS.UPDATE),
      canViewStudentAcademicOverview: await canAccessSchoolOperation(req.user, SECTIONS.SCHOOL_ACADEMIC_LEDGER, OPERATIONS.READ_ALL),
      canOpenStudentAttendanceReport: (await attendanceAccessService.buildAttendanceReportAccess(req.user, req.ip)).canOpenReport,
      canOpenAttendanceMatrix: (await attendanceAccessService.buildAttendanceAccess(req.user, req.ip)).canOpenMatrix,
      enrollmentCloseReasons,
      canManageEnrollmentCloseReasons,
      canPurgeVoidEnrollments: adminAuthorityService.isSuperAdmin(req.user),
      ...schoolStudentMgmtEmbedService.embedRenderLocals(req, { htmlClass: 'rolling-enrollment-page' })
    });
  } catch (error) {
    res.status(500).render('error', { title: 'Error', error, message: error.message, user: req.user });
  }
}

async function purgeVoidClassEnrollmentPeriod(req, res) {
  try {
    const periodId = toPublicId(req.params?.periodId || req.body?.periodId || '');
    if (!periodId) throw new Error('periodId is required.');
    const accessContext = buildRouteAccessContext(req);
    const periodRow = await schoolDataService.getDataById(
      'classEnrollmentPeriods',
      periodId,
      req.user,
      { ...accessContext, includeVoided: true }
    );
    if (!periodRow) throw new Error('Enrollment period not found.');
    const { classData } = await getClassByIdWithOrgCheck(periodRow.classId, req.user, accessContext);
    assertRollingWorkflowEnabledForClass(req, classData);
    const result = await classEnrollmentVoidPurgeService.purgeVoidEnrollmentPeriod({
      periodId,
      periodRow,
      classRow: classData,
      reqUser: req.user,
      accessContext: { ...accessContext, includeVoided: true },
      reason: String(req.body?.reason || '').trim()
    });
    return res.json({
      status: 'success',
      message: 'Void enrollment permanently removed from the database.',
      ...result
    });
  } catch (error) {
    const status = Number(error?.statusCode) || 400;
    return res.status(status).json({
      status: 'error',
      message: error.message,
      code: error.code || undefined
    });
  }
}

async function listClassEnrollmentPeriods(req, res) {
  try {
    const { classData, periodRows } = await buildRollingEnrollmentExportRows(req);
    return res.json({
      status: 'success',
      message: 'Class enrollment periods loaded.',
      classId: classData.id,
      count: periodRows.length,
      items: periodRows
    });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message });
  }
}

function resolveClassTeacherName(classData = {}) {
  const instructors = Array.isArray(classData?.instructors) ? classData.instructors : [];
  const primary = instructors.find((row) => row && (row.primary === true || row.isPrimary === true))
    || instructors[0]
    || null;
  return String(primary?.name || primary?.displayName || '').trim();
}

async function buildRollingEnrollmentExportRows(req) {
  const classId = toPublicId(
    req.params.id
    || req.params.classId
    || req.query.classId
    || req.query.id
    || ''
  );
  if (!classId) throw new Error('classId is required.');
  const { classData } = await getClassByIdWithOrgCheck(classId, req.user, buildRouteAccessContext(req));
  assertRollingWorkflowEnabledForClass(req, classData);

  const periods = await schoolDataService.getClassEnrollmentPeriodsByClassId(classData.id, req.user);
  let periodRows = (Array.isArray(periods) ? periods : [])
    .slice()
    .sort((a, b) => {
      const aStart = String(a?.startDate || '');
      const bStart = String(b?.startDate || '');
      if (aStart !== bStart) return aStart.localeCompare(bStart);
      const aSeq = Number.parseInt(String(a?.sequenceNo || ''), 10);
      const bSeq = Number.parseInt(String(b?.sequenceNo || ''), 10);
      return (Number.isFinite(aSeq) ? aSeq : 0) - (Number.isFinite(bSeq) ? bSeq : 0);
    });

  const [students, funderOptions, orgPrograms] = await Promise.all([
    schoolDataService.fetchAllData('students', {}, req.user),
    loadActiveFunderOptions(req.user, classData.orgId),
    schoolDataService.fetchAllData('programs', {}, req.user)
  ]);
  periodRows = await attachStudentLabelsToEnrollmentPeriodRows(periodRows, req.user, students);
  periodRows = attachFunderLabelsToPeriodRows(periodRows, funderOptions);
  periodRows = attachProgramLabelsToPeriodRows(periodRows, orgPrograms);
  periodRows = rollingEnrollmentPeriodFilterService.filterEnrollmentPeriodRows(periodRows, req.query, {
    orgToday: resolveOrgTodayFromRequest(req),
    searchableFields: ROLLING_ENROLLMENT_SEARCHABLE_FIELDS
  });
  periodRows = await attachSessionProgressToEnrollmentPeriodRows(periodRows, classData, req.user, students);
  periodRows = rollingEnrollmentPeriodFilterService.markValidEnrollmentOnPeriodRows(
    periodRows,
    resolveValidEnrollmentReferenceDate(req)
  );

  return { classData, periodRows, students };
}

async function exportRollingEnrollmentExcel(req, res) {
  try {
    const { classData, periodRows } = await buildRollingEnrollmentExportRows(req);
    const { buffer, filename } = await rollingEnrollmentExcelExportService.buildRollingEnrollmentExcelWorkbook({
      classData,
      className: classData?.title || classData?.id,
      teacherName: resolveClassTeacherName(classData),
      periodRows
    });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Content-Length', buffer.length);
    return res.status(200).send(buffer);
  } catch (error) {
    const wantsJson = String(req.headers.accept || '').includes('application/json')
      || String(req.headers['x-ajax-request'] || '') === 'true';
    if (wantsJson) {
      return res.status(400).json({ status: 'error', message: error.message });
    }
    return res.status(400).send(error.message || 'Unable to export rolling enrollment Excel.');
  }
}

async function showCycleRolloverWizard(req, res) {
  try {
    const { classData } = await getClassByIdWithOrgCheck(req.params.id, req.user, buildRouteAccessContext(req));
    assertRollingWorkflowEnabledForClass(req, classData);
    const lifecycleContext = await buildClassLifecycleContext(classData, req.user);
    res.render('school/class/cycleRolloverWizard', {
      title: `Cycle Rollover Wizard: ${classData?.title || classData?.id || ''}`,
      classData,
      lifecycleContext,
      includeModal: true,
      user: req.user,
      actionStateId: req.actionStateId
    });
  } catch (error) {
    res.status(500).render('error', { title: 'Error', error, message: error.message, user: req.user });
  }
}

async function previewCycleRollover(req, res) {
  try {
    const classId = toPublicId(req.params.classId || req.body?.classId || '');
    if (!classId) throw new Error('classId is required.');
    const { classData } = await getClassByIdWithOrgCheck(classId, req.user, buildRouteAccessContext(req));
    assertRollingWorkflowEnabledForClass(req, classData);

    const preview = await schoolDataService.previewNextClassCycleFromTemplate(classData.id, {
      cycleStartDate: String(req.body?.cycleStartDate || '').trim(),
      cycleEndDate: String(req.body?.cycleEndDate || '').trim(),
      currentCycleEndDate: String(req.body?.currentCycleEndDate || '').trim()
    }, req.user);
    const enrichedPreview = await enrichCycleRolloverPreviewStudentLabels(preview, req.user);

    return res.json({
      status: 'success',
      message: 'Cycle rollover preview generated.',
      data: enrichedPreview
    });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message });
  }
}

function buildRollingEnrollmentProgramChoices(classData) {
  const rows = Array.isArray(classData?.allowedProgramTerms) ? classData.allowedProgramTerms : [];
  const out = [];
  rows.forEach((row, index) => {
    const programId = toPublicId(row?.programId);
    if (!programId) return;
    const termId = toPublicId(row?.termId);
    const programName = String(row?.programName || '').trim();
    const programCode = String(row?.programCode || '').trim();
    const termName = String(row?.termName || '').trim();
    const termCode = String(row?.termCode || '').trim();
    let label = programName || programId;
    if (programCode) label += ` (${programCode})`;
    label += termId ? ` — ${termName || termCode || termId}` : ' — Any term';
    out.push({
      programId,
      termId: termId || '',
      label,
      order: Number(row?.order) || index + 1
    });
  });
  out.sort((a, b) => a.order - b.order);
  return out;
}

function rollingEnrollmentProgramChoiceLabel(choices, programId) {
  const pid = toPublicId(programId);
  if (!pid) return '';
  const row = (Array.isArray(choices) ? choices : []).find((choice) => idsEqual(choice?.programId, pid));
  return String(row?.label || row?.programId || pid).trim();
}

async function resolveOrgProgramDisplayLabel(req, programId, orgId) {
  const pid = toPublicId(programId);
  const classOrgId = toPublicId(orgId);
  if (!pid) return '';
  try {
    const program = await schoolDataService.getDataById('programs', pid, req.user);
    if (!program || (classOrgId && !idsEqual(program?.orgId, classOrgId))) return pid;
    return formatOrgProgramDisplayLabel(program) || pid;
  } catch (_) {
    return pid;
  }
}

function throwMissingProgramRegistrationForIntendedProgram(choices, programId) {
  const label = rollingEnrollmentProgramChoiceLabel(choices, programId) || toPublicId(programId);
  const error = new Error(
    `Not registered in ${label}. The student needs an approved program registration for the program you selected (within this class cycle) before enrollment can continue.`
  );
  error.code = 'MISSING_PROGRAM_REGISTRATION';
  error.repairProgramId = toPublicId(programId);
  throw error;
}

function parseShortcutIdArray(value) {
  if (Array.isArray(value)) return value.map((id) => toPublicId(id)).filter(Boolean);
  if (typeof value === 'string') {
    const raw = value.trim();
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.map((id) => toPublicId(id)).filter(Boolean);
    } catch (_) {}
    return [toPublicId(raw)].filter(Boolean);
  }
  return [];
}

async function canAccessSchoolOperation(reqUser, sectionId, operationId) {
  try {
    if (!reqUser || !sectionId || !operationId) return false;
    const result = await accessService.evaluateAccess({
      user: reqUser,
      sectionId,
      operationId
    });
    return result === true || result?.granted === true || result?.allowed === true;
  } catch (_) {
    return false;
  }
}

function buildRollingSubjectLabel(subject, fallbackId = '') {
  const id = toPublicId(fallbackId || subject?.id || subject?.subjectId || '');
  const code = String(subject?.code || '').trim();
  const title = String(subject?.title || subject?.name || '').trim();
  return [code || id, title].filter(Boolean).join(' - ') || id;
}

function extractRollingMissingPrerequisiteSubjects(preview, subjectCatalogMap) {
  const repair = preview?.prerequisiteEvaluation?.repair;
  if (repair && Array.isArray(repair.missingSubjects)) {
    return repair.missingSubjects.map((row) => ({ ...row }));
  }

  const messages = [
    ...(Array.isArray(preview?.issues) ? preview.issues : []),
    ...(Array.isArray(preview?.warnings) ? preview.warnings : [])
  ];
  const out = [];
  const seen = new Set();
  messages.forEach((issue) => {
    const message = String(issue || '').trim();
    const match = message.match(/^Missing prerequisite\(s\) for\s+([^:]+):\s+(.+?)\.?$/i);
    if (!match) return;
    const ownerLabel = String(match[1] || '').trim();
    String(match[2] || '')
      .split(',')
      .map((token) => toPublicId(token))
      .filter(Boolean)
      .forEach((subjectId) => {
        if (seen.has(subjectId)) return;
        seen.add(subjectId);
        const subject = subjectCatalogMap instanceof Map ? subjectCatalogMap.get(subjectId) : null;
        out.push({
          id: subjectId,
          label: buildRollingSubjectLabel(subject, subjectId),
          reason: ownerLabel ? `Required before ${ownerLabel}` : message
        });
      });
  });
  return out;
}

async function assertRollingProgramRegistrationShortcutContext(req, res, next) {
  try {
    const classId = toPublicId(req.params?.classId || req.body?.classId || '');
    if (!classId) throw new Error('classId is required.');

    const { classData } = await getClassByIdWithOrgCheck(classId, req.user, buildRouteAccessContext(req));
    assertRollingWorkflowEnabledForClass(req, classData);

    const choices = buildRollingEnrollmentProgramChoices(classData);
    if (!choices.length) {
      throw new Error('This class has no allowed programs configured. Add programs on the class Program / terms tab before registering students.');
    }

    const allowedProgramIds = new Set(choices.map((choice) => toPublicId(choice.programId)).filter(Boolean));
    const registrationId = toPublicId(req.params?.registrationId || req.params?.id || '');

    if (registrationId) {
      const registration = await schoolDataService.getDataById('studentProgramRegistrations', registrationId, req.user);
      if (!registration) throw new Error('Program registration draft was not found.');
      if (!idsEqual(registration?.orgId, classData?.orgId)) {
        throw new Error('Program registration is outside this class organization.');
      }
      if (!allowedProgramIds.has(toPublicId(registration?.programId))) {
        throw new Error('Program registration does not match an allowed program on this class.');
      }
      req.params.id = registrationId;
      return next();
    }

    const programId = toPublicId(req.body?.programId || '');
    const studentIds = parseShortcutIdArray(req.body?.studentIds);
    if (!programId) throw new Error('Program is required.');
    if (!allowedProgramIds.has(programId)) {
      throw new Error('Selected program is not allowed for this class.');
    }
    if (studentIds.length !== 1) {
      throw new Error('Rolling Enrollment shortcut supports one selected student at a time.');
    }

    const student = await schoolDataService.getDataById('students', studentIds[0], req.user);
    if (!student) throw new Error('Student not found.');
    if (!idsEqual(student?.orgId, classData?.orgId)) {
      throw new Error('Student organization does not match the class organization.');
    }

    req.body.classId = classId;
    req.body.programId = programId;
    req.body.studentIds = studentIds;
    return next();
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message || 'Unable to prepare program registration shortcut.' });
  }
}

function isApprovedTermRegistrationStatus(status) {
  return String(status || '').trim().toLowerCase() === 'registered';
}

async function resolveProgramRegistrationDateForRollingPreview(req, student, programId, body = {}) {
  const explicitId = toPublicId(body?.programRegistrationId);
  if (explicitId) {
    const reg = await schoolDataService.getDataById('studentProgramRegistrations', explicitId, req.user);
    return String(reg?.registrationDate || '').trim();
  }
  const studentId = toPublicId(student?.id);
  const pid = toPublicId(programId);
  if (!studentId || !pid) return '';
  const rows = await schoolDataService.fetchData('studentProgramRegistrations', {
    studentId__eq: studentId,
    page: 1,
    limit: 100
  }, req.user);
  const match = (Array.isArray(rows) ? rows : [])
    .filter((row) => idsEqual(row?.programId, pid)
      && registrationIntegrityService.isApprovedProgramRegistrationStatus(row?.status))
    .sort((a, b) => String(b.registrationDate || '').localeCompare(String(a.registrationDate || '')))[0];
  return String(match?.registrationDate || '').trim();
}

/**
 * Rolling enrollment: program/term come from the student's active program (and when required, term)
 * registrations that intersect the class allowedProgramTerms.
 * body.programId selects the intended program when the student has more than one matching registration.
 * Optional body.programRegistrationId further disambiguates a specific registration.
 */
async function resolveRollingEnrollmentProgramFromStudentRegistrations(req, classData, student, body = {}) {
  const choices = buildRollingEnrollmentProgramChoices(classData);
  if (!choices.length) {
    throw new Error('This class has no allowed programs configured. Add programs on the class Program / terms tab before enrolling.');
  }
  const classOrgId = toPublicId(classData?.orgId);
  const studentId = toPublicId(student?.id);
  if (!studentId || !classOrgId) {
    throw new Error('Student and class organization context are required.');
  }

  const explicitPrId = toPublicId(body?.programRegistrationId);
  const explicitProgramId = toPublicId(body?.programId);

  const [progRegRows, termRegRows] = await Promise.all([
    schoolDataService.fetchData('studentProgramRegistrations', {
      studentId__eq: studentId,
      page: 1,
      limit: 500
    }, req.user),
    schoolDataService.fetchData('studentTermRegistrations', {
      studentId__eq: studentId,
      page: 1,
      limit: 500
    }, req.user)
  ]);

  const progRegs = (Array.isArray(progRegRows) ? progRegRows : []).filter((r) => idsEqual(r?.orgId, classOrgId)
    && registrationIntegrityService.isApprovedProgramRegistrationStatus(r?.status));

  const termRegs = (Array.isArray(termRegRows) ? termRegRows : []).filter((r) => idsEqual(r?.orgId, classOrgId)
    && isApprovedTermRegistrationStatus(r?.status));

  const allowedProgramIds = new Set(choices.map((c) => c.programId));
  if (explicitProgramId && !allowedProgramIds.has(explicitProgramId)) {
    throw new Error('This enrollment\'s program is not allowed on this class.');
  }

  const termRegsByProgram = new Map();
  termRegs.forEach((tr) => {
    const pid = toPublicId(tr?.programId);
    if (!pid) return;
    if (!termRegsByProgram.has(pid)) termRegsByProgram.set(pid, []);
    termRegsByProgram.get(pid).push(tr);
  });
  termRegsByProgram.forEach((list) => {
    list.sort((a, b) => String(b.registrationDate || '').localeCompare(String(a.registrationDate || '')));
  });

  const candidates = [];
  const seen = new Set();
  let hasAllowedProgramRegistration = false;
  const skipReasons = [];

  for (const progReg of progRegs) {
    const pid = toPublicId(progReg?.programId);
    const prId = toPublicId(progReg?.id);
    if (!pid || !allowedProgramIds.has(pid)) continue;
    if (explicitProgramId && !idsEqual(pid, explicitProgramId)) continue;
    if (explicitPrId && !idsEqual(prId, explicitPrId)) continue;
    hasAllowedProgramRegistration = true;

    const regDate = String(progReg?.registrationDate || '');
    if (!classCycleEnrollmentPolicyService.isProgramRegistrationDateWithinCycle(classData, regDate)) {
      skipReasons.push({ reason: 'outside_cycle' });
      continue;
    }
    const programChoices = choices.filter((c) => idsEqual(c.programId, pid));

    for (const ch of programChoices) {
      const choiceTermId = toPublicId(ch.termId);
      if (choiceTermId) {
        const hasTerm = termRegs.some((tr) => idsEqual(tr.programId, pid) && idsEqual(tr.termId, choiceTermId));
        if (!hasTerm) {
          skipReasons.push({ reason: 'missing_required_term' });
          continue;
        }
        const key = `${prId}|${pid}|${choiceTermId}`;
        if (seen.has(key)) continue;
        seen.add(key);
        candidates.push({
          programId: pid,
          termId: choiceTermId,
          programRegistrationId: prId,
          score: 100,
          regDate
        });
      } else {
        const trList = termRegsByProgram.get(pid) || [];
        let termId = '';
        let score = 40;
        if (trList.length) {
          termId = toPublicId(trList[0].termId);
          score = 80;
        } else {
          const aptRow = (Array.isArray(classData?.allowedProgramTerms) ? classData.allowedProgramTerms : [])
            .find((row) => idsEqual(row?.programId, pid));
          termId = toPublicId(aptRow?.termId) || '';
          if (termId) score = 50;
        }
        const key = `${prId}|${pid}|${termId || '__empty__'}`;
        if (seen.has(key)) continue;
        seen.add(key);
        candidates.push({
          programId: pid,
          termId,
          programRegistrationId: prId,
          score,
          regDate
        });
      }
    }
  }

  if ((explicitPrId || explicitProgramId) && !candidates.length) {
    const explicitReg = progRegs.find((row) => idsEqual(row?.id, explicitPrId));
    if (explicitReg && allowedProgramIds.has(toPublicId(explicitReg?.programId))
      && !classCycleEnrollmentPolicyService.isProgramRegistrationDateWithinCycle(classData, explicitReg.registrationDate)) {
      throw new Error('The selected program registration date falls outside this class cycle window.');
    }

    if (explicitProgramId && !explicitPrId) {
      const intendedLabel = rollingEnrollmentProgramChoiceLabel(choices, explicitProgramId);
      const hasApprovedRegForIntended = progRegs.some((row) => idsEqual(row?.programId, explicitProgramId));
      if (!hasApprovedRegForIntended) {
        throwMissingProgramRegistrationForIntendedProgram(choices, explicitProgramId);
      }
      if (skipReasons.some((row) => row?.reason === 'outside_cycle')) {
        throw new Error(
          `Program registration for ${intendedLabel} is outside this class cycle window. Update the registration date or choose a different enrollment start date.`
        );
      }
      if (skipReasons.some((row) => row?.reason === 'missing_required_term')) {
        throw new Error(
          `Program registration for ${intendedLabel} is on file, but the required term registration is missing. Register the student in the required term, then check eligibility again.`
        );
      }
      throwMissingProgramRegistrationForIntendedProgram(choices, explicitProgramId);
    }

    const linkedProgramId = toPublicId(explicitReg?.programId);
    let linkedProgramLabel = '';
    if (linkedProgramId) {
      const choiceRow = choices.find((choice) => idsEqual(choice?.programId, linkedProgramId));
      linkedProgramLabel = choiceRow?.label
        ? String(choiceRow.label).trim()
        : await resolveOrgProgramDisplayLabel(req, linkedProgramId, classOrgId);
    }
    const requiredTerms = choices
      .filter((c) => toPublicId(c.termId))
      .map((c) => String(c.label || c.programId).trim());
    const parts = [
      'This enrollment is linked to a program registration that does not match an approved registration on this class.',
      linkedProgramId
        ? `The linked registration is for ${linkedProgramLabel || 'another program'}, which cannot be used for enrollment here.`
        : 'The linked program registration could not be matched to this class.',
      requiredTerms.length
        ? `Term registration is required for: ${requiredTerms.join('; ')}.`
        : 'Register the student in an allowed program on this class, then try again.'
    ];
    throw new Error(parts.join(' '));
  }

  if (!candidates.length) {
    if (hasAllowedProgramRegistration) {
      const outsideCycle = skipReasons.some((row) => row?.reason === 'outside_cycle');
      const missingTerm = skipReasons.some((row) => row?.reason === 'missing_required_term');
      if (outsideCycle && !missingTerm) {
        throw new Error(
          'This student has an approved program registration for an allowed program, but the program registration date falls outside this class cycle window.'
        );
      }
      throw new Error(
        'This student has an approved program registration for an allowed program, but the required term registration is missing. Register the student in the required term, then try Rolling Enrollment again.'
      );
    }
    throw new Error(
      'This student has no active program registration linked to this class. Register the student in a program listed under this class\'s allowed programs (and in the required term, if the class specifies one), then try again.'
    );
  }

  const explicitTermId = toPublicId(body?.termId);
  if (explicitTermId && candidates.length > 1) {
    const narrowed = candidates.filter((row) => idsEqual(row?.termId, explicitTermId));
    if (narrowed.length === 1) {
      candidates.length = 0;
      candidates.push(...narrowed);
    } else if (narrowed.length > 1) {
      candidates.length = 0;
      candidates.push(...narrowed);
    }
  }

  if (!explicitPrId && !explicitProgramId) {
    const distinctProgramIds = new Set(
      candidates.map((row) => toPublicId(row?.programId)).filter(Boolean)
    );
    if (distinctProgramIds.size > 1) {
      const error = new Error('Select the program for this enrollment.');
      error.code = 'PROGRAM_CHOICE_REQUIRED';
      error.candidates = candidates.map((row) => ({
        programId: toPublicId(row?.programId),
        termId: toPublicId(row?.termId),
        programRegistrationId: toPublicId(row?.programRegistrationId),
        registrationDate: String(row?.regDate || '').trim()
      }));
      throw error;
    }
  }

  candidates.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const cmp = String(b.regDate || '').localeCompare(String(a.regDate || ''));
    if (cmp !== 0) return cmp;
    return String(a.programRegistrationId || '').localeCompare(String(b.programRegistrationId || ''));
  });

  const chosen = candidates[0];
  return {
    programId: chosen.programId,
    termId: chosen.termId,
    programRegistrationId: chosen.programRegistrationId,
    registrationDate: String(chosen.regDate || '').trim()
  };
}

async function applyRollingEnrollmentResolutionFromRegistrations(req, classData, student) {
  const merged = await resolveRollingEnrollmentProgramFromStudentRegistrations(req, classData, student, req.body || {});
  if (!req.body || typeof req.body !== 'object') req.body = {};
  req.body.programId = merged.programId;
  req.body.termId = merged.termId;
  if (merged.programRegistrationId) req.body.programRegistrationId = merged.programRegistrationId;
}

async function buildRollingEnrollmentPrerequisitePreview(req, classData, student, programId, termId, startDate) {
  const pid = toPublicId(programId);
  if (!pid) {
    return {
      status: 'error',
      issues: ['Program could not be resolved for prerequisite validation.'],
      warnings: []
    };
  }
  const effectiveDate = String(startDate || '').trim() || resolveOrgTodayFromRequest(req);

  const program = await schoolDataService.getDataById('programs', pid, req.user);
  if (!program) {
    return {
      status: 'error',
      issues: ['Program could not be loaded for prerequisite validation.'],
      warnings: []
    };
  }

  const rebuiltSnap = await academicSnapshotService.rebuildStudentProgramSnapshot(student.id, pid);
  const snapshot = (rebuiltSnap && typeof rebuiltSnap === 'object' && rebuiltSnap.results)
    ? rebuiltSnap
    : { results: { passedSubjects: [], failedSubjects: [], activeClasses: [] } };

  const subjectsResult = await schoolDataService.fetchAllData('subjects', {}, req.user);
  const subjectCatalogMap = new Map(
    (Array.isArray(subjectsResult) ? subjectsResult : [])
      .filter((s) => idsEqual(s?.orgId, classData?.orgId))
      .map((s) => [toPublicId(s?.id), s])
  );

  const resolvedDepartmentId = String(program?.departmentId || classData?.deliveryDepartmentId || '').trim();
  const department = resolvedDepartmentId
    ? await schoolDataService.getDataById('departments', resolvedDepartmentId, req.user)
    : null;

  const existingRosterResult = await classEnrollmentReadService.getActiveClassIdsForStudent({
    studentId: student.id,
    classes: [classData],
    reqUser: req.user,
    activeOrgId: toPublicId(classData?.orgId),
    referenceDate: effectiveDate,
    excludeEnrollmentPeriodId: toPublicId(req.body?.excludeEnrollmentPeriodId)
  });
  const existingRosterClassIds = existingRosterResult.classIds || new Set();

  const enrollmentCountResult = await classEnrollmentReadService.buildClassEnrollmentCountMap({
    classes: [classData],
    reqUser: req.user,
    activeOrgId: toPublicId(classData?.orgId)
  });

  const programRegistrationDate = await resolveProgramRegistrationDateForRollingPreview(
    req,
    student,
    pid,
    req.body || {}
  );

  const preview = registrationIntegrityService.buildTermClassPreview({
    classItem: classData,
    program,
    department,
    termId: toPublicId(termId),
    student,
    effectiveDate,
    snapshot,
    subjectCatalogMap,
    selectedSubjectOwners: new Map(),
    existingRosterClassIds,
    classEnrollmentCountsByClassId: enrollmentCountResult.map || new Map(),
    programRegistrationDate
  });

  const prerequisiteEvaluation = preview.prerequisiteEvaluation || subjectPrerequisiteEngineService.evaluateSubjectPrerequisitesCore({
    classItem: classData,
    program,
    student,
    snapshot,
    subjectCatalogMap
  });
  const repair = prerequisiteEvaluation.repair || {};

  return {
    ...preview,
    missingSubjects: Array.isArray(repair.missingSubjects) ? repair.missingSubjects : [],
    clbSatisfiedMissingSubjects: Array.isArray(repair.clbSatisfiedMissingSubjects) ? repair.clbSatisfiedMissingSubjects : [],
    repairProgramId: pid,
    clbPlacement: repair.clbPlacement || clbPlacementPriorCreditService.buildClbPlacementSlice({
      student,
      program,
      missingSubjects: [],
      clbSatisfiedMissingSubjects: [],
      subjectCatalogMap,
      classSubjectIds: Array.isArray(preview.subjectIds) ? preview.subjectIds : [],
      prerequisitesSatisfied: prerequisiteEvaluation.prerequisiteStatus === 'satisfied'
    }),
    enforcementMode: prerequisiteEvaluation.enforcementMode,
    prerequisiteStatus: prerequisiteEvaluation.prerequisiteStatus
  };
}

async function assertRollingEnrollmentPrerequisitesOrThrow(req, classData, student, programId, termId, startDate) {
  const classPreview = await buildRollingEnrollmentPrerequisitePreview(req, classData, student, programId, termId, startDate);
  subjectPrerequisiteEngineService.assertPrerequisitesForEnrollment(classPreview.prerequisiteEvaluation);
  if (classPreview.status === 'error') {
    const msg = (Array.isArray(classPreview.issues) ? classPreview.issues : []).filter(Boolean).join(' ');
    throw new Error(msg || 'Enrollment could not be completed for this class and program.');
  }
}

function resolveRollingEnrollmentSaveErrorCode(message = '') {
  const text = String(message || '').trim().toLowerCase();
  if (!text) return 'ROLLING_ENROLLMENT_FAILED';
  if (text.includes('prerequisite') || text.includes('not eligible') || text.includes('program registration')) {
    return 'ROLLING_ELIGIBILITY_FAILED';
  }
  if (text.includes('conflict') || text.includes('scheduling conflict')) {
    return 'ROLLING_SCHEDULE_CONFLICT';
  }
  if (text.includes('alignment') || text.includes('session target') || text.includes('hour target')
    || text.includes('insufficient session') || text.includes('insufficient hour')
    || text.includes('overage_requires_na') || text.includes('not applicable')) {
    return 'ROLLING_ALIGNMENT_FAILED';
  }
  if (text.includes('chargeable') || text.includes('fee category') || text.includes('finance')) {
    return 'ROLLING_CHARGEABLE_FAILED';
  }
  if (text.includes('cycle') && text.includes('closed')) {
    return 'ROLLING_CYCLE_CLOSED';
  }
  if (text.includes('startdate') || text.includes('start date') || text.includes('end date')) {
    return 'ROLLING_DATE_INVALID';
  }
  return 'ROLLING_ENROLLMENT_FAILED';
}

function formatRollingEnrollmentSaveErrorResponse(error) {
  const message = String(error?.message || error || 'Rolling enrollment failed.');
  return {
    status: 'error',
    message,
    code: resolveRollingEnrollmentSaveErrorCode(message)
  };
}

function parseAttendanceScopedSessionIdsFromSource(source = {}) {
  const attendableSessionIds = rollingEnrollmentSessionAlignmentService.sanitizePlannedNaSessionIds(
    source?.unmarkSessionIds || source?.attendableSessionIds || []
  );
  const excludedSessionIds = rollingEnrollmentSessionAlignmentService.sanitizePlannedNaSessionIds(
    source?.plannedNotApplicableSessionIds
    || source?.plannedNaSessionIds
    || source?.excludedSessionIds
    || []
  );
  return { attendableSessionIds, excludedSessionIds };
}

async function detectRollingEnrollmentScheduleConflicts(req, classData, student, {
  startDate = '',
  endDate = '',
  workspaceSessions = null,
  extraSessions = [],
  excludeClassIds = [],
  attendableSessionIds = [],
  excludedSessionIds = []
} = {}) {
  const normalizedStart = String(startDate || '').trim();
  const normalizedEnd = String(endDate || '').trim();
  const empty = {
    hasConflicts: false,
    message: '',
    conflicts: null,
    conflictStudentPersonId: null,
    conflictStudentLabel: null
  };
  if (!normalizedStart) return empty;

  let sessions = Array.isArray(workspaceSessions) ? workspaceSessions.slice() : [];
  if (!sessions.length) {
    sessions = await schoolDataService.getClassSessions(classData.id, req.user);
    sessions = Array.isArray(sessions) ? sessions : [];
  }
  const mergedSessions = rollingEnrollmentWorkspaceService.mergeWorkspaceSessions(
    sessions,
    Array.isArray(extraSessions) ? extraSessions : []
  );
  let filteredSessions = rollingEnrollmentWorkspaceService.filterSessionsInEnrollmentWindow(
    mergedSessions,
    normalizedStart,
    normalizedEnd
  );
  filteredSessions = rollingEnrollmentSessionAlignmentService.filterSessionsForStudentAttendanceConflict(
    filteredSessions,
    {
      startDate: normalizedStart,
      endDate: normalizedEnd,
      attendableSessionIds,
      excludedSessionIds
    }
  );
  if (!filteredSessions.length) return empty;

  const personById = await schoolPersonAccessService.buildPersonByIdMap({
    reqUser: req.user,
    personIds: [student?.personId]
  });
  const studentLabel = schoolPersonAccessService.formatPersonName(
    personById.get(toPublicId(student?.personId)),
    toPublicId(student?.id)
  );

  const conflictResult = await sessionConflictDetectionService.detectStudentScheduleConflicts({
    orgId: classData.orgId,
    classId: classData.id,
    proposedSessions: filteredSessions,
    studentPersonEntries: [{
      studentId: student.id,
      personId: student.personId,
      name: studentLabel
    }],
    excludeClassIds,
    reqUser: req.user
  });

  if (!conflictResult.length) return empty;

  return {
    hasConflicts: true,
    message: "Scheduling conflicts detected with the student's existing schedule.",
    conflicts: conflictResult,
    conflictStudentPersonId: student.personId,
    conflictStudentLabel: studentLabel
  };
}

async function buildRollingProgramResolutionFailurePayload(req, err) {
  const message = String(err?.message || err || '');
  const canCreatePriorCredits = await canAccessSchoolOperation(
    req.user,
    SECTIONS.SCHOOL_PRIOR_SUBJECT_CREDITS,
    OPERATIONS.CREATE
  );
  const prerequisite = {
    status: 'blocked',
    issues: [message],
    warnings: [],
    missingSubjects: [],
    canCreatePriorCredits,
    repairProgramId: ''
  };
  if (err?.code === 'PROGRAM_CHOICE_REQUIRED') {
    return {
      status: 'success',
      eligible: false,
      programChoiceRequired: true,
      message,
      programCandidates: Array.isArray(err.candidates) ? err.candidates : [],
      resolved: null,
      prerequisite
    };
  }
  if (err?.code === 'MISSING_PROGRAM_REGISTRATION') {
    const repairProgramId = toPublicId(err.repairProgramId);
    return {
      status: 'success',
      eligible: false,
      needsProgramRegistration: true,
      message,
      resolved: null,
      prerequisite: {
        ...prerequisite,
        repairProgramId
      }
    };
  }
  return {
    status: 'success',
    eligible: false,
    message,
    resolved: null,
    prerequisite
  };
}

function classifyRollingProgramOptionStatus(message) {
  const token = String(message || '').trim().toLowerCase();
  if (!token) return 'needs_program_registration';
  if (token.includes('term registration')) return 'missing_term';
  if (token.includes('cycle window') || token.includes('outside this class cycle')) return 'outside_cycle';
  if (token.includes('no active program registration')) return 'needs_program_registration';
  if (token.includes('not registered in')) return 'needs_program_registration';
  if (token.includes('intended program could not be matched')) return 'needs_program_registration';
  if (token.includes('could not be matched to an approved student program registration')) {
    return 'needs_program_registration';
  }
  return 'blocked';
}

async function buildRollingEnrollmentProgramOptionsForStudent(req, classData, student) {
  const choices = buildRollingEnrollmentProgramChoices(classData);
  const options = [];
  for (const choice of choices) {
    const programId = toPublicId(choice?.programId);
    if (!programId) continue;
    const base = {
      programId,
      termId: toPublicId(choice?.termId),
      label: String(choice?.label || programId).trim()
    };
    try {
      const merged = await resolveRollingEnrollmentProgramFromStudentRegistrations(req, classData, student, {
        programId,
        termId: toPublicId(choice?.termId)
      });
      options.push({
        ...base,
        termId: toPublicId(merged?.termId) || base.termId,
        status: 'ready',
        programRegistrationId: toPublicId(merged?.programRegistrationId),
        registrationDate: String(merged?.registrationDate || '').trim(),
        message: ''
      });
    } catch (err) {
      options.push({
        ...base,
        status: classifyRollingProgramOptionStatus(err?.message || err),
        programRegistrationId: '',
        registrationDate: '',
        message: String(err?.message || err || '').trim()
      });
    }
  }
  return options;
}

async function buildRollingEnrollmentPrerequisitePayload(req, classData, student, {
  startDate = '',
  programRegistrationId = '',
  programId = '',
  termId = ''
} = {}) {
  const effectiveStart = String(startDate || '').trim() || resolveOrgTodayFromRequest(req);
  let merged;
  try {
    merged = await resolveRollingEnrollmentProgramFromStudentRegistrations(req, classData, student, {
      programRegistrationId,
      programId: toPublicId(programId),
      termId: toPublicId(termId)
    });
  } catch (err) {
    return buildRollingProgramResolutionFailurePayload(req, err);
  }

  return buildRollingEnrollmentPrerequisiteSuccessPayload(req, classData, student, merged, effectiveStart);
}

async function buildRollingEnrollmentPrerequisiteSuccessPayload(req, classData, student, merged, effectiveStart) {
  const choices = buildRollingEnrollmentProgramChoices(classData);
  const labelRow = choices.find((c) => idsEqual(c.programId, merged.programId)
    && String(c.termId || '') === String(merged.termId || ''))
    || choices.find((c) => idsEqual(c.programId, merged.programId));
  let resolvedLabel = labelRow ? String(labelRow.label || '').trim() : '';
  if (!resolvedLabel) {
    resolvedLabel = await resolveOrgProgramDisplayLabel(req, merged.programId, classData?.orgId);
  }
  if (!resolvedLabel) {
    resolvedLabel = [merged.programId, merged.termId].filter(Boolean).join(' — ');
  }

  const prereqPreview = await buildRollingEnrollmentPrerequisitePreview(
    req,
    classData,
    student,
    merged.programId,
    merged.termId,
    effectiveStart
  );

  return {
    status: 'success',
    eligible: prereqPreview.status !== 'error',
    resolved: {
      programId: merged.programId,
      termId: merged.termId,
      programRegistrationId: merged.programRegistrationId,
      registrationDate: merged.registrationDate || '',
      label: resolvedLabel
    },
    prerequisite: {
      status: prereqPreview.status,
      enforcementMode: prereqPreview.enforcementMode || prereqPreview.prerequisiteEvaluation?.enforcementMode || 'advisory',
      prerequisiteStatus: prereqPreview.prerequisiteStatus || prereqPreview.prerequisiteEvaluation?.prerequisiteStatus || 'satisfied',
      issues: Array.isArray(prereqPreview.issues) ? prereqPreview.issues : [],
      warnings: Array.isArray(prereqPreview.warnings) ? prereqPreview.warnings : [],
      capacity: (prereqPreview.capacity && typeof prereqPreview.capacity === 'object')
        ? {
          max: Number(prereqPreview.capacity.max || 0),
          enrolled: Number(prereqPreview.capacity.enrolled || 0),
          isAtCapacity: prereqPreview.capacity.isAtCapacity === true
        }
        : { max: 0, enrolled: 0, isAtCapacity: false },
      missingSubjects: Array.isArray(prereqPreview.missingSubjects) ? prereqPreview.missingSubjects : [],
      canCreatePriorCredits: await canAccessSchoolOperation(req.user, SECTIONS.SCHOOL_PRIOR_SUBJECT_CREDITS, OPERATIONS.CREATE),
      repairProgramId: prereqPreview.repairProgramId || merged.programId || '',
      conflicts: null,
      conflictStudentPersonId: null,
      conflictStudentLabel: null
    },
    clbPlacement: prereqPreview.clbPlacement || {
      hasCurrentClb: false,
      normalizedLevels: [],
      matchedSubjectCount: 0,
      canApplyPlacement: false
    }
  };
}

async function buildRollingEnrollmentEligibilityPayload(req, classData, student, {
  startDate = '',
  endDate = '',
  programRegistrationId = '',
  programId = '',
  termId = '',
  workspaceSessions = null,
  attendableSessionIds = [],
  excludedSessionIds = []
} = {}) {
  const effectiveStart = String(startDate || '').trim() || resolveOrgTodayFromRequest(req);
  let merged;
  try {
    merged = await resolveRollingEnrollmentProgramFromStudentRegistrations(req, classData, student, {
      programRegistrationId,
      programId: toPublicId(programId),
      termId: toPublicId(termId)
    });
  } catch (err) {
    return buildRollingProgramResolutionFailurePayload(req, err);
  }

  const basePrereqPayload = await buildRollingEnrollmentPrerequisiteSuccessPayload(
    req,
    classData,
    student,
    merged,
    effectiveStart
  );
  const prereqPreview = {
    status: basePrereqPayload.prerequisite?.status,
    enforcementMode: basePrereqPayload.prerequisite?.enforcementMode,
    prerequisiteStatus: basePrereqPayload.prerequisite?.prerequisiteStatus,
    issues: [...(basePrereqPayload.prerequisite?.issues || [])],
    warnings: [...(basePrereqPayload.prerequisite?.warnings || [])],
    capacity: basePrereqPayload.prerequisite?.capacity,
    missingSubjects: basePrereqPayload.prerequisite?.missingSubjects,
    repairProgramId: basePrereqPayload.prerequisite?.repairProgramId,
    clbPlacement: basePrereqPayload.clbPlacement,
    prerequisiteEvaluation: {
      enforcementMode: basePrereqPayload.prerequisite?.enforcementMode,
      prerequisiteStatus: basePrereqPayload.prerequisite?.prerequisiteStatus
    }
  };

  const normalizedStart = String(startDate || '').trim();
  const normalizedEnd = String(endDate || '').trim();
  if (normalizedStart && prereqPreview.status !== 'error') {
    const conflictSlice = await detectRollingEnrollmentScheduleConflicts(req, classData, student, {
      startDate: normalizedStart,
      endDate: normalizedEnd,
      workspaceSessions: workspaceSessions,
      extraSessions: [],
      attendableSessionIds,
      excludedSessionIds
    });
    if (conflictSlice.hasConflicts) {
      if (!Array.isArray(prereqPreview.issues)) prereqPreview.issues = [];
      prereqPreview.issues.push(conflictSlice.message);
      prereqPreview.status = 'error';
      prereqPreview.conflicts = conflictSlice.conflicts;
      prereqPreview.conflictStudentPersonId = conflictSlice.conflictStudentPersonId;
      prereqPreview.conflictStudentLabel = conflictSlice.conflictStudentLabel;
    }
  }

  return {
    status: 'success',
    eligible: prereqPreview.status !== 'error',
    resolved: basePrereqPayload.resolved,
    prerequisite: {
      status: prereqPreview.status,
      enforcementMode: prereqPreview.enforcementMode || 'advisory',
      prerequisiteStatus: prereqPreview.prerequisiteStatus || 'satisfied',
      issues: Array.isArray(prereqPreview.issues) ? prereqPreview.issues : [],
      warnings: Array.isArray(prereqPreview.warnings) ? prereqPreview.warnings : [],
      capacity: (prereqPreview.capacity && typeof prereqPreview.capacity === 'object')
        ? prereqPreview.capacity
        : { max: 0, enrolled: 0, isAtCapacity: false },
      missingSubjects: Array.isArray(prereqPreview.missingSubjects) ? prereqPreview.missingSubjects : [],
      canCreatePriorCredits: await canAccessSchoolOperation(req.user, SECTIONS.SCHOOL_PRIOR_SUBJECT_CREDITS, OPERATIONS.CREATE),
      repairProgramId: prereqPreview.repairProgramId || merged.programId || '',
      conflicts: prereqPreview.conflicts || null,
      conflictStudentPersonId: prereqPreview.conflictStudentPersonId || null,
      conflictStudentLabel: prereqPreview.conflictStudentLabel || null
    },
    clbPlacement: prereqPreview.clbPlacement || {
      hasCurrentClb: false,
      normalizedLevels: [],
      matchedSubjectCount: 0,
      canApplyPlacement: false
    }
  };
}

async function applyRollingClbPlacementCredits(req, res) {
  try {
    const classId = toPublicId(req.params?.classId || req.body?.classId || '');
    const studentIds = parseShortcutIdArray(req.body?.studentIds);
    const studentId = toPublicId(req.body?.studentId || studentIds[0] || '');
    if (!classId) throw new Error('classId is required.');
    if (!studentId) throw new Error('studentId is required.');

    const { classData } = await getClassByIdWithOrgCheck(classId, req.user, buildRouteAccessContext(req));
    assertRollingWorkflowEnabledForClass(req, classData);

    const student = await schoolDataService.getDataById('students', studentId, req.user);
    if (!student) throw new Error('Student not found.');
    if (!idsEqual(student?.orgId, classData?.orgId)) {
      throw new Error('Student organization does not match the class organization.');
    }

    await applyRollingEnrollmentResolutionFromRegistrations(req, classData, student);
    const programId = toPublicId(req.body?.programId || '');
    const termId = toPublicId(req.body?.termId || '');
    const startDate = String(req.body?.startDate || req.query?.startDate || '').trim();
    if (!programId) throw new Error('Program is required.');

    const program = await schoolDataService.getDataById('programs', programId, req.user);
    if (!program) throw new Error('Program could not be loaded for CLB placement.');

    const prereqPreview = await buildRollingEnrollmentPrerequisitePreview(
      req,
      classData,
      student,
      programId,
      termId,
      startDate
    );

    const subjectsResult = await schoolDataService.fetchAllData('subjects', {}, req.user);
    const subjectCatalogMap = new Map(
      (Array.isArray(subjectsResult) ? subjectsResult : [])
        .filter((s) => idsEqual(s?.orgId, classData?.orgId))
        .map((s) => [toPublicId(s?.id), s])
    );

    const placementMissingIds = (Array.isArray(prereqPreview.clbSatisfiedMissingSubjects) ? prereqPreview.clbSatisfiedMissingSubjects : [])
      .map((row) => toPublicId(row?.id))
      .filter(Boolean);
    const placement = clbPlacementPriorCreditService.suggestPlacementSubjectIds({
      student,
      program,
      missingSubjectIds: placementMissingIds,
      subjectCatalog: subjectCatalogMap
    });

    if (!placement.entry || !placement.normalizedLevels.length) {
      throw new Error('Student has no valid Current CLB levels for placement.');
    }
    if (!placement.subjectIds.length) {
      throw new Error('No CLB placement prior credits match missing prerequisites for this enrollment.');
    }

    req.body.studentId = studentId;
    req.body.programId = programId;
    req.body.subjectIds = placement.subjectIds;
    req.body.source = 'placement';
    req.body.evidenceNote = clbPlacementPriorCreditService.buildPlacementEvidenceNote(
      placement.entry,
      placement.normalizedLevels
    );

    const result = await studentProgramPriorSubjectController.createPriorCredits(req);
    return res.json({
      ...result,
      placement: {
        normalizedLevels: placement.normalizedLevels,
        matchedSubjectIds: placement.matchedSubjectIds,
        clbCurrent: placement.entry?.current || {},
        recordedAt: placement.entry?.recordedAt || ''
      }
    });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message });
  }
}

async function previewRollingEnrollmentEligibility(req, res) {
  try {
    const classId = toPublicId(req.params.classId || '');
    const studentId = toPublicId(req.query.studentId || '');
    const startDate = String(req.query.startDate || '').trim();
    if (!classId) throw new Error('classId is required.');
    if (!studentId) throw new Error('studentId is required.');

    const { classData } = await getClassByIdWithOrgCheck(classId, req.user, buildRouteAccessContext(req));
    assertRollingWorkflowEnabledForClass(req, classData);

    const student = await schoolDataService.getDataById('students', studentId, req.user);
    if (!student) throw new Error('Student not found.');
    if (!idsEqual(student?.orgId, classData?.orgId)) {
      throw new Error('Student organization does not match the class organization.');
    }

    const attendanceScope = parseAttendanceScopedSessionIdsFromSource(req.query || {});
    const payload = await buildRollingEnrollmentEligibilityPayload(req, classData, student, {
      startDate,
      endDate: String(req.query.endDate || '').trim(),
      programRegistrationId: req.query.programRegistrationId,
      programId: req.query.programId,
      termId: req.query.termId,
      ...attendanceScope
    });
    return res.json(payload);
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message });
  }
}

async function getRollingEnrollmentProgramOptions(req, res) {
  try {
    const classId = toPublicId(req.params.classId || '');
    const studentId = toPublicId(req.query.studentId || '');
    if (!classId) throw new Error('classId is required.');
    if (!studentId) throw new Error('studentId is required.');

    const { classData } = await getClassByIdWithOrgCheck(classId, req.user, buildRouteAccessContext(req));
    assertRollingWorkflowEnabledForClass(req, classData);

    const student = await schoolDataService.getDataById('students', studentId, req.user);
    if (!student) throw new Error('Student not found.');
    if (!idsEqual(student?.orgId, classData?.orgId)) {
      throw new Error('Student organization does not match the class organization.');
    }

    const options = await buildRollingEnrollmentProgramOptionsForStudent(req, classData, student);
    return res.json({
      status: 'success',
      message: 'Rolling enrollment program options loaded.',
      data: { options }
    });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message });
  }
}

async function postRollingEnrollmentWorkspace(req, res) {
  try {
    const classId = toPublicId(req.params.classId || req.body?.classId || '');
    const studentId = toPublicId(req.body?.studentId || req.query?.studentId || '');
    if (!classId) throw new Error('classId is required.');
    if (!studentId) throw new Error('studentId is required.');

    const { classData } = await getClassByIdWithOrgCheck(classId, req.user, buildRouteAccessContext(req));
    assertRollingWorkflowEnabledForClass(req, classData);

    const student = await schoolDataService.getDataById('students', studentId, req.user);
    if (!student) throw new Error('Student not found.');
    if (!idsEqual(student?.orgId, classData?.orgId)) {
      throw new Error('Student organization does not match the class organization.');
    }

    const workspace = await rollingEnrollmentWorkspaceService.buildRollingEnrollmentWorkspace({
      classData,
      studentId,
      reqUser: req.user
    });
    const attendanceScope = parseAttendanceScopedSessionIdsFromSource(req.body || req.query || {});
    const eligibility = await buildRollingEnrollmentEligibilityPayload(req, classData, student, {
      startDate: String(req.body?.startDate || req.query?.startDate || '').trim(),
      endDate: String(req.body?.endDate || req.query?.endDate || '').trim(),
      programRegistrationId: req.body?.programRegistrationId || req.query?.programRegistrationId,
      programId: req.body?.programId || req.query?.programId,
      termId: req.body?.termId || req.query?.termId,
      workspaceSessions: workspace.sessions,
      ...attendanceScope
    });
    workspace.eligibility = eligibility;
    workspace.studentId = studentId;

    return res.json({
      status: 'success',
      message: 'Rolling enrollment workspace loaded.',
      data: workspace
    });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message });
  }
}

async function postRollingEnrollmentPrerequisites(req, res) {
  try {
    const classId = toPublicId(req.params.classId || req.body?.classId || '');
    const studentId = toPublicId(req.body?.studentId || '');
    if (!classId) throw new Error('classId is required.');
    if (!studentId) throw new Error('studentId is required.');

    const { classData } = await getClassByIdWithOrgCheck(classId, req.user, buildRouteAccessContext(req));
    assertRollingWorkflowEnabledForClass(req, classData);

    const student = await schoolDataService.getDataById('students', studentId, req.user);
    if (!student) throw new Error('Student not found.');
    if (!idsEqual(student?.orgId, classData?.orgId)) {
      throw new Error('Student organization does not match the class organization.');
    }

    const payload = await buildRollingEnrollmentPrerequisitePayload(req, classData, student, {
      startDate: String(req.body?.startDate || '').trim(),
      programRegistrationId: req.body?.programRegistrationId,
      programId: req.body?.programId,
      termId: req.body?.termId
    });
    return res.json({
      status: 'success',
      message: 'Rolling enrollment prerequisites evaluated.',
      data: payload
    });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message });
  }
}

async function postRollingEnrollmentConflicts(req, res) {
  try {
    const classId = toPublicId(req.params.classId || req.body?.classId || '');
    const studentId = toPublicId(req.body?.studentId || '');
    if (!classId) throw new Error('classId is required.');
    if (!studentId) throw new Error('studentId is required.');

    const { classData } = await getClassByIdWithOrgCheck(classId, req.user, buildRouteAccessContext(req));
    assertRollingWorkflowEnabledForClass(req, classData);

    const student = await schoolDataService.getDataById('students', studentId, req.user);
    if (!student) throw new Error('Student not found.');
    if (!idsEqual(student?.orgId, classData?.orgId)) {
      throw new Error('Student organization does not match the class organization.');
    }

    const workspaceSessions = Array.isArray(req.body?.persistedSessions) ? req.body.persistedSessions : null;
    const extraSessions = rollingEnrollmentSessionAlignmentService.parsePendingStagedSessions(req.body);
    const attendanceScope = parseAttendanceScopedSessionIdsFromSource(req.body || {});
    const conflictSlice = await detectRollingEnrollmentScheduleConflicts(req, classData, student, {
      startDate: String(req.body?.startDate || '').trim(),
      endDate: String(req.body?.endDate || '').trim(),
      workspaceSessions,
      extraSessions,
      ...attendanceScope
    });
    return res.json({
      status: 'success',
      message: conflictSlice.hasConflicts
        ? 'Scheduling conflicts detected.'
        : 'No scheduling conflicts detected.',
      data: conflictSlice
    });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message });
  }
}

function buildClassEnrollmentCreatePayloadFromRequest(classData, req) {
  const funder = rollingEnrollmentFunderService.normalizeEnrollmentFunderSelection({
    funderId: req.body?.funderId,
    funderType: req.body?.funderType
  });
  const targetSessionCount = classEnrollmentSessionApplicabilityService.normalizeTargetSessionCount(req.body?.targetSessionCount);
  const targetHours = classEnrollmentSessionApplicabilityService.normalizeTargetHours(req.body?.targetHours);
  if (targetSessionCount > 0 && targetHours > 0) {
    throw new Error('Set either a session target or an hour target, not both.');
  }
  return {
    orgId: classData.orgId,
    classId: classData.id,
    studentId: toPublicId(req.body?.studentId || ''),
    startDate: String(req.body?.startDate || '').trim(),
    endDate: String(req.body?.endDate || '').trim(),
    status: (classEnrollmentPlanningService.isPlanningStatus(req.body?.status)
      || parseBoolean(req.body?.planningMode, false))
      ? classEnrollmentPlanningService.PLANNING_STATUS
      : String(req.body?.status || '').trim(),
    funderType: funder.funderType,
    funderId: funder.funderId,
    claimNumber: String(req.body?.claimNumber || '').trim(),
    claimNumberId: String(req.body?.claimNumberId || '').trim(),
    reasonStart: String(req.body?.reasonStart || '').trim(),
    reasonEnd: String(req.body?.reasonEnd || '').trim(),
    targetSessionCount,
    targetHours,
    sessionCountPolicy: classEnrollmentSessionApplicabilityService.normalizeSessionCountPolicy(req.body?.sessionCountPolicy),
    plannedNotApplicableSessionIds: rollingEnrollmentSessionAlignmentService.parsePlannedNaSessionIdsFromBody(req.body),
    sequenceNo: req.body?.sequenceNo,
    personId: toPublicId(req.body?.personId || ''),
    programRegistrationId: toPublicId(req.body?.programRegistrationId || ''),
    programId: toPublicId(req.body?.programId || ''),
    termId: toPublicId(req.body?.termId || ''),
    enrollmentSource: String(req.body?.enrollmentSource || '').trim(),
    feeCategory: String(req.body?.feeCategory || '').trim(),
    pricing: parseData(req.body?.pricing) || {},
    notes: String(req.body?.notes || '').trim(),
    allowOverlap: parseBoolean(req.body?.allowOverlap, false)
  };
}

async function buildEnrollmentSessionAlignmentPayload(classData, body = {}, reqUser) {
  const startDate = String(body?.startDate || '').trim();
  const endDate = String(body?.endDate || '').trim();
  const targetSessionCount = classEnrollmentSessionApplicabilityService.normalizeTargetSessionCount(body?.targetSessionCount);
  const targetHours = classEnrollmentSessionApplicabilityService.normalizeTargetHours(body?.targetHours);
  if (targetSessionCount > 0 && targetHours > 0) {
    throw new Error('Set either a session target or an hour target, not both.');
  }
  const pendingStagedSessions = parsePendingStagedSessionsFromBody(body);
  const pendingBatch = pendingStagedSessions.length ? null : parsePendingGapBatchFromBody(body);
  const [sessions, statusMap] = await Promise.all([
    schoolDataService.getClassSessions(classData.id, reqUser),
    sessionStatusPolicyService.getStatusMap(classData?.orgId || reqUser?.activeOrgId || '', { includeInactive: true })
  ]);
  let mergedSessions = Array.isArray(sessions) ? sessions : [];
  if (pendingStagedSessions.length) {
    mergedSessions = [...mergedSessions, ...pendingStagedSessions];
  } else if (pendingBatch) {
    const preview = await rollingEnrollmentSessionAlignmentService.previewGapBatchSessions({
      classData,
      batchSpec: pendingBatch,
      reqUser
    });
    mergedSessions = [...mergedSessions, ...(preview.proposedSessions || [])];
  }
  const alignment = rollingEnrollmentSessionAlignmentService.evaluateAlignment({
    sessions: mergedSessions,
    startDate,
    endDate,
    targetSessionCount,
    targetHours,
    statusMap
  });
  return {
    ...alignment,
    startDate,
    endDate,
    targetSessionCount,
    targetHours,
    enforceSessionCount: rollingEnrollmentSessionAlignmentService.isTargetSessionCountEnforced(targetSessionCount),
    enforceHours: rollingEnrollmentSessionAlignmentService.isTargetHoursEnforced(targetHours),
    scheduleDefaults: rollingEnrollmentSessionAlignmentService.extractScheduleDefaults(classData),
    hasPendingGapBatch: Boolean(pendingBatch || pendingStagedSessions.length),
    pendingStagedCount: pendingStagedSessions.length
  };
}

function parseGapBatchSpecFromBody(body = {}) {
  const defaults = rollingEnrollmentSessionAlignmentService.extractScheduleDefaults(body?.classData || {});
  return rollingEnrollmentSessionAlignmentService.parseGapBatchSpec(body, defaults);
}

function parsePendingGapBatchFromBody(body = {}, period = null) {
  const fromBody = parseGapBatchSpecFromBody(body);
  if (fromBody) return fromBody;
  const stored = period?.transactionSummary?.pendingGapBatch;
  if (stored && typeof stored === 'object') {
    return rollingEnrollmentSessionAlignmentService.parseGapBatchSpec({ pendingGapBatch: stored });
  }
  return null;
}

function parsePendingStagedSessionsFromBody(body = {}, period = null) {
  const fromBody = rollingEnrollmentSessionAlignmentService.parsePendingStagedSessions(body);
  if (fromBody.length) return fromBody;
  const stored = period?.transactionSummary?.pendingStagedSessions;
  if (Array.isArray(stored) && stored.length) {
    return rollingEnrollmentSessionAlignmentService.parsePendingStagedSessions({ pendingStagedSessions: stored });
  }
  return [];
}

function resolvePendingGapExtendCycleEndDate(body = {}, period = null) {
  const batch = parsePendingGapBatchFromBody(body, period);
  if (batch?.extendCycleEndDate === true) return true;
  const raw = body?.extendCycleEndDate ?? body?.pendingGapBatch?.extendCycleEndDate
    ?? period?.transactionSummary?.extendCycleEndDate;
  return parseBoolean(raw, false);
}

async function commitPendingGapBatchIfPresent({
  classData,
  body = {},
  period = null,
  reqUser,
  enrollingStudentId = ''
} = {}) {
  const stagedSessions = parsePendingStagedSessionsFromBody(body, period);
  const extendCycleEndDate = resolvePendingGapExtendCycleEndDate(body, period);

  if (stagedSessions.length) {
    const teacherId = toPublicId(
      stagedSessions[0]?.delivery?.deliveredBy
      || body?.pendingGapBatch?.teacherId
      || ''
    );
    const conflictResult = await sessionConflictDetectionService.evaluateEnrollmentGapBatchConflicts({
      classData,
      proposedSessions: stagedSessions,
      teacherId,
      enrollingStudentId: enrollingStudentId || String(body?.studentId || '').trim(),
      reqUser
    });
    if (conflictResult.hasConflicts) {
      throw new Error(sessionConflictDetectionService.buildConflictBlockingMessage(conflictResult.allConflicts));
    }

    const appendResult = await rollingEnrollmentSessionAlignmentService.commitStagedSessions({
      classData,
      sessionsToAdd: stagedSessions,
      extendCycleEndDate,
      reqUser
    });
    return {
      committed: appendResult.createdCount > 0,
      classData: appendResult.classData || classData,
      appendResult
    };
  }

  const batchSpec = parsePendingGapBatchFromBody(body, period);
  if (!batchSpec) return { committed: false, classData, appendResult: null };

  const preview = await rollingEnrollmentSessionAlignmentService.previewGapBatchSessions({
    classData,
    batchSpec,
    reqUser
  });
  const proposedSessions = preview.proposedSessions || [];
  if (!proposedSessions.length) {
    return { committed: false, classData, appendResult: null };
  }

  const resolvedTeacher = rollingEnrollmentSessionAlignmentService.resolveDefaultTeacherFromClass(classData, batchSpec);
  const conflictResult = await sessionConflictDetectionService.evaluateEnrollmentGapBatchConflicts({
    classData,
    proposedSessions,
    teacherId: resolvedTeacher.teacherId,
    enrollingStudentId: enrollingStudentId || String(body?.studentId || '').trim(),
    reqUser
  });
  if (conflictResult.hasConflicts) {
    throw new Error(sessionConflictDetectionService.buildConflictBlockingMessage(conflictResult.allConflicts));
  }

  const appendResult = await rollingEnrollmentSessionAlignmentService.commitGapBatchSessions({
    classData,
    batchSpec,
    extendCycleEndDate: batchSpec.extendCycleEndDate === true,
    reqUser
  });
  return {
    committed: true,
    classData: appendResult.classData || classData,
    appendResult
  };
}

async function assertEnrollmentSessionAlignmentForCreate({ classData, body = {}, reqUser } = {}) {
  const payload = await buildEnrollmentSessionAlignmentPayload(classData, body, reqUser);
  const plannedNaSessionIds = rollingEnrollmentSessionAlignmentService.parsePlannedNaSessionIdsFromBody(body);
  return rollingEnrollmentSessionAlignmentService.assertEnrollmentSessionAlignmentForCreate({
    classData,
    payload,
    plannedNaSessionIds
  });
}

async function materializeEnrollmentPlannedNa({ classData, period, student, reqUser } = {}) {
  const sessionIds = rollingEnrollmentSessionAlignmentService.sanitizePlannedNaSessionIds(period?.plannedNotApplicableSessionIds);
  const personId = toPublicId(period?.personId || student?.personId || '');
  if (!sessionIds.length || !personId) return { updatedCount: 0, sessionIds: [] };
  return rollingEnrollmentSessionAlignmentService.materializePlannedNaAttendance({
    classId: classData?.id || period?.classId,
    personId,
    sessionIds,
    reqUser
  });
}

async function refreshTargetSessionEnrollmentProgress({ classData, period, reqUser } = {}) {
  if (!classData || !period) return [];
  const hasSessionCap = classEnrollmentSessionApplicabilityService.normalizeTargetSessionCount(period.targetSessionCount) > 0;
  const hasHourCap = classEnrollmentSessionApplicabilityService.normalizeTargetHours(period.targetHours) > 0;
  if (!hasSessionCap && !hasHourCap) return [];
  if (String(period.status || '').trim().toLowerCase() !== 'active') return [];
  const sessions = await schoolDataService.getClassSessions(classData.id, reqUser);
  return classEnrollmentSessionApplicabilityService.recomputeSessionCappedEnrollmentCompletionsForClass({
    classData,
    sessions,
    reqUser,
    activeOrgId: classData?.orgId || reqUser?.activeOrgId || ''
  });
}

function buildRollingEnrollmentEngineHooks(req, classData) {
  const hooks = {
    applyResolution: async (student, studentEntry = {}, resolution = {}) => {
      if (!req.body || typeof req.body !== 'object') req.body = {};
      if (studentEntry.programId) req.body.programId = studentEntry.programId;
      else if (resolution.programId && !req.body.programId) req.body.programId = resolution.programId;
      if (studentEntry.termId) req.body.termId = studentEntry.termId;
      if (studentEntry.programRegistrationId) req.body.programRegistrationId = studentEntry.programRegistrationId;
      else if (resolution.programRegistrationId && !req.body.programRegistrationId) {
        req.body.programRegistrationId = resolution.programRegistrationId;
      }
      await applyRollingEnrollmentResolutionFromRegistrations(req, classData, student);
      return {
        programId: toPublicId(req.body?.programId || resolution.programId || studentEntry.programId || ''),
        termId: toPublicId(req.body?.termId || resolution.termId || studentEntry.termId || ''),
        programRegistrationId: toPublicId(req.body?.programRegistrationId || resolution.programRegistrationId || studentEntry.programRegistrationId || '')
      };
    },
    assertPrerequisites: async (student, programId, termId, startDate) => {
      await assertRollingEnrollmentPrerequisitesOrThrow(req, classData, student, programId, termId, startDate);
    },
    postAcademicLedger: async ({ period, classData: classRow, student, effectiveDate, note, postingCycle }) => {
      return tryPostAcademicLedgerForRollingClassEnrollment({
        req,
        period,
        classData: classRow,
        student,
        effectiveDate,
        note,
        postingCycle
      });
    },
    buildChargeableDraft: async ({ classData: classRow, student, enrollmentPayload, finance }) => {
      const personById = await schoolPersonAccessService.buildPersonByIdMap({
        reqUser: req.user,
        personIds: [student?.personId]
      });
      const studentLabel = schoolPersonAccessService.formatPersonName(
        personById.get(toPublicId(student?.personId)),
        toPublicId(student?.id)
      );
      const funderBilling = await resolveEnrollmentFunderBillingContext({
        reqUser: req.user,
        orgId: classRow.orgId,
        student,
        funderId: enrollmentPayload.funderId,
        funderType: enrollmentPayload.funderType,
        chargeable: true,
        studentLabel
      });
      enrollmentPayload.funderId = funderBilling.funderId;
      enrollmentPayload.funderType = funderBilling.funderType;

      const draftItemsInput = parseData(finance?.draftTransactionItems) || [];
      const editedRows = parseData(finance?.editedRows) || [];
      const addedRows = parseData(finance?.addedRows) || [];
      const baseDraft = draftItemsInput.length
        ? { draftTransactionItems: programRegistrationDraftService.normalizeDraftTransactionItems(draftItemsInput) }
        : await buildClassEnrollmentTransactionDraft({
          classData: classRow,
          student,
          startDate: enrollmentPayload.startDate,
          externalReference: '',
          reqUser: req.user,
          programIdForPosting: toPublicId(enrollmentPayload.programId || ''),
          billingAccountId: funderBilling.billingAccountId,
          studentDetail: funderBilling.studentDetail,
          enrichStudentMemo: !funderBilling.isSelfFund
        });

      const accountMap = await buildPostableAccountMap(req.user, classRow.orgId);
      const feeCategory = String(student?.feeCategory || '').trim();
      const finalDraftState = normalizeEnrollmentTransactionDraftState({
        draftTransactionItems: baseDraft.draftTransactionItems,
        editedRows,
        addedRows,
        accountMap,
        classData: classRow,
        student,
        feeCategory,
        startDate: enrollmentPayload.startDate,
        externalReference: '',
        requestUser: req.user
      });

      const currency = String(finalDraftState.previewRows[0]?.currency || 'CAD').trim().toUpperCase() || 'CAD';
      const pricingRows = finalDraftState.previewRows.map((row) => ({
        memo: String(row?.memo || '').trim(),
        amount: roundMoney(row?.amount),
        currency,
        debitAccountId: toPublicId(row?.debitAccount?.id || ''),
        debitAccountCode: String(row?.debitAccount?.code || '').trim(),
        debitAccountName: String(row?.debitAccount?.name || '').trim(),
        creditAccountId: toPublicId(row?.creditAccount?.id || ''),
        creditAccountCode: String(row?.creditAccount?.code || '').trim(),
        creditAccountName: String(row?.creditAccount?.name || '').trim()
      }));

      return {
        items: finalDraftState.items,
        previewRows: finalDraftState.previewRows,
        totalAmount: roundMoney(finalDraftState.totalAmount || 0),
        currency,
        pricing: {
          currency,
          effectiveDate: enrollmentPayload.startDate,
          suggestedTotal: roundMoney(baseDraft.totalAmount || 0),
          finalTotal: roundMoney(finalDraftState.totalAmount || 0),
          breakdown: pricingRows,
          warnings: []
        }
      };
    },
    ensureDraftTransactions: async ({ period, draftItems, classData: classRow }) => {
      return registrationFinanceLifecycleService.ensureDraftTransactions(
        period.transactionSummary,
        draftItems,
        {
          registrationType: 'class',
          registrationId: toPublicId(period?.id || ''),
          orgId: classRow.orgId
        },
        { requestingUser: req.user }
      );
    }
  };
  hooks.activatePlanningPeriod = async ({ period, classData: classRow, student, enrollmentPayload }) => {
    const periodId = toPublicId(period?.id || '');
    if (!periodId) throw new Error('Planning enrollment period id is required.');
    const billingMode = normalizeClassBillingMode(classRow?.billingMode);
    let transactionSummaryPatch = period?.transactionSummary;
    const startDate = String(enrollmentPayload?.startDate || period?.startDate || '').trim();
    const programId = toPublicId(enrollmentPayload?.programId || period?.programId || '');
    const termId = toPublicId(enrollmentPayload?.termId || period?.termId || '');

    if (billingMode === 'chargeable') {
      const draftBundle = await hooks.buildChargeableDraft({
        classData: classRow,
        student,
        enrollmentPayload: {
          startDate,
          endDate: String(enrollmentPayload?.endDate || period?.endDate || '').trim(),
          programId,
          termId,
          funderId: enrollmentPayload?.funderId,
          funderType: enrollmentPayload?.funderType,
          notes: enrollmentPayload?.notes
        },
        finance: req.body?.finance || null
      });
      const approvalDraftFinance = await hooks.ensureDraftTransactions({
        period,
        draftItems: draftBundle.items,
        classData: classRow
      });
      const postedTransactions = await registrationFinanceLifecycleService.postCycleTransactions(
        approvalDraftFinance.items,
        { requestingUser: req.user }
      );
      const postedRows = Array.isArray(postedTransactions) ? postedTransactions : [postedTransactions];
      const postedTransactionIds = postedRows.map((row) => toPublicId(row?.id || '')).filter(Boolean);
      const currency = String(draftBundle.previewRows[0]?.currency || 'CAD').trim().toUpperCase() || 'CAD';
      transactionSummaryPatch = registrationFinanceLifecycleService.updatePostingCycle({
        ...approvalDraftFinance.summary,
        mode: 'chargeable',
        currency,
        totalAmount: roundMoney(draftBundle.totalAmount || 0),
        transactionCount: draftBundle.previewRows.length,
        draftTransactionItems: approvalDraftFinance.items,
        draftPreviewRows: draftBundle.previewRows,
        postedTransactionIds,
        postedAt: new Date().toISOString(),
        note: 'Posted when planning enrollment was applied.'
      }, approvalDraftFinance.cycle?.cycleNo || 1, {
        status: 'posted',
        postedAt: new Date().toISOString(),
        transactionIds: postedTransactionIds,
        reversalIds: [],
        unresolvedTransactionIds: [],
        issues: []
      }, { registrationType: 'class', registrationId: periodId });
    }

    const updated = await schoolDataService.updateClassEnrollmentPeriod(periodId, {
      status: 'active',
      transactionSummary: transactionSummaryPatch
    }, req.user);

    const periodForLedger = updated || period;
    const { classData: classAfterApprove } = await getClassByIdWithOrgCheck(
      period.classId,
      req.user,
      buildRouteAccessContext(req)
    );
    const academicLedger = await tryPostAcademicLedgerForRollingClassEnrollment({
      req,
      period: periodForLedger,
      classData: classAfterApprove,
      student,
      effectiveDate: startDate,
      note: String(periodForLedger?.notes || '').trim()
    });
    if (academicLedger?.status === 'error') {
      throw new Error(academicLedger.message || 'Academic ledger post failed.');
    }
    return {
      period: updated || periodForLedger,
      academicLedger,
      mode: billingMode === 'chargeable' ? 'chargeable' : 'no_charge'
    };
  };
  return hooks;
}

async function postRollingEnrollmentPreflight(req, res) {
  try {
    const classId = toPublicId(req.params?.classId || req.body?.classId || '');
    if (!classId) throw new Error('classId is required.');
    const { classData } = await getClassByIdWithOrgCheck(classId, req.user, buildRouteAccessContext(req));
    assertRollingWorkflowEnabledForClass(req, classData);

    const normalized = rollingEnrollmentEngineService.normalizeEnrollmentEngineRequest(
      { ...req.body, classId },
      classData
    );
    const data = await rollingEnrollmentEngineService.preflightRollingEnrollmentExecute({
      classData,
      reqUser: req.user,
      normalized,
      hooks: buildRollingEnrollmentEngineHooks(req, classData)
    });
    return res.json({
      status: 'success',
      message: data.ok ? 'Rolling enrollment preflight passed.' : 'Rolling enrollment preflight found issues.',
      data
    });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message || 'Unable to preflight rolling enrollment.' });
  }
}

async function postExecuteRollingEnrollment(req, res) {
  try {
    const classId = toPublicId(req.params?.classId || req.body?.classId || '');
    if (!classId) throw new Error('classId is required.');
    const { classData } = await getClassByIdWithOrgCheck(classId, req.user, buildRouteAccessContext(req));
    assertRollingWorkflowEnabledForClass(req, classData);

    const engineResult = await rollingEnrollmentEngineService.execute({
      classData,
      reqUser: req.user,
      rawRequest: { ...req.body, classId },
      hooks: buildRollingEnrollmentEngineHooks(req, classData)
    });

    const resultRows = Array.isArray(engineResult.results) ? engineResult.results : [];
    const firstSuccess = resultRows.find((row) => row.ok);
    const failRows = resultRows.filter((row) => !row?.ok);
    const failed = Number(engineResult?.summary?.failed || 0);
    const succeeded = Number(engineResult?.summary?.succeeded || 0);
    const warnings = [];
    resultRows.forEach((row) => {
      const ledger = row?.academicLedger;
      if (!ledger || typeof ledger !== 'object') return;
      const ledgerStatus = String(ledger.status || '').trim().toLowerCase();
      if (!ledgerStatus || ledgerStatus === 'posted' || ledgerStatus === 'already_synced') return;
      const studentId = toPublicId(row?.studentId);
      warnings.push({
        studentId,
        code: `academic_ledger_${ledgerStatus || 'warning'}`,
        message: String(ledger.message || `Academic ledger status: ${ledgerStatus || 'unknown'}`).trim(),
        remediation: 'Review class curriculum subjects and program assignment, then sync the academic ledger for this enrollment if needed.'
      });
    });
    if (failed > 0 && succeeded <= 0) {
      return res.status(400).json({
        status: 'error',
        message: failRows.map((row) => String(row?.error || row?.message || '').trim()).filter(Boolean).join(' | ')
          || 'Enrollment failed.',
        code: resolveRollingEnrollmentSaveErrorCode(failRows[0]?.error || failRows[0]?.message || ''),
        issues: failRows.map((row) => ({
          studentId: toPublicId(row?.studentId),
          message: String(row?.error || row?.message || 'Enrollment failed.').trim()
        })),
        warnings,
        data: engineResult
      });
    }
    const payloadOut = {
      status: failed > 0 ? 'warning' : 'success',
      message: failed > 0
        ? `Enrollment completed with ${succeeded} success(es) and ${failed} failure(s).`
        : (warnings.length
          ? `Rolling enrollment executed with ${warnings.length} warning(s).`
          : 'Rolling enrollment executed successfully.'),
      data: engineResult,
      academicLedger: firstSuccess?.academicLedger || null,
      period: firstSuccess?.period || null,
      issues: failRows.map((row) => ({
        studentId: toPublicId(row?.studentId),
        message: String(row?.error || row?.message || 'Enrollment failed.').trim()
      })),
      warnings
    };
    return res.json(payloadOut);
  } catch (error) {
    return res.status(400).json(formatRollingEnrollmentSaveErrorResponse(error));
  }
}

async function postEnrollmentSessionAlignment(req, res) {
  try {
    const classId = toPublicId(req.params?.classId || req.body?.classId || '');
    if (!classId) throw new Error('classId is required.');
    const { classData } = await getClassByIdWithOrgCheck(classId, req.user, buildRouteAccessContext(req));
    assertRollingWorkflowEnabledForClass(req, classData);
    const payload = await buildEnrollmentSessionAlignmentPayload(classData, req.body, req.user);
    return res.json({
      status: 'success',
      message: 'Enrollment session alignment evaluated.',
      data: payload
    });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message });
  }
}

async function postEnrollmentSessionPicker(req, res) {
  try {
    const classId = toPublicId(req.params?.classId || req.body?.classId || '');
    if (!classId) throw new Error('classId is required.');
    const { classData } = await getClassByIdWithOrgCheck(classId, req.user, buildRouteAccessContext(req));
    assertRollingWorkflowEnabledForClass(req, classData);

    const studentId = toPublicId(req.body?.studentId || '');
    if (studentId) {
      const student = await schoolDataService.getDataById('students', studentId, req.user);
      if (!student) throw new Error('Student not found.');
      if (!idsEqual(student?.orgId, classData?.orgId)) {
        throw new Error('Student organization does not match the class organization.');
      }
    }

    let sessionsToCreate = parsePendingStagedSessionsFromBody(req.body);
    if (!sessionsToCreate.length && Array.isArray(req.body?.sessionsToCreate)) {
      sessionsToCreate = rollingEnrollmentSessionAlignmentService.parsePendingStagedSessions({
        pendingStagedSessions: req.body.sessionsToCreate
      });
    }
    const payload = await sessionEnrollmentPickerService.buildEnrollmentSessionPickerPayload({
      classData,
      studentId,
      startDate: String(req.body?.startDate || '').trim(),
      endDate: String(req.body?.endDate || '').trim(),
      targetSessionCount: req.body?.targetSessionCount,
      targetHours: req.body?.targetHours,
      selectedSessionIds: rollingEnrollmentSessionAlignmentService.parsePlannedNaSessionIdsFromBody(req.body),
      sessions: Array.isArray(req.body?.sessions) ? req.body.sessions : [],
      sessionsToCreate,
      viewPreset: String(req.body?.viewPreset || 'week').trim(),
      anchorDate: String(req.body?.anchorDate || '').trim(),
      persistedSessions: Array.isArray(req.body?.persistedSessions) ? req.body.persistedSessions : null,
      statusMapOverride: (req.body?.statusMap && typeof req.body.statusMap === 'object')
        ? req.body.statusMap
        : null,
      sessionCapacityType: String(req.body?.sessionCapacityType || '').trim(),
      reqUser: req.user
    });

    return res.json({
      status: 'success',
      message: 'Enrollment session picker data loaded.',
      data: {
        events: payload.events,
        allEvents: payload.allEvents,
        window: payload.window,
        viewRange: payload.viewRange,
        selectableSessionIds: payload.selectableSessionIds,
        summary: payload.summary,
        enrollmentAlignment: payload.enrollmentAlignment,
        studentId: payload.studentId,
        suggestedUnmarkSessionIds: payload.suggestedUnmarkSessionIds || []
      }
    });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message });
  }
}

async function postPreviewBatchSessions(req, res) {
  try {
    const classId = toPublicId(req.params?.classId || req.body?.classId || '');
    if (!classId) throw new Error('classId is required.');
    const { classData } = await getClassByIdWithOrgCheck(classId, req.user, buildRouteAccessContext(req));
    assertRollingWorkflowEnabledForClass(req, classData);

    const batchSpec = parseGapBatchSpecFromBody(req.body);
    if (!batchSpec) throw new Error('Batch session specification is required.');

    const pendingStagedSessions = parsePendingStagedSessionsFromBody(req.body);
    const preview = await rollingEnrollmentSessionAlignmentService.previewGapBatchSessions({
      classData,
      batchSpec,
      reqUser: req.user,
      additionalSessions: pendingStagedSessions
    });
    const proposedSessions = preview.proposedSessions || [];
    const resolvedTeacher = rollingEnrollmentSessionAlignmentService.resolveDefaultTeacherFromClass(classData, batchSpec);
    const enrollingStudentId = String(req.body?.studentId || '').trim();
    const conflictResult = await sessionConflictDetectionService.evaluateEnrollmentGapBatchConflicts({
      classData,
      proposedSessions,
      teacherId: resolvedTeacher.teacherId,
      enrollingStudentId,
      reqUser: req.user
    });

    const statusMap = await sessionStatusPolicyService.getStatusMap(classData?.orgId || req.user?.activeOrgId || '', { includeInactive: true });
    const mergedSessions = [...(preview.existingSessions || []), ...proposedSessions];
    const alignmentPreview = rollingEnrollmentSessionAlignmentService.evaluateAlignment({
      sessions: mergedSessions,
      startDate: String(req.body?.startDate || '').trim(),
      endDate: String(req.body?.endDate || '').trim(),
      targetSessionCount: classEnrollmentSessionApplicabilityService.normalizeTargetSessionCount(req.body?.targetSessionCount),
      targetHours: classEnrollmentSessionApplicabilityService.normalizeTargetHours(req.body?.targetHours),
      statusMap
    });

    return res.json({
      status: 'success',
      message: conflictResult.hasConflicts
        ? 'Proposed sessions have scheduling conflicts.'
        : (proposedSessions.length
          ? `${proposedSessions.length} session(s) can be staged for enrollment.`
          : 'No new sessions would be added (dates may already exist).'),
      data: {
        createdCount: proposedSessions.length,
        proposedSessions,
        conflicts: conflictResult.allConflicts,
        hasConflicts: conflictResult.hasConflicts,
        teacherConflicts: conflictResult.teacherConflicts,
        rosterStudentConflicts: conflictResult.rosterStudentConflicts,
        enrollingStudentConflicts: conflictResult.enrollingStudentConflicts,
        alignmentPreview
      }
    });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message });
  }
}

async function buildStudentWindowsForGapConflictReview({
  classData,
  stagedSessions = [],
  enrollingStudentId = '',
  enrollmentStartDate = '',
  enrollmentEndDate = '',
  reqUser,
  orgToday = ''
} = {}) {
  const classId = toPublicId(classData?.id);
  const activeOrgId = String(classData?.orgId || reqUser?.activeOrgId || '').trim();
  const sessionDates = (Array.isArray(stagedSessions) ? stagedSessions : [])
    .map((row) => String(row?.date || '').trim())
    .filter(Boolean);

  const [periodRows, allStudents] = await Promise.all([
    schoolDataService.getClassEnrollmentPeriodsByClassId(classId, reqUser),
    schoolDataService.fetchAllData('students', {}, reqUser)
  ]);
  const studentRows = Array.isArray(allStudents) ? allStudents : [];
  const personById = await schoolPersonAccessService.buildPersonByIdMap({
    reqUser,
    personIds: studentRows.map((student) => student?.personId)
  });
  const studentNameMap = new Map(
    studentRows
      .map((student) => {
        const sid = toPublicId(student?.id);
        if (!sid) return null;
        const personId = toPublicId(student?.personId);
        return [sid, schoolPersonAccessService.formatPersonName(personById.get(personId), sid)];
      })
      .filter(Boolean)
  );

  const openStatuses = new Set(['active', 'planned']);
  const scopedPeriods = (Array.isArray(periodRows) ? periodRows : []).filter((row) => {
    if (activeOrgId && !idsEqual(row?.orgId, activeOrgId)) return false;
    const status = String(row?.status || '').trim().toLowerCase();
    return openStatuses.has(status);
  });

  const windowBounds = (() => {
    if (!sessionDates.length) {
      const today = String(orgToday || '').trim() || resolveOrgTodayFromContext({ orgToday });
      return { start: today, end: today };
    }
    const sorted = sessionDates.slice().sort();
    return { start: sorted[0], end: sorted[sorted.length - 1] };
  })();

  const rosterByStudent = new Map();
  scopedPeriods.forEach((period) => {
    const studentId = toPublicId(period?.studentId);
    if (!studentId) return;
    const start = String(period?.startDate || '').trim();
    const end = classEnrollmentSessionApplicabilityService.periodEffectiveEndDate(period);
    if (!start) return;
    if (start > windowBounds.end || end < windowBounds.start) return;
    const existing = rosterByStudent.get(studentId);
    if (!existing) {
      rosterByStudent.set(studentId, { windowStart: start, windowEnd: end });
      return;
    }
    rosterByStudent.set(studentId, {
      windowStart: start < existing.windowStart ? start : existing.windowStart,
      windowEnd: end > existing.windowEnd ? end : existing.windowEnd
    });
  });

  const enrollingId = toPublicId(enrollingStudentId);
  const windows = [];
  rosterByStudent.forEach((window, studentId) => {
    if (enrollingId && idsEqual(studentId, enrollingId)) return;
    windows.push({
      studentId,
      displayName: studentNameMap.get(studentId) || studentId,
      role: 'enrolled',
      windowStart: window.windowStart,
      windowEnd: window.windowEnd
    });
  });

  if (enrollingId) {
    windows.push({
      studentId: enrollingId,
      displayName: studentNameMap.get(enrollingId) || enrollingId,
      role: 'enrolling',
      windowStart: String(enrollmentStartDate || '').trim(),
      windowEnd: String(enrollmentEndDate || '').trim() || '9999-12-31'
    });
  }

  windows.sort((a, b) => {
    if (a.role !== b.role) return a.role === 'enrolling' ? 1 : -1;
    return String(a.displayName || '').localeCompare(String(b.displayName || ''));
  });

  return windows;
}

async function postEnrollmentGapConflictReview(req, res) {
  try {
    const classId = toPublicId(req.params?.classId || req.body?.classId || '');
    if (!classId) throw new Error('classId is required.');
    const { classData } = await getClassByIdWithOrgCheck(classId, req.user, buildRouteAccessContext(req));
    assertRollingWorkflowEnabledForClass(req, classData);

    let stagedSessions = parsePendingStagedSessionsFromBody(req.body);
    if (!stagedSessions.length) {
      const batchSpec = parseGapBatchSpecFromBody(req.body);
      if (batchSpec) {
        const preview = await rollingEnrollmentSessionAlignmentService.previewGapBatchSessions({
          classData,
          batchSpec,
          reqUser: req.user
        });
        stagedSessions = preview.proposedSessions || [];
      }
    }
    if (!stagedSessions.length) {
      throw new Error('Staged sessions are required for conflict review.');
    }

    const teacherId = toPublicId(
      stagedSessions[0]?.delivery?.deliveredBy
      || req.body?.teacherId
      || req.body?.pendingGapBatch?.teacherId
      || ''
    ) || rollingEnrollmentSessionAlignmentService.resolveDefaultTeacherFromClass(classData, req.body || {}).teacherId;

    const enrollingStudentId = String(req.body?.studentId || '').trim();
    const enrollmentStartDate = String(req.body?.startDate || '').trim();
    const enrollmentEndDate = String(req.body?.endDate || '').trim();

    const conflictResult = await sessionConflictDetectionService.evaluateEnrollmentGapBatchConflicts({
      classData,
      proposedSessions: stagedSessions,
      teacherId,
      enrollingStudentId,
      reqUser: req.user
    });

    const studentWindows = await buildStudentWindowsForGapConflictReview({
      classData,
      stagedSessions,
      enrollingStudentId,
      enrollmentStartDate,
      enrollmentEndDate,
      reqUser: req.user,
      orgToday: resolveOrgTodayFromRequest(req)
    });

    const review = sessionConflictDetectionService.buildEnrollmentGapConflictReview({
      stagedSessions,
      conflictResult,
      studentWindows
    });

    return res.json({
      status: 'success',
      message: review.hasConflicts
        ? 'Scheduling conflicts found for staged sessions.'
        : 'No scheduling conflicts found for staged sessions.',
      data: review
    });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message });
  }
}

async function postAppendBatchSessions(req, res) {
  try {
    const classId = toPublicId(req.params?.classId || req.body?.classId || '');
    if (!classId) throw new Error('classId is required.');
    const { classData } = await getClassByIdWithOrgCheck(classId, req.user, buildRouteAccessContext(req));
    assertRollingWorkflowEnabledForClass(req, classData);

    const appendResult = await rollingEnrollmentSessionAlignmentService.appendBatchSessions({
      classData,
      batchSpec: {
        startDate: String(req.body?.startDate || '').trim(),
        endDate: String(req.body?.endDate || '').trim(),
        daysOfWeek: parseData(req.body?.daysOfWeek) || req.body?.daysOfWeek,
        startTime: String(req.body?.startTime || '').trim(),
        endTime: String(req.body?.endTime || '').trim(),
        room: String(req.body?.room || '').trim(),
        teacherId: String(req.body?.teacherId || '').trim(),
        teacherName: String(req.body?.teacherName || '').trim(),
        exceptionDates: parseData(req.body?.exceptionDates) || req.body?.exceptionDates,
        skipExistingDates: parseBoolean(req.body?.skipExistingDates, true),
        status: String(req.body?.status || 'scheduled').trim()
      },
      extendCycleEndDate: parseBoolean(req.body?.extendCycleEndDate, false),
      reqUser: req.user
    });

    const classDataForAlignment = appendResult.classData || classData;
    const alignment = await buildEnrollmentSessionAlignmentPayload(classDataForAlignment, req.body, req.user);
    const cycleNote = appendResult.cycleEndDateExtended
      ? ` Cycle end date extended from ${appendResult.previousCycleEndDate || 'not set'} to ${appendResult.newCycleEndDate}.`
      : '';
    return res.json({
      status: 'success',
      message: appendResult.createdCount
        ? `${appendResult.createdCount} session(s) added to the class.${cycleNote}`
        : 'No new sessions were added (dates may already exist).',
      data: {
        createdCount: appendResult.createdCount,
        createdSessions: appendResult.createdSessions,
        cycleEndDateExtended: appendResult.cycleEndDateExtended === true,
        previousCycleEndDate: appendResult.previousCycleEndDate || '',
        newCycleEndDate: appendResult.newCycleEndDate || '',
        alignment
      }
    });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message });
  }
}

async function previewClassEnrollmentWithTransactions(req, res) {
  try {
    const classId = toPublicId(req.body?.classId || req.body?.id || req.params?.classId || '');
    if (!classId) throw new Error('classId is required.');
    const studentId = toPublicId(req.body?.studentId || '');
    if (!studentId) throw new Error('studentId is required.');
    const startDate = String(req.body?.startDate || '').trim();
    if (!startDate) throw new Error('startDate is required.');

    const { classData } = await getClassByIdWithOrgCheck(classId, req.user, buildRouteAccessContext(req));
    assertRollingWorkflowEnabledForClass(req, classData);

    const student = await schoolDataService.getDataById('students', studentId, req.user);
    if (!student) throw new Error('Student not found.');
    if (!idsEqual(student?.orgId, classData?.orgId)) {
      throw new Error('Student organization does not match the class organization.');
    }

    await applyRollingEnrollmentResolutionFromRegistrations(req, classData, student);
    await assertRollingEnrollmentPrerequisitesOrThrow(req, classData, student, req.body?.programId, req.body?.termId, startDate);
    const postingProgramId = toPublicId(req.body?.programId || '');

    const personById = await schoolPersonAccessService.buildPersonByIdMap({
      reqUser: req.user,
      personIds: [student?.personId]
    });
    const studentLabel = schoolPersonAccessService.formatPersonName(
      personById.get(toPublicId(student?.personId)),
      toPublicId(student?.id)
    );
    const funderBilling = await resolveEnrollmentFunderBillingContext({
      reqUser: req.user,
      orgId: classData.orgId,
      student,
      funderId: req.body?.funderId,
      funderType: req.body?.funderType,
      chargeable: normalizeClassBillingMode(classData?.billingMode) !== 'no_charge',
      studentLabel
    });

    const draft = await buildClassEnrollmentTransactionDraft({
      classData,
      student,
      startDate,
      externalReference: '',
      reqUser: req.user,
      programIdForPosting: postingProgramId,
      billingAccountId: funderBilling.billingAccountId,
      studentDetail: funderBilling.studentDetail,
      enrichStudentMemo: !funderBilling.isSelfFund
    });

    if (!draft.isChargeable) {
      return res.json({
        status: 'success',
        mode: 'no_charge',
        requiresDraft: false,
        message: 'No-charge class. Enrollment can be saved directly.'
      });
    }

    return res.json({
      status: 'success',
      mode: 'chargeable',
      requiresDraft: true,
      message: 'Chargeable class detected. Review and confirm transaction draft before enrollment.',
      draft: {
        feeCategory: draft.feeCategory,
        totalAmount: draft.totalAmount,
        classFeeRule: draft.classFeeRule,
        draftPreviewRows: draft.draftPreviewRows,
        draftTransactionItems: draft.draftTransactionItems,
        billingAccountId: draft.billingAccountId || funderBilling.billingAccountId,
        funderId: funderBilling.funderId,
        funderType: funderBilling.funderType
      }
    });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message });
  }
}

async function createClassEnrollmentWithTransactions(req, res) {
  let guardKey = '';
  try {
    const classId = toPublicId(req.body?.classId || req.body?.id || req.params?.classId || '');
    if (!classId) throw new Error('classId is required.');
    const { classData } = await getClassByIdWithOrgCheck(classId, req.user, buildRouteAccessContext(req));
    assertRollingWorkflowEnabledForClass(req, classData);

    const studentIdEarly = toPublicId(req.body?.studentId || '');
    if (!studentIdEarly) throw new Error('studentId is required.');
    const startDateEarly = String(req.body?.startDate || '').trim();
    if (!startDateEarly) throw new Error('startDate is required.');

    const student = await schoolDataService.getDataById('students', studentIdEarly, req.user);
    if (!student) throw new Error('Student not found.');
    if (!idsEqual(student?.orgId, classData?.orgId)) {
      throw new Error('Student organization does not match the class organization.');
    }

    let enrollmentPayload = buildClassEnrollmentCreatePayloadFromRequest(classData, req);
    enrollmentPayload = await mergeResolvedClaimFieldsIntoPayload(enrollmentPayload, req);
    if (!enrollmentPayload.studentId) throw new Error('studentId is required.');
    if (!enrollmentPayload.startDate) throw new Error('startDate is required.');

    const billingMode = normalizeClassBillingMode(classData?.billingMode);

    guardKey = idempotencyGuardService.createGuardKey([
      'class_enrollment_period_create_with_transactions',
      String(classData?.orgId || '').trim(),
      String(classData?.id || '').trim(),
      String(enrollmentPayload.studentId || '').trim(),
      String(enrollmentPayload.programId || '').trim(),
      String(enrollmentPayload.termId || '').trim(),
      String(enrollmentPayload.startDate || '').trim(),
      String(enrollmentPayload.endDate || '').trim(),
      String(enrollmentPayload.targetSessionCount || '').trim(),
      String(enrollmentPayload.targetHours || '').trim(),
      String(enrollmentPayload.sessionCountPolicy || '').trim(),
      String(enrollmentPayload.status || '').trim().toLowerCase(),
      String(enrollmentPayload.funderId || '').trim()
    ]);
    const guardResult = idempotencyGuardService.beginGuard({
      key: guardKey,
      runningTtlMs: 120000,
      replayTtlMs: 20000
    });
    if (sendGuardedResponse(req, res, guardResult, 'Enrollment operation is already in progress. Please wait.')) return;

    const engineResult = await rollingEnrollmentEngineService.execute({
      classData,
      reqUser: req.user,
      rawRequest: {
        ...req.body,
        classId,
        finance: {
          draftTransactionItems: req.body?.draftTransactionItems,
          editedRows: req.body?.editedRows,
          addedRows: req.body?.addedRows
        }
      },
      hooks: buildRollingEnrollmentEngineHooks(req, classData)
    });

    const row = (Array.isArray(engineResult.results) ? engineResult.results : [])[0];
    if (!row || !row.ok) {
      throw new Error(row?.error || 'Enrollment failed.');
    }

    if (billingMode === 'no_charge') {
      const payloadOut = {
        status: 'success',
        mode: 'no_charge',
        message: 'Enrollment period created (no-charge class).',
        academicLedger: row.academicLedger || null,
        data: {
          period: row.period || null,
          transactionCount: 0,
          transactionTotal: 0,
          engine: engineResult
        }
      };
      idempotencyGuardService.completeGuard(guardKey, payloadOut);
      return res.json(payloadOut);
    }

    const payloadOut = {
      status: 'success',
      mode: 'chargeable',
      message: 'Draft enrollment saved. Review and approve to post transactions.',
      data: {
        period: row.period || null,
        draft: row.draft || null,
        engine: engineResult
      }
    };
    idempotencyGuardService.completeGuard(guardKey, payloadOut);
    return res.json(payloadOut);
  } catch (error) {
    if (guardKey) idempotencyGuardService.failGuard(guardKey);
    return res.status(400).json({ status: 'error', message: error.message });
  }
}

async function saveClassEnrollmentDraft(req, res) {
  let guardKey = '';
  try {
    const periodId = toPublicId(req.params?.periodId || req.body?.periodId || '');
    if (!periodId) throw new Error('periodId is required.');
    const period = await schoolDataService.getDataById('classEnrollmentPeriods', periodId, req.user);
    if (!period) throw new Error('Enrollment period not found.');

    const { classData } = await getClassByIdWithOrgCheck(period.classId, req.user, buildRouteAccessContext(req));
    assertRollingWorkflowEnabledForClass(req, classData);

    const currentStatus = String(period?.status || '').trim().toLowerCase();
    if (!['draft', 'error', 'planned', 'to_be_confirmed', 'waiting_list', 'active'].includes(currentStatus)) {
      throw new Error('Only draft-like enrollment periods can be edited here.');
    }

    guardKey = idempotencyGuardService.createGuardKey([
      'class_enrollment_draft_update',
      String(classData?.orgId || '').trim(),
      String(classData?.id || '').trim(),
      periodId
    ]);
    const guardResult = idempotencyGuardService.beginGuard({
      key: guardKey,
      runningTtlMs: 120000,
      replayTtlMs: 20000
    });
    if (sendGuardedResponse(req, res, guardResult, 'Draft save is already in progress. Please wait.')) return;

    const student = await schoolDataService.getDataById('students', period.studentId, req.user);
    if (!student) throw new Error('Student not found for this draft.');

    const baseDraftItems = parseData(req.body?.draftTransactionItems)
      || period?.transactionSummary?.draftTransactionItems
      || [];
    const editedRows = parseData(req.body?.editedRows) || [];
    const addedRows = parseData(req.body?.addedRows) || [];
    const accountMap = await buildPostableAccountMap(req.user, classData.orgId);
    const finalDraftState = normalizeEnrollmentTransactionDraftState({
      draftTransactionItems: baseDraftItems,
      editedRows,
      addedRows,
      accountMap,
      classData,
      student,
      feeCategory: String(student?.feeCategory || '').trim(),
      startDate: String(req.body?.startDate || period?.startDate || '').trim(),
      externalReference: String(req.body?.authorizationRef || period?.authorizationRef || '').trim(),
      requestUser: req.user
    });

    const nextStartDate = String(req.body?.startDate || period?.startDate || '').trim();
    if (!nextStartDate) throw new Error('startDate is required.');
    const nextEndDate = String(req.body?.endDate || period?.endDate || '').trim();
    const nextStatus = 'draft';
    const currency = String(finalDraftState.previewRows[0]?.currency || 'CAD').trim().toUpperCase() || 'CAD';
    const draftFinance = await registrationFinanceLifecycleService.ensureDraftTransactions(
      period.transactionSummary,
      finalDraftState.items,
      {
        registrationType: 'class',
        registrationId: periodId,
        orgId: classData.orgId
      },
      { requestingUser: req.user }
    );

    const funderSelection = rollingEnrollmentFunderService.normalizeEnrollmentFunderSelection({
      funderId: req.body?.funderId !== undefined ? req.body?.funderId : period?.funderId,
      funderType: req.body?.funderType !== undefined ? req.body?.funderType : period?.funderType
    });
    rollingEnrollmentFunderService.assertEnrollmentFunderChangeAllowed(period, funderSelection);
    if (!rollingEnrollmentFunderService.isSelfFund(funderSelection.funderId)) {
      await loadFunderRecordOrThrow(req.user, classData.orgId, funderSelection.funderId);
    }

    const draftClaimPatch = await resolveClaimPatchFromRequest(req, period?.studentId, period);

    const updated = await schoolDataService.updateClassEnrollmentPeriod(periodId, {
      startDate: nextStartDate,
      endDate: nextEndDate,
      status: nextStatus,
      funderType: funderSelection.funderType,
      funderId: funderSelection.funderId,
      ...(Object.keys(draftClaimPatch).length ? draftClaimPatch : {}),
      reasonStart: String(req.body?.reasonStart || period?.reasonStart || '').trim(),
      targetSessionCount: classEnrollmentSessionApplicabilityService.normalizeTargetSessionCount(req.body?.targetSessionCount || period?.targetSessionCount),
      targetHours: classEnrollmentSessionApplicabilityService.normalizeTargetHours(req.body?.targetHours || period?.targetHours),
      sessionCountPolicy: classEnrollmentSessionApplicabilityService.normalizeSessionCountPolicy(req.body?.sessionCountPolicy || period?.sessionCountPolicy),
      notes: String(req.body?.notes || period?.notes || '').trim(),
      transactionSummary: {
        ...draftFinance.summary,
        mode: 'chargeable',
        currency,
        totalAmount: roundMoney(finalDraftState.totalAmount || 0),
        transactionCount: finalDraftState.previewRows.length,
        draftTransactionItems: draftFinance.items,
        draftPreviewRows: finalDraftState.previewRows,
        draftTransactionIds: draftFinance.transactionIds,
        draftSavedAt: new Date().toISOString(),
        postedAt: String(period?.transactionSummary?.postedAt || '').trim(),
        note: String(req.body?.draftNote || '').trim()
      }
    }, req.user);

    const payloadOut = {
      status: 'success',
      message: 'Draft enrollment updated.',
      data: {
        period: updated || null,
        draftPreviewRows: finalDraftState.previewRows,
        totalAmount: roundMoney(finalDraftState.totalAmount || 0)
      }
    };
    idempotencyGuardService.completeGuard(guardKey, payloadOut);
    return res.json(payloadOut);
  } catch (error) {
    if (guardKey) idempotencyGuardService.failGuard(guardKey);
    return res.status(400).json({ status: 'error', message: error.message });
  }
}

function firstClassCurriculumSubjectId(classData) {
    const subs = classData?.curriculum?.subjects;
    if (!Array.isArray(subs)) return '';
    const row = subs.find((s) => toPublicId(s?.subjectId || s?.id));
    return toPublicId(row?.subjectId || row?.id);
}

function resolveProgramIdFromClassEnrollmentSnapshot(period, classData) {
    const fromPeriod = toPublicId(period?.programId);
    if (fromPeriod) return fromPeriod;
    let pid = toPublicId(classData?.programId);
    if (pid) return pid;
    const apt = Array.isArray(classData?.allowedProgramTerms) ? classData.allowedProgramTerms : [];
    const aptRow = apt.find((row) => toPublicId(row?.programId));
    pid = toPublicId(aptRow?.programId);
    if (pid) return pid;
    const elig = Array.isArray(classData?.eligibility) ? classData.eligibility : [];
    const er = elig.find((e) => toPublicId(e?.programId));
    return toPublicId(er?.programId);
}

function resolveTermIdFromClassEnrollmentSnapshot(period, classData) {
    const fromPeriod = toPublicId(period?.termId);
    if (fromPeriod) return fromPeriod;
    let tid = toPublicId(classData?.termId);
    if (tid) return tid;
    const apt = Array.isArray(classData?.allowedProgramTerms) ? classData.allowedProgramTerms : [];
    const aptRow = apt.find((row) => toPublicId(row?.programId));
    tid = toPublicId(aptRow?.termId);
    if (tid) return tid;
    const elig = Array.isArray(classData?.eligibility) ? classData.eligibility : [];
    const er = elig.find((e) => toPublicId(e?.termId));
    return toPublicId(er?.termId);
}

function isInactiveSchoolRegistrationStatus(status) {
    const normalized = String(status || '').trim().toLowerCase();
    return ['withdrawn', 'cancelled', 'completed', 'rolled_back', 'void'].includes(normalized);
}

/**
 * When class/period lack program-term context, infer from the student's registrations in the class org.
 * If the class lists allowed program terms, only registrations for those programs are considered.
 */
async function inferProgramTermGapsFromStudentRegistrations(req, classData, student, programId, termId) {
    const out = { programId: '', termId: '' };
    const classOrgId = toPublicId(classData?.orgId);
    const studentId = toPublicId(student?.id);
    if (!studentId || !classOrgId) return out;

    const allowedProgSet = new Set(
        (Array.isArray(classData?.allowedProgramTerms) ? classData.allowedProgramTerms : [])
            .map((row) => toPublicId(row?.programId))
            .filter(Boolean)
    );

    const inScopeOrg = (row) => idsEqual(row?.orgId, classOrgId) && !isInactiveSchoolRegistrationStatus(row?.status);

    if (!toPublicId(programId)) {
        let progRegs = await schoolDataService.fetchData('studentProgramRegistrations', {
            studentId__eq: studentId,
            page: 1,
            limit: 500
        }, req.user);
        progRegs = (Array.isArray(progRegs) ? progRegs : []).filter(inScopeOrg);
        if (allowedProgSet.size) {
            progRegs = progRegs.filter((r) => allowedProgSet.has(toPublicId(r.programId)));
        }
        progRegs.sort((a, b) => String(b.registrationDate || '').localeCompare(String(a.registrationDate || '')));
        out.programId = toPublicId(progRegs[0]?.programId);
    }

    const resolvedProgram = toPublicId(programId) || out.programId;
    if (!toPublicId(termId) && resolvedProgram) {
        let termRegs = await schoolDataService.fetchData('studentTermRegistrations', {
            studentId__eq: studentId,
            programId__eq: resolvedProgram,
            page: 1,
            limit: 500
        }, req.user);
        termRegs = (Array.isArray(termRegs) ? termRegs : []).filter(inScopeOrg);
        termRegs.sort((a, b) => String(b.registrationDate || '').localeCompare(String(a.registrationDate || '')));
        out.termId = toPublicId(termRegs[0]?.termId);
        if (!out.termId && Array.isArray(classData?.allowedProgramTerms)) {
            const apt = classData.allowedProgramTerms.find((row) => idsEqual(row?.programId, resolvedProgram));
            out.termId = toPublicId(apt?.termId);
        }
    }

    return out;
}

/**
 * Rolling class enrollment (period + finance) did not post academic ledger; term-registration flow did.
 * Creates class_enrolled when a period is activated so Academic Ledger class filter finds these rows.
 * @returns {{ status: string, message?: string, periodId?: string }}
 */
async function tryPostAcademicLedgerForRollingClassEnrollment({
    req,
    period,
    classData,
    student,
    effectiveDate = '',
    note = '',
    postingCycle = null
}) {
    const periodId = String(period?.id || '').trim();
    const base = { periodId };
    if (!period || !classData || !student) {
        return { ...base, status: 'skipped_missing_context', message: 'Missing period, class, or student.' };
    }
    let programId = resolveProgramIdFromClassEnrollmentSnapshot(period, classData);
    let termId = resolveTermIdFromClassEnrollmentSnapshot(period, classData);
    if (!programId || !termId) {
        const gaps = await inferProgramTermGapsFromStudentRegistrations(req, classData, student, programId, termId);
        if (!programId) programId = gaps.programId;
        if (!termId) termId = gaps.termId;
    }
    if (!programId) {
        console.warn('[academicLedger] Skipping class_enrolled: no programId for rolling enrollment', {
            periodId: period?.id,
            classId: classData?.id
        });
        return {
            ...base,
            status: 'skipped_no_program',
            message: 'No program could be resolved. Set Allowed program terms on the class, programId on the period, or register the student in a program for this organization.'
        };
    }
    const program = await schoolDataService.getDataById('programs', programId, req.user);
    if (!program) {
        console.warn('[academicLedger] Skipping class_enrolled: program not found', programId);
        return { ...base, status: 'skipped_program_not_found', message: `Program ${programId} was not found or is not accessible.` };
    }
    const eff = String(effectiveDate || period?.startDate || '').trim();
    const subjectId = firstClassCurriculumSubjectId(classData);
    try {
        await academicLedgerService.postClassEnrollment({
            reqUser: req.user,
            student,
            program,
            termId,
            classItem: {
                id: classData.id,
                title: classData.title,
                code: classData.code
            },
            subjectId,
            subjectType: '',
            creditsAttempted: null,
            effectiveDate: eff,
            note: String(note || '').trim(),
            source: postingCycle ? registrationFinanceLifecycleService.scopeAcademicSource({
                module: 'school_class_enrollment',
                eventId: `CEP-${period.id}-rolling`,
                idempotencyKey: `rolling|cep|${period.id}|class_enrolled`
            }, postingCycle) : {
                module: 'school_class_enrollment',
                eventId: `CEP-${period.id}-rolling`,
                idempotencyKey: `rolling|cep|${period.id}|class_enrolled`
            }
        });
        return { ...base, status: 'posted', message: 'Class enrollment recorded on the academic ledger.' };
    } catch (err) {
        const msg = String(err?.message || err || '');
        if (/duplicate academic idempotency key/i.test(msg)) {
            return { ...base, status: 'already_synced', message: 'Academic ledger already contains this enrollment.' };
        }
        console.error('[academicLedger] postClassEnrollment failed (rolling class):', msg);
        return { ...base, status: 'error', message: msg || 'Academic ledger post failed.' };
    }
}

/**
 * Backfill academic ledger for a rolling period (e.g. after fixing class program data).
 * Patches period programId/termId when inferable from the class.
 */
async function syncAcademicLedgerForEnrollmentPeriod(req, res) {
    try {
        const periodId = toPublicId(req.params?.periodId || req.body?.periodId || '');
        if (!periodId) throw new Error('periodId is required.');
        const period = await schoolDataService.getDataById('classEnrollmentPeriods', periodId, req.user);
        if (!period) throw new Error('Enrollment period not found.');
        const { classData } = await getClassByIdWithOrgCheck(period.classId, req.user, buildRouteAccessContext(req));
        assertRollingWorkflowEnabledForClass(req, classData);

        const postedIds = Array.isArray(period?.transactionSummary?.postedTransactionIds)
            ? period.transactionSummary.postedTransactionIds.filter(Boolean)
            : [];
        const statusLower = String(period?.status || '').trim().toLowerCase();
        const isActive = statusLower === 'active';
        if (!postedIds.length && !isActive) {
            return res.status(400).json({
                status: 'error',
                message: 'Sync applies to active enrollment periods or periods with posted finance transactions.'
            });
        }

        const student = await schoolDataService.getDataById('students', period.studentId, req.user);
        if (!student) throw new Error('Student not found for this period.');

        let inferredProg = resolveProgramIdFromClassEnrollmentSnapshot(period, classData);
        let inferredTerm = resolveTermIdFromClassEnrollmentSnapshot(period, classData);
        if (!inferredProg || !inferredTerm) {
            const gaps = await inferProgramTermGapsFromStudentRegistrations(
                req,
                classData,
                student,
                inferredProg,
                inferredTerm
            );
            if (!inferredProg) inferredProg = gaps.programId;
            if (!inferredTerm) inferredTerm = gaps.termId;
        }
        const hasProgOnPeriod = Boolean(toPublicId(period?.programId));
        const hasTermOnPeriod = Boolean(toPublicId(period?.termId));
        let workingPeriod = period;
        if ((!hasProgOnPeriod && inferredProg) || (!hasTermOnPeriod && inferredTerm)) {
            const patched = await schoolDataService.updateClassEnrollmentPeriod(periodId, {
                programId: toPublicId(period?.programId) || inferredProg || '',
                termId: toPublicId(period?.termId) || inferredTerm || ''
            }, req.user);
            workingPeriod = patched || {
                ...period,
                programId: toPublicId(period?.programId) || inferredProg || '',
                termId: toPublicId(period?.termId) || inferredTerm || ''
            };
        }

        const ledgerResult = await tryPostAcademicLedgerForRollingClassEnrollment({
            req,
            period: workingPeriod,
            classData,
            student,
            effectiveDate: String(workingPeriod?.startDate || '').trim(),
            note: String(workingPeriod?.notes || '').trim()
        });

        if (ledgerResult.status === 'posted' || ledgerResult.status === 'already_synced') {
            return res.json({
                status: 'success',
                message: ledgerResult.message || 'Academic ledger is up to date.',
                academicLedger: ledgerResult,
                data: { period: workingPeriod }
            });
        }

        return res.status(400).json({
            status: 'error',
            message: ledgerResult.message || 'Could not create academic ledger entry.',
            academicLedger: ledgerResult
        });
    } catch (error) {
        return res.status(400).json({ status: 'error', message: error.message });
    }
}

async function approveClassEnrollmentDraft(req, res) {
  let guardKey = '';
  let approvalPeriod = null;
  let approvalPostingCycleState = null;
  let approvalPostedTransactionIds = [];
  try {
    const periodId = toPublicId(req.params?.periodId || req.body?.periodId || '');
    if (!periodId) throw new Error('periodId is required.');
    const period = await schoolDataService.getDataById('classEnrollmentPeriods', periodId, req.user);
    if (!period) throw new Error('Enrollment period not found.');
    approvalPeriod = period;

    const { classData } = await getClassByIdWithOrgCheck(period.classId, req.user, buildRouteAccessContext(req));
    assertRollingWorkflowEnabledForClass(req, classData);

    const currentStatus = String(period?.status || '').trim().toLowerCase();
    if (!['draft', 'error', 'planned', 'to_be_confirmed', 'waiting_list', 'active'].includes(currentStatus)) {
      throw new Error('Only draft enrollment periods can be approved from this endpoint.');
    }
    const alreadyPostedIds = Array.isArray(period?.transactionSummary?.postedTransactionIds)
      ? period.transactionSummary.postedTransactionIds.filter(Boolean)
      : [];
    if (alreadyPostedIds.length && currentStatus !== 'draft') {
      return res.json({
        status: 'success',
        message: 'Enrollment was already approved and posted.',
        data: { period }
      });
    }

    guardKey = idempotencyGuardService.createGuardKey([
      'class_enrollment_draft_approve',
      String(classData?.orgId || '').trim(),
      String(classData?.id || '').trim(),
      periodId
    ]);
    const guardResult = idempotencyGuardService.beginGuard({
      key: guardKey,
      runningTtlMs: 120000,
      replayTtlMs: 20000
    });
    if (sendGuardedResponse(req, res, guardResult, 'Draft approval is already in progress. Please wait.')) return;

    const student = await schoolDataService.getDataById('students', period.studentId, req.user);
    if (!student) throw new Error('Student not found for this draft.');

    const baseDraftItems = parseData(req.body?.draftTransactionItems)
      || period?.transactionSummary?.draftTransactionItems
      || [];
    const editedRows = parseData(req.body?.editedRows) || [];
    const addedRows = parseData(req.body?.addedRows) || [];
    const accountMap = await buildPostableAccountMap(req.user, classData.orgId);
    const finalDraftState = normalizeEnrollmentTransactionDraftState({
      draftTransactionItems: baseDraftItems,
      editedRows,
      addedRows,
      accountMap,
      classData,
      student,
      feeCategory: String(student?.feeCategory || '').trim(),
      startDate: String(req.body?.startDate || period?.startDate || '').trim(),
      externalReference: String(req.body?.authorizationRef || period?.authorizationRef || '').trim(),
      requestUser: req.user
    });
    const approvalDraftFinance = await registrationFinanceLifecycleService.ensureDraftTransactions(
      period.transactionSummary,
      finalDraftState.items,
      {
        registrationType: 'class',
        registrationId: periodId,
        orgId: classData.orgId
      },
      { requestingUser: req.user }
    );
    approvalPostingCycleState = {
      summary: approvalDraftFinance.summary,
      cycle: approvalDraftFinance.cycle
    };
    const cycleScopedItems = approvalDraftFinance.items;

    const postedTransactions = await registrationFinanceLifecycleService.postCycleTransactions(
      cycleScopedItems,
      { requestingUser: req.user }
    );
    const postedRows = Array.isArray(postedTransactions) ? postedTransactions : [postedTransactions];
    const postedTransactionIds = postedRows
      .map((row) => toPublicId(row?.id || ''))
      .filter(Boolean);
    approvalPostedTransactionIds = postedTransactionIds;
    const currency = String(finalDraftState.previewRows[0]?.currency || 'CAD').trim().toUpperCase() || 'CAD';

    let inferredLedgerProgramId = resolveProgramIdFromClassEnrollmentSnapshot(period, classData);
    let inferredLedgerTermId = resolveTermIdFromClassEnrollmentSnapshot(period, classData);
    if (!inferredLedgerProgramId || !inferredLedgerTermId) {
        const gaps = await inferProgramTermGapsFromStudentRegistrations(
            req,
            classData,
            student,
            inferredLedgerProgramId,
            inferredLedgerTermId
        );
        if (!inferredLedgerProgramId) inferredLedgerProgramId = gaps.programId;
        if (!inferredLedgerTermId) inferredLedgerTermId = gaps.termId;
    }
    const programIdToStore = toPublicId(period?.programId) || inferredLedgerProgramId || '';
    const termIdToStore = toPublicId(period?.termId) || inferredLedgerTermId || '';

    const funderSelection = rollingEnrollmentFunderService.normalizeEnrollmentFunderSelection({
      funderId: req.body?.funderId !== undefined ? req.body?.funderId : period?.funderId,
      funderType: req.body?.funderType !== undefined ? req.body?.funderType : period?.funderType
    });
    rollingEnrollmentFunderService.assertEnrollmentFunderChangeAllowed(period, funderSelection);
    if (!rollingEnrollmentFunderService.isSelfFund(funderSelection.funderId)) {
      await loadFunderRecordOrThrow(req.user, classData.orgId, funderSelection.funderId);
    }

    const requestedApproveStatus = String(req.body?.status || '').trim().toLowerCase();
    const approveStatus = ['active', 'to_be_confirmed', 'waiting_list'].includes(requestedApproveStatus)
      ? requestedApproveStatus
      : 'active';

    const approveClaimPatch = await resolveClaimPatchFromRequest(req, period?.studentId, period);

    const updated = await schoolDataService.updateClassEnrollmentPeriod(periodId, {
      startDate: String(req.body?.startDate || period?.startDate || '').trim(),
      endDate: String(req.body?.endDate || period?.endDate || '').trim(),
      status: approveStatus,
      programId: programIdToStore,
      termId: termIdToStore,
      funderType: funderSelection.funderType,
      funderId: funderSelection.funderId,
      ...(Object.keys(approveClaimPatch).length ? approveClaimPatch : {}),
      reasonStart: String(req.body?.reasonStart || period?.reasonStart || '').trim(),
      targetSessionCount: classEnrollmentSessionApplicabilityService.normalizeTargetSessionCount(req.body?.targetSessionCount || period?.targetSessionCount),
      targetHours: classEnrollmentSessionApplicabilityService.normalizeTargetHours(req.body?.targetHours || period?.targetHours),
      sessionCountPolicy: classEnrollmentSessionApplicabilityService.normalizeSessionCountPolicy(req.body?.sessionCountPolicy || period?.sessionCountPolicy),
      plannedNotApplicableSessionIds: rollingEnrollmentSessionAlignmentService.parsePlannedNaSessionIdsFromBody(req.body).length
        ? rollingEnrollmentSessionAlignmentService.parsePlannedNaSessionIdsFromBody(req.body)
        : rollingEnrollmentSessionAlignmentService.sanitizePlannedNaSessionIds(period?.plannedNotApplicableSessionIds),
      notes: String(req.body?.notes || period?.notes || '').trim(),
      transactionSummary: registrationFinanceLifecycleService.updatePostingCycle({
        ...approvalPostingCycleState.summary,
        mode: 'chargeable',
        currency,
        totalAmount: roundMoney(finalDraftState.totalAmount || 0),
        transactionCount: finalDraftState.previewRows.length,
        draftTransactionItems: cycleScopedItems,
        draftPreviewRows: finalDraftState.previewRows,
        postedTransactionIds,
        postedAt: new Date().toISOString(),
        draftSavedAt: String(period?.transactionSummary?.draftSavedAt || '').trim(),
        note: String(req.body?.draftNote || '').trim(),
        pendingGapBatch: null,
        pendingStagedSessions: null,
        extendCycleEndDate: false
      }, approvalPostingCycleState.cycle.cycleNo, {
        status: 'posted',
        postedAt: new Date().toISOString(),
        transactionIds: postedTransactionIds,
        reversalIds: [],
        unresolvedTransactionIds: [],
        issues: []
      }, { registrationType: 'class', registrationId: periodId })
    }, req.user);

    const periodForLedger = updated || period;
    let { classData: classAfterApprove } = await getClassByIdWithOrgCheck(period.classId, req.user, buildRouteAccessContext(req));
    const batchCommit = await commitPendingGapBatchIfPresent({
      classData: classAfterApprove,
      body: req.body,
      period,
      reqUser: req.user,
      enrollingStudentId: period?.studentId || student?.id
    });
    classAfterApprove = batchCommit.classData || classAfterApprove;
    const academicLedger = await tryPostAcademicLedgerForRollingClassEnrollment({
      req,
      period: periodForLedger,
      classData: classAfterApprove,
      student,
      effectiveDate: String(req.body?.startDate || periodForLedger?.startDate || '').trim(),
      note: String(req.body?.notes || periodForLedger?.notes || '').trim(),
      postingCycle: approvalPostingCycleState.cycle
    });
    if (academicLedger?.status === 'error') throw new Error(academicLedger.message || 'Academic ledger post failed.');

    await materializeEnrollmentPlannedNa({
      classData: classAfterApprove,
      period: periodForLedger,
      student,
      reqUser: req.user
    });
    await refreshTargetSessionEnrollmentProgress({
      classData: classAfterApprove,
      period: periodForLedger,
      reqUser: req.user
    });

    const payloadOut = {
      status: 'success',
      message: 'Draft approved and transactions posted.',
      academicLedger,
      data: {
        period: updated || null,
        transactionCount: postedTransactionIds.length,
        transactionTotal: roundMoney(finalDraftState.totalAmount || 0)
      }
    };
    idempotencyGuardService.completeGuard(guardKey, payloadOut);
    return res.json(payloadOut);
  } catch (error) {
    if (approvalPeriod && approvalPostingCycleState && approvalPostedTransactionIds.length) {
      try {
        const academicEntryIds = await registrationIntegrityService.discoverRollingClassEnrollmentLedgerEntryIds({
          periodId: approvalPeriod.id,
          classId: approvalPeriod.classId,
          studentId: approvalPeriod.studentId,
          reqUser: req.user
        });
        const academicRollback = await registrationIntegrityService.rollbackRegistrationSideEffects({
          registrationId: approvalPeriod.id,
          transactionIds: [],
          academicEntryIds,
          reqUser: req.user,
          reason: `Class enrollment approval failed for ${approvalPeriod.id}. ${error.message}`,
          reverseEventPrefix: 'CLSENRREV'
        });
        const financeRollback = await registrationFinanceLifecycleService.returnPostedSummaryToDraft(
          approvalPostingCycleState.summary,
          {
            registrationType: 'class',
            registrationId: approvalPeriod.id,
            orgId: approvalPeriod.orgId,
            transactionIds: approvalPostedTransactionIds,
            reason: `Class enrollment approval failed for ${approvalPeriod.id}. ${error.message}`
          },
          { requestingUser: req.user }
        );
        const rollbackIssues = [
          ...(academicRollback.issues || []),
          ...(financeRollback.issues || [])
        ];
        const rollbackSucceeded = rollbackIssues.length === 0;
        const transactionSummary = {
          ...financeRollback.summary,
          reconciliationIssues: rollbackIssues,
          unresolvedTransactionIds: rollbackSucceeded ? [] : approvalPostedTransactionIds
        };
        await schoolDataService.updateClassEnrollmentPeriod(approvalPeriod.id, {
          status: rollbackSucceeded ? 'draft' : 'error',
          transactionSummary,
          reasonEnd: [approvalPeriod.reasonEnd, `Approval failed: ${error.message}`].filter(Boolean).join(' | ')
        }, req.user);
      } catch (rollbackError) {
        error.message = `${error.message} Rollback also failed: ${rollbackError.message}`;
      }
    }
    if (guardKey) idempotencyGuardService.failGuard(guardKey);
    return res.status(400).json({ status: 'error', message: error.message });
  }
}

async function approvePlanningEnrollmentPeriod(req, res) {
  let guardKey = '';
  try {
    const periodId = toPublicId(req.params?.periodId || req.body?.periodId || '');
    if (!periodId) throw new Error('periodId is required.');
    const period = await schoolDataService.getDataById('classEnrollmentPeriods', periodId, req.user);
    if (!period) throw new Error('Enrollment period not found.');
    if (!classEnrollmentPlanningService.isPlanningStatus(period?.status)) {
      throw new Error('Only planning enrollment periods can be approved from this action.');
    }

    const { classData } = await getClassByIdWithOrgCheck(period.classId, req.user, buildRouteAccessContext(req));
    assertRollingWorkflowEnabledForClass(req, classData);

    guardKey = idempotencyGuardService.createGuardKey([
      'class_enrollment_planning_approve',
      String(classData?.orgId || '').trim(),
      String(classData?.id || '').trim(),
      periodId
    ]);
    const guardResult = idempotencyGuardService.beginGuard({
      key: guardKey,
      runningTtlMs: 120000,
      replayTtlMs: 20000
    });
    if (sendGuardedResponse(req, res, guardResult, 'Planning approval is already in progress. Please wait.')) return;

    const student = await schoolDataService.getDataById('students', period.studentId, req.user);
    if (!student) throw new Error('Student not found for this planning enrollment.');

    const startDate = String(period?.startDate || '').trim();
    const endDate = String(period?.endDate || '').trim();
    const programId = toPublicId(period?.programId || req.body?.programId || '');
    const termId = toPublicId(period?.termId || req.body?.termId || '');
    const issues = [];

    try {
      await assertRollingEnrollmentPrerequisitesOrThrow(req, classData, student, programId, termId, startDate);
    } catch (err) {
      issues.push(String(err?.message || err || 'Prerequisite check failed.'));
    }

    const targetSessionCount = classEnrollmentSessionApplicabilityService.normalizeTargetSessionCount(period?.targetSessionCount);
    const targetHours = classEnrollmentSessionApplicabilityService.normalizeTargetHours(period?.targetHours);
    if (targetSessionCount > 0 || targetHours > 0) {
      try {
        await assertEnrollmentSessionAlignmentForCreate({
          classData,
          body: {
            startDate,
            endDate,
            targetSessionCount,
            targetHours,
            plannedNotApplicableSessionIds: period?.plannedNotApplicableSessionIds
          },
          reqUser: req.user
        });
      } catch (err) {
        issues.push(String(err?.message || err || 'Session alignment check failed.'));
      }
    }

    try {
      await schoolDataService.assertClassEnrollmentPeriodGuardsForActivate({
        classRow: classData,
        studentId: period.studentId,
        startDate,
        endDate,
        excludePeriodId: periodId,
        programRegistrationId: period?.programRegistrationId,
        previousStatus: period?.status,
        targetStatus: 'active',
        allowOverlap: period?.allowOverlap === true
      });
    } catch (err) {
      issues.push(String(err?.message || err || 'Enrollment period policy check failed.'));
    }

    try {
      const attendanceScope = parseAttendanceScopedSessionIdsFromSource(period || {});
      const conflictSlice = await detectRollingEnrollmentScheduleConflicts(req, classData, student, {
        startDate,
        endDate,
        workspaceSessions: null,
        extraSessions: [],
        ...attendanceScope
      });
      if (conflictSlice.hasConflicts) {
        issues.push(conflictSlice.message || 'Scheduling conflicts detected.');
      }
    } catch (err) {
      issues.push(String(err?.message || err || 'Schedule conflict check failed.'));
    }

    if (issues.length) {
      idempotencyGuardService.failGuard(guardKey);
      return res.status(409).json({
        status: 'blocked',
        message: issues[0] || 'Resolve the listed issues before approving this planning enrollment.',
        issues: issues.map((message) => ({ message }))
      });
    }

    const billingMode = normalizeClassBillingMode(classData?.billingMode);
    const hooks = buildRollingEnrollmentEngineHooks(req, classData);
    let transactionSummaryPatch = period?.transactionSummary;
    let postedTransactionIds = [];

    if (billingMode === 'chargeable') {
      const enrollmentPayload = {
        startDate,
        endDate,
        programId,
        termId,
        funderId: period?.funderId,
        funderType: period?.funderType,
        notes: period?.notes
      };
      const draftBundle = await hooks.buildChargeableDraft({
        classData,
        student,
        enrollmentPayload,
        finance: req.body?.finance || null
      });
      const approvalDraftFinance = await hooks.ensureDraftTransactions({
        period,
        draftItems: draftBundle.items,
        classData
      });
      const postedTransactions = await registrationFinanceLifecycleService.postCycleTransactions(
        approvalDraftFinance.items,
        { requestingUser: req.user }
      );
      const postedRows = Array.isArray(postedTransactions) ? postedTransactions : [postedTransactions];
      postedTransactionIds = postedRows.map((row) => toPublicId(row?.id || '')).filter(Boolean);
      const currency = String(draftBundle.previewRows[0]?.currency || 'CAD').trim().toUpperCase() || 'CAD';
      transactionSummaryPatch = registrationFinanceLifecycleService.updatePostingCycle({
        ...approvalDraftFinance.summary,
        mode: 'chargeable',
        currency,
        totalAmount: roundMoney(draftBundle.totalAmount || 0),
        transactionCount: draftBundle.previewRows.length,
        draftTransactionItems: approvalDraftFinance.items,
        draftPreviewRows: draftBundle.previewRows,
        postedTransactionIds,
        postedAt: new Date().toISOString(),
        note: 'Posted when planning enrollment was approved.'
      }, approvalDraftFinance.cycle?.cycleNo || 1, {
        status: 'posted',
        postedAt: new Date().toISOString(),
        transactionIds: postedTransactionIds,
        reversalIds: [],
        unresolvedTransactionIds: [],
        issues: []
      }, { registrationType: 'class', registrationId: periodId });
    }

    const updated = await schoolDataService.updateClassEnrollmentPeriod(periodId, {
      status: 'active',
      transactionSummary: transactionSummaryPatch
    }, req.user);

    const periodForLedger = updated || period;
    let { classData: classAfterApprove } = await getClassByIdWithOrgCheck(period.classId, req.user, buildRouteAccessContext(req));
    const academicLedger = await tryPostAcademicLedgerForRollingClassEnrollment({
      req,
      period: periodForLedger,
      classData: classAfterApprove,
      student,
      effectiveDate: startDate,
      note: String(periodForLedger?.notes || '').trim()
    });
    if (academicLedger?.status === 'error') throw new Error(academicLedger.message || 'Academic ledger post failed.');

    await materializeEnrollmentPlannedNa({
      classData: classAfterApprove,
      period: periodForLedger,
      student,
      reqUser: req.user
    });
    await refreshTargetSessionEnrollmentProgress({
      classData: classAfterApprove,
      period: periodForLedger,
      reqUser: req.user
    });

    const payloadOut = {
      status: 'success',
      message: billingMode === 'chargeable'
        ? 'Planning enrollment approved, charges posted, and student activated.'
        : 'Planning enrollment approved and student activated.',
      academicLedger,
      data: {
        period: updated || null,
        transactionCount: postedTransactionIds.length
      }
    };
    idempotencyGuardService.completeGuard(guardKey, payloadOut);
    return res.json(payloadOut);
  } catch (error) {
    if (guardKey) idempotencyGuardService.failGuard(guardKey);
    return res.status(400).json({ status: 'error', message: error.message });
  }
}

async function updateEnrollmentPeriodNotes(req, res) {
  try {
    const periodId = toPublicId(req.params?.periodId || req.body?.periodId || '');
    if (!periodId) throw new Error('periodId is required.');

    const periodRow = await schoolDataService.getDataById('classEnrollmentPeriods', periodId, req.user);
    if (!periodRow) throw new Error('Enrollment period not found.');

    const { classData } = await getClassByIdWithOrgCheck(periodRow.classId, req.user, buildRouteAccessContext(req));
    assertRollingWorkflowEnabledForClass(req, classData);

    const classId = toPublicId(req.body?.classId || classData?.id || '');
    const sessionId = toPublicId(req.body?.sessionId || '');
    let allowed = false;

    const rollingAccess = await accessService.evaluateAccess({
      user: req.user,
      sectionId: SECTIONS.SCHOOL_ROLLING_ENROLLMENT,
      operationId: OPERATIONS.UPDATE,
      ipAddress: req.ip
    }).catch(() => null);
    if (rollingAccess?.allowed) {
      allowed = true;
    }

    if (!allowed && classId && sessionId) {
      if (!idsEqual(classId, classData?.id)) {
        throw new Error('Enrollment period does not belong to the requested class.');
      }
      const sessions = await schoolDataService.getClassSessions(classId, req.user);
      const session = (Array.isArray(sessions) ? sessions : []).find((row) => idsEqual(row?.sessionId || row?.id, sessionId)) || null;
      if (!session) throw new Error('Session not found.');

      const canOverride = await adminAuthorityService.isAdminForRequestAsync(
        req.user,
        SECTIONS.SCHOOL_CLASSES,
        OPERATIONS.UPDATE,
        { section: { id: SECTIONS.SCHOOL_CLASSES } }
      );
      const statusMap = await sessionStatusPolicyService.getStatusMap(classData?.orgId || req.user?.activeOrgId || '', { includeInactive: true });
      const attendanceEditAccess = await sessionAttendanceEditAccessService.resolveSessionSectionEditAccess({
        orgId: classData?.orgId || req.user?.activeOrgId || '',
        session,
        orgTimeZone: req.orgTimeZone || req.user?.activeOrgTimeZone || '',
        target: 'attendance',
        statusMap
      });
      const attendanceAccess = await attendanceAccessService.buildAttendanceAccess(req.user, req.ip).catch(() => ({ canEditRoster: false, canOverrideSessionLock: false }));
      const canOverrideAttendanceEdit = canOverride || Boolean(attendanceAccess?.canOverrideSessionLock);
      const attendanceEditLocked = !attendanceAccess?.canEditRoster
        || (!attendanceEditAccess.editable && !canOverrideAttendanceEdit);
      if (attendanceEditLocked) {
        throw new Error('Attendance is read-only for this session.');
      }

      const students = await schoolDataService.fetchAllData('students', {}, req.user);
      const studentToPersonMap = new Map(
        (Array.isArray(students) ? students : [])
          .map((row) => [toPublicId(row?.id), toPublicId(row?.personId)])
          .filter(([studentId, personId]) => studentId && personId)
      );
      const personId = classEnrollmentSessionApplicabilityService.resolveStudentPersonId(periodRow, studentToPersonMap);
      if (!personId) throw new Error('Enrollment student could not be resolved.');

      const periodRows = await schoolDataService.getClassEnrollmentPeriodsByClassId(classId, req.user);
      const window = classEnrollmentSessionApplicabilityService.resolveRollingEnrollmentWindowForPerson({
        periodRows,
        studentToPersonMap,
        personId,
        session,
        activeOrgId: String(req.user?.activeOrgId || classData?.orgId || '').trim(),
        allowedStatuses: classEnrollmentSessionApplicabilityService.ROLLING_ATTENDANCE_WINDOW_STATUSES
      });
      if (!idsEqual(window?.periodId, periodId)) {
        throw new Error('Enrollment period is not active for this session.');
      }
      allowed = true;
    }

    if (!allowed) {
      throw new Error('You do not have permission to update enrollment notes.');
    }

    const result = await sessionEnrollmentContextService.updateEnrollmentPeriodNotes({
      periodId,
      notes: req.body?.notes,
      reqUser: req.user,
      updatedBy: req.user?.id || req.user?.username || ''
    });

    return res.json({
      status: 'success',
      message: 'Enrollment note saved.',
      notes: result.notes,
      data: { periodId: result.periodId, notes: result.notes }
    });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message });
  }
}

async function editClassEnrollmentPeriod(req, res) {
  let guardKey = '';
  try {
    const periodId = toPublicId(req.params?.periodId || req.body?.periodId || '');
    if (!periodId) throw new Error('periodId is required.');
    const periodRow = await schoolDataService.getDataById('classEnrollmentPeriods', periodId, req.user);
    if (!periodRow) throw new Error('Enrollment period not found.');
    const { classData } = await getClassByIdWithOrgCheck(periodRow.classId, req.user, buildRouteAccessContext(req));
    assertRollingWorkflowEnabledForClass(req, classData);

    guardKey = idempotencyGuardService.createGuardKey([
      'class_enrollment_period_edit',
      String(classData?.orgId || '').trim(),
      String(classData?.id || '').trim(),
      periodId
    ]);
    const guardResult = idempotencyGuardService.beginGuard({
      key: guardKey,
      runningTtlMs: 90000,
      replayTtlMs: 15000
    });
    if (sendGuardedResponse(req, res, guardResult, 'Enrollment period update is already in progress. Please wait.')) return;

    const startDate = String(req.body?.startDate || periodRow?.startDate || '').trim();
    if (!startDate) throw new Error('startDate is required.');
    const endDate = String(req.body?.endDate || '').trim();
    const statusInput = String(req.body?.status || periodRow?.status || 'active').trim().toLowerCase();
    const status = ['draft', 'planning', 'planned', 'to_be_confirmed', 'waiting_list', 'active', 'completed', 'withdrawn', 'cancelled', 'archived', 'error'].includes(statusInput)
      ? statusInput
      : String(periodRow?.status || 'active').trim().toLowerCase();
    const currentStatus = String(periodRow?.status || '').trim().toLowerCase();
    const isPlanningPeriod = classEnrollmentPlanningService.isPlanningStatus(currentStatus);
    if (isPlanningPeriod && status !== currentStatus) {
      throw new Error('Planning enrollments must be approved before the status can change.');
    }
    if (status !== currentStatus) {
      const openEditableStatuses = classEnrollmentSessionApplicabilityService.OPEN_EDITABLE_STATUSES;
      if (!openEditableStatuses.has(currentStatus) || !openEditableStatuses.has(status)) {
        throw new Error('Registration status cannot be changed from the general edit action. Use the registration status workflow.');
      }
      if (['waiting_list', 'to_be_confirmed'].includes(status)) {
        const sessions = await schoolDataService.getClassSessions(classData.id, req.user);
        const student = await schoolDataService.getDataById('students', periodRow.studentId, req.user);
        const studentToPersonMap = new Map([
          [toPublicId(student?.id), toPublicId(student?.personId)]
        ].filter(([studentId, personId]) => studentId && personId));
        const hasNonNaAttendanceMarkings = classEnrollmentSessionApplicabilityService.periodHasNonNaAttendanceMarkings({
          period: {
            ...periodRow,
            startDate,
            endDate: endDate || periodRow?.endDate || ''
          },
          sessions,
          studentToPersonMap
        });
        if (hasNonNaAttendanceMarkings) {
          throw new Error('Cannot change to Waiting List or To Be Confirmed when attendance has been recorded for non-N/A sessions.');
        }
      }
    }
    const targetSessionCount = classEnrollmentSessionApplicabilityService.normalizeTargetSessionCount(
      req.body?.targetSessionCount !== undefined ? req.body?.targetSessionCount : periodRow?.targetSessionCount
    );
    const targetHours = classEnrollmentSessionApplicabilityService.normalizeTargetHours(
      req.body?.targetHours !== undefined ? req.body?.targetHours : periodRow?.targetHours
    );
    if (targetSessionCount > 0 && targetHours > 0) {
      throw new Error('Set either a session target or an hour target, not both.');
    }

    if (!isPlanningPeriod
      && (rollingEnrollmentSessionAlignmentService.isTargetSessionCountEnforced(targetSessionCount)
        || rollingEnrollmentSessionAlignmentService.isTargetHoursEnforced(targetHours))) {
      const alignmentPayload = await buildEnrollmentSessionAlignmentPayload(classData, {
        startDate,
        endDate: endDate || periodRow?.endDate || '',
        targetSessionCount,
        targetHours
      }, req.user);
      rollingEnrollmentSessionAlignmentService.assertEnrollmentSessionAlignmentForCreate({
        classData,
        payload: alignmentPayload,
        plannedNaSessionIds: rollingEnrollmentSessionAlignmentService.parsePlannedNaSessionIdsFromBody(req.body)
      });
    }

    const funderSelection = rollingEnrollmentFunderService.normalizeEnrollmentFunderSelection({
      funderId: req.body?.funderId !== undefined ? req.body?.funderId : periodRow?.funderId,
      funderType: req.body?.funderType !== undefined ? req.body?.funderType : periodRow?.funderType
    });
    rollingEnrollmentFunderService.assertEnrollmentFunderChangeAllowed(periodRow, funderSelection);
    if (!rollingEnrollmentFunderService.isSelfFund(funderSelection.funderId)) {
      await loadFunderRecordOrThrow(req.user, classData.orgId, funderSelection.funderId);
    }

    const periodClaimPatch = (req.body?.claimNumber !== undefined || req.body?.claimNumberId !== undefined)
      ? await resolveClaimPatchFromRequest(req, periodRow?.studentId, periodRow)
      : {
        claimNumber: String(periodRow?.claimNumber || '').trim(),
        claimNumberId: String(periodRow?.claimNumberId || '').trim()
      };

    const openEditableStatuses = classEnrollmentSessionApplicabilityService.OPEN_EDITABLE_STATUSES;
    let programPatch = {};
    if (req.body?.programId !== undefined) {
      const nextProgramId = toPublicId(req.body.programId);
      const currentProgramId = toPublicId(periodRow?.programId);
      if (nextProgramId && !idsEqual(nextProgramId, currentProgramId)) {
        if (!openEditableStatuses.has(currentStatus)) {
          throw new Error('Program can only be changed while the enrollment is active, waiting list, or to be confirmed.');
        }
        const student = await schoolDataService.getDataById('students', periodRow.studentId, req.user);
        if (!student) throw new Error('Student not found for enrollment period.');
        const resolved = await resolveRollingEnrollmentProgramFromStudentRegistrations(req, classData, student, {
          programId: nextProgramId,
          termId: req.body?.termId,
          programRegistrationId: req.body?.programRegistrationId
        });
        programPatch = {
          programId: resolved.programId,
          termId: resolved.termId,
          programRegistrationId: resolved.programRegistrationId
        };
      }
    }

    const updated = await schoolDataService.updateClassEnrollmentPeriod(periodId, {
      startDate,
      endDate,
      status,
      funderType: funderSelection.funderType,
      funderId: funderSelection.funderId,
      ...periodClaimPatch,
      ...programPatch,
      reasonStart: String(req.body?.reasonStart || periodRow?.reasonStart || '').trim(),
      targetSessionCount,
      targetHours,
      sessionCountPolicy: classEnrollmentSessionApplicabilityService.normalizeSessionCountPolicy(req.body?.sessionCountPolicy || periodRow?.sessionCountPolicy),
      sessionCapacityType: classEnrollmentPeriodModel.sanitizeSessionCapacityType(
        req.body?.sessionCapacityType !== undefined ? req.body.sessionCapacityType : periodRow?.sessionCapacityType,
        { defaultValue: 'group' }
      )
    }, req.user, isPlanningPeriod ? { skipEnrollmentGuards: true, skipCyclePolicyCheck: true } : {});
    if (!isPlanningPeriod) {
      await refreshTargetSessionEnrollmentProgress({
        classData,
        period: updated || { ...periodRow, startDate, endDate, status, targetSessionCount, targetHours },
        reqUser: req.user
      });
    }

    const payloadOut = {
      status: 'success',
      message: 'Enrollment period updated.',
      data: updated || null
    };
    idempotencyGuardService.completeGuard(guardKey, payloadOut);
    return res.json(payloadOut);
  } catch (error) {
    if (guardKey) idempotencyGuardService.failGuard(guardKey);
    return res.status(400).json({ status: 'error', message: error.message });
  }
}

async function removeOrRollbackClassEnrollmentPeriod(req, res) {
  let guardKey = '';
  try {
    const periodId = toPublicId(req.params?.periodId || req.body?.periodId || '');
    if (!periodId) throw new Error('periodId is required.');
    const periodRow = await schoolDataService.getDataById('classEnrollmentPeriods', periodId, req.user);
    if (!periodRow) throw new Error('Enrollment period not found.');
    const { classData } = await getClassByIdWithOrgCheck(periodRow.classId, req.user, buildRouteAccessContext(req));
    assertRollingWorkflowEnabledForClass(req, classData);

    const eligibility = await classEnrollmentDeleteService.assessEnrollmentDeleteEligibility(
      periodRow,
      classData,
      req.user,
      { allowPostedRollback: true }
    );
    if (!eligibility.canDelete) {
      const payload = {
        status: 'error',
        message: eligibility.blockReason || 'This enrollment cannot be deleted.',
        code: eligibility.blockCode || 'ENROLLMENT_DELETE_BLOCKED',
        eligibility
      };
      if (eligibility.blockCode === 'TERM_REGISTRATION' && eligibility.termRegistrationHref) {
        payload.termRegistrationHref = eligibility.termRegistrationHref;
      }
      if (eligibility.blockCode === 'TIMESHEET_LOCKED_SESSION' && eligibility.lockedSessions?.length) {
        payload.lockedSessions = eligibility.lockedSessions;
      }
      if (eligibility.blockCode === 'ENROLLMENT_POSTED' && eligibility.postedTransactionIds?.length) {
        payload.postedTransactionIds = eligibility.postedTransactionIds;
      }
      return res.status(400).json(payload);
    }

    guardKey = idempotencyGuardService.createGuardKey([
      'class_enrollment_period_remove_or_rollback',
      String(classData?.orgId || '').trim(),
      String(classData?.id || '').trim(),
      periodId
    ]);
    const guardResult = idempotencyGuardService.beginGuard({
      key: guardKey,
      runningTtlMs: 120000,
      replayTtlMs: 15000
    });
    if (sendGuardedResponse(req, res, guardResult, 'Delete/Rollback is already in progress. Please wait.')) return;

    const currentStatus = String(periodRow?.status || '').trim().toLowerCase();
    const postedTransactionIds = Array.isArray(periodRow?.transactionSummary?.postedTransactionIds)
      ? periodRow.transactionSummary.postedTransactionIds.map((id) => toPublicId(id)).filter(Boolean)
      : [];

    // Draft periods should be deletable even if they carry historical transaction references
    // from a previous rollback (for statement traceability).
    const academicEntryIds = await registrationIntegrityService.discoverRollingClassEnrollmentLedgerEntryIds({
      periodId,
      classId: periodRow?.classId,
      studentId: periodRow?.studentId,
      reqUser: req.user
    });
    if (currentStatus === 'draft' || !postedTransactionIds.length) {
      const financeSettlement = await registrationFinanceLifecycleService.settleSummaryForVoid(
        periodRow.transactionSummary,
        {
          registrationType: 'class',
          registrationId: periodId,
          orgId: classData.orgId,
          reason: `Class enrollment draft deleted for period ${periodId}.`
          ,options: { requestingUser: req.user }
        }
      );
      if (financeSettlement.issues.length) {
        await schoolDataService.updateClassEnrollmentPeriod(periodId, {
          status: 'draft',
          transactionSummary: financeSettlement.summary
        }, req.user);
        throw new Error(`Cannot delete this draft because financial reconciliation failed: ${financeSettlement.issues.join(' | ')}`);
      }
      if (academicEntryIds.length) {
        const academicRollback = await registrationIntegrityService.rollbackRegistrationSideEffects({
          registrationId: periodId,
          transactionIds: [],
          academicEntryIds,
          reqUser: req.user,
          reason: `Class enrollment draft deleted for period ${periodId}.`,
          reverseEventPrefix: 'CLSENRREV'
        });
        if (academicRollback.issues.length) {
          throw new Error(`Cannot delete this draft because academic reconciliation failed: ${academicRollback.issues.join(' | ')}`);
        }
      }
      const voidPatch = buildVoidPatch(periodRow, req.user, 'Draft class enrollment deleted by user');
      voidPatch.transactionSummary = financeSettlement.summary;
      await schoolDataService.updateClassEnrollmentPeriod(periodId, voidPatch, req.user);
      await rollingEnrollmentSessionAlignmentService.purgePersonFromEnrollmentWindowRosters({
        classId: periodRow?.classId || classData?.id,
        personId: periodRow?.personId,
        startDate: periodRow?.startDate,
        endDate: periodRow?.endDate,
        reqUser: req.user
      });
      const payloadOut = {
        status: 'success',
        operation: 'void',
        previousStatus: currentStatus,
        newStatus: 'void',
        message: 'Draft enrollment voided.'
      };
      idempotencyGuardService.completeGuard(guardKey, payloadOut);
      return res.json(payloadOut);
    }

    const academicRollback = await registrationIntegrityService.rollbackRegistrationSideEffects({
      registrationId: periodId,
      transactionIds: [],
      academicEntryIds,
      reqUser: req.user,
      reason: `Class enrollment rollback requested for ${periodId}.`,
      reverseEventPrefix: 'CLSENRREV'
    });
    const financeRollback = await registrationFinanceLifecycleService.returnPostedSummaryToDraft(
      periodRow.transactionSummary,
      {
        registrationType: 'class',
        registrationId: periodId,
        orgId: classData.orgId,
        transactionIds: postedTransactionIds,
        reason: `Class enrollment rollback requested for ${periodId}.`
      },
      { requestingUser: req.user }
    );
    const rollbackIssues = [
      ...(academicRollback?.issues || []),
      ...(financeRollback?.issues || [])
    ];
    const rollbackSucceeded = rollbackIssues.length === 0;
    // Return the enrollment to an editable draft after undoing posting side-effects.
    // Users can then fix mistakes and re-post, or delete the draft.
    const nextStatus = rollbackSucceeded ? 'draft' : 'error';
    const existingReasonEnd = String(periodRow?.reasonEnd || '').trim();
    const rollbackNote = rollbackSucceeded
      ? 'Rolled back posted transactions; returned to draft.'
      : `Rollback issues: ${rollbackIssues.join(' | ')}`;
    const updated = await schoolDataService.updateClassEnrollmentPeriod(periodId, {
      status: nextStatus,
      // Drafts should be editable; clear endDate so users can adjust.
      endDate: '',
      reasonEnd: [existingReasonEnd, rollbackNote].filter(Boolean).join(' | '),
      transactionSummary: {
        ...financeRollback.summary,
        postedAt: '',
        rollbackAt: new Date().toISOString()
      }
    }, req.user);

    const payloadOut = {
      status: rollbackSucceeded ? 'success' : 'warning',
      message: rollbackSucceeded
        ? 'Posted enrollment was rolled back and returned to draft.'
        : `Rollback completed with issues: ${rollbackIssues.join(' | ')}`,
      data: updated || null
    };
    idempotencyGuardService.completeGuard(guardKey, payloadOut);
    return res.json(payloadOut);
  } catch (error) {
    if (guardKey) idempotencyGuardService.failGuard(guardKey);
    return res.status(400).json({ status: 'error', message: error.message });
  }
}

async function removeOrRollbackClassEnrollmentPeriodFromPreparation(req, res) {
  try {
    const classId = toPublicId(req.params?.id || req.params?.classId || '');
    const periodId = toPublicId(req.params?.periodId || '');
    if (!classId) throw new Error('classId is required.');
    if (!periodId) throw new Error('periodId is required.');

    const periodRow = await schoolDataService.getDataById('classEnrollmentPeriods', periodId, req.user);
    if (!periodRow) throw new Error('Enrollment period not found.');
    if (!idsEqual(periodRow?.classId, classId)) {
      throw new Error('Enrollment period does not belong to this class.');
    }

    return removeOrRollbackClassEnrollmentPeriod(req, res);
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message });
  }
}

async function createClassEnrollmentPeriod(req, res) {
  let guardKey = '';
  try {
    const classId = toPublicId(req.body?.classId || req.body?.id || req.params?.classId || '');
    if (!classId) throw new Error('classId is required.');
    const { classData } = await getClassByIdWithOrgCheck(classId, req.user, buildRouteAccessContext(req));
    assertRollingWorkflowEnabledForClass(req, classData);

    guardKey = idempotencyGuardService.createGuardKey([
        'class_enrollment_period_create',
        String(classData?.orgId || '').trim(),
        String(classData?.id || '').trim(),
        {
            studentId: toPublicId(req.body?.studentId || ''),
            startDate: String(req.body?.startDate || '').trim(),
            endDate: String(req.body?.endDate || '').trim(),
            targetSessionCount: classEnrollmentSessionApplicabilityService.normalizeTargetSessionCount(req.body?.targetSessionCount),
            targetHours: classEnrollmentSessionApplicabilityService.normalizeTargetHours(req.body?.targetHours),
            sessionCountPolicy: classEnrollmentSessionApplicabilityService.normalizeSessionCountPolicy(req.body?.sessionCountPolicy),
            status: String(req.body?.status || '').trim().toLowerCase()
        }
    ]);
    const guardResult = idempotencyGuardService.beginGuard({
        key: guardKey,
        runningTtlMs: 90000,
        replayTtlMs: 15000
    });
    if (sendGuardedResponse(req, res, guardResult, 'Enrollment period creation is already in progress. Please wait.')) return;

    const studentIdEarly = toPublicId(req.body?.studentId || '');
    if (!studentIdEarly) throw new Error('studentId is required.');
    const studentRow = await schoolDataService.getDataById('students', studentIdEarly, req.user);
    if (!studentRow) throw new Error('Student not found.');
    if (!idsEqual(studentRow?.orgId, classData?.orgId)) {
      throw new Error('Student organization does not match the class organization.');
    }
    await applyRollingEnrollmentResolutionFromRegistrations(req, classData, studentRow);
    let enrollmentPayload = buildClassEnrollmentCreatePayloadFromRequest(classData, req);
    enrollmentPayload = await mergeResolvedClaimFieldsIntoPayload(enrollmentPayload, req);
    if (!rollingEnrollmentFunderService.isSelfFund(enrollmentPayload.funderId)) {
      await loadFunderRecordOrThrow(req.user, classData.orgId, enrollmentPayload.funderId);
    }
    const effDate = String(enrollmentPayload.startDate || '').trim() || resolveOrgTodayFromRequest(req);
    const isPlanningCreate = classEnrollmentPlanningService.isPlanningStatus(enrollmentPayload.status);
    if (!isPlanningCreate) {
      await assertRollingEnrollmentPrerequisitesOrThrow(req, classData, studentRow, req.body?.programId, req.body?.termId, effDate);
      await assertEnrollmentSessionAlignmentForCreate({ classData, body: req.body, reqUser: req.user });
    }

    const createOptions = isPlanningCreate ? { skipEnrollmentGuards: true, skipCyclePolicyCheck: true } : {};
    const result = await schoolDataService.createClassEnrollmentPeriod(
      enrollmentPayload,
      req.user,
      createOptions
    );
    const createdPeriod = result?.period || null;
    let academicLedger = null;
    if (createdPeriod && String(createdPeriod.status || '').trim().toLowerCase() === 'active') {
      const { classData: classAfterCreate } = await getClassByIdWithOrgCheck(classId, req.user, buildRouteAccessContext(req));
      academicLedger = await tryPostAcademicLedgerForRollingClassEnrollment({
        req,
        period: createdPeriod,
        classData: classAfterCreate,
        student: studentRow,
        effectiveDate: enrollmentPayload.startDate,
        note: enrollmentPayload.notes
      });
      await materializeEnrollmentPlannedNa({
        classData: classAfterCreate,
        period: createdPeriod,
        student: studentRow,
        reqUser: req.user
      });
      await refreshTargetSessionEnrollmentProgress({
        classData: classAfterCreate,
        period: createdPeriod,
        reqUser: req.user
      });
    }

    const payloadOut = {
      status: 'success',
      message: 'Enrollment period created.',
      academicLedger,
      data: result
    };
    idempotencyGuardService.completeGuard(guardKey, payloadOut);
    return res.json(payloadOut);
  } catch (error) {
    if (guardKey) idempotencyGuardService.failGuard(guardKey);
    return res.status(400).json({ status: 'error', message: error.message });
  }
}

async function closeClassEnrollmentPeriod(req, res) {
  let guardKey = '';
  try {
    const periodId = toPublicId(req.params?.periodId || req.body?.periodId || '');
    if (!periodId) throw new Error('periodId is required.');
    const periodRow = await schoolDataService.getDataById('classEnrollmentPeriods', periodId, req.user);
    if (!periodRow) throw new Error('Enrollment period not found.');
    const { classData } = await getClassByIdWithOrgCheck(periodRow.classId, req.user, buildRouteAccessContext(req));
    assertRollingWorkflowEnabledForClass(req, classData);

    const targetStatus = String(req.body?.status || 'withdrawn').trim().toLowerCase();
    if (targetStatus !== 'withdrawn') {
      throw new Error('Use the registration status preview and apply workflow to close an enrollment period.');
    }
    const endDate = String(req.body?.endDate || req.body?.effectiveDate || '').trim();
    const reasonEnd = String(req.body?.reasonEnd || req.body?.reason || '').trim();
    if (!endDate) throw new Error('endDate is required.');
    if (!reasonEnd) throw new Error('A reason is required to close the enrollment period.');

    guardKey = idempotencyGuardService.createGuardKey([
      'class_enrollment_period_close_withdrawn',
      String(classData?.orgId || '').trim(),
      String(classData?.id || '').trim(),
      periodId,
      { endDate, reasonEnd }
    ]);
    const guardResult = idempotencyGuardService.beginGuard({
      key: guardKey,
      runningTtlMs: 90000,
      replayTtlMs: 15000
    });
    if (sendGuardedResponse(req, res, guardResult, 'Enrollment withdrawal is already in progress. Please wait.')) return;

    const updated = await schoolDataService.closeClassEnrollmentPeriod(periodId, {
      status: 'withdrawn',
      endDate,
      reasonEnd
    }, req.user, { orgToday: resolveOrgTodayFromRequest(req) });

    const payloadOut = {
      status: 'success',
      message: 'Enrollment marked as withdrawn.',
      data: updated || null
    };
    idempotencyGuardService.completeGuard(guardKey, payloadOut);
    return res.json(payloadOut);
  } catch (error) {
    if (guardKey) idempotencyGuardService.failGuard(guardKey);
    return res.status(400).json({ status: 'error', message: error.message });
  }
}

async function reopenClassEnrollmentPeriod(req, res) {
  let guardKey = '';
  try {
    const periodId = toPublicId(req.params?.periodId || req.body?.periodId || '');
    if (!periodId) throw new Error('periodId is required.');
    const periodRow = await schoolDataService.getDataById('classEnrollmentPeriods', periodId, req.user);
    if (!periodRow) throw new Error('Enrollment period not found.');
    const { classData } = await getClassByIdWithOrgCheck(periodRow.classId, req.user, buildRouteAccessContext(req));
    assertRollingWorkflowEnabledForClass(req, classData);

    guardKey = idempotencyGuardService.createGuardKey([
        'class_enrollment_period_reopen',
        String(classData?.orgId || '').trim(),
        String(classData?.id || '').trim(),
        periodId,
        {
            startDate: String(req.body?.startDate || '').trim(),
            endDate: String(req.body?.endDate || '').trim(),
            status: String(req.body?.status || '').trim().toLowerCase()
        }
    ]);
    const guardResult = idempotencyGuardService.beginGuard({
        key: guardKey,
        runningTtlMs: 90000,
        replayTtlMs: 12000
    });
    if (sendGuardedResponse(req, res, guardResult, 'Enrollment period reopen is already in progress. Please wait.')) return;

    const funderSelection = rollingEnrollmentFunderService.normalizeEnrollmentFunderSelection({
      funderId: req.body?.funderId,
      funderType: req.body?.funderType
    });
    if (!rollingEnrollmentFunderService.isSelfFund(funderSelection.funderId)) {
      await loadFunderRecordOrThrow(req.user, classData.orgId, funderSelection.funderId);
    }

    const reopenClaimFields = await studentClaimNumberService.resolveEnrollmentClaimFieldsForStudent(
      periodRow.studentId,
      {
        claimNumberId: req.body?.claimNumberId,
        claimNumber: req.body?.claimNumber !== undefined
          ? req.body.claimNumber
          : (periodRow?.claimNumber || '')
      },
      req.user,
      buildRouteAccessContext(req)
    );

    const result = await schoolDataService.reopenClassEnrollmentPeriodViaNewPeriod(periodId, {
      startDate: String(req.body?.startDate || '').trim(),
      endDate: String(req.body?.endDate || '').trim(),
      status: 'draft',
      funderType: funderSelection.funderType,
      funderId: funderSelection.funderId,
      claimNumber: reopenClaimFields.claimNumber,
      claimNumberId: reopenClaimFields.claimNumberId,
      reasonStart: String(req.body?.reasonStart || '').trim(),
      reasonEnd: String(req.body?.reasonEnd || '').trim(),
      closeReason: String(req.body?.closeReason || '').trim(),
      allowOverlap: parseBoolean(req.body?.allowOverlap, false)
    }, req.user, { orgToday: resolveOrgTodayFromRequest(req) });

    const newPeriod = result?.newPeriod || null;
    const newPeriodId = toPublicId(newPeriod?.id || '');
    if (!newPeriodId) throw new Error('The new draft enrollment period was not created.');
    const student = await schoolDataService.getDataById('students', newPeriod.studentId, req.user);
    if (!student) throw new Error('Student not found for the new enrollment draft.');
    const personById = await schoolPersonAccessService.buildPersonByIdMap({
      reqUser: req.user,
      personIds: [student?.personId]
    });
    const studentLabel = schoolPersonAccessService.formatPersonName(
      personById.get(toPublicId(student?.personId)),
      toPublicId(student?.id)
    );
    const funderBilling = await resolveEnrollmentFunderBillingContext({
      reqUser: req.user,
      orgId: classData.orgId,
      student,
      funderId: funderSelection.funderId,
      funderType: funderSelection.funderType,
      chargeable: normalizeClassBillingMode(classData?.billingMode) !== 'no_charge',
      studentLabel
    });
    const draft = await buildClassEnrollmentTransactionDraft({
      classData,
      student,
      startDate: newPeriod.startDate,
      externalReference: '',
      reqUser: req.user,
      programIdForPosting: toPublicId(newPeriod.programId || ''),
      billingAccountId: funderBilling.billingAccountId,
      studentDetail: funderBilling.studentDetail,
      enrichStudentMemo: !funderBilling.isSelfFund
    });

    let savedDraft = newPeriod;
    if (draft.isChargeable) {
      const draftFinance = await registrationFinanceLifecycleService.ensureDraftTransactions(
        newPeriod.transactionSummary,
        draft.draftTransactionItems,
        {
          registrationType: 'class',
          registrationId: newPeriodId,
          orgId: classData.orgId
        },
        { requestingUser: req.user }
      );
      const currency = String(draft.draftPreviewRows[0]?.currency || draft.classFeeRule?.currency || 'CAD').trim().toUpperCase() || 'CAD';
      savedDraft = await schoolDataService.updateClassEnrollmentPeriod(newPeriodId, {
        status: 'draft',
        transactionSummary: {
          ...draftFinance.summary,
          mode: 'chargeable',
          currency,
          totalAmount: roundMoney(draft.totalAmount || 0),
          transactionCount: draft.draftPreviewRows.length,
          draftTransactionItems: draftFinance.items,
          draftPreviewRows: draft.draftPreviewRows,
          draftTransactionIds: draftFinance.transactionIds,
          draftSavedAt: new Date().toISOString(),
          note: `Draft generated for re-entry from period ${periodId}.`
        }
      }, req.user);
    } else {
      savedDraft = await schoolDataService.updateClassEnrollmentPeriod(newPeriodId, {
        status: 'draft',
        transactionSummary: {
          mode: 'no_charge',
          currency: 'CAD',
          totalAmount: 0,
          transactionCount: 0,
          draftTransactionItems: [],
          draftPreviewRows: [],
          draftTransactionIds: [],
          draftSavedAt: new Date().toISOString(),
          note: `No-charge re-entry draft generated from period ${periodId}.`
        }
      }, req.user);
    }
    result.newPeriod = savedDraft || newPeriod;

    const payloadOut = {
      status: 'success',
      message: 'A new enrollment draft was created. Review and approve it to activate the new period and post its charges.',
      data: result
    };
    idempotencyGuardService.completeGuard(guardKey, payloadOut);
    return res.json(payloadOut);
  } catch (error) {
    if (guardKey) idempotencyGuardService.failGuard(guardKey);
    return res.status(400).json({ status: 'error', message: error.message });
  }
}

async function checkClassEnrollmentPeriodOverlap(req, res) {
  try {
    const classId = toPublicId(req.body?.classId || req.params?.classId || '');
    if (!classId) throw new Error('classId is required.');
    const { classData } = await getClassByIdWithOrgCheck(classId, req.user, buildRouteAccessContext(req));
    assertRollingWorkflowEnabledForClass(req, classData);
    const result = await schoolDataService.checkClassEnrollmentPeriodOverlap({
      classId: classData.id,
      studentId: toPublicId(req.body?.studentId || ''),
      startDate: String(req.body?.startDate || '').trim(),
      endDate: String(req.body?.endDate || '').trim(),
      excludePeriodId: toPublicId(req.body?.excludePeriodId || ''),
      statuses: toArrayOfStrings(req.body?.statuses)
    }, req.user);
    return res.json({
      status: 'success',
      message: 'Overlap check completed.',
      data: result
    });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message });
  }
}

async function evaluateClassEnrollmentReentry(req, res) {
  try {
    const classId = toPublicId(req.body?.classId || req.params?.classId || '');
    if (!classId) throw new Error('classId is required.');
    const { classData } = await getClassByIdWithOrgCheck(classId, req.user, buildRouteAccessContext(req));
    assertRollingWorkflowEnabledForClass(req, classData);
    const result = await schoolDataService.evaluateClassEnrollmentReentryRules({
      classId: classData.id,
      studentId: toPublicId(req.body?.studentId || ''),
      startDate: String(req.body?.startDate || '').trim(),
      excludePeriodId: toPublicId(req.body?.excludePeriodId || '')
    }, req.user);
    return res.json({
      status: 'success',
      message: 'Re-entry rules evaluated.',
      data: result
    });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message });
  }
}

async function closeClassCycle(req, res) {
  let guardKey = '';
  try {
    const classId = toPublicId(req.params?.classId || req.body?.classId || '');
    if (!classId) throw new Error('classId is required.');
    const { classData } = await getClassByIdWithOrgCheck(classId, req.user, buildRouteAccessContext(req));
    assertRollingWorkflowEnabledForClass(req, classData);

    guardKey = idempotencyGuardService.createGuardKey([
        'class_cycle_close',
        String(classData?.orgId || '').trim(),
        String(classData?.id || '').trim(),
        {
            cycleEndDate: String(req.body?.cycleEndDate || '').trim(),
            isClosedForNewEnrollment: parseBoolean(req.body?.isClosedForNewEnrollment, true)
        }
    ]);
    const guardResult = idempotencyGuardService.beginGuard({
        key: guardKey,
        runningTtlMs: 90000,
        replayTtlMs: 12000
    });
    if (sendGuardedResponse(req, res, guardResult, 'Class cycle close is already in progress. Please wait.')) return;

    const updated = await schoolDataService.closeClassCycle(classData.id, {
      cycleEndDate: String(req.body?.cycleEndDate || '').trim(),
      isClosedForNewEnrollment: parseBoolean(req.body?.isClosedForNewEnrollment, true)
    }, req.user);

    const payloadOut = {
      status: 'success',
      message: 'Class cycle closed.',
      data: updated
    };
    idempotencyGuardService.completeGuard(guardKey, payloadOut);
    return res.json(payloadOut);
  } catch (error) {
    if (guardKey) idempotencyGuardService.failGuard(guardKey);
    return res.status(400).json({ status: 'error', message: error.message });
  }
}

async function createNextClassCycleFromTemplate(req, res) {
  let guardKey = '';
  try {
    const classId = toPublicId(req.params?.classId || req.body?.classId || '');
    if (!classId) throw new Error('classId is required.');
    const { classData } = await getClassByIdWithOrgCheck(classId, req.user, buildRouteAccessContext(req));
    assertRollingWorkflowEnabledForClass(req, classData);

    const input = {
      cycleStartDate: String(req.body?.cycleStartDate || '').trim(),
      cycleEndDate: String(req.body?.cycleEndDate || '').trim(),
      currentCycleEndDate: String(req.body?.currentCycleEndDate || '').trim(),
      closeCurrentCycle: parseBoolean(req.body?.closeCurrentCycle, true),
      carryForwardEligibleStudents: parseBoolean(req.body?.carryForwardEligibleStudents, true),
      nextCycleStatus: String(req.body?.nextCycleStatus || '').trim()
    };

    guardKey = idempotencyGuardService.createGuardKey([
        'class_cycle_create_next',
        String(classData?.orgId || '').trim(),
        String(classData?.id || '').trim(),
        input
    ]);
    const guardResult = idempotencyGuardService.beginGuard({
        key: guardKey,
        runningTtlMs: 180000,
        replayTtlMs: 15000
    });
    if (sendGuardedResponse(req, res, guardResult, 'Next cycle creation is already in progress. Please wait.')) return;

    const result = await schoolDataService.createNextClassCycleFromTemplate(classData.id, input, req.user);
    const payloadOut = {
      status: 'success',
      message: 'Next class cycle created.',
      data: result
    };
    idempotencyGuardService.completeGuard(guardKey, payloadOut);
    return res.json(payloadOut);
  } catch (error) {
    if (guardKey) idempotencyGuardService.failGuard(guardKey);
    return res.status(400).json({ status: 'error', message: error.message });
  }
}

async function carryForwardClassCycleStudents(req, res) {
  let guardKey = '';
  try {
    const fromClassId = toPublicId(req.body?.fromClassId || '');
    const toClassId = toPublicId(req.body?.toClassId || '');
    if (!fromClassId || !toClassId) throw new Error('fromClassId and toClassId are required.');
    const { classData: fromClass } = await getClassByIdWithOrgCheck(fromClassId, req.user, buildRouteAccessContext(req));
    const { classData: toClass } = await getClassByIdWithOrgCheck(toClassId, req.user, buildRouteAccessContext(req));
    assertRollingWorkflowEnabledForClass(req, fromClass);
    assertRollingWorkflowEnabledForClass(req, toClass);

    const input = {
      fromClassId: fromClass.id,
      toClassId: toClass.id,
      boundaryDate: String(req.body?.boundaryDate || '').trim()
    };

    guardKey = idempotencyGuardService.createGuardKey([
        'class_cycle_carry_forward',
        String(fromClass?.orgId || '').trim(),
        input
    ]);
    const guardResult = idempotencyGuardService.beginGuard({
        key: guardKey,
        runningTtlMs: 180000,
        replayTtlMs: 15000
    });
    if (sendGuardedResponse(req, res, guardResult, 'Carry-forward operation is already in progress. Please wait.')) return;

    const result = await schoolDataService.carryForwardClassCycleStudents(input, req.user);
    const payloadOut = {
      status: 'success',
      message: 'Carry-forward operation completed.',
      data: result
    };
    idempotencyGuardService.completeGuard(guardKey, payloadOut);
    return res.json(payloadOut);
  } catch (error) {
    if (guardKey) idempotencyGuardService.failGuard(guardKey);
    return res.status(400).json({ status: 'error', message: error.message });
  }
}

async function splitClassEnrollmentPeriodsForCycleBoundary(req, res) {
  let guardKey = '';
  try {
    const fromClassId = toPublicId(req.body?.fromClassId || '');
    const toClassId = toPublicId(req.body?.toClassId || '');
    if (!fromClassId || !toClassId) throw new Error('fromClassId and toClassId are required.');
    const { classData: fromClass } = await getClassByIdWithOrgCheck(fromClassId, req.user, buildRouteAccessContext(req));
    const { classData: toClass } = await getClassByIdWithOrgCheck(toClassId, req.user, buildRouteAccessContext(req));
    assertRollingWorkflowEnabledForClass(req, fromClass);
    assertRollingWorkflowEnabledForClass(req, toClass);

    const input = {
      fromClassId: fromClass.id,
      toClassId: toClass.id,
      boundaryDate: String(req.body?.boundaryDate || '').trim(),
      note: String(req.body?.note || '').trim()
    };

    guardKey = idempotencyGuardService.createGuardKey([
        'class_cycle_split_boundary',
        String(fromClass?.orgId || '').trim(),
        input
    ]);
    const guardResult = idempotencyGuardService.beginGuard({
        key: guardKey,
        runningTtlMs: 180000,
        replayTtlMs: 15000
    });
    if (sendGuardedResponse(req, res, guardResult, 'Boundary split is already in progress. Please wait.')) return;

    const result = await schoolDataService.splitClassEnrollmentPeriodsForCycleBoundary(input, req.user);
    const payloadOut = {
      status: 'success',
      message: 'Boundary split completed.',
      data: result
    };
    idempotencyGuardService.completeGuard(guardKey, payloadOut);
    return res.json(payloadOut);
  } catch (error) {
    if (guardKey) idempotencyGuardService.failGuard(guardKey);
    return res.status(400).json({ status: 'error', message: error.message });
  }
}

async function showEnrollmentOutcomesPage(req, res) {
    try {
        const classId = toPublicId(req.params.id);
        const { classData } = await getClassByIdWithOrgCheck(classId, req.user, buildRouteAccessContext(req));
        assertRollingWorkflowEnabledForClass(req, classData);
        if (getClassRegistrationModeKey(classData) !== 'rolling') {
            return res.redirect(`/school/classes/${encodeURIComponent(classId)}/final-grades`);
        }
        const matrixPayload = await gradesMatrixController.buildGradesMatrixPayload(req, { classId, startDate: '', endDate: '' }, { includeAttendanceInFinal: true });
        const finalByPerson = new Map((matrixPayload.matrix || []).map((row) => [String(row.personId), row.finalPercent]));
        const periods = await schoolDataService.getClassEnrollmentPeriodsByClassId(classData.id, req.user);
        const students = await schoolDataService.fetchAllData('students', {}, req.user);
        const studentToPerson = new Map((Array.isArray(students) ? students : []).map((s) => [String(s.id), String(s.personId || '')]));
        const personById = await schoolPersonAccessService.buildPersonByIdMap({
            reqUser: req.user,
            personIds: (Array.isArray(students) ? students : []).map((student) => student.personId)
        });

        const pendingRows = (Array.isArray(periods) ? periods : [])
            .filter((period) => periodNeedsCompletionDecision(period, resolveOrgTodayFromRequest(req)))
            .map((p) => {
                const sid = String(p.studentId || '');
                const pid = String(studentToPerson.get(sid) || '');
                return {
                    periodId: p.id,
                    studentId: sid,
                    personId: pid,
                    studentName: schoolPersonAccessService.formatPersonName(personById.get(pid), sid),
                    studentRecordId: sid,
                    startDate: p.startDate,
                    endDate: p.endDate,
                    status: p.status,
                    suggestedFinalPercent: pid ? finalByPerson.get(pid) : null,
                    completionDecision: String(p.completionDecision || ''),
                    completionDecisionNotes: String(p.completionDecisionNotes || '')
                };
            })
            .sort((a, b) => String(a.endDate || a.startDate).localeCompare(String(b.endDate || b.startDate)));

        res.render('school/class/enrollmentOutcomes', {
            title: `Enrollment outcomes: ${classData.title || ''}`,
            classData,
            pendingRows,
            matrixPayloadSummary: {
                evaluation: matrixPayload.evaluation,
                className: matrixPayload.className
            },
            user: req.user,
            actionStateId: req.actionStateId,
            includeModal: true
        });
    } catch (error) {
        res.status(500).render('error', { title: 'Error', message: error.message, user: req.user });
    }
}

async function saveEnrollmentCompletionDecision(req, res) {
    try {
        const periodId = toPublicId(req.params.periodId);
        if (!periodId) throw new Error('periodId is required.');
        const periodRow = await schoolDataService.getDataById('classEnrollmentPeriods', periodId, req.user);
        if (!periodRow) throw new Error('Enrollment period not found.');
        const { classData } = await getClassByIdWithOrgCheck(periodRow.classId, req.user, buildRouteAccessContext(req));
        assertRollingWorkflowEnabledForClass(req, classData);
        if (getClassRegistrationModeKey(classData) !== 'rolling') {
            return res.status(400).json({ status: 'error', message: 'Completion decisions apply to rolling classes only.' });
        }
        const decision = String(req.body?.completionDecision || '').trim().toLowerCase();
        if (!['pass', 'continue', 'withdraw'].includes(decision)) {
            throw new Error('completionDecision must be pass, continue, or withdraw.');
        }
        const notes = String(req.body?.completionDecisionNotes || '').trim().slice(0, 2000);
        const uid = String(req.user?.id || req.user?.username || '').trim();
        await schoolDataService.updateData('classEnrollmentPeriods', periodId, {
            completionDecision: decision,
            completionDecisionNotes: notes,
            updatedBy: uid
        }, req.user);
        res.json({ status: 'success', message: 'Outcome saved.' });
    } catch (error) {
        res.status(400).json({ status: 'error', message: error.message });
    }
}

async function previewClassEnrollmentStatusTransition(req, res) {
  try {
    const periodId = toPublicId(req.params?.periodId);
    const period = await schoolDataService.getDataById('classEnrollmentPeriods', periodId, req.user);
    if (!period) throw new Error('Enrollment period not found.');
    await getClassByIdWithOrgCheck(period.classId, req.user, buildRouteAccessContext(req));
    const preview = await registrationStatusLifecycleService.previewTransition({
      registrationType: 'class',
      registrationId: periodId,
      targetStatus: req.body?.targetStatus,
      effectiveDate: req.body?.effectiveDate,
      reason: req.body?.reason,
      orgId: getActiveOrgIdOrThrow(req.user)
    }, { requestingUser: req.user, orgToday: resolveOrgTodayFromRequest(req) });
    return res.status(preview.canApply ? 200 : 409).json({
      status: preview.canApply ? 'success' : 'blocked',
      message: preview.canApply
        ? 'Status transition preview is ready.'
        : 'Resolve the listed child registrations or financial issues before continuing.',
      preview
    });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message, preview: error.preview || null });
  }
}

async function applyClassEnrollmentStatusTransition(req, res) {
  try {
    const periodId = toPublicId(req.params?.periodId);
    const period = await schoolDataService.getDataById('classEnrollmentPeriods', periodId, req.user);
    if (!period) throw new Error('Enrollment period not found.');
    await getClassByIdWithOrgCheck(period.classId, req.user, buildRouteAccessContext(req));
    const result = await registrationStatusLifecycleService.applyTransition({
      registrationType: 'class',
      registrationId: periodId,
      targetStatus: req.body?.targetStatus,
      effectiveDate: req.body?.effectiveDate,
      reason: req.body?.reason,
      orgId: getActiveOrgIdOrThrow(req.user)
    }, { requestingUser: req.user, orgToday: resolveOrgTodayFromRequest(req) });
    return res.json({ status: 'success', message: `Enrollment changed to ${result.targetStatus}.`, result });
  } catch (error) {
    return res.status(error.preview?.blockers?.length ? 409 : 400).json({
      status: 'error',
      message: error.message,
      preview: error.preview || null
    });
  }
}

async function previewUndoCloseClassEnrollmentPeriod(req, res) {
  try {
    const periodId = toPublicId(req.params?.periodId);
    const period = await schoolDataService.getDataById('classEnrollmentPeriods', periodId, req.user);
    if (!period) throw new Error('Enrollment period not found.');
    const { classData } = await getClassByIdWithOrgCheck(period.classId, req.user, buildRouteAccessContext(req));
    assertRollingWorkflowEnabledForClass(req, classData);
    const preview = await schoolDataService.previewClassEnrollmentUndoClose(periodId, {
      orgToday: resolveOrgTodayFromRequest(req)
    });
    return res.status(preview.canUndo ? 200 : 409).json({
      status: preview.canUndo ? 'success' : 'blocked',
      message: preview.canUndo
        ? 'Undo close preview is ready.'
        : (preview.blockers[0]?.message || 'This enrollment close cannot be undone.'),
      preview
    });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message, preview: error.preview || null });
  }
}

async function undoCloseClassEnrollmentPeriod(req, res) {
  let guardKey = '';
  try {
    const periodId = toPublicId(req.params?.periodId || req.body?.periodId || '');
    if (!periodId) throw new Error('periodId is required.');
    const periodRow = await schoolDataService.getDataById('classEnrollmentPeriods', periodId, req.user);
    if (!periodRow) throw new Error('Enrollment period not found.');
    const { classData } = await getClassByIdWithOrgCheck(periodRow.classId, req.user, buildRouteAccessContext(req));
    assertRollingWorkflowEnabledForClass(req, classData);

    const reason = String(req.body?.reason || '').trim();
    if (!reason) throw new Error('A reason is required to undo the enrollment close.');

    guardKey = idempotencyGuardService.createGuardKey([
      'class_enrollment_period_undo_close',
      String(classData?.orgId || '').trim(),
      String(classData?.id || '').trim(),
      periodId,
      { reason }
    ]);
    const guardResult = idempotencyGuardService.beginGuard({
      key: guardKey,
      runningTtlMs: 90000,
      replayTtlMs: 15000
    });
    if (sendGuardedResponse(req, res, guardResult, 'Enrollment undo close is already in progress. Please wait.')) return;

    const result = await schoolDataService.undoCloseClassEnrollmentPeriod(periodId, { reason }, req.user, {
      orgToday: resolveOrgTodayFromRequest(req)
    });

    const payloadOut = {
      status: 'success',
      message: 'Enrollment restored to ' + (result.restorePreview?.status || 'active') + '.',
      data: result
    };
    idempotencyGuardService.completeGuard(guardKey, payloadOut);
    return res.json(payloadOut);
  } catch (error) {
    if (guardKey) idempotencyGuardService.failGuard(guardKey);
    return res.status(error.blockers?.length ? 409 : 400).json({
      status: 'error',
      message: error.message,
      blockers: error.blockers || null
    });
  }
}

async function getEnrollmentPeriodSessionWindow(req, res) {
  try {
    const periodId = toPublicId(req.params?.periodId);
    const period = await schoolDataService.getDataById('classEnrollmentPeriods', periodId, req.user);
    if (!period) throw new Error('Enrollment period not found.');
    await getClassByIdWithOrgCheck(period.classId, req.user, buildRouteAccessContext(req));
    if (!isSchoolRequestAdmin(req.user, SECTIONS.SCHOOL_CLASSES, OPERATIONS.UPDATE)) {
      throw new Error('Office access is required to manage enrollment sessions.');
    }
    const payload = await enrollmentSessionMarksService.buildSessionWindowPayload(periodId);
    return res.json({ status: 'success', data: payload });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message });
  }
}

async function applyEnrollmentPeriodSessionMarks(req, res) {
  try {
    const periodId = toPublicId(req.params?.periodId);
    const period = await schoolDataService.getDataById('classEnrollmentPeriods', periodId, req.user);
    if (!period) throw new Error('Enrollment period not found.');
    await getClassByIdWithOrgCheck(period.classId, req.user, buildRouteAccessContext(req));
    if (!isSchoolRequestAdmin(req.user, SECTIONS.SCHOOL_CLASSES, OPERATIONS.UPDATE)) {
      throw new Error('Office access is required to manage enrollment sessions.');
    }
    const changes = Array.isArray(req.body?.changes) ? req.body.changes : [];
    const updated = await enrollmentSessionMarksService.applySessionMarks(periodId, changes, req.user);
    return res.json({ status: 'success', message: 'Enrollment session marks updated.', period: updated });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message });
  }
}

async function previewEnrollmentHoldPeriod(req, res) {
  try {
    const periodId = toPublicId(req.params?.periodId);
    const period = await schoolDataService.getDataById('classEnrollmentPeriods', periodId, req.user);
    if (!period) throw new Error('Enrollment period not found.');
    await getClassByIdWithOrgCheck(period.classId, req.user, buildRouteAccessContext(req));
    if (!isSchoolRequestAdmin(req.user, SECTIONS.SCHOOL_CLASSES, OPERATIONS.UPDATE)) {
      throw new Error('Office access is required to manage enrollment on-hold periods.');
    }
    const preview = await enrollmentHoldService.previewHoldPeriod(periodId, {
      startDate: req.body?.startDate,
      endDate: req.body?.endDate,
      reason: req.body?.reason,
      excludeHoldId: req.body?.excludeHoldId
    }, { reqUser: req.user });
    const overrideCount = Array.isArray(preview.attendanceOverrides)
      ? preview.attendanceOverrides.length
      : (Array.isArray(preview.blockers) ? preview.blockers.length : 0);
    let message = 'No sessions fall within this on-hold date range.';
    let status = 'blocked';
    if (preview.canApply) {
      status = overrideCount > 0 ? 'warning' : 'success';
      message = overrideCount > 0
        ? `${preview.sessions.length} session(s) will be set to N/A; ${overrideCount} already have attendance that will be overwritten.`
        : 'On-hold preview is ready.';
    }
    return res.json({ status, message, preview });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message, preview: error.preview || null });
  }
}

async function applyEnrollmentHoldPeriod(req, res) {
  try {
    const periodId = toPublicId(req.params?.periodId);
    const period = await schoolDataService.getDataById('classEnrollmentPeriods', periodId, req.user);
    if (!period) throw new Error('Enrollment period not found.');
    await getClassByIdWithOrgCheck(period.classId, req.user, buildRouteAccessContext(req));
    if (!isSchoolRequestAdmin(req.user, SECTIONS.SCHOOL_CLASSES, OPERATIONS.UPDATE)) {
      throw new Error('Office access is required to manage enrollment on-hold periods.');
    }
    const result = await enrollmentHoldService.applyHoldPeriod(periodId, {
      startDate: req.body?.startDate,
      endDate: req.body?.endDate,
      reason: req.body?.reason
    }, req.user);
    return res.json({
      status: 'success',
      message: `On-hold period applied to ${result.updatedSessionCount} session(s).`,
      hold: result.hold,
      period: result.period
    });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message, preview: error.preview || null });
  }
}

async function revokeEnrollmentHoldPeriod(req, res) {
  try {
    const periodId = toPublicId(req.params?.periodId);
    const holdId = toPublicId(req.params?.holdId);
    const period = await schoolDataService.getDataById('classEnrollmentPeriods', periodId, req.user);
    if (!period) throw new Error('Enrollment period not found.');
    await getClassByIdWithOrgCheck(period.classId, req.user, buildRouteAccessContext(req));
    if (!isSchoolRequestAdmin(req.user, SECTIONS.SCHOOL_CLASSES, OPERATIONS.UPDATE)) {
      throw new Error('Office access is required to manage enrollment on-hold periods.');
    }
    const result = await enrollmentHoldService.revokeHoldPeriod(periodId, holdId, req.user);
    return res.json({
      status: 'success',
      message: `On-hold period removed. ${result.revertedSessionCount} session roster(s) reverted.`,
      hold: result.hold,
      period: result.period
    });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message });
  }
}

async function updateEnrollmentHoldPeriod(req, res) {
  try {
    const periodId = toPublicId(req.params?.periodId);
    const holdId = toPublicId(req.params?.holdId);
    const period = await schoolDataService.getDataById('classEnrollmentPeriods', periodId, req.user);
    if (!period) throw new Error('Enrollment period not found.');
    await getClassByIdWithOrgCheck(period.classId, req.user, buildRouteAccessContext(req));
    if (!isSchoolRequestAdmin(req.user, SECTIONS.SCHOOL_CLASSES, OPERATIONS.UPDATE)) {
      throw new Error('Office access is required to manage enrollment on-hold periods.');
    }
    const result = await enrollmentHoldService.updateHoldPeriod(periodId, holdId, {
      startDate: req.body?.startDate,
      endDate: req.body?.endDate,
      reason: req.body?.reason
    }, req.user);
    return res.json({
      status: 'success',
      message: `On-hold period updated for ${result.updatedSessionCount} session(s).`,
      hold: result.hold,
      period: result.period
    });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message, preview: error.preview || null });
  }
}

async function getEnrollmentPeriodAttendanceReport(req, res) {
  try {
    const periodId = toPublicId(req.params?.periodId);
    const period = await schoolDataService.getDataById('classEnrollmentPeriods', periodId, req.user);
    if (!period) throw new Error('Enrollment period not found.');
    await getClassByIdWithOrgCheck(period.classId, req.user, buildRouteAccessContext(req));

    const report = await rollingEnrollmentAttendanceReportService.buildAttendanceReport({
      periodId,
      reportDate: req.query?.reportDate,
      orgToday: resolveOrgTodayFromRequest(req),
      generatedBy: String(req.user?.id || req.user?.userId || '').trim()
    });

    const students = await schoolDataService.fetchAllData('students', {}, req.user);
    const student = (Array.isArray(students) ? students : []).find((row) => idsEqual(row?.id, report.studentId));
    const personById = await schoolPersonAccessService.buildPersonByIdMap({
      reqUser: req.user,
      personIds: [student?.personId || report.personId].filter(Boolean)
    });
    const personId = toPublicId(student?.personId || report.personId);
    const studentLabel = schoolPersonAccessService.formatPersonName(
      personById.get(personId),
      toPublicId(report.studentId)
    );
    const studentNumber = String(student?.studentNumber || '').trim();

    return res.json({
      status: 'success',
      data: {
        ...report,
        studentLabel: studentNumber ? `${studentLabel} (${studentNumber})` : studentLabel
      }
    });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message });
  }
}

async function createExtensionEnrollmentPeriod(req, res) {
  try {
    const sourcePeriodId = toPublicId(req.params?.periodId);
    const source = await schoolDataService.getDataById('classEnrollmentPeriods', sourcePeriodId, req.user);
    if (!source) throw new Error('Source enrollment period not found.');
    await getClassByIdWithOrgCheck(source.classId, req.user, buildRouteAccessContext(req));
    if (!isSchoolRequestAdmin(req.user, SECTIONS.SCHOOL_CLASSES, OPERATIONS.UPDATE)) {
      throw new Error('Office access is required to create extension enrollments.');
    }
    const result = await extensionEnrollmentService.createExtensionEnrollment({
      sourcePeriodId,
      extensionKind: req.body?.extensionKind,
      additionalSessions: req.body?.additionalSessions,
      additionalHours: req.body?.additionalHours,
      newEndDate: req.body?.newEndDate,
      startDate: req.body?.startDate,
      reason: req.body?.reason,
      requestingUser: req.user
    });
    return res.json({
      status: 'success',
      message: 'Extension enrollment created.',
      extensionPeriod: result.extensionPeriod,
      sourcePeriodId: result.sourcePeriodId
    });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message });
  }
}

function assertEnrollmentOfficeAccess(req) {
  if (!isSchoolRequestAdmin(req.user, SECTIONS.SCHOOL_CLASSES, OPERATIONS.UPDATE)) {
    throw new Error('Office access is required to move enrollments.');
  }
}

async function listEnrollmentMoveTargetClasses(req, res) {
  try {
    const classId = toPublicId(req.params?.classId || '');
    if (!classId) throw new Error('classId is required.');
    const { classData } = await getClassByIdWithOrgCheck(classId, req.user, buildRouteAccessContext(req));
    assertRollingWorkflowEnabledForClass(req, classData);
    assertEnrollmentOfficeAccess(req);
    const studentId = toPublicId(req.query?.studentId || '');
    let programId = toPublicId(req.query?.programId || '');
    if (!programId && studentId) {
      const periods = await schoolDataService.fetchData('classEnrollmentPeriods', {
        classId__eq: classData.id,
        studentId__eq: studentId,
        page: 1,
        limit: 100
      }, req.user);
      const openStatuses = new Set(['draft', 'planned', 'to_be_confirmed', 'waiting_list', 'active']);
      const match = (Array.isArray(periods) ? periods : []).find((row) => {
        const status = String(row?.status || '').trim().toLowerCase();
        return openStatuses.has(status) && toPublicId(row?.programId);
      });
      programId = toPublicId(match?.programId);
    }
    const classes = await enrollmentMoveService.listMoveTargetClasses({
      sourceClassId: classData.id,
      studentId,
      programId,
      orgId: classData.orgId,
      reqUser: req.user
    });
    return res.json({ status: 'success', classes });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message });
  }
}

function buildMoveEnrollmentServiceOptions(req, { targetClassData, sourceClassData, sourcePeriod } = {}) {
  const sourceClassId = toPublicId(sourcePeriod?.classId || sourceClassData?.id || '');
  return {
    accessContext: buildRouteAccessContext(req),
    orgToday: resolveOrgTodayFromRequest(req),
    sourceClass: sourceClassData || null,
    targetClass: targetClassData || null,
    assertPrerequisites: targetClassData
      ? async (student, programId, termId, startDate) => {
        await assertRollingEnrollmentPrerequisitesOrThrow(req, targetClassData, student, programId, termId, startDate);
      }
      : undefined,
    detectScheduleConflicts: targetClassData && sourceClassId
      ? async ({ targetClass, student, startDate, endDate }) => detectRollingEnrollmentScheduleConflicts(
        req,
        targetClass,
        student,
        {
          startDate,
          endDate,
          excludeClassIds: [sourceClassId]
        }
      )
      : undefined
  };
}

async function previewEnrollmentMove(req, res) {
  try {
    const sourcePeriodId = toPublicId(req.params?.periodId || '');
    const source = await schoolDataService.getDataById('classEnrollmentPeriods', sourcePeriodId, req.user);
    if (!source) throw new Error('Source enrollment period not found.');
    const { classData } = await getClassByIdWithOrgCheck(source.classId, req.user, buildRouteAccessContext(req));
    assertRollingWorkflowEnabledForClass(req, classData);
    assertEnrollmentOfficeAccess(req);
    const targetClassId = toPublicId(req.body?.target?.classId || req.body?.targetClassId || '');
    let targetClassData = null;
    if (targetClassId) {
      const targetContext = await getClassByIdWithOrgCheck(targetClassId, req.user, buildRouteAccessContext(req));
      targetClassData = targetContext.classData;
      assertRollingWorkflowEnabledForClass(req, targetClassData);
    }
    const preview = await enrollmentMoveService.previewMoveEnrollment({
      sourcePeriodId,
      payload: req.body || {},
      reqUser: req.user,
      orgId: getActiveOrgIdOrThrow(req.user),
      options: buildMoveEnrollmentServiceOptions(req, {
        targetClassData,
        sourceClassData: classData,
        sourcePeriod: source
      })
    });
    return res.status(preview.canApply ? 200 : 409).json({
      status: preview.canApply ? 'success' : 'blocked',
      message: preview.canApply
        ? 'Move enrollment preview is ready.'
        : (preview.blockers[0]?.message || 'Resolve the listed issues before applying this move.'),
      preview
    });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message, preview: error.preview || null });
  }
}

async function listClassMoveCandidates(req, res) {
  try {
    const classId = toPublicId(req.params?.classId || '');
    if (!classId) throw new Error('classId is required.');
    const { classData } = await getClassByIdWithOrgCheck(classId, req.user, buildRouteAccessContext(req));
    assertRollingWorkflowEnabledForClass(req, classData);
    assertEnrollmentOfficeAccess(req);
    const closeEffectiveDate = String(req.body?.closeEffectiveDate || '').trim();
    const candidates = await enrollmentClassMoveService.listEligibleMoveCandidates({
      classId: classData.id,
      closeEffectiveDate,
      reqUser: req.user,
      orgId: getActiveOrgIdOrThrow(req.user),
      sourceClassTitle: classData?.title || classData?.name || ''
    });
    return res.json({ status: 'success', candidates });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message });
  }
}

async function previewClassMoveBatch(req, res) {
  try {
    const classId = toPublicId(req.params?.classId || '');
    if (!classId) throw new Error('classId is required.');
    const { classData } = await getClassByIdWithOrgCheck(classId, req.user, buildRouteAccessContext(req));
    assertRollingWorkflowEnabledForClass(req, classData);
    assertEnrollmentOfficeAccess(req);
    const targetClassId = toPublicId(req.body?.targetClassId || '');
    const closeUserReason = String(req.body?.closeReason || req.body?.closeUserReason || '').trim();
    if (!closeUserReason) throw new Error('Close reason is required.');
    const { classData: targetClassData } = targetClassId
      ? await getClassByIdWithOrgCheck(targetClassId, req.user, buildRouteAccessContext(req))
      : { classData: null };
    if (targetClassData) assertRollingWorkflowEnabledForClass(req, targetClassData);
    const preview = await enrollmentClassMoveService.previewClassMoveBatch({
      sourceClassId: classData.id,
      targetClassId,
      closeUserReason,
      targetClassTitle: String(targetClassData?.title || targetClassData?.name || '').trim(),
      rows: Array.isArray(req.body?.rows) ? req.body.rows : [],
      reqUser: req.user,
      orgId: getActiveOrgIdOrThrow(req.user),
      options: {
        ...buildMoveEnrollmentServiceOptions(req, {
          targetClassData,
          sourceClassData: classData,
          sourcePeriod: { classId: classData.id }
        }),
        sourceClassTitle: String(classData?.title || classData?.name || '').trim()
      }
    });
    const previewMessage = preview.canApplyAny
      ? (preview.blockedCount > 0
        ? `Preview ready for ${preview.applyableCount} student(s). ${preview.blockedCount} blocked — they cannot be included in apply.`
        : 'Class move preview is ready for all selected students.')
      : 'No selected students can be moved. Review preview results and adjust selections.';
    return res.json({
      status: preview.canApplyAny ? 'success' : 'blocked',
      message: previewMessage,
      preview
    });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message });
  }
}

async function sealClassMovePreviewBatch(req, res) {
  try {
    const classId = toPublicId(req.params?.classId || '');
    if (!classId) throw new Error('classId is required.');
    const { classData } = await getClassByIdWithOrgCheck(classId, req.user, buildRouteAccessContext(req));
    assertRollingWorkflowEnabledForClass(req, classData);
    assertEnrollmentOfficeAccess(req);
    const targetClassId = toPublicId(req.body?.targetClassId || '');
    const closeUserReason = String(req.body?.closeReason || req.body?.closeUserReason || '').trim();
    const sealed = enrollmentClassMoveService.sealClassMovePreview({
      sourceClassId: classData.id,
      targetClassId,
      closeUserReason,
      rows: Array.isArray(req.body?.rows) ? req.body.rows : [],
      items: Array.isArray(req.body?.items) ? req.body.items : []
    });
    const previewMessage = sealed.canApplyAny
      ? (sealed.blockedCount > 0
        ? `Preview ready for ${sealed.applyableCount} student(s). ${sealed.blockedCount} blocked — they cannot be included in apply.`
        : 'Class move preview is ready for all selected students.')
      : 'No selected students can be moved. Review preview results and adjust selections.';
    return res.json({
      status: sealed.canApplyAny ? 'success' : 'blocked',
      message: previewMessage,
      preview: sealed
    });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message });
  }
}

async function applyClassMoveBatch(req, res) {
  try {
    const classId = toPublicId(req.params?.classId || '');
    if (!classId) throw new Error('classId is required.');
    const { classData } = await getClassByIdWithOrgCheck(classId, req.user, buildRouteAccessContext(req));
    assertRollingWorkflowEnabledForClass(req, classData);
    assertEnrollmentOfficeAccess(req);
    const targetClassId = toPublicId(req.body?.targetClassId || '');
    const { classData: targetClassData } = targetClassId
      ? await getClassByIdWithOrgCheck(targetClassId, req.user, buildRouteAccessContext(req))
      : { classData: null };
    if (targetClassData) {
      assertRollingWorkflowEnabledForClass(req, targetClassData);
    }
    const closeUserReason = String(req.body?.closeReason || req.body?.closeUserReason || '').trim();
    const result = await enrollmentClassMoveService.applyClassMoveBatch({
      batchPreviewHash: String(req.body?.batchPreviewHash || '').trim(),
      applyBatchHash: String(req.body?.applyBatchHash || req.body?.batchPreviewHash || '').trim(),
      sourceClassId: classData.id,
      targetClassId,
      closeUserReason,
      rows: Array.isArray(req.body?.rows) ? req.body.rows : [],
      reqUser: req.user,
      orgId: getActiveOrgIdOrThrow(req.user),
      engineHooks: targetClassData ? buildRollingEnrollmentEngineHooks(req, targetClassData) : {},
      options: buildMoveEnrollmentServiceOptions(req, {
        targetClassData,
        sourceClassData: classData,
        sourcePeriod: { classId: classData.id }
      })
    });
    return res.json({
      status: 'success',
      message: `Class move finished. Applied: ${result.applied} student(s).`,
      result
    });
  } catch (error) {
    const status = Number(error?.statusCode) || 400;
    return res.status(status).json({
      status: error?.rollbackSummary ? 'rolled_back' : 'error',
      message: error.message,
      result: error.results || null,
      rollbackSummary: error.rollbackSummary || null
    });
  }
}

async function applyEnrollmentMove(req, res) {
  try {
    const sourcePeriodId = toPublicId(req.params?.periodId || '');
    const source = await schoolDataService.getDataById('classEnrollmentPeriods', sourcePeriodId, req.user);
    if (!source) throw new Error('Source enrollment period not found.');
    const { classData } = await getClassByIdWithOrgCheck(source.classId, req.user, buildRouteAccessContext(req));
    assertRollingWorkflowEnabledForClass(req, classData);
    assertEnrollmentOfficeAccess(req);
    const targetClassId = toPublicId(req.body?.target?.classId || req.body?.targetClassId || '');
    const { classData: targetClassData } = targetClassId
      ? await getClassByIdWithOrgCheck(targetClassId, req.user, buildRouteAccessContext(req))
      : { classData: null };
    if (targetClassData) assertRollingWorkflowEnabledForClass(req, targetClassData);
    const result = await enrollmentMoveService.applyMoveEnrollment({
      sourcePeriodId,
      payload: req.body || {},
      previewHash: String(req.body?.previewHash || '').trim(),
      reqUser: req.user,
      orgId: getActiveOrgIdOrThrow(req.user),
      engineHooks: targetClassData ? buildRollingEnrollmentEngineHooks(req, targetClassData) : {},
      options: buildMoveEnrollmentServiceOptions(req, {
        targetClassData,
        sourceClassData: classData,
        sourcePeriod: source
      })
    });
    return res.json({
      status: 'success',
      message: result.requiresDraftReview
        ? 'Enrollment moved. Review the draft charges for the new class enrollment.'
        : 'Enrollment moved successfully.',
      sourcePeriod: result.closedSource,
      targetPeriod: result.targetPeriod,
      requiresDraftReview: result.requiresDraftReview === true,
      preview: result.preview
    });
  } catch (error) {
    return res.status(error.preview?.blockers?.length ? 409 : 400).json({
      status: 'error',
      message: error.message,
      preview: error.preview || null,
      partial: error.partial || null,
      rollbackSummary: error.partial?.rollbackSummary || null
    });
  }
}

async function getEnrollmentCloseReasons(req, res) {
  try {
    const activeOrgId = String(req.user?.activeOrgId || '').trim();
    if (!activeOrgId) throw new Error('Active organization is required.');
    const policy = await enrollmentCloseReasonPolicyModel.getPolicyForOrg(activeOrgId);
    const reasons = Array.isArray(policy?.reasons) ? policy.reasons : [];
    return res.json({
      status: 'success',
      reasons,
      canManage: isSchoolRequestAdmin(req.user, SECTIONS.SCHOOL_CLASSES, OPERATIONS.UPDATE)
    });
  } catch (error) {
    const status = error.statusCode || 400;
    return res.status(status).json({ status: 'error', message: error.message });
  }
}

async function saveEnrollmentCloseReasons(req, res) {
  try {
    if (!isSchoolRequestAdmin(req.user, SECTIONS.SCHOOL_CLASSES, OPERATIONS.UPDATE)) {
      const error = new Error('You do not have permission to manage enrollment close reasons.');
      error.statusCode = 403;
      throw error;
    }
    const activeOrgId = String(req.user?.activeOrgId || '').trim();
    if (!activeOrgId) throw new Error('Active organization is required.');
    const raw = req.body?.reasons;
    const patch = { reasons: Array.isArray(raw) ? raw : [] };
    const saved = await enrollmentCloseReasonPolicyModel.savePolicyForOrg(
      activeOrgId,
      patch,
      req.user?.id || req.user?._id || 'system'
    );
    return res.json({
      status: 'success',
      reasons: Array.isArray(saved?.reasons) ? saved.reasons : [],
      usesCustomList: saved?.usesCustomList === true
    });
  } catch (error) {
    const status = error.statusCode || 400;
    return res.status(status).json({ status: 'error', message: error.message });
  }
}

module.exports = {
  listRollingEnrollmentClasses,
  showRollingEnrollmentPage,
  getEnrollmentCloseReasons,
  saveEnrollmentCloseReasons,
  showCycleRolloverWizard,
  previewCycleRollover,
  listClassEnrollmentPeriods,
  buildRollingEnrollmentExportRows,
  exportRollingEnrollmentExcel,
  previewRollingEnrollmentEligibility,
  getRollingEnrollmentProgramOptions,
  buildRollingEnrollmentProgramOptionsForStudent,
  applyRollingClbPlacementCredits,
  assertRollingProgramRegistrationShortcutContext,
  previewClassEnrollmentWithTransactions,
  createClassEnrollmentWithTransactions,
  saveClassEnrollmentDraft,
  approveClassEnrollmentDraft,
  approvePlanningEnrollmentPeriod,
  syncAcademicLedgerForEnrollmentPeriod,
  editClassEnrollmentPeriod,
  updateEnrollmentPeriodNotes,
  removeOrRollbackClassEnrollmentPeriod,
  purgeVoidClassEnrollmentPeriod,
  removeOrRollbackClassEnrollmentPeriodFromPreparation,
  createClassEnrollmentPeriod,
  closeClassEnrollmentPeriod,
  reopenClassEnrollmentPeriod,
  checkClassEnrollmentPeriodOverlap,
  evaluateClassEnrollmentReentry,
  closeClassCycle,
  createNextClassCycleFromTemplate,
  carryForwardClassCycleStudents,
  splitClassEnrollmentPeriodsForCycleBoundary,
  showEnrollmentOutcomesPage,
  saveEnrollmentCompletionDecision,
  previewClassEnrollmentStatusTransition,
  applyClassEnrollmentStatusTransition,
  previewUndoCloseClassEnrollmentPeriod,
  undoCloseClassEnrollmentPeriod,
  getEnrollmentPeriodSessionWindow,
  previewEnrollmentHoldPeriod,
  applyEnrollmentHoldPeriod,
  revokeEnrollmentHoldPeriod,
  updateEnrollmentHoldPeriod,
  getEnrollmentPeriodAttendanceReport,
  applyEnrollmentPeriodSessionMarks,
  createExtensionEnrollmentPeriod,
  listEnrollmentMoveTargetClasses,
  listClassMoveCandidates,
  previewClassMoveBatch,
  sealClassMovePreviewBatch,
  applyClassMoveBatch,
  previewEnrollmentMove,
  applyEnrollmentMove,
  resolveRollingEnrollmentProgramFromStudentRegistrations,
  buildRollingEnrollmentEligibilityPayload,
  postEnrollmentSessionAlignment,
  postRollingEnrollmentWorkspace,
  postRollingEnrollmentPrerequisites,
  postRollingEnrollmentConflicts,
  postEnrollmentSessionPicker,
  postRollingEnrollmentPreflight,
  postExecuteRollingEnrollment,
  postPreviewBatchSessions,
  postEnrollmentGapConflictReview,
  postAppendBatchSessions,
  buildRollingEnrollmentEngineHooks
};


