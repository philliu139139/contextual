importScripts(
  'lib/i18n.js',
  'lib/cedict-clean.js',
  'lib/align-pack.js',
  'lib/zh-simplify.js',
  'lib/wordmap.min.js',
  'lib/local-align.js',
  'lib/paragraph-cards.js',
  'lib/sentence-pairs.js',
  'lib/url-policy.js',
  'lib/dictionary.js',
  'lib/proxy-errors.js',
  'lib/gloss-repair.js'
);
const tr = (key, fallback, vars) => {
  const api = typeof ZX_I18N !== 'undefined' ? ZX_I18N : globalThis.ZX_I18N;
  if (typeof api?.t === 'function') return api.t(key, vars);
  if (!vars) return fallback;
  return String(fallback).replace(/\{(\w+)\}/g, (m, k) =>
    Object.prototype.hasOwnProperty.call(vars, k) && vars[k] != null ? String(vars[k]) : m
  );
};
if (typeof ZX_I18N !== 'undefined' && typeof ZX_I18N.initLocale === 'function') {
  void ZX_I18N.initLocale();
}
const {
  DEFAULT_PROXY,
  STAGING_PROXY,
  ACCEPT_FIXTURE_ORIGIN,
  SENSITIVE,
  SAFE_LOCAL_HOSTS: safeHosts,
  LIVE_HOST,
  STAGING_HOST,
  normHost,
  proxyAllowed,
  unsafe,
  excluded,
} = ZX_URL_POLICY;
const {
  proxyError,
  alignError,
  transientAlign,
  applyLocalAlign,
  applyPartialCapNoLocal,
  wordLocalAlignLabel,
  alignAllFailed,
} = ZX_PROXY_ERRORS;
const {
  lightStem,
  glossContentSenses,
  FUNC_ZH_GATE,
  FUNC_EN_GATE,
  FUNC_EN_FOR_ZH,
  glossCapStopword,
  glossContentWords,
  properNounGlossOverlap,
  glossPhraseInHighlight,
  glossOverlapHighlight,
  collectGlossHits,
  locateGlossHighlight,
  hasLongerCompoundNeighbor,
  locateUniqueShortGloss,
  sanitizeFocusLink,
  wordHighlight,
  zhSentenceBounds,
  enSentenceBounds,
  alignWindowForClick,
  mergeAlignLinks,
  highlightUseful,
  glossAnchors,
  locateGlossSpan,
  trimEnHighlight,
  highlightNeedsGlossRepair,
  repairLinksWithGloss,
  wordAlignNote,
} = ZX_GLOSS_REPAIR;
// Separate translate/align queues: visible translation takes priority; viewport align can pass prefetch without sharing slots/quota.
const docs = new Map();
let activeRequests = 0;
const activePerTab = new Map();
const alignStarts = [],
  translateStarts = [],
  backgroundStarts = [];
const MAX_TRANSLATE_INFLIGHT = 8,
  BACKGROUND_INFLIGHT = 6,
  ALIGN_MAX_INFLIGHT = 2,
  TRANSLATE_GAP = 150,
  ALIGN_GAP = 150,
  ALIGN_TIMEOUT_MS = 35000,
  TRANSLATE_WINDOW = 56,
  ALIGN_WINDOW = 28,
  TRANSLATE_BATCH_MAX = 3,
  TRANSLATE_BATCH_CHARS = 1200;
let translateVisibleInflight = 0,
  translateBgInflight = 0,
  alignInflight = 0,
  lastTranslateAt = -Infinity,
  lastAlignAt = -Infinity,
  pumpTimer = null;
const translateQueue = [],
  alignQueue = [],
  inflightBatches = new Set(),
  alignBackoffs = new Set();
const queueFor = (job) => (job.kind === 'translate' ? translateQueue : alignQueue);
const translatePending = () =>
  translateQueue.length > 0 ||
  translateVisibleInflight + translateBgInflight > 0 ||
  [...alignBackoffs].some((e) => e.job.kind === 'translate');
// Retain only active requests, including admission/settings/dictionary waits. No stale promotion IDs.
const pendingParagraphs = new Map(),
  deferredParagraphs = new Map(),
  inflightTranslations = new Map();
let alignPausedUntil = 0;
let translationEnabled = true;
const cancellationError = () => Object.assign(new Error('cancelled'), { code: 'cancelled' });
function checkCancellation(msg) {
  if (msg.lifecycleCancelled || !translationEnabled) throw cancellationError();
}
function isDocMismatch(tabId, docId, live = docs.get(tabId)) {
  if (typeof docId !== 'string' || !docId) return true;
  if (live?.viewport && live.docId && live.docId !== docId) return true;
  return false;
}
function cancelInflightJobs(tabId, docId) {
  if (!Number.isInteger(tabId)) return;
  const matches = (job) =>
    job.sender.tab?.id === tabId && (docId === undefined || job.msg.docId === docId);
  for (const msg of pendingParagraphs.get(tabId) || [])
    if (docId === undefined || msg.docId === docId) {
      msg.lifecycleCancelled = true;
      if (typeof msg.cancelAdmission === 'function') msg.cancelAdmission();
    }
  for (const [key, pending] of deferredParagraphs)
    if (matches(pending)) {
      pending.msg.lifecycleCancelled = true;
      clearTimeout(pending.timer);
      deferredParagraphs.delete(key);
    }
  for (const entry of alignBackoffs)
    if (matches(entry.job)) {
      entry.job.msg.lifecycleCancelled = true;
      clearTimeout(entry.timer);
      alignBackoffs.delete(entry);
      entry.job.reject(cancellationError());
    }
  for (const queue of [translateQueue, alignQueue])
    for (let index = queue.length - 1; index >= 0; index--)
      if (matches(queue[index])) {
        const [job] = queue.splice(index, 1);
        job.msg.lifecycleCancelled = true;
        job.reject(cancellationError());
      }
  for (const batch of inflightBatches)
    if (batch.jobs.some(matches)) {
      for (const job of batch.jobs) {
        job.msg.lifecycleCancelled = true;
        job.reject(cancellationError());
      }
      batch.controller.abort(cancellationError());
    }
  pump();
}
function cancelDocument(tabId, docId) {
  if (!Number.isInteger(tabId)) return;
  cancelInflightJobs(tabId, docId);
  if (docId === undefined || cardOrders.get(tabId)?.docId === docId) cardOrders.delete(tabId);
  if (docId === undefined || docs.get(tabId)?.docId === docId) {
    docs.delete(tabId);
    void chrome.storage.session.remove(`doc:${tabId}`);
  }
}
const sameParagraph = (a, b) =>
  a.docId === b.docId && a.paragraphId === b.paragraphId && a.hash === b.hash;
function promoteParagraph(msg, sender) {
  const tabId = sender.tab?.id;
  if (
    !Number.isInteger(tabId) ||
    sender.frameId !== 0 ||
    typeof msg.docId !== 'string' ||
    typeof msg.paragraphId !== 'string'
  )
    return;
  let changed = false;
  for (const pending of pendingParagraphs.get(tabId) || [])
    if (sameParagraph(pending, msg)) {
      pending.priority = 'visible';
      pending.promoted = true;
      changed = true;
    }
  for (const job of [...translateQueue, ...[...alignBackoffs].map((entry) => entry.job)].filter(
    (j) => j.kind === 'translate'
  ))
    if (
      job.sender.tab?.id === tabId &&
      sameParagraph(job.msg, msg) &&
      job.priority === 'background'
    ) {
      job.priority = 'visible';
      job.single = true;
      changed = true;
    }
  for (const batch of inflightBatches)
    if (batch.kind === 'translate')
      for (const job of batch.jobs)
        if (job.sender.tab?.id === tabId && sameParagraph(job.msg, msg)) {
          job.priority = 'visible';
          changed = true;
        }
  if (changed) pump();
}
function cancelPrefetch(sender, msg = {}) {
  const tabId = sender.tab?.id;
  if (!Number.isInteger(tabId) || sender.frameId !== 0) return;
  const inDoc = (message) => msg.docId === undefined || message.docId === msg.docId;
  const cancelled = () => Object.assign(new Error('cancelled'), { code: 'cancelled' }),
    keep = Array.isArray(msg.keepParagraphs) ? msg.keepParagraphs : [];
  for (const pending of pendingParagraphs.get(tabId) || [])
    if (inDoc(pending) && pending.priority === 'background' && !pending.promoted)
      pending.cancelled = true;
  for (const entry of alignBackoffs)
    if (
      entry.job.sender.tab?.id === tabId &&
      inDoc(entry.job.msg) &&
      entry.job.priority === 'background'
    ) {
      clearTimeout(entry.timer);
      alignBackoffs.delete(entry);
      entry.job.reject(cancelled());
    }
  for (let i = translateQueue.length - 1; i >= 0; i--)
    if (
      translateQueue[i].sender.tab?.id === tabId &&
      inDoc(translateQueue[i].msg) &&
      translateQueue[i].priority === 'background'
    ) {
      const [job] = translateQueue.splice(i, 1);
      job.reject(cancelled());
    }
  for (let i = alignQueue.length - 1; i >= 0; i--) {
    const job = alignQueue[i];
    if (job.sender.tab?.id !== tabId || !inDoc(job.msg)) continue;
    if (job.priority === 'background') {
      alignQueue.splice(i, 1);
      const original = [...inflightBatches]
        .flatMap((b) => b.jobs)
        .find((j) => j.promotedCopy && j.sender.tab?.id === tabId && sameParagraph(j.msg, job.msg));
      if (original) {
        original.promotedCopy = false;
        continue;
      }
      job.reject(cancelled());
      continue;
    }
    if (job.priority === 'visible' && !keep.some((p) => sameParagraph(job.msg, p))) {
      job.priority = 'background';
      job.msg.priority = 'background';
      job.msg.promoted = false;
    }
  }
  for (const batch of inflightBatches)
    if (
      batch.isBackground &&
      batch.jobs[0].sender.tab?.id === tabId &&
      inDoc(batch.jobs[0].msg) &&
      !batch.jobs.some(
        (j) =>
          j.priority === 'visible' || j.msg.promoted || keep.some((p) => sameParagraph(j.msg, p))
      )
    )
      batch.controller.abort(cancelled());
  for (const [key, pending] of [...deferredParagraphs]) {
    if (
      pending.sender.tab?.id !== tabId ||
      !inDoc(pending.msg) ||
      keep.some((p) => sameParagraph(pending.msg, p))
    )
      continue;
    if (pending.msg.priority === 'background' && !pending.msg.promoted && !pending.alignRequested) {
      clearTimeout(pending.timer);
      deferredParagraphs.delete(key);
      continue;
    }
    if (pending.msg.priority === 'visible' || pending.msg.promoted) {
      pending.msg.priority = 'background';
      pending.msg.promoted = false;
      clearTimeout(pending.timer);
      pending.timer = null;
    }
  }
  pump();
}
// Diagnostics use one cached switch: no per-request clock reads or log payloads while disabled.
let debugTiming = false,
  localAlignOnly = false,
  localAlignFallback = false;
const MAX_QA_TRACE = 2000;
let qaTraceRing = [];
let qaTraceTimer = null;
let qaTraceActive = true;

function recordQaTrace(eventData) {
  if (!qaTraceActive) return;
  try {
    const perfVal =
      typeof performance !== 'undefined' && typeof performance.now === 'function'
        ? performance.now()
        : null;
    const entry = {
      t: Date.now(),
      perf: perfVal,
      tabId: eventData.tabId ?? null,
      docId: eventData.docId ?? null,
      paragraphId: eventData.paragraphId ?? null,
      paragraphLen: eventData.paragraphLen ?? null,
      ...eventData,
    };
    entry.hash = entry.hash ? String(entry.hash).slice(0, 8) : null;
    delete entry.text;
    delete entry.paragraph;
    delete entry.translation;
    delete entry.tokens;
    delete entry.lexicon;

    if (qaTraceRing.length >= MAX_QA_TRACE) {
      qaTraceRing.shift();
    }
    qaTraceRing.push(entry);

    if (!qaTraceTimer) {
      qaTraceTimer = setTimeout(() => {
        qaTraceTimer = null;
        try {
          chrome.storage?.session
            ?.set?.({ qaTraceEvents: qaTraceRing.slice(-MAX_QA_TRACE) })
            ?.catch?.(() => {});
        } catch {}
      }, 200);
    }
  } catch {}
}

void (async () => {
  try {
    const got = await chrome.storage?.session?.get?.('qaTraceEvents');
    if (Array.isArray(got?.qaTraceEvents)) {
      qaTraceRing = got.qaTraceEvents.slice(-MAX_QA_TRACE);
    }
  } catch {}
})();
globalThis.__qaTrace = {
  recordQaTrace,
  getEvents: () => qaTraceRing,
  clear: () => {
    qaTraceRing = [];
  },
  setActive: (v) => {
    qaTraceActive = Boolean(v);
  },
};
void chrome.storage.local
  .get({
    debugTiming: false,
    localAlignOnly: false,
    localAlignFallback: false,
    'v5.bilingualOn': true,
  })
  .then((s) => {
    translationEnabled = s['v5.bilingualOn'] !== false;
    debugTiming = s.debugTiming === true;
    localAlignOnly = s.localAlignOnly === true;
    localAlignFallback = s.localAlignFallback === true;
  })
  .catch(() => {});
chrome.storage.onChanged?.addListener((changes, area) => {
  if (area !== 'local') return;
  if (changes['v5.bilingualOn']) {
    translationEnabled = changes['v5.bilingualOn'].newValue !== false;
    if (!translationEnabled) {
      const tabs = new Set(
        [
          ...docs.keys(),
          ...pendingParagraphs.keys(),
          ...[...inflightBatches].flatMap((batch) => batch.jobs).map((job) => job.sender.tab?.id),
          ...[
            ...translateQueue,
            ...alignQueue,
            ...[...alignBackoffs].map((entry) => entry.job),
            ...deferredParagraphs.values(),
          ].map((job) => job.sender.tab?.id),
        ].filter(Number.isInteger)
      );
      for (const tabId of tabs) cancelInflightJobs(tabId);
      for (const [tId, doc] of docs) sendParagraphCards(makePanelCardsMessage(tId, doc, null));
    } else {
      for (const [tId, doc] of docs) sendParagraphCards(makePanelCardsMessage(tId, doc, null));
    }
    chrome.runtime
      .sendMessage({ type: 'BILINGUAL_STATE', bilingualOn: translationEnabled })
      .catch(() => {});
  }
  if (changes.debugTiming) debugTiming = changes.debugTiming.newValue === true;
  if (changes.localAlignOnly) localAlignOnly = changes.localAlignOnly.newValue === true;
  if (changes.localAlignFallback) localAlignFallback = changes.localAlignFallback.newValue === true;
});
// Keep paragraph admission caps; network concurrency is owned by the translate/align schedulers.
let keepAliveRefs = 0,
  keepAliveTimer = null;
