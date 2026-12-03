'use strict';

(function () {
  function bindRowNavigation() {
    document.querySelectorAll('.pts-survey-row').forEach((row) => {
      const id = row.getAttribute('data-survey-id');
      if (!id) return;
      const open = () => {
        window.location.href = '/school/post-training-surveys/' + encodeURIComponent(id);
      };
      row.addEventListener('click', open);
      row.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          open();
        }
      });
    });
  }

  function bindNewSurvey() {
    const btn = document.getElementById('btnPtsNewSurvey');
    if (!btn || !window.postTrainingSurveyComposer) return;
    btn.addEventListener('click', () => {
      const modal = window.bootstrap?.Modal?.getOrCreateInstance(
        document.getElementById('postTrainingSurveyStudentSearchModal')
      );
      if (modal) modal.show();
    });
    window.postTrainingSurveyComposer.bindStudentSearchModal(async (studentId, studentName) => {
      await window.postTrainingSurveyComposer.openSurveyHubForStudent(studentId, studentName);
    });
  }

  document.addEventListener('DOMContentLoaded', () => {
    bindRowNavigation();
    bindNewSurvey();
  });
})();