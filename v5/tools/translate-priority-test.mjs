// Mock d3b rhythm with realistic latency: translate must finish for all admitted
// paragraphs before any align starts; align never shares translate slots/quota.
import assert from 'node:assert/strict';
import { harness } from './scheduler-test.mjs';

const N = 144;
const TRANSLATE_MS = 3000;
const ALIGN_MS = 3000;
const SCROLL_DT = 2500;
const VISIBLE = 3;
const PREFETCH = 5;

// --- Unit: while translates pending, zero align fetches ---
{
  const h = harness({
    latency: (payload) => (payload.translation !== undefined ? ALIGN_MS : TRANSLATE_MS),
  });
  const translates = Array.from({ length: 40 }, (_, i) =>
    h.enqueue('background', `段${i}`, 1, { docId: 'd', paragraphId: `t${i}` }, { kind: 'translate' }));
  const aligns = Array.from({ length: 10 }, (_, i) =>
    h.enqueue('visible', `段${i}`, 1, { docId: 'd', paragraphId: `a${i}` }, { kind: 'align', translation: 'Early.' }));
  await h.flush();
  assert.equal(h.calls.filter((c) => c.payload.translation !== undefined).length, 0, 'no align while translates queued/inflight');
  await h.drain([...translates, ...aligns]);
  const kinds = h.calls.map((c) => (c.payload.translation !== undefined ? 'align' : 'translate'));
  const firstAlign = kinds.indexOf('align');
  const lastTranslate = kinds.lastIndexOf('translate');
  assert.ok(firstAlign > lastTranslate, `all translates before any align (lastT=${lastTranslate}, firstA=${firstAlign})`);
  const alignCalls = h.calls.filter((c) => c.payload.translation !== undefined);
  const flightAt = (t) => alignCalls.filter((c) => c.at <= t && t < c.at + ALIGN_MS).length;
  const maxAlignFlight = Math.max(0, ...alignCalls.flatMap((c) => [flightAt(c.at), flightAt(c.at + ALIGN_MS - 1)]));
  assert.ok(maxAlignFlight <= 2, `align max concurrency ${maxAlignFlight}`);
  console.log(`PASS unit: ${h.calls.length} calls, lastTranslate@${lastTranslate}, firstAlign@${firstAlign}, maxAlignFlight=${maxAlignFlight}`);
}

// --- Mock d3b: viewport moves — paragraphs get visible priority as they scroll through ---
{
  const h = harness({
    latency: (payload) => (payload.translation !== undefined ? ALIGN_MS : TRANSLATE_MS),
  });
  const translateJobs = [];
  const alignJobs = [];
  let admitted = 0;
  const t0 = h.now;
  const pendingBg = []; // paragraphIds admitted as background, awaiting viewport

  while (admitted < N || pendingBg.length) {
    // Promote those entering the viewport this step
    const toPromote = pendingBg.splice(0, VISIBLE);
    for (const id of toPromote) {
      await h.send({ type: 'PRIORITY_PROMOTE', docId: 'tea', paragraphId: `p${id}`, hash: 'h' });
      alignJobs.push(h.enqueue('visible', `茶段落${id}`, 1, { docId: 'tea', paragraphId: `align${id}` }, { kind: 'align', translation: `En ${id}` }));
    }
    // Admit next screenful
    if (admitted < N) {
      const batch = Math.min(VISIBLE + PREFETCH, N - admitted);
      for (let i = 0; i < batch; i++) {
        const id = admitted + i;
        const priority = i < VISIBLE ? 'visible' : 'background';
        translateJobs.push(h.enqueue(priority, `茶段落${id}`, 1, { docId: 'tea', paragraphId: `p${id}`, hash: 'h' }, { kind: 'translate' }));
        if (priority === 'visible') {
          alignJobs.push(h.enqueue('visible', `茶段落${id}`, 1, { docId: 'tea', paragraphId: `align${id}` }, { kind: 'align', translation: `En ${id}` }));
        } else {
          pendingBg.push(id);
        }
      }
      admitted += batch;
    }
    await h.advance(SCROLL_DT);
    if (admitted >= N && pendingBg.length === 0) break;
    // safety: after all admitted, keep promoting leftovers
    if (admitted >= N && pendingBg.length && translateJobs.length >= N) {
      // continue promoting each step
    }
  }
  await h.advance(60000);
  await h.drain([...translateJobs, ...alignJobs]);

  const translateCalls = h.calls.filter((c) => c.payload.translation === undefined);
  const alignCalls = h.calls.filter((c) => c.payload.translation !== undefined);
  assert.equal(translateCalls.length, N, `all ${N} translates requested`);
  const timeToAllTranslate = translateCalls[translateCalls.length - 1].at - t0;
  const nthTranslateAt = translateCalls[N - 1].at;
  const earlyAligns = alignCalls.filter((c) => c.at < nthTranslateAt);
  assert.equal(earlyAligns.length, 0, `align started before translate #${N}: ${earlyAligns.length}`);
  // With visible promotion through the article, translate uses the 28/min lane — well under 10min.
  assert.ok(timeToAllTranslate <= 480000, `time-to-144 ${timeToAllTranslate}ms exceeds 8min`);
  console.log(JSON.stringify({
    pass: true,
    n: N,
    translateRequests: translateCalls.length,
    alignRequests: alignCalls.length,
    timeTo144Ms: timeToAllTranslate,
    firstAlignAt: alignCalls[0]?.at - t0,
    lastTranslateAt: nthTranslateAt - t0,
    ordering: 'all_translates_before_any_align',
  }));
  console.log(`PASS mock-d3b: time-to-144=${timeToAllTranslate}ms translates=${translateCalls.length} aligns=${alignCalls.length}`);
}
