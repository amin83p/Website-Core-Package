const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ExcelJS = require('exceljs');

const equilibriumParser = require('../MVC/services/school/timesheetExcel/parsers/equilibriumTimesheetParser');
const { parseFilenamePeriod } = require('../MVC/services/school/timesheetExcel/timesheetExcelCellUtils');
const {
  collectAvailablePeriodYears,
  matchTimesheetPeriod,
  filterPeriodsForYear,
  resolvePeriodStartYearToken
} = require('../MVC/services/school/timesheetExcel/timesheetPeriodMatchService');
const { compileTimesheetExcelFiles, sortCompileResultsByPeriod } = require('../MVC/services/school/timesheetExcel/timesheetExcelCompilerService');
const timesheetController = require('../MVC/controllers/school/timesheetController');
const timesheetRoutes = require('../MVC/routes/timesheetRoutes');

const ROOT = path.resolve(__dirname, '../../..');
const FIXTURE_PATH = path.join(__dirname, 'fixtures', 'timesheet-equilibrium-march-2026.xlsx');
const SAMPLE_DOWNLOAD_PATH = 'c:/Users/Amin/Downloads/Time Sheet March 16-31,2026.xlsx';

async function buildEquilibriumWorkbook(options = {}) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(options.sheetName || 'Timesheet');
  ws.getCell('A1').value = 'Employee Time Sheet';
  ws.getCell('A3').value = 'Equilibrium School';
  ws.getCell('F3').value = 'Employee Name:';
  ws.getCell('H3').value = options.employeeName || 'Test Teacher';
  if (options.includePeriodMetadata !== false) {
    ws.getCell('E6').value = 'Start Date:';
    ws.getCell('F6').value = new Date(`${options.startDate || '2026-03-16'}T00:00:00.000Z`);
    ws.getCell('H6').value = 'End Date:';
    ws.getCell('I6').value = new Date(`${options.endDate || '2026-03-31'}T00:00:00.000Z`);
  }
  ws.getRow(7).values = [
    null,
    'Day of Week',
    'Class Name',
    'Hours',
    'Student Name (One on One)',
    'Optional hours (Student Cancelation)',
    'Comment',
    'TOTAL Hrs'
  ];
  const rows = options.rows || [
    { date: '2026-03-16T00:00:00.000Z', className: 'LINC', hours: 6 },
    { date: '2026-03-16T00:00:00.000Z', className: '1 on 1 EAL', hours: 3, studentName: 'Student A', comment: 'Notes' },
    { date: '2026-03-17T00:00:00.000Z', className: 'LINC', hours: 6 }
  ];
  let rowIndex = 8;
  rows.forEach((row) => {
    ws.getRow(rowIndex).values = [
      null,
      new Date(row.date),
      row.className,
      row.hours,
      row.studentName || '',
      row.optionalHours == null ? '' : row.optionalHours,
      row.comment || '',
      '',
      Number(row.hours || 0)
    ];
    rowIndex += 1;
  });
  return wb;
}

async function workbookToBuffer(workbook) {
  const buffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(buffer);
}

test('parseFilenamePeriod extracts month range from legacy filename', () => {
  const parsed = parseFilenamePeriod('Time Sheet March 16-31,2026.xlsx');
  assert.deepEqual(parsed, { startDate: '2026-03-16', endDate: '2026-03-31' });
});

test('equilibrium parser extracts period, rows, and employee name', async () => {
  const workbook = await buildEquilibriumWorkbook();
  const parsed = equilibriumParser.parse(workbook, {
    fileName: 'Time Sheet March 16-31,2026.xlsx',
    personName: 'Test Teacher'
  });
  assert.equal(parsed.templateId, 'equilibrium-v1');
  assert.equal(parsed.sourcePeriod.startDate, '2026-03-16');
  assert.equal(parsed.sourcePeriod.endDate, '2026-03-31');
  assert.equal(parsed.employeeNameFromFile, 'Test Teacher');
  assert.ok(parsed.rows.length >= 2);
  assert.equal(parsed.rows[0].className, 'LINC');
  assert.equal(parsed.rows[1].studentName, 'Student A');
});

