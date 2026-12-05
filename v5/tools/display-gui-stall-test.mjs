// Offline VM reproduction test for GUI display / side panel stall on zh-wiki-tea-trim.html.
// Asserts:
// 1. When bilingual is off/paused, side panel must not display fake active loading progress
//    ("正在处理当前段落…") and "本段处理中" loading cards indefinitely while content script is idle.
// 2. Discovered paragraphs must leave loading / "本段处理中", final translations must enter DOM,
//    and processed must not permanently remain 0.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import vm from 'node:vm';
import { harness } from './streaming-integ-harness.mjs';

const plain = v => JSON.parse(JSON.stringify(v));

const DICT = {
  茶: [3, 900, ['cha2', 'tea / tea plant', '杯']],
  饮品: [2, 1200, ['yin3 pin3', 'beverage / drink', '杯']],
  茶叶: [3, 800, ['cha2 ye4', 'tea leaf', '']],
  制作: [2, 600, ['zhi4 zuo4', 'make / produce', '']],
  文化: [3, 600, ['wen2 hua4', 'culture', '']]
};

const NodeConst = { DOCUMENT_POSITION_FOLLOWING: 4, DOCUMENT_POSITION_PRECEDING: 2, ELEMENT_NODE: 1, TEXT_NODE: 3 };
const NodeFilterConst = { SHOW_TEXT: 4, FILTER_ACCEPT: 1, FILTER_REJECT: 2, FILTER_SKIP: 3 };

function makeDomEnv() {
  let activeElement = null;
  function walkOrder(root, list = []) {
    if (!root) return list;
    list.push(root);
    for (const c of root.children || []) if (c && typeof c === 'object') walkOrder(c, list);
    return list;
  }
  function matchesSimple(el, sel) {
    const s = sel.trim();
    if (!s || !el || el.nodeType !== 1) return false;
    if (s === '[data-zhext-owned]') return el.dataset?.zhextOwned !== undefined;
    if (s === '[data-body]') return el.dataset?.body !== undefined;
    if (s === '.mw-parser-output') return String(el.className || '').includes('mw-parser-output');
    if (s === '#mw-content-text') return el.id === 'mw-content-text';
    if (s === '#UCAP-CONTENT') return el.id === 'UCAP-CONTENT';
    if (s.startsWith('#')) return el.id === s.slice(1);
    if (s.startsWith('.')) return String(el.className || '').split(/\s+/).includes(s.slice(1));
    return el.tagName === s.toUpperCase();
  }
  function matchesAny(el, selector) {
    return String(selector).split(',').some(part => matchesSimple(el, part));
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
      style: { cssText: '', setProperty(k, v) { this[k] = v; } },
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
        if (item && typeof item === 'object') item.parentElement = this;
        const idx = this.children.indexOf(before);
        if (idx >= 0) this.children.splice(idx, 0, item);
        else this.children.push(item);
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
      addEventListener(type, fn) { (this.handlers[type] = this.handlers[type] || []).push(fn); },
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
        function collect(node) {
          for (const c of node.children || []) {
            if (!c || c.nodeType !== 1) continue;
            if (matchesAny(c, sel)) out.push(c);
            collect(c);
          }
        }
        collect(this);
        return out;
      },
      get textContent() {
        return this.children.map(c => c.textContent).join('');
      },
      set textContent(v) {
        this.children = [];
        this.append(makeText(String(v)));
      },
      get innerText() { return this.textContent; }
    };
    el.classList = {
      add(...cls) { const set = new Set(String(el.className || '').split(/\s+/).filter(Boolean)); cls.forEach(c => set.add(c)); el.className = [...set].join(' '); },
      remove(...cls) { const set = new Set(String(el.className || '').split(/\s+/).filter(Boolean)); cls.forEach(c => set.delete(c)); el.className = [...set].join(' '); },
      contains: c => String(el.className || '').split(/\s+/).includes(c)
    };
    return el;
  }
  function makeText(txt = '') {
    return {
      nodeType: 3,
      nodeValue: String(txt),
      get textContent() { return this.nodeValue; },
      set textContent(v) { this.nodeValue = String(v); },
      parentElement: null,
      isConnected: true,
      remove() {
        this.isConnected = false;
        if (this.parentElement) {
          const idx = this.parentElement.children.indexOf(this);
          if (idx >= 0) this.parentElement.children.splice(idx, 1);
          this.parentElement = null;
        }
      }
    };
  }
  const docEl = makeEl('html');
  const bodyEl = makeEl('body');
  docEl.append(bodyEl);
  rootDoc = docEl;
  const docListeners = {}, winListeners = {};
  return {
    document: {
      documentElement: docEl,
      body: bodyEl,
      visibilityState: 'visible',
      createElement: makeEl,
      createTextNode: makeText,
      querySelector: s => docEl.querySelector(s),
      querySelectorAll: s => docEl.querySelectorAll(s),
      createTreeWalker(root, whatToShow, filter) {
        const textNodes = [];
        function collect(node) {
          if (!node) return;
          if (node.nodeType === 3) {
            if (filter && typeof filter.acceptNode === 'function') {
              if (filter.acceptNode(node) === NodeFilterConst.FILTER_ACCEPT) textNodes.push(node);
            } else textNodes.push(node);
            return;
          }
          for (const child of node.children || []) collect(child);
        }
        collect(root);
        let idx = 0;
        return { nextNode: () => textNodes[idx++] || null };
      },
      createRange() {
        return {
          setStart() {}, setEnd() {},
          surroundContents(span) { span.append(makeText('词')); },
          collapsed: false,
          toString() { return '词'; }
        };
      },
      addEventListener: (t, fn) => (docListeners[t] = docListeners[t] || []).push(fn)
    },
    rootDoc: docEl,
    body: bodyEl,
    docListeners,
    winListeners,
    makeEl,
    makeText
  };
}

