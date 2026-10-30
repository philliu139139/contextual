// Align timeout after promote/cancel must retry or recover (stuck 「还没好」 otherwise).
// Case A/B fail on pre-fix HEAD; Case C is the round-B control that already retries.
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {harness} from './scheduler-test.mjs';

let failures = 0;
async function test(name, fn) {
  try {
    await fn();
    console.log('PASS ' + name);
  } catch (e) {
    failures++;
    console.error('FAIL ' + name + ': ' + e.message);
  }
}

// Case A: promote a member of an in-flight multi-align pack, then jump-cancel demotes+rejects
// the promoted single; pack timeout hits `if(job.promotedCopy)return` with no solo /v1/align.
await test('viewport promote does not duplicate a background align pack; jump cancels it', async () => {
  const h = harness({
    latency: (p) => (String(p.paragraph || '').includes('\n') ? 8000 : 1),
    mode: (p) => (String(p.paragraph || '').includes('\n') ? 'timeout' : 'ok'),
  });
  const jobs = Array.from({ length: 3 }, (_, i) =>
    h
      .enqueue('background', '段落' + i, 1, { docId: 'd', paragraphId: String(i), hash: 'h' }, { kind: 'align' })
      .then((v) => ({ ok: true, v }), (e) => ({ ok: false, code: e.code }))
  );
  await h.advance(151);
  await h.send({ type: 'PRIORITY_PROMOTE', docId: 'd', paragraphId: '1', hash: 'h' });
  await h.send({ type: 'PREFETCH_CANCEL', keepParagraphs: [] });
  await h.send({ type: 'PREFETCH_CANCEL', keepParagraphs: [] });
  for (let i = 0; i < 10; i++) await h.advance(2000);
  const results = await Promise.all(jobs);
  assert.equal(h.calls.length,2,'viewport promotion does not clone an align pack');
  assert.equal(results[1].code,'cancelled','unclicked background align is cancelled with its pack');
});

// Case B: cancelled align through completeAlignment must not stick at translated/还没好.
await test('completeAlignment cancelled: must not stay translated/还没好 without a follow-up align', async () => {
  const h = harness({ latency: 1 });
  const partials = [];
  vm.runInContext(
    `settings=async()=>({proxyUrl:'http://127.0.0.1:8787',excludedHosts:[]});dictionary=async()=>({});persistDoc=async()=>{};docFor=async t=>docs.get(t);chrome.runtime.sendMessage=async()=>{};`,
    h.ctx
  );
  h.ctx.chrome.tabs = {
    sendMessage: async (_, m) => partials.push(m),
    onRemoved: { addListener() {} },
    onUpdated: { addListener() {} },
  };
  h.ctx.chrome.sidePanel = { setOptions: async () => {}, open: async () => {} };
  h.ctx.fetch = async (url) => {
    if (String(url).includes('/translate')) return { ok: true, status: 200, json: async () => ({ translation: ' Tea. ' }) };
    throw Object.assign(new Error('cancelled'), { code: 'cancelled' });
  };
  const sender = { tab: { id: 1 }, frameId: 0, url: 'https://fixture.test/tea' };
  const [reply] = await h.drain([
    h.send(
      { type: 'PARAGRAPH_REQUEST', docId: 'doc', paragraphId: 'p', hash: 'h', paragraph: '茶水、茶粉', priority: 'visible' },
      sender
    ),
  ]);
  assert.equal(reply.data.status, 'translated', 'visible translate must not auto-align');
  assert.equal(vm.runInContext('deferredParagraphs.size', h.ctx), 1);
  await h.send({ type: 'WORD_CLICK', docId: 'doc', paragraphId: 'p', token: { w: '茶', i: 0 } }, sender);
  await h.advance(2000);
  const para = vm.runInContext('docs.get(1).paragraphs.p', h.ctx);
  const deferred = vm.runInContext('deferredParagraphs.size', h.ctx);
  const alignedOk = partials.some((p) => p.type === 'PARAGRAPH_ALIGNED' && p.status === 'ok');
  const alignedTerminal = partials.some(
    (p) => p.type === 'PARAGRAPH_ALIGNED' && (p.status === 'error' || p.status === 'offline')
  );
  assert.ok(
    alignedOk || alignedTerminal || (para.status !== 'translated' && para.alignmentReady === true),
    `cancelled align must leave a terminal state or retry; got status=${para.status} alignmentReady=${para.alignmentReady} deferred=${deferred} partials=${JSON.stringify(partials.map((p) => ({ t: p.type, s: p.status })))} reply=${reply.data.status}`
  );
});

// Case C (control): plain visible align timeout without promote/cancel still retries (round-B path).
await test('control: visible align TimeoutError retries at least once (round-B path)', async () => {
  const h = harness({ latency: 1, mode: (_, n) => (n === 1 ? 'timeout' : 'ok') });
  const [result] = await h.drain([h.enqueue('visible', '茶水、茶粉', 1, { docId: 'd', paragraphId: 'p', hash: 'h' }, { kind: 'align' })]);
  assert.ok(result.translation);
  assert.equal(h.calls.length, 2, 'first timeout must re-enqueue one solo retry');
});

if (failures) {
  console.error(`\n${failures} failing case(s)`);
  process.exitCode = 1;
} else {
  console.log('\nPASS align-timeout-noretry: promote/cancel recovers; cancelled re-drives; round-B retry intact');
}
