import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const root = { console, self: null, globalThis: null };
root.self = root;
root.globalThis = root;
const ctx = vm.createContext(root);
vm.runInContext(fs.readFileSync(new URL('../lib/sentence-pairs.js', import.meta.url), 'utf8'), ctx);
vm.runInContext(fs.readFileSync(new URL('../lib/en-markers.js', import.meta.url), 'utf8'), ctx);

const { cleanEnWithMap, stripEnMarkers } = ctx.ZX_EN_MARKERS;

assert.equal(
  stripEnMarkers('【1】Tea originated in China. 【2】It spread widely.', {
    zhText: '茶叶起源于中国。后来广为流传。',
  }),
  'Tea originated in China. It spread widely.'
);

assert.equal(
  stripEnMarkers('[S1] First sentence. [S2] Second sentence.', {
    zhText: '第一句。第二句。',
  }),
  'First sentence. Second sentence.'
);

assert.equal(
  stripEnMarkers('[1] Tea originated in China. [2] It spread. See [23].', {
    zhText: '茶叶起源于中国。后来传到世界。',
  }),
  'Tea originated in China. It spread. See [23].'
);

assert.equal(
  stripEnMarkers('1. Tea originated in China. 2. It spread. See [23].', {
    zhText: '茶叶起源于中国。后来传到世界。',
  }),
  'Tea originated in China. It spread. See [23].'
);

assert.equal(
  stripEnMarkers('(1) Tea originated in China. (2) It spread.', {
    zhText: '茶叶起源于中国。后来传到世界。',
  }),
  'Tea originated in China. It spread.'
);

assert.equal(
  stripEnMarkers('1. Tea originated in China. 2. It spread.', {
    zhText: '1. 茶叶起源于中国。2. 后来传到世界。',
  }),
  '1. Tea originated in China. 2. It spread.'
);

// Offset mapping from raw string with markers to cleaned text
const raw = '【1】Tea is great. 【2】It warms people.';
const cleaned = cleanEnWithMap(raw, { zhText: '茶很好。它温暖人心。' });
assert.equal(cleaned.text, 'Tea is great. It warms people.');
const rawWarmStart = raw.indexOf('warms');
const cleanWarmStart = cleaned.mapOffset(rawWarmStart);
assert.equal(cleaned.text.slice(cleanWarmStart, cleanWarmStart + 5), 'warms');

// keepTrailing preserves trailing space after stripped marker while streaming
const streaming = cleanEnWithMap('Hello. 【2】', { expectedCount: 2, keepTrailing: true });
assert.equal(streaming.text, 'Hello. ');

console.log('PASS en-markers-test: all marker cleaning and offset mapping checks passed');
