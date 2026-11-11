import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import sentencePairs from '../lib/sentence-pairs.js';

const {
  splitZh,
  splitEn,
  pairSentences,
  stampZh,
  parseEnByMarkers,
  pairByMarkers,
} = sentencePairs;

const fixture = JSON.parse(
  fs.readFileSync(new URL('./fixtures/r4-wiki-tea-repro.json', import.meta.url), 'utf8')
);

let passes = 0;
let failures = 0;

async function test(name, fn) {
  try {
    await fn();
    passes++;
    console.log('PASS', name);
  } catch (err) {
    failures++;
    console.error('FAIL', name, err.stack || err);
  }
}

await test('A1.1: stampZh inserts 【n】 before each splitZh sentence without modifying text', () => {
  assert.equal(typeof stampZh, 'function', 'stampZh must be exported');

  const zhA = fixture.paragraphA.zh;
  const sentsA = splitZh(zhA);
  assert.equal(sentsA.length, 5);
  const stampedA = stampZh(zhA);
  assert.equal(
    stampedA,
    sentsA.map((s, idx) => `【${idx + 1}】${s}`).join('')
  );
  // Ensure no inner text modified (e.g. [11] stays attached to sentence 4)
  assert.ok(stampedA.includes('【4】今呼早采者为荼，晚取者为茗，一名荈，蜀人名之苦荼。”[11]【5】此处的荼'));

  const zhB = fixture.paragraphB.zh;
  const stampedB = stampZh(zhB);
  assert.equal(stampedB, `【1】${zhB}`);

  // Heading and list item walk existing splitZh rules (single sentence)
  assert.equal(
    stampZh('第一章：中国茶文化！为什么风靡全球？', { isHeading: true }),
    '【1】第一章：中国茶文化！为什么风靡全球？'
  );
  assert.equal(
    stampZh({ text: '2. 红茶：全发酵；汤红甜醇！', tag: 'li' }),
    '【1】2. 红茶：全发酵；汤红甜醇！'
  );
  assert.equal(stampZh('   '), '');
});

await test('A1.2: r4-wiki-tea-repro Paragraph A & B with matching markers succeed with pairOk/ok=true', () => {
  assert.equal(typeof parseEnByMarkers, 'function', 'parseEnByMarkers must be exported');
  assert.equal(typeof pairByMarkers, 'function', 'pairByMarkers must be exported');

  const zhA = fixture.paragraphA.zh;
  const stampedA = stampZh(zhA);
  const zhCountA = splitZh(zhA).length;
  assert.equal(zhCountA, 5);

  const markedEnA = [
    '【1】In pre-Qin and Han dynasty literature, tea had not yet become a standalone term, and its name was mostly expressed using the loanword 荼 ().',
    '【2】The *Erya: Shi Mu* records: "槚 (), Kǔ Tú."',
    '【3】Guo Pu comments: "The tree is small like a gardenia, its leaves appear in winter and can be boiled into a soup to drink.',
    '【4】Those harvested early are called Tú, those harvested late are called Míng, and one of its names is Chǔn (). The people of Shu call it Kǔ Tú." [11]',
    '【5】Here, 荼 is clearly pointing to the leaf of a woody plant that is "bitter in taste and can be boiled for drinking," matching the characteristics of herbal tea in later generations.',
  ].join(' ');

  const resA = pairByMarkers(zhA, markedEnA);
  assert.equal(resA.ok, true);
  assert.equal(resA.pairOk, true);
  assert.equal(resA.fallbackReason, null);
  assert.equal(resA.pairs.length, zhCountA);
  assert.equal(resA.pairs[0].zh, '在先秦两汉文献中，茶尚未成为独立字汇，其名多借荼表示。');
  assert.ok(resA.pairs[3].en.includes('Chǔn (). The people of Shu call it Kǔ Tú." [11]'));

  // Also verify passing stamped Chinese works cleanly without leaking 【n】 in pairs[i].zh
  const resAFromStamped = pairByMarkers(stampedA, markedEnA);
  assert.equal(resAFromStamped.ok, true);
  assert.equal(resAFromStamped.pairs.length, zhCountA);
  assert.equal(resAFromStamped.pairs[0].zh, resA.pairs[0].zh);

  // Paragraph B: 1 Chinese sentence vs 3 English sentences under 【1】
  const zhB = fixture.paragraphB.zh;
  const zhCountB = splitZh(zhB).length;
  assert.equal(zhCountB, 1);
  const markedEnB = `【1】${fixture.paragraphB.en}`;
  const resB = pairByMarkers(zhB, markedEnB);
  assert.equal(resB.ok, true);
  assert.equal(resB.pairOk, true);
  assert.equal(resB.fallbackReason, null);
  assert.equal(resB.pairs.length, zhCountB);
  assert.equal(resB.pairs[0].zh, zhB);
  assert.equal(resB.pairs[0].en, fixture.paragraphB.en);
});

