'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs');

const {
  parseEquilibriumWisdomDocumentXml,
  parseMonthDayToken,
  parseAttributionAndQuote,
  validateParsedRows,
  parseEquilibriumWisdomDocx
} = require('../scripts/maintenance/parseEquilibriumWisdomDocx');

const FIXTURE_TABLE = `
<w:tbl>
  <w:tr>
    <w:tc><w:p><w:r><w:t>Date</w:t></w:r></w:p></w:tc>
    <w:tc><w:p><w:r><w:t>Wisdom of the Day</w:t></w:r></w:p></w:tc>
    <w:tc><w:p><w:r><w:t>Interesting Fact of the Day</w:t></w:r></w:p></w:tc>
  </w:tr>
  <w:tr>
    <w:tc>
      <w:p><w:r><w:t>Monday</w:t></w:r></w:p>
      <w:p><w:r><w:t>Jan 4</w:t></w:r></w:p>
    </w:tc>
    <w:tc>
      <w:p><w:r><w:t>“Tomorrow is a new day.”</w:t></w:r></w:p>
      <w:p><w:r><w:t>— Sample Author</w:t></w:r></w:p>
    </w:tc>
    <w:tc><w:p><w:r><w:t>Ignored fact text.</w:t></w:r></w:p></w:tc>
  </w:tr>
</w:tbl>`;

test('parseMonthDayToken maps abbreviated month to ISO date', () => {
  assert.equal(parseMonthDayToken('Monday Jan 4', 2027), '2027-01-04');
  assert.equal(parseMonthDayToken('Thu Mar 12', 2027), '2027-03-12');
});

test('parseAttributionAndQuote splits quote and attribution paragraphs', () => {
  const parsed = parseAttributionAndQuote([
    '“We know what we are.”',
    '— William Shakespeare'
  ]);
  assert.equal(parsed.quoteText, '“We know what we are.”');
  assert.equal(parsed.attributionName, 'William Shakespeare');
});

test('parseEquilibriumWisdomDocumentXml reads wisdom column and skips facts', () => {
  const xml = `<w:document><w:body>${FIXTURE_TABLE}</w:body></w:document>`;
  const rows = parseEquilibriumWisdomDocumentXml(xml, { year: 2027 });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].dateKey, '2027-01-04');
  assert.equal(rows[0].weekday, 'monday');
  assert.match(rows[0].quoteText, /Tomorrow is a new day/);
  assert.equal(rows[0].attributionName, 'Sample Author');
});

test('validateParsedRows enforces count and duplicate date checks', () => {
  const ok = validateParsedRows([{
    dateKey: '2027-01-04',
    weekday: 'monday',
    quoteText: 'A',
    attributionName: 'B'
  }], { expectedCount: 1 });
  assert.equal(ok.valid, true);

  const bad = validateParsedRows([
    { dateKey: '2027-01-04', quoteText: 'A' },
    { dateKey: '2027-01-04', quoteText: 'B' }
  ], { expectedCount: 2 });
  assert.equal(bad.valid, false);
  assert.ok(bad.issues.some((issue) => /Duplicate date/.test(issue)));
});

test('full DOCX parses 208 weekday wisdom rows when path is provided', { skip: !process.env.EQUILIBRIUM_WISDOM_DOCX_PATH }, () => {
  const docxPath = process.env.EQUILIBRIUM_WISDOM_DOCX_PATH;
  assert.ok(fs.existsSync(docxPath), 'EQUILIBRIUM_WISDOM_DOCX_PATH must exist');
  const rows = parseEquilibriumWisdomDocx(docxPath, { year: 2027 });
  const validation = validateParsedRows(rows);
  assert.equal(validation.valid, true, validation.issues.join('; '));
  assert.equal(rows.length, 208);
  assert.equal(rows[0].dateKey, '2027-01-04');
  assert.equal(rows[rows.length - 1].dateKey, '2027-12-30');
});

test('default downloads DOCX integration when file exists locally', { skip: process.env.CI === 'true' }, () => {
  const docxPath = path.join(
    process.env.USERPROFILE || process.env.HOME || '',
    'Downloads',
    'Equilibrium_School_2027_Wisdom_and_Facts.docx'
  );
  if (!fs.existsSync(docxPath)) return;
  const rows = parseEquilibriumWisdomDocx(docxPath, { year: 2027 });
  const validation = validateParsedRows(rows);
  assert.equal(validation.valid, true, validation.issues.join('; '));
  assert.equal(rows.length, 208);
});