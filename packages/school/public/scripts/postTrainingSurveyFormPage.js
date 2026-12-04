'use strict';

(function () {
  document.addEventListener('DOMContentLoaded', async () => {
    const composer = window.postTrainingSurveyComposer;
    if (!composer) return;

    const markReadOnlyBtn = document.getElementById('btnPtsMarkReadSurvey');
    if (markReadOnlyBtn && typeof composer.markSurveyReadById === 'function') {
      markReadOnlyBtn.addEventListener('click', async () => {
        markReadOnlyBtn.disabled = true;
        try {
          await composer.markSurveyReadById(markReadOnlyBtn.getAttribute('data-survey-id'));
        } catch (err) {
          markReadOnlyBtn.disabled = false;
        }
      });
      return;
    }

    const bootEl = document.getElementById('ptsSurveyFormBoot');
    if (!bootEl) return;
    let boot = {};
    try {
      boot = JSON.parse(bootEl.textContent || '{}');
    } catch (_) {
      boot = {};
    }
    if (typeof composer.mountSurveyFormPage === 'function') {
      await composer.mountSurveyFormPage(boot);
    }
    if (typeof composer.bindComposerEvents === 'function') {
      composer.bindComposerEvents();
    }
  });
})();