function createWorker({ translateHandler = null, bilingualOn = true } = {}) {
  const h = harness();
  const bg = { ...h };
  let currentBilingualOn = bilingualOn !== false;
  const panelStorageListeners = new Set();
  bg.context.chrome.storage.local.get = async defaults => ({
    ...defaults,
    installId: 'test',
    proxyUrl: 'http://127.0.0.1:8787',
    qaTraceEnabled: false,
    excludedHosts: [],
    'v5.bilingualOn': currentBilingualOn
  });
  bg.run('dictionary=async()=>(' + JSON.stringify(DICT) + ');');
  bg.run('translationSource=()=>({});');
  bg.run('checkTabStartup=()=>{};retryInstallTab=()=>{};');
  const panelListeners = new Set();
  const origSend = bg.chrome.runtime.sendMessage;
  bg.context.chrome.runtime.sendMessage = async msg => {
    const res = await origSend(msg);
    for (const fn of panelListeners) fn(plain(msg));
    return res;
  };
  bg.context.fetch = async (url, init) => {
    const u = String(url);
    if (u.includes('/v1/translate') && translateHandler) {
      return translateHandler(u, init);
    }
    const body = JSON.parse(init.body || '{}');
    const para = body.paragraph || 'test';
    const tr = `Translated: ${para.slice(0, 30)}...`;
    return new Response(JSON.stringify({
      translation: tr,
      links: [],
      groups: [],
      status: 'ok',
      partial: false
    }), { headers: { 'content-type': 'application/json' } });
  };
  const sendFromTab = (msg, tabId = 1) => bg.send(msg, tabId);
  const sendFromPanel = msg => new Promise(resolve => bg.listeners.message(msg, { url: 'chrome-extension://test/side_panel.html?tabId=1' }, resolve));
  const setBilingualOn = on => {
    currentBilingualOn = on !== false;
    const changes = { 'v5.bilingualOn': { newValue: currentBilingualOn } };
    bg.listeners.storage?.(changes, 'local');
    for (const fn of panelStorageListeners) fn(changes, 'local');
  };
  if (!currentBilingualOn) setBilingualOn(false);
  return { ...bg, panelListeners, panelStorageListeners, getBilingualOn: () => currentBilingualOn, setBilingualOn, sendFromTab, sendFromPanel };
}

