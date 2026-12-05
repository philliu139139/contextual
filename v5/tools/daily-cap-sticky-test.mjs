// daily_cap must stick in header/panel/paragraph; later align_failed must not overwrite.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {harness} from './scheduler-test.mjs';

let failures = 0;
async function test(name, fn) {
  try { await fn(); console.log('PASS ' + name); }
  catch (e) { failures++; console.error('FAIL ' + name + ': ' + (e.stack || e.message)); }
}

function fakeNode(tagName = 'div') {
  return {
    tagName, dataset: {}, style: {}, children: [], handlers: {}, className: '', disabled: false, _text: '',
    append(...items) { this.children.push(...items); },
    replaceChildren(...items) { this._text = ''; this.children = items; },
    addEventListener(type, fn) { this.handlers[type] = fn; },
    async fire(type) { return this.handlers[type]?.({ target: this, preventDefault() {} }); },
    querySelector(selector) { return findNode(this, selector); },
    querySelectorAll(selector) { return findAllNodes(this, selector); },
    closest() { return null; },
    attachShadow() { return this.shadowRoot || (this.shadowRoot = fakeNode('shadow')); },
    get textContent() { return this._text + this.children.map((c) => (typeof c === 'string' ? c : c.textContent)).join(''); },
    set textContent(value) { this._text = String(value); this.children = []; },
  };
}
function matches(node, selector) {
  if (selector.startsWith('.')) return String(node.className || '').split(/\s+/).includes(selector.slice(1));
  return node.tagName === selector;
}
function findNode(root, selector) {
  for (const child of root.children || []) {
    if (typeof child === 'string') continue;
    if (matches(child, selector)) return child;
    const nested = findNode(child, selector);
    if (nested) return nested;
  }
  return null;
}
function findAllNodes(root, selector) {
  const out = [];
  for (const child of root.children || []) {
    if (typeof child === 'string') continue;
    if (matches(child, selector)) out.push(child);
    out.push(...findAllNodes(child, selector));
  }
  return out;
}

const QUOTA = "Today's free AI quota is used up. Resets at 00:00 UTC.";

await test('header prefers daily_cap over later align_failed; align_failed alone → 对齐失败', async () => {
  const listeners = {}, nodes = new Map(), requests = [];
  const element = () => ({ textContent: '', hidden: false, dataset: {}, replaceChildren() {}, addEventListener() {} });
  const $ = (s) => { if (!nodes.has(s)) nodes.set(s, element()); return nodes.get(s); };
  const event = (name) => ({ addListener: (f) => { listeners[name] = f; } });
  let current = { id: 1, url: 'https://fixture.test/wiki', status: 'complete' };
  const chrome = {
    runtime: {
      sendMessage: (m) => (m?.type === 'PANEL_HOVER' ? Promise.resolve({ ok: true }) : new Promise((resolve) => requests.push({ m, resolve }))),
      onMessage: event('message'),
    },
    tabs: {
      query: async () => [current],
      onActivated: event('activated'),
      onUpdated: event('updated'),
    },
    storage: {
      local: { get: async (d) => ({ ...(typeof d === 'object' && d ? d : {}), 'v5.bilingualOn': true }) },
      onChanged: event('storage'),
    },
  };
  const ctx = vm.createContext({
    chrome,
    location: { search: '?tabId=1' },
    URLSearchParams,
    document: { querySelector: $, querySelectorAll: () => [] },
    console,
  });
  const tick = () => new Promise((r) => setImmediate(r));
  vm.runInContext(fs.readFileSync(new URL('../lib/panel-helpers.js', import.meta.url), 'utf8'), ctx); vm.runInContext(fs.readFileSync(new URL('../side_panel.js', import.meta.url), 'utf8'), ctx);
  await tick();
  // Consume initial GET_PANEL_STATE
  const boot = requests.shift();
  boot.resolve({
    ok: true,
    doc: {
      docId: 'doc',
      paragraphs: {
        // Insertion order: align_failed first (earlier UUID chronologically), then daily_cap.
        early: { status: 'align_failed', error: { code: 'align_failed', message: 'Alignment failed' }, tokens: [], lexicon: {} },
        capped: { status: 'error', error: { code: 'daily_cap', message: QUOTA }, tokens: [], lexicon: {} },
      },
    },
    states: {},
  });
  await tick();
  assert.match($('#page-status').textContent, new RegExp(QUOTA));
  assert.match($('#page-status').textContent, /Word lookup available/);
  assert.doesNotMatch($('#page-status').textContent, /Translation temporarily unavailable|Alignment failed/);
  assert.match($('#overview-hint').textContent, new RegExp(QUOTA));
  assert.match($('#overview-hint').textContent, /Word lookup available/);

  // align_failed alone → header Alignment failed · Word lookup available
  listeners.message({ type: 'PAGE_UPDATED', tabId: 1 });
  requests.shift().resolve({
    ok: true,
    doc: {
      docId: 'doc2',
      paragraphs: {
        only: { status: 'align_failed', error: { code: 'align_failed', message: 'Alignment failed' }, tokens: [], lexicon: {}, translation: 'Tea.' },
      },
    },
    states: {},
  });
  await tick();
  assert.match($('#page-status').textContent, /Alignment failed · Word lookup available/);
  assert.doesNotMatch($('#page-status').textContent, /Translation temporarily unavailable/);
  assert.match($('#overview-hint').textContent, /Alignment failed/);
});

