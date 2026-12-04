/**
 * TDD failing-first reproduction test for r5 HTTP 400 invalid_request on /v1/translate.
 * Validation functions below are copied verbatim (read-only) from proxy/src/index.js:
 *   - validAlignInput (lines 339-352)
 *   - validTranslateBatch (lines 524-537)
 *   - handleTranslate request gate (lines 661-674)
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { harness } from './streaming-integ-harness.mjs';
import sentencePairs from '../lib/sentence-pairs.js';

globalThis.fetch = async () => {
  throw new Error('Network guard: no unstubbed fetch allowed');
};

const LOCAL = 'http://127.0.0.1:8787';
const DICT = JSON.parse(fs.readFileSync(new URL('../data/zh-dict.json', import.meta.url), 'utf8'));
const REPRO = JSON.parse(fs.readFileSync(new URL('./fixtures/r4-wiki-tea-repro.json', import.meta.url), 'utf8'));
const WIKI_TRIM_HTML = fs.readFileSync(new URL('./fixtures/zh-wiki-tea-trim.html', import.meta.url), 'utf8');

// Verbatim validation rules from proxy/src/index.js (read-only reference)
function validAlignInput(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return false;
  if (typeof data.paragraph !== 'string' || data.paragraph.length < 1 || data.paragraph.length > 1200) return false;
  if (!Array.isArray(data.tokens) || data.tokens.length < 1 || data.tokens.length > 1200) return false;
  if (typeof data.lang !== 'string' || data.lang.length > 24 || typeof data.target !== 'string' || data.target.length > 24) return false;
  if (data.translation !== undefined && (typeof data.translation !== 'string' || data.translation.length > 12000)) return false;
  const ids = new Set();
  return data.tokens.every((token) => {
    if (!token || typeof token.id !== 'string' || !/^[\w:-]{1,64}$/u.test(token.id) || ids.has(token.id)) return false;
    if (typeof token.t !== 'string' || !token.t || token.t.length > 64 || !data.paragraph.includes(token.t)) return false;
    ids.add(token.id);
    return true;
  });
}

function validTranslateBatch(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return false;
  if (typeof input.lang !== 'string' || input.lang.length > 24 || typeof input.target !== 'string' || input.target.length > 24) return false;
  if (!Array.isArray(input.paragraphs) || input.paragraphs.length < 1 || input.paragraphs.length > 3) return false;
  let total = 0;
  for (const p of input.paragraphs) {
    if (typeof p !== 'string' || p.length < 1 || p.length > 1200) return false;
    total += p.length;
  }
  if (total < 1 || total > 1200) return false;
  if (input.paragraph !== undefined) return false;
  if (input.tokens !== undefined) return false;
  return true;
}

function diagnoseTranslateRequest(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, status: 400, code: 'invalid_request', reason: 'not_object' };
  }
  const batch = Array.isArray(input.paragraphs);
  if (batch) {
    if (!validTranslateBatch(input)) {
      const total = Array.isArray(input.paragraphs)
        ? input.paragraphs.reduce((acc, p) => acc + (typeof p === 'string' ? p.length : 0), 0)
        : -1;
      return { ok: false, status: 400, code: 'invalid_request', reason: `validTranslateBatch(count=${input.paragraphs?.length}, total=${total})` };
    }
    return { ok: true, status: 200 };
  }
  if (
    typeof input.paragraph !== 'string' ||
    input.paragraph.length < 1 ||
    input.paragraph.length > 1200 ||
    typeof input.lang !== 'string' ||
    input.lang.length > 24 ||
    typeof input.target !== 'string' ||
    input.target.length > 24 ||
    (input.tokens !== undefined && !validAlignInput(input))
  ) {
    let reason = 'paragraph_or_lang';
    if (typeof input.paragraph === 'string' && input.paragraph.length > 1200) {
      reason = `paragraph_too_long(${input.paragraph.length})`;
    } else if (input.tokens !== undefined) {
      if (!Array.isArray(input.tokens) || input.tokens.length < 1 || input.tokens.length > 1200) {
        reason = `tokens_array_len(${input.tokens?.length})`;
      } else {
        const bad = input.tokens.find(
          (t) => !t || typeof t.t !== 'string' || !t.t || t.t.length > 64 || !input.paragraph.includes(t.t)
        );
        reason = bad
          ? `bad_token(id=${JSON.stringify(bad.id)},t=${JSON.stringify(bad.t)},len=${bad.t?.length})`
          : 'bad_token_id_or_other';
      }
    }
    return { ok: false, status: 400, code: 'invalid_request', reason };
  }
  return { ok: true, status: 200 };
}

const json = (value, status = 200) =>
  new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });

function setupWorkerSim() {
  const h = harness();
  const calls = [];
  h.chrome.storage.local.get = async (defaults) => ({
    ...defaults,
    installId: 'test',
    proxyUrl: LOCAL,
    qaTraceEnabled: false,
  });
  h.context.dictRef = DICT;
  h.run('dictionary=async()=>dictRef;');
  h.context.fetch = async (url, init = {}) => {
    const u = String(url);
    const body = init.body ? JSON.parse(init.body) : null;
    if (u === LOCAL + '/v1/translate') {
      const diag = diagnoseTranslateRequest(body);
      calls.push({ url: u, body, diag });
      if (!diag.ok) {
        return json({ error: { code: 'invalid_request', message: '翻译请求格式无效' } }, 400);
      }
      if (Array.isArray(body.paragraphs)) {
        return json({
          translations: body.paragraphs.map((p) =>
            p.replace(/【(\d+)】([^【]+)/g, '【$1】EN($2). ')
          ),
          mode: 'live',
          provider: 'mock',
          cachedFlags: body.paragraphs.map(() => false),
        });
      }
      const tr = body.paragraph.replace(/【(\d+)】([^【]+)/g, '【$1】EN($2). ');
      return json({ translation: tr, mode: 'live', provider: 'mock', cached: false });
    }
    if (u === LOCAL + '/v1/align') {
      const alignOk = validAlignInput(body);
      calls.push({ url: u, body, diag: { ok: alignOk, status: alignOk ? 200 : 400 } });
      if (!alignOk) {
        return json({ error: { code: 'invalid_request', message: '对齐请求格式无效' } }, 400);
      }
      return json({
        links: body.tokens
          .filter((t) => /\p{Script=Han}/u.test(t.t))
          .slice(0, 5)
          .map((t, idx) => ({ t: t.id, e: `word${idx}`, span: [0, 5], status: 'ok' })),
        groups: [],
        partial: false,
      });
    }
    throw new Error('Network guard: unstubbed URL ' + u);
  };
  return { ...h, calls };
}

function extractWikiParagraphs(html) {
  return [...html.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/g)].map((m) =>
    m[1].replace(/<[^>]+>/g, '')
  );
}

let passes = 0;
let failures = 0;

async function test(name, fn) {
  try {
    await fn();
    passes++;
    console.log('PASS', name);
  } catch (err) {
    failures++;
    console.error('FAIL', name, err.message);
  }
}

await test('1. zh-wiki-tea-trim.html all 10 <p> blocks (including trailing \\n) pass Worker /v1/translate validation and keep 【n】 markers', async () => {
  const h = setupWorkerSim();
  const blocks = extractWikiParagraphs(WIKI_TRIM_HTML);
  assert.equal(blocks.length, 10);
  const results = [];
  for (let i = 0; i < blocks.length; i++) {
    const p = blocks[i];
    const work = h.send({
      type: 'PARAGRAPH_REQUEST',
      docId: 'wiki-trim',
      paragraphId: `p-${i}`,
      hash: `h-${i}`,
      paragraph: p,
      priority: 'visible',
    });
    await h.advance(300);
    results.push((await work).data);
  }
  const tCalls = h.calls.filter((c) => c.url.endsWith('/v1/translate'));
  assert.equal(tCalls.length, 10);
  const rejected = tCalls
    .map((c, idx) => ({ idx, diag: c.diag }))
    .filter((x) => !x.diag.ok);
  assert.equal(
    rejected.length,
    0,
    `Worker rejected ${rejected.length}/10 blocks: ${JSON.stringify(rejected)}`
  );
  for (let i = 0; i < blocks.length; i++) {
    assert.equal(results[i].status, 'translated', `p-${i} status`);
    const sent = tCalls[i].body.paragraph;
    const expectedCount = sentencePairs.splitZh(blocks[i]).length;
    for (let n = 1; n <= expectedCount; n++) {
      assert.ok(sent.includes(`【${n}】`), `p-${i} missing marker 【${n}】`);
    }
  }
});

await test('2. single-sentence (zhCount=1) block with trailing \\n passes Worker /v1/translate validation with 【1】', async () => {
  const h = setupWorkerSim();
  const raw = '茶食品是用茶葉、茶水、茶粉为原料加工的风味独特的食品。\n';
  assert.equal(sentencePairs.splitZh(raw).length, 1);
  const work = h.send({
    type: 'PARAGRAPH_REQUEST',
    docId: 'single-nl',
    paragraphId: 's1',
    hash: 'h-s1',
    paragraph: raw,
    priority: 'visible',
  });
  await h.advance(300);
  const res = (await work).data;
  const tCalls = h.calls.filter((c) => c.url.endsWith('/v1/translate'));
  assert.equal(tCalls.length, 1);
  assert.equal(tCalls[0].diag.ok, true, `Worker rejected single sentence: ${tCalls[0].diag.reason}`);
  assert.ok(tCalls[0].body.paragraph.startsWith('【1】'));
  assert.equal(res.status, 'translated');
});

await test('3. r4-wiki-tea-repro.json with real DOM trailing \\n and inter-sentence space passes Worker validation and retains markers', async () => {
  const h = setupWorkerSim();
  const paraA = REPRO.paragraphA.zh.replace('。”[11]此处的荼', '。”[11] 此处的荼') + '\n';
  const paraB = REPRO.paragraphB.zh + '\n';
  const spaceOnly = '茶叶最早起源于中国。 这是第二句。';
  const padOnly = '  茶叶最早起源于中国。第二句。  ';
  for (const [id, raw, expectedN] of [
    ['paraA', paraA, 5],
    ['paraB', paraB, 1],
    ['spaceOnly', spaceOnly, 2],
    ['padOnly', padOnly, 2],
  ]) {
    const work = h.send({
      type: 'PARAGRAPH_REQUEST',
      docId: 'repro-dom',
      paragraphId: id,
      hash: `h-${id}`,
      paragraph: raw,
      priority: 'visible',
    });
    await h.advance(300);
    const res = (await work).data;
    assert.equal(res.status, 'translated', `${id} status`);
    const call = h.calls.filter((c) => c.url.endsWith('/v1/translate')).at(-1);
    assert.equal(call.diag.ok, true, `${id} rejected: ${call.diag.reason}`);
    assert.ok(Array.isArray(call.body.tokens) && call.body.tokens.some((t) => t.t === '茶' || t.t === '茶叶'), `${id} should retain valid tokens`);
    for (let n = 1; n <= expectedN; n++) {
      assert.ok(call.body.paragraph.includes(`【${n}】`), `${id} missing 【${n}】`);
    }
  }
});

await test('4. >64-char ASCII protectedRun token passes Worker /v1/translate validation (never sends token.t.length > 64 or empty tokens: [])', async () => {
  const h = setupWorkerSim();
  const longToken = 'x'.repeat(70);
  const cases = [
    { id: 'mixed', text: `请查看标识 ${longToken} 的茶叶说明。` },
    { id: 'only-long', text: longToken },
  ];
  for (const c of cases) {
    const work = h.send({
      type: 'PARAGRAPH_REQUEST',
      docId: 'long-tok',
      paragraphId: c.id,
      hash: `h-${c.id}`,
      paragraph: c.text,
      priority: 'visible',
    });
    await h.advance(300);
    const res = (await work).data;
    const call = h.calls.filter((x) => x.url.endsWith('/v1/translate')).at(-1);
    assert.equal(call.diag.ok, true, `${c.id} rejected: ${call.diag.reason}`);
    assert.equal(res.status, 'translated', `${c.id} status`);
  }
});

await test('5. background batch packing measures stamped length so 3 paragraphs (raw 1195 <= 1200, stamped 1222 > 1200) pass validTranslateBatch', async () => {
  const h = setupWorkerSim();
  const make3Sent = (len) => {
    const s1 = '第一句茶叶介绍' + '茶'.repeat(120) + '。';
    const s2 = '第二句饮茶历史' + '叶'.repeat(120) + '。';
    const rem = len - s1.length - s2.length - 1;
    const s3 = '茶'.repeat(rem) + '。';
    return s1 + s2 + s3;
  };
  const p1 = make3Sent(400);
  const p2 = make3Sent(400);
  const p3 = make3Sent(395);
  assert.equal(p1.length + p2.length + p3.length, 1195);
  assert.ok(sentencePairs.stampZh(p1).length + sentencePairs.stampZh(p2).length + sentencePairs.stampZh(p3).length > 1200);

  const works = [
    h.send({ type: 'PARAGRAPH_REQUEST', docId: 'batch-cap', paragraphId: 'b1', hash: 'hb1', paragraph: p1, priority: 'background' }),
    h.send({ type: 'PARAGRAPH_REQUEST', docId: 'batch-cap', paragraphId: 'b2', hash: 'hb2', paragraph: p2, priority: 'background' }),
    h.send({ type: 'PARAGRAPH_REQUEST', docId: 'batch-cap', paragraphId: 'b3', hash: 'hb3', paragraph: p3, priority: 'background' }),
  ];
  await h.advance(1000);
  const results = (await Promise.all(works)).map((r) => r.data);
  const tCalls = h.calls.filter((c) => c.url.endsWith('/v1/translate'));
  assert.ok(tCalls.length >= 2, 'must split into >=2 requests when stamped total exceeds 1200');
  for (const c of tCalls) {
    assert.equal(c.diag.ok, true, `batch call rejected: ${c.diag.reason}`);
  }
  for (const r of results) {
    assert.equal(r.status, 'translated');
  }
});

await test('6. near-1200-char single paragraph (raw <= 1200, stamped > 1200) chunks safely <= 1200, passes validation, and retains all 【n】 markers', async () => {
  const h = setupWorkerSim();
  // 10 sentences * 119 chars = 1190 raw chars; stamped = 1221 > 1200
  const tenSent = Array.from({ length: 10 }, (_, i) => `第${i}句` + '茶'.repeat(115) + '。').join('');
  assert.equal(tenSent.length, 1190);
  assert.ok(sentencePairs.stampZh(tenSent).length > 1200);

  const w1 = h.send({
    type: 'PARAGRAPH_REQUEST',
    docId: 'near-1200',
    paragraphId: 'multi10',
    hash: 'h-m10',
    paragraph: tenSent,
    priority: 'visible',
  });
  await h.advance(1000);
  const r1 = (await w1).data;
  const calls1 = h.calls.filter((c) => c.url.endsWith('/v1/translate'));
  assert.ok(calls1.length >= 2, 'near-1200 multi-sentence should split into <=1200 chunks');
  for (const c of calls1) {
    assert.equal(c.diag.ok, true, `chunk rejected: ${c.diag.reason}`);
    assert.ok(c.body.paragraph.length <= 1200);
  }
  assert.equal(r1.status, 'translated');
  const paired = sentencePairs.pairByMarkers(tenSent, r1.translation);
  assert.equal(paired.ok, true, `expected all 10 markers preserved, got fallbackReason=${paired.fallbackReason}`);
  assert.equal(paired.pairs.length, 10);

  // Single 1200-char sentence with comma: raw <= 1200, stamped = 1203 > 1200
  const single1200 = '茶'.repeat(599) + '，' + '叶'.repeat(599) + '。';
  assert.equal(single1200.length, 1200);
  const beforeCount = h.calls.length;
  const w2 = h.send({
    type: 'PARAGRAPH_REQUEST',
    docId: 'near-1200',
    paragraphId: 'single1200',
    hash: 'h-s1200',
    paragraph: single1200,
    priority: 'visible',
  });
  await h.advance(1000);
  const r2 = (await w2).data;
  const calls2 = h.calls.slice(beforeCount).filter((c) => c.url.endsWith('/v1/translate'));
  for (const c of calls2) {
    assert.equal(c.diag.ok, true, `1200-char single sentence rejected: ${c.diag.reason}`);
    assert.ok(c.body.paragraph.length <= 1200);
  }
  assert.ok(calls2[0].body.paragraph.includes('【1】'));
  assert.equal(r2.status, 'translated');
});

await test('7. click WORD_CLICK /v1/align retains full unstamped paragraph and full tokens', async () => {
  const h = setupWorkerSim();
  const raw = '茶叶最早起源于中国。\n这是第二句。\n';
  const w = h.send({
    type: 'PARAGRAPH_REQUEST',
    docId: 'align-intact',
    paragraphId: 'a1',
    hash: 'h-a1',
    paragraph: raw,
    priority: 'visible',
  });
  await h.advance(300);
  const tRes = (await w).data;
  assert.equal(tRes.status, 'translated');

  const clickRes = await h.send({
    type: 'WORD_CLICK',
    docId: 'align-intact',
    paragraphId: 'a1',
    hash: 'h-a1',
    paragraph: raw,
    token: { w: '茶', i: 0, s: 0, e: 1 },
  });
  await h.advance(500);
  assert.equal(clickRes.ok, true);

  const aCalls = h.calls.filter((c) => c.url.endsWith('/v1/align'));
  assert.equal(aCalls.length, 1);
  assert.equal(aCalls[0].diag.ok, true);
  assert.equal(aCalls[0].body.paragraph.includes('【1】'), false, '/v1/align paragraph must stay unstamped');
  assert.ok(aCalls[0].body.tokens.some((t) => t.t === '茶' || t.t === '茶叶'));
  assert.equal(h.run('docs.get(1).paragraphs.a1.status'), 'ok');
});

console.log(`SUMMARY passes=${passes} failures=${failures}`);
if (failures > 0) process.exit(1);
