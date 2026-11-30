const test = require('node:test');
const assert = require('node:assert/strict');

const packageNavigationService = require('../MVC/services/packageNavigationService');
const {
  resolveSectionPackageKey,
  findPackageRootSection,
  resolveDashboardBackHref,
  buildSectionOpenUrl
} = require('../MVC/controllers/dashboardController');

const ALL_SECTIONS = Object.freeze([
  {
    id: '122740',
    name: 'SCHOOL',
    active: true,
    mainDashboardDisplay: true,
    category: 'SCHOOL',
    packageName: 'SCHOOL',
    homeURL: '',
    subsections: [{ id: '330563' }]
  },
  {
    id: '330563',
    name: 'SCHOOL_ACADEMIA',
    active: true,
    mainDashboardDisplay: false,
    category: 'SCHOOL',
    packageName: 'SCHOOL',
    homeURL: '',
    subsections: [{ id: '999001' }]
  },
  {
    id: '910001',
    name: 'PTE',
    active: true,
    mainDashboardDisplay: true,
    category: 'PTE',
    homeURL: '/pte/dashboard',
    subsections: []
  }
]);

test('resolveSectionPackageKey maps nested school section names to SCHOOL', () => {
  assert.equal(resolveSectionPackageKey({ name: 'SCHOOL_ACADEMIA', category: 'SCHOOL' }), 'SCHOOL');
  assert.equal(resolveSectionPackageKey({ name: 'SCHOOL', category: 'SCHOOL' }), 'SCHOOL');
});

test('findPackageRootSection resolves package main dashboard section', () => {
  const academia = ALL_SECTIONS.find((s) => s.name === 'SCHOOL_ACADEMIA');
  const root = findPackageRootSection(academia, ALL_SECTIONS);
  assert.equal(root?.name, 'SCHOOL');
});

test('resolveDashboardBackHref points nested sections at package root nav', () => {
  const academia = ALL_SECTIONS.find((s) => s.name === 'SCHOOL_ACADEMIA');
  const href = resolveDashboardBackHref(academia, ALL_SECTIONS, { id: 'U1' });
  assert.equal(href, buildSectionOpenUrl(ALL_SECTIONS[0], true));
  assert.equal(href, '/dashboard/section-nav/SCHOOL');
  assert.notEqual(href, '/dashboard');
});

test('resolveDashboardBackHref on package root hub prefers package home URL', () => {
  const pteRoot = ALL_SECTIONS.find((s) => s.name === 'PTE');
  const href = resolveDashboardBackHref(pteRoot, ALL_SECTIONS, { id: 'U1' });
  assert.equal(href, '/pte/dashboard');
});

test('resolveDashboardBackHref on package root hub avoids global main dashboard', () => {
  const schoolRoot = ALL_SECTIONS.find((s) => s.name === 'SCHOOL');
  packageNavigationService.resetCache();
  const href = resolveDashboardBackHref(schoolRoot, ALL_SECTIONS, { id: 'U1' });
  assert.notEqual(href, '/dashboard');
  assert.equal(href, '/dashboard/section-nav/SCHOOL');
});