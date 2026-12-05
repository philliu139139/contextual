// E2E: translate OK → align-only daily_cap (429 + Retry-After 3600).
// Default OFF → card shows only 「部分未译」+重试 (no local). Explicit true → 「本地对齐（参考）」.
// must NOT freeze the align window, and the side panel card must show label + EN (not only quota).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';

function fakeNode(tag = 'div') {
  const n = {
    tagName: tag, className: '', textContent: '', children: [], style: {}, dataset: {}, attributes: {},
    shadowRoot: null, hidden: false, disabled: false, type: '', title: '',
    attachShadow() { this.shadowRoot = fakeNode('shadow'); return this.shadowRoot; },
    append(...items) { for (const i of items) { this.children.push(i); if (typeof i === 'string') this.textContent += i; else if (i?.textContent) this.textContent += i.textContent; } },
    replaceChildren(...items) { this.children = [...items]; this.textContent = items.map((i) => (typeof i === 'string' ? i : i?.textContent || '')).join(''); },
    querySelector(sel) {
      if (sel === '.card-expanded-area' || sel === '.expanded-area') {
        const walk = (x) => {
          for (const c of x.children || []) {
            if (String(c.className || '').split(/\s+/).includes('card-expanded-area') || String(c.className || '').split(/\s+/).includes('expanded-area')) return c;
            const h = walk(c);
            if (h) return h;
          }
          return null;
        };
        return walk(this);
      }
      if (sel === '.status') return this.children.find((c) => c.className === 'status') || null;
      if (sel === '.translation') return this.children.find((c) => c.className === 'translation') || null;
      if (sel === '.local-align-label') return this.children.find((c) => c.className === 'local-align-label') || null;
      if (sel === '.sentence-en') return this.children.find((c) => c.className === 'sentence-en') || null;
      if (sel?.startsWith?.('.')) return this.children.find((c) => c.className === sel.slice(1)) || null;
      if (sel?.startsWith?.('#')) return null;
      return null;
    },
    querySelectorAll(sel) {
      if (sel?.startsWith?.('.')) return this.children.filter((c) => c.className === sel.slice(1));
      return [];
    },
    addEventListener() {}, setAttribute(k, v) { this.attributes[k] = v; },
    closest() { return null; },
  };
  n.classList = {
    add(...cls) {
      const set = new Set(String(n.className || '').split(/\s+/).filter(Boolean));
      cls.forEach((c) => set.add(c));
      n.className = [...set].join(' ');
    },
    remove(...cls) {
      const set = new Set(String(n.className || '').split(/\s+/).filter(Boolean));
      cls.forEach((c) => set.delete(c));
      n.className = [...set].join(' ');
    },
    contains(c) {
      return String(n.className || '').split(/\s+/).filter(Boolean).includes(c);
    },
    toggle(c, force) {
      const set = new Set(String(n.className || '').split(/\s+/).filter(Boolean));
      const has = set.has(c);
      const shouldHave = force !== undefined ? Boolean(force) : !has;
      if (shouldHave) set.add(c); else set.delete(c);
      n.className = [...set].join(' ');
      return shouldHave;
    },
  };
  return n;
}

