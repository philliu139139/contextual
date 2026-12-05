// Real background -> Worker handler -> whole-paragraph align with ≤1+1 model calls.
// Truncated first output is salvaged; one retry covers only the missing range.
import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';
import vm from 'node:vm';
import {fetchHandler} from '../../proxy/src/index.js';
import {ALIGN_PROMPT_V4, ALIGN_EXISTING_COMPACT} from '../../proxy/src/align.js';
import {harness} from './scheduler-test.mjs';

for (const phrase of ['不要 Markdown', 'i-j=p-q', '待确认']) assert.ok(ALIGN_PROMPT_V4.includes(phrase), phrase);
assert.ok(ALIGN_EXISTING_COMPACT.includes('"a":') && ALIGN_EXISTING_COMPACT.includes('i-j=p-q'), 'word-index compact prompt');
const h = harness({latency: 1}), http = [], calls = [];
const cache = new Map();
const paragraph = ['甲', '乙', '丙'].map((ch) => ch.repeat(100) + '。').join('');
const authority = 'Alpha. Beta. Gamma.';
let alignCalls = 0;
const env = {
  PROVIDER: 'workers-ai', LOCAL_DEV: '1', GLOBAL_NEURON_CAP: '8000',
  CACHE: {
    async get(key, type) { const value = cache.get(key); return value == null ? null : type === 'json' ? JSON.parse(value) : value; },
    async put(key, value) { cache.set(key, value); },
  },
  AI: { async run(_model, args) {
    const input = JSON.parse(args.messages[1].content);
    alignCalls++;
    calls.push({ attemptish: alignCalls, text: input.text, words: input.words, max_tokens: args.max_tokens });
    // First whole-paragraph call: truncated JSON after 甲 pairs only.
    if (alignCalls === 1) {
      return { response: '{"pairs":[[0,"Alpha"],[1,"Alpha"]' };
    }
    // Retry over missing range: emit index pairs for every letter token in the span.
    const words = String(input.words || '').split(' | ');
    const pairs = [];
    for (let i = 0; i < words.length; i++) {
      const w = words[i];
      if (!/[\p{L}\p{N}]/u.test(w)) continue;
      const en = {甲: 'Alpha', 乙: 'Beta', 丙: 'Gamma'}[w] || 'X';
      pairs.push([i, en]);
    }
    return { response: JSON.stringify({ pairs, groups: [] }), usage: { neurons: 1 } };
  }},
};
Object.assign(h.ctx, { crypto: webcrypto });
vm.runInContext(`
 settings=async()=>({proxyUrl:'http://127.0.0.1:8787',excludedHosts:[]});
 dictionary=async()=>({});persistDoc=async()=>{};docFor=async t=>docs.get(t);
 chrome.runtime.sendMessage=async()=>{};chrome.tabs.sendMessage=async()=>{};
 chrome.sidePanel={setOptions:async()=>{},open:async()=>{}};
`, h.ctx);
h.ctx.fetch = async (url, init) => {
  const body = JSON.parse(init.body); http.push({ url, body });
  if (url.endsWith('/translate')) return new Response(JSON.stringify({ translation: authority }));
  return fetchHandler(new Request(url, {
    ...init, headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:8787',
      'X-Install-Id': webcrypto.randomUUID(), 'X-Request-Id': webcrypto.randomUUID() },
  }), env);
};
const sender = { tab: { id: 1 }, frameId: 0, url: 'https://fixture.test/article' };
const reply = await h.send({ type: 'PARAGRAPH_REQUEST', docId: 'doc', paragraphId: 'long', hash: 'long',
  paragraph, priority: 'visible' }, sender);
assert.equal(reply.data.status, 'translated');
assert.equal(http.filter((e) => e.url.endsWith('/align')).length, 0);
const click = () => h.send({ type: 'WORD_CLICK', docId: 'doc', paragraphId: 'long', token: { w: '甲', i: 0 } }, sender);
await click();
const deadline = Date.now() + 5000;
while (!vm.runInContext('docs.get(1).paragraphs.long.alignmentReady', h.ctx) && Date.now() < deadline) {
  await new Promise((resolve) => setTimeout(resolve, 10));
  await h.flush();
}
assert.equal(vm.runInContext('docs.get(1).paragraphs.long.alignmentReady', h.ctx), true, 'alignment finishes before deadline');
assert.ok(paragraph.length >= 300);
assert.equal(http.filter((e) => e.url.endsWith('/align')).length, 1, 'Worker retries do not cause a second client HTTP request');
assert.ok(alignCalls <= 2, '≤1+1 model calls per click, got ' + alignCalls);
assert.equal(alignCalls, 2, 'truncated first call + one missing-range retry');
assert.ok(calls[1].text.length < calls[0].text.length || calls[1].text !== calls[0].text, 'retry covers a narrower or different span');
const aligned = vm.runInContext('docs.get(1).paragraphs.long', h.ctx);
assert.equal(aligned.status, 'ok');
assert.equal(aligned.translation, authority);
const kvAlign = [...cache.keys()].filter((k) => k.startsWith('align:'));
const kvChunk = [...cache.keys()].filter((k) => k.startsWith('chunk:'));
assert.equal(kvChunk.length, 0, 'no per-chunk KV writes');
assert.ok(kvAlign.length <= 1, 'at most one align: KV write');
await click();
await h.advance(1000);
assert.equal(http.filter((e) => e.url.endsWith('/align')).length, 1, 'ready paragraph reuses its result');
assert.equal(alignCalls, 2, 'ready click adds 0 model calls');
console.log('PASS align-click-chunk-recovery: ≥300 chars, click=1 HTTP, modelCalls≤2, KV align≤1 chunk=0');
