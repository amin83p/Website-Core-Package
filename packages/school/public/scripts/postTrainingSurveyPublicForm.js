'use strict';

(function () {
  const boot = JSON.parse(document.getElementById('ptsPublicSurveyBoot').textContent);
  const previewIdentity = {
    PHONE: '555-0100',
    POSTAL_CODE: 'A1A 1A1',
    FIRST_NAME: 'Jordan',
    FAMILY_NAME: 'Lee',
    EMAIL: 'student@example.com'
  };

  function invalid(message, field) {
    const error = new Error(message);
    error.field = field;
    return error;
  }

  async function postJson(url, payload, { keepalive = false } = {}) {
    const csrfToken = document.querySelector('meta[name="csrf-token"]').content;
    const response = await fetch(url, {
      method: 'POST',
      keepalive,
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'CSRF-Token': csrfToken,
        'X-CSRF-Token': csrfToken
      },
      body: JSON.stringify(payload)
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data.status !== 'success') {
      const error = new Error(data.message || 'We could not complete your request.');
      error.status = response.status;
      throw error;
    }
    return data.result;
  }

  function bindSubmission(form, submit) {
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (form.getAttribute('aria-busy') === 'true') return;
      const buttons = [...form.querySelectorAll('button[type="submit"]')];
      form.setAttribute('aria-busy', 'true');
      buttons.forEach((button) => { button.disabled = true; });
      let focus = event.submitter;
      try {
        const nextUrl = await submit(event);
        if (nextUrl) {
          window.location.assign(nextUrl);
          return;
        }
      } catch (error) {
        const allowReload = error.status === 409 || error.status === 403;
        const answer = await window.showMessageModal({
          title: 'Post Training Survey',
          message: error.message,
          icon: 'error',
          html: false,
          buttons: allowReload
            ? [{ text: 'OK', class: 'btn-outline-secondary' }, { text: 'Reload page', class: 'btn-primary' }]
            : [{ text: 'OK', class: 'btn-primary' }]
        });
        if (answer === 'Reload page') {
          window.location.reload();
          return;
        }
        focus = error.field || focus;
      }
      buttons.forEach((button) => { button.disabled = false; });
      form.removeAttribute('aria-busy');
      if (!form.closest('[hidden]')) focus?.focus();
    });
  }

  function commentRuleActive(question, value) {
    const rule = question.commentRule;
    if (!rule?.enabled || !value) return false;
    if (question.answerType !== 'rating_10') return (rule.whenValues || []).includes(value);
    const mark = Number(value);
    const threshold = rule.ratingThreshold;
    switch (rule.conditionType) {
      case 'rating_lte': return mark <= threshold;
      case 'rating_gt': return mark > threshold;
      case 'rating_gte': return mark >= threshold;
      case 'rating_eq': return mark === threshold;
      default: return mark < threshold;
    }
  }

  function initSurveyForm(form) {
    const readOnly = boot.readOnlyQuestionnaire === true || form.dataset.ptsReadonly === 'true';
    const fields = [...form.querySelectorAll('[data-question]')].map((field, index) => ({
      field,
      question: boot.questionnaire.questions[index],
      comment: field.querySelector('[data-comment]'),
      commentWrap: field.querySelector('[data-comment-wrap]')
    }));
    const progress = document.getElementById('ptsPublicProgress');
    const progressCount = document.getElementById('ptsPublicProgressCount');

    function answerFor(field) {
      return field.querySelector('[data-answer]:checked, textarea[data-answer]')?.value.trim() || '';
    }

    function syncAnswers() {
      let answered = 0;
      for (const { field, question, comment, commentWrap } of fields) {
        const value = answerFor(field);
        field.toggleAttribute('data-answered', Boolean(value));
        if (value) answered += 1;
        if (comment) {
          const showComment = commentRuleActive(question, value);
          commentWrap.hidden = !showComment;
          comment.disabled = !showComment;
          comment.required = showComment && question.commentRule.mode === 'mandatory';
        }
      }
      progress.value = answered;
      progressCount.textContent = answered + ' of ' + fields.length;
    }

    function collectAnswers(requireAll) {
      return fields.map(({ field, question, comment }) => {
        const value = answerFor(field);
        if (!value) {
          if (requireAll) throw invalid('Please answer: ' + question.prompt, field.querySelector('[data-answer]'));
          return null;
        }
        const note = comment && !comment.disabled ? comment.value.trim() : '';
        if (comment?.required && !note && requireAll) {
          throw invalid('A comment is required for: ' + question.prompt, comment);
        }
        return { questionId: question.id, value, comment: note };
      }).filter(Boolean);
    }

    function applyDraftAnswers() {
      const draft = Array.isArray(boot.draftAnswers) ? boot.draftAnswers : [];
      if (!draft.length) return;
      const byId = new Map(draft.map((row) => [String(row.questionId || ''), row]));
      fields.forEach(({ field, question, comment }) => {
        const saved = byId.get(String(question.id || ''));
        if (!saved) return;
        const textInput = field.querySelector('textarea[data-answer]');
        if (textInput) {
          textInput.value = String(saved.value || saved.mark || '');
          return;
        }
        const value = String(saved.value || saved.mark || '');
        const radio = [...field.querySelectorAll('[data-answer]')].find((el) => String(el.value) === value);
        if (radio) radio.checked = true;
        if (comment && saved.comment) {
          comment.value = String(saved.comment);
        }
      });
      syncAnswers();
    }
    applyDraftAnswers();

    if (readOnly) {
      form.querySelectorAll('input, textarea, button').forEach((el) => { el.disabled = true; });
      syncAnswers();
      return;
    }

    form.addEventListener('input', syncAnswers);
    form.addEventListener('change', syncAnswers);
    syncAnswers();

    let revision = boot.draftRevision;
    let lastSaved = JSON.stringify(collectAnswers(false));
    let submitted = false;
    let flushInFlight = null;
    async function flushSurveyProgressSave({ keepalive = false, force = false } = {}) {
      if (!boot.progressSaveApiUrl || boot.preview) return;
      if (flushInFlight) return flushInFlight;
      flushInFlight = (async () => {
        const answers = collectAnswers(false);
        const snapshot = JSON.stringify(answers);
        if ((!force && snapshot === lastSaved) || (!boot.publicInvitation && !answers.length)) return;
        const payload = { questionnaireVersion: boot.questionnaire.version, answers, revision };
        if (boot.mode) payload.mode = boot.mode;
        const saved = await postJson(boot.progressSaveApiUrl, payload, { keepalive });
        if (saved?.revision) revision = saved.revision;
        lastSaved = snapshot;
      })();
      try {
        await flushInFlight;
      } finally {
        flushInFlight = null;
      }
    }

    window.addEventListener('pagehide', () => {
      if (!submitted) void flushSurveyProgressSave({ keepalive: true }).catch(() => {});
    });
    const surveyRoot = document.getElementById('ptsPublicQuestions');
    if (surveyRoot) {
      surveyRoot.querySelectorAll('a[href][data-pts-flush-survey-draft]').forEach((link) => {
        link.addEventListener('click', (event) => {
          const href = link.getAttribute('href');
          if (!href || !boot.progressSaveApiUrl) return;
          event.preventDefault();
          void flushSurveyProgressSave().catch(() => {}).then(() => {
            window.location.assign(href);
          });
        });
      });
    }

    bindSubmission(form, async (event) => {
      if (event.submitter?.name === 'saveProgress') {
        await flushSurveyProgressSave({ force: true });
        await window.showMessageModal({ title: 'Post Training Survey', message: 'Your progress was saved.', icon: 'success', html: false });
        return '';
      }
      const answers = collectAnswers(true);
      if (boot.preview) return boot.previewSwagUrl;
      if (flushInFlight) await flushInFlight;
      const payload = { questionnaireVersion: boot.questionnaire.version, answers, revision };
      if (boot.mode) payload.mode = boot.mode;
      const result = await postJson(boot.completionApiUrl, payload);
      submitted = true;
      return result.nextUrl;
    });
  }

  function initVerification(form) {
    if (boot.preview) {
      for (const field of form.querySelectorAll('input')) field.value = previewIdentity[field.name] || '';
    }
    bindSubmission(form, async () => {
      if (boot.preview) {
        const verification = document.getElementById('ptsPublicVerification');
        verification.hidden = true;
        document.documentElement.classList.remove('login-page-html');
        document.body.classList.remove('login-page-body');
        verification.closest('main').classList.remove('container', 'login-page-main');
        document.getElementById('ptsPublicQuestions').hidden = false;
        document.getElementById('ptsPublicTitle').focus();
        return '';
      }
      const values = {};
      for (const field of form.querySelectorAll('input')) {
        if (!field.value.trim() || !field.validity.valid) {
          throw invalid('Enter the information requested to verify your identity.', field);
        }
        values[field.name] = field.value.trim();
      }
      await postJson(boot.verificationApiUrl, { values });
      return window.location.href;
    });
  }

  function initSwagGalleries(form) {
    const viewer = document.getElementById('imageViewerModal');
    for (const media of form.querySelectorAll('[data-swag-gallery]')) {
      const preview = media.querySelector('[data-swag-preview]');
      const image = preview.querySelector('img');
      const placeholder = media.querySelector('.pts-swag-placeholder');
      const position = media.querySelector('[data-swag-position]');
      const name = media.closest('.pts-swag-item').querySelector('[data-swag-item-name]').textContent.trim();
      const gallery = JSON.parse(media.dataset.swagGallery).map(({ url, mimeType }) => ({
        url,
        name,
        mimeType: mimeType.startsWith('image/') ? mimeType : url.match(/^data:(image\/[^;,]+)/i)?.[1] || 'image/jpeg'
      }));
      let index = 0;

      function showPlaceholder() {
        preview.hidden = true;
        placeholder.hidden = false;
      }
      if (image.complete && !image.naturalWidth) showPlaceholder();
      image.addEventListener('error', showPlaceholder);

      for (const arrow of media.querySelectorAll('[data-swag-direction]')) {
        arrow.addEventListener('click', () => {
          index = (index + Number(arrow.dataset.swagDirection) + gallery.length) % gallery.length;
          image.src = gallery[index].url;
          preview.hidden = false;
          placeholder.hidden = true;
          position.textContent = index + 1;
        });
      }
      preview.addEventListener('click', () => {
        const { url, mimeType } = gallery[index];
        viewer.addEventListener('hidden.bs.modal', () => preview.focus(), { once: true });
        window.ImageViewer.open(url, name, mimeType, { gallery, index });
      });
    }
  }

  function initSwag(form) {
    const addressForm = document.getElementById('ptsPublicSwagAddressForm');
    const selectedItemLabel = document.getElementById('ptsSwagSelectedItem');
    const selectedOptionsLabel = document.getElementById('ptsSwagSelectedOptions');
    const title = document.getElementById('ptsPublicTitle');
    const swagIntro = document.getElementById('ptsSwagIntro');
    const deliveryIntro = document.getElementById('ptsDeliveryIntro');
    let selection;
    let revision = boot.draftRevision;

    async function confirmStaffBelowMinimum(stepLabel) {
      if (!boot.staffSwagBelowMinimum) return true;
      const mark = boot.overallMark != null ? `${boot.overallMark}/10` : 'the recorded average';
      const minimum = boot.minimumSwagAverageMark != null ? `${boot.minimumSwagAverageMark}` : 'the org minimum';
      const answer = await window.showMessageModal({
        title: 'SWAG below minimum',
        message: `The survey average (${mark}) is below ${minimum}. Continue to ${stepLabel}?`,
        icon: 'warning',
        html: false,
        buttons: [{ text: 'Cancel', class: 'btn-outline-secondary' }, { text: 'Continue', class: 'btn-primary' }]
      });
      return answer === 'Continue';
    }

    function showAddress(show) {
      form.hidden = show;
      addressForm.hidden = !show;
      swagIntro.hidden = show;
      deliveryIntro.hidden = !show;
      title.textContent = show ? 'Delivery address' : 'Choose your SWAG';
      document.querySelectorAll('.pts-steps li').forEach((step, index) => {
        if (index === Number(show)) step.setAttribute('aria-current', 'step');
        else step.removeAttribute('aria-current');
      });
      title.focus();
    }

    function optionLabelsForCard(card) {
      const options = [];
      for (const field of card.querySelectorAll('[name="sizeId"], [name="colorId"]')) {
        if (!field.value) continue;
        options.push(field.dataset.optionLabel || field.selectedOptions[0]?.textContent || '');
      }
      return options.filter(Boolean);
    }

    function collectSwagDraftPayload({ showAddressPage = false } = {}) {
      const item = form.querySelector('input[name="itemId"]:checked');
      if (!item) return null;
      const payload = {
        itemId: item.value,
        showAddressPage: showAddressPage === true
      };
      const card = item.closest('.pts-swag-item');
      for (const field of card.querySelectorAll('[name="sizeId"], [name="colorId"]')) {
        if (field.value) payload[field.name] = field.value;
      }
      if (!addressForm.hidden) {
        payload.deliveryAddress = Object.fromEntries(new FormData(addressForm));
      }
      return payload;
    }

    async function persistSwagDraft(options = {}) {
      if (!boot.swagDraftSaveApiUrl) return;
      const payload = collectSwagDraftPayload(options);
      if (!payload) return;
      if (boot.mode) payload.mode = boot.mode;
      payload.revision = revision;
      const saved = await postJson(boot.swagDraftSaveApiUrl, payload);
      if (saved?.revision) revision = saved.revision;
    }

    function applySelectionSummary(item, card) {
      const options = optionLabelsForCard(card);
      selection = Object.fromEntries(new FormData(form));
      selectedItemLabel.textContent = card.querySelector('[data-swag-item-name]').textContent.trim();
      selectedOptionsLabel.textContent = options.join(' · ');
      selectedOptionsLabel.hidden = !options.length;
      const photo = document.getElementById('ptsDeliveryPhoto');
      const source = card.querySelector('.pts-swag-photo:not([hidden]) img')?.src;
      photo.hidden = !source;
      photo.onerror = () => { photo.hidden = true; };
      if (source) photo.src = source;
    }

    async function finishSwag(payload) {
      if (boot.preview) return boot.previewThankYouUrl;
      const body = { ...payload, revision };
      if (boot.mode) body.mode = boot.mode;
      return (await postJson(boot.swagApiUrl, body)).nextUrl;
    }

    initSwagGalleries(form);
    function updateVariants() {
      for (const card of form.querySelectorAll('.pts-swag-item')) {
        const selected = card.querySelector('input[name="itemId"]').checked;
        const variants = card.querySelector('[data-swag-variants]');
        if (variants) {
          variants.disabled = !selected;
          variants.hidden = !selected;
        }
      }
    }
    form.addEventListener('change', updateVariants);
    updateVariants();

    function applyDraftSwag() {
      const draft = boot.draftSwag && typeof boot.draftSwag === 'object' ? boot.draftSwag : null;
      if (!draft?.itemId) return;
      const radio = form.querySelector(`input[name="itemId"][value="${CSS.escape(String(draft.itemId))}"]`);
      if (!radio) return;
      radio.checked = true;
      updateVariants();
      const card = radio.closest('.pts-swag-item');
      for (const name of ['sizeId', 'colorId']) {
        if (!draft[name]) continue;
        const field = card.querySelector(`[name="${name}"]`);
        if (field) field.value = String(draft[name]);
      }
      applySelectionSummary(radio, card);
      if (draft.showAddressPage === true) showAddress(true);
    }
    applyDraftSwag();

    document.getElementById('ptsSwagBack').addEventListener('click', async (event) => {
      if (addressForm.getAttribute('aria-busy') === 'true') return;
      const button = event.currentTarget;
      button.disabled = true;
      try {
        await persistSwagDraft({ showAddressPage: false });
        showAddress(false);
      } catch (error) {
        await window.showMessageModal({ title: 'Post Training Survey', message: error.message, icon: 'error', html: false });
      } finally {
        button.disabled = false;
      }
    });
    for (const link of document.querySelectorAll('[data-pts-save-swag-draft]')) {
      link.addEventListener('click', async (event) => {
        const href = link.getAttribute('href');
        if (!href || !boot.swagDraftSaveApiUrl) return;
        event.preventDefault();
        try {
          const onAddress = addressForm && !addressForm.hidden;
          await persistSwagDraft({ showAddressPage: onAddress });
        } catch (error) {
          await window.showMessageModal?.({
            title: 'Post Training Survey',
            icon: 'error',
            message: error.message || 'Unable to save your SWAG selections.',
            buttons: [{ text: 'OK', class: 'btn-primary' }]
          });
          return;
        }
        window.location.assign(href);
      });
    }
    bindSubmission(form, async (event) => {
      if (event.submitter?.name === 'skip') return finishSwag({ skip: true });
      const item = form.querySelector('input[name="itemId"]:checked');
      if (!item) throw invalid('Choose one item or select No thanks.', form.querySelector('input[name="itemId"]'));
      const card = item.closest('.pts-swag-item');
      for (const field of card.querySelectorAll('[name="sizeId"], [name="colorId"]')) {
        if (!field.value) {
          throw invalid('Choose a ' + (field.name === 'sizeId' ? 'size' : 'color') + ' for your item.', field);
        }
      }
      applySelectionSummary(item, card);
      if (!(await confirmStaffBelowMinimum('delivery address'))) return '';
      await persistSwagDraft({ showAddressPage: true });
      showAddress(true);
      return '';
    });

    bindSubmission(addressForm, async (event) => {
      if (event.submitter?.name === 'saveProgress') {
        await persistSwagDraft({ showAddressPage: true });
        await window.showMessageModal({ title: 'Post Training Survey', message: 'Your progress was saved.', icon: 'success', html: false });
        return '';
      }
      const incomplete = [...addressForm.querySelectorAll('[required]')].find((field) => !field.value.trim() || !field.validity.valid);
      if (incomplete) {
        throw invalid(incomplete.name === 'postalCode' ? 'Enter a Canadian postal code such as T5J 0N3.'
          : 'Enter your street address and choose a province or territory and city.', incomplete);
      }
      if (!(await confirmStaffBelowMinimum('submit this SWAG selection'))) return '';
      if (!boot.publicInvitation) await persistSwagDraft({ showAddressPage: true });
      return finishSwag({ ...selection, deliveryAddress: Object.fromEntries(new FormData(addressForm)) });
    });
  }

  const verification = document.getElementById('postTrainingSurveyVerificationForm');
  const questionnaire = document.getElementById('ptsPublicSurveyForm');
  const swag = document.getElementById('ptsPublicSwagForm');
  if (verification) initVerification(verification);
  if (questionnaire) initSurveyForm(questionnaire);
  if (swag) initSwag(swag);
})();