function makeBg(opts = {}) {
  const listeners = {}, session = {};
  const localStore = {
    localAlignOnly: false,
    proxyUrl: 'http://127.0.0.1:8787', excludedHosts: [],
  };
  if (!opts.omitFallbackKey && opts.localAlignFallback !== undefined) localStore.localAlignFallback = opts.localAlignFallback;
  const translation = opts.translation || "In the Tang dynasty, Lu Yu's Classic of Tea also records tea culture.";
  const event = (n) => ({ addListener: (f) => { listeners[n] = f; } });
  const tabMessages = [];
  let alignCalls = 0, alignPausedReads = [];
  const chrome = {
    runtime: {
      getURL: (p) => 'chrome-extension://test/' + p,
      onMessage: event('message'), onInstalled: event('installed'),
      sendMessage: async (m) => { tabMessages.push({ via: 'runtime', m }); },
      openOptionsPage: async () => {},
    },
    storage: {
      session: {
        get: async (k) => (typeof k === 'string' ? { [k]: session[k] } : {}),
        set: async (v) => Object.assign(session, structuredClone(v)),
        remove: async (k) => { delete session[k]; },
      },
      local: {
        get: async (defaults) => {
          if (typeof defaults === 'string') return { [defaults]: localStore[defaults] };
          const out = { ...defaults };
          for (const k of Object.keys(defaults || {})) if (k in localStore) out[k] = localStore[k];
          return out;
        },
        set: async (v) => Object.assign(localStore, v),
      },
      onChanged: event('storage'),
    },
    action: { onClicked: event('action') },
    sidePanel: { setOptions: async () => {}, open: async () => {} },
    tabs: {
      onRemoved: event('removed'), onUpdated: event('updated'),
      query: async () => [], create: async () => {},
      sendMessage: async (tabId, m) => { tabMessages.push({ via: 'tabs', tabId, m }); },
    },
    scripting: { executeScript: async () => {} },
  };
  const dict = {
    陸: [1, 100, ['lu4', 'Lu', '']], 羽: [1, 100, ['yu3', 'feather', '']],
    茶: [1, 100, ['cha2', 'tea', '']], 經: [1, 100, ['jing1', 'classic', '']],
    亦: [1, 50, ['yi4', 'also', '']], 記: [1, 50, ['ji4', 'record', '']],
    載: [1, 50, ['zai3', 'record', '']], 的: [1, 10, ['de5', 'of', '']],
    唐: [1, 50, ['tang2', 'Tang', '']], 代: [1, 50, ['dai4', 'era', '']],
    時: [1, 50, ['shi2', 'time', '']], 期: [1, 50, ['qi1', 'period', '']],
    人民: [1, 100, ['ren2 min2', 'the people', '']], 军队: [1, 100, ['jun1 dui4', 'army', '']],
    了: [1, 10, ['le5', 'completed action marker', '']], 于: [1, 10, ['yu2', 'in', '']],
    是: [1, 50, ['shi4', 'is', '']], 喝: [1, 50, ['he1', 'drink', '']],
    已: [1, 50, ['yi3', 'already', '']], 成: [1, 50, ['cheng2', 'become', '']],
    一: [1, 50, ['yi1', 'one', '']], 种: [1, 50, ['zhong3', 'kind', '']],
    文: [1, 50, ['wen2', 'culture', '']], 化: [1, 50, ['hua4', 'culture', '']],
  };
  const ctx = vm.createContext({
    chrome,
    importScripts: (...paths) => {
      for (const path of paths) vm.runInContext(fs.readFileSync(new URL('../' + path, import.meta.url), 'utf8'), ctx);
    },
    crypto: webcrypto, URL, Intl, console, setTimeout, clearTimeout, setInterval, clearInterval,
    AbortSignal, AbortController,
    fetch: async (url) => {
      const u = String(url);
      if (u.includes('zh-dict.json')||u.includes('zh-trad-index.json')||u.includes('zh-extra.json')||u.includes('zh-trad-index.json')) return { ok: true, json: async () => dict };
      if (u.includes('zh-extra.json')) return { ok: true, json: async () => ({}) };
      if (u.includes('/v1/translate')) {
        return { ok: true, status: 200, headers: { get: () => null },
          json: async () => ({ translation, links: [], groups: [] }) };
      }
      if (u.includes('/v1/align')) {
        alignCalls++;
        // Exact FAULT_ALIGN_QUOTA shape from local-proxy (Retry-After: 3600).
        return {
          ok: false, status: 429,
          headers: { get: (h) => (h === 'Retry-After' ? '3600' : null) },
          json: async () => ({ code: 'daily_cap', message: '今日公共免费额度已用完', resetAt: '2099-01-01T00:00:00.000Z' }),
        };
      }
      return { ok: true, json: async () => ({}) };
    },
  });
  vm.runInContext(fs.readFileSync(new URL('../background.js', import.meta.url), 'utf8'), ctx);
  // Hook alignPausedUntil reads after load
  const send = (m, sender = { tab: { id: 7 }, frameId: 0, url: 'https://zh.wikipedia.org/wiki/茶' }) =>
    new Promise((r) => listeners.message(m, sender, r));
  const tick = async (n = 20) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };
  const readPaused = () => vm.runInContext('alignPausedUntil', ctx);
  return { send, tick, tabMessages, getAlignCalls: () => alignCalls, readPaused, listeners, ctx };
}

