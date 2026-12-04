'use strict';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function normalizeText(value) {
  return String(value || '').trim();
}

function isValidTimelineDate(value) {
  const text = normalizeText(value);
  return DATE_RE.test(text);
}

function sortTimelineEvents(events) {
  return [...(Array.isArray(events) ? events : [])].sort((a, b) => {
    const dateCmp = String(a?.date || '').localeCompare(String(b?.date || ''));
    if (dateCmp !== 0) return dateCmp;
    return String(a?.type || '').localeCompare(String(b?.type || ''))
      || String(a?.label || '').localeCompare(String(b?.label || ''))
      || String(a?.id || '').localeCompare(String(b?.id || ''));
  });
}

function timelineEventEndDate(row) {
  const endDate = normalizeText(row?.endDate);
  if (isValidTimelineDate(endDate)) return endDate;
  return '';
}

function collectTimelineEventDates(row) {
  const bag = [];
  const start = normalizeText(row?.date);
  if (isValidTimelineDate(start)) bag.push(start);
  const end = timelineEventEndDate(row);
  if (end && end !== start) bag.push(end);
  return bag;
}

function computeTimelineDateRange(events) {
  const dates = [];
  (Array.isArray(events) ? events : []).forEach((row) => {
    collectTimelineEventDates(row).forEach((d) => dates.push(d));
  });
  dates.sort();
  if (!dates.length) {
    return { minDate: '', maxDate: '' };
  }
  return { minDate: dates[0], maxDate: dates[dates.length - 1] };
}

function normalizeTimelineSources(sources, allowedKeys) {
  const keys = Array.isArray(allowedKeys) ? allowedKeys : [];
  const raw = Array.isArray(sources) ? sources : [];
  const picked = new Set();
  raw.forEach((row) => {
    const key = normalizeText(row).toLowerCase();
    if (keys.includes(key)) picked.add(key);
  });
  if (!picked.size) return [...keys];
  return keys.filter((key) => picked.has(key));
}

function parseTimelineLoadQuery(query, allowedKeys) {
  const q = query && typeof query === 'object' ? query : {};
  let sourceList = [];
  if (Array.isArray(q.sources)) {
    sourceList = q.sources;
  } else if (typeof q.sources === 'string' && q.sources.trim()) {
    sourceList = q.sources.split(',').map((part) => part.trim()).filter(Boolean);
  }
  const startDate = isValidTimelineDate(q.startDate) ? normalizeText(q.startDate) : '';
  const endDate = isValidTimelineDate(q.endDate) ? normalizeText(q.endDate) : '';
  return {
    sources: normalizeTimelineSources(sourceList, allowedKeys),
    startDate,
    endDate
  };
}

function timelineSpanOverlapsFilter(row, rangeStart, rangeEnd) {
  const spanStart = normalizeText(row?.date);
  const spanEnd = timelineEventEndDate(row) || spanStart;
  if (!isValidTimelineDate(spanStart)) return false;
  const effectiveEnd = isValidTimelineDate(spanEnd) ? spanEnd : spanStart;
  if (rangeStart && effectiveEnd < rangeStart) return false;
  if (rangeEnd && spanStart > rangeEnd) return false;
  return true;
}

function filterTimelineEventsByDateRange(events, startDate, endDate) {
  const start = isValidTimelineDate(startDate) ? normalizeText(startDate) : '';
  const end = isValidTimelineDate(endDate) ? normalizeText(endDate) : '';
  if (!start && !end) return [...(Array.isArray(events) ? events : [])];
  return (Array.isArray(events) ? events : []).filter((row) => {
    if (normalizeText(row?.display).toLowerCase() === 'span') {
      return timelineSpanOverlapsFilter(row, start, end);
    }
    const date = normalizeText(row?.date);
    if (!isValidTimelineDate(date)) return false;
    if (start && date < start) return false;
    if (end && date > end) return false;
    return true;
  });
}

function filterTimelineEventsBySources(events, sourceList, allowedKeys) {
  const picked = new Set(normalizeTimelineSources(sourceList, allowedKeys));
  return (Array.isArray(events) ? events : []).filter((row) => {
    const source = normalizeText(row?.source).toLowerCase();
    return picked.has(source);
  });
}

function countEventsBySource(events, allowedKeys, resolveSource) {
  const keys = Array.isArray(allowedKeys) ? allowedKeys : [];
  const resolveFn = typeof resolveSource === 'function' ? resolveSource : (type) => normalizeText(type).toLowerCase();
  const counts = {};
  keys.forEach((key) => {
    counts[key] = 0;
  });
  (Array.isArray(events) ? events : []).forEach((row) => {
    const source = normalizeText(row?.source) || resolveFn(row?.type);
    if (Object.prototype.hasOwnProperty.call(counts, source)) {
      counts[source] += 1;
    }
  });
  return counts;
}

function buildSourceCatalog(allowedKeys, labelsByKey) {
  const keys = Array.isArray(allowedKeys) ? allowedKeys : [];
  const labels = labelsByKey && typeof labelsByKey === 'object' ? labelsByKey : {};
  return keys.map((key) => ({
    key,
    label: labels[key] || key
  }));
}

module.exports = {
  isValidTimelineDate,
  sortTimelineEvents,
  computeTimelineDateRange,
  normalizeTimelineSources,
  parseTimelineLoadQuery,
  timelineSpanOverlapsFilter,
  filterTimelineEventsByDateRange,
  filterTimelineEventsBySources,
  countEventsBySource,
  buildSourceCatalog,
  timelineEventEndDate
};