function acquireKeepAlive() {
  keepAliveRefs++;
  if (keepAliveTimer === null)
    keepAliveTimer = setInterval(() => {
      void chrome.runtime.getPlatformInfo().catch(() => {});
    }, 20000);
  return () => {
    keepAliveRefs = Math.max(0, keepAliveRefs - 1);
    if (keepAliveRefs === 0 && keepAliveTimer !== null) {
      clearInterval(keepAliveTimer);
      keepAliveTimer = null;
    }
  };
}
async function acquire(tabId, msg = null) {
  if (msg) checkCancellation(msg);
  while (activeRequests >= 48 || (activePerTab.get(tabId) || 0) >= 44) {
    let timer;
    try {
      await new Promise((resolve, reject) => {
        timer = setTimeout(resolve, 40);
        if (msg)
          msg.cancelAdmission = () => {
            clearTimeout(timer);
            reject(cancellationError());
          };
      });
    } finally {
      if (timer) clearTimeout(timer);
      if (msg) delete msg.cancelAdmission;
    }
    if (msg) checkCancellation(msg);
  }
  if (msg) checkCancellation(msg);
  activeRequests++;
  activePerTab.set(tabId, (activePerTab.get(tabId) || 0) + 1);
  return () => {
    activeRequests--;
    const n = (activePerTab.get(tabId) || 1) - 1;
    if (n) activePerTab.set(tabId, n);
    else activePerTab.delete(tabId);
  };
}
let dictPromise;
const uuid = () => crypto.randomUUID();
async function settings() {
  return await chrome.storage.local.get({
    proxyUrl: DEFAULT_PROXY,
    excludedHosts: [],
    localAlignOnly: false,
    localAlignFallback: false,
  });
}
async function dictionary() {
  if (!dictPromise)
    dictPromise = (async () => {
      const dict = await fetch(chrome.runtime.getURL('data/zh-dict.json')).then((r) => r.json());
      try {
        const extra = await fetch(chrome.runtime.getURL('data/zh-extra.json')).then((r) =>
          r.json()
        );
        for (const [w, ex] of Object.entries(extra || {})) {
          if (!dict[w])
            dict[w] = [
              0,
              0,
              [ex.pinyin || '', ex.gloss || tr('card.referenceGloss', 'Reference definition'), ''],
            ];
        }
      } catch {}
      try {
        tradIndexCache = await fetch(chrome.runtime.getURL('data/zh-trad-index.json')).then((r) =>
          r.json()
        );
      } catch {
        tradIndexCache = {};
      }
      return dict;
    })();
  return dictPromise;
}
let tradIndexCache = null;
function headKey(word, dict) {
  return ZX_DICT.headKey(word, dict, tradIndexCache);
}
function segment(text, dict) {
  return ZX_DICT.segment(text, dict, tradIndexCache);
}
function lookup(word, dict) {
  return ZX_DICT.lookup(word, dict, tradIndexCache);
}
function lexiconForRepair(lexicon, words, dict) {
  return ZX_GLOSS_REPAIR.lexiconForRepair(lexicon, words, dict, lookup);
}
async function proxy(
  path,
  payload,
  settingsValue,
  timing = null,
  installValue = null,
  batchSignal = null,
  isStream = false,
  onDelta = null
) {
  const primary = new URL(settingsValue.proxyUrl || DEFAULT_PROXY);
  const request = (settings, routing) =>
    proxyRequest(
      path,
      payload,
      settings,
      timing,
      installValue,
      batchSignal,
      isStream,
      onDelta,
      routing
    );
  if (path !== '/v1/translate' || primary.port === '8787' || !proxyAllowed(primary))
    return request(settingsValue);
  const state = await quotaRoutingState(),
    day = new Date(Date.now()).toISOString().slice(0, 10),
    key = primary.href;
  let reason = state.routes[key]?.day === day ? state.routes[key] : null;
  if (batchSignal?.aborted) throw batchSignal.reason;
  if (!reason) {
    try {
      return await request(settingsValue);
    } catch (err) {
      if (batchSignal?.aborted || !['daily_cap', 'budget_store_error'].includes(err.code))
        throw err;
      reason = {
        day,
        primaryCode: err.code,
        primaryMessage: err.message,
        primaryStatus: err.status,
      };
      state.routes[key] = reason;
      await saveQuotaRouting(state);
    }
  }
  const trace = {
    tabId: timing?.tabId,
    docId: timing?.docId,
    paragraphId: timing?.paragraphId,
    hash: timing?.hash,
    route: 'local',
    provider: null,
    model: null,
    primaryCode: reason.primaryCode,
  };
  try {
    if (batchSignal?.aborted) throw batchSignal.reason;
    if (!safeHosts.includes('127.0.0.1:8787'))
      throw Object.assign(
        new Error(tr('status.localFallbackDisallowed', 'Local fallback route is not allowed')),
        { code: 'local_not_allowed' }
      );
    const health = await waitQuotaHealth(state, batchSignal);
    if (batchSignal?.aborted) throw batchSignal.reason;
    if (!health.ok) throw Object.assign(new Error(health.message), { code: health.code });
    recordQaTrace({ ...trace, event: 'route_fallback' });
    return await request(
      { ...settingsValue, proxyUrl: LOCAL_QUOTA_PROXY },
      { primaryCode: reason.primaryCode }
    );
  } catch (err) {
    if (batchSignal?.aborted) throw batchSignal.reason;
    if (err.code === 'cancelled' || err.name === 'AbortError') throw err;
    const fallbackCode = err.code || err.name || 'local_unavailable';
    recordQaTrace({
      ...trace,
      event: 'fallback_error',
      fallbackCode,
      primaryStatus: reason.primaryStatus,
      fallbackStatus: err.status,
    });
    // A compound failure has no single HTTP status: keep both, without triggering content's 5xx recovery.
    throw Object.assign(
      new Error(
        tr('status.localFallbackCombined', '{primary}; local fallback unavailable: {detail}', {
          primary: reason.primaryMessage,
          detail: err.message,
        })
      ),
      {
        code: reason.primaryCode,
        primaryStatus: reason.primaryStatus,
        fallbackStatus: err.status,
        route: 'local',
        provider: err.provider ?? null,
        model: err.model ?? null,
        primaryCode: reason.primaryCode,
        fallbackCode,
        primaryMessage: reason.primaryMessage,
        fallbackMessage: err.message,
      }
    );
  }
}
const LOCAL_QUOTA_PROXY = 'http://127.0.0.1:8787';
const LOCAL_QUOTA_HEALTH_FAILURE_TTL_MS = 60000;
let quotaRoutingPromise = null,
  quotaHealthPromise = null;
