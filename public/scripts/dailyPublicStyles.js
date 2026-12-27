(function initDailyStyleEditor() {
  'use strict';

  const form = document.querySelector('[data-style-editor]');
  if (!form) return;
  const page = form.closest('[data-daily-style]');
  const select = form.elements.namedItem('style');
  const cancel = form.querySelector('[data-style-cancel]');
  const apply = form.querySelector('[type="submit"]');
  const status = form.querySelector('[role="status"]');
  const date = form.dataset.date;
  let live = page.dataset.dailyStyle;

  function preview() {
    const changed = select.value !== live;
    page.dataset.dailyStyle = select.value;
    cancel.disabled = apply.disabled = !changed;
    const liveName = Array.from(select.options).find(option => option.value === live).text;
    status.textContent = (changed ? 'Only you see this preview. ' : '') + 'Live for ' + date + ' · ' + liveName;
  }

  select.addEventListener('change', preview);
  cancel.addEventListener('click', () => {
    select.value = live;
    preview();
    select.focus();
  });

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (apply.disabled) return;
    select.disabled = cancel.disabled = apply.disabled = true;
    status.textContent = 'Saving…';
    try {
      const response = await fetch(form.action, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json',
          'X-CSRF-Token': document.querySelector('meta[name="csrf-token"]')?.content || ''
        },
        body: JSON.stringify({ dateKey: date, style: select.value })
      });
      const result = await response.json();
      if (!response.ok || result.status !== 'success') {
        throw new Error(result.message || 'Could not save the style.');
      }
      live = result.style;
      preview();
      status.textContent = 'Saved. ' + status.textContent;
    } catch (error) {
      preview();
      status.textContent = 'Preview only. ' + error.message;
    } finally {
      select.disabled = false;
    }
  });
  select.value = live;
  preview();
})();
