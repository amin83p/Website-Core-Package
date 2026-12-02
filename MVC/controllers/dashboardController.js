// MVC/controllers/dashboardController.js
const dataService = require('../services/dataService'); 
const accessService = require('../services/security/accessControl'); 
const firstRunBootstrapService = require('../services/firstRunBootstrapService');
const { SECTIONS, OPERATIONS } = require('../../config/accessConstants');
const adminCheckersService = require('../services/adminChekersService');
const packageNavigationService = require('../services/packageNavigationService');
const { resolveSectionDisplayTitle } = require('../utils/sectionDisplay');
const {
  applyModuleOrder,
  applyHiddenModules,
  getModuleKey,
  validateDashboardKey,
  validateNavigationPreferences,
  validatePinnedModulesAgainstNative,
  validateModuleOrderKeys,
  extractNavigationPreferences
} = require('../utils/dashboardModuleOrder');
const sectionNavigationPreferencesService = require('../services/sectionNavigationPreferencesService');
const dashboardPinnedModuleService = require('../services/dashboardPinnedModuleService');
const sectionsOperationsCatalogCacheService = require('../services/cache/sectionsOperationsCatalogCacheService');
const dashboardHeroFeedService = require('../services/dashboardHeroFeedService');
const {
  buildDashboardAllSectionsCacheKey,
  readDashboardAllSectionsCache,
  writeDashboardAllSectionsCache
} = require('../services/cache/dashboardFilteredSectionsCacheService');

function isNavigatorSection(section) {
  return section?.navigatorSection === true;
}

/** Full section catalog for resolving navigator topology; access checks still run per tile. */
async function loadDashboardSectionContext(user) {
  const [scopedSections, catalogSections, contextSymbols] = await Promise.all([
    sectionsOperationsCatalogCacheService.getSectionsForUser(user),
    sectionsOperationsCatalogCacheService.getCatalogSections(),
    dataService.getContextSymbols(user)
  ]);
  const allSections = Array.isArray(catalogSections) && catalogSections.length
    ? catalogSections
    : (Array.isArray(scopedSections) ? scopedSections : []);
  return { scopedSections, allSections, contextSymbols };
}

const MAIN_DASHBOARD_SORT_PRIORITY = [
  { name: 'SCHOOL', category: 'SCHOOL', sectionId: '122740', rank: 1 },
  { name: 'PTE', category: 'PTE', sectionId: '910001', rank: 2 }
];

function getMainDashboardRank(section) {
  const name = String(section?.name || '').trim().toUpperCase();
  const category = String(section?.category || '').trim().toUpperCase();
  const sectionId = String(section?.id || '').trim();

  const match = MAIN_DASHBOARD_SORT_PRIORITY.find((entry) => (
    entry.rank > 0 &&
    (entry.name === name || entry.category === category || entry.sectionId === sectionId)
  ));

  return match ? match.rank : Number.MAX_SAFE_INTEGER;
}

function getSubsectionRefs(section) {
  return (section?.subsections || [])
    .map((s) => ({ id: s?.id || s, name: s?.name }))
    .filter((r) => r.id || r.name);
}

function resolveSectionRef(allSections, ref) {
  const list = Array.isArray(allSections) ? allSections : [];
  if (!ref) return null;
  const byId = ref.id ? list.find((s) => String(s?.id || '') === String(ref.id)) : null;
  if (byId) return byId;
  const refName = String(ref.name || '').trim().toUpperCase();
  if (!refName) return null;
  return list.find((s) => String(s?.name || '').trim().toUpperCase() === refName) || null;
}

async function hasSectionAccess(user, section, allSections, visited = new Set()) {
  if (!section || section.active !== true) return false;

  const key = String(section?.id || section?.name || '').trim();
  if (key) {
    if (visited.has(key)) return false;
    visited.add(key);
  }

  // Navigator sections are folder-like containers: visible only if at least one child is accessible.
  if (isNavigatorSection(section)) {
    const refs = getSubsectionRefs(section);
    if (refs.length === 0) return false;
    for (const ref of refs) {
      const child = resolveSectionRef(allSections, ref);
      if (!child) continue;
      const childVisited = new Set(visited);
      if (await hasSectionAccess(user, child, allSections, childVisited)) return true;
    }
    return false;
  }

  const sectionKey = String(section?.name || section?.id || '').trim().toUpperCase();
  if (sectionKey === 'SCHOOL_ATTENDANCES') {
    try {
      const { userCanOpenAttendanceMatrix } = require('../../packages/school/MVC/services/school/attendanceMatrixAccessService');
      return await userCanOpenAttendanceMatrix(user, '');
    } catch (_) {
      // Fall back to generic operation checks when school package is unavailable.
    }
  }

  if (sectionKey === 'SCHOOL_SESSION_STUDENT_CASES') {
    try {
      const { userCanOpenStudentCaseSection } = require('../../packages/school/MVC/services/school/studentCaseAccessService');
      return await userCanOpenStudentCaseSection(user, '');
    } catch (_) {
      // Fall back to generic operation checks when school package is unavailable.
    }
  }

  const ops = section.operations || [];
  if (ops.length === 0) return false;
  for (const op of ops) {
    const opId = op.id || op;
    const result = await accessService.evaluateAccess({
      user,
      sectionId: section.id,
      operationId: opId
    });
    if (result.allowed) return true;
  }
  return false;
}
/* ============================================================
   HELPER: Filter Sections by Permission
============================================================ */
async function filterAccessibleSections(user, sections) {
    const allowed = [];
    for (const section of sections) {
        if (section.active !== true || section.dashboardDisplay !== true) continue;
        if (await hasSectionAccess(user, section, sections)) allowed.push(section);
    }
    return allowed;
}

