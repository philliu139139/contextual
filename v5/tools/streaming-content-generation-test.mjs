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
      if (filter?.acceptNode) {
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

function makeNode(tag = 'div') {
  return {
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
    replaceChildren(...items) {
      this._text = '';
      this.children = items;
      for (const item of items) {
        if (item && typeof item === 'object') item.parentElement = this;
      }
    },
    set innerHTML(html) {
      this.children = [];
      if (html.includes('class="status"')) {
        const status = makeNode('span');
        status.className = 'status';
        status.parentElement = this;
        this.children.push(status);
      }
    },
    matches(sel) {
      const parts = sel.split(',').map(s => s.trim().toUpperCase());
      return parts.includes(this.tagName);
    },
    closest(selector) {
      const parts = selector.split(',').map(s => s.trim().toUpperCase());
      let curr = this;
      while (curr) {
        if (parts.includes(curr.tagName)) return curr;
        if (selector === '[data-zhext-owned]' && curr.dataset?.zhextOwned !== undefined) return curr;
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
        if (item && typeof item === 'object') item.parentElement = this;
        this.children.push(item);
      }
    },
    insertBefore(item, before) {
      if (item && typeof item === 'object') item.parentElement = this;
      const idx = this.children.indexOf(before);
      if (idx >= 0) this.children.splice(idx, 0, item);
      else this.children.push(item);
    },
    addEventListener(type, fn) { (this.handlers[type] ||= []).push(fn); },
    setAttribute(k, v) { this.attributes[k] = String(v); },
    removeAttribute(k) { delete this.attributes[k]; },
    remove() {
      this.isConnected = false;
      if (this.parentElement) {
        const idx = this.parentElement.children.indexOf(this);
        if (idx >= 0) this.parentElement.children.splice(idx, 1);
      }
    },
    querySelector(selector) {
      for (const child of this.children) {
        if (!child || typeof child === 'string') continue;
        if (selector.startsWith('.') && child.className?.split(' ').includes(selector.slice(1))) return child;
        if (selector.startsWith('#') && child.id === selector.slice(1)) return child;
        if (child.tagName === selector.toUpperCase()) return child;
        const found = child.querySelector?.(selector);
        if (found) return found;
      }
      return null;
    },
    querySelectorAll(selector) {
      const out = [];
      const parts = selector.split(',').map(s => s.trim().toUpperCase());
      for (const child of this.children) {
        if (!child || typeof child === 'string') continue;
        if (parts.includes(child.tagName)) out.push(child);
        if (selector === '[data-zhext-owned]' && child.dataset?.zhextOwned !== undefined) out.push(child);
        if (child.querySelectorAll) out.push(...child.querySelectorAll(selector));
      }
      return out;
    },
    get textContent() {
      return this._text + this.children.map(c => typeof c === 'string' ? c : (c?.textContent || '')).join('');
    },
    set textContent(v) { this._text = v; this.children = []; }
  };
}

function makeTextNode(text) {
  return {
    nodeType: 3,
    nodeValue: text,
    get textContent() { return this.nodeValue; },
    set textContent(v) { this.nodeValue = v; },
    parentElement: null,
    isConnected: true
  };
}

function createEnv({ docId = 'doc-test-1', initialBilingual = true } = {}) {
  const root = makeNode('html');
  root.dataset.zhextBilingual = initialBilingual ? 'on' : 'off';
  const body = makeNode('body');
  root.append(body);
  const main = makeNode('main');
  body.append(main);
  const p1 = makeNode('p');
  p1.id = 'p1';
  const tn = makeTextNode('中国传统文化历史悠久，茶叶是一种常见的饮料。');
  tn.parentElement = p1;
  p1.append(tn);
  main.append(p1);

  let ioCallback = null;
  const messages = [];
  const storageListeners = [];
  const runtimeListeners = [];
  const windowEvents = {};

  let digestGate = null;
  let shouldSuspend = false;
  let digestResolutions = 0;
  const nativeSubtleDigest = crypto.subtle.digest.bind(crypto.subtle);

  let uuidCounter = 0;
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
        surroundContents(span) { span.append(span.dataset.word || ''); },
        collapsed: false,
        toString: () => '茶叶'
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
        digest: async (algo, data) => {
          if (shouldSuspend) {
            await new Promise(r => { digestGate = r; });
          }
          digestResolutions++;
          return nativeSubtleDigest(algo, data);
        }
      }
    },
    TextEncoder,
    Uint8Array,
    CSS: { escape: s => s },
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: id => clearTimeout(id),
    requestAnimationFrame: fn => fn(),
    IntersectionObserver: class {
      constructor(cb) { ioCallback = cb; }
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
            return { ok: true, data: { status: 'translated', translation: 'Test translation', tokens: [], lexicon: {} } };
          }
          return { ok: true };
        }
      }
    }
  });

  const source = fs.readFileSync('v5/content.js', 'utf8');
  vm.runInContext(fs.readFileSync(new URL('../lib/dom-extract.js', import.meta.url), 'utf8'), context); vm.runInContext(source, context);

  return {
    context,
    root,
    p1,
    messages,
    storageListeners,
    runtimeListeners,
    windowEvents,
    triggerIO: () => {
      ioCallback([{
        target: p1,
        isIntersecting: true,
        intersectionRect: { width: 100, height: 40 },
        boundingClientRect: { top: 10, bottom: 50 }
      }]);
    },
    suspendDigest: () => { shouldSuspend = true; },
    resumeDigest: () => {
      shouldSuspend = false;
      if (digestGate) {
        const g = digestGate;
        digestGate = null;
        g();
      }
    },
    getDigestResolutions: () => digestResolutions,
    toggleBilingual: on => {
      for (const listener of storageListeners) {
        listener({ 'v5.bilingualOn': { newValue: on } }, 'local');
      }
    }
  };
}