function statusText(shadow) {
  return shadow.querySelector('.status')?.textContent || '';
}

let failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('PASS', name); }
  catch (e) { failed++; console.log('FAIL', name, e.stack || e.message); }
}

await test('bg+content: align-only daily_cap paints 本地对齐（参考）; no 3600s align freeze', async () => {
  const h = makeBg({ localAlignFallback: true });
  h.listeners.storage?.({ localAlignFallback: { newValue: true } }, 'local');

  // Content harness (same slice as daily-cap-sticky / refetch tests).
  const source = fs.readFileSync(new URL('../content.js', import.meta.url), 'utf8');
  const processCode = source.slice(source.indexOf(' async function process('), source.indexOf(' async function digest('));
  const listenerCode = source.slice(
    source.indexOf('function onRuntimeMessage('),
    source.indexOf('chrome.storage.onChanged.addListener(onStorageChange)')
  );
  const shadow = fakeNode('shadow');
  const host = { shadowRoot: shadow, dataset: {}, isConnected: true };
  const el = { isConnected: true, append() {} };
  let contentListeners = [];
  const contentCtx = vm.createContext({
    wordStates: {},
    applyWordStates() {},
    docId: 'doc', stopped: false,
    partialRequests: new Map(), pendingPromotions: new Map(), pendingAligns: new Map(),
    paragraphs: new Map(), pendingHosts: new Map([[el, host]]),
    queued: new Set(), processed: new Set(), initialRetry: new Map(), pendingRetry: new Set(),
    crypto: { randomUUID: () => 'p1' }, digest: async () => 'h1',
    inView: () => true, eligible: () => true, statusHost: () => host,
    stampTiming() {}, clearRecovery() {}, scheduleRecovery() {}, proxyIssue() {}, partStatus() {},
    queueRetry: async (_e, _p, run) => run('visible'),
    cleanText: () => ({ text: '陸羽《茶經》亦記載唐代時期', nodes: [] }),
    document: { querySelector: () => null, createElement: fakeNode, createTextNode: (t) => ({ textContent: t, nodeType: 3 }), addEventListener() {} },
    eventController: { signal: undefined }, locate: () => null, wrap() {}, recovered() {}, active() {}, stop() {},
    requestParagraph: async (request) => {
      const reply = await h.send({
        type: 'PARAGRAPH_REQUEST', priority: 'visible',
        docId: 'doc', paragraphId: request.paragraphId, hash: request.hash,
        paragraph: '陸羽《茶經》亦記載唐代時期喝茶已成一種文化。',
      });
      // Forward any ALIGNED that already raced in.
      return reply;
    },
    chrome: { runtime: { sendMessage: async () => {}, onMessage: { addListener(f) { contentListeners.push(f); }, removeListener() {} } } },
    el,
  });
  vm.runInContext(processCode + listenerCode, contentCtx);

  await vm.runInContext('process(el)', contentCtx);
  // Option A: translated page note stays empty (no 「还没好」) until a word click owns align.
  assert.doesNotMatch(statusText(shadow), /Not ready yet/, 'precondition: translated must not hang 还没好');

  // Click-owned align: start completeAlignment via WORD_CLICK, then forward ALIGNED to content.
  const before = await h.send({ type: 'GET_PANEL_STATE', tabId: 7 }, { url: 'chrome-extension://test/side_panel.html' });
  const beforePara = before.doc?.paragraphs?.p1 || Object.values(before.doc?.paragraphs || {})[0];
  assert.ok(beforePara?.translation, 'expected translation before click: ' + JSON.stringify(beforePara));
  const clickTok = (beforePara.tokens || []).find((x) => /\p{Script=Han}/u.test(x.w)) || { w: '茶', i: 0 };
  const clickPid = beforePara.paragraphId || Object.keys(before.doc.paragraphs)[0];
  await h.send({ type: 'WORD_CLICK', docId: 'doc', paragraphId: clickPid, token: { w: clickTok.w, i: clickTok.i } });

  let aligned = null;
  for (let i = 0; i < 120; i++) {
    await h.tick(5);
    aligned = h.tabMessages.find((x) => x.m?.type === 'PARAGRAPH_ALIGNED');
    if (aligned) break;
  }
  assert.ok(aligned, 'background must notify PARAGRAPH_ALIGNED');
  assert.equal(aligned.m.local, true, JSON.stringify(aligned.m));
  assert.equal(aligned.m.localAlignLabel, 'Local alignment (reference)');
  assert.equal(aligned.m.error?.code, 'daily_cap');

  // Align-only daily_cap must NOT arm the hour-long rate-limit pause (Retry-After: 3600).
  const paused = h.readPaused();
  assert.ok(paused <= Date.now() + 5000, `alignPausedUntil must not be ~3600s ahead, got delta=${paused - Date.now()}`);

  vm.runInContext('onRuntimeMessage', contentCtx)({ ...aligned.m, docId: 'doc' });
  assert.match(statusText(shadow), /Local alignment \(reference\)/);
  assert.doesNotMatch(statusText(shadow), /Not ready yet/);
});

