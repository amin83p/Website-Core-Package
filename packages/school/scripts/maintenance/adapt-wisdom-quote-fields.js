'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '../../../..');
const PKG = path.join(ROOT, 'packages/school');

const REPLACEMENTS = [
  ['normalizeWordKey', 'normalizeQuoteKey'],
  ['entry?.word', 'entry?.quoteText'],
  ['row?.word', 'row?.quoteText'],
  ['entry.word', 'entry.quoteText'],
  ['row.word', 'row.quoteText'],
  ['duplicate?.word', 'duplicate?.quoteText'],
  ['duplicate.word', 'duplicate.quoteText'],
  ['payload?.word', 'payload?.quoteText'],
  ['proposal.word', 'proposal.quoteText'],
  ['filters.word', 'filters.quoteText'],
  ['qs(\'wotdWord\')', 'qs(\'wotdQuoteText\')'],
  ['id="wotdWord"', 'id="wotdQuoteText"'],
  ['name="word"', 'name="quoteText"'],
  ['entry?.meaning', 'entry?.contextNote'],
  ['row?.meaning', 'row?.contextNote'],
  ['entry.meaning', 'entry.contextNote'],
  ['findDuplicateWord', 'findDuplicateQuote'],
  ['check-duplicate', 'check-duplicate-quote'],
  ['checkDuplicateWord', 'checkDuplicateQuote']
];

function walk(dir, out = []) {
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name);
    const st = fs.statSync(full);
    if (st.isDirectory()) {
      if (name === 'node_modules') continue;
      walk(full, out);
    } else if (/wisdomOfDay|wisdomOfTheDay|wisdom-of-day/i.test(full)) {
      out.push(full);
    }
  }
  return out;
}

const files = [
  ...walk(PKG),
  path.join(ROOT, 'MVC', 'views', 'wisdomOfTheDay.ejs')
].filter((p) => fs.existsSync(p));

let n = 0;
for (const file of files) {
  const before = fs.readFileSync(file, 'utf8');
  let next = before;
  for (const [a, b] of REPLACEMENTS) next = next.split(a).join(b);
  if (next !== before) {
    fs.writeFileSync(file, next, 'utf8');
    n += 1;
  }
}
console.log(`wisdom quote fields: ${n} files updated`);