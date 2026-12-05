// Unit test for Phil 2026-11-11 Immersive Translation Layout specification:
// 1. Exactly 1 English translation block inserted below paragraph; 0 duplicate Chinese sentence blocks.
// 2. Translation block contains no duplicated Chinese characters.
// 3. Original paragraph remains in-place, original links/innerHTML preserved without Chinese duplication.
// 4. Partial streaming and error text strip markers (【n】, [Sn], [n] <= expectedCount) while preserving citation [23].
// 5. Error state displays stripped existing English + small "Translation failed. Please retry later.".
// 6. Wide card / side panel can still extract containing sentence English for clicked word.
// 7. Bilingual toggle off hides the translation block without affecting original paragraph.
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
    style: {
      cssText: '',
      setProperty(k, v) { this[k] = v; },
      getPropertyValue(k) { return this[k] || ''; },
    },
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
    get innerHTML() {
      return this.children.map((c) => (c.nodeType === 3 ? c.nodeValue : `<${c.tagName.toLowerCase()}>${c.innerHTML}</${c.tagName.toLowerCase()}>`)).join('');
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

function createContentEnv({ paragraphText, tag = 'p', onRequest, withLink = false }) {
  let uuidCounter = 0;
  const root = makeNode('html');
  root.dataset.zhextBilingual = 'on';
  const body = makeNode('body');
  root.append(body);
  const main = makeNode('main');
  body.append(main);

  const el = makeNode(tag);
  el.id = 'p-target';
  if (withLink) {
    const a = makeNode('a');
    a.setAttribute('href', 'https://zh.wikipedia.org/wiki/茶');
    a.append(makeTextNode('茶'));
    el.append(makeTextNode('中国是'), a, makeTextNode('的故乡。茶文化源远流长。'));
  } else {
    el.append(makeTextNode(paragraphText));
  }
  main.append(el);

  let ioCallback = null;
  const messages = [];
  const runtimeListeners = [];
  let storageState = { 'v5.bilingualOn': true, 'v5.wordStates': {} };
  const storageListeners = [];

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
        local: {
          get: async () => storageState,
          set: async (obj) => { Object.assign(storageState, obj); },
        },
        onChanged: {
          addListener: (fn) => storageListeners.push(fn),
          removeListener: (fn) => {
            const idx = storageListeners.indexOf(fn);
            if (idx >= 0) storageListeners.splice(idx, 1);
          },
        },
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
          if (msg.type === 'PARAGRAPH_REQUEST' && typeof onRequest === 'function') return onRequest(msg);
          return { ok: true };
        },
      },
    },
  });
  context.globalThis = context;
  context.window.globalThis = context;

  vm.runInContext(fs.readFileSync(new URL('../lib/sentence-pairs.js', import.meta.url), 'utf8'), context);
  vm.runInContext(fs.readFileSync(new URL('../lib/dom-extract.js', import.meta.url), 'utf8'), context); vm.runInContext(fs.readFileSync(new URL('../content.js', import.meta.url), 'utf8'), context);

  return {
    el,
    root,
    messages,
    triggerIO: () => ioCallback([{
      target: el,
      isIntersecting: true,
      intersectionRect: { width: 100, height: 40 },
      boundingClientRect: { top: 10, bottom: 50 },
    }]),
    dispatchRuntimeMessage: (msg) => { for (const fn of runtimeListeners) fn(msg); },
    dispatchStorageChange: (changes, area = 'local') => {
      for (const fn of storageListeners) fn(changes, area);
    },
    getHost: () => el.querySelector('[data-zhext-owned]'),
    getLine: () => el.querySelector('[data-zhext-owned]')?.shadowRoot?.querySelector('.translation'),
    getStatus: () => el.querySelector('[data-zhext-owned]')?.shadowRoot?.querySelector('.status'),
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

// 1. Paragraph has exactly 1 English translation block below it, 0 sentence-pair / zh-sent duplication blocks
await test('1. Paragraph has exactly 1 English translation block and 0 duplicate Chinese sentence blocks', async () => {
  const zh = '中国是茶的故乡。茶文化源远流长。人们喜欢喝茶。';
  const markedEn = '【1】China is the homeland of tea. 【2】Tea culture has a long history. 【3】People like drinking tea.';

  const env = createContentEnv({
    paragraphText: zh,
    onRequest: async () => ({
      ok: true,
      data: { status: 'translated', translation: markedEn, tokens: [], lexicon: {} },
    }),
  });
  env.triggerIO();
  await new Promise((r) => setTimeout(r, 50));

  const host = env.getHost();
  assert.ok(host, 'Translation host must be mounted below/inside paragraph');
  const shadow = host.shadowRoot;
  assert.ok(shadow, 'Host must have shadowRoot');

  // Must have exactly 1 .translation block
  const translations = shadow.querySelectorAll('.translation');
  assert.equal(translations.length, 1, 'Must have exactly 1 .translation block');

  // Must NOT have .sentence-pair, .zh-sent, or .en-sent
  assert.equal(shadow.querySelectorAll('.sentence-pair').length, 0, 'Must have 0 .sentence-pair blocks');
  assert.equal(shadow.querySelectorAll('.zh-sent').length, 0, 'Must have 0 .zh-sent blocks');
  assert.equal(shadow.querySelectorAll('.en-sent').length, 0, 'Must have 0 .en-sent blocks');

  const line = translations[0];
  assert.equal(line.className, 'translation', 'Class must be clean .translation, not has-pairs');

  // Text inside the translation block must have no Chinese characters
  assert.equal(/\p{Script=Han}/u.test(line.textContent), false, 'Translation block must contain 0 Chinese characters');
  // Markers must be completely stripped
  assert.equal(/【\s*\d+\s*】|\[\s*[Ss]?\d+\s*\]/.test(line.textContent), false, 'Translation block must contain no sentence markers');
  assert.equal(line.textContent.trim(), 'China is the homeland of tea. Tea culture has a long history. People like drinking tea.');
});

// 2. Original paragraph text and links are preserved without duplication
await test('2. Original paragraph text and links remain in-place and unchanged', async () => {
  const env = createContentEnv({
    withLink: true,
    onRequest: async () => ({
      ok: true,
      data: {
        status: 'translated',
        translation: '【1】China is the homeland of tea. 【2】Tea culture has a long history.',
        tokens: [],
        lexicon: {},
      },
    }),
  });
  env.triggerIO();
  await new Promise((r) => setTimeout(r, 50));

  const p = env.el;
  const link = p.querySelector('a');
  assert.ok(link, 'Original <a> element must remain inside paragraph');
  assert.equal(link.textContent, '茶', 'Original <a> text must be intact');
  assert.equal(link.getAttribute('href'), 'https://zh.wikipedia.org/wiki/茶');

  // Paragraph text starts with Chinese, not replaced or duplicated
  assert.ok(p.textContent.includes('中国是茶的故乡。茶文化源远流长。'));
});

await test('3b. Model list numbering is stripped on the page and source numbering is kept', async () => {
  const zh = '唐代茶开始在中国兴盛。中唐以后茶字分成两个。茶也传到周围地区。';
  const env = createContentEnv({
    paragraphText: zh,
    onRequest: () => new Promise(() => {}),
  });
  env.triggerIO();
  await new Promise((r) => setTimeout(r, 30));
  const req = env.messages.find((m) => m.type === 'PARAGRAPH_REQUEST');
  assert.ok(req);
  env.dispatchRuntimeMessage({
    type: 'PARAGRAPH_PARTIAL',
    docId: req.docId,
    paragraphId: req.paragraphId,
    hash: req.hash,
    translation: '1. During the Tang Dynasty, tea began to flourish in China. 2. Around the Mid-Tang period, the character split. 3. Tea also spread. See [27].',
  });
  const line = env.getLine();
  assert.ok(line);
  assert.equal(/^\s*\d+\./.test(line.textContent), false, 'page translation must not start with invented numbering');
  assert.equal(line.textContent.includes('2.'), false);
  assert.equal(line.textContent.includes('3.'), false);
  assert.ok(line.textContent.includes('During the Tang Dynasty'));
  assert.ok(line.textContent.includes('[27]'), 'a real citation above the sentence count stays');

  const owned = createContentEnv({
    paragraphText: '1. 茶叶起源于中国。2. 后来传到世界。',
    onRequest: () => new Promise(() => {}),
  });
  owned.triggerIO();
  await new Promise((r) => setTimeout(r, 30));
  const ownedReq = owned.messages.find((m) => m.type === 'PARAGRAPH_REQUEST');
  owned.dispatchRuntimeMessage({
    type: 'PARAGRAPH_PARTIAL',
    docId: ownedReq.docId,
    paragraphId: ownedReq.paragraphId,
    hash: ownedReq.hash,
    translation: '1. Tea originated in China. 2. It later spread.',
  });
  assert.match(owned.getLine().textContent, /^1\. Tea originated/);
});

// 3. Partial streaming strips markers and error residual keeps English + shows "Translation failed. Please retry later."
await test('3. Partial streaming and error residual strip markers and show "Translation failed. Please retry later."', async () => {
  let finishReq;
  const zh = '中国茶文化历史悠久。饮茶强身健体。维基百科[23]对此有记载。';
  const env = createContentEnv({
    paragraphText: zh,
    onRequest: () => new Promise((r) => { finishReq = r; }),
  });
  env.triggerIO();
  await new Promise((r) => setTimeout(r, 30));

  const req = env.messages.find((m) => m.type === 'PARAGRAPH_REQUEST');
  assert.ok(req);

  // Deliver partial streaming chunk with 【1】 and [2] and citation [23]
  env.dispatchRuntimeMessage({
    type: 'PARAGRAPH_PARTIAL',
    docId: req.docId,
    paragraphId: req.paragraphId,
    hash: req.hash,
    translation: '【1】Chinese tea culture has a long history. [2] Drinking tea is good for health. Wikipedia [23]',
  });

  const line = env.getLine();
  assert.ok(line, 'Translation line must exist during streaming');
  // Markers 【1】 and [2] must be stripped, but Wikipedia citation [23] must NOT be stripped!
  assert.equal(/【\s*\d+\s*】/.test(line.textContent), false, 'Partial must strip 【1】');
  assert.equal(/\[\s*2\s*\]/.test(line.textContent), false, 'Partial must strip [2] because 2 <= expectedCount(3)');
  assert.ok(line.textContent.includes('[23]'), 'Citation [23] must be preserved');

  // Now simulate request failure
  finishReq({ ok: false, error: { code: 'upstream_error', message: '段落处理失败，请稍后重试。' } });
  await new Promise((r) => setTimeout(r, 40));

  // Error state: line text retains the already-streamed English without markers!
  assert.ok(line.textContent.includes('Chinese tea culture has a long history.'), 'Line retains existing English on error');
  assert.equal(/【\s*\d+\s*】|\[\s*2\s*\]/.test(line.textContent), false, 'Retained error English has no markers');
  assert.ok(line.textContent.includes('[23]'), 'Retained error English preserves [23]');

  // Status note shows "Translation failed. Please retry later."
  const status = env.getStatus();
  assert.ok(status, 'Status element must exist');
  assert.ok(status.textContent.includes('Translation failed. Please retry later.'), `Status must include "Translation failed. Please retry later.", got "${status.textContent}"`);
});

// 4. Wide card / side panel can still extract single sentence English using sentencePairs
await test('4. Wide card sentence pairing extracts single sentence English from marked paragraph translation', async () => {
  const zh = '中国是茶的故乡。茶文化源远流长。人们喜欢喝茶。';
  const markedEn = '【1】China is the homeland of tea. 【2】Tea culture has a long history. 【3】People like drinking tea.';

  // Directly verify sentencePairs.pairByMarkers extracts 1:1 sentences
  const paired = sentencePairs.pairByMarkers(zh, markedEn);
  assert.equal(paired.ok, true);
  assert.equal(paired.pairs.length, 3);
  assert.equal(paired.pairs[0].en, 'China is the homeland of tea.');
  assert.equal(paired.pairs[1].en, 'Tea culture has a long history.');
  assert.equal(paired.pairs[2].en, 'People like drinking tea.');

  // Verify side_panel getContainingSentencePair extraction logic
  const sidePanelSrc = fs.readFileSync(new URL('../side_panel.js', import.meta.url), 'utf8');
  const spContext = vm.createContext({
    console,
    URLSearchParams: class { get() { return ''; } },
    location: { search: '?tabId=1' },
    document: {
      querySelector: () => makeNode('div'),
      querySelectorAll: () => [],
      createElement: makeNode,
      createTextNode: makeTextNode,
    },
    chrome: {
      runtime: {
        getURL: (p) => `chrome-extension://test/${p}`,
        sendMessage: async () => ({ ok: true }),
        onMessage: { addListener() {} },
      },
      tabs: {
        query: async () => [],
        onActivated: { addListener() {} },
        onUpdated: { addListener() {} },
      },
      storage: { local: { get: async () => ({}) }, onChanged: { addListener() {} } },
    },
    fetch: async () => ({ ok: true, json: async () => ({}) }),
    CSS: { escape: (s) => String(s) },
    setTimeout,
    clearTimeout,
    ZX_SENTENCE_PAIRS: sentencePairs,
    globalThis: {},
  });
  spContext.globalThis = spContext;
  vm.runInContext(fs.readFileSync(new URL('../lib/panel-helpers.js', import.meta.url), 'utf8'), spContext); vm.runInContext(sidePanelSrc, spContext);

  const pairInfo = spContext.getContainingSentencePair(
    zh,
    markedEn,
    '茶文化',
    '5',
    [{ i: 5, w: '茶文化', s: 8, e: 11 }]
  );
  assert.ok(pairInfo, 'getContainingSentencePair must succeed');
  assert.equal(pairInfo.sentenceEn, 'Tea culture has a long history.', 'Wide card gets sentence 2 English');
  assert.equal(pairInfo.sentenceZh, '茶文化源远流长。', 'Wide card gets sentence 2 Chinese');

  // List item <li> renders 1 translation block inside/below <li> without duplicating Chinese
  const liEnv = createContentEnv({
    tag: 'li',
    paragraphText: '列表项一：绿茶讲究清香！不发酵。',
    onRequest: async () => ({
      ok: true,
      data: {
        status: 'translated',
        translation: '【1】Item 1: Green tea values fragrance! Unfermented.',
        tokens: [],
        lexicon: {},
      },
    }),
  });
  liEnv.triggerIO();
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(liEnv.getHost().shadowRoot.querySelectorAll('.sentence-pair').length, 0);
  assert.equal(liEnv.getLine().textContent, 'Item 1: Green tea values fragrance! Unfermented.');
  assert.equal(/\p{Script=Han}/u.test(liEnv.getLine().textContent), false);
});

// 5. Bilingual toggle off hides the translation block without affecting original paragraph
await test('5. Bilingual toggle off hides translation block cleanly', async () => {
  const env = createContentEnv({
    paragraphText: '中国茶文化历史悠久。',
    onRequest: async () => ({
      ok: true,
      data: { status: 'translated', translation: 'Chinese tea culture has a long history.', tokens: [], lexicon: {} },
    }),
  });
  env.triggerIO();
  await new Promise((r) => setTimeout(r, 40));

  assert.equal(env.root.dataset.zhextBilingual, 'on');

  // Toggle bilingual off
  env.dispatchStorageChange({ 'v5.bilingualOn': { newValue: false } });
  await new Promise((r) => setTimeout(r, 20));

  assert.equal(env.root.dataset.zhextBilingual, 'off');
  assert.equal(env.root.style.getPropertyValue('--zhext-translation-display'), 'none');
  // Original paragraph remains intact
  assert.ok(env.el.textContent.includes('中国茶文化历史悠久。'));
});

// 6. Render failure (data.status === 'error') preserves stripped residual English, shows "Translation failed. Please retry later.", and retry recovers
await test('6. Render failure preserves stripped residual English and recovers on retry', async () => {
  let callCount = 0;
  let finishReq;
  const zh = '第一句。第二句。第三句[23]。';
  const env = createContentEnv({
    paragraphText: zh,
    onRequest: () => {
      callCount++;
      if (callCount === 1) return new Promise((r) => { finishReq = r; });
      return Promise.resolve({
        ok: true,
        data: { status: 'translated', translation: '【1】First sentence. 【2】Second sentence. 【3】Third sentence [23].', tokens: [], lexicon: {} },
      });
    },
  });
  env.triggerIO();
  await new Promise((r) => setTimeout(r, 30));

  const req = env.messages.find((m) => m.type === 'PARAGRAPH_REQUEST');
  env.dispatchRuntimeMessage({
    type: 'PARAGRAPH_PARTIAL',
    docId: req.docId,
    paragraphId: req.paragraphId,
    hash: req.hash,
    translation: '【1】First sentence. [2] Second',
  });
  finishReq({
    ok: true,
    data: { status: 'error', error: { code: 'upstream_error', message: '段落处理失败，请稍后重试。' }, translation: '', tokens: [], lexicon: {} },
  });
  await new Promise((r) => setTimeout(r, 40));

  const line = env.getLine();
  assert.equal(line.textContent, 'First sentence. Second');
  assert.equal(/【\s*\d+\s*】|\[\s*2\s*\]/.test(line.textContent), false);
  const status = env.getStatus();
  assert.ok(status.textContent.includes('Translation failed. Please retry later.'));
  const retryBtn = env.getHost().shadowRoot.querySelector('.retry');
  assert.ok(retryBtn, 'Retry button must appear on render failure');
  for (const fn of retryBtn.handlers.click || []) await fn();
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(env.getLine().textContent, 'First sentence. Second sentence. Third sentence [23].');
});

// 7. Token alignment spans remain accurate inside continuous immersive block after marker stripping
await test('7. Token spans map accurately in continuous immersive block after stripping 【n】 markers', async () => {
  const zh = '中国有很多好茶。这些茶非常清香。';
  const markedEn = '【1】China has tea. 【2】Tea is fragrant.';
  const span1Start = markedEn.indexOf('tea');
  const span2Start = markedEn.indexOf('Tea');
  const env = createContentEnv({
    paragraphText: zh,
    onRequest: async () => ({
      ok: true,
      data: {
        status: 'ok',
        alignmentReady: true,
        translation: markedEn,
        tokens: [
          { i: 10, w: '茶', s: 6, e: 7 },
          { i: 20, w: '茶', s: 10, e: 11 },
        ],
        links: [
          { t: 10, e: 'tea', span: [span1Start, span1Start + 3], status: 'ok' },
          { t: 20, e: 'Tea', span: [span2Start, span2Start + 3], status: 'ok' },
        ],
        lexicon: { 茶: { pinyin: 'chá' } },
      },
    }),
  });
  env.triggerIO();
  await new Promise((r) => setTimeout(r, 40));

  const line = env.getLine();
  assert.equal(line.textContent, 'China has tea. Tea is fragrant.');
  const toks = line.querySelectorAll('.translation-token').map((n) => ({ id: n.dataset.tokenId, text: n.textContent }));
  assert.deepEqual(toks, [{ id: '10', text: 'tea' }, { id: '20', text: 'Tea' }]);
});

console.log(`SUMMARY passes=${passes} failures=${failures}`);
if (failures > 0) process.exit(1);