await test('content: later ALIGNED align_failed must not overwrite daily_cap', async () => {
  const source = fs.readFileSync(new URL('../content.js', import.meta.url), 'utf8');
  const processCode = source.slice(source.indexOf(' async function process('), source.indexOf(' async function digest('));
  const listenerCode = source.slice(
    source.indexOf('function onRuntimeMessage('),
    source.indexOf('chrome.storage.onChanged.addListener(onStorageChange)')
  );
  const partialRequests = new Map();
  const shadow = fakeNode('shadow');
  shadow.append(Object.assign(fakeNode('span'), { className: 'status' }));
  const host = { shadowRoot: shadow };
  const el = { isConnected: true, append() {} };
  let paraCalls = 0;
  const requestParagraph = async (request) => {
    paraCalls++;
    return {
      ok: true,
      data: {
        paragraphId: request.paragraphId,
        hash: request.hash,
        translation: '',
        status: 'error',
        partial: false,
        alignmentReady: true,
        tokens: [],
        lexicon: {},
        links: [],
        groups: [],
        missing: [],
        error: { code: 'daily_cap', message: QUOTA },
        segMode: 'fallback',
        warnings: [],
      },
    };
  };
  const contentContext = vm.createContext({
    wordStates: {},
    applyWordStates() {},
    docId: 'doc',
    stopped: false,
    partialRequests,
    pendingPromotions: new Map(),
    pendingAligns: new Map(),
    paragraphs: new Map(),
    pendingHosts: new Map([[el, host]]),
    queued: new Set(),
    processed: new Set(),
    initialRetry: new Map(),
    pendingRetry: new Set(),
    crypto: { randomUUID: () => 'p' },
    digest: async () => 'h',
    inView: () => true,
    eligible: () => true,
    statusHost: () => host,
    stampTiming() {},
    clearRecovery() {},
    scheduleRecovery() {},
    proxyIssue() {},
    partStatus() {},
    queueRetry: async (_el, _part, run) => run('visible'),
    cleanText: () => ({ text: '陸羽《茶經》记载', nodes: [] }),
    document: { querySelector: () => null, createElement: fakeNode, createTextNode: (t) => t, addEventListener() {} },
    eventController: { signal: undefined },
    locate: () => null,
    requestParagraph,
    recovered() {},
    active() {},
    stop() {},
    chrome: { runtime: { sendMessage: async () => {} } },
    el,
  });
  vm.runInContext(processCode + listenerCode, contentContext);
  await vm.runInContext('process(el)', contentContext);
  const note = () => shadow.querySelector('.status')?.textContent || '';
  assert.match(note(), new RegExp(QUOTA));

  // Late ALIGNED with align_failed must not clobber quota paint.
  vm.runInContext('onRuntimeMessage', contentContext)({
    type: 'PARAGRAPH_ALIGNED',
    docId: 'doc',
    paragraphId: 'p',
    hash: 'h',
    translation: 'Tea classic.',
    status: 'align_failed',
    partial: true,
    alignmentReady: true,
    error: { code: 'align_failed', message: 'Alignment failed' },
    tokens: [],
    lexicon: {},
    links: [],
    groups: [],
    segMode: 'fallback',
  });
  assert.match(note(), new RegExp(QUOTA));
  assert.doesNotMatch(note(), /Alignment failed/);
  // Even if listener still registered, sticky holds:
  const data = vm.runInContext('paragraphs.get("p").data', contentContext);
  // paragraphs data may be the sync error object from wrap — ensure error code sticky via UI note above.
  assert.equal(paraCalls, 1, 'no auto-retry on daily_cap');
});

