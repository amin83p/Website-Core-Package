'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const ejs = require('ejs');
const { Script } = require('node:vm');

const root = path.resolve(__dirname, '..');
const views = ['MVC/views', 'packages/school/MVC/views'].map(p => path.join(root, p));

function render(file, locals) {
  const filename = path.join(root, file);
  return ejs.render(fs.readFileSync(filename, 'utf8'), locals, { filename, views });
}

const locals = {
  title: 'Dashboard', user: { id: 'U1', firstName: 'Alex' }, activeOrgName: 'Organization',
  websitePolicy: {}, newUrl: '/dashboard', showDashboardSummary: false, bootstrapGroups: [],
  dashboardSections: [{ id: 'm1', name: 'Courses', title: 'Courses', href: '/courses' }],
  dashboardSection: {}, dashboardKey: 'section-test', dashboardTitle: 'My section',
  dashboardSubtitle: '', dashboardBackHref: '/dashboard', dashboardBackLabel: 'Dashboard',
  schoolSectionDashboardHref: '/school', ieltsSectionDashboardHref: '/ielts',
  firstName: 'Alex', heroActions: [], primarySections: [], activityLinks: [],
  withdrawals: [], stats: { byType: {} }, selectedSkillId: '', skillOptions: [], sectionCount: 0,
  tableName: 'Outlines', listUrl: '/school/teaching-outlines', data: [], pagination: {}, filters: {},
  staticAssetUrl: url => url + '?v=sample'
};

function styles(body, pageCss) {
  const html = render('MVC/views/layouts/layout.ejs', { ...locals, body, pageCss });
  const head = html.slice(0, html.indexOf('</head>'));
  return [...head.matchAll(/href="\/styles\/(\w+)\.css\?v=sample"/g)].map(m => m[1]);
}

const pages = {
  main: ['MVC/views/dashboard'],
  learner: ['packages/pte/MVC/views/pte/dashboard'],
  tools: [
    'MVC/views/systemSettings/dashboard', 'MVC/views/dashboard/bootstrapSetup',
    'MVC/views/dashboard/sectionUnavailable', 'packages/school/MVC/views/school/withdrawal/dashboard',
    'packages/school/MVC/views/school/teachingOutline/dashboard'
  ],
  section: [
    'MVC/views/dashboard/sectionSubDashboard', 'MVC/views/newsletter/dashboard',
    'MVC/views/news/center', 'MVC/views/admin/debugHub', 'packages/credit/MVC/views/credit/dashboard',
    'packages/ielts/MVC/views/ielts/dashboard', 'packages/ielts/MVC/views/ielts/scoringDashboard',
    'packages/benchpath/MVC/views/benchpath/dashboard', 'packages/school/MVC/views/school/dashboard',
    'packages/school/MVC/views/school/exam/examHome', 'packages/school/MVC/views/school/report/reportHome'
  ]
};

for (const [kind, paths] of Object.entries(pages)) {
  for (const file of paths) {
    test(file + ' loads the shared theme and only its own dashboard styles', () => {
      const body = render(file + '.ejs', locals);
      const expected = ['siteTheme', 'dashboardWorkspace'];
      if (kind === 'section') expected.push('dashboardSection');
      if (kind === 'learner') expected.push('dashboardLearner');
      assert.deepEqual(styles(body).filter(s => /^(siteTheme|dashboard)/.test(s)), expected);
      for (const match of body.matchAll(/<script>([\s\S]*?)<\/script>/g)) new Script(match[1]);
      if (kind === 'section') {
        assert.match(body, /data-view="compact"/);
        assert.match(body, /SearchLauncher"/);
        assert.equal(body.includes('id="section-testModuleCustomizeToggle"'), file.endsWith('sectionSubDashboard'));
      }
    });
  }
}

test('the homepage shares the theme and other pages stay independent', () => {
  assert.deepEqual(styles('', 'homePage.css').filter(s => ['siteTheme', 'homePage'].includes(s)), ['siteTheme', 'homePage']);
  assert.ok(!styles('<article>Other screen</article>').some(s => /^(siteTheme|dashboard)/.test(s)));
});

test('main dashboard help is a separate box after the modules and before the footer', () => {
  const layout = body => render('MVC/views/layouts/layout.ejs', { ...locals, body });
  const html = layout(render('MVC/views/dashboard.ejs', locals));
  const content = html.slice(html.indexOf('id="modulesContainer"'), html.indexOf('</main>'));
  assert.equal(html.split('id="dashboardHelpTitle"').length - 1, 1);
  assert.match(content, /class="dashboard-help-box"[\s\S]*id="dashboardHelpTitle"[^>]*>Need Help\?[\s\S]*href="\/docs"/);
  assert.doesNotMatch(layout(render('MVC/views/dashboard/sectionSubDashboard.ejs', locals)), /dashboardHelpTitle/);
});

test('Attention Needed starts collapsed even for admins with the bootstrap shortcut', () => {
  for (const canViewBootstrapShortcut of [true, false]) {
    const html = render('MVC/views/dashboard.ejs', {
      ...locals, showDashboardSummary: true, canViewBootstrapShortcut,
      access: { showLogCard: true }, stats: { sections: 3, dashboardSections: 1, logHealth: 'danger' }
    });
    assert.match(html, /Attention Needed/);
    assert.match(html, /data-bs-target="#dashboardAttentionCards" aria-expanded="false"/);
    assert.match(html, /class="collapse mt-2\s*" id="dashboardAttentionCards"/);
    assert.match(html, /System Logs/);
  }
});
