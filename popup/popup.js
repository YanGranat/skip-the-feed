(() => {
  'use strict';

  const { defaults, groups, languageFor, observe, patchTiming, pauseState, validSchedule } = globalThis.stfSettings;
  const popupDefaults = {
    ...defaults,
    'section:pauseSection': false,
    ...Object.fromEntries(Object.keys(groups).map(group => [
      `section:${group}`, group === 'homeSection' || group === 'recommendationsSection',
    ])),
  };
  if (!chrome.extension.getViews({ type: 'popup' }).includes(window)) {
    document.documentElement.dataset.view = 'tab';
    document.getElementById('filters').tabIndex = 0;
  }
  document.getElementById('version').textContent = `v${chrome.runtime.getManifest().version}`;
  const app = document.querySelector('#app');
  const brandMark = document.querySelector('.brand-mark');
  const rows = document.querySelector('#rows');
  const status = document.querySelector('#status');
  const controls = [...document.querySelectorAll('.preferences, .master, #filters')];
  const chevron = document.querySelector('#chevron');
  const masterOptions = [...document.querySelectorAll('.master button')];
  const inputs = new Map();
  const sections = new Map();
  const pauseSection = document.getElementById('pause');
  const pauseBanner = document.getElementById('paused');
  const pauseStatus = document.getElementById('pause-status');
  const scheduleToggle = document.getElementById('schedule');
  const scheduleOptions = document.getElementById('schedule-options');
  const scheduleSummary = document.getElementById('schedule-summary');
  const scheduleError = document.getElementById('schedule-error');
  const weekdays = document.getElementById('weekdays');
  const times = [...scheduleOptions.querySelectorAll('input')];
  const editedTimes = new Set();
  const durations = [...pauseSection.querySelectorAll('button[data-minutes]')];
  let invalidSchedule = '';
  const preferences = new Map(['language', 'theme'].map(key => [
    key, globalThis.stfMountSelect(document.getElementById(key), value => save(key, value)),
  ]));
  const translations = new Map();
  const pending = new Map();
  const pendingTiming = new Map();
  const systemTheme = matchMedia('(prefers-color-scheme: dark)');
  const browserLanguage = chrome.i18n.getUILanguage();
  const automaticLanguage = languageFor('auto', browserLanguage);
  let message = '';
  let settings;
  let copy = {};
  let displayedLocale = automaticLanguage;
  let requestedLocale;
  let localeRequest;
  let localeFailed = false;
  let localeReady = false;

  function loadCopy(locale) {
    if (!translations.has(locale)) {
      const request = fetch(chrome.runtime.getURL(`_locales/${locale}/messages.json`))
        .then(response => {
          if (!response.ok) throw new Error(`Locale unavailable: ${locale}`);
          return response.json();
        });
      translations.set(locale, request);
      request.catch(() => translations.delete(locale));
    }
    return translations.get(locale);
  }

  const t = key => copy[key]?.message || chrome.i18n.getMessage(key) || key;
  const valueFor = key => pending.get(key)?.value ?? settings?.[key];

  function renderTheme() {
    const theme = valueFor('theme') ?? 'auto';
    document.documentElement.dataset.theme = theme;
    document.documentElement.dataset.scheme = theme === 'auto' ? (systemTheme.matches ? 'dark' : 'light') : theme;
  }

  function renderCopy() {
    document.documentElement.lang = displayedLocale;
    for (const element of document.querySelectorAll('[data-copy]')) {
      element.textContent = t(element.dataset.copy);
    }
    for (const element of document.querySelectorAll('[data-copy-label]')) {
      const label = t(element.dataset.copyLabel);
      element.setAttribute('aria-label', element.matches('.master button') ? `${element.textContent} — ${label}` : label);
    }
    const shortDay = new Intl.DateTimeFormat(displayedLocale, { weekday: 'short' });
    const fullDay = new Intl.DateTimeFormat(displayedLocale, { weekday: 'long' });
    for (const [index, button] of [...weekdays.children].entries()) {
      const date = new Date(2024, 0, 1 + index);
      button.textContent = shortDay.format(date).replace(/\.$/, '');
      button.setAttribute('aria-label', fullDay.format(date));
    }
  }

  function renderStatus() {
    const key = message || (localeFailed ? 'localeError' : '');
    for (const control of controls) control.hidden = key === 'readError';
    const text = key ? t(key) : '';
    status.hidden = !text;
    if (status.textContent !== text) status.textContent = text;
  }

  function renderValues() {
    renderStatus();
    for (const [key, section] of sections) {
      const open = valueFor(key);
      if (section.open !== open) section.open = open;
    }
    if (!settings || !localeReady) return;
    const timing = currentTiming();
    pauseSection.hidden = false;
    const { active, until } = pauseState(timing);
    renderPause(timing, until);
    brandMark.src = active ? '../assets/mark.svg' : '../assets/mark-off.svg';
    for (const option of masterOptions) {
      option.setAttribute('aria-pressed', String(!until && option.dataset.enabled === String(active)));
      option.disabled = false;
    }
    for (const [key, input] of inputs) {
      input.checked = valueFor(key);
      input.disabled = !timing.enabled || coveredByParent(key);
    }
    preferences.get('language')(valueFor('language'), automaticLanguage.toUpperCase());
    preferences.get('theme')(valueFor('theme'), t('automaticShort'));
    renderTheme();
    app.setAttribute('aria-busy', 'false');
  }

  function currentTiming() {
    let state = settings;
    for (const [request, now] of pendingTiming) state = patchTiming(state, request, now) ?? state;
    return state;
  }

  function renderPause({ enabled, schedule }, until) {
    pauseBanner.hidden = !until;
    if (until) {
      const time = new Intl.DateTimeFormat(displayedLocale, {
        hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
      }).format(until);
      const statusText = t('pausedUntil').replace('{time}', time);
      if (pauseStatus.textContent !== statusText) pauseStatus.textContent = statusText;
    }
    for (const button of durations) button.disabled = !enabled;
    scheduleToggle.checked = schedule.enabled;
    scheduleOptions.hidden = !schedule.enabled;
    scheduleSummary.textContent = schedule.enabled ? `${schedule.start}–${schedule.end}` : '';
    for (const [index, button] of [...weekdays.children].entries()) {
      button.setAttribute('aria-pressed', String(Boolean(schedule.days & (1 << index))));
    }
    if (!schedule.enabled) clearTimeEdits();
    for (const input of times) {
      // A focused field may still receive a new value from another popup.
      if (!editedTimes.has(input) && input.value !== schedule[input.id]) input.value = schedule[input.id];
    }
    scheduleError.hidden = !invalidSchedule;
    scheduleError.textContent = invalidSchedule ? t(invalidSchedule) : '';
  }

  function coveredByParent(key) {
    if (key === 'hideAvatars') return valueFor('hideComments');
    if (key === 'hideNotifications') return valueFor('hideHeader');
    // Action buttons also appear in fullscreen outside the video details.
    return ['hideChannelInfo', 'hideDescription'].includes(key) && valueFor('hideVideoInfo');
  }

  function settingRow(key) {
    const label = document.createElement('label');
    label.className = 'setting';
    const name = document.createElement('span');
    name.className = 'setting-copy';
    name.dataset.copy = key;
    const input = document.createElement('input');
    input.id = key;
    input.type = 'checkbox';
    input.disabled = true;
    input.setAttribute('role', 'switch');
    input.addEventListener('change', () => save(key, input.checked));
    const track = document.createElement('span');
    track.className = 'switch';
    track.setAttribute('aria-hidden', 'true');
    label.append(name, input, track);
    inputs.set(key, input);
    return label;
  }

  function bindSection(section, summary, group) {
    const key = `section:${group}`;
    sections.set(key, section);
    summary.addEventListener('click', event => {
      event.preventDefault();
      save(key, !section.open);
      if (section === pauseSection && section.open) revealPause();
    });
    summary.append(chevron.content.cloneNode(true));
  }

  function revealPause() {
    requestAnimationFrame(() => pauseSection.scrollIntoView({ block: 'end' }));
  }

  function renderSections() {
    for (const [group, keys] of Object.entries(groups)) {
      const section = document.createElement('details');
      section.className = 'filter-section';
      const summary = document.createElement('summary');
      const title = document.createElement('span');
      title.dataset.copy = group;
      summary.append(title);
      bindSection(section, summary, group);
      const body = document.createElement('div');
      body.className = 'section-body';
      body.append(...keys.map(settingRow));
      section.append(summary, body);
      rows.append(section);
    }
    bindSection(pauseSection, pauseSection.querySelector('summary'), 'pauseSection');
  }

  async function save(key, value) {
    if (!settings) return;
    message = '';
    const write = { value };
    pending.set(key, write);
    renderValues();
    try {
      await chrome.storage.local.set({ [key]: value });
    } catch {
      if (pending.get(key) === write) message = 'saveError';
    } finally {
      if (pending.get(key) === write) {
        pending.delete(key);
        renderValues();
      }
    }
  }

  async function saveTiming(request) {
    if (!settings) return;
    message = '';
    // Apply pending intents over the last storage event. Only the worker commits them.
    pendingTiming.set(request, Date.now());
    renderValues();
    try {
      const result = await chrome.runtime.sendMessage(request);
      if (!result?.ok) message = 'saveError';
    } catch {
      message = 'saveError';
    } finally {
      pendingTiming.delete(request);
      renderValues();
    }
  }

  document.getElementById('resume').addEventListener('click', () => {
    saveTiming({ type: 'setPause', action: 'resume' });
    masterOptions.find(option => option.dataset.enabled === 'true').focus({ preventScroll: true });
  });
  for (const button of durations) {
    button.addEventListener('click', () => {
      saveTiming({ type: 'setPause', action: 'pause', minutes: Number(button.dataset.minutes) });
      revealPause();
    });
  }
  for (const option of masterOptions) {
    const enabled = option.dataset.enabled === 'true';
    option.addEventListener('click', () => {
      if (option.getAttribute('aria-pressed') === 'true') return;
      saveTiming({ type: 'setPause', action: enabled ? 'resume' : 'off' });
    });
  }

  function clearTimeEdits() {
    editedTimes.clear();
    invalidSchedule = '';
    for (const input of times) input.removeAttribute('aria-invalid');
  }

  function saveSchedule(patch) {
    clearTimeEdits();
    saveTiming({ type: 'updateSchedule', patch });
  }

  scheduleToggle.addEventListener('change', () => {
    saveSchedule({ enabled: scheduleToggle.checked });
    if (scheduleToggle.checked) revealPause();
  });

  for (let index = 0; index < 7; index++) {
    const day = document.createElement('button');
    day.type = 'button';
    day.addEventListener('click', () => {
      if (invalidSchedule === 'invalidTimes') {
        times.find(input => input.getAttribute('aria-invalid') === 'true')?.focus();
        return;
      }
      const { days } = currentTiming().schedule;
      const mask = 1 << index;
      if (days !== mask) saveSchedule({ day: index, selected: !(days & mask) });
      else {
        invalidSchedule = 'selectDay';
        renderValues();
        revealPause();
      }
    });
    weekdays.append(day);
  }

  for (const input of times) {
    input.addEventListener('focus', () => input.select());
    input.addEventListener('input', () => {
      editedTimes.add(input);
      if (/^\d{4}$/.test(input.value)) input.value = input.value.slice(0, 2) + ':' + input.value.slice(2);
      if (input.value.length === 5 || /^\d:\d\d$/.test(input.value)) commitTimes();
    });
    input.addEventListener('change', () => {
      if (editedTimes.has(input)) commitTimes();
    });
    input.addEventListener('keydown', event => {
      if (event.key === 'Enter') input.blur();
      if (event.key === 'Escape') {
        event.preventDefault();
        clearTimeEdits();
        input.blur();
        renderValues();
      }
    });
  }

  function commitTimes() {
    const previous = currentTiming().schedule;
    const schedule = { ...previous };
    const patch = {};
    for (const input of editedTimes) {
      if (/^\d{3}$/.test(input.value)) input.value = input.value[0] + ':' + input.value.slice(1);
      input.value = input.value.replace(/^(\d):/, '0$1:');
      schedule[input.id] = input.value;
      if (input.value !== previous[input.id]) patch[input.id] = input.value;
    }
    if (!validSchedule(schedule)) {
      invalidSchedule = 'invalidTimes';
      for (const input of times) {
        const invalid = schedule.start === schedule.end || !input.validity.valid || !input.value;
        input.setAttribute('aria-invalid', String(invalid));
      }
      renderValues();
      revealPause();
      return;
    }
    if (Object.keys(patch).length) saveSchedule(patch);
    else {
      clearTimeEdits();
      renderValues();
    }
  }
  systemTheme.addEventListener('change', renderTheme);
  renderTheme();
  async function updateLocale() {
    const locale = languageFor(settings.language, browserLanguage);
    if (locale === requestedLocale && (localeRequest || !localeFailed)) return;
    const request = {};
    localeRequest = request;
    requestedLocale = locale;
    let messages;
    let actualLocale = locale;
    let failed = false;
    try {
      messages = await loadCopy(locale);
    } catch {
      failed = true;
      actualLocale = 'en';
      try {
        messages = await loadCopy('en');
      } catch {
        messages = {};
        actualLocale = automaticLanguage;
      }
    }
    if (localeRequest !== request) return;
    localeRequest = undefined;
    copy = messages;
    displayedLocale = actualLocale;
    localeFailed = failed;
    localeReady = true;
    renderCopy();
    renderValues();
  }

  observe(chrome.storage, next => {
    if (!settings) renderSections();
    if (message === 'readError') message = '';
    settings = next;
    updateLocale();
    renderValues();
  }, () => {
    message = 'readError';
    renderTheme();
    renderCopy();
    renderStatus();
    app.setAttribute('aria-busy', 'false');
  }, popupDefaults);
})();
