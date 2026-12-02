'use strict';

const wordOfDayDashboardWidgetService = require('./wordOfDayDashboardWidgetService');
const wisdomOfDayDashboardWidgetService = require('./wisdomOfDayDashboardWidgetService');
const schoolSectionSymbolService = require('./schoolSectionSymbolService');

const WOD_WIDGET_PARTIAL = '../../../../packages/school/MVC/views/school/wordOfDay/partials/widget';
const WOTD_WIDGET_PARTIAL = '../../../../packages/school/MVC/views/school/wisdomOfDay/partials/widget';

/**
 * Package-owned dashboard hero items for unified dashboard pages.
 * Returns only feeds that should render (e.g. WOD when an entry exists).
 */
async function buildDashboardHeroFeeds(req) {
  const feeds = [];
  const [wordOfDaySectionIcon, wisdomOfDaySectionIcon] = await Promise.all([
    schoolSectionSymbolService.resolveWordOfDaySectionSymbol(),
    schoolSectionSymbolService.resolveWisdomOfDaySectionSymbol()
  ]);
  const wordOfDayPayload = await wordOfDayDashboardWidgetService.resolveWordOfDayDashboardPayload(req);
  if (wordOfDayPayload?.entry) {
    feeds.push({
      id: 'wordOfDay',
      partial: WOD_WIDGET_PARTIAL,
      show: true,
      locals: {
        wordOfDayPayload,
        wordOfDayUiConstants: wordOfDayDashboardWidgetService.getWordOfDayUiConstants(),
        wordOfDayOpenInNewTab: true,
        wordOfDaySectionIcon
      }
    });
  }
  const wisdomOfDayPayload = await wisdomOfDayDashboardWidgetService.resolveWisdomOfDayDashboardPayload(req);
  if (wisdomOfDayPayload?.entry) {
    feeds.push({
      id: 'wisdomOfDay',
      partial: WOTD_WIDGET_PARTIAL,
      show: true,
      locals: {
        wisdomOfDayPayload,
        wisdomOfDayUiConstants: wisdomOfDayDashboardWidgetService.getWisdomOfDayUiConstants(),
        wisdomOfDayOpenInNewTab: true,
        wisdomOfDaySectionIcon
      }
    });
  }
  return feeds;
}

module.exports = {
  buildDashboardHeroFeeds,
  WOD_WIDGET_PARTIAL,
  WOTD_WIDGET_PARTIAL
};