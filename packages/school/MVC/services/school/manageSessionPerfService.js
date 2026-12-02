'use strict';

const { requireCoreModule } = require('./schoolCoreContracts');

function getIntegrationVariableService() {
  return requireCoreModule('MVC/services/integrationVariableService');
}

function isManageSessionPerfEnabled() {
  if (process.env.NODE_ENV !== 'production') return true;
  const raw = String(
    getIntegrationVariableService().getIntegrationVariable('MANAGE_SESSION_PERF') || ''
  ).trim().toLowerCase();
  return ['1', 'true', 'yes', 'on'].includes(raw);
}

module.exports = {
  isManageSessionPerfEnabled
};