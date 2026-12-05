// design-v5: full paragraph EN in .sentence-en with .sentence-en-hit mark inside #card-scroll;
// after render, scrollHighlightIntoView(mark) uses block:'nearest' so mid-paragraph hits stay visible.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../side_panel.js', import.meta.url), 'utf8');
assert.match(source, /scrollHighlightIntoView/);
assert.match(source, /scrollIntoView\(\{\s*block:\s*'nearest'/);

const calls = [];
function makeClassList(node) {
  return {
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
    contains(c) {
      return String(node.className || '').split(/\s+/).filter(Boolean).includes(c);
    },
    toggle(c, force) {
      const set = new Set(String(node.className || '').split(/\s+/).filter(Boolean));
      const has = set.has(c);
      const shouldHave = force !== undefined ? Boolean(force) : !has;
      if (shouldHave) set.add(c); else set.delete(c);
      node.className = [...set].join(' ');
      return shouldHave;
    },
  };
}
function node(tag = 'div') {
  const n = {
    tag, tagName: String(tag).toUpperCase(), children: [], dataset: {}, handlers: {},
    textContent: '', className: '', hidden: false, attrs: {},
    append(...items) { this.children.push(...items); },
    replaceChildren(...items) { this.children = items; },
    setAttribute(k, v) { this.attrs[k] = v; },
    addEventListener(type, fn) { this.handlers[type] = fn; },
    querySelector(sel) {
      if (sel === '.card-expanded-area' || sel === '.expanded-area') {
        const walk = (x) => {
          for (const c of x.children || []) {
            if (String(c.className || '').split(/\s+/).includes('card-expanded-area') || String(c.className || '').split(/\s+/).includes('expanded-area')) return c;
            const h = walk(c);
            if (h) return h;
          }
          return null;
        };
        return walk(this);
      }
      if (sel === '.sentence-en-hit') return findMark(this);
      return null;
    },
    scrollIntoView(opts) { calls.push({ tag: this.tag, className: this.className, opts }); },
  };
  n.classList = makeClassList(n);
  return n;
}
function findMark(n) {
  if (n.className === 'sentence-en-hit') return n;
  for (const c of n.children || []) {
    const h = findMark(c);
    if (h) return h;
  }
  return null;
}
const elements = new Map();
const listeners = {};
const ctx = vm.createContext({
  location: { search: '?tabId=1' }, URLSearchParams,
  document: {
    querySelector(selector) {
      if (!elements.has(selector)) elements.set(selector, node());
      return elements.get(selector);
    },
    createElement(tag) {
      const n = node(tag);
      if (tag === 'mark') {
        n.scrollIntoView = (opts) => calls.push({ tag: 'mark', className: n.className, opts });
      }
      return n;
    },
    createTextNode: (t) => ({ textContent: t, nodeType: 3 }),
    querySelectorAll: () => [],
  },
  chrome: {
    runtime: {
      getURL: (p) => 'chrome-extension://test/' + p,
      sendMessage: async () => ({ ok: true }),
      onMessage: { addListener(fn) { listeners.message = fn; } },
    },
    tabs: { query: async () => [{ id: 1, url: 'https://zh.wikipedia.org/wiki/茶', status: 'complete' }], onActivated: { addListener() {} }, onUpdated: { addListener() {} } },
    storage: { local: { get: async () => ({}) }, onChanged: { addListener() {} } },
  },
  fetch: async () => ({ ok: true, json: async () => ({}) }),
  queueMicrotask: (fn) => fn(),
  globalThis: {},
  CSS: { escape: (s) => s },
  console, setTimeout, clearTimeout, setImmediate,
});
ctx.globalThis = ctx;

vm.runInContext(fs.readFileSync(new URL('../lib/panel-helpers.js', import.meta.url), 'utf8'), ctx);
vm.runInContext(source, ctx);

const longEn = 'A. '.repeat(40) + 'Tea shops, tea houses, and tea pavilions also became part of Song urban life. ' + 'B. '.repeat(40);
const hit = 'Tea shops, tea houses, and tea pavilions';
const at = longEn.indexOf(hit);
assert.ok(at > 50, 'hit must sit below the start of the card EN');

listeners.message({
  type: 'PANEL_WORD',
  tabId: 1,
  item: {
    word: '茶館', tokenId: '10', paragraphId: 'p',
    sentenceZh: '茶館',
    sentenceEn: longEn,
    highlightEn: hit,
    highlightSpan: [at, at + hit.length],
    lexicon: { pinyin: 'chá guǎn', gloss: 'teahouse' },
  },
});

const card = elements.get('#display-word-list')?.querySelector?.('.card-expanded-area') || elements.get('.card-expanded-area') || null;
assert.ok(card, 'card rendered');
const mark = findMark(card);
assert.ok(mark, 'sentence-en-hit mark must exist');
assert.equal(mark.className, 'sentence-en-hit');
assert.equal(mark.textContent, hit);
assert.ok(calls.length >= 1, 'scrollIntoView must run: ' + JSON.stringify(calls));
const scrollCall = calls.find((c) => c.tag === 'mark') || calls[0];
assert.equal(scrollCall.opts?.block, 'nearest');
assert.equal(scrollCall.opts?.inline, 'nearest');
console.log('PASS sidepanel-highlight-scroll: mark exists + scrollIntoView({block:nearest})');