await test('A1.3: parseEnByMarkers tolerates 【n】, 【 n 】, [Sn], [n] and ignores [11] when > expectedCount', () => {
  const en1 = '【 1 】 First (). [S2] Second [11] still here. [3] Third sentence.';
  const parsed1 = parseEnByMarkers(en1, 3);
  assert.deepEqual(parsed1, [
    'First ().',
    'Second [11] still here.',
    'Third sentence.',
  ]);

  // Citations [1] inside sentence do not break 【1】..【3】
  const en2 = '【1】Tea originated in China [1]. 【2】It spread globally [2]. 【3】People still drink it [11].';
  const parsed2 = parseEnByMarkers(en2, 3);
  assert.deepEqual(parsed2, [
    'Tea originated in China [1].',
    'It spread globally [2].',
    'People still drink it [11].',
  ]);
});

await test('A1.4: unmarked translation + requireMarkers returns markers_missing and falls back to whole paragraph', () => {
  const zhA = fixture.paragraphA.zh;
  const enA = fixture.paragraphA.en;
  const resA = pairByMarkers(zhA, enA, { requireMarkers: true });
  assert.equal(resA.ok, false);
  assert.equal(resA.pairOk, false);
  assert.equal(resA.fallbackReason, 'markers_missing');
  assert.deepEqual(resA.pairs, [{ zh: zhA, en: enA }]);

  const zhB = fixture.paragraphB.zh;
  const enB = fixture.paragraphB.en;
  const resB = pairByMarkers(zhB, enB, { requireMarkers: true });
  assert.equal(resB.ok, false);
  assert.equal(resB.pairOk, false);
  assert.equal(resB.fallbackReason, 'markers_missing');
  assert.deepEqual(resB.pairs, [{ zh: zhB, en: enB }]);

  // Without requireMarkers and without markers in en, keeps original pairSentences SPEC behavior
  const legacyA = pairSentences(zhA, enA);
  assert.equal(legacyA.ok, false);
  assert.deepEqual(legacyA.pairs, [{ zh: zhA, en: enA }]);
  const viaByMarkersNoReq = pairByMarkers(zhA, enA);
  assert.equal(viaByMarkersNoReq.ok, false);
  assert.equal(viaByMarkersNoReq.fallbackReason, 'count_mismatch');
});

