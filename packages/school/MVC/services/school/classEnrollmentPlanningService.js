'use strict';

const PLANNING_STATUS = 'planning';

const NON_ROSTER_STATUSES = Object.freeze([
  PLANNING_STATUS,
  'draft',
  'to_be_confirmed',
  'waiting_list',
  'error',
  'void'
]);

const EXCLUDE_FROM_OVERLAP_STATUSES = new Set([
  PLANNING_STATUS,
  'draft'
]);

function normalizeStatus(value) {
  return String(value || '').trim().toLowerCase();
}

function isPlanningStatus(value) {
  return normalizeStatus(value) === PLANNING_STATUS;
}

/**
 * Skip overlap/reentry/cycle/prereq/alignment on create or update only (not approve).
 */
function shouldSkipEnrollmentGuards({ status, mode = 'create' } = {}) {
  const token = normalizeStatus(status);
  if (token !== PLANNING_STATUS) return false;
  const normalizedMode = String(mode || '').trim().toLowerCase();
  return normalizedMode === 'create' || normalizedMode === 'update';
}

function nonRosterStatuses() {
  return NON_ROSTER_STATUSES;
}

function excludeFromOverlapStatuses() {
  return EXCLUDE_FROM_OVERLAP_STATUSES;
}

function isExcludedFromOverlapBlocking(status) {
  return EXCLUDE_FROM_OVERLAP_STATUSES.has(normalizeStatus(status));
}

module.exports = {
  PLANNING_STATUS,
  isPlanningStatus,
  shouldSkipEnrollmentGuards,
  nonRosterStatuses,
  excludeFromOverlapStatuses,
  isExcludedFromOverlapBlocking
};