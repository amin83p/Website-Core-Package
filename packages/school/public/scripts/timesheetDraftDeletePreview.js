(function attachTimesheetDraftDeletePreview(global) {
  const API_ROOT = '/school/timesheets/editor';

  function defaultEscape(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  function renderDraftTimesheetDeletePreviewHtml(preview, escapeHtml) {
    const esc = typeof escapeHtml === 'function' ? escapeHtml : defaultEscape;
    const manualRows = Array.isArray(preview?.manualRows) ? preview.manualRows : [];
    const warnings = Array.isArray(preview?.warnings) ? preview.warnings : [];
    const teacherLine = preview?.teacherName
      ? '<strong>' + esc(preview.teacherName) + '</strong>'
      : 'this teacher';
    const periodLabel = esc(preview?.periodName || preview?.periodId || 'this period');
    const rangeLabel = preview?.periodRange ? ' <span class="text-muted">(' + esc(preview.periodRange) + ')</span>' : '';
    const intro = '<p class="mb-2">You are about to permanently delete the <span class="badge text-bg-info text-dark">DRAFT</span> timesheet for '
      + teacherLine + ' in <strong>' + periodLabel + '</strong>' + rangeLabel + '.</p>'
      + '<p class="small text-muted mb-3">Only this saved timesheet is removed. Submitted, manager-approved, or processed timesheets cannot be deleted here.</p>';

    const summary = '<div class="d-flex flex-wrap gap-2 mb-3">'
      + '<span class="badge rounded-pill text-bg-secondary">' + esc(String(preview?.manualRowCount || 0)) + ' manual row' + (Number(preview?.manualRowCount || 0) === 1 ? '' : 's') + '</span>'
      + '<span class="badge rounded-pill text-bg-light text-dark border">' + esc(String(preview?.autoRowCount || 0)) + ' auto row' + (Number(preview?.autoRowCount || 0) === 1 ? '' : 's') + '</span>'
      + '<span class="badge rounded-pill text-bg-success">' + esc(String(preview?.totalHours || '0.00')) + ' total hrs</span>'
      + (preview?.hasLegacyImport
        ? '<span class="badge rounded-pill text-bg-warning text-dark">Import: ' + esc(preview.legacyImportFileName || 'file') + '</span>'
        : '')
      + '</div>';

    let manualTable = '';
    if (manualRows.length) {
      const body = manualRows.map((row) => {
        const paidBadge = row.paid
          ? '<span class="badge text-bg-success">Paid</span>'
          : '<span class="badge text-bg-secondary">Unpaid</span>';
        const linkBadge = row.linkedToActivity
          ? (row.materializedOnActivity
            ? '<span class="badge text-bg-primary">On activity</span>'
            : '<span class="badge text-bg-light text-dark border">Activity selected</span>')
          : '';
        const comment = row.comment
          ? '<div class="small text-muted mt-1">' + esc(row.comment) + '</div>'
          : '';
        const timeCell = row.timeRange ? esc(row.timeRange) : '<span class="text-muted">—</span>';
        return '<tr>'
          + '<td class="text-muted">' + esc(String(row.rowNumber || '')) + '</td>'
          + '<td class="text-nowrap">' + esc(row.date || '—') + '</td>'
          + '<td><div class="fw-semibold">' + esc(row.label || 'Manual entry') + '</div>'
          + '<div class="small text-muted">' + esc(row.kind || 'Manual') + '</div>' + comment + '</td>'
          + '<td class="text-nowrap">' + timeCell + '</td>'
          + '<td class="text-end text-nowrap">' + esc(row.hours || '0.00') + '</td>'
          + '<td class="text-nowrap">' + esc(row.approvalStatus || 'Draft') + '</td>'
          + '<td class="text-nowrap">' + paidBadge + (linkBadge ? ' ' + linkBadge : '') + '</td>'
          + '</tr>';
      }).join('');
      manualTable = '<div class="small fw-semibold text-uppercase text-muted mb-2">Manual rows to remove</div>'
        + '<div class="table-responsive border rounded mb-3" style="max-height: 280px; overflow: auto;">'
        + '<table class="table table-sm table-striped align-middle mb-0">'
        + '<thead class="table-light sticky-top"><tr>'
        + '<th scope="col">#</th><th scope="col">Date</th><th scope="col">Description</th>'
        + '<th scope="col">Time</th><th scope="col" class="text-end">Hrs</th><th scope="col">Approval</th><th scope="col">Flags</th>'
        + '</tr></thead><tbody>' + body + '</tbody></table></div>';
    } else {
      manualTable = '<div class="alert alert-light border small mb-3" role="status">'
        + '<i class="bi bi-info-circle me-1"></i>No manual rows are stored on this draft timesheet. Auto-pulled sessions will be cleared from the timesheet only.'
        + '</div>';
    }

    const warningHtml = warnings.length
      ? '<div class="small fw-semibold text-uppercase text-muted mb-2">What happens next</div><ul class="small mb-3 ps-3">'
        + warnings.map((warning) => '<li class="mb-1">' + esc(warning) + '</li>').join('')
        + '</ul>'
      : '';

    const footer = '<p class="text-danger small mb-0"><i class="bi bi-exclamation-triangle me-1"></i>This cannot be undone.</p>';

    return '<div class="timesheet-draft-delete-preview text-start">' + intro + summary + manualTable + warningHtml + footer + '</div>';
  }

  async function fetchDraftTimesheetDeletePreview({ periodId, teacherId = '', actionStateId = '' } = {}) {
    const token = String(periodId || '').trim();
    if (!token) throw new Error('Timesheet period is required.');
    const params = new URLSearchParams();
    const personId = String(teacherId || '').trim();
    if (personId) params.set('teacherId', personId);
    if (actionStateId) params.set('actionStateId', String(actionStateId));
    const res = await fetch(API_ROOT + '/' + encodeURIComponent(token) + '/delete-preview'
      + (params.toString() ? '?' + params.toString() : ''), {
      method: 'GET',
      headers: { Accept: 'application/json', 'X-AJAX-Request': 'true' }
    });
    const payload = await res.json();
    if (!res.ok || payload.status !== 'success') {
      throw new Error(payload.message || 'Could not load delete preview.');
    }
    return payload.data && typeof payload.data === 'object' ? payload.data : payload.preview;
  }

  async function confirmDraftTimesheetDelete({
    periodId,
    teacherId = '',
    actionStateId = '',
    escapeHtml,
    title = 'Delete draft timesheet?'
  } = {}) {
    const preview = await fetchDraftTimesheetDeletePreview({ periodId, teacherId, actionStateId });
    const message = renderDraftTimesheetDeletePreviewHtml(preview, escapeHtml);
    const manualCount = Array.isArray(preview?.manualRows) ? preview.manualRows.length : 0;
    if (typeof global.showMessageModal === 'function') {
      const choice = await global.showMessageModal({
        title,
        icon: 'warning',
        message,
        size: manualCount > 4 ? 'lg' : 'md',
        html: true,
        buttons: [
          { text: 'Cancel', class: 'btn-secondary btn-md' },
          { text: 'Delete timesheet', class: 'btn-danger btn-md' }
        ]
      });
      return choice === 'Delete timesheet';
    }
    return global.confirm('Delete this draft timesheet?');
  }

  global.TimesheetDraftDeletePreview = {
    renderDraftTimesheetDeletePreviewHtml,
    fetchDraftTimesheetDeletePreview,
    confirmDraftTimesheetDelete
  };
}(typeof window !== 'undefined' ? window : globalThis));