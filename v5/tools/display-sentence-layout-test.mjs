// Unit test for SPEC v7 sentence-by-sentence layout & pairing integration.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import sentencePairs from '../lib/sentence-pairs.js';

const Node = {
  DOCUMENT_POSITION_FOLLOWING: 4,
  DOCUMENT_POSITION_PRECEDING: 2,
  ELEMENT_NODE: 1,
  TEXT_NODE: 3,
};

const NodeFilter = {
  SHOW_TEXT: 4,
  FILTER_ACCEPT: 1,
  FILTER_REJECT: 2,
  FILTER_SKIP: 3,
};

function createTreeWalker(root, _whatToShow, filter) {
  const textNodes = [];
  function collect(node) {
    if (!node) return;
    if (node.nodeType === 3) {
      if (filter && typeof filter.acceptNode === 'function') {
        if (filter.acceptNode(node) === NodeFilter.FILTER_ACCEPT) textNodes.push(node);
      } else {
        textNodes.push(node);
      }
      return;
    }
    for (const child of node.children || []) collect(child);
  }
  collect(root);
  let idx = 0;
  return { nextNode: () => textNodes[idx++] || null };
}

function matchesSimple(el, sel) {
  const s = sel.trim();
  if (!s || !el || el.nodeType !== 1) return false;
  if (s === '[data-zhext-owned]') return el.dataset?.zhextOwned !== undefined;
  if (s.startsWith('[data-') && s.endsWith(']')) {
    const attr = s.slice(6, -1);
    return el.dataset?.[attr] !== undefined || el.attributes?.[s.slice(1, -1)] !== undefined;
  }
  if (s.startsWith('.')) {
    const classes = s.split('.').filter(Boolean);
    const elClasses = String(el.className || '').split(/\s+/);
    return classes.every((c) => elClasses.includes(c));
  }
  if (s.startsWith('#')) return el.id === s.slice(1);
  if (s.includes('.')) {
    const [tag, ...classes] = s.split('.');
    if (tag && el.tagName !== tag.toUpperCase()) return false;
    const elClasses = String(el.className || '').split(/\s+/);
    return classes.every((c) => elClasses.includes(c));
  }
  return el.tagName === s.toUpperCase();
}

function matchesSelector(el, selector) {
  return String(selector).split(',').some((part) => matchesSimple(el, part));
}

function makeNode(tag = 'div') {
  const node = {
    nodeType: 1,
    tagName: tag.toUpperCase(),
    dataset: {},
    style: { cssText: '', setProperty() {} },
    children: [],
    handlers: {},
    attributes: {},
    _text: '',
    className: '',
    isConnected: true,
    parentElement: null,
    shadowRoot: null,
    replaceChildren(...items) {
      this._text = '';
      for (const old of this.children) {
        if (old && typeof old === 'object') old.parentElement = null;
      }
      this.children = [];
      this.append(...items);
    },
    set innerHTML(html) {
      this.children = [];
      this._text = '';
      if (html.includes('class="status"')) {
        const status = makeNode('span');
        status.className = 'status';
        this.append(status);
      }
      if (html.includes('class="m"')) {
        const m = makeNode('i');
        m.className = 'm';
        this.append(m);
      }
    },
    matches(sel) { return matchesSelector(this, sel); },
    closest(selector) {
      let curr = this;
      while (curr) {
        if (matchesSelector(curr, selector)) return curr;
        curr = curr.parentElement;
      }
      return null;
    },
    contains(other) {
      if (other === this) return true;
      for (const child of this.children) {
        if (child === other || (child?.contains && child.contains(other))) return true;
      }
      return false;
    },
    getBoundingClientRect: () => ({ top: 10, bottom: 50, left: 0, right: 100, width: 100, height: 40 }),
    attachShadow() {
      const shadow = makeNode('shadow');
      shadow.parentElement = this;
      this.shadowRoot = shadow;
      return shadow;
    },
    append(...items) {
      for (const item of items) {
        const child = typeof item === 'string' ? makeTextNode(item) : item;
        if (!child) continue;
        if (child.parentElement && child.parentElement !== this) {
          const idx = child.parentElement.children.indexOf(child);
          if (idx >= 0) child.parentElement.children.splice(idx, 1);
        }
        child.parentElement = this;
        child.isConnected = this.isConnected;
        this.children.push(child);
      }
    },
    insertBefore(item, before) {
      if (item && typeof item === 'object') item.parentElement = this;
      const idx = this.children.indexOf(before);
      if (idx >= 0) this.children.splice(idx, 0, item);
      else this.children.push(item);
    },
    addEventListener(type, fn) { (this.handlers[type] ||= []).push(fn); },
    removeEventListener(type, fn) {
      const list = this.handlers[type];
      if (list) {
        const idx = list.indexOf(fn);
        if (idx >= 0) list.splice(idx, 1);
      }
    },
    setAttribute(k, v) { this.attributes[k] = String(v); },
    getAttribute(k) { return this.attributes[k] ?? null; },
    removeAttribute(k) { delete this.attributes[k]; },
    remove() {
      this.isConnected = false;
      if (this.parentElement) {
        const idx = this.parentElement.children.indexOf(this);
        if (idx >= 0) this.parentElement.children.splice(idx, 1);
        this.parentElement = null;
      }
    },
    querySelector(selector) {
      for (const child of this.children) {
        if (!child || child.nodeType !== 1) continue;
        if (matchesSelector(child, selector)) return child;
        const found = child.querySelector?.(selector);
        if (found) return found;
      }
      return null;
    },
    querySelectorAll(selector) {
      const out = [];
      for (const child of this.children) {
        if (!child || child.nodeType !== 1) continue;
        if (matchesSelector(child, selector)) out.push(child);
        if (child.querySelectorAll) out.push(...child.querySelectorAll(selector));
      }
      return out;
    },
    get textContent() {
      return this._text + this.children.map((c) => (typeof c === 'string' ? c : c?.textContent || '')).join('');
    },
    set textContent(v) {
      this._text = String(v);
      for (const old of this.children) {
        if (old && typeof old === 'object') old.parentElement = null;
      }
      this.children = [];
    },
  };
  node.classList = {
    add(...cls) {
      const set = new Set(String(node.className || '').split(/\s+/).filter(Boolean));
      cls.forEach((c) => set.add(c));
      node.className = [...set].join(' ');
    },
    remove(...cls) {
      const set = new Set(String(node.className || '').split(/\s+/).filter(Boolean));
      cls.forEach((c) => set.delete(c));
      node.className = [...set].join(' ');
    },
    contains: (c) => String(node.className || '').split(/\s+/).includes(c),
  };
  return node;
}

