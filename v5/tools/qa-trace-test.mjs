// Targeted offline test for QA Observability (Worktree B)
// Proves event schema, order, redaction, ring buffer cap,
// identical proxy() behavior with tracing on vs off, and content partial paint event.

import vm from 'node:vm';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { computeSummaries } from '../qa-trace.js';

let failed = 0;
async function test(name, fn) {
  try {
    await fn();
    console.log('PASS', name);
  } catch (err) {
    failed++;
    console.error('FAIL', name, err.stack || err.message);
  }
}

// ---------------------------------------------------------------------------
// Setup Background VM Context
// ---------------------------------------------------------------------------
const listeners = {}, session = {};
const event = n => ({ addListener: f => { listeners[n] = f; } });
const chrome = {
  runtime: {
    getURL: p => 'chrome-extension://test/' + p,
    onMessage: event('message'),
    onInstalled: event('installed'),
    sendMessage: async () => {},
    openOptionsPage: async () => {}
  },
  storage: {
    session: {
      get: async k => ({ [k]: session[k] }),
      set: async v => Object.assign(session, structuredClone(v)),
      remove: async k => delete session[k]
    },
    local: {
      get: async defaults => typeof defaults === 'object' ? defaults : {},
      set: async () => {}
    }
  },
  action: { onClicked: event('action') },
  sidePanel: { setOptions: async () => {}, open: async () => {} },
  tabs: { onRemoved: event('removed'), onUpdated: event('updated'), query: async () => [], create: async () => {}, sendMessage: async () => {} },
  scripting: { executeScript: async () => {} }
};

const defaultFetch = async () => ({
  ok: true,
  json: async () => ({})
});

