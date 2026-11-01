import assert from 'node:assert/strict';
import vm from 'node:vm';
import { harness } from './scheduler-test.mjs';

const ZH = '茶是世界上最廣泛飲用的飲品之一。';
const EN = 'Tea is the second most popular drink in the world.';

function setup() {
  const h = harness({ latency: 1 });
  const events = [];
  const panels = [];
  Object.assign(h.ctx, { events, panels });
  vm.runInContext(`
    settings=async()=>({proxyUrl:'http://127.0.0.1:8787',excludedHosts:[]});
    dictionary=async()=>({'茶':[1,1,['chá','tea','']],'是':[1,1,['shì','is','']],'世界':[2,1,['shì jiè','world','']],'上':[1,1,['shàng','on; in','']]});
    persistDoc=async()=>{};docFor=async t=>docs.get(t);
    chrome.runtime.sendMessage=async m=>{panels.push(JSON.parse(JSON.stringify(m)));};
    chrome.tabs.sendMessage=async()=>{};
    chrome.sidePanel={setOptions:async()=>{},open:async()=>{}};
    console.warn=()=>{};
  `, h.ctx);
  const sender = { tab: { id: 1 }, frameId: 0, url: 'https://zh.wikipedia.org/zh-tw/%E8%8C%B6' };
  return {
    ...h,
    events,
    panels,
    sender,
    panelsOf: () => panels.filter((m) => m.type === 'PANEL_WORD').map((m) => m.item),
  };
}

const failures = [];
async function runCase(name, fn) {
  try {
    await fn();
    console.log(`PASS ${name}`);
  } catch (err) {
    console.error(`FAIL ${name}: ${err.message}`);
    failures.push({ name, err });
  }
}

// 1. resegment-keeps-open-card (background anchor across early coarse token -> dict re-segment)
await runCase('resegment-keeps-open-card', async () => {
  const h = setup();
  vm.runInContext(`
    let releaseTranslate;
    globalThis.__releaseTranslate = () => releaseTranslate?.();
    fetch = async (url, init) => {
      const body = JSON.parse(init.body);
      events.push({ url, body });
      if (String(url).endsWith('/translate')) {
        await new Promise((r) => { releaseTranslate = r; });
        return { ok: true, status: 200, json: async () => ({ translation: ${JSON.stringify(EN)} }) };
      }
      const worldTok = (body.tokens || []).find((tok) => tok.t === '世界');
      return {
        ok: true,
        status: 200,
        json: async () => ({
          translation: ${JSON.stringify(EN)},
          links: [{ t: String(worldTok?.id ?? '2'), e: 'world', span: [44, 49], status: 'ok' }],
          groups: [],
          partial: false,
          missing: [],
        }),
      };
    };
  `, h.ctx);

  const req = h.send(
    { type: 'PARAGRAPH_REQUEST', docId: 'doc-1', paragraphId: 'p2', hash: 'h-p2', paragraph: ZH, priority: 'visible' },
    h.sender
  );
  for (let i = 0; i < 10; i++) await Promise.resolve();

  // Click arrives with early coarse token '世界上' at char offset s:2 (even without early:true flag or with shifted tokenId '9')
  await h.send(
    {
      type: 'WORD_CLICK',
      docId: 'doc-1',
      paragraphId: 'p2',
      token: { w: '世界上', i: 9, s: 2, e: 5 },
      paragraph: ZH,
      hash: 'h-p2',
    },
    h.sender
  );

  const first = h.panelsOf()[0];
  assert.ok(first, 'resegment-keeps-open-card: initial PANEL_WORD emitted');
  assert.equal(first.docId, 'doc-1', 'resegment-keeps-open-card: PANEL_WORD item carries docId anchor');
  assert.equal(first.start, 2, 'resegment-keeps-open-card: PANEL_WORD item carries char offset start anchor');

  vm.runInContext('globalThis.__releaseTranslate()', h.ctx);
  await h.drain([req]);
  await h.advance(150);

  const last = h.panelsOf().at(-1);
  assert.equal(last.word, '世界', 'resegment-keeps-open-card: re-anchored to dict word 世界');
  assert.equal(last.highlightEn, 'world', 'resegment-keeps-open-card: highlight matched after re-segmentation');
});

