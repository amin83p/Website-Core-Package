const emailProviderProfileService = require('../services/emailProviderProfileService');
const microsoftMail = require('../services/microsoftMailService');
const admin = require('../services/mailAdministrationService');
const paginate = require('../utils/paginationHelper');
const { resolveEmailManagementOrgContext, canManageEmailManagementInActiveOrg, resolveActiveOrgEmailContext } = require('../utils/emailTemplateOrgContext');

function isAjax(req) {
  return Boolean(req?.headers?.['x-ajax-request'] || req?.xhr);
}

function cleanString(value, { max = 5000, allowEmpty = true } = {}) {
  if (value === undefined || value === null) return allowEmpty ? '' : null;
  const out = String(value).replace(/\0/g, '').trim();
  if (!allowEmpty && !out) return null;
  return out.length > max ? out.slice(0, max) : out;
}

function normalizeBoolean(value, fallback = false) {
  if (typeof value === 'boolean') return value;
  const token = String(value ?? '').trim().toLowerCase();
  if (!token) return fallback;
  if (['true', '1', 'yes', 'y', 'on'].includes(token)) return true;
  if (['false', '0', 'no', 'n', 'off'].includes(token)) return false;
  return fallback;
}

function buildPayloadFromBody(body = {}) {
  return {
    mailSettings: body.mailSettings,
    label: cleanString(body.label, { max: 220, allowEmpty: true }),
    provider: cleanString(body.provider, { max: 40, allowEmpty: true }).toLowerCase() || 'resend',
    defaultFromEmail: cleanString(body.defaultFromEmail, { max: 320, allowEmpty: true }),
    allowPersonal: normalizeBoolean(body.allowPersonal, false),
    verifiedDomains: cleanString(body.verifiedDomains, { max: 4000, allowEmpty: true }),
    apiKey: cleanString(body.apiKey, { max: 8000, allowEmpty: true }),
    isActive: normalizeBoolean(body.isActive, true),
    isDefault: normalizeBoolean(body.isDefault, false)
  };
}

async function showProviderList(req, res) {
  try {
    const [result, canCreateProfile, activeOrgContext] = await Promise.all([
      emailProviderProfileService.listProfiles(req.query || {}, req.mailUser || req.user),
      canManageEmailManagementInActiveOrg(req.mailUser || req.user, { scopeLabel: 'email provider profiles' }),
      resolveActiveOrgEmailContext(req.mailUser || req.user)
    ]);
    const rows = (Array.isArray(result?.rows) ? result.rows : (Array.isArray(result) ? result : [])).map(row => ({ ...row }));
    const pagination = result?.pagination || paginate(rows, req.query?.page, req.query?.limit).pagination;

    await Promise.all(rows.map(async row => {
      if (row.provider === microsoftMail.GRAPH && req.mailAdmin?.root) {
        row.certificateStatus = await microsoftMail.inspectCertificate(row.orgId, row.mailSettings?.certificateId || 'legacy');
      }
      delete row.mailSettings;
      delete row.configurationHistory;
    }));
    if (isAjax(req)) {
      return res.json({ status: 'success', data: rows, pagination });
    }

    return res.render('emailManagement/providerList', {
      title: 'Email Provider Profiles',
      data: rows,
      pagination,
      filters: req.query || {},
      newUrl: 'email-management/providers',
      newLabel: canCreateProfile && req.mailAdmin?.root ? 'Add Provider Profile' : null,
      tableName: 'Email_Provider_Profiles',
      includeModal: true,
      includeModal_Table: true,
      print: true,
      user: req.user || null,
      actionStateId: req?.actionStateId || '',
      defaultSender: await emailProviderProfileService.defaultSenderForAdmin(req.mailUser || req.user),
      activeOrgContext
    });
  } catch (error) {
    if (isAjax(req)) {
      return res.status(error.statusCode || 400).json({ status: 'error', message: error.message || 'Unable to load provider profiles.' });
    }
    return res.status(error.statusCode || 500).render('error', {
      title: 'Error',
      message: error.message || 'Unable to load provider profiles.',
      user: req.user || null
    });
  }
}

async function showAddProviderForm(req, res) {
  try {
    if (!req.mailAdmin?.root) admin.forbidden();
    await resolveEmailManagementOrgContext(req.mailUser || req.user, { scopeLabel: 'email provider profiles' });
    return res.render('emailManagement/providerForm', {
      title: 'Create Provider Profile',
      profile: null,
      settings: admin.formOptions(null, req.mailAdmin),
      activeOrgContext: await resolveActiveOrgEmailContext(req.mailUser || req.user),
      pageScript: 'mailAdmin.js',
      includeModal: true,
      print: true,
      user: req.user || null,
      actionStateId: req?.actionStateId || ''
    });
  } catch (error) {
    return res.status(error.statusCode || 500).render('error', {
      title: 'Error',
      message: error.message || 'Unable to open provider form.',
      user: req.user || null
    });
  }
}

async function showEditProviderForm(req, res) {
  try {
    const profile = await emailProviderProfileService.getProfileById(req.params.id, req.mailUser || req.user);
    if (!profile) {
      return res.status(404).render('error', {
        title: 'Not Found',
        message: 'Email provider profile not found.',
        user: req.user || null
      });
    }
    return res.render('emailManagement/providerForm', {
      title: 'Edit Provider Profile',
      profile,
      settings: admin.formOptions(profile, req.mailAdmin),
      activeOrgContext: await resolveActiveOrgEmailContext(req.mailUser || req.user),
      pageScript: 'mailAdmin.js',
      includeModal: true,
      print: true,
      user: req.user || null,
      actionStateId: req?.actionStateId || ''
    });
  } catch (error) {
    return res.status(error.statusCode || 500).render('error', {
      title: 'Error',
      message: error.message || 'Unable to open provider form.',
      user: req.user || null
    });
  }
}

