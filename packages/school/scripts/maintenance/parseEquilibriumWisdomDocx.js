'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const MONTH_ABBR = Object.freeze({
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12
});

const WEEKDAY_NAMES = new Set(['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']);
const EXPECTED_ROW_COUNT = 208;

function decodeXmlText(value) {
  return String(value || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractParagraphTexts(cellXml) {
  const paragraphs = [];
  const paraRe = /<w:p[\s>][\s\S]*?<\/w:p>/g;
  let match;
  while ((match = paraRe.exec(cellXml)) !== null) {
    const textRe = /<w:t[^>]*>([\s\S]*?)<\/w:t>/g;
    let textMatch;
    let chunks = [];
    while ((textMatch = textRe.exec(match[0])) !== null) {
      chunks.push(decodeXmlText(textMatch[1]));
    }
    const joined = chunks.join('').replace(/\s+/g, ' ').trim();
    if (joined) paragraphs.push(joined);
  }
  if (!paragraphs.length) {
    const textRe = /<w:t[^>]*>([\s\S]*?)<\/w:t>/g;
    let textMatch;
    const chunks = [];
    while ((textMatch = textRe.exec(cellXml)) !== null) {
      chunks.push(decodeXmlText(textMatch[1]));
    }
    const joined = chunks.join('').replace(/\s+/g, ' ').trim();
    if (joined) paragraphs.push(joined);
  }
  return paragraphs;
}

function splitTableRows(tableXml) {
  const rows = [];
  const rowRe = /<w:tr[\s>][\s\S]*?<\/w:tr>/g;
  let match;
  while ((match = rowRe.exec(tableXml)) !== null) {
    rows.push(match[0]);
  }
  return rows;
}

function splitRowCells(rowXml) {
  const cells = [];
  const cellRe = /<w:tc[\s>][\s\S]*?<\/w:tc>/g;
  let match;
  while ((match = cellRe.exec(rowXml)) !== null) {
    cells.push(match[0]);
  }
  return cells;
}

function parseMonthDayToken(text, year) {
  const token = String(text || '').replace(/\s+/g, ' ');
  const match = token.match(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\.?\s+(\d{1,2})\b/i);
  if (!match) return null;
  const month = MONTH_ABBR[match[1].toLowerCase().slice(0, 3)];
  const day = Number(match[2]);
  if (!month || !Number.isInteger(day) || day < 1 || day > 31) return null;
  const monthPad = String(month).padStart(2, '0');
  const dayPad = String(day).padStart(2, '0');
  return `${year}-${monthPad}-${dayPad}`;
}

function extractWeekdayLabel(text) {
  const lower = String(text || '').toLowerCase();
  for (const name of WEEKDAY_NAMES) {
    if (lower.includes(name)) return name;
  }
  return '';
}

function parseAttributionAndQuote(paragraphs) {
  const list = Array.isArray(paragraphs) ? paragraphs.filter(Boolean) : [];
  if (!list.length) return { quoteText: '', attributionName: '' };

  let attributionIndex = -1;
  for (let i = list.length - 1; i >= 0; i -= 1) {
    if (/^[—–-]\s*.+/.test(list[i])) {
      attributionIndex = i;
      break;
    }
  }

  if (attributionIndex >= 0) {
    const attributionName = list[attributionIndex].replace(/^[—–-]\s*/, '').trim();
    const quoteParts = list.slice(0, attributionIndex);
    let quoteText = quoteParts.join(' ').trim();
    if (!quoteText && attributionIndex === 0) {
      const split = list[0].split(/\s+[—–-]\s+/);
      if (split.length >= 2) {
        quoteText = split[0].trim();
        return {
          quoteText,
          attributionName: split.slice(1).join(' — ').trim() || attributionName
        };
      }
    }
    return { quoteText, attributionName };
  }

  const inline = list.join(' ');
  const inlineMatch = inline.match(/^(.+?)\s+[—–-]\s+(.+)$/);
  if (inlineMatch) {
    return {
      quoteText: inlineMatch[1].trim(),
      attributionName: inlineMatch[2].trim()
    };
  }
  return { quoteText: inline.trim(), attributionName: '' };
}

function isHeaderRow(cells) {
  if (cells.length < 2) return false;
  const col0 = extractParagraphTexts(cells[0]).join(' ').toLowerCase();
  const col1 = extractParagraphTexts(cells[1]).join(' ').toLowerCase();
  return col0.includes('date') && col1.includes('wisdom');
}

function readDocxDocumentXml(docxPath) {
  const absPath = path.resolve(docxPath);
  if (!fs.existsSync(absPath)) {
    throw new Error(`DOCX file not found: ${absPath}`);
  }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'equilibrium-wisdom-docx-'));
  const zipPath = path.join(tmp, 'archive.zip');
  const outDir = path.join(tmp, 'unzipped');
  try {
    fs.copyFileSync(absPath, zipPath);
    fs.mkdirSync(outDir, { recursive: true });
    if (process.platform === 'win32') {
      const ps = `Expand-Archive -LiteralPath '${zipPath.replace(/'/g, "''")}' -DestinationPath '${outDir.replace(/'/g, "''")}' -Force`;
      execFileSync('powershell', ['-NoProfile', '-Command', ps], { stdio: 'pipe' });
    } else {
      execFileSync('unzip', ['-q', zipPath, '-d', outDir], { stdio: 'pipe' });
    }
    const xmlPath = path.join(outDir, 'word', 'document.xml');
    if (!fs.existsSync(xmlPath)) {
      throw new Error('word/document.xml missing inside DOCX archive.');
    }
    return fs.readFileSync(xmlPath, 'utf8');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

function parseEquilibriumWisdomDocumentXml(xml, options = {}) {
  const year = Number(options.year) || 2027;
  const source = String(xml || '');
  const tables = [];
  const tblRe = /<w:tbl[\s>][\s\S]*?<\/w:tbl>/g;
  let tblMatch;
  while ((tblMatch = tblRe.exec(source)) !== null) {
    tables.push(tblMatch[0]);
  }

  const rows = [];
  tables.forEach((tableXml) => {
    const tableRows = splitTableRows(tableXml);
    tableRows.forEach((rowXml) => {
      const cells = splitRowCells(rowXml);
      if (cells.length < 2) return;
      if (isHeaderRow(cells)) return;

      const dateCellText = extractParagraphTexts(cells[0]).join(' ');
      const dateKey = parseMonthDayToken(dateCellText, year);
      if (!dateKey) return;

      const wisdomParagraphs = extractParagraphTexts(cells[1]);
      const { quoteText, attributionName } = parseAttributionAndQuote(wisdomParagraphs);
      if (!quoteText) return;

      rows.push({
        dateKey,
        weekday: extractWeekdayLabel(dateCellText),
        quoteText,
        attributionName
      });
    });
  });

  rows.sort((a, b) => a.dateKey.localeCompare(b.dateKey));
  return rows;
}

function validateParsedRows(rows, options = {}) {
  const list = Array.isArray(rows) ? rows : [];
  const expectedCount = Number(options.expectedCount) || EXPECTED_ROW_COUNT;
  const issues = [];
  const dateCounts = new Map();

  list.forEach((row) => {
    const key = row?.dateKey;
    if (!key) {
      issues.push('Row missing dateKey.');
      return;
    }
    dateCounts.set(key, (dateCounts.get(key) || 0) + 1);
    if (!row.quoteText) issues.push(`Missing quote on ${key}.`);
    const weekday = String(row.weekday || '').toLowerCase();
    if (weekday && !['monday', 'tuesday', 'wednesday', 'thursday'].includes(weekday)) {
      issues.push(`Unexpected weekday "${row.weekday}" on ${key}.`);
    }
  });

  [...dateCounts.entries()].forEach(([dateKey, count]) => {
    if (count > 1) issues.push(`Duplicate date ${dateKey} (${count} rows).`);
  });

  if (list.length !== expectedCount) {
    issues.push(`Expected ${expectedCount} wisdom rows but parsed ${list.length}.`);
  }

  return {
    valid: issues.length === 0,
    issues,
    count: list.length,
    uniqueDates: dateCounts.size
  };
}

function parseEquilibriumWisdomDocx(docxPath, options = {}) {
  const xml = readDocxDocumentXml(docxPath);
  return parseEquilibriumWisdomDocumentXml(xml, options);
}

module.exports = {
  EXPECTED_ROW_COUNT,
  MONTH_ABBR,
  decodeXmlText,
  readDocxDocumentXml,
  parseEquilibriumWisdomDocumentXml,
  parseEquilibriumWisdomDocx,
  validateParsedRows,
  parseMonthDayToken,
  parseAttributionAndQuote
};