(function initSchoolPersonNewPersonContact(global) {
  'use strict';

  function renderNewPersonPhones({ container, phones, onSync, cardClass = 'border rounded p-2 mb-2' }) {
    if (!global.SchoolPersonPhoneFields) return;
    global.SchoolPersonPhoneFields.renderPhoneList({
      container,
      phones,
      cardClass,
      onPhonesChange: () => {
        phones.forEach((row) => {
          row.number = global.SchoolPersonPhoneFields.sanitizePhoneDigits(row.number);
        });
        try {
          global.SchoolPersonPhoneFields.assertPhonesUniquePerPerson(phones);
        } catch (error) {
          console.warn(error.message);
        }
        if (typeof onSync === 'function') onSync();
      }
    });
  }

  function renderNewPersonAddressCard({
    container,
    addresses,
    index,
    onSync,
    idPrefix = 'np-addr'
  }) {
    const addressApi = global.CanadianAddressFields;
    if (!container || !addressApi || !Array.isArray(addresses)) return;
    const row = addresses[index] || {};
    const prefix = `${idPrefix}-${index}`;
    const wrap = document.createElement('div');
    wrap.className = 'border rounded p-3 mb-2';
    wrap.innerHTML = (
      '<div class="row g-2" data-canadian-address>' +
        '<div class="col-md-3"><label class="form-label small">Type</label>' +
          '<select class="form-select form-select-sm addr-type">' +
            '<option value="home">Home</option><option value="mailing">Mailing</option>' +
            '<option value="work">Work</option><option value="other">Other</option>' +
          '</select></div>' +
        '<div class="col-md-9"><label class="form-label small">Line 1</label>' +
          '<input type="text" class="form-control form-control-sm addr-line1" autocomplete="off"></div>' +
        addressApi.provinceCityMarkup({ idPrefix: prefix, savedProvince: row.province || '', savedCity: row.city || '' }) +
        '<div class="col-md-3"><label class="form-label small">Postal Code</label>' +
          '<input type="text" class="form-control form-control-sm addr-postal"></div>' +
        '<div class="col-md-1 d-flex align-items-end">' +
          '<button type="button" class="btn btn-sm btn-outline-danger remove-address"><i class="bi bi-trash"></i></button>' +
        '</div>' +
      '</div>'
    );
    const block = wrap.querySelector('[data-canadian-address]');
    wrap.querySelector('.addr-type').value = row.type || 'home';
    wrap.querySelector('.addr-line1').value = row.line1 || '';
    wrap.querySelector('.addr-postal').value = row.postalCode || '';
    wrap.querySelector('.addr-type').addEventListener('change', (e) => {
      addresses[index].type = e.target.value;
      if (typeof onSync === 'function') onSync();
    });
    wrap.querySelector('.addr-line1').addEventListener('input', (e) => {
      addresses[index].line1 = e.target.value;
      if (typeof onSync === 'function') onSync();
    });
    wrap.querySelector('.addr-postal').addEventListener('input', (e) => {
      addresses[index].postalCode = e.target.value;
      if (typeof onSync === 'function') onSync();
    });
    addressApi.initCanadianAddressBlock(block, {
      savedProvince: row.province || '',
      savedCity: row.city || '',
      onChange: (state) => {
        if (state.province) addresses[index].province = state.province;
        if (state.city) addresses[index].city = state.city;
        if (typeof onSync === 'function') onSync();
      }
    });
    wrap.querySelector('.remove-address').addEventListener('click', () => {
      addresses.splice(index, 1);
      renderNewPersonAddresses({ container, addresses, onSync, idPrefix });
    });
    container.appendChild(wrap);
  }

  function renderNewPersonAddresses({ container, addresses, onSync, idPrefix = 'np-addr' }) {
    if (!container || !Array.isArray(addresses)) return;
    container.innerHTML = '';
    addresses.forEach((_, index) => {
      renderNewPersonAddressCard({ container, addresses, index, onSync, idPrefix });
    });
    if (typeof onSync === 'function') onSync();
  }

  function assertNewPersonPhonesValid(phones) {
    if (global.SchoolPersonPhoneFields) {
      global.SchoolPersonPhoneFields.assertPhonesUniquePerPerson(phones);
    }
  }

  function pushNewPersonAddressFromAutocomplete({ container, addresses, address, onSync, idPrefix = 'np-addr' }) {
    addresses.push({
      type: 'home',
      line1: String(address?.line1 || '').trim(),
      city: String(address?.city || '').trim(),
      province: String(address?.province || '').trim(),
      postalCode: String(address?.postalCode || '').trim()
    });
    renderNewPersonAddresses({ container, addresses, onSync, idPrefix });
    const block = container.lastElementChild?.querySelector('[data-canadian-address]');
    if (block && global.CanadianAddressFields) {
      global.CanadianAddressFields.setCanadianAddressProvinceCity(block, {
        province: String(address?.province || '').trim(),
        city: String(address?.city || '').trim()
      });
    }
  }

  global.SchoolPersonNewPersonContact = {
    renderNewPersonPhones,
    renderNewPersonAddresses,
    pushNewPersonAddressFromAutocomplete,
    assertNewPersonPhonesValid
  };
})(window);