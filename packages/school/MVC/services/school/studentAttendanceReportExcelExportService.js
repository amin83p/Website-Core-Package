const attendanceExcelExportService = require('./attendanceExcelExportService');
const studentAttendanceReportService = require('./studentAttendanceReportService');

async function buildStudentAttendanceReportExcelExport(req, options = {}) {
  const personId = String(options.personId || '').trim();
  const startDate = String(options.startDate || '').trim();
  const endDate = String(options.endDate || '').trim();
  const exportTemplate = attendanceExcelExportService.normalizeStudentExcelExportTemplate(
    options.exportTemplate
  );
  const sheetLayout = attendanceExcelExportService.normalizeStudentExcelSheetLayout(options.sheetLayout);
  const isWcbSummary = exportTemplate === attendanceExcelExportService.STUDENT_EXCEL_TEMPLATE_WCB_SUMMARY;

  if (exportTemplate === attendanceExcelExportService.STUDENT_EXCEL_TEMPLATE_OFFICIAL || isWcbSummary) {
    const exportModel = await studentAttendanceReportService.buildOfficialStudentAttendanceExportModel(req, {
      personId,
      startDate,
      endDate,
      requireOverlappingClaims: isWcbSummary,
      includeEnrollmentSessionDates: isWcbSummary
    });
    if (isWcbSummary) {
      return attendanceExcelExportService.buildWcbSummaryStudentAttendanceExcelWorkbook(exportModel, {
        studentName: exportModel.student?.name || personId,
        startDate: exportModel.startDate,
        endDate: exportModel.endDate
      });
    }
    return attendanceExcelExportService.buildOfficialStudentAttendanceExcelWorkbook(exportModel, {
      studentName: exportModel.student?.name || personId,
      startDate: exportModel.startDate,
      endDate: exportModel.endDate,
      includeTeacherName: attendanceExcelExportService.normalizeOfficialIncludeTeacherName(
        options.includeTeacherName
      )
    });
  }

  const collected = await studentAttendanceReportService.collectStudentClassMatrixPayloadsForExport(req, {
    personId,
    startDate,
    endDate
  });

  const entries = Array.isArray(collected.entries) ? collected.entries : [];
  if (!entries.length) {
    const error = new Error('No attendance to export for this student in the selected range.');
    error.statusCode = 400;
    throw error;
  }

  const classEntries = entries.map((row) => ({
    payload: row.payload,
    sheetName: row.className
  }));

  return attendanceExcelExportService.buildStudentAttendanceExcelWorkbook(classEntries, {
    studentName: collected.student?.name || personId,
    startDate: collected.startDate,
    endDate: collected.endDate
  }, {
    sheetLayout
  });
}

module.exports = {
  buildStudentAttendanceReportExcelExport
};