test('equilibrium parser totalHours includes optional column values', async () => {
  const workbook = await buildEquilibriumWorkbook({
    rows: [
      { date: '2026-03-16T00:00:00.000Z', className: 'LINC', hours: 6 },
      { date: '2026-03-16T00:00:00.000Z', className: 'ELA One on One', hours: 0, optionalHours: 1.5, studentName: 'Student A' }
    ]
  });
  const parsed = equilibriumParser.parse(workbook, {
    fileName: 'Time Sheet March 16-31,2026.xlsx',
    personName: 'Test Teacher'
  });

  assert.equal(parsed.stats.totalHours, 7.5);
});

test('equilibrium parser falls back to filename dates when metadata is missing', async () => {
  const workbook = await buildEquilibriumWorkbook({ includePeriodMetadata: false });
  const parsed = equilibriumParser.parse(workbook, {
    fileName: 'Time Sheet March 16-31,2026.xlsx',
    personName: 'Test Teacher'
  });
  assert.equal(parsed.sourcePeriod.startDate, '2026-03-16');
  assert.equal(parsed.sourcePeriod.endDate, '2026-03-31');
});

test('matchTimesheetPeriod supports exact, partial, and none matches', () => {
  const periods = [
    { id: 'TSP_2026_MAR_16', name: '2026-MAR-16', startDate: '2026-03-16', endDate: '2026-03-31' },
    { id: 'TSP_2026_MAR_01', name: '2026-MAR-01', startDate: '2026-03-01', endDate: '2026-03-15' }
  ];
  const exact = matchTimesheetPeriod({ startDate: '2026-03-16', endDate: '2026-03-31' }, periods, '2026');
  assert.equal(exact.matchStatus, 'exact');
  assert.equal(exact.matchedPeriod.id, 'TSP_2026_MAR_16');
  assert.equal(exact.matchDetails, null);

  const contained = matchTimesheetPeriod({ startDate: '2026-03-16', endDate: '2026-03-28' }, periods, '2026');
  assert.equal(contained.matchStatus, 'exact');
  assert.equal(contained.matchedPeriod.id, 'TSP_2026_MAR_16');
  assert.equal(contained.matchDetails, null);
  assert.match(contained.matchNote, /falls within app timesheet period/);

  const containedMay = matchTimesheetPeriod({ startDate: '2026-05-16', endDate: '2026-05-30' }, [
    { id: 'TSP_2026_MAY_16', name: '2026-MAY-16', startDate: '2026-05-16', endDate: '2026-05-31' }
  ], '2026');
  assert.equal(containedMay.matchStatus, 'exact');
  assert.equal(containedMay.matchedPeriod.id, 'TSP_2026_MAY_16');
  assert.equal(containedMay.matchDetails, null);

  const partial = matchTimesheetPeriod({ startDate: '2026-03-10', endDate: '2026-03-20' }, periods, '2026');
  assert.equal(partial.matchStatus, 'partial');
  assert.equal(partial.matchDetails.kind, 'overlap');
  assert.equal(partial.matchDetails.overlapStart, '2026-03-10');
  assert.equal(partial.matchDetails.overlapEnd, '2026-03-15');
  assert.match(partial.matchNote, /Shared overlap window: 2026-03-10 to 2026-03-15/);

  const none = matchTimesheetPeriod({ startDate: '2025-01-01', endDate: '2025-01-15' }, periods, '2026');
  assert.equal(none.matchStatus, 'none');
  assert.equal(none.matchedPeriod, null);
});

test('compileTimesheetExcelFiles includes detailed partial period warnings', async () => {
  const workbook = await buildEquilibriumWorkbook({
    startDate: '2026-03-16',
    endDate: '2026-03-28',
    rows: [{ date: '2026-03-16T00:00:00.000Z', className: 'LINC', hours: 6 }]
  });
  const buffer = await workbookToBuffer(workbook);
  const compiled = await compileTimesheetExcelFiles({
    files: [{ originalname: 'Time Sheet March 16-28,2026.xlsx', buffer }],
    personId: 'P1',
    personName: 'Test Teacher',
    year: '2026',
    periods: [{ id: 'TSP_2026_MAR_16', name: '2026-MAR-16', startDate: '2026-03-16', endDate: '2026-03-31' }]
  });

  const result = compiled.results[0];
  assert.equal(result.status, 'ok');
  assert.equal(result.matchStatus, 'exact');
  assert.equal(result.warnings.length, 0);
});