// 2. translate-arrival-keeps-open-card (background keeps open card when stale doc settles & when clicked paragraph translates)
await runCase('translate-arrival-keeps-open-card', async () => {
  const h = setup();
  vm.runInContext(`
    let releaseOld, releaseNew;
    globalThis.__releaseOld = () => releaseOld?.();
    globalThis.__releaseNew = () => releaseNew?.();
    fetch = async (url, init) => {
      const body = JSON.parse(init.body);
      events.push({ url, body });
      if (String(url).endsWith('/translate')) {
        if (body.paragraph === '旧页面段落。') {
          await new Promise((r) => { releaseOld = r; });
          return { ok: true, status: 200, json: async () => ({ translation: 'Old page paragraph.' }) };
        }
        await new Promise((r) => { releaseNew = r; });
        return { ok: true, status: 200, json: async () => ({ translation: ${JSON.stringify(EN)} }) };
      }
      await new Promise(() => {}); // keep align pending to inspect translate arrival state
    };
  `, h.ctx);

  // Old doc has an in-flight translate before reload
  const oldReq = h.send(
    { type: 'PARAGRAPH_REQUEST', docId: 'doc-old', paragraphId: 'p-old', hash: 'h-old', paragraph: '旧页面段落。', priority: 'visible' },
    h.sender
  );
  for (let i = 0; i < 10; i++) await Promise.resolve();

  // Page reloads into doc-new and starts translating p2
  await h.send({ type: 'PAGE_UPDATED', docId: 'doc-new', noParagraphs: false }, h.sender);
  const newReq = h.send(
    { type: 'PARAGRAPH_REQUEST', docId: 'doc-new', paragraphId: 'p2', hash: 'h-p2', paragraph: ZH, priority: 'visible' },
    h.sender
  );
  for (let i = 0; i < 10; i++) await Promise.resolve();

  // User clicks 世界 on doc-new while translate is in flight
  await h.send(
    {
      type: 'WORD_CLICK',
      docId: 'doc-new',
      paragraphId: 'p2',
      token: { w: '世界上', i: 2, s: 2, e: 5, early: true },
      paragraph: ZH,
      hash: 'h-p2',
    },
    h.sender
  );

  // Stale doc-old translate finishes late: must NOT overwrite docs.get(1) with doc-old or drop doc-new lastWord
  vm.runInContext('globalThis.__releaseOld()', h.ctx);
  await h.drain([oldReq]);
  assert.equal(
    vm.runInContext('docs.get(1)?.docId', h.ctx),
    'doc-new',
    'translate-arrival-keeps-open-card: late translate from prior docId must not overwrite current docId'
  );
  assert.equal(
    vm.runInContext('docs.get(1)?.lastWord?.word', h.ctx),
    '世界',
    'translate-arrival-keeps-open-card: open lastWord must survive late prior-doc settlement'
  );

  // Now doc-new translate finishes while align is still pending
  vm.runInContext('globalThis.__releaseNew()', h.ctx);
  await h.drain([newReq]);
  assert.equal(
    vm.runInContext('docs.get(1)?.lastWord?.word', h.ctx),
    '世界',
    'translate-arrival-keeps-open-card: open card stays on 世界 when translation arrives'
  );
  assert.equal(
    vm.runInContext('docs.get(1)?.lastWord?.sentenceEn', h.ctx),
    EN,
    'translate-arrival-keeps-open-card: translated EN is attached to open waiting card'
  );
});

