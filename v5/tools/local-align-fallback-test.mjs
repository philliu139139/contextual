// localAlignFallback flag on/off around daily_cap; default OFF keeps sticky copy unchanged.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';

function makeEnv({ localAlignFallback = false } = {}) {
  const listeners = {}, session = {}, localStore = {
    localAlignFallback,
    localAlignOnly: false,
    proxyUrl: 'http://127.0.0.1:8787',
    excludedHosts: [],
  };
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
  const dict = {
    茶: [1, 100, ['cha2', 'tea', '']],
    是: [1, 50, ['shi4', 'is', '']],
    好: [1, 50, ['hao3', 'good', '']],
    的: [1, 10, ['de5', 'of', '']],
  };
  let alignMode = 'ok';
  const ctx = vm.createContext({
    chrome,
    importScripts: (...paths) => {
      for (const path of paths) vm.runInContext(fs.readFileSync(new URL('../' + path, import.meta.url), 'utf8'), ctx);
    },
    crypto: webcrypto,
    URL, Intl, console, setTimeout, clearTimeout, setInterval, clearInterval, AbortSignal, AbortController,
    fetch: async (url, init) => {
      const u = String(url);
      calls.push({ url: u });
      if (u.includes('zh-dict.json')||u.includes('zh-extra.json')) return { ok: true, json: async () => dict };
      if (u.includes('/v1/translate')) {
        return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ translation: 'Tea is good.', links: [], groups: [] }) };
      }
      if (u.includes('/v1/align')) {
        if (alignMode === 'daily_cap') {
          return { ok: false, status: 429, headers: { get: (h) => (h === 'Retry-After' ? '60' : null) }, json: async () => ({ code: 'daily_cap', error: { code: 'daily_cap' } }) };
        }
        return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ translation: 'Tea is good.', links: [{ t: '0', e: 'Tea', span: [0, 3] }], groups: [] }) };
      }
      return { ok: true, json: async () => ({}) };
    },
  });
  vm.runInContext(fs.readFileSync(new URL('../background.js', import.meta.url), 'utf8'), ctx);
  const send = (m, sender = { tab: { id: 31 }, frameId: 0, url: 'https://fixture.test/x' }) =>
    new Promise((r) => listeners.message(m, sender, r));
  const tick = async (n = 20) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };
  return { send, calls, setAlignMode: (m) => { alignMode = m; }, tick, localStore, listeners };
}

let failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('PASS', name); }
  catch (e) { failed++; console.log('FAIL', name, e.stack || e.message); }
}

await test('flag OFF (default): daily_cap sticky copy unchanged, no local label', async () => {
  const h = makeEnv({ localAlignFallback: false });
  h.setAlignMode('daily_cap');
  const r = await h.send({ type: 'PARAGRAPH_REQUEST', priority: 'visible', docId: 'd', paragraphId: 'p', hash: 'h', paragraph: '茶是好的。' });
  assert.equal(r.ok, true);
  let para;
  for (let i = 0; i < 80; i++) {
    await h.tick(5);
    const panel = await h.send({ type: 'GET_PANEL_STATE', tabId: 31 }, { url: 'chrome-extension://test/side_panel.html' });
    para = panel.doc?.paragraphs?.p;
    if (para?.error?.code === 'daily_cap' || para?.local) break;
  }
  assert.equal(para?.error?.code, 'daily_cap');
  assert.equal(para?.local, undefined);
  assert.equal(para?.localAlignLabel, undefined);
  assert.match(para?.error?.message || '', /额度用完/);
});

await test('flag ON: daily_cap uses local align with 本地对齐（参考）; 的 filtered', async () => {
  const h = makeEnv({ localAlignFallback: true });
  h.setAlignMode('daily_cap');
  // Seed cached flag used by background
  h.listeners.storage?.({ localAlignFallback: { newValue: true } }, 'local');
  const r = await h.send({ type: 'PARAGRAPH_REQUEST', priority: 'visible', docId: 'd', paragraphId: 'p', hash: 'h', paragraph: '茶是好的。' });
  assert.equal(r.ok, true);
  let para;
  for (let i = 0; i < 100; i++) {
    await h.tick(5);
    const panel = await h.send({ type: 'GET_PANEL_STATE', tabId: 31 }, { url: 'chrome-extension://test/side_panel.html' });
    para = panel.doc?.paragraphs?.p;
    if (para?.local || (para?.alignmentReady && para?.localAlignLabel)) break;
  }
  assert.equal(para?.local, true, JSON.stringify(para));
  assert.equal(para?.localAlignLabel, '本地对齐（参考）');
  assert.equal(para?.error?.code, 'daily_cap'); // keepDailyCap
  const de = (para.tokens || []).find((t) => t.w === '的');
  if (de) assert.equal((para.links || []).some((l) => String(l.t) === String(de.i)), false);
});

process.exitCode = failed ? 1 : 0;
