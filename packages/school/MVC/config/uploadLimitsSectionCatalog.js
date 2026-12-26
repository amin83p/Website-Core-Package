'use strict';

const UPLOAD_LIMIT_SECTIONS = Object.freeze([
  Object.freeze({
    key: 'wordOfDayPhoto',
    title: 'Word of Day — photo',
    description: 'Illustration image for a Word of Day entry.',
    notes: 'Applies to photo uploads on the Word of Day form (2 MB hard cap in controller).',
    defaultMaxMb: 2,
    minMb: 1,
    adminMaxMb: 2,
    order: 5
  }),
  Object.freeze({
    key: 'wordOfDayAudio',
    title: 'Word of Day — audio',
    description: 'Pronunciation audio clip for a Word of Day entry.',
    notes: 'Applies to audio uploads on the Word of Day form (3 MB hard cap in controller).',
    defaultMaxMb: 3,
    minMb: 1,
    adminMaxMb: 3,
    order: 6
  }),
  Object.freeze({
    key: 'wisdomOfDayPhoto',
    title: 'Wisdom of Day — photo',
    description: 'Illustration image for a Wisdom of Day entry.',
    notes: 'Applies to photo uploads on the Wisdom of Day form.',
    defaultMaxMb: 2,
    minMb: 1,
    adminMaxMb: 2,
    order: 7
  }),
  Object.freeze({
    key: 'wisdomOfDayAudio',
    title: 'Wisdom of Day — audio',
    description: 'Attached audio for a Wisdom of Day entry.',
    notes: 'Applies to audio uploads on the Wisdom of Day form.',
    defaultMaxMb: 3,
    minMb: 1,
    adminMaxMb: 3,
    order: 8
  }),
  Object.freeze({
    key: 'payItForwardPhoto',
    title: 'Pay It Forward — photo',
    description: 'Photo attached to a Pay It Forward entry.',
    notes: 'Applies to photo uploads on the Pay It Forward form (1 MB hard cap in controller).',
    defaultMaxMb: 1,
    minMb: 1,
    adminMaxMb: 1,
    order: 8
  }),
  Object.freeze({
    key: 'payItForwardAudio',
    title: 'Pay It Forward — audio',
    description: 'Audio clip attached to a Pay It Forward entry.',
    notes: 'Ceiling for Pay It Forward audio uploads; gallery settings cannot exceed this per file at upload time.',
    defaultMaxMb: 2,
    minMb: 1,
    adminMaxMb: 50,
    order: 9
  }),
  Object.freeze({
    key: 'swagImage',
    title: 'School Swag — product image',
    description: 'Product photos attached to school swag catalog items.',
    notes: 'Applies to image uploads on the School Swag form.',
    defaultMaxMb: 5,
    minMb: 1,
    adminMaxMb: 20,
    order: 9
  }),
  Object.freeze({
    key: 'bookPdf',
    title: 'Library — book PDF',
    description: 'Digital PDF attached to books in the school library catalog.',
    notes: 'Used when staff upload a book PDF on the book form. Can exceed the general app upload limit.',
    defaultMaxMb: 200,
    minMb: 1,
    adminMaxMb: 500,
    order: 10
  })
]);

function listUploadLimitSections() {
  return UPLOAD_LIMIT_SECTIONS
    .map((row) => ({ ...row }))
    .sort((left, right) => Number(left.order || 0) - Number(right.order || 0));
}

function getUploadLimitSection(key) {
  const token = String(key || '').trim();
  return listUploadLimitSections().find((row) => row.key === token) || null;
}

function listUploadLimitSectionKeys() {
  return listUploadLimitSections().map((row) => row.key);
}

module.exports = {
  UPLOAD_LIMIT_SECTIONS,
  listUploadLimitSections,
  getUploadLimitSection,
  listUploadLimitSectionKeys
};
