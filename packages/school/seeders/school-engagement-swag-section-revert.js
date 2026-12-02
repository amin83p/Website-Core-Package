const { PARENT_SECTION_ID, PARENT_SECTION_NAME } = require('../scripts/maintenance/seedSchoolEngagementSections');

async function revert() {
  return {
    status: 'skipped',
    message: `Revert for ${PARENT_SECTION_NAME} (${PARENT_SECTION_ID}) is manual; remove sections, symbols, and access grants if needed.`
  };
}

module.exports = { revert };