function quotaRoutingState() {
  if (!quotaRoutingPromise)
    quotaRoutingPromise = (async () => {
      const stored = await chrome.storage.session.get('quotaLocalRouting');
      return stored.quotaLocalRouting || { routes: {}, health: null };
    })();
  return quotaRoutingPromise;
}
async function saveQuotaRouting(state) {
  await chrome.storage.session.set({ quotaLocalRouting: state });
}
async function localQuotaHealth(state) {
  if (
    state.health &&
    (state.health.ok || Date.now() - state.health.checkedAt < LOCAL_QUOTA_HEALTH_FAILURE_TTL_MS)
  )
    return state.health;
  if (!quotaHealthPromise)
    quotaHealthPromise = (async () => {
      let health;
      try {
        const response = await fetch(LOCAL_QUOTA_PROXY + '/v1/health', {
          method: 'GET',
          redirect: 'error',
          signal: AbortSignal.timeout(3000),
        });
        const data = await response.json();
        if (!response.ok) throw proxyError(data, response);
        health =
          data.ok === true && data.mode === 'live'
            ? { ok: true }
            : {
                ok: false,
                code: 'local_not_live',
                message: tr(
                  'status.localFallbackNotLive',
                  'Local fallback route is not in live mode'
                ),
              };
      } catch (err) {
        health = {
          ok: false,
          code: alignError(err).code || 'local_unavailable',
          message: String(
            err.message || tr('status.localFallbackUnavailable', 'Local fallback route unavailable')
          ),
        };
      }
      health.checkedAt = Date.now();
      state.health = health;
      await saveQuotaRouting(state);
      return health;
    })().finally(() => {
      quotaHealthPromise = null;
    });
  return quotaHealthPromise;
}
async function waitQuotaHealth(state, signal) {
  if (signal?.aborted) throw signal.reason;
  if (!signal) return localQuotaHealth(state);
  let abort;
  try {
    return await Promise.race([
      localQuotaHealth(state),
      new Promise((_, reject) => {
        abort = () => reject(signal.reason);
        signal.addEventListener('abort', abort, { once: true });
      }),
    ]);
  } finally {
    signal.removeEventListener('abort', abort);
  }
}
function translationSource(value) {
  return {
    route: value.route,
    provider: value.provider ?? null,
    model: value.model ?? null,
    ...(value.primaryCode ? { primaryCode: value.primaryCode } : {}),
    ...(value.fallbackCode ? { fallbackCode: value.fallbackCode } : {}),
  };
}
async function proxyRequest(
  path,
  payload,
  settingsValue,
  timing = null,
  installValue = null,
  batchSignal = null,
  isStream = false,
  onDelta = null,
  routing = {}
) {
  const base = new URL(settingsValue.proxyUrl || DEFAULT_PROXY);
  if (!proxyAllowed(base))
    throw new Error(
      tr(
        'status.proxyHostNotAllowed',
        'Proxy URL must be the Contextual cloud proxy or local port 8787'
      )
    );
  const headers = {
    'content-type': 'application/json',
    'x-install-id': installValue || (await installId()),
    'x-request-id': uuid(),
  };
  if (isStream) headers['Accept'] = 'text/event-stream';
  const bodyPayload = isStream ? { ...payload, stream: true } : payload;
  const trace = (path === '/v1/align' || path === '/v1/translate') && debugTiming && timing;
  let startedAt = trace ? Date.now() : 0,
    status = 0,
    errorCode = '';

  const traceTabId = timing?.tabId ?? null;
  const traceDocId = timing?.docId ?? payload?.docId ?? null;
  const traceParagraphId = timing?.paragraphId ?? payload?.paragraphId ?? null;
  const traceParagraphLen =
    timing?.paragraphLen ??
    (typeof payload?.paragraph === 'string' ? payload.paragraph.length : null);
  const traceHash = timing?.hash
    ? String(timing.hash).slice(0, 8)
    : payload?.hash
      ? String(payload.hash).slice(0, 8)
      : null;
  const route = base.port === '8787' ? 'local' : 'primary';
  const traceBase = {
    tabId: traceTabId,
    docId: traceDocId,
    paragraphId: traceParagraphId,
    paragraphLen: traceParagraphLen,
    hash: traceHash,
    route,
    provider: null,
    model: null,
    ...routing,
  };

  recordQaTrace({
    ...traceBase,
    event: 'req_start',
    endpoint: path,
    attempt: timing?.attempt || 0,
    stream: Boolean(isStream),
    batchSize:
      timing?.batchSize || (Array.isArray(payload?.paragraphs) ? payload.paragraphs.length : 1),
    priority: timing?.priority || 'visible',
  });

  try {
    const response = await fetch(base.href.replace(new RegExp('/$'), '') + path, {
      method: 'POST',
      headers,
      body: JSON.stringify(bodyPayload),
      redirect: 'error',
      signal: batchSignal
        ? AbortSignal.any([
            batchSignal,
            AbortSignal.timeout(path === '/v1/translate' ? 20000 : ALIGN_TIMEOUT_MS),
          ])
        : AbortSignal.timeout(
            path === '/v1/align' ? ALIGN_TIMEOUT_MS : path === '/v1/translate' ? 20000 : 100000
          ),
    });
    if (trace) status = response.status;

    const contentType = response.headers?.get?.('content-type') || '';
    const isSse = contentType.includes('text/event-stream');
    const isJson = contentType.includes('application/json');
    recordQaTrace({
      ...traceBase,
      event: 'resp_headers',
      status: response.status,
      contentType,
      isSse,
      isJson,
    });

    if (isStream && response.ok && typeof response.body?.getReader === 'function' && isSse) {
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let fullText = '';
      let doneResult = null;
      let firstChunkSeen = false;
      let deltaCount = 0;
      while (true) {
        const { value, done } = await reader.read();
        if (batchSignal?.aborted) throw batchSignal.reason;
        if (!firstChunkSeen && value && value.length > 0) {
          firstChunkSeen = true;
          recordQaTrace({
            ...traceBase,
            event: 'first_chunk',
            bytes: value.length,
          });
        }
        buffer += done ? decoder.decode() + '\n' : decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed || trimmed.startsWith(':') || trimmed === 'data: [DONE]') continue;
          if (trimmed.startsWith('data:')) {
            try {
              const data = JSON.parse(trimmed.slice(5).trim());
              if (data.text) {
                fullText += data.text;
                if (onDelta) onDelta(fullText);
                deltaCount++;
                if (deltaCount <= 200) {
                  recordQaTrace({
                    ...traceBase,
                    event: 'delta',
                    deltaIndex: deltaCount,
                    cumLen: fullText.length,
                  });
                }
              } else if (data.translation) {
                doneResult = data;
                recordQaTrace({
                  ...traceBase,
                  event: 'done',
                  cached: Boolean(data.cached),
                  mode: data.mode || null,
                  provider: data.provider || null,
                  model: data.model || null,
                  translationLen: (data.translation || '').length,
                });
              } else if (data.error) {
                throw proxyError({ error: data.error }, response);
              }
            } catch (e) {
              if (!e.code) {
                recordQaTrace({
                  ...traceBase,
                  event: 'malformed_line',
                  lineLen: trimmed.length,
                });
              }
              if (e.code) throw e;
            }
          }
        }
        if (done) break;
      }
      if (!doneResult) {
        recordQaTrace({
          ...traceBase,
          event: 'eof_no_done',
          cumLen: fullText.length,
        });
        throw proxyError(
          {
            error: {
              code: 'upstream_error',
              message: tr('status.streamIncomplete', 'Stream ended early'),
            },
          },
          response
        );
      }
      return {
        ...doneResult,
        route,
        ...routing,
        provider: doneResult.provider ?? null,
        model: doneResult.model ?? null,
      };
    }
    const data = await response.json().catch((err) => {
      if (
        path === '/v1/align' &&
        (response.ok || response.status >= 500) &&
        ['TimeoutError', 'AbortError', 'TypeError'].includes(err.name)
      )
        throw err;
      return {};
    });
    if (batchSignal?.aborted) throw batchSignal.reason;
    if (!response.ok) throw proxyError(data, response);
    if (response.ok && (data.translation || Array.isArray(data.translations) || data.links)) {
      recordQaTrace({
        ...traceBase,
        event: 'done',
        cached: Boolean(data.cached),
        mode: data.mode || null,
        provider: data.provider || null,
        model: data.model || null,
        translationLen: typeof data.translation === 'string' ? data.translation.length : null,
      });
    }
    return {
      ...data,
      route,
      ...routing,
      provider: data.provider ?? null,
      model: data.model ?? null,
    };
  } catch (err) {
    if (batchSignal?.aborted && batchSignal.reason?.code === 'cancelled') err = batchSignal.reason;
    if (path === '/v1/align' || path === '/v1/translate') err = alignError(err);
    Object.assign(err, {
      route,
      provider: null,
      model: null,
      ...routing,
      ...(route === 'primary'
        ? { primaryCode: err.code || err.name }
        : routing.primaryCode
          ? { fallbackCode: err.code || err.name }
          : {}),
    });
    if (trace) errorCode = err.code || err.name || 'error';
    if (
      err.name === 'AbortError' ||
      err.code === 'cancelled' ||
      err.code === 'timeout' ||
      batchSignal?.aborted
    ) {
      recordQaTrace({
        ...traceBase,
        ...translationSource(err),
        event: 'abort',
        reason:
          err.code ||
          (batchSignal?.aborted ? batchSignal.reason?.code : null) ||
          err.name ||
          'abort',
      });
    } else {
      recordQaTrace({
        ...traceBase,
        ...translationSource(err),
        event: 'error',
        code: err.code || err.name || 'error',
        status: err.status || status || 0,
      });
    }
    throw err;
  } finally {
    if (trace) {
      const now = Date.now();
      console.log(
        '[zhext-timing]',
        JSON.stringify({
          timestamp: new Date(now).toISOString(),
          tabId: timing.tabId,
          endpoint: path,
          acquireMs: timing.acquireMs,
          queueWaitMs: timing.queueWaitMs,
          requestMs: now - startedAt,
          renderMs: null,
          status,
          errorCode,
          activeRequests,
          alignLast60s: alignStarts.filter((t) => t > now - 60000).length,
          batchSize: timing.batchSize,
        })
      );
    }
  }
}
function localAlignPayload(tokens, translation, lexicon) {
  return ZX_LOCAL_ALIGN.align({
    tokens,
    translation: translation || '',
    lexicon: lexicon || {},
    threshold: ZX_LOCAL_ALIGN.DEFAULT_THRESHOLD,
  });
}
function retryAlign(job, err) {
  if (job.settled) return;
  if (job.msg.lifecycleCancelled) {
    job.reject(cancellationError());
    return;
  }
  if (job.promotedCopy) {
    if (job.settled) return;
    const id = job.sender.tab?.id;
    const live = [
      ...alignQueue,
      ...[...alignBackoffs].map((e) => e.job),
      ...[...inflightBatches].flatMap((b) => b.jobs),
    ].some(
      (j) =>
        j !== job && !j.promotedCopy && j.sender.tab?.id === id && sameParagraph(j.msg, job.msg)
    );
    if (live) return;
    job.promotedCopy = false;
  }
  if (
    !transientAlign(err) ||
    (job.kind === 'align' && job.meta?.httpAttempts >= 2) ||
    (job.attempts || 0) >= (job.kind === 'align' ? 1 : 2)
  ) {
    job.reject(err);
    return;
  }
  job.attempts = (job.attempts || 0) + 1;
  job.single = true;
  const delay = job.attempts === 1 ? 1000 : 4000;
  recordQaTrace({
    tabId: job.sender?.tab?.id ?? null,
    docId: job.msg?.docId ?? null,
    paragraphId: job.msg?.paragraphId ?? null,
    paragraphLen: job.msg?.paragraph?.length ?? null,
    hash: job.msg?.hash ? String(job.msg.hash).slice(0, 8) : null,
    event: 'retry_scheduled',
    attempt: job.attempts,
    delay,
  });
  const entry = { job, timer: null };
  entry.timer = setTimeout(() => {
    alignBackoffs.delete(entry);
    job.enqueuedAt = Date.now();
    queueFor(job).push(job);
    pump();
  }, delay);
  alignBackoffs.add(entry);
}
async function alignViaScheduler({
  msg,
  tokens,
  settings,
  timing,
  priority = 'visible',
  sender,
  kind = 'align',
  translation,
  meta = null,
}) {
  const installValue = await installId();
  checkCancellation(msg);
  if (msg.cancelled && !msg.promoted)
    throw Object.assign(new Error('cancelled'), { code: 'cancelled' });
  const prio = msg.promoted ? 'visible' : priority === 'background' ? 'background' : 'visible';
  const key =
    kind === 'translate' && typeof msg.docId === 'string' && typeof msg.paragraphId === 'string'
      ? JSON.stringify([
          sender.tab?.id,
          sender.frameId,
          msg.docId,
          msg.paragraphId,
          msg.hash,
          msg.paragraph,
          tokens,
          settings,
          installValue,
        ])
      : null;
  const shared = key && inflightTranslations.get(key);
  if (shared) {
    if (prio === 'visible') {
      shared.job.priority = 'visible';
      shared.job.single = true;
      shared.job.msg.promoted = true;
      pump();
    }
    return shared.promise;
  }
  let queuedJob;
  const promise = new Promise((resolve, reject) => {
    const job = {
      msg,
      tokens,
      settings,
      timing,
      installValue,
      kind,
      translation,
      priority: prio,
      sender,
      enqueuedAt: Date.now(),
      attempts: 0,
      settled: false,
      single:
        Boolean(msg.promoted) ||
        (kind === 'translate' ? prio === 'visible' : translation !== undefined),
      meta,
    };
    queuedJob = job;
    const cleanup = () => {
      if (key && inflightTranslations.get(key)?.job === job) inflightTranslations.delete(key);
    };
    job.resolve = (value) => {
      if (job.settled) return;
      if (job.msg.lifecycleCancelled) {
        job.reject(cancellationError());
        return;
      }
      job.settled = true;
      cleanup();
      resolve(value);
    };
    job.reject = (error) => {
      if (job.settled) return;
      job.settled = true;
      cleanup();
      reject(error);
    };
    if (meta && meta.alignQueuedAt == null) meta.alignQueuedAt = job.enqueuedAt;
    queueFor(job).push(job);
  });
  if (key) inflightTranslations.set(key, { job: queuedJob, promise });
  if (kind === 'translate' && prio === 'background') {
    if (pumpTimer === null)
      pumpTimer = setTimeout(() => {
        pumpTimer = null;
        pump();
      }, 40);
  } else pump();
  return promise;
}
// Translate 56/60s, align 28/60s; background translate may batch up to 3/1200chars and shares the translate window. Align never borrows translate slots.
// Resolve storage before enqueue so the gap/window gate sits directly before fetch.
function stampTranslateText(msg) {
  const raw = typeof msg?.paragraph === 'string' ? msg.paragraph : String(msg?.paragraph ?? '');
  if (msg?._preStamped) return raw;
  if (
    !raw.trim() ||
    /^\s*【1】/.test(raw) ||
    typeof ZX_SENTENCE_PAIRS === 'undefined' ||
    typeof ZX_SENTENCE_PAIRS.stampZh !== 'function'
  )
    return raw;
  const opts =
    msg.isHeading || msg.isListItem
      ? { isHeading: Boolean(msg.isHeading), isListItem: Boolean(msg.isListItem) }
      : undefined;
  return ZX_SENTENCE_PAIRS.stampZh(raw, opts);
}
function sliceSafeTranslate(text, maxLen = TRANSLATE_BATCH_CHARS) {
  const str = String(text || '');
  if (str.length <= maxLen) return str;
  let end = maxLen;
  if (end > 0 && end < str.length) {
    const c = str.charCodeAt(end - 1);
    if (c >= 0xd800 && c <= 0xdbff) end--;
  }
  return str.slice(0, end);
}
function translateParagraphFor(msg) {
  const stamped = stampTranslateText(msg);
  if (stamped.length <= TRANSLATE_BATCH_CHARS) return stamped;
  const raw =
    typeof msg?.paragraph === 'string' ? msg.paragraph.trim() : String(msg?.paragraph ?? '').trim();
  if (raw.length >= 1 && raw.length <= TRANSLATE_BATCH_CHARS) return raw;
  return sliceSafeTranslate(stamped, TRANSLATE_BATCH_CHARS);
}
function translateTokensFor(tokens, paragraph) {
  if (!Array.isArray(tokens) || !tokens.length || typeof paragraph !== 'string' || !paragraph)
    return undefined;
  const ids = new Set(),
    out = [];
  for (const tok of tokens) {
    if (!tok || typeof tok.id !== 'string' || !/^[\w:-]{1,64}$/u.test(tok.id) || ids.has(tok.id))
      continue;
    if (typeof tok.t !== 'string' || !tok.t || tok.t.length > 64 || !paragraph.includes(tok.t))
      continue;
    ids.add(tok.id);
    out.push({ id: tok.id, t: tok.t });
    if (out.length >= 1200) break;
  }
  return out.length ? out : undefined;
}
function splitStampedChunks(raw, opts, maxLen = TRANSLATE_BATCH_CHARS) {
  if (typeof ZX_SENTENCE_PAIRS === 'undefined' || typeof ZX_SENTENCE_PAIRS.splitZh !== 'function') {
    const chunks = [];
    for (let rest = String(raw || ''); rest.length; ) {
      const part = sliceSafeTranslate(rest, maxLen);
      chunks.push(part);
      rest = rest.slice(part.length);
    }
    return chunks;
  }
  const sentences = ZX_SENTENCE_PAIRS.splitZh(raw, opts);
  if (!sentences.length) return [];
  const pieces = [];
  for (let i = 0; i < sentences.length; i++) {
    let rest = `【${i + 1}】${sentences[i]}`;
    while (rest.length > maxLen) {
      const slice = sliceSafeTranslate(rest, maxLen);
      let cut = slice.length;
      for (let k = slice.length - 1; k >= Math.floor(maxLen / 2); k--) {
        if (/[，；,;\s]/.test(slice[k])) {
          cut = k + 1;
          break;
        }
      }
      pieces.push(slice.slice(0, cut));
      rest = rest.slice(cut);
    }
    if (rest) pieces.push(rest);
  }
  const chunks = [];
  let cur = '';
  for (const p of pieces) {
    if (cur && cur.length + p.length > maxLen) {
      chunks.push(cur);
      cur = p;
    } else cur += p;
  }
  if (cur) chunks.push(cur);
  return chunks;
}
function pump() {
  if (pumpTimer !== null) {
    clearTimeout(pumpTimer);
    pumpTimer = null;
  }
  if (!translateQueue.length && !alignQueue.length) return;
  const now = Date.now();
  for (const starts of [translateStarts, alignStarts, backgroundStarts])
    while (starts.length && starts[0] <= now - 60000) starts.shift();
  let nextWait = Infinity;
  const startTranslate = () => {
    const rank = (j) => (j.priority === 'visible' ? 0 : 1);
    const candidates = translateQueue
      .map((job, index) => ({ job, index }))
      .sort((a, b) => rank(a.job) - rank(b.job) || a.index - b.index);
    let at = -1;
    for (const { job, index } of candidates) {
      const background = job.priority === 'background';
      if (
        background
          ? translateBgInflight >= BACKGROUND_INFLIGHT ||
            translateVisibleInflight + translateBgInflight >=
              MAX_TRANSLATE_INFLIGHT + BACKGROUND_INFLIGHT
          : translateVisibleInflight >= MAX_TRANSLATE_INFLIGHT
      )
        continue;
      const windowAt = translateStarts.length >= TRANSLATE_WINDOW ? translateStarts[0] + 60000 : 0;
      const wait = Math.max(lastTranslateAt + TRANSLATE_GAP - now, windowAt - now);
      if (wait > 0) {
        nextWait = Math.min(nextWait, wait);
        continue;
      }
      at = index;
      break;
    }
    if (at < 0) return false;
    const head = translateQueue.splice(at, 1)[0],
      isBackground = head.priority === 'background',
      jobs = [head];
    const headText = translateParagraphFor(head.msg),
      stampedTexts = [headText];
    let packedChars = headText.length;
    // Prefetch only: pack up to 3 background paragraphs / 1200 chars. Visible stays one-per-request.
    if (isBackground && !head.single) {
      for (let i = 0; i < translateQueue.length && jobs.length < TRANSLATE_BATCH_MAX; ) {
        const j = translateQueue[i];
        if (
          j.priority !== 'background' ||
          j.single ||
          j.sender.tab?.id !== head.sender.tab?.id ||
          j.msg.docId !== head.msg.docId ||
          JSON.stringify(j.settings) !== JSON.stringify(head.settings)
        ) {
          i++;
          continue;
        }
        const jText = translateParagraphFor(j.msg);
        if (!jText) {
          i++;
          continue;
        }
        const next = packedChars + jText.length;
        if (next > TRANSLATE_BATCH_CHARS) break;
        jobs.push(translateQueue.splice(i, 1)[0]);
        stampedTexts.push(jText);
        packedChars = next;
      }
    }
    lastTranslateAt = now;
    translateStarts.push(now);
    if (isBackground) {
      backgroundStarts.push(now);
      translateBgInflight++;
    } else translateVisibleInflight++;
    const batch = { jobs, isBackground, kind: 'translate', controller: new AbortController() };
    inflightBatches.add(batch);
    const headTiming = head.timing
      ? { ...head.timing }
      : {
          tabId: head.sender?.tab?.id ?? null,
          docId: head.msg?.docId ?? null,
          paragraphId: head.msg?.paragraphId ?? null,
          paragraphLen: head.msg?.paragraph ? head.msg.paragraph.length : null,
          hash: head.msg?.hash ? String(head.msg.hash).slice(0, 8) : null,
          priority: head.priority || head.msg?.priority || 'visible',
          attempt: head.meta?.httpAttempts || 0,
        };
    const timing = { ...headTiming, queueWaitMs: now - head.enqueuedAt, batchSize: jobs.length };
    void (async () => {
      try {
        if (jobs.length === 1) {
          const reqTokens = translateTokensFor(head.tokens, stampedTexts[0]);
          const reqPayload = { lang: 'zh', target: 'en', paragraph: stampedTexts[0] };
          if (reqTokens) reqPayload.tokens = reqTokens;
          head.resolve(
            await proxy(
              '/v1/translate',
              reqPayload,
              head.settings,
              timing,
              head.installValue,
              batch.controller.signal,
              true,
              (text) => {
                const tabId = head.sender?.tab?.id;
                if (tabId && !head.msg.lifecycleCancelled && !batch.controller.signal.aborted) {
                  if (typeof head.msg._onPartial === 'function') {
                    head.msg._onPartial(text);
                    return;
                  }
                  chrome.tabs
                    .sendMessage(tabId, {
                      type: 'PARAGRAPH_PARTIAL',
                      docId: head.msg.docId,
                      paragraphId: head.msg.paragraphId,
                      hash: head.msg.hash,
                      translation: text,
                      translatedAt: Date.now(),
                    })
                    .catch(() => {});
                }
              }
            )
          );
        } else {
          const data = await proxy(
            '/v1/translate',
            { lang: 'zh', target: 'en', paragraphs: stampedTexts },
            head.settings,
            timing,
            head.installValue,
            batch.controller.signal
          );
          const list = Array.isArray(data?.translations) ? data.translations : null;
          if (!list || list.length !== jobs.length) {
            for (const j of jobs) {
              j.single = true;
              j.enqueuedAt = Date.now();
              translateQueue.push(j);
            }
          } else
            jobs.forEach((j, k) =>
              j.resolve({
                translation: list[k],
                mode: data.mode,
                ...translationSource(data),
                cached: Boolean(data.cachedFlags?.[k]),
              })
            );
        }
      } catch (err) {
        err = alignError(err);
        jobs.forEach((j) => retryAlign(j, err));
      } finally {
        inflightBatches.delete(batch);
        if (isBackground) translateBgInflight--;
        else translateVisibleInflight--;
        pump();
      }
    })();
    return true;
  };
  const startAlign = () => {
    // Viewport align can pass prefetch; promoted/clicked align can also pass visible translation.
    const visibleTranslatePending = () =>
      [
        ...translateQueue,
        ...[...inflightBatches]
          .filter((batch) => batch.kind === 'translate')
          .flatMap((batch) => batch.jobs),
        ...[...alignBackoffs].map((entry) => entry.job),
      ].some((job) => job.kind === 'translate' && job.priority === 'visible');
    const promoteBypass = (job) =>
      job.priority === 'visible' &&
      (job.msg?.promoted || job.userClick || !visibleTranslatePending());
    if (alignInflight >= ALIGN_MAX_INFLIGHT) return false;
    if (translatePending() && !alignQueue.some(promoteBypass)) return false;
    const rank = (j) => (j.priority === 'visible' ? 0 : 1);
    const candidates = alignQueue
      .map((job, index) => ({ job, index }))
      .sort((a, b) => rank(a.job) - rank(b.job) || a.index - b.index);
    let at = -1;
    for (const { job, index } of candidates) {
      if (translatePending() && !promoteBypass(job)) continue;
      if (job.translation !== undefined && alignmentTight()) {
        alignQueue.splice(index, 1);
        job.resolve({ deferred: true });
        pump();
        return true;
      }
      const background = job.priority === 'background';
      if (background && alignInflight >= ALIGN_MAX_INFLIGHT) continue;
      const windowAt = alignStarts.length >= ALIGN_WINDOW ? alignStarts[0] + 60000 : 0;
      const wait = Math.max(lastAlignAt + ALIGN_GAP - now, windowAt - now);
      if (wait > 0) {
        nextWait = Math.min(nextWait, wait);
        continue;
      }
      at = index;
      break;
    }
    if (at < 0) return false;
    const head = alignQueue.splice(at, 1)[0],
      jobs = [head],
      item = (j) => ({ paragraph: j.msg.paragraph, tokens: j.tokens });
    let packed = null;
    if (head.priority === 'background' && !head.single) {
      for (let i = 0; i < alignQueue.length && jobs.length < 3; ) {
        const j = alignQueue[i];
        if (
          j.priority !== 'background' ||
          j.single ||
          j.sender.tab?.id !== head.sender.tab?.id ||
          j.msg.docId !== head.msg.docId ||
          JSON.stringify(j.settings) !== JSON.stringify(head.settings)
        ) {
          i++;
          continue;
        }
        const candidate = ZX_PACK.packParagraphs([...jobs, j].map(item));
        if (!candidate || candidate.paragraph.length > 700) break;
        jobs.push(alignQueue.splice(i, 1)[0]);
        packed = candidate;
      }
    }
    lastAlignAt = now;
    alignStarts.push(now);
    alignInflight++;
    for (const j of jobs) {
      if (j.meta) {
        j.meta.httpAttempts = (j.meta.httpAttempts || 0) + 1;
        if (j.meta.alignStartedAt == null) j.meta.alignStartedAt = now;
        if (j.meta.alignQueueIndex == null) j.meta.alignQueueIndex = Math.max(0, alignQueue.length);
      }
    }
    const batch = {
      jobs,
      isBackground: head.priority === 'background',
      kind: 'align',
      controller: new AbortController(),
    };
    inflightBatches.add(batch);
    const headTiming = head.timing
      ? { ...head.timing }
      : {
          tabId: head.sender?.tab?.id ?? null,
          docId: head.msg?.docId ?? null,
          paragraphId: head.msg?.paragraphId ?? null,
          paragraphLen: head.msg?.paragraph ? head.msg.paragraph.length : null,
          hash: head.msg?.hash ? String(head.msg.hash).slice(0, 8) : null,
          priority: head.priority || head.msg?.priority || 'visible',
          attempt: head.meta?.httpAttempts || 0,
        };
    const timing = { ...headTiming, queueWaitMs: now - head.enqueuedAt, batchSize: jobs.length };
    void (async () => {
      try {
        let aligned;
        if ((head.settings?.localAlignOnly || localAlignOnly) && head.translation !== undefined) {
          aligned = localAlignPayload(item(head).tokens, head.translation, {});
          if (jobs.length === 1) head.resolve(aligned);
          else
            jobs.forEach((j) =>
              j.resolve(localAlignPayload(item(j).tokens, j.translation || head.translation, {}))
            );
        } else {
          aligned = await proxy(
            '/v1/align',
            {
              lang: 'zh',
              target: 'en',
              ...(packed || item(head)),
              ...(head.translation === undefined ? {} : { translation: head.translation }),
            },
            head.settings,
            timing,
            head.installValue,
            batch.controller.signal
          );
          if (jobs.length === 1) head.resolve(aligned);
          else {
            const results = ZX_PACK.unpackAligned(jobs.map(item), aligned);
            if (results) jobs.forEach((j, k) => j.resolve(results[k]));
            else
              for (const j of jobs) {
                j.priority = 'visible';
                j.single = true;
                j.enqueuedAt = Date.now();
                alignQueue.push(j);
              }
          }
        }
      } catch (err) {
        err = alignError(err);
        if (
          head.translation !== undefined &&
          (err.code === 'rate_limit' ||
            (err.status === 429 && err.code !== 'daily_cap' && err.code !== 'quota_exhausted'))
        )
          alignPausedUntil = Date.now() + Math.max(err.retryAfter || 60, 1) * 1000;
        jobs.forEach((j) => retryAlign(j, err));
      } finally {
        inflightBatches.delete(batch);
        alignInflight--;
        pump();
      }
    })();
    return true;
  };
  // Drain translates first; promoted/clicked aligns may still start while translatePending.
  while (startTranslate()) {}
  while (startAlign()) {}
  if (
    translatePending() &&
    alignQueue.length &&
    !alignQueue.some((j) => j.priority === 'visible' && (j.msg?.promoted || j.userClick))
  )
    nextWait = Math.min(nextWait, 250);
  if (Number.isFinite(nextWait) && (translateQueue.length || alignQueue.length))
    pumpTimer = setTimeout(
      () => {
        pumpTimer = null;
        pump();
      },
      Math.max(0, nextWait)
    );
}
async function installId() {
  const got = await chrome.storage.local.get('installId');
  if (got.installId) return got.installId;
  const id = uuid();
  await chrome.storage.local.set({ installId: id });
  return id;
}
// Session quota measures allocated object memory, not JSON length. Persist only panel data.
async function persistDoc(tabId, doc) {
  const dailyCap =
    Boolean(doc.dailyCap) ||
    Object.values(doc.paragraphs || {}).some(
      (p) => p?.error?.code === 'daily_cap' || p?.error?.code === 'quota_exhausted'
    );
  if (dailyCap) doc.dailyCap = true;
  const sharedLex = {},
    snapshot = {
      docId: doc.docId,
      origin: doc.origin,
      updatedAt: doc.updatedAt,
      noParagraphs: Boolean(doc.noParagraphs),
      dailyCap,
      lexicon: sharedLex,
      paragraphs: {},
      ...(doc.lastWord ? { lastWord: doc.lastWord } : {}),
    };
  for (const [id, p] of Object.entries(doc.paragraphs || {})) {
    const lex = {};
    for (const [w, entry] of Object.entries(p.lexicon || {})) {
      if (!/\p{Script=Han}/u.test(w)) continue;
      const full = persistLexicon(entry),
        first = !(w in sharedLex);
      if (first) sharedLex[w] = full;
      lex[w] = first
        ? full
        : full.freqRank
          ? { hsk: full.hsk, freqRank: full.freqRank }
          : { hsk: full.hsk };
    }
    snapshot.paragraphs[id] = {
      paragraph: p.paragraph,
      translation: p.translation,
      ...translationSource(p),
      status: p.status,
      error: p.error || null,
      ...(p.quotaFailedAt == null ? {} : { quotaFailedAt: p.quotaFailedAt }),
      hash: p.hash || null,
      links: Array.isArray(p.links) ? p.links : [],
      groups: Array.isArray(p.groups) ? p.groups : [],
      local: Boolean(p.local),
      localAlignLabel: p.localAlignLabel || '',
      alignmentReady: p.alignmentReady,
      partial: Boolean(p.partial),
      tokens: (p.tokens || [])
        .filter((t) => /\p{Script=Han}/u.test(t.w))
        .map((t) => ({ w: t.w, i: t.i })),
      lexicon: lex,
    };
  }
  if (doc.cardOrder)
    snapshot.cardOrder = {
      next: doc.cardOrder.next,
      source: doc.cardOrder.source,
      order: { ...doc.cardOrder.order },
    };
  if (doc.cardOrder?.contentOrders)
    snapshot.cardOrder.contentOrders = { ...doc.cardOrder.contentOrders };
  if (doc.viewport)
    snapshot.viewport = {
      snapshotId: doc.viewport.snapshotId,
      visible: [...(doc.viewport.visible || [])],
      total: doc.viewport.total ?? null,
    };
  try {
    await chrome.storage.session.set({ [`doc:${tabId}`]: snapshot });
  } catch {
    console.warn('[Contextual] session snapshot unavailable');
  }
}
// Only fields the dictionary actually supplied; nothing is synthesized for missing entries.
function persistLexicon(entry) {
  const out = { hsk: entry?.hsk || 0 };
  if (entry?.freqRank > 0) out.freqRank = entry.freqRank;
  if (entry?.pinyin) out.pinyin = entry.pinyin;
  if (entry?.gloss && entry.gloss !== '释义待确认' && entry.gloss !== 'Definition pending')
    out.gloss = entry.gloss;
  return out;
}
async function docFor(tabId) {
  if (docs.has(tabId)) return docs.get(tabId);
  const bag = await chrome.storage.session.get(`doc:${tabId}`),
    doc = bag[`doc:${tabId}`];
  if (doc) {
    if (doc.lexicon)
      for (const p of Object.values(doc.paragraphs || {}))
        for (const w of Object.keys(p.lexicon || {}))
          if (doc.lexicon[w]) p.lexicon[w] = { ...doc.lexicon[w], ...p.lexicon[w] };
    docs.set(tabId, doc);
    rebuildParagraphCards(tabId, doc);
  }
  return doc;
}
// Display unit 2a/2b: narrow paragraph cards pushed to the side panel as PANEL_CARDS, ordered by content docOrder and filtered by latest VIEWPORT_SNAPSHOT.
const CARD_ORDER_NOTE = '暂用，content 下一步补真实 docOrder';
const cardOrders = new Map();
function cardOrderState(tabId, docId, doc = null) {
  let st = cardOrders.get(tabId);
  if (!st || st.docId !== docId) {
    const saved = doc?.docId === docId ? doc.cardOrder : null;
    st = {
      docId,
      next: Number(saved?.next) || 0,
      source: saved?.source || 'first_seen',
      order: { ...(saved?.order || {}) },
      contentOrders: { ...(saved?.contentOrders || {}) },
    };
    cardOrders.set(tabId, st);
  }
  return st;
}
function pendingOrder(id) {
  if (typeof id !== 'string' || !id.startsWith('pending:')) return null;
  const n = Number(id.slice(8));
  return Number.isFinite(n) ? n : null;
}
function sameDocOrder(a, b) {
  return Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) < 1e-8;
}
function replacePendingVisible(vp, st, id, ord) {
  if (!vp || !Array.isArray(vp.visible) || !Number.isFinite(ord)) return;
  const next = [];
  let placed = false;
  for (const v of vp.visible) {
    if (v === id) {
      if (!placed) {
        next.push(id);
        placed = true;
      }
      continue;
    }
    const po = pendingOrder(v);
    if (po !== null && sameDocOrder(po, ord)) {
      if (!placed) {
        next.push(id);
        placed = true;
      }
      delete st.order[v];
      delete st.contentOrders[v];
      continue;
    }
    next.push(v);
  }
  vp.visible = next;
  delete st.order[`pending:${ord}`];
  delete st.contentOrders[`pending:${ord}`];
}
function dropClaimedPending(ids, st) {
  const claimed = [];
  for (const id of ids) {
    if (pendingOrder(id) !== null) continue;
    const ord = Number(st.contentOrders?.[id] ?? st.order?.[id]);
    if (Number.isFinite(ord)) claimed.push(ord);
  }
  if (!claimed.length) return ids;
  return ids.filter((id) => {
    const po = pendingOrder(id);
    return po === null || !claimed.some((c) => sameDocOrder(c, po));
  });
}
function noteCardOrder(tabId, msg, doc) {
  if (
    !Number.isInteger(tabId) ||
    typeof msg?.docId !== 'string' ||
    typeof msg.paragraphId !== 'string'
  )
    return null;
  const st = cardOrderState(tabId, msg.docId, doc),
    id = msg.paragraphId;
  if (Number.isFinite(msg.docOrder)) {
    const ord = Number(msg.docOrder);
    st.order[id] = ord;
    st.contentOrders[id] = ord;
    st.source = 'content';
    const vp = doc?.docId === msg.docId ? doc.viewport : null;
    replacePendingVisible(vp, st, id, ord);
  } else if (!(id in st.order)) {
    st.order[id] = st.next++;
    if (st.source !== 'content') st.source = 'first_seen';
  }
  return st;
}
function applyViewportOrderHints(st, visIds, docOrders) {
  if (docOrders && typeof docOrders === 'object') {
    for (const [id, ord] of Object.entries(docOrders)) {
      if (typeof id === 'string' && id && Number.isFinite(ord)) {
        const n = Number(ord);
        st.order[id] = n;
        st.contentOrders[id] = n;
      }
    }
  }
  st.source = 'content';
  for (let i = 0; i < visIds.length; i++) {
    const id = visIds[i];
    if (id in st.contentOrders) {
      st.order[id] = st.contentOrders[id];
      continue;
    }
    let l = -1,
      r = -1;
    for (let k = i - 1; k >= 0; k--)
      if (visIds[k] in st.contentOrders) {
        l = k;
        break;
      }
    for (let k = i + 1; k < visIds.length; k++)
      if (visIds[k] in st.contentOrders) {
        r = k;
        break;
      }
    if (l < 0 && r < 0) st.order[id] = i;
    else if (l < 0) st.order[id] = st.contentOrders[visIds[r]] - (r - i);
    else if (r < 0) st.order[id] = st.contentOrders[visIds[l]] + (i - l);
    else
      st.order[id] =
        st.contentOrders[visIds[l]] +
        ((st.contentOrders[visIds[r]] - st.contentOrders[visIds[l]]) * (i - l)) / (r - l);
  }
}
// Narrow cards depend on segmentation + dictionary only: an alignment-stage error that kept a real translation stays ready.
function paragraphCardStatus(p) {
  const s = ZX_PARAGRAPH_CARDS.mapParagraphStatus(p);
  if (s === 'loading' && p?.status === 'waiting' && Array.isArray(p.tokens) && p.tokens.length)
    return 'ready';
  return s === 'error' && p?.translation && p.translation !== '待确认' ? 'ready' : s;
}
function paragraphInFlight(paragraphId) {
  for (const set of pendingParagraphs.values()) {
    for (const m of set) {
      if (m && m.paragraphId === paragraphId) return true;
    }
  }
  return false;
}
function paragraphCardGroup(doc, st, id) {
  const p = doc.paragraphs?.[id];
  if (!p) {
    if (typeof id === 'string' && (id.startsWith('pending:') || !paragraphInFlight(id)))
      return null;
    return ZX_PARAGRAPH_CARDS.buildParagraphCards(null, st.order[id] ?? 0, id, {
      status: 'loading',
    });
  }
  if (!(id in st.order)) {
    st.order[id] = st.next++;
    if (st.source !== 'content') st.source = 'first_seen';
  }
  return ZX_PARAGRAPH_CARDS.buildParagraphCards(
    Array.isArray(p.tokens) ? p.tokens : null,
    st.order[id],
    id,
    { status: paragraphCardStatus(p), lexicon: p.lexicon || {} }
  );
}
function buildDocCards(doc, st) {
  const vp = doc?.viewport && Array.isArray(doc.viewport.visible) ? doc.viewport : null;
  let groups,
    rawTotal = null;
  if (vp) {
    const visIds = dropClaimedPending(
      [...new Set(vp.visible.filter((id) => typeof id === 'string' && id))],
      st
    );
    applyViewportOrderHints(st, visIds, null);
    groups = visIds.map((id) => paragraphCardGroup(doc, st, id)).filter(Boolean);
    rawTotal =
      Number.isInteger(vp.total) && vp.total > 0 && vp.total === visIds.length ? vp.total : null;
  } else {
    groups = Object.keys(doc.paragraphs || {})
      .map((id) => paragraphCardGroup(doc, st, id))
      .filter(Boolean);
  }
  const out = ZX_PARAGRAPH_CARDS.mergeSnapshot({ paragraphs: groups, total: rawTotal }, null);
  for (const g of out.paragraphs) {
    const lex = doc.paragraphs?.[g.paragraphId]?.lexicon || {};
    for (const w of g.words) {
      const e = lex[w.word];
      if (e?.pinyin) w.pinyin = e.pinyin;
      if (e?.gloss && e.gloss !== '释义待确认' && e.gloss !== 'Definition pending')
        w.gloss = e.gloss;
    }
  }
  out.docOrderSource = st.source;
  if (st.source !== 'content') out.docOrderNote = CARD_ORDER_NOTE;
  return out;
}
function collectParagraphErrors(doc, cards) {
  const out = {};
  for (const g of cards?.paragraphs || []) {
    if (g.status !== 'error') continue;
    const p = doc.paragraphs?.[g.paragraphId];
    if (p)
      out[g.paragraphId] = {
        status: p.status,
        error: p.error
          ? {
              code: p.error.code,
              message: p.error.message,
              host: p.error.host,
              retryDelay: p.error.retryDelay,
              retryAfter: p.error.retryAfter,
            }
          : null,
      };
  }
  return out;
}
function makePanelCardsMessage(tabId, doc, paragraphId = null, fallbackGroup = null) {
  if (!doc?.cards) return null;
  return {
    type: 'PANEL_CARDS',
    tabId,
    docId: doc.docId,
    snapshotId: doc.viewport?.snapshotId ?? null,
    paragraphId,
    paragraph: paragraphId
      ? doc.cards.paragraphs.find((g) => g.paragraphId === paragraphId) || fallbackGroup
      : null,
    cards: doc.cards,
    progress: ZX_PARAGRAPH_CARDS.progress(doc.cards),
    paragraphErrors: collectParagraphErrors(doc, doc.cards),
    bilingualOn: translationEnabled,
  };
}
function updateParagraphCards(tabId, doc, paragraphId) {
  try {
    if (!doc?.paragraphs?.[paragraphId] || typeof ZX_PARAGRAPH_CARDS === 'undefined') return null;
    const st = cardOrderState(tabId, doc.docId, doc),
      group = paragraphCardGroup(doc, st, paragraphId);
    doc.cardOrder = st;
    doc.cards = buildDocCards(doc, st);
    if (
      doc.viewport &&
      Array.isArray(doc.viewport.visible) &&
      !doc.viewport.visible.includes(paragraphId)
    )
      return null;
    return makePanelCardsMessage(tabId, doc, paragraphId, group);
  } catch (err) {
    console.warn('[Contextual] paragraph cards unavailable', err?.message || err);
    return null;
  }
}
function sendParagraphCards(message) {
  if (message) chrome.runtime.sendMessage(message).catch(() => {});
}
function rebuildParagraphCards(tabId, doc) {
  try {
    if (!doc || typeof ZX_PARAGRAPH_CARDS === 'undefined') return;
    const st = cardOrderState(tabId, doc.docId, doc);
    doc.cardOrder = st;
    doc.cards = buildDocCards(doc, st);
  } catch (err) {
    console.warn('[Contextual] paragraph cards unavailable', err?.message || err);
  }
}
function clearDeferred(tabId) {
  for (const [key, p] of deferredParagraphs)
    if (p.sender.tab.id === tabId) {
      clearTimeout(p.timer);
      deferredParagraphs.delete(key);
    }
}
const alignmentTight = () =>
  Date.now() < alignPausedUntil || alignStarts.filter((t) => t > Date.now() - 60000).length >= 27;
