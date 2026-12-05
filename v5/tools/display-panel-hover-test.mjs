// Integration test: real SSE streaming (PARAGRAPH_PARTIAL without tokens -> final reply with tokens)
// must still wrap .zhext-v5-token spans in content.js so side_panel wide-card expand PANEL_HOVER
// highlights the corresponding word (.is-active) on the page and clears on collapse.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';
import { harness } from './streaming-integ-harness.mjs';

const NodeConst = { DOCUMENT_POSITION_FOLLOWING: 4, DOCUMENT_POSITION_PRECEDING: 2, ELEMENT_NODE: 1, TEXT_NODE: 3 };
const NodeFilterConst = { SHOW_TEXT: 4, FILTER_ACCEPT: 1, FILTER_REJECT: 2, FILTER_SKIP: 3 };

const DICT = {
  '茶': [1, 2856, ['chá', 'tea; tea plant', '杯']],
  '世界': [3, 112, ['shì jiè', 'world', '']],
  '文献': [5, 1900, ['wén xiàn', 'document; literature', '']],
  '先秦': [0, 4500, ['xiān qín', 'pre-Qin', '']],
};

function makeDomEnv() {
  let activeElement = null;
  function walkOrder(root, list = []) {
    if (!root) return list;
    list.push(root);
    for (const c of root.children || []) if (c && typeof c === 'object') walkOrder(c, list);
    return list;
  }
  const toCamel = (k) => k.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
  function matchesSimple(el, sel) {
    const s = sel.trim();
    if (!s || !el || el.nodeType !== 1) return false;
    if (s === '[data-zhext-owned]') return el.dataset?.zhextOwned !== undefined;
    let rest = s;
    let tag = null;
    const tagM = /^([a-z0-9_-]+)/i.exec(rest);
    if (tagM) {
      tag = tagM[1].toUpperCase();
      rest = rest.slice(tagM[0].length);
    }
    const idM = /^#([a-z0-9_-]+)/i.exec(rest);
    let id = null;
    if (idM) {
      id = idM[1];
      rest = rest.slice(idM[0].length);
    }
    const classes = [];
    let cm;
    while ((cm = /^\.([a-z0-9_-]+)/i.exec(rest))) {
      classes.push(cm[1]);
      rest = rest.slice(cm[0].length);
    }
    const attrs = [];
    let am;
    while ((am = /^\[data-([a-z0-9-]+)(?:="([^"]*)")?\]/i.exec(rest))) {
      attrs.push([toCamel(am[1]), am[2]]);
      rest = rest.slice(am[0].length);
    }
    if (rest.length > 0 || (!tag && !id && !classes.length && !attrs.length)) return false;
    if (tag && el.tagName !== tag) return false;
    if (id && el.id !== id) return false;
    const elClasses = String(el.className || '').split(/\s+/).filter(Boolean);
    if (classes.some((c) => !elClasses.includes(c))) return false;
    for (const [k, v] of attrs) {
      if (v === undefined) {
        if (el.dataset?.[k] === undefined) return false;
      } else if (String(el.dataset?.[k] ?? '') !== v) {
        return false;
      }
    }
    return true;
  }
  function matchesAny(el, selector) {
    return String(selector).split(',').some((part) => matchesSimple(el, part));
  }
  let rootDoc = null;
  function makeEl(tag = 'div') {
    const el = {
      nodeType: 1,
      tagName: String(tag).toUpperCase(),
      id: '',
      className: '',
      dataset: {},
      attributes: {},
      style: { cssText: '', setProperty() {} },
      hidden: false,
      disabled: false,
      children: [],
      handlers: {},
      parentElement: null,
      isConnected: true,
      _text: '',
      _rect: { top: 10, bottom: 60, left: 0, right: 300, width: 300, height: 50 },
      getBoundingClientRect() { return this._rect; },
      focus() { activeElement = this; },
      set innerHTML(html) {
        this.children = [];
        this._text = '';
        if (String(html).includes('class="status"')) {
          const st = makeEl('span');
          st.className = 'status';
          this.append(st);
        }
        if (String(html).includes('<h3>离线例句</h3>')) {
          const h3 = makeEl('h3');
          h3.textContent = '离线例句';
          this.append(h3);
        }
      },
      attachShadow() {
        const sh = makeEl('shadow');
        sh.parentElement = this;
        this.shadowRoot = sh;
        return sh;
      },
      append(...items) {
        for (const item of items) {
          const node = typeof item === 'string' ? makeText(item) : item;
          if (!node) continue;
          if (node.parentElement && node.parentElement !== this) {
            const idx = node.parentElement.children.indexOf(node);
            if (idx >= 0) node.parentElement.children.splice(idx, 1);
          }
          node.parentElement = this;
          node.isConnected = this.isConnected;
          this.children.push(node);
        }
      },
      insertBefore(item, before) {
        const node = typeof item === 'string' ? makeText(item) : item;
        if (node && typeof node === 'object') node.parentElement = this;
        const idx = this.children.indexOf(before);
        if (idx >= 0) this.children.splice(idx, 0, node);
        else this.children.push(node);
      },
      replaceChildren(...items) {
        for (const old of this.children) if (old && typeof old === 'object') old.parentElement = null;
        this._text = '';
        this.children = [];
        this.append(...items);
      },
      remove() {
        this.isConnected = false;
        if (this.parentElement) {
          const idx = this.parentElement.children.indexOf(this);
          if (idx >= 0) this.parentElement.children.splice(idx, 1);
          this.parentElement = null;
        }
      },
      replaceWith(other) {
        if (!this.parentElement) return;
        const idx = this.parentElement.children.indexOf(this);
        if (idx >= 0) {
          other.parentElement = this.parentElement;
          this.parentElement.children[idx] = other;
        }
        this.parentElement = null;
        this.isConnected = false;
      },
      contains(other) {
        if (other === this) return true;
        for (const c of this.children) if (c === other || (c?.contains && c.contains(other))) return true;
        return false;
      },
      matches(sel) { return matchesAny(this, sel); },
      closest(sel) {
        let cur = this;
        while (cur) {
          if (matchesAny(cur, sel)) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      compareDocumentPosition(other) {
        if (this === other) return 0;
        const order = walkOrder(rootDoc);
        const a = order.indexOf(this), b = order.indexOf(other);
        if (a < 0 || b < 0) return 0;
        return a < b ? NodeConst.DOCUMENT_POSITION_FOLLOWING : NodeConst.DOCUMENT_POSITION_PRECEDING;
      },
      setAttribute(k, v) { this.attributes[k] = String(v); if (k === 'id') this.id = String(v); },
      getAttribute(k) { return this.attributes[k] ?? null; },
      removeAttribute(k) { delete this.attributes[k]; },
      addEventListener(type, fn) { (this.handlers[type] ||= []).push(fn); },
      async click() { for (const fn of this.handlers.click || []) await fn({ target: this, preventDefault() {} }); },
      querySelector(sel) {
        for (const c of this.children) {
          if (!c || c.nodeType !== 1) continue;
          if (matchesAny(c, sel)) return c;
          const hit = c.querySelector(sel);
          if (hit) return hit;
        }
        return null;
      },
      querySelectorAll(sel) {
        const out = [];
        for (const c of this.children) {
          if (!c || c.nodeType !== 1) continue;
          if (matchesAny(c, sel)) out.push(c);
          out.push(...c.querySelectorAll(sel));
        }
        return out;
      },
      get textContent() {
        return this._text + this.children.map((c) => (typeof c === 'string' ? c : c?.textContent || '')).join('');
      },
      set textContent(v) {
        this._text = String(v);
        for (const old of this.children) if (old && typeof old === 'object') old.parentElement = null;
        this.children = [];
      },
    };
    el.classList = {
      add(...cls) {
        const set = new Set(String(el.className || '').split(/\s+/).filter(Boolean));
        cls.forEach((c) => set.add(c));
        el.className = [...set].join(' ');
      },
      remove(...cls) {
        const set = new Set(String(el.className || '').split(/\s+/).filter(Boolean));
        cls.forEach((c) => set.delete(c));
        el.className = [...set].join(' ');
      },
      contains: (c) => String(el.className || '').split(/\s+/).includes(c),
    };
    return el;
  }
  function makeText(text) {
    return {
      nodeType: 3,
      nodeValue: String(text),
      parentElement: null,
      isConnected: true,
      get textContent() { return this.nodeValue; },
      set textContent(v) { this.nodeValue = String(v); },
    };
  }
  function createTreeWalker(root, _what, filter) {
    const nodes = [];
    (function collect(n) {
      if (!n) return;
      if (n.nodeType === 3) {
        if (!filter?.acceptNode || filter.acceptNode(n) === NodeFilterConst.FILTER_ACCEPT) nodes.push(n);
        return;
      }
      for (const c of n.children || []) collect(c);
    })(root);
    let idx = 0;
    return { nextNode: () => nodes[idx++] || null };
  }
  function createRange() {
    let sNode = null, sOff = 0, eNode = null, eOff = 0;
    return {
      setStart(n, o) { sNode = n; sOff = o; },
      setEnd(n, o) { eNode = n; eOff = o; },
      get collapsed() { return sNode === eNode && sOff === eOff; },
      toString() {
        if (!sNode || sNode !== eNode || sNode.nodeType !== 3) return '';
        return sNode.nodeValue.slice(sOff, eOff);
      },
      surroundContents(span) {
        if (!sNode || sNode !== eNode || sNode.nodeType !== 3) throw new Error('cross-node');
        const parent = sNode.parentElement;
        if (!parent) throw new Error('detached');
        const idx = parent.children.indexOf(sNode);
        if (idx < 0) throw new Error('missing');
        const raw = sNode.nodeValue;
        const before = raw.slice(0, sOff);
        const mid = raw.slice(sOff, eOff);
        const after = raw.slice(eOff);
        const replacements = [];
        if (before) {
          sNode.nodeValue = before;
          replacements.push(sNode);
        }
        const mn = makeText(mid);
        span.append(mn);
        span.parentElement = parent;
        span.isConnected = parent.isConnected;
        replacements.push(span);
        if (after) {
          const an = makeText(after);
          an.parentElement = parent;
          replacements.push(an);
        }
        parent.children.splice(idx, 1, ...replacements);
        if (!before) sNode.parentElement = null;
      },
    };
  }
  rootDoc = makeEl('html');
  const body = makeEl('body');
  rootDoc.append(body);
  const document = {
    documentElement: rootDoc,
    body,
    visibilityState: 'visible',
    get activeElement() { return activeElement; },
    set activeElement(el) { activeElement = el; },
    createElement: makeEl,
    createTextNode: makeText,
    createTreeWalker,
    createRange,
    querySelector: (sel) => (sel === 'html' ? rootDoc : sel === 'body' ? body : rootDoc.querySelector(sel)),
    querySelectorAll: (sel) => rootDoc.querySelectorAll(sel),
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  return { rootDoc, body, document, makeEl, makeText };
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

await test('1. SSE PARAGRAPH_PARTIAL without tokens still wraps tokens on final reply and PANEL_HOVER highlights/clears page word', async () => {
  const bg = harness();
  bg.context.dictFixture = DICT;
  bg.run('dictionary=async()=>JSON.parse(JSON.stringify(dictFixture));');

  const contentListeners = [];
  const panelListeners = [];
  const tabMessages = [];

  bg.chrome.tabs.sendMessage = async (tabId, message) => {
    const msg = JSON.parse(JSON.stringify({ tabId, ...message }));
    tabMessages.push(msg);
    for (const fn of contentListeners) fn(msg);
    return { ok: true };
  };
  const origRuntimeSend = bg.chrome.runtime.sendMessage;
  bg.chrome.runtime.sendMessage = async (message) => {
    const res = await origRuntimeSend(message);
    const copy = JSON.parse(JSON.stringify(message));
    for (const fn of panelListeners) fn(copy);
    return res;
  };

  // Mount content.js with real DOM + sentence-pairs.js
  const cDom = makeDomEnv();
  cDom.rootDoc.dataset.zhextBilingual = 'on';
  const main = cDom.makeEl('main');
  const pEl = cDom.makeEl('p');
  pEl.id = 'p-tea';
  const pText = '作为世界饮品，茶在先秦两汉文献中已有记载。';
  const tn = cDom.makeText(pText);
  pEl.append(tn);
  main.append(pEl);
  cDom.body.append(main);

  let ioCb = null;
  let uuidCounter = 0;
  const contentSent = [];
  const cCtx = vm.createContext({
    console,
    Node: NodeConst,
    NodeFilter: NodeFilterConst,
    HTMLElement: class {},
    window: { __zhextContent: false, addEventListener: () => {} },
    location: { href: 'https://zh.wikipedia.org/wiki/茶', origin: 'https://zh.wikipedia.org', pathname: '/wiki/茶' },
    document: cDom.document,
    innerHeight: 800,
    scrollY: 0,
    crypto: {
      randomUUID: () => `doc-hover-${++uuidCounter}`,
      subtle: { digest: async (algo, bytes) => webcrypto.subtle.digest(algo, bytes) },
    },
    TextEncoder,
    Uint8Array,
    CSS: { escape: (s) => String(s) },
    setTimeout,
    clearTimeout,
    requestAnimationFrame: (fn) => fn(),
    IntersectionObserver: class {
      constructor(cb, opts) { if (opts?.rootMargin) ioCb = cb; }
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
          addListener: (fn) => contentListeners.push(fn),
          removeListener: () => {},
        },
        sendMessage: async (msg) => {
          contentSent.push(msg);
          return new Promise((resolve) =>
            bg.listeners.message(msg, { tab: { id: 1 }, frameId: 0, url: 'https://zh.wikipedia.org/wiki/茶' }, resolve)
          );
        },
      },
    },
  });
  cCtx.globalThis = cCtx;
  cCtx.window.globalThis = cCtx;
  vm.runInContext(fs.readFileSync(new URL('../lib/sentence-pairs.js', import.meta.url), 'utf8'), cCtx);
  vm.runInContext(fs.readFileSync(new URL('../lib/dom-extract.js', import.meta.url), 'utf8'), cCtx); vm.runInContext(fs.readFileSync(new URL('../content.js', import.meta.url), 'utf8'), cCtx);

  // Mount side_panel.js
  const spDom = makeDomEnv();
  const ids = [
    ['button', 'overview-toggle'], ['span', 'page-status'], ['button', 'open-options'],
    ['nav', 'entry-views'], ['section', 'entry-wordbook'], ['p', 'wordbook-empty'], ['ul', 'wordbook-list'],
    ['section', 'entry-ai-empty'], ['section', 'entry-settings'], ['button', 'restore-ball'],
    ['p', 'ball-settings-status'], ['ul', 'ball-hidden-sites'], ['p', 'ball-hidden-empty'],
    ['section', 'browse-layer'], ['h2', 'browse-heading'], ['div', 'display-loading'], ['ol', 'display-word-list'],
    ['section', 'overview'], ['div', 'overview-metrics'], ['strong', 'coverage-line'], ['p', 'coverage-note'], ['p', 'overview-hint'],
    ['section', 'cards-layer'], ['button', 'back-overview'], ['div', 'card-scroll'], ['ol', 'compact-cards'], ['div', 'large-card-host'],
  ];
  for (const [tag, id] of ids) {
    const el = spDom.makeEl(tag);
    el.id = id;
    if (['entry-wordbook', 'entry-ai-empty', 'entry-settings', 'overview', 'cards-layer'].includes(id)) el.hidden = true;
    spDom.body.append(el);
  }
  const spCtx = vm.createContext({
    console,
    URLSearchParams,
    CSS: { escape: (s) => String(s) },
    location: { search: '?tabId=1' },
    document: spDom.document,
    fetch: async () => ({ ok: true, json: async () => ({}) }),
    setTimeout,
    clearTimeout,
    chrome: {
      runtime: {
        getURL: (p) => 'chrome-extension://test/' + p,
        openOptionsPage: async () => {},
        sendMessage: async (msg) =>
          new Promise((resolve) =>
            bg.listeners.message(msg, { url: 'chrome-extension://test/side_panel.html?tabId=1' }, resolve)
          ),
        onMessage: { addListener: (fn) => panelListeners.push(fn) },
      },
      storage: {
        local: { get: async (d) => ({ ...d, 'v5.wordStates': {} }), set: async () => {} },
        onChanged: { addListener() {} },
      },
      tabs: {
        query: async () => [{ id: 1, url: 'https://zh.wikipedia.org/wiki/茶', status: 'complete' }],
        onActivated: { addListener() {} },
        onUpdated: { addListener() {} },
      },
    },
  });
  spCtx.globalThis = spCtx;
  vm.runInContext(fs.readFileSync(new URL('../lib/paragraph-cards.js', import.meta.url), 'utf8'), spCtx);
  vm.runInContext(fs.readFileSync(new URL('../lib/sentence-pairs.js', import.meta.url), 'utf8'), spCtx);
  vm.runInContext(fs.readFileSync(new URL('../lib/panel-helpers.js', import.meta.url), 'utf8'), spCtx); vm.runInContext(fs.readFileSync(new URL('../side_panel.js', import.meta.url), 'utf8'), spCtx);

  // Trigger IO on content.js -> starts PARAGRAPH_REQUEST -> SSE stream starts
  ioCb([{
    target: pEl,
    isIntersecting: true,
    intersectionRect: { width: 300, height: 50 },
    boundingClientRect: { top: 10, bottom: 60 },
  }]);
  await new Promise((r) => setTimeout(r, 40));
  await bg.advance(350);
  assert.equal(bg.calls.length, 1, 'Translate SSE call should be in flight');

  // Emit SSE delta -> background.js sends PARAGRAPH_PARTIAL WITHOUT tokens (real Chrome behavior!)
  bg.calls[0].delta('As a global beverage,');
  await new Promise((r) => setTimeout(r, 20));
  await bg.advance(20);

  const partialMsg = tabMessages.find((m) => m.type === 'PARAGRAPH_PARTIAL');
  assert.ok(partialMsg, 'background.js must send PARAGRAPH_PARTIAL');
  assert.equal('tokens' in partialMsg, false, 'Real background PARAGRAPH_PARTIAL carries no tokens');

  // Verify partial_paint occurred and paragraph is registered in content.js for caret click fallback
  const partialTrace = contentSent.filter((m) => m.type === 'QA_TRACE_RECORD').flatMap((m) => m.events).find((e) => e.event === 'partial_paint');
  assert.ok(partialTrace, 'partial_paint trace must fire during SSE delta');

  // Finish SSE translation -> background segments tokens and sends final reply + PANEL_CARDS
  bg.calls[0].done('As a global beverage, tea is already recorded in pre-Qin and Han literature.');
  await bg.advance(350);
  await new Promise((r) => setTimeout(r, 40));
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));

  // CRITICAL: content.js must have wrapped real .zhext-v5-token spans in DOM after final reply!
  const tokenSpans = pEl.querySelectorAll('.zhext-v5-token');
  assert.ok(tokenSpans.length >= 3, `Expected wrapped .zhext-v5-token spans on page after SSE partial + final reply, got ${tokenSpans.length}`);
  const worldSpan = tokenSpans.find((s) => s.textContent === '世界');
  const teaSpan = tokenSpans.find((s) => s.textContent === '茶');
  assert.ok(worldSpan, 'Token span for 世界 must exist on page');
  assert.ok(teaSpan, 'Token span for 茶 must exist on page');
  assert.equal(worldSpan.classList.contains('is-active'), false);

  // Expand wide card for '世界' in side_panel -> sends PANEL_HOVER -> relays to content.js -> highlights '世界' on page
  const listEl = spDom.document.querySelector('#display-word-list');
  const triggers = listEl.querySelectorAll('.narrow-card-trigger');
  const worldTrigger = triggers.find((t) => t.dataset.cardKey?.endsWith('::世界'));
  const teaTrigger = triggers.find((t) => t.dataset.cardKey?.endsWith('::茶'));
  assert.ok(worldTrigger && teaTrigger, 'Side panel must render narrow cards for 世界 and 茶');

  await worldTrigger.click();
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));

  const hoverMsgs = tabMessages.filter((m) => m.type === 'PANEL_HOVER');
  assert.ok(hoverMsgs.length >= 1, 'background must relay PANEL_HOVER to content tab');
  assert.equal(worldSpan.classList.contains('is-active'), true, 'Expanding 世界 wide card must add .is-active to 世界 token on page');
  assert.equal(teaSpan.classList.contains('is-active'), false);

  // Switching directly to 茶 wide card moves .is-active from 世界 to 茶
  await teaTrigger.click();
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
  assert.equal(worldSpan.classList.contains('is-active'), false, 'Switching card must clear previous .is-active');
  assert.equal(teaSpan.classList.contains('is-active'), true, 'Switching to 茶 must add .is-active to 茶 token on page');

  // Collapsing 茶 wide card clears .is-active on page
  const collapseBtn = listEl.querySelector('.expanded-collapse-btn');
  assert.ok(collapseBtn, 'Collapse button must exist on expanded wide card');
  await collapseBtn.click();
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
  assert.equal(pEl.querySelectorAll('.zhext-v5-token.is-active').length, 0, 'Collapsing wide card must clear all .is-active highlights on page');

  const worldCard = worldTrigger.closest('article') || worldTrigger.parentElement;
  const enter = worldCard.handlers?.pointerenter || [];
  assert.ok(enter.length >= 1, 'Hovering a narrow card must send PANEL_HOVER');
  for (const fn of enter) await fn({ target: worldCard });
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
  assert.equal(worldSpan.classList.contains('is-active'), true, 'Hovering the 世界 card must highlight 世界 on the page');
  assert.equal(teaSpan.classList.contains('is-active'), false);
  const leave = worldCard.handlers?.pointerleave || [];
  for (const fn of leave) await fn({ target: worldCard });
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
  assert.equal(worldSpan.classList.contains('is-active'), false, 'Leaving a collapsed card must clear the page highlight');

  assert.equal(
    spCtx.stripEnMarkers('[1] Tea originated in China. [2] It spread. See [23].', '茶叶起源于中国。后来传到世界。'),
    'Tea originated in China. It spread. See [23].'
  );
  assert.equal(
    spCtx.stripEnMarkers('1. Tea originated in China. 2. It spread. See [23].', '茶叶起源于中国。后来传到世界。'),
    'Tea originated in China. It spread. See [23].'
  );
  assert.equal(
    spCtx.stripEnMarkers('1. Tea originated in China. 2. It spread.', '1. 茶叶起源于中国。2. 后来传到世界。'),
    '1. Tea originated in China. 2. It spread.'
  );
  const wide = spCtx.getContainingSentencePair(
    '茶叶最早起源于中国。中唐以后茶字分成两个。茶也传到周围地区。',
    '1. During the Tang Dynasty, tea began to flourish in China. 2. Around the Mid-Tang period, the character split. 3. Tea also spread to surrounding regions.',
    '茶',
    0,
    [{ w: '茶', i: 0, s: 0, e: 1 }]
  );
  assert.ok(wide, 'wide card must resolve one sentence');
  assert.match(wide.sentenceEn, /During the Tang Dynasty/);
  assert.equal(wide.sentenceEn.includes('Mid-Tang'), false, 'wide card must not show the rest of the paragraph');
  assert.equal(wide.sentenceEn.includes('surrounding'), false);
  assert.equal(/^\d+\./.test(wide.sentenceEn), false);
  const unpaired = spCtx.getContainingSentencePair(
    '茶叶最早起源于中国。后来传到世界各地。',
    'Tea originated in China and later spread around the world in several waves.',
    '茶',
    0,
    [{ w: '茶', i: 0, s: 0, e: 1 }]
  );
  assert.ok(unpaired);
  assert.equal(unpaired.sentenceEn.includes('several waves') && unpaired.sentenceEn.includes('originated') && unpaired.sentenceZh.includes('后来'), false);
});

