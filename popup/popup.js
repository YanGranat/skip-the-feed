(() => {
  'use strict';

  const { defaults, groups, languageFor, observe } = globalThis.stfSettings;
  const popupDefaults = {
    ...defaults,
    ...Object.fromEntries(Object.keys(groups).map(group => [
      `section:${group}`, group === 'homeSection' || group === 'recommendationsSection',
    ])),
  };
  if (!chrome.extension.getViews({ type: 'popup' }).includes(window)) {
    document.documentElement.dataset.view = 'tab';
  }
  document.getElementById('version').textContent = `v${chrome.runtime.getManifest().version}`;
  const app = document.querySelector('#app');
  const brandMark = document.querySelector('.brand-mark');
  const rows = document.querySelector('#rows');
  const status = document.querySelector('#status');
  const chevron = document.querySelector('#chevron');
  const masterOptions = [...document.querySelectorAll('.master button')];
  const inputs = new Map();
  const sections = new Map();
  const preferences = new Map(['language', 'theme'].map(key => [
    key, globalThis.stfMountSelect(document.getElementById(key), value => save(key, value)),
  ]));
  const translations = new Map();
  const pending = new Map();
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
  }

  function renderStatus() {
    const key = message || (localeFailed ? 'localeError' : '');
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
    const active = valueFor('enabled');
    brandMark.src = active ? '../assets/mark.svg' : '../assets/mark-off.svg';
    for (const option of masterOptions) {
      option.setAttribute('aria-pressed', String(option.dataset.enabled === String(active)));
      option.disabled = false;
    }
    for (const [key, input] of inputs) {
      input.checked = valueFor(key);
      input.disabled = !active || coveredByParent(key);
    }
    preferences.get('language')(valueFor('language'), automaticLanguage.toUpperCase());
    preferences.get('theme')(valueFor('theme'), t('automaticShort'));
    renderTheme();
    app.setAttribute('aria-busy', 'false');
  }

  function coveredByParent(key) {
    if (key === 'hideAvatars') return valueFor('hideComments');
    if (key === 'hideNotifications') return valueFor('hideHeader');
    return ['hideChannelInfo', 'hideActionBar', 'hideDescription'].includes(key) && valueFor('hideVideoInfo');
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

  function renderSections() {
    for (const [group, keys] of Object.entries(groups)) {
      const section = document.createElement('details');
      section.className = 'filter-section';
      const key = `section:${group}`;
      sections.set(key, section);
      const summary = document.createElement('summary');
      summary.addEventListener('click', event => {
        event.preventDefault();
        save(key, !section.open);
      });
      const title = document.createElement('span');
      title.dataset.copy = group;
      summary.append(title, chevron.content.cloneNode(true));
      const body = document.createElement('div');
      body.className = 'section-body';
      body.append(...keys.map(settingRow));
      section.append(summary, body);
      rows.append(section);
    }
  }

  function save(key, value) {
    message = '';
    const write = { value, observed: false };
    pending.set(key, write);
    renderValues();
    chrome.storage.local.set({ [key]: value }).then(() => {
      if (pending.get(key) !== write) return;
      pending.delete(key);
      if (!write.observed) settings = { ...settings, [key]: value };
      updateLocale();
      renderValues();
    }).catch(() => {
      if (pending.get(key) !== write) return;
      pending.delete(key);
      message = 'saveError';
      updateLocale();
      renderValues();
    });
  }

  for (const option of masterOptions) {
    const enabled = option.dataset.enabled === 'true';
    option.addEventListener('click', () => {
      if (enabled !== valueFor('enabled')) save('enabled', enabled);
    });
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

  observe(chrome.storage, (next, changedKeys) => {
    if (!settings) renderSections();
    settings = next;
    for (const key of changedKeys) {
      const write = pending.get(key);
      if (write && write.value === next[key]) write.observed = true;
    }
    updateLocale();
    renderValues();
  }, () => {
    message = 'readError';
    renderCopy();
    renderStatus();
    app.setAttribute('aria-busy', 'false');
  }, popupDefaults);
})();