const ctx = vm.createContext({
  chrome,
  importScripts: (...paths) => {
    for (const p of paths) {
      vm.runInContext(fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8'), ctx);
    }
  },
  crypto: webcrypto,
  URL,
  Intl,
  TextDecoder,
  Response,
  ReadableStream,
  console,
  setTimeout,
  clearTimeout,
  setInterval,
  clearInterval,
  AbortSignal,
  AbortController,
  fetch: defaultFetch
});

vm.runInContext(fs.readFileSync(new URL('../background.js', import.meta.url), 'utf8'), ctx);

// ---------------------------------------------------------------------------
// Test 1: Event Order and Fields
// ---------------------------------------------------------------------------
await test('event order and fields on normal SSE stream', async () => {
  ctx.__qaTrace.clear();

  const sseBody = 'event: delta\ndata: {"text":"Hello "}\n\nevent: delta\ndata: {"text":"world"}\n\nevent: done\ndata: {"translation":"Hello world","mode":"live","provider":"workers-ai","cached":false}\n\n';
  const origFetch = ctx.fetch;
  ctx.fetch = async () => new Response(sseBody, {
    status: 200,
    headers: { 'content-type': 'text/event-stream' }
  });

  try {
    const timing = {
      tabId: 42,
      docId: 'doc-alpha',
      paragraphId: 'para-omega',
      hash: 'hash12345678extra',
      paragraphLen: 18,
      priority: 'visible',
      attempt: 0,
      batchSize: 1
    };

    const res = await ctx.proxy(
      '/v1/translate',
      { paragraph: '测试中文段落。', docId: 'doc-alpha', paragraphId: 'para-omega', hash: 'hash1234' },
      { proxyUrl: 'http://localhost:8787' },
      timing,
      '123e4567-e89b-42d3-a456-426614174000',
      null,
      true,
      () => {}
    );

    assert.equal(res.translation, 'Hello world');

    const events = ctx.__qaTrace.getEvents().filter(e => e.paragraphId === 'para-omega');
    assert.ok(events.length >= 5, `Expected at least 5 events, got ${events.length}`);

    const eventNames = events.map(e => e.event);
    assert.equal(eventNames[0], 'req_start');
    assert.equal(eventNames[1], 'resp_headers');
    assert.equal(eventNames[2], 'first_chunk');
    assert.equal(eventNames[3], 'delta');
    assert.equal(eventNames[eventNames.length - 1], 'done');

    // Verify common fields on all events
    for (const e of events) {
      assert.equal(typeof e.t, 'number');
      assert.ok(e.t > 0);
      assert.ok('perf' in e);
      assert.equal(e.tabId, 42);
      assert.equal(e.docId, 'doc-alpha');
      assert.equal(e.paragraphId, 'para-omega');
      assert.equal(e.paragraphLen, 18);
      assert.equal(e.hash, 'hash1234'); // 8 chars max
    }

    // Verify req_start fields
    const reqStart = events[0];
    assert.equal(reqStart.endpoint, '/v1/translate');
    assert.equal(reqStart.attempt, 0);
    assert.equal(reqStart.stream, true);
    assert.equal(reqStart.batchSize, 1);
    assert.equal(reqStart.priority, 'visible');

    // Verify resp_headers fields
    const respHeaders = events[1];
    assert.equal(respHeaders.status, 200);
    assert.equal(respHeaders.isSse, true);
    assert.equal(respHeaders.isJson, false);

    // Verify first_chunk fields
    const firstChunk = events[2];
    assert.ok(firstChunk.bytes > 0);

    // Verify delta fields
    const delta = events[3];
    assert.equal(delta.deltaIndex, 1);
    assert.equal(delta.cumLen, 'Hello '.length);

    // Verify done fields
    const doneEvt = events[events.length - 1];
    assert.equal(doneEvt.cached, false);
    assert.equal(doneEvt.mode, 'live');
    assert.equal(doneEvt.provider, 'workers-ai');
  } finally {
    ctx.fetch = origFetch;
  }
});

await test('eof_no_done and malformed_line events observed properly', async () => {
  ctx.__qaTrace.clear();

  const sseBody = 'data: {invalid json line\n\nevent: delta\ndata: {"text":"Partial"}\n\n';
  const origFetch = ctx.fetch;
  ctx.fetch = async () => new Response(sseBody, {
    status: 200,
    headers: { 'content-type': 'text/event-stream' }
  });

  try {
    const timing = {
      tabId: 43,
      docId: 'doc-eof',
      paragraphId: 'para-eof',
      hash: 'eof12345',
      paragraphLen: 10,
      priority: 'visible'
    };

    await assert.rejects(() => ctx.proxy(
      '/v1/translate',
      { paragraph: '测试断流。' },
      { proxyUrl: 'http://localhost:8787' },
      timing,
      '123e4567-e89b-42d3-a456-426614174000',
      null,
      true,
      () => {}
    ), error => error.code === 'upstream_error');

    const events = ctx.__qaTrace.getEvents().filter(e => e.paragraphId === 'para-eof');
    const malformed = events.find(e => e.event === 'malformed_line');
    assert.ok(malformed, 'malformed_line event should be recorded');
    assert.ok(malformed.lineLen > 0);

    const eofNoDone = events.find(e => e.event === 'eof_no_done');
    assert.ok(eofNoDone, 'eof_no_done event should be recorded');
    assert.equal(eofNoDone.cumLen, 'Partial'.length);
    assert.equal(events.filter(event => event.event === 'eof_no_done').length, 1);
    assert.equal(events.filter(event => event.event === 'error').length, 1);
    assert.equal(events.filter(event => event.event === 'done').length, 0);
  } finally {
    ctx.fetch = origFetch;
  }
});

// ---------------------------------------------------------------------------
// Test 2: Text Redaction (Sentinel String Assertion)
// ---------------------------------------------------------------------------
await test('no text/translation strings appear in trace buffer', async () => {
  ctx.__qaTrace.clear();

  const SENTINEL_INPUT = 'SENTINEL_INPUT_ZH_987654321';
  const SENTINEL_OUTPUT = 'SENTINEL_OUTPUT_EN_123456789';
  const SENTINEL_DELTA = 'SENTINEL_DELTA_PARTIAL_55555';

  const sseBody = `event: delta\ndata: {"text":"${SENTINEL_DELTA}"}\n\nevent: done\ndata: {"translation":"${SENTINEL_OUTPUT}","mode":"live","provider":"workers-ai","cached":false}\n\n`;
  const origFetch = ctx.fetch;
  ctx.fetch = async () => new Response(sseBody, {
    status: 200,
    headers: { 'content-type': 'text/event-stream' }
  });

  try {
    await ctx.proxy(
      '/v1/translate',
      { paragraph: SENTINEL_INPUT, docId: 'doc-sentinel', paragraphId: 'para-sentinel', hash: 'sentinel' },
      { proxyUrl: 'http://localhost:8787' },
      { tabId: 10, docId: 'doc-sentinel', paragraphId: 'para-sentinel', hash: 'sentinel', paragraphLen: SENTINEL_INPUT.length },
      '123e4567-e89b-42d3-a456-426614174000',
      null,
      true,
      () => {}
    );

    const events = ctx.__qaTrace.getEvents();
    const jsonStr = JSON.stringify(events);

    assert.ok(!jsonStr.includes(SENTINEL_INPUT), 'Buffer must never contain input paragraph text');
    assert.ok(!jsonStr.includes(SENTINEL_OUTPUT), 'Buffer must never contain translation output text');
    assert.ok(!jsonStr.includes(SENTINEL_DELTA), 'Buffer must never contain partial delta text');

    // Explicit check on each event object
    for (const e of events) {
      assert.equal('text' in e, false, 'Event object must not have a text property');
      assert.equal('paragraph' in e, false, 'Event object must not have a paragraph property');
      assert.equal('translation' in e, false, 'Event object must not have a translation property');
      assert.equal('tokens' in e, false, 'Event object must not have a tokens property');
      assert.equal('lexicon' in e, false, 'Event object must not have a lexicon property');
    }
  } finally {
    ctx.fetch = origFetch;
  }
});

// ---------------------------------------------------------------------------
// Test 3: Ring Bound (Max 2000 events)
// ---------------------------------------------------------------------------
await test('ring buffer is bounded at exactly 2000 events', async () => {
  ctx.__qaTrace.clear();

  for (let i = 0; i < 2250; i++) {
    ctx.__qaTrace.recordQaTrace({
      event: 'req_start',
      seq: i,
      docId: 'doc-ring',
      paragraphId: `p-${i}`
    });
  }

  const events = ctx.__qaTrace.getEvents();
  assert.equal(events.length, 2000, 'Ring buffer length must not exceed 2000');

  // Verify FIFO behavior: the first event in the ring should be seq 250 (first 250 dropped)
  assert.equal(events[0].seq, 250);
  assert.equal(events[events.length - 1].seq, 2249);
});

// ---------------------------------------------------------------------------
// Test 4: Tracing Does NOT Change proxy() Results
// ---------------------------------------------------------------------------
await test('proxy() return values and exceptions are identical with tracing on vs off', async () => {
  const sseBody = 'event: delta\ndata: {"text":"Same text"}\n\nevent: done\ndata: {"translation":"Same translation","mode":"live","provider":"workers-ai","cached":false}\n\n';
  const origFetch = ctx.fetch;

  try {
    // 1. Success case
    ctx.fetch = async () => new Response(sseBody, { status: 200, headers: { 'content-type': 'text/event-stream' } });

    ctx.__qaTrace.setActive(true);
    const resOn = await ctx.proxy('/v1/translate', { paragraph: '测试' }, { proxyUrl: 'http://localhost:8787' }, null, 'test', null, true, () => {});

    ctx.__qaTrace.setActive(false);
    const resOff = await ctx.proxy('/v1/translate', { paragraph: '测试' }, { proxyUrl: 'http://localhost:8787' }, null, 'test', null, true, () => {});

    assert.deepEqual(resOn, resOff, 'proxy() return value must be identical with trace ON vs OFF');

    // 2. Error case
    const errorBody = 'event: error\ndata: {"error":{"code":"upstream_error","message":"Model unavailable"}}\n\n';
    ctx.fetch = async () => new Response(errorBody, { status: 200, headers: { 'content-type': 'text/event-stream' } });

    ctx.__qaTrace.setActive(true);
    let errOn = null;
    try { await ctx.proxy('/v1/translate', { paragraph: '测试' }, { proxyUrl: 'http://localhost:8787' }, null, 'test', null, true, () => {}); }
    catch (e) { errOn = e; }

    ctx.__qaTrace.setActive(false);
    let errOff = null;
    try { await ctx.proxy('/v1/translate', { paragraph: '测试' }, { proxyUrl: 'http://localhost:8787' }, null, 'test', null, true, () => {}); }
    catch (e) { errOff = e; }

    assert.ok(errOn && errOff);
    assert.equal(errOn.code, errOff.code);
    assert.equal(errOn.message, errOff.message);
    assert.equal(errOn.status, errOff.status);

    // 3. Abort case
    const abortCtrlOn = new AbortController();
    abortCtrlOn.abort(new Error('manual abort'));
    ctx.__qaTrace.setActive(true);
    let abortOn = null;
    try { await ctx.proxy('/v1/translate', { paragraph: '测试' }, { proxyUrl: 'http://localhost:8787' }, null, 'test', abortCtrlOn.signal, true, () => {}); }
    catch (e) { abortOn = e; }

    const abortCtrlOff = new AbortController();
    abortCtrlOff.abort(new Error('manual abort'));
    ctx.__qaTrace.setActive(false);
    let abortOff = null;
    try { await ctx.proxy('/v1/translate', { paragraph: '测试' }, { proxyUrl: 'http://localhost:8787' }, null, 'test', abortCtrlOff.signal, true, () => {}); }
    catch (e) { abortOff = e; }

    assert.ok(abortOn && abortOff);
    assert.equal(abortOn.message, abortOff.message);
  } finally {
    ctx.__qaTrace.setActive(true);
    ctx.fetch = origFetch;
  }
});

// ---------------------------------------------------------------------------
// Test 5: Content Partial Paint Event (reusing content test harness)
// ---------------------------------------------------------------------------
await test('content partial paint records partial_paint event without text', async () => {
  const { sliceBetween } = await import('./slice-helper.mjs');
  const contentSrc = fs.readFileSync(new URL('../content.js', import.meta.url), 'utf8');

  // Extract process and message handling logic
  const processCode = sliceBetween(contentSrc, /^[ \t]*async function process\(/m, /^[ \t]*async function digest\(/m);
  const listenerCode = sliceBetween(contentSrc, /^[ \t]*function onRuntimeMessage\(/m, /^[ \t]*chrome\.storage\.onChanged\.addListener\(onStorageChange\)/m);
  const recordTraceCode = sliceBetween(contentSrc, /^[ \t]*function recordTraceEvent\(/m, /^[ \t]*let debugTiming\s*=\s*false;/m);

  function makeNode() {
    return {
      dataset: {},
      style: {},
      children: [],
      _text: '',
      className: '',
      append(...items) { this.children.push(...items); },
      replaceChildren(...items) { this._text = ''; this.children = items; },
      addEventListener() {},
      closest() { return null; },
      querySelector(sel) { return this.children.find(n => n.className === sel.slice(1)) || null; },
      setAttribute() {},
      removeAttribute() {},
      get textContent() { return this._text + this.children.map(c => typeof c === 'string' ? c : c.textContent).join(''); },
      set textContent(t) { this._text = t; this.children = []; }
    };
  }

  const shadow = makeNode();
  const statusNode = makeNode();
  statusNode.className = 'status';
  shadow.append(statusNode);
  const host = { shadowRoot: shadow, setAttribute() {}, removeAttribute() {} };
  const el = Object.assign(makeNode(), { isConnected: true });
  const sentMessages = [];

  let rAfCallback = null;
  const contentCtx = vm.createContext({
    docId: 'doc-content-test',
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
    crypto: { randomUUID: () => 'para-cnt-1' },
    digest: async () => 'hashcnt123',
    inView: () => true,
    eligible: () => true,
    owned: () => false,
    statusHost: () => host,
    stampTiming() {},
    clearRecovery() {},
    scheduleRecovery() {},
    proxyIssue() {},
    partStatus() {},
    queueRetry: async () => 'ok',
    cleanText: () => ({ text: '这是用于测试流式部分渲染的中文内容', nodes: [] }),
    document: {
      querySelector: () => null,
      createElement: makeNode,
      createTextNode: t => t,
      addEventListener: () => {},
      documentElement: { append() {}, style: { setProperty() {} }, dataset: {} }
    },
    requestAnimationFrame: (cb) => { rAfCallback = cb; },
    eventController: { signal: undefined },
    locate: () => null,
    requestParagraph: () => new Promise(() => {}), // hold unresolved
    recovered() {},
    active() {},
    stop() {},
    chrome: {
      runtime: {
        sendMessage: async m => {
          sentMessages.push(m);
        }
      }
    },
    el,
    wordStates: {},
    applyWordStates() {},
    window: {}
  });

  vm.runInContext(recordTraceCode + processCode + listenerCode, contentCtx);

  // Start processing paragraph
  vm.runInContext('process(el)', contentCtx);
  for (let i = 0; i < 10; i++) await Promise.resolve();

  // Send PARAGRAPH_PARTIAL
  const partialMsg = {
    type: 'PARAGRAPH_PARTIAL',
    docId: 'doc-content-test',
    paragraphId: 'para-cnt-1',
    hash: 'hashcnt123',
    translation: 'Partial english words rendered',
    tokens: [{ i: 0, w: '测试', s: 0, e: 2 }],
    lexicon: {},
    status: 'translated'
  };

  vm.runInContext('onRuntimeMessage(partialMsg)', Object.assign(contentCtx, { partialMsg }));

  // Check DOM updated
  const translationEl = shadow.querySelector('.translation');
  assert.ok(translationEl, 'Translation element should exist in shadow root');
  assert.equal(translationEl.textContent, 'Partial english words rendered');

  // Check trace event sent
  const traceMessages = sentMessages.filter(m => m.type === 'QA_TRACE_RECORD');
  assert.ok(traceMessages.length > 0, 'QA_TRACE_RECORD should be sent');

  const partialPaintEvt = traceMessages.flatMap(m => m.events).find(e => e.event === 'partial_paint');
  assert.ok(partialPaintEvt, 'partial_paint event must be recorded');
  assert.equal(partialPaintEvt.paintedLen, 'Partial english words rendered'.length);
  assert.equal(partialPaintEvt.docId, 'doc-content-test');
  assert.equal(partialPaintEvt.paragraphId, 'para-cnt-1');

  // Verify redaction on content event
  const evtJson = JSON.stringify(partialPaintEvt);
  assert.ok(!evtJson.includes('Partial english words rendered'), 'partial_paint must not log translation text');

  // Run rAF callback and check paint_frame event
  assert.ok(typeof rAfCallback === 'function', 'rAF callback must be registered');
  rAfCallback();
  const paintFrameEvt = sentMessages.filter(m => m.type === 'QA_TRACE_RECORD').flatMap(m => m.events).find(e => e.event === 'paint_frame');
  assert.ok(paintFrameEvt, 'paint_frame event must be recorded on next frame');
  assert.equal(paintFrameEvt.paintedLen, 'Partial english words rendered'.length);
});

// ---------------------------------------------------------------------------
// Test 7: Hash Prefix Truncation (<=8 chars on 64-char input)
// ---------------------------------------------------------------------------
await test('every buffered event hash is <= 8 chars when 64-char hash is supplied', async () => {
  ctx.__qaTrace.clear();

  const sha256Hex = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
  assert.equal(sha256Hex.length, 64);
  const expectedPrefix = sha256Hex.slice(0, 8); // 'e3b0c442'

  // (1) Direct caller to recordQaTrace with 64-char hash
  ctx.__qaTrace.recordQaTrace({
    event: 'req_start',
    hash: sha256Hex,
    docId: 'doc-long-hash',
    paragraphId: 'para-long-1'
  });
  ctx.__qaTrace.recordQaTrace({
    event: 'resp_headers',
    hash: sha256Hex,
    status: 200,
    isSse: true,
    isJson: false,
    docId: 'doc-long-hash',
    paragraphId: 'para-long-1'
  });
  ctx.__qaTrace.recordQaTrace({
    event: 'done',
    hash: sha256Hex,
    cached: false,
    docId: 'doc-long-hash',
    paragraphId: 'para-long-1'
  });

  // (2) QA_TRACE_RECORD message forwarding from content script
  listeners['message']({
    type: 'QA_TRACE_RECORD',
    events: [
      {
        event: 'partial_paint',
        hash: sha256Hex,
        docId: 'doc-long-hash',
        paragraphId: 'para-long-1',
        paintedLen: 10
      },
      {
        event: 'final_paint',
        hash: sha256Hex,
        docId: 'doc-long-hash',
        paragraphId: 'para-long-1',
        finalLen: 20
      }
    ]
  });

  // (3) proxy() execution with 64-char hash
  const origFetch = ctx.fetch;
  ctx.fetch = async () => new Response('{"translation":"OK"}', {
    status: 200,
    headers: { 'content-type': 'application/json' }
  });
  await ctx.proxy(
    '/v1/translate',
    { paragraph: '测试', docId: 'doc-long-hash', paragraphId: 'para-long-2', hash: sha256Hex },
    { proxyUrl: 'http://localhost:8787' },
    { tabId: 1, docId: 'doc-long-hash', paragraphId: 'para-long-2', hash: sha256Hex, attempt: 0, batchSize: 1 },
    '123e4567-e89b-42d3-a456-426614174000',
    null,
    false
  );
  ctx.fetch = origFetch;

  // Assert every single buffered event has hash <= 8 chars and matches prefix
  const buffered = ctx.__qaTrace.getEvents();
  assert.ok(buffered.length >= 7, `Expected at least 7 events, got ${buffered.length}`);
  for (const e of buffered) {
    if (e.hash !== null) {
      assert.ok(e.hash.length <= 8, `Event "${e.event}" hash length ${e.hash.length} > 8: "${e.hash}"`);
      assert.equal(e.hash, expectedPrefix);
    }
  }

  // (4) Assert content-side recordTraceEvent directly
  const { sliceBetween } = await import('./slice-helper.mjs');
  const contentSrc = fs.readFileSync(new URL('../content.js', import.meta.url), 'utf8');
  const recordTraceCode = sliceBetween(contentSrc, /^[ \t]*function recordTraceEvent\(/m, /^[ \t]*let debugTiming\s*=\s*false;/m);
  const contentSent = [];
  const testContentCtx = vm.createContext({
    docId: 'doc-cnt-hash',
    chrome: {
      runtime: {
        sendMessage: async m => { contentSent.push(m); }
      }
    }
  });
  vm.runInContext(recordTraceCode, testContentCtx);
  testContentCtx.recordTraceEvent({
    event: 'partial_paint',
    hash: sha256Hex,
    docId: 'doc-cnt-hash',
    paragraphId: 'p-cnt-long',
    paintedLen: 12
  });
  assert.equal(contentSent.length, 1);
  const sentEvt = contentSent[0].events[0];
  assert.ok(sentEvt.hash.length <= 8, `Content event hash length ${sentEvt.hash.length} > 8`);
  assert.equal(sentEvt.hash, expectedPrefix);
});

// ---------------------------------------------------------------------------
// Test 8: Summary Logic Transport Tracking and Cache Status
// ---------------------------------------------------------------------------
await test('summary logic tracks transport and caches strictly from done.cached', async () => {
  // Case 1: JSON 200 response with no done.cached (background batch non-stream JSON)
  const batchEvents = [
    { event: 'req_start', docId: 'doc-batch', paragraphId: 'p-batch-1', hash: 'hbatch1', endpoint: '/v1/translate', t: 1000 },
    { event: 'resp_headers', docId: 'doc-batch', paragraphId: 'p-batch-1', hash: 'hbatch1', status: 200, isJson: true, isSse: false, t: 1050 },
    { event: 'done', docId: 'doc-batch', paragraphId: 'p-batch-1', hash: 'hbatch1', translationLen: 30, t: 1100 }
  ];
  const summary1 = computeSummaries(batchEvents);
  const pBatch = summary1.paragraphs.find(p => p.paragraphId === 'p-batch-1');
  assert.ok(pBatch, 'p-batch-1 must be found in summary');
  assert.equal(pBatch.transport, 'JSON', 'Transport must be JSON for isJson response');
  assert.equal(pBatch.cached, false, 'cached must be false when done has no cached:true');
  assert.equal(pBatch.status, 'done');

  // Case 2: Response where done explicitly has cached: true
  const cachedEvents = [
    { event: 'req_start', docId: 'doc-cache', paragraphId: 'p-cached-1', hash: 'hcache1', endpoint: '/v1/translate', t: 2000 },
    { event: 'resp_headers', docId: 'doc-cache', paragraphId: 'p-cached-1', hash: 'hcache1', status: 200, isJson: true, isSse: false, t: 2020 },
    { event: 'done', docId: 'doc-cache', paragraphId: 'p-cached-1', hash: 'hcache1', cached: true, translationLen: 28, t: 2030 }
  ];
  const summary2 = computeSummaries(cachedEvents);
  const pCached = summary2.paragraphs.find(p => p.paragraphId === 'p-cached-1');
  assert.ok(pCached, 'p-cached-1 must be found in summary');
  assert.equal(pCached.transport, 'JSON', 'Transport must be JSON');
  assert.equal(pCached.cached, true, 'cached must be true when done has cached:true');

  // Case 3: SSE streaming response where done has cached: false
  const sseEvents = [
    { event: 'req_start', docId: 'doc-sse', paragraphId: 'p-sse-1', hash: 'hsse1', endpoint: '/v1/translate', t: 3000 },
    { event: 'resp_headers', docId: 'doc-sse', paragraphId: 'p-sse-1', hash: 'hsse1', status: 200, isJson: false, isSse: true, t: 3040 },
    { event: 'first_chunk', docId: 'doc-sse', paragraphId: 'p-sse-1', hash: 'hsse1', bytes: 24, t: 3050 },
    { event: 'done', docId: 'doc-sse', paragraphId: 'p-sse-1', hash: 'hsse1', cached: false, translationLen: 42, t: 3200 }
  ];
  const summary3 = computeSummaries(sseEvents);
  const pSse = summary3.paragraphs.find(p => p.paragraphId === 'p-sse-1');
  assert.ok(pSse, 'p-sse-1 must be found in summary');
  assert.equal(pSse.transport, 'SSE', 'Transport must be SSE for isSse response');
  assert.equal(pSse.cached, false, 'cached must be false when done.cached is false');

  // Case 4: Request aborted before response headers
  const abortEvents = [
    { event: 'req_start', docId: 'doc-abort', paragraphId: 'p-abort-1', hash: 'habort1', endpoint: '/v1/translate', t: 4000 },
    { event: 'abort', docId: 'doc-abort', paragraphId: 'p-abort-1', hash: 'habort1', reason: 'timeout', t: 4050 }
  ];
  const summary4 = computeSummaries(abortEvents);
  const pAbort = summary4.paragraphs.find(p => p.paragraphId === 'p-abort-1');
  assert.ok(pAbort, 'p-abort-1 must be found in summary');
  assert.equal(pAbort.transport, null, 'Transport must be null when resp_headers is not received');
  assert.equal(pAbort.cached, false, 'cached must be false on aborted request');
  assert.equal(pAbort.status, 'abort');
});

if (failed > 0) {
  console.log(`\nFAIL qa-trace-test: ${failed} test(s) failed`);
  process.exit(1);
} else {
  console.log('\nPASS qa-trace-test: all tests passed');
  process.exit(0);
}
