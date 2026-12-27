'use strict';

const styleService = require('../../services/school/dailyPublicStyleService');

function createStyleHandler(page, getAccess, resolvePublicTodayKey) {
  return async function postStyle(req, res) {
    try {
      if (!req.user || !styleService.canManage(await getAccess(req))) {
        return res.status(403).json({ status: 'error', message: 'Only Family A admins can change this style.' });
      }
      const { dateKey, style } = req.body || {};
      if (!styleService.validDate(dateKey) || dateKey > await resolvePublicTodayKey(req)
        || typeof style !== 'string' || !Object.hasOwn(styleService.catalogs[page], style)) {
        return res.status(400).json({ status: 'error', message: 'Choose a valid style and a current or past date.' });
      }
      await styleService.save(page, dateKey, style, req.user.id);
      return res.json({ status: 'success', style });
    } catch (error) {
      console.error('Failed to save daily page style', error);
      return res.status(500).json({ status: 'error', message: 'Could not save the style. Please try again.' });
    }
  };
}

module.exports = { createStyleHandler };