function makeTextNode(text) {
  return {
    nodeType: 3,
    nodeValue: String(text),
    get textContent() { return this.nodeValue; },
    set textContent(v) { this.nodeValue = String(v); },
    parentElement: null,
    isConnected: true,
  };
}

function createContentEnv({ paragraphText, tag = 'p', onRequest, skipSentencePairs = false, customPairsApi = null }) {
  let uuidCounter = 0;
  const root = makeNode('html');
  root.dataset.zhextBilingual = 'on';
  const body = makeNode('body');
  root.append(body);
  const main = makeNode('main');
  body.append(main);

  const el = makeNode(tag);
  el.id = 'p-target';
  const tn = makeTextNode(paragraphText);
  tn.parentElement = el;
  el.append(tn);
  main.append(el);

  let ioCallback = null;
  const messages = [];
  const runtimeListeners = [];

  const context = vm.createContext({
    console,
    Node,
    NodeFilter,
    HTMLElement: class {},
    window: { __zhextContent: false, addEventListener: () => {} },
    location: { href: 'https://zh.wikipedia.org/wiki/茶', origin: 'https://zh.wikipedia.org', pathname: '/wiki/茶' },
    document: {
      documentElement: root,
      body,
      visibilityState: 'visible',
      createElement: makeNode,
      createTextNode: makeTextNode,
      createTreeWalker,
      createRange: () => ({
        setStart() {},
        setEnd() {},
        collapsed: false,
        toString: () => '',
        surroundContents(span) {
          if (span && span.dataset?.word) span.append(makeTextNode(span.dataset.word));
        },
      }),
      querySelector: (sel) => (sel === 'body' ? body : sel === 'html' ? root : root.querySelector(sel)),
      querySelectorAll: (sel) => root.querySelectorAll(sel),
      addEventListener: () => {},
      removeEventListener: () => {},
    },
    innerHeight: 800,
    scrollY: 0,
    crypto: {
      randomUUID: () => `doc-sent-p-${++uuidCounter}`,
      subtle: { digest: async (_algo, bytes) => crypto.subtle.digest('SHA-256', bytes) },
    },
    TextEncoder,
    Uint8Array,
    CSS: { escape: (s) => s },
    setTimeout,
    clearTimeout,
    requestAnimationFrame: (fn) => fn(),
    IntersectionObserver: class {
      constructor(cb, opts) { if (opts?.rootMargin) ioCallback = cb; }
      observe() {}
      unobserve() {}
      disconnect() {}
    },
    MutationObserver: class { observe() {} disconnect() {} },
    AbortController,
    chrome: {
      storage: {
        local: { get: async () => ({ 'v5.bilingualOn': true, 'v5.wordStates': {} }) },
        onChanged: { addListener() {}, removeListener() {} },
      },
      runtime: {
        onMessage: {
          addListener: (fn) => runtimeListeners.push(fn),
          removeListener: (fn) => {
            const idx = runtimeListeners.indexOf(fn);
            if (idx >= 0) runtimeListeners.splice(idx, 1);
          },
        },
        sendMessage: async (msg) => {
          messages.push(msg);
          if (msg.type === 'PARAGRAPH_REQUEST') return onRequest(msg);
          return { ok: true };
        },
      },
    },
  });
  context.globalThis = context;
  context.window.globalThis = context;

  if (customPairsApi) {
    context.ZX_SENTENCE_PAIRS = customPairsApi;
  } else if (!skipSentencePairs) {
    vm.runInContext(fs.readFileSync(new URL('../lib/sentence-pairs.js', import.meta.url), 'utf8'), context);
  }
  vm.runInContext(fs.readFileSync(new URL('../lib/dom-extract.js', import.meta.url), 'utf8'), context); vm.runInContext(fs.readFileSync(new URL('../content.js', import.meta.url), 'utf8'), context);

  return {
    el,
    messages,
    triggerIO: () => ioCallback([{
      target: el,
      isIntersecting: true,
      intersectionRect: { width: 100, height: 40 },
      boundingClientRect: { top: 10, bottom: 50 },
    }]),
    dispatchRuntimeMessage: (msg) => { for (const fn of runtimeListeners) fn(msg); },
    getLine: () => el.querySelector('[data-zhext-owned]')?.shadowRoot?.querySelector('.translation'),
    getTraceEvents: () => messages.filter((m) => m.type === 'QA_TRACE_RECORD').flatMap((m) => m.events || []),
  };
}