await test('side_panel: local fallback card shows label + EN, not quota-only sentence', async () => {
  const source = fs.readFileSync(new URL('../side_panel.js', import.meta.url), 'utf8');
  // Guard: AI + local cards both render .sentence-en (showLocal no longer gates AI-ok).
  assert.match(source, /localAlignLabel/, 'side_panel must special-case local align cards');
  assert.match(source, /sentence-en/, 'side_panel must render EN sentence for local cards');
  assert.match(source, /pendingSpecial/, 'pending 还没好/失败/quota must not block real EN');

  const nodes = new Map();
  const element = () => {
    const n = fakeNode();
    n.replaceChildren = function (...items) { this.children = items; this.textContent = ''; };
    return n;
  };
  const $ = (s) => { if (!nodes.has(s)) nodes.set(s, element()); return nodes.get(s); };
  const listeners = {};
  const event = (name) => ({ addListener: (f) => { listeners[name] = f; } });
  const chrome = {
    runtime: {
      getURL: (p) => 'chrome-extension://test/' + p,
      sendMessage: async () => ({ ok: true, doc: null, states: {} }),
      onMessage: event('message'),
    },
    tabs: { query: async () => [{ id: 1, url: 'https://zh.wikipedia.org/wiki/茶', status: 'complete' }], onActivated: event('activated'), onUpdated: event('updated') },
    storage: {
      local: { get: async (d) => ({ ...(typeof d === 'object' && d ? d : {}), 'v5.bilingualOn': true }) },
      onChanged: event('storage'),
    },
  };
  const ctx = vm.createContext({
    chrome, location: { search: '?tabId=1' }, URLSearchParams,
    document: { querySelector: $, querySelectorAll: () => [], createElement: () => element() },
    fetch: async () => ({ ok: true, json: async () => ({}) }),
    console, setTimeout, clearTimeout, setImmediate, CSS: { escape: (s) => s },
  });
  vm.runInContext(fs.readFileSync(new URL('../lib/panel-helpers.js', import.meta.url), 'utf8'), ctx); vm.runInContext(fs.readFileSync(new URL('../lib/dom-extract.js', import.meta.url), 'utf8'), ctx); vm.runInContext(source, ctx);
  // Drive PANEL_WORD with a local-fallback item (as WORD_CLICK would emit).
  listeners.message({
    type: 'PANEL_WORD', tabId: 1,
    item: {
      word: '唐代', tokenId: '0', lexicon: { pinyin: 'tang2 dai4', gloss: 'Tang dynasty' },
      paragraphId: 'p1',
      sentenceZh: '陸羽《茶經》亦記載',
      sentenceEn: "In the Tang dynasty, Lu Yu's Classic of Tea also records tea culture.",
      dailyCap: true, local: true, localAlignLabel: 'Local alignment (reference)',
    },
  });
  const card = $('#display-word-list')?.querySelector?.('.card-expanded-area') || $('.card-expanded-area');
  assert.ok(card, 'card rendered');
  const texts = [];
  const walk = (n) => { if (!n) return; if (n.textContent) texts.push(n.textContent); for (const c of n.children || []) walk(c); };
  walk(card);
  const blob = texts.join('\n');
  assert.match(blob, /Local alignment \(reference\)/);
  assert.match(blob, /Tang dynasty/);
  // Must not collapse the sentence area to quota-only when local is set.
  assert.ok(!/^今天的 AI 额度用完了/.test(blob.split('\n').find((t) => t.includes('额度') || t.includes('Tang')) || ''), blob);
});



