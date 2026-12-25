'use strict';

// One instance per assignment. Clock changes flow into pay only in automatic mode.
class WorkSessionPaidHours {
  constructor(row, start, end) {
    this.setTimes(start, end);
    this.original = this.clock;
    this.previousHours = this.hours;
    const amount = row.manualPaidHours ?? row.paidHours;
    const hasAmount = amount != null && amount !== '';
    this.manual = row.paidHoursMode
      ? row.paidHoursMode === 'manual'
      : row.paid !== false && row.status !== 'absent' && hasAmount && Number(amount) !== this.hours;
    this.amount = this.manual ? amount : this.hours;
    this.enabled = row.paid !== false && row.status !== 'absent';
  }

  setTimes(start, end) {
    const minutes = (time) => {
      const [h, m] = String(time || '').split(':').map(Number);
      return h * 60 + m;
    };
    this.clock = [start, end].join('/');
    const length = minutes(end) - minutes(start);
    this.hours = length > 0 ? Number((length / 60).toFixed(2)) : 0;
    if (!this.manual) this.amount = this.hours;
  }

  get valid() {
    return this.amount !== '' && Number.isFinite(Number(this.amount)) && this.amount >= 0 && this.amount <= 24;
  }

  fields() {
    const amount = this.valid ? Number(Number(this.amount).toFixed(2)) : this.amount;
    return {
      paidHours: this.enabled ? amount : 0,
      paidHoursMode: this.manual ? 'manual' : 'auto',
      ...(!this.enabled && this.manual && { manualPaidHours: amount })
    };
  }

  bind(input, onChange) {
    this.input = input;
    this.reset = document.createElement('button');
    this.reset.type = 'button';
    this.reset.className = 'btn btn-link btn-sm p-0 text-decoration-none ws-reset-hours';
    this.reset.style.fontSize = '0.75rem';
    this.reset.title = 'Use scheduled hours';
    this.reset.setAttribute('aria-label', 'Use scheduled hours');
    this.reset.innerHTML = 'Manual <i class="bi bi-arrow-counterclockwise" aria-hidden="true"></i>';
    (input.closest('.input-group') || input).after(this.reset);
    this.reset.addEventListener('click', () => {
      this.useScheduledHours();
      onChange?.();
      input.focus();
    });
    input.addEventListener('input', () => {
      this.manual = true;
      this.amount = input.value;
      this.original = this.clock;
      this.previousHours = this.hours;
      this.reset.hidden = false;
      onChange?.();
    });
    input.addEventListener('change', () => this.render());
    this.render();
  }

  render() {
    if (!this.input) return;
    this.input.disabled = !this.enabled;
    this.input.value = !this.enabled ? '0.00' : this.valid ? Number(this.amount).toFixed(2) : this.amount;
    this.reset.hidden = !this.manual || !this.enabled;
  }

  useScheduledHours() {
    this.manual = false;
    this.amount = this.hours;
    this.render();
  }

  static async confirmChanges(rows) {
    const changed = rows.filter(({ pay }) => pay?.manual && pay.enabled && pay.original !== pay.clock);
    if (!changed.length) return true;
    const dialog = document.createElement('dialog');
    dialog.className = 'border-0 rounded-3 shadow p-4';
    dialog.style.width = 'min(32rem, 94vw)';
    dialog.setAttribute('aria-labelledby', 'ws-pay-question');
    dialog.innerHTML = '<form method="dialog"><h5 id="ws-pay-question">Update paid hours?</h5>' +
      '<div class="ws-pay-choices"></div><div class="d-flex flex-wrap gap-2 justify-content-end mt-4">' +
      '<button class="btn btn-outline-secondary" value="cancel">Cancel</button>' +
      '<button class="btn btn-primary" value="apply">Continue</button></div></form>';
    const choices = dialog.querySelector('.ws-pay-choices');
    const controls = changed.map(({ pay, name }) => {
      const label = document.createElement('label');
      label.className = 'd-block border-top pt-3 mt-3';
      const person = document.createElement('strong');
      person.textContent = name;
      const summary = document.createElement('div');
      summary.className = 'small text-muted mb-2';
      summary.textContent = 'Scheduled hours changed from ' + pay.previousHours.toFixed(2) + ' to ' + pay.hours.toFixed(2) + '.';
      const select = document.createElement('select');
      select.className = 'form-select';
      select.add(new Option('Keep paid hours (' + Number(pay.amount).toFixed(2) + ' h)', 'keep'));
      select.add(new Option('Recalculate (' + pay.hours.toFixed(2) + ' h)', 'auto'));
      label.append(person, summary, select);
      choices.append(label);
      return select;
    });
    document.body.append(dialog);
    const result = await new Promise((resolve) => {
      dialog.addEventListener('close', () => resolve(dialog.returnValue), { once: true });
      dialog.showModal();
    });
    dialog.remove();
    if (result !== 'apply') return false;
    changed.forEach(({ pay }, i) => {
      if (controls[i].value === 'auto') pay.useScheduledHours();
      pay.original = pay.clock;
      pay.previousHours = pay.hours;
    });
    return true;
  }
}
