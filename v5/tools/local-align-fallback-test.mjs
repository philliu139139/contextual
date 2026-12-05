// localAlignFallback: default OFF (no storage key); explicit true enables local paint;
// with default OFF + align daily_cap → 部分未译 (no local links). Explicit true still paints 本地对齐（参考）;
// stoplist words (的/了/…) never appear as links when fallback runs.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';

const STOPLIST = ['的', '了', '着', '过', '地', '得', '之', '于', '和', '与', '及', '而', '也', '都', '就', '在', '把', '被', '对', '是', '吗', '呢', '吧', '啊'];

function makeEnv(opts = {}) {
  // opts.omitFallbackKey: do not put localAlignFallback in storage → shipped default applies
  const listeners = {}, session = {};
  const localStore = {
    localAlignOnly: false,
    proxyUrl: 'http://127.0.0.1:8787',
    excludedHosts: [],
  };
  if (!opts.omitFallbackKey) {
    localStore.localAlignFallback = opts.localAlignFallback;
  }
  const event = (n) => ({ addListener: (f) => { listeners[n] = f; } });
  const calls = [];
  const chrome = {
    runtime: {
      getURL: (p) => 'chrome-extension://test/' + p,
      onMessage: event('message'),
      onInstalled: event('installed'),
      sendMessage: async () => {},
      openOptionsPage: async () => {},
    },
    storage: {
      session: {
        get: async (k) => (typeof k === 'string' ? { [k]: session[k] } : {}),
        set: async (v) => Object.assign(session, structuredClone(v)),
        remove: async (k) => { delete session[k]; },
      },
      local: {
        get: async (defaults) => {
          if (typeof defaults === 'string') return { [defaults]: localStore[defaults] };
          const out = { ...defaults };
          for (const k of Object.keys(defaults || {})) if (k in localStore) out[k] = localStore[k];
          return out;
        },
        set: async (v) => Object.assign(localStore, v),
      },
      onChanged: event('storage'),
    },
    action: { onClicked: event('action') },
    sidePanel: { setOptions: async () => {}, open: async () => {} },
    tabs: { onRemoved: event('removed'), onUpdated: event('updated'), query: async () => [], create: async () => {} },
    scripting: { executeScript: async () => {} },
  };
  // Rich dict so wordMAP can link content words; stoplist entries include glosses that appear in EN.
  const dict = {
    人民: [1, 100, ['ren2 min2', 'the people', '']],
    的: [1, 10, ['de5', 'of', '']],
    军队: [1, 100, ['jun1 dui4', 'army', '']],
    了: [1, 10, ['le5', 'completed action marker', '']],
    于: [1, 10, ['yu2', 'in', '']],
    茶: [1, 100, ['cha2', 'tea', '']],
    是: [1, 50, ['shi4', 'is', '']],
    好: [1, 50, ['hao3', 'good', '']],
  };
  let alignMode = 'ok';
  let translation = "the people's army";
  const ctx = vm.createContext({
    chrome,
    importScripts: (...paths) => {
      for (const path of paths) vm.runInContext(fs.readFileSync(new URL('../' + path, import.meta.url), 'utf8'), ctx);
    },
    crypto: webcrypto,
    URL, Intl, console, setTimeout, clearTimeout, setInterval, clearInterval, AbortSignal, AbortController,
    fetch: async (url) => {
      const u = String(url);
      calls.push({ url: u });
      if (u.includes('zh-dict.json')||u.includes('zh-trad-index.json') || u.includes('zh-extra.json') || u.includes('zh-trad-index.json')) return { ok: true, json: async () => dict };
      if (u.includes('/v1/translate')) {
        return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ translation, links: [], groups: [] }) };
      }
      if (u.includes('/v1/align')) {
        if (alignMode === 'daily_cap') {
          return {
            ok: false, status: 429,
            headers: { get: (h) => (h === 'Retry-After' ? '3600' : null) },
            json: async () => ({ code: 'daily_cap', error: { code: 'daily_cap', message: '今日公共免费额度已用完' } }),
          };
        }
        return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ translation, links: [{ t: '0', e: 'people', span: [4, 10] }], groups: [] }) };
      }
      return { ok: true, json: async () => ({}) };
    },
  });
  vm.runInContext(fs.readFileSync(new URL('../background.js', import.meta.url), 'utf8'), ctx);
  const send = (m, sender = { tab: { id: 31 }, frameId: 0, url: 'https://fixture.test/x' }) =>
    new Promise((r) => listeners.message(m, sender, r));
  const tick = async (n = 20) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };
  return {
    send, calls, tick, localStore, listeners,
    setAlignMode: (m) => { alignMode = m; },
    setTranslation: (t) => { translation = t; },
  };
}