function mountSidePanel(worker, { tabId = 1, tabUrl = 'https://zh.wikipedia.org/wiki/茶' } = {}) {
  const dom = makeDomEnv();
  const ids = [
    ['button', 'overview-toggle'], ['span', 'page-status'], ['button', 'open-options'],
    ['nav', 'entry-views'], ['section', 'entry-wordbook'], ['p', 'wordbook-empty'], ['ul', 'wordbook-list'],
    ['section', 'entry-ai-empty'], ['section', 'entry-settings'], ['button', 'restore-ball'],
    ['p', 'ball-settings-status'], ['ul', 'ball-hidden-sites'], ['p', 'ball-hidden-empty'],
    ['section', 'browse-layer'], ['h2', 'browse-heading'], ['div', 'display-loading'], ['ol', 'display-word-list'],
    ['section', 'overview'], ['div', 'overview-metrics'], ['strong', 'coverage-line'], ['p', 'coverage-note'], ['p', 'overview-hint'],
    ['section', 'cards-layer'], ['button', 'back-overview'], ['div', 'card-scroll'], ['ol', 'compact-cards'], ['div', 'large-card-host']
  ];
  const byId = {};
  for (const [tag, id] of ids) {
    const el = dom.makeEl(tag);
    el.id = id;
    if (['entry-wordbook', 'entry-ai-empty', 'entry-settings', 'overview', 'cards-layer'].includes(id)) el.hidden = true;
    dom.body.append(el);
    byId[id] = el;
  }
  const storageListeners = [];
  let localStates = {};
  const chrome = {
    runtime: {
      getURL: p => 'chrome-extension://test/' + p,
      openOptionsPage: async () => {},
      sendMessage: async msg => {
        return plain(await worker.sendFromPanel(msg));
      },
      onMessage: { addListener: fn => worker.panelListeners.add(fn) }
    },
    storage: {
      local: {
        get: async d => ({ ...d, 'v5.bilingualOn': worker.getBilingualOn(), 'v5.wordStates': localStates }),
        set: async () => {}
      },
      onChanged: {
        addListener: fn => {
          storageListeners.push(fn);
          worker.panelStorageListeners.add(fn);
        }
      }
    },
    tabs: {
      query: async () => [{ id: tabId, url: tabUrl, status: 'complete' }],
      onActivated: { addListener() {} },
      onUpdated: { addListener() {} }
    }
  };
  const ctx = vm.createContext({
    console, URLSearchParams, CSS: { escape: s => String(s) },
    location: { search: `?tabId=${tabId}` },
    document: dom.document,
    chrome,
    fetch: async () => ({ ok: true, json: async () => ({}) }),
    setTimeout, clearTimeout
  });
  ctx.globalThis = ctx;
  vm.runInContext(fs.readFileSync(new URL('../lib/paragraph-cards.js', import.meta.url), 'utf8'), ctx);
  vm.runInContext(fs.readFileSync(new URL('../lib/panel-helpers.js', import.meta.url), 'utf8'), ctx); vm.runInContext(fs.readFileSync(new URL('../side_panel.js', import.meta.url), 'utf8'), ctx);
  const flushPanel = async () => { for (let i = 0; i < 20; i++) await new Promise(r => setImmediate(r)); };
  return {
    dom, byId, ctx, flushPanel,
    loadingText: () => byId['display-loading'].textContent,
    listItems: () => byId['display-word-list'].children.map(li => Object.defineProperty({
      status: li.dataset.status || 'card',
      paragraphId: li.dataset.paragraphId,
      docOrder: Number(li.dataset.docOrder),
      text: li.textContent
    }, 'li', { value: li }))
  };
}

