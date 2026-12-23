const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const scriptPath = path.join(__dirname, '../public/scripts/scheduleClassPickerTitleDisplay.js');

let apiPromise;
function getApi() {
  if (!apiPromise) {
    apiPromise = (async () => {
      global.window = global;
      await import(pathToFileURL(scriptPath).href);
      return global.ScheduleClassPickerTitleDisplay;
    })();
  }
  return apiPromise;
}

test('parses EAL/BASIC LITERACY-AM-I/1-ALLA into subject and badges', async () => {
  const api = await getApi();
  const parsed = api.parseScheduleClassPickerTitle('EAL/BASIC LITERACY-AM-I/1-ALLA');
  assert.equal(parsed.displayTitle, 'BASIC LITERACY');
  assert.equal(parsed.teacherName, 'ALLA');
  const view = api.buildClassPickerItemView({
    title: 'EAL/BASIC LITERACY-AM-I/1-ALLA',
    id: 'CLS-2026-8WCQ5',
    programName: 'Basic Literacy · EAL English as an Additional Language'
  });
  assert.deepEqual(
    view.badges.map((row) => row.label),
    ['1-on-1', 'AM', 'In person']
  );
  assert.match(view.badgesHtml, /schedule-class-picker-badges/);
  assert.doesNotMatch(view.badgesHtml, /Rolling/i);
});

test('parses CMP family prefix and group format', async () => {
  const api = await getApi();
  const parsed = api.parseScheduleClassPickerTitle('CMP/READING-PM-O/G-SARA');
  assert.equal(parsed.displayTitle, 'READING');
  assert.equal(parsed.teacherName, 'SARA');
  const labels = parsed.badges.map((row) => row.label);
  assert.ok(labels.includes('CMP'));
  assert.ok(labels.includes('PM'));
  assert.ok(labels.includes('Online'));
  assert.ok(labels.includes('Group'));
});

test('leaves unstructured titles unchanged', async () => {
  const api = await getApi();
  const parsed = api.parseScheduleClassPickerTitle('Fall workshop');
  assert.equal(parsed.displayTitle, 'Fall workshop');
  assert.equal(parsed.badges.length, 0);
});

test('compareScheduleClassPickerItems sorts in person before online then AM PM Evening', async () => {
  const api = await getApi();
  const items = [
    { id: 'pm-online', title: 'EAL/LESSON-PM-O/G-ANN' },
    { id: 'am-inperson', title: 'EAL/LESSON-AM-I/G-BOB' },
    { id: 'eve-online', title: 'EAL/LESSON-EVENING-O/G-CAR' },
    { id: 'pm-inperson', title: 'EAL/LESSON-PM-I/G-DAN' },
    { id: 'eve-inperson', title: 'EAL/LESSON-EVENING-I/G-EVA' },
    { id: 'am-online', title: 'EAL/LESSON-AM-O/G-FAY' }
  ];
  const sorted = items.slice().sort(api.compareScheduleClassPickerItems);
  assert.deepEqual(
    sorted.map((row) => row.id),
    ['am-inperson', 'pm-inperson', 'eve-inperson', 'am-online', 'pm-online', 'eve-online']
  );
});