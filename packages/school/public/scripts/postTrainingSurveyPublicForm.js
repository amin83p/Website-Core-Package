'use strict';

(function () {
  function escapeHtml(value) {
    return String(value || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function readBoot() {
    const el = document.getElementById('ptsPublicSurveyBoot');
    if (!el) return {};
    try {
      return JSON.parse(el.textContent || '{}');
    } catch (_) {
      return {};
    }
  }

  function csrfHeaders() {
    const token = document.querySelector('meta[name="csrf-token"]')?.content || '';
    return {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'CSRF-Token': token,
      'X-CSRF-Token': token
    };
  }

  function selectiveValues(question) {
    if (question.answerType === 'yes_no') {
      return [
        { value: 'yes', label: 'Yes' },
        { value: 'no', label: 'No' }
      ];
    }
    return Array.isArray(question.options) ? question.options : [];
  }

  function commentRuleActive(question, answerValue) {
    const rule = question?.commentRule;
    if (!rule?.enabled) return false;
    if (question.answerType === 'rating_10') {
      const mark = Number(answerValue);
      if (!Number.isFinite(mark)) return false;
      const threshold = Number(rule.ratingThreshold);
      if (!Number.isFinite(threshold)) return false;
      const type = String(rule.conditionType || 'rating_lt');
      switch (type) {
        case 'rating_lte':
          return mark <= threshold;
        case 'rating_gt':
          return mark > threshold;
        case 'rating_gte':
          return mark >= threshold;
        case 'rating_eq':
          return mark === threshold;
        case 'rating_lt':
        default:
          return mark < threshold;
      }
    }
    const value = String(answerValue || '').trim().toLowerCase();
    return (rule.whenValues || []).includes(value);
  }

  function commentLabelForQuestion(question) {
    return question?.commentRule?.mode === 'mandatory'
      ? 'Please add a comment (required)'
      : 'Would you like to add a comment? (optional)';
  }

  function syncCommentVisibility(question, base, answerValue) {
    const wrap = base?.querySelector('[data-pts-comment-wrap]');
    if (!wrap || !question) return;
    const show = commentRuleActive(question, answerValue);
    wrap.classList.toggle('d-none', !show);
    const label = wrap.querySelector('[data-pts-comment-label]');
    if (label && show) label.textContent = commentLabelForQuestion(question);
  }

  function collectAnswers(questions) {
    const answers = [];
    let invalid = '';
    (questions || []).forEach((question) => {
      const base = document.querySelector(`[data-pts-question="${question.id}"]`);
      if (!base) return;
      let value = '';
      if (question.answerType === 'rating_10') {
        const selected = base.querySelector('.pts-public-rating-btn.is-selected');
        value = selected ? selected.getAttribute('data-value') : '';
        if (!value) invalid = `Please rate: ${question.prompt}`;
      } else if (question.answerType === 'text') {
        value = String(base.querySelector('textarea')?.value || '').trim();
        if (!value) invalid = `Please answer: ${question.prompt}`;
      } else {
        const checked = base.querySelector('input[type="radio"]:checked');
        value = checked ? checked.value : '';
        if (!value) invalid = `Please select an option for: ${question.prompt}`;
      }
      let comment = '';
      const commentEl = base.querySelector('[data-pts-comment]');
      if (commentEl && !commentEl.closest('.d-none')) {
        comment = String(commentEl.value || '').trim();
      }
      if (!invalid && commentRuleActive(question, value)) {
        if (question.commentRule.mode === 'mandatory' && !comment) {
          invalid = `A comment is required for: ${question.prompt}`;
        }
      }
      answers.push({ questionId: question.id, value, comment });
    });
    if (invalid) throw new Error(invalid);
    return answers;
  }

  function bindQuestionInteractions(root, questions) {
    root.querySelectorAll('.pts-public-rating-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const base = btn.closest('[data-pts-question]');
        const questionId = base?.getAttribute('data-pts-question');
        const question = (questions || []).find((row) => row.id === questionId);
        base?.querySelectorAll('.pts-public-rating-btn').forEach((el) => el.classList.remove('is-selected'));
        btn.classList.add('is-selected');
        syncCommentVisibility(question, base, btn.getAttribute('data-value'));
      });
    });
    root.querySelectorAll('[data-pts-question] input[type="radio"]').forEach((input) => {
      input.addEventListener('change', () => {
        const base = input.closest('[data-pts-question]');
        const questionId = base?.getAttribute('data-pts-question');
        const question = (questions || []).find((row) => row.id === questionId);
        syncCommentVisibility(question, base, input.value);
      });
    });
  }

  function renderQuestions(mount, questionnaire) {
    const questions = Array.isArray(questionnaire?.questions) ? questionnaire.questions : [];
    if (!questions.length) {
      mount.innerHTML = '<div class="wod-public-empty-card reveal"><p class="text-muted mb-0">This survey is not ready yet. Please contact your training team.</p></div>';
      return;
    }
    const html = questions.map((question, index) => {
      const qid = escapeHtml(question.id);
      const prompt = escapeHtml(question.prompt);
      let control = '';
      if (question.answerType === 'rating_10') {
        control = `<div class="pts-public-rating-row" role="group" aria-label="Rate 1 to 10">${Array.from({ length: 10 }, (_, i) => {
          const n = i + 1;
          return `<button type="button" class="pts-public-rating-btn" data-value="${n}">${n}</button>`;
        }).join('')}</div>`;
      } else if (question.answerType === 'text') {
        control = '<textarea class="form-control" rows="3" maxlength="4000" placeholder="Your answer"></textarea>';
      } else {
        const options = selectiveValues(question);
        control = `<div class="pts-public-choice-row">${options.map((opt) => `
          <div class="form-check">
            <input class="form-check-input" type="radio" name="pts_q_${qid}" id="pts_q_${qid}_${escapeHtml(opt.value)}" value="${escapeHtml(opt.value)}">
            <label class="form-check-label" for="pts_q_${qid}_${escapeHtml(opt.value)}">${escapeHtml(opt.label)}</label>
          </div>
        `).join('')}</div>`;
      }
      const commentHidden = ' d-none';
      return `<fieldset class="pts-public-question reveal" data-pts-question="${qid}" style="animation-delay:${Math.min(index * 0.04, 0.35)}s">
        <legend>${index + 1}. ${prompt}</legend>
        ${control}
        <div class="pts-public-comment-box${commentHidden}" data-pts-comment-wrap>
          <label class="form-label small fw-semibold" data-pts-comment-label>Comment</label>
          <textarea class="form-control form-control-sm" data-pts-comment rows="2" maxlength="4000"></textarea>
        </div>
      </fieldset>`;
    }).join('');
    mount.innerHTML = html;
    bindQuestionInteractions(mount, questions);
  }

  async function postCompletion(url, payload) {
    const response = await fetch(url, {
      method: 'POST',
      credentials: 'same-origin',
      headers: csrfHeaders(),
      body: JSON.stringify(payload)
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data.status === 'error') {
      throw new Error(data.message || 'Unable to submit the survey.');
    }
    return data;
  }

  function showThankYou(mount, overallMark) {
    const markHtml = Number.isFinite(overallMark)
      ? `<p class="pts-public-thanks-mark text-primary mb-2">${overallMark}<span class="fs-5 text-muted">/10</span></p><p class="text-muted">Your overall rating average</p>`
      : '';
    mount.innerHTML = `<div class="wod-public-empty-card reveal text-center py-4">
      <h2 class="h4 mb-2">Thank you</h2>
      <p class="mb-3">Your responses have been recorded.</p>
      ${markHtml}
    </div>`;
    const form = document.getElementById('ptsPublicSurveyForm');
    if (form) form.classList.add('d-none');
  }

  function initSurveyForm(boot) {
    const mount = document.getElementById('postTrainingSurveyResponseMount');
    const form = document.getElementById('ptsPublicSurveyForm');
    if (!mount || !form) return;
    const questionnaire = boot.questionnaire || {};
    renderQuestions(mount, questionnaire);
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const errorEl = document.getElementById('postTrainingSurveyFormError');
      const submitBtn = document.getElementById('ptsPublicSurveySubmit');
      if (errorEl) {
        errorEl.classList.add('d-none');
        errorEl.textContent = '';
      }
      if (submitBtn) submitBtn.disabled = true;
      try {
        const questions = questionnaire.questions || [];
        const answers = collectAnswers(questions);
        const data = await postCompletion(boot.completionApiUrl, {
          questionnaireVersion: questionnaire.version,
          answers
        });
        showThankYou(mount, data.result?.overallMark);
      } catch (err) {
        if (errorEl) {
          errorEl.textContent = err.message || 'Unable to submit.';
          errorEl.classList.remove('d-none');
        }
        if (submitBtn) submitBtn.disabled = false;
      }
    });
  }

  function initVerification() {
    const form = document.getElementById('postTrainingSurveyVerificationForm');
    if (!form) return;
    const button = document.getElementById('postTrainingSurveyVerifyButton');
    const error = document.getElementById('postTrainingSurveyVerificationError');
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      error?.classList.add('d-none');
      if (button) button.disabled = true;
      const values = {};
      new FormData(form).forEach((value, key) => { values[key] = String(value || ''); });
      try {
        const response = await fetch(form.dataset.apiUrl, {
          method: 'POST',
          credentials: 'same-origin',
          headers: csrfHeaders(),
          body: JSON.stringify({ values })
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.message || 'Unable to verify your identity.');
        window.location.reload();
      } catch (requestError) {
        if (error) {
          error.textContent = requestError.message || 'Unable to verify your identity.';
          error.classList.remove('d-none');
        }
        if (button) button.disabled = false;
      }
    });
  }

  document.addEventListener('DOMContentLoaded', () => {
    const boot = readBoot();
    initVerification();
    if (boot.readyForSurvey) initSurveyForm(boot);
    if (boot.completed && boot.studentResponse) {
      const mount = document.getElementById('postTrainingSurveyResponseMount');
      if (mount) showThankYou(mount, boot.studentResponse.overallMark);
    }
  });
})();