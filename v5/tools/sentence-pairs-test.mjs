import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import sentencePairs from '../lib/sentence-pairs.js';

const { splitZh, splitEn, pairSentences } = sentencePairs;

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

await test('SPEC §3.1: sentence-ending punctuation splits Chinese prose (。, ！, ？, … / ……)', () => {
  const text = '中国是茶的故乡。种植与饮用已有数千年历史！你了解茶文化吗？也许了解……确实博大精深。';
  const sents = splitZh(text);
  assert.deepEqual(sents, [
    '中国是茶的故乡。',
    '种植与饮用已有数千年历史！',
    '你了解茶文化吗？',
    '也许了解……',
    '确实博大精深。',
  ]);
});

await test('SPEC §3.1: Western ! and ? count as sentence ends, but Western/Chinese commas and semicolons do not', () => {
  const text = '这是真的! 你相信吗? 种植、加工与品饮，都有讲究；文化源远流长; 确凿无疑。';
  const sents = splitZh(text);
  assert.deepEqual(sents, [
    '这是真的!',
    '你相信吗?',
    '种植、加工与品饮，都有讲究；文化源远流长; 确凿无疑。',
  ]);
});

await test('SPEC §3.1: closing quotes and brackets following end punctuation belong to preceding sentence', () => {
  const text =
    '陆羽在《茶经》中写道：「茶者，南方之嘉木也。」后人评价：“这是茶学奠基之作！”（也是世界首部茶书。）值得细读。';
  const sents = splitZh(text);
  assert.deepEqual(sents, [
    '陆羽在《茶经》中写道：「茶者，南方之嘉木也。」',
    '后人评价：“这是茶学奠基之作！”',
    '（也是世界首部茶书。）',
    '值得细读。',
  ]);
});

await test('SPEC §3.1: mixed punctuation clusters and right brackets/quotes', () => {
  const text = '真的吗？！？不仅如此……」他说）确实如此！';
  const sents = splitZh(text);
  assert.deepEqual(sents, [
    '真的吗？！？',
    '不仅如此……」',
    '他说）确实如此！',
  ]);
});

await test('SPEC §3.1 / §10 ②: headings are treated as a whole as one sentence (even with punctuation)', () => {
  const h1 = splitZh('茶的起源', { isHeading: true });
  assert.deepEqual(h1, ['茶的起源']);

  const h2 = splitZh('第一章：中国茶文化！为什么风靡全球？', { isHeading: true });
  assert.deepEqual(h2, ['第一章：中国茶文化！为什么风靡全球？']);

  const hObj = splitZh({ text: '第二章：发酵与烘焙工艺。', tag: 'h2' });
  assert.deepEqual(hObj, ['第二章：发酵与烘焙工艺。']);
});

await test('SPEC §3.1 / §10 ②: list items are treated as a whole as one sentence (even with punctuation)', () => {
  const li1 = splitZh('1. 绿茶：不发酵；色翠香幽。', { isListItem: true });
  assert.deepEqual(li1, ['1. 绿茶：不发酵；色翠香幽。']);

  const liObj = splitZh({ text: '2. 红茶：全发酵；汤红甜醇！', tag: 'li' });
  assert.deepEqual(liObj, ['2. 红茶：全发酵；汤红甜醇！']);
});

await test('SPEC §3.1: unpunctuated prose long paragraph treated as a single sentence', () => {
  const longText = '这是一段没有任何句末标点的普通现代汉语长文本用于检验整段作为一句的处理机制';
  const sents = splitZh(longText);
  assert.deepEqual(sents, [longText]);
});

await test('empty and whitespace string splitting returns empty array', () => {
  assert.deepEqual(splitZh(''), []);
  assert.deepEqual(splitZh('   \n\t  '), []);
  assert.deepEqual(splitZh(null), []);
  assert.deepEqual(splitZh(undefined), []);
  assert.deepEqual(splitZh({ text: '' }), []);
});