await test('2. content.js token .is-active CSS overrides [data-word-state=known|learning|ignored] with higher specificity and visible ring', async () => {
  const cDom = makeDomEnv();
  cDom.rootDoc.dataset.zhextBilingual = 'on';
  const cCtx = vm.createContext({
    console,
    Node: NodeConst,
    NodeFilter: NodeFilterConst,
    HTMLElement: class {},
    window: { __zhextContent: false, addEventListener: () => {} },
    location: { href: 'https://zh.wikipedia.org/wiki/茶', origin: 'https://zh.wikipedia.org', pathname: '/wiki/茶' },
    document: cDom.document,
    innerHeight: 800,
    scrollY: 0,
    crypto: { randomUUID: () => 'css-test-1', subtle: { digest: async (a, b) => webcrypto.subtle.digest(a, b) } },
    TextEncoder,
    Uint8Array,
    CSS: { escape: (s) => String(s) },
    setTimeout,
    clearTimeout,
    requestAnimationFrame: (fn) => fn(),
    IntersectionObserver: class { observe() {} unobserve() {} disconnect() {} },
    MutationObserver: class { observe() {} disconnect() {} },
    AbortController,
    chrome: {
      storage: { local: { get: async () => ({ 'v5.bilingualOn': true, 'v5.wordStates': {} }) }, onChanged: { addListener() {}, removeListener() {} } },
      runtime: { onMessage: { addListener() {}, removeListener() {} }, sendMessage: async () => ({ ok: true }) },
    },
  });
  cCtx.globalThis = cCtx;
  cCtx.window.globalThis = cCtx;
  vm.runInContext(fs.readFileSync(new URL('../lib/dom-extract.js', import.meta.url), 'utf8'), cCtx); vm.runInContext(fs.readFileSync(new URL('../content.js', import.meta.url), 'utf8'), cCtx);

  const styleEl = cDom.rootDoc.children.find((n) => n.tagName === 'STYLE' && n.dataset?.zhextOwned !== undefined);
  assert.ok(styleEl, 'content.js must inject owned <style> element');
  const css = styleEl.textContent;

  // Preserve existing word-state styles
  assert.ok(css.includes('.zhext-v5-token[data-word-state=known]{'), 'Must preserve known word-state rule');
  assert.ok(css.includes('.zhext-v5-token[data-word-state=learning]{'), 'Must preserve learning word-state rule');
  assert.ok(css.includes('.zhext-v5-token[data-word-state=ignored]{'), 'Must preserve ignored word-state rule');

  // Higher-specificity .is-active[data-word-state] placed AFTER all [data-word-state=...] rules
  const activeSpecSel = '.zhext-v5-token.is-active[data-word-state]';
  const activeSpecIdx = css.indexOf(activeSpecSel);
  assert.ok(activeSpecIdx >= 0, 'Must define higher-specificity .zhext-v5-token.is-active[data-word-state]');

  const lastKnownIdx = css.lastIndexOf('[data-word-state=known]');
  const lastLearningIdx = css.lastIndexOf('[data-word-state=learning]');
  const lastIgnoredIdx = css.lastIndexOf('[data-word-state=ignored]');
  assert.ok(activeSpecIdx > lastKnownIdx, '.is-active[data-word-state] must appear after [data-word-state=known]');
  assert.ok(activeSpecIdx > lastLearningIdx, '.is-active[data-word-state] must appear after [data-word-state=learning] (including dark mode)');
  assert.ok(activeSpecIdx > lastIgnoredIdx, '.is-active[data-word-state] must appear after [data-word-state=ignored]');

  const activeRuleSlice = css.slice(activeSpecIdx, css.indexOf('}', activeSpecIdx) + 1);
  assert.match(activeRuleSlice, /background:/, 'Active rule must define visible background');
  assert.equal(/background:\s*transparent/.test(activeRuleSlice), false, 'Active background must not be transparent');
  assert.match(activeRuleSlice, /(?:box-shadow|outline|border):/, 'Active rule must define visible outline/ring');
  const alpha = /background:rgba\(42,104,86,\.(\d+)\)/.exec(activeRuleSlice);
  assert.ok(alpha && Number(alpha[1]) >= 18, `active highlight alpha must be visible (>= 0.18), got ${activeRuleSlice}`);
  assert.match(activeRuleSlice, /box-shadow:\s*0 0 0 (?:1\.5|[2-9]|\d{2,})px/, 'active ring must be clearly visible (>= 1.5px)');
  assert.match(css, /\.zhext-v5-token\{[^}]*transition:[^}]*background-color/, 'token hover/click must smoothly transition');
  assert.match(css, /@keyframes zhext-word-reveal/, 'word click must define smooth reveal animation');
  assert.match(
    css,
    /html\[data-zhext-bilingual=off\] \.zhext-v5-token\{background:transparent!important;box-shadow:none!important\}/,
    'pausing bilingual must clear every extension token background'
  );
  assert.match(css, /\.zhext-v5-token\{background:transparent;/, 'finished paragraphs must not keep the grey-green token wash');
  assert.equal(/\.zhext-v5-token\{background:rgba\(105,164,136,\.18\)/.test(css), false);
});

console.log(`SUMMARY passes=${passes} failures=${failures}`);
if (failures > 0) process.exit(1);
