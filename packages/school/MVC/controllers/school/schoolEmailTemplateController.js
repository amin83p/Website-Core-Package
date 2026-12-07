'use strict';

const service = require('../../services/school/schoolEmailTemplateService');
const mediaLibraryService = require('../../services/school/schoolSettingsMediaLibraryService');

function activeOrgId(req) {
  const value = String(req?.user?.activeOrgId || '').trim();
  if (!value) { const error = new Error('Select an active organization first.'); error.statusCode = 400; throw error; }
  return value;
}

function errorResponse(res, error) {
  return res.status(Number(error?.statusCode) || 400).json({
    status: 'error',
    message: error?.message || 'Unable to manage school email templates.',
    unknownPlaceholders: error?.unknownPlaceholders || undefined
  });
}

function resolveInAppPreviewOrigin(req) {
  const host = String(typeof req?.get === 'function' ? req.get('host') : req?.headers?.host || '').trim();
  if (!host) return '';
  const forwardedValue = typeof req?.get === 'function'
    ? req.get('x-forwarded-proto')
    : req?.headers?.['x-forwarded-proto'];
  const forwarded = forwardedValue == null ? '' : String(forwardedValue).trim();
  const protocol = (forwarded || String(req?.protocol || 'http')).split(',')[0].trim() || 'http';
  return `${protocol}://${host}`.replace(/\/$/, '');
}

exports.catalog = async (req, res) => {
  try { return res.json({ status: 'success', catalog: service.getCatalog() }); }
  catch (error) { return errorResponse(res, error); }
};

exports.list = async (req, res) => {
  try {
    const templates = await service.listTemplates({
      orgId: activeOrgId(req),
      serviceKey: req.query?.serviceKey,
      subsectionKey: req.query?.subsectionKey,
      includeInactive: String(req.query?.includeInactive || '') === '1'
    });
    return res.json({ status: 'success', templates });
  } catch (error) { return errorResponse(res, error); }
};

exports.get = async (req, res) => {
  try {
    const template = await service.getTemplate(req.params.id, {
      orgId: activeOrgId(req), serviceKey: req.query?.serviceKey, subsectionKey: req.query?.subsectionKey
    });
    if (!template) return res.status(404).json({ status: 'error', message: 'Email template not found.' });
    return res.json({ status: 'success', template });
  } catch (error) { return errorResponse(res, error); }
};

exports.create = async (req, res) => {
  try {
    const template = await service.createTemplate({
      orgId: activeOrgId(req), serviceKey: req.body?.serviceKey, subsectionKey: req.body?.subsectionKey,
      input: req.body || {}, reqUser: req.user
    });
    return res.status(201).json({ status: 'success', template });
  } catch (error) { return errorResponse(res, error); }
};

exports.update = async (req, res) => {
  try {
    const template = await service.updateTemplate({ id: req.params.id, orgId: activeOrgId(req), input: req.body || {}, reqUser: req.user });
    return res.json({ status: 'success', template });
  } catch (error) { return errorResponse(res, error); }
};

exports.preview = async (req, res) => {
  try {
    const preview = await service.renderPreviewForInApp({
      serviceKey: req.body?.serviceKey, subsectionKey: req.body?.subsectionKey,
      input: req.body || {}, reqUser: req.user, overrides: req.body?.previewContext || {},
      previewOrigin: resolveInAppPreviewOrigin(req)
    });
    return res.json({ status: 'success', preview });
  } catch (error) { return errorResponse(res, error); }
};

exports.mediaLibrary = async (req, res) => {
  try {
    activeOrgId(req);
    const hasFolderQuery = Object.prototype.hasOwnProperty.call(req.query || {}, 'folder');
    const payload = await mediaLibraryService.listMediaLibrary({
      user: req.user,
      folder: hasFolderQuery ? req.query.folder : undefined
    });
    return res.json(payload);
  } catch (error) { return errorResponse(res, error); }
};

exports.mediaUpload = async (req, res) => {
  try {
    activeOrgId(req);
    const hasFolderBody = Object.prototype.hasOwnProperty.call(req.body || {}, 'folder');
    const payload = await mediaLibraryService.uploadMedia({
      user: req.user,
      folder: hasFolderBody ? req.body.folder : undefined,
      files: req.files || []
    });
    return res.json(payload);
  } catch (error) { return errorResponse(res, error); }
};

exports.remove = async (req, res) => {
  try {
    await service.deleteTemplate({ id: req.params.id, orgId: activeOrgId(req) });
    return res.json({ status: 'success', message: 'Email template deleted.' });
  } catch (error) { return errorResponse(res, error); }
};
