'use strict';

(function () {
  const SURVEY_PAGE_PREFIX = '/school/post-training-surveys/';
  const SURVEY_TIMELINE_API_PREFIX = '/school/post-training-surveys/api/';

  function openSurveyActivityTimeline(surveyId, surveyLabel) {
    const id = String(surveyId || '').trim();
    const timeline = window.SchoolTimeline || window.StudentFileTimeline;
    if (!id || !timeline || typeof timeline.open !== 'function') return;
    const enc = encodeURIComponent(id);
    timeline.open({
      subjectId: id,
      subjectLabel: String(surveyLabel || id).trim(),
      loadOptionsUrl: SURVEY_TIMELINE_API_PREFIX + enc + '/timeline/load-options',
      timelineBaseUrl: SURVEY_TIMELINE_API_PREFIX + enc + '/timeline',
      title: 'Survey timeline',
      loadModalTitle: 'Load survey timeline',
      prefsKey: 'pts-survey-' + id
    });
  }

  function bindTimelineActions() {
    document.querySelectorAll('.pts-list-action-timeline').forEach((el) => {
      el.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        openSurveyActivityTimeline(
          el.getAttribute('data-survey-id'),
          el.getAttribute('data-survey-label')
        );
      });
    });
  }

  function navigateToSurveyPage(surveyId) {
    const id = String(surveyId || '').trim();
    if (!id) return;
    const composer = getComposer();
    if (composer && typeof composer.beginSurveyOperation === 'function') {
      composer.beginSurveyOperation('Load', 'Opening survey…');
    } else if (composer && typeof composer.beginSurveyLoading === 'function') {
      composer.beginSurveyLoading('Opening survey…');
    }
    window.location.href = SURVEY_PAGE_PREFIX + encodeURIComponent(id);
  }

  function getComposer() {
    return window.postTrainingSurveyComposer || null;
  }

  async function deleteSurveyFromList(surveyId) {
    const composer = getComposer();
    if (!composer || typeof composer.deleteSurveyById !== 'function') return;
    const removed = await composer.deleteSurveyById(String(surveyId || '').trim());
    if (removed) {
      if (typeof composer.beginSurveyOperation === 'function') {
        composer.beginSurveyOperation('Update', 'Refreshing survey list…');
      }
      window.location.reload();
    }
  }

  function bindStudentOpenLinks() {
    document.querySelectorAll('.pts-list-student-open, .pts-list-action-open').forEach((el) => {
      el.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        navigateToSurveyPage(el.getAttribute('data-survey-id'));
      });
    });
  }

  function bindMarkReadActions() {
    document.querySelectorAll('.pts-list-action-mark-read').forEach((el) => {
      el.addEventListener('click', async (event) => {
        event.preventDefault();
        event.stopPropagation();
        const composer = getComposer();
        if (!composer || typeof composer.markSurveyReadById !== 'function') return;
        const surveyId = el.getAttribute('data-survey-id');
        el.disabled = true;
        try {
          await composer.markSurveyReadById(surveyId);
        } catch (_) {
          el.disabled = false;
        }
      });
    });
  }

  function bindDeleteActions() {
    document.querySelectorAll('.pts-list-action-delete').forEach((el) => {
      el.addEventListener('click', async (event) => {
        event.preventDefault();
        event.stopPropagation();
        await deleteSurveyFromList(el.getAttribute('data-survey-id'));
      });
    });
  }

  function bindRowStudentNavigation() {
    document.querySelectorAll('.pts-survey-row[data-can-open="1"]').forEach((row) => {
      row.addEventListener('dblclick', (event) => {
        if (event.target.closest('.table-actions, .row-actions-menu, button, a')) return;
        navigateToSurveyPage(row.getAttribute('data-survey-id'));
      });
    });
  }

  function bindNewSurvey() {
    const btn = document.getElementById('btnPtsNewSurvey');
    if (!btn || !getComposer()) return;
    btn.addEventListener('click', () => {
      const modal = window.bootstrap?.Modal?.getOrCreateInstance(
        document.getElementById('postTrainingSurveyStudentSearchModal')
      );
      if (modal) modal.show();
    });
    getComposer().bindStudentSearchModal(async (studentId, studentName) => {
      await getComposer().openSurveyHubForStudent(studentId, studentName);
    });
  }

  document.addEventListener('DOMContentLoaded', () => {
    bindStudentOpenLinks();
    bindMarkReadActions();
    bindDeleteActions();
    bindTimelineActions();
    bindRowStudentNavigation();
    bindNewSurvey();
    if (getComposer() && !document.getElementById('ptsSurveyFormBoot')) {
      getComposer().bindComposerEvents();
    }
  });
})();