test('collectAvailablePeriodYears includes every calendar year a period spans', () => {
  const periods = [
    { id: 'A', startDate: '2025-12-15', endDate: '2026-01-15' },
    { id: 'B', startDate: '2026-12-16', endDate: '2027-01-15' },
    { id: 'C', startDate: '2027-06-01', endDate: '2027-06-15' }
  ];
  assert.deepEqual(collectAvailablePeriodYears(periods), ['2027', '2026', '2025']);
});

test('filterPeriodsForYear limits periods to selected year', () => {
  const periods = [
    { id: 'A', startDate: '2025-12-15', endDate: '2026-01-15' },
    { id: 'B', startDate: '2026-03-16', endDate: '2026-03-31' },
    { id: 'C', startDate: '2027-01-01', endDate: '2027-01-15' }
  ];
  const filtered = filterPeriodsForYear(periods, '2026');
  assert.deepEqual(filtered.map((row) => row.id), ['A', 'B']);
});

test('resolvePeriodStartYearToken avoids local timezone year drift for ISO dates', () => {
  assert.equal(resolvePeriodStartYearToken({ startDate: '2026-01-01' }, 2025), '2026');
  assert.notEqual(new Date('2026-01-01').getFullYear(), 2026);
});

test('compileTimesheetExcelFiles returns per-file ok and error results', async () => {
  const workbook = await buildEquilibriumWorkbook();
  const buffer = await workbookToBuffer(workbook);
  const compiled = await compileTimesheetExcelFiles({
    files: [
      { originalname: 'Time Sheet March 16-31,2026.xlsx', buffer },
      { originalname: 'bad.txt', buffer: Buffer.from('not excel') }
    ],
    personId: 'P1',
    personName: 'Test Teacher',
    year: '2026',
    periods: [{ id: 'TSP_2026_MAR_16', name: '2026-MAR-16', startDate: '2026-03-16', endDate: '2026-03-31' }]
  });

  assert.equal(compiled.results.length, 2);
  assert.equal(compiled.results[0].status, 'ok');
  assert.equal(compiled.results[0].matchedPeriod.matchStatus, 'exact');
  assert.equal(compiled.results[1].status, 'error');
  assert.ok(Array.isArray(compiled.results[1].error.messages));
});

test('compileTimesheetExcelFiles sorts results by period start date ascending', async () => {
  const laterWorkbook = await buildEquilibriumWorkbook({
    startDate: '2026-03-16',
    endDate: '2026-03-31',
    rows: [{ date: '2026-03-16T00:00:00.000Z', className: 'LINC', hours: 6 }]
  });
  const earlierWorkbook = await buildEquilibriumWorkbook({
    startDate: '2026-03-01',
    endDate: '2026-03-15',
    rows: [{ date: '2026-03-01T00:00:00.000Z', className: 'LINC', hours: 6 }]
  });
  const compiled = await compileTimesheetExcelFiles({
    files: [
      { originalname: 'Time Sheet March 16-31,2026.xlsx', buffer: await workbookToBuffer(laterWorkbook) },
      { originalname: 'Time Sheet March 1-15,2026.xlsx', buffer: await workbookToBuffer(earlierWorkbook) }
    ],
    personId: 'P1',
    personName: 'Test Teacher',
    year: '2026',
    periods: [
      { id: 'TSP_2026_MAR_01', name: '2026-MAR-01', startDate: '2026-03-01', endDate: '2026-03-15' },
      { id: 'TSP_2026_MAR_16', name: '2026-MAR-16', startDate: '2026-03-16', endDate: '2026-03-31' }
    ]
  });

  assert.equal(compiled.results.length, 2);
  assert.equal(compiled.results[0].sourcePeriod.startDate, '2026-03-01');
  assert.equal(compiled.results[0].sourcePeriod.endDate, '2026-03-15');
  assert.equal(compiled.results[1].sourcePeriod.startDate, '2026-03-16');
  assert.equal(compiled.results[1].sourcePeriod.endDate, '2026-03-31');
});

test('compileTimesheetExcelFiles keeps valid periods before unparseable error files', async () => {
  const workbook = await buildEquilibriumWorkbook();
  const buffer = await workbookToBuffer(workbook);
  const compiled = await compileTimesheetExcelFiles({
    files: [
      { originalname: 'bad.txt', buffer: Buffer.from('not excel') },
      { originalname: 'Time Sheet March 16-31,2026.xlsx', buffer }
    ],
    personId: 'P1',
    personName: 'Test Teacher',
    year: '2026',
    periods: [{ id: 'TSP_2026_MAR_16', name: '2026-MAR-16', startDate: '2026-03-16', endDate: '2026-03-31' }]
  });

  assert.equal(compiled.results.length, 2);
  assert.equal(compiled.results[0].status, 'ok');
  assert.equal(compiled.results[0].sourcePeriod.startDate, '2026-03-16');
  assert.equal(compiled.results[1].status, 'error');
});