await test('side panel: 的 (unlinked) PANEL_WORD must NOT show 本地对齐（参考）', async () => {
  const source = fs.readFileSync(new URL('../side_panel.js', import.meta.url), 'utf8');
  const nodes = new Map();
  const element = () => {
    const n = fakeNode();
    n.replaceChildren = function (...items) { this.children = items; this.textContent = ''; };
    return n;
  };
  const $ = (s) => { if (!nodes.has(s)) nodes.set(s, element()); return nodes.get(s); };
  const listeners = {};
  const event = (name) => ({ addListener: (f) => { listeners[name] = f; } });
  const chrome = {
    runtime: {
      getURL: (p) => 'chrome-extension://test/' + p,
      sendMessage: async () => ({ ok: true, doc: null, states: {} }),
      onMessage: event('message'),
    },
    tabs: { query: async () => [{ id: 1, url: 'https://zh.wikipedia.org/wiki/茶', status: 'complete' }], onActivated: event('activated'), onUpdated: event('updated') },
    storage: {
      local: { get: async (d) => ({ ...(typeof d === 'object' && d ? d : {}), 'v5.bilingualOn': true }) },
      onChanged: event('storage'),
    },
  };
  const ctx = vm.createContext({
    chrome, location: { search: '?tabId=1' }, URLSearchParams,
    document: { querySelector: $, querySelectorAll: () => [], createElement: () => element() },
    fetch: async () => ({ ok: true, json: async () => ({}) }),
    console, setTimeout, clearTimeout, setImmediate, CSS: { escape: (s) => s },
  });
  vm.runInContext(fs.readFileSync(new URL('../lib/panel-helpers.js', import.meta.url), 'utf8'), ctx); vm.runInContext(fs.readFileSync(new URL('../lib/dom-extract.js', import.meta.url), 'utf8'), ctx); vm.runInContext(source, ctx);
  listeners.message({
    type: 'PANEL_WORD', tabId: 1,
    item: {
      word: '的', tokenId: '1', lexicon: { pinyin: 'de5', gloss: 'of' },
      paragraphId: 'p1',
      sentenceZh: '人民的军队。',
      sentenceEn: "the people's army",
      dailyCap: true, local: true, localAlignLabel: '',
    },
  });
  const card = $('#display-word-list')?.querySelector?.('.card-expanded-area') || $('.card-expanded-area');
  assert.ok(card, 'card rendered');
  const texts = [];
  const walk = (n) => { if (!n) return; if (n.textContent) texts.push(n.textContent); for (const c of n.children || []) walk(c); };
  walk(card);
  const blob = texts.join('\n');
  assert.ok(!blob.includes('Local alignment (reference)'), 'unlinked 的 card must not show label: ' + blob);
  assert.equal(card.querySelector('.local-align-label'), null);
});


const STOPLIST = ['的','了','着','过','地','得','之','于','和','与','及','而','也','都','就','在','把','被','对','是','吗','呢','吧','啊'];

