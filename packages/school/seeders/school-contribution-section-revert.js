const { PARENT_SECTION_ID, PARENT_SECTION_NAME } = require('../scripts/maintenance/seedSchoolContributionSections');

async function revert() {
  return {
    status: 'skipped',
    message: `Revert for ${PARENT_SECTION_NAME} (${PARENT_SECTION_ID}) is manual; restore School root links and access grants if needed.`
  };
}

module.exports = { revert };