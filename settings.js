(() => {
  'use strict';

  const languages = Object.freeze(['de', 'en', 'es', 'ru', 'uk']);
  const groups = Object.freeze({
    homeSection: Object.freeze([
      'redirectHome', 'hideHome',
    ]),
    recommendationsSection: Object.freeze([
      'hideSubscriptionHighlights', 'hideRelated', 'hideEndFeed', 'hideEndCards',
      'hideShorts', 'blockShortsNavigation', 'hideMixes', 'hideSearchShelves',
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
    'hideSearchShelves', 'hideExplore', 'hideMixes', 'hideSubscriptionHighlights', 'disableAutoplay',
  ]);
  const timingDefaults = Object.freeze({
    enabled: true,
    pauseUntil: 0,
    skipUntil: 0,
    schedule: Object.freeze({ enabled: false, days: 127, start: '12:00', end: '13:00' }),
  });
  const defaults = Object.freeze({
    ...timingDefaults,
    language: 'auto',
    theme: 'auto',
    ...Object.fromEntries(features.map(key => [key, initialFilters.has(key)])),
  });

  const timePattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

  function validSchedule(value) {
    return typeof value?.enabled === 'boolean'
      && Number.isInteger(value.days) && value.days > 0 && value.days <= 127
      && typeof value.start === 'string' && timePattern.test(value.start)
      && typeof value.end === 'string' && timePattern.test(value.end) && value.start !== value.end;
  }

  function patchSchedule(schedule, patch) {
    const next = { ...schedule };
    for (const key of ['enabled', 'start', 'end']) {
      if (Object.hasOwn(patch, key)) next[key] = patch[key];
    }
    if (Object.hasOwn(patch, 'day')) {
      const { day, selected } = patch;
      if (!Number.isInteger(day) || day < 0 || day > 6 || typeof selected !== 'boolean') return null;
      const mask = 1 << day;
      next.days = selected ? next.days | mask : next.days & ~mask;
    }
    return validSchedule(next) ? next : null;
  }

  function normalize(value = {}, settingDefaults = defaults) {
    return Object.fromEntries(Object.entries(settingDefaults).map(([key, fallback]) => {
      const current = value[key];
      if (key === 'schedule') {
        if (!validSchedule(current)) return [key, fallback];
        const { enabled, days, start, end } = current;
        return [key, { enabled, days, start, end }];
      }
      if (key === 'pauseUntil' || key === 'skipUntil') {
        return [key, Number.isSafeInteger(current) && current > 0 && current <= 8640000000000000 ? current : fallback];
      }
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

  function pauseState({ enabled, pauseUntil, skipUntil, schedule }, now = Date.now()) {
    if (!enabled) return { active: false, until: 0, nextChange: 0, scheduledUntil: 0 };
    let until = pauseUntil > now ? pauseUntil : 0;
    let scheduledUntil = 0;
    let nextChange = 0;
    if (schedule.enabled) {
      const today = new Date(now);
      const mondayIndex = (today.getDay() + 6) % 7;
      const at = (offset, time) => new Date(today.getFullYear(), today.getMonth(), today.getDate() + offset,
        Number(time.slice(0, 2)), Number(time.slice(3))).getTime();
      const overnight = schedule.end < schedule.start;
      // Yesterday can own the active interval. Build local dates across clock changes.
      for (let offset = -1; offset <= 7; offset++) {
        const weekday = (mondayIndex + offset + 7) % 7;
        if (!(schedule.days & (1 << weekday))) continue;
        const start = at(offset, schedule.start);
        const end = at(overnight ? offset + 1 : offset, schedule.end);
        if (end <= now || end <= start || end <= skipUntil) continue;
        if (start <= now) scheduledUntil = end;
        if (start <= Math.max(now, until)) {
          until = Math.max(until, end);
        } else {
          nextChange = start;
          break;
        }
      }
    }
    return { active: !until, until, nextChange: until || nextChange, scheduledUntil };
  }

  function patchTiming(state, message, now = Date.now()) {
    if (message.type === 'updateSchedule' && message.patch) {
      const schedule = patchSchedule(state.schedule, message.patch);
      if (!schedule) return null;
      if (Object.keys(schedule).every(key => schedule[key] === state.schedule[key])) return state;
      return { ...state, schedule, skipUntil: 0 };
    }
    if (message.type !== 'setPause') return null;
    if (message.action === 'off') return { ...state, enabled: false, pauseUntil: 0, skipUntil: 0 };
    if (message.action === 'resume') {
      const { scheduledUntil } = pauseState({ ...state, enabled: true, skipUntil: 0 }, now);
      return { ...state, enabled: true, pauseUntil: 0, skipUntil: scheduledUntil };
    }
    if (message.action === 'pause' && state.enabled && [15, 60].includes(message.minutes)) {
      return { ...state, pauseUntil: now + message.minutes * 60000 };
    }
    return null;
  }

  function observe(storage, onSettings, onError = console.error, settingDefaults = defaults) {
    const keys = Object.keys(settingDefaults);
    let values;
    const pending = {};
    let timer;
    let lastChange = 0;
    let lastOffset;
    let reading = false;
    let stopped = false;

    function load() {
      if (reading || stopped) return;
      reading = true;
      storage.local.get(keys).then(stored => {
        reading = false;
        if (stopped) return;
        values = { ...stored, ...pending };
        refresh(Object.keys(pending));
      }).catch(error => {
        reading = false;
        if (!stopped) onError(error);
      });
    }

    function refresh(changedKeys) {
      if (!values) return load();
      if (timer) clearTimeout(timer);
      const next = normalize(values, settingDefaults);
      const { nextChange } = pauseState(next);
      const offset = new Date().getTimezoneOffset();
      const clockChanged = lastOffset !== offset;
      if (clockChanged && next.enabled && next.schedule.enabled && globalThis.chrome?.runtime?.id) {
        // A browser alarm keeps its absolute time when the local time zone changes.
        chrome.runtime.sendMessage({ type: 'refreshClock' }).catch(() => {});
      }
      lastOffset = offset;
      if (nextChange) {
        const delay = Math.min(60000, Math.max(0, nextChange - Date.now()));
        timer = setTimeout(() => refresh(), delay);
      }
      if (changedKeys || nextChange !== lastChange || clockChanged) onSettings(next, changedKeys ?? []);
      lastChange = nextChange;
    }

    function changed(changes, area) {
      if (area !== 'local') return;
      const updates = Object.fromEntries(keys.filter(key => Object.hasOwn(changes, key))
        .map(key => [key, changes[key].newValue]));
      if (!Object.keys(updates).length) return;
      Object.assign(values ?? pending, updates);
      refresh(Object.keys(updates));
    }

    const wake = () => refresh();
    storage.onChanged.addListener(changed);
    globalThis.addEventListener?.('pageshow', wake);
    globalThis.document?.addEventListener('visibilitychange', wake);
    load();
    return () => {
      stopped = true;
      values = undefined;
      clearTimeout(timer);
      globalThis.removeEventListener?.('pageshow', wake);
      globalThis.document?.removeEventListener('visibilitychange', wake);
      try {
        storage.onChanged.removeListener(changed);
      } catch {
        // Chrome has already removed the previous extension context.
      }
    };
  }

  globalThis.stfSettings = Object.freeze({
    defaults, timingDefaults, features, groups, languages, normalize, languageFor, observe, pauseState,
    validSchedule, patchTiming,
  });
})();