await test('default OFF (missing key): daily_cap card shows only 部分未译+重试, no local links', async () => {
  const h = makeBg({ omitFallbackKey: true, translation: "the people's army" });
  // No storage listener — shipped get() default must be OFF.

  const source = fs.readFileSync(new URL('../content.js', import.meta.url), 'utf8');
  const processCode = source.slice(source.indexOf(' async function process('), source.indexOf(' async function digest('));
  const listenerCode = source.slice(
    source.indexOf('function onRuntimeMessage('),
    source.indexOf('chrome.storage.onChanged.addListener(onStorageChange)')
  );
  const shadow = fakeNode('shadow');
  const host = { shadowRoot: shadow, dataset: {}, isConnected: true };
  const el = { isConnected: true, append() {} };
  let contentListeners = [];
  const sender2 = { tab: { id: 8 }, frameId: 0, url: 'https://zh.wikipedia.org/wiki/军队' };
  const contentCtx = vm.createContext({
    wordStates: {},
    applyWordStates() {},
    docId: 'doc2', stopped: false,
    partialRequests: new Map(), pendingPromotions: new Map(), pendingAligns: new Map(),
    paragraphs: new Map(), pendingHosts: new Map([[el, host]]),
    queued: new Set(), processed: new Set(), initialRetry: new Map(), pendingRetry: new Set(),
    crypto: { randomUUID: () => 'p2' }, digest: async () => 'h2',
    inView: () => true, eligible: () => true, statusHost: () => host,
    stampTiming() {}, clearRecovery() {}, scheduleRecovery() {}, proxyIssue() {}, partStatus() {},
    queueRetry: async (_e, _p, run) => run('visible'),
    cleanText: () => ({ text: '人民的军队', nodes: [] }),
    document: { querySelector: () => null, createElement: fakeNode, createTextNode: (t) => ({ textContent: t, nodeType: 3 }), addEventListener() {} },
    eventController: { signal: undefined }, locate: () => null, wrap() {}, recovered() {}, active() {}, stop() {},
    requestParagraph: async (request) => {
      return h.send({
        type: 'PARAGRAPH_REQUEST', priority: 'visible',
        docId: 'doc2', paragraphId: request.paragraphId || 'p2', hash: request.hash || 'h2',
        paragraph: '人民的军队。',
      }, sender2);
    },
    chrome: { runtime: { sendMessage: async () => {}, onMessage: { addListener(f) { contentListeners.push(f); }, removeListener() {} } } },
    el,
  });
  vm.runInContext(processCode + listenerCode, contentCtx);

  // Build the translation card first so receiveUpdate is armed.
  await vm.runInContext('process(el)', contentCtx);
  assert.doesNotMatch(statusText(shadow), /Not ready yet/);

  const before = await h.send({ type: 'GET_PANEL_STATE', tabId: 8 }, { url: 'chrome-extension://test/side_panel.html' });
  const beforePara = before.doc?.paragraphs?.p2 || Object.values(before.doc?.paragraphs || {})[0];
  assert.ok(beforePara?.translation, 'expected translation before click: ' + JSON.stringify(beforePara));
  const tok2 = (beforePara.tokens || []).find((x) => /\p{Script=Han}/u.test(x.w));
  assert.ok(tok2, 'expected Han token');
  const clickPid = beforePara.paragraphId || 'p2';
  await h.send({ type: 'WORD_CLICK', docId: 'doc2', paragraphId: clickPid, token: { w: tok2.w, i: tok2.i } }, sender2);

  let aligned = null;
  for (let i = 0; i < 120; i++) {
    await h.tick(5);
    aligned = h.tabMessages.find((x) => x.m?.type === 'PARAGRAPH_ALIGNED' && (x.m.paragraphId === clickPid || x.m.paragraphId === 'p2'));
    if (aligned) break;
  }
  assert.ok(aligned, 'must notify PARAGRAPH_ALIGNED under default OFF');
  assert.equal(aligned.m.partial, true, JSON.stringify(aligned.m));
  assert.notEqual(aligned.m.local, true);
  assert.notEqual(aligned.m.localAlignLabel, 'Local alignment (reference)');
  assert.equal(aligned.m.error, null, JSON.stringify(aligned.m));
  assert.equal((aligned.m.links || []).length, 0, 'no local links');

  vm.runInContext('onRuntimeMessage', contentCtx)({ ...aligned.m, docId: 'doc2' });
  const blob = statusText(shadow);
  assert.match(blob, /Partially translated/, 'card must show Partially translated: ' + blob);
  assert.match(blob, /Retry/, 'card must show Retry: ' + blob);
  assert.doesNotMatch(blob, /Local alignment/, 'card must not show local align: ' + blob);
  assert.doesNotMatch(blob, /quota is used up/, 'card must not show quota banner: ' + blob);

  const panel = await h.send({ type: 'GET_PANEL_STATE', tabId: 8 }, { url: 'chrome-extension://test/side_panel.html' });
  const para = panel.doc?.paragraphs?.p2 || panel.doc?.paragraphs?.[clickPid];
  assert.equal(para?.partial, true, JSON.stringify(para));
  assert.notEqual(para?.local, true);
  assert.equal((para?.links || []).length, 0);
});

