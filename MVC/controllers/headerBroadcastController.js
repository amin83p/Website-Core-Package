'use strict';

const settingService = require('../services/settingService');
const headerBroadcastService = require('../services/headerBroadcastService');

function getSiteNoticePage(req, res) {
  const notice = headerBroadcastService.resolveForClient(settingService.get()?.app, {
    user: req.user || null
  });
  if (!notice) {
    return res.status(404).render('404', {
      title: 'Not Found',
      url: req.originalUrl,
      user: req.user || null
    });
  }
  const severityTitles = {
    info: 'Information',
    warning: 'Important Notice',
    critical: 'Critical Notice'
  };
  return res.render('headerBroadcastNotice', {
    pageCss: ['homePage.css', 'publicPages.css'],
    bodyClass: 'public-zoom-centered-body',
    title: severityTitles[notice.severity] || 'Site Notice',
    notice,
    user: req.user || null
  });
}

module.exports = {
  getSiteNoticePage
};