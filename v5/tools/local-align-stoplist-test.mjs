// Function-word stoplist: 的 and particles never appear in local-align links.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';

const root = { console, self: null, globalThis: null };
root.self = root;
root.globalThis = root;
const ctx = vm.createContext(root);
vm.runInContext(fs.readFileSync(new URL('../lib/wordmap.min.js', import.meta.url), 'utf8'), ctx);
vm.runInContext(fs.readFileSync(new URL('../lib/local-align.js', import.meta.url), 'utf8'), ctx);
const { align, FUNCTION_WORD_STOPLIST, isFunctionWord, DEFAULT_THRESHOLD } = ctx.ZX_LOCAL_ALIGN;

let failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('PASS', name); }
  catch (e) { failed++; console.log('FAIL', name, e.message); }
}

await test('stoplist includes 的 and common particles', () => {
  for (const w of ['的', '了', '着', '过', '地', '得', '之', '于', '和', '与', '及', '而', '也', '都', '就', '在', '把', '被', '对', '是', '吗', '呢', '吧', '啊']) {
    assert.equal(isFunctionWord(w), true, w);
    assert.ok(FUNCTION_WORD_STOPLIST.has(w), w);
  }
  assert.equal(isFunctionWord('茶'), false);
  assert.equal(DEFAULT_THRESHOLD, 1.4);
});

await test('的→of high-confidence prediction is filtered out of links', () => {
  // Reproduce the audit case: 的 often maps to "of" with conf ≥1.4.
  const tokens = [
    { id: '0', t: '人民' },
    { id: '1', t: '的' },
    { id: '2', t: '军队' },
  ];
  const lexicon = {
    人民: { gloss: 'the people' },
    的: { gloss: 'of' },
    军队: { gloss: 'army' },
  };
  const translation = "the people's army";
  const out = align({ tokens, translation, lexicon, threshold: 1.4 });
  assert.equal(out.local, true);
  assert.equal(out.status, 'ok');
  const linkedWords = out.links.map((l) => tokens.find((t) => t.id === l.t)?.t);
  assert.ok(!linkedWords.includes('的'), '的 must not appear in links: ' + JSON.stringify(out.links));
  for (const l of out.links) {
    const w = tokens.find((t) => t.id === l.t)?.t;
    assert.equal(isFunctionWord(w), false, 'linked function word ' + w);
  }
});

await test('stoplist words never linked even when they are the only high-conf hit', () => {
  const tokens = [{ id: '0', t: '的' }, { id: '1', t: '了' }];
  const lexicon = { 的: { gloss: 'of' }, 了: { gloss: 'completed action marker' } };
  const out = align({ tokens, translation: 'of completed', lexicon, threshold: 0 });
  assert.equal(out.links.length, 0);
});

process.exitCode = failed ? 1 : 0;