await test('explicit localAlignFallback:false disables fallback on daily_cap', async () => {
  const h = makeBg({ localAlignFallback: false, translation: "the people's army" });
  h.listeners.storage?.({ localAlignFallback: { newValue: false } }, 'local');
  const sender3 = { tab: { id: 9 }, frameId: 0, url: 'https://zh.wikipedia.org/wiki/军队' };
  const reply = await h.send({
    type: 'PARAGRAPH_REQUEST', priority: 'visible',
    docId: 'doc3', paragraphId: 'p3', hash: 'h3',
    paragraph: '人民的军队。',
  }, sender3);
  assert.equal(reply.ok, true);
  let translated3 = null;
  for (let i = 0; i < 80; i++) {
    await h.tick(5);
    const panel = await h.send({ type: 'GET_PANEL_STATE', tabId: 9 }, { url: 'chrome-extension://test/side_panel.html' });
    translated3 = panel.doc?.paragraphs?.p3;
    if (translated3?.status === 'translated' && translated3.translation) break;
  }
  assert.equal(translated3?.status, 'translated', JSON.stringify(translated3));
  const tok3 = (translated3.tokens || []).find((x) => /\p{Script=Han}/u.test(x.w));
  assert.ok(tok3, 'expected Han token');
  await h.send({ type: 'WORD_CLICK', docId: 'doc3', paragraphId: 'p3', token: { w: tok3.w, i: tok3.i } }, sender3);
  let aligned = null, para;
  for (let i = 0; i < 120; i++) {
    await h.tick(5);
    aligned = h.tabMessages.find((x) => x.m?.type === 'PARAGRAPH_ALIGNED' && x.m.paragraphId === 'p3');
    const panel = await h.send({ type: 'GET_PANEL_STATE', tabId: 9 }, { url: 'chrome-extension://test/side_panel.html' });
    para = panel.doc?.paragraphs?.p3;
    if (aligned || para?.error?.code === 'daily_cap' || para?.local) break;
  }
  assert.ok(aligned, 'must notify PARAGRAPH_ALIGNED');
  assert.equal(aligned.m.partial, true, JSON.stringify(aligned.m));
  assert.notEqual(aligned.m.local, true);
  assert.notEqual(aligned.m.localAlignLabel, 'Local alignment (reference)');
  assert.equal(aligned.m.error, null, JSON.stringify(aligned.m));
  assert.equal((aligned.m.links || []).length, 0);
  assert.notEqual(para?.local, true);
  assert.notEqual(para?.localAlignLabel, 'Local alignment (reference)');
  assert.equal(para?.partial, true, JSON.stringify(para));
});


await test('shipped default: missing localAlignFallback key resolves OFF in background.js', async () => {
  const bg = fs.readFileSync(new URL('../background.js', import.meta.url), 'utf8');
  assert.match(bg, /localAlignFallback:\s*false/);
  assert.match(bg, /localAlignFallback\s*=\s*false;/);
  // localAlignOnly default must stay untouched
  assert.match(bg, /localAlignOnly:\s*false/);
  assert.match(bg, /localAlignOnly\s*=\s*false/);
});

process.exitCode = failed ? 1 : 0;
