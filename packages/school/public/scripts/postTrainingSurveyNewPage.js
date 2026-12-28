'use strict';

(function () {
  const HUB_SEARCH = '/school/student-management/api/students/search';
  let studentSearchTimer = null;

  function escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function bindNewStudentSearch() {
    const panel = document.getElementById('ptsNewStudentSearchPanel');
    const input = document.getElementById('ptsNewStudentSearchInput');
    const results = document.getElementById('ptsNewStudentSearchResults');
    if (!panel || !input || !results) return;
    const baseUrl = String(panel.getAttribute('data-new-survey-base-url') || '/school/post-training-surveys/new').replace(/\/+$/, '');

    input.addEventListener('input', () => {
      clearTimeout(studentSearchTimer);
      const q = String(input.value || '').trim();
      if (q.length < 3) {
        results.classList.add('d-none');
        results.innerHTML = '';
        return;
      }
      studentSearchTimer = setTimeout(async () => {
        try {
          const response = await fetch(HUB_SEARCH + '?q=' + encodeURIComponent(q) + '&limit=12', {
            headers: { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
            credentials: 'same-origin'
          });
          const data = await response.json().catch(() => ({}));
          if (!response.ok || data.status === 'error') {
            throw new Error(data.message || 'Unable to search students.');
          }
          const students = Array.isArray(data.results) ? data.results : [];
          if (!students.length) {
            results.innerHTML = '<li class="list-group-item text-muted border-0">No students found.</li>';
          } else {
            results.innerHTML = students.map((row) => (
              '<li class="list-group-item list-group-item-action pts-student-search-result" role="button" tabindex="0"'
              + ' data-student-id="' + escapeHtml(row.id) + '">'
              + '<div class="fw-semibold">' + escapeHtml(row.name || row.displayName || row.id) + '</div>'
              + '<div class="small text-muted font-monospace">' + escapeHtml(row.id) + '</div>'
              + '</li>'
            )).join('');
          }
          results.classList.remove('d-none');
        } catch (error) {
          results.innerHTML = '<li class="list-group-item text-danger border-0">' + escapeHtml(error.message) + '</li>';
          results.classList.remove('d-none');
        }
      }, 250);
    });

    function openStudentForm(studentId) {
      const id = String(studentId || '').trim();
      if (!id) return;
      const url = new URL(baseUrl, window.location.origin);
      url.searchParams.set('studentId', id);
      window.location.href = url.pathname + url.search;
    }

    results.addEventListener('click', (event) => {
      const item = event.target.closest('[data-student-id]');
      if (!item) return;
      openStudentForm(item.getAttribute('data-student-id'));
    });
    results.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      const item = event.target.closest('[data-student-id]');
      if (!item) return;
      event.preventDefault();
      openStudentForm(item.getAttribute('data-student-id'));
    });
  }

  document.addEventListener('DOMContentLoaded', bindNewStudentSearch);
})();