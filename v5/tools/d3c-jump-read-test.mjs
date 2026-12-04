// d3c: same page, jump to ~59%, wait, back to top, paced PageDown read.
// End-of-read must be 144/144 translated. Align may catch up after.
// Does NOT bind :8787 — content drain uses fake timers; background check uses
// scheduler-test harness fetch (URL string only).
import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { harness } from './scheduler-test.mjs';
import {
  bench1028AlignMs,
  bench1028AlignMsSerialHeavy,
  isAlignStall,
  BENCH1028_ALIGN_MEDIAN_CONC_MS,
  BENCH1028_ALIGN_OCCASIONAL_LONG_MS,
  BENCH1028_STALL_IDS,
} from './bench1028-latency.mjs';

const source = fs.readFileSync(new URL('../content.js', import.meta.url), 'utf8');
const bgSource = fs.readFileSync(new URL('../background.js', import.meta.url), 'utf8');
// function drain() sits at column 0 in content.js (no leading space).
const drainSrc = source.slice(source.indexOf('function drain()'), source.indexOf(' const queuePart='));
const inViewSrc = source.match(/ const inView=el=>.*?;\};/)[0];

const N = 144;
const VIEW = 600;
const PARA_H = 45;
const SCROLL_STEP = Math.floor(VIEW * 0.9);
const SCROLL_DT = 2500;
const PRESSES = 39;
const TRANSLATE_MS = 3000;
// Worker translateWithHedge replica delay (proxy/src/index.js DEFAULTS.translateHedgeMs).
const TRANSLATE_HEDGE_MS = 4000;
// Worker REQUESTS_PER_MINUTE (proxy/src/index.js) — align is 30, not the client ALIGN_WINDOW=28.
const WORKER_TRANSLATE_PER_MIN = 60, WORKER_ALIGN_PER_MIN = 30;
// ESTIMATE_NEURONS from proxy/src/index.js (chargeBudget fallback).
const NEURON_TRANSLATE = 12, NEURON_ALIGN = 40;
// bench-1028: median conc ~11.43s, serial median ~23.49s, max ~58.31s, + stalls
const JUMP_FRAC = 0.59;
const EVIDENCE_PATH = '/workspace/p0-dev/logs/d3c-jump-read-evidence.json';
const COLD_EVIDENCE_PATH = '/workspace/p0-dev/logs/d3c-cold-bench1028-old-vs-r13.json';
// Old (4006809 hold-through-align) under bench-1028 must land in this band at end-of-read.
// Live d3c evidence documented 39/144; PM cites ~53/144 cold — accept the stall class.
const OLD_COLD_TRANSLATED_MIN = 30;
const OLD_COLD_TRANSLATED_MAX = 65;
const ALIGN_TIMEOUT_MS = 35000; // product background.js ALIGN_TIMEOUT_MS
const POST_READ_MS = 5 * 60 * 1000;
const SLOT_EVIDENCE_PATH = '/workspace/p0-dev/logs/d3c-cold-bench1028-slot-occupancy.json';
// Fallback to /tmp when external /workspace/p0-dev/logs is read-only under workspace-write sandbox.
function writeEvidence(targetPath, data) {
  try {
    fs.writeFileSync(targetPath, data);
    return targetPath;
  } catch (err) {
    if (err?.code !== 'EROFS' && err?.code !== 'EACCES' && err?.code !== 'EPERM' && err?.code !== 'ENOENT') throw err;
    const fallback = '/tmp/' + targetPath.split('/').pop();
    fs.writeFileSync(fallback, data);
    return fallback;
  }
}

