// All-failed align must become a terminal retryable UI state after exactly one
// Worker retry round. This fails if the Worker retries more than once, retries
// successful chunks, or the client auto-fires another align request.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {alignChunked} from '../../proxy/src/align.js';
import {harness} from './scheduler-test.mjs';

let failures = 0;
async function test(name, fn) {
  try {
    await fn();
    console.log('PASS ' + name);
  } catch (e) {
    failures++;
    console.error('FAIL ' + name + ': ' + e.message);
  }
}

const paragraph = '甲'.repeat(40) + '。' + '乙'.repeat(40) + '。';
const tokens = [...paragraph].map((t, i) => ({id: String(i), t}));

await test('alignChunked bounds all-failed work to two calls per chunk', async () => {
  const calls = [];
  const result = await alignChunked({
    paragraph,
    tokens,
    concurrency: 1,
    retryConcurrency: 1,
    callChunk: async (chunk, _chunkTokens, attempt) => {
      calls.push({text: chunk.text, attempt});
      return {norm: null, reason: 'always-fails'};
    },
  });
  // 甲×40 / 乙×40 hard-split at maxTokens=36 → 4 chunks (36+5 twice).
  assert.equal(result.chunks.total, 4);
  assert.equal(result.chunks.failed, 4);
  assert.deepEqual(result.chunks.diag.map((d) => d.attempts), [2, 2, 2, 2]);
  assert.equal(calls.length, 8, 'bound: 4 chunks × (initial + one retry) = 8 model calls');
  assert.ok(calls.every((c) => c.attempt <= 1), 'at most one extra round per chunk');
});

await test('alignChunked retry round re-sends only failed chunks', async () => {
  const calls = [];
  const result = await alignChunked({
    paragraph,
    tokens,
    concurrency: 1,
    retryConcurrency: 1,
    callChunk: async (chunk, _chunkTokens, attempt) => {
      const ok = chunk.text.startsWith('甲');
      calls.push({ok, attempt});
      return ok
        ? {norm: {translation: 'Alpha.', links: new Map(), groups: []}}
        : {norm: null, reason: 'always-fails'};
    },
  });
  assert.equal(result.partial, true);
  // 甲 chunks succeed once; only the two 乙 chunks are resent on the retry round.
  assert.deepEqual(calls, [
    {ok: true, attempt: 0},
    {ok: true, attempt: 0},
    {ok: false, attempt: 0},
    {ok: false, attempt: 0},
    {ok: false, attempt: 1},
    {ok: false, attempt: 1},
  ]);
  assert.deepEqual(result.chunks.diag.map((d) => d.attempts), [1, 1, 2, 2]);
  assert.equal(calls.filter((c) => c.attempt === 1).length, 2, 'retry resends only failed chunks');
});

