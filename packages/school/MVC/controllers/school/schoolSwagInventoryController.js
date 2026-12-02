'use strict';

const schoolSwagInventoryService = require('../../services/school/schoolSwagInventoryService');
const { requireCoreModule } = require('../../services/school/schoolCoreContracts');
const paginate = requireCoreModule('MVC/utils/paginationHelper');
const { isAjax, buildDataServiceQuery } = requireCoreModule('MVC/utils/generalTools');
const { applyGenericFilter } = requireCoreModule('MVC/utils/queryEngine');
const settingService = requireCoreModule('MVC/services/settingService');
const { getActiveOrgIdOrThrow } = requireCoreModule('MVC/utils/orgContextUtils');
const { SCHOOL_SECTIONS } = require('../../../config/accessConstants');

function engagementDashboardHref() {
  return `/dashboard/section-nav/${encodeURIComponent(SCHOOL_SECTIONS.SCHOOL_ENGAGEMENT)}`;
}

exports.listInventory = async (req, res) => {
  try {
    const orgId = getActiveOrgIdOrThrow(req.user);
    const query = await buildDataServiceQuery(req.query, { allowedExactKeys: null });
    const searchDefaultKeyword = settingService.getValue('app', 'searchDefaultKeyword') || 'aaa';
    if (query.q === searchDefaultKeyword) query.q = '';
    let rows = await schoolSwagInventoryService.listTransactions(orgId, req.user);
    rows = applyGenericFilter(rows, query, {
      defaultSearchFields: ['swagName', 'sizeName', 'colorName', 'direction', 'notes', 'id']
    });
    const { data, pagination } = paginate(rows, query.page, query.limit);
    const swagOptions = await schoolSwagInventoryService.listSwagPickerOptions(orgId, req.user);
    if (isAjax(req)) return res.json({ status: 'success', results: data, pagination });
    return res.render('school/swag/inventoryList', {
      title: 'School Swag Inventory',
      data,
      pagination,
      filters: req.query,
      swagOptions,
      user: req.user,
      includeModal: true,
      includeModal_Table: true,
      includeModal_FileImport: false,
      schoolSectionDashboardHref: engagementDashboardHref(),
      schoolEngagementDashboardHref: engagementDashboardHref(),
      todayDate: new Date().toISOString().slice(0, 10)
    });
  } catch (error) {
    if (isAjax(req)) return res.status(400).json({ status: 'error', message: error.message });
    return res.status(400).render('error', { title: 'Error', message: error.message, user: req.user });
  }
};

exports.createTransaction = async (req, res) => {
  try {
    const orgId = getActiveOrgIdOrThrow(req.user);
    const created = await schoolSwagInventoryService.createTransaction(orgId, req.body, req.user);
    const response = {
      status: 'success',
      message: 'Inventory transaction recorded.',
      row: created,
      redirectTo: '/school/swag/inventory'
    };
    if (isAjax(req)) return res.json(response);
    return res.redirect('/school/swag/inventory');
  } catch (error) {
    if (isAjax(req)) return res.status(400).json({ status: 'error', message: error.message });
    return res.status(400).render('error', { title: 'Error', message: error.message, user: req.user });
  }
};

exports.listSwagPicker = async (req, res) => {
  try {
    const orgId = getActiveOrgIdOrThrow(req.user);
    const rows = await schoolSwagInventoryService.listSwagPickerOptions(orgId, req.user);
    return res.json({ status: 'success', rows });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message });
  }
};