await test('SPEC §3.1 / storyboard 01-normal: normal paragraph pairs 1:1 with English sentences', () => {
  const zh =
    '中国是茶的故乡，种植与饮用已有数千年历史。唐代以后，茶逐渐从药用变为日常饮料，并随着贸易和文化交流传到世界各地。';
  const en =
    'China is the homeland of tea, with thousands of years of cultivation and drinking. After the Tang dynasty, tea slowly shifted from medicine to a daily drink and spread around the world through trade and cultural exchange.';

  const res = pairSentences(zh, en);
  assert.equal(res.ok, true);
  assert.equal(res.pairs.length, 2);
  assert.deepEqual(res.pairs[0], {
    zh: '中国是茶的故乡，种植与饮用已有数千年历史。',
    en: 'China is the homeland of tea, with thousands of years of cultivation and drinking.',
  });
  assert.deepEqual(res.pairs[1], {
    zh: '唐代以后，茶逐渐从药用变为日常饮料，并随着贸易和文化交流传到世界各地。',
    en: 'After the Tang dynasty, tea slowly shifted from medicine to a daily drink and spread around the world through trade and cultural exchange.',
  });
});

await test('heading and list item pair 1:1', () => {
  const headingPair = pairSentences('茶的起源', 'The Origin of Tea', { isHeading: true });
  assert.equal(headingPair.ok, true);
  assert.deepEqual(headingPair.pairs, [{ zh: '茶的起源', en: 'The Origin of Tea' }]);

  const listPair = pairSentences('1. 绿茶', '1. Green tea', { isListItem: true });
  assert.equal(listPair.ok, true);
  assert.deepEqual(listPair.pairs, [{ zh: '1. 绿茶', en: '1. Green tea' }]);
});

await test('SPEC §1 ⑥, §3.1, §8, §10 ④: sentence count mismatch silently falls back to whole paragraph', () => {
  const zh = '中国是茶的故乡。唐代以后茶普及。';
  const en = 'China is the homeland of tea, and tea became popular after the Tang dynasty.';

  const res = pairSentences(zh, en);
  assert.equal(res.ok, false);
  assert.deepEqual(res.pairs, [
    {
      zh: '中国是茶的故乡。唐代以后茶普及。',
      en: 'China is the homeland of tea, and tea became popular after the Tang dynasty.',
    },
  ]);

  // Mismatch other way around (ZH 1 sent, EN 2 sents)
  const zh2 = '中国是茶的故乡，唐代以后茶普及。';
  const en2 = 'China is the homeland of tea. Tea became popular after the Tang dynasty.';
  const res2 = pairSentences(zh2, en2);
  assert.equal(res2.ok, false);
  assert.deepEqual(res2.pairs, [
    {
      zh: '中国是茶的故乡，唐代以后茶普及。',
      en: 'China is the homeland of tea. Tea became popular after the Tang dynasty.',
    },
  ]);
});

await test('empty string pair fallback', () => {
  const res1 = pairSentences('', '');
  assert.equal(res1.ok, false);
  assert.deepEqual(res1.pairs, [{ zh: '', en: '' }]);

  const res2 = pairSentences('中国是茶的故乡。', '');
  assert.equal(res2.ok, false);
  assert.deepEqual(res2.pairs, [{ zh: '中国是茶的故乡。', en: '' }]);

  const res3 = pairSentences('', 'China is tea.');
  assert.equal(res3.ok, false);
  assert.deepEqual(res3.pairs, [{ zh: '', en: 'China is tea.' }]);
});

await test('UMD global attaches ZX_SENTENCE_PAIRS when evaluated via importScripts/VM', () => {
  const code = fs.readFileSync(new URL('../lib/sentence-pairs.js', import.meta.url), 'utf8');
  const ctx = {};
  ctx.self = ctx;
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(code, ctx);
  assert.equal(typeof ctx.ZX_SENTENCE_PAIRS?.splitZh, 'function');
  assert.equal(typeof ctx.ZX_SENTENCE_PAIRS?.splitEn, 'function');
  assert.equal(typeof ctx.ZX_SENTENCE_PAIRS?.pairSentences, 'function');
});

console.log(`SUMMARY passes=${passes} failures=${failures}`);
if (failures > 0) process.exit(1);
