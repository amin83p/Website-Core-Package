'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { Script } = require('node:vm');
const ejs = require('ejs');
const styles = require('../MVC/controllers/styleController');

const root = path.resolve(__dirname, '..');
const stylesheet = path.join(root, 'public/styles/main.css');

function isolatedStylesheet(t) {
  const files = new Map([[stylesheet, fs.readFileSync(stylesheet, 'utf8')]]);
  t.mock.method(fs.promises, 'readFile', async file => files.get(file));
  t.mock.method(fs.promises, 'writeFile', async (file, value) => files.set(file, value));
  return files;
}

async function render(controller) {
  let view;
  await controller({ query: {}, user: { name: 'Demo' } }, {
    render(name, locals) {
      const template = fs.readFileSync(path.join(root, 'MVC/views', name + '.ejs'), 'utf8');
      const html = ejs.render(template, locals);
      const script = new Script(html.match(/<script>([\s\S]*?)<\/script>/)[1]);
      view = { ...locals, html, script };
    }
  });
  return view;
}

async function save(body, expectedStatus = 200) {
  const res = {
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    json(data) { this.data = data; }
  };
  await styles.saveStyles({ body, headers: { 'x-ajax-request': 'true' } }, res);
  assert.equal(res.statusCode, expectedStatus);
  assert.equal(res.data.status, expectedStatus === 200 ? 'success' : 'error');
}

test('site color pickers preview and persist without overwriting scoped layout settings', async t => {
  const files = isolatedStylesheet(t);
  const original = files.get(stylesheet);
  const { grouped, html, script } = await render(styles.showStyleEditor);
  const form = Object.fromEntries(Object.values(grouped).flat().map(({ key, value }) => [key, value]));
  const changes = { '--color-site-soft': '#f4efff', '--color-site-accent': '#503685' };
  for (const [key, value] of Object.entries(changes)) {
    assert.equal(html.split('name="' + key + '"').length, 2);
    assert.ok(html.includes('id="picker' + key + '"'));
    assert.ok(html.includes('var(' + key + ')'));
    const input = {}, picker = {}, preview = {};
    const { updateVar } = runPreview(script, input, picker, preview);
    updateVar(key, value);
    assert.equal(input.value, value);
    assert.equal(picker.value, value);
    assert.equal(preview[key], value);
  }
  await save({ ...form, ...changes });
  assert.equal(files.get(stylesheet + '.backup'), original);
  let expected = original;
  for (const [key, value] of Object.entries(changes)) {
    expected = expected.replace(key + ': ' + form[key], key + ': ' + value);
  }
  assert.equal(files.get(stylesheet), expected);
  const reloaded = await render(styles.showStyleEditor);
  assert.deepEqual(Object.fromEntries(reloaded.grouped['Site Colors'].map(v => [v.key, v.value])), changes);
});

function runPreview(script, input, picker, preview) {
  const context = { document: {
    querySelector: () => input,
    getElementById: id => id === 'themeForm' ? { addEventListener() {} } : picker,
    documentElement: { style: { setProperty(key, value) { preview[key] = value; } } }
  } };
  script.runInNewContext(context);
  return context;
}

test('Dashboard Styler preserves site links and supports custom icon colors', async t => {
  isolatedStylesheet(t);
  await save({ '--color-site-soft': '#ffeedd', '--color-site-accent': '#883311' });
  const { dashVars } = await render(styles.showDashboardStyler);
  assert.equal(dashVars.iconBg, '#ffeedd');
  assert.equal(dashVars.iconColor, '#883311');
  await save({ '--dash-icon-bg': dashVars.iconBg, '--dash-icon-color': '#122334' });
  await save({ '--color-site-soft': '#eaf0ff', '--color-site-accent': '#374777' });
  const custom = await render(styles.showDashboardStyler);
  assert.equal(custom.dashVars.iconBg, '#eaf0ff');
  assert.equal(custom.dashVars.iconColor, '#122334');
  await save({ '--dash-icon-color': '#374777' });
  await save({ '--color-site-accent': '#263859' });
  assert.equal((await render(styles.showDashboardStyler)).dashVars.iconColor, '#263859');
});

test('invalid site colors are rejected before any write', async t => {
  const files = isolatedStylesheet(t);
  const original = files.get(stylesheet);
  await save({ '--color-site-soft': '#xyz', '--color-site-accent': '#112233' }, 400);
  assert.equal(files.size, 1);
  assert.equal(files.get(stylesheet), original);
});