/** All accessible operational sections (exclude navigator sections) */
async function filterAllAccessibleOperationalSections(user, sections) {
    const allowed = [];
    for (const section of sections) {
        if (section.active !== true) continue;
        if (isNavigatorSection(section)) continue;
        if (await hasSectionAccess(user, section, sections)) allowed.push(section);
    }
    return allowed;
}

/** Home dashboard tiles only: sections with mainDashboardDisplay === true */
async function filterMainDashboardSections(user, sections) {
    const allowed = [];
    for (const section of sections) {
        if (section.active !== true || section.mainDashboardDisplay !== true) continue;
        if (await hasSectionAccess(user, section, sections)) allowed.push(section);
    }
    return allowed;
}

/** Sub-dashboard tiles: active + Show in Dashboard (dashboardDisplay), plus access checks */
async function filterAccessibleSubsections(user, sections, allSectionsForResolution = sections) {
    const allowed = [];
    for (const section of sections) {
        if (section.active !== true || section.dashboardDisplay !== true) continue;
        if (await hasSectionAccess(user, section, allSectionsForResolution)) allowed.push(section);
    }
    return allowed;
}

/* ============================================================
   HELPER: Attach Symbols to Sections (Waterfall Match)
============================================================ */
function mapSymbolsToSections(sections, symbols, user) {
    if (!symbols || symbols.length === 0) return sections;

    const activeOrgId = user?.activeOrgId ? String(user.activeOrgId) : null;

    return sections.map(section => {
        // Standardize Name (e.g. "User Management" -> "USER_MANAGEMENT")
        const searchKey = (section.name || '').trim().toUpperCase().replace(/\s+/g, '_');
        const sectionId = String(section.id || '').trim();

        // Find candidates: match by name, tag (case-insensitive), or section id
        const candidates = symbols.filter(s => {
            const symName = (s.name || '').trim().toUpperCase();
            const tagMatch = Array.isArray(s.tags) && s.tags.some(
                t => String(t || '').trim().toUpperCase() === searchKey
            );
            const idMatch = sectionId && Array.isArray(s.tags) && s.tags.some(
                t => String(t || '').trim() === sectionId
            );
            return symName === searchKey || tagMatch || idMatch;
        });

        if (candidates.length === 0) return section;

        let bestMatch = candidates[0];

        // // 2. Priority A: Active Organization Match
        // if (activeOrgId && activeOrgId !== 'SYSTEM') {
        //     bestMatch = candidates.find(s => String(s.orgId) === activeOrgId);
        // }

        // // 3. Priority B: System/Global Match (Fallback)
        // if (!bestMatch) {
        //     bestMatch = candidates.find(s => !s.orgId);
        // }

        // 4. Attach
        if (bestMatch) {
            section.customIcon = {
                type: bestMatch.type,
                value: bestMatch.value
            };
        }
        return section;
    });
}

function normalizeDashboardSortToken(sortToken = '') {
  const token = String(sortToken || '').trim().toLowerCase();
  return ['name_asc', 'name_desc', 'access_asc', 'access_desc'].includes(token)
    ? token
    : 'name_asc';
}

function buildDashboardSearchText(section = {}) {
  const parts = [
    section?.name,
    section?.displayText,
    section?.description,
    section?.message,
    section?.category
  ];
  return parts
    .map((row) => String(row || '').trim())
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
}

function applyDashboardSectionSearchSort(rows = [], { q = '', sort = 'name_asc' } = {}) {
  const normalizedSort = normalizeDashboardSortToken(sort);
  const searchQuery = String(q || '').trim().toLowerCase();
  let list = Array.isArray(rows) ? rows.slice() : [];

  if (searchQuery) {
    list = list.filter((section) => buildDashboardSearchText(section).includes(searchQuery));
  }

  list.sort((a, b) => {
    const nameA = String(a?.name || '').toLowerCase();
    const nameB = String(b?.name || '').toLowerCase();
    const accessA = Number(a?.minimumAccessRequirement || 0);
    const accessB = Number(b?.minimumAccessRequirement || 0);
    switch (normalizedSort) {
      case 'name_desc':
        return nameB.localeCompare(nameA);
      case 'access_asc':
        return accessA - accessB || nameA.localeCompare(nameB);
      case 'access_desc':
        return accessB - accessA || nameA.localeCompare(nameB);
      case 'name_asc':
      default:
        return nameA.localeCompare(nameB);
    }
  });

  return list;
}

function buildDashboardAllSectionsCacheKeyWithPackages(user) {
  const baseKey = buildDashboardAllSectionsCacheKey(user);
  const snap = packageNavigationService.getNavigationSnapshot();
  const disabled = Array.isArray(snap?.disabledPackageIds) ? snap.disabledPackageIds.slice().sort() : [];
  const navStamp = Number(snap?.refreshedAt) || 0;
  return `${baseKey}|nav:${navStamp}|off:${disabled.join(',')}`;
}

async function getAllAccessibleOperationalSectionsMapped(user) {
  await packageNavigationService.ensureNavigationRegistryFresh();
  const cacheKey = buildDashboardAllSectionsCacheKeyWithPackages(user);
  const cachedRows = readDashboardAllSectionsCache(cacheKey);
  if (cachedRows) return cachedRows;

  const [allSections, contextSymbols] = await Promise.all([
    sectionsOperationsCatalogCacheService.getSectionsForUser(user),
    dataService.getContextSymbols(user)
  ]);

  let accessibleSections = await filterAllAccessibleOperationalSections(user, allSections);
  accessibleSections = mapSymbolsToSections(accessibleSections, contextSymbols, user);
  accessibleSections = packageNavigationService.filterSectionsExcludingDisabledPackages(accessibleSections);

  writeDashboardAllSectionsCache(cacheKey, accessibleSections);
  return Array.isArray(accessibleSections) ? accessibleSections.slice() : [];
}

