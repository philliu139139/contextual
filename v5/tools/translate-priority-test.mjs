// Mock d3b rhythm with realistic latency: translate must finish for all admitted
// paragraphs before any align starts; align never shares translate slots/quota.
// r12: at end-of-read (PageDown every 2.5s, ~39 presses) every paragraph must
// already have a translation (align may lag). Prefetch batches up to 3/1200.
// Align uses completeAlignment-style retry on {deferred:true} (alignmentTight),
// so after drain 144/144 are aligned; stop-on-one-screen aligns all visible in 30s.
import assert from 'node:assert/strict';
import { harness } from './scheduler-test.mjs';

const N = 144;
const TRANSLATE_MS = 3000;
const ALIGN_MS = 3000;
const SCROLL_DT = 2500;
const VISIBLE = 3;
const PREFETCH = 5;
const PRESSES = 39; // ~39 PageDowns to references on the tea article
const END_READ_MS = PRESSES * SCROLL_DT; // 97500
const VISIBLE_ALIGN_BUDGET_MS = 30000;

function isAlign(payload) {
  return payload.translation !== undefined;
}
function isTranslate(payload) {
  return payload.translation === undefined;
}
function translateParagraphCount(call) {
  if (Array.isArray(call.payload.paragraphs)) return call.payload.paragraphs.length;
  return 1;
}

/** Pump harness until every promise settles (including {deferred:true}). */
async function settle(h, jobs) {
  const results = new Array(jobs.length);
  const pending = jobs.map((p, i) => p.then((v) => { results[i] = { ok: true, v }; }, (e) => { results[i] = { ok: false, e }; }));
  let done = false;
  Promise.all(pending).then(() => { done = true; }, () => { done = true; });
  for (let i = 0; !done && i < 100000; i++) await h.tick();
  assert.ok(done, 'jobs settle');
  await Promise.all(pending);
  return results;
}

/**
 * completeAlignment equivalent: when alignViaScheduler returns {deferred:true}
 * (alignmentTight), wait 1s of harness time and re-enqueue until success.
 * `started` holds first-attempt {args, promise}; single owner advances the clock.
 */
async function finishAlignsWithRetry(h, started, { maxWallMs = 600000 } = {}) {
  const tStart = h.now;
  const done = new Array(started.length).fill(false);
  let inflight = started.map((s, i) => ({ i, args: s.args, p: s.promise }));
  while (done.some((d) => !d)) {
    assert.ok(h.now - tStart <= maxWallMs, `align retry exceeded ${maxWallMs}ms (done ${done.filter(Boolean).length}/${started.length})`);
    const batch = inflight;
    inflight = [];
    const settled = await settle(h, batch.map((x) => x.p));
    for (let k = 0; k < batch.length; k++) {
      const { i, args } = batch[k];
      const row = settled[k];
      assert.ok(row.ok, `align ${i} failed: ${row.e}`);
      if (row.v?.deferred) inflight.push({ i, args, p: null });
      else done[i] = true;
    }
    if (!inflight.length) break;
    await h.advance(1000);
    inflight = inflight.map(({ i, args }) => ({ i, args, p: h.enqueue(...args) }));
  }
  return { aligned: done.filter(Boolean).length, elapsedMs: h.now - tStart };
}

function enqueueAlign(h, started, ...args) {
  started.push({ args, promise: h.enqueue(...args) });
}

