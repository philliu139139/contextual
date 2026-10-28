// d3c: same page, jump to ~59%, wait, back to top, paced PageDown read.
// End-of-read must be 144/144 translated. Align may catch up after.
// Does NOT bind :8787 — content drain uses fake timers; background check uses
// scheduler-test harness fetch (URL string only).
import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { harness } from './scheduler-test.mjs';

const source = fs.readFileSync(new URL('../content.js', import.meta.url), 'utf8');
const bgSource = fs.readFileSync(new URL('../background.js', import.meta.url), 'utf8');
const drainSrc = source.slice(source.indexOf(' function drain()'), source.indexOf(' const queuePart='));
const inViewSrc = source.match(/ const inView=el=>.*?;\};/)[0];

const N = 144;
const VIEW = 600;
const PARA_H = 45;
const SCROLL_STEP = Math.floor(VIEW * 0.9);
const SCROLL_DT = 2500;
const PRESSES = 39;
const TRANSLATE_MS = 3000;
const ALIGN_MS = 12000;
const JUMP_FRAC = 0.59;
const EVIDENCE_PATH = '/workspace/p0-dev/logs/d3c-jump-read-evidence.json';

const awaitsAlignInReply = /msg\.priority!=='background'\|\|msg\.promoted\)\{msg\.priority='visible';await completeAlignment\(pending\)/.test(bgSource);
const releasesAfterTranslate = /msg\.priority!=='background'\|\|msg\.promoted\)\{msg\.priority='visible';void completeAlignment\(pending\)/.test(bgSource);

function contentHarness({ holdAlign }) {
  let now = 0, seq = 0, running = 0, runningBackground = 0;
  const requested = [], translated = new Set(), aligned = new Set();
  const timers = new Map(), waiting = [], queued = new Set(), processed = new Set();
  const snaps = [];
  const inflight = new Map();
  const els = Array.from({ length: N }, (_, i) => ({
    id: i,
    isConnected: true,
    top: i * PARA_H,
    _status: null,
    getBoundingClientRect() {
      return { width: 500, height: PARA_H, top: this.top, bottom: this.top + PARA_H };
    },
  }));
  const ctx = vm.createContext({
    waiting, queued, processed,
    document: { visibilityState: 'visible' },
    innerHeight: VIEW,
    stopped: false,
    get running() { return running; },
    set running(v) { running = v; },
    get runningBackground() { return runningBackground; },
    set runningBackground(v) { runningBackground = v; },
    excludedBlock: () => false,
    statusHost(el, s) { el._status = s; return el; },
    partStatus() {},
    workEl: (job) => job.el || job,
    setTimeout: (f, ms) => { const id = ++seq; timers.set(id, { at: now + ms, f }); return id; },
    clearTimeout: (id) => timers.delete(id),
    async process(el, _part, priority) {
      requested.push({ id: el.id, priority, at: now });
      el._status = '翻译中…';
      const tKey = `t-${el.id}-${requested.length}`;
      inflight.set(tKey, { id: el.id, kind: 'translate', priority, startedAt: now, settled: false });
      await new Promise((resolve) => {
        const id = ++seq;
        timers.set(id, {
          at: now + TRANSLATE_MS,
          f: () => {
            inflight.get(tKey).settled = true;
            translated.add(el.id);
            el._status = '还没好';
            resolve();
          },
        });
      });
      if (priority === 'visible' && holdAlign) {
        const aKey = `a-${el.id}-${requested.length}`;
        inflight.set(aKey, { id: el.id, kind: 'align', priority, startedAt: now, settled: false });
        await new Promise((resolve) => {
          const tryStart = () => {
            const active = [...inflight.values()].filter((x) => x.kind === 'align' && !x.settled && x._started).length;
            if (active >= 2) {
              const id = ++seq;
              timers.set(id, { at: now + 50, f: tryStart });
              return;
            }
            inflight.get(aKey)._started = true;
            const id = ++seq;
            timers.set(id, {
              at: now + ALIGN_MS,
              f: () => {
                inflight.get(aKey).settled = true;
                aligned.add(el.id);
                el._status = 'done';
                processed.add(el);
                queued.delete(el);
                resolve();
              },
            });
          };
          tryStart();
        });
      } else {
        el._status = 'done';
        processed.add(el);
        queued.delete(el);
        if (priority === 'visible') {
          // Align continues off the content slot (matches void completeAlignment).
          const aKey = `a-${el.id}-${requested.length}`;
          inflight.set(aKey, { id: el.id, kind: 'align', priority, startedAt: now, settled: false, _started: true });
          const id = ++seq;
          timers.set(id, {
            at: now + ALIGN_MS,
            f: () => {
              inflight.get(aKey).settled = true;
              aligned.add(el.id);
            },
          });
        }
      }
      return 'ok';
    },
  });
  vm.runInContext(inViewSrc + ' const workEl=job=>job?.el||job;' + drainSrc, ctx);

  const enqueue = (el) => {
    if (queued.has(el) || processed.has(el)) return;
    queued.add(el);
    el._status = '排队中…';
    waiting.push(el);
  };
  const setScroll = (y) => { for (const el of els) el.top = el.id * PARA_H - y; };
  const admit = () => {
    for (const el of els) {
      const r = el.getBoundingClientRect();
      if (r.bottom > 0 && r.top < VIEW * 2) enqueue(el);
    }
  };
  const flush = async () => { for (let i = 0; i < 40; i++) await Promise.resolve(); };
  const tick = async () => {
    await flush();
    if (!timers.size) return;
    now = Math.min(...[...timers.values()].map((t) => t.at));
    for (const [id, t] of [...timers]) {
      if (t.at <= now) { timers.delete(id); t.f(); }
    }
    await flush();
  };
  const advance = async (ms) => {
    const end = now + ms;
    await flush();
    while ([...timers.values()].some((t) => t.at <= end)) await tick();
    now = end;
    await flush();
  };
  const drain = () => vm.runInContext('drain()', ctx);
  const snap = (label) => {
    const unsettled = [...inflight.entries()]
      .filter(([, v]) => !v.settled)
      .map(([k, v]) => ({ key: k, ...v, age: now - v.startedAt }));
    const s = {
      label, now,
      translated: translated.size,
      aligned: aligned.size,
      requested: requested.length,
      running, runningBackground,
      visibleInflight: running - runningBackground,
      waiting: waiting.length,
      waitingIds: waiting.slice(0, 12).map((j) => (j.el || j).id),
      unsettledCount: unsettled.length,
      unsettledSample: unsettled.slice(0, 8),
      translateQueueProxy: waiting.length, // content waiting ≈ translate admission backlog
      rateWindowNote: 'content-side; bg translateStarts not modeled here',
    };
    snaps.push(s);
    return s;
  };

  return {
    els, requested, translated, aligned, snaps,
    get now() { return now; },
    snap, admit, setScroll, drain, advance,
  };
}

async function runD3c(holdAlign) {
  const h = contentHarness({ holdAlign });
  const articleHeight = N * PARA_H;
  const jumpY = Math.floor(articleHeight * JUMP_FRAC);

  h.setScroll(0); h.admit(); h.drain();
  await h.advance(500); h.drain(); h.snap('after-load');

  h.setScroll(jumpY); h.admit(); h.drain(); h.snap('after-jump-admit');
  for (let i = 0; i < 12; i++) { await h.advance(2500); h.drain(); }
  h.snap('after-jump-30s');

  h.setScroll(0); h.admit(); h.drain(); h.snap('after-home');

  let y = 0;
  for (let i = 0; i < PRESSES; i++) {
    y = Math.min(y + SCROLL_STEP, articleHeight - VIEW);
    h.setScroll(y); h.admit(); h.drain();
    await h.advance(SCROLL_DT); h.drain();
    if (i === 0 || i === 5 || i === 15 || i === 25 || i === PRESSES - 1) h.snap(`paced-${i}`);
  }
  const endRead = h.snap('end-of-read');

  for (let i = 0; i < 180; i++) {
    h.drain();
    await h.advance(1000);
    if (h.translated.size >= N && h.aligned.size >= Math.min(20, N)) break;
  }
  h.drain();
  const final = h.snap('catchup');
  return { h, endRead, final };
}

let failures = 0;
async function test(name, fn) {
  try {
    await fn();
    console.log('PASS ' + name);
  } catch (e) {
    failures++;
    console.error('FAIL ' + name + ': ' + (e.stack || e.message));
  }
}

await test('d3c contract: visible PARAGRAPH_REQUEST returns after translate, align is async', async () => {
  assert.equal(awaitsAlignInReply, false, 'background.js must not await completeAlignment in the visible reply path');
  assert.equal(releasesAfterTranslate, true, 'background.js must void completeAlignment after translate for visible');
  const h = harness({ latency: 5000 });
  vm.runInContext(`settings=async()=>({proxyUrl:'http://127.0.0.1:8787',excludedHosts:[]});dictionary=async()=>({});persistDoc=async()=>{};docFor=async t=>docs.get(t);chrome.runtime.sendMessage=async()=>{};chrome.tabs.sendMessage=async()=>{};`, h.ctx);
  const sender = { tab: { id: 1 }, frameId: 0, url: 'https://fixture.test/article' };
  const work = h.send({ type: 'PARAGRAPH_REQUEST', docId: 'doc', paragraphId: 'p', hash: 'h', paragraph: '中文测试段落内容足够长。', priority: 'visible' }, sender);
  let done = false;
  work.then(() => { done = true; });
  // Translate latency 5s; if reply awaited align it would need another 5s.
  await h.advance(5100);
  assert.equal(done, true, 'visible reply must resolve after translate alone');
  const r = await work;
  assert.equal(r.data.status, 'translated');
  assert.equal(r.data.links.length, 0);
  const alignsBefore = h.calls.filter((c) => c.payload.translation !== undefined).length;
  await h.advance(6000);
  const alignsAfter = h.calls.filter((c) => c.payload.translation !== undefined).length;
  assert.ok(alignsAfter > alignsBefore || alignsBefore >= 1, 'align still runs after the reply');
});

await test('d3c jump~59% then home then paced read: 144/144 translated at end-of-read', async () => {
  assert.equal(releasesAfterTranslate, true, 'fix assumes void completeAlignment product semantics');
  const { h, endRead, final } = await runD3c(false);
  const stall = h.snaps.find((s) => s.label.startsWith('paced-') && s.waiting > 0);
  const evidence = {
    head: 'swe/p0-fixes',
    scenario: 'd3c jump~59% → 30s → home → 39×2.5s paced read',
    product: 'void completeAlignment (content slot released after translate)',
    mechanismWas:
      'On 4006809, processParagraph awaited completeAlignment for visible work, so content.js ' +
      'drain kept running-runningBackground occupied through slow align (2 concurrent). Gate ' +
      '`visible? >=20 : bg>=6 || visibleInflight>0` then blocked new translates during paced read ' +
      '(live: ~247s request gap, 39/144). Fix: void completeAlignment so the reply returns after ' +
      'translate; align continues via deferredParagraphs + PARAGRAPH_ALIGNED.',
    endOfRead: endRead,
    catchup: final,
    stallExcerpt: stall,
    snaps: h.snaps,
  };
  fs.writeFileSync(EVIDENCE_PATH, JSON.stringify(evidence, null, 2));
  console.log('D3C_EVIDENCE', EVIDENCE_PATH);
  console.log('D3C_STALL_EXCERPT', JSON.stringify({
    endTranslated: endRead.translated,
    endRunning: endRead.running,
    endWaiting: endRead.waiting,
    paced0: h.snaps.find((s) => s.label === 'paced-0'),
  }, null, 2));
  assert.equal(endRead.translated, N, `d3c end-of-read translated ${endRead.translated}/${N}`);
  // Align may lag; after catch-up, visible-ish work should have aligned.
  assert.ok(final.aligned >= 1, 'align catch-up makes progress after read');
});

await test('d3c regression witness: hold-through-align still fails (documents old bug)', async () => {
  const { endRead } = await runD3c(true);
  assert.ok(endRead.translated < N, `hold-through-align must stall (got ${endRead.translated})`);
  assert.ok(endRead.visibleInflight >= 10 || endRead.waiting > 50, 'stall shows full visible slots or large waiting backlog');
  console.log('D3C_WITNESS_OLD_BUG', JSON.stringify({
    translated: endRead.translated,
    visibleInflight: endRead.visibleInflight,
    waiting: endRead.waiting,
    unsettled: endRead.unsettledCount,
  }));
});

if (failures) process.exitCode = 1;