const awaitsAlignInReply = /msg\.priority!=='background'\|\|msg\.promoted\)\{msg\.priority='visible';await completeAlignment\(pending\)/.test(bgSource);
const autoAlignsAfterTranslate = /msg\.priority!=='background'\|\|msg\.promoted\)\{msg\.priority='visible';void completeAlignment\(pending\)/.test(bgSource);
const releasesAfterTranslate = !autoAlignsAfterTranslate;

function contentHarness({ holdAlign, alignMsFor = (id) => bench1028AlignMs(id), stallLog = [] }) {
  let now = 0, seq = 0, running = 0, runningBackground = 0;
  const requested = [], translated = new Set(), aligned = new Set();
  const timers = new Map(), waiting = [], queued = new Set(), processed = new Set();
  const snaps = [];
  const inflight = new Map();
  const slotOccupancy = []; // per-slot lifecycle for Audit
  // Product HTTP limits (background.js): TRANSLATE_WINDOW=56, ALIGN_WINDOW≈27/28, ALIGN_MAX_INFLIGHT=2, gaps 150ms.
  const TRANSLATE_GAP = 150, TRANSLATE_WINDOW = 56, ALIGN_GAP = 150, ALIGN_WINDOW_LIMIT = 27;
  const translateHttpStarts = [], alignHttpStarts = [];
  const translateHttpDemand = [], alignHttpDemand = [];
  // Model-call timeline: translate primary at Worker admit; hedge replica at admit+HEDGE_MS iff mock latency ≥ hedge.
  const translateModelCallStarts = []; // includes hedge replicas
  const hedgeReplicaStarts = [];
  let hedgesFired = 0;
  let lastTranslateHttpAt = -Infinity, lastAlignHttpAt = -Infinity, alignInflightMax = 0;
  let translateHttpPumpTimer = null, alignHttpPumpTimer = null;
  // Match background.js: starts with ts <= now-60000 leave the window (strict open end).
  const maxInWindow = (ts, windowMs = 60000) => {
    if (!ts.length) return 0;
    let max = 0, j = 0;
    for (let i = 0; i < ts.length; i++) {
      while (ts[i] - ts[j] >= windowMs) j++;
      max = Math.max(max, i - j + 1);
    }
    return max;
  };
  const inWindowCount = (ts) => ts.filter((x) => now - x < 60000).length;
  const pumpTranslateHttp = () => {
    if (translateHttpPumpTimer !== null) { timers.delete(translateHttpPumpTimer); translateHttpPumpTimer = null; }
    while (translateHttpDemand.length) {
      const windowCount = inWindowCount(translateHttpStarts);
      const gapWait = Math.max(0, lastTranslateHttpAt + TRANSLATE_GAP - now);
      const windowWait = windowCount >= TRANSLATE_WINDOW
        ? Math.max(0, translateHttpStarts[translateHttpStarts.length - TRANSLATE_WINDOW] + 60000 - now)
        : 0;
      const wait = Math.max(gapWait, windowWait);
      if (wait > 0) {
        const id = ++seq;
        translateHttpPumpTimer = id;
        timers.set(id, { at: now + wait, f: () => { translateHttpPumpTimer = null; pumpTranslateHttp(); } });
        return;
      }
      translateHttpDemand.shift();
      lastTranslateHttpAt = now;
      translateHttpStarts.push(now);
      // Primary model call (callModel inside translateWithHedge).
      translateModelCallStarts.push(now);
      // Hedge replica: only if primary still pending at +translateHedgeMs (mock: TRANSLATE_MS ≥ HEDGE_MS).
      if (TRANSLATE_MS >= TRANSLATE_HEDGE_MS) {
        const hedgeAt = now + TRANSLATE_HEDGE_MS;
        const hid = ++seq;
        timers.set(hid, {
          at: hedgeAt,
          f: () => {
            hedgesFired++;
            hedgeReplicaStarts.push(hedgeAt);
            translateModelCallStarts.push(hedgeAt);
          },
        });
      }
    }
  };
  const pumpAlignHttp = () => {
    if (alignHttpPumpTimer !== null) { timers.delete(alignHttpPumpTimer); alignHttpPumpTimer = null; }
    while (alignHttpDemand.length) {
      const windowCount = inWindowCount(alignHttpStarts);
      const gapWait = Math.max(0, lastAlignHttpAt + ALIGN_GAP - now);
      const windowWait = windowCount >= ALIGN_WINDOW_LIMIT
        ? Math.max(0, alignHttpStarts[alignHttpStarts.length - ALIGN_WINDOW_LIMIT] + 60000 - now)
        : 0;
      const wait = Math.max(gapWait, windowWait);
      if (wait > 0) {
        const id = ++seq;
        alignHttpPumpTimer = id;
        timers.set(id, { at: now + wait, f: () => { alignHttpPumpTimer = null; pumpAlignHttp(); } });
        return;
      }
      alignHttpDemand.shift();
      lastAlignHttpAt = now;
      alignHttpStarts.push(now);
    }
  };
  const rateStats = () => {
    const translateHttp = translateHttpStarts.length;
    const alignHttp = alignHttpStarts.length;
    const translateMax60 = maxInWindow(translateHttpStarts);
    const alignMax60 = maxInWindow(alignHttpStarts);
    // Worker would 429 when rolling incoming exceeds REQUESTS_PER_MINUTE (client windows are tighter → expect 0).
    const worker429Translate = translateMax60 > WORKER_TRANSLATE_PER_MIN ? translateMax60 - WORKER_TRANSLATE_PER_MIN : 0;
    const worker429Align = alignMax60 > WORKER_ALIGN_PER_MIN ? alignMax60 - WORKER_ALIGN_PER_MIN : 0;
    const neuronsWithoutHedges = translateHttp * NEURON_TRANSLATE + alignHttp * NEURON_ALIGN;
    const neuronsWithHedges = (translateHttp + hedgesFired) * NEURON_TRANSLATE + alignHttp * NEURON_ALIGN;
    return {
      translateHttpStarts: translateHttp,
      alignHttpStarts: alignHttp,
      translateHttpDemandPending: translateHttpDemand.length,
      alignHttpDemandPending: alignHttpDemand.length,
      translateMax60,
      alignMax60,
      alignInflightMax,
      hedgesFired,
      translateModelCalls: translateModelCallStarts.length,
      translateModelCallsMax60: maxInWindow(translateModelCallStarts),
      workerIncomingTranslateMax60: translateMax60,
      workerIncomingAlignMax60: alignMax60,
      workerAlignPerMinLimit: WORKER_ALIGN_PER_MIN,
      workerTranslatePerMinLimit: WORKER_TRANSLATE_PER_MIN,
      worker429RateLimitCount: worker429Translate + worker429Align,
      neuronsWithoutHedges,
      neuronsWithHedges,
      neuronEstimateNote: `ESTIMATE_NEURONS translate=${NEURON_TRANSLATE} align=${NEURON_ALIGN}; hedge adds one translate model call (not a second Worker HTTP)`,
      translateMs: TRANSLATE_MS,
      translateHedgeMs: TRANSLATE_HEDGE_MS,
    };
  };
  const els = Array.from({ length: N }, (_, i) => ({
    id: i,
    isConnected: true,
    top: i * PARA_H,
    _status: null,
    getBoundingClientRect() {
      return { width: 500, height: PARA_H, top: this.top, bottom: this.top + PARA_H };
    },
  }));

  const activeAlignCount = () => [...inflight.values()].filter((x) => x.kind === 'align' && !x.settled && x._started).length;

  /** Align with ALIGN_MAX_INFLIGHT=2 + 35s timeout on stalls (models product AbortSignal.timeout). */
  const beginAlign = (el, aKey, alignMs, { onDone }) => {
    const rec = inflight.get(aKey);
    const tryStart = () => {
      if (activeAlignCount() >= 2) {
        const id = ++seq;
        timers.set(id, { at: now + 50, f: tryStart });
        return;
      }
      rec._started = true;
      rec.alignStartedAt = now;
      alignInflightMax = Math.max(alignInflightMax, activeAlignCount());
      // Shadow HTTP admit under product gap+window (inflight≤2 already enforced above).
      alignHttpDemand.push(now);
      pumpAlignHttp();
      const stalled = isAlignStall(alignMs);
      if (stalled) {
        stallLog.push({ id: el.id, at: now, kind: holdAlign ? 'hold-align-stall' : 'void-align-stall' });
        rec.waitingOn = 'stalled_fetch';
        // Product: AbortSignal.timeout(ALIGN_TIMEOUT_MS) aborts; retryAlign up to 2 retries.
        // Model wall time to final reject ≈ 35 + 1 + 35 + 4 + 35 = 110s, then settle.
        const attempts = [];
        const scheduleAttempt = (attempt) => {
          attempts.push(attempt);
          rec.attempt = attempt;
          rec.attemptStartedAt = now;
          rec.waitingOn = 'stalled_fetch';
          const tid = ++seq;
          timers.set(tid, {
            at: now + ALIGN_TIMEOUT_MS,
            f: () => {
              rec.timeoutFired = true;
              rec.aborted = true;
              stallLog.push({ id: el.id, at: now, kind: 'align-timeout-fired', attempt });
              if (attempt < 2) {
                const backoff = attempt === 0 ? 1000 : 4000;
                rec.waitingOn = 'timeout_backoff';
                const bid = ++seq;
                timers.set(bid, { at: now + backoff, f: () => scheduleAttempt(attempt + 1) });
                return;
              }
              // Exhausted retries — release align slot (and content if holdAlign via onDone).
              rec.settled = true;
              rec.outcome = 'timeout_exhausted';
              rec.settledAt = now;
              slotOccupancy.push({
                id: el.id, kind: 'align', holdAlign,
                startedAt: rec.startedAt, alignStartedAt: rec.alignStartedAt,
                settledAt: now, durationMs: now - rec.alignStartedAt,
                waitingOn: 'stalled_fetch', timeoutFired: true, aborted: true,
                outcome: 'timeout_exhausted', attempts: attempts.length,
              });
              onDone({ ok: false, timedOut: true });
            },
          });
        };
        scheduleAttempt(0);
        return;
      }
      rec.waitingOn = 'align_http';
      const effectiveMs = Math.min(alignMs, ALIGN_TIMEOUT_MS);
      const tid = ++seq;
      timers.set(tid, {
        at: now + effectiveMs,
        f: () => {
          const timedOut = alignMs > ALIGN_TIMEOUT_MS;
          rec.settled = true;
          rec.settledAt = now;
          if (timedOut) {
            rec.timeoutFired = true;
            rec.aborted = true;
            rec.outcome = 'timeout';
            stallLog.push({ id: el.id, at: now, kind: 'align-timeout-fired', attempt: 0 });
            slotOccupancy.push({
              id: el.id, kind: 'align', holdAlign,
              startedAt: rec.startedAt, alignStartedAt: rec.alignStartedAt,
              settledAt: now, durationMs: now - rec.alignStartedAt,
              waitingOn: 'align_http', timeoutFired: true, aborted: true, outcome: 'timeout',
            });
            onDone({ ok: false, timedOut: true });
          } else {
            rec.outcome = 'ok';
            aligned.add(el.id);
            slotOccupancy.push({
              id: el.id, kind: 'align', holdAlign,
              startedAt: rec.startedAt, alignStartedAt: rec.alignStartedAt,
              settledAt: now, durationMs: now - rec.alignStartedAt,
              waitingOn: 'align_http', timeoutFired: false, aborted: false, outcome: 'ok',
            });
            onDone({ ok: true, timedOut: false });
          }
        },
      });
    };
    tryStart();
  };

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
      // Content slot uses ungated TRANSLATE_MS (void-align thesis). Shadow-admit HTTP under product limits for rate stats.
      translateHttpDemand.push(now);
      pumpTranslateHttp();
      await new Promise((resolve) => {
        const id = ++seq;
        timers.set(id, {
          at: now + TRANSLATE_MS,
          f: () => {
            inflight.get(tKey).settled = true;
            inflight.get(tKey).settledAt = now;
            translated.add(el.id);
            el._status = holdAlign ? '还没好' : '';
            slotOccupancy.push({
              id: el.id, kind: 'translate', holdAlign,
              startedAt: inflight.get(tKey).startedAt, settledAt: now,
              durationMs: TRANSLATE_MS, outcome: 'ok',
            });
            resolve();
          },
        });
      });
      if (priority === 'visible' && holdAlign) {
        const aKey = `a-${el.id}-${requested.length}`;
        const alignMs = alignMsFor(el.id);
        inflight.set(aKey, { id: el.id, kind: 'align', priority, startedAt: now, settled: false, alignMs });
        await new Promise((resolve) => {
          beginAlign(el, aKey, alignMs, {
            onDone: () => {
              el._status = 'done';
              processed.add(el);
              queued.delete(el);
              resolve();
            },
          });
        });
      } else {
        el._status = 'done';
        processed.add(el);
        queued.delete(el);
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
      .map(([k, v]) => ({ key: k, ...v, age: now - (v.alignStartedAt ?? v.startedAt) }));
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
      alignInflightActive: activeAlignCount(),
      translateQueueProxy: waiting.length,
      ...rateStats(),
      rateWindowNote: 'content slot ungated; HTTP starts shadow-admitted under background.js limits',
    };
    snaps.push(s);
    return s;
  };

  const neverTranslatedIds = () => els.map((e) => e.id).filter((id) => !translated.has(id));
  const slotPinProof = () => {
    const neverIds = neverTranslatedIds();
    const waitingIds = waiting.map((j) => (j.el || j).id);
    const neverInWaiting = neverIds.filter((id) => waitingIds.includes(id));
    const visibleInflight = running - runningBackground;
    const cause = visibleInflight >= 10 && neverInWaiting.length > 0
      ? 'slot_pinning'
      : (running === 0 && waiting.length > 0 ? 'drain_rank_idle' : 'other');
    return {
      cause,
      neverCount: neverIds.length,
      neverIds: neverIds.slice(0, 40),
      neverInWaitingCount: neverInWaiting.length,
      neverInWaitingSample: neverInWaiting.slice(0, 26),
      visibleInflight,
      running,
      waiting: waiting.length,
      requestedNeverTranslated: neverIds.filter((id) => !requested.some((r) => r.id === id)).length,
      stallLog: stallLog.slice(),
    };
  };
  const slotReport = () => {
    const unsettled = [...inflight.values()].filter((v) => !v.settled);
    // Per-attempt age: product holds alignInflight across retries, but each fetch aborts at 35s.
    const attemptAge = (v) => now - (v.attemptStartedAt ?? v.alignStartedAt ?? v.startedAt);
    const overTimeout = unsettled.filter((v) => v.kind === 'align' && v._started && v.waitingOn !== 'timeout_backoff' && attemptAge(v) > ALIGN_TIMEOUT_MS + 1);
    return {
      now,
      translated: translated.size,
      untranslated: N - translated.size,
      aligned: aligned.size,
      running,
      visibleInflight: running - runningBackground,
      alignInflightActive: activeAlignCount(),
      unsettledAlign: unsettled.filter((v) => v.kind === 'align').map((v) => ({
        id: v.id,
        age: now - (v.alignStartedAt ?? v.startedAt),
        attemptAge: attemptAge(v),
        attempt: v.attempt ?? 0,
        waitingOn: v.waitingOn || null,
        timeoutFired: !!v.timeoutFired, aborted: !!v.aborted, started: !!v._started,
      })),
      slotsHeldBeyondTimeout: overTimeout.map((v) => ({
        id: v.id, attemptAge: attemptAge(v), waitingOn: v.waitingOn || null, attempt: v.attempt ?? 0,
      })),
      occupancySample: slotOccupancy.filter((o) => o.kind === 'align').slice(0, 40),
      timeoutEvents: stallLog.filter((s) => s.kind === 'align-timeout-fired'),
      stallEvents: stallLog.filter((s) => String(s.kind).includes('stall')),
    };
  };
  return {
    els, requested, translated, aligned, snaps, stallLog, slotOccupancy,
    get now() { return now; },
    snap, admit, setScroll, drain, advance, neverTranslatedIds, slotPinProof, slotReport, rateStats,
  };
}

