'use strict';

const { requireCoreModule } = require('./schoolCoreContracts');

function getIntegrationVariableService() {
  return requireCoreModule('MVC/services/integrationVariableService');
}

function isSchedulePersonBuildTimingEnabled() {
  const raw = String(
    getIntegrationVariableService().getIntegrationVariable('SCHEDULE_PERSON_BUILD_TIMING') || ''
  ).trim().toLowerCase();
  return ['1', 'true', 'yes', 'on'].includes(raw);
}

module.exports = {
  isSchedulePersonBuildTimingEnabled
};