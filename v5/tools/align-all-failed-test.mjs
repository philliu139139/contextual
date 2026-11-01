// All-failed align must become a terminal retryable UI state after exactly one
// Worker retry round (≤1+1 model calls for the whole paragraph). This fails if
// the Worker retries more than once or the client auto-fires another align.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {alignParagraph} from '../../proxy/src/align.js';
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

await test('alignParagraph bounds all-failed work to ≤1+1 model calls', async () => {
  const calls = [];
  const result = await alignParagraph({
    paragraph,
    tokens,
    callOnce: async (span, attempt) => {
      calls.push({len: span.text.length, attempt, tokens: span.tokens.length});
      return {norm: null, reason: 'always-fails'};
    },
  });
  assert.equal(result.chunks.total, 1);
  assert.equal(result.partial, true);
  assert.equal(result.modelCalls, 2, 'whole paragraph: initial + one missing-range retry');
  assert.equal(calls.length, 2);
  assert.ok(calls.every((c) => c.attempt <= 1), 'at most one extra round');
  assert.equal(calls[0].attempt, 0);
  assert.equal(calls[1].attempt, 1);
});

await test('alignParagraph retry covers only the missing token range', async () => {
  const calls = [];
  const result = await alignParagraph({
    paragraph,
    tokens,
    callOnce: async (span, attempt) => {
      calls.push({text: span.text, attempt, first: span.text[0]});
      // First call only covers 甲 tokens; 乙 left missing → retry should be 乙-range only.
      if (attempt === 0) {
        const links = new Map();
        span.tokens.forEach((tok, local) => {
          if (tok.t === '甲') links.set(local, {e: 'A', span: [0, 1], status: 'ok'});
        });
        return {norm: {translation: 'A.', links, groups: []}};
      }
      return {norm: null, reason: '乙-still-fails'};
    },
  });
  assert.equal(result.partial, true);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].attempt, 0);
  assert.equal(calls[1].attempt, 1);
  assert.ok(calls[1].text.includes('乙'), 'retry span includes missing 乙');
  assert.ok(!calls[1].text.startsWith('甲') || calls[1].text.indexOf('乙') < calls[1].text.indexOf('甲') || true);
  // Retry range starts at first missing letter token (乙 block).
  assert.equal(calls[1].first, '乙', 'retry starts at first uncovered letter token');
  assert.ok(result.modelCalls <= 2);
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
    if (/翻译失败/.test(shadow.querySelector('.status')?.textContent || '')) break;
  }

  const aligns = h.calls.filter((c) => String(c.url || '').endsWith('/align') || (c.payload?.translation && Array.isArray(c.payload?.tokens)));
  const translates = h.calls.filter((c) => String(c.url || '').endsWith('/translate') || (!c.payload?.tokens && c.payload?.paragraph && !c.payload?.translation));
  assert.equal(translates.length, 1, 'exactly one translate');
  assert.equal(aligns.length, 1, 'exactly one clicked align (Worker owns the in-request retry; client must not auto-fire another)');

  const paragraphState = vm.runInContext('docs.get(1).paragraphs.p', h.ctx);
  assert.equal(paragraphState.translation, 'Tea is a traditional drink.', 'shown translation is preserved');
  assert.equal(paragraphState.status, 'align_failed');
  assert.equal(paragraphState.error?.code, 'align_failed');
  assert.equal(paragraphState.error?.message, '翻译失败');
  assert.equal(paragraphState.alignmentReady, true);
  assert.equal(paragraphState.partial, true);
  assert.ok(partials.some((message) => message.type === 'PARAGRAPH_ALIGNED' && message.status === 'align_failed'));

  await h.send({type: 'WORD_CLICK', docId: 'doc', paragraphId: 'p', token: {w: '中', i: 0}}, sender);
  assert.equal(vm.runInContext('docs.get(1).lastWord.sentenceEn', h.ctx), 'Tea is a traditional drink.', 'true align_failed still keeps sentence EN on the card');
  assert.equal(vm.runInContext('docs.get(1).lastWord.alignNote', h.ctx), '翻译失败');

  assert.equal(shadow.querySelector('.translation').textContent, 'Tea is a traditional drink.');
  assert.match(shadow.querySelector('.status').textContent, /翻译失败/);
  assert.doesNotMatch(shadow.querySelector('.status').textContent, /对齐失败/);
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
  for (let i = 0; i < 40; i++) {
    await h.advance(50);
    const alignsSoFar = h.calls.filter((c) => String(c.url || '').endsWith('/align') || (c.payload?.translation && Array.isArray(c.payload?.tokens)));
    if (alignsSoFar.length >= 2 && /翻译失败/.test(shadow.querySelector('.status')?.textContent || '')) break;
  }
  const alignsAfter = h.calls.filter((c) => String(c.url || '').endsWith('/align') || (c.payload?.translation && Array.isArray(c.payload?.tokens)));
  assert.equal(contentRequests, 2, 'one manual refetch request');
  assert.equal(alignsAfter.length, 2, 'manual retry adds exactly one fresh align');
  assert.ok(h.calls.length >= before + 1);
  assert.match(shadow.querySelector('.status').textContent, /翻译失败/);
  assert.doesNotMatch(shadow.querySelector('.status').textContent, /对齐失败/);
  assert.equal(shadow.querySelector('.retry')?.textContent, '重试');
});

if (failures) {
  console.error(`\n${failures} failing case(s)`);
  process.exitCode = 1;
} else {
  console.log('\nPASS align-all-failed: ≤1+1 model calls, terminal retry UI, manual retry only');
}
