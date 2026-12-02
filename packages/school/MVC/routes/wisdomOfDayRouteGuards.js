'use strict';

const wisdomOfDayAccessService = require('../services/school/wisdomOfDayAccessService');

async function attachWisdomOfDayAccess(req, res, next) {
  try {
    await wisdomOfDayAccessService.getWisdomOfDayAccessForRequest(req);
    return next();
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  attachWisdomOfDayAccess
};