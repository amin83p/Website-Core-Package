(function () {
  const form = document.getElementById('notificationRuleForm');
  const config = document.getElementById('ncTemplateEditorConfig');
  if (!form || !config) return;
  const catalog = JSON.parse(config.dataset.tokens || '{}');
  const defaults = JSON.parse(config.dataset.monitoringTemplates || '{}');
  const ruleType = form.querySelector('#ruleType');
  const label = form.querySelector('#ruleLabel');
  const actionState = form.querySelector('[name="actionStateId"]');

  form.querySelectorAll('[data-nc-template-editor]').forEach((editor) => {
    const audience = editor.dataset.ncTemplateEditor;
    const fields = Object.fromEntries([...editor.querySelectorAll('[data-template-field]')].map((field) => [field.dataset.templateField, field]));
    const htmlSource = fields.bodyHtmlTemplate;
    const sourceMode = editor.querySelector('[data-template-source-mode]');
    const tokenSelect = editor.querySelector('[data-template-tokens]');
    const tokenHelp = editor.querySelector('[data-template-token-help]');
    const insert = editor.querySelector('[data-template-insert]');
    const status = editor.querySelector('[data-template-status]');
    const defaultButton = editor.querySelector('[data-template-default]');
    const previewPane = editor.querySelector('[data-template-preview-pane]');
    let tokenList = [];
    let target = htmlSource;
    let previewRequest;

    function showStatus(message, isError = false) {
      status.textContent = message;
      status.classList.toggle('d-none', !message);
      status.classList.toggle('text-danger', isError);
      status.classList.toggle('text-muted', !isError);
    }

    function updateTokenHelp() {
      tokenHelp.textContent = tokenList.find((entry) => entry.token === tokenSelect.value)?.description || '';
      insert.disabled = !tokenSelect.value || previewPane.classList.contains('active');
    }

    function refreshTokens() {
      const selected = tokenSelect.value;
      const tokens = catalog[ruleType.value]?.[audience] || [];
      tokenList = tokens.filter(({ token }) => {
        if (target === fields.subjectTemplate) return !/(?:_HTML|_LIST|_TABLE|_ROLLUP|_REPORT)$/.test(token);
        if (target === fields.bodyTextTemplate) return !token.endsWith('_HTML');
        return true;
      });
      tokenSelect.replaceChildren(new Option('Choose a token', ''), ...tokenList.map(({ token }) => new Option(`{{${token}}}`, token)));
      tokenSelect.value = tokenList.some(({ token }) => token === selected) ? selected : '';
      defaultButton?.classList.toggle('d-none', ruleType.value !== 'student_attendance_monitoring');
      updateTokenHelp();
    }

    async function refreshPreview() {
      if (!catalog[ruleType.value]?.[audience]?.length) return;
      previewRequest?.abort();
      const request = new AbortController();
      previewRequest = request;
      showStatus('Rendering preview…');
      const headers = { Accept: 'application/json', 'X-AJAX-Request': 'true', 'Content-Type': 'application/json' };
      const csrf = typeof resolveCsrfToken === 'function' ? resolveCsrfToken() : '';
      if (csrf) headers['x-csrf-token'] = csrf;
      try {
        const response = await fetch('/school/notification-center/rules/email-template-preview', {
          method: 'POST', headers, signal: request.signal,
          body: JSON.stringify({
            actionStateId: actionState?.value,
            ruleType: ruleType.value,
            audience,
            label: label.value,
            useHtmlSource: sourceMode?.value === 'true',
            templates: Object.fromEntries(Object.entries(fields).map(([key, field]) => [key, field.value]))
          })
        });
        const result = await response.json();
        if (request.signal.aborted) return;
        if (!response.ok || result.status !== 'ok') throw new Error(result.message || 'Could not render the preview.');
        editor.querySelector('[data-template-preview-subject]').textContent = result.subject || '';
        editor.querySelector('[data-template-preview-text]').textContent = result.plainText || '';
        editor.querySelector('[data-template-preview-frame]').srcdoc = result.htmlBody || '';
        showStatus((result.warnings || []).join(' '), Boolean(result.warnings?.length));
      } catch (error) {
        if (!request.signal.aborted) showStatus(error.message || 'Could not render the preview.', true);
      }
    }

    function updateSourceMode() {
      if (!sourceMode || !htmlSource.value.trim()) return;
      sourceMode.value = 'true';
      form.querySelector('#emailBodyModeHtml').checked = true;
    }

    Object.values(fields).forEach((field) => {
      field.addEventListener('focus', () => { target = field; refreshTokens(); });
    });
    htmlSource.addEventListener('input', updateSourceMode);
    editor.addEventListener('shown.bs.tab', (event) => {
      const selected = event.target.dataset.bsTarget;
      if (selected === `#${audience}TemplatePane-preview`) void refreshPreview();
      else target = selected === `#${audience}TemplatePane-text` ? fields.bodyTextTemplate : htmlSource;
      refreshTokens();
    });
    editor.querySelector('[data-template-refresh]').addEventListener('click', refreshPreview);
    tokenSelect.addEventListener('change', updateTokenHelp);
    insert.addEventListener('click', () => {
      if (!tokenSelect.value) return;
      const value = `{{${tokenSelect.value}}}`;
      const { selectionStart, selectionEnd } = target;
      if (target.value.length - (selectionEnd - selectionStart) + value.length > target.maxLength) return;
      target.setRangeText(value, selectionStart, selectionEnd, 'end');
      if (target === htmlSource) updateSourceMode();
      target.focus();
    });
    defaultButton?.addEventListener('click', () => {
      const values = { subjectTemplate: defaults.subject, bodyHtmlTemplate: defaults.bodyHtml, bodyTextTemplate: defaults.bodyText };
      for (const [key, field] of Object.entries(fields)) {
        if (!field.value.trim()) field.value = values[key] || '';
      }
      if (previewPane.classList.contains('active')) void refreshPreview();
    });
    ruleType.addEventListener('change', () => {
      previewRequest?.abort();
      refreshTokens();
      if (previewPane.classList.contains('active')) void refreshPreview();
    });
    refreshTokens();
  });
})();
