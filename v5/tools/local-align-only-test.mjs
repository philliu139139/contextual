// localAlignOnly=true → zero /v1/align requests (neurons delta 0 for align path).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';

const listeners = {}, session = {}, localStore = { localAlignOnly: true, proxyUrl: 'http://127.0.0.1:8787', excludedHosts: [] };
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
      get: async (k) => (typeof k === 'string' ? { [k]: session[k] } : Object.fromEntries(Object.keys(k || {}).map((x) => [x, session[x]]))),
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
      onChanged: event('storageLocal'),
    },
    onChanged: event('storage'),
  },
  action: { onClicked: event('action') },
  sidePanel: { setOptions: async () => {}, open: async () => {} },
  tabs: { onRemoved: event('removed'), onUpdated: event('updated'), query: async () => [], create: async () => {} },
  scripting: { executeScript: async () => {} },
};

const dict = {
  茶: [1, 100, ['cha2', 'tea', '']],
  是: [1, 50, ['shi4', 'is', '']],
  中: [1, 80, ['zhong1', 'middle', '']],
  国: [1, 80, ['guo2', 'country', '']],
  的: [1, 10, ['de5', 'of', '']],
  传: [3, 200, ['chuan2', 'pass', '']],
  统: [3, 200, ['tong3', 'unite', '']],
  饮: [3, 300, ['yin3', 'drink', '']],
  料: [3, 300, ['liao4', 'material', '']],
};

const ctx = vm.createContext({
  chrome,
  importScripts: (...paths) => {
    for (const path of paths) vm.runInContext(fs.readFileSync(new URL('../' + path, import.meta.url), 'utf8'), ctx);
  },
  crypto: webcrypto,
  URL, Intl, console, setTimeout, clearTimeout, setInterval, clearInterval, AbortSignal, AbortController,
  fetch: async (url, init) => {
    const u = String(url);
    calls.push({ url: u, body: init?.body ? JSON.parse(init.body) : null });
    if (u.includes('zh-dict.json')||u.includes('zh-trad-index.json')||u.includes('zh-extra.json')||u.includes('zh-trad-index.json')) return { ok: true, json: async () => dict };
    if (u.includes('/v1/translate')) {
      return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ translation: 'Tea is a traditional Chinese beverage.', links: [], groups: [] }) };
    }
    if (u.includes('/v1/align')) {
      return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ translation: 'SHOULD NOT BE USED', links: [{ t: '0', e: 'NO', span: [0, 2] }], groups: [] }) };
    }
    return { ok: true, json: async () => ({}) };
  },
});
vm.runInContext(fs.readFileSync(new URL('../background.js', import.meta.url), 'utf8'), ctx);
const send = (m, sender = { tab: { id: 21 }, frameId: 0, url: 'https://fixture.test/tea' }) =>
  new Promise((r) => listeners.message(m, sender, r));

let failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('PASS', name); }
  catch (e) { failed++; console.log('FAIL', name, e.stack || e.message); }
}

const tick = async (n = 30) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };

await test('localAlignOnly: paragraph aligns locally with 0 /v1/align calls', async () => {
  calls.length = 0;
  const r = await send({
    type: 'PARAGRAPH_REQUEST',
    priority: 'visible',
    docId: 'd1',
    paragraphId: 'p1',
    hash: 'h1',
    paragraph: '茶是中国的传统饮料。',
  });
  assert.equal(r.ok, true, JSON.stringify(r));
  // Option A: align starts on WORD_CLICK (localAlignOnly still uses completeAlignment).
  let para;
  for (let i = 0; i < 40; i++) {
    await tick(5);
    const panel = await send({ type: 'GET_PANEL_STATE', tabId: 21 }, { url: 'chrome-extension://test/side_panel.html' });
    para = panel.doc?.paragraphs?.p1;
    if (para?.status === 'translated' && para.translation) break;
  }
  assert.equal(para?.status, 'translated', JSON.stringify(para));
  const tok = (para.tokens || []).find((t) => /\p{Script=Han}/u.test(t.w));
  assert.ok(tok, 'expected Han token');
  await send({ type: 'WORD_CLICK', docId: 'd1', paragraphId: 'p1', token: { w: tok.w, i: tok.i } });
  para = null;
  for (let i = 0; i < 80; i++) {
    await tick(5);
    const panel = await send({ type: 'GET_PANEL_STATE', tabId: 21 }, { url: 'chrome-extension://test/side_panel.html' });
    para = panel.doc?.paragraphs?.p1;
    if (para?.alignmentReady || para?.status === 'ok') break;
  }
  assert.equal(para?.local, true, JSON.stringify(para));
  assert.equal(para?.localAlignLabel, 'Local alignment (reference)');
  assert.ok(para.translation.includes('Tea'));
  const de = (para.tokens || []).find((t) => t.w === '的');
  if (de) {
    const linked = (para.links || []).some((l) => String(l.t) === String(de.i));
    assert.equal(linked, false, '的 linked');
  }
  const alignCalls = calls.filter((c) => c.url.includes('/v1/align'));
  const translateCalls = calls.filter((c) => c.url.includes('/v1/translate'));
  assert.equal(alignCalls.length, 0, 'align calls: ' + JSON.stringify(alignCalls));
  assert.ok(translateCalls.length >= 1, 'expected translate');
});

await test('localAlignOnly default path with flag off still hits /v1/align', async () => {
  localStore.localAlignOnly = false;
  // Force cache update via storage listener if present
  listeners.storageLocal?.({ localAlignOnly: { newValue: false } }, 'local');
  listeners.storage?.({ localAlignOnly: { newValue: false } }, 'local');
  // Re-read: background caches from onChanged — also set via get path on next settings()
  calls.length = 0;
  const r = await send({
    type: 'PARAGRAPH_REQUEST',
    priority: 'visible',
    docId: 'd2',
    paragraphId: 'p2',
    hash: 'h2',
    paragraph: '茶是中国的传统饮料。',
  }, { tab: { id: 22 }, frameId: 0, url: 'https://fixture.test/tea2' });
  assert.equal(r.ok, true);
  let para;
  for (let i = 0; i < 40; i++) {
    await tick(5);
    const panel = await send({ type: 'GET_PANEL_STATE', tabId: 22 }, { url: 'chrome-extension://test/side_panel.html' });
    para = panel.doc?.paragraphs?.p2;
    if (para?.status === 'translated' && para.translation) break;
  }
  assert.equal(para?.status, 'translated', JSON.stringify(para));
  const tok = (para.tokens || []).find((t) => /\p{Script=Han}/u.test(t.w));
  assert.ok(tok, 'expected Han token');
  await send({ type: 'WORD_CLICK', docId: 'd2', paragraphId: 'p2', token: { w: tok.w, i: tok.i } }, { tab: { id: 22 }, frameId: 0, url: 'https://fixture.test/tea2' });
  for (let i = 0; i < 80; i++) {
    await tick(5);
    if (calls.some((c) => c.url.includes('/v1/align'))) break;
  }
  assert.ok(calls.some((c) => c.url.includes('/v1/align')), 'expected /v1/align when flag off');
});

process.exitCode = failed ? 1 : 0;