async function pickerEmailProviders(req, res) {
  try {
    const rows = await emailProviderProfileService.listProfilesForPicker(req.query || {}, req.mailUser || req.user);
    return res.json({ status: 'success', results: rows });
  } catch (error) {
    return res.status(error.statusCode || 400).json({ status: 'error', message: error.message || 'Unable to load provider profiles.' });
  }
}

function providerSaveError(res, error, fallback) {
  const body = { status: 'error', message: error.message || fallback };
  if (error.conflictingRoutes) body.conflictingRoutes = error.conflictingRoutes;
  return res.status(error.statusCode || 400).json(body);
}

async function addProvider(req, res) {
  try {
    if (!req.mailAdmin?.root) admin.forbidden();
    await resolveEmailManagementOrgContext(req.mailUser || req.user, { scopeLabel: 'email provider profiles' });
    if (!req.body?.mailSettings) throw new Error('Reload the form to configure service mailboxes.');
    const payload = buildPayloadFromBody(req.body || {});
    await emailProviderProfileService.createProfile(payload, req.mailUser || req.user);
    if (isAjax(req)) {
      return res.json({ status: 'success', message: 'Provider profile saved successfully.' });
    }
    return res.redirect('/email-management/providers');
  } catch (error) {
    if (isAjax(req)) {
      return providerSaveError(res, error, 'Failed to save provider profile.');
    }
    return res.status(error.statusCode || 500).render('error', {
      title: 'Error',
      message: error.message || 'Failed to save provider profile.',
      user: req.user || null
    });
  }
}

async function editProvider(req, res) {
  try {
    if (!req.body?.mailSettings) throw new Error('Reload the form to configure service mailboxes.');
    const payload = buildPayloadFromBody(req.body || {});
    await emailProviderProfileService.updateProfile(req.params.id, payload, req.mailUser || req.user);
    if (isAjax(req)) {
      return res.json({ status: 'success', message: 'Provider profile updated successfully.' });
    }
    return res.redirect('/email-management/providers');
  } catch (error) {
    if (isAjax(req)) {
      return providerSaveError(res, error, 'Failed to update provider profile.');
    }
    return res.status(error.statusCode || 500).render('error', {
      title: 'Error',
      message: error.message || 'Failed to update provider profile.',
      user: req.user || null
    });
  }
}

async function deleteProvider(req, res) {
  try {
    await emailProviderProfileService.deleteProfile(req.params.id, req.mailUser || req.user);
    if (isAjax(req)) {
      return res.json({ status: 'success', message: 'Provider profile deleted successfully.' });
    }
    return res.redirect('/email-management/providers');
  } catch (error) {
    if (isAjax(req)) {
      return res.status(error.statusCode || 400).json({ status: 'error', message: error.message || 'Failed to delete provider profile.' });
    }
    return res.status(error.statusCode || 500).render('error', {
      title: 'Error',
      message: error.message || 'Failed to delete provider profile.',
      user: req.user || null
    });
  }
}

async function testProvider(req, res) {
  try {
    const orgId = await resolveEmailManagementOrgContext(req.mailUser || req.user, { scopeLabel: 'email provider profiles' });
    const profile = req.params.id
      ? await emailProviderProfileService.getProfileById(req.params.id, req.mailUser || req.user) : null;
    if (req.params.id && !profile) throw new Error('Provider profile not found.');
    const test = req.body?.test;
    if (test === 'certificate' || test === 'connection') {
      if (!req.mailAdmin?.root) admin.forbidden();
      const { tenantId, clientId } = req.body;
      const certificateId = microsoftMail.certificateIdForInput(orgId, req.body.certificateId);
      const info = await microsoftMail.inspectCertificate(orgId, certificateId, test === 'connection' ? { tenantId, clientId } : null);
      if (info.error) throw new Error(info.error);
      if (test === 'certificate') {
        return res.json({ status: 'success', message: 'Certificate and key match. Expires ' +
          info.expiresAt.slice(0, 10) + ' (' + info.days + ' days). SHA-256 ' + info.thumbprint });
      }
      return res.json({ status: 'success', message: 'Microsoft authentication succeeded. Test a saved mailbox to verify delivery.' });
    }
    if (!profile || test !== 'mail') throw new Error('Choose a saved provider profile and test type.');
    if (!admin.isRoot(req.mailUser || req.user) && !profile.mailSettings?.allowOrgTests) admin.forbidden();
    const credentials = await emailProviderProfileService.resolveProviderCredentials(orgId, profile.id);
    const mailbox = cleanString(req.body.mailbox).toLowerCase();
    if (mailbox && mailbox !== credentials.fromEmail) {
      if (!profile.mailSettings?.mailboxes.some(row => row.active && row.email === mailbox)) {
        throw new Error('Choose an active, saved service mailbox.');
      }
      credentials.fromEmail = mailbox;
    }
    await require('../services/emailDeliveryService').sendService(credentials, {
      to: credentials.fromEmail, subject: 'Service mailbox delivery test',
      text: 'This test was sent using the saved organization service mailbox.',
      meta: { orgId, eventKey: 'PROVIDER_TEST', actor: { userId: req.user.id } }
    });
    return res.json({ status: 'success', message: 'The provider accepted the test message. Check the service mailbox.' });
  } catch (error) {
    return res.status(error.statusCode || 400).json({ status: 'error', message: error.message });
  }
}

module.exports = {
  testProvider,
  showProviderList,
  showAddProviderForm,
  showEditProviderForm,
  pickerEmailProviders,
  addProvider,
  editProvider,
  deleteProvider
};
