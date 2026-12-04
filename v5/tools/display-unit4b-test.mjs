import fs from 'node:fs';
import assert from 'node:assert/strict';
import vm from 'node:vm';

const Node = {
  DOCUMENT_POSITION_FOLLOWING: 4,
  DOCUMENT_POSITION_PRECEDING: 2,
  ELEMENT_NODE: 1,
  TEXT_NODE: 3
};

const NodeFilter = {
  SHOW_TEXT: 4,
  FILTER_ACCEPT: 1,
  FILTER_REJECT: 2,
  FILTER_SKIP: 3
};

function createTreeWalker(root, whatToShow, filter) {
  const textNodes = [];
  function collect(node) {
    if (!node) return;
    if (node.nodeType === 3) {
      if (filter && typeof filter.acceptNode === 'function') {
        const res = filter.acceptNode(node);
        if (res === NodeFilter.FILTER_ACCEPT) textNodes.push(node);
      } else {
        textNodes.push(node);
      }
      return;
    }
    for (const child of node.children || []) {
      collect(child);
    }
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
    return classes.every(c => elClasses.includes(c));
  }
  if (s.startsWith('#')) return el.id === s.slice(1);
  if (s.includes('.')) {
    const [tag, ...classes] = s.split('.');
    if (tag && el.tagName !== tag.toUpperCase()) return false;
    const elClasses = String(el.className || '').split(/\s+/);
    return classes.every(c => elClasses.includes(c));
  }
  return el.tagName === s.toUpperCase();
}

function matchesSelector(el, selector) {
  return String(selector).split(',').some(part => matchesSimple(el, part));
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
    },
    matches(sel) {
      return matchesSelector(this, sel);
    },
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
      return this._text + this.children.map(c => typeof c === 'string' ? c : (c?.textContent || '')).join('');
    },
    set textContent(v) {
      this._text = String(v);
      for (const old of this.children) {
        if (old && typeof old === 'object') old.parentElement = null;
      }
      this.children = [];
    }
  };
  node.classList = {
    add(...cls) {
      const set = new Set(String(node.className || '').split(/\s+/).filter(Boolean));
      cls.forEach(c => set.add(c));
      node.className = [...set].join(' ');
    },
    remove(...cls) {
      const set = new Set(String(node.className || '').split(/\s+/).filter(Boolean));
      cls.forEach(c => set.delete(c));
      node.className = [...set].join(' ');
    },
    contains: c => String(node.className || '').split(/\s+/).includes(c)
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
    isConnected: true
  };
}