function mountContentPipeline(worker, { fixtureHtml, bilingualOn = true, innerHeight = 600, sendMessage = null } = {}) {
  const dom = makeDomEnv();
  dom.rootDoc.dataset.zhextBilingual = bilingualOn ? 'on' : 'off';
  dom.rootDoc.style.setProperty('--zhext-translation-display', bilingualOn ? 'block' : 'none');
  worker.setBilingualOn(bilingualOn);

  // Parse fixture paragraphs into #mw-content-text .mw-parser-output
 const main = dom.makeEl('main');
  const mwContent = dom.makeEl('div');
  mwContent.id = 'mw-content-text';
  const mwParser = dom.makeEl('div');
  mwParser.className = 'mw-parser-output';
  mwContent.append(mwParser);
 main.append(mwContent);
 dom.body.append(main);

  const paraMatches = [...fixtureHtml.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)];
  const pNodes = paraMatches.slice(0, 5).map((m, idx) => {
    const p = dom.makeEl('p');
    p.dataset.body = '';
    p.id = `para-${idx}`;
    p._rect = {
      top: 20 + idx * 120,
      bottom: 20 + (idx + 1) * 120,
      left: 0,
      right: 300,
      width: 300,
      height: 100
    };
    const html = m[1];
    const supRe = /<sup\b([^>]*)>([\s\S]*?)<\/sup>/gi;
    let last = 0;
    let supMatch;
    while ((supMatch = supRe.exec(html))) {
      const before = html.slice(last, supMatch.index).replace(/<[^>]+>/g, '');
      if (before) p.append(dom.makeText(before));
      const sup = dom.makeEl('sup');
      const cls = /class="([^"]*)"/.exec(supMatch[1]);
      if (cls) sup.className = cls[1];
      const idAttr = /\sid="([^"]*)"/.exec(supMatch[1]);
      if (idAttr) sup.id = idAttr[1];
      sup.append(dom.makeText(supMatch[2].replace(/<[^>]+>/g, '')));
      p.append(sup);
      last = supMatch.index + supMatch[0].length;
    }
    const tail = html.slice(last).replace(/<[^>]+>/g, '');
    if (tail) p.append(dom.makeText(tail));
    mwParser.append(p);
    return p;
  });

  let ioCb = null, seq = 0;
  const timers = new Map(), sent = [], storageListeners = [];
  let currentBilingual = bilingualOn;
  const ctx = vm.createContext({
    console, Node: NodeConst, NodeFilter: NodeFilterConst, HTMLElement: class {}, AbortController, TextEncoder, Uint8Array, CSS: { escape: s => String(s) },
    window: { __zhextContent: false, addEventListener: (t, fn) => (dom.winListeners[t] = dom.winListeners[t] || []).push(fn) },
    location: { href: 'https://zh.wikipedia.org/wiki/茶', origin: 'https://zh.wikipedia.org', pathname: '/wiki/茶' },
    document: dom.document,
    innerHeight,
    scrollY: 0,
    Date: { now: () => worker.context.Date.now() },
    crypto: {
      randomUUID: () => `doc-tea-${++seq}`,
      subtle: { digest: async (_a, bytes) => crypto.subtle.digest('SHA-256', bytes) }
    },
    setTimeout: (fn, ms) => { const id = ++seq; timers.set(id, { fn, ms }); return id; },
    clearTimeout: id => timers.delete(id),
    requestAnimationFrame: fn => fn(),
    IntersectionObserver: class {
      constructor(cb, opts) { if (opts?.rootMargin) ioCb = cb; }
      observe() {} unobserve() {} disconnect() {}
    },
    MutationObserver: class { observe() {} disconnect() {} },
    chrome: {
      storage: {
        local: {
          get: async defaults => ({ ...defaults, 'v5.bilingualOn': currentBilingual, 'v5.wordStates': {} })
        },
        onChanged: {
          addListener: fn => storageListeners.push(fn),
          removeListener: fn => {
            const idx = storageListeners.indexOf(fn);
            if (idx >= 0) storageListeners.splice(idx, 1);
          }
        }
      },
      runtime: {
        onMessage: { addListener() {}, removeListener() {} },
        sendMessage: async msg => {
          if (sendMessage) return sendMessage(msg, { sent, worker });
          sent.push(plain(msg));
          return worker.sendFromTab(plain(msg), 1);
        }
      }
    }
  });

  ctx.globalThis = ctx;
  vm.runInContext(fs.readFileSync(new URL('../lib/sentence-pairs.js', import.meta.url), 'utf8'), ctx);
  vm.runInContext(fs.readFileSync(new URL('../lib/dom-extract.js', import.meta.url), 'utf8'), ctx); vm.runInContext(fs.readFileSync(new URL('../content.js', import.meta.url), 'utf8'), ctx);

  return {
    dom, ctx, pNodes, sent, timers,
    triggerIO: els => ioCb?.(els.map(target => ({ target, isIntersecting: true, intersectionRect: { width: 300, height: 100 } }))),
    runTimers: () => { for (const [id, t] of [...timers]) { timers.delete(id); t.fn(); } },
    toggleBilingual(on) {
      currentBilingual = on;
      dom.rootDoc.dataset.zhextBilingual = on ? 'on' : 'off';
      dom.rootDoc.style.setProperty('--zhext-translation-display', on ? 'block' : 'none');
      worker.setBilingualOn(on);
      for (const fn of storageListeners) fn({ 'v5.bilingualOn': { newValue: on } }, 'local');
    }
  };
}