// 3. timeout-keeps-failed-card (background transitions waiting open card to 翻译失败 on translate timeout even when click pending exists)
await runCase('timeout-keeps-failed-card', async () => {
  const h = setup();
  vm.runInContext(`
    let rejectTrans;
    globalThis.__timeoutTrans = () => {
      const err = new Error('The operation timed out.');
      err.name = 'TimeoutError';
      rejectTrans?.(err);
    };
    fetch = async (url) => {
      if (String(url).endsWith('/translate')) {
        return await new Promise((_, rej) => { rejectTrans = rej; });
      }
      return await new Promise((_, rej) => {
        const err = new Error('The operation timed out.');
        err.name = 'TimeoutError';
        rej(err);
      });
    };
  `, h.ctx);

  const req = h.send(
    { type: 'PARAGRAPH_REQUEST', docId: 'doc-t', paragraphId: 'p2', hash: 'h-p2', paragraph: ZH, priority: 'visible', retryAttempt: 5 },
    h.sender
  );
  for (let i = 0; i < 10; i++) await Promise.resolve();

  // Click while translate is in flight, and also simulate a pending deferred entry with alignRequested:true
  await h.send(
    {
      type: 'WORD_CLICK',
      docId: 'doc-t',
      paragraphId: 'p2',
      token: { w: '世界上', i: 2, s: 2, e: 5, early: true },
      paragraph: ZH,
      hash: 'h-p2',
    },
    h.sender
  );
  vm.runInContext(`
    deferredParagraphs.set(JSON.stringify([1,'doc-t','p2','h-p2']), {
      msg: { docId: 'doc-t', paragraphId: 'p2', hash: 'h-p2', paragraph: ${JSON.stringify(ZH)}, priority: 'visible', promoted: true },
      sender: { tab: { id: 1 }, frameId: 0, url: 'https://zh.wikipedia.org/zh-tw/%E8%8C%B6' },
      result: docs.get(1).paragraphs.p2,
      tokens: [],
      settings: {},
      alignRequested: true,
    });
  `, h.ctx);

  // Trigger terminal translate timeout (3 attempts: initial + 2 retries in scheduler)
  for (let attempt = 0; attempt < 3; attempt++) {
    vm.runInContext('globalThis.__timeoutTrans()', h.ctx);
    await h.advance(5000);
  }
  await h.drain([req]);

  const lw = vm.runInContext('docs.get(1)?.lastWord', h.ctx);
  assert.ok(lw, 'timeout-keeps-failed-card: lastWord remains present after timeout');
  assert.equal(lw.word, '世界', 'timeout-keeps-failed-card: lastWord keeps headword 世界');
  assert.equal(lw.waitingAlign, false, 'timeout-keeps-failed-card: timeout clears waitingAlign');
  assert.equal(lw.alignNote, '翻译失败', 'timeout-keeps-failed-card: timeout sets alignNote 翻译失败');
  assert.equal(h.panelsOf().at(-1)?.alignNote, '翻译失败', 'timeout-keeps-failed-card: emits PANEL_WORD with 翻译失败');
});

// 4. retry-success-clears-stale-en (background completeAlignment replaces stale paragraph.translation with fresh aligned.translation)
await runCase('retry-success-clears-stale-en', async () => {
  const h = setup();
  vm.runInContext(`
    fetch = async (url, init) => {
      const body = JSON.parse(init.body);
      events.push({ url, body });
      return {
        ok: true,
        status: 200,
        json: async () => ({
          translation: ${JSON.stringify(EN)},
          links: [{ t: '2', e: 'world', span: [44, 49], status: 'ok' }],
          groups: [],
          partial: false,
          missing: [],
        }),
      };
    };
    docs.set(1, {
      docId: 'doc-r',
      origin: 'https://zh.wikipedia.org',
      paragraphs: {
        p2: {
          paragraphId: 'p2',
          hash: 'h-p2',
          paragraph: ${JSON.stringify(ZH)},
          translation: 'STALE OLD ENGLISH LINE',
          status: 'align_failed',
          alignmentReady: true,
          error: { code: 'align_failed', message: '翻译失败' },
          tokens: [
            { w: '茶', i: 0, s: 0, e: 1 },
            { w: '是', i: 1, s: 1, e: 2 },
            { w: '世界', i: 2, s: 2, e: 4 },
            { w: '上', i: 3, s: 4, e: 5 },
          ],
          lexicon: { '世界': { pinyin: 'shì jiè', gloss: 'world', hsk: 2 } },
        },
      },
      lastWord: {
        word: '世界',
        tokenId: '2',
        paragraphId: 'p2',
        sentenceZh: ${JSON.stringify(ZH)},
        sentenceEn: 'STALE OLD ENGLISH LINE',
        alignNote: '翻译失败',
        waitingAlign: false,
        lexicon: { pinyin: 'shì jiè', gloss: 'world', hsk: 2 },
      },
    });
    const pending = {
      msg: { docId: 'doc-r', paragraphId: 'p2', hash: 'h-p2', paragraph: ${JSON.stringify(ZH)}, priority: 'visible', promoted: true },
      sender: { tab: { id: 1 }, frameId: 0, url: 'https://zh.wikipedia.org/zh-tw/%E8%8C%B6' },
      result: docs.get(1).paragraphs.p2,
      tokens: [
        { id: '0', t: '茶' },
        { id: '1', t: '是' },
        { id: '2', t: '世界' },
        { id: '3', t: '上' },
      ],
      settings: { proxyUrl: 'http://127.0.0.1:8787', excludedHosts: [] },
      timing: null,
      focusTokenId: '2',
    };
    deferredParagraphs.set(deferredKey(pending.msg, pending.sender), pending);
  `, h.ctx);

  const work = vm.runInContext(
    `completeAlignment(deferredParagraphs.get(JSON.stringify([1,'doc-r','p2','h-p2'])))`,
    h.ctx
  );
  await h.drain([work]);
  await h.advance(100);

  const last = h.panelsOf().at(-1);
  assert.ok(last, 'retry-success-clears-stale-en: PANEL_WORD emitted after retry alignment succeeds');
  assert.equal(last.sentenceEn, EN, 'retry-success-clears-stale-en: PANEL_WORD must carry fresh English, not stale translation');
  assert.equal(last.alignNote, '', 'retry-success-clears-stale-en: alignNote cleared');
  assert.equal(last.highlightEn, 'world', 'retry-success-clears-stale-en: highlightEn set on fresh English');
});

