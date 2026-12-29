'use strict';

const schoolDataService = require('./schoolDataService');
const studentReportInstancesService = require('./studentReportInstancesService');
const schoolSemiMonthlyLowMarkReviewService = require('./schoolSemiMonthlyLowMarkReviewService');
const { requireCoreModule } = require('./schoolCoreContracts');
const { idsEqual, toPublicId } = requireCoreModule('MVC/utils/idAdapter');
const { normalizeDateOnly } = require('./finalStatementTimeBandService');

const SUBMITTED_STATUSES = new Set(['submitted', 'approved', 'locked']);

function formatMarkDisplay(value) {
  if (value === null || value === undefined || value === '') return 'N/A';
  const n = Number(value);
  if (!Number.isFinite(n)) return String(value).trim() || 'N/A';
  return String(Math.round(n * 100) / 100);
}

async function loadMarkRowsForBand({
  reqUser,
  personId,
  classIds = [],
  startDate = '',
  endDate = '',
  semiMonthlyTemplateIds = []
} = {}) {
  const bandStart = normalizeDateOnly(startDate);
  const bandEnd = normalizeDateOnly(endDate);
  const classIdSet = new Set((Array.isArray(classIds) ? classIds : []).map((id) => toPublicId(id)).filter(Boolean));
  const templateIdSet = new Set(
    (Array.isArray(semiMonthlyTemplateIds) ? semiMonthlyTemplateIds : []).map((id) => toPublicId(id)).filter(Boolean)
  );
  if (!personId || !classIdSet.size || !bandStart || !bandEnd) return [];

  const listed = await studentReportInstancesService.listStudentReportInstancesForForm({ reqUser, personId });
  const candidates = (Array.isArray(listed?.rows) ? listed.rows : [])
    .filter((row) => classIdSet.has(toPublicId(row?.classId)))
    .filter((row) => {
      const sessionDate = normalizeDateOnly(row?.sessionDate);
      return sessionDate && sessionDate >= bandStart && sessionDate <= bandEnd;
    })
    .filter((row) => !templateIdSet.size || templateIdSet.has(toPublicId(row?.templateId)))
    .filter((row) => SUBMITTED_STATUSES.has(String(row?.status || '').trim().toLowerCase()));

  const templateCache = new Map();
  const rows = [];

  for (const summary of candidates) {
    const instanceId = toPublicId(summary?.id);
    if (!instanceId) continue;
    // eslint-disable-next-line no-await-in-loop
    const instance = await schoolDataService.getDataById('reportInstances', instanceId, reqUser);
    if (!instance) continue;
    const templateId = toPublicId(instance?.templateId || summary.templateId);
    let template = templateCache.get(templateId);
    if (!template) {
      // eslint-disable-next-line no-await-in-loop
      template = templateId
        ? await schoolDataService.getDataById('reportTemplates', templateId, reqUser)
        : null;
      templateCache.set(templateId, template || null);
    }
    const averageField = schoolSemiMonthlyLowMarkReviewService.resolveAverageClassMarkField(template || {});
    const answers = instance?.answers && typeof instance.answers === 'object' ? instance.answers : {};
    const markValue = averageField?.fieldId
      ? schoolSemiMonthlyLowMarkReviewService.resolveNumericMark(answers, averageField.fieldId)
      : null;
    rows.push({
      instanceId,
      classId: toPublicId(summary.classId),
      classTitle: String(summary.classTitle || '').trim(),
      sessionDate: normalizeDateOnly(summary.sessionDate),
      evaluationDate: normalizeDateOnly(summary.sessionDate),
      templateId,
      templateTitle: String(summary.templateTitle || '').trim(),
      markPercent: markValue,
      markDisplay: formatMarkDisplay(markValue),
      openUrl: summary.openUrl || ''
    });
  }

  rows.sort((left, right) => {
    const byClass = left.classTitle.localeCompare(right.classTitle);
    if (byClass !== 0) return byClass;
    return left.sessionDate.localeCompare(right.sessionDate);
  });
  return rows;
}

module.exports = {
  loadMarkRowsForBand,
  formatMarkDisplay
};