async function runStallAssertion() {
  console.log('[display-gui-stall-test] Starting offline GUI stall reproduction test...');

  const fixtureHtml = fs.readFileSync(new URL('fixtures/zh-wiki-tea-trim.html', import.meta.url), 'utf8');
  assert.ok(fixtureHtml.length > 500, 'Fixture zh-wiki-tea-trim.html must be loaded');

  // Setup worker
  const worker = createWorker();
  await worker.flush();
  worker.setBilingualOn(false);
  const panel = mountSidePanel(worker);

  // Step A: Load page with bilingual paused/off (exact state in GUI screenshots 1x-zh-02 / 1x-zh-03)
  console.log('[display-gui-stall-test] Testing initial state: bilingualOn = false...');
  const content = mountContentPipeline(worker, { fixtureHtml, bilingualOn: false, innerHeight: 600 });

  // First 3 paragraphs are within initial viewport (top: 20, 140, 260)
  content.triggerIO([content.pNodes[0], content.pNodes[1], content.pNodes[2]]);
 await worker.advance(150);
 await worker.flush();
  await panel.flushPanel();
 await worker.advance(150);
 await worker.flush();
 await panel.flushPanel();

  // ASSERTION 1: When bilingual is off/paused:
  // The side panel must NOT display false "Processing current paragraph" or fake "本段处理中" loading spinners
  // while content script is completely idle and refusing to translate!
  const summary = panel.loadingText();
  const items = panel.listItems();
  console.log(`[display-gui-stall-test] While paused: summary="${summary}", items count=${items.length}`);
 console.log(`[display-gui-stall-test] Content sent:`, content.sent);
 console.log(`[display-gui-stall-test] Panel latest:`, panel.ctx.latest);

  assert.ok(
    !summary.includes('Processing current paragraph'),
    `FAIL: While bilingual is paused, side panel must not display "Processing current paragraph": "${summary}"`
  );
  assert.ok(
    !items.some(i => i.status === 'loading' && i.text === 'Processing paragraph'),
    `FAIL: While bilingual is paused, cards must not show fake "本段处理中" loading spinners`
  );

  // Step B: Resume bilingual (user turns it on / clicks ball to activate)
  console.log('[display-gui-stall-test] Toggling bilingualOn -> true (resuming translation)...');
  content.toggleBilingual(true);
  // Trigger IO / drain wake
  content.triggerIO([content.pNodes[0], content.pNodes[1], content.pNodes[2]]);

  await panel.flushPanel();
  for (let i = 0; i < 6; i++) {
    content.runTimers();
    await worker.advance(300);
    await panel.flushPanel();
  }

  // ASSERTION 2: Discovered paragraphs MUST leave loading / "本段处理中",
  // final translations MUST enter the DOM, and progress must NOT stay processed = 0!
  const activeSummary = panel.loadingText();
  const activeItems = panel.listItems();
  console.log(`[display-gui-stall-test] After resume: summary="${activeSummary}", items=${JSON.stringify(activeItems.map(x => ({ status: x.status, text: x.text })))}`);

  // Check that paragraphs in DOM received translation
  const translatedNodes = content.pNodes.filter(p => {
    const owned = p.querySelector('[data-zhext-owned]');
    const sh = owned?.shadowRoot;
    return (
      sh?.querySelector('.translation')?.textContent?.length > 0 ||
      sh?.querySelector('.zhext-sentence-translation')?.textContent?.length > 0
    );
  });
  console.log(`[display-gui-stall-test] Paragraphs with translation in DOM: ${translatedNodes.length} / 3`);

  assert.ok(
    translatedNodes.length >= 3,
    `FAIL: Translations must enter DOM after bilingual enabled; found ${translatedNodes.length} / 3`
  );

  assert.ok(
    !activeItems.some(i => i.status === 'loading'),
    `FAIL: Paragraphs must leave loading status; active items still loading: ${JSON.stringify(activeItems)}`
  );

  assert.ok(
    !activeSummary.includes('已处理 0/'),
    `FAIL: Progress must not remain permanently processed = 0: "${activeSummary}"`
  );

  // Step C (Unit 5 Item 2 / screenshot 06): After cards appear (found > 0) and a card is expanded,
  // pausing bilingual must immediately display "Page translation paused" in pinned #display-loading while keeping existing cards.
  assert.ok(activeItems.length > 0, 'Precondition: found > 0 word cards must exist before pausing');
  const firstTrigger = panel.byId['display-word-list'].querySelector('.narrow-card-trigger');
  assert.ok(firstTrigger, 'Precondition: narrow card trigger exists');
  firstTrigger.handlers.click?.forEach(fn => fn({ stopPropagation() {} }));
  await panel.flushPanel();
  assert.ok(
    panel.byId['display-word-list'].querySelector('.card-expanded-area'),
    'Precondition: expanded wide card is open before pause'
  );

  // Pause via background storage change (simulating floating-ball pause while card is expanded;
  // verifies background pushes bilingualOn=false and side_panel does not defer updating #display-loading).
  worker.listeners.storage?.({ 'v5.bilingualOn': { newValue: false } }, 'local');
  await panel.flushPanel();

  const pausedSummary = panel.loadingText();
  const pausedItems = panel.listItems();
  console.log(`[display-gui-stall-test] After found>0 pause (expanded): summary="${pausedSummary}", items=${pausedItems.length}`);
  assert.ok(
    pausedSummary.includes('Page translation paused'),
    `FAIL: Paused summary with found>0 must show "Page translation paused", got: "${pausedSummary}"`
  );
  assert.equal(
    panel.byId['display-loading'].dataset.paused,
    'true',
    'FAIL: #display-loading must mark data-paused="true" while paused'
  );
  assert.ok(
    pausedItems.filter(i => i.status === 'card').length === activeItems.length,
    'FAIL: Existing word cards must coexist and remain visible when paused'
  );

  // Verify CSS pins #display-loading / makes #display-word-list scroll independently so scrolling 143 cards never hides the pause notice
  const panelCss = fs.readFileSync(new URL('../side_panel.css', import.meta.url), 'utf8');
  assert.ok(
    /\.display-word-list\{[^}]*overflow:\s*auto/.test(panelCss) ||
    /\.display-loading\{[^}]*position:\s*sticky/.test(panelCss),
    'FAIL: side_panel.css must pin #display-loading above scrollable #display-word-list so pause notice stays visible when scrolled'
  );

  console.log('PASS [display-gui-stall-test] All assertions passed successfully.');
}

