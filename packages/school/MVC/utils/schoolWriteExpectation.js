const { isDeepStrictEqual } = require('node:util');

function schoolWriteConflict() {
  return Object.assign(new Error('The record changed. Run Preview again before applying.'), {
    code: 'SCHOOL_WRITE_CONFLICT',
    statusCode: 409
  });
}

function assertSchoolWriteExpectation(record, expected = {}) {
  if (Object.entries(expected).some(([field, value]) => !isDeepStrictEqual(record[field], value))) {
    throw schoolWriteConflict();
  }
}

module.exports = { assertSchoolWriteExpectation, schoolWriteConflict };
