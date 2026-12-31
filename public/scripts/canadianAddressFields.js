(function initCanadianAddressFields(global) {
  'use strict';

  const provincesConfig = () => global.canadianProvinces || {};
  function citiesJsonUrl(provinceCode) {
    const code = String(provinceCode || '').trim().toUpperCase();
    if (!code) return '';
    const raw = String(global.canadianProvincesAsset || '/scripts/canadianCities').trim();
    const qIndex = raw.indexOf('?');
    const pathPart = (qIndex >= 0 ? raw.slice(0, qIndex) : raw).replace(/\/$/, '');
    const query = qIndex >= 0 ? raw.slice(qIndex) : '';
    return `${pathPart}/${code}.json${query}`;
  }

  function locationKey(value) {
    return String(value || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  }

  function resolveProvinceCode(value) {
    const token = String(value || '').trim();
    if (!token) return '';
    const map = provincesConfig();
    const upper = token.toUpperCase();
    if (Object.prototype.hasOwnProperty.call(map, upper)) return upper;
    return Object.keys(map).find((code) => locationKey(map[code]) === locationKey(token)) || '';
  }

  function resolveProvinceName(value) {
    const code = resolveProvinceCode(value);
    return code ? provincesConfig()[code] : '';
  }

  function provinceCityMarkup({ idPrefix = '', savedProvince = '', savedCity = '' } = {}) {
    const map = provincesConfig();
    const regionCode = resolveProvinceCode(savedProvince);
    const prefix = idPrefix ? String(idPrefix) : `addr-${Math.random().toString(36).slice(2, 9)}`;
    const provId = `${prefix}-province`;
    const cityId = `${prefix}-city`;
    const filterId = `${prefix}-city-filter`;

    let provinceOptions = '<option value="">Select province or territory</option>';
    Object.entries(map).forEach(([code, name]) => {
      const citiesUrl = citiesJsonUrl(code);
      const selected = code === regionCode ? ' selected' : '';
      provinceOptions += `<option value="${name.replace(/"/g, '&quot;')}" data-cities="${citiesUrl.replace(/"/g, '&quot;')}"${selected}>${name.replace(/</g, '&lt;')}</option>`;
    });

    const legacyProvince = savedProvince && !regionCode
      ? `<div class="small text-warning mb-1" data-legacy-province-notice>Saved value: <strong>${String(savedProvince).replace(/</g, '&lt;')}</strong> (not in list)</div>`
      : '<div class="small text-warning mb-1 d-none" data-legacy-province-notice></div>';

    const legacyCity = savedCity && regionCode
      ? '<div class="small text-warning mb-1 d-none" data-legacy-city-notice></div>'
      : (savedCity ? `<div class="small text-warning mb-1" data-legacy-city-notice>Saved value: <strong>${String(savedCity).replace(/</g, '&lt;')}</strong> (not in list)</div>` : '<div class="small text-warning mb-1 d-none" data-legacy-city-notice></div>');

    return (
      '<div class="col-md-4" data-canadian-address-part="province">' +
        '<label class="form-label small">Province</label>' +
        legacyProvince +
        `<select class="form-select form-select-sm" id="${provId}" name="province" data-address-province>` +
          provinceOptions +
        '</select>' +
      '</div>' +
      '<div class="col-md-4" data-canadian-address-part="city">' +
        '<label class="form-label small">City</label>' +
        '<button type="button" class="btn btn-link btn-sm float-end p-0" data-city-filter-toggle aria-controls="' + filterId + '" aria-expanded="false" hidden>Filter list</button>' +
        legacyCity +
        `<input class="form-control form-control-sm mb-2" id="${filterId}" data-city-filter type="search" autocomplete="off" placeholder="Type part of the name" hidden>` +
        `<select class="form-select form-select-sm" id="${cityId}" name="city" data-address-city ${regionCode ? '' : 'disabled'}>` +
          (regionCode
            ? (savedCity ? `<option selected>${String(savedCity).replace(/</g, '&lt;')}</option>` : '<option value="">Loading cities…</option>')
            : '<option value="">Choose a province first</option>') +
        '</select>' +
        '<button type="button" class="btn btn-link btn-sm p-0" data-retry-cities hidden>Retry loading cities</button>' +
      '</div>'
    );
  }

  function updateLegacyProvinceNotice(rootEl, rawProvince) {
    const notice = rootEl.querySelector('[data-legacy-province-notice]');
    if (!notice) return;
    const code = resolveProvinceCode(rawProvince);
    if (!rawProvince || code) {
      notice.classList.add('d-none');
      notice.innerHTML = '';
      return;
    }
    notice.classList.remove('d-none');
    notice.innerHTML = `Saved value: <strong>${String(rawProvince).replace(/</g, '&lt;')}</strong> (not in list)`;
  }

  function updateLegacyCityNotice(rootEl, rawCity, matchedInList) {
    const notice = rootEl.querySelector('[data-legacy-city-notice]');
    if (!notice) return;
    if (!rawCity || matchedInList) {
      notice.classList.add('d-none');
      notice.innerHTML = '';
      return;
    }
    notice.classList.remove('d-none');
    notice.innerHTML = `Saved value: <strong>${String(rawCity).replace(/</g, '&lt;')}</strong> (not in list)`;
  }

  function readProvinceCityFromBlock(rootEl) {
    const provinceEl = rootEl.querySelector('[name="province"]');
    const cityEl = rootEl.querySelector('[name="city"]');
    const province = provinceEl?.value || '';
    const city = cityEl?.value || '';
    return { province, city };
  }

  function initCanadianAddressBlock(rootEl, options = {}) {
    if (!rootEl) return null;
    const province = rootEl.querySelector('[name="province"]') || rootEl.querySelector('[data-address-province]');
    const city = rootEl.querySelector('[name="city"]') || rootEl.querySelector('[data-address-city]');
    if (!province || !city) return null;

    const onChange = typeof options.onChange === 'function' ? options.onChange : null;
    let savedProvince = String(options.savedProvince || province.value || '').trim();
    let savedCity = String(options.savedCity || city.value || '').trim();

    const retry = rootEl.querySelector('[data-retry-cities]');
    const filter = rootEl.querySelector('[data-city-filter]');
    const toggle = rootEl.querySelector('[data-city-filter-toggle]');
    let request = 0;
    let names = [];
    let largest = [];
    let selectedCity = '';
    let cityMatched = false;

    function emitChange() {
      const state = readProvinceCityFromBlock(rootEl);
      if (!state.province && savedProvince) state.province = savedProvince;
      if (!state.city && savedCity) state.city = savedCity;
      if (onChange) onChange(state);
    }

    function renderOptions() {
      const query = locationKey(filter?.value.trim() || '');
      const matches = query ? names.filter((name) => locationKey(name).includes(query)) : names;
      const prompt = query ? (matches.length ? `Select from ${matches.length} matches` : 'No matches') : 'Select city or community';
      const fragment = document.createDocumentFragment();
      fragment.append(new Option(prompt, ''));
      const groups = query ? [['Matches', matches]] : [['Popular locations', largest], ['All communities', names]];
      groups.forEach(([label, entries]) => {
        const group = document.createElement('optgroup');
        group.label = label;
        entries.forEach((name) => group.append(new Option(name, name)));
        fragment.append(group);
      });
      city.replaceChildren(fragment);
      if (selectedCity) {
        const exact = matches.includes(selectedCity);
        city.value = exact ? selectedCity : '';
        cityMatched = exact || names.includes(selectedCity);
        if (!cityMatched && selectedCity) {
          city.add(new Option(selectedCity, selectedCity, true, true));
          cityMatched = false;
        }
      }
      updateLegacyCityNotice(rootEl, savedCity || selectedCity, cityMatched);
      emitChange();
    }

    function showFilter(open) {
      if (!filter || !toggle) return;
      filter.hidden = !open;
      toggle.setAttribute('aria-expanded', String(open));
      toggle.textContent = open ? 'Clear filter' : 'Filter list';
      if (open) filter.focus();
      else filter.value = '';
    }

    toggle?.addEventListener('click', () => {
      showFilter(filter.hidden);
      if (filter.hidden) renderOptions();
    });
    city.addEventListener('change', () => {
      selectedCity = city.value;
      savedCity = selectedCity;
      cityMatched = names.includes(selectedCity);
      updateLegacyCityNotice(rootEl, savedCity, cityMatched);
      emitChange();
    });
    filter?.addEventListener('input', renderOptions);
    filter?.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        city.focus();
      }
    });

    async function loadCities(saved = '') {
      const current = ++request;
      const url = province.selectedOptions[0]?.dataset.cities;
      if (retry) retry.hidden = true;
      showFilter(false);
      if (toggle) toggle.hidden = true;
      city.disabled = true;
      city.replaceChildren(new Option(url ? 'Loading cities…' : 'Choose a province first', ''));
      if (!url) {
        emitChange();
        return;
      }
      const cityToLoad = saved || savedCity;
      if (cityToLoad) {
        city.add(new Option(cityToLoad, cityToLoad, true, true));
        city.disabled = false;
      }
      try {
        const result = await fetch(url, { referrerPolicy: 'no-referrer' });
        if (!result.ok) throw new Error('City list unavailable');
        const data = await result.json();
        if (current !== request) return;
        names = Array.isArray(data.names) ? data.names : [];
        largest = Array.isArray(data.largest) ? data.largest : [];
        selectedCity = cityToLoad ? names.find((name) => locationKey(name) === locationKey(cityToLoad)) || cityToLoad : '';
        cityMatched = Boolean(selectedCity && names.some((name) => locationKey(name) === locationKey(selectedCity)));
        renderOptions();
        city.disabled = false;
        if (toggle) toggle.hidden = names.length < 150;
        if (selectedCity) city.value = names.includes(selectedCity) ? selectedCity : selectedCity;
        updateLegacyCityNotice(rootEl, cityToLoad, cityMatched);
      } catch {
        if (current !== request) return;
        if (city.options[0]) city.options[0].text = 'Could not load cities';
        if (retry) retry.hidden = false;
      }
      emitChange();
    }

    province.addEventListener('change', () => {
      savedProvince = province.value || savedProvince;
      savedCity = '';
      selectedCity = '';
      updateLegacyProvinceNotice(rootEl, savedProvince);
      emitChange();
      loadCities();
    });
    retry?.addEventListener('click', () => loadCities(city.value));

    updateLegacyProvinceNotice(rootEl, savedProvince);
    const regionCode = resolveProvinceCode(savedProvince);
    if (regionCode && !province.value) {
      province.value = provincesConfig()[regionCode];
    }
    loadCities(savedCity);

    const api = {
      setProvinceCity({ province: nextProvince = '', city: nextCity = '' } = {}) {
        savedProvince = String(nextProvince || '').trim();
        savedCity = String(nextCity || '').trim();
        const code = resolveProvinceCode(savedProvince);
        if (code) province.value = provincesConfig()[code];
        else province.value = '';
        updateLegacyProvinceNotice(rootEl, savedProvince);
        loadCities(savedCity);
      },
      readState: () => readProvinceCityFromBlock(rootEl)
    };
    rootEl.__canadianAddressApi = api;
    return api;
  }

  function setCanadianAddressProvinceCity(rootEl, values = {}) {
    const api = rootEl?.__canadianAddressApi;
    if (api) api.setProvinceCity(values);
    else initCanadianAddressBlock(rootEl, { savedProvince: values.province, savedCity: values.city });
  }

  function initAllCanadianAddressBlocks() {
    document.querySelectorAll('[data-canadian-address]').forEach((el) => {
      const provinceEl = el.querySelector('[name="province"]');
      const cityEl = el.querySelector('[name="city"]');
      initCanadianAddressBlock(el, {
        savedProvince: provinceEl?.value || '',
        savedCity: cityEl?.value || ''
      });
    });
  }

  global.CanadianAddressFields = {
    locationKey,
    resolveProvinceCode,
    resolveProvinceName,
    citiesJsonUrl,
    provinceCityMarkup,
    initCanadianAddressBlock,
    setCanadianAddressProvinceCity,
    initAllCanadianAddressBlocks
  };
})(window);