async function runPauseChromeAssertion() {
  const sentence = '茶叶起源于中国南方，后来逐渐传到世界各地。';
  const fixtureHtml = `<p>${sentence.repeat(60)}</p>`;
  let releaseTranslate;
  const worker = createWorker({
    translateHandler: () => new Promise((resolve) => {
      releaseTranslate = () => resolve(new Response(JSON.stringify({
        translation: 'Tea originated in southern China.',
        links: [],
        groups: [],
        status: 'ok',
        partial: false,
      }), { headers: { 'content-type': 'application/json' } }));
    }),
  });
  const content = mountContentPipeline(worker, { fixtureHtml, bilingualOn: true, innerHeight: 800 });
  content.triggerIO([content.pNodes[0]]);
  for (let i = 0; i < 6; i++) {
    content.runTimers();
    await worker.advance(200);
    await new Promise((r) => setTimeout(r, 10));
  }
  const host = content.pNodes[0].querySelector('[data-zhext-owned]');
  assert.ok(host, 'a long paragraph must own a translation host');
  const holders = (host.shadowRoot?.children || []).filter((child) => child.shadowRoot);
  assert.ok(holders.length >= 2, 'a paragraph over 1200 characters must split into nested chunk shadows');
  const nestedStatus = () => holders.map((holder) => holder.shadowRoot.querySelector('.status')?.textContent || '');
  assert.ok(
    nestedStatus().some((text) => text === 'Translating…' || text === 'Queued…'),
    `nested chunk status must still be in progress before pause, got ${JSON.stringify(nestedStatus())}`
  );
  content.toggleBilingual(false);
  for (const text of nestedStatus()) {
    assert.equal(text === 'Translating…' || text === 'Queued…', false, 'pausing must clear nested in-progress status');
  }
  assert.notEqual(host.getAttribute('aria-busy'), 'true');
  const css = content.dom.document.querySelectorAll('style').map((el) => el.textContent).join('\n');
  assert.match(
    css,
    /html\[data-zhext-bilingual=off\] \.zhext-v5-token\{background:transparent!important;box-shadow:none!important\}/
  );
  releaseTranslate?.();
  console.log('PASS pause clears nested processing chrome and the page-text token wash');
}

