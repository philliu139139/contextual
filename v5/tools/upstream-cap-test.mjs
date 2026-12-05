// Upstream daily_cap: zero auto-retries, explicit message, never 待确认.
// Upstream rate_limit: exactly one extra round, then failure UI + 重试.
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {harness} from './scheduler-test.mjs';

let failures = 0;
async function test(name, fn) {
  try { await fn(); console.log('PASS ' + name); }
  catch (e) { failures++; console.error('FAIL ' + name + ': ' + e.message); }
}

function setup(handler) {
  const h = harness({latency: 1});
  const partials = [];
  vm.runInContext(
    `settings=async()=>({proxyUrl:'http://127.0.0.1:8787',excludedHosts:[]});dictionary=async()=>({});persistDoc=async()=>{};docFor=async t=>docs.get(t);chrome.runtime.sendMessage=async()=>{};console.warn=()=>{};chrome.sidePanel={setOptions:async()=>{},open:async()=>{}};chrome.runtime.getPlatformInfo=async()=>({});`,
    h.ctx
  );
  h.ctx.chrome.tabs = {
    sendMessage: async (_t, m) => partials.push(m),
    onRemoved: { addListener() {} },
    onUpdated: { addListener() {} },
  };
  h.ctx.fetch = async (url, init) => {
    const payload = JSON.parse(init.body);
    h.calls.push({ at: h.now, payload, url: String(url), aborted: false });
    return handler(String(url), payload, h.calls.length);
  };
  return { h, partials, sender: { tab: { id: 1 }, frameId: 0, url: 'https://fixture.test/article' } };
}

await test('daily_cap: zero retries, message shown, never 待确认', async () => {
  let translates = 0;
  const { h, partials, sender } = setup((url) => {
    if (url.endsWith('/translate')) {
      translates++;
      return {
        ok: false,
        status: 429,
        headers: { get: (k) => (String(k).toLowerCase() === 'retry-after' ? '3600' : null) },
        json: async () => ({ code: 'daily_cap', message: '今日公共免费额度已用完', resetAt: '2099-01-01T00:00:00.000Z' }),
      };
    }
    throw new Error('align must not run after daily_cap on translate');
  });
  const [reply] = await h.drain([
    h.send({ type: 'PARAGRAPH_REQUEST', docId: 'doc', paragraphId: 'p', hash: 'h', paragraph: '茶水、茶粉', priority: 'visible' }, sender),
  ]);
  await h.advance(5000);
  assert.equal(translates, 1, 'daily_cap must not auto-retry translate');
  assert.equal(h.calls.filter((c) => String(c.url).endsWith('/align')).length, 0);
  assert.equal(reply.data.status, 'error');
  assert.equal(reply.data.error.code, 'daily_cap');
  assert.equal(reply.data.error.message, "Today's free AI quota is used up. Resets at 00:00 UTC.");
  assert.notEqual(reply.data.translation, '待确认');
  assert.ok(!String(reply.data.translation || '').includes('待确认'));
  const para = vm.runInContext('docs.get(1).paragraphs.p', h.ctx);
  assert.equal(para.status, 'error');
  assert.equal(para.error.code, 'daily_cap');
  assert.equal(para.error.message, "Today's free AI quota is used up. Resets at 00:00 UTC.");
});

await test('rate_limit: exactly one extra round then failure', async () => {
  let translates = 0;
  const { h, sender } = setup((url) => {
    if (url.endsWith('/translate')) {
      translates++;
      return {
        ok: false,
        status: 429,
        headers: { get: (k) => (String(k).toLowerCase() === 'retry-after' ? '1' : null) },
        json: async () => ({ code: 'rate_limit', message: '请求较多，请稍后重试' }),
      };
    }
    throw new Error('unexpected ' + url);
  });
  // First attempt returns waiting (retryAttempt 0); content requestParagraph would wait and retry.
  // Exercise background processParagraph directly via two PARAGRAPH_REQUESTs with retryAttempt.
  const first = await h.drain([
    h.send({ type: 'PARAGRAPH_REQUEST', docId: 'doc', paragraphId: 'p', hash: 'h', paragraph: '茶水、茶粉', priority: 'visible', retryAttempt: 0 }, sender),
  ]);
  assert.equal(first[0].data.status, 'waiting', 'first rate_limit schedules one waiting retry');
  assert.equal(translates, 1);
  const second = await h.drain([
    h.send({ type: 'PARAGRAPH_REQUEST', docId: 'doc', paragraphId: 'p', hash: 'h', paragraph: '茶水、茶粉', priority: 'visible', retryAttempt: 1 }, sender),
  ]);
  assert.equal(translates, 2, 'exactly one extra translate round');
  assert.equal(second[0].data.status, 'error');
  assert.equal(second[0].data.error.code, 'rate_limit');
  assert.match(second[0].data.error.message, /Too many requests|try again/i);
  assert.notEqual(second[0].data.translation, '待确认');
  // A third attempt must not be issued by our contract in this test; we only sent two.
  assert.equal(translates, 2);
});

await test('align upstream rate_limit: one redrive then failure, not 还没好', async () => {
  let aligns = 0;
  const { h, partials, sender } = setup((url, payload) => {
    if (url.endsWith('/translate')) {
      return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ translation: 'Tea.' }) };
    }
    if (url.endsWith('/align')) {
      aligns++;
      return {
        ok: false,
        status: 429,
        headers: { get: (k) => (String(k).toLowerCase() === 'retry-after' ? '1' : null) },
        json: async () => ({ code: 'rate_limit', message: '请求较多，请稍后重试' }),
      };
    }
    throw new Error('unexpected ' + url);
  });
  await h.drain([
    h.send({ type: 'PARAGRAPH_REQUEST', docId: 'doc', paragraphId: 'p', hash: 'h', paragraph: '茶水、茶粉', priority: 'visible' }, sender),
  ]);
  assert.equal(aligns,0,'visible translation does not auto-align');
  await h.send({type:'WORD_CLICK',docId:'doc',paragraphId:'p',token:{w:'茶',i:0}},sender);
  // Clicked align fails → upstreamRedrives schedules one more after pause.
  await h.advance(65000);
  assert.ok(aligns >= 1 && aligns <= 2, `align calls bounded to one extra round, got ${aligns}`);
  // Force enough time for the single redrive to complete.
  await h.advance(65000);
  assert.equal(aligns, 2, 'exactly one automatic redrive after rate_limit');
  const para = vm.runInContext('docs.get(1).paragraphs.p', h.ctx);
  assert.equal(para.status, 'error');
  assert.equal(para.error.code, 'rate_limit');
  assert.notEqual(para.error.message, 'Not ready yet');
  assert.ok(partials.some((m) => m.type === 'PARAGRAPH_ALIGNED' && m.status === 'error'));
  await h.send({ type: 'WORD_CLICK', docId: 'doc', paragraphId: 'p', token: { w: '茶', i: 0 } }, sender);
  assert.notEqual(vm.runInContext('docs.get(1).lastWord.sentenceEn', h.ctx), 'Not ready yet');
});

if (failures) {
  console.error(`\n${failures} failing case(s)`);
  process.exitCode = 1;
} else {
  console.log('\nPASS upstream-cap: daily_cap zero-retry, rate_limit one extra round');
}
