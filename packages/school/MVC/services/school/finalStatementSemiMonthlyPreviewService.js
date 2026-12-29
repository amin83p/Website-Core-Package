'use strict';

const { requireCoreModule } = require('./schoolCoreContracts');
const { toPublicId } = requireCoreModule('MVC/utils/idAdapter');
const { normalizeDateOnly } = require('./finalStatementTimeBandService');
const { formatMarkDisplay } = require('./finalStatementMarksService');

function parseIsoParts(iso) {
  const token = normalizeDateOnly(iso);
  const match = token.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  return { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
}

function lastDayOfMonth(year, month) {
  return new Date(year, month, 0).getDate();
}

function toIsoDate(year, month, day) {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function monthAnchorsForYearMonth(year, month) {
  const lastDay = lastDayOfMonth(year, month);
  return [
    toIsoDate(year, month, 15),
    toIsoDate(year, month, lastDay)
  ];
}

function listSemiMonthlyAnchorDates(startDate = '', endDate = '') {
  const start = normalizeDateOnly(startDate);
  const end = normalizeDateOnly(endDate);
  if (!start || !end || end < start) return [];
  const startParts = parseIsoParts(start);
  const endParts = parseIsoParts(end);
  if (!startParts || !endParts) return [];

  const anchors = [];
  let year = startParts.year;
  let month = startParts.month;
  const endYear = endParts.year;
  const endMonth = endParts.month;

  while (year < endYear || (year === endYear && month <= endMonth)) {
    monthAnchorsForYearMonth(year, month).forEach((anchor) => {
      if (anchor >= start && anchor <= end) anchors.push(anchor);
    });
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }
  return [...new Set(anchors)].sort();
}

function snapSessionDateToAnchor(sessionDate = '') {
  const session = normalizeDateOnly(sessionDate);
  const parts = parseIsoParts(session);
  if (!parts) return '';
  const anchors = monthAnchorsForYearMonth(parts.year, parts.month);
  let best = anchors[0];
  let bestDist = Infinity;
  anchors.forEach((anchor) => {
    const anchorParts = parseIsoParts(anchor);
    if (!anchorParts) return;
    const sessionOrdinal = parts.day;
    const anchorOrdinal = anchorParts.day;
    const dist = Math.abs(sessionOrdinal - anchorOrdinal);
    if (dist < bestDist || (dist === bestDist && anchorOrdinal <= 15)) {
      bestDist = dist;
      best = anchor;
    }
  });
  return best;
}

function formatPercentDisplay(value) {
  if (value === null || value === undefined) return '';
  const n = Number(value);
  if (!Number.isFinite(n)) return '';
  const rounded = Math.round(n * 100) / 100;
  return `${formatMarkDisplay(rounded)}%`;
}

function resolveTemplateList(markRows = [], semiMonthlyTemplateIds = []) {
  const order = (Array.isArray(semiMonthlyTemplateIds) ? semiMonthlyTemplateIds : [])
    .map((id) => toPublicId(id))
    .filter(Boolean);
  const byId = new Map();
  (Array.isArray(markRows) ? markRows : []).forEach((row) => {
    const templateId = toPublicId(row?.templateId);
    if (!templateId || byId.has(templateId)) return;
    byId.set(templateId, {
      templateId,
      templateTitle: String(row?.templateTitle || templateId).trim()
    });
  });
  const templates = [];
  order.forEach((id) => {
    if (byId.has(id)) {
      templates.push(byId.get(id));
      byId.delete(id);
    }
  });
  byId.forEach((row) => templates.push(row));
  return templates;
}

function buildSemiMonthlyMarkGrid({
  markRows = [],
  startDate = '',
  endDate = '',
  semiMonthlyTemplateIds = []
} = {}) {
  const anchorDates = listSemiMonthlyAnchorDates(startDate, endDate);
  const templates = resolveTemplateList(markRows, semiMonthlyTemplateIds);
  const cells = {};
  anchorDates.forEach((anchor) => {
    cells[anchor] = {};
  });

  const buckets = new Map();
  (Array.isArray(markRows) ? markRows : []).forEach((row) => {
    const templateId = toPublicId(row?.templateId);
    const mark = row?.markPercent;
    if (!templateId || mark === null || mark === undefined) return;
    const n = Number(mark);
    if (!Number.isFinite(n)) return;
    const anchor = snapSessionDateToAnchor(row?.sessionDate || row?.evaluationDate);
    if (!anchor || !cells[anchor]) return;
    const key = `${anchor}\0${templateId}`;
    if (!buckets.has(key)) buckets.set(key, { anchor, templateId, values: [] });
    buckets.get(key).values.push(n);
  });

  buckets.forEach(({ anchor, templateId, values }) => {
    if (!values.length) return;
    const sum = values.reduce((acc, v) => acc + v, 0);
    const averagePercent = Math.round((sum / values.length) * 100) / 100;
    cells[anchor][templateId] = {
      averagePercent,
      displayPercent: formatPercentDisplay(averagePercent),
      instanceCount: values.length
    };
  });

  return { anchorDates, templates, cells };
}

module.exports = {
  listSemiMonthlyAnchorDates,
  snapSessionDateToAnchor,
  buildSemiMonthlyMarkGrid,
  formatPercentDisplay
};