// --- Unit: viewport align may pass background prefetch, but not visible translation ---
{
  const h = harness({
    latency: (payload) => (isAlign(payload) ? ALIGN_MS : TRANSLATE_MS),
  });
  const translates = Array.from({ length: 40 }, (_, i) =>
    h.enqueue('background', `段${i}`, 1, { docId: 'd', paragraphId: `t${i}` }, { kind: 'translate' }));
  const aligns = Array.from({ length: 10 }, (_, i) =>
    h.enqueue('visible', `段${i}`, 1, { docId: 'd', paragraphId: `a${i}` }, { kind: 'align', translation: 'Early.' }));
  await h.advance(500);
  assert.ok(h.calls.some((c) => isAlign(c.payload)), 'viewport align is not starved by sustained prefetch');
  const visibleTranslate = h.enqueue('visible', '可见翻译', 1, { docId: 'd', paragraphId: 'visible' }, { kind: 'translate' });
  const visibleAlign = h.enqueue('visible', '可见对齐', 1, { docId: 'd', paragraphId: 'visible-align' }, { kind: 'align', translation: 'Visible.' });
  await h.advance(3000);
  assert.ok(h.calls.some((c) => c.payload.paragraph === '【1】可见翻译'), 'visible translate starts first');
  assert.equal(h.calls.some((c) => c.payload.paragraph === '可见对齐'), false, 'visible translation keeps align gate');
  await h.drain([...translates, ...aligns, visibleTranslate, visibleAlign]);
  const kinds = h.calls.map((c) => (isAlign(c.payload) ? 'align' : 'translate'));
  const firstAlign = kinds.indexOf('align');
  const lastTranslate = kinds.lastIndexOf('translate');
  const alignCalls = h.calls.filter((c) => isAlign(c.payload));
  const flightAt = (t) => alignCalls.filter((c) => c.at <= t && t < c.at + ALIGN_MS).length;
  const maxAlignFlight = Math.max(0, ...alignCalls.flatMap((c) => [flightAt(c.at), flightAt(c.at + ALIGN_MS - 1)]));
  assert.ok(maxAlignFlight <= 2, `align max concurrency ${maxAlignFlight}`);
  const batchCalls = h.calls.filter((c) => Array.isArray(c.payload.paragraphs));
  assert.ok(batchCalls.length >= 1, 'background translate should batch');
  assert.ok(batchCalls.every((c) => c.payload.paragraphs.length <= 3), 'batch size <=3');
  console.log(`PASS unit: ${h.calls.length} calls, lastTranslate@${lastTranslate}, firstAlign@${firstAlign}, maxAlignFlight=${maxAlignFlight}, batches=${batchCalls.length}`);
}

// --- Stop on one screen: all visible paragraphs aligned within 30s ---
{
  const h = harness({
    latency: (payload) => (isAlign(payload) ? ALIGN_MS : TRANSLATE_MS),
  });
  const translateJobs = [];
  const started = [];
  const batch = Math.min(VISIBLE + PREFETCH, N);
  for (let i = 0; i < batch; i++) {
    const id = i;
    const priority = i < VISIBLE ? 'visible' : 'background';
    const text = `茶段落${id}内容略。`;
    translateJobs.push(h.enqueue(priority, text, 1, { docId: 'tea', paragraphId: `p${id}`, hash: 'h' }, { kind: 'translate' }));
    if (priority === 'visible') {
      enqueueAlign(h, started, 'visible', text, 1, { docId: 'tea', paragraphId: `align${id}` }, { kind: 'align', translation: `En ${id}` });
    }
  }
  const stopAt = h.now;
  const translateDrain = h.drain(translateJobs);
  const alignResult = await finishAlignsWithRetry(h, started, { maxWallMs: VISIBLE_ALIGN_BUDGET_MS });
  await translateDrain;
  const elapsed = h.now - stopAt;
  assert.equal(alignResult.aligned, VISIBLE, `visible aligned ${alignResult.aligned}/${VISIBLE}`);
  assert.ok(elapsed <= VISIBLE_ALIGN_BUDGET_MS, `visible align wall ${elapsed}ms > ${VISIBLE_ALIGN_BUDGET_MS}ms`);
  const alignHttp = h.calls.filter((c) => isAlign(c.payload)).length;
  console.log(JSON.stringify({
    pass: true,
    scenario: 'visible-30s',
    visible: VISIBLE,
    aligned: alignResult.aligned,
    elapsedMs: elapsed,
    alignHttp,
  }));
  console.log(`PASS visible-30s: ${alignResult.aligned}/${VISIBLE} aligned in ${elapsed}ms (alignHTTP=${alignHttp})`);
}

