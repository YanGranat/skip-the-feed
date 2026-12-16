(() => {
  'use strict';

  const languages = Object.freeze(['de', 'en', 'es', 'ru', 'uk']);
  const groups = Object.freeze({
    homeSection: Object.freeze([
      'redirectHome', 'hideHome',
    ]),
    recommendationsSection: Object.freeze([
      'hideSubscriptionHighlights', 'hideRelated', 'hideEndFeed', 'hideEndCards',
      'hideShorts', 'hideMixes', 'hideSearchShelves',
    ]),
    playerSection: Object.freeze([
      'disableAutoplay', 'hideInfoCards', 'hideWatchSidebar', 'hideLiveChat',
      'hidePlaylist', 'hideFundraiser',
    ]),
    belowVideoSection: Object.freeze([
      'hideComments', 'hideAvatars', 'hidePromos', 'hideVideoInfo', 'hideChannelInfo',
      'hideActionBar', 'hideDescription', 'hideTranscriptChapters',
    ]),
    navigationSection: Object.freeze([
      'hideHeader', 'hideNotifications', 'hideExplore', 'hideSubscriptions', 'hideMore',
      'hideReportHistory', 'hideGuideFooter',
    ]),
  });
  const features = Object.freeze(Object.values(groups).flat());
  const initialFilters = new Set([
    'redirectHome', 'hideHome', 'hideShorts', 'hideRelated', 'hideEndFeed', 'hideEndCards',
    'hideSearchShelves', 'hideExplore', 'hideMixes', 'hideSubscriptionHighlights',
  ]);
  const defaults = Object.freeze({
    enabled: true,
    language: 'auto',
    theme: 'auto',
    ...Object.fromEntries(features.map(key => [key, initialFilters.has(key)])),
  });

  function normalize(value = {}, settingDefaults = defaults) {
    return Object.fromEntries(Object.entries(settingDefaults).map(([key, fallback]) => {
      const current = value[key];
      if (key === 'language') return [key, languages.includes(current) ? current : fallback];
      if (key === 'theme') return [key, ['light', 'dark'].includes(current) ? current : fallback];
      return [key, typeof current === 'boolean' ? current : fallback];
    }));
  }

  function languageFor(preference, browserLanguage) {
    if (languages.includes(preference)) return preference;
    const base = String(browserLanguage || '').toLowerCase().split(/[-_]/)[0];
    return languages.includes(base) ? base : 'en';
  }

  function observe(storage, onSettings, onError = console.error, settingDefaults = defaults) {
    const keys = Object.keys(settingDefaults);
    let values;
    const pending = {};

    function changed(changes, area) {
      if (area !== 'local') return;
      const updates = Object.fromEntries(keys.filter(key => Object.hasOwn(changes, key))
        .map(key => [key, changes[key].newValue]));
      if (!Object.keys(updates).length) return;
      Object.assign(values ?? pending, updates);
      if (values) onSettings(normalize(values, settingDefaults), Object.keys(updates));
    }

    storage.onChanged.addListener(changed);
    storage.local.get(keys).then(stored => {
      values = { ...stored, ...pending };
      onSettings(normalize(values, settingDefaults), Object.keys(pending));
    }).catch(onError);
  }

  globalThis.stfSettings = Object.freeze({ defaults, features, groups, languages, normalize, languageFor, observe });
})();
