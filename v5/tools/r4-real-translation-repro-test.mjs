// Unit test reproducing real-world Wikipedia Tea translations from gui-r3 screenshots.
// Confirms both paragraphs evaluate to ok:false under sentence-pairs SPEC v7 rules,
// and checks the exact sentence count mismatch details.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import sentencePairs from '../lib/sentence-pairs.js';

const fixture = JSON.parse(
  fs.readFileSync(new URL('./fixtures/r4-wiki-tea-repro.json', import.meta.url), 'utf8')
);

let passes = 0;
let failures = 0;

function test(name, fn) {
  try {
    fn();
    passes++;
    console.log('PASS', name);
  } catch (err) {
    failures++;
    console.error('FAIL', name, err.stack || err);
  }
}

// Test A: 先秦两汉段
test('Paragraph A (先秦两汉段): splitZh=5, splitEn=6, pairSentences.ok=false (count_mismatch)', () => {
  const { zh, en, expectedZhCount, expectedEnCount, expectedPairOk } = fixture.paragraphA;

  const zhSentences = sentencePairs.splitZh(zh);
  const enSentences = sentencePairs.splitEn(en);
  const pairResult = sentencePairs.pairSentences(zh, en);

  assert.equal(zhSentences.length, expectedZhCount, `splitZh must produce ${expectedZhCount} sentences`);
  assert.equal(enSentences.length, expectedEnCount, `splitEn must produce ${expectedEnCount} sentences`);
  assert.equal(pairResult.ok, expectedPairOk, 'pairSentences must be ok:false');
  assert.equal(pairResult.pairs.length, 1, 'Silent fallback must preserve single whole paragraph block');
  assert.equal(pairResult.pairs[0].zh, zh);
  assert.equal(pairResult.pairs[0].en, en);

  // Verify specific split boundaries
  assert.equal(zhSentences[0], '在先秦两汉文献中，茶尚未成为独立字汇，其名多借荼表示。');
  assert.equal(zhSentences[1], '《尔雅·释木》载：“槚，苦荼。”');
  assert.equal(zhSentences[2], '郭璞注：“树小如栀子，冬生叶，可煮作羹饮。');
  assert.equal(zhSentences[3], '今呼早采者为荼，晚取者为茗，一名荈，蜀人名之苦荼。”[11]');
  assert.equal(zhSentences[4], '此处的荼被明确指向一种“味苦、可煮饮”的木本植物叶，与后世茶的特征相符。');

  assert.equal(
    enSentences[3],
    'Those harvested early are called Tú, those harvested late are called Míng, and one of its names is Chǔn ().'
  );
  assert.equal(enSentences[4], 'The people of Shu call it Kǔ Tú."');
  assert.ok(enSentences[5].startsWith('[11] Here, 荼 is clearly pointing to the leaf of a woody plant'));
});

// Test B: 产量/宽卡「世界」段
test('Paragraph B (产量/宽卡「世界」段): splitZh=1, splitEn=3, pairSentences.ok=false (count_mismatch)', () => {
  const { zh, en, expectedZhCount, expectedEnCount, expectedPairOk } = fixture.paragraphB;

  const zhSentences = sentencePairs.splitZh(zh);
  const enSentences = sentencePairs.splitEn(en);
  const pairResult = sentencePairs.pairSentences(zh, en);

  assert.equal(zhSentences.length, expectedZhCount, `splitZh must produce ${expectedZhCount} sentences`);
  assert.equal(enSentences.length, expectedEnCount, `splitEn must produce ${expectedEnCount} sentences`);
  assert.equal(pairResult.ok, expectedPairOk, 'pairSentences must be ok:false');
  assert.equal(pairResult.pairs.length, 1, 'Silent fallback must preserve single whole paragraph block');
  assert.equal(pairResult.pairs[0].zh, zh);
  assert.equal(pairResult.pairs[0].en, en);

  // Verify English extra preamble sentence
  assert.equal(
    enSentences[0],
    'As a global beverage, tea has spread worldwide through the Silk Road, the Tea Horse Ancient Road, and maritime trade networks.'
  );
});

console.log(`SUMMARY passes=${passes} failures=${failures}`);
if (failures > 0) process.exit(1);
