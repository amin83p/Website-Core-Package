const { requireCoreModule } = require('./schoolCoreContracts');
const { idsEqual, toPublicId } = requireCoreModule('MVC/utils/idAdapter');
const reportScopePolicy = require('./reportScopePolicy');

function inferAssignmentReportScope(assignment) {
  try {
    return reportScopePolicy.normalizeReportScope(assignment?.reportScope);
  } catch (_) {
    return 'class';
  }
}

function findSessionInList(sessions, sessionId) {
  const cleanSessionId = String(sessionId || '').trim();
  if (!cleanSessionId) return null;
  return (Array.isArray(sessions) ? sessions : [])
    .find((row) => idsEqual(row?.sessionId || row?.id, cleanSessionId)) || null;
}

function resolveSessionRosterPersonIds(sessionOrRoster) {
  const roster = Array.isArray(sessionOrRoster)
    ? sessionOrRoster
    : (Array.isArray(sessionOrRoster?.roster) ? sessionOrRoster.roster : []);
  const seen = new Set();
  const personIds = [];
  roster.forEach((row) => {
    const personId = toPublicId(row?.personId);
    if (!personId || seen.has(personId)) return;
    seen.add(personId);
    personIds.push(personId);
  });
  return personIds;
}

function resolveConfiguredTargetStudentIds(assignment = {}, targetRow = null) {
  if (Array.isArray(targetRow?.targetStudentIds)) {
    return targetRow.targetStudentIds.map((id) => toPublicId(id)).filter(Boolean);
  }
  if (Array.isArray(assignment?.targetStudentIds)) {
    return assignment.targetStudentIds.map((id) => toPublicId(id)).filter(Boolean);
  }
  return null;
}

function resolveReportOptOutStudentIds(assignment = {}, targetRow = null) {
  const merged = [];
  const pushIds = (list) => {
    (Array.isArray(list) ? list : []).forEach((id) => {
      const normalized = toPublicId(id);
      if (!normalized) return;
      if (merged.some((existing) => idsEqual(existing, normalized))) return;
      merged.push(normalized);
    });
  };
  pushIds(targetRow?.reportOptOutStudentIds);
  pushIds(assignment?.reportOptOutStudentIds);
  return merged;
}

function buildStudentIdentityIndex(students = []) {
  const index = new Map();
  for (const student of students) {
    const tokens = [toPublicId(student?.id), toPublicId(student?.personId)].filter(Boolean);
    for (const token of tokens) {
      if (!index.has(token)) index.set(token, new Set());
      for (const alias of tokens) index.get(token).add(alias);
    }
  }
  return index;
}

function expandStudentIdentityTokens(rawId, students = []) {
  const root = toPublicId(rawId);
  if (!root) return [];
  if (students instanceof Map) return [...(students.get(root) || [root])];
  const tokens = new Set([root]);
  (Array.isArray(students) ? students : []).forEach((row) => {
    const recordId = toPublicId(row?.id);
    const personId = toPublicId(row?.personId);
    if (!idsEqual(recordId, root) && !idsEqual(personId, root)) return;
    if (recordId) tokens.add(recordId);
    if (personId) tokens.add(personId);
  });
  return [...tokens];
}

function expandOptOutStudentTokens(optOutIds = [], students = []) {
  const expanded = new Set();
  (Array.isArray(optOutIds) ? optOutIds : []).forEach((id) => {
    expandStudentIdentityTokens(id, students).forEach((token) => expanded.add(token));
  });
  return [...expanded];
}

function studentIdIsOptedOut(studentId, assignment = {}, targetRow = null, students = []) {
  const candidateTokens = expandStudentIdentityTokens(studentId, students);
  if (!candidateTokens.length) return false;
  const optOutTokens = expandOptOutStudentTokens(
    resolveReportOptOutStudentIds(assignment, targetRow),
    students
  );
  return candidateTokens.some((id) => optOutTokens.some((optId) => idsEqual(optId, id)));
}

function filterReportOptOutStudentIds(personIds, assignment = {}, targetRow = null, students = []) {
  const optOut = resolveReportOptOutStudentIds(assignment, targetRow);
  if (!optOut.length) return personIds;
  const optOutTokens = new Set(expandOptOutStudentTokens(optOut, students));
  return (Array.isArray(personIds) ? personIds : []).filter((id) => {
    if (students instanceof Map) {
      return !expandStudentIdentityTokens(id, students).some((token) => optOutTokens.has(token));
    }
    return !optOutTokens.has(toPublicId(id));
  });
}

function mergeReportOptOutStudentIds(row = {}, tokens = []) {
  const incoming = (Array.isArray(tokens) ? tokens : [])
    .map((id) => toPublicId(id))
    .filter(Boolean);
  if (!incoming.length) return { row, added: false };
  const current = Array.isArray(row?.reportOptOutStudentIds)
    ? row.reportOptOutStudentIds.map((id) => toPublicId(id)).filter(Boolean)
    : [];
  const next = [...current];
  let added = false;
  incoming.forEach((token) => {
    if (next.some((existing) => idsEqual(existing, token))) return;
    next.push(token);
    added = true;
  });
  if (!added) return { row, added: false };
  return { row: { ...row, reportOptOutStudentIds: next }, added: true };
}

async function resolveEachStudentTargetPersonIds({
  assignment,
  targetRow = null,
  classData,
  sessions = [],
  session = null,
  sessionRoster = null,
  reqUser,
  resolveEnrollmentPersonIds,
  students = []
} = {}) {
  const reportScope = inferAssignmentReportScope(assignment);
  if (reportScope !== 'each_student') return [];

  const configured = resolveConfiguredTargetStudentIds(assignment, targetRow);
  if (configured !== null) {
    return filterReportOptOutStudentIds(configured, assignment, targetRow, students);
  }

  if (typeof resolveEnrollmentPersonIds === 'function') {
    const enrolled = await resolveEnrollmentPersonIds({ assignment, targetRow, classData, sessions, reqUser });
    return filterReportOptOutStudentIds(enrolled, assignment, targetRow, students);
  }
  return [];
}

async function resolveSelectedStudentTargetPersonIds({
  assignment,
  targetRow = null,
  classStudentSet = new Set(),
  resolveEnrollmentPersonIds,
  students = []
} = {}) {
  const configured = resolveConfiguredTargetStudentIds(assignment, targetRow);
  if (configured !== null) {
    return filterReportOptOutStudentIds(
      configured.filter((id) => classStudentSet.has(id)),
      assignment,
      targetRow,
      students
    );
  }
  if (typeof resolveEnrollmentPersonIds === 'function') {
    const fallback = await resolveEnrollmentPersonIds({ assignment, targetRow });
    const filtered = Array.isArray(fallback) ? fallback.filter((id) => classStudentSet.has(id)) : [];
    return filterReportOptOutStudentIds(filtered, assignment, targetRow, students);
  }
  return [];
}

module.exports = {
  findSessionInList,
  resolveSessionRosterPersonIds,
  resolveConfiguredTargetStudentIds,
  resolveReportOptOutStudentIds,
  buildStudentIdentityIndex,
  expandStudentIdentityTokens,
  expandOptOutStudentTokens,
  studentIdIsOptedOut,
  filterReportOptOutStudentIds,
  mergeReportOptOutStudentIds,
  resolveEachStudentTargetPersonIds,
  resolveSelectedStudentTargetPersonIds,
  inferAssignmentReportScope
};
