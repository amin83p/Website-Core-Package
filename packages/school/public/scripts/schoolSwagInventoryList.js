(function () {
  const boot = window.__SWAG_INVENTORY_BOOT__ || {};
  const options = Array.isArray(boot.swagOptions) ? boot.swagOptions : [];
  const byId = new Map(options.map((row) => [String(row.id), row]));

  const swagEl = document.getElementById('swagInvSwagId');
  const sizeEl = document.getElementById('swagInvSizeId');
  const colorEl = document.getElementById('swagInvColorId');

  function fillSelect(selectEl, rows, placeholder) {
    if (!selectEl) return;
    selectEl.innerHTML = '<option value="">' + placeholder + '</option>' + (rows || []).map((row) => (
      '<option value="' + row.id + '">' + row.name + '</option>'
    )).join('');
    selectEl.disabled = !rows || !rows.length;
  }

  swagEl?.addEventListener('change', () => {
    const swag = byId.get(String(swagEl.value || ''));
    fillSelect(sizeEl, swag?.sizes || [], 'Select size…');
    fillSelect(colorEl, swag?.colors || [], 'Select color…');
  });

  document.getElementById('swagInvSaveBtn')?.addEventListener('click', async () => {
    const payload = {
      swagId: swagEl?.value || '',
      sizeId: sizeEl?.value || '',
      colorId: colorEl?.value || '',
      direction: document.getElementById('swagInvDirection')?.value || 'in',
      quantity: document.getElementById('swagInvQuantity')?.value || '1',
      transactionDate: document.getElementById('swagInvDate')?.value || '',
      notes: document.getElementById('swagInvNotes')?.value || ''
    };
    try {
      const response = await fetch('/school/swag/inventory/api/transactions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'X-Requested-With': 'XMLHttpRequest'
        },
        body: JSON.stringify(payload),
        credentials: 'same-origin'
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || result.status !== 'success') throw new Error(result.message || 'Unable to save transaction.');
      if (typeof showMessageModal === 'function') {
        await showMessageModal({ title: 'Saved', message: result.message || 'Transaction recorded.', icon: 'success', buttons: [{ text: 'OK', class: 'btn-success' }] });
      }
      window.location.reload();
    } catch (error) {
      if (typeof showMessageModal === 'function') {
        await showMessageModal({ title: 'Error', message: error.message || 'Unable to save.', icon: 'error', buttons: [{ text: 'OK', class: 'btn-danger' }] });
      }
    }
  });
})();