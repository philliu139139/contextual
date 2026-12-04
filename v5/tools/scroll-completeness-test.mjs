// d3b fast-scroll completeness: every admitted eligible paragraph must eventually be requested.
// Reproduces the 0f47f50 drain find() dead-end: waiting jobs above/far from the viewport are
// skipped with no timer wake, so they stay 排队中 forever after a PageDown/PageUp rhythm.
import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const source = fs.readFileSync(new URL('../content.js', import.meta.url), 'utf8');
// function drain() sits at column 0 in content.js (no leading space).
const drainSrc = source.slice(source.indexOf('function drain()'), source.indexOf(' const queuePart='));
const inViewSrc = source.match(/ const inView=el=>.*?;\};/)[0];

const N = 145;
const VIEW = 600;
const PARA_H = 45;
const VIS_LAT = 12000; // slow translation only; completeness does not wait for alignment
const BG_LAT = 2000;
const SCROLL_STEP = Math.floor(VIEW * 0.9);
const SCROLL_DT = 2500;

function setup() {
  let now = 0, seq = 0, running = 0, runningBackground = 0;
  const requested = [], timers = new Map();
  const waiting = [], queued = new Set(), processed = new Set();
  const traces = [];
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
    waiting,
    queued,
    processed,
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
    process(el, _part, priority) {
      requested.push({ id: el.id, priority, at: now });
      el._status = '翻译中…';
      const lat = priority === 'visible' ? VIS_LAT : BG_LAT;
      return new Promise((resolve) => {
        const id = ++seq;
        timers.set(id, {
          at: now + lat,
          f: () => {
            el._status = 'done';
            processed.add(el);
            queued.delete(el);
            resolve('ok');
          },
        });
      });
    },
  });
  vm.runInContext(inViewSrc + ' const workEl=job=>job?.el||job;' + drainSrc, ctx);

  const enqueue = (el) => {
    if (queued.has(el) || processed.has(el)) return;
    queued.add(el);
    el._status = '排队中…';
    waiting.push(el);
  };
  const setScroll = (y) => {
    for (const el of els) el.top = el.id * PARA_H - y;
  };
  const admit = () => {
    for (const el of els) {
      const r = el.getBoundingClientRect();
      if (r.bottom > 0 && r.top < VIEW * 2) enqueue(el);
    }
  };
  const flush = async () => {
    for (let i = 0; i < 50; i++) await Promise.resolve();
  };
  const tick = async () => {
    await flush();
    if (!timers.size) return;
    now = Math.min(...[...timers.values()].map((t) => t.at));
    for (const [id, t] of [...timers]) {
      if (t.at <= now) {
        timers.delete(id);
        t.f();
      }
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
  const jobState = (el) => {
    ctx._el = el;
    const visible = vm.runInContext('inView(_el)', ctx);
    const r = el.getBoundingClientRect();
    const rank = visible ? 0 : r.top >= VIEW ? 1 : 2;
    const selectable = !!(visible || (rank === 1 && r.top < VIEW * 2) || !el.isConnected);
    return {
      id: el.id,
      status: el._status,
      queued: queued.has(el),
      processed: processed.has(el),
      inWaiting: waiting.some((j) => (j.el || j) === el),
      top: Math.round(r.top),
      visible,
      rank,
      selectable,
    };
  };
  const snapshot = (label) => {
    const stuck = els.filter((e) => e._status === '排队中…').map(jobState);
    const snap = {
      label,
      now,
      requested: requested.length,
      running,
      runningBackground,
      waiting: waiting.length,
      stuckCount: stuck.length,
      stuckUnselectable: stuck.filter((s) => !s.selectable).length,
      sampleStuck: stuck.filter((s) => !s.selectable).slice(0, 5),
    };
    traces.push(snap);
    return snap;
  };

  return {
    els,
    requested,
    traces,
    get now() { return now; },
    get waiting() { return waiting; },
    snapshot,
    jobState,
    async runD3b() {
      let y = 0;
      setScroll(y);
      admit();
      drain();
      while (y < N * PARA_H - VIEW) {
        y = Math.min(y + SCROLL_STEP, N * PARA_H - VIEW);
        setScroll(y);
        admit();
        drain();
        await advance(SCROLL_DT);
        drain();
      }
      snapshot('bottom');
      await advance(60000);
      drain();
      snapshot('bottom60');
      while (y > 0) {
        y = Math.max(y - SCROLL_STEP, 0);
        setScroll(y);
        admit();
        drain();
        await advance(SCROLL_DT);
        drain();
      }
      snapshot('top');
      await advance(30000);
      drain();
      for (let i = 0; i < 3000 && timers.size; i++) await tick();
      drain();
      return snapshot('final');
    },
  };
}

let failures = 0;
async function test(name, fn) {
  try {
    await fn();
    console.log('PASS ' + name);
  } catch (e) {
    failures++;
    console.error('FAIL ' + name + ': ' + e.stack);
  }
}

await test('d3b fast scroll eventually requests every admitted paragraph', async () => {
  const h = setup();
  const final = await h.runD3b();
  const never = h.els.filter((e) => !h.requested.some((r) => r.id === e.id));
  // Evidence dump for the stuck state machine position (used when asserting failure on 00f55b4).
  if (never.length) {
    const sample = h.jobState(h.els[never[0].id]);
    console.error('STUCK_STATE_EVIDENCE', JSON.stringify({
      neverRequested: never.length,
      final,
      sample,
      bottom60: h.traces.find((t) => t.label === 'bottom60'),
      note: 'stuck jobs sit in waiting[] with status 排队中…; drain ranked.find skips rank=2 and far rank=1; no timer scheduled on !next break',
    }, null, 2));
  }
  assert.equal(never.length, 0, `expected all ${N} paragraphs requested, ${never.length} never requested: ${never.map((e) => e.id).slice(0, 40)}`);
  assert.equal(final.stuckCount, 0, 'no paragraph should remain 排队中…');
});

await test('admitted above-viewport waiting jobs are still drainable when idle', async () => {
  // Narrow unit: after jobs leave the selectable zone with empty running, drain must still move them.
  const sourceDrain = source.slice(source.indexOf('function drain()'), source.indexOf(' const queuePart='));
  const waiting = [], calls = [];
  let running = 0, runningBackground = 0;
  const el = {
    isConnected: true,
    top: -200,
    getBoundingClientRect() {
      return { width: 100, height: 40, top: this.top, bottom: this.top + 40 };
    },
  };
  const ctx = vm.createContext({
    waiting,
    document: { visibilityState: 'visible' },
    innerHeight: 600,
    stopped: false,
    get running() { return running; },
    set running(v) { running = v; },
    get runningBackground() { return runningBackground; },
    set runningBackground(v) { runningBackground = v; },
    excludedBlock: () => false,
    statusHost() {},
    partStatus() {},
    workEl: (job) => job.el || job,
    setTimeout: (f, ms) => { const id = ++seq; timers.set(id, { at: now + ms, f }); return id; },
    clearTimeout: (id) => timers.delete(id),
    process(target, _p, priority) {
      calls.push({ priority, top: target.top });
      return Promise.resolve('ok');
    },
  });
  vm.runInContext(inViewSrc + ' const workEl=job=>job?.el||job;' + sourceDrain, ctx);
  waiting.push(el);
  vm.runInContext('drain()', ctx);
  for (let i = 0; i < 20; i++) await Promise.resolve();
  assert.equal(calls.length, 1, 'idle drain must start an above-viewport admitted job as background');
  assert.equal(calls[0].priority, 'background');
});

if (failures) process.exitCode = 1;