await test('A1.5: out-of-order or missing marker number returns markers_out_of_order and falls back', () => {
  const zh = '第一句。第二句。第三句。';

  // Out of order: 1, 3, 2
  const reordered = '【1】First. 【3】Third. 【2】Second.';
  const resReordered = pairByMarkers(zh, reordered, { requireMarkers: true });
  assert.equal(resReordered.ok, false);
  assert.equal(resReordered.pairOk, false);
  assert.equal(resReordered.fallbackReason, 'markers_out_of_order');
  assert.deepEqual(resReordered.pairs, [{ zh, en: reordered }]);
  assert.equal(parseEnByMarkers(reordered, 3), null);

  // Gap / missing number: 1, 3 (missing 2)
  const gap = '【1】First. 【3】Third.';
  const resGap = pairByMarkers(zh, gap, { requireMarkers: true });
  assert.equal(resGap.ok, false);
  assert.equal(resGap.pairOk, false);
  assert.equal(resGap.fallbackReason, 'markers_out_of_order');
  assert.deepEqual(resGap.pairs, [{ zh, en: gap }]);
  assert.equal(parseEnByMarkers(gap, 3), null);

  // Missing tail number: 1, 2 (missing 3)
  const truncated = '【1】First. 【2】Second.';
  const resTrunc = pairByMarkers(zh, truncated, { requireMarkers: true });
  assert.equal(resTrunc.ok, false);
  assert.equal(resTrunc.fallbackReason, 'markers_out_of_order');

  // Duplicate number: 1, 1, 2
  const dup = '【1】First. 【1】Still first. 【2】Second.';
  const resDup = pairByMarkers(zh, dup, { requireMarkers: true });
  assert.equal(resDup.ok, false);
  assert.equal(resDup.fallbackReason, 'markers_out_of_order');

  // Extra out-of-range primary marker for single sentence: 【1】... 【2】...
  const extraPrimary = '【1】First. 【2】Extra.';
  const resExtra = pairByMarkers('第一句。', extraPrimary, { requireMarkers: true });
  assert.equal(resExtra.ok, false);
  assert.equal(resExtra.fallbackReason, 'markers_out_of_order');
});

await test('A1.6: [11] and (). inside text do not corrupt numbering or cause extra splits', () => {
  const zh = '古称荈。[11]后世称茶。';
  const en = '【1】Anciently called Chǔn (). [11] 【2】Later generations called it tea ().';
  const res = pairByMarkers(zh, en, { requireMarkers: true });
  assert.equal(res.ok, true);
  assert.equal(res.pairOk, true);
  assert.equal(res.fallbackReason, null);
  assert.deepEqual(res.pairs, [
    { zh: '古称荈。[11]', en: 'Anciently called Chǔn (). [11]' },
    { zh: '后世称茶。', en: 'Later generations called it tea ().' },
  ]);
});

await test('A1.7: "1." "(n)" list numbering pairs and is removed when the source has no numbering', () => {
  const zh = '茶叶最早起源于中国。中唐以后茶字分成两个。茶也传到周围地区。';
  const en = '1. During the Tang Dynasty, tea began to flourish in China. 2. Around the Mid-Tang period, the character split. 3. Tea also spread to surrounding regions. See [27].';
  const res = pairByMarkers(zh, en);
  assert.equal(res.ok, true);
  assert.equal(res.pairOk, true);
  assert.equal(res.pairs.length, 3);
  assert.equal(res.pairs[0].en, 'During the Tang Dynasty, tea began to flourish in China.');
  assert.equal(res.pairs[1].en, 'Around the Mid-Tang period, the character split.');
  assert.equal(res.pairs[2].en, 'Tea also spread to surrounding regions. See [27].');
  assert.equal(/^\d+\./.test(res.pairs[0].en), false);

  const paren = pairByMarkers('茶叶起源于中国。后来传到世界。', '(1) Tea originated in China. (2) It later spread around the world.');
  assert.equal(paren.ok, true);
  assert.deepEqual(paren.pairs.map((p) => p.en), ['Tea originated in China.', 'It later spread around the world.']);

  const ownedZh = ['1. 茶叶起源于中国。', '2. 后来传到世界。'];
  assert.equal(
    parseEnByMarkers('1. Tea originated in China. 2. It later spread around the world.', 2, ownedZh),
    null
  );
});

await test('A1.8: UMD global exposes new marker APIs in VM', () => {
  const code = fs.readFileSync(new URL('../lib/sentence-pairs.js', import.meta.url), 'utf8');
  const ctx = {};
  ctx.self = ctx;
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(code, ctx);
  assert.equal(typeof ctx.ZX_SENTENCE_PAIRS?.stampZh, 'function');
  assert.equal(typeof ctx.ZX_SENTENCE_PAIRS?.parseEnByMarkers, 'function');
  assert.equal(typeof ctx.ZX_SENTENCE_PAIRS?.pairByMarkers, 'function');
});

console.log(`SUMMARY passes=${passes} failures=${failures}`);
if (failures > 0) process.exit(1);
