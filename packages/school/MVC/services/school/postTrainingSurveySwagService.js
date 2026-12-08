'use strict';

const schoolSwagService = require('./schoolSwagService');
const { listSwagImages } = require('./postTrainingSurveyService');

function surveyMeetsSwagMinimum(policy, response) {
  const minimum = policy.minimumSwagAverageMark;
  const average = response.overallMark;
  return Number.isFinite(minimum) && Number.isFinite(average) && average >= minimum;
}

async function listAvailableItems(orgId, itemIds = []) {
  const allowed = itemIds === null ? null : new Set(itemIds);
  if (allowed && !allowed.size) return [];
  const rows = await schoolSwagService.listOrgSwag(orgId, { activeOrgId: orgId });
  return rows.filter((row) => row.available !== false && (!allowed || allowed.has(String(row.id))))
    .map((row) => ({
      id: String(row.id),
      name: row.name,
      images: listSwagImages(row),
      sizes: row.sizes || [],
      colors: row.colors || []
    }));
}

function buildSelection(items, body) {
  const item = items.find((candidate) => candidate.id === body.itemId);
  const size = item?.sizes.find((option) => option.id === body.sizeId);
  const color = item?.colors.find((option) => option.id === body.colorId);
  if (!item || (item.sizes.length ? !size : body.sizeId) || (item.colors.length ? !color : body.colorId)) {
    const error = new Error('Choose an available item and its required size and color.');
    error.statusCode = 409;
    throw error;
  }
  return {
    itemId: item.id,
    itemName: item.name,
    sizeId: size?.id || '',
    sizeName: size?.name || '',
    colorId: color?.id || '',
    colorName: color?.name || ''
  };
}

async function listPreviewItems(orgId) {
  const items = await listAvailableItems(orgId, null);
  if (items.length) return { items, usesSampleItems: false };

  return {
    usesSampleItems: true,
    items: [
      {
        id: 'preview-shirt',
        name: 'Sample T-shirt',
        images: [],
        sizes: [{ id: 'small', name: 'Small' }, { id: 'medium', name: 'Medium' }, { id: 'large', name: 'Large' }],
        colors: [{ id: 'navy', name: 'Navy' }, { id: 'white', name: 'White' }]
      },
      { id: 'preview-bottle', name: 'Sample water bottle', images: [], sizes: [], colors: [] }
    ]
  };
}

module.exports = { surveyMeetsSwagMinimum, listAvailableItems, listPreviewItems, buildSelection };
