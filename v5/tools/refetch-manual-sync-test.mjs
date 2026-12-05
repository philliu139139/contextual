// Fix B: manual 重试 clears align_failed so Object.assign applies; daily_cap stays sticky.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

import { sliceBetween } from './slice-helper.mjs';
const source = fs.readFileSync(new URL('../content.js', import.meta.url), 'utf8');
const compact = source.replace(/\s+/g, '');
assert.ok(
  compact.includes("if(data.status==='align_failed'||data.error?.code==='align_failed'){data.status='translated'"),
  'manual refetch must clear align_failed terminal before re-request'
);
assert.ok(
  !/if\(!automatic\)\{clearRecovery[^}]*daily_cap/.test(
    compact.slice(compact.indexOf('constrefetch=async'), compact.indexOf('constrefetch=async') + 350)
  ),
  'manual refetch must not clear daily_cap'
);

const processCode = sliceBetween(source, /^[ \t]*async function process\(/m, /^[ \t]*async function digest\(/m);
const listenerCode = sliceBetween(
  source,
  /^[ \t]*function onRuntimeMessage\(/m,
  /^[ \t]*chrome\.storage\.onChanged\.addListener\(onStorageChange\)/m
);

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
    get textContent() {
      return this._text + this.children.map((c) => (typeof c === 'string' ? c : c.textContent)).join('');
    },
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
function statusText(shadow) {
  return shadow.querySelector('.status')?.textContent || '';
}

function baseCtx({ el, host, requestParagraph, partialRequests }) {
  return {
    wordStates: {},
    applyWordStates() {},
    docId: 'doc', stopped: false, partialRequests,
    pendingPromotions: new Map(), pendingAligns: new Map(), paragraphs: new Map(),
    pendingHosts: new Map([[el, host]]), queued: new Set(), processed: new Set(),
    initialRetry: new Map(), pendingRetry: new Set(),
    crypto: { randomUUID: () => 'p' }, digest: async () => 'h',
    inView: () => true, eligible: () => true, statusHost: () => host, stampTiming() {},
    clearRecovery() {}, scheduleRecovery() {}, proxyIssue() {}, partStatus() {},
    queueRetry: async (_el, _part, run) => run('visible'),
    cleanText: () => ({ text: '中文正文茶是饮料', nodes: [] }),
    document: { querySelector: () => null, createElement: fakeNode, createTextNode: (t) => t, addEventListener() {} },
    eventController: { signal: undefined }, locate: () => null, requestParagraph,
    recovered() {}, active() {}, stop() {},
    chrome: { runtime: { sendMessage: async () => {} } }, el,
  };
}

let failures = 0;
async function test(name, fn) {
  try { await fn(); console.log('PASS ' + name); }
  catch (e) { failures++; console.error('FAIL ' + name + ': ' + (e.stack || e.message)); }
}

await test('manual 重试 success: content para + sync result both ok (not stuck 对齐失败)', async () => {
  const partialRequests = new Map();
  const shadow = fakeNode('shadow');
  shadow.append(Object.assign(fakeNode('span'), { className: 'status' }));
  const host = { shadowRoot: shadow };
  const el = { isConnected: true, append() {} };
  let calls = 0;
  let lastReq = null;
  let bgStatus = null;
  const requestParagraph = async (request) => {
    calls++;
    lastReq = request;
    const base = {
      paragraphId: request.paragraphId, hash: request.hash,
      translation: 'Tea is a drink.', tokens: [], lexicon: {}, links: [], groups: [],
      missing: [], error: null, segMode: 'fallback', warnings: [],
    };
    if (calls === 1) {
      bgStatus = 'translated';
      return { ok: true, data: { ...base, status: 'translated', partial: false, alignmentReady: false } };
    }
    // Sync success after manual retry — Object.assign must apply (Fix B).
    bgStatus = 'ok';
    return {
      ok: true,
      data: {
        ...base, status: 'ok', alignmentReady: true, partial: false,
        links: [{ t: '0', e: 'Tea', span: [0, 3] }],
      },
    };
  };
  const ctx = vm.createContext(baseCtx({ el, host, requestParagraph, partialRequests }));
  vm.runInContext(processCode + listenerCode, ctx);
  const onMessage = vm.runInContext('onRuntimeMessage', ctx);
  await vm.runInContext('process(el)', ctx);
  onMessage({
    type: 'PARAGRAPH_ALIGNED', docId: 'doc', paragraphId: 'p', hash: 'h',
    translation: 'Tea is a drink.', status: 'align_failed', partial: true, alignmentReady: true,
    error: { code: 'align_failed', message: 'Alignment failed' },
    tokens: [], lexicon: {}, links: [], groups: [], missing: [[0, 8]], segMode: 'fallback',
  });
  assert.match(statusText(shadow), /Alignment failed/);
  assert.equal(ctx.paragraphs.get('p').data.status, 'align_failed');

  const click = shadow.querySelector('.retry').fire('click');
  for (let i = 0; i < 15; i++) await Promise.resolve();
  await click;

  assert.equal(calls, 2);
  assert.equal(bgStatus, 'ok', 'bg/request result ok');
  assert.equal(ctx.paragraphs.get('p').data.status, 'ok', 'content para agrees with bg');
  assert.doesNotMatch(statusText(shadow), /对齐失败|还没好/);
  assert.equal(ctx.paragraphs.get('p').data.status, 'ok');
  assert.equal(ctx.paragraphs.get('p').data.error, null);
});

await test('manual 重试 fails again: content + result both 对齐失败', async () => {
  const partialRequests = new Map();
  const shadow = fakeNode('shadow');
  shadow.append(Object.assign(fakeNode('span'), { className: 'status' }));
  const host = { shadowRoot: shadow };
  const el = { isConnected: true, append() {} };
  let calls = 0;
  let lastReq = null;
  const requestParagraph = async (request) => {
    calls++;
    lastReq = request;
    return {
      ok: true,
      data: {
        paragraphId: request.paragraphId, hash: request.hash,
        translation: 'Tea is a drink.', status: 'translated', partial: false, alignmentReady: false,
        tokens: [], lexicon: {}, links: [], groups: [], missing: [], error: null, segMode: 'fallback', warnings: [],
      },
    };
  };
  const ctx = vm.createContext(baseCtx({ el, host, requestParagraph, partialRequests }));
  vm.runInContext(processCode + listenerCode, ctx);
  const onMessage = vm.runInContext('onRuntimeMessage', ctx);
  await vm.runInContext('process(el)', ctx);
  onMessage({
    type: 'PARAGRAPH_ALIGNED', docId: 'doc', paragraphId: 'p', hash: 'h',
    translation: 'Tea is a drink.', status: 'align_failed', partial: true, alignmentReady: true,
    error: { code: 'align_failed', message: 'Alignment failed' },
    tokens: [], lexicon: {}, links: [], groups: [], missing: [[0, 8]], segMode: 'fallback',
  });
  assert.match(statusText(shadow), /Alignment failed/);

  const click = shadow.querySelector('.retry').fire('click');
  for (let i = 0; i < 15; i++) await Promise.resolve();
  onMessage({
    type: 'PARAGRAPH_ALIGNED', docId: 'doc',
    paragraphId: lastReq.paragraphId, hash: lastReq.hash,
    translation: 'Tea is a drink.', status: 'align_failed', partial: true, alignmentReady: true,
    error: { code: 'align_failed', message: 'Alignment failed' },
    tokens: [], lexicon: {}, links: [], groups: [], missing: [[0, 8]], segMode: 'fallback',
  });
  await click;

  assert.equal(calls, 2);
  assert.match(statusText(shadow), /Alignment failed/);
  assert.equal(ctx.paragraphs.get('p').data.status, 'align_failed');
  assert.ok(ctx.paragraphs.get('p').data.alignmentReady === true);
});

await test('daily_cap stays terminal; manual clear applies only to align_failed', async () => {
  const QUOTA = "Today's free AI quota is used up. Resets at 00:00 UTC.";
  const partialRequests = new Map();
  const shadow = fakeNode('shadow');
  shadow.append(Object.assign(fakeNode('span'), { className: 'status' }));
  const host = { shadowRoot: shadow };
  const el = { isConnected: true, append() {} };
  let calls = 0;
  const requestParagraph = async (request) => {
    calls++;
    return {
      ok: true,
      data: {
        paragraphId: request.paragraphId, hash: request.hash, translation: 'Tea.',
        status: 'error', error: { code: 'daily_cap', message: QUOTA }, alignmentReady: true,
        tokens: [], lexicon: {}, links: [], groups: [], segMode: 'fallback', warnings: [],
      },
    };
  };
  const ctx = vm.createContext(baseCtx({ el, host, requestParagraph, partialRequests }));
  vm.runInContext(processCode + listenerCode, ctx);
  await vm.runInContext('process(el)', ctx);
  assert.match(statusText(shadow), /Today's free AI quota is used up/);
  const retry = shadow.querySelector('.retry');
  assert.ok(!retry || retry.disabled, 'daily_cap has no active 重试');
  assert.equal(ctx.paragraphs.get('p').data.error?.code, 'daily_cap');
  assert.equal(calls, 1);
});

if (failures) process.exitCode = 1;
else console.log('PASS refetch-manual-sync: success sync, fail-again, daily_cap sticky');
