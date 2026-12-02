(function () {
  const boot = window.__SWAG_FORM_BOOT__ || {};
  let images = Array.isArray(boot.images) ? boot.images.slice() : [];
  let sizes = Array.isArray(boot.sizes) ? boot.sizes.slice() : [];
  let colors = Array.isArray(boot.colors) ? boot.colors.slice() : [];
  const usedSizeIds = new Set((boot.usedSizeIds || []).map(String));
  const usedColorIds = new Set((boot.usedColorIds || []).map(String));

  const imagesJsonEl = document.getElementById('swagImagesJson');
  const sizesJsonEl = document.getElementById('swagSizesJson');
  const colorsJsonEl = document.getElementById('swagColorsJson');

  function syncHidden() {
    if (imagesJsonEl) imagesJsonEl.value = JSON.stringify(images);
    if (sizesJsonEl) sizesJsonEl.value = JSON.stringify(sizes);
    if (colorsJsonEl) colorsJsonEl.value = JSON.stringify(colors);
  }

  function renderImages() {
    const grid = document.getElementById('swagImagesGrid');
    const empty = document.getElementById('swagImagesEmpty');
    if (!grid) return;
    grid.innerHTML = images.map((img, index) => [
      '<div class="col-6 col-md-4 col-lg-3" data-image-index="' + index + '">',
      '<div class="card h-100 shadow-sm swag-image-card">',
      '<img src="' + encodeURI(img.url) + '" alt="" class="card-img-top" style="height:120px;object-fit:cover;">',
      '<div class="card-body p-2 d-flex justify-content-between gap-1">',
      '<button type="button" class="btn btn-outline-secondary btn-sm" data-move="up" data-index="' + index + '"><i class="bi bi-arrow-up"></i></button>',
      '<button type="button" class="btn btn-outline-secondary btn-sm" data-move="down" data-index="' + index + '"><i class="bi bi-arrow-down"></i></button>',
      '<button type="button" class="btn btn-outline-danger btn-sm" data-remove-image="' + index + '"><i class="bi bi-trash"></i></button>',
      '</div></div></div>'
    ].join('')).join('');
    if (empty) empty.style.display = images.length ? 'none' : '';
    syncHidden();
  }

  function moveListItem(list, index, direction) {
    const swap = direction === 'up' ? index - 1 : index + 1;
    if (swap < 0 || swap >= list.length) return;
    const tmp = list[index];
    list[index] = list[swap];
    list[swap] = tmp;
  }

  function renderOptions(listEl, items, usedSet, removeAttr, moveKind) {
    if (!listEl) return;
    const lastIndex = items.length - 1;
    listEl.innerHTML = items.map((row, index) => {
      const locked = usedSet.has(String(row.id));
      const moveBtns = [
        '<button type="button" class="btn btn-outline-secondary btn-sm" data-swag-move="' + moveKind + '" data-direction="up" data-index="' + index + '"',
        index === 0 ? ' disabled' : '',
        ' title="Move up"><i class="bi bi-arrow-up"></i></button>',
        '<button type="button" class="btn btn-outline-secondary btn-sm" data-swag-move="' + moveKind + '" data-direction="down" data-index="' + index + '"',
        index === lastIndex ? ' disabled' : '',
        ' title="Move down"><i class="bi bi-arrow-down"></i></button>'
      ].join('');
      const removeBtn = locked
        ? '<span class="text-muted small" title="Used in inventory">Locked</span>'
        : '<button type="button" class="btn btn-outline-danger btn-sm" ' + removeAttr + '="' + row.id + '" title="Remove"><i class="bi bi-x-lg"></i></button>';
      const actionHtml = [
        '<span class="d-inline-flex gap-1">', moveBtns, '</span>',
        removeBtn
      ].join('');
      return [
        '<li class="list-group-item d-flex justify-content-between align-items-center gap-2">',
        '<span class="flex-grow-1">', row.name, locked ? ' <span class="badge bg-light text-muted border ms-1">in inventory</span>' : '', '</span>',
        '<div class="d-flex align-items-center gap-1 flex-shrink-0">', actionHtml, '</div>',
        '</li>'
      ].join('');
    }).join('');
    syncHidden();
  }

  function renderSizes() { renderOptions(document.getElementById('swagSizesList'), sizes, usedSizeIds, 'data-remove-size', 'size'); }
  function renderColors() { renderOptions(document.getElementById('swagColorsList'), colors, usedColorIds, 'data-remove-color', 'color'); }

  function addOption(list, name, prefix) {
    const token = String(name || '').trim();
    if (!token) return;
    if (list.some((row) => String(row.name).toLowerCase() === token.toLowerCase())) return;
    list.push({ id: prefix + '-' + Math.random().toString(36).slice(2, 9).toUpperCase(), name: token });
  }

  document.getElementById('swagAddSizeBtn')?.addEventListener('click', () => {
    const input = document.getElementById('swagSizeInput');
    addOption(sizes, input?.value, 'SZ');
    if (input) input.value = '';
    renderSizes();
  });
  document.getElementById('swagAddColorBtn')?.addEventListener('click', () => {
    const input = document.getElementById('swagColorInput');
    addOption(colors, input?.value, 'CLR');
    if (input) input.value = '';
    renderColors();
  });

  function handleOptionListClick(e, listRef, renderFn, removeAttr, moveKind) {
    const removeBtn = e.target.closest('[' + removeAttr + ']');
    if (removeBtn) {
      const id = removeBtn.getAttribute(removeAttr);
      const next = listRef().filter((row) => String(row.id) !== String(id));
      if (moveKind === 'size') sizes = next;
      else colors = next;
      renderFn();
      return;
    }
    const moveBtn = e.target.closest('[data-swag-move="' + moveKind + '"]');
    if (!moveBtn || moveBtn.disabled) return;
    const index = Number(moveBtn.getAttribute('data-index'));
    const direction = moveBtn.getAttribute('data-direction');
    const list = listRef();
    moveListItem(list, index, direction);
    renderFn();
  }

  document.getElementById('swagSizesList')?.addEventListener('click', (e) => {
    handleOptionListClick(e, () => sizes, renderSizes, 'data-remove-size', 'size');
  });
  document.getElementById('swagColorsList')?.addEventListener('click', (e) => {
    handleOptionListClick(e, () => colors, renderColors, 'data-remove-color', 'color');
  });

  const fileInput = document.getElementById('swagImageFileInput');
  document.getElementById('swagAddImageBtn')?.addEventListener('click', () => fileInput?.click());
  fileInput?.addEventListener('change', async () => {
    const file = fileInput.files && fileInput.files[0];
    fileInput.value = '';
    if (!file) return;
    const formData = new FormData();
    formData.append('file', file);
    try {
      const response = await fetch('/school/swag/api/images/upload', {
        method: 'POST',
        body: formData,
        credentials: 'same-origin',
        headers: { 'X-Requested-With': 'XMLHttpRequest' }
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || data.status !== 'success') throw new Error(data.message || 'Upload failed.');
      const media = data.media || {};
      images.push({
        id: 'IMG-' + Math.random().toString(36).slice(2, 8).toUpperCase(),
        url: media.url,
        fileName: media.fileName,
        mimeType: media.mimeType,
        sortOrder: images.length
      });
      renderImages();
    } catch (error) {
      if (typeof showMessageModal === 'function') {
        void showMessageModal({ title: 'Upload failed', message: error.message || 'Unable to upload image.', icon: 'error', buttons: [{ text: 'OK', class: 'btn-danger' }] });
      }
    }
  });

  document.getElementById('swagImagesGrid')?.addEventListener('click', (e) => {
    const removeBtn = e.target.closest('[data-remove-image]');
    if (removeBtn) {
      const index = Number(removeBtn.getAttribute('data-remove-image'));
      images = images.filter((_, i) => i !== index);
      renderImages();
      return;
    }
    const moveBtn = e.target.closest('[data-move]');
    if (!moveBtn) return;
    const index = Number(moveBtn.getAttribute('data-index'));
    const dir = moveBtn.getAttribute('data-move');
    const swap = dir === 'up' ? index - 1 : index + 1;
    if (swap < 0 || swap >= images.length) return;
    const tmp = images[index];
    images[index] = images[swap];
    images[swap] = tmp;
    renderImages();
  });

  document.getElementById('schoolSwagForm')?.addEventListener('submit', () => syncHidden());

  renderImages();
  renderSizes();
  renderColors();
})();