// 5. retry-after-fail-restarts-waiting-then-done (user retry after terminal align failure must re-run /v1/align)
await runCase('retry-after-fail-restarts-waiting-then-done', async () => {
  const h = setup();
  const FRESH = 'Tea is one of the most widely consumed drinks in the world.';
  vm.runInContext(`
    globalThis.__mode = 'fail';
    fetch = async (url, init) => {
      const body = JSON.parse(init.body);
      events.push({ url: String(url), mode: __mode });
      if (String(url).endsWith('/translate')) {
        return { ok: true, status: 200, json: async () => ({ translation: 'STALE OLD ENGLISH LINE' }) };
      }
      if (__mode === 'fail') return { ok: false, status: 500, json: async () => ({ error: { code: 'align_failed' } }) };
      const worldTok = (body.tokens || []).find((tok) => tok.t === '世界');
      return {
        ok: true,
        status: 200,
        json: async () => ({
          translation: ${JSON.stringify(FRESH)},
          links: [{ t: String(worldTok?.id ?? '2'), e: 'world', status: 'ok' }],
          groups: [],
          partial: false,
          missing: [],
        }),
      };
    };
  `, h.ctx);
  const msg = { type: 'PARAGRAPH_REQUEST', docId: 'doc-rf', paragraphId: 'p2', hash: 'h-p2', paragraph: ZH, priority: 'visible' };
  await h.drain([h.send({ ...msg }, h.sender)]);
  await h.send(
    { type: 'WORD_CLICK', docId: 'doc-rf', paragraphId: 'p2', token: { w: '世界', i: 2, s: 2, e: 4 }, paragraph: ZH, hash: 'h-p2' },
    h.sender
  );
  await h.advance(20000);
  const failed = vm.runInContext('docs.get(1)?.lastWord', h.ctx);
  assert.equal(failed?.alignNote, '翻译失败', 'precondition: card reached 翻译失败');
  assert.equal(failed?.waitingAlign, false, 'precondition: terminal fail cleared waitingAlign');

  vm.runInContext("__mode = 'ok'", h.ctx);
  h.events.length = 0;
  h.panels.length = 0;
  await h.drain([h.send({ ...msg }, h.sender)]);
  await h.advance(20000);

  assert.ok(
    h.events.some((e) => e.url.endsWith('/v1/align')),
    'retry-after-fail-restarts-waiting-then-done: user retry must re-request /v1/align'
  );
  const lw = vm.runInContext('docs.get(1)?.lastWord', h.ctx);
  assert.equal(lw.waitingAlign, false, 'retry-after-fail-restarts-waiting-then-done: lastWord.waitingAlign false when done');
  assert.equal(lw.alignNote, '', 'retry-after-fail-restarts-waiting-then-done: lastWord.alignNote must not stay 还没好/翻译失败');
  assert.equal(lw.sentenceEn, FRESH, 'retry-after-fail-restarts-waiting-then-done: lastWord carries fresh English');
  const last = h.panelsOf().at(-1);
  assert.ok(last, 'retry-after-fail-restarts-waiting-then-done: PANEL_WORD emitted after retry');
  assert.equal(last.waitingAlign, false, 'retry-after-fail-restarts-waiting-then-done: PANEL_WORD waitingAlign false');
  assert.equal(last.alignNote, '', 'retry-after-fail-restarts-waiting-then-done: PANEL_WORD alignNote cleared');
  assert.equal(last.sentenceEn, FRESH, 'retry-after-fail-restarts-waiting-then-done: PANEL_WORD carries fresh English');
});

if (failures.length) {
  throw new assert.AssertionError({
    message: `${failures.length} open-card anchor case(s) failed: ${failures.map((f) => f.name).join(', ')}`,
  });
}
