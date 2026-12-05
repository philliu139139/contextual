/**
 * Contextual v5 — Extensible i18n runtime (English-native MVP default).
 *
 * Adding a future native language (e.g. ja, ko, es, fr, de):
 *  1. Add v5/locales/<code>.json with matching keys
 *  2. Register an entry in SUPPORTED_LOCALES below
 *  3. Register the matching language name in proxy/src/prompts.js TARGET_LANGUAGES
 */
(function (root) {
  const DEFAULT_LOCALE = 'en';
  const STORAGE_KEY = 'v5.uiLocale';

  const SUPPORTED_LOCALES = [
    { code: 'en', label: 'English', aiLang: 'en' },
    { code: 'zh-CN', label: '简体中文', aiLang: 'zh-CN' },
  ];

  // Synchronous English default catalog so service workers, content scripts,
  // and unit tests never race on async fetch(). Kept in sync with v5/locales/en.json.
  const EN_CATALOG = {
    'brand.name': 'Contextual',
    'brand.shortName': 'Contextual',
    'brand.tagline': 'Read real Chinese web pages and learn words in context.',
    'common.retry': 'Retry',
    'common.retrying': 'Retrying…',
    'common.settings': 'Settings',
    'common.close': 'Close',
    'common.save': 'Save',
    'common.add': 'Add',
    'common.remove': 'Remove',
    'common.undo': 'Undo',
    'common.collapse': 'Collapse',
    'common.pronounce': 'Listen',
    'common.reference': 'Reference',
    'status.waitingPage': 'Waiting for page',
    'status.connectedPage': 'Connected',
    'status.scanningPage': 'Looking for Chinese text on this page…',
    'status.processingParagraph': 'Processing current paragraph…',
    'status.translating': 'Translating…',
    'status.queued': 'Queued…',
    'status.notReady': 'Not ready yet',
    'status.alignFailed': 'Alignment failed',
    'status.partialUntranslated': 'Partially translated',
    'status.translationPending': 'Translation pending',
    'status.translationUnavailable': 'Translation temporarily unavailable',
    'status.translationUnavailableLookupOk':
      'Translation temporarily unavailable. Word lookup still works.',
    'status.translationFailed': 'Translation failed',
    'status.translationFailedRetry': 'Translation failed. Please retry later.',
    'status.proxyUnreachable': 'Cannot reach translation proxy',
    'status.proxyUnreachableLookupOk': 'Cannot reach translation proxy · Word lookup still works',
    'status.proxyUnreachableBanner':
      'Cannot reach translation proxy ({host}). Try again later or switch proxy in Settings. Word lookup still works.',
    'status.proxyUnreachablePanel':
      'Cannot reach {host}. You can change the proxy in Settings. Clicking words still works.',
    'status.proxyCloudDefault': 'Contextual cloud proxy',
    'status.quotaDaily': "Today's free AI quota is used up. Resets at 00:00 UTC.",
    'status.quotaExhausted': "Today's AI quota is used up. Resets at 00:00 UTC.",
    'status.quotaLookupSuffix': '{msg} · Word lookup available',
    'status.rateLimit': 'Too many requests. Please try again shortly.',
    'status.rateLimitWait': 'High traffic — queued, retrying automatically in ~{seconds}s',
    'status.rateLimitAutoRetry': 'High traffic — retrying automatically in ~{seconds}s',
    'status.upstreamUnavailable': 'Upstream model temporarily unavailable',
    'status.upstreamAutoRetry': 'Upstream temporarily unavailable — retrying in ~{seconds}s',
    'status.alignTimeout': 'Translation timed out — retrying automatically',
    'status.networkError': 'Network error. Please try again shortly.',
    'status.proxyError': 'Proxy request failed',
    'status.alignCancelled': 'Alignment cancelled',
    'status.alignRetry': 'Alignment unavailable — retrying automatically',
    'status.localAlignLabel': 'Local alignment (reference)',
    'status.localAlignUnavailable': 'Local alignment unavailable',
    'status.pageUnavailable': 'Unavailable on this page',
    'status.pageUnavailableHint': 'Open a Chinese web page.',
    'status.pageUnavailableSummary': 'Unavailable on this page · Open a Chinese web page.',
    'status.sensitiveBlocked': 'Blocked on sensitive page',
    'status.siteExcluded': 'This site is excluded',
    'status.invalidOrigin': 'Invalid page origin',
    'status.disconnected': 'Extension connection lost. Refresh the page and try again.',
    'status.stopped': 'Page processing stopped.',
    'status.noParagraphs': 'No Chinese paragraphs found',
    'status.noParagraphsToast':
      'Contextual: No Chinese paragraphs found on this page. It will keep watching as you scroll or as new content loads.',
    'status.noParagraphsSummary':
      'No Chinese paragraphs found · Scroll or wait for more content to load.',
    'status.noParagraphsHint': 'It will keep watching as you scroll or as new content loads.',
    'status.openChinesePage': 'Open a Chinese web page to get started',
    'status.clickWordHint': 'Click any word in the article to look it up.',
    'status.streamIncomplete': 'Stream ended early',
    'status.proxyHostNotAllowed': 'Proxy URL must be the Contextual cloud proxy or local port 8787',
    'status.requestFailed': 'Request failed',
    'status.localFallbackDisallowed': 'Local fallback route is not allowed',
    'status.localFallbackNotLive': 'Local fallback route is not in live mode',
    'status.localFallbackUnavailable': 'Local fallback route unavailable',
    'status.localFallbackCombined': '{primary}; local fallback unavailable: {detail}',
    'browse.tab': 'Words',
    'browse.heading': 'Words on screen',
    'browse.backToBrowse': '‹ Words on screen',
    'browse.pausedProgress':
      'Page translation paused · {processed}/{total} paragraphs · {found} words found',
    'browse.pausedFound': 'Page translation paused · {found} words found · Word lookup available',
    'browse.pausedHint':
      'Page translation paused · Click the floating button to resume · Word lookup available',
    'browse.loadingProgress':
      'Processing current paragraph · {processed}/{total} paragraphs · {found} words found',
    'browse.failedProgress':
      'Translation failed · {processed}/{total} paragraphs · {found} words found',
    'browse.doneNoWordsProgress':
      '{processed}/{total} paragraphs · 0 words · No study words in this paragraph',
    'browse.doneProgress': '{processed}/{total} paragraphs · {found} words found',
    'browse.loadingFound': 'Processing current paragraph · {found} words found',
    'browse.failedFound': 'Translation failed · {found} words found',
    'browse.noStudyWordsFound': '0 words found · No study words in this paragraph',
    'browse.foundCount': '{found} words found',
    'browse.paragraphProcessing': 'Processing paragraph',
    'browse.paragraphPaused': 'Translation paused · Click words to look up',
    'browse.paragraphNoWords': 'No study words in this paragraph',
    'card.definitionPending': 'Definition pending',
    'card.referenceGloss': 'Reference definition',
    'card.commonWord': 'Common',
    'card.notInHsk': 'Not in HSK',
    'card.measureWord': 'Measure word: {value}',
    'card.pronounceWord': 'Listen to {word}',
    'card.collapseWord': 'Collapse {word}',
    'card.offlineExamples': 'Offline examples',
    'card.tabExamples': 'Examples',
    'card.tabAi': 'AI Tutor',
    'card.noOfflineExamples': 'No offline examples yet',
    'card.tagRef': '{tag} · Ref',
    'card.tagRefTitle': 'From open dictionary tags; not manually verified',
    'card.stateKnown': 'Known',
    'card.stateLearning': 'Learning',
    'card.stateIgnored': 'Ignore',
    'card.aiHeading': 'AI for this sentence',
    'card.aiHint': 'Choose a prompt below. Answers are labeled "AI-generated · unverified".',
    'card.aiExplain': 'Explain',
    'card.aiExamples': 'Examples',
    'card.aiGrammar': 'Grammar',
    'card.aiLoading': 'Asking AI…',
    'card.aiBadge': '{text} · AI-generated · unverified',
    'card.aiRateLimit': 'Too many AI requests. Please try again shortly.',
    'card.aiFailed': 'AI request failed. Please try again later.',
    'card.aiConnectFailed': 'Connection failed. Check your proxy URL or network and try again.',
    'card.aiConnectRetry': 'Connection failed. Please try again later.',
    'card.prevWord': '‹ Previous: {word}',
    'card.prevWordPinyin': '‹ Previous: {word} {pinyin}',
    'panel.title': 'Contextual · Page Vocabulary',
    'panel.navLabel': 'Side panel views',
    'panel.wordbook': 'Wordbook',
    'panel.wordbookEmpty': 'Words you mark as Known, Learning, or Ignore appear here.',
    'panel.aiTab': 'AI Explain',
    'panel.aiTabEmpty':
      'Click a word in the article first, then choose Explain, Examples, or Grammar on its card.',
    'panel.ballSettingsHeading': 'Floating button settings',
    'panel.restoreBall': 'Show floating button on this page',
    'panel.ballHiddenSites': 'Hidden sites',
    'panel.ballHiddenEmpty': 'No hidden sites yet',
    'panel.ballDisabledNote':
      'Floating button is permanently hidden. Click the button above to restore it.',
    'panel.ballRestored': 'Floating button restored on this page',
    'panel.ballRestoreFailed': 'Could not restore. Try the page right-click menu.',
    'panel.fullSettingsTitle': 'Full settings',
    'panel.overviewHeading': 'Page overview',
    'panel.overviewMetrics': '{paragraphs} paragraphs · {tokens} words · {unique} unique',
    'panel.overviewCoverage': 'Estimated HSK 4 coverage: ~{pct}%',
    'panel.overviewCoveragePending': 'Vocabulary coverage pending',
    'panel.overviewCoverageNote':
      'Based on {tokens} processed words (excluding punctuation), {covered} marked HSK 1–4 across visible paragraphs.',
    'panel.overviewCoverageDefaultNote':
      'Calculated from processed visible paragraphs on this page.',
    'panel.overviewHintDefault': 'Click a word in the article to inspect its card.',
    'panel.removeHost': 'Remove {host}',
    'panel.removeFailed': 'Remove failed. Please try again.',
    'panel.settingsLoadFailed': 'Failed to load settings. Please try again.',
    'ball.ariaLabel': 'Contextual · Enter to toggle bilingual reading · Shift+F10 to open menu',
    'ball.hideAria': 'Hide floating button',
    'ball.contextMenuRoot': 'Contextual',
    'ball.contextMenuShow': 'Show floating button',
    'ball.menuTitle': 'Contextual',
    'ball.bilingualOn': 'Page translation · On',
    'ball.bilingualOff': 'Page translation · Off',
    'ball.settingsMore': 'Settings ›',
    'ball.bilingualEnabledToast': 'Bilingual translation enabled',
    'ball.bilingualDisabledToast': 'Bilingual translation paused',
    'ball.saveFailed': 'Save failed. Please try again.',
    'ball.disconnected': 'Extension connection lost. Please refresh the page.',
    'ball.hiddenSite': 'Floating button hidden on this site',
    'ball.hiddenForever': 'Floating button hidden permanently',
    'ball.hiddenTab': 'Floating button hidden on this tab',
    'ball.hiddenRestoreHint':
      '{prefix} · Right-click → Contextual → Show floating button to restore',
    'ball.hideFailed': 'Hide failed. Please try again.',
    'ball.panelOpenFailed': 'Could not open side panel. Please try again.',
    'ball.hideOptions': 'Hide options',
    'ball.hideOnce': 'Hide for this tab',
    'ball.hideSite': 'Hide on this site',
    'ball.hideForever': 'Hide permanently',
    'ball.openFullSettings': 'Open full settings',
    'ball.restoreInSettings': 'Restore anytime in Settings',
    'ball.positionSaveFailed': 'Could not save position. Please try again.',
    'ball.restoreFailed': 'Restore failed. Please try again.',
    'ball.restoredToast': 'Floating button restored',
    'options.title': 'Contextual · Settings',
    'options.heading': 'Contextual · Settings',
    'options.languageHeading': 'Interface & AI language',
    'options.languageLabel': 'Your native language',
    'options.languageHelp':
      'Controls the extension interface and AI explanation language. More languages coming soon.',
    'options.languageSaved': 'Language saved: {label}',
    'options.proxyLabel': 'Translation proxy URL',
    'options.proxyHelp':
      'Defaults to the Contextual cloud proxy (https://contextual-proxy.adark7.workers.dev, Cloudflare Workers AI). For staging tests use https://contextual-proxy-p1e-cal.adark7.workers.dev. For local development use http://127.0.0.1:8787 or http://localhost:8787. If unreachable, word segmentation and offline dictionary lookup still work.',
    'options.proxyInvalid':
      'Invalid URL: only the Contextual cloud proxy or local port 8787 is allowed',
    'options.proxySaved': 'Translation proxy URL saved',
    'options.clearButton': 'Clear local data',
    'options.cleared': 'Local data cleared',
    'options.excludedTitle': 'Excluded sites',
    'options.excludedLabel': 'Hostname (required)',
    'options.excludedHelp':
      'Example: zh.wikipedia.org. Protocol, path, port, and leading www. are stripped automatically. Subdomains are also excluded. Refresh or reopen the page after removing a host.',
    'options.excludedEmpty': 'No excluded sites yet',
    'options.excludedInvalid': 'Invalid hostname. Enter a valid website domain.',
    'options.excludedRequired': 'Please enter a hostname',
    'options.excludedDuplicate': 'This hostname is already excluded',
    'options.excludedAdded': 'Added {host}',
    'options.excludedRemoved': 'Removed {host}',
    'options.localAlignTitle': 'Local alignment (dev / testing)',
    'options.localAlignLabel': 'Local alignment only',
    'options.localAlignHelp':
      'Skips cloud /v1/align calls and uses local wordMAP alignment (threshold ≥1.4). Off by default; uses no alignment quota.',
    'options.localAlignOn': 'Local-only alignment enabled (skips /v1/align)',
    'options.localAlignOff': 'Local-only alignment disabled',
    'options.privacyNote':
      'Detection is not exhaustive — do not enable on private pages. Clearing local data cannot recall text already sent.',
    'options.creditsLink': 'Dictionary credits',
  };

  const catalogs = new Map([[DEFAULT_LOCALE, EN_CATALOG]]);
  let currentLocale = DEFAULT_LOCALE;
  const listeners = new Set();

  function normalizeLocale(raw) {
    const code = String(raw || '').trim();
    if (!code) return DEFAULT_LOCALE;
    const exact = SUPPORTED_LOCALES.find((l) => l.code.toLowerCase() === code.toLowerCase());
    if (exact) return exact.code;
    const base = code.split('-')[0].toLowerCase();
    const prefix = SUPPORTED_LOCALES.find(
      (l) => l.code.toLowerCase() === base || l.code.toLowerCase().startsWith(base + '-')
    );
    return prefix ? prefix.code : DEFAULT_LOCALE;
  }

  function registerCatalog(locale, messages) {
    const code = normalizeLocale(locale);
    if (messages && typeof messages === 'object') {
      catalogs.set(code, { ...EN_CATALOG, ...messages });
    }
  }

  function format(template, vars) {
    if (!vars || typeof vars !== 'object') return template;
    return String(template).replace(/\{(\w+)\}/g, (match, key) =>
      Object.prototype.hasOwnProperty.call(vars, key) && vars[key] != null
        ? String(vars[key])
        : match
    );
  }

  function t(key, vars, locale) {
    const code = locale ? normalizeLocale(locale) : currentLocale;
    const cat = catalogs.get(code) || EN_CATALOG;
    const raw = Object.prototype.hasOwnProperty.call(cat, key)
      ? cat[key]
      : Object.prototype.hasOwnProperty.call(EN_CATALOG, key)
        ? EN_CATALOG[key]
        : key;
    return format(raw, vars);
  }

  function getLocale() {
    return currentLocale;
  }

  function getAiLang(locale) {
    const code = locale ? normalizeLocale(locale) : currentLocale;
    const found = SUPPORTED_LOCALES.find((l) => l.code === code);
    return found ? found.aiLang : 'en';
  }

  function setLocale(locale, catalog) {
    const code = normalizeLocale(locale);
    if (catalog) registerCatalog(code, catalog);
    currentLocale = code;
    for (const fn of listeners) {
      try {
        fn(code);
      } catch {}
    }
    return code;
  }

  async function loadLocale(locale) {
    const code = normalizeLocale(locale);
    if (
      !catalogs.has(code) &&
      typeof fetch === 'function' &&
      typeof chrome !== 'undefined' &&
      chrome?.runtime?.getURL
    ) {
      try {
        const res = await fetch(chrome.runtime.getURL(`locales/${code}.json`));
        if (res?.ok) {
          const data = await res.json();
          registerCatalog(code, data);
        }
      } catch {}
    }
    return setLocale(code);
  }

  async function initLocale() {
    if (typeof chrome !== 'undefined' && chrome?.storage?.local?.get) {
      try {
        const stored = await chrome.storage.local.get({ [STORAGE_KEY]: DEFAULT_LOCALE });
        await loadLocale(stored?.[STORAGE_KEY] || DEFAULT_LOCALE);
      } catch {}
    }
    return currentLocale;
  }

  function applyDomI18n(container) {
    const doc = container || (typeof document !== 'undefined' ? document : null);
    if (!doc?.querySelectorAll) return;
    if (doc.documentElement) doc.documentElement.lang = currentLocale;
    doc.querySelectorAll('[data-i18n]').forEach((el) => {
      const key = el.getAttribute('data-i18n');
      if (key) el.textContent = t(key);
    });
    doc.querySelectorAll('[data-i18n-aria-label]').forEach((el) => {
      const key = el.getAttribute('data-i18n-aria-label');
      if (key) el.setAttribute('aria-label', t(key));
    });
    doc.querySelectorAll('[data-i18n-title]').forEach((el) => {
      const key = el.getAttribute('data-i18n-title');
      if (key) el.setAttribute('title', t(key));
    });
  }

  function onLocaleChange(fn) {
    if (typeof fn === 'function') listeners.add(fn);
    return () => listeners.delete(fn);
  }

  const api = {
    DEFAULT_LOCALE,
    STORAGE_KEY,
    SUPPORTED_LOCALES,
    EN_CATALOG,
    normalizeLocale,
    registerCatalog,
    t,
    getLocale,
    getAiLang,
    setLocale,
    loadLocale,
    initLocale,
    applyDomI18n,
    onLocaleChange,
  };

  root.ZX_I18N = api;
  if (typeof globalThis !== 'undefined') globalThis.ZX_I18N = api;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof self !== 'undefined' ? self : typeof window !== 'undefined' ? window : globalThis);
