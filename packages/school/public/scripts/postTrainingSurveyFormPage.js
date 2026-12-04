'use strict';

(function () {
  document.addEventListener('DOMContentLoaded', async () => {
    const composer = window.postTrainingSurveyComposer;
    if (!composer) return;

    const bootEl = document.getElementById('ptsSurveyFormBoot');
    if (!bootEl) return;

    let boot = {};
    try {
      boot = JSON.parse(bootEl.textContent || '{}');
    } catch (_) {
      boot = {};
    }

    const hasComposerForm = Boolean(document.getElementById('ptsComposerForm'));

    if (hasComposerForm && typeof composer.mountSurveyFormPage === 'function') {
      await composer.mountSurveyFormPage(boot);
    } else if (typeof composer.mountSurveyUpdateOnlyPage === 'function') {
      await composer.mountSurveyUpdateOnlyPage(boot);
    }

    if (typeof composer.bindComposerEvents === 'function') {
      composer.bindComposerEvents();
    }
  });
})();