(function initDailyFeatureContributorPicker(global) {
  const SEARCH_FIELDS = 'displayName,name,username,id';
  const ENDPOINTS = {
    word: '/school/word-of-day/api/contributor-users',
    wisdom: '/school/wisdom-of-day/api/contributor-users'
  };

  function contributorLabelFromUser(user) {
    if (!user || typeof user !== 'object') return '';
    return String(user.displayName || user.name || '').trim();
  }

  function contributorUserId(user) {
    if (!user || typeof user !== 'object') return '';
    return String(user.id || user.userId || '').trim();
  }

  function buildContributorProfile(overrides = {}) {
    const apiEndpoint = String(overrides.apiEndpoint || ENDPOINTS.word).trim();
    return {
      title: overrides.title || 'Select contributor',
      icon: overrides.icon || 'bi-person-check',
      multiselect: overrides.multiselect === true,
      apiEndpoint,
      searchFields: SEARCH_FIELDS,
      placeholder: overrides.placeholder || 'Search by name…',
      context: overrides.context || null,
      getTitle(item) {
        const label = contributorLabelFromUser(item);
        return label || contributorUserId(item) || 'Contributor';
      },
      getSummary() {
        return '';
      },
      onSelect: typeof overrides.onSelect === 'function' ? overrides.onSelect : undefined
    };
  }

  function activeOrgContext(label) {
    const contexts = global.GenericPickerContexts || {};
    if (typeof contexts.activeOrganizationScope !== 'function') return null;
    return contexts.activeOrganizationScope({ label: label || 'Active organization' });
  }

  function openContributorUserPicker(options = {}) {
    if (!global.GenericPicker || typeof global.GenericPicker.open !== 'function') {
      return false;
    }
    const feature = String(options.feature || 'word').toLowerCase();
    const endpoint = options.apiEndpoint
      || (feature === 'wisdom' ? ENDPOINTS.wisdom : ENDPOINTS.word);
    const profile = buildContributorProfile({
      title: options.title,
      icon: options.icon,
      multiselect: options.multiselect,
      apiEndpoint: endpoint,
      placeholder: options.placeholder,
      context: options.context !== undefined ? options.context : activeOrgContext(options.contextLabel),
      onSelect: options.onSelect
    });
    global.GenericPicker.open(profile);
    return true;
  }

  global.DailyFeatureContributorPicker = {
    SEARCH_FIELDS,
    ENDPOINTS,
    contributorLabelFromUser,
    contributorUserId,
    openContributorUserPicker
  };
}(typeof window !== 'undefined' ? window : globalThis));