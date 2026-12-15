'use strict';

const PERIOD_EVENING = 'EVENING';
const PERIOD_AM = 'AM';
const PERIOD_PM = 'PM';

const DELIVERY_ONLINE = 'ONLINE';
const DELIVERY_IN_PERSON = 'IN_PERSON';

const CLASS_FORMAT_GROUP = 'GROUP';
const CLASS_FORMAT_ONE_ON_ONE = 'ONE_ON_ONE';

const SECTION_OTHER = 'OTHER';

const SCHEDULE_SLOT_DEFINITIONS = Object.freeze([
  { period: PERIOD_AM, delivery: DELIVERY_ONLINE, labelBase: 'AM — Online' },
  { period: PERIOD_AM, delivery: DELIVERY_IN_PERSON, labelBase: 'AM — In person' },
  { period: PERIOD_PM, delivery: DELIVERY_ONLINE, labelBase: 'PM — Online' },
  { period: PERIOD_PM, delivery: DELIVERY_IN_PERSON, labelBase: 'PM — In person' },
  { period: PERIOD_EVENING, delivery: DELIVERY_ONLINE, labelBase: 'Evening — Online' },
  { period: PERIOD_EVENING, delivery: DELIVERY_IN_PERSON, labelBase: 'Evening — In person' }
]);

function buildScheduleSectionOrder() {
  const groupSections = [];
  const oneOnOneSections = [];
  SCHEDULE_SLOT_DEFINITIONS.forEach((slot) => {
    const baseKey = `${slot.period}_${slot.delivery}`;
    groupSections.push({
      sectionKey: `${baseKey}_${CLASS_FORMAT_GROUP}`,
      period: slot.period,
      delivery: slot.delivery,
      classFormat: CLASS_FORMAT_GROUP,
      sectionLabel: slot.labelBase
    });
    oneOnOneSections.push({
      sectionKey: `${baseKey}_${CLASS_FORMAT_ONE_ON_ONE}`,
      period: slot.period,
      delivery: slot.delivery,
      classFormat: CLASS_FORMAT_ONE_ON_ONE,
      sectionLabel: `${slot.labelBase} — 1-On-1`
    });
  });
  groupSections.push({
    sectionKey: `${SECTION_OTHER}_${CLASS_FORMAT_GROUP}`,
    period: null,
    delivery: null,
    classFormat: CLASS_FORMAT_GROUP,
    sectionLabel: 'Other / Unclassified'
  });
  oneOnOneSections.push({
    sectionKey: `${SECTION_OTHER}_${CLASS_FORMAT_ONE_ON_ONE}`,
    period: null,
    delivery: null,
    classFormat: CLASS_FORMAT_ONE_ON_ONE,
    sectionLabel: 'Other / Unclassified — 1-On-1'
  });
  return Object.freeze([...groupSections, ...oneOnOneSections]);
}

const SCHEDULE_SECTION_ORDER = buildScheduleSectionOrder();

function cleanClassName(className = '') {
  return String(className || '').trim();
}

function parsePeriodFromClassName(className = '') {
  const upper = cleanClassName(className).toUpperCase();
  if (!upper) return null;

  const eveningToken = /(?:^|[-_/.\s])EVENING(?:[-_/.\s]|$)/.test(upper);
  const amToken = /(?:^|[-_/.\s])AM(?:[-_/.\s]|$)/.test(upper);
  const pmToken = /(?:^|[-_/.\s])PM(?:[-_/.\s]|$)/.test(upper);

  if (eveningToken && !amToken && !pmToken) return PERIOD_EVENING;
  if (amToken && !pmToken && !eveningToken) return PERIOD_AM;
  if (pmToken && !amToken && !eveningToken) return PERIOD_PM;
  return null;
}

function parseDeliveryFromClassName(className = '') {
  const name = cleanClassName(className);
  if (!name) return null;
  const hasOnline = name.includes('O/');
  const hasInPerson = name.includes('I/');
  if (hasOnline && !hasInPerson) return DELIVERY_ONLINE;
  if (hasInPerson && !hasOnline) return DELIVERY_IN_PERSON;
  return null;
}

function parseClassFormatFromClassName(className = '') {
  const name = cleanClassName(className);
  if (!name) return CLASS_FORMAT_GROUP;
  const hasOneOnOne = /(?:O|I)\/1(?:[-_/]|$)/i.test(name);
  const hasGroup = /(?:O|I)\/G(?:[-_/]|$)/i.test(name);
  if (hasOneOnOne && !hasGroup) return CLASS_FORMAT_ONE_ON_ONE;
  return CLASS_FORMAT_GROUP;
}