function createEnv({
  paragraphText = '中国是茶的故乡。茶文化源远流长。人们普遍喜欢饮茶。',
  tag = 'p',
  onRequest = null,
  initialBilingual = true
} = {}) {
  const docId = 'doc-unit4b-test';
  let uuidCounter = 0;

  const root = makeNode('html');
  root.dataset.zhextBilingual = initialBilingual ? 'on' : 'off';
  const body = makeNode('body');
  root.append(body);
  const main = makeNode('main');
  body.append(main);

  const p = makeNode(tag);
  p.id = 'p-test';
  const tn = makeTextNode(paragraphText);
  tn.parentElement = p;
  p.append(tn);
  main.append(p);

  let ioCallback = null;
  const messages = [];
  const storageListeners = [];
  const runtimeListeners = [];
  const windowEvents = {};

  const context = vm.createContext({
    console,
    Node,
    NodeFilter,
    HTMLElement: class {},
    window: {
      __zhextContent: false,
      addEventListener: (type, fn) => { windowEvents[type] = fn; }
    },
    location: { href: 'https://fixture.test/article', origin: 'https://fixture.test', pathname: '/article' },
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
          if (span && span.dataset?.word) {
            span.append(makeTextNode(span.dataset.word));
          }
        }
      }),
      querySelector: sel => sel === 'body' ? body : sel === 'html' ? root : root.querySelector(sel),
      querySelectorAll: sel => root.querySelectorAll(sel),
      addEventListener: () => {},
      removeEventListener: () => {}
    },
    innerHeight: 800,
    scrollY: 0,
    crypto: {
      randomUUID: () => `${docId}-p-${++uuidCounter}`,
      subtle: {
        digest: async (_algo, bytes) => crypto.subtle.digest('SHA-256', bytes)
      }
    },
    TextEncoder,
    Uint8Array,
    CSS: { escape: s => s },
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: id => clearTimeout(id),
    requestAnimationFrame: fn => fn(),
    IntersectionObserver: class {
      constructor(cb, opts) {
        if (opts?.rootMargin) ioCallback = cb;
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    },
    MutationObserver: class { constructor() {} observe() {} disconnect() {} },
    AbortController,
    chrome: {
      storage: {
        local: { get: async () => ({ 'v5.bilingualOn': initialBilingual, 'v5.wordStates': {} }) },
        onChanged: {
          addListener: fn => storageListeners.push(fn),
          removeListener: fn => {
            const idx = storageListeners.indexOf(fn);
            if (idx >= 0) storageListeners.splice(idx, 1);
          }
        }
      },
      runtime: {
        onMessage: {
          addListener: fn => runtimeListeners.push(fn),
          removeListener: fn => {
            const idx = runtimeListeners.indexOf(fn);
            if (idx >= 0) runtimeListeners.splice(idx, 1);
          }
        },
        sendMessage: async msg => {
          messages.push(msg);
          if (msg.type === 'PARAGRAPH_REQUEST') {
            if (typeof onRequest === 'function') {
              return onRequest(msg);
            }
            return {
              ok: true,
              data: {
                status: 'translated',
                translation: 'China is the hometown of tea. Tea culture has a long history. People generally like drinking tea.',
                tokens: [],
                lexicon: {}
              }
            };
          }
          return { ok: true };
        }
      }
    }
  });

  context.globalThis = context;
  context.window.globalThis = context;

  // Load sentence-pairs library first (as declared in manifest content_scripts)
  const libSource = fs.readFileSync(new URL('../lib/sentence-pairs.js', import.meta.url), 'utf8');
  vm.runInContext(libSource, context);

  // Load content.js
  const contentSource = fs.readFileSync(new URL('../content.js', import.meta.url), 'utf8');
  vm.runInContext(contentSource, context);

  return {
    context,
    root,
    p,
    messages,
    runtimeListeners,
    triggerIO: () => {
      ioCallback([{
        target: p,
        isIntersecting: true,
        intersectionRect: { width: 100, height: 40 },
        boundingClientRect: { top: 10, bottom: 50 }
      }]);
    },
    dispatchRuntimeMessage: (msg) => {
      for (const listener of runtimeListeners) {
        listener(msg);
      }
    },
    getLine: () => {
      const owned = p.querySelector('[data-zhext-owned]');
      return owned?.shadowRoot?.querySelector('.translation');
    }
  };
}

let passes = 0, failures = 0;
async function test(name, fn) {
  try {
    await fn();
    passes++;
    console.log('PASS', name);
  } catch (err) {
    failures++;
    console.log('FAIL', name, err.stack);
  }
}

// 1. Behavior test: 3 Chinese sentences with 3 English sentences renders 3 .zhext-sentence-pair blocks in sequential order
await test('behavior 1: final translation 3 sentences -> DOM appears 3 sentence-pair blocks and corresponds in order', async () => {
  const env = createEnv({
    paragraphText: '中国是茶的故乡。茶文化源远流长。人们普遍喜欢饮茶。',
    onRequest: async (msg) => {
      return {
        ok: true,
        data: {
          status: 'translated',
          translation: 'China is the hometown of tea. Tea culture has a long history. People generally like drinking tea.',
          tokens: [],
          lexicon: {}
        }
      };
    }
  });

  env.triggerIO();
  await new Promise(r => setTimeout(r, 60));

  const line = env.getLine();
  assert.ok(line, 'translation line element must exist');
  assert.ok(line.className.includes('has-pairs'), 'line should have has-pairs class');

  const pairs = line.querySelectorAll('.sentence-pair');
  const zxPairs = line.querySelectorAll('.zhext-sentence-pair');
  assert.equal(pairs.length, 3, 'DOM should have exactly 3 .sentence-pair blocks');
  assert.equal(zxPairs.length, 3, 'DOM should have exactly 3 .zhext-sentence-pair blocks');

  // Verify pair 1
  const zh1 = pairs[0].querySelector('.zh-sent');
  const en1 = pairs[0].querySelector('.en-sent');
  assert.equal(zh1?.textContent, '中国是茶的故乡。', 'pair 0 Chinese text must match first sentence');
  assert.equal(en1?.textContent, 'China is the hometown of tea.', 'pair 0 English text must match first sentence');
  assert.equal(en1?.attributes?.lang, 'en', 'en-sent should have lang="en"');

  // Verify pair 2
  const zh2 = pairs[1].querySelector('.zh-sent');
  const en2 = pairs[1].querySelector('.en-sent');
  assert.equal(zh2?.textContent, '茶文化源远流长。', 'pair 1 Chinese text must match second sentence');
  assert.equal(en2?.textContent, 'Tea culture has a long history.', 'pair 1 English text must match second sentence');

  // Verify pair 3
  const zh3 = pairs[2].querySelector('.zh-sent');
  const en3 = pairs[2].querySelector('.en-sent');
  assert.equal(zh3?.textContent, '人们普遍喜欢饮茶。', 'pair 2 Chinese text must match third sentence');
  assert.equal(en3?.textContent, 'People generally like drinking tea.', 'pair 2 English text must match third sentence');
});

