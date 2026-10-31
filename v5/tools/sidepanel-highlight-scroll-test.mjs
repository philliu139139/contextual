// design-v5: full paragraph EN in .sentence-en with .sentence-en-hit mark inside #card-scroll;
// after render, scrollHighlightIntoView(mark) uses block:'nearest' so mid-paragraph hits stay visible.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../side_panel.js', import.meta.url), 'utf8');
assert.match(source, /scrollHighlightIntoView/);
assert.match(source, /scrollIntoView\(\{block:'nearest'/);

const calls = [];
function node(tag = 'div') {
  return {
    tag, tagName: String(tag).toUpperCase(), children: [], dataset: {}, handlers: {},
    textContent: '', className: '', hidden: false, attrs: {},
    append(...items) { this.children.push(...items); },
    replaceChildren(...items) { this.children = items; },
    setAttribute(k, v) { this.attrs[k] = v; },
    addEventListener(type, fn) { this.handlers[type] = fn; },
    querySelector(sel) {
      if (sel === '.sentence-en-hit') return findMark(this);
      return null;
    },
    scrollIntoView(opts) { calls.push({ tag: this.tag, className: this.className, opts }); },
  };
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
      onMessage: { addListener() {} },
    },
  },
  fetch: async () => ({ ok: true, json: async () => ({}) }),
  queueMicrotask: (fn) => fn(),
  globalThis: {},
  CSS: { escape: (s) => s },
  console,
});
ctx.globalThis = ctx;

vm.runInContext(source.slice(0, source.indexOf('function resetPage(')), ctx);

const longEn = 'A. '.repeat(40) + 'Tea shops, tea houses, and tea pavilions also became part of Song urban life. ' + 'B. '.repeat(40);
const hit = 'Tea shops, tea houses, and tea pavilions';
const at = longEn.indexOf(hit);
assert.ok(at > 50, 'hit must sit below the start of the card EN');

vm.runInContext(
  `active={word:'茶館',tokenId:'10',paragraphId:'p',sentenceZh:'茶館',sentenceEn:${JSON.stringify(longEn)},highlightEn:${JSON.stringify(hit)},highlightSpan:[${at},${at + hit.length}],lexicon:{pinyin:'chá guǎn',gloss:'teahouse'}};queue=[active];renderCards()`,
  ctx
);

const card = elements.get('#large-card-host').children[0];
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