const deferredKey = (msg, sender) =>
  JSON.stringify([sender.tab.id, msg.docId, msg.paragraphId, msg.hash]);
async function notifyParagraph(msg, sender, data, type = 'PARAGRAPH_PARTIAL') {
  try {
    await chrome.tabs.sendMessage(
      sender.tab.id,
      { type, docId: msg.docId, paragraphId: msg.paragraphId, hash: msg.hash, ...data },
      { frameId: 0 }
    );
  } catch {}
}

async function completeAlignment(pending) {
  if (pending.running || pending.timer) return;
  const { msg, sender, result, settings: s, timing, tokens } = pending;
  if (deferredParagraphs.get(deferredKey(msg, sender)) !== pending) return;
  pending.alignRequested = true;
  if (alignmentTight()) {
    if ((msg.priority === 'visible' || msg.promoted) && !pending.timer)
      pending.timer = setTimeout(
        () => {
          pending.timer = null;
          void completeAlignment(pending);
        },
        Math.max(
          1000,
          alignPausedUntil - Date.now(),
          (alignStarts[0] || Date.now()) + 60001 - Date.now()
        )
      );
    return;
  }
  pending.running = true;
  try {
    const useLocalOnly = Boolean(s?.localAlignOnly || localAlignOnly);
    const useLocalFallback = s.localAlignFallback === true;
    const stickyCap = () => {
      const doc = docs.get(sender.tab.id);
      if (doc?.docId === msg.docId && doc.dailyCap) return true;
      const e = result.error?.code || doc?.paragraphs?.[msg.paragraphId]?.error?.code;
      return e === 'daily_cap' || e === 'quota_exhausted';
    };
    // localAlignOnly: never call /v1/align; fill high-confidence links from wordMAP.
    if (useLocalOnly && result.translation) {
      const aligned = localAlignPayload(tokens, result.translation, result.lexicon);
      applyLocalAlign(result, aligned, { keepDailyCap: false });
      result.error = null;
      deferredParagraphs.delete(deferredKey(msg, sender));
      await notifyParagraph(msg, sender, result, 'PARAGRAPH_ALIGNED');
      const docLocal = docs.get(sender.tab.id);
      if (docLocal?.docId === msg.docId && docLocal.lastWord?.paragraphId === msg.paragraphId) {
        docLocal.lastWord.sentenceEn = result.translation;
        Object.assign(
          docLocal.lastWord,
          wordHighlight(
            result,
            docLocal.lastWord.tokenId,
            docLocal.lastWord.lexicon,
            docLocal.lastWord.word
          )
        );
        docLocal.lastWord.localAlignLabel = wordLocalAlignLabel(result, docLocal.lastWord.tokenId);
        docLocal.lastWord.local = Boolean(result.local);
        docLocal.lastWord.alignNote = wordAlignNote(result, docLocal.lastWord.tokenId);
        docLocal.lastWord.partial = Boolean(result.partial);
        chrome.runtime
          .sendMessage({ type: 'PANEL_WORD', tabId: sender.tab.id, item: docLocal.lastWord })
          .catch(() => {});
      }
      return;
    }
    // daily_cap sticky + local fallback (default OFF; explicit true enables local paint).
    if (stickyCap()) {
      if (useLocalFallback && result.translation) {
        try {
          const aligned = localAlignPayload(tokens, result.translation, result.lexicon);
          applyLocalAlign(result, aligned, { keepDailyCap: true });
        } catch {
          applyLocalAlign(
            result,
            {
              links: [],
              groups: [],
              partial: true,
              missing: [],
              localAlignLabel: tr('status.localAlignLabel', 'Local alignment (reference)'),
            },
            { keepDailyCap: true }
          );
        }
        deferredParagraphs.delete(deferredKey(msg, sender));
        const docCap = docs.get(sender.tab.id);
        if (docCap?.docId === msg.docId) {
          docCap.dailyCap = true;
          docCap.paragraphs = docCap.paragraphs || {};
          docCap.paragraphs[msg.paragraphId] = Object.assign(
            docCap.paragraphs[msg.paragraphId] || {},
            result,
            { paragraph: docCap.paragraphs[msg.paragraphId]?.paragraph || msg.paragraph }
          );
        }
        await notifyParagraph(msg, sender, result, 'PARAGRAPH_ALIGNED');
        if (docCap?.docId === msg.docId && docCap.lastWord?.paragraphId === msg.paragraphId) {
          docCap.lastWord.sentenceEn = result.translation;
          Object.assign(
            docCap.lastWord,
            wordHighlight(
              result,
              docCap.lastWord.tokenId,
              docCap.lastWord.lexicon,
              docCap.lastWord.word
            )
          );
          docCap.lastWord.localAlignLabel = wordLocalAlignLabel(result, docCap.lastWord.tokenId);
          docCap.lastWord.local = Boolean(result.local);
          docCap.lastWord.dailyCap = true;
          docCap.lastWord.alignNote = wordAlignNote(result, docCap.lastWord.tokenId);
          docCap.lastWord.partial = Boolean(result.partial);
          chrome.runtime
            .sendMessage({ type: 'PANEL_WORD', tabId: sender.tab.id, item: docCap.lastWord })
            .catch(() => {});
        }
      } else {
        applyPartialCapNoLocal(result);
        deferredParagraphs.delete(deferredKey(msg, sender));
        const docCap = docs.get(sender.tab.id);
        if (docCap?.docId === msg.docId) {
          docCap.dailyCap = true;
          docCap.paragraphs = docCap.paragraphs || {};
          docCap.paragraphs[msg.paragraphId] = Object.assign(
            docCap.paragraphs[msg.paragraphId] || {},
            result,
            { paragraph: docCap.paragraphs[msg.paragraphId]?.paragraph || msg.paragraph }
          );
        }
        await notifyParagraph(msg, sender, result, 'PARAGRAPH_ALIGNED');
        if (docCap?.docId === msg.docId && docCap.lastWord?.paragraphId === msg.paragraphId) {
          docCap.lastWord.sentenceEn = result.translation || '';
          Object.assign(
            docCap.lastWord,
            wordHighlight(
              result,
              docCap.lastWord.tokenId,
              docCap.lastWord.lexicon,
              docCap.lastWord.word
            )
          );
          docCap.lastWord.localAlignLabel = '';
          docCap.lastWord.local = false;
          docCap.lastWord.dailyCap = true;
          docCap.lastWord.alignNote = wordAlignNote(result, docCap.lastWord.tokenId);
          docCap.lastWord.partial = true;
          chrome.runtime
            .sendMessage({ type: 'PANEL_WORD', tabId: sender.tab.id, item: docCap.lastWord })
            .catch(() => {});
        }
      }
      pending.running = false;
      return;
    }
    const alignPriority = msg.priority === 'visible' || msg.promoted ? 'visible' : 'background';
    const fullTok =
      Array.isArray(result.tokens) && result.tokens.length && result.tokens[0]?.s != null
        ? result.tokens
        : null;
    const focusId =
      pending.focusTokenId != null
        ? String(pending.focusTokenId)
        : docs.get(sender.tab.id)?.lastWord?.paragraphId === msg.paragraphId
          ? String(docs.get(sender.tab.id).lastWord.tokenId)
          : null;
    const win =
      focusId && fullTok && result.translation
        ? alignWindowForClick(
            msg.paragraph || result.paragraph || '',
            fullTok,
            result.translation,
            focusId
          )
        : null;
    const alignTokens = win ? win.tokens : tokens;
    const alignMsg = win ? { ...msg, paragraph: win.paragraph } : msg;
    const alignTranslation = win ? win.translation : result.translation;
    let aligned = await alignViaScheduler({
      msg: alignMsg,
      sender,
      tokens: alignTokens,
      settings: s,
      timing,
      priority: alignPriority,
      kind: 'align',
      translation: alignTranslation,
      meta: pending,
    });
    if (deferredParagraphs.get(deferredKey(msg, sender)) !== pending) return;
    if (aligned.deferred) {
      pending.running = false;
      void completeAlignment(pending);
      return;
    }
    // Remap sentence-local links (ids already global when win uses global token ids).
    if (win && Array.isArray(aligned.links)) {
      aligned = {
        ...aligned,
        links: aligned.links.map((l) => {
          const span = Array.isArray(l.span)
            ? [l.span[0] + (win.enOffset || 0), l.span[1] + (win.enOffset || 0)]
            : l.span;
          return { ...l, span };
        }),
        translation: result.translation,
      };
    }
    if (result.translation) {
      const dict = await dictionary();
      if (deferredParagraphs.get(deferredKey(msg, sender)) !== pending) return;
      const words = alignTokens.map((t) => t.t || t.w);
      result.lexicon = lexiconForRepair(result.lexicon, words, dict);
      aligned = repairLinksWithGloss(
        aligned,
        alignTokens.map((t) => ({ id: t.id, t: t.t })),
        result.lexicon,
        result.translation,
        focusId
      );
    }
    const mergedLinks = mergeAlignLinks(result.links, aligned.links, 0);
    aligned = { ...aligned, links: mergedLinks };
    if (alignAllFailed(aligned) && !mergedLinks.some((l) => highlightUseful(l.e))) {
      Object.assign(result, {
        links: mergedLinks,
        groups: aligned.groups || [],
        partial: true,
        missing: Array.isArray(aligned.missing) ? aligned.missing : [],
        status: 'align_failed',
        alignmentReady: true,
        error: { code: 'align_failed', message: tr('status.alignFailed', 'Alignment failed') },
        translatedAt: result.translatedAt || pending.translatedAt || null,
        alignQueuedAt: pending.alignQueuedAt || null,
        alignStartedAt: pending.alignStartedAt || null,
        alignQueueIndex: pending.alignQueueIndex ?? null,
        alignedAt: Date.now(),
      });
      deferredParagraphs.delete(deferredKey(msg, sender));
      await notifyParagraph(msg, sender, result, 'PARAGRAPH_ALIGNED');
      const docFail = docs.get(sender.tab.id);
      if (docFail?.docId === msg.docId && docFail.lastWord?.paragraphId === msg.paragraphId) {
        const keep = String(result.translation || '').trim();
        docFail.lastWord.sentenceEn =
          keep && keep !== '待确认' ? keep : tr('status.alignFailed', 'Alignment failed');
        docFail.lastWord.alignNote = tr('status.alignFailed', 'Alignment failed');
        docFail.lastWord.partial = true;
        Object.assign(
          docFail.lastWord,
          wordHighlight(
            result,
            docFail.lastWord.tokenId,
            docFail.lastWord.lexicon,
            docFail.lastWord.word
          )
        );
        chrome.runtime
          .sendMessage({ type: 'PANEL_WORD', tabId: sender.tab.id, item: docFail.lastWord })
          .catch(() => {});
      }
    } else {
      Object.assign(result, {
        links: mergedLinks,
        groups: aligned.groups || result.groups || [],
        partial: Boolean(aligned.partial),
        missing: Array.isArray(aligned.missing) ? aligned.missing : [],
        chunks: aligned.chunks || null,
        translation: result.translation || aligned.translation || '',
        status: 'ok',
        alignmentReady: true,
        error: null,
        translatedAt: result.translatedAt || pending.translatedAt || null,
        alignQueuedAt: pending.alignQueuedAt || null,
        alignStartedAt: pending.alignStartedAt || null,
        alignQueueIndex: pending.alignQueueIndex ?? null,
        alignedAt: Date.now(),
      });
      if (focusId != null) {
        const focusTok = (alignTokens || []).find((t) => String(t.id) === String(focusId));
        const fw = focusTok?.t || focusTok?.w || '';
        const fentry = result.lexicon?.[fw];
        sanitizeFocusLink(result, focusId, fentry, fw);
      }
      // Keep pending so a later click on another sentence can align+merge; clear running lock only.
      const doc = docs.get(sender.tab.id);
      if (doc?.docId === msg.docId) {
        doc.paragraphs = doc.paragraphs || {};
        doc.paragraphs[msg.paragraphId] = Object.assign(
          doc.paragraphs[msg.paragraphId] || {},
          result,
          { paragraph: doc.paragraphs[msg.paragraphId]?.paragraph || msg.paragraph }
        );
      }
      deferredParagraphs.delete(deferredKey(msg, sender));
      await notifyParagraph(msg, sender, result, 'PARAGRAPH_ALIGNED');

      if (doc?.docId === msg.docId && doc.lastWord?.paragraphId === msg.paragraphId) {
        const lwEntry = doc.lastWord.lexicon || {};
        sanitizeFocusLink(result, doc.lastWord.tokenId, lwEntry, doc.lastWord.word);
        doc.lastWord.sentenceEn = result.translation;
        Object.assign(
          doc.lastWord,
          wordHighlight(result, doc.lastWord.tokenId, lwEntry, doc.lastWord.word)
        );
        doc.lastWord.alignNote = wordAlignNote(result, doc.lastWord.tokenId);
        doc.lastWord.partial = Boolean(result.partial);
        chrome.runtime
          .sendMessage({ type: 'PANEL_WORD', tabId: sender.tab.id, item: doc.lastWord })
          .catch(() => {});
      }
    }
  } catch (err) {
    if (err.code === 'daily_cap' || err.code === 'quota_exhausted') {
      const useLocalFallback = s.localAlignFallback === true;
      if (useLocalFallback && result.translation) {
        try {
          const aligned = localAlignPayload(tokens, result.translation, result.lexicon);
          applyLocalAlign(result, aligned, { keepDailyCap: true });
        } catch {
          applyLocalAlign(
            result,
            {
              links: [],
              groups: [],
              partial: true,
              missing: [],
              localAlignLabel: tr('status.localAlignLabel', 'Local alignment (reference)'),
            },
            { keepDailyCap: true }
          );
        }
      } else {
        applyPartialCapNoLocal(result);
      }
      deferredParagraphs.delete(deferredKey(msg, sender));
      const docCap = docs.get(sender.tab.id);
      if (docCap?.docId === msg.docId) {
        docCap.dailyCap = true;
        docCap.paragraphs = docCap.paragraphs || {};
        docCap.paragraphs[msg.paragraphId] = Object.assign(
          docCap.paragraphs[msg.paragraphId] || {},
          result,
          { paragraph: docCap.paragraphs[msg.paragraphId]?.paragraph || msg.paragraph }
        );
      }
      await notifyParagraph(msg, sender, result, 'PARAGRAPH_ALIGNED');
      if (docCap?.docId === msg.docId && docCap.lastWord?.paragraphId === msg.paragraphId) {
        docCap.lastWord.sentenceEn = result.translation || result.error?.message || '';
        docCap.lastWord.localAlignLabel = wordLocalAlignLabel(result, docCap.lastWord.tokenId);
        docCap.lastWord.local = Boolean(result.local);
        docCap.lastWord.dailyCap = true;
        docCap.lastWord.alignNote = wordAlignNote(result, docCap.lastWord.tokenId);
        docCap.lastWord.partial = Boolean(result.partial);
        chrome.runtime
          .sendMessage({ type: 'PANEL_WORD', tabId: sender.tab.id, item: docCap.lastWord })
          .catch(() => {});
      }
    } else if (
      err.code === 'rate_limit' ||
      err.code === 'upstream_error' ||
      (err.status === 429 && err.code !== 'daily_cap' && err.code !== 'quota_exhausted')
    ) {
      alignPausedUntil = Date.now() + Math.max(err.retryAfter || 60, 1) * 1000;
      pending.upstreamRedrives = (pending.upstreamRedrives || 0) + 1;
      if (
        (pending.httpAttempts || 0) < 2 &&
        pending.upstreamRedrives <= 1 &&
        deferredParagraphs.get(deferredKey(msg, sender)) === pending
      ) {
        // One combined extra round for rate_limit / upstream_error, then fail explicitly.
        pending.alignRequested = false;
        pending.running = false;
        pending.timer = setTimeout(
          () => {
            pending.timer = null;
            void completeAlignment(pending);
          },
          Math.max(1000, alignPausedUntil - Date.now())
        );
      } else if (deferredParagraphs.get(deferredKey(msg, sender)) === pending) {
        result.status = 'error';
        result.alignmentReady = true;
        result.error = {
          code: err.code || 'rate_limit',
          status: err.status,
          message:
            err.code === 'upstream_error'
              ? tr('status.upstreamUnavailable', 'Upstream model temporarily unavailable')
              : tr('status.rateLimit', 'Too many requests. Please try again shortly.'),
        };
        deferredParagraphs.delete(deferredKey(msg, sender));
        await notifyParagraph(msg, sender, result, 'PARAGRAPH_ALIGNED');
        const docRl = docs.get(sender.tab.id);
        if (docRl?.docId === msg.docId && docRl.lastWord?.paragraphId === msg.paragraphId) {
          docRl.lastWord.sentenceEn = result.error.message;
          chrome.runtime
            .sendMessage({ type: 'PANEL_WORD', tabId: sender.tab.id, item: docRl.lastWord })
            .catch(() => {});
        }
      }
    } else if (
      err.code === 'cancelled' &&
      deferredParagraphs.get(deferredKey(msg, sender)) === pending
    ) {
      pending.alignRequested = false;
      pending.cancelRedrives = (pending.cancelRedrives || 0) + 1;
      if ((pending.httpAttempts || 0) >= 2 || pending.cancelRedrives > 2) {
        result.status = 'error';
        result.error = {
          code: 'cancelled',
          message: tr('status.alignCancelled', 'Alignment cancelled'),
        };
        deferredParagraphs.delete(deferredKey(msg, sender));
        await notifyParagraph(msg, sender, result, 'PARAGRAPH_ALIGNED');
      }
    } else if (
      err.code !== 'cancelled' &&
      deferredParagraphs.get(deferredKey(msg, sender)) === pending
    ) {
      result.status = err.code === 'network' ? 'offline' : 'error';
      result.error = {
        code: err.code === 'network' ? 'proxy_unreachable' : err.code || 'align_error',
        status: err.status,
        message:
          err.message || tr('status.alignRetry', 'Alignment unavailable — retrying automatically'),
      };
      deferredParagraphs.delete(deferredKey(msg, sender));
      await notifyParagraph(msg, sender, result, 'PARAGRAPH_ALIGNED');
    }
  } finally {
    pending.running = false;
    const doc = docs.get(sender.tab.id);
    if (doc?.docId === msg.docId) {
      const cardMsg = updateParagraphCards(sender.tab.id, doc, msg.paragraphId);
      await persistDoc(sender.tab.id, doc);
      sendParagraphCards(cardMsg);
    }
  }
  if (
    deferredParagraphs.has(deferredKey(msg, sender)) &&
    (msg.priority === 'visible' || msg.promoted) &&
    (Date.now() < alignPausedUntil || !pending.alignRequested)
  )
    void completeAlignment(pending);
}
async function processParagraph(msg, sender, timing = null) {
  const tabId = sender.tab?.id;
  if (!Number.isInteger(tabId) || sender.frameId !== 0)
    throw new Error(tr('status.invalidOrigin', 'Invalid page origin'));
  const s = await settings(),
    url = sender.url || '',
    gate = unsafe(url, Boolean(msg.password));
  if (gate || excluded(url, s))
    throw Object.assign(new Error(gate || tr('status.siteExcluded', 'This site is excluded')), {
      code: gate ? 'sensitive' : 'excluded',
    });
  const dict = await dictionary(),
    tokens = segment(msg.paragraph, dict);
  const tokenPayload = tokens.map((t) => ({ id: String(t.i), t: t.w }));
  let aligned = { translation: '', links: [], groups: [], status: 'offline' };
  let translatedAt = null;
  try {
    checkCancellation(msg);
    const prior = await docFor(tabId);
    if (isDocMismatch(tabId, msg.docId, docs.get(tabId) || prior)) throw cancellationError();
    checkCancellation(msg);
    noteCardOrder(tabId, msg, docs.get(tabId) || prior);
    {
      const liveDoc = docs.get(tabId) || prior;
      if (liveDoc) {
        rebuildParagraphCards(tabId, liveDoc);
        sendParagraphCards(makePanelCardsMessage(tabId, liveDoc, null));
      }
    }
    const saved = prior?.docId === msg.docId ? prior.paragraphs?.[msg.paragraphId] : null;
    // Refetches reuse click-owned running work and already-aligned results.
    if (
      saved &&
      saved.hash === msg.hash &&
      ((saved.status === 'ok' && saved.alignmentReady) ||
        deferredParagraphs.get(deferredKey(msg, sender))?.alignRequested)
    )
      return { ...saved };
    const savedTranslation =
      saved && saved.hash === msg.hash && saved.translation && saved.translation !== '待确认';
    // A duplicate must preserve both failures; only explicit retry or a new UTC day can redrive.
    if (
      saved &&
      saved.hash === msg.hash &&
      !savedTranslation &&
      saved.error?.primaryCode &&
      saved.error?.fallbackCode
    ) {
      const failedDay = new Date(saved.quotaFailedAt ?? prior.updatedAt).toISOString().slice(0, 10);
      if (!msg.manualRetry && failedDay === new Date(Date.now()).toISOString().slice(0, 10))
        return { ...saved };
    }
    // Sticky daily_cap only finalizes alignment when a complete translation already exists.
    if (
      savedTranslation &&
      (saved.error?.code === 'daily_cap' || saved.error?.code === 'quota_exhausted')
    ) {
      const lexicon = Object.fromEntries(
        [...new Set(tokens.map((t) => t.w))].map((w) => [w, lookup(w, dict)])
      );
      let sticky = {
        paragraphId: msg.paragraphId,
        hash: msg.hash,
        tokens,
        lexicon,
        translation: saved.translation || '',
        links: saved.links || [],
        groups: saved.groups || [],
        partial: Boolean(saved.partial),
        missing: Array.isArray(saved.missing) ? saved.missing : [],
        status: 'error',
        alignmentReady: true,
        error: { ...saved.error, code: 'daily_cap' },
        ...translationSource(saved),
        segMode: saved.segMode || 'dict',
        warnings: saved.warnings || [],
        translatedAt: saved.translatedAt || null,
      };
      if (s.localAlignFallback === true && sticky.translation) {
        try {
          const aligned = localAlignPayload(tokenPayload, sticky.translation, lexicon);
          applyLocalAlign(sticky, aligned, { keepDailyCap: true });
        } catch {
          applyLocalAlign(
            sticky,
            {
              links: [],
              groups: [],
              partial: true,
              missing: [],
              localAlignLabel: tr('status.localAlignLabel', 'Local alignment (reference)'),
            },
            { keepDailyCap: true }
          );
        }
      } else {
        applyPartialCapNoLocal(sticky);
      }
      const activePrior = docs.get(tabId) || prior;
      if (isDocMismatch(tabId, msg.docId, activePrior))
        return { paragraphId: msg.paragraphId, hash: msg.hash, status: 'cancelled' };
      const paragraphs = activePrior?.paragraphs || {};
      paragraphs[msg.paragraphId] = { ...sticky, paragraph: msg.paragraph };
      const current = {
        docId: msg.docId,
        origin: new URL(url).origin,
        updatedAt: Date.now(),
        paragraphs,
        dailyCap: true,
        ...(activePrior?.noParagraphs ? { noParagraphs: activePrior.noParagraphs } : {}),
        ...(activePrior?.lastWord ? { lastWord: activePrior.lastWord } : {}),
        ...(activePrior?.viewport ? { viewport: activePrior.viewport } : {}),
        ...(activePrior?.cardOrder ? { cardOrder: activePrior.cardOrder } : {}),
        ...(activePrior?.cards ? { cards: activePrior.cards } : {}),
      };
      docs.set(tabId, current);
      const cardMsg = updateParagraphCards(tabId, current, msg.paragraphId);
      await persistDoc(tabId, current);
      chrome.runtime.sendMessage({ type: 'PAGE_UPDATED', tabId }).catch(() => {});
      sendParagraphCards(cardMsg);
      return sticky;
    }
    if (saved && saved.hash === msg.hash && saved.translation && saved.translation !== '待确认')
      aligned = { translation: saved.translation, ...translationSource(saved) };
    else {
      const stampedLen = stampTranslateText(msg).length;
      if (stampedLen > TRANSLATE_BATCH_CHARS) {
        const opts =
          msg.isHeading || msg.isListItem
            ? { isHeading: Boolean(msg.isHeading), isListItem: Boolean(msg.isListItem) }
            : undefined;
        const chunks = splitStampedChunks(msg.paragraph, opts, TRANSLATE_BATCH_CHARS);
        if (chunks.length) {
          const parts = [];
          let lastRes = { mode: 'live', provider: null, route: undefined, model: null };
          for (let ci = 0; ci < chunks.length; ci++) {
            checkCancellation(msg);
            if (msg.cancelled && !msg.promoted) throw cancellationError();
            if (isDocMismatch(tabId, msg.docId, docs.get(tabId) || prior))
              throw cancellationError();
            const prefix = parts.length ? parts.join(' ') + ' ' : '';
            const chunkMsg = {
              ...msg,
              paragraph: chunks[ci],
              _preStamped: true,
              _chunkIndex: ci,
              _onPartial: (text) => {
                if (!msg.lifecycleCancelled && !(msg.cancelled && !msg.promoted)) {
                  chrome.tabs
                    .sendMessage(tabId, {
                      type: 'PARAGRAPH_PARTIAL',
                      docId: msg.docId,
                      paragraphId: msg.paragraphId,
                      hash: msg.hash,
                      translation: prefix + text,
                      translatedAt: Date.now(),
                    })
                    .catch(() => {});
                }
              },
            };
            const prio = msg.promoted ? 'visible' : msg.priority;
            const res = await alignViaScheduler({
              msg: chunkMsg,
              tokens: tokenPayload,
              settings: s,
              timing,
              priority: prio,
              sender,
              kind: 'translate',
            });
            const partText = typeof res?.translation === 'string' ? res.translation.trim() : '';
            if (partText === '待确认' && chunks.length > 1) {
              lastRes = { ...res, translation: '待确认' };
              parts.length = 0;
              break;
            }
            if (partText) parts.push(partText);
            lastRes = res || lastRes;
          }
          aligned = parts.length
            ? { ...lastRes, translation: parts.join(' ') }
            : { ...lastRes, translation: lastRes?.translation || '待确认' };
        } else {
          aligned = await alignViaScheduler({
            msg,
            tokens: tokenPayload,
            settings: s,
            timing,
            priority: msg.priority,
            sender,
            kind: 'translate',
          });
        }
      } else {
        aligned = await alignViaScheduler({
          msg,
          tokens: tokenPayload,
          settings: s,
          timing,
          priority: msg.priority,
          sender,
          kind: 'translate',
        });
      }
    }
    checkCancellation(msg);
    if (isDocMismatch(tabId, msg.docId, docs.get(tabId))) throw cancellationError();
    aligned = {
      ...aligned,
      links: [],
      groups: [],
      alignmentReady: false,
      status: aligned.translation === '待确认' ? 'fallback' : 'translated',
    };
    translatedAt = Date.now();
    const early = {
      paragraphId: msg.paragraphId,
      hash: msg.hash,
      tokens,
      lexicon: Object.fromEntries(
        [...new Set(tokens.map((t) => t.w))].map((w) => [w, lookup(w, dict)])
      ),
      ...aligned,
      translatedAt,
    };
    const latest = docs.get(tabId),
      doc =
        latest?.docId === msg.docId
          ? latest
          : { docId: msg.docId, origin: new URL(url).origin, paragraphs: {} };
    doc.paragraphs[msg.paragraphId] = { ...early, paragraph: msg.paragraph };
    docs.set(tabId, doc);
    await notifyParagraph(msg, sender, early);
  } catch (err) {
    if (err.code === 'cancelled')
      return { paragraphId: msg.paragraphId, hash: msg.hash, status: 'cancelled' };
    const host = (() => {
      try {
        return new URL(s.proxyUrl || DEFAULT_PROXY).host;
      } catch {
        return '';
      }
    })();
    aligned =
      err?.code && !['health', 'network'].includes(err.code)
        ? {
            translation: '',
            links: [],
            groups: [],
            status: 'error',
            error: {
              code: err.code,
              status: err.status,
              ...(err.primaryCode
                ? {
                    primaryCode: err.primaryCode,
                    fallbackCode: err.fallbackCode,
                    primaryMessage: err.primaryMessage,
                    fallbackMessage: err.fallbackMessage,
                    primaryStatus: err.primaryStatus,
                    fallbackStatus: err.fallbackStatus,
                  }
                : {}),
              message: String(
                err.message ||
                  tr('status.translationUnavailable', 'Translation temporarily unavailable')
              ).slice(0, 160),
              host,
              retryAfter: err.retryAfter || 0,
            },
          }
        : {
            translation: '',
            links: [],
            groups: [],
            status: 'offline',
            error: { code: 'proxy_unreachable', host },
          }; // quota_exhausted is the proxy's DAILY AI quota, even with Retry-After: 60.
    Object.assign(aligned, translationSource(err));
    const attempt = Math.max(0, Math.min(5, Number(msg.retryAttempt) || 0));
    if (err.code === 'daily_cap' || err.code === 'quota_exhausted') {
      aligned.status = 'error';
      if (!err.primaryCode)
        aligned.error.message = tr(
          'status.quotaDaily',
          "Today's free AI quota is used up. Resets at 00:00 UTC."
        );
      aligned.error.code = 'daily_cap';
    } else if (err.code === 'rate_limit' || err.code === 'upstream_error') {
      if (attempt < 1) {
        const delay = Math.max(err.retryAfter || 60, 60);
        aligned.status = 'waiting';
        aligned.error.retryDelay = delay;
        aligned.error.message =
          err.code === 'upstream_error'
            ? tr(
                'status.upstreamAutoRetry',
                'Upstream temporarily unavailable — retrying in ~{seconds}s',
                { seconds: delay }
              )
            : tr(
                'status.rateLimitAutoRetry',
                'High traffic — retrying automatically in ~{seconds}s',
                {
                  seconds: delay,
                }
              );
      } else {
        aligned.status = 'error';
        aligned.error.message =
          err.code === 'upstream_error'
            ? tr('status.upstreamUnavailable', 'Upstream model temporarily unavailable')
            : tr('status.rateLimit', 'Too many requests. Please try again shortly.');
      }
    }
    console.warn('[Contextual] proxy', aligned.status, aligned.error.code, host);
  }
  const result = {
    paragraphId: msg.paragraphId,
    hash: msg.hash,
    tokens,
    lexicon: Object.fromEntries(
      [...new Set(tokens.map((t) => t.w))].map((w) => [w, lookup(w, dict)])
    ),
    translation: aligned.translation,
    ...translationSource(aligned),
    links: aligned.links || [],
    groups: aligned.groups || [],
    partial: Boolean(aligned.partial),
    missing: Array.isArray(aligned.missing) ? aligned.missing : [],
    status: aligned.status,
    alignmentReady: aligned.alignmentReady !== false && aligned.status === 'ok',
    error: aligned.error || null,
    ...(aligned.error?.primaryCode && aligned.error?.fallbackCode
      ? { quotaFailedAt: Date.now() }
      : {}),
    segMode: 'dict',
    warnings: [],
    translatedAt: typeof translatedAt === 'number' ? translatedAt : aligned.translatedAt || null,
  };
  const prior = await docFor(tabId),
    activePrior = docs.get(tabId) || prior;
  if (msg.lifecycleCancelled || isDocMismatch(tabId, msg.docId, activePrior))
    return { paragraphId: msg.paragraphId, hash: msg.hash, status: 'cancelled' };
  noteCardOrder(tabId, msg, activePrior);
  const paragraphs = activePrior?.docId === msg.docId ? activePrior.paragraphs || {} : {};
  const clicked = deferredParagraphs.get(deferredKey(msg, sender));
  paragraphs[msg.paragraphId] = clicked?.alignRequested
    ? clicked.result
    : { ...result, paragraph: msg.paragraph };
  let snapshotKeys = Object.keys(paragraphs);
  let approxBytes = snapshotKeys.length > 200 ? Infinity : JSON.stringify(paragraphs).length;
  while (snapshotKeys.length > 200 || approxBytes > 4 * 1024 * 1024) {
    const id = snapshotKeys.shift();
    const removedLen = Number.isFinite(approxBytes)
      ? JSON.stringify(paragraphs[id]).length + id.length + 4
      : 0;
    delete paragraphs[id];
    if (Number.isFinite(approxBytes)) approxBytes = Math.max(0, approxBytes - removedLen);
    else if (snapshotKeys.length <= 200) approxBytes = JSON.stringify(paragraphs).length;
    for (const [key, p] of deferredParagraphs)
      if (p.sender.tab.id === tabId && p.msg.docId === msg.docId && p.msg.paragraphId === id) {
        clearTimeout(p.timer);
        deferredParagraphs.delete(key);
      }
  }
  const current = {
    docId: msg.docId,
    origin: new URL(url).origin,
    updatedAt: Date.now(),
    paragraphs,
    dailyCap:
      Boolean(activePrior?.docId === msg.docId && activePrior.dailyCap) ||
      result.error?.code === 'daily_cap' ||
      result.error?.code === 'quota_exhausted' ||
      Object.values(paragraphs).some(
        (p) => p?.error?.code === 'daily_cap' || p?.error?.code === 'quota_exhausted'
      ),
    ...(activePrior?.docId === msg.docId && activePrior.noParagraphs
      ? { noParagraphs: activePrior.noParagraphs }
      : {}),
    ...(activePrior?.docId === msg.docId && activePrior.lastWord
      ? { lastWord: activePrior.lastWord }
      : {}),
    ...(activePrior?.docId === msg.docId && activePrior.viewport
      ? { viewport: activePrior.viewport }
      : {}),
    ...(activePrior?.docId === msg.docId && activePrior.cardOrder
      ? { cardOrder: activePrior.cardOrder }
      : {}),
    ...(activePrior?.docId === msg.docId && activePrior.cards ? { cards: activePrior.cards } : {}),
  };
  docs.set(tabId, current);
  const cardMsg = updateParagraphCards(tabId, current, msg.paragraphId);
  await persistDoc(tabId, current);
  chrome.runtime.sendMessage({ type: 'PAGE_UPDATED', tabId }).catch(() => {});
  sendParagraphCards(cardMsg);
  recordQaTrace({
    tabId,
    docId: msg.docId,
    paragraphId: msg.paragraphId,
    hash: msg.hash,
    event: 'translation_result',
    status: result.status,
    ...translationSource(result),
  });
  if (result.status === 'translated') {
    if (!clicked?.alignRequested) {
      const pending = {
        msg,
        sender,
        result: paragraphs[msg.paragraphId],
        tokens: tokenPayload,
        settings: s,
        timing,
        translatedAt: paragraphs[msg.paragraphId]?.translatedAt || null,
      };
      deferredParagraphs.set(deferredKey(msg, sender), pending);
    }
  }
  return result;
}
const BALL_MENU = 'zhext-ball',
  BALL_SHOW_MENU = 'zhext-show-ball';
