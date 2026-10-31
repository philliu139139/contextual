import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = fs.readFileSync(path.join(root, 'lib/zh-simplify.js'), 'utf8');
assert.ok(!/^\s*(export|import)\b/m.test(src), 'must stay importScripts-safe (no ESM import/export)');
const ctx = {};
vm.runInNewContext(src, ctx);
const z = ctx.ZX_SIMPLIFY;
assert.ok(z && typeof z.toSimplified === 'function');
assert.ok(z.MAP && typeof z.MAP.get === 'function' && z.MAP.size > 3000, `expected full CEDICT map, got ${z.MAP?.size}`);

const cases = [
  ['貢', '贡'],
  ['貢茶', '贡茶'],
  ['狀', '状'],
  ['經', '经'],
  ['這個', '这个'],
];
for (const [trad, simp] of cases) {
  assert.equal(z.toSimplified(trad), simp, trad);
}
assert.equal(z.toSimplified('贡茶'), '贡茶');
assert.equal(z.toSimplified('abc'), 'abc');

const dict = JSON.parse(fs.readFileSync(path.join(root, 'data/zh-dict.json'), 'utf8'));
// Single-char heads that previously failed (貢 missing from hand map) must hit zh-dict after simplify.
for (const trad of ['貢', '狀', '經']) {
  const simp = z.toSimplified(trad);
  assert.ok(dict[simp], `zh-dict missing simplified head for ${trad}→${simp}`);
}
// 貢茶: compound may be absent as one key; both chars must resolve so segment/lookup can.
for (const ch of z.toSimplified('貢茶')) {
  assert.ok(dict[ch], `zh-dict missing char ${ch} from 貢茶`);
}
assert.equal(z.toSimplified('乾'), '乾', 'one-to-many 乾 kept');
assert.equal(z.toSimplified('乾隆'), '乾隆');
console.log(`PASS zh-simplify: ${cases.length} trad→simp + dict resolve; MAP.size=${z.MAP.size}`);
