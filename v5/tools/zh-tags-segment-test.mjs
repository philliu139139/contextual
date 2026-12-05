// zh-tags words (e.g. 躺平) must segment as whole tokens and surface 「参考」 tags + gloss.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';

const tags = JSON.parse(fs.readFileSync(new URL('../data/zh-tags.json', import.meta.url), 'utf8'));
const extra = JSON.parse(fs.readFileSync(new URL('../data/zh-extra.json', import.meta.url), 'utf8'));

let failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('PASS', name); }
  catch (e) { failed++; console.log('FAIL', name, e.stack || e.message); }
}

await test('躺平 is in zh-tags + zh-extra with gloss', () => {
  assert.ok(tags['躺平']?.includes('slang') || tags['躺平']?.includes('internet'));
  assert.equal(extra['躺平']?.gloss, 'lying flat');
  assert.ok(extra['躺平']?.pinyin);
});

await test('background segment keeps 躺平 whole; lookup returns gloss', async () => {
  const listeners = {}, session = {}, localStore = { proxyUrl: 'http://127.0.0.1:8787', excludedHosts: [] };
  const event = (n) => ({ addListener: (f) => { listeners[n] = f; } });
  const chrome = {
    runtime: {
      getURL: (p) => 'chrome-extension://test/' + p,
      onMessage: event('message'), onInstalled: event('installed'),
      sendMessage: async () => {}, openOptionsPage: async () => {},
    },
    storage: {
      session: { get: async () => ({}), set: async () => {}, remove: async () => {} },
      local: {
        get: async (defaults) => {
          if (typeof defaults === 'string') return { [defaults]: localStore[defaults] };
          return { ...defaults, ...localStore };
        },
        set: async (v) => Object.assign(localStore, v),
      },
      onChanged: event('storage'),
    },
    action: { onClicked: event('action') },
    sidePanel: { setOptions: async () => {}, open: async () => {} },
    tabs: { onRemoved: event('removed'), onUpdated: event('updated'), query: async () => [], sendMessage: async () => {} },
    scripting: { executeScript: async () => {} },
  };
  // Minimal CEDICT without 躺平 — must come from zh-extra merge.
  const dict = { 是: [1, 50, ['shi4', 'is', '']], 一: [1, 50, ['yi1', 'one', '']], 种: [1, 50, ['zhong3', 'kind', '']], 态: [1, 50, ['tai4', 'state', '']] };
  const ctx = vm.createContext({
    chrome,
    importScripts: (...paths) => {
      for (const path of paths) vm.runInContext(fs.readFileSync(new URL('../' + path, import.meta.url), 'utf8'), ctx);
    },
    crypto: webcrypto, URL, Intl, console, setTimeout, clearTimeout, setInterval, clearInterval, AbortSignal, AbortController,
    fetch: async (url) => {
      const u = String(url);
      if (u.includes('zh-dict.json')||u.includes('zh-trad-index.json')) return { ok: true, json: async () => dict };
      if (u.includes('zh-extra.json')) return { ok: true, json: async () => extra };
      return { ok: true, json: async () => ({}) };
    },
  });
  vm.runInContext(fs.readFileSync(new URL('../background.js', import.meta.url), 'utf8'), ctx);
  const tokens = await vm.runInContext(`(async()=>{const d=await dictionary();return segment('躺平是一种态度', d);})()`, ctx);
  const words = tokens.map((t) => t.w);
  assert.ok(words.includes('躺平'), `expected whole 躺平, got ${JSON.stringify(words)}`);
  assert.equal(words.includes('躺') && words.includes('平') && !words.includes('躺平'), false);
  const entry = await vm.runInContext(`(async()=>{const d=await dictionary();return lookup('躺平', d);})()`, ctx);
  assert.match(entry.gloss || '', /lying flat|参考/);
  assert.ok(entry.pinyin);
});

