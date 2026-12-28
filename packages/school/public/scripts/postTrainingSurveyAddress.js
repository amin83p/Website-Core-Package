'use strict';

for (const fields of document.querySelectorAll('[data-canadian-address]')) {
  const province = fields.querySelector('[name="province"]');
  const city = fields.querySelector('[name="city"]');
  const retry = fields.querySelector('[data-retry-cities]');
  const filter = fields.querySelector('[data-city-filter]');
  const toggle = fields.querySelector('[data-city-filter-toggle]');
  const key = value => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  let request = 0;
  let names = [];
  let largest = [];
  let selectedCity = '';

  function renderOptions() {
    const query = key(filter.value.trim());
    const matches = query ? names.filter(name => key(name).includes(query)) : names;
    const prompt = query ? (matches.length ? 'Select from ' + matches.length + ' matches' : 'No matches') : 'Select city or community';
    const options = document.createDocumentFragment();
    options.append(new Option(prompt, ''));
    const groups = query ? [['Matches', matches]] : [['Popular locations', largest], ['All communities', names]];
    for (const [label, entries] of groups) {
      const group = document.createElement('optgroup');
      group.label = label;
      for (const name of entries) group.append(new Option(name, name));
      options.append(group);
    }
    city.replaceChildren(options);
    if (selectedCity) city.value = matches.includes(selectedCity) ? selectedCity : '';
  }

  function showFilter(open) {
    filter.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    toggle.textContent = open ? 'Clear filter' : 'Filter list';
    if (open) filter.focus();
    else filter.value = '';
  }

  toggle.addEventListener('click', () => {
    showFilter(filter.hidden);
    if (filter.hidden) renderOptions();
  });
  city.addEventListener('change', () => { selectedCity = city.value; });
  filter.addEventListener('input', renderOptions);
  filter.addEventListener('keydown', event => {
    if (event.key === 'Enter') {
      event.preventDefault();
      city.focus();
    }
  });

  async function loadCities(saved = '') {
    const current = ++request;
    const url = province.selectedOptions[0]?.dataset.cities;
    retry.hidden = true;
    showFilter(false);
    toggle.hidden = true;
    city.disabled = true;
    city.replaceChildren(new Option(url ? 'Loading cities…' : 'Choose a province first', ''));
    if (!url) return;

    // Keep a resumed selection in FormData even during a slow download.
    if (saved) {
      city.add(new Option(saved, saved, true, true));
      city.disabled = false;
    }
    try {
      const result = await fetch(url, { referrerPolicy: 'no-referrer' });
      if (!result.ok) throw new Error('City list unavailable');
      const data = await result.json();
      if (current !== request) return;
      names = data.names;
      largest = data.largest;
      selectedCity = saved ? names.find(name => key(name) === key(saved)) || '' : '';
      renderOptions();
      city.disabled = false;
      toggle.hidden = names.length < 150;
    } catch {
      if (current !== request) return;
      city.options[0].text = 'Could not load cities';
      retry.hidden = false;
    }
  }

  province.addEventListener('change', () => loadCities());
  retry.addEventListener('click', () => loadCities(city.value));
  loadCities(city.value);
}