async function runD3c(holdAlign, opts = {}) {
  const stallLog = [];
  const h = contentHarness({ holdAlign, alignMsFor: opts.alignMsFor, stallLog });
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
  const pinAtEnd = h.slotPinProof();

  for (let i = 0; i < 180; i++) {
    h.drain();
    await h.advance(1000);
    if (h.translated.size >= N && (!holdAlign || h.aligned.size >= Math.min(20, N))) break;
  }
  h.drain();
  const final = h.snap('catchup');
  return { h, endRead, final, pinAtEnd };
}

/** Cold paced read from top (no mid jump) — matches real-Chrome cold scroll. */
async function runCold(holdAlign, opts = {}) {
  const stallLog = [];
  const h = contentHarness({ holdAlign, alignMsFor: opts.alignMsFor, stallLog });
  const articleHeight = N * PARA_H;
  const postReadMs = opts.postReadMs ?? 180000;

  h.setScroll(0); h.admit(); h.drain();
  await h.advance(500); h.drain(); h.snap('after-load');

  let y = 0;
  for (let i = 0; i < PRESSES; i++) {
    y = Math.min(y + SCROLL_STEP, articleHeight - VIEW);
    h.setScroll(y); h.admit(); h.drain();
    await h.advance(SCROLL_DT); h.drain();
    if (i === 0 || i === 5 || i === 15 || i === 25 || i === PRESSES - 1) h.snap(`paced-${i}`);
  }
  const endRead = h.snap('end-of-read');
  const pinAtEnd = h.slotPinProof();
  const slotsAtEnd = h.slotReport();

  const postChunks = Math.ceil(postReadMs / 1000);
  for (let i = 0; i < postChunks; i++) {
    h.drain();
    await h.advance(1000);
    if (opts.stopWhenAllTranslated && h.translated.size >= N && h.slotReport().alignInflightActive === 0) break;
  }
  h.drain();
  const final = h.snap(postReadMs >= POST_READ_MS ? 'plus-5min' : 'catchup');
  const slotsAtFinal = h.slotReport();
  return { h, endRead, final, pinAtEnd, slotsAtEnd, slotsAtFinal };
}


