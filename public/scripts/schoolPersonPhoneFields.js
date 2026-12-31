(function initSchoolPersonPhoneFields(global) {
  'use strict';

  const MAX_PHONE_DIGITS = 15;

  function sanitizePhoneDigits(raw) {
    return String(raw || '').replace(/\D/g, '').slice(0, MAX_PHONE_DIGITS);
  }

  function bindPhoneInput(input, onChange) {
    if (!input) return;
    input.setAttribute('inputmode', 'numeric');
    input.setAttribute('autocomplete', 'tel');
    input.setAttribute('pattern', '[0-9]*');
    input.maxLength = MAX_PHONE_DIGITS;
    const sync = () => {
      const digits = sanitizePhoneDigits(input.value);
      if (input.value !== digits) input.value = digits;
      if (typeof onChange === 'function') onChange(digits);
    };
    input.addEventListener('input', sync);
    input.addEventListener('paste', (event) => {
      event.preventDefault();
      const clipboard = event.clipboardData || global.clipboardData;
      const pasted = clipboard ? clipboard.getData('text') : '';
      input.value = sanitizePhoneDigits(pasted);
      sync();
    });
    sync();
  }

  function assertPhonesUniquePerPerson(phones) {
    const seen = new Set();
    (Array.isArray(phones) ? phones : []).forEach((row) => {
      const digits = sanitizePhoneDigits(row?.number);
      if (!digits) return;
      if (seen.has(digits)) {
        throw new Error('Each phone number must be unique on this person profile.');
      }
      seen.add(digits);
    });
  }

  function phoneRowHtml() {
    return (
      '<div class="row g-2 align-items-center">' +
        '<div class="col-md-4"><select class="form-select form-select-sm phone-type">' +
          '<option value="mobile">Mobile</option><option value="home">Home</option>' +
          '<option value="work">Work</option><option value="other">Other</option>' +
        '</select></div>' +
        '<div class="col-md-7"><input type="text" class="form-control form-control-sm phone-value" placeholder="Digits only" title="Digits only"></div>' +
        '<div class="col-md-1 text-end"><button type="button" class="btn btn-sm btn-outline-danger btn-remove-phone"><i class="bi bi-trash"></i></button></div>' +
      '</div>'
    );
  }

  function renderPhoneList({ container, phones, onPhonesChange, cardClass = 'border rounded p-2 mb-2 bg-white' }) {
    if (!container || !Array.isArray(phones)) return;
    container.innerHTML = '';
    phones.forEach((row, index) => {
      const card = document.createElement('div');
      card.className = cardClass;
      card.innerHTML = phoneRowHtml();
      const typeEl = card.querySelector('.phone-type');
      const valueEl = card.querySelector('.phone-value');
      typeEl.value = row.type || 'mobile';
      valueEl.value = sanitizePhoneDigits(row.number);
      typeEl.addEventListener('change', () => {
        phones[index].type = typeEl.value;
        if (typeof onPhonesChange === 'function') onPhonesChange();
      });
      bindPhoneInput(valueEl, (digits) => {
        phones[index].number = digits;
        if (typeof onPhonesChange === 'function') onPhonesChange();
      });
      card.querySelector('.btn-remove-phone').addEventListener('click', () => {
        phones.splice(index, 1);
        renderPhoneList({ container, phones, onPhonesChange, cardClass });
        if (typeof onPhonesChange === 'function') onPhonesChange();
      });
      container.appendChild(card);
    });
  }

  global.SchoolPersonPhoneFields = {
    MAX_PHONE_DIGITS,
    sanitizePhoneDigits,
    bindPhoneInput,
    assertPhonesUniquePerPerson,
    renderPhoneList,
    phoneRowHtml
  };
})(window);