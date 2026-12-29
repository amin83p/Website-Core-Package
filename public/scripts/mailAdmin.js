(() => {
  'use strict';
  const form = document.getElementById('emailProviderProfileForm');
  if (!form) return;
  const initial = JSON.parse(document.getElementById('mailInitial').textContent);
  const root = form.dataset.root === 'true';
  const container = document.getElementById('mailRows');
  const status = document.getElementById('mailStatus');
  const field = name => form.elements.namedItem(name);
  const rows = () => Array.from(container.children);
  const read = row => ({
    email: row.querySelector('[data-field=email]').value.trim().toLowerCase(),
    purpose: row.querySelector('[data-field=purpose]').value.trim(),
    active: row.querySelector('[data-field=active]').checked
  });
  const routes = [...form.querySelectorAll('[data-route]')];
  function refresh() {
    const available = [];
    for (const row of rows()) {
      const box = read(row);
      const radio = row.querySelector('[type=radio]');
      radio.disabled = !box.active || form.dataset.canChoose !== 'true';
      if (!box.active) radio.checked = false;
      row.querySelector('[data-test]').hidden = !(form.dataset.canTest === 'true' && box.active &&
        box.email && box.email === row.dataset.saved);
      if (box.active && box.email) available.push(box.email);
    }
    for (const select of routes) {
      const previous = select.value || (!select.length && initial.routes[select.dataset.route]) || '';
      select.replaceChildren(new Option('Unassigned', ''), new Option('Default mailbox', 'default'));
      for (const email of available) select.add(new Option(email, email));
      if (previous && previous !== 'default' && !available.includes(previous)) {
        select.add(new Option('Unavailable · ' + previous, previous));
      }
      select.value = previous;
    }
    form.querySelectorAll('[data-provider]').forEach(part => {
      part.hidden = part.dataset.provider !== field('provider').value;
    });
    if (field('apiKey')) field('apiKey').disabled = field('provider').value !== 'resend';
    field('isDefault').disabled = form.dataset.canChoose !== 'true' || !field('isActive').checked;
    if (!field('isActive').checked) field('isDefault').checked = false;
  }

  function addRow(box = { email: '', purpose: '', active: true }) {
    const row = document.getElementById('mailRowTemplate').content.firstElementChild.cloneNode(true);
    row.dataset.saved = box.active ? box.email : '';
    row.querySelector('[data-field=email]').value = box.email;
    row.querySelector('[data-field=purpose]').value = box.purpose;
    row.querySelector('[data-field=active]').checked = box.active;
    row.querySelector('[type=radio]').checked = initial.defaultFrom
      ? box.email === initial.defaultFrom : !container.children.length;
    row.querySelectorAll('[data-field]').forEach(input => { input.disabled = !root; });
    const remove = row.querySelector('[data-remove]');
    remove.hidden = !root;
    remove.addEventListener('click', () => {
      row.remove();
      if (!container.children.length) addRow();
      refresh();
    });
    container.append(row);
    return row;
  }
  initial.mailboxes.forEach(addRow);
  if (!container.children.length && root) addRow();
  document.getElementById('addMailbox')?.addEventListener('click', () => {
    addRow().querySelector('[data-field=email]').focus();
    refresh();
  });
  form.addEventListener('input', event => {
    if (!event.target.matches('[data-route]')) refresh();
  });
  refresh();

  function payload(test, mailbox) {
    const settings = {
      mailboxes: rows().map(read),
      routes: Object.fromEntries(routes.map(select => [select.dataset.route, select.value])),
      sharedOrgIds: [...form.querySelectorAll('[data-share]:checked')].map(input => input.value)
    };
    for (const key of ['applicationName','staffDomain','tenantId','clientId','certificateId','domains','description']) {
      settings[key] = field(key)?.value.trim();
    }
    for (const flag of form.querySelectorAll('[data-flag]')) settings[flag.name] = flag.checked;
    const context = { expectedOrgId: form.dataset.expectedOrg, actionStateId: field('actionStateId').value };
    if (test) return { ...context, test, mailbox, certificateId: settings.certificateId,
      tenantId: settings.tenantId, clientId: settings.clientId };
    const selected = form.querySelector('input[name=defaultMailbox]:checked');
    return {
      ...context, label: field('label').value, provider: field('provider').value,
      defaultFromEmail: selected ? read(selected.closest('.mail-row')).email : '',
      isActive: field('isActive').checked, isDefault: field('isDefault').checked,
      allowPersonal: settings.allowPersonal && field('provider').value === 'microsoft365',
      apiKey: field('provider').value === 'resend' ? field('apiKey')?.value : '',
      mailSettings: settings
    };
  }
  // Native validation must reveal the first invalid field before the browser focuses it.
  form.addEventListener('invalid', event => {
    if (event.target !== form.querySelector(':invalid')) return;
    const panel = event.target.closest('[role="tabpanel"]');
    if (panel && !panel.classList.contains('active')) {
      const tab = document.getElementById(panel.getAttribute('aria-labelledby'));
      window.bootstrap.Tab.getOrCreateInstance(tab).show();
    }
  }, true);

  let pending = false;
  async function post(test, mailbox) {
    if (pending) return;
    pending = true;
    status.className = 'alert alert-info';
    status.textContent = test ? 'Checking…' : 'Saving…';
    form.querySelectorAll('button').forEach(button => { button.disabled = true; });
    try {
      const result = await fetch(form.action + (test ? '/test' : ''), {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'x-ajax-request': 'true',
          'CSRF-Token': document.querySelector('meta[name="csrf-token"]')?.content || '' },
        body: JSON.stringify(payload(test, mailbox))
      });
      const data = await result.json();
      if (!result.ok || data.status !== 'success') throw new Error(data.message || 'Request failed.');
      status.className = 'alert alert-success text-break';
      status.textContent = data.message;
      if (!test) window.location.assign(form.dataset.return);
    } catch (error) {
      status.className = 'alert alert-danger text-break';
      status.textContent = error.message;
    } finally {
      if (test || status.classList.contains('alert-danger')) status.scrollIntoView({ block: 'nearest' });
      pending = false;
      form.querySelectorAll('button').forEach(button => { button.disabled = false; });
    }
  }
  form.addEventListener('submit', event => { event.preventDefault(); post(); });
  form.addEventListener('click', event => {
    const button = event.target.closest('[data-test]');
    if (button) post(button.dataset.test, button.closest('.mail-row')?.dataset.saved);
  });
})();