async function waitPara(h, tabId, paragraphId, pred) {
  let para;
  for (let i = 0; i < 100; i++) {
    await h.tick(5);
    const panel = await h.send({ type: 'GET_PANEL_STATE', tabId }, { url: 'chrome-extension://test/side_panel.html' });
    para = panel.doc?.paragraphs?.[paragraphId];
    if (para && pred(para)) return para;
  }
  return para;
}

function linkedWords(para) {
  const tokens = para.tokens || [];
  return (para.links || []).map((l) => {
    const tok = tokens.find((t) => String(t.i) === String(l.t) || String(t.id) === String(l.t));
    return tok?.w;
  }).filter(Boolean);
}

/** Option A: translate-only until WORD_CLICK starts completeAlignment. */
async function clickToAlign(h, { docId='d', paragraphId='p', tabId=31, sender } = {}) {
  const s = sender || { tab: { id: tabId }, frameId: 0, url: 'https://fixture.test/x' };
  let para = await waitPara(h, tabId, paragraphId, (p) => p?.status === 'translated' && p.translation);
  assert.ok(para, 'expected translated paragraph before click');
  const tok = (para.tokens || []).find((x) => /\p{Script=Han}/u.test(x.w));
  assert.ok(tok, 'expected Han token to click');
  await h.send({ type: 'WORD_CLICK', docId, paragraphId, token: { w: tok.w, i: tok.i } }, s);
  return tok;
}


let failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('PASS', name); }
  catch (e) { failed++; console.log('FAIL', name, e.stack || e.message); }
}

await test('default OFF (missing key): daily_cap → partial 部分未译, no local links', async () => {
  const h = makeEnv({ omitFallbackKey: true });
  h.setAlignMode('daily_cap');
  h.setTranslation("the people's army");
  // Do NOT fire storage change — shipped get() default must be false.
  const r = await h.send({
    type: 'PARAGRAPH_REQUEST', priority: 'visible', docId: 'd', paragraphId: 'p', hash: 'h',
    paragraph: '人民的军队。',
  });
  assert.equal(r.ok, true);
  await clickToAlign(h);
  const para = await waitPara(h, 31, 'p', (p) => p?.alignmentReady || p?.partial || p?.local);
  assert.equal(para?.partial, true, JSON.stringify(para));
  assert.equal(para?.status, 'ok', JSON.stringify(para));
  assert.equal(para?.local, false, JSON.stringify(para));
  assert.equal(para?.localAlignLabel || '', '', JSON.stringify(para));
  assert.equal(para?.error, null, JSON.stringify(para));
  assert.equal((para?.links || []).length, 0, 'no local links: ' + JSON.stringify(para?.links));
  // Lock shipped default: settings() / get() missing key → false.
  const bg = fs.readFileSync(new URL('../background.js', import.meta.url), 'utf8');
  assert.match(bg, /localAlignFallback:\s*false/);
  assert.match(bg, /localAlignFallback\s*=\s*false;/);
  assert.doesNotMatch(bg, /localAlignFallback:\s*true[,}]/);
  assert.doesNotMatch(bg, /localAlignFallback\s*=\s*true;/);
});

await test('explicit false: daily_cap → partial, no local label, no quota card error', async () => {
  const h = makeEnv({ localAlignFallback: false });
  h.setAlignMode('daily_cap');
  // Sync cached top-level (===true semantics): explicit false must win.
  h.listeners.storage?.({ localAlignFallback: { newValue: false } }, 'local');
  const r = await h.send({
    type: 'PARAGRAPH_REQUEST', priority: 'visible', docId: 'd', paragraphId: 'p', hash: 'h',
    paragraph: '人民的军队。',
  });
  assert.equal(r.ok, true);
  await clickToAlign(h);
  const para = await waitPara(h, 31, 'p', (p) => p?.alignmentReady || p?.partial || p?.local);
  assert.equal(para?.partial, true, JSON.stringify(para));
  assert.equal(para?.local, false);
  assert.equal(para?.localAlignLabel || '', '');
  assert.equal(para?.error, null, JSON.stringify(para));
  assert.equal((para?.links || []).length, 0);
});

