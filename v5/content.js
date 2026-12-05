(() => {
  if (window.__zhextContent) return;
  window.__zhextContent = true;
  const domExtractApi =
    typeof ZX_DOM_EXTRACT !== 'undefined'
      ? ZX_DOM_EXTRACT
      : typeof globalThis !== 'undefined' && globalThis.ZX_DOM_EXTRACT
        ? globalThis.ZX_DOM_EXTRACT
        : typeof window !== 'undefined' && window.ZX_DOM_EXTRACT
          ? window.ZX_DOM_EXTRACT
          : null;
  const {
    SKIP_SEL,
    WIKI_SKIP_SEL,
    BLOCK_SEL,
    paragraphBlock,
    citationAncestor,
    cleanText,
    findBlocks,
    splitParagraph,
    locate,
    offsetInClean,
    tokenAt,
    transientFailure,
  } = domExtractApi;
  const docId = crypto.randomUUID(),
    siteUrl = location.href,
    sitePath = location.origin + location.pathname,
    processed = new WeakSet(),
    paragraphs = new Map(),
    queued = new Set(),
    eventController = new AbortController();
  let stopped = false,
    wordStates = {},
    bilingualGeneration = 0;
  const owned = (n) => n?.closest?.('[data-zhext-owned]');
  function recordTraceEvent(evt) {
    try {
      const perfVal =
        typeof performance !== 'undefined' && typeof performance.now === 'function'
          ? performance.now()
          : null;
      const clean = {
        t: Date.now(),
        perf: perfVal,
        tabId: null,
        docId: evt.docId || (typeof docId !== 'undefined' ? docId : null),
        paragraphId: evt.paragraphId || null,
        paragraphLen: evt.paragraphLen ?? null,
        ...evt,
      };
      clean.hash = clean.hash ? String(clean.hash).slice(0, 8) : null;
      delete clean.text;
      delete clean.paragraph;
      delete clean.translation;
      delete clean.tokens;
      delete clean.lexicon;
      chrome.runtime
        ?.sendMessage?.({ type: 'QA_TRACE_RECORD', events: [clean] })
        ?.catch?.(() => {});
    } catch {}
  }
  let debugTiming = false;
  void chrome.storage?.local
    ?.get?.({ debugTiming: false })
    .then((st) => {
      debugTiming = st.debugTiming === true;
    })
    .catch(() => {});
  const activeParagraphRequests = new Set();
  const retryWaits = new Map(),
    pendingRetry = new Set(),
    initialRetry = new WeakMap();
  let issueHost = null;
  // Recovery releases the page slot during backoff and always rejoins the viewport queue.
  const recoveryStates = new WeakMap(),
    recoveryTimers = new Set();
  const recoveryState = (key) => {
    let state = recoveryStates.get(key);
    if (!state) recoveryStates.set(key, (state = { attempts: 0, timer: null }));
    return state;
  };
  const clearRecovery = (key, reset = false) => {
    const state = recoveryState(key);
    if (state.timer !== null) {
      clearTimeout(state.timer);
      recoveryTimers.delete(state.timer);
      state.timer = null;
    }
    if (reset) state.attempts = 0;
  };
  const clearIssue = () => {
    if (!pendingRetry.size) {
      issueHost?.remove();
      issueHost = null;
    }
  };
  const recovered = (key, retry) => {
    pendingRetry.delete(retry);
    clearRecovery(key, true);
    clearIssue();
  };
  const scheduleRecovery = (key, data, retry) => {
    const state = recoveryState(key);
    if (stopped || state.timer !== null || state.attempts >= 3 || !transientFailure(data)) return;
    const delay = state.attempts === 0 ? 15000 : 45000;
    typeof recordTraceEvent === 'function' &&
      recordTraceEvent({
        event: 'recovery_scheduled',
        attempt: state.attempts,
        delay,
        docId,
      });
    state.timer = setTimeout(() => {
      recoveryTimers.delete(state.timer);
      state.timer = null;
      if (stopped) return;
      state.attempts++;
      void retry(true);
    }, delay);
    recoveryTimers.add(state.timer);
  };
  // Never fail silently: one page-level notice when the translation proxy is unreachable or refuses (daily cap etc.).
  const proxyIssue = (data, refetch) => {
    const _t = (k, fb, v) =>
      typeof globalThis !== 'undefined' && typeof globalThis.ZX_I18N?.t === 'function'
        ? globalThis.ZX_I18N.t(k, v)
        : fb;
    pendingRetry.add(refetch);
    const hostLabel = data.error?.host || _t('status.proxyCloudDefault', 'Contextual cloud proxy');
    const msg =
      data.error?.code === 'daily_cap' || data.error?.code === 'quota_exhausted'
        ? _t('status.quotaDaily', "Today's free AI quota is used up. Resets at 00:00 UTC.")
        : data.error?.code === 'proxy_unreachable' || data.status === 'offline'
          ? _t(
              'status.proxyUnreachableBanner',
              `Cannot reach translation proxy (${hostLabel}). Try again later or switch proxy in Settings. Word lookup still works.`,
              { host: hostLabel }
            )
          : data.error?.message ||
            _t(
              'status.translationUnavailableLookupOk',
              'Translation temporarily unavailable. Word lookup still works.'
            );
    if (!issueHost) {
      issueHost = document.createElement('div');
      issueHost.dataset.zhextOwned = '';
      issueHost.id = 'zhext-proxy-issue';
      const sh = issueHost.attachShadow({ mode: 'open' });
      const brandLabel = _t('brand.name', 'Contextual');
      const retryLabel = _t('common.retry', 'Retry');
      const settingsLabel = _t('common.settings', 'Settings');
      const closeLabel = _t('common.close', 'Close');
      sh.innerHTML = `<style>:host{all:initial}section{position:fixed;z-index:2147483647;bottom:12px;left:50%;transform:translateX(-50%);display:flex;gap:10px;align-items:center;max-width:min(92vw,820px);padding:12px 16px;border-radius:12px;background:#fff4e8;color:#5a3412;box-shadow:0 5px 28px #3b220f40;font:14px/1.45 system-ui}button{border:0;border-radius:8px;padding:7px 12px;background:#8a4b1c;color:#fff;font:inherit;cursor:pointer}button.secondary{background:#f3dfc9;color:#5a3412}span{flex:1}</style><section role="alert"><span><b>${brandLabel}</b>: <i class="m"></i></span><button data-a="retry">${retryLabel}</button><button class="secondary" data-a="settings">${settingsLabel}</button><button class="secondary" data-a="close" aria-label="${closeLabel}">×</button></section>`;
      sh.addEventListener('click', async (e) => {
        const a = e.target?.dataset?.a;
        if (a === 'close') {
          issueHost.remove();
          issueHost = null;
          return;
        }
        if (a === 'settings') {
          chrome.runtime.sendMessage({ type: 'OPEN_OPTIONS' }).catch(() => {});
          return;
        }
        if (a === 'retry') {
          const b = e.target;
          b.disabled = true;
          b.textContent = _t('common.retrying', 'Retrying…');
          const jobs = [...pendingRetry];
          for (const f of jobs) await f(false, true);
          b.disabled = false;
          b.textContent = _t('common.retry', 'Retry');
          clearIssue();
        }
      });
      document.documentElement.append(issueHost);
    }
    issueHost.shadowRoot.querySelector('.m').textContent = msg;
  };
  let wikiCuts = new Map();
  const excludedBlock = (el) => {
    const wiki = el.closest('#mw-content-text'),
      cut = wikiCuts.get(wiki);
    return (
      el.matches('.mw-parser-output,#UCAP-CONTENT,[class*="mainContent_"]') ||
      el.closest(SKIP_SEL) ||
      (wiki &&
        (el.closest(WIKI_SKIP_SEL) ||
          (cut && Boolean(cut.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING))))
    );
  };
  const eligible = (el) => {
    if (!el.isConnected || processed.has(el) || owned(el) || excludedBlock(el)) return false;
    const s = cleanText(el).text.trim(),
      han = (s.match(/\p{Script=Han}/gu) || []).length;
    return s.length >= 12 && han >= 8 && han / Math.max(1, (s.match(/\S/gu) || []).length) >= 0.25;
  };
  const style = document.createElement('style');
  style.dataset.zhextOwned = '';
  style.textContent =
    '.zhext-v5-token{background:transparent;border-radius:4px;padding:0 1px;margin:0 -1px;cursor:pointer;position:relative;z-index:3;transition:background-color 240ms cubic-bezier(.22,1,.36,1),box-shadow 240ms cubic-bezier(.22,1,.36,1),color 180ms ease}.zhext-v5-token[data-word-state=known]{background:transparent;box-shadow:none}.zhext-v5-token[data-word-state=learning]{background:#DCEDE7;box-shadow:inset 0 -2px #387363;border-radius:3px}@media (prefers-color-scheme:dark){.zhext-v5-token[data-word-state=learning]{background:#203E35;box-shadow:inset 0 -2px #78B39E}}.zhext-v5-token[data-word-state=ignored]{background:transparent;box-shadow:none}.zhext-v5-token.is-active,.zhext-v5-token.is-active[data-word-state]{background:rgba(42,104,86,.20);box-shadow:0 0 0 1.5px rgba(42,104,86,.48);border-radius:4px}.zhext-v5-token.is-selected,.zhext-v5-token.is-selected[data-word-state]{background:rgba(42,104,86,.24);box-shadow:0 0 0 1.5px rgba(42,104,86,.68);border-radius:4px}.zhext-v5-token.is-revealing{animation:zhext-word-reveal 420ms cubic-bezier(.22,1,.36,1) both}@keyframes zhext-word-reveal{0%{background:rgba(42,104,86,0);box-shadow:0 0 0 0 rgba(42,104,86,0)}45%{background:rgba(42,104,86,.30);box-shadow:0 0 0 4px rgba(42,104,86,.16)}100%{background:rgba(42,104,86,.24);box-shadow:0 0 0 1.5px rgba(42,104,86,.68)}}@media (prefers-color-scheme:dark){.zhext-v5-token.is-active,.zhext-v5-token.is-active[data-word-state]{background:rgba(165,211,192,.24);box-shadow:0 0 0 1.5px rgba(165,211,192,.52)}.zhext-v5-token.is-selected,.zhext-v5-token.is-selected[data-word-state]{background:rgba(165,211,192,.28);box-shadow:0 0 0 1.5px rgba(165,211,192,.72)}@keyframes zhext-word-reveal{0%{background:rgba(165,211,192,0);box-shadow:0 0 0 0 rgba(165,211,192,0)}45%{background:rgba(165,211,192,.36);box-shadow:0 0 0 4px rgba(165,211,192,.18)}100%{background:rgba(165,211,192,.28);box-shadow:0 0 0 1.5px rgba(165,211,192,.72)}}}@media (prefers-reduced-motion:reduce){.zhext-v5-token,.zhext-v5-token.is-revealing{transition:none!important;animation:none!important}}html[data-zhext-bilingual=off] .zhext-v5-token{background:transparent!important;box-shadow:none!important}';
  document.documentElement.append(style);
  // Keep waiting work in the page, where viewport priority can still be updated.
  const waiting = [],
    pendingHosts = new WeakMap();
  let running = 0,
    runningBackground = 0;
  const workEl = (job) => job.el || job;
  const partStatus = (part, message) => {
    const _t = (k, fb) =>
      typeof globalThis !== 'undefined' && typeof globalThis.ZX_I18N?.t === 'function'
        ? globalThis.ZX_I18N.t(k)
        : fb;
    const translating = _t('status.translating', 'Translating…');
    const queuedLabel = _t('status.queued', 'Queued…');
    part.message = message;
    const parts = part.parts;
    part.parent.shadowRoot.querySelector('.status').textContent = parts.some(
      (p) => p.message === translating
    )
      ? translating
      : parts.find((p) => p.message && p.message !== queuedLabel)?.message ||
        (parts.some((p) => p.message) ? queuedLabel : '');
  };
  const statusHost = (el, message) => {
    let host = pendingHosts.get(el);
    if (!host) {
      host = document.createElement('span');
      host.dataset.zhextOwned = '';
      host.attachShadow({ mode: 'open' }).innerHTML =
        '<style>:host{display:block;margin:.3em 0 .8em;font:inherit;color:#555;position:relative;z-index:1}.translation{display:var(--zhext-translation-display,block);margin-top:2px;font:inherit;font-size:.95em;line-height:1.55;color:#555;text-align:left;padding:.1em .5em;border-left:2px solid rgba(120,120,120,.22);background:transparent;white-space:normal;overflow-wrap:anywhere}.translation-token{border-radius:3px}.translation-token.is-active{background:rgba(105,164,136,.34)}.status{display:var(--zhext-translation-display,block);font:12px/1.5 system-ui;color:#74847a;margin:.2em 0 0 .5em}.translation[data-offline="true"]{display:none}.partial{color:#9a5b2e}.retry{font:12px system-ui;margin-left:.3em;padding:0 .5em;border:1px solid #8bb49c;border-radius:3px;background:#fff;color:#245648;cursor:pointer}.retry:disabled{opacity:.6;cursor:default}</style><span class="status" role="status"></span>';
      el.append(host);
      pendingHosts.set(el, host);
    }
    host.shadowRoot.querySelector('.status').textContent = message;
    return host;
  };
  const stampTiming = (host, m) => {
    if (!debugTiming || !host || !m) return;
    const set = (k, v) => {
      if (v == null || v === '') return;
      host.dataset[k] = String(v);
    };
    set('translatedAt', m.translatedAt);
    set('alignQueuedAt', m.alignQueuedAt);
    set('alignStartedAt', m.alignStartedAt);
    set('alignedAt', m.alignedAt);
    if (m.alignQueueIndex != null && m.alignQueueIndex !== '')
      host.dataset.alignQueueIndex = String(m.alignQueueIndex);
  };
  const inView = (el) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight;
  };
  // Only unresolved background requests need geometry checks; promotion is one-shot per request.
  const partialRequests = new Map();
  const pendingPromotions = new Map();
  let promotionTimer = null;
  function promotePending() {
    if (stopped || document.visibilityState !== 'visible') return;
    for (const [request, el] of pendingPromotions) {
      if (!el?.isConnected || request.priority !== 'background' || !inView(el)) continue;
      request.priority = 'visible';
      chrome.runtime
        .sendMessage({
          type: 'PRIORITY_PROMOTE',
          docId: request.docId,
          paragraphId: request.paragraphId,
          hash: request.hash,
        })
        .catch(() => {});
    }
  }
  function drain() {
    if (
      stopped ||
      document.documentElement?.dataset?.zhextBilingual === 'off' ||
      document.visibilityState !== 'visible'
    )
      return;
    while (waiting.length) {
      const ranked = waiting
          .map((job, i) => {
            const el = workEl(job),
              r = el.getBoundingClientRect(),
              visible = inView(el);
            return {
              job,
              i,
              visible,
              rank: visible ? 0 : r.top >= innerHeight ? 1 : 2,
              top: r.top,
            };
          })
          .sort((a, b) => a.rank - b.rank || (a.rank < 2 ? a.top - b.top : 0) || a.i - b.i),
        next =
          ranked.find(
            (j) =>
              j.visible || (j.rank === 1 && j.top < innerHeight * 2) || !workEl(j.job).isConnected
          ) || ranked[0];
      if (
        next.visible
          ? running - runningBackground >= 20
          : runningBackground >= 6 || running - runningBackground > 0
      ) {
        if (!waiting._drainWake)
          waiting._drainWake = setTimeout(() => {
            waiting._drainWake = null;
            drain();
          }, 250);
        break;
      }
      const job = waiting.splice(next.i, 1)[0],
        el = workEl(job),
        part = job.el ? (job.part === null ? null : job.part || job) : null;
      if (!el.isConnected || excludedBlock(el)) {
        queued.delete(el);
        job.resolve?.('stopped');
        continue;
      }
      const priority = next.visible ? 'visible' : 'background';
      running++;
      if (!next.visible) runningBackground++;
      if (next.visible) {
        const translating =
          typeof globalThis !== 'undefined' && typeof globalThis.ZX_I18N?.t === 'function'
            ? globalThis.ZX_I18N.t('status.translating')
            : 'Translating…';
        if (part) partStatus(part, translating);
        else statusHost(el, translating);
      }
      void (job.run ? job.run(priority) : process(el, part, priority))
        .then(job.resolve)
        .finally(() => {
          running--;
          if (!next.visible) runningBackground--;
          drain();
        });
    }
  }
  const queuePart = (part, run) =>
    new Promise((resolve) => {
      waiting.push({ el: part.el, part, run, resolve });
      drain();
    });
  const queueRetry = (el, part, run) =>
    part
      ? queuePart(part, run)
      : new Promise((resolve) => {
          waiting.push({ el, part: null, run, resolve });
          drain();
        });
  const elOrders = new WeakMap(),
    partOrders = new WeakMap(),
    elParts = new WeakMap(),
    unitIds = new WeakMap();
  let nextDocOrder = 0,
    viewportSnapshotId = 0,
    viewportSnapshotTimer = null,
    lastViewportAt = 0,
    lastViewportSig = null;
  const VIEWPORT_THROTTLE_MS = 120;
  function maxOrderOf(el) {
    const parts = elParts.get(el);
    return parts?.length ? partOrders.get(parts[parts.length - 1]) : elOrders.get(el);
  }
  function registerWatchedOrder(el) {
    if (elOrders.has(el)) return elOrders.get(el);
    if (watchedList.length && typeof el?.compareDocumentPosition === 'function') {
      const idx = watchedList.findIndex(
        (w) => w?.isConnected && Boolean(el.compareDocumentPosition(w) & 4)
      );
      if (idx >= 0) {
        const right = elOrders.get(watchedList[idx]),
          order = idx === 0 ? right - 1 : (maxOrderOf(watchedList[idx - 1]) + right) / 2;
        elOrders.set(el, order);
        watchedList.splice(idx, 0, el);
        return order;
      }
    }
    const order = nextDocOrder++;
    elOrders.set(el, order);
    watchedList.push(el);
    return order;
  }
  function emitViewportSnapshot() {
    if (stopped) return;
    const items = [];
    for (const el of watchedList) {
      if (!el?.isConnected || owned(el) || excludedBlock(el)) continue;
      const parts = elParts.get(el);
      if (parts?.length) {
        for (const part of parts) {
          const target = part.host?.getBoundingClientRect ? part.host : el;
          if (!inView(target) && !inView(el)) continue;
          const docOrder = partOrders.get(part) ?? elOrders.get(el) ?? 0,
            paragraphId = unitIds.get(part) || `pending:${docOrder}`;
          items.push({ paragraphId, docOrder });
        }
      } else if (inView(el)) {
        const docOrder = elOrders.get(el) ?? 0,
          paragraphId = unitIds.get(el) || `pending:${docOrder}`;
        items.push({ paragraphId, docOrder });
      }
    }
    items.sort((a, b) => a.docOrder - b.docOrder);
    const visible = items.map((x) => x.paragraphId),
      total = visible.length,
      docOrders = Object.fromEntries(items.map((x) => [x.paragraphId, x.docOrder]));
    const sig = JSON.stringify([visible, total]);
    if (sig === lastViewportSig) return;
    lastViewportSig = sig;
    lastViewportAt = Date.now();
    chrome.runtime
      .sendMessage({
        type: 'VIEWPORT_SNAPSHOT',
        docId,
        snapshotId: ++viewportSnapshotId,
        visible,
        docOrders,
        total,
      })
      .catch(() => {});
  }
  function scheduleViewportSnapshot(immediate = false) {
    if (stopped) return;
    const now = Date.now(),
      elapsed = now - lastViewportAt;
    if (immediate || lastViewportSig === null || elapsed >= VIEWPORT_THROTTLE_MS) {
      if (viewportSnapshotTimer !== null) {
        clearTimeout(viewportSnapshotTimer);
        viewportSnapshotTimer = null;
      }
      emitViewportSnapshot();
      return;
    }
    if (viewportSnapshotTimer === null)
      viewportSnapshotTimer = setTimeout(
        () => {
          viewportSnapshotTimer = null;
          emitViewportSnapshot();
        },
        Math.max(16, VIEWPORT_THROTTLE_MS - elapsed)
      );
  }
  function unitDocOrder(el, part, id) {
    const base = el ? registerWatchedOrder(el) : 0,
      order = part ? (partOrders.get(part) ?? base) : base;
    if (id) unitIds.set(part || el, id);
    scheduleViewportSnapshot();
    return order;
  }
  function enqueue(el) {
    if (
      stopped ||
      document.documentElement?.dataset?.zhextBilingual === 'off' ||
      !eligible(el) ||
      queued.has(el)
    )
      return false;
    queued.add(el);
    const rootNode = el.getRootNode?.();
    if (
      rootNode &&
      rootNode !== document &&
      rootNode.host &&
      typeof rootNode.querySelector === 'function' &&
      !rootNode.querySelector('style[data-zhext-owned]')
    ) {
      try {
        rootNode.append(style.cloneNode(true));
      } catch {}
    }
    const queuedLabel =
      typeof globalThis !== 'undefined' && typeof globalThis.ZX_I18N?.t === 'function'
        ? globalThis.ZX_I18N.t('status.queued')
        : 'Queued…';
    const base = registerWatchedOrder(el),
      host = statusHost(el, queuedLabel),
      text = cleanText(el).text;
    if (text.length <= 1200) {
      waiting.push(el);
      return true;
    }
    host.style.cssText = 'display:block;height:auto';
    processed.add(el);
    const parts = [],
      chunks = splitParagraph(text),
      wi = watchedList.indexOf(el),
      ceiling =
        wi >= 0 && wi + 1 < watchedList.length ? elOrders.get(watchedList[wi + 1]) : base + 1,
      step = (ceiling - base) / (chunks.length + 1);
    let offset = 0;
    for (let idx = 0; idx < chunks.length; idx++) {
      const chunk = chunks[idx],
        holder = document.createElement('span');
      holder.attachShadow({ mode: 'open' }).innerHTML =
        `<span class="status" role="status">${queuedLabel}</span>`;
      host.shadowRoot.append(holder);
      const part = {
        el,
        text: chunk,
        offset,
        host: holder,
        parent: host,
        parts,
        message: queuedLabel,
      };
      partOrders.set(part, idx === 0 ? base : base + step * idx);
      parts.push(part);
      waiting.push(part);
      offset += chunk.length;
    }
    elParts.set(el, parts);
    return true;
  }
  document.addEventListener(
    'visibilitychange',
    () => {
      promotePending();
      drain();
    },
    { signal: eventController.signal }
  );
  let lastY = scrollY,
    anchorY = scrollY,
    lastEventAt = 0,
    jumpCancelled = false;
  document.addEventListener(
    'scroll',
    () => {
      const now = Date.now(),
        y = scrollY;
      if (now - lastEventAt > 300) {
        anchorY = lastY;
        jumpCancelled = false;
      }
      if (!jumpCancelled && Math.abs(y - anchorY) > innerHeight * 0.9) {
        jumpCancelled = true;
        promotePending();
        const nearViewport = (el) => {
          if (!el?.isConnected) return false;
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight * 2;
        };
        const keepParagraphs = [
          ...[...pendingPromotions]
            .filter(([, el]) => nearViewport(el))
            .map(([request]) => ({
              docId: request.docId,
              paragraphId: request.paragraphId,
              hash: request.hash,
            })),
        ];
        chrome.runtime
          .sendMessage({ type: 'PREFETCH_CANCEL', docId, keepParagraphs })
          .catch(() => {});
        typeof recordTraceEvent === 'function' &&
          recordTraceEvent({ event: 'prefetch_cancel', docId, count: keepParagraphs.length });
      }
      lastY = y;
      lastEventAt = now;
      ensureNearViewportQueued();
      drain();
      scheduleViewportSnapshot();
      if (promotionTimer === null && pendingPromotions.size)
        promotionTimer = setTimeout(() => {
          promotionTimer = null;
          promotePending();
        }, 100);
    },
    { passive: true, signal: eventController.signal }
  );
  if (typeof window !== 'undefined' && window.addEventListener)
    window.addEventListener(
      'resize',
      () => {
        ensureNearViewportQueued();
        promotePending();
        drain();
        scheduleViewportSnapshot();
      },
      { passive: true, signal: eventController.signal }
    );
  const watched = new WeakSet(),
    watchedList = [];
  let watchedCount = 0,
    ioRef = null,
    lastScan = 0,
    scanTimer = 0,
    emptyState = null,
    emptyHost = null;
  // Bounded re-admit: only watched, not-yet-queued nodes within ~2 viewports (scroll/IO miss recovery).
  function ensureNearViewportQueued() {
    if (stopped) return;
    for (const el of watchedList) {
      if (
        !el.isConnected ||
        queued.has(el) ||
        processed.has(el) ||
        pendingHosts.has(el) ||
        !eligible(el)
      )
        continue;
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0 || r.bottom <= 0 || r.top >= innerHeight * 2) continue;
      enqueue(el);
    }
  }
  function scanStatus() {
    const empty = watchedCount === 0;
    if (empty === emptyState) return;
    emptyState = empty;
    if (empty) {
      emptyHost = document.createElement('div');
      emptyHost.id = 'zhext-no-paragraph';
      emptyHost.dataset.zhextOwned = '';
      emptyHost.setAttribute('role', 'status');
      emptyHost.textContent =
        typeof globalThis !== 'undefined' && typeof globalThis.ZX_I18N?.t === 'function'
          ? globalThis.ZX_I18N.t('status.noParagraphsToast')
          : 'Contextual: No Chinese paragraphs found on this page. It will keep watching as you scroll or as new content loads.';
      emptyHost.style.cssText =
        'position:fixed;z-index:2147483647;inset:auto 12px 12px auto;margin:0;max-width:360px;border:0;background:#edf4ef;color:#20382e;padding:10px 14px;border-radius:10px;font:14px/1.4 system-ui;box-shadow:0 4px 20px #0003';
      const close = document.createElement('button');
      close.type = 'button';
      close.textContent =
        typeof globalThis !== 'undefined' && typeof globalThis.ZX_I18N?.t === 'function'
          ? globalThis.ZX_I18N.t('common.close')
          : 'Close';
      close.addEventListener('click', () => emptyHost?.remove());
      emptyHost.append(close);
      if ('popover' in HTMLElement.prototype) emptyHost.popover = 'manual';
      document.documentElement.append(emptyHost);
      if (emptyHost.popover) emptyHost.showPopover();
    } else {
      emptyHost?.remove();
      emptyHost = null;
    }
    chrome.runtime
      .sendMessage({ type: 'PAGE_UPDATED', docId, noParagraphs: empty })
      .catch(() => {});
  }
  function observe() {
    if (stopped) return;
    const now = Date.now();
    if (now - lastScan < 600) {
      clearTimeout(scanTimer);
      scanTimer = setTimeout(observe, 650);
      return;
    }
    lastScan = now;
    wikiCuts = new Map();
    for (const wiki of document.querySelectorAll('#mw-content-text')) {
      const cut = [...wiki.querySelectorAll('h2')].find((h) =>
        /^(?:相關條目|相关条目|参见|參見|注|注释|註釋|脚注|腳註|参考资料|參考資料|参考文献|參考文獻|延伸阅读|延伸閱讀|外部链接|外部連結|See also|References|Further reading|External links|Notes)$/i.test(
          (h.querySelector('.mw-headline') || h).textContent.replace(/\[.*?\]/g, '').trim()
        )
      );
      if (cut) wikiCuts.set(wiki, cut);
    }
    const baikeRoot = document.querySelector('[class*="mainContent_"]');
    const preferred = baikeRoot
      ? [...baikeRoot.querySelectorAll('[class*="para_"]')]
      : [...document.querySelectorAll('#mw-content-text .mw-parser-output,#UCAP-CONTENT')];
    const roots = preferred.length
      ? preferred
      : [...document.querySelectorAll('article,main,[role="main"]')];
    const outer = roots.filter((r) => !roots.some((o) => o !== r && o.contains(r)));
    let candidates = [
      ...new Set((outer.length ? outer : [document.body]).flatMap((r) => findBlocks(r))),
    ].filter(eligible);
    if (!candidates.length && outer.length && !preferred.length && document.body) {
      candidates = [...new Set(findBlocks(document.body))].filter(eligible);
    }
    if (candidates.length > 1 && typeof candidates[0]?.compareDocumentPosition === 'function')
      candidates.sort((a, b) => (a === b ? 0 : a.compareDocumentPosition(b) & 4 ? -1 : 1));
    if (!ioRef)
      ioRef = new IntersectionObserver(
        (entries) => {
          for (const ent of entries) {
            if (
              !ent.isIntersecting ||
              ent.intersectionRect.width <= 0 ||
              ent.intersectionRect.height <= 0
            )
              continue;
            const r = ent.target.getBoundingClientRect();
            if (r.bottom <= 0 || r.top >= innerHeight * 2) continue;
            if (enqueue(ent.target)) ioRef.unobserve(ent.target);
          }
          promotePending();
          drain();
          scheduleViewportSnapshot();
        },
        { root: null, rootMargin: `0px 0px ${innerHeight}px 0px`, threshold: 0 }
      );
    for (const el of candidates) {
      if (watched.has(el)) continue;
      watched.add(el);
      registerWatchedOrder(el);
      watchedCount++;
      ioRef.observe(el);
      viewportRef.observe(el);
    }
    scanStatus();
    scheduleViewportSnapshot();
  }
  // Keep layout-only viewport reentry observable; a positive threshold also wakes after zero-area edge contact.
  const viewportRef = new IntersectionObserver(
    () => {
      ensureNearViewportQueued();
      promotePending();
      drain();
      scheduleViewportSnapshot();
    },
    { threshold: [0, Number.EPSILON] }
  );
  // Waiting keeps the paragraph's existing queue slot; every retry still uses background admission + align scheduling.
  async function requestParagraph(request, onWaiting, el) {
    activeParagraphRequests.add(request);
    if (request.priority === 'background' && el) pendingPromotions.set(request, el);
    try {
      for (
        let retryAttempt = request.retryAttempt || 0;
        retryAttempt <= 5 &&
        !stopped &&
        !request.cancelled &&
        document.documentElement?.dataset?.zhextBilingual !== 'off';
        retryAttempt++
      ) {
        request.retryAttempt = retryAttempt;
        let response;
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            const reply = chrome.runtime.sendMessage({ ...request, retryAttempt });
            promotePending();
            response = await reply;
            if (request.cancelled) return { ok: true, data: { status: 'cancelled' } };
            if (response) break;
          } catch (err) {
            const msg = String(err?.message || err || '');
            const runtime = chrome.runtime;
            const idGone =
              runtime && Object.prototype.hasOwnProperty.call(runtime, 'id') && !runtime.id;
            if (/context invalidated|extension context/i.test(msg) || idGone)
              return { ok: true, data: { status: 'context_invalidated' } };
          }
          if (stopped || request.cancelled) break;
        }
        if (response?.ok && response.data?.status === 'waiting' && retryAttempt < 5) {
          onWaiting?.(response.data);
          await new Promise((resolve) => {
            const timer = setTimeout(() => {
              retryWaits.delete(timer);
              resolve();
            }, response.data.error.retryDelay * 1000);
            retryWaits.set(timer, resolve);
          });
          continue;
        }
        return (
          response || {
            ok: false,
            error: {
              code: 'message_disconnected',
              message:
                typeof globalThis !== 'undefined' && typeof globalThis.ZX_I18N?.t === 'function'
                  ? globalThis.ZX_I18N.t('status.disconnected')
                  : 'Extension connection lost. Refresh the page and try again.',
            },
          }
        );
      }
      if (request.cancelled) return { ok: true, data: { status: 'cancelled' } };
      return {
        ok: false,
        error: {
          code: 'stopped',
          message:
            typeof globalThis !== 'undefined' && typeof globalThis.ZX_I18N?.t === 'function'
              ? globalThis.ZX_I18N.t('status.stopped')
              : 'Page processing stopped.',
        },
      };
    } finally {
      activeParagraphRequests.delete(request);
      pendingPromotions.delete(request);
    }
  }
  async function process(
    el,
    part = null,
    priority = inView(el) ? 'visible' : 'background',
    id = crypto.randomUUID()
  ) {
    if (
      stopped ||
      document.documentElement?.dataset?.zhextBilingual === 'off' ||
      !el.isConnected ||
      (!part && !eligible(el))
    )
      return;
    const generation = typeof bilingualGeneration !== 'undefined' ? bilingualGeneration : 0;
    const docOrder = typeof unitDocOrder === 'function' ? unitDocOrder(el, part, id) : undefined;
    queued.add(el);
    const rootNode = el.getRootNode?.();
    if (
      rootNode &&
      rootNode !== document &&
      rootNode.host &&
      typeof rootNode.querySelector === 'function' &&
      !rootNode.querySelector('style[data-zhext-owned]')
    ) {
      try {
        rootNode.append(style.cloneNode(true));
      } catch {}
    }
    const setStatus = (message) => {
      if (part) {
        part.host.shadowRoot.querySelector('.status').textContent = message;
        partStatus(part, message);
      } else statusHost(el, message);
    };
    const _t = (k, fb) =>
      typeof globalThis !== 'undefined' && typeof globalThis.ZX_I18N?.t === 'function'
        ? globalThis.ZX_I18N.t(k)
        : fb;
    setStatus(
      priority === 'visible'
        ? _t('status.translating', 'Translating…')
        : _t('status.queued', 'Queued…')
    );
    const { text, nodes } = part ? { text: part.text, nodes: null } : cleanText(el);
    const hash = await digest(text);
    if (
      stopped ||
      generation !== (typeof bilingualGeneration !== 'undefined' ? bilingualGeneration : 0) ||
      document.documentElement?.dataset?.zhextBilingual === 'off' ||
      !el.isConnected
    ) {
      queued.delete(el);
      if (!part) pendingHosts.delete(el);
      if (!stopped && document.documentElement?.dataset?.zhextBilingual !== 'off') {
        ensureNearViewportQueued();
        drain();
      }
      return;
    }
    const request = {
      type: 'PARAGRAPH_REQUEST',
      ...(Number.isFinite(docOrder) ? { docOrder } : {}),
      priority,
      docId,
      paragraphId: id,
      hash,
      paragraph: text,
      password: !!document.querySelector('input[type="password"]'),
    };
    const onWaiting = (data) => {
      if (!stopped && el.isConnected) setStatus(data.error.message);
    };
    const hostEarly =
      part?.host ||
      pendingHosts.get(el) ||
      statusHost(el, _t('status.translating', 'Translating…'));
    let shownTranslation = null,
      shownFinalized = false,
      wrapped = false;
    const sentencePairsApi =
      typeof ZX_SENTENCE_PAIRS !== 'undefined'
        ? ZX_SENTENCE_PAIRS
        : typeof globalThis !== 'undefined' && globalThis.ZX_SENTENCE_PAIRS
          ? globalThis.ZX_SENTENCE_PAIRS
          : typeof window !== 'undefined' && window.ZX_SENTENCE_PAIRS
            ? window.ZX_SENTENCE_PAIRS
            : null;
    const isHeadingTag = Boolean(el && /^h[1-6]$/i.test(el.tagName || ''));
    const isListTag = Boolean(el && String(el.tagName || '').toLowerCase() === 'li');
    const pairOpts = { isHeading: isHeadingTag, isListItem: isListTag };
    let expectedZhCount = null;
    if (typeof sentencePairsApi?.splitZh === 'function') {
      try {
        const z = sentencePairsApi.splitZh(text, pairOpts);
        if (Array.isArray(z)) expectedZhCount = z.length;
      } catch {}
    }
    const enMarkersApi =
      typeof ZX_EN_MARKERS !== 'undefined'
        ? ZX_EN_MARKERS
        : typeof globalThis !== 'undefined' && globalThis.ZX_EN_MARKERS
          ? globalThis.ZX_EN_MARKERS
          : typeof window !== 'undefined' && window.ZX_EN_MARKERS
            ? window.ZX_EN_MARKERS
            : null;
    const cleanEnWithMap = (rawStr, expectedCount = expectedZhCount, keepTrailing = false) => {
      if (typeof enMarkersApi?.cleanEnWithMap === 'function')
        return enMarkersApi.cleanEnWithMap(rawStr, {
          zhText: text,
          pairOpts,
          expectedCount,
          keepTrailing,
        });
      const raw = String(rawStr || '');
      const expNum =
        Number.isFinite(Number(expectedCount)) && Number(expectedCount) > 0
          ? Number(expectedCount)
          : null;
      const sourceOwns = (n) => {
        try {
          const z = sentencePairsApi?.splitZh?.(text, pairOpts) || [];
          const zh = String(z[n - 1] || '')
            .replace(/^【\s*\d+\s*】/, '')
            .trim();
          return new RegExp('^(?:' + n + '\\s*[.、．]|[（(]\\s*' + n + '\\s*[）)])').test(zh);
        } catch {
          return false;
        }
      };
      const markers = [],
        primaryNums = new Set();
      let m;
      const primaryRe = /【\s*(\d+)\s*】|\[\s*[Ss]\s*(\d+)\s*\]/g;
      while ((m = primaryRe.exec(raw)) !== null) {
        primaryNums.add(Number(m[1] ?? m[2]));
        markers.push({ start: m.index, end: m.index + m[0].length });
      }
      if (expNum !== null) {
        const secRe = /\[\s*(\d+)\s*\]/g;
        while ((m = secRe.exec(raw)) !== null) {
          const n = Number(m[1]);
          if (n >= 1 && n <= expNum && !primaryNums.has(n)) {
            const before = raw.slice(0, m.index),
              after = raw.slice(m.index + m[0].length);
            if (
              (!/\S/.test(before) || /(?:\r?\n|[.!?…:;"'”’)\]]\s*)$/.test(before)) &&
              !/^[ \t]*[.!?,;:]/.test(after)
            ) {
              markers.push({ start: m.index, end: m.index + m[0].length });
            }
          }
        }
        const ordRe =
          /(^|[\r\n]|[.!?…]["'”’)\]]*\s+)(?:\((\d{1,3})\)|（(\d{1,3})）|(\d{1,3})\.)\s+/g;
        while ((m = ordRe.exec(raw)) !== null) {
          const n = Number(m[2] || m[3] || m[4]);
          if (expNum !== null && n >= 1 && n <= expNum && !primaryNums.has(n) && !sourceOwns(n)) {
            markers.push({ start: m.index + (m[1] || '').length, end: m.index + m[0].length });
          }
        }
      }
      if (!markers.length)
        return { text: raw, mapOffset: (idx) => Math.max(0, Math.min(raw.length, idx)) };
      markers.sort((a, b) => a.start - b.start);
      const edits = [];
      for (const mk of markers) {
        let ls = mk.start;
        while (ls > 0 && (raw[ls - 1] === ' ' || raw[ls - 1] === '\t')) ls--;
        let rs = mk.end;
        while (rs < raw.length && (raw[rs] === ' ' || raw[rs] === '\t')) rs++;
        if (edits.length && ls <= edits[edits.length - 1].end)
          edits[edits.length - 1].end = Math.max(edits[edits.length - 1].end, rs);
        else edits.push({ start: ls, end: rs });
      }
      const origToOut = new Int32Array(raw.length + 1);
      let out = '',
        pos = 0,
        editIdx = 0;
      while (pos < raw.length) {
        if (editIdx < edits.length && pos === edits[editIdx].start) {
          const ed = edits[editIdx++];
          const atLineStart = out.length === 0 || out[out.length - 1] === '\n';
          const atEndOrNewline =
            ed.end === raw.length || raw[ed.end] === '\n' || raw[ed.end] === '\r';
          const needSpace = !atLineStart && (!atEndOrNewline || keepTrailing);
          for (let i = ed.start; i < ed.end; i++) origToOut[i] = out.length;
          if (needSpace) out += ' ';
          pos = ed.end;
        } else {
          const ch = raw[pos];
          if (
            (ch === ' ' || ch === '\t') &&
            (out.length === 0 || out[out.length - 1] === ' ' || out[out.length - 1] === '\n')
          ) {
            origToOut[pos] = out.length;
          } else {
            origToOut[pos] = out.length;
            out += ch;
          }
          pos++;
        }
      }
      origToOut[raw.length] = out.length;
      if (!keepTrailing) out = out.replace(/[ \t]+$/gm, '').replace(/[\r\n]+$/, '');
      for (let i = 0; i <= raw.length; i++) {
        if (origToOut[i] > out.length) origToOut[i] = out.length;
      }
      return { text: out, mapOffset: (idx) => origToOut[Math.max(0, Math.min(raw.length, idx))] };
    };
    const stripEnMarkers = (s, expectedCount = expectedZhCount, keepTrailing = false) => {
      if (typeof expectedCount === 'boolean') {
        keepTrailing = expectedCount;
        expectedCount = expectedZhCount;
      }
      return cleanEnWithMap(s, expectedCount, keepTrailing).text;
    };
    const wrap = (data) => {
      paragraphs.set(id, { el, data, nodes, text });
      if (wrapped || !Array.isArray(data?.tokens) || !data.tokens.length) return;
      wrapped = true;
      const sourceNodes = part ? cleanText(el).nodes : nodes;
      for (const token of [...data.tokens].sort((a, b) => b.s - a.s)) {
        const range = locate(
          sourceNodes,
          token.s + (part?.offset || 0),
          token.e + (part?.offset || 0)
        );
        if (!range) continue;
        try {
          const span = document.createElement('span');
          span.className = 'zhext-v5-token';
          span.dataset.tokenId = String(token.i);
          span.dataset.paragraphId = id;
          span.dataset.word = token.w;
          span.dataset.key = `${token.w}|${data.lexicon?.[token.w]?.pinyin || ''}`;
          range.surroundContents(span);
        } catch {}
      }
      applyWordStates();
    };
    let pendingAligned = null,
      alignSeen = false;
    const receivePartial = (m) => {
      if (
        request.cancelled ||
        stopped ||
        !el.isConnected ||
        m.hash !== hash ||
        typeof m.translation !== 'string'
      )
        return;
      if (m.type === 'PARAGRAPH_ALIGNED') {
        pendingAligned = m;
        if (shownTranslation === null && m.translation && m.translation !== '待确认') {
          shownTranslation = m.translation;
          shownFinalized = true;
        }
        return;
      }
      shownTranslation = m.translation;
      if (m.status === 'translated' || m.status === 'ok' || m.status === 'fallback')
        shownFinalized = true;
      const data = { tokens: [], lexicon: {}, ...m, translation: shownTranslation };
      wrap(data);
      stampTiming(hostEarly, { translatedAt: m.translatedAt || Date.now() });
      if (part?.parent) stampTiming(part.parent, { translatedAt: m.translatedAt || Date.now() });
      let line = hostEarly.shadowRoot.querySelector('.translation');
      if (!line) {
        line = document.createElement('span');
        line.className = 'translation';
        line.lang = 'en';
        if (line.setAttribute) {
          line.setAttribute('lang', 'en');
          line.setAttribute('aria-busy', 'true');
        }
        if (hostEarly.setAttribute) hostEarly.setAttribute('aria-busy', 'true');
        const st = hostEarly.shadowRoot.querySelector('.status');
        if (st && hostEarly.shadowRoot.insertBefore) hostEarly.shadowRoot.insertBefore(line, st);
        else hostEarly.shadowRoot.append(line);
      } else {
        if (line.setAttribute) line.setAttribute('aria-busy', 'true');
        if (hostEarly.setAttribute) hostEarly.setAttribute('aria-busy', 'true');
      }
      line.textContent = stripEnMarkers(shownTranslation, expectedZhCount, true);
      line.dataset.offline = 'false';
      line.dataset.partial = 'true';
      const paintedLen = shownTranslation.length;
      typeof recordTraceEvent === 'function' &&
        recordTraceEvent({
          event: 'partial_paint',
          paintedLen,
          docId,
          paragraphId: id,
          paragraphLen: text.length,
          hash: String(hash || '').slice(0, 8),
        });
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => {
          typeof recordTraceEvent === 'function' &&
            recordTraceEvent({
              event: 'paint_frame',
              paintedLen,
              docId,
              paragraphId: id,
              paragraphLen: text.length,
              hash: String(hash || '').slice(0, 8),
            });
        });
      }
      const status = hostEarly.shadowRoot.querySelector('.status');
      if (status) status.textContent = '';
      if (part) partStatus(part, '');
    };
    partialRequests.set(id, {
      hash,
      receive: receivePartial,
      cancel: () => {
        request.cancelled = true;
        shownTranslation = null;
        shownFinalized = false;
        const line = hostEarly.shadowRoot.querySelector('.translation');
        if (line) {
          line.textContent = '';
          line.dataset.partial = 'false';
          line.removeAttribute?.('aria-busy');
        }
        hostEarly.removeAttribute?.('aria-busy');
      },
    });
    let response = await requestParagraph(request, onWaiting, el);
    if (response?.data?.status === 'context_invalidated') {
      partialRequests.delete(id);
      queued.delete(el);
      setStatus('');
      const deadLine = hostEarly.shadowRoot?.querySelector?.('.translation');
      if (deadLine) {
        deadLine.textContent = '';
        deadLine.removeAttribute?.('aria-busy');
      }
      hostEarly.removeAttribute?.('aria-busy');
      return 'context_invalidated';
    }
    if (!stopped && response?.ok && response.data.partial) {
      const retry = await requestParagraph(request, onWaiting, el);
      if (retry?.ok && retry.data) {
        if (retry.data.translation && retry.data.translation !== '待确认') response = retry;
        else if (retry.data.status === 'offline' || retry.data.status === 'error')
          Object.assign(response.data, { status: retry.data.status, error: retry.data.error });
      } else if (retry?.error)
        Object.assign(response.data, { status: 'error', error: retry.error });
    }
    if (response?.ok && response.data?.status === 'cancelled') {
      partialRequests.delete(id);
      if (!stopped && el.isConnected) {
        setStatus(_t('status.queued', 'Queued…'));
        waiting.push({ el, part, run: (priority) => process(el, part, priority, id) });
        drain();
      }
      return 'cancelled';
    }
    queued.delete(el);
    if (stopped || !el.isConnected) return;
    if (!response?.ok) {
      partialRequests.delete(id);
      const hadStream = shownTranslation !== null;
      const streamResidual = shownTranslation
        ? stripEnMarkers(shownTranslation, expectedZhCount, false)
        : '';
      shownTranslation = null;
      shownFinalized = false;
      const line = hostEarly.shadowRoot.querySelector('.translation');
      if (line) {
        line.textContent = streamResidual;
        line.dataset.partial = 'false';
        line.dataset.offline = String(!streamResidual);
        if (line.removeAttribute) line.removeAttribute('aria-busy');
      }
      if (hostEarly.removeAttribute) hostEarly.removeAttribute('aria-busy');
      let retry = initialRetry.get(part || el);
      if (!retry) {
        let retryQueued = false;
        retry = async (automatic = false) => {
          if (!automatic) clearRecovery(part || el, true);
          if (retryQueued || stopped) return 'error';
          retryQueued = true;
          try {
            return await queueRetry(el, part, (priority) => process(el, part, priority, id));
          } finally {
            retryQueued = false;
          }
        };
        initialRetry.set(part || el, retry);
      }
      const isDailyCap =
        response?.error?.code === 'daily_cap' || response?.error?.code === 'quota_exhausted';
      const isOffline =
        response?.error?.code === 'proxy_unreachable' ||
        response?.error?.status === 'offline' ||
        response?.status === 'offline';
      const failText = isDailyCap
        ? _t('status.quotaDaily', "Today's free AI quota is used up. Resets at 00:00 UTC.")
        : isOffline
          ? _t(
              'status.proxyUnreachableLookupOk',
              'Cannot reach translation proxy · Word lookup still works'
            )
          : response?.error?.code === 'rate_limit' && response?.error?.message
            ? response.error.message
            : _t('status.translationFailedRetry', 'Translation failed. Please retry later.');
      setStatus(failText);
      if (hadStream && !isDailyCap) {
        const st = hostEarly.shadowRoot.querySelector('.status');
        let retryBtn = hostEarly.shadowRoot.querySelector('.retry');
        if (!retryBtn) {
          retryBtn = document.createElement('button');
          retryBtn.type = 'button';
          retryBtn.className = 'retry';
          retryBtn.textContent = _t('common.retry', 'Retry');
          if (st) st.append(' ', retryBtn);
          else hostEarly.shadowRoot.append(retryBtn);
        }
        retryBtn.disabled = false;
        retryBtn.addEventListener('click', async () => {
          if (retryBtn.disabled || stopped) return;
          recordTraceEvent({
            event: 'retry_click',
            docId,
            paragraphId: id,
            paragraphLen: text.length,
            hash,
          });
          retryBtn.disabled = true;
          retryBtn.textContent = _t('common.retrying', 'Retrying…');
          await retry();
        });
      }
      const failure = {
        status: isOffline ? 'offline' : 'error',
        error:
          response?.error?.code === 'message_disconnected'
            ? { code: 'message_disconnected', message: failText }
            : response?.error || { code: 'request_failed', message: failText },
      };
      proxyIssue(failure, retry);
      scheduleRecovery(part || el, failure, retry);
      return 'error';
    }
    processed.add(el);
    pendingRetry.delete(initialRetry.get(part || el));
    initialRetry.delete(part || el);
    const data = response.data;
    if (!['error', 'offline'].includes(data.status)) recovered(part || el, null);
    if (shownTranslation !== null) {
      if (['error', 'offline'].includes(data.status)) {
        const residual =
          data.translation && data.translation !== '待确认' ? data.translation : shownTranslation;
        shownTranslation = null;
        shownFinalized = false;
        data.translation = residual || '';
      } else if (shownFinalized || !data.translation || data.translation === '待确认') {
        data.translation = shownTranslation;
      } else {
        shownTranslation = data.translation;
        shownFinalized =
          data.status === 'translated' || data.status === 'ok' || data.status === 'fallback';
      }
    }
    wrap(data);
    const host =
      part?.host ||
      pendingHosts.get(el) ||
      statusHost(el, _t('status.translating', 'Translating…'));
    stampTiming(host, data);
    if (part?.parent) stampTiming(part.parent, data);
    const shadow = host.shadowRoot;
    shadow.replaceChildren();
    const css = document.createElement('style');
    css.textContent =
      ':host{display:block;margin:.3em 0 .8em;font:inherit;color:#555;position:relative;z-index:1}.translation{display:var(--zhext-translation-display,block);margin-top:2px;font:inherit;font-size:.95em;line-height:1.55;color:#555;text-align:left;padding:.1em .5em;border-left:2px solid rgba(120,120,120,.22);background:transparent;white-space:normal;overflow-wrap:anywhere}.translation-token{border-radius:4px;transition:background-color 220ms cubic-bezier(.22,1,.36,1),box-shadow 220ms cubic-bezier(.22,1,.36,1)}.translation-token.is-active{background:rgba(42,104,86,.20);box-shadow:0 0 0 1px rgba(42,104,86,.32)}@media (prefers-reduced-motion:reduce){.translation-token{transition:none}}.status{display:var(--zhext-translation-display,block);font:12px/1.5 system-ui;color:#74847a;margin:.2em 0 0 .5em}.translation[data-offline="true"]{display:none}.partial{color:#9a5b2e}.retry{font:12px system-ui;margin-left:.3em;padding:0 .5em;border:1px solid #8bb49c;border-radius:3px;background:#fff;color:#245648;cursor:pointer}.retry:disabled{opacity:.6;cursor:default}';
    shadow.append(css);
    const line = document.createElement('span');
    line.className = 'translation';
    line.lang = 'en';
    if (line.setAttribute) line.setAttribute('lang', 'en');
    const note = document.createElement('span');
    note.className = 'status';
    let refetching = false,
      refetchQueued = false;
    const render = () => {
      const errMsg =
        data.error?.code === 'rate_limit' && data.error?.message
          ? data.error.message
          : _t('status.translationFailedRetry', 'Translation failed. Please retry later.');
      if (part)
        partStatus(
          part,
          data.localAlignLabel ||
            (data.error?.code === 'daily_cap' || data.error?.code === 'quota_exhausted'
              ? _t('status.quotaDaily', "Today's free AI quota is used up. Resets at 00:00 UTC.")
              : data.status === 'align_failed' || data.error?.code === 'align_failed'
                ? _t('status.alignFailed', 'Alignment failed')
                : data.status === 'offline'
                  ? _t('status.proxyUnreachable', 'Cannot reach translation proxy')
                  : data.status === 'error' || data.status === 'waiting'
                    ? errMsg
                    : data.partial
                      ? _t('status.partialUntranslated', 'Partially translated')
                      : '')
        );
      line.replaceChildren();
      line.dataset.offline = String(!data.translation);
      const pairSentences = sentencePairsApi?.pairSentences;
      const pairByMarkers = sentencePairsApi?.pairByMarkers;
      const splitZhFn = sentencePairsApi?.splitZh;
      const splitEnFn = sentencePairsApi?.splitEn;
      const pairFn = typeof pairByMarkers === 'function' ? pairByMarkers : pairSentences;
      const hasApi = typeof pairFn === 'function';
      const rawEnText = String(data.translation || '');
      const hasBothTexts = Boolean(String(text || '').trim() && rawEnText.trim());
      const isWaitingOrPending = data.status === 'waiting' || data.translation === '待确认';
      let zhCount = expectedZhCount,
        enCount = null,
        splitZhOk = zhCount !== null,
        splitEnOk = false,
        pairThrew = false;
      if (hasApi) {
        if (!splitZhOk && typeof splitZhFn === 'function') {
          try {
            const z = splitZhFn(text, pairOpts);
            if (Array.isArray(z)) {
              zhCount = z.length;
              splitZhOk = true;
            }
          } catch {}
        }
        if (typeof splitEnFn === 'function') {
          try {
            const e = splitEnFn(rawEnText, pairOpts);
            if (Array.isArray(e)) {
              enCount = e.length;
              splitEnOk = true;
            }
          } catch {}
        }
      }
      let pairResult = { ok: false, pairs: [{ zh: text, en: rawEnText }] };
      if (hasApi && hasBothTexts && !isWaitingOrPending) {
        try {
          const res = pairFn(text, data.translation, pairOpts);
          if (res && typeof res === 'object') pairResult = res;
        } catch {
          pairThrew = true;
        }
      }
      const rawPrimaryMarkers = rawEnText.match(/【\s*\d+\s*】|\[\s*[Ss]\s*\d+\s*\]/g) || [];
      if (pairResult?.ok && Array.isArray(pairResult.pairs) && pairResult.pairs.length > 0) {
        enCount = pairResult.pairs.length;
        if (
          typeof splitEnFn === 'function' ||
          typeof sentencePairsApi?.parseEnByMarkers === 'function'
        )
          splitEnOk = true;
      } else if (
        pairResult?.fallbackReason === 'markers_out_of_order' &&
        rawPrimaryMarkers.length > 0
      ) {
        enCount = rawPrimaryMarkers.length;
      }
      let fallbackReason = null;
      if (!pairResult?.ok) {
        if (!hasApi) fallbackReason = 'api_missing';
        else if (!hasBothTexts) fallbackReason = 'empty';
        else if (isWaitingOrPending) fallbackReason = 'other';
        else if (
          pairThrew ||
          (typeof splitZhFn === 'function' && !splitZhOk) ||
          (typeof splitEnFn === 'function' && !splitEnOk)
        )
          fallbackReason = 'split_error';
        else if (zhCount === 0 || enCount === 0) fallbackReason = 'empty';
        else if (pairResult?.fallbackReason) fallbackReason = pairResult.fallbackReason;
        else if (zhCount !== null && enCount !== null && zhCount !== enCount)
          fallbackReason = 'count_mismatch';
        else fallbackReason = 'other';
      }
      line.className = 'translation';
      const hasRealTranslation = Boolean(data.translation && data.translation !== '待确认');
      line.dataset.offline = String(!hasRealTranslation);
      if (hasRealTranslation) {
        const cleaned = cleanEnWithMap(data.translation, zhCount || expectedZhCount, false);
        const displayEn = cleaned.text;
        line.dataset.offline = String(!displayEn);
        if (displayEn) {
          const tokById = new Map((data.tokens || []).map((t) => [String(t.i), t]));
          const sentEnWindows = [],
            sentZhRanges = [];
          if (pairResult.ok && Array.isArray(pairResult.pairs) && pairResult.pairs.length > 0) {
            let zhCur = 0,
              enCur = 0;
            for (const p of pairResult.pairs) {
              const zhHit = text.indexOf(p.zh, zhCur),
                zhS = zhHit >= 0 ? zhHit : zhCur,
                zhE = zhHit >= 0 ? zhHit + p.zh.length : zhCur;
              if (zhHit >= 0) zhCur = zhE;
              sentZhRanges.push([zhS, zhE]);
              const enHit = displayEn.indexOf(p.en, enCur),
                enS = enHit >= 0 ? enHit : enCur,
                enE = enHit >= 0 ? enHit + p.en.length : enCur;
              if (enHit >= 0) enCur = enE;
              sentEnWindows.push([enS, enE]);
            }
          }
          const ranges = [];
          const lowerDisplay = displayEn.toLowerCase();
          for (const link of data.links || []) {
            if (!link.e) continue;
            const wordLower = String(link.e).toLowerCase();
            let matched = false;
            if (
              Array.isArray(link.span) &&
              link.span.length === 2 &&
              Number.isFinite(link.span[0]) &&
              Number.isFinite(link.span[1])
            ) {
              const ms = cleaned.mapOffset(link.span[0]),
                me = cleaned.mapOffset(link.span[1]);
              if (me > ms && displayEn.slice(ms, me).toLowerCase() === wordLower) {
                ranges.push({
                  start: ms,
                  end: me,
                  id: String(link.t),
                  text: displayEn.slice(ms, me),
                });
                matched = true;
              } else if (displayEn.slice(link.span[0], link.span[1]).toLowerCase() === wordLower) {
                ranges.push({
                  start: link.span[0],
                  end: link.span[1],
                  id: String(link.t),
                  text: displayEn.slice(link.span[0], link.span[1]),
                });
                matched = true;
              }
            }
            if (!matched) {
              let searchStart = 0,
                searchEnd = displayEn.length;
              if (sentZhRanges.length) {
                const tok = tokById.get(String(link.t));
                if (tok && Number.isFinite(tok.s)) {
                  const sIdx = sentZhRanges.findIndex(([s, e]) => tok.s >= s && tok.s < e);
                  if (sIdx >= 0 && sentEnWindows[sIdx][1] > sentEnWindows[sIdx][0]) {
                    searchStart = sentEnWindows[sIdx][0];
                    searchEnd = sentEnWindows[sIdx][1];
                  }
                }
              }
              const at = lowerDisplay.slice(searchStart, searchEnd).indexOf(wordLower);
              if (at >= 0) {
                const absAt = searchStart + at;
                ranges.push({
                  start: absAt,
                  end: absAt + link.e.length,
                  id: String(link.t),
                  text: displayEn.slice(absAt, absAt + link.e.length),
                });
              } else if (searchStart > 0 || searchEnd < displayEn.length) {
                const fallbackAt = lowerDisplay.indexOf(wordLower);
                if (fallbackAt >= 0)
                  ranges.push({
                    start: fallbackAt,
                    end: fallbackAt + link.e.length,
                    id: String(link.t),
                    text: displayEn.slice(fallbackAt, fallbackAt + link.e.length),
                  });
              }
            }
          }
          ranges.sort((a, b) => a.start - b.start || b.end - a.end);
          let cursor = 0;
          for (const x of ranges) {
            if (x.start < cursor) continue;
            line.append(document.createTextNode(displayEn.slice(cursor, x.start)));
            const span = document.createElement('span');
            span.className = 'translation-token';
            span.dataset.tokenId = x.id;
            span.textContent = x.text;
            line.append(span);
            cursor = x.end;
          }
          line.append(document.createTextNode(displayEn.slice(cursor)));
        }
      }
      typeof recordTraceEvent === 'function' &&
        recordTraceEvent({
          event: 'final_paint',
          finalLen: (data.translation || '').length,
          pairOk: Boolean(pairResult?.ok),
          pairCount: Array.isArray(pairResult?.pairs) ? pairResult.pairs.length : 1,
          fallbackReason: pairResult?.ok ? null : fallbackReason,
          zhCount,
          enCount,
          splitZhOk,
          splitEnOk,
          docId,
          paragraphId: id,
          paragraphLen: text.length,
          hash: String(hash || '').slice(0, 8),
        });
      note.replaceChildren();
      const alignFailed = data.status === 'align_failed' || data.error?.code === 'align_failed';
      const dailyCap = data.error?.code === 'daily_cap' || data.error?.code === 'quota_exhausted';
      const isOffline = data.status === 'offline' || data.error?.code === 'proxy_unreachable';
      const isError = data.status === 'error';
      const isFallback = data.status === 'fallback' || data.translation === '待确认';
      const needsRetry =
        alignFailed ||
        isFallback ||
        (isError && !dailyCap) ||
        (isOffline && !dailyCap) ||
        (data.status === 'error' &&
          ['rate_limit', 'upstream_error'].includes(String(data.error?.code || '')));
      if (isError || isOffline || alignFailed) {
        typeof recordTraceEvent === 'function' &&
          recordTraceEvent({
            event: 'fail_ui',
            status: data.status,
            code: data.error?.code || null,
            docId,
            paragraphId: id,
            paragraphLen: text.length,
            hash: String(hash || '').slice(0, 8),
          });
      }
      note.textContent =
        data.localAlignLabel ||
        (dailyCap
          ? _t('status.quotaDaily', "Today's free AI quota is used up. Resets at 00:00 UTC.")
          : alignFailed
            ? _t('status.alignFailed', 'Alignment failed')
            : isOffline
              ? _t(
                  'status.proxyUnreachableLookupOk',
                  'Cannot reach translation proxy · Word lookup still works'
                )
              : isError
                ? errMsg
                : data.status === 'translated'
                  ? ''
                  : data.status === 'waiting'
                    ? data.error?.message ||
                      _t('status.translationUnavailable', 'Translation temporarily unavailable')
                    : isFallback
                      ? _t('status.translationPending', 'Translation pending')
                      : '');
      if (host.removeAttribute) host.removeAttribute('aria-busy');
      if (line.removeAttribute) line.removeAttribute('aria-busy');
      if (data.status === 'ok' || data.status === 'translated') {
        if (line.setAttribute) line.setAttribute('aria-live', 'polite');
      } else {
        if (line.removeAttribute) line.removeAttribute('aria-live');
      }
      if (needsRetry) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'retry';
        btn.textContent = _t('common.retry', 'Retry');
        btn.disabled = refetching || dailyCap;
        btn.addEventListener('click', async () => {
          typeof recordTraceEvent === 'function' &&
            recordTraceEvent({
              event: 'retry_click',
              docId,
              paragraphId: id,
              paragraphLen: text.length,
              hash: String(hash || '').slice(0, 8),
            });
          btn.disabled = true;
          btn.textContent = _t('common.retrying', 'Retrying…');
          await refetch(false, true);
        });
        note.append(' ', btn);
      } else if (data.partial) {
        const warn = document.createElement('span');
        warn.className = 'partial';
        warn.textContent = ` · ${_t('status.partialUntranslated', 'Partially translated')}`;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'retry';
        btn.textContent = _t('common.retry', 'Retry');
        btn.disabled = refetching;
        btn.addEventListener('click', async () => {
          typeof recordTraceEvent === 'function' &&
            recordTraceEvent({
              event: 'retry_click',
              docId,
              paragraphId: id,
              paragraphLen: text.length,
              hash: String(hash || '').slice(0, 8),
            });
          btn.disabled = true;
          btn.textContent = _t('common.retrying', 'Retrying…');
          await refetch(false, true);
        });
        note.append(warn, ' ', btn);
      }
    };
    const refetch = async (automatic = false, manualRetry = false) => {
      if (!automatic) {
        clearRecovery(part || el, true);
        if (data.status === 'align_failed' || data.error?.code === 'align_failed') {
          data.status = 'translated';
          data.alignmentReady = false;
          if (data.error?.code === 'align_failed') data.error = null;
        }
      }
      if (refetchQueued || refetching || stopped) return data.status;
      refetchQueued = true;
      let cancelled = false;
      try {
        const status = await queueRetry(el, part, (priority) => refetchNow(priority, manualRetry));
        cancelled = status === 'cancelled';
        return status;
      } finally {
        refetchQueued = false;
        if (cancelled && !stopped && el.isConnected) void refetch(true);
      }
    };
    const refetchNow = async (
      priority = inView(el) ? 'visible' : 'background',
      manualRetry = false
    ) => {
      if (refetching || stopped) return data.status;
      refetching = true;
      alignSeen = false;
      partialRequests.set(id, { hash, receive: receiveUpdate });
      const again = await requestParagraph(
        {
          type: 'PARAGRAPH_REQUEST',
          ...(Number.isFinite(docOrder) ? { docOrder } : {}),
          ...(manualRetry ? { manualRetry: true } : {}),
          priority,
          docId,
          paragraphId: id,
          hash,
          paragraph: text,
          password: !!document.querySelector('input[type="password"]'),
        },
        (waiting) => {
          Object.assign(data, { status: 'waiting', error: waiting.error });
          render();
        },
        el
      );
      if (stopped || !el.isConnected) {
        refetching = false;
        return 'stopped';
      }
      if (again?.ok && again.data?.status === 'cancelled') {
        refetching = false;
        return 'cancelled';
      }
      if (again?.ok && again.data) {
        const terminal =
          data.status === 'align_failed' ||
          data.error?.code === 'align_failed' ||
          data.error?.code === 'daily_cap' ||
          (data.status === 'ok' && data.alignmentReady);
        if (!terminal)
          Object.assign(data, {
            translation:
              shownTranslation === null
                ? again.data.translation || data.translation
                : shownTranslation,
            links: again.data.links || data.links,
            groups: again.data.groups || data.groups,
            partial: again.data.partial,
            missing: again.data.missing,
            status: again.data.status,
            error: again.data.error,
          });
        else if (
          shownTranslation === null &&
          again.data.translation &&
          again.data.translation !== '待确认'
        )
          data.translation = again.data.translation;
      } else if (again?.error) {
        if (
          !(data.status === 'ok' && data.alignmentReady) &&
          data.status !== 'align_failed' &&
          data.error?.code !== 'daily_cap'
        )
          Object.assign(data, { status: 'error', error: again.error });
      }
      refetching = false;
      if (alignSeen) {
        partialRequests.delete(id);
      } else {
        partialRequests.set(id, { hash, receive: receiveUpdate });
      }
      if (
        data.status === 'align_failed' ||
        data.error?.code === 'align_failed' ||
        data.error?.code === 'daily_cap'
      )
        partialRequests.delete(id);
      render();
      if (
        (data.status === 'offline' || data.status === 'error') &&
        data.error?.code !== 'daily_cap' &&
        data.error?.code !== 'align_failed'
      ) {
        proxyIssue(data, refetch);
        scheduleRecovery(part || el, data, refetch);
      } else if (
        !(
          data.status === 'error' &&
          (data.error?.code === 'daily_cap' || data.error?.code === 'align_failed')
        ) &&
        data.status !== 'align_failed'
      )
        recovered(part || el, refetch);
      return data.status;
    };
    const receiveUpdate = (m) => {
      if (stopped || !el.isConnected || m.hash !== hash) return;
      if (
        (data.error?.code === 'daily_cap' || data.error?.code === 'quota_exhausted') &&
        !(m.local || m.localAlignLabel)
      ) {
        alignSeen = true;
        partialRequests.delete(id);
        pendingPromotions.delete(request);
        return;
      }
      const translation = data.translation;
      Object.assign(data, m, { translation });
      stampTiming(host, m);
      if (part?.parent) stampTiming(part.parent, m);
      render();
      const terminalAlign =
        m.status === 'ok' ||
        m.status === 'align_failed' ||
        data.error?.code === 'align_failed' ||
        data.error?.code === 'daily_cap';
      if (
        (data.status === 'offline' || data.status === 'error') &&
        data.error?.code !== 'daily_cap' &&
        data.error?.code !== 'align_failed'
      ) {
        proxyIssue(data, refetch);
        scheduleRecovery(part || el, data, refetch);
      }
      if (terminalAlign) {
        alignSeen = true;
        partialRequests.delete(id);
        pendingPromotions.delete(request);
      }
    };
    partialRequests.set(id, { hash, receive: receiveUpdate });
    if (data.status !== 'translated') partialRequests.delete(id);
    if (pendingAligned && data.status === 'translated') {
      const early = pendingAligned;
      pendingAligned = null;
      receiveUpdate(early);
    } else pendingAligned = null;
    render();
    if (
      (data.status === 'offline' || data.status === 'error') &&
      data.error?.code !== 'daily_cap' &&
      data.error?.code !== 'align_failed'
    ) {
      proxyIssue(data, refetch);
      scheduleRecovery(part || el, data, refetch);
    } else if (
      data.status === 'error' &&
      (data.error?.code === 'daily_cap' || data.error?.code === 'align_failed')
    ) {
      /* terminal: message in note, no auto-recovery banner */
    } else recovered(part || el, refetch);
    shadow.append(line, note);
    line.addEventListener('pointerover', (e) => {
      const x = e.target.closest?.('.translation-token');
      if (!x) return;
      line
        .querySelectorAll('.translation-token.is-active')
        .forEach((y) => y.classList.remove('is-active'));
      x.classList.add('is-active');
      const grp = (data.groups || []).find((g) => g.t?.includes(x.dataset.tokenId));
      const rawIds = grp?.t || [x.dataset.tokenId];
      active(rawIds.length ? rawIds : [x.dataset.tokenId], id);
    });
    line.addEventListener('pointerout', (e) => {
      if (e.target.closest?.('.translation-token'))
        line
          .querySelectorAll('.translation-token.is-active')
          .forEach((y) => y.classList.remove('is-active'));
    });
    if (!part) el.append(host);
    return data.status;
  }
  async function digest(text) {
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return [...new Uint8Array(bytes)].map((x) => x.toString(16).padStart(2, '0')).join('');
  }
  function active(ids, pid) {
    document
      .querySelectorAll('.zhext-v5-token.is-active')
      .forEach((e) => e.classList.remove('is-active'));
    const scope = pid ? `[data-paragraph-id="${CSS.escape(pid)}"]` : '';
    for (const id of Array.isArray(ids) ? ids : ids ? [ids] : [])
      document
        .querySelectorAll(`.zhext-v5-token${scope}[data-token-id="${CSS.escape(String(id))}"]`)
        .forEach((e) => e.classList.add('is-active'));
  }
  document.addEventListener(
    'pointerover',
    (e) => {
      const raw = e.composedPath?.()[0] || e.target;
      const t = raw?.closest?.('.zhext-v5-token');
      if (!t) return;
      const p = paragraphs.get(t.dataset.paragraphId),
        token = p?.data.tokens.find((x) => String(x.i) === t.dataset.tokenId),
        group = (p?.data.groups || []).find((g) => g.t?.includes(t.dataset.tokenId));
      const ids = group?.t || [t.dataset.tokenId];
      active(ids, t.dataset.paragraphId);
      chrome.runtime
        .sendMessage({ type: 'PANEL_HOVER', paragraphId: t.dataset.paragraphId, tokenIds: ids })
        .catch(() => {});
    },
    { signal: eventController.signal }
  );
  document.addEventListener(
    'pointerout',
    (e) => {
      const raw = e.composedPath?.()[0] || e.target;
      if (raw?.closest?.('.zhext-v5-token')) active(null);
    },
    { signal: eventController.signal }
  );
  const emitClick = (paragraphId, token, lexicon) => {
    window.__zhextBall?.close();
    if (typeof document !== 'undefined' && typeof document.querySelectorAll === 'function') {
      document
        .querySelectorAll('.zhext-v5-token.is-selected,.zhext-v5-token.is-revealing')
        .forEach((n) => n.classList?.remove('is-selected', 'is-revealing'));
      if (paragraphId && token?.i != null && typeof CSS !== 'undefined' && CSS.escape) {
        const sel = `.zhext-v5-token[data-paragraph-id="${CSS.escape(String(paragraphId))}"][data-token-id="${CSS.escape(String(token.i))}"]`;
        document.querySelectorAll(sel).forEach((n) => {
          void n.offsetWidth;
          n.classList?.add('is-selected', 'is-revealing');
        });
      }
    }
    const rec = paragraphs.get(paragraphId);
    const snap = rec?.data || {};
    const tid = String(token.i);
    const g = (snap.groups || []).find((x) => x.t?.includes(tid) || x.t?.includes(String(tid)));
    const zh = g
      ? g.t.map((id) => snap.tokens?.find((tok) => String(tok.i) === String(id))?.w || '').join('')
      : '';
    const group = zh && typeof g.e === 'string' ? { zhText: zh, enText: g.e } : null;
    chrome.runtime
      .sendMessage({
        type: 'WORD_CLICK',
        docId,
        paragraphId,
        token,
        lexicon,
        hash: snap.hash,
        paragraph: rec?.text || snap.paragraph || '',
        translation: snap.translation || '',
        status: snap.status || '',
        alignmentReady: snap.alignmentReady === true,
        partial: Boolean(snap.partial),
        links: Array.isArray(snap.links) ? snap.links : [],
        group,
      })
      .catch(() => {});
  };
  document.addEventListener(
    'click',
    (e) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const raw = e.composedPath?.()[0] || e.target;
      const t = raw?.closest?.('.zhext-v5-token');
      if (t) {
        const p = paragraphs.get(t.dataset.paragraphId),
          token = p?.data.tokens.find((x) => String(x.i) === t.dataset.tokenId);
        if (!token) return;
        e.preventDefault();
        emitClick(t.dataset.paragraphId, token, p.data.lexicon[token.w]);
        return;
      } // Caret fallback for unwrapped Han in a processed paragraph (daily_cap / locate miss).
      if (owned(e.target) || e.target.closest?.('[data-zhext-owned]')) return;
      let el = e.target;
      if (el?.nodeType === 3) el = el.parentElement;
      el = el?.closest?.('p,li,dd,blockquote,h1,h2,h3,h4,h5,h6,td,th,div');
      if (!el || owned(el) || el.closest?.('[data-zhext-owned]')) return;
      const entry = [...paragraphs.entries()].find(
        ([, rec]) => rec.el === el || rec.el.contains(e.target)
      );
      if (!entry) return;
      const [paragraphId, rec] = entry;
      const pos = offsetInClean(rec.el, e.clientX, e.clientY);
      if (!pos) return;
      const token = tokenAt(rec, pos.at);
      if (!token) return;
      e.preventDefault();
      emitClick(paragraphId, token, rec.data.lexicon?.[token.w]);
    },
    { signal: eventController.signal }
  );
  const hasVisiblePasswordInput = () => {
    const inputs =
      typeof document.querySelectorAll === 'function'
        ? document.querySelectorAll('input[type="password"]')
        : [document.querySelector?.('input[type="password"]')].filter(Boolean);
    for (const el of inputs) {
      if (el.closest?.('[hidden],[aria-hidden="true"],template')) continue;
      if (typeof getComputedStyle === 'function') {
        const cs = getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') continue;
      }
      if (typeof el.getBoundingClientRect === 'function') {
        const r = el.getBoundingClientRect();
        if (r.width === 0 && r.height === 0) continue;
      }
      return true;
    }
    return false;
  };
  const mo = new MutationObserver((records) => {
    if (hasVisiblePasswordInput()) {
      stop();
      return;
    }
    if (location.origin + location.pathname !== sitePath) {
      stop();
      chrome.runtime
        .sendMessage({ type: 'STOP', docId })
        .finally(() => chrome.runtime.sendMessage({ type: 'START_BOOTSTRAP' }))
        .catch(() => {});
      return;
    }
    if (
      records.every(
        (r) =>
          owned(r.target) ||
          r.target.closest?.('.zhext-v5-token') ||
          [...r.addedNodes, ...r.removedNodes].every(
            (n) => n.nodeType === 1 && (owned(n) || n.classList?.contains('zhext-v5-token'))
          )
      )
    )
      return;
    if (!scanTimer)
      scanTimer = setTimeout(() => {
        scanTimer = 0;
        observe();
      }, 650);
  });
  function stop() {
    if (stopped) return;
    stopped = true;
    if (typeof bilingualGeneration !== 'undefined') bilingualGeneration++;
    chrome.runtime.sendMessage({ type: 'STOP', docId }).catch(() => {});
    typeof recordTraceEvent === 'function' && recordTraceEvent({ event: 'stop', docId });
    window.__zhextBall?.destroy();
    window.__zhextBootstrap = false;
    window.__zhextContent = false;
    eventController.abort();
    clearTimeout(scanTimer);
    clearTimeout(promotionTimer);
    if (typeof viewportSnapshotTimer !== 'undefined' && viewportSnapshotTimer !== null) {
      clearTimeout(viewportSnapshotTimer);
      viewportSnapshotTimer = null;
    }
    clearTimeout(waiting._drainWake);
    waiting._drainWake = null;
    pendingPromotions.clear();
    partialRequests.clear();
    ioRef?.disconnect();
    viewportRef.disconnect();
    pendingRetry.clear();
    for (const timer of recoveryTimers) clearTimeout(timer);
    recoveryTimers.clear();
    for (const [timer, resolve] of retryWaits) {
      clearTimeout(timer);
      resolve();
    }
    retryWaits.clear();
    for (const job of waiting) job.resolve?.('stopped');
    waiting.length = 0;
    chrome.storage.onChanged.removeListener(onStorageChange);
    chrome.runtime.onMessage.removeListener(onRuntimeMessage);
    mo.disconnect();
    document
      .querySelectorAll('.zhext-v5-token')
      .forEach((e) => e.replaceWith(document.createTextNode(e.textContent)));
    document.querySelectorAll('[data-zhext-owned]').forEach((e) => e.remove());
  }
  mo.observe(document.documentElement, { childList: true, subtree: true });
  observe();
  if (typeof window !== 'undefined' && window.addEventListener) {
    window.addEventListener('beforeunload', stop, { signal: eventController.signal });
    window.addEventListener('pagehide', stop, { signal: eventController.signal });
  }
  function syncBilingualChrome(on) {
    const visit = (node) => {
      if (!node?.shadowRoot) return;
      const status = node.shadowRoot.querySelector?.('.status');
      const line = node.shadowRoot.querySelector?.('.translation');
      if (!on) {
        node.removeAttribute?.('aria-busy');
        line?.removeAttribute?.('aria-busy');
        const translatingLabel =
          typeof globalThis !== 'undefined' && typeof globalThis.ZX_I18N?.t === 'function'
            ? globalThis.ZX_I18N.t('status.translating')
            : 'Translating…';
        const queuedLabel =
          typeof globalThis !== 'undefined' && typeof globalThis.ZX_I18N?.t === 'function'
            ? globalThis.ZX_I18N.t('status.queued')
            : 'Queued…';
        if (
          status &&
          (status.textContent === translatingLabel ||
            status.textContent === queuedLabel ||
            status.textContent === '翻译中…' ||
            status.textContent === '排队中…')
        )
          status.textContent = '';
        if (line?.style) line.style.display = 'none';
        if (status?.style) status.style.display = 'none';
      } else {
        if (line?.style && line.style.display === 'none') line.style.display = '';
        if (status?.style && status.style.display === 'none') status.style.display = '';
      }
      for (const child of node.shadowRoot.children || []) if (child?.shadowRoot) visit(child);
    };
    document.querySelectorAll('[data-zhext-owned]').forEach(visit);
  }
  function applyWordStates() {
    document.querySelectorAll('.zhext-v5-token').forEach((e) => {
      e.dataset.wordState = wordStates[e.dataset.key]?.state || '';
    });
  }
  function onStorageChange(changes, area) {
    if (area !== 'local') return;
    if (changes['v5.bilingualOn']) {
      const on = changes['v5.bilingualOn'].newValue !== false;
      if (document.documentElement) {
        document.documentElement.dataset.zhextBilingual = on ? 'on' : 'off';
        document.documentElement.style.setProperty(
          '--zhext-translation-display',
          on ? 'block' : 'none'
        );
      }
      if (!on) {
        if (typeof bilingualGeneration !== 'undefined') bilingualGeneration++;
        for (const request of activeParagraphRequests) request.cancelled = true;
        for (const pending of partialRequests.values()) pending.cancel?.();
        partialRequests.clear();
        pendingPromotions.clear();
        for (const timer of recoveryTimers) clearTimeout(timer);
        recoveryTimers.clear();
        for (const [timer, resolve] of retryWaits) {
          clearTimeout(timer);
          resolve();
        }
        retryWaits.clear();
        pendingRetry.clear();
        syncBilingualChrome(false);
      }
      if (on) {
        syncBilingualChrome(true);
        lastViewportSig = null;
        scheduleViewportSnapshot(true);
        ensureNearViewportQueued();
        drain();
      }
    }
    if (changes.debugTiming) debugTiming = changes.debugTiming.newValue === true;
    if (changes['v5.wordStates']) {
      wordStates = changes['v5.wordStates'].newValue || {};
      applyWordStates();
    }
  }
  function onRuntimeMessage(m) {
    if ((m.type === 'PARAGRAPH_PARTIAL' || m.type === 'PARAGRAPH_ALIGNED') && m.docId === docId) {
      partialRequests.get(m.paragraphId)?.receive(m);
      return;
    }
    if (m.type === 'RESYNC_CONTENT') {
      lastViewportSig = null;
      scheduleViewportSnapshot(true);
      ensureNearViewportQueued();
      drain();
      return;
    }
    if (m.type === 'PANEL_HOVER' && m.tokenIds) active(m.tokenIds, m.paragraphId);
    if (m.type === 'STOP' && (!m.docId || m.docId === docId)) stop();
  }
  chrome.storage.onChanged.addListener(onStorageChange);
  chrome.runtime.onMessage.addListener(onRuntimeMessage);
  void (async () => {
    const got = await chrome.storage.local.get({ 'v5.wordStates': {}, 'v5.bilingualOn': true });
    wordStates = got['v5.wordStates'] || {};
    applyWordStates();
    if (got['v5.bilingualOn'] === false && document.documentElement) {
      document.documentElement.dataset.zhextBilingual = 'off';
      document.documentElement.style.setProperty('--zhext-translation-display', 'none');
    }
  })().catch(() => {});
})();