let failures = 0;
async function test(name, fn) {
  try {
    await fn();
    console.log('PASS', name);
  } catch (error) {
    failures++;
    console.log('FAIL', name, error.message);
  }
}

// Case 1: always-off: suspend REAL digest inside actual process, off, then resolve old digest.
// Old generation must not send messages, enqueue, or restore UI state.
await test('always-off: suspended digest resolved after off does not send request or restore state', async () => {
  const env = createEnv();
  env.suspendDigest();
  env.triggerIO();
  await new Promise(r => setTimeout(r, 20));

  // Confirm process entered and is suspended at digest; only initial PAGE_UPDATED sent so far
  const reqsBefore = env.messages.filter(m => m.type === 'PARAGRAPH_REQUEST');
  assert.equal(reqsBefore.length, 0, 'No paragraph request should be sent while digest is suspended');

  // Turn bilingual off and keep it off
  env.toggleBilingual(false);
  assert.equal(env.root.dataset.zhextBilingual, 'off');

  // Check that owned status hosts were cleared by off
  const ownedNodes = env.root.querySelectorAll('[data-zhext-owned]');
  for (const n of ownedNodes) {
    const st = n.shadowRoot?.querySelector('.status');
    if (st) assert.equal(st.textContent, '', 'Status must be empty when bilingual turned off');
  }

  // Now resolve the old suspended digest while still off
  env.resumeDigest();
  await new Promise(r => setTimeout(r, 50));

  const reqsAfter = env.messages.filter(m => m.type === 'PARAGRAPH_REQUEST');
  assert.equal(reqsAfter.length, 0, 'Old generation must NOT send PARAGRAPH_REQUEST after being turned off');

  // Verify status was NOT restored to 翻译中… by old generation
  for (const n of ownedNodes) {
    const st = n.shadowRoot?.querySelector('.status');
    if (st) assert.notEqual(st.textContent, '翻译中…', 'Old generation must NOT restore status after off');
  }
});