function resolveScheduleSectionKey({ period, delivery, classFormat, classified }) {
  const formatToken = classFormat === CLASS_FORMAT_ONE_ON_ONE
    ? CLASS_FORMAT_ONE_ON_ONE
    : CLASS_FORMAT_GROUP;
  if (!classified || !period || !delivery) {
    return `${SECTION_OTHER}_${formatToken}`;
  }
  return `${period}_${delivery}_${formatToken}`;
}

function parseClassScheduleSlotFromClassName(className = '') {
  const period = parsePeriodFromClassName(className);
  const delivery = parseDeliveryFromClassName(className);
  const classFormat = parseClassFormatFromClassName(className);
  const classified = Boolean(period && delivery);
  const sectionKey = resolveScheduleSectionKey({
    period,
    delivery,
    classFormat,
    classified
  });
  return {
    period,
    delivery,
    classFormat,
    sectionKey,
    classified
  };
}

function resolveScheduleSectionKeyForClassName(className = '') {
  return parseClassScheduleSlotFromClassName(className).sectionKey;
}

function escapeRegExp(text = '') {
  return String(text || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function parseEncodedTeacherLabelFromClassName(className = '') {
  const raw = cleanClassName(className);
  if (!raw) return '';
  const match = /[-_](?:AM|PM|EVENING)[-_](?:O|I)\/(?:1|G)-(.+)$/i.exec(raw);
  return match ? String(match[1] || '').trim() : '';
}

function parseEncodedTeacherFirstNameFromClassName(className = '') {
  const label = parseEncodedTeacherLabelFromClassName(className);
  if (!label) return '';
  return label.split(/\s+/)[0] || '';
}

function formatClassListDisplayName(className = '', { teacherFirstNames = [], teacherStripTokens = [] } = {}) {
  const raw = cleanClassName(className);
  if (!raw) return '';

  let name = raw.replace(/^[A-Za-z][A-Za-z0-9]*\//, '');
  name = name.replace(/[-_](?:AM|PM|EVENING)[-_](?:O|I)\/(?:1|G)/gi, '');
  name = name.replace(/(?:^|[-_])(?:AM|PM|EVENING)(?=$|[-_])/gi, '');
  name = name.replace(/(?:^|[-_])(?:O|I)\/(?:1|G)(?=$|[-_])/gi, '');

  const stripTokens = [
    ...(Array.isArray(teacherStripTokens) ? teacherStripTokens : []),
    ...(Array.isArray(teacherFirstNames) ? teacherFirstNames : [])
  ]
    .map((token) => String(token || '').trim())
    .filter(Boolean)
    .sort((a, b) => b.length - a.length);
  const seen = new Set();
  stripTokens.forEach((token) => {
    const key = token.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    name = name.replace(new RegExp(`[-_]?${escapeRegExp(token)}$`, 'i'), '');
  });

  name = name
    .replace(/^[-_/.\s]+|[-_/.\s]+$/g, '')
    .replace(/[-_]{2,}/g, '-')
    .trim();

  return name || raw;
}

function shouldIncludeClassInScheduleSection(row = {}, sectionMeta = {}) {
  const classFormat = String(row?.classFormat || row?.scheduleClassFormat || '').trim() || CLASS_FORMAT_GROUP;
  const sectionFormat = String(sectionMeta?.classFormat || '').trim() || CLASS_FORMAT_GROUP;
  if (classFormat !== sectionFormat) return false;
  const studentCount = Number(row?.studentCount) || 0;
  if (sectionFormat === CLASS_FORMAT_ONE_ON_ONE && studentCount <= 0) return false;
  return true;
}

module.exports = {
  PERIOD_AM,
  PERIOD_PM,
  PERIOD_EVENING,
  DELIVERY_ONLINE,
  DELIVERY_IN_PERSON,
  CLASS_FORMAT_GROUP,
  CLASS_FORMAT_ONE_ON_ONE,
  SECTION_OTHER,
  SCHEDULE_SECTION_ORDER,
  SCHEDULE_SLOT_DEFINITIONS,
  parsePeriodFromClassName,
  parseDeliveryFromClassName,
  parseClassFormatFromClassName,
  parseClassScheduleSlotFromClassName,
  resolveScheduleSectionKeyForClassName,
  parseEncodedTeacherLabelFromClassName,
  parseEncodedTeacherFirstNameFromClassName,
  formatClassListDisplayName,
  shouldIncludeClassInScheduleSection
};