await test('side_panel shows slang · 参考 for 躺平', async () => {
  function fakeNode(tag = 'div') {
    const n = {
      tagName: tag, className: '', textContent: '', children: [], style: {}, dataset: {}, attributes: {},
      hidden: false, disabled: false, type: '', title: '', innerHTML: '',
      append(...items) {
        for (const i of items) {
          this.children.push(i);
          if (typeof i === 'string') this.textContent += i;
          else if (i?.textContent) this.textContent += i.textContent;
        }
      },
      replaceChildren(...items) {
        this.children = [...items];
        this.textContent = items.map((i) => (typeof i === 'string' ? i : i?.textContent || '')).join('');
      },
      addEventListener() {}, setAttribute(k, v) { this.attributes[k] = v; },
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
        if (sel?.startsWith?.('.')) return this.children.find((c) => c.className === sel.slice(1)) || null;
        return null;
      },
      querySelectorAll(sel) {
        if (sel?.startsWith?.('.')) return this.children.filter((c) => c.className === sel.slice(1));
        return [];
      },
    };
    n.classList = {
      add(...cls) {
        const set = new Set(String(n.className || '').split(/\s+/).filter(Boolean));
        cls.forEach((c) => set.add(c));
        n.className = [...set].join(' ');
      },
      remove(...cls) {
        const set = new Set(String(n.className || '').split(/\s+/).filter(Boolean));
        cls.forEach((c) => set.delete(c));
        n.className = [...set].join(' ');
      },
      contains(c) {
        return String(n.className || '').split(/\s+/).filter(Boolean).includes(c);
      },
      toggle(c, force) {
        const set = new Set(String(n.className || '').split(/\s+/).filter(Boolean));
        const has = set.has(c);
        const shouldHave = force !== undefined ? Boolean(force) : !has;
        if (shouldHave) set.add(c); else set.delete(c);
        n.className = [...set].join(' ');
        return shouldHave;
      },
    };
    return n;
  }
  const nodes = new Map();
  const $ = (s) => { if (!nodes.has(s)) nodes.set(s, fakeNode()); return nodes.get(s); };
  const listeners = {};
  const event = (name) => ({ addListener: (f) => { listeners[name] = f; } });
  const chrome = {
    runtime: {
      getURL: (p) => 'chrome-extension://test/' + p,
      sendMessage: async (m) => {
        if (m?.type === 'GET_DOC') return { ok: true, doc: null, states: {} };
        return { ok: true };
      },
      onMessage: event('message'),
    },
    tabs: {
      query: async () => [{ id: 2, url: 'https://zh.wikipedia.org/wiki/躺平', status: 'complete' }],
      onActivated: event('activated'), onUpdated: event('updated'),
    },
    storage: {
      local: { get: async (d) => ({ ...(typeof d === 'object' && d ? d : {}), 'v5.bilingualOn': true }) },
      onChanged: event('storage'),
    },
  };
  const errors = [];
  const ctx = vm.createContext({
    chrome, location: { search: '?tabId=2' }, URLSearchParams,
    document: { querySelector: $, querySelectorAll: () => [], createElement: () => fakeNode() },
    fetch: async (url) => {
      if (String(url).includes('zh-tags')) return { ok: true, json: async () => tags };
      if (String(url).includes('offline-examples')) return { ok: true, json: async () => ({}) };
      return { ok: true, json: async () => ({}) };
    },
    console: { ...console, error: (...a) => errors.push(a) },
    setTimeout, clearTimeout, setImmediate, CSS: { escape: (s) => s },
  });
  vm.runInContext(fs.readFileSync(new URL('../lib/panel-helpers.js', import.meta.url), 'utf8'), ctx); vm.runInContext(fs.readFileSync(new URL('../side_panel.js', import.meta.url), 'utf8'), ctx);
  // Let side_panel's init GET_DOC settle so it cannot wipe the card after we paint.
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
  listeners.message({
    type: 'PANEL_WORD', tabId: 2,
    item: {
      word: '躺平', tokenId: '0',
      lexicon: { pinyin: 'tǎngpíng', gloss: 'lying flat' },
      paragraphId: 'p', sentenceZh: '躺平是一种态度', sentenceEn: 'Lying flat is an attitude.',
      dailyCap: false, local: false, localAlignLabel: '',
    },
  });
  for (let i = 0; i < 50; i++) await new Promise((r) => setImmediate(r));
  const card = $('#display-word-list')?.querySelector?.('.card-expanded-area') || $('.card-expanded-area');
  assert.equal(errors.length, 0, JSON.stringify(errors));
  assert.ok(card, 'card rendered');
  const walk = (n, out = []) => {
    if (!n) return out;
    if (n.textContent) out.push(n.textContent);
    for (const c of n.children || []) walk(c, out);
    return out;
  };
  const blob = walk(card).join('\n');
  assert.match(blob, /slang · Ref|internet · Ref/);
});

process.exitCode = failed ? 1 : 0;
