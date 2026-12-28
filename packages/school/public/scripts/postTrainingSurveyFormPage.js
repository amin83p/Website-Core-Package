'use strict';

(function () {
  function bindDeliveryAddress() {
    const form = document.getElementById('ptsAdminSwagAddress');
    if (!form) return;
    const submit = form.querySelector('button[type="submit"]');
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (submit.disabled) return;
      const incomplete = [...form.querySelectorAll('[required]')].find((field) => !field.value.trim() || !field.validity.valid);
      submit.disabled = true;
      try {
        if (incomplete) throw new Error('Enter your street address, Canadian province or territory, city and postal code.');
        const csrfToken = document.querySelector('meta[name="csrf-token"]')?.content || '';
        const response = await fetch(form.dataset.apiUrl, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'CSRF-Token': csrfToken },
          body: JSON.stringify({
            deliveryAddress: Object.fromEntries(new FormData(form)),
            deliveryAddressVersion: Number(form.dataset.addressVersion)
          })
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || data.status !== 'success') throw new Error(data.message || 'Could not save the delivery address.');
        await window.showMessageModal({ title: 'SWAG delivery address', message: 'Delivery address saved.', icon: 'success', html: false });
        window.location.reload();
      } catch (error) {
        await window.showMessageModal({ title: 'SWAG delivery address', message: error.message, icon: 'error', html: false });
        submit.disabled = false;
        (incomplete || submit).focus();
      }
    });
  }

  document.addEventListener('DOMContentLoaded', async () => {
    bindDeliveryAddress();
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
