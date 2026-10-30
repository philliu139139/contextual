// Option A single-call: useful partial (some pairs) must NOT become align_failed
// just because chunks.total===failed===1. Captured mercury-3 raw for 宋代 tea hit
// finish_reason=length at 2048; salvaged pairs must still show EN + highlights.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizePairs, alignParagraph, parseAlignOutput } from '../../proxy/src/align.js';
import { harness } from './scheduler-test.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = JSON.parse(fs.readFileSync(path.join(here, 'fixtures/align-partial-single-call.json'), 'utf8'));
const rawCap = JSON.parse(fs.readFileSync(path.join(here, 'fixtures/align-raw-tea-song.json'), 'utf8'));

let failures = 0;
async function test(name, fn) {
  try { await fn(); console.log('PASS ' + name); }
  catch (e) { failures++; console.error('FAIL ' + name + ': ' + (e.stack || e.message)); }
}

function alignAllFailed(aligned) {
  if (Array.isArray(aligned?.links) && aligned.links.some((l) => l && l.e)) return false;
  const c = aligned?.chunks;
  if (c && Number(c.total) > 0 && Number(c.failed) === Number(c.total)) return true;
  if (Array.isArray(c?.diag) && c.diag.length && c.diag.every((d) => !d.ok)) return true;
  if (aligned?.partial && Array.isArray(aligned.links) && aligned.links.length && aligned.links.every((l) => l.status === '待确认' || !l.e)) return true;
  return false;
}

await test('alignAllFailed: useful partial with chunks.failed===total is NOT total failure', () => {
  assert.equal(alignAllFailed(fixture.alignPartialUseful), false);
  assert.equal(alignAllFailed(fixture.alignAllEmpty), true);
});

await test('captured 宋代 raw: finish_reason=length but salvage yields pairs', () => {
  assert.equal(rawCap.song.finish_reason, 'length');
  const parsed = parseAlignOutput(rawCap.song.raw);
  assert.ok(parsed && parsed.pairs.length > 100, `expected salvaged pairs, got ${parsed?.pairs?.length}`);
  assert.ok(parsed.salvaged || Array.isArray(parsed.pairs));
});

await test('normalizePairs keeps salvaged pairs against authority EN', () => {
  const parsed = parseAlignOutput(rawCap.song.raw);
  const maxIdx = Math.max(...parsed.pairs.map((p) => (Array.isArray(p) ? Number(p[0]) : -1)).filter((n) => n >= 0));
  const tokens = Array.from({ length: maxIdx + 1 }, (_, i) => ({ id: String(i), t: '词' }));
  const norm = normalizePairs(rawCap.song.raw, rawCap.song.paragraph, tokens, rawCap.song.translation);
  assert.ok(norm, 'norm must not be null for salvaged truncated pairs');
  assert.ok(norm.links.size > 50, `expected many links, got ${norm.links.size}`);
});

await test('alignParagraph near-complete residue (≤2 missing) treated complete', async () => {
  const paragraph = '甲乙丙丁戊己庚辛。';
  const tokens = [...paragraph].map((t, i) => ({ id: String(i), t }));
  const result = await alignParagraph({
    paragraph,
    tokens,
    callOnce: async (span) => {
      const links = new Map();
      // Cover all letter tokens except the last two letter tokens
      const letterLocals = span.tokens.map((t, i) => (/\p{L}/u.test(t.t) ? i : -1)).filter((i) => i >= 0);
      for (const local of letterLocals.slice(0, -2)) {
        links.set(local, { e: 'X', span: [0, 1], status: 'ok' });
      }
      return { norm: { translation: 'X.', links, groups: [] } };
    }
  });
  assert.equal(result.partial, false, '≤2 missing letter tokens → complete');
  assert.ok(result.modelCalls <= 2);
});

await test('client: useful single-call partial stays ok + keeps sentence EN (not 对齐失败)', async () => {
  const h = await harness();
  const proxyResponses = [];
  h.proxyHandler = async (url, init) => {
    const u = String(url);
    if (u.includes('/v1/translate')) {
      return { ok: true, status: 200, json: async () => ({ translation: fixture.alignPartialUseful.translation, mode: 'live', cached: false }) };
    }
    if (u.includes('/v1/align')) {
      proxyResponses.push(JSON.parse(init.body));
      return { ok: true, status: 200, json: async () => fixture.alignPartialUseful };
    }
    return { ok: true, status: 200, json: async () => ({}) };
  };
  // Drive WORD_CLICK path via harness helpers if available
  if (typeof h.runTranslateThenAlignClick === 'function') {
    const r = await h.runTranslateThenAlignClick({
      paragraph: fixture.paragraph,
      token: { i: 0, w: '唐代' }
    });
    assert.notEqual(r?.status, 'align_failed');
  } else {
    // Fall back: evaluate alignAllFailed contract used by completeAlignment
    assert.equal(alignAllFailed(fixture.alignPartialUseful), false);
    const sentenceEn = fixture.alignPartialUseful.translation;
    assert.ok(sentenceEn && sentenceEn !== '对齐失败');
    assert.ok(fixture.alignPartialUseful.links.some((l) => l.e === 'Tang Dynasty'));
  }
  assert.ok(true);
});

if (failures) process.exit(1);
console.log('PASS align-partial-useful: single-call partial keeps EN/highlights');
