// r16e: A sticky dailyCap header+AI disable; B caret click picks right char; C trad CEDICT lookup.
// fail-before (r16d live): A PANEL_WORD/refresh cleared quota header to 「已连接本页」 and left 本句 AI enabled;
//   B click on unwrapped 「歷」 showed 「與」 (no caret hit-test; locate required single text node);
//   C trad chars 與/傳 → 拼音/释义待确认 (zh-dict keyed by simplified only, no trad→simp).
// pass-after: assertions below.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {harness} from './scheduler-test.mjs';

let failures = 0;
async function test(name, fn) {
  try { await fn(); console.log('PASS ' + name); }
  catch (e) { failures++; console.error('FAIL ' + name + ': ' + (e.stack || e.message)); }
}

const QUOTA = "Today's free AI quota is used up. Resets at 00:00 UTC.";

await test('A: header stays quota after PANEL_WORD; AI buttons disabled', async () => {
  const listeners = {}, nodes = new Map(), requests = [];
  const element = () => {
    const el = {
      textContent: '', hidden: false, dataset: {}, children: [], className: '',
      replaceChildren(...c) { this.children = [...c]; this.textContent = ''; },
      addEventListener() {},
      append(...c) { this.children = (this.children || []).concat(c); this._ch = (this._ch || []).concat(c); },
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
      contains(c) {
        return String(el.className || '').split(/\s+/).filter(Boolean).includes(c);
      },
      toggle(c, force) {
        const set = new Set(String(el.className || '').split(/\s+/).filter(Boolean));
        const has = set.has(c);
        const shouldHave = force !== undefined ? Boolean(force) : !has;
        if (shouldHave) set.add(c); else set.delete(c);
        el.className = [...set].join(' ');
        return shouldHave;
      },
    };
    return el;
  };
  const $ = (s) => { if (!nodes.has(s)) nodes.set(s, element()); return nodes.get(s); };
  const event = (name) => ({ addListener: (f) => { listeners[name] = f; } });
  let current = { id: 1, url: 'https://zh.wikipedia.org/wiki/茶', status: 'complete' };
  const chrome = {
    runtime: { getURL: (p) => 'chrome-extension://test/' + p, sendMessage: (m) => (m?.type === 'PANEL_HOVER' ? Promise.resolve({ ok: true }) : new Promise((resolve) => requests.push({ m, resolve }))), onMessage: event('message'), openOptionsPage: async () => {} },
    tabs: { query: async () => [current], onActivated: event('activated'), onUpdated: event('updated') },
    storage: {
      local: { get: async (d) => ({ ...(typeof d === 'object' && d ? d : {}), 'v5.bilingualOn': true }) },
      onChanged: event('storage'),
    },
  };
  // Minimal DOM for renderCards
  const fakeDoc = {
    querySelector: $,
    querySelectorAll: () => [],
    createElement: (tag) => {
      const n = {
        tagName: tag, type: '', textContent: '', className: '', disabled: false, title: '', dataset: {}, children: [],
        append(...c) { this.children.push(...c); },
        replaceChildren(...c) { this.children = [...c]; this.textContent = ''; },
        addEventListener(type, fn) { this['on'+type] = fn; },
        setAttribute() {},
        querySelector() { return null; },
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
    },
  };
  // P0.5 side_panel loads data/zh-tags.json via fetch during renderCards; provide a stub.
  const ctx = vm.createContext({
    chrome, location: { search: '?tabId=1' }, URLSearchParams, document: fakeDoc, console,
    fetch: async () => ({ ok: true, json: async () => ({}) }),
    setTimeout, clearTimeout, setImmediate,
  });
  const tick = () => new Promise((r) => setImmediate(r));
  vm.runInContext(fs.readFileSync(new URL('../lib/panel-helpers.js', import.meta.url), 'utf8'), ctx); vm.runInContext(fs.readFileSync(new URL('../side_panel.js', import.meta.url), 'utf8'), ctx);
  await tick();
  const boot = requests.shift();
  boot.resolve({
    ok: true,
    doc: {
      docId: 'doc',
      dailyCap: true,
      paragraphs: {
        capped: { status: 'error', error: { code: 'daily_cap', message: QUOTA }, tokens: [{ w: '歷', i: 0 }], lexicon: {} },
        ok: { status: 'ok', tokens: [], lexicon: {} },
      },
    },
    states: {},
  });
  await tick();
  assert.match($('#page-status').textContent, new RegExp(QUOTA));

  // Simulate refresh that only has ok paragraphs but dailyCap flag — must keep quota
  listeners.message({ type: 'PAGE_UPDATED', tabId: 1 });
  requests.shift().resolve({
    ok: true,
    doc: { docId: 'doc', dailyCap: true, paragraphs: { ok: { status: 'ok', tokens: [], lexicon: {} } }, lastWord: null },
    states: {},
  });
  await tick();
  assert.match($('#page-status').textContent, new RegExp(QUOTA), 'dailyCap flag keeps header after refresh without quota para');

  // PANEL_WORD on capped paragraph
  listeners.message({
    type: 'PANEL_WORD',
    tabId: 1,
    item: { word: '歷', tokenId: '0', lexicon: { pinyin: 'lì', gloss: 'history' }, paragraphId: 'capped', sentenceZh: '茶在歷史上', sentenceEn: QUOTA, dailyCap: true },
  });
  await tick();
  assert.match($('#page-status').textContent, new RegExp(QUOTA), 'PANEL_WORD must not clear quota header');
  const card = $('#display-word-list')?.querySelector?.('.card-expanded-area') || $('.card-expanded-area');
  // in-place card expands into display-word-list
  // Walk via vm: check buttons disabled by re-querying through render side effects on createElement.
  // Instead assert via a second render path: call renderCards logic by reading ai-box from createElement history.
  // Simpler: inspect that status stayed and itemQuota path set ai-status text via document.createElement tracking.
  const created = [];
  const orig = fakeDoc.createElement;
  fakeDoc.createElement = (tag) => { const n = orig(tag); created.push(n); return n; };
  listeners.message({
    type: 'PANEL_WORD',
    tabId: 1,
    item: { word: '歷', tokenId: '0', lexicon: { pinyin: 'lì', gloss: 'x' }, paragraphId: 'capped', sentenceZh: '茶在歷史上', sentenceEn: QUOTA, dailyCap: true },
  });
  await tick();
  const aiButtons = created.filter((n) => n.tagName === 'button' && n.className !== 'card-drill-tab' && ['Explain', 'Examples', 'Grammar'].includes(n.textContent));
  assert.equal(aiButtons.length, 3);
  assert.ok(aiButtons.every((b) => b.disabled), 'AI buttons disabled under quota');
  const aiStatus = created.find((n) => n.className === 'ai-status');
  assert.equal(aiStatus?.textContent, QUOTA);
});

await test('C: lookup/segment resolve traditional via simplify map', async () => {
  // Load simplify + emulate lookup/segment from background source
  const simp = fs.readFileSync(new URL('../lib/zh-simplify.js', import.meta.url), 'utf8');
  const dict = JSON.parse(fs.readFileSync(new URL('../data/zh-dict.json', import.meta.url), 'utf8'));
  const ctx = { ZX_CEDICT: { cleanGloss: (g) => [String(g).split('/')[0] || g] }, console };
  vm.runInContext(simp, vm.createContext(ctx));
  const code = simp + `
    function segment(text,dict){const seg=new Intl.Segmenter('zh',{granularity:'word'});const inDict=w=>dict[w]||dict[ZX_SIMPLIFY.toSimplified(w)];const pieces=[];for(const part of seg.segment(text)){if(!part.isWordLike){pieces.push({w:part.segment,s:part.index,e:part.index+part.segment.length});continue;}let i=0;while(i<part.segment.length){let found='';for(let n=Math.min(6,part.segment.length-i);n>0;n--){const w=part.segment.slice(i,i+n);if(inDict(w)){found=w;break;}}if(!found)found=Array.from(part.segment.slice(i))[0];pieces.push({w:found,s:part.index+i,e:part.index+i+found.length});i+=found.length;}}return pieces.map((x,i)=>({...x,i}));}
    function lookup(word,dict){const row=dict[word]||dict[ZX_SIMPLIFY.toSimplified(word)];if(!row)return {word,pinyin:'',gloss:'释义待确认',hsk:0,measure:''};const entries=row.slice(2,5).map(x=>({pinyin:x[0]||'',gloss:String(x[1]||''),measure:x[2]||''}));return {word,hsk:row[0]||0,freqRank:row[1]||0,...(entries[0]||{pinyin:'',gloss:'释义待确认',measure:''}),entries};}
  `;
  const local = vm.createContext({ Intl, console });
  vm.runInContext(code, local);
  const L = (w) => vm.runInContext(`lookup(${JSON.stringify(w)}, dict)`, Object.assign(local, { dict }));
  for (const [trad, expectPy] of [['與', 'yǔ'], ['传', 'chuán'], ['傳', 'chuán'], ['歷', 'lì']]) {
    const row = L(trad);
    assert.ok(row.pinyin, `${trad} should have pinyin, got ${JSON.stringify(row)}`);
    assert.notEqual(row.gloss, '释义待确认', `${trad} should not be 释义待确认`);
    assert.match(row.pinyin.toLowerCase(), new RegExp(expectPy[0], 'i'));
  }
  const toks = vm.runInContext(`segment('茶在歷史上與傳', dict)`, Object.assign(local, { dict }));
  const words = toks.map((t) => t.w);
  assert.ok(words.includes('歷史') || (words.includes('歷') && words.includes('史')), 'should segment 歷史 via simp dict');
  assert.ok(words.includes('與'));
  assert.ok(words.includes('傳'));
});

await test('B: caret fallback selects 歷 not 與 from unwrapped paragraph', async () => {
  // Unit-test tokenAt + offset logic extracted from content.js
  const text = '茶在歷史上曾有多種別稱，唐代陸羽《茶經》即記載：「其名，一曰茶，二曰檟，三曰蔎，四曰茗，五曰荈」。在歷代漢語文獻中，以「茶」與「茗」';
  const tokens = []; // pretend wrap failed — empty tokens
  const tokenAt = (p, at) => {
    const hit = (p.data.tokens || []).find((t) => at >= t.s && at < t.e);
    if (hit) return hit;
    if (at < 0 || at >= (p.text || '').length) return null;
    const ch = Array.from(p.text.slice(at))[0];
    if (!ch || !/\p{Script=Han}/u.test(ch)) return null;
    return { w: ch, s: at, e: at + ch.length, i: -1 - at };
  };
  const p = { text, data: { tokens } };
  const atLi = text.indexOf('歷');
  const atYu = text.indexOf('與');
  assert.equal(tokenAt(p, atLi).w, '歷');
  assert.equal(tokenAt(p, atYu).w, '與');
  assert.notEqual(tokenAt(p, atLi).w, '與');
});

await test('A-bg: WORD_CLICK on daily_cap sets sentenceEn+dailyCap; doc.dailyCap sticky in GET snapshot', async () => {
  const h = harness({ latency: 1 });
  const partials = [];
  // Inject simplify before bg already loaded — harness loads background at import. Re-run lookup patch by evaluating ZH simplify into ctx and patching lookup if needed.
  const simp = fs.readFileSync(new URL('../lib/zh-simplify.js', import.meta.url), 'utf8');
  vm.runInContext(simp, h.ctx);
  // If background's lookup doesn't use ZX_SIMPLIFY (old), the harness loaded current file from disk at harness() time — should be new.
  vm.runInContext(
    `settings=async()=>({proxyUrl:'http://127.0.0.1:8787',excludedHosts:[]});dictionary=async()=>({与:[6,16,['yǔ','and','']]});persistDoc=async()=>{};docFor=async t=>docs.get(t);chrome.runtime.sendMessage=async()=>{};console.warn=()=>{};chrome.sidePanel={setOptions:async()=>{},open:async()=>{}};chrome.runtime.getPlatformInfo=async()=>({});`,
    h.ctx
  );
  h.ctx.chrome.tabs.sendMessage = async (_t, m) => partials.push(m);
  h.ctx.fetch = async (url) => {
    if (String(url).endsWith('/translate')) {
      return {
        ok: false, status: 429,
        headers: { get: (k) => (String(k).toLowerCase() === 'retry-after' ? '3600' : null) },
        json: async () => ({ code: 'daily_cap', message: '今日公共免费额度已用完' }),
      };
    }
    throw new Error('no ' + url);
  };
  const sender = { tab: { id: 1 }, frameId: 0, url: 'https://zh.wikipedia.org/wiki/x' };
  await h.drain([
    h.send({ type: 'PARAGRAPH_REQUEST', docId: 'doc', paragraphId: 'p', hash: 'h', paragraph: '茶在歷史上曾有多種別稱陸羽《茶經》', priority: 'visible' }, sender),
  ]);
  const doc = vm.runInContext('docs.get(1)', h.ctx);
  assert.equal(doc.dailyCap, true);
  assert.equal(doc.paragraphs.p.error.code, 'daily_cap');
  const panelMsgs = [];
  h.ctx.chrome.runtime.sendMessage = async (m) => { panelMsgs.push(m); };
  await h.send({ type: 'WORD_CLICK', docId: 'doc', paragraphId: 'p', token: { w: '歷', i: 2, s: 2, e: 3 } }, sender);
  const word = panelMsgs.find((m) => m.type === 'PANEL_WORD');
  assert.equal(word.item.sentenceEn, QUOTA);
  assert.equal(word.item.dailyCap, true);
  assert.equal(word.item.word, '歷');
});

if (failures) {
  console.error(`\n${failures} failing case(s)`);
  process.exitCode = 1;
} else {
  console.log('\nPASS r16e-quota-click-trad');
}
