'use strict';

const { createHash } = require('node:crypto');
const styles = require('../../models/school/dailyPublicStyleModel');

const catalogs = {
  word: {
    classic: 'Classic',
    newsprint: 'Newsprint',
    notebook: 'Notebook',
    blueprint: 'Blueprint',
    pop: 'Pop Art',
    library: 'Library',
    coast: 'Coastline'
  },
  wisdom: {
    classic: 'Classic',
    letterpress: 'Letterpress',
    botanical: 'Botanical',
    starlight: 'Starlight',
    sunrise: 'Sunrise',
    manuscript: 'Manuscript',
    gallery: 'Gallery'
  }
};

function validDate(dateKey) {
  if (typeof dateKey !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return false;
  const date = new Date(dateKey + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === dateKey;
}

// Shuffle by a stable page/week seed. No first-request race, user state, or server clock.
function weekOrder(page, monday) {
  const seed = createHash('sha256').update(`${page}:${monday}`).digest();
  const order = Object.keys(catalogs[page]);
  for (let i = order.length - 1; i > 0; i--) {
    const j = seed.readUInt32BE((i - 1) * 4) % (i + 1);
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}

function automaticStyle(page, dateKey) {
  const date = new Date(dateKey + 'T00:00:00Z');
  const index = (date.getUTCDay() + 6) % 7;
  const monday = date.getTime() / 86400000 - index;
  const order = weekOrder(page, monday);
  // Swapping only Monday and Tuesday leaves the previous Sunday's pick independent.
  if (index < 2 && order[0] === weekOrder(page, monday - 7).at(-1)) {
    [order[0], order[1]] = [order[1], order[0]];
  }
  return order[index];
}

function canManage(access) {
  // The section's CONFIGURE bypass is Family A only. ADMIN scope also covers Family B.
  return access?.adminFlags?.configure === true;
}

async function forDisplay(page, dateKey, access) {
  if (!validDate(dateKey)) return null;
  const catalog = catalogs[page];
  const automatic = automaticStyle(page, dateKey);
  const override = await styles.getOverride(page, dateKey);
  const current = Object.hasOwn(catalog, override) ? override : automatic;
  return { current, editor: canManage(access) ? { page, dateKey, catalog, automatic } : null };
}

async function save(page, dateKey, style, userId) {
  const automatic = automaticStyle(page, dateKey);
  await styles.setOverride(page, dateKey, style === automatic ? null : style, userId);
}

module.exports = { catalogs, validDate, automaticStyle, canManage, forDisplay, save };