function fakeNode(tagName = 'div') {
  return {
    tagName,
    dataset: {},
    style: {},
    children: [],
    handlers: {},
    className: '',
    disabled: false,
    _text: '',
    append(...items) { this.children.push(...items); },
    replaceChildren(...items) { this._text = ''; this.children = items; },
    addEventListener(type, fn) { this.handlers[type] = fn; },
    async fire(type) { return this.handlers[type]?.({target: this, preventDefault() {}}); },
    querySelector(selector) { return findNode(this, selector); },
    querySelectorAll(selector) { return findAllNodes(this, selector); },
    closest() { return null; },
    attachShadow() { return this.shadowRoot || (this.shadowRoot = fakeNode('shadow')); },
    get textContent() {
      return this._text + this.children.map((child) => typeof child === 'string' ? child : child.textContent).join('');
    },
    set textContent(value) {
      this._text = String(value);
      this.children = [];
    },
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

function allFailedBody(payload) {
  return {
    translation: payload.translation || '待确认',
    links: (payload.tokens || []).map((token) => ({t: token.id, e: '', span: null, status: '待确认'})),
    groups: [],
    chunks: {total: 1, failed: 1, diag: [{ok: false, attempts: 2, reason: 'always-fails'}]},
    missing: [[0, String(payload.paragraph || '').length]],
    partial: true,
    provider: 'mock',
    mode: 'live',
    cached: false,
  };
}

await test('all-failed align is terminal, preserved, and manually retryable', async () => {
  const h = harness({latency: 1});
  const partials = [];
  const proxyIssues = [];
  const recoveries = [];
  let contentRequests = 0;
  let contentOnMessage = null;

  vm.runInContext(
    `settings=async()=>({proxyUrl:'http://127.0.0.1:8787',excludedHosts:[]});dictionary=async()=>({});persistDoc=async()=>{};docFor=async t=>docs.get(t);chrome.runtime.sendMessage=async()=>{};console.warn=()=>{};chrome.sidePanel={setOptions:async()=>{},open:async()=>{}};chrome.runtime.getPlatformInfo=async()=>({});`,
    h.ctx
  );
  h.ctx.chrome.tabs.sendMessage = async (_tabId, message) => {
    partials.push(message);
    if (contentOnMessage) contentOnMessage(message);
  };
  // Replace harness fetch but keep call accounting (harness.calls).
  h.ctx.fetch = async (url, init) => {
    const payload = JSON.parse(init.body);
    h.calls.push({at: h.now, payload, aborted: false, url: String(url)});
    if (String(url).endsWith('/translate')) {
      return {ok: true, status: 200, headers: {get: () => null}, json: async () => ({translation: 'Tea is a traditional drink.'})};
    }
    if (String(url).endsWith('/align')) {
      return {ok: true, status: 200, headers: {get: () => null}, json: async () => allFailedBody(payload)};
    }
    throw new Error('unexpected fetch ' + url);
  };

  const source = fs.readFileSync(new URL('../content.js', import.meta.url), 'utf8');
  const processCode = source.slice(source.indexOf(' async function process('), source.indexOf(' async function digest('));
  const listenerCode = source.slice(source.indexOf('function onRuntimeMessage('), source.indexOf('chrome.storage.onChanged.addListener(onStorageChange)'));
  const shadow = fakeNode('shadow');
  const status = fakeNode('span');
  status.className = 'status';
  shadow.append(status);
  const host = {shadowRoot: shadow};
  const el = {isConnected: true, append() {}};
  const sender = {tab: {id: 1}, frameId: 0, url: 'https://fixture.test/article'};
  const contentContext = vm.createContext({
    docId: 'doc',
    stopped: false,
    partialRequests: new Map(),
    pendingPromotions: new Map(),
    pendingAligns: new Map(),
    paragraphs: new Map(),
    pendingHosts: new Map([[el, host]]),
    queued: new Set(),
    processed: new Set(),
    initialRetry: new Map(),
    pendingRetry: new Set(),
    crypto: {randomUUID: () => 'p'},
    digest: async () => 'h',
    inView: () => true,
    eligible: () => true,
    statusHost: () => host,
    stampTiming() {},
    clearRecovery() {},
    scheduleRecovery: (...args) => recoveries.push(args),
    proxyIssue: (...args) => proxyIssues.push(args),
    partStatus() {},
    queueRetry: async (_el, _part, run) => run('visible'),
    cleanText: () => ({text: '中文正文', nodes: []}),
    document: {
      querySelector: () => null,
      createElement: fakeNode,
      createTextNode: (text) => text,
      addEventListener() {},
    },
    eventController: {signal: undefined},
    locate: () => null,
    requestParagraph: async (request) => {
      contentRequests++;
      return h.send(request, sender);
    },
    recovered() {},
    active() {},
    stop() {},
    chrome: {runtime: {sendMessage: async () => {}}},
    el,
  });
  vm.runInContext(processCode + listenerCode, contentContext);
  contentOnMessage = vm.runInContext('onRuntimeMessage', contentContext);

  const work = vm.runInContext('process(el)', contentContext);
  await h.drain([work]);
  assert.equal(h.calls.filter(c=>String(c.url).endsWith('/align')).length,0,'visible translation does not auto-align');
  await h.send({type:'WORD_CLICK',docId:'doc',paragraphId:'p',token:{w:'中',i:0}},sender);
  for (let i = 0; i < 40; i++) {
    await h.advance(50);
    if (/对齐失败/.test(shadow.querySelector('.status')?.textContent || '')) break;
  }

  const alignCalls = () => h.calls.filter((call) => String(call.url || '').endsWith('/align') || (call.payload && call.payload.tokens && call.payload.translation !== undefined && !call.payload.paragraphs && call.payload.paragraph && h.calls.indexOf(call) > 0));
  // Prefer URL tagging; fall back to shape: align payloads include tokens+translation after translate-first.
  const aligns = h.calls.filter((c) => String(c.url || '').endsWith('/align') || (c.payload?.translation && Array.isArray(c.payload?.tokens)));
  const translates = h.calls.filter((c) => String(c.url || '').endsWith('/translate') || (!c.payload?.tokens && c.payload?.paragraph && !c.payload?.translation));
  assert.equal(translates.length, 1, 'exactly one translate');
  assert.equal(aligns.length, 1, 'exactly one clicked align (Worker owns the in-request retry; client must not auto-fire another)');

  const paragraphState = vm.runInContext('docs.get(1).paragraphs.p', h.ctx);
  assert.equal(paragraphState.translation, 'Tea is a traditional drink.', 'shown translation is preserved');
  assert.equal(paragraphState.status, 'align_failed');
  assert.equal(paragraphState.error?.code, 'align_failed');
  assert.equal(paragraphState.error?.message, '对齐失败');
  assert.equal(paragraphState.alignmentReady, true);
  assert.equal(paragraphState.partial, true);
  assert.ok(partials.some((message) => message.type === 'PARAGRAPH_ALIGNED' && message.status === 'align_failed'));

  await h.send({type: 'WORD_CLICK', docId: 'doc', paragraphId: 'p', token: {w: '中', i: 0}}, sender);
  assert.equal(vm.runInContext('docs.get(1).lastWord.sentenceEn', h.ctx), '对齐失败');

  assert.equal(shadow.querySelector('.translation').textContent, 'Tea is a traditional drink.');
  assert.match(shadow.querySelector('.status').textContent, /对齐失败/);
  assert.doesNotMatch(shadow.querySelector('.status').textContent, /还没好|部分未译/);
  assert.equal(shadow.querySelector('.partial'), null);
  const retryButton = shadow.querySelector('.retry');
  assert.equal(retryButton?.textContent, '重试');
  assert.equal(proxyIssues.length, 0, 'align_failed must not open proxy recovery');
  assert.equal(recoveries.length, 0, 'align_failed must not schedule automatic recovery');

  const before = h.calls.length;
  await h.drain([retryButton.fire('click')]);
  assert.equal(h.calls.filter(c=>String(c.url).endsWith('/align')).length,1,'manual translation refetch alone does not align');
  await h.send({type:'WORD_CLICK',docId:'doc',paragraphId:'p',token:{w:'中',i:0}},sender);
  // The next click after manual reset owns the second align.
  for (let i = 0; i < 40; i++) {
    await h.advance(50);
    const alignsSoFar = h.calls.filter((c) => String(c.url || '').endsWith('/align') || (c.payload?.translation && Array.isArray(c.payload?.tokens)));
    if (alignsSoFar.length >= 2 && /对齐失败/.test(shadow.querySelector('.status')?.textContent || '')) break;
  }
  const alignsAfter = h.calls.filter((c) => String(c.url || '').endsWith('/align') || (c.payload?.translation && Array.isArray(c.payload?.tokens)));
  assert.equal(contentRequests, 2, 'one manual refetch request');
  assert.equal(alignsAfter.length, 2, 'manual retry adds exactly one fresh align');
  assert.ok(h.calls.length >= before + 1);
  assert.match(shadow.querySelector('.status').textContent, /对齐失败/);
  assert.equal(shadow.querySelector('.retry')?.textContent, '重试');
});

if (failures) {
  console.error(`\n${failures} failing case(s)`);
  process.exitCode = 1;
} else {
  console.log('\nPASS align-all-failed: one retry round, terminal retry UI, manual retry only');
}
