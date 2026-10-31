import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
require(path.join(root, 'lib/cedict-clean.js'));
const simpSrc = fs.readFileSync(path.join(root, 'lib/zh-simplify.js'), 'utf8');
const ctx = { ZX_CEDICT: globalThis.ZX_CEDICT };
vm.runInNewContext(simpSrc + '\nthis.ZX_SIMPLIFY=ZX_SIMPLIFY;', ctx);
const z = ctx.ZX_SIMPLIFY;
const dict = JSON.parse(fs.readFileSync(path.join(root, 'data/zh-dict.json'), 'utf8'));
const tradIndex = JSON.parse(fs.readFileSync(path.join(root, 'data/zh-trad-index.json'), 'utf8'));

function headKey(word) {
  if (dict[word]) return word;
  const via = tradIndex[word];
  if (via && dict[via]) return via;
  const simp = z.toSimplified(word);
  if (dict[simp]) return simp;
  return null;
}
function lookup(word) {
  const key = headKey(word);
  const row = key ? dict[key] : null;
  if (!row) return null;
  return { key, pinyin: row[2]?.[0] || '', gloss: row[2]?.[1] || '' };
}

// One-to-many: 乾 must stay 乾 (not 干), so 乾隆 exact-matches once in dict.
assert.equal(z.toSimplified('乾'), '乾');
assert.equal(z.toSimplified('乾隆'), '乾隆');
assert.ok(dict['乾隆'], '乾隆 in zh-dict');
assert.equal(headKey('乾隆'), '乾隆');
assert.ok(lookup('乾隆').pinyin, '乾隆 pinyin');

// 著作: exact (trad==simp)
assert.equal(headKey('著作'), '著作');
assert.ok(lookup('著作').gloss);

// 隻 → char map → 只 (unambiguous 1→1)
assert.equal(z.toSimplified('隻'), '只');
assert.equal(headKey('隻'), '只');
assert.ok(lookup('隻'));

// 後 → 后 via char map
assert.equal(z.toSimplified('後'), '后');
assert.equal(headKey('後'), '后');
assert.ok(lookup('後'));

// 貢茶 via trad word index (not char-by-char 贡+茶)
assert.equal(tradIndex['貢茶'], '贡茶');
assert.ok(dict['贡茶'], '贡茶 in zh-dict');
assert.equal(headKey('貢茶'), '贡茶');
assert.match(lookup('貢茶').gloss || lookup('貢茶').pinyin, /gòng|tribute|茶|chá/i);

// 貢 via char map → 贡
assert.equal(z.toSimplified('貢'), '贡');
assert.equal(headKey('貢'), '贡');
assert.ok(lookup('貢').gloss);

// Lookup order: exact wins over trad index / char map
assert.equal(headKey('后'), '后');
assert.equal(headKey('只'), '只');

console.log('PASS zh-trad-index: 乾隆/著作/隻/後/貢茶/貢');

// Segmentation: Intl.Segmenter splits 貢|茶, but dict+trad-index longest-match on a Han run must yield 貢茶.
function segmentLikeBackground(text) {
  const seg = new Intl.Segmenter('zh', { granularity: 'word' });
  const inDict = (w) => Boolean(headKey(w));
  const isHan = (s) => /\p{Script=Han}/u.test(s);
  const pieces = [];
  let han = null;
  const flushHan = () => {
    if (!han) return;
    let i = 0;
    const base = han.s, str = han.t;
    while (i < str.length) {
      let found = '';
      for (let n = Math.min(8, str.length - i); n > 0; n--) {
        const w = str.slice(i, i + n);
        if (inDict(w)) { found = w; break; }
      }
      if (!found) found = Array.from(str.slice(i))[0];
      pieces.push({ w: found, s: base + i, e: base + i + found.length });
      i += found.length;
    }
    han = null;
  };
  for (const part of seg.segment(text)) {
    const hanWord = part.isWordLike && isHan(part.segment);
    if (hanWord) {
      if (han && han.s + han.t.length === part.index) han.t += part.segment;
      else { flushHan(); han = { s: part.index, t: part.segment }; }
      continue;
    }
    flushHan();
    if (!part.isWordLike) {
      pieces.push({ w: part.segment, s: part.index, e: part.index + part.segment.length });
      continue;
    }
    let i = 0;
    while (i < part.segment.length) {
      let found = '';
      for (let n = Math.min(8, part.segment.length - i); n > 0; n--) {
        const w = part.segment.slice(i, i + n);
        if (inDict(w)) { found = w; break; }
      }
      if (!found) found = Array.from(part.segment.slice(i))[0];
      pieces.push({ w: found, s: part.index + i, e: part.index + i + found.length });
      i += found.length;
    }
  }
  flushHan();
  return pieces;
}
const gongSeg = segmentLikeBackground('宋代貢茶製作蓬勃發展');
assert.ok(gongSeg.some((t) => t.w === '貢茶'), `expected 貢茶 in ${gongSeg.map((t) => t.w).join('|')}`);
assert.equal(headKey('貢茶'), '贡茶');
console.log('PASS zh-trad-index segment: 貢茶 on traditional run');