// --- Mock d3b: viewport moves — 144/144 translated by end-of-read; 144/144 aligned after drain ---
{
  const h = harness({
    latency: (payload) => (isAlign(payload) ? ALIGN_MS : TRANSLATE_MS),
  });
  const translateJobs = [];
  const translateDoneAt = new Map(); // paragraphId -> sim time when translate resolved
  const started = [];
  let admitted = 0;
  const t0 = h.now;
  const pendingBg = [];

  const track = (id, promise) => {
    promise.then(() => { translateDoneAt.set(id, h.now); }, () => {});
    return promise;
  };

  // Simulate ~39 PageDowns (d3b rhythm). Keep promoting/admitting during the presses,
  // then sit at END_READ_MS — that instant is "读完", and every paragraph must be translated.
  // Align jobs are enqueued during the scroll (like completeAlignment after visible translate)
  // so translatePending gating applies; deferred ones retry after end-of-read.
  for (let press = 0; press < PRESSES; press++) {
    const toPromote = pendingBg.splice(0, VISIBLE);
    for (const id of toPromote) {
      await h.send({ type: 'PRIORITY_PROMOTE', docId: 'tea', paragraphId: `p${id}`, hash: 'h' });
      enqueueAlign(h, started, 'visible', `茶段落${id}`, 1, { docId: 'tea', paragraphId: `align${id}` }, { kind: 'align', translation: `En ${id}` });
    }
    if (admitted < N) {
      const batch = Math.min(VISIBLE + PREFETCH, N - admitted);
      for (let i = 0; i < batch; i++) {
        const id = admitted + i;
        const priority = i < VISIBLE ? 'visible' : 'background';
        const text = `茶段落${id}内容略。`;
        translateJobs.push(track(`p${id}`, h.enqueue(priority, text, 1, { docId: 'tea', paragraphId: `p${id}`, hash: 'h' }, { kind: 'translate' })));
        if (priority === 'visible') {
          enqueueAlign(h, started, 'visible', text, 1, { docId: 'tea', paragraphId: `align${id}` }, { kind: 'align', translation: `En ${id}` });
        } else {
          pendingBg.push(id);
        }
      }
      admitted += batch;
    } else {
      // After the article is fully admitted, keep promoting leftovers each press.
      while (pendingBg.length && toPromote.length < VISIBLE) {/* already spliced */}
    }
    await h.advance(SCROLL_DT);
  }
  // Drain any remaining pending promotions instantly at the bottom (references).
  while (pendingBg.length) {
    const id = pendingBg.shift();
    await h.send({ type: 'PRIORITY_PROMOTE', docId: 'tea', paragraphId: `p${id}`, hash: 'h' });
  }
  // Snap to exact end-of-read clock if presses ran short/long, letting the scheduler keep working.
  if (h.now - t0 < END_READ_MS) await h.advance(END_READ_MS - (h.now - t0));
  const endReadAt = h.now;
  const elapsedToEndRead = endReadAt - t0;
  const doneAtEnd = [...translateDoneAt.keys()].length;
  const missing = [];
  for (let i = 0; i < N; i++) if (!translateDoneAt.has(`p${i}`)) missing.push(i);
  assert.equal(admitted, N, `admitted ${admitted}`);
  assert.equal(missing.length, 0, `end-of-read ${elapsedToEndRead}ms: ${doneAtEnd}/${N} translated; missing e.g. ${missing.slice(0, 8)}`);
  assert.equal(started.length, N, `align targets ${started.length}`);

  const alignHttpAtEndRead = h.calls.filter((c) => isAlign(c.payload)).length;
  await h.drain(translateJobs);
  const { aligned, elapsedMs: alignCatchUpMs } = await finishAlignsWithRetry(h, started);
  assert.equal(aligned, N, `after drain aligned ${aligned}/${N}`);

  const translateCalls = h.calls.filter((c) => isTranslate(c.payload));
  const alignCalls = h.calls.filter((c) => isAlign(c.payload));
  const paragraphStarts = translateCalls.reduce((n, c) => n + translateParagraphCount(c), 0);
  assert.ok(paragraphStarts >= N, `covered ${paragraphStarts} paragraph-slots via ${translateCalls.length} HTTP translates`);
  const batchCalls = translateCalls.filter((c) => Array.isArray(c.payload.paragraphs));
  assert.equal(alignCalls.length, N, `align HTTP should be 1:1 with paragraphs in mock (no chunking); got ${alignCalls.length}`);

  const translateHttp = translateCalls.length;
  const alignHttp = alignCalls.length;
  const kvWriteEstimate = translateHttp * 3 + alignHttp * 3;
  // Catch-up is measured from end-of-read (finishAlignsWithRetry starts after), but some
  // aligns already ran during the scroll; report wall from end-read to all-aligned.
  const lastAlignDoneAt = Math.max(...alignCalls.map((c) => c.at + ALIGN_MS));
  const timeToFullAlignAfterEndRead = Math.max(0, lastAlignDoneAt - endReadAt);

  const report = {
    pass: true,
    n: N,
    endReadMs: elapsedToEndRead,
    translatedAtEndRead: doneAtEnd,
    alignHttpAtEndRead,
    alignHttpAfterDrain: alignHttp,
    alignCatchUpMs,
    timeToFullAlignAfterEndReadMs: timeToFullAlignAfterEndRead,
    alignedAfterDrain: aligned,
    translateHttpRequests: translateHttp,
    translateParagraphSlots: paragraphStarts,
    translateBatches: batchCalls.length,
    alignRequests: alignHttp,
    kvWritesColdEstimate: kvWriteEstimate,
    targetEndReadMs: END_READ_MS,
  };
  console.log(JSON.stringify(report));
  console.log(`PASS mock-d3b: end-of-read ${elapsedToEndRead}ms ${doneAtEnd}/${N} translated; after drain align=${alignHttp} (${aligned}/${N}) fullAlignAfterEndRead=${timeToFullAlignAfterEndRead}ms kv~${kvWriteEstimate}`);
}
