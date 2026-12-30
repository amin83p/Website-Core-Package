(() => {
  'use strict';
  const form = document.getElementById('emailProviderProfileForm');
  if (!form) return;
  const initial = JSON.parse(document.getElementById('mailInitial').textContent);
  const root = form.dataset.root === 'true';
  const container = document.getElementById('mailRows');
  const notify = (icon, title, message, buttons) =>
    window.showMessageModal({ icon, title, message, buttons, html: false });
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
  function reveal(input) {
    const panel = input.closest('[role="tabpanel"]');
    if (panel && !panel.classList.contains('active')) {
      const tab = document.getElementById(panel.getAttribute('aria-labelledby'));
      window.bootstrap.Tab.getOrCreateInstance(tab).show();
    }
    input.focus();
  }

  // Use the shared dialog once per submission, including fields on hidden tabs.
  form.addEventListener('invalid', async event => {
    event.preventDefault();
    const input = event.target;
    if (input !== form.querySelector(':invalid')) return;
    const label = input.name === 'defaultMailbox' ? 'Default mailbox' : input.closest('label')?.firstChild?.textContent.trim();
    await notify('warning', label ? 'Check ' + label : 'Check provider details', input.validationMessage);
    reveal(input);
  }, true);

  let pending = false;
  let connectionRevision = 0;
  form.addEventListener('input', event => {
    if (!['certificateId', 'tenantId', 'clientId', 'provider'].includes(event.target.name)) return;
    connectionRevision++;
  });

  const tests = { certificate: 'Certificate check', connection: 'Microsoft connection test', mail: 'Test email' };
  async function request(test, body) {
    const loading = window.showLoading?.(test ? 'Checking…' : 'Saving…');
    try {
      const result = await fetch(form.action + (test ? '/test' : ''), {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'x-ajax-request': 'true',
          'CSRF-Token': document.querySelector('meta[name="csrf-token"]')?.content || '' },
        body: JSON.stringify(body)
      });
      const data = await result.json().catch(() => null);
      if (!data) throw new Error('The server returned an unexpected response. Check your session and try again.');
      if (result.status === 409 && Array.isArray(data.conflictingRoutes)) return data;
      if (!result.ok || data.status !== 'success') throw new Error(data.message || 'Request failed.');
      return data;
    } finally {
      if (loading) window.hideLoading(loading);
    }
  }

  async function resolveConflicts(data) {
    const conflicts = routes.filter(select => data.conflictingRoutes.includes(select.dataset.route));
    if (!conflicts.length || form.dataset.canRoute !== 'true') throw new Error(data.message);
    const save = 'Keep existing routes and save';
    const review = 'Review routing';
    const choice = await notify('warning', 'Delivery categories already assigned',
      data.message + ' You can save this profile with just those categories set to Unassigned.', [
        { text: review, class: 'btn-secondary' }, { text: save, class: 'btn-primary' }
      ]);
    if (choice === review) reveal(conflicts[0]);
    if (choice !== save) return false;
    for (const select of conflicts) select.value = '';
    return true;
  }

  async function post(test, mailbox) {
    if (pending) return;
    const revision = connectionRevision;
    const stale = () => (test === 'certificate' || test === 'connection') && revision !== connectionRevision;
    pending = true;
    const buttons = form.querySelectorAll('button[type="submit"], button[data-test]');
    buttons.forEach(button => { button.disabled = true; });
    try {
      let data = await request(test, payload(test, mailbox));
      if (stale()) return;
      if (!test && data.conflictingRoutes) {
        if (!await resolveConflicts(data)) return;
        data = await request(null, payload());
      }
      if (data.status !== 'success') throw new Error(data.message);
      await notify('success', tests[test] || 'Provider saved', data.message);
      if (!test) window.location.assign(form.dataset.return);
    } catch (error) {
      if (stale()) return;
      await notify('error', tests[test] || 'Could not save provider', error.message);
    } finally {
      pending = false;
      buttons.forEach(button => { button.disabled = false; });
    }
  }
  form.addEventListener('submit', event => { event.preventDefault(); post(); });
  form.addEventListener('click', event => {
    const button = event.target.closest('[data-test]');
    if (button) post(button.dataset.test, button.closest('.mail-row')?.dataset.saved);
  });
})();
