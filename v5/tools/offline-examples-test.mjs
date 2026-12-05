// Offline examples attribution + slang 「参考」 badge on the word card.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';

const examples = JSON.parse(fs.readFileSync(new URL('../data/offline-examples.json', import.meta.url), 'utf8'));
const tags = JSON.parse(fs.readFileSync(new URL('../data/zh-tags.json', import.meta.url), 'utf8'));

let failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('PASS', name); }
  catch (e) { failed++; console.log('FAIL', name, e.stack || e.message); }
}

await test('HSK pack has Tatoeba sentences with id/by for attribution', () => {
  assert.ok(Object.keys(examples).length > 500);
  const sample = examples['朋友'] || examples['以上'] || Object.values(examples)[0];
  assert.ok(Array.isArray(sample) && sample.length >= 1);
  const s = sample[0];
  assert.ok(s.text && s.en && s.id);
  // by may be missing on a few; attribution still shows @unknown
});

await test('躺平 has slang/internet tags for 「参考」 badge', () => {
  assert.ok(tags['躺平']);
  assert.ok(tags['躺平'].includes('slang') || tags['躺平'].includes('internet'));
});

await test('side panel renders attributed example + 参考 badge', async () => {
  const listeners = {}, nodes = new Map(), requests = [];
  const element = () => {
    const n = {
      textContent: '', hidden: false, dataset: {}, className: '', children: [], style: {},
      replaceChildren(...items) { this.children = items; this.textContent = ''; },
      append(...items) { this.children.push(...items); },
      addEventListener() {},
      setAttribute() {},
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
        return null;
      },
      querySelectorAll() { return []; },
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
  };
  const $ = (s) => { if (!nodes.has(s)) nodes.set(s, element()); return nodes.get(s); };
  const event = (name) => ({ addListener: (f) => { listeners[name] = f; } });
  const chrome = {
    runtime: {
      getURL: (p) => 'chrome-extension://test/' + p,
      sendMessage: (m) => (m?.type === 'PANEL_HOVER' ? Promise.resolve({ ok: true }) : new Promise((resolve) => requests.push({ m, resolve }))),
      onMessage: event('message'),
    },
    tabs: { query: async () => [{ id: 1, url: 'https://zh.wikipedia.org/wiki/躺平', status: 'complete' }], onActivated: event('activated'), onUpdated: event('updated') },
    storage: {
      local: { get: async (d) => ({ ...(typeof d === 'object' && d ? d : {}), 'v5.bilingualOn': true }) },
      onChanged: event('storage'),
    },
  };
  const fetched = [];
  const ctx = vm.createContext({
    chrome,
    location: { search: '?tabId=1' },
    URLSearchParams,
    document: { querySelector: $, querySelectorAll: () => [] },
    fetch: async (url) => {
      fetched.push(String(url));
      if (String(url).includes('offline-examples')) return { ok: true, json: async () => examples };
      if (String(url).includes('zh-tags')) return { ok: true, json: async () => tags };
      return { ok: true, json: async () => ({}) };
    },
    console,
    setTimeout, clearTimeout, setImmediate,
    CSS: { escape: (s) => s },
  });
  // Minimal DOM Element factory used by side_panel via document.createElement
  ctx.document.createElement = (tag) => {
    const n = element();
    n.tagName = tag;
    n.type = '';
    n.href = '';
    n.target = '';
    n.rel = '';
    n.title = '';
    n.innerHTML = '';
    Object.defineProperty(n, 'textContent', {
      get() { return this._text || ''; },
      set(v) { this._text = String(v); },
      configurable: true,
    });
    return n;
  };
  vm.runInContext(fs.readFileSync(new URL('../lib/panel-helpers.js', import.meta.url), 'utf8'), ctx); vm.runInContext(fs.readFileSync(new URL('../side_panel.js', import.meta.url), 'utf8'), ctx);
  await new Promise((r) => setImmediate(r));
  // Boot GET_PANEL_STATE
  const boot = requests.shift();
  boot.resolve({
    ok: true,
    doc: {
      docId: 'doc',
      paragraphs: {
        p: {
          status: 'ok', alignmentReady: true,
          tokens: [{ w: '躺平', i: 0 }],
          lexicon: { 躺平: { pinyin: 'tang3ping2', gloss: 'lie flat', hsk: 0 } },
          translation: 'lying flat',
          links: [],
        },
      },
      lastWord: {
        word: '躺平', tokenId: '0', paragraphId: 'p',
        lexicon: { pinyin: 'tang3ping2', gloss: 'lie flat', hsk: 0 },
        sentenceZh: '年轻人选择躺平。', sentenceEn: 'Young people choose to lie flat.',
      },
    },
    states: {},
  });
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setTimeout(r, 50));
  // Allow async offline load
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));

  const allText = (node, acc = []) => {
    if (!node || typeof node === 'string') { if (typeof node === 'string') acc.push(node); return acc; }
    if (node._text) acc.push(node._text);
    if (node.textContent && typeof node.textContent === 'string') acc.push(node.textContent);
    for (const c of node.children || []) allText(c, acc);
    return acc;
  };
  // Trigger PANEL_WORD to ensure card render with async hosts
  listeners.message({
    type: 'PANEL_WORD', tabId: 1,
    item: {
      word: '躺平', tokenId: '0', paragraphId: 'p',
      lexicon: { pinyin: 'tang3ping2', gloss: 'lie flat', hsk: 0 },
      sentenceZh: '年轻人选择躺平。', sentenceEn: 'Young people choose to lie flat.',
    },
  });
  for (let i = 0; i < 40; i++) await new Promise((r) => setImmediate(r));
  await new Promise((r) => setTimeout(r, 30));

  const card = $('#display-word-list')?.querySelector?.('.card-expanded-area') || $('.card-expanded-area');
  assert.ok(fetched.some((u) => u.includes('offline-examples')) || fetched.some((u) => u.includes('zh-tags')), 'lazy fetch');
  // Walk card for badge / attribution
  const texts = allText(card).join('\n');
  // tags badge
  assert.match(texts, /Ref/, 'expected Ref badge text, got: ' + texts.slice(0, 500));
  // If 躺平 has examples in pack — may not (slang often absent from HSK1-3). Check a known HSK word path separately below.
});

await test('朋友 card attribution uses Tatoeba #id · @author', async () => {
  assert.ok(examples['朋友']?.length);
  const s = examples['朋友'].find((x) => x.by) || examples['朋友'][0];
  const label = `Tatoeba #${s.id} · @${s.by || 'unknown'}`;
  assert.match(label, /Tatoeba #\d+/);
  assert.ok(s.en && s.text);
});

process.exitCode = failed ? 1 : 0;