let passes = 0;
let failures = 0;
async function test(name, fn) {
  try {
    await fn();
    passes++;
    console.log('PASS', name);
  } catch (err) {
    failures++;
    console.error('FAIL', name, err.stack || err);
  }
}

// 1. Abbreviations like var., e.g., i.e., U.S., et al. must NOT break sentence pairing
await test('1. English abbreviations (var., e.g., i.e., U.S., et al.) stay paired 1:1', async () => {
  const zh = '现代茶树包括变种（如台湾山茶）。例如绿茶和红茶（即常见茶类）在美国市场很常见。相关研究见张三等人的论文。';
  const en = 'Modern tea includes Camellia japonica var. formosana. Common types, e.g. green tea, i.e. non-fermented and fermented teas, are popular in the U.S. market. See Smith et al. for details.';

  const res = sentencePairs.pairSentences(zh, en);
  assert.equal(res.ok, true, 'Abbreviations must not cause false sentence split mismatch');
  assert.equal(res.pairs.length, 3);

  const env = createContentEnv({
    paragraphText: zh,
    onRequest: async () => ({ ok: true, data: { status: 'translated', translation: en, tokens: [], lexicon: {} } }),
  });
  env.triggerIO();
  await new Promise((r) => setTimeout(r, 50));

  const line = env.getLine();
  assert.equal(line.className, 'translation', 'DOM must render single immersive .translation block');
  assert.equal(line.querySelectorAll('.sentence-pair').length, 0, 'Must render 0 .sentence-pair blocks');
  assert.equal(/\p{Script=Han}/u.test(line.textContent), false, 'Translation block must not duplicate Chinese');
  const fp = env.getTraceEvents().filter((e) => e.event === 'final_paint').at(-1);
  assert.equal(fp?.pairOk, true, 'Internal pairing telemetry must record pairOk: true');
  assert.equal(fp?.pairCount, 3, 'Internal pairing telemetry must record pairCount: 3');
});

// 2. PARAGRAPH_ALIGNED with partial: true (incomplete alignment) preserves immersive layout & pairOk telemetry
await test('2. PARAGRAPH_ALIGNED with partial:true preserves immersive single-block layout and pairOk telemetry', async () => {
  const zh = '中国是茶的故乡。茶文化源远流长。人们喜欢喝茶。';
  const en = 'China is the homeland of tea. Tea culture has a long history. People like drinking tea.';
  const env = createContentEnv({
    paragraphText: zh,
    onRequest: async () => ({
      ok: true,
      data: {
        status: 'translated',
        translation: en,
        tokens: [{ i: 0, w: '中国', s: 0, e: 2 }, { i: 5, w: '茶', s: 19, e: 20 }],
        lexicon: { 中国: { pinyin: 'zhōng guó' }, 茶: { pinyin: 'chá' } },
      },
    }),
  });
  env.triggerIO();
  await new Promise((r) => setTimeout(r, 50));

  let line = env.getLine();
  assert.equal(line.querySelectorAll('.sentence-pair').length, 0, 'Initial final_paint must have 0 .sentence-pair blocks');
  assert.equal(env.getTraceEvents().filter((e) => e.event === 'final_paint').at(-1)?.pairCount, 3);

  const req = env.messages.find((m) => m.type === 'PARAGRAPH_REQUEST');
  env.dispatchRuntimeMessage({
    type: 'PARAGRAPH_ALIGNED',
    docId: req.docId,
    paragraphId: req.paragraphId,
    hash: req.hash,
    status: 'ok',
    alignmentReady: true,
    partial: true,
    translation: en,
    links: [{ t: '0', e: 'China', span: [0, 5], status: 'ok' }],
  });
  await new Promise((r) => setTimeout(r, 30));

  line = env.getLine();
  assert.equal(line.className, 'translation', 'PARAGRAPH_ALIGNED partial:true must keep .translation');
  assert.equal(line.querySelectorAll('.sentence-pair').length, 0, 'Must have 0 .sentence-pair blocks after partial alignment');
  assert.deepEqual(line.querySelectorAll('.translation-token').map((n) => n.dataset.tokenId), ['0']);
  assert.equal(env.getTraceEvents().filter((e) => e.event === 'final_paint').at(-1)?.pairOk, true);
});