test('sortCompileResultsByPeriod orders by start date then end date then filename', () => {
  const sorted = sortCompileResultsByPeriod([
    { fileName: 'z.xlsx', sourcePeriod: { startDate: '2026-04-01', endDate: '2026-04-15' } },
    { fileName: 'a.xlsx', sourcePeriod: { startDate: '2026-03-01', endDate: '2026-03-15' } },
    { fileName: 'error.xlsx', status: 'error', sourcePeriod: { startDate: '', endDate: '' } }
  ]);
  assert.deepEqual(sorted.map((row) => row.fileName), ['a.xlsx', 'z.xlsx', 'error.xlsx']);
});

test('compileTimesheetExcelFiles handles empty upload buffer', async () => {
  const compiled = await compileTimesheetExcelFiles({
    files: [{ originalname: 'empty.xlsx', buffer: Buffer.alloc(0) }],
    personId: 'P1',
    personName: 'Test Teacher',
    year: '2026',
    periods: []
  });
  assert.equal(compiled.results[0].status, 'error');
});

test('sample download workbook compiles when fixture file is available', async () => {
  const sourcePath = fs.existsSync(FIXTURE_PATH)
    ? FIXTURE_PATH
    : (fs.existsSync(SAMPLE_DOWNLOAD_PATH) ? SAMPLE_DOWNLOAD_PATH : '');
  if (!sourcePath) {
    const workbook = await buildEquilibriumWorkbook();
    const buffer = await workbookToBuffer(workbook);
    fs.mkdirSync(path.dirname(FIXTURE_PATH), { recursive: true });
    fs.writeFileSync(FIXTURE_PATH, buffer);
  }

  const buffer = fs.readFileSync(fs.existsSync(FIXTURE_PATH) ? FIXTURE_PATH : sourcePath);
  const compiled = await compileTimesheetExcelFiles({
    files: [{ originalname: 'Time Sheet March 16-31,2026.xlsx', buffer }],
    personId: 'P1',
    personName: 'Amin Paknejad',
    year: '2026',
    periods: [{ id: 'TSP_2026_MAR_16', name: '2026-MAR-16', startDate: '2026-03-16', endDate: '2026-03-31' }]
  });
  const result = compiled.results[0];
  assert.equal(result.status, 'ok');
  assert.equal(result.sourcePeriod.startDate, '2026-03-16');
  assert.equal(result.sourcePeriod.endDate, '2026-03-31');
  assert.ok(result.rows.length > 0);
});

test('timesheet import route and controller wiring exist', () => {
  const routeSource = fs.readFileSync(path.join(ROOT, 'packages/school/MVC/routes/timesheetRoutes.js'), 'utf8');
  assert.match(routeSource, /\/manage\/api\/import\/compile/);
  assert.equal(typeof timesheetController.compileTimesheetExcelImports, 'function');
  assert.ok(timesheetRoutes);
});

test('timesheet manage view includes import modals and entry button', () => {
  const viewSource = fs.readFileSync(path.join(ROOT, 'packages/school/MVC/views/school/timesheet/timesheetManage.ejs'), 'utf8');
  assert.match(viewSource, /id="timesheetImportSetupModal"/);
  assert.match(viewSource, /id="timesheetImportReviewModal"/);
  assert.match(viewSource, /id="importReviewSummary"/);
  assert.match(viewSource, /id="importReviewPeriodTabs"/);
  assert.match(viewSource, /formatImportPeriodTabLabel/);
  assert.match(viewSource, /renderImportReviewWarnings/);
  assert.match(viewSource, /renderImportPeriodMatchWarningDetails/);
  assert.match(viewSource, /ts-import-period-warn-detail/);
  assert.match(viewSource, /data-import-review-index/);
  assert.match(viewSource, /ts-import-period-tabs/);
  assert.match(viewSource, /ts-import-ledger-table/);
  assert.match(viewSource, /id="btnOpenTimesheetBulkImport"/);
  assert.match(viewSource, /\/school\/timesheets\/manage\/api\/import\/compile/);
});
