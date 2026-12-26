'use strict';

const { requireCoreModule } = require('../../services/school/schoolCoreModuleResolver');
const appBrandingService = requireCoreModule('MVC/services/appBrandingService');
const wordOfDayPolicyModel = require('../../models/school/wordOfDayPolicyModel');
const payItForwardPublicService = require('../../services/school/payItForwardPublicService');
const payItForwardGallerySettingsModel = require('../../models/school/payItForwardGallerySettingsModel');
const schoolSectionSymbolService = require('../../services/school/schoolSectionSymbolService');

const PAGE_CSS = 'payItForwardPublicGallery.css';
const PAGE_SCRIPT = 'payItForwardPublicGallery.js';

async function baseHtmlRenderLocals(req, extra = {}) {
  const payItForwardSectionIcon = await schoolSectionSymbolService.resolveForSectionName('SCHOOL_PAY_IT_FORWARD');
  return {
    htmlClass: 'pte-public-root home-public-root',
    bodyClass: 'pte-public-body home-public-body public-zoom-centered-body',
    mainClass: 'container pte-public-main home-public-main',
    user: req.user || null,
    payItForwardSectionIcon,
    includeModal: true,
    pageCss: [PAGE_CSS, 'wordOfDayPublicPage.css'],
    pageScript: PAGE_SCRIPT,
    extraPageScripts: ['dailyPublicPageReveal.js'],
    ...extra
  };
}

async function sendError(req, res, error, fallback = 500) {
  const status = Number(error?.statusCode || error?.status || fallback) || fallback;
  const message = String(error?.message || 'Request failed.');
  if (req.accepts('html') && !req.xhr && req.method === 'GET') {
    const globalPolicy = await wordOfDayPolicyModel.getGlobalPublicPolicy();
    const orgId = await payItForwardPublicService.resolvePublicOrgId(req);
    const orgQuerySuffix = payItForwardPublicService.buildOrgQuerySuffix(orgId, globalPolicy);
    const locals = await baseHtmlRenderLocals(req, {
      title: `Pay It Forward - ${appBrandingService.getBrand().appName}`,
      pageError: message,
      galleryItems: [],
      galleryPagination: null,
      orgQuerySuffix,
      autoPlayDefault: true
    });
    return res.status(status).render('payItForwardGallery', locals);
  }
  return res.status(status).json({ status: 'error', message });
}

async function showGallery(req, res) {
  try {
    const orgId = payItForwardPublicService.assertGalleryAvailable(
      await payItForwardPublicService.resolvePublicOrgId(req)
    );
    const globalPolicy = await wordOfDayPolicyModel.getGlobalPublicPolicy();
    const orgQuerySuffix = payItForwardPublicService.buildOrgQuerySuffix(orgId, globalPolicy);
    const page = await payItForwardPublicService.listGalleryPage(orgId, {
      page: req.query?.page,
      limit: req.query?.limit
    });
    const gallerySettings = await payItForwardGallerySettingsModel.getForOrg(orgId);

    const locals = await baseHtmlRenderLocals(req, {
      title: `Pay It Forward Like Dina Would - ${appBrandingService.getBrand().appName}`,
      galleryItems: page.items,
      galleryPagination: page.pagination,
      gallerySettings,
      orgQuerySuffix,
      autoPlayDefault: true,
      pageError: page.items.length ? null : 'No photo stories are published yet. Check back after staff add entries with photos.'
    });
    res.setHeader('Permissions-Policy', 'autoplay=(self)');
    return res.render('payItForwardGallery', locals);
  } catch (error) {
    return sendError(req, res, error);
  }
}

async function getGalleryPage(req, res) {
  try {
    const orgId = payItForwardPublicService.assertGalleryAvailable(
      await payItForwardPublicService.resolvePublicOrgId(req)
    );
    const page = await payItForwardPublicService.listGalleryPage(orgId, {
      page: req.query?.page,
      limit: req.query?.limit
    });
    const gallerySettings = await payItForwardGallerySettingsModel.getForOrg(orgId);
    return res.json({
      status: 'success',
      items: page.items,
      pagination: page.pagination,
      gallerySettings
    });
  } catch (error) {
    const status = Number(error?.statusCode || 500) || 500;
    return res.status(status).json({
      status: 'error',
      message: error?.message || 'Request failed.'
    });
  }
}

module.exports = {
  showGallery,
  getGalleryPage
};