let ballWrites = Promise.resolve(),
  ballMenuVersion = 0;
function ballContext(sender) {
  const tabId = sender.tab?.id;
  if (!Number.isInteger(tabId) || sender.frameId !== 0 || !/^https?:\/\//.test(sender.url || ''))
    throw new Error('invalid_ball_sender');
  return { tabId, host: new URL(sender.url).hostname };
}
async function ballState(tabId, host) {
  const local = await chrome.storage.local.get({
    'v5.bilingualOn': true,
    'v5.ballPosition': 0.5,
    'v5.ballDisabled': false,
    'v5.ballHiddenSites': [],
  });
  const key = `ballHidden:${tabId}`,
    session = await chrome.storage.session.get(key);
  return {
    ok: true,
    bilingualOn: local['v5.bilingualOn'] !== false,
    position: local['v5.ballPosition'],
    hidden: Boolean(
      session[key] || local['v5.ballDisabled'] || local['v5.ballHiddenSites'].includes(host)
    ),
  };
}
function writeBallVisibility(tabId, host, scope, hidden) {
  const task = ballWrites
    .catch(() => {})
    .then(async () => {
      if (scope === 'session')
        await chrome.storage.session.set({ [`ballHidden:${tabId}`]: hidden });
      if (scope === 'site') {
        const local = await chrome.storage.local.get({ 'v5.ballHiddenSites': [] });
        const sites = local['v5.ballHiddenSites'].filter((site) => site !== host);
        if (hidden) sites.push(host);
        await chrome.storage.local.set({ 'v5.ballHiddenSites': sites });
      }
      if (scope === 'global') await chrome.storage.local.set({ 'v5.ballDisabled': hidden });
      if (scope === 'all') {
        const local = await chrome.storage.local.get({ 'v5.ballHiddenSites': [] });
        await chrome.storage.local.set({
          'v5.ballDisabled': false,
          'v5.ballHiddenSites': local['v5.ballHiddenSites'].filter((site) => site !== host),
        });
        await chrome.storage.session.remove(`ballHidden:${tabId}`);
      }
      void refreshBallMenu();
      return await ballState(tabId, host);
    });
  ballWrites = task;
  return task;
}
async function refreshBallMenu() {
  if (!chrome.contextMenus) return;
  const version = ++ballMenuVersion;
  try {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    const visible = Boolean(
      tab?.id &&
        /^https?:\/\//.test(tab.url || '') &&
        (await ballState(tab.id, new URL(tab.url).hostname)).hidden
    );
    if (version === ballMenuVersion) await chrome.contextMenus.update(BALL_MENU, { visible });
  } catch {}
}
async function restoreBall(tab) {
  if (!tab?.id || !/^https?:\/\//.test(tab.url || '')) return;
  await writeBallVisibility(tab.id, new URL(tab.url).hostname, 'all', false);
  try {
    await chrome.tabs.sendMessage(tab.id, { type: 'SHOW_BALL' }, { frameId: 0 });
  } catch {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content/ball.js'] });
    await chrome.tabs.sendMessage(tab.id, { type: 'SHOW_BALL' }, { frameId: 0 }).catch(() => {});
  }
}
chrome.contextMenus?.onClicked.addListener((info, tab) => {
  if (info.menuItemId === BALL_SHOW_MENU) void restoreBall(tab).catch(() => {});
});
chrome.action.onClicked.addListener((tab) => {
  if (!tab?.id) return;
  const tabId = tab.id;
  chrome.sidePanel
    .setOptions({ tabId, path: `side_panel.html?tabId=${tabId}`, enabled: true })
    .catch(() => {});
  chrome.sidePanel.open({ tabId }).catch(() => {});
  void (async () => {
    try {
      await chrome.scripting.executeScript({
        target: { tabId },
        func: () => {
          window.__zhextManual = true;
        },
      });
      await chrome.scripting.executeScript({ target: { tabId }, files: ['bootstrap.js'] });
    } catch {}
  })();
});
// Startup markers survive worker suspension; navigation resets them for the next document.
const startupUrl = (url) => {
  const u = new URL(url);
  return u.origin + u.pathname + u.search;
};
async function markStarted(sender, skipped = false) {
  if (!sender.tab?.id) return;
  await chrome.storage.session.set({
    [`started:${sender.tab.id}`]: {
      url: startupUrl(sender.url),
      documentId: sender.documentId || '',
      skipped,
    },
  });
}
chrome.runtime.onMessage.addListener((m, sender, sendResponse) => {
  if (m.type === 'OPEN_SIDE_PANEL') {
    if (
      sender.frameId !== 0 ||
      !Number.isInteger(sender.tab?.id) ||
      !/^https?:\/\//.test(sender.url || '') ||
      !['wordbook', 'ai', 'settings'].includes(m.view)
    ) {
      sendResponse({ ok: false, error: { code: 'invalid_panel_request' } });
      return;
    }
    const tabId = sender.tab.id;
    chrome.sidePanel
      .setOptions({ tabId, path: `side_panel.html?tabId=${tabId}&view=${m.view}`, enabled: true })
      .catch(() => {});
    chrome.sidePanel.open({ tabId }).then(
      () => sendResponse({ ok: true }),
      () => sendResponse({ ok: false, error: { code: 'panel_open_failed' } })
    );
    return true;
  }
  if (
    m.type === 'WORD_CLICK' &&
    sender.frameId === 0 &&
    Number.isInteger(sender.tab?.id) &&
    /^https?:\/\//.test(sender.url || '')
  ) {
    const openTabId = sender.tab.id;
    chrome.sidePanel
      ?.setOptions?.({
        tabId: openTabId,
        path: `side_panel.html?tabId=${openTabId}`,
        enabled: true,
      })
      ?.catch?.(() => {});
    chrome.sidePanel?.open?.({ tabId: openTabId })?.catch?.(() => {});
  }
  (async () => {
    try {
      if (m.type === 'QA_TRACE_RECORD' && Array.isArray(m.events)) {
        for (const e of m.events) recordQaTrace(e);
        return { ok: true };
      }
      if (m.type === 'QA_TRACE_GET') {
        return { ok: true, events: qaTraceRing };
      }
      if (m.type === 'QA_TRACE_CLEAR') {
        qaTraceRing = [];
        try {
          await chrome.storage.session.remove('qaTraceEvents');
        } catch {}
        return { ok: true };
      }
      if (m.type === 'BALL_STATE') {
        const { tabId, host } = ballContext(sender);
        return await ballState(tabId, host);
      }
      if (m.type === 'BALL_VISIBILITY') {
        const { tabId, host } = ballContext(sender);
        if (!['session', 'site', 'global'].includes(m.scope) || typeof m.hidden !== 'boolean')
          return { ok: false };
        return await writeBallVisibility(tabId, host, m.scope, m.hidden);
      }
      if (m.type === 'RESTORE_BALL') {
        if (
          !sender.url?.startsWith(chrome.runtime.getURL('side_panel.html')) ||
          !Number.isInteger(m.tabId)
        )
          return { ok: false };
        const tab = await chrome.tabs.get(m.tabId);
        await restoreBall(tab);
        return { ok: true };
      }
      if (m.type === 'BOOTSTRAP_STATE') {
        const s = await settings(),
          url = sender.url || '',
          gate = unsafe(url, Boolean(m.password));
        const origin = new URL(url).origin;
        if (excluded(url, s)) {
          await markStarted(sender, true);
          return { ok: true, state: 'excluded' };
        }
        if (gate) {
          await markStarted(sender, true);
          return { ok: true, state: 'blocked', message: gate };
        }
        return { ok: true, state: 'allowed', origin };
      }

      if (m.type === 'PREFETCH_CANCEL') {
        cancelPrefetch(sender, m);
        return { ok: true };
      }
      if (m.type === 'PRIORITY_PROMOTE') {
        promoteParagraph(m, sender);
        return { ok: true };
      }
      if (m.type === 'VIEWPORT_SNAPSHOT') {
        const tabId = sender.tab?.id;
        if (
          !Number.isInteger(tabId) ||
          sender.frameId !== 0 ||
          typeof m.docId !== 'string' ||
          !m.docId ||
          !Number.isInteger(m.snapshotId) ||
          m.snapshotId <= 0 ||
          !Array.isArray(m.visible)
        )
          return { ok: false, error: { code: 'invalid_snapshot' } };
        const s = await settings(),
          url = sender.url || '';
        if (unsafe(url, false) || excluded(url, s)) return { ok: false };
        const prior = await docFor(tabId),
          live = docs.get(tabId) || prior;
        if (live?.docId && live.docId !== m.docId) return { ok: false, ignored: 'doc_mismatch' };
        if (
          live?.docId === m.docId &&
          Number.isInteger(live.viewport?.snapshotId) &&
          m.snapshotId <= live.viewport.snapshotId
        )
          return { ok: false, ignored: 'stale_snapshot' };
        const doc =
          live?.docId === m.docId
            ? live
            : { docId: m.docId, origin: new URL(url).origin, paragraphs: {} };
        const visible = [...new Set(m.visible.filter((id) => typeof id === 'string' && id))];
        const total = Number.isInteger(m.total) ? m.total : null;
        doc.viewport = { snapshotId: m.snapshotId, visible, total };
        doc.updatedAt = Date.now();
        const st = cardOrderState(tabId, doc.docId, doc);
        applyViewportOrderHints(st, visible, m.docOrders);
        doc.cardOrder = st;
        doc.cards = buildDocCards(doc, st);
        docs.set(tabId, doc);
        await persistDoc(tabId, doc);
        sendParagraphCards(makePanelCardsMessage(tabId, doc, null));
        return { ok: true, snapshotId: m.snapshotId };
      }
      if (m.type === 'PARAGRAPH_REQUEST') {
        const tabId = sender.tab?.id;
        let pending = pendingParagraphs.get(tabId);
        if (!pending) pendingParagraphs.set(tabId, (pending = new Set()));
        pending.add(m);
        const releaseKeepAlive = acquireKeepAlive();
        try {
          const timing = {
            tabId: sender.tab?.id ?? null,
            docId: m.docId ?? null,
            paragraphId: m.paragraphId ?? null,
            paragraphLen: m.paragraph ? m.paragraph.length : null,
            hash: m.hash ? String(m.hash).slice(0, 8) : null,
            priority: m.priority || 'visible',
            attempt: Number(m.retryAttempt) || 0,
            acquireMs: 0,
          };
          const queuedAt = Date.now(),
            release = await acquire(sender.tab?.id, m);
          timing.acquireMs = Date.now() - queuedAt;
          try {
            return { ok: true, data: await processParagraph(m, sender, timing) };
          } finally {
            release();
          }
        } catch (err) {
          if (err.code === 'cancelled')
            return {
              ok: true,
              data: { paragraphId: m.paragraphId, hash: m.hash, status: 'cancelled' },
            };
          throw err;
        } finally {
          releaseKeepAlive();
          pending.delete(m);
          if (!pending.size && pendingParagraphs.get(tabId) === pending)
            pendingParagraphs.delete(tabId);
          const doneDoc = docs.get(tabId);
          const shown = doneDoc?.viewport?.visible;
          if (doneDoc && Array.isArray(shown) && shown.includes(m.paragraphId)) {
            rebuildParagraphCards(tabId, doneDoc);
            sendParagraphCards(makePanelCardsMessage(tabId, doneDoc, null));
          }
        }
      }
      if (m.type === 'PAGE_UPDATED' && sender.tab?.id) {
        if (sender.frameId !== 0 || typeof m.noParagraphs !== 'boolean') return { ok: false };
        const tabId = sender.tab.id,
          s = await settings(),
          url = sender.url || '';
        if (unsafe(url, false) || excluded(url, s)) return { ok: false };
        const prior = await docFor(tabId),
          live = docs.get(tabId) || prior;
        if (isDocMismatch(tabId, m.docId, live)) return { ok: false, ignored: 'doc_mismatch' };
        const doc =
          live?.docId === m.docId
            ? live
            : { docId: m.docId, origin: new URL(url).origin, paragraphs: {} };
        doc.noParagraphs = m.noParagraphs;
        doc.updatedAt = Date.now();
        docs.set(tabId, doc);
        await persistDoc(tabId, doc);
        chrome.runtime.sendMessage({ type: 'PAGE_UPDATED', tabId }).catch(() => {});
        return { ok: true };
      }
      if (m.type === 'START_CONTENT') {
        if (!sender.tab?.id) return { ok: false };
        cancelInflightJobs(sender.tab.id);
        await chrome.sidePanel
          .setOptions({
            tabId: sender.tab.id,
            path: `side_panel.html?tabId=${sender.tab.id}`,
            enabled: true,
          })
          .catch(() => {});
        const target = {
          tabId: sender.tab.id,
          ...(sender.documentId ? { documentIds: [sender.documentId] } : {}),
        };
        try {
          await chrome.scripting.executeScript({ target, files: ['lib/i18n.js'] });
          await chrome.scripting.executeScript({ target, files: ['lib/sentence-pairs.js'] });
          await chrome.scripting.executeScript({ target, files: ['lib/en-markers.js'] });
          await chrome.scripting.executeScript({ target, files: ['lib/dom-extract.js'] });
          await chrome.scripting.executeScript({ target, files: ['content/ball.js'] });
          await chrome.scripting.executeScript({ target, files: ['content.js'] });
          await markStarted(sender);
          chrome.tabs.sendMessage(sender.tab.id, { type: 'RESYNC_CONTENT' }).catch(() => {});
          return { ok: true };
        } catch {
          return { ok: false, error: { code: 'unavailable' } };
        }
      }
      if (m.type === 'START_BOOTSTRAP') {
        if (!sender.tab?.id) return { ok: false };
        try {
          await chrome.scripting.executeScript({
            target: { tabId: sender.tab.id },
            files: ['bootstrap.js'],
          });
          return { ok: true };
        } catch {
          return { ok: false, error: { code: 'unavailable' } };
        }
      }
      if (m.type === 'OPEN_OPTIONS') {
        await chrome.runtime.openOptionsPage();
        return { ok: true };
      }
      if (m.type === 'STOP') {
        if (sender.frameId !== 0 || typeof m.docId !== 'string') return { ok: false };
        cancelDocument(sender.tab?.id, m.docId);
        return { ok: true };
      }

      if (m.type === 'WORD_CLICK') {
        const clickTabId = sender.tab?.id || Number(m.tabId);
        const clickSender = sender?.tab?.id
          ? sender
          : Number.isInteger(clickTabId)
            ? { tab: { id: clickTabId }, url: sender.url }
            : sender;
        const d = await docFor(clickTabId);
        if (!d || d.docId !== m.docId) return { ok: false, error: { code: 'stale' } };
        d.paragraphs = d.paragraphs || {};
        let p = d.paragraphs[m.paragraphId];
        if ((!p || !p.translation) && (m.translation || m.paragraph)) {
          p = {
            paragraph: m.paragraph || p?.paragraph || '',
            translation: m.translation || p?.translation || '',
            status: m.status || p?.status || 'translated',
            alignmentReady: m.alignmentReady === true,
            partial: Boolean(m.partial),
            links: Array.isArray(m.links) ? m.links : p?.links || [],
            hash: m.hash || p?.hash,
            tokens: p?.tokens,
            lexicon: p?.lexicon || {},
          };
          d.paragraphs[m.paragraphId] = p;
        } else if (p) {
          if (!p.hash && m.hash) p.hash = m.hash;
          if ((!p.translation || p.translation === '待确认') && m.translation)
            p.translation = m.translation;
          if (!p.paragraph && m.paragraph) p.paragraph = m.paragraph;
        }
        const dict = await dictionary();
        let clickTok = m.token;
        if (
          p?.paragraph &&
          (clickTok?.i < 0 || !Number.isInteger(clickTok?.i)) &&
          clickTok?.s != null
        ) {
          const full =
            Array.isArray(p.tokens) && p.tokens[0]?.s != null
              ? p.tokens
              : segment(p.paragraph, dict);
          const hit = full.find((t) => clickTok.s >= t.s && clickTok.s < t.e);
          if (hit) clickTok = { w: hit.w, i: hit.i, s: hit.s, e: hit.e };
        }
        const looked = lookup(clickTok.w, dict);
        const raw = m.lexicon || p?.lexicon?.[clickTok.w];
        const entry = raw && raw.pinyin ? raw : looked;
        const itemQuota = Boolean(
          d.dailyCap || p?.error?.code === 'daily_cap' || p?.error?.code === 'quota_exhausted'
        );
        const keepEn = String(p?.translation || m.translation || '').trim();
        const alignFailed = p?.status === 'align_failed' || p?.error?.code === 'align_failed';
        const failEn = p?.local
          ? ''
          : itemQuota
            ? tr('status.quotaDaily', "Today's free AI quota is used up. Resets at 00:00 UTC.")
            : alignFailed
              ? keepEn && keepEn !== '待确认'
                ? keepEn
                : tr('status.alignFailed', 'Alignment failed')
              : p?.status === 'error' || p?.status === 'offline'
                ? p?.error?.message || p?.translation || ''
                : '';
        const ready =
          p &&
          (p.status === 'ok' || p.alignmentReady === true) &&
          p.status !== 'translated' &&
          p.status !== 'fallback';
        if (p && entry) sanitizeFocusLink(p, clickTok.i, entry, clickTok.w);
        const hl0 = wordHighlight(p, clickTok.i, entry, clickTok.w);
        const needGlossFix = highlightNeedsGlossRepair(hl0.highlightEn, entry);
        const needSentenceAlign =
          Boolean(keepEn && keepEn !== '待确认') &&
          !itemQuota &&
          !alignFailed &&
          (p.status === 'ok' || p.alignmentReady === true) &&
          (p.links || []).some((l) => highlightUseful(l.e)) &&
          (!highlightUseful(hl0.highlightEn) || needGlossFix);
        const waitingAlign =
          !ready &&
          (p?.alignmentReady === false ||
            p?.status === 'translated' ||
            p?.status === 'fallback' ||
            Boolean(keepEn && keepEn !== '待确认' && !ready));
        const sentenceEn =
          failEn ||
          (keepEn && keepEn !== '待确认'
            ? keepEn
            : waitingAlign
              ? tr('status.notReady', 'Not ready yet')
              : '');
        const alignNote = alignFailed
          ? tr('status.alignFailed', 'Alignment failed')
          : waitingAlign
            ? tr('status.notReady', 'Not ready yet')
            : wordAlignNote(p, clickTok.i);
        const item = {
          word: clickTok.w,
          tokenId: String(clickTok.i),
          lexicon: entry || {},
          paragraphId: m.paragraphId,
          sentenceZh: p?.paragraph || m.paragraph || '',
          sentenceEn,
          dailyCap: itemQuota,
          localAlignLabel: wordLocalAlignLabel(p, clickTok.i),
          local: Boolean(p?.local),
          partial: Boolean(p?.partial),
          alignNote,
          group: m.group || null,
          ...hl0,
        };
        d.lastWord = item;
        docs.set(clickTabId, d);
        await persistDoc(clickTabId, d);
        if (p && (p.status === 'ok' || p.alignmentReady === true))
          await notifyParagraph(
            { docId: m.docId, paragraphId: m.paragraphId, hash: p.hash || m.hash },
            clickSender,
            p,
            'PARAGRAPH_ALIGNED'
          );
        chrome.runtime.sendMessage({ type: 'PANEL_WORD', tabId: clickTabId, item }).catch(() => {});
        if (
          p &&
          !d.dailyCap &&
          !['daily_cap', 'quota_exhausted'].includes(p.error?.code) &&
          (((p.status === 'translated' || p.status === 'fallback' || p.alignmentReady === false) &&
            p.alignmentReady !== true &&
            p.status !== 'ok' &&
            p.status !== 'align_failed') ||
            needSentenceAlign)
        ) {
          const clickSettings = await settings();
          const paraHash = p.hash || m.hash;
          let pending = [...deferredParagraphs.values()].find(
            (x) =>
              x.sender.tab?.id === clickTabId &&
              sameParagraph(x.msg, { docId: m.docId, paragraphId: m.paragraphId, hash: paraHash })
          );
          if (!pending) {
            const paragraph = p.paragraph || m.paragraph || '';
            if (paragraph) {
              const full =
                Array.isArray(p.tokens) && p.tokens[0]?.s != null
                  ? p.tokens
                  : segment(paragraph, dict);
              p.tokens = full;
              const tokenPayload = full.map((t) => ({ id: String(t.i), t: t.w }));
              const clickMsg = {
                docId: m.docId,
                paragraphId: m.paragraphId,
                hash: paraHash,
                paragraph,
                priority: 'visible',
                promoted: true,
              };
              pending = {
                msg: clickMsg,
                sender: clickSender,
                result: p,
                tokens: tokenPayload,
                settings: clickSettings,
                timing: null,
                translatedAt: p.translatedAt || null,
              };
              deferredParagraphs.set(deferredKey(clickMsg, clickSender), pending);
            }
          }
          if (pending) {
            pending.focusTokenId = String(clickTok.i);
            pending.msg.promoted = true;
            pending.msg.priority = 'visible';
            pending.alignRequested = false;
            void completeAlignment(pending);
          }
        }
        return { ok: true };
      }

      if (m.type === 'AI_REQUEST') {
        if (!sender.url?.startsWith(chrome.runtime.getURL('side_panel.html')))
          return { ok: false, error: { code: 'untrusted' } };
        const s = await settings();
        try {
          return { ok: true, data: await proxy('/v1/ai', m.payload, s) };
        } catch (e) {
          const message =
            e.code === 'rate_limit'
              ? tr('card.aiRateLimit', 'Too many AI requests. Please try again shortly.')
              : e.code === 'quota_exhausted' || e.code === 'daily_cap'
                ? tr('status.quotaDaily', "Today's free AI quota is used up. Resets at 00:00 UTC.")
                : e.name === 'TypeError' || e.name === 'TimeoutError' || e.name === 'AbortError'
                  ? tr(
                      'card.aiConnectFailed',
                      'Connection failed. Check your proxy URL or network and try again.'
                    )
                  : tr('card.aiFailed', 'AI request failed. Please try again later.');
          return { ok: false, error: { code: e.code || 'error', message } };
        }
      }
      if (m.type === 'GET_PANEL_STATE') {
        const tabId = Number(m.tabId);
        if (!sender.url?.startsWith(chrome.runtime.getURL('side_panel.html')))
          return { ok: false, error: { code: 'untrusted' } };
        const d = await docFor(tabId);
        const local = await chrome.storage.local.get('v5.wordStates');
        return {
          ok: true,
          doc: d || null,
          states: local['v5.wordStates'] || {},
          bilingualOn: translationEnabled,
        };
      }
      if (m.type === 'WORD_STATE_SET') {
        if (
          !sender.url?.startsWith(chrome.runtime.getURL('side_panel.html')) ||
          !['new', 'learning', 'known', 'ignored'].includes(m.state)
        )
          return { ok: false, error: { code: 'untrusted' } };
        const local = await chrome.storage.local.get('v5.wordStates'),
          states = local['v5.wordStates'] || {};
        states[m.key] = { state: m.state, updatedAt: new Date().toISOString() };
        await chrome.storage.local.set({ 'v5.wordStates': states });
        return { ok: true };
      }
      if (m.type === 'PANEL_HOVER') {
        if (sender.tab?.id)
          chrome.runtime.sendMessage({ ...m, tabId: sender.tab.id }).catch(() => {});
        else if (Number.isInteger(m.tabId)) chrome.tabs.sendMessage(m.tabId, m).catch(() => {});
        return { ok: true };
      }
      return { ok: false, error: { code: 'unknown' } };
    } catch (e) {
      return {
        ok: false,
        error: {
          code: e.code || 'error',
          message: e.message || tr('status.requestFailed', 'Request failed'),
        },
      };
    }
  })().then(sendResponse);
  return true;
});

// Persist the one-time install list across worker restarts; the map only coalesces in-flight attempts.
const installInjections = new Map();
function retryInstallTab(tabId) {
  if (installInjections.has(tabId)) return installInjections.get(tabId);
  const task = (async () => {
    const key = `installTab:${tabId}`;
    try {
      if (!(await chrome.storage.session.get(key))[key]) return;
      const tab = await chrome.tabs.get(tabId);
      if (tab.discarded || tab.frozen || tab.status === 'unloaded') return;
      if (!/^https?:\/\//.test(tab.url || '')) {
        await chrome.storage.session.remove(key);
        return;
      }
      const results = await chrome.scripting.executeScript({
        target: { tabId },
        files: ['bootstrap.js'],
      });
      if (results.some((r) => r.frameId === 0 && r.result === true))
        await chrome.storage.session.remove(key);
    } catch {
      console.warn('[Contextual] 安装接入未完成，切回或加载完成后重试', tabId);
    }
  })().finally(() => installInjections.delete(tabId));
  installInjections.set(tabId, task);
  return task;
}
// Coalesce only the short grace period in memory; the durable decision is in session storage.
const startupChecks = new Set();
function checkTabStartup(tabId) {
  if (startupChecks.has(tabId)) return;
  startupChecks.add(tabId);
  setTimeout(async () => {
    try {
      const tab = await chrome.tabs.get(tabId);
      if (
        tab.discarded ||
        tab.frozen ||
        tab.status !== 'complete' ||
        !/^https?:\/\//.test(tab.url || '')
      )
        return;
      const key = `started:${tabId}`,
        started = (await chrome.storage.session.get(key))[key];
      if (started?.url === startupUrl(tab.url)) return;
      await chrome.scripting.executeScript({ target: { tabId }, files: ['bootstrap.js'] });
    } catch {
    } finally {
      startupChecks.delete(tabId);
    }
  }, 2000);
}
chrome.tabs.onActivated?.addListener(({ tabId }) => {
  void retryInstallTab(tabId);
  checkTabStartup(tabId);
  void refreshBallMenu();
});
chrome.tabs.onRemoved.addListener((tabId) => {
  cancelDocument(tabId);
  void chrome.storage.session.remove(`ballHidden:${tabId}`);
  void chrome.storage.session.remove(`doc:${tabId}`);
  void chrome.storage.session.remove(`installTab:${tabId}`);
  void chrome.storage.session.remove(`started:${tabId}`);
});
chrome.tabs.onUpdated.addListener((tabId, change) => {
  if (change.status === 'loading') {
    cancelDocument(tabId);
    void chrome.storage.session.remove(`doc:${tabId}`);
    void chrome.storage.session.remove(`started:${tabId}`);
  }
  if (change.status === 'complete' || change.frozen === false || typeof change.url === 'string') {
    void retryInstallTab(tabId);
    checkTabStartup(tabId);
    void refreshBallMenu();
  }
});

chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  if (reason !== 'install' && reason !== 'update') return;
  if (chrome.contextMenus) {
    await chrome.contextMenus.removeAll();
    chrome.contextMenus.create({
      id: BALL_MENU,
      title: tr('ball.contextMenuRoot', 'Contextual'),
      contexts: ['page', 'selection', 'link', 'image'],
      visible: false,
    });
    chrome.contextMenus.create({
      id: BALL_SHOW_MENU,
      parentId: BALL_MENU,
      title: tr('ball.contextMenuShow', 'Show floating button'),
      contexts: ['page', 'selection', 'link', 'image'],
    });
    void refreshBallMenu();
  }
  if (reason === 'install')
    chrome.tabs.create({ url: chrome.runtime.getURL('welcome.html') }).catch(() => {});
  const tabs = await chrome.tabs.query({ url: ['http://*/*', 'https://*/*'] }).catch(() => []);
  await chrome.storage.session.set(
    Object.fromEntries(tabs.filter((t) => t.id).map((t) => [`installTab:${t.id}`, true]))
  );
  for (const t of tabs) {
    if (t.id) void retryInstallTab(t.id);
  }
});
