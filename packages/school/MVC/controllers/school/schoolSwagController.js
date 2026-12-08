'use strict';

const schoolSwagService = require('../../services/school/schoolSwagService');
const schoolFileService = require('../../services/school/schoolFileService');
const uploadLimitsPolicyService = require('../../services/school/uploadLimitsPolicyService');
const { requireCoreModule } = require('../../services/school/schoolCoreContracts');
const paginate = requireCoreModule('MVC/utils/paginationHelper');
const { stripPaginationFromQuery } = require('../../services/school/schoolPaginationUtils');
const { isAjax, buildDataServiceQuery } = requireCoreModule('MVC/utils/generalTools');
const { applyGenericFilter } = requireCoreModule('MVC/utils/queryEngine');
const accessService = requireCoreModule('MVC/services/security');
const settingService = requireCoreModule('MVC/services/settingService');
const { getActiveOrgIdOrThrow, canCreateOrgScopedItem } = requireCoreModule('MVC/utils/orgContextUtils');
const { respondSchoolDeleteError } = require('../../utils/schoolDeleteErrorResponse');
const { SCHOOL_SECTIONS, OPERATIONS } = require('../../../config/accessConstants');

function engagementDashboardHref() {
  return `/dashboard/section-nav/${encodeURIComponent(SCHOOL_SECTIONS.SCHOOL_ENGAGEMENT)}`;
}

exports.listSwag = async (req, res) => {
  try {
    const orgId = getActiveOrgIdOrThrow(req.user);
    const sectionId = SCHOOL_SECTIONS.SCHOOL_SWAG;
    const accessContext = await schoolSwagService.getListAccessContext(req, sectionId);
    const query = await buildDataServiceQuery(req.query, { allowedExactKeys: null });
    const searchDefaultKeyword = settingService.getValue('app', 'searchDefaultKeyword') || 'aaa';
    if (query.q === searchDefaultKeyword) query.q = '';
    let rows = await schoolSwagService.listOrgSwag(orgId, req.user, accessContext);
    rows = applyGenericFilter(rows, stripPaginationFromQuery(query), { defaultSearchFields: ['name', 'description', 'comments', 'id'] });
    const { data, pagination } = paginate(rows, query.page, query.limit);
    if (isAjax(req)) return res.json({ status: 'success', results: data, pagination });
    const [createAccess, updateAccess, deleteAccess] = await Promise.all(
      [OPERATIONS.CREATE, OPERATIONS.UPDATE, OPERATIONS.DELETE].map((operationId) => (
        accessService.evaluateAccess({ user: req.user, sectionId, operationId, ipAddress: req.ip })
      ))
    );
    return res.render('school/swag/swagList', {
      title: 'School Swag',
      data,
      pagination,
      filters: req.query,
      user: req.user,
      canCreateSwag: createAccess.allowed && await canCreateOrgScopedItem(req.user, { scopeLabel: 'swag items' }),
      canEditSwag: updateAccess.allowed,
      canDeleteSwag: deleteAccess.allowed,
      includeModal: true,
      includeModal_Table: true,
      includeModal_FileImport: false,
      actionStateId: req.actionStateId,
      schoolSectionDashboardHref: engagementDashboardHref(),
      schoolEngagementDashboardHref: engagementDashboardHref()
    });
  } catch (error) {
    const status = error.statusCode || 400;
    if (isAjax(req)) return res.status(status).json({ status: 'error', message: error.message });
    return res.status(status).render('error', { title: 'Error', message: error.message, user: req.user });
  }
};

exports.showCreateForm = async (req, res) => {
  try {
    getActiveOrgIdOrThrow(req.user);
    return res.render('school/swag/swagForm', {
      title: 'New School Swag Item',
      mode: 'create',
      item: null,
      optionUsage: { sizeIds: [], colorIds: [] },
      user: req.user,
      includeModal: true,
      actionStateId: req.actionStateId,
      schoolSectionDashboardHref: engagementDashboardHref()
    });
  } catch (error) {
    return res.status(400).render('error', { title: 'Error', message: error.message, user: req.user });
  }
};