// 2. Behavior test: Sentence count mismatch silently falls back to 1 whole paragraph block
await test('behavior 2: sentence count mismatch -> renders 1 whole paragraph block, 0 pair blocks', async () => {
  const env = createEnv({
    paragraphText: '中国是茶的故乡。茶文化源远流长。人们普遍喜欢饮茶。',
    onRequest: async (msg) => {
      // 3 Chinese sentences vs 1 English sentence
      return {
        ok: true,
        data: {
          status: 'translated',
          translation: 'China is the birthplace of tea with an ancient culture that is widely appreciated everywhere.',
          tokens: [],
          lexicon: {}
        }
      };
    }
  });

  env.triggerIO();
  await new Promise(r => setTimeout(r, 60));

  const line = env.getLine();
  assert.ok(line, 'translation line element must exist');
  assert.equal(line.className, 'translation', 'line should NOT have has-pairs class on mismatch');

  const pairs = line.querySelectorAll('.sentence-pair');
  const zxPairs = line.querySelectorAll('.zhext-sentence-pair');
  assert.equal(pairs.length, 0, 'No .sentence-pair blocks when sentence counts mismatch');
  assert.equal(zxPairs.length, 0, 'No .zhext-sentence-pair blocks when sentence counts mismatch');
  assert.equal(line.textContent, 'China is the birthplace of tea with an ancient culture that is widely appreciated everywhere.');
});

// 3. Behavior test: Streaming partial renders whole paragraph incrementally; no pair blocks during partial
await test('behavior 3: streaming partial -> renders as whole block during streaming, pairs appear on final', async () => {
  let finishRequest = null;
  const env = createEnv({
    paragraphText: '中国是茶的故乡。茶文化源远流长。人们普遍喜欢饮茶。',
    onRequest: (msg) => {
      return new Promise(resolve => {
        finishRequest = resolve;
      });
    }
  });

  env.triggerIO();
  await new Promise(r => setTimeout(r, 40));

  const req = env.messages.find(m => m.type === 'PARAGRAPH_REQUEST');
  assert.ok(req, 'PARAGRAPH_REQUEST should have been sent');

  // Dispatch first streaming partial chunk
  env.dispatchRuntimeMessage({
    type: 'PARAGRAPH_PARTIAL',
    docId: req.docId,
    paragraphId: req.paragraphId,
    hash: req.hash,
    translation: 'China is the hometown of tea.'
  });

  let line = env.getLine();
  assert.ok(line, 'line element exists during partial streaming');
  assert.equal(line.dataset.partial, 'true', 'line.dataset.partial must be true during streaming');
  assert.equal(line.className, 'translation', 'line class should be translation without has-pairs');
  assert.equal(line.querySelectorAll('.sentence-pair').length, 0, '0 sentence pairs during streaming partial');
  assert.equal(line.textContent, 'China is the hometown of tea.', 'partial text displayed');

  // Dispatch second streaming partial chunk
  env.dispatchRuntimeMessage({
    type: 'PARAGRAPH_PARTIAL',
    docId: req.docId,
    paragraphId: req.paragraphId,
    hash: req.hash,
    translation: 'China is the hometown of tea. Tea culture has a long history.'
  });

  assert.equal(line.dataset.partial, 'true');
  assert.equal(line.querySelectorAll('.sentence-pair').length, 0, '0 sentence pairs during 2nd partial');
  assert.equal(line.textContent, 'China is the hometown of tea. Tea culture has a long history.');

  env.dispatchRuntimeMessage({
    type: 'PARAGRAPH_PARTIAL',
    docId: req.docId,
    paragraphId: req.paragraphId,
    hash: req.hash,
    translation: 'China is the hometown of tea. Tea culture has a long history. People generally like drinking tea.'
  });

  // Now complete the final translation response
  finishRequest({
    ok: true,
    data: {
      status: 'translated',
      translation: 'China is the hometown of tea. Tea culture has a long history. People generally like drinking tea.',
      tokens: [],
      lexicon: {}
    }
  });

  await new Promise(r => setTimeout(r, 60));

  line = env.getLine();
  assert.ok(line.className.includes('has-pairs'), 'after final translation, line has has-pairs');
  const pairs = line.querySelectorAll('.sentence-pair');
  assert.equal(pairs.length, 3, 'DOM now displays 3 sentence-pair blocks upon final translation');
  assert.equal(pairs[0].querySelector('.zh-sent')?.textContent, '中国是茶的故乡。');
  assert.equal(pairs[0].querySelector('.en-sent')?.textContent, 'China is the hometown of tea.');
  assert.equal(pairs[1].querySelector('.zh-sent')?.textContent, '茶文化源远流长。');
  assert.equal(pairs[1].querySelector('.en-sent')?.textContent, 'Tea culture has a long history.');
  assert.equal(pairs[2].querySelector('.zh-sent')?.textContent, '人们普遍喜欢饮茶。');
  assert.equal(pairs[2].querySelector('.en-sent')?.textContent, 'People generally like drinking tea.');
});