async function getAllAccessibleSections(req, res) {
  try {
    const sort = normalizeDashboardSortToken(req.query?.sort || 'name_asc');
    const q = String(req.query?.q || '').trim();
    const mappedSections = await getAllAccessibleOperationalSectionsMapped(req.user);
    const sections = applyDashboardSectionSearchSort(mappedSections, { q, sort });
    res.json({
      status: 'success',
      sections,
      total: sections.length,
      source: 'all_accessible_non_nav'
    });
  } catch (error) {
    console.error('Dashboard AllSections Error:', error);
    res.status(500).json({ status: 'error', message: 'Failed to load all accessible sections.' });
  }
}

function sortMainDashboardSectionsForDisplay(rows = []) {
  const list = Array.isArray(rows) ? rows.slice() : [];
  return list.sort((a, b) => {
    const accessDelta = (a.minimumAccessRequirement ?? 0) - (b.minimumAccessRequirement ?? 0);
    if (accessDelta !== 0) return accessDelta;

    const rankDelta = getMainDashboardRank(a) - getMainDashboardRank(b);
    if (rankDelta !== 0) return rankDelta;

    return String(a.name || '').localeCompare(String(b.name || ''));
  });
}

/* ============================================================
   VIEW: Show Main Dashboard
============================================================ */
async function showDashboard(req, res) {
  try {
    const isAdminHomeUser = adminCheckersService.isAdmin(req.user)
      || adminCheckersService.isOrgAdmin(req.user)
      || Boolean(String(req.user?.systemAccessProfileId || '').trim());
    if (!isAdminHomeUser) {
      const packageHome = packageNavigationService.getPrimaryDashboardHref(req.user, { fallback: '' });
      if (packageHome && packageHome !== '/dashboard') {
        return res.redirect(302, packageHome);
      }
    }

    await packageNavigationService.ensureNavigationRegistryFresh();

    // 1. Fetch Data
    const [allSections, contextSymbols, sectionCategories, firstRunBootstrap] = await Promise.all([
        sectionsOperationsCatalogCacheService.getSectionsForUser(req.user),
        // ✅ USE NEW DEDICATED FUNCTION
        dataService.getContextSymbols(req.user),
        dataService.getSectionCategories(),
        firstRunBootstrapService.resolveUserBootstrapContext(req.user)
    ]);
    // 2. Filter Sections
    let accessibleSections = await filterMainDashboardSections(req.user, allSections);
    accessibleSections = packageNavigationService.filterSectionsExcludingDisabledPackages(accessibleSections);

    const singleSectionRedirect = resolveSingleMainDashboardRedirect(accessibleSections);
    if (singleSectionRedirect) return res.redirect(302, singleSectionRedirect);

    // 3. Map Symbols
    accessibleSections = mapSymbolsToSections(accessibleSections, contextSymbols, req.user);

    // 4. Sort
    const dashboardSections = sortMainDashboardSectionsForDisplay(accessibleSections);

    const canViewSystemStat = async (sectionId, operationId) => {
      if (adminCheckersService.isAdmin(req.user)) return true;
      try {
        const evaluation = await accessService.evaluateAccess({
          user: req.user,
          sectionId,
          operationId,
          ipAddress: req.ip
        });
        return !!evaluation.allowed;
      } catch (error) {
        return false;
      }
    };

    const [canViewLogStats, canViewActionStateStats] = await Promise.all([
      canViewSystemStat(SECTIONS.LOGS, OPERATIONS.DELETE_ALL),
      canViewSystemStat(SECTIONS.ACTION_STATES, OPERATIONS.DELETE_ALL)
    ]);

    const canViewBootstrapShortcut = Boolean(
      adminCheckersService.isAdmin(req.user)
      || adminCheckersService.isSuperAdmin(req.user)
    );

    const showDashboardSummary = Boolean(
      adminCheckersService.isAdmin(req.user)
      || String(req.user?.systemAccessProfileId || '').trim()
    );

    const [logStats, actionStateStats] = await Promise.all([
      canViewLogStats ? dataService.getSystemLogStats() : Promise.resolve(null),
      canViewActionStateStats ? dataService.getSystemActionStateStats() : Promise.resolve(null)
    ]);


    res.render('dashboard', {
      title: 'Dashboard',
      user: req.user || null,
      includeModal: true,
      includeModal_FileImport: true,
      newUrl: 'sections',
      dashboardSections,
      sectionCategories,
      websitePolicy: req.websitePolicy || {},
      showDashboardSummary,
      canViewBootstrapShortcut,
      firstRunBootstrap,
      //
      stats: {
        sections: allSections.length, 
        dashboardSections: dashboardSections.length,
        logCount: logStats ? logStats.logCount : 0,
        logSize: logStats ? logStats.logSize : '0 B',
        logHealth: logStats ? logStats.logHealth : 'secondary',
        logMessage: logStats ? logStats.logMessage : '',
        actionStateCount: actionStateStats ? actionStateStats.actionStateCount : 0,
        actionStateHealth: actionStateStats ? actionStateStats.actionStateHealth : 'secondary',
        actionStateMessage: actionStateStats ? actionStateStats.actionStateMessage : ''
      },
      access: {
        showLogCard: canViewLogStats,
        showActionStateCard: canViewActionStateStats
      },                 
    });

  } catch (error) {
    console.error('Dashboard Error:', error);
    res.status(500).render('error', { title: 'Error', message: 'Error loading dashboard', user: req.user || null });
  }
}

/* ============================================================
   API: Get Quick Menu Data (AJAX)
============================================================ */
async function getQuickMenu(req, res) {
  try {
    const [allSections, contextSymbols] = await Promise.all([
        sectionsOperationsCatalogCacheService.getSectionsForUser(req.user),
        // ✅ USE NEW DEDICATED FUNCTION
        dataService.getContextSymbols(req.user) 
    ]);

    let accessibleSections = await filterAccessibleSections(req.user, allSections);
    accessibleSections = mapSymbolsToSections(accessibleSections, contextSymbols, req.user);
    accessibleSections = packageNavigationService.filterSectionsExcludingDisabledPackages(accessibleSections);

    const dashboardSections = sortMainDashboardSectionsForDisplay(accessibleSections);

    res.json({ status: 'success', sections: dashboardSections });

  } catch (error) {
    console.error("QuickMenu Error:", error);
    res.status(500).json({ status: 'error', message: 'Failed to load quick menu.' });
  }
}