exports.showEditForm = async (req, res) => {
  try {
    const orgId = getActiveOrgIdOrThrow(req.user);
    const id = String(req.params.id || '').trim();
    const item = await schoolSwagService.getSwagById(id, orgId, req.user);
    const usage = await schoolSwagService.getOptionUsageForSwag(id, orgId, req.user);
    return res.render('school/swag/swagForm', {
      title: 'Edit School Swag Item',
      mode: 'edit',
      item,
      optionUsage: {
        sizeIds: Array.from(usage.sizeIds),
        colorIds: Array.from(usage.colorIds)
      },
      user: req.user,
      includeModal: true,
      actionStateId: req.actionStateId,
      schoolSectionDashboardHref: engagementDashboardHref()
    });
  } catch (error) {
    return res.status(400).render('error', { title: 'Error', message: error.message, user: req.user });
  }
};

exports.saveSwag = async (req, res) => {
  try {
    const orgId = getActiveOrgIdOrThrow(req.user);
    const id = String(req.params.id || '').trim();
    const payload = schoolSwagService.parseFormPayload(req.body);
    if (!payload.name) throw new Error('Swag name is required.');
    if (id) {
      await schoolSwagService.updateSwag(id, orgId, payload, req.user);
    } else {
      await schoolSwagService.createSwag(orgId, payload, req.user);
    }
    const response = {
      status: 'success',
      message: id ? 'Swag item updated successfully.' : 'Swag item created successfully.',
      redirectTo: '/school/swag'
    };
    if (isAjax(req)) return res.json(response);
    return res.redirect('/school/swag');
  } catch (error) {
    if (isAjax(req)) return res.status(400).json({ status: 'error', message: error.message });
    return res.status(400).render('error', { title: 'Error', message: error.message, user: req.user });
  }
};

exports.deleteSwag = async (req, res) => {
  try {
    const orgId = getActiveOrgIdOrThrow(req.user);
    const id = String(req.params.id || '').trim();
    await schoolSwagService.deleteSwag(id, orgId, req.user);
    const response = { status: 'success', message: 'Swag item deleted successfully.', redirectTo: '/school/swag' };
    if (isAjax(req)) return res.json(response);
    return res.redirect('/school/swag');
  } catch (error) {
    return respondSchoolDeleteError(req, res, error, { user: req.user });
  }
};

exports.getOptionUsage = async (req, res) => {
  try {
    const orgId = getActiveOrgIdOrThrow(req.user);
    const id = String(req.params.id || '').trim();
    await schoolSwagService.getSwagById(id, orgId, req.user);
    const usage = await schoolSwagService.getOptionUsageForSwag(id, orgId, req.user);
    return res.json({
      status: 'success',
      sizeIds: Array.from(usage.sizeIds),
      colorIds: Array.from(usage.colorIds)
    });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message });
  }
};

exports.uploadImage = async (req, res) => {
  try {
    const orgId = getActiveOrgIdOrThrow(req.user);
    const maxMb = await uploadLimitsPolicyService.resolveMaxFileSizeMb(orgId, 'swagImage').catch(() => 5);
    if (!req.file) throw new Error('No file uploaded.');
  const maxBytes = maxMb * 1024 * 1024;
    if (req.file.size > maxBytes) throw new Error(`Image must be smaller than ${maxMb} MB.`);
    const normalized = schoolFileService.normalizeUploadedFile(req.file, {
      kind: 'swag_image',
      uploadedBy: req.user?.id
    });
    return res.json({
      status: 'success',
      media: {
        url: normalized.url || normalized.path,
        fileName: normalized.originalName || normalized.name,
        mimeType: normalized.mimeType,
        sizeBytes: normalized.size || normalized.sizeBytes || 0,
        source: 'upload'
      }
    });
  } catch (error) {
    return res.status(400).json({ status: 'error', message: error.message });
  }
};