function visibleChromeText(root, out = []) {
  if (!root) return out;
  if (root.id === 'zhext-proxy-issue') out.push('TOAST');
  if (root.className === 'status' || root.className === 'translation') out.push(root.textContent || '');
  for (const child of root.children || []) visibleChromeText(child, out);
  if (root.shadowRoot) visibleChromeText(root.shadowRoot, out);
  return out;
}

async function settleContent(content, worker) {
  for (let i = 0; i < 8; i++) {
    content.runTimers();
    await worker.advance(200);
    await new Promise((r) => setTimeout(r, 10));
  }
}

async function runCitationAssertion() {
  const worker = createWorker();
  const content = mountContentPipeline(worker, {
    fixtureHtml: '<p>茶是一种常见的饮料，人们每天都会饮用它<sup class="reference" id="cite_ref-1"><a>[注 1]</a></sup>。</p>',
    bilingualOn: true,
  });
  content.triggerIO([content.pNodes[0]]);
  await settleContent(content, worker);
  const requests = content.sent.filter((m) => m.type === 'PARAGRAPH_REQUEST');
  assert.ok(requests.length >= 1, 'a body paragraph must still be translated');
  assert.equal(requests.some((m) => String(m.paragraph).includes('注')), false, 'footnote superscripts must not enter translation input');
  assert.ok(requests.some((m) => String(m.paragraph).includes('茶')));
  console.log('PASS citation superscripts are excluded from translation input');
}

async function runContextAssertion() {
  const dead = createWorker();
  const invalidated = mountContentPipeline(dead, {
    fixtureHtml: '<p>茶叶起源于中国南方的山区。</p>',
    sendMessage: async () => { throw new Error('Extension context invalidated.'); },
  });
  invalidated.ctx.chrome.runtime.id = undefined;
  invalidated.triggerIO([invalidated.pNodes[0]]);
  await settleContent(invalidated, dead);
  const deadText = visibleChromeText(invalidated.dom.body).join('\n');
  assert.equal(deadText.includes('TOAST'), false, 'a reloaded extension must not toast that the connection broke');
  assert.equal(deadText.includes('扩展连接已中断'), false);

  const live = createWorker();
  let attempts = 0;
  const recovering = mountContentPipeline(live, {
    fixtureHtml: '<p>茶叶起源于中国南方的山区。</p>',
    sendMessage: async (msg, { sent, worker }) => {
      attempts += 1;
      if (attempts === 1) throw new Error('Could not establish connection. Receiving end does not exist.');
      sent.push(plain(msg));
      return worker.sendFromTab(plain(msg), 1);
    },
  });
  recovering.ctx.chrome.runtime.id = 'extension-still-alive';
  recovering.triggerIO([recovering.pNodes[0]]);
  await settleContent(recovering, live);
  const liveText = visibleChromeText(recovering.dom.body).join('\n');
  assert.equal(liveText.includes('扩展连接已中断'), false);
  assert.ok(attempts >= 2, 'a live runtime must retry a failed port');
  assert.ok(recovering.sent.some((m) => m.type === 'PARAGRAPH_REQUEST'), 'the retry must reach the background');
  assert.match(liveText, /Translated:/, 'the retry path must show the recovered translation');
  console.log('PASS context invalidation stays quiet and a live runtime still retries');
}

runStallAssertion()
  .then(() => runPauseChromeAssertion())
  .then(() => runCitationAssertion())
  .then(() => runContextAssertion())
  .catch(err => {
    console.error('FATAL [display-gui-stall-test]', err);
    process.exit(1);
  });