function buildSectionOpenUrl(section, hasChildren = false) {
  const homeUrl = String(section?.homeURL || '').trim();
  if (homeUrl) return homeUrl;
  if (hasChildren) {
    const navToken = encodeURIComponent(String(section?.name || section?.id || '').trim());
    if (navToken) return `/dashboard/section-nav/${navToken}`;
  }
  return '/sections';
}

function normalizeDashboardPath(value = '') {
  const raw = String(value || '').trim();
  if (!raw) return '';
  const withoutQuery = raw.split(/[?#]/, 1)[0] || '';
  const normalized = withoutQuery.replace(/\/+$/, '');
  return normalized || '/';
}

function resolveSingleMainDashboardRedirect(accessibleSections = [], currentPath = '/dashboard') {
  if (!Array.isArray(accessibleSections) || accessibleSections.length !== 1) return null;

  const section = accessibleSections[0];
  const hasChildren = Array.isArray(section?.subsections) && section.subsections.length > 0;
  const target = buildSectionOpenUrl(section, hasChildren);
  if (!target) return null;

  // A misconfigured section must not create an endless /dashboard redirect.
  if (normalizeDashboardPath(target) === normalizeDashboardPath(currentPath)) return null;
  return target;
}

function buildStartMenuTreeNodes(accessibleSections) {
  const list = Array.isArray(accessibleSections) ? accessibleSections : [];
  const byId = new Map();
  const byName = new Map();

  list.forEach((section) => {
    const idToken = String(section?.id || '').trim();
    if (idToken) byId.set(idToken, section);
    const nameToken = String(section?.name || '').trim().toUpperCase();
    if (nameToken) byName.set(nameToken, section);
  });

  const resolveChildSection = (ref) => {
    if (!ref) return null;
    const refId = String(ref?.id || ref || '').trim();
    if (refId && byId.has(refId)) return byId.get(refId);
    const refName = String(ref?.name || '').trim().toUpperCase();
    if (refName && byName.has(refName)) return byName.get(refName);
    return null;
  };

  const resolveChildren = (section) => {
    const refs = getSubsectionRefs(section);
    const children = [];
    refs.forEach((ref) => {
      const child = resolveChildSection(ref);
      if (child) children.push(child);
    });
    return children;
  };

  const sortSections = (sections) => sections.slice().sort((a, b) => {
    const accessDelta = (a?.minimumAccessRequirement ?? 0) - (b?.minimumAccessRequirement ?? 0);
    if (accessDelta !== 0) return accessDelta;
    return String(a?.name || '').localeCompare(String(b?.name || ''));
  });

  const includedIds = new Set();

  const buildNode = (section, context) => {
    const sectionId = String(section?.id || '').trim();
    const sectionName = String(section?.name || '').trim();
    const nodeIdentity = sectionId || sectionName || 'UNKNOWN_SECTION';
    const cycleKey = `${sectionId}::${sectionName}`.trim();
    if (context.pathCycle.has(cycleKey)) return null;

    const nextCyclePath = new Set(context.pathCycle);
    nextCyclePath.add(cycleKey);

    const childSections = resolveChildren(section);
    const nextPathTitles = context.pathTitles.concat([resolveSectionDisplayTitle(section, formatDashboardLabel)]);
    const nextPathKeyParts = context.pathKeyParts.concat([nodeIdentity]);

    const childNodes = [];
    childSections.forEach((childSection) => {
      const childNode = buildNode(childSection, {
        pathTitles: nextPathTitles,
        pathCycle: nextCyclePath,
        pathKeyParts: nextPathKeyParts
      });
      if (childNode) childNodes.push(childNode);
    });

    includedIds.add(nodeIdentity);

    const hasChildren = childNodes.length > 0;
    const icon = section?.customIcon && section.customIcon.value
      ? section.customIcon
      : { type: 'class', value: 'bi bi-grid-fill' };
    const pathLabel = nextPathTitles.join(' / ');
    const nodeKey = nextPathKeyParts.join('>');

    return {
      key: nodeKey,
      id: sectionId,
      name: sectionName,
      title: resolveSectionDisplayTitle(section, formatDashboardLabel),
      description: String(section?.description || ''),
      url: buildSectionOpenUrl(section, hasChildren),
      icon,
      hasChildren,
      children: childNodes,
      pathLabel
    };
  };

  const rootSections = sortSections(list.filter((section) => section?.mainDashboardDisplay === true));
  const roots = [];
  rootSections.forEach((section) => {
    const node = buildNode(section, {
      pathTitles: [],
      pathCycle: new Set(),
      pathKeyParts: []
    });
    if (node) roots.push(node);
  });

  const remaining = sortSections(list.filter((section) => {
    const sectionId = String(section?.id || '').trim();
    const sectionName = String(section?.name || '').trim();
    const key = sectionId || sectionName || '';
    return key && !includedIds.has(key);
  }));

  if (remaining.length > 0) {
    const otherChildren = [];
    remaining.forEach((section) => {
      const node = buildNode(section, {
        pathTitles: ['Other Sections'],
        pathCycle: new Set(),
        pathKeyParts: ['OTHER_SECTIONS']
      });
      if (node) otherChildren.push(node);
    });

    if (otherChildren.length > 0) {
      roots.push({
        key: 'OTHER_SECTIONS',
        id: 'OTHER_SECTIONS',
        name: 'OTHER_SECTIONS',
        title: 'Other Sections',
        description: 'Accessible sections that are not linked under main dashboard categories.',
        url: '',
        icon: { type: 'class', value: 'bi bi-collection-fill' },
        hasChildren: true,
        children: otherChildren,
        pathLabel: 'Other Sections'
      });
    }
  }

  return roots;
}

async function getStartMenu(req, res) {
  try {
    const [allSections, contextSymbols] = await Promise.all([
      sectionsOperationsCatalogCacheService.getSectionsForUser(req.user),
      dataService.getContextSymbols(req.user)
    ]);

    let accessibleSections = await filterAccessibleSections(req.user, allSections);
    accessibleSections = mapSymbolsToSections(accessibleSections, contextSymbols, req.user);
    accessibleSections = packageNavigationService.filterSectionsExcludingDisabledPackages(accessibleSections);
    const tree = buildStartMenuTreeNodes(accessibleSections);

    res.json({ status: 'success', sections: tree });
  } catch (error) {
    console.error('StartMenu Error:', error);
    res.status(500).json({ status: 'error', message: 'Failed to load start menu.' });
  }
}

/* ============================================================
   SECTION NAV: resolve by id or name (sections.json)
============================================================ */
function findSectionByKey(allSections, rawKey) {
  const key = String(rawKey || '').trim();
  if (!key) return null;
  const list = allSections || [];
  const byId = list.find(s => String(s.id) === key);
  if (byId) return byId;
  const upper = key.toUpperCase();
  return list.find(s => String(s.name || '').toUpperCase() === upper) || null;
}

function normalizeSectionHomeRedirect(homeURL) {
  let u = String(homeURL || '').trim();
  if (!u) return null;
  if (/^https?:\/\//i.test(u)) return u;
  if (u.startsWith('//')) return null;
  if (!u.startsWith('/')) u = `/${u}`;
  return u;
}

function resolveSectionNavTargetFromHomeUrl(homeTarget = '') {
  const localPath = String(homeTarget || '').trim();
  if (!localPath || /^https?:\/\//i.test(localPath)) return '';
  const match = localPath.match(/^\/dashboard\/section-nav\/([^/?#]+)/i);
  if (!match) return '';
  try {
    return decodeURIComponent(String(match[1] || '').trim());
  } catch (_) {
    return String(match[1] || '').trim();
  }
}

const DISPLAY_ACRONYMS = new Set([
  'PTE',
  'IELTS',
  'CLB',
  'AI',
  'API',
  'UI',
  'UX',
  'URL',
  'IP',
  'ID',
  'SQL',
  'JSON',
  'CSV',
  'PDF',
  'XML'
]);

function resolveSectionPackageKey(section = {}) {
  const pkg = String(section?.packageId || section?.package?.packageId || '').trim().toUpperCase();
  if (pkg) return pkg;
  const pkgName = String(section?.packageName || section?.category || '').trim().toUpperCase();
  if (pkgName) return pkgName;
  const name = String(section?.name || '').trim().toUpperCase();
  if (!name) return '';
  const underscore = name.indexOf('_');
  if (underscore > 0) return name.slice(0, underscore);
  return name;
}

function findPackageRootSection(parentSection, allSections = []) {
  const list = Array.isArray(allSections) ? allSections : [];
  const packageKey = resolveSectionPackageKey(parentSection);
  if (!packageKey) return null;
  const roots = list.filter((s) => s?.active === true && s?.mainDashboardDisplay === true);
  const match = roots.find((s) => resolveSectionPackageKey(s) === packageKey);
  if (match) return match;
  return roots.find((s) => String(s.name || '').trim().toUpperCase() === packageKey) || null;
}

function resolvePackageMainDashboardHref(packageRootSection, user) {
  const packageId = String(
    packageRootSection?.packageId
    || packageRootSection?.package?.packageId
    || resolveSectionPackageKey(packageRootSection)
    || ''
  ).trim().toLowerCase();
  if (packageId) {
    const entries = packageNavigationService.getDashboardEntries(user);
    const main = entries.find((row) => {
      const href = String(row?.href || '').trim();
      const id = String(row.id || '').toLowerCase();
      const src = String(row.sourcePackageId || '').toLowerCase();
      return href && src === packageId && id === `${packageId}-dashboard`;
    });
    if (main?.href) {
      const normalized = normalizeSectionHomeRedirect(main.href);
      if (normalized) return normalized;
    }
  }
  const home = normalizeSectionHomeRedirect(packageRootSection?.homeURL);
  if (home) return home;
  const hasSubs = Array.isArray(packageRootSection?.subsections) && packageRootSection.subsections.length > 0;
  return buildSectionOpenUrl(packageRootSection, hasSubs);
}

function resolveDashboardBackHref(parentSection, allSections, user) {
  const packageRoot = findPackageRootSection(parentSection, allSections);
  if (!packageRoot) return '/dashboard';

  const parentId = String(parentSection?.id || '').trim();
  const rootId = String(packageRoot?.id || '').trim();
  if (parentId && rootId && parentId === rootId) {
    return resolvePackageMainDashboardHref(packageRoot, user);
  }

  const hasSubs = Array.isArray(packageRoot?.subsections) && packageRoot.subsections.length > 0;
  return buildSectionOpenUrl(packageRoot, hasSubs);
}

function buildSectionDashboardModule(s, index = 0) {
  const home = String(s.homeURL || '').trim();
  const hasSubs = Array.isArray(s.subsections) && s.subsections.length > 0;
  const navKey = encodeURIComponent(s.name || s.id);
  const href = home || (hasSubs ? `/dashboard/section-nav/${navKey}` : '/sections');
  const colors = ['primary', 'secondary', 'success', 'info', 'warning', 'danger'];
  const color = colors[index % colors.length];
  const sectionId = String(s.id || s.name || '').trim();
  return {
    id: sectionId,
    sectionId,
    title: resolveSectionDisplayTitle(s, formatDashboardLabel),
    description: s.description || '',
    href,
    icon: 'bi-grid-fill',
    buttonLabel: 'Open',
    buttonClass: `btn btn-${color}`,
    subtleClass: `bg-${color}-subtle text-${color}`,
    customIcon: s.customIcon || null,
    priority: s.minimumAccessRequirement ?? index,
    isPinned: false
  };
}

function formatDashboardLabel(name) {
  const raw = String(name || '').trim();
  if (!raw) return 'Unknown';
  return raw
    .replace(/[_-]+/g, ' ')
    .split(/\s+/)
    .map((token) => {
      const part = String(token || '').trim();
      if (!part) return '';
      if (/[a-z]/.test(part) && /[A-Z]/.test(part) && !/^[A-Z0-9]+$/.test(part)) return part;
      const upper = part.toUpperCase();
      if (DISPLAY_ACRONYMS.has(upper)) return upper;
      if (/^[A-Z0-9]+$/.test(part) && /[0-9]/.test(part)) return upper;
      return upper.charAt(0) + upper.slice(1).toLowerCase();
    })
    .filter(Boolean)
    .join(' ');
}

/**
 * Renders subsection tiles for a parent section (shared by /dashboard/section/:id and /dashboard/section-nav/:key).
 * @param {{ noSubrefsFallback?: 'redirect' | 'unavailable' }} options
 */
async function renderSubDashboardForParent(req, res, parentSection, allSections, contextSymbols, options = {}) {
  const noSubrefsFallback = options.noSubrefsFallback || 'redirect';
  const sectionId = parentSection.id;

  const subRefs = (parentSection.subsections || []).map(s => ({
    id: s.id || s,
    name: s.name
  })).filter(r => r.id || r.name);

  if (subRefs.length === 0) {
    if (noSubrefsFallback === 'unavailable') {
      return res.status(200).render('dashboard/sectionUnavailable', {
        title: 'Section unavailable',
        user: req.user || null,
        sectionName: parentSection.name || sectionId,
        message: 'This section has no home URL and no sub-areas configured yet.'
      });
    }
    return res.redirect('/sections');
  }

  const subSectionMapById = new Map((allSections || []).map(s => [String(s.id || ''), s]));
  const subSectionMapByName = new Map(
    (allSections || [])
      .filter(s => (s.name || '').trim())
      .map(s => [String(s.name || '').trim().toUpperCase(), s])
  );
  let subsections = subRefs
    .map(ref => {
      const byId = (ref.id && subSectionMapById.get(String(ref.id))) || null;
      const byName = (ref.name && subSectionMapByName.get(String(ref.name || '').trim().toUpperCase())) || null;
      return byId || byName || null;
    })
    .filter(Boolean);
  // Use full section universe for access recursion so navigator children can resolve descendants.
  subsections = await filterAccessibleSubsections(req.user, subsections, allSections);
  subsections = mapSymbolsToSections(subsections, contextSymbols, req.user);

  const parentWithIcon = (mapSymbolsToSections([{ ...parentSection }], contextSymbols, req.user))[0];

  // Keep icon/tile order exactly as configured in parentSection.subsections.
  const dashboardSections = subsections.map((s, i) => buildSectionDashboardModule(s, i));

  const displayName = resolveSectionDisplayTitle(parentSection, formatDashboardLabel);
  const title = `${displayName} - Subsections`;

  const dashboardHeroFeeds = await dashboardHeroFeedService.resolveDashboardHeroFeedsForSection(req, parentSection);
  const dashboardBackHref = resolveDashboardBackHref(parentSection, allSections, req.user);

  return res.render('dashboard/sectionSubDashboard', {
    title,
    user: req.user || null,
    includeModal: true,
    dashboardKey: `section-${sectionId}`,
    dashboardTitle: displayName,
    dashboardSubtitle: parentSection.description || `Browse ${dashboardSections.length} subsection(s)`,
    dashboardSections,
    dashboardSection: parentWithIcon,
    dashboardBackHref,
    dashboardBackLabel: 'Back to Dashboard',
    dashboardHeroFeeds
  });
}

/* ============================================================
   VIEW: Section Nav — resolve section by name or id from data
   (homeURL → redirect; subsections → sub-dashboard; else message)
============================================================ */
async function showSectionNav(req, res) {
  try {
    const rawParam = req.params.sectionKey;
    const rawKey = rawParam != null ? decodeURIComponent(String(rawParam)) : '';

    const { allSections, contextSymbols } = await loadDashboardSectionContext(req.user);

    const section = findSectionByKey(allSections, rawKey);
    if (!section) {
      return res.status(404).render('error', {
        title: 'Not Found',
        message: 'No section matches that name or id.',
        user: req.user || null
      });
    }

    const canAccessSection = await hasSectionAccess(req.user, section, allSections);
    if (!canAccessSection) {
      return res.status(403).render('error', {
        title: 'Access Denied',
        message: 'You do not have access to this section.',
        user: req.user || null
      });
    }

    const homeTarget = normalizeSectionHomeRedirect(section.homeURL);
    if (homeTarget) {
      const navTargetKey = resolveSectionNavTargetFromHomeUrl(homeTarget);
      if (navTargetKey) {
        const navTargetSection = findSectionByKey(allSections, navTargetKey);
        const sameSection =
          navTargetSection &&
          String(navTargetSection.id || '') === String(section.id || '');
        if (!sameSection) {
          return res.redirect(302, homeTarget);
        }
      } else {
        return res.redirect(302, homeTarget);
      }
    }

    const hasSubsectionRefs = Array.isArray(section.subsections) && section.subsections.length > 0;
    if (hasSubsectionRefs) {
      return renderSubDashboardForParent(req, res, section, allSections, contextSymbols, {
        noSubrefsFallback: 'unavailable'
      });
    }

    return res.status(200).render('dashboard/sectionUnavailable', {
      title: 'Section unavailable',
      user: req.user || null,
      sectionName: section.name || section.id,
      message: 'This section has no home URL and no sub-areas to show.'
    });
  } catch (error) {
    console.error('SectionNav Error:', error);
    res.status(500).render('error', {
      title: 'Error',
      message: error.message || 'Error loading section',
      user: req.user || null
    });
  }
}

/* ============================================================
   VIEW: Section Sub-Dashboard (Children) — by numeric/string id
============================================================ */
async function showSectionSubDashboard(req, res) {
  try {
    const sectionId = req.params.sectionId;
    if (!sectionId) {
      return res.redirect('/dashboard');
    }

    const { allSections, contextSymbols } = await loadDashboardSectionContext(req.user);

    const parentSection = (allSections || []).find(s => String(s.id) === String(sectionId));
    if (!parentSection) {
      return res.status(404).render('error', {
        title: 'Not Found',
        message: 'Section not found',
        user: req.user || null
      });
    }

    const canAccessParent = await hasSectionAccess(req.user, parentSection, allSections);
    if (!canAccessParent) {
      return res.status(403).render('error', {
        title: 'Access Denied',
        message: 'You do not have access to this section.',
        user: req.user || null
      });
    }

    return renderSubDashboardForParent(req, res, parentSection, allSections, contextSymbols, {
      noSubrefsFallback: 'redirect'
    });
  } catch (error) {
    console.error('SectionSubDashboard Error:', error);
    res.status(500).render('error', {
      title: 'Error',
      message: error.message || 'Error loading subsections',
      user: req.user || null
    });
  }
}

function getBootstrapSetupGroups() {
  return [
    {
      title: 'Core Setup',
      description: 'First-run pages for backend mode, file storage, and global setup.',
      items: [
        { label: 'System Settings', href: '/systemSettings', icon: 'bi-sliders2-vertical', note: 'Configure app/backend settings.' },
        { label: 'Core Bootstrap Baseline', href: '/systemSettings/bootstrap/core', icon: 'bi-database-fill-check', note: 'Seed core security baseline into a fresh backend.' },
        { label: 'Core Reset', href: '/systemSettings/core-reset', icon: 'bi-arrow-clockwise', note: 'Delete core baseline-matched registry rows without auto bootstrap.' },
        { label: 'File Manager', href: '/files', icon: 'bi-folder2-open', note: 'Upload and manage setup assets.' },
        { label: 'Website Policy', href: '/websitePolicy', icon: 'bi-shield-check', note: 'Review maintenance and access policy.' }
      ]
    },
    {
      title: 'Access & Identity',
      description: 'Create users, persons, roles, and profile mappings.',
      items: [
        { label: 'Users', href: '/users', icon: 'bi-people', note: 'Manage application users.' },
        { label: 'Persons', href: '/persons', icon: 'bi-person-vcard', note: 'Manage person profiles and links.' },
        { label: 'Access Profiles', href: '/accesses', icon: 'bi-shield-lock', note: 'Create system/local access profiles.' },
        { label: 'Access Policies', href: '/accessPolicies', icon: 'bi-person-lock', note: 'Apply policy-level restrictions.' },
        { label: 'Roles', href: '/roles', icon: 'bi-award', note: 'Manage package and system roles.' }
      ]
    },
    {
      title: 'Authorization Registry',
      description: 'Seed and verify sections/operations/scope metadata.',
      items: [
        { label: 'Sections', href: '/sections', icon: 'bi-grid', note: 'Seed section registry.' },
        { label: 'Operations', href: '/operations', icon: 'bi-list-check', note: 'Seed operation registry.' },
        { label: 'Scopes', href: '/scopes', icon: 'bi-diagram-3', note: 'Review access scopes.' },
        { label: 'Symbols', href: '/symbols', icon: 'bi-stars', note: 'Manage dashboard/navigation symbols.' }
      ]
    }
  ];
}

async function showBootstrapSetup(req, res) {
  try {
    const firstRunBootstrap = await firstRunBootstrapService.resolveUserBootstrapContext(req.user, { forceRefresh: true });
    const dashboardAdminLike = Boolean(
      adminCheckersService.isAdmin(req.user)
      || adminCheckersService.isSuperAdmin(req.user)
    );

    if (!dashboardAdminLike) {
      return res.status(403).render('error', {
        title: 'Access Needed',
        statusCode: 403,
        message: 'This page is available only to global admins and superusers.',
        user: req.user || null
      });
    }

    return res.render('dashboard/bootstrapSetup', {
      title: 'First-Run Bootstrap Setup',
      user: req.user || null,
      websitePolicy: req.websitePolicy || {},
      firstRunBootstrap,
      bootstrapGroups: getBootstrapSetupGroups()
    });
  } catch (error) {
    console.error('Dashboard Bootstrap Setup Error:', error);
    return res.status(500).render('error', {
      title: 'Error',
      message: 'Error loading bootstrap setup.',
      user: req.user || null
    });
  }
}

async function getDashboardSection(homeURL, user) {
    if (!homeURL || typeof homeURL !== 'string') return null;
    const path = String(homeURL).trim().replace(/\/+$/, '') || '/';
    try {
        const [allSections, contextSymbols] = await Promise.all([
            sectionsOperationsCatalogCacheService.getSectionsForUser(user),
            dataService.getContextSymbols(user)
        ]);
        const section = (allSections || []).find(s => {
            const url = String(s?.homeURL || '').trim().replace(/\/+$/, '') || '/';
            return url === path;
        });
        if (!section) return null;
        const [mapped] = mapSymbolsToSections([{ ...section }], contextSymbols, user);
        return mapped;
    } catch (err) {
        console.error('getDashboardSection:', err);
        return null;
    }
}

function resolveModuleOrderContext(req) {
  const keyCheck = validateDashboardKey(req.params.dashboardKey);
  if (!keyCheck.ok) return { error: keyCheck.message, status: 400 };

  const userId = String(req.user?.id || '').trim();
  if (!userId) return { error: 'Authentication required.', status: 401 };

  return {
    dashboardKey: keyCheck.key,
    userId
  };
}

async function getModuleOrder(req, res) {
  try {
    const ctx = resolveModuleOrderContext(req);
    if (ctx.error) {
      return res.status(ctx.status).json({ status: 'error', message: ctx.error });
    }

    const preferences = await sectionNavigationPreferencesService.getPreferences(
      ctx.userId,
      ctx.dashboardKey,
      { reqUser: req.user }
    );

    const { nativeSectionIds } = await dashboardPinnedModuleService.getNativeSubDashboardModules(
      req.user,
      ctx.dashboardKey
    );
    const pinnedModules = await dashboardPinnedModuleService.resolvePinnedModuleDtos(
      req.user,
      preferences.pinnedModules
    );

    return res.json({
      status: 'success',
      moduleOrder: preferences.moduleOrder,
      hiddenModuleKeys: preferences.hiddenModuleKeys,
      pinnedModules,
      pinnedModuleRefs: preferences.pinnedModules,
      nativeSectionIds
    });
  } catch (error) {
    console.error('getModuleOrder Error:', error);
    return res.status(500).json({ status: 'error', message: 'Failed to load module order.' });
  }
}

async function saveModuleOrder(req, res) {
  try {
    const ctx = resolveModuleOrderContext(req);
    if (ctx.error) {
      return res.status(ctx.status).json({ status: 'error', message: ctx.error });
    }

    const prefsCheck = validateNavigationPreferences(req.body || {});
    if (!prefsCheck.ok) {
      return res.status(400).json({ status: 'error', message: prefsCheck.message });
    }

    const { nativeSectionIds, nativeModules } = await dashboardPinnedModuleService.getNativeSubDashboardModules(
      req.user,
      ctx.dashboardKey
    );
    const pinnedToSave = Object.prototype.hasOwnProperty.call(req.body || {}, 'pinnedModules')
      ? prefsCheck.pinnedModules
      : null;

    let pinNativeCheck = { ok: true, pinnedModules: [] };
    if (pinnedToSave) {
      pinNativeCheck = validatePinnedModulesAgainstNative(pinnedToSave, nativeSectionIds);
      if (!pinNativeCheck.ok) {
        return res.status(400).json({ status: 'error', message: pinNativeCheck.message });
      }
    }

    const resolvedPins = await dashboardPinnedModuleService.resolvePinnedModuleDtos(
      req.user,
      pinnedToSave || (await sectionNavigationPreferencesService.getPreferences(
        ctx.userId,
        ctx.dashboardKey,
        { reqUser: req.user }
      )).pinnedModules
    );
    const allowedKeys = [
      ...nativeModules.map((m) => getModuleKey(m)),
      ...resolvedPins.map((m) => getModuleKey(m))
    ].filter(Boolean);

    if (prefsCheck.moduleOrder) {
      const orderKeysCheck = validateModuleOrderKeys(prefsCheck.moduleOrder, allowedKeys);
      if (!orderKeysCheck.ok) {
        return res.status(400).json({ status: 'error', message: orderKeysCheck.message });
      }
    }

    const saved = await sectionNavigationPreferencesService.savePreferences(
      ctx.userId,
      ctx.dashboardKey,
      {
        ...(prefsCheck.moduleOrder ? { moduleOrder: prefsCheck.moduleOrder } : {}),
        hiddenModuleKeys: prefsCheck.hiddenModuleKeys,
        ...(Object.prototype.hasOwnProperty.call(req.body || {}, 'pinnedModules')
          ? { pinnedModules: pinNativeCheck.pinnedModules }
          : {})
      },
      req.user,
      { reqUser: req.user }
    );

    const pinnedModules = await dashboardPinnedModuleService.resolvePinnedModuleDtos(
      req.user,
      saved.pinnedModules
    );

    return res.json({
      status: 'success',
      message: 'Module layout saved.',
      moduleOrder: saved.moduleOrder,
      hiddenModuleKeys: saved.hiddenModuleKeys,
      pinnedModules,
      pinnedModuleRefs: saved.pinnedModules,
      nativeSectionIds
    });
  } catch (error) {
    console.error('saveModuleOrder Error:', error);
    return res.status(500).json({ status: 'error', message: 'Failed to save module order.' });
  }
}

async function resetModuleOrder(req, res) {
  try {
    const ctx = resolveModuleOrderContext(req);
    if (ctx.error) {
      return res.status(ctx.status).json({ status: 'error', message: ctx.error });
    }

    await sectionNavigationPreferencesService.resetPreferences(
      ctx.userId,
      ctx.dashboardKey,
      req.user,
      { reqUser: req.user }
    );

    return res.json({ status: 'success', message: 'Module layout reset.' });
  } catch (error) {
    console.error('resetModuleOrder Error:', error);
    return res.status(500).json({ status: 'error', message: 'Failed to reset module order.' });
  }
}

module.exports = {
  showDashboard,
  showSectionNav,
  showSectionSubDashboard,
  showBootstrapSetup,
  getQuickMenu,
  getAllAccessibleSections,
  getStartMenu,
  getModuleOrder,
  saveModuleOrder,
  resetModuleOrder,
  getDashboardSection,
  findSectionByKey,
  hasSectionAccess,
  filterAccessibleSubsections,
  mapSymbolsToSections,
  filterMainDashboardSections,
  buildSectionOpenUrl,
  buildSectionDashboardModule,
  resolveSectionPackageKey,
  findPackageRootSection,
  resolvePackageMainDashboardHref,
  resolveDashboardBackHref,
  resolveSingleMainDashboardRedirect,
  applyModuleOrder,
  applyHiddenModules,
  extractNavigationPreferences
};
