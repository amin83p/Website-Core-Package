'use strict';

const wisdomOfDayPageVisitModel = require('../../models/school/wisdomOfDayPageVisitModel');
const wisdomOfDayReactionService = require('./wisdomOfDayReactionService');
const personDisplayNameService = require('./personDisplayNameService');

const GUEST_VISITOR_LABEL = 'Guest visitor';

async function resolveVisitorDisplayName(user) {
  if (user && typeof user === 'object' && wisdomOfDayReactionService.resolveVoterUserId(user)) {
    return personDisplayNameService.resolveUserDisplayName(user, { fallback: GUEST_VISITOR_LABEL });
  }
  return GUEST_VISITOR_LABEL;
}

async function recordQualifiedVisit({
  entryId,
  orgId,
  dateKey,
  viewSessionId,
  durationMs,
  user,
  ip,
  userAgent = ''
} = {}) {
  await wisdomOfDayReactionService.assertReactionTarget({ entryId, orgId, dateKey });

  const visitorUserId = wisdomOfDayReactionService.resolveVoterUserId(user);
  const ipAddress = String(ip || '').trim();
  if (!visitorUserId && !ipAddress) throw new Error('Could not identify visitor.');

  const visitorDisplayName = await resolveVisitorDisplayName(user);

  const row = await wisdomOfDayPageVisitModel.recordVisit({
    entryId: String(entryId).trim(),
    orgId: String(orgId || '').trim(),
    dateKey: String(dateKey || '').trim(),
    viewSessionId: String(viewSessionId || '').trim(),
    durationMs: Math.max(0, Number(durationMs) || 0),
    visitorUserId: visitorUserId || null,
    ipAddress,
    userAgent,
    visitorDisplayName
  });

  return row;
}

async function getVisitsForStaff(entryId) {
  const id = String(entryId || '').trim();
  if (!id) return [];
  const entries = await wisdomOfDayPageVisitModel.readAllEntries();
  const scoped = wisdomOfDayPageVisitModel.listForEntry(id, entries);
  return scoped
    .map((row) => ({
      visitorName: wisdomOfDayPageVisitModel.sanitizeVoterDisplayName(row.visitorDisplayName) || GUEST_VISITOR_LABEL,
      visitorUserId: row.visitorUserId || null,
      durationMs: Number(row.durationMs) || 0,
      dateKey: row.dateKey || '',
      viewedAt: row.createdAt || null
    }))
    .sort((a, b) => String(b.viewedAt).localeCompare(String(a.viewedAt)));
}

async function getStaffEngagementReport(entryId) {
  const feedback = await wisdomOfDayReactionService.getStaffFeedbackForEntry(entryId);
  const pageVisits = await getVisitsForStaff(entryId);
  return {
    ...feedback,
    pageVisits
  };
}

module.exports = {
  GUEST_VISITOR_LABEL,
  recordQualifiedVisit,
  getVisitsForStaff,
  getStaffEngagementReport
};