await test('background: translate daily_cap then align_failed notify must not replace docs', async () => {
  const h = harness({ latency: 1 });
  const partials = [];
  vm.runInContext(
    `settings=async()=>({proxyUrl:'http://127.0.0.1:8787',excludedHosts:[]});dictionary=async()=>({});persistDoc=async()=>{};docFor=async t=>docs.get(t);chrome.runtime.sendMessage=async()=>{};console.warn=()=>{};chrome.sidePanel={setOptions:async()=>{},open:async()=>{}};chrome.runtime.getPlatformInfo=async()=>({});`,
    h.ctx
  );
  h.ctx.chrome.tabs.sendMessage = async (_t, m) => partials.push(m);
  let phase = 'cap';
  h.ctx.fetch = async (url, init) => {
    const payload = JSON.parse(init.body);
    h.calls.push({ url: String(url), payload });
    if (String(url).endsWith('/translate')) {
      return {
        ok: false,
        status: 429,
        headers: { get: (k) => (String(k).toLowerCase() === 'retry-after' ? '3600' : null) },
        json: async () => ({ code: 'daily_cap', message: '今日公共免费额度已用完' }),
      };
    }
    if (String(url).endsWith('/align')) {
      return {
        ok: true,
        status: 200,
        headers: { get: () => null },
        json: async () => ({
          translation: payload.translation || 'X',
          links: (payload.tokens || []).map((t) => ({ t: t.id, e: '', span: null, status: '待确认' })),
          groups: [],
          partial: true,
          chunks: { total: 1, failed: 1, diag: [{ ok: false, attempts: 2, reason: 'fault' }] },
          missing: [[0, 4]],
        }),
      };
    }
    throw new Error('unexpected ' + url);
  };
  const sender = { tab: { id: 1 }, frameId: 0, url: 'https://fixture.test/article' };
  const [reply] = await h.drain([
    h.send({ type: 'PARAGRAPH_REQUEST', docId: 'doc', paragraphId: 'p', hash: 'h', paragraph: '陸羽《茶經》', priority: 'visible' }, sender),
  ]);
  assert.equal(reply.data.error.code, 'daily_cap');
  // Simulate a late completeAlignment path by forcing docs state then calling alignAllFailed assign — instead
  // seed translated+deferred then apply align fail after manually setting daily_cap on result.
  const para = vm.runInContext('docs.get(1).paragraphs.p', h.ctx);
  assert.equal(para.error.code, 'daily_cap');
  assert.equal(para.error.message, QUOTA);
  // No align should have been issued after translate daily_cap
  assert.equal(h.calls.filter((c) => String(c.url).endsWith('/align')).length, 0);

  // Now: translate OK then align daily_cap, then ensure a subsequent all-fail cannot clobber if result already capped.
  const h2 = harness({ latency: 1 });
  const partials2 = [];
  vm.runInContext(
    `settings=async()=>({proxyUrl:'http://127.0.0.1:8787',excludedHosts:[]});dictionary=async()=>({});persistDoc=async()=>{};docFor=async t=>docs.get(t);chrome.runtime.sendMessage=async()=>{};console.warn=()=>{};chrome.sidePanel={setOptions:async()=>{},open:async()=>{}};chrome.runtime.getPlatformInfo=async()=>({});`,
    h2.ctx
  );
  h2.ctx.chrome.tabs.sendMessage = async (_t, m) => partials2.push(m);
  let aligns = 0;
  h2.ctx.fetch = async (url, init) => {
    const payload = JSON.parse(init.body);
    h2.calls.push({ url: String(url), payload });
    if (String(url).endsWith('/translate')) {
      return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ translation: 'Lu Yu classic.' }) };
    }
    if (String(url).endsWith('/align')) {
      aligns++;
      if (aligns === 1) {
        return {
          ok: false,
          status: 429,
          headers: { get: (k) => (String(k).toLowerCase() === 'retry-after' ? '3600' : null) },
          json: async () => ({ code: 'daily_cap', message: '今日公共免费额度已用完' }),
        };
      }
      // Would-be later all-fail — must not run or must not stick if somehow invoked
      return {
        ok: true,
        status: 200,
        headers: { get: () => null },
        json: async () => ({
          translation: 'Lu Yu classic.',
          links: (payload.tokens || []).map((t) => ({ t: t.id, e: '', span: null, status: '待确认' })),
          groups: [],
          partial: true,
          chunks: { total: 1, failed: 1, diag: [{ ok: false }] },
          missing: [[0, 4]],
        }),
      };
    }
    throw new Error('unexpected');
  };
  await h2.drain([
    h2.send({ type: 'PARAGRAPH_REQUEST', docId: 'doc', paragraphId: 'p', hash: 'h', paragraph: '陸羽《茶經》', priority: 'visible' }, sender),
  ]);
  assert.equal(aligns, 0, 'visible translation does not auto-align');
  h2.ctx.chrome.sidePanel = { setOptions: async () => {}, open: async () => {} };
  await h2.send({ type: 'WORD_CLICK', docId: 'doc', paragraphId: 'p', token: { w: '陸', i: 0 } }, sender);
  await h2.advance(2000);
  const p2 = vm.runInContext('docs.get(1).paragraphs.p', h2.ctx);
  // default-OFF localAlignFallback: align daily_cap → partial/ok, error cleared; doc.dailyCap sticks.
  assert.equal(p2.error, null, 'OFF: align daily_cap clears para error (partial, not sticky error)');
  assert.equal(p2.status, 'ok');
  assert.equal(p2.partial, true);
  assert.equal(vm.runInContext('docs.get(1).dailyCap', h2.ctx), true, 'doc.dailyCap sticks under OFF');
  assert.ok(partials2.some((m) => m.type === 'PARAGRAPH_ALIGNED' && m.partial === true && m.error == null));
  // Re-seed daily_cap error on para then re-request: sticky path must not become align_failed;
  // OFF re-entry still applyPartialCapNoLocal (error null, ok/partial) while doc.dailyCap remains.
  vm.runInContext(
    `const p=docs.get(1).paragraphs.p;p.error={code:'daily_cap',message:"Today's free AI quota is used up. Resets at 00:00 UTC."};p.status='error';`,
    h2.ctx
  );
  await h2.drain([
    h2.send({ type: 'PARAGRAPH_REQUEST', docId: 'doc', paragraphId: 'p', hash: 'h', paragraph: '陸羽《茶經》', priority: 'visible' }, sender),
  ]);
  await h2.advance(3000);
  const p3 = vm.runInContext('docs.get(1).paragraphs.p', h2.ctx);
  assert.equal(p3.error, null, 'OFF sticky re-entry: still partial, not sticky error');
  assert.notEqual(p3.status, 'align_failed');
  assert.equal(p3.status, 'ok');
  assert.equal(vm.runInContext('docs.get(1).dailyCap', h2.ctx), true);
  // WORD_CLICK still surfaces quota copy via doc.dailyCap (itemQuota), not para.error.
  await h2.send({ type: 'WORD_CLICK', docId: 'doc', paragraphId: 'p', token: { w: '陸', i: 0 } }, sender);
  assert.equal(vm.runInContext('docs.get(1).lastWord.sentenceEn', h2.ctx), QUOTA);
});

if (failures) {
  console.error(`\n${failures} failing case(s)`);
  process.exitCode = 1;
} else {
  console.log('\nPASS daily-cap-sticky: header preference, content sticky, background sticky');
}
