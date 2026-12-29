'use strict';

const TIME_BAND = Object.freeze({
  MORNING: 'morning',
  AFTERNOON: 'afternoon',
  EVENING: 'evening',
  UNKNOWN: 'unknown'
});

const BAND_LABELS = Object.freeze({
  [TIME_BAND.MORNING]: 'Morning',
  [TIME_BAND.AFTERNOON]: 'Afternoon',
  [TIME_BAND.EVENING]: 'Evening',
  [TIME_BAND.UNKNOWN]: 'Unknown'
});

const ORDERED_BANDS = Object.freeze([
  TIME_BAND.MORNING,
  TIME_BAND.AFTERNOON,
  TIME_BAND.EVENING
]);

function classifyTimeBand(classTitle = '') {
  const text = String(classTitle || '').trim();
  if (!text) return TIME_BAND.UNKNOWN;
  if (/\bEVENING\b/i.test(text)) return TIME_BAND.EVENING;
  if (/\bAM\b/i.test(text) || /\bA\.M\.?\b/i.test(text)) return TIME_BAND.MORNING;
  if (/\bPM\b/i.test(text) || /\bP\.M\.?\b/i.test(text)) return TIME_BAND.AFTERNOON;
  return TIME_BAND.UNKNOWN;
}

function normalizeDateOnly(value = '') {
  return String(value || '').trim().slice(0, 10);
}

function periodsOverlap(a = {}, b = {}) {
  const aStart = normalizeDateOnly(a.startDate);
  const aEnd = normalizeDateOnly(a.endDate || a.startDate);
  const bStart = normalizeDateOnly(b.startDate);
  const bEnd = normalizeDateOnly(b.endDate || b.startDate);
  if (!aStart || !aEnd || !bStart || !bEnd) return false;
  return aStart <= bEnd && bStart <= aEnd;
}

function assertNonOverlappingPeriods(periods = []) {
  const rows = (Array.isArray(periods) ? periods : [])
    .map((row) => ({
      ...row,
      startDate: normalizeDateOnly(row?.startDate),
      endDate: normalizeDateOnly(row?.endDate || row?.startDate)
    }))
    .filter((row) => row.startDate && row.endDate)
    .sort((left, right) => left.startDate.localeCompare(right.startDate));

  for (let index = 1; index < rows.length; index += 1) {
    const prev = rows[index - 1];
    const next = rows[index];
    if (periodsOverlap(prev, next)) {
      const error = new Error(
        `Enrollment periods overlap for this time band (${prev.classTitle || prev.id || 'period'} and ${next.classTitle || next.id || 'period'}).`
      );
      error.statusCode = 400;
      throw error;
    }
  }
  return rows;
}

function summarizeBand(band, periods = []) {
  const normalizedBand = String(band || '').trim() || TIME_BAND.UNKNOWN;
  const rows = (Array.isArray(periods) ? periods : []).map((row) => ({
    ...row,
    startDate: normalizeDateOnly(row?.startDate),
    endDate: normalizeDateOnly(row?.endDate || row?.startDate)
  }));
  const warnings = [];
  if (normalizedBand === TIME_BAND.UNKNOWN) {
    warnings.push('One or more selected classes could not be classified as Morning, Afternoon, or Evening from the class title.');
  }

  const dated = rows.filter((row) => row.startDate && row.endDate);
  let startDate = '';
  let endDate = '';
  if (dated.length) {
    startDate = dated.reduce((min, row) => (row.startDate < min ? row.startDate : min), dated[0].startDate);
    endDate = dated.reduce((max, row) => (row.endDate > max ? row.endDate : max), dated[0].endDate);
  }

  const enrollmentIds = rows.map((row) => String(row?.id || row?.enrollmentId || '').trim()).filter(Boolean);
  const classIds = [...new Set(rows.map((row) => String(row?.classId || '').trim()).filter(Boolean))];

  return {
    band: normalizedBand,
    bandLabel: BAND_LABELS[normalizedBand] || normalizedBand,
    enrollmentCount: rows.length,
    startDate,
    endDate,
    enrollmentIds,
    classIds,
    enrollments: rows,
    warnings
  };
}

function computeOverallDateSpan(bands = []) {
  const starts = [];
  const ends = [];
  (Array.isArray(bands) ? bands : []).forEach((band) => {
    if (band?.startDate) starts.push(band.startDate);
    if (band?.endDate) ends.push(band.endDate);
  });
  return {
    startDate: starts.length ? starts.reduce((min, value) => (value < min ? value : min)) : '',
    endDate: ends.length ? ends.reduce((max, value) => (value > max ? value : max)) : ''
  };
}

function groupPeriodsByBand(periods = []) {
  const buckets = new Map();
  (Array.isArray(periods) ? periods : []).forEach((period) => {
    const band = classifyTimeBand(period?.classTitle);
    if (!buckets.has(band)) buckets.set(band, []);
    buckets.get(band).push({ ...period, timeBand: band });
  });
  return buckets;
}

module.exports = {
  TIME_BAND,
  BAND_LABELS,
  ORDERED_BANDS,
  classifyTimeBand,
  assertNonOverlappingPeriods,
  summarizeBand,
  groupPeriodsByBand,
  normalizeDateOnly,
  computeOverallDateSpan
};