function assertClientHttpLimits(rate, label) {
  assert.ok(rate.translateMax60 <= 56, `${label} translate ≤56/60s, got ${rate.translateMax60}`);
  assert.ok(rate.alignMax60 <= 27, `${label} align ≤27/60s, got ${rate.alignMax60}`);
  assert.ok(rate.alignInflightMax <= 2, `${label} ALIGN_MAX_INFLIGHT≤2, got ${rate.alignInflightMax}`);
  // Worker REQUESTS_PER_MINUTE.align=30 / translate=60 (proxy/src/index.js). Client windows are lower → 0×429.
  assert.equal(rate.workerAlignPerMinLimit, 30, `${label} Worker align/min must be 30 (not client ALIGN_WINDOW=28)`);
  assert.equal(rate.worker429RateLimitCount, 0, `${label} Worker 429 rate_limit count must be 0, got ${rate.worker429RateLimitCount}`);
  // Hedge replicas only fire when mock translate latency ≥ translateHedgeMs (currently TRANSLATE_MS=3000 < 4000 → 0).
  assert.equal(
    rate.hedgesFired,
    rate.translateMs >= rate.translateHedgeMs ? rate.translateHttpStarts : 0,
    `${label} hedgesFired inconsistent with TRANSLATE_MS vs HEDGE_MS`,
  );
  assert.equal(
    rate.translateModelCalls,
    rate.translateHttpStarts + rate.hedgesFired,
    `${label} translate model calls = HTTP + hedges`,
  );
  console.log('HTTP_RATE_LIMITS', label, JSON.stringify(rate));
  console.log('HEDGE_NEURON_STATS', label, JSON.stringify({
    translateHttp: rate.translateHttpStarts,
    hedgesFired: rate.hedgesFired,
    translateModelCallsMax60: rate.translateModelCallsMax60,
    workerIncomingTranslateMax60: rate.workerIncomingTranslateMax60,
    workerIncomingAlignMax60: rate.workerIncomingAlignMax60,
    worker429RateLimitCount: rate.worker429RateLimitCount,
    neuronsWithoutHedges: rate.neuronsWithoutHedges,
    neuronsWithHedges: rate.neuronsWithHedges,
  }));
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

await test('d3c contract: visible PARAGRAPH_REQUEST returns after translate; click starts align', async () => {
  assert.equal(awaitsAlignInReply, false, 'background.js must not await completeAlignment in the visible reply path');
  assert.equal(autoAlignsAfterTranslate, false, 'background.js must not auto-call completeAlignment after translate');
  assert.equal(releasesAfterTranslate, true);
  const h = harness({ latency: 5000 });
  vm.runInContext(`settings=async()=>({proxyUrl:'http://127.0.0.1:8787',excludedHosts:[]});dictionary=async()=>({});persistDoc=async()=>{};docFor=async t=>docs.get(t);chrome.runtime.sendMessage=async()=>{};chrome.tabs.sendMessage=async()=>{};chrome.sidePanel={setOptions:async()=>{},open:async()=>{}};`, h.ctx);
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
  assert.equal(alignsAfter, alignsBefore, 'translation alone must not start align');
  await h.send({ type: 'WORD_CLICK', docId: 'doc', paragraphId: 'p', token: { w: '中', i: 0 } }, sender);
  await h.advance(6000);
  assert.equal(h.calls.filter((c) => c.payload.translation !== undefined).length, alignsBefore + 1, 'click starts one align');
});

await test('d3c jump~59% then home then paced read: 144/144 translated at end-of-read', async () => {
  assert.equal(autoAlignsAfterTranslate, false, 'jump/read simulation uses click-owned production semantics');
  const { h, endRead, final, pinAtEnd } = await runD3c(false);
  const stall = h.snaps.find((s) => s.label.startsWith('paced-') && s.waiting > 0);
  const evidence = {
    head: 'swe/p0-fixes',
    scenario: 'd3c jump~59% → 30s → home → 39×2.5s paced read',
    alignLatency: 'bench-1028 (conc3/conc6 cycle + serial longs + stalls every 48)',
    product: 'translate-only read path; align is click-owned',
    mechanismWas:
      'On 4006809, processParagraph awaited completeAlignment for visible work, so content.js ' +
      'drain kept running-runningBackground occupied through slow align (2 concurrent). Gate ' +
      '`visible? >=20 : bg>=6 || visibleInflight>0` then blocked new translates during paced read ' +
      '(live: ~247s request gap, 39/144; PM ~53/144 cold). Fix: void completeAlignment so the reply returns after ' +
      'translate. Option A keeps deferredParagraphs but starts alignment only from WORD_CLICK.',
    endOfRead: endRead,
    catchup: final,
    pinAtEnd,
    stallExcerpt: stall,
    snaps: h.snaps,
  };
  const evidenceOut = writeEvidence(EVIDENCE_PATH, JSON.stringify(evidence, null, 2));
  console.log('D3C_EVIDENCE', evidenceOut);
  console.log('D3C_STALL_EXCERPT', JSON.stringify({
    endTranslated: endRead.translated,
    endRunning: endRead.running,
    endWaiting: endRead.waiting,
    paced0: h.snaps.find((s) => s.label === 'paced-0'),
  }, null, 2));
  assert.equal(endRead.translated, N, `d3c end-of-read translated ${endRead.translated}/${N}`);
  assert.equal(final.aligned, 0, 'jump and reading never start alignment');
  assert.equal(h.rateStats().alignHttpStarts, 0, 'scroll-only HTTP alignment count is zero');
  const d3cRate = h.rateStats();
  assertClientHttpLimits(d3cRate, 'd3c-jump-r13');
});

await test('d3c regression witness: hold-through-align still fails under bench-1028 latency', async () => {
  const { endRead, pinAtEnd } = await runD3c(true);
  assert.ok(endRead.translated < N, `hold-through-align must stall (got ${endRead.translated})`);
  assert.ok(
    endRead.translated >= OLD_COLD_TRANSLATED_MIN && endRead.translated <= OLD_COLD_TRANSLATED_MAX,
    `old holdAlign under bench-1028 should reproduce ~53/144-class stall (got ${endRead.translated}; band ${OLD_COLD_TRANSLATED_MIN}-${OLD_COLD_TRANSLATED_MAX})`,
  );
  assert.ok(endRead.visibleInflight >= 10 || endRead.waiting > 50, 'stall shows full visible slots or large waiting backlog');
  assert.equal(pinAtEnd.cause, 'slot_pinning', 'never-translated under holdAlign must be slot pinning, not drain-rank');
  console.log('D3C_WITNESS_OLD_BUG', JSON.stringify({
    translated: endRead.translated,
    visibleInflight: endRead.visibleInflight,
    waiting: endRead.waiting,
    unsettled: endRead.unsettledCount,
    pinAtEnd,
  }));
});


await test('cold paced read bench-1028: old ~53/144 slot-pin; r13 144/144', async () => {
  assert.equal(autoAlignsAfterTranslate, false, 'r13 product must not auto-align after translate');

  const old = await runCold(true);
  const neu = await runCold(false);

  // Opt-in never-settle stalls (bench-1028 "few stalls"): void path still translates all;
  // holdAlign stays slot-pinned (stalls only make it worse).
  const oldStall = await runCold(true, { alignMsFor: (id) => bench1028AlignMs(id, { stallIds: BENCH1028_STALL_IDS }) });
  const neuStall = await runCold(false, { alignMsFor: (id) => bench1028AlignMs(id, { stallIds: BENCH1028_STALL_IDS }) });
  assert.ok(oldStall.h.stallLog.length >= 1, 'holdAlign must hit at least one never-settle stall');
  assert.equal(oldStall.pinAtEnd.cause, 'slot_pinning');
  assert.equal(neuStall.endRead.translated, N, 'r13 still 144/144 translates despite align stalls');

  const report = {
    alignLatency: {
      source: 'bench-1028 REPORT.json',
      conc3MedianMs: BENCH1028_ALIGN_MEDIAN_CONC_MS,
      occasionalLongMs: BENCH1028_ALIGN_OCCASIONAL_LONG_MS,
      distribution: 'fast band 5.4–11.5s (majority) + every 8th a serial long 19–58s; optional stallIds never-settle',
    },
    old4006809_holdAlign: {
      endOfReadTranslated: old.endRead.translated,
      endOfReadAligned: old.endRead.aligned,
      visibleInflight: old.endRead.visibleInflight,
      waiting: old.endRead.waiting,
      pinAtEnd: old.pinAtEnd,
      withStalls: {
        endOfReadTranslated: oldStall.endRead.translated,
        stallLog: oldStall.h.stallLog,
        pinCause: oldStall.pinAtEnd.cause,
      },
    },
    r13_voidAlign: {
      endOfReadTranslated: neu.endRead.translated,
      endOfReadAligned: neu.endRead.aligned,
      visibleInflight: neu.endRead.visibleInflight,
      waiting: neu.endRead.waiting,
      pinAtEnd: neu.pinAtEnd,
      withStalls: {
        endOfReadTranslated: neuStall.endRead.translated,
        neverAlignedApprox: N - neuStall.endRead.aligned,
      },
    },
    neverTranslatedAnalysis: {
      question: 'Were the 26 never-translated paragraphs in the real cold run caused by slot pinning?',
      answer:
        'YES for the 4006809 hold-through-align failure mode: at end-of-read, never-translated ids remain in ' +
        'content waiting while visibleInflight≈20 (slots held through slow/stalled align). Sample of 26 below. ' +
        'NO for the separate r10/00f55b4 leftover (33 never-requested with running=0) — that was drain_rank_idle, ' +
        'already fixed on this branch; not slot pinning.',
      holdAlignCause: old.pinAtEnd.cause,
      holdAlignNeverCount: old.pinAtEnd.neverCount,
      holdAlignNeverInWaitingSample26: old.pinAtEnd.neverInWaitingSample,
      contrastDrainRank: 'r10-d3b-rootcause.md: run=0 + inWaiting=true → drain_rank_idle',
    },
    comparison: {
      oldTranslatedEndOfRead: old.endRead.translated,
      newTranslatedEndOfRead: neu.endRead.translated,
      targetOldApprox: 53,
      liveD3cEvidence: 39,
      band: [OLD_COLD_TRANSLATED_MIN, OLD_COLD_TRANSLATED_MAX],
    },
  };
  const coldOut = writeEvidence(COLD_EVIDENCE_PATH, JSON.stringify(report, null, 2));
  console.log('COLD_BENCH1028_OLD_VS_R13', coldOut);
  console.log('COLD_NUMBERS', JSON.stringify({
    oldTranslated: old.endRead.translated,
    newTranslated: neu.endRead.translated,
    oldCause: old.pinAtEnd.cause,
    oldNever: old.pinAtEnd.neverCount,
    newNever: neu.pinAtEnd.neverCount,
    oldStallTranslated: oldStall.endRead.translated,
    newStallTranslated: neuStall.endRead.translated,
  }));

  assert.ok(
    old.endRead.translated >= OLD_COLD_TRANSLATED_MIN && old.endRead.translated <= OLD_COLD_TRANSLATED_MAX,
    `old cold under bench-1028 must reproduce ~53/144-class (got ${old.endRead.translated}/${N})`,
  );
  assert.equal(old.pinAtEnd.cause, 'slot_pinning', 'old never-translated must be slot pinning');
  assert.ok(old.pinAtEnd.neverInWaitingCount >= 26, 'old leaves ≥26 never-translated still waiting (slot-pinned)');
  assert.equal(neu.endRead.translated, N, `r13 cold end-of-read must be ${N}/${N} (got ${neu.endRead.translated})`);
  assert.equal(neu.pinAtEnd.neverCount, 0, 'r13 must have no never-translated at end-of-read');
  const coldRate = neu.h.rateStats();
  const coldStallRate = neuStall.h.rateStats();
  assertClientHttpLimits(coldRate, 'cold-bench1028-r13');
  assertClientHttpLimits(coldStallRate, 'cold-bench1028-r13-stalls');
});

await test('d3c after jump-home: jump/read start no align; clicked top-screen words align within 30s', async () => {
  // Mid and top paragraphs translate while reading. Only WORD_CLICK creates align work.
  const ALIGN_LAT = BENCH1028_ALIGN_MEDIAN_CONC_MS;
  const MID = 40;
  const TOP = 3;
  const h = harness({ latency: (payload) => (payload.translation !== undefined ? ALIGN_LAT : 200) });
  vm.runInContext(`settings=async()=>({proxyUrl:'http://127.0.0.1:8787',excludedHosts:[]});dictionary=async()=>({});persistDoc=async()=>{};docFor=async t=>docs.get(t);chrome.runtime.sendMessage=async()=>{};chrome.tabs.sendMessage=async()=>{};chrome.sidePanel={setOptions:async()=>{},open:async()=>{}};`, h.ctx);
  const sender = { tab: { id: 1 }, frameId: 0, url: 'https://fixture.test/article' };
  const req = (paragraphId, priority = 'visible') => h.send({
    type: 'PARAGRAPH_REQUEST', docId: 'd3c', paragraphId, hash: 'h' + paragraphId,
    paragraph: '中文测试段落内容足够长用于对齐。' + paragraphId, priority,
  }, sender);

  // Jump mid: translate many visibles without creating align work.
  const midJobs = Array.from({ length: MID }, (_, i) => req('mid' + i, 'visible'));
  await h.advance(MID * 250 + 500);
  const midAlignStarts = h.calls.filter((c) => c.payload.translation !== undefined).length;
  assert.equal(midAlignStarts, 0, 'mid-screen reading must not start align');

  // Home: cancel far prefetch, then translate the top screen without aligning it.
  await h.send({ type: 'PREFETCH_CANCEL', docId: 'd3c', keepParagraphs: [] }, sender);
  await h.flush();

  const topJobs = Array.from({ length: TOP }, (_, i) => req('top' + i, 'visible'));
  await h.advance(TOP * 250 + 500);
  assert.equal(h.calls.filter((c) => c.payload.translation !== undefined).length, 0, 'top translations still do not align');

  const stopAt = h.now;
  for (let i = 0; i < TOP; i++) {
    await h.send({ type: 'WORD_CLICK', docId: 'd3c', paragraphId: 'top' + i, token: { w: '中', i: 0 } }, sender);
  }
  // Wait until clicked top paragraphs are aligned (status ok / deferred cleared for top*).
  let alignedTop = 0;
  for (let i = 0; i < 800; i++) {
    await h.advance(50);
    const topOk = vm.runInContext(
      `(()=>{const doc=docs.get(1);if(!doc)return 0;return ['top0','top1','top2'].filter(id=>doc.paragraphs[id]?.status==='ok').length;})()`,
      h.ctx,
    );
    if (topOk >= TOP) { alignedTop = TOP; break; }
    alignedTop = topOk;
  }
  const visibleAlignMs = h.now - stopAt;
  console.log('D3C_VISIBLE_ALIGN_MS', JSON.stringify({
    visibleAlignMs, alignedTop, midAlignStarts,
    demoteSupported: /alignRequested/.test(bgSource),
    alignCalls: h.calls.filter((c) => c.payload.translation !== undefined).length,
  }));
  assert.equal(alignedTop, TOP, `top screen must fully align (got ${alignedTop}/${TOP})`);
  assert.ok(visibleAlignMs <= 30000, `top-screen visible aligns within 30s after stop (got ${visibleAlignMs}ms)`);

  // Mid deferred work stays demoted; it never becomes a click-started align backlog.
  const queueSnap = vm.runInContext(`({
    align: alignQueue.map(j=>({id:j.msg.paragraphId,p:j.priority})),
    deferred: [...deferredParagraphs.values()].map(p=>({id:p.msg.paragraphId,p:p.msg.priority,promoted:!!p.msg.promoted}))
  })`, h.ctx);
  const midStillVisible = queueSnap.deferred.filter((d) => String(d.id).startsWith('mid') && d.p === 'visible');
  assert.equal(midStillVisible.length, 0, 'mid deferred must be demoted off keep set');
  assert.equal(midAlignStarts, 0, 'no mid align was started by the jump');
  await h.drain([...midJobs, ...topJobs].map((j) => j.catch(() => null)));
});


await test('bench1028+stalls +5min: old still untranslated; r13 0 untranslated & no slot beyond timeout', async () => {
  assert.equal(autoAlignsAfterTranslate, false, 'stall bench must use the click-owned production contract');
  // Serial-heavy + stalls: old holdAlign throughput stays below 144 over +5min; r13 voids content slots.
  const alignMsFor = (id) => bench1028AlignMsSerialHeavy(id, { stallIds: BENCH1028_STALL_IDS });

  const old = await runCold(true, { alignMsFor, postReadMs: POST_READ_MS, stopWhenAllTranslated: false });
  const neu = await runCold(false, { alignMsFor, postReadMs: POST_READ_MS, stopWhenAllTranslated: false });

  const evidence = {
    scenario: 'cold paced read + bench-1028 latency + stall ids {5,12,20} + 5min after end-of-read',
    ALIGN_TIMEOUT_MS,
    old4006809: {
      endOfRead: { translated: old.endRead.translated, untranslated: N - old.endRead.translated, slots: old.slotsAtEnd },
      plus5min: { translated: old.final.translated, untranslated: N - old.final.translated, slots: old.slotsAtFinal },
    },
    r13: {
      endOfRead: { translated: neu.endRead.translated, untranslated: N - neu.endRead.translated, slots: neu.slotsAtEnd },
      plus5min: { translated: neu.final.translated, untranslated: N - neu.final.translated, slots: neu.slotsAtFinal },
    },
  };
  const slotOut = writeEvidence(SLOT_EVIDENCE_PATH, JSON.stringify(evidence, null, 2));
  console.log('SLOT_OCCUPANCY_EVIDENCE', slotOut);
  console.log('SLOT_OCCUPANCY_NUMBERS', JSON.stringify({
    oldEnd: old.endRead.translated,
    oldPlus5: old.final.translated,
    oldUntranslatedPlus5: N - old.final.translated,
    oldSlotsBeyondTimeout: old.slotsAtFinal.slotsHeldBeyondTimeout.length,
    newEnd: neu.endRead.translated,
    newPlus5: neu.final.translated,
    newUntranslatedPlus5: N - neu.final.translated,
    newSlotsBeyondTimeout: neu.slotsAtFinal.slotsHeldBeyondTimeout.length,
    newAlignInflight: neu.slotsAtFinal.alignInflightActive,
    oldTimeoutEvents: old.slotsAtFinal.timeoutEvents?.length,
    newTimeoutEvents: neu.slotsAtFinal.timeoutEvents?.length,
  }));

  // Old: paragraphs still untranslated 5 min after end of read
  assert.ok(
    old.final.translated < N,
    `old must still have untranslated after +5min (got ${old.final.translated}/${N})`,
  );
  assert.ok(N - old.final.translated >= 1, 'old leaves ≥1 untranslated after +5min');

  // r13: 0 untranslated; no align slot held beyond ALIGN_TIMEOUT_MS
  assert.equal(neu.final.translated, N, `r13 must reach 0 untranslated after +5min (got ${neu.final.translated})`);
  assert.equal(neu.endRead.translated, N, 'r13 already 144/144 at end-of-read (void path)');
  assert.equal(neu.slotsAtFinal.slotsHeldBeyondTimeout.length, 0,
    `r13 must not hold align slots beyond ${ALIGN_TIMEOUT_MS}ms: ${JSON.stringify(neu.slotsAtFinal.slotsHeldBeyondTimeout)}`);
  // In-flight aligns within the 35s window are OK; none may exceed it.
  for (const u of neu.slotsAtFinal.unsettledAlign || []) {
    if (u.started && u.waitingOn !== 'timeout_backoff') {
      assert.ok((u.attemptAge ?? u.age) <= ALIGN_TIMEOUT_MS + 50,
        `r13 unsettled align id=${u.id} attemptAge=${u.attemptAge} exceeds timeout`);
    }
  }
  assert.equal(neu.h.rateStats().alignHttpStarts, 0, 'read-only path starts no align attempts or timeouts');
  assert.ok(
    (old.slotsAtFinal.timeoutEvents || []).length >= 1,
    'old path also fires 35s timeout on stalls (product AbortSignal.timeout) but content slots stay hold-gated',
  );
});

await test('product bg: stalled align fetch aborts at 35s and releases alignInflight', async () => {
  // Models Magpie/upstream never-returning; AbortSignal.timeout(ALIGN_TIMEOUT_MS) must abort.
  const h = harness({ latency: (p) => (p.translation !== undefined ? 600000 : 50) }); // translate fast; align hangs until timeout
  h.ctx.AbortSignal = {
    any: AbortSignal.any,
    timeout: (ms) => {
      const controller = new AbortController();
      h.ctx.setTimeout(() => controller.abort(new DOMException('deadline', 'TimeoutError')), ms);
      return controller.signal;
    },
  };
  vm.runInContext(`settings=async()=>({proxyUrl:'http://127.0.0.1:8787',excludedHosts:[]});dictionary=async()=>({});persistDoc=async()=>{};docFor=async t=>docs.get(t);chrome.runtime.sendMessage=async()=>{};chrome.tabs.sendMessage=async()=>{};chrome.sidePanel={setOptions:async()=>{},open:async()=>{}};`, h.ctx);
  const sender = { tab: { id: 1 }, frameId: 0, url: 'https://fixture.test/article' };
  // Visible paragraphs translate first; explicit word clicks enqueue the stalled aligns.
  const jobs = [0, 1, 2].map((i) => h.send({
    type: 'PARAGRAPH_REQUEST', docId: 'stall', paragraphId: 's' + i, hash: 'h' + i,
    paragraph: '中文测试段落内容足够长用于对齐。' + i, priority: 'visible',
  }, sender));
  await h.advance(500); // translates finish (50ms latency)
  assert.equal(vm.runInContext('alignInflight', h.ctx), 0, 'translate-only path has no align in flight');
  for (const i of [0, 1, 2]) {
    await h.send({ type: 'WORD_CLICK', docId: 'stall', paragraphId: 's' + i, token: { w: '中', i: 0 } }, sender);
  }
  await h.advance(500); // aligns dequeue
  const midInf = vm.runInContext('alignInflight', h.ctx);
  assert.ok(midInf >= 1, `align started (inflight=${midInf})`);
  await h.advance(20000); // still inside first 35s window
  const before = vm.runInContext('alignInflight', h.ctx);
  assert.ok(before >= 1, 'align still held before timeout');
  // Exhaust the initial request plus one retry: 35s +1s +35s per clicked paragraph.
  await h.advance(200000);
  await h.drain(jobs.map((j) => j.catch(() => null)));
  const after = vm.runInContext('alignInflight', h.ctx);
  const alignCalls = h.calls.filter((c) => c.payload.translation !== undefined);
  const aborted = alignCalls.filter((c) => c.aborted).length;
  console.log('BG_STALL_TIMEOUT', JSON.stringify({ midInf, before, after, aborted, alignCalls: alignCalls.length }));
  assert.equal(after, 0, `alignInflight must be 0 after timeouts (got ${after}; before35s≈${before})`);
  assert.ok(aborted >= 1, 'stalled align fetch must be aborted by ALIGN_TIMEOUT_MS');
});


if (failures) process.exitCode = 1;
