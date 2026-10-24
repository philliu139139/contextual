import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const require = createRequire(import.meta.url);
const loaded = require(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../lib/cedict-clean.js'));
// The repository's parent type:module uses the library's browser global export.
const clean = typeof loaded.cleanGloss === 'function' ? loaded : globalThis.ZX_CEDICT;
const cases = [
  ['CL:個|个[ge4],位[wei4]', '量词：个、位'],
  ['see also 茶館|茶馆[cha2 guan3]', '另见：茶馆（chá guǎn）'],
  ['variant of 裏|里[li3]', '异体字：里（lǐ）'],
  ['to study 學習|学习[xue2 xi2]', 'to study 学习（xué xí）'],
  ['女[nv3]; 朋友[peng2 you5]', '女（nǚ）；朋友（péng you）'],
];
for (const [input, expected] of cases) assert.equal(clean.cleanGloss(input).join('；'), expected, input);
console.log(`cedict: ${cases.length} examples passed`);