// Case 2: off -> on: suspend digest, off -> on, then resolve old digest.
// Old generation must not send messages or affect new generation; fresh work proceeds.
await test('off->on: suspended digest resolved after off->on aborts old generation; fresh work proceeds', async () => {
  const env = createEnv();
  env.suspendDigest();
  env.triggerIO();
  await new Promise(r => setTimeout(r, 20));

  // Toggle off then on
  env.toggleBilingual(false);
  env.toggleBilingual(true);

  // Now resolve the old suspended digest (from gen 0)
  env.resumeDigest();
  await new Promise(r => setTimeout(r, 50));

  // The stale pre-off execution (paragraphId: doc-test-1-p-2) must NOT send a message!
  // Any sent request must belong to a fresh execution under the new generation, not the stale one.
  const reqs = env.messages.filter(m => m.type === 'PARAGRAPH_REQUEST');
  const staleReq = reqs.find(r => r.paragraphId === 'doc-test-1-p-2');
  assert.equal(staleReq, undefined, 'Stale generation paragraphId doc-test-1-p-2 must NOT send PARAGRAPH_REQUEST');

  // Explicitly assert that after off/on a fresh request exists AND actually completes, while old paragraph never sends
  assert.equal(reqs.length, 1, 'Exactly one fresh PARAGRAPH_REQUEST must be dispatched after off->on');
  const freshReq = reqs[0];
  assert.equal(freshReq.paragraphId, 'doc-test-1-p-3', 'Fresh request must belong to the new generation');
  assert.equal(freshReq.hash, '21a7522b4c8dd5de582054e3bc211fdbce479de0d16038ab0ed04d343f86fd7e');
  assert.equal(freshReq.priority, 'visible');
  assert.equal(freshReq.paragraph, '中国传统文化历史悠久，茶叶是一种常见的饮料。');

  // Verify actual completion of the fresh request
  const traceEvents = env.messages.filter(m => m.type === 'QA_TRACE_RECORD').flatMap(m => m.events);
  const finalPaint = traceEvents.find(e => e.event === 'final_paint' && e.paragraphId === 'doc-test-1-p-3');
  assert.ok(finalPaint, 'Fresh request must actually complete and record final_paint');
  assert.equal(finalPaint.hash, '21a7522b');

  const owned = env.root.querySelectorAll('[data-zhext-owned]');
  const translationEl = Array.from(owned).map(h => h.shadowRoot?.querySelector('.translation')).find(Boolean);
  assert.ok(translationEl, 'Fresh request translation must be rendered in DOM');
  assert.equal(translationEl.textContent, 'Test translation');
});

// Case 3: repeated off/on toggling with suspended digest
await test('repeated off/on: multiple toggle cycles cleanly abort suspended generation', async () => {
  const env = createEnv();
  env.suspendDigest();
  env.triggerIO();
  await new Promise(r => setTimeout(r, 20));

  // Repeatedly cycle bilingual switch
  env.toggleBilingual(false);
  env.toggleBilingual(true);
  env.toggleBilingual(false);
  env.toggleBilingual(true);
  env.toggleBilingual(false);

  // Resolve old suspended digest while final state is off
  env.resumeDigest();
  await new Promise(r => setTimeout(r, 50));

  const reqs = env.messages.filter(m => m.type === 'PARAGRAPH_REQUEST');
  assert.equal(reqs.length, 0, 'No requests should be sent when final state is off after repeated toggles');
});

// Case 4: normal-on: without off toggling, real process/digest scheduling completes successfully
await test('normal-on: uninterrupted real digest proceeds to request and completion', async () => {
  const env = createEnv();
  // Do NOT suspend digest; let it proceed naturally
  env.triggerIO();
  await new Promise(r => setTimeout(r, 60));

  const reqs = env.messages.filter(m => m.type === 'PARAGRAPH_REQUEST');
  assert.equal(reqs.length, 1, 'Normal-on flow must send exactly one PARAGRAPH_REQUEST');
  assert.equal(reqs[0].paragraph, '中国传统文化历史悠久，茶叶是一种常见的饮料。');
});

// Case 5: stale doc / new doc isolation
await test('stale doc / new doc isolation: stopped/navigated doc rejects old suspended digest', async () => {
  const env = createEnv({ docId: 'doc-old-99' });
  env.suspendDigest();
  env.triggerIO();
  await new Promise(r => setTimeout(r, 20));

  // Trigger stop / pagehide / navigation on old doc
  env.windowEvents['pagehide']?.();

  // Resolve old digest after document stopped
  env.resumeDigest();
  await new Promise(r => setTimeout(r, 50));

  const reqs = env.messages.filter(m => m.type === 'PARAGRAPH_REQUEST');
  assert.equal(reqs.length, 0, 'Stopped document must not send PARAGRAPH_REQUEST on late digest resolution');
});

process.exitCode = failures ? 1 : 0;