// 3. Token links are scoped strictly to the containing sentence pair & final_paint records pairOk/pairCount
await test('3. Token links bound cleanly inside immersive block and final_paint logs pairOk/pairCount', async () => {
  const zh = '中国有很多好茶。这些茶非常清香。';
  const en = 'China has tea. Tea is fragrant.';
  const env = createContentEnv({
    paragraphText: zh,
    onRequest: async () => ({
      ok: true,
      data: {
        status: 'ok',
        alignmentReady: true,
        translation: en,
        tokens: [
          { i: 10, w: '茶', s: 6, e: 7 },
          { i: 20, w: '茶', s: 10, e: 11 },
        ],
        links: [
          { t: 10, e: 'tea', span: [10, 13], status: 'ok' },
          { t: 20, e: 'Tea', span: [15, 18], status: 'ok' },
        ],
        lexicon: { 茶: { pinyin: 'chá' } },
      },
    }),
  });
  env.triggerIO();
  await new Promise((r) => setTimeout(r, 50));

  const line = env.getLine();
  assert.equal(line.querySelectorAll('.sentence-pair').length, 0);
  const toks = line.querySelectorAll('.translation-token').map((n) => ({ id: n.dataset.tokenId, text: n.textContent }));
  assert.deepEqual(toks, [{ id: '10', text: 'tea' }, { id: '20', text: 'Tea' }], 'Tokens 10 and 20 must both bind in order');

  const fps = env.getTraceEvents().filter((e) => e.event === 'final_paint');
  assert.ok(fps.length >= 1, 'final_paint must be recorded');
  assert.equal(fps.at(-1).pairOk, true, 'final_paint must record pairOk: true');
  assert.equal(fps.at(-1).pairCount, 2, 'final_paint must record pairCount: 2');
  assert.equal(fps.at(-1).fallbackReason, null, 'pairOk:true must have fallbackReason: null');
  assert.equal(fps.at(-1).zhCount, 2, 'Must record zhCount: 2');
  assert.equal(fps.at(-1).enCount, 2, 'Must record enCount: 2');
  assert.equal(fps.at(-1).splitZhOk, true, 'Must record splitZhOk: true');
  assert.equal(fps.at(-1).splitEnOk, true, 'Must record splitEnOk: true');
});

