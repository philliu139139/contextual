// Bugs 2+3: instant ALIGNED must not be swallowed by receivePartial; manual 重试
// must move ok+partial → align_failed or aligned; partialRequests must clear on terminal.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

let failures = 0;
async function test(name, fn) {
  try {
    await fn();
    console.log('PASS ' + name);
  } catch (e) {
    failures++;
    console.error('FAIL ' + name + ': ' + (e.stack || e.message));
  }
}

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
    async fire(type) { return this.handlers[type]?.({ target: this, preventDefault() {} }); },
    querySelector(selector) { return findNode(this, selector); },
    querySelectorAll(selector) { return findAllNodes(this, selector); },
    closest() { return null; },
    attachShadow() { return this.shadowRoot || (this.shadowRoot = fakeNode('shadow')); },
    get textContent() {
      return this._text + this.children.map((child) => (typeof child === 'string' ? child : child.textContent)).join('');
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

const source = fs.readFileSync(new URL('../content.js', import.meta.url), 'utf8');
const processCode = source.slice(source.indexOf(' async function process('), source.indexOf(' async function digest('));
const listenerCode = source.slice(
  source.indexOf('function onRuntimeMessage('),
  source.indexOf('chrome.storage.onChanged.addListener(onStorageChange)')
);

function baseContentContext({ el, host, requestParagraph, partialRequests }) {
  return {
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
    cleanText: () => ({ text: '中文正文茶是饮料', nodes: [] }),
    document: {
      querySelector: () => null,
      createElement: fakeNode,
      createTextNode: (text) => text,
      addEventListener() {},
    },
    eventController: { signal: undefined },
    locate: () => null,
    requestParagraph,
    recovered() {},
    active() {},
    stop() {},
    chrome: { runtime: { sendMessage: async () => {} } },
    el,
  };
}

function statusText(shadow) {
  return shadow.querySelector('.status')?.textContent || '';
}

await test('(a) instant ALIGNED before present is not swallowed → 对齐失败', async () => {
  const partialRequests = new Map();
  const shadow = fakeNode('shadow');
  const status = fakeNode('span');
  status.className = 'status';
  shadow.append(status);
  const host = { shadowRoot: shadow };
  const el = { isConnected: true, append() {} };

  let resolveReq;
  const held = new Promise((r) => { resolveReq = r; });
  let paraCalls = 0;
  const requestParagraph = async (request) => {
    paraCalls++;
    if (paraCalls === 1) {
      // Deliver PARTIAL then ALIGNED while receivePartial is still armed (before present).
      const onMessage = vm.runInContext('onRuntimeMessage', contentContext);
      onMessage({
        type: 'PARAGRAPH_PARTIAL',
        docId: 'doc',
        paragraphId: request.paragraphId,
        hash: request.hash,
        translation: 'Tea is a drink.',
        status: 'translated',
        partial: false,
        alignmentReady: false,
        tokens: [],
        lexicon: {},
        links: [],
        groups: [],
      });
      onMessage({
        type: 'PARAGRAPH_ALIGNED',
        docId: 'doc',
        paragraphId: request.paragraphId,
        hash: request.hash,
        translation: 'Tea is a drink.',
        status: 'align_failed',
        partial: true,
        alignmentReady: true,
        error: { code: 'align_failed', message: '对齐失败' },
        tokens: [],
        lexicon: {},
        links: [{ t: '0', e: '', span: null, status: '待确认' }],
        groups: [],
        missing: [[0, 8]],
        segMode: 'fallback',
      });
      await held;
      return {
        ok: true,
        data: {
          paragraphId: request.paragraphId,
          hash: request.hash,
          translation: 'Tea is a drink.',
          status: 'translated',
          partial: false,
          alignmentReady: false,
          tokens: [],
          lexicon: {},
          links: [],
          groups: [],
          missing: [],
          error: null,
          segMode: 'fallback',
          warnings: [],
        },
      };
    }
    throw new Error('unexpected extra request');
  };

  const contentContext = vm.createContext(baseContentContext({ el, host, requestParagraph, partialRequests }));
  vm.runInContext(processCode + listenerCode, contentContext);

  const work = vm.runInContext('process(el)', contentContext);
  // Let receivePartial/ALIGNED race run, then release sync return so present() flushes stash.
  await Promise.resolve();
  await Promise.resolve();
  resolveReq();
  await work;

  assert.match(statusText(shadow), /翻译失败/, 'early ALIGNED must paint 翻译失败, not 还没好');
  assert.doesNotMatch(statusText(shadow), /对齐失败/);
  assert.doesNotMatch(statusText(shadow), /还没好|部分未译/);
  assert.equal(partialRequests.size, 0, '(d) partialRequests cleared after terminal ALIGNED');
});

await test('(b) 重试 on partial → all-chunks-failed shows 对齐失败; (d) no leak', async () => {
  const partialRequests = new Map();
  const shadow = fakeNode('shadow');
  shadow.append(Object.assign(fakeNode('span'), { className: 'status' }));
  const host = { shadowRoot: shadow };
  const el = { isConnected: true, append() {} };
  let paraCalls = 0;
  let lastReq = null;

  const requestParagraph = async (request) => {
    paraCalls++;
    lastReq = request;
    const base = {
      paragraphId: request.paragraphId,
      hash: request.hash,
      translation: 'Tea is a traditional drink.',
      tokens: [],
      lexicon: {},
      links: [],
      groups: [],
      missing: [],
      error: null,
      segMode: 'fallback',
      warnings: [],
    };
    if (paraCalls === 1) {
      return { ok: true, data: { ...base, status: 'translated', partial: false, alignmentReady: false } };
    }
    // Manual refetch sync shape (translate-first); ALIGNED delivered after present arms listener.
    return { ok: true, data: { ...base, status: 'translated', partial: false, alignmentReady: false } };
  };

  const contentContext = vm.createContext(baseContentContext({ el, host, requestParagraph, partialRequests }));
  vm.runInContext(processCode + listenerCode, contentContext);
  const onMessage = vm.runInContext('onRuntimeMessage', contentContext);

  await vm.runInContext('process(el)', contentContext);
  // First ALIGNED: ordinary partial
  onMessage({
    type: 'PARAGRAPH_ALIGNED',
    docId: 'doc',
    paragraphId: 'p',
    hash: 'h',
    translation: 'Tea is a traditional drink.',
    status: 'ok',
    partial: true,
    alignmentReady: true,
    error: null,
    tokens: [],
    lexicon: {},
    links: [{ t: '0', e: 'Tea', span: [0, 3], status: 'ok' }],
    groups: [],
    missing: [[4, 8]],
    segMode: 'fallback',
  });
  assert.equal(contentContext.paragraphs.get('p').data.status, 'ok');
  assert.equal(contentContext.paragraphs.get('p').data.alignmentReady, true);
  assert.match(statusText(shadow), /部分未译/);
  assert.equal(partialRequests.size, 0, 'terminal ok clears listener');

  const retry = shadow.querySelector('.retry');
  assert.ok(retry, 'partial shows 重试');
  const click = retry.fire('click');
  // Allow refetchNow to await sync return, then deliver all-failed ALIGNED
  for (let i = 0; i < 10; i++) await Promise.resolve();
  assert.equal(paraCalls, 2, '重试 sends a new PARAGRAPH_REQUEST');
  onMessage({
    type: 'PARAGRAPH_ALIGNED',
    docId: 'doc',
    paragraphId: lastReq.paragraphId,
    hash: lastReq.hash,
    translation: 'Tea is a traditional drink.',
    status: 'align_failed',
    partial: true,
    alignmentReady: true,
    error: { code: 'align_failed', message: '对齐失败' },
    tokens: [],
    lexicon: {},
    links: [{ t: '0', e: '', span: null, status: '待确认' }],
    groups: [],
    missing: [[0, 8]],
    chunks: { total: 1, failed: 1, diag: [{ ok: false, attempts: 2, reason: 'fault' }] },
    segMode: 'fallback',
  });
  await click;

  assert.match(statusText(shadow), /翻译失败/);
  assert.doesNotMatch(statusText(shadow), /对齐失败/);
  assert.doesNotMatch(statusText(shadow), /部分未译|还没好/);
  assert.equal(shadow.querySelector('.retry')?.textContent, '重试');
  assert.equal(partialRequests.size, 0, '(d) cleared after align_failed');
});

await test('(c) 重试 on partial that succeeds shows aligned; (d) no leak', async () => {
  const partialRequests = new Map();
  const shadow = fakeNode('shadow');
  shadow.append(Object.assign(fakeNode('span'), { className: 'status' }));
  const host = { shadowRoot: shadow };
  const el = { isConnected: true, append() {} };
  let paraCalls = 0;
  let lastReq = null;

  const requestParagraph = async (request) => {
    paraCalls++;
    lastReq = request;
    const base = {
      paragraphId: request.paragraphId,
      hash: request.hash,
      translation: 'Tea is a traditional drink.',
      tokens: [],
      lexicon: {},
      links: [],
      groups: [],
      missing: [],
      error: null,
      segMode: 'fallback',
      warnings: [],
    };
    return { ok: true, data: { ...base, status: 'translated', partial: false, alignmentReady: false } };
  };

  const contentContext = vm.createContext(baseContentContext({ el, host, requestParagraph, partialRequests }));
  vm.runInContext(processCode + listenerCode, contentContext);
  const onMessage = vm.runInContext('onRuntimeMessage', contentContext);

  await vm.runInContext('process(el)', contentContext);
  onMessage({
    type: 'PARAGRAPH_ALIGNED',
    docId: 'doc',
    paragraphId: 'p',
    hash: 'h',
    translation: 'Tea is a traditional drink.',
    status: 'ok',
    partial: true,
    alignmentReady: true,
    error: null,
    tokens: [],
    lexicon: {},
    links: [],
    groups: [],
    missing: [[0, 4]],
    segMode: 'fallback',
  });
  assert.ok(shadow.querySelector('.partial'), 'starts partial');

  const click = shadow.querySelector('.retry').fire('click');
  for (let i = 0; i < 10; i++) await Promise.resolve();
  onMessage({
    type: 'PARAGRAPH_ALIGNED',
    docId: 'doc',
    paragraphId: lastReq.paragraphId,
    hash: lastReq.hash,
    translation: 'Tea is a traditional drink.',
    status: 'ok',
    partial: false,
    alignmentReady: true,
    error: null,
    tokens: [],
    lexicon: {},
    links: [{ t: '0', e: 'Tea', span: [0, 3], status: 'ok' }],
    groups: [],
    missing: [],
    segMode: 'fallback',
  });
  await click;

  assert.equal(shadow.querySelector('.partial'), null, 'successful retry clears 部分未译');
  assert.doesNotMatch(statusText(shadow), /翻译失败|对齐失败|还没好|部分未译/);
  assert.equal(paraCalls, 2);
  assert.equal(partialRequests.size, 0, '(d) cleared after successful ALIGNED');
});

if (failures) {
  console.error(`\n${failures} failing case(s)`);
  process.exitCode = 1;
} else {
  console.log('\nPASS refetch-align-terminal: early ALIGNED, retry→fail, retry→ok, no partialRequests leak');
}
