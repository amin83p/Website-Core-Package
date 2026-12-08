'use strict';

const schoolSwagInventoryService = require('../../services/school/schoolSwagInventoryService');
const schoolSwagService = require('../../services/school/schoolSwagService');
const { requireCoreModule } = require('../../services/school/schoolCoreContracts');
const paginate = requireCoreModule('MVC/utils/paginationHelper');
const { stripPaginationFromQuery } = require('../../services/school/schoolPaginationUtils');
const { isAjax, buildDataServiceQuery } = requireCoreModule('MVC/utils/generalTools');
const { applyGenericFilter } = requireCoreModule('MVC/utils/queryEngine');
const accessService = requireCoreModule('MVC/services/security');
const settingService = requireCoreModule('MVC/services/settingService');
const { getActiveOrgIdOrThrow } = requireCoreModule('MVC/utils/orgContextUtils');
const { SCHOOL_SECTIONS, OPERATIONS } = require('../../../config/accessConstants');

function engagementDashboardHref() {
  return `/dashboard/section-nav/${encodeURIComponent(SCHOOL_SECTIONS.SCHOOL_ENGAGEMENT)}`;
}

exports.listInventory = async (req, res) => {
  try {
    const orgId = getActiveOrgIdOrThrow(req.user);
    const sectionId = SCHOOL_SECTIONS.SCHOOL_SWAG_INVENTORY;
    const accessContext = await schoolSwagService.getListAccessContext(req, sectionId);
    const query = await buildDataServiceQuery(req.query, { allowedExactKeys: null });
    const searchDefaultKeyword = settingService.getValue('app', 'searchDefaultKeyword') || 'aaa';
    if (query.q === searchDefaultKeyword) query.q = '';
    let rows = await schoolSwagInventoryService.listTransactions(orgId, req.user, accessContext);
    rows = applyGenericFilter(rows, stripPaginationFromQuery(query), {
      defaultSearchFields: ['swagName', 'sizeName', 'colorName', 'direction', 'notes', 'id']
    });
    const { data, pagination } = paginate(rows, query.page, query.limit);
    if (isAjax(req)) return res.json({ status: 'success', results: data, pagination });
    const createAccess = await accessService.evaluateAccess({
      user: req.user, sectionId, operationId: OPERATIONS.CREATE, ipAddress: req.ip
    });
    return res.render('school/swag/inventoryList', {
      title: 'School Swag Inventory',
      data,
      pagination,
      filters: req.query,
      canCreateInventoryTransaction: createAccess.allowed,
      swagOptions: createAccess.allowed ? await schoolSwagInventoryService.listSwagPickerOptions(orgId, req.user) : [],
      user: req.user,
      includeModal: true,
      includeModal_Table: true,
      includeModal_FileImport: false,
      schoolSectionDashboardHref: engagementDashboardHref(),
      schoolEngagementDashboardHref: engagementDashboardHref(),
      todayDate: new Date().toISOString().slice(0, 10)
    });
  } catch (error) {
    const status = error.statusCode || 400;
    if (isAjax(req)) return res.status(status).json({ status: 'error', message: error.message });
    return res.status(status).render('error', { title: 'Error', message: error.message, user: req.user });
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
