'use strict';

const SERVICE_KEY = 'school.wisdom_of_day_autofill';

async function revert() {
  return {
    status: 'skipped',
    message: `Revert for ${SERVICE_KEY} is manual; delete the schoolAiServiceDefinitions row for this serviceKey if needed.`
  };
}

module.exports = { revert };