// 4. START_CONTENT injects lib/sentence-pairs.js into ISOLATED world before content.js
await test('4. background START_CONTENT injects lib/sentence-pairs.js before content.js', async () => {
  const bgSrc = fs.readFileSync(new URL('../background.js', import.meta.url), 'utf8');
  const injections = [];
  const events = {};
  const chrome = {
    runtime: {
      onMessage: { addListener: (fn) => (events.message = fn) },
      onInstalled: { addListener: () => {} },
    },
    storage: {
      session: { get: async () => ({}), set: async () => {}, remove: async () => {} },
      local: { get: async (d) => ({ ...d }) },
    },
    action: { onClicked: { addListener: () => {} } },
    sidePanel: { setOptions: async () => {} },
    tabs: {
      onRemoved: { addListener: () => {} },
      onUpdated: { addListener: () => {} },
      onActivated: { addListener: () => {} },
      sendMessage: async () => {},
    },
    scripting: {
      executeScript: async (opts) => {
        injections.push(opts);
        return [{ frameId: 0, result: true }];
      },
    },
  };
  const bgCtx = vm.createContext({
    chrome,
    importScripts(...paths) {
      for (const p of paths) vm.runInContext(fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8'), bgCtx);
    },
    URL,
    Intl,
    console,
    setTimeout,
    setInterval,
    clearInterval,
  });
  vm.runInContext(bgSrc, bgCtx);

  await new Promise((resolve) =>
    events.message(
      { type: 'START_CONTENT' },
      { tab: { id: 7 }, frameId: 0, url: 'https://zh.wikipedia.org/wiki/茶', documentId: 'doc-1' },
      resolve
    )
  );

  const injectedFiles = injections.flatMap((x) => x.files || []);
  const pairsIdx = injectedFiles.indexOf('lib/sentence-pairs.js');
  const contentIdx = injectedFiles.indexOf('content.js');
  assert.ok(pairsIdx >= 0, 'START_CONTENT must inject lib/sentence-pairs.js');
  assert.ok(contentIdx > pairsIdx, 'lib/sentence-pairs.js must be injected before content.js');
});

// 5. Streaming partial stays single block then converts to pairs without extra PARAGRAPH_REQUEST; silent fallback on mismatch
await test('5. Streaming partial -> final converts to pairs without extra request; mismatch silently falls back', async () => {
  let finishReq;
  const zh = '第一句！第二句？第三句。';
  const en = 'First sentence! Second sentence? Third sentence.';
  const env = createContentEnv({
    paragraphText: zh,
    onRequest: () => new Promise((r) => { finishReq = r; }),
  });
  env.triggerIO();
  await new Promise((r) => setTimeout(r, 30));

  const reqs = env.messages.filter((m) => m.type === 'PARAGRAPH_REQUEST');
  assert.equal(reqs.length, 1);
  const req = reqs[0];

  env.dispatchRuntimeMessage({
    type: 'PARAGRAPH_PARTIAL',
    docId: req.docId,
    paragraphId: req.paragraphId,
    hash: req.hash,
    translation: 'First sentence! Second',
  });
  assert.equal(env.getLine().querySelectorAll('.sentence-pair').length, 0, 'Streaming partial does not split pairs');

  finishReq({ ok: true, data: { status: 'translated', translation: en, tokens: [], lexicon: {} } });
  await new Promise((r) => setTimeout(r, 50));

  assert.equal(env.messages.filter((m) => m.type === 'PARAGRAPH_REQUEST').length, 1, 'No extra request on pairing');
  assert.equal(env.getLine().querySelectorAll('.sentence-pair').length, 0, 'Final state keeps 0 sentence-pair blocks');
  assert.equal(env.getLine().textContent, en, 'Final state renders continuous English');
  const fpOk = env.getTraceEvents().filter((e) => e.event === 'final_paint').at(-1);
  assert.equal(fpOk?.pairOk, true);
  assert.equal(fpOk?.pairCount, 3);

  // Also check silent fallback on genuine mismatch
  const envMismatch = createContentEnv({
    paragraphText: '这是第一句话的内容。这是第二句话的内容。',
    onRequest: async () => ({
      ok: true,
      data: { status: 'translated', translation: 'Merged into one English sentence.', tokens: [], lexicon: {} },
    }),
  });
  envMismatch.triggerIO();
  await new Promise((r) => setTimeout(r, 50));
  const mLine = envMismatch.getLine();
  assert.equal(mLine.className, 'translation');
  assert.equal(mLine.querySelectorAll('.sentence-pair').length, 0);
  const mFp = envMismatch.getTraceEvents().filter((e) => e.event === 'final_paint').at(-1);
  assert.equal(mFp?.pairOk, false);
  assert.equal(mFp?.pairCount, 1);
  assert.equal(mFp?.fallbackReason, 'count_mismatch', 'Count mismatch must record fallbackReason: count_mismatch');
  assert.equal(mFp?.zhCount, 2, 'Must record zhCount: 2');
  assert.equal(mFp?.enCount, 1, 'Must record enCount: 1');
  assert.equal(mFp?.splitZhOk, true, 'Must record splitZhOk: true');
  assert.equal(mFp?.splitEnOk, true, 'Must record splitEnOk: true');
});

// 6. SPEC §3.1: closing quotes/brackets stick to sentence end; headings & list items stay single pair
await test('6. Closing quotes/brackets and heading/list single-pair rules', async () => {
  const zh = '古籍说道：「茶为南方嘉木。」（另见《茶经》。）现代人仍喜饮茶。';
  const en = 'The classic says: "Tea is a fine tree of the south." (See also "The Classic of Tea".) Modern people still enjoy drinking tea.';
  const paired = sentencePairs.pairSentences(zh, en);
  assert.equal(paired.ok, true);
  assert.equal(paired.pairs.length, 3);
  assert.equal(paired.pairs[0].zh, '古籍说道：「茶为南方嘉木。」');
  assert.equal(paired.pairs[1].zh, '（另见《茶经》。）');

  const listEnv = createContentEnv({
    tag: 'li',
    paragraphText: '列表项一：绿茶讲究清香！不发酵。',
    onRequest: async () => ({
      ok: true,
      data: { status: 'translated', translation: 'Item 1: Green tea values fragrance! Unfermented.', tokens: [], lexicon: {} },
    }),
  });
  listEnv.triggerIO();
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(listEnv.getLine().querySelectorAll('.sentence-pair').length, 0, 'List item renders 0 sentence-pair blocks');
  assert.equal(listEnv.getLine().textContent, 'Item 1: Green tea values fragrance! Unfermented.');
  assert.equal(listEnv.getTraceEvents().filter((e) => e.event === 'final_paint').at(-1)?.pairCount, 1);
});

// 7. QA trace diagnostics: fallbackReason taxonomy (api_missing, empty, count_mismatch, split_error, other) and text redaction
await test('7. final_paint fallbackReason taxonomy and text redaction verification', async () => {
  // Case 7a: api_missing (lib/sentence-pairs.js not loaded)
  const envMissing = createContentEnv({
    skipSentencePairs: true,
    paragraphText: '中国茶文化历史非常悠久。',
    onRequest: async () => ({
      ok: true,
      data: { status: 'translated', translation: 'Chinese tea culture has a long history.', tokens: [], lexicon: {} },
    }),
  });
  envMissing.triggerIO();
  await new Promise((r) => setTimeout(r, 40));
  const fpMissing = envMissing.getTraceEvents().filter((e) => e.event === 'final_paint').at(-1);
  assert.ok(fpMissing, 'final_paint must exist for api_missing case');
  assert.equal(fpMissing.pairOk, false);
  assert.equal(fpMissing.fallbackReason, 'api_missing', 'Missing pairSentences must record fallbackReason: api_missing');
  assert.equal(fpMissing.zhCount, null);
  assert.equal(fpMissing.enCount, null);

  // Case 7b: empty translation
  const envEmpty = createContentEnv({
    paragraphText: '茶是一种健康的天然饮品。',
    onRequest: async () => ({
      ok: true,
      data: { status: 'offline', translation: '', tokens: [], lexicon: {} },
    }),
  });
  envEmpty.triggerIO();
  await new Promise((r) => setTimeout(r, 40));
  const fpEmpty = envEmpty.getTraceEvents().filter((e) => e.event === 'final_paint').at(-1);
  assert.ok(fpEmpty, 'final_paint must exist for empty translation');
  assert.equal(fpEmpty.pairOk, false);
  assert.equal(fpEmpty.fallbackReason, 'empty', 'Empty translation must record fallbackReason: empty');
  assert.equal(fpEmpty.zhCount, 1);
  assert.equal(fpEmpty.enCount, 0);

  // Case 7c: split_error (split function throws)
  const envError = createContentEnv({
    customPairsApi: {
      splitZh: () => { throw new Error('splitZh failed'); },
      splitEn: () => [],
      pairSentences: () => { throw new Error('pair failed'); },
    },
    paragraphText: '茶叶最早起源于古代中国。',
    onRequest: async () => ({
      ok: true,
      data: { status: 'translated', translation: 'Tea originated in China.', tokens: [], lexicon: {} },
    }),
  });
  envError.triggerIO();
  await new Promise((r) => setTimeout(r, 40));
  const fpError = envError.getTraceEvents().filter((e) => e.event === 'final_paint').at(-1);
  assert.ok(fpError, 'final_paint must exist for split_error');
  assert.equal(fpError.pairOk, false);
  assert.equal(fpError.fallbackReason, 'split_error', 'Thrown error must record fallbackReason: split_error');

  // Case 7d: other (status waiting or translation '待确认')
  const envWaiting = createContentEnv({
    paragraphText: '茶叶在日常生活中很常见。',
    onRequest: async () => ({
      ok: true,
      data: { status: 'waiting', translation: '待确认', tokens: [], lexicon: {}, error: { retryDelay: 0.001, message: 'waiting' } },
    }),
  });
  envWaiting.triggerIO();
  await new Promise((r) => setTimeout(r, 40));
  const fpWaiting = envWaiting.getTraceEvents().filter((e) => e.event === 'final_paint').at(-1);
  assert.ok(fpWaiting, 'final_paint must exist for waiting/待确认');
  assert.equal(fpWaiting.pairOk, false);
  assert.equal(fpWaiting.fallbackReason, 'other', 'Waiting/待确认 must record fallbackReason: other');

  const envPending = createContentEnv({
    paragraphText: '中国是世界上最早饮茶的国家。',
    onRequest: async () => ({
      ok: true,
      data: { status: 'fallback', translation: '待确认', tokens: [], lexicon: {} },
    }),
  });
  envPending.triggerIO();
  await new Promise((r) => setTimeout(r, 40));
  const fpPending = envPending.getTraceEvents().filter((e) => e.event === 'final_paint').at(-1);
  assert.ok(fpPending, 'final_paint must exist for fallback/待确认');
  assert.equal(fpPending.pairOk, false);
  assert.equal(fpPending.fallbackReason, 'other', 'Pending translation must record fallbackReason: other');

  // Case 7e: Verify no full text / translation strings leak into final_paint trace events
  for (const fp of [fpMissing, fpEmpty, fpError, fpWaiting, fpPending]) {
    assert.equal('text' in fp, false, 'final_paint must not have text property');
    assert.equal('translation' in fp, false, 'final_paint must not have translation property');
    assert.equal('paragraph' in fp, false, 'final_paint must not have paragraph property');
  }
});

// 8. R5 marker pairing on r4-wiki-tea-repro A/B vs official unmarked control
await test('8. R5 marker pairing on r4-wiki-tea-repro A/B succeeds without 【n】 leaks while unmarked r4 stays count_mismatch', async () => {
  const repro = JSON.parse(
    fs.readFileSync(new URL('./fixtures/r4-wiki-tea-repro.json', import.meta.url), 'utf8')
  );

  // 8a. Paragraph A with simulated 【1】..【5】 markers + streaming partial + PARAGRAPH_ALIGNED links
  const zhA = repro.paragraphA.zh;
  const markedEnA = [
    '【1】In pre-Qin and Han dynasty literature, tea had not yet become a standalone term, and its name was mostly expressed using the loanword 荼 ().',
    '【2】The *Erya: Shi Mu* records: "槚 (), Kǔ Tú."',
    '【3】Guo Pu comments: "The tree is small like a gardenia, its leaves appear in winter and can be boiled into a soup to drink.',
    '【4】Those harvested early are called Tú, those harvested late are called Míng, and one of its names is Chǔn (). The people of Shu call it Kǔ Tú." [11]',
    '【5】Here, 荼 is clearly pointing to the leaf of a woody plant that is "bitter in taste and can be boiled for drinking," matching the characteristics of herbal tea in later generations.',
  ].join(' ');
  const chunStart = zhA.indexOf('荈');
  const chunEnStart = markedEnA.indexOf('Chǔn');

  let finishA;
  const envA = createContentEnv({
    paragraphText: zhA,
    onRequest: () => new Promise((r) => { finishA = r; }),
  });
  envA.triggerIO();
  await new Promise((r) => setTimeout(r, 30));

  const reqA = envA.messages.find((m) => m.type === 'PARAGRAPH_REQUEST');
  assert.ok(reqA, 'Paragraph A must send PARAGRAPH_REQUEST');
  assert.equal(reqA.paragraph, zhA, 'content must send raw unstamped Chinese in msg.paragraph');

  // Streaming partial may render single block, must strip 【1】 from displayed text
  envA.dispatchRuntimeMessage({
    type: 'PARAGRAPH_PARTIAL',
    docId: reqA.docId,
    paragraphId: reqA.paragraphId,
    hash: reqA.hash,
    translation: '【1】In pre-Qin and Han dynasty literature, tea had not yet',
  });
  const partialTextA = envA.getLine()?.textContent || '';
  assert.equal(/【\s*\d+\s*】/.test(partialTextA), false, 'Partial render must not expose 【n】 markers');

  finishA({
    ok: true,
    data: {
      status: 'translated',
      translation: markedEnA,
      tokens: [{ i: 41, w: '荈', s: chunStart, e: chunStart + 1 }],
      lexicon: { 荈: { pinyin: 'chuǎn' } },
    },
  });
  await new Promise((r) => setTimeout(r, 40));

  let lineA = envA.getLine();
  assert.equal(lineA.className, 'translation', 'Paragraph A renders single .translation block');
  assert.equal(lineA.querySelectorAll('.sentence-pair').length, 0, 'Paragraph A must have 0 .sentence-pair blocks');
  assert.equal(lineA.querySelectorAll('.zh-sent').length, 0, 'Paragraph A must have 0 .zh-sent blocks');
  assert.equal(/【\s*\d+\s*】/.test(lineA.textContent || ''), false, 'Paragraph A .translation must not contain 【n】');
  assert.ok(lineA.textContent.includes('[11]'), 'Citation [11] stays intact');

  let fpA = envA.getTraceEvents().filter((e) => e.event === 'final_paint').at(-1);
  assert.equal(fpA.pairOk, true);
  assert.equal(fpA.pairCount, 5);
  assert.equal(fpA.fallbackReason, null);
  assert.equal(fpA.zhCount, 5);
  assert.equal(fpA.enCount, 5, 'final_paint enCount must reflect marker-paired 5 sentences, not splitEn 6');

  // Now deliver PARAGRAPH_ALIGNED -> must remain 5 pairs and bind token 41 inside pair 4
  envA.dispatchRuntimeMessage({
    type: 'PARAGRAPH_ALIGNED',
    docId: reqA.docId,
    paragraphId: reqA.paragraphId,
    hash: reqA.hash,
    status: 'ok',
    alignmentReady: true,
    translation: markedEnA,
    tokens: [{ i: 41, w: '荈', s: chunStart, e: chunStart + 1 }],
    links: [{ t: '41', e: 'Chǔn', span: [chunEnStart, chunEnStart + 4], status: 'ok' }],
  });
  await new Promise((r) => setTimeout(r, 30));
  lineA = envA.getLine();
  assert.equal(lineA.querySelectorAll('.sentence-pair').length, 0, 'PARAGRAPH_ALIGNED keeps 0 .sentence-pair blocks');
  assert.deepEqual(
    lineA.querySelectorAll('.translation-token').map((n) => n.dataset.tokenId),
    ['41'],
    'Sentence 4 token link must bind to token 41 after marker stripping'
  );
  fpA = envA.getTraceEvents().filter((e) => e.event === 'final_paint').at(-1);
  assert.equal(fpA.pairOk, true);
  assert.equal(fpA.pairCount, 5);
  assert.equal(fpA.fallbackReason, null);
  assert.equal(fpA.zhCount, 5);
  assert.equal(fpA.enCount, 5);

  // 8b. Paragraph B with simulated 【1】 marker -> 1 pair, no 【1】 in DOM
  const zhB = repro.paragraphB.zh;
  const markedEnB = `【1】${repro.paragraphB.en}`;
  const envB = createContentEnv({
    paragraphText: zhB,
    onRequest: async () => ({
      ok: true,
      data: { status: 'translated', translation: markedEnB, tokens: [], lexicon: {} },
    }),
  });
  envB.triggerIO();
  await new Promise((r) => setTimeout(r, 40));

  const lineB = envB.getLine();
  assert.equal(lineB.className, 'translation', 'Paragraph B with 【1】 renders clean .translation');
  assert.equal(lineB.querySelectorAll('.sentence-pair').length, 0, 'Paragraph B must render 0 .sentence-pair blocks');
  assert.equal(/【\s*\d+\s*】/.test(lineB.textContent || ''), false, 'Paragraph B .translation must not contain 【1】');
  const fpB = envB.getTraceEvents().filter((e) => e.event === 'final_paint').at(-1);
  assert.equal(fpB.pairOk, true);
  assert.equal(fpB.pairCount, 1);
  assert.equal(fpB.fallbackReason, null);
  assert.equal(fpB.zhCount, 1);
  assert.equal(fpB.enCount, 1, 'final_paint enCount must reflect marker-paired 1 sentence, not splitEn 3');

  // 8c. Official unmarked r4 translations still evaluate to count_mismatch (control)
  const envCtrlA = createContentEnv({
    paragraphText: zhA,
    onRequest: async () => ({
      ok: true,
      data: { status: 'translated', translation: repro.paragraphA.en, tokens: [], lexicon: {} },
    }),
  });
  envCtrlA.triggerIO();
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(envCtrlA.getLine().querySelectorAll('.sentence-pair').length, 0);
  const fpCtrlA = envCtrlA.getTraceEvents().filter((e) => e.event === 'final_paint').at(-1);
  assert.equal(fpCtrlA.pairOk, false);
  assert.equal(fpCtrlA.fallbackReason, 'count_mismatch');
  assert.equal(fpCtrlA.zhCount, 5);
  assert.equal(fpCtrlA.enCount, 6);

  const envCtrlB = createContentEnv({
    paragraphText: zhB,
    onRequest: async () => ({
      ok: true,
      data: { status: 'translated', translation: repro.paragraphB.en, tokens: [], lexicon: {} },
    }),
  });
  envCtrlB.triggerIO();
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(envCtrlB.getLine().querySelectorAll('.sentence-pair').length, 0);
  const fpCtrlB = envCtrlB.getTraceEvents().filter((e) => e.event === 'final_paint').at(-1);
  assert.equal(fpCtrlB.pairOk, false);
  assert.equal(fpCtrlB.fallbackReason, 'count_mismatch');
  assert.equal(fpCtrlB.zhCount, 1);
  assert.equal(fpCtrlB.enCount, 3);
});

// 9. Out-of-order / missing markers fall back silently without leaking 【n】 in rendered English
await test('9. Missing or out-of-order markers trigger markers_out_of_order fallback and strip 【n】 from English', async () => {
  const zh = '第一句。第二句。第三句。';

  // Out-of-order 1, 3, 2
  const envReorder = createContentEnv({
    paragraphText: zh,
    onRequest: async () => ({
      ok: true,
      data: { status: 'translated', translation: '【1】First. 【3】Third. 【2】Second.', tokens: [], lexicon: {} },
    }),
  });
  envReorder.triggerIO();
  await new Promise((r) => setTimeout(r, 40));
  const lineR = envReorder.getLine();
  assert.equal(lineR.querySelectorAll('.sentence-pair').length, 0, 'Out-of-order markers must fall back to whole block');
  assert.equal(/【\s*\d+\s*】/.test(lineR.textContent || ''), false, 'Fallback English must strip 【n】 markers');
  assert.equal(lineR.textContent, 'First. Third. Second.');
  const fpR = envReorder.getTraceEvents().filter((e) => e.event === 'final_paint').at(-1);
  assert.equal(fpR.pairOk, false);
  assert.equal(fpR.pairCount, 1);
  assert.equal(fpR.fallbackReason, 'markers_out_of_order');
  assert.equal(fpR.zhCount, 3);
  assert.equal(fpR.enCount, 3);

  // Missing marker 2 (only 【1】 and 【3】)
  const envMissing = createContentEnv({
    paragraphText: zh,
    onRequest: async () => ({
      ok: true,
      data: { status: 'translated', translation: '【1】First. 【3】Third.', tokens: [], lexicon: {} },
    }),
  });
  envMissing.triggerIO();
  await new Promise((r) => setTimeout(r, 40));
  const lineM = envMissing.getLine();
  assert.equal(lineM.querySelectorAll('.sentence-pair').length, 0);
  assert.equal(/【\s*\d+\s*】/.test(lineM.textContent || ''), false, 'Fallback English must strip 【n】 markers on gap');
  const fpM = envMissing.getTraceEvents().filter((e) => e.event === 'final_paint').at(-1);
  assert.equal(fpM.pairOk, false);
  assert.equal(fpM.fallbackReason, 'markers_out_of_order');
  assert.equal(fpM.zhCount, 3);
  assert.equal(fpM.enCount, 2);
});

console.log(`SUMMARY passes=${passes} failures=${failures}`);
if (failures > 0) process.exit(1);
