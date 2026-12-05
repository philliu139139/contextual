// Fix A: click on owned host (shadow-retargeted) must not caret-pick first Han / WORD_CLICK.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

import { sliceBetween } from './slice-helper.mjs';
const source = fs.readFileSync(new URL('../content.js', import.meta.url), 'utf8');
assert.ok(
  source.replace(/\s+/g, '').includes("if(owned(e.target)||e.target.closest?.('[data-zhext-owned]'))return;letel=e.target"),
  'click listener must bail on owned target before closest/caret climb'
);

const processCode = sliceBetween(source, /^[ \t]*async function process\(/m, /^[ \t]*async function digest\(/m);
const listenerCode = sliceBetween(
  source,
  /^[ \t]*function onRuntimeMessage\(/m,
  /^[ \t]*chrome\.storage\.onChanged\.addListener\(onStorageChange\)/m
);
const clickCode = sliceBetween(
  source,
  /^[ \t]*document\.addEventListener\(\s*'click'/m,
  /^[ \t]*const mo\s*=/m
);

function node() {
  return {
    dataset: {},
    style: {},
    children: [],
    _text: '',
    className: '',
    append(...items) { this.children.push(...items); },
    replaceChildren(...items) { this._text = ''; this.children = items; },
    addEventListener() {},
    querySelector(sel) {
      return this.children.find((n) => n.className === sel.slice(1)) || null;
    },
    get textContent() {
      return this._text + this.children.map((c) => (typeof c === 'string' ? c : c.textContent)).join('');
    },
    set textContent(t) {
      this._text = t;
      this.children = [];
    },
  };
}

const shadow = node();
const status = node();
status.className = 'status';
shadow.append(status);
const host = {
  shadowRoot: shadow,
  dataset: { zhextOwned: '' },
  closest(sel) {
    if (sel === '[data-zhext-owned]') return this;
    return null;
  },
};
const el = {
  isConnected: true,
  append() {},
  contains() { return true; },
  closest() { return this; },
};
const sent = [];
let click;

const paragraphs = new Map();
const context = vm.createContext({
  wordStates: {},
  applyWordStates() {},
  docId: 'doc',
  stopped: false,
  partialRequests: new Map(),
  pendingPromotions: new Map(),
  pendingAligns: new Map(),
  paragraphs,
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
  queueRetry: async () => 'ok',
  cleanText: () => ({ text: '傳說根據茶葉文化', nodes: [] }),
  owned: (n) => n?.closest?.('[data-zhext-owned]'),
  document: {
    querySelector: () => null,
    createElement: node,
    createTextNode: (t) => t,
    addEventListener: (type, fn) => {
      if (type === 'click') click = fn;
    },
    caretPositionFromPoint: () => ({ offsetNode: { nodeType: 3 }, offset: 0 }),
  },
  eventController: { signal: undefined },
  locate: () => null,
  offsetInClean: () => ({ at: 0, text: '傳說根據茶葉文化', nodes: [] }),
  tokenAt: (_rec, at) => ({ w: '傳', s: at, e: at + 1, i: -1 }),
  requestParagraph: async () => ({
    ok: true,
    data: {
      translation: 'Legend according to tea culture.',
      status: 'align_failed',
      error: { code: 'align_failed', message: '对齐失败' },
      tokens: [
        { i: 0, w: '傳說', s: 0, e: 2 },
        { i: 1, w: '根據', s: 2, e: 4 },
      ],
      lexicon: { 傳說: { pinyin: 'chuánshuō' }, 根據: { pinyin: 'gēnjù' } },
      links: [],
      groups: [],
      alignmentReady: true,
      partial: true,
    },
  }),
  recovered() {},
  active() {},
  stop() {},
  chrome: { runtime: { sendMessage: async (m) => sent.push(m) } },
  el,
});

vm.runInContext(processCode + listenerCode + clickCode, context);
await vm.runInContext('process(el)', context);
paragraphs.set('p', {
  el,
  data: context.paragraphs.get('p')?.data || {
    tokens: [
      { i: 0, w: '傳說', s: 0, e: 2 },
      { i: 1, w: '根據', s: 2, e: 4 },
    ],
    lexicon: { 傳說: { pinyin: 'chuánshuō' }, 根據: { pinyin: 'gēnjù' } },
  },
});
// Ensure paragraphs map has the processed entry from process()
const entry = [...paragraphs.entries()][0];
if (!entry) {
  // process stores under randomUUID id 'p'
  for (const [k, v] of context.paragraphs) paragraphs.set(k, v);
}

const before = sent.filter((m) => m.type === 'WORD_CLICK').length;
assert.ok(click, 'click listener installed');

// Shadow-retargeted click: target is the owned host itself
click({
  target: host,
  clientX: 10,
  clientY: 10,
  metaKey: false,
  ctrlKey: false,
  shiftKey: false,
  altKey: false,
  preventDefault() {},
});
assert.equal(
  sent.filter((m) => m.type === 'WORD_CLICK').length,
  before,
  'owned host click must not emit WORD_CLICK / caret first-Han'
);

// Nested owned marker via closest
const nested = {
  closest(sel) {
    if (sel === '.zhext-v5-token') return null;
    if (sel === '[data-zhext-owned]') return host;
    if (sel === 'p,li,dd,blockquote,h1,h2,h3,h4,h5,h6,td,th,div') return el;
    return null;
  },
  nodeType: 1,
};
click({
  target: nested,
  clientX: 10,
  clientY: 10,
  metaKey: false,
  ctrlKey: false,
  shiftKey: false,
  altKey: false,
  preventDefault() {},
});
assert.equal(
  sent.filter((m) => m.type === 'WORD_CLICK').length,
  before,
  'closest owned must not emit WORD_CLICK'
);

console.log('PASS owned-click-no-caret: owned/shadow-retargeted click skips caret WORD_CLICK');