await test('explicit true: daily_cap local align; 的/是/于 filtered', async () => {
  const h = makeEnv({ localAlignFallback: true });
  h.setAlignMode('daily_cap');
  h.listeners.storage?.({ localAlignFallback: { newValue: true } }, 'local');
  const r = await h.send({
    type: 'PARAGRAPH_REQUEST', priority: 'visible', docId: 'd', paragraphId: 'p', hash: 'h',
    paragraph: '人民的军队。',
  });
  assert.equal(r.ok, true);
  await clickToAlign(h);
  const para = await waitPara(h, 31, 'p', (p) => p.local || (p.alignmentReady && p.localAlignLabel));
  assert.equal(para?.local, true, JSON.stringify(para));
  assert.equal(para?.localAlignLabel, 'Local alignment (reference)');
  assert.equal(para?.error?.code, 'daily_cap');
  const words = linkedWords(para);
  for (const w of STOPLIST) {
    assert.equal(words.includes(w), false, 'stoplist word linked: ' + w);
  }
  assert.ok(words.length >= 1, 'expected content link: ' + JSON.stringify(words));
});


await test('WORD_CLICK card label: linked word shows 本地对齐（参考）; 的 does not', async () => {
  const h = makeEnv({ localAlignFallback: true });
  h.listeners.storage?.({ localAlignFallback: { newValue: true } }, 'local');
  h.setAlignMode('daily_cap');
  h.setTranslation("the people's army");
  const sender = { tab: { id: 31 }, frameId: 0, url: 'https://fixture.test/x' };
  const r = await h.send({
    type: 'PARAGRAPH_REQUEST', priority: 'visible', docId: 'd', paragraphId: 'p', hash: 'h',
    paragraph: '人民的军队。',
  }, sender);
  assert.equal(r.ok, true);
  await clickToAlign(h, { sender });
  const para = await waitPara(h, 31, 'p', (p) => p.local || p.localAlignLabel);
  assert.equal(para?.localAlignLabel, 'Local alignment (reference)');
  assert.ok(Array.isArray(para?.tokens) && para.tokens.length >= 2, 'tokens: ' + JSON.stringify(para?.tokens));

  const de = para.tokens.find((t) => t.w === '的');
  assert.ok(de, 'expected 的 token in paragraph');
  const linkedTok = para.tokens.find((t) => (para.links || []).some((l) => String(l.t) === String(t.i) && l.e));
  assert.ok(linkedTok, 'expected a linked content token; links=' + JSON.stringify(para.links) + ' tokens=' + JSON.stringify(para.tokens));

  // Linked word → card carries the label.
  await h.send({ type: 'WORD_CLICK', docId: 'd', paragraphId: 'p', token: { w: linkedTok.w, i: linkedTok.i } }, sender);
  const panelLinked = await h.send({ type: 'GET_PANEL_STATE', tabId: 31 }, { url: 'chrome-extension://test/side_panel.html' });
  const itemLinked = panelLinked.doc?.lastWord;
  assert.equal(itemLinked?.word, linkedTok.w);
  assert.equal(itemLinked?.localAlignLabel, 'Local alignment (reference)', JSON.stringify(itemLinked));

  // 的 (stoplist / unlinked) → card must NOT carry the label (paragraph note stays on para).
  await h.send({ type: 'WORD_CLICK', docId: 'd', paragraphId: 'p', token: { w: de.w, i: de.i } }, sender);
  const panelDe = await h.send({ type: 'GET_PANEL_STATE', tabId: 31 }, { url: 'chrome-extension://test/side_panel.html' });
  const itemDe = panelDe.doc?.lastWord;
  assert.equal(itemDe?.word, '的');
  assert.equal(itemDe?.localAlignLabel || '', '', '的 must not get card label: ' + JSON.stringify(itemDe));
  // Paragraph-level label unchanged.
  assert.equal(panelDe.doc?.paragraphs?.p?.localAlignLabel, 'Local alignment (reference)');
});

process.exitCode = failed ? 1 : 0;
