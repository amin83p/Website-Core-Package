'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '../../../..');
const PKG = path.join(ROOT, 'packages/school');
const CORE = path.join(ROOT, 'MVC');

const REPLACEMENTS = [
  ['/word-of-the-day', '/wisdom-of-the-day'],
  ['/school/word-of-day', '/school/wisdom-of-day'],
  ['word-of-the-day', 'wisdom-of-the-day'],
  ['word-of-day', 'wisdom-of-day'],
  ['word_of_day', 'wisdom_of_day'],
  ['WordOfTheDay', 'WisdomOfTheDay'],
  ['wordOfTheDay', 'wisdomOfTheDay'],
  ['WordOfDay', 'WisdomOfDay'],
  ['wordOfDay', 'wisdomOfDay'],
  ['WORD_OF_DAY', 'WISDOM_OF_DAY'],
  ['SCHOOL_WORD_OF_DAY', 'SCHOOL_WISDOM_OF_THE_DAY'],
  ['Word of the Day', 'Wisdom of the Day'],
  ['Word of Day', 'Wisdom of Day'],
  ['schoolWordOfDay', 'schoolWisdomOfDay'],
  ['wordOfDay.json', 'wisdomOfDay.json'],
  ['wordOfDayPolicy.json', 'wisdomOfDayPolicy.json'],
  ['wordOfDayDisplaySchedule.json', 'wisdomOfDayDisplaySchedule.json'],
  ['wordOfDayReactions.json', 'wisdomOfDayReactions.json'],
  ['wordOfDayPageVisits.json', 'wisdomOfDayPageVisits.json'],
  ['school.wordOfDay', 'school.wisdomOfDay'],
  ['allocateUniqueWordOfDayId', 'allocateUniqueWisdomOfDayId'],
  ['candidateWordOfDayId', 'candidateWisdomOfDayId'],
  ['445588', '445589'],
  ['SYM_SCHOOL_WORD_OF_DAY_001', 'SYM_SCHOOL_WISDOM_OF_THE_DAY_001'],
  ['wodAi', 'wotdAi'],
  ['WodAi', 'WotdAi'],
  ['wod-ai', 'wotd-ai'],
  ['#wod', '#wotd'],
  ['btnWod', 'btnWotd'],
  ['Wod', 'Wotd'],
  ['wod-', 'wotd-'],
  ['WOD_', 'WOTD_'],
  ['data-wod-', 'data-wotd-'],
  ['.wod-', '.wotd-'],
  ['word_of_day_autofill', 'wisdom_of_day_autofill']
];

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name);
    const st = fs.statSync(full);
    if (st.isDirectory()) {
      if (name === 'node_modules' || name === '.git') continue;
      walk(full, out);
    } else if (/wisdomOfDay|wisdomOfTheDay|wisdom-of-day|WisdomOfDay|seedSchoolWisdom/i.test(full)) {
      out.push(full);
    }
  }
  return out;
}

const extra = [
  path.join(CORE, 'views', 'wisdomOfTheDay.ejs'),
  path.join(PKG, 'scripts', 'maintenance', 'seedSchoolWisdomOfDaySection.js')
];
const targets = [...walk(PKG), ...extra].filter((p) => fs.existsSync(p));

let touched = 0;
for (const file of targets) {
  let text = fs.readFileSync(file, 'utf8');
  let next = text;
  for (const [from, to] of REPLACEMENTS) {
    next = next.split(from).join(to);
  }
  if (next !== text) {
    fs.writeFileSync(file, next, 'utf8');
    touched += 1;
  }
}
console.log(`adapt-wisdom: updated ${touched} files`);