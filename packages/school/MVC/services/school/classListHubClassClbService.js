'use strict';

const { parseLowerClbBandFromText } = require('../../utils/clbSubjectBandParser');
const { requireCoreModule } = require('./schoolCoreContracts');
const { toPublicId } = requireCoreModule('MVC/utils/idAdapter');

function resolveSubjectLowerClbLevel(subjectRow = {}, curriculumRef = {}) {
  const configuration = subjectRow?.configuration && typeof subjectRow.configuration === 'object'
    ? subjectRow.configuration
    : {};
  const clbConfig = configuration?.clb && typeof configuration.clb === 'object' ? configuration.clb : {};
  const levelRaw = clbConfig.level;
  if (levelRaw !== null && levelRaw !== undefined && levelRaw !== '') {
    const n = Number(levelRaw);
    if (Number.isInteger(n) && n >= 1 && n <= 12) return n;
  }

  const code = String(subjectRow?.code || curriculumRef?.code || '').trim();
  const title = String(subjectRow?.title || subjectRow?.name || curriculumRef?.name || '').trim();
  return parseLowerClbBandFromText(code) ?? parseLowerClbBandFromText(title);
}

function formatClbLevelsRangeLabel(levels = []) {
  const nums = [...new Set(
    (Array.isArray(levels) ? levels : [])
      .map((value) => Number(value))
      .filter((n) => Number.isInteger(n) && n >= 1 && n <= 12)
  )].sort((a, b) => a - b);
  if (!nums.length) return '—';
  if (nums.length === 1) return String(nums[0]);
  return `${nums[0]}-${nums[nums.length - 1]}`;
}

function buildSubjectCatalogMap(subjectCatalog = []) {
  const map = new Map();
  (Array.isArray(subjectCatalog) ? subjectCatalog : []).forEach((subject) => {
    const id = toPublicId(subject?.id);
    if (id) map.set(id, subject);
    const rawId = String(subject?.id || '').trim();
    if (rawId && rawId !== id) map.set(rawId, subject);
  });
  return map;
}

function formatClassCurriculumClbLabel(classRow = {}, subjectCatalogMap = new Map()) {
  const subjectRefs = Array.isArray(classRow?.curriculum?.subjects) ? classRow.curriculum.subjects : [];
  const levels = [];
  subjectRefs.forEach((ref) => {
    const subjectId = toPublicId(ref?.subjectId || ref?.id);
    const catalogSubject = subjectId ? subjectCatalogMap.get(subjectId) : null;
    const level = resolveSubjectLowerClbLevel(catalogSubject || {}, ref);
    if (level !== null && level !== undefined) levels.push(level);
  });
  return formatClbLevelsRangeLabel(levels);
}

module.exports = {
  resolveSubjectLowerClbLevel,
  formatClbLevelsRangeLabel,
  buildSubjectCatalogMap,
  formatClassCurriculumClbLabel
};