// 4. Behavior test: List item tag treats item as single sentence pair (SPEC §3.1 / §10 ②)
await test('behavior 4: list item tag pairs 1:1 as single sentence pair', async () => {
  const env = createEnv({
    tag: 'li',
    paragraphText: '1. 中国是世界上最早发现与利用茶树的国家。',
    onRequest: async () => ({
      ok: true,
      data: {
        status: 'translated',
        translation: '1. China is the earliest country in the world to discover and utilize tea trees.',
        tokens: [],
        lexicon: {}
      }
    })
  });

  env.triggerIO();
  await new Promise(r => setTimeout(r, 60));

  const line = env.getLine();
  assert.ok(line.className.includes('has-pairs'));
  const pairs = line.querySelectorAll('.sentence-pair');
  assert.equal(pairs.length, 1, 'List item produces 1 sentence pair block');
  assert.equal(pairs[0].querySelector('.zh-sent')?.textContent, '1. 中国是世界上最早发现与利用茶树的国家。');
  assert.equal(pairs[0].querySelector('.en-sent')?.textContent, '1. China is the earliest country in the world to discover and utilize tea trees.');
});

// 5. Behavior test: Token alignments / links rendered inside sentence pair
await test('behavior 5: token links rendered inside matching sentence pair', async () => {
  const env = createEnv({
    paragraphText: '中国是茶的故乡。茶文化源远流长。人们普遍喜欢饮茶。',
    onRequest: async () => ({
      ok: true,
      data: {
        status: 'translated',
        translation: 'China is the hometown of tea. Tea culture has a long history. People generally like drinking tea.',
        links: [
          { t: 101, e: 'tea' }
        ],
        tokens: [{ i: 101, w: '茶', s: 3, e: 4 }],
        lexicon: { 茶: { pinyin: 'chá' } }
      }
    })
  });

  env.triggerIO();
  await new Promise(r => setTimeout(r, 60));

  const line = env.getLine();
  const pairs = line.querySelectorAll('.sentence-pair');
  assert.equal(pairs.length, 3);
  const tokenInPair0 = pairs[0].querySelector('.translation-token');
  assert.ok(tokenInPair0, 'token link should be present in sentence 0');
  assert.equal(tokenInPair0.dataset.tokenId, '101');
  assert.equal(tokenInPair0.textContent.toLowerCase(), 'tea');
});

// 6. Behavior test: Single-sentence prose paragraph pairs 1:1 as 1 sentence-pair block
await test('behavior 6: single sentence paragraph pairs 1:1 as 1 sentence pair block', async () => {
  const env = createEnv({
    paragraphText: '中国是茶的故乡，种植与饮用已有数千年的悠久历史。',
    onRequest: async () => ({
      ok: true,
      data: {
        status: 'translated',
        translation: 'China is the hometown of tea, with thousands of years of cultivation and drinking history.',
        tokens: [],
        lexicon: {}
      }
    })
  });

  env.triggerIO();
  await new Promise(r => setTimeout(r, 60));

  const line = env.getLine();
  assert.ok(line.className.includes('has-pairs'));
  const pairs = line.querySelectorAll('.sentence-pair');
  assert.equal(pairs.length, 1, 'Single sentence produces 1 sentence pair block');
  assert.equal(pairs[0].querySelector('.zh-sent')?.textContent, '中国是茶的故乡，种植与饮用已有数千年的悠久历史。');
  assert.equal(pairs[0].querySelector('.en-sent')?.textContent, 'China is the hometown of tea, with thousands of years of cultivation and drinking history.');
});

console.log(`SUMMARY passes=${passes} failures=${failures}`);
if (failures > 0) process.exit(1);
