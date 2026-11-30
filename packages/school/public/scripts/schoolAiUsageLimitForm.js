(function () {
  'use strict';

  function showAiAssistMessage(options) {
    if (window.SchoolAiAssistMessaging && typeof window.SchoolAiAssistMessaging.show === 'function') {
      return window.SchoolAiAssistMessaging.show(options);
    }
    if (typeof showMessageModal === 'function') {
      return showMessageModal(options);
    }
    return Promise.resolve();
  }

  function initSchoolAiUsageLimitForm(config) {
    const form = document.getElementById('usageLimitForm');
    const linesHost = document.getElementById('usageLimitLinesHost');
    const limitsJsonInput = document.getElementById('limitsJson');
    const limitUserId = document.getElementById('limitUserId');
    const limitUserDisplay = document.getElementById('limitUserDisplay');
    const btnOpenLimitUserPicker = document.getElementById('btnOpenLimitUserPicker');
    const btnAddServiceLine = document.getElementById('btnAddUsageLimitService');
    const btnAddAllServices = document.getElementById('btnAddUsageLimitAllServices');
    const formMode = String(config?.formMode || 'create');
    const defaultPeriod = String(config?.defaultPeriod || 'monthly');
    const periodTypes = Array.isArray(config?.periodTypes) && config.periodTypes.length
      ? config.periodTypes
      : ['daily', 'weekly', 'monthly', 'yearly', 'all_time'];

    function periodLabel(token) {
      const map = {
        daily: 'Daily',
        weekly: 'Weekly',
        monthly: 'Monthly',
        yearly: 'Yearly',
        all_time: 'All time'
      };
      return map[String(token)] || String(token);
    }

    const serviceOptions = Array.isArray(config?.serviceOptions) ? config.serviceOptions : [];

    function defaultLine() {
      return {
        appliesTo: '',
        periodType: defaultPeriod,
        maxTotalTokens: 0,
        maxRequestCount: 0,
        isActive: true
      };
    }

    let lines = Array.isArray(config?.limitLines) && config.limitLines.length
      ? config.limitLines.map((row) => ({
        appliesTo: String(row.appliesTo || ''),
        periodType: String(row.periodType || defaultPeriod),
        maxTotalTokens: Number(row.maxTotalTokens) || 0,
        maxRequestCount: Number(row.maxRequestCount) || 0,
        isActive: row.isActive !== false
      }))
      : [defaultLine()];

    function setLimitUser(item) {
      const row = item && typeof item === 'object' ? item : null;
      const id = String(row?.id || row?.userId || '').trim();
      if (!id) return;
      limitUserId.value = id;
      const label = [row?.fullName, row?.displayName, row?.email, row?.username]
        .map((v) => String(v || '').trim())
        .find(Boolean) || id;
      limitUserDisplay.value = `${label} (${id})`;
    }

    function serviceLabel(appliesTo) {
      if (appliesTo === 'all_services') return 'All services';
      const hit = serviceOptions.find((s) => String(s.serviceKey) === String(appliesTo));
      return hit?.label || appliesTo || '—';
    }

    function buildPeriodSelect(selected) {
      const token = String(selected || defaultPeriod);
      const options = periodTypes.map((p) => {
        const sel = token === String(p) ? ' selected' : '';
        return `<option value="${p}"${sel}>${periodLabel(p)}</option>`;
      });
      return `<select class="form-select form-select-sm js-limit-period" required>${options.join('')}</select>`;
    }

    function buildServiceSelect(selected) {
      const options = ['<option value="">Select service…</option>',
        `<option value="all_services"${selected === 'all_services' ? ' selected' : ''}>All services</option>`]
        .concat(serviceOptions.map((svc) => {
          const key = String(svc.serviceKey || '');
          const sel = selected === key ? ' selected' : '';
          return `<option value="${key}"${sel}>${svc.label || key}</option>`;
        }));
      return `<select class="form-select form-select-sm js-limit-applies" required>${options.join('')}</select>`;
    }

    function renderLines() {
      if (!linesHost) return;
      linesHost.innerHTML = lines.map((line, index) => `
        <tr data-line-index="${index}">
          <td>${buildPeriodSelect(line.periodType)}</td>
          <td>${buildServiceSelect(line.appliesTo)}</td>
          <td><input type="number" min="0" class="form-control form-control-sm js-limit-tokens" value="${line.maxTotalTokens}"></td>
          <td><input type="number" min="0" class="form-control form-control-sm js-limit-requests" value="${line.maxRequestCount}"></td>
          <td class="text-center">
            <input type="checkbox" class="form-check-input js-limit-active" ${line.isActive !== false ? 'checked' : ''}>
          </td>
          <td class="text-end">
            <button type="button" class="btn btn-outline-danger btn-sm js-remove-limit-line" title="Remove" ${lines.length < 2 ? 'disabled' : ''}>
              <i class="bi bi-trash"></i>
            </button>
          </td>
        </tr>
      `).join('');
    }

    function readLinesFromDom() {
      return [...linesHost.querySelectorAll('tr[data-line-index]')].map((tr) => ({
        periodType: String(tr.querySelector('.js-limit-period')?.value || defaultPeriod).trim(),
        appliesTo: String(tr.querySelector('.js-limit-applies')?.value || '').trim(),
        maxTotalTokens: Number.parseInt(String(tr.querySelector('.js-limit-tokens')?.value || 0), 10) || 0,
        maxRequestCount: Number.parseInt(String(tr.querySelector('.js-limit-requests')?.value || 0), 10) || 0,
        isActive: Boolean(tr.querySelector('.js-limit-active')?.checked)
      }));
    }

    function syncLinesFromDom() {
      lines = readLinesFromDom();
    }

    function applyAllServicesForPeriod(period) {
      const p = String(period || defaultPeriod).trim();
      syncLinesFromDom();
      lines = lines.filter((row) => String(row.periodType) !== p);
      lines.push({
        appliesTo: 'all_services',
        periodType: p,
        maxTotalTokens: 0,
        maxRequestCount: 0,
        isActive: true
      });
      renderLines();
    }

    linesHost?.addEventListener('click', (event) => {
      const btn = event.target.closest('.js-remove-limit-line');
      if (!btn) return;
      syncLinesFromDom();
      const tr = btn.closest('tr[data-line-index]');
      const idx = Number.parseInt(tr?.getAttribute('data-line-index') || '-1', 10);
      if (idx < 0 || lines.length < 2) return;
      lines.splice(idx, 1);
      renderLines();
    });

    linesHost?.addEventListener('change', (event) => {
      if (!event.target.classList.contains('js-limit-applies')) return;
      if (String(event.target.value) !== 'all_services') return;
      syncLinesFromDom();
      const tr = event.target.closest('tr[data-line-index]');
      const idx = Number.parseInt(tr?.getAttribute('data-line-index') || '-1', 10);
      if (idx < 0) return;
      const period = String(lines[idx]?.periodType || defaultPeriod);
      lines = lines.filter((row, i) => String(row.periodType) !== period || i === idx);
      lines[idx].appliesTo = 'all_services';
      renderLines();
      showAiAssistMessage({
        title: 'All services',
        icon: 'info',
        message: `All services replaces other service lines for the ${period} period only.`,
        buttons: [{ text: 'OK', class: 'btn-primary' }]
      });
    });

    btnAddServiceLine?.addEventListener('click', () => {
      syncLinesFromDom();
      const newLine = defaultLine();
      if (lines.some((row) => (
        String(row.periodType) === newLine.periodType && row.appliesTo === 'all_services'
      ))) {
        showAiAssistMessage({
          title: 'All services active',
          icon: 'warning',
          message: `Remove the All services row for ${newLine.periodType} before adding individual services for that period.`,
          buttons: [{ text: 'OK', class: 'btn-primary' }]
        });
        return;
      }
      lines.push(newLine);
      renderLines();
    });

    btnAddAllServices?.addEventListener('click', () => {
      applyAllServicesForPeriod(defaultPeriod);
    });

    if (formMode === 'create') {
      btnOpenLimitUserPicker?.addEventListener('click', () => {
        if (!window.GenericPicker) {
          showAiAssistMessage({
            title: 'User picker',
            icon: 'warning',
            message: 'The user picker is not available on this page.',
            buttons: [{ text: 'OK', class: 'btn-primary' }]
          });
          return;
        }
        const factory = window.GenericPickerPresets && typeof window.GenericPickerPresets.user === 'function'
          ? window.GenericPickerPresets.user
          : null;
        const pickerConfig = factory
          ? factory({
            title: 'Select user for usage limit',
            icon: 'bi-person-badge',
            apiEndpoint: '/school/identity/api/taggable-users',
            placeholder: 'Search users...',
            multiselect: false,
            onSelect: (item) => setLimitUser(item)
          })
          : {
            title: 'Select user for usage limit',
            apiEndpoint: '/school/identity/api/taggable-users',
            multiselect: false,
            onSelect: (item) => setLimitUser(item)
          };
        window.GenericPicker.open(pickerConfig);
      });
    }

    form?.addEventListener('submit', (event) => {
      if (!String(limitUserId?.value || '').trim()) {
        event.preventDefault();
        showAiAssistMessage({
          title: 'User required',
          icon: 'warning',
          message: 'Choose a user before saving.',
          buttons: [{ text: 'OK', class: 'btn-primary' }]
        });
        return;
      }
      const payload = readLinesFromDom();
      const keySet = new Set();
      for (let i = 0; i < payload.length; i += 1) {
        const line = payload[i];
        if (!line.appliesTo) {
          event.preventDefault();
          showAiAssistMessage({
            title: 'Service required',
            icon: 'warning',
            message: `Choose a service on line ${i + 1}.`,
            buttons: [{ text: 'OK', class: 'btn-primary' }]
          });
          return;
        }
        const dupKey = `${line.periodType}\0${line.appliesTo}`;
        if (keySet.has(dupKey)) {
          event.preventDefault();
          showAiAssistMessage({
            title: 'Duplicate',
            icon: 'warning',
            message: `${serviceLabel(line.appliesTo)} is already listed for ${line.periodType}.`,
            buttons: [{ text: 'OK', class: 'btn-primary' }]
          });
          return;
        }
        keySet.add(dupKey);
        if (!line.maxTotalTokens && !line.maxRequestCount) {
          event.preventDefault();
          showAiAssistMessage({
            title: 'Cap required',
            icon: 'warning',
            message: `Set max tokens and/or max requests on line ${i + 1} (${serviceLabel(line.appliesTo)}, ${line.periodType}).`,
            buttons: [{ text: 'OK', class: 'btn-primary' }]
          });
        }
      }
      if (limitsJsonInput) limitsJsonInput.value = JSON.stringify(payload);
    });

    renderLines();
  }

  window.initSchoolAiUsageLimitForm = initSchoolAiUsageLimitForm;
})();