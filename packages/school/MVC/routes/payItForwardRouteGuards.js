'use strict';

const payItForwardAccessService = require('../services/school/payItForwardAccessService');

async function attachPayItForwardAccess(req, res, next) {
  try {
    await payItForwardAccessService.getPayItForwardAccessForRequest(req);
    return next();
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  attachPayItForwardAccess
};