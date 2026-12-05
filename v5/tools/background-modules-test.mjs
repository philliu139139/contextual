// Direct unit tests for modularized background helpers (url-policy, dictionary, proxy-errors, gloss-repair).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const root = new URL('../', import.meta.url);
const ctx = vm.createContext({ URL, Intl });
for (const file of [
  'lib/zh-simplify.js',
  'lib/url-policy.js',
  'lib/dictionary.js',
  'lib/proxy-errors.js',
  'lib/gloss-repair.js',
]) {
  vm.runInContext(fs.readFileSync(new URL(file, root), 'utf8'), ctx);
}

// 1. url-policy
const up = ctx.ZX_URL_POLICY;
assert.equal(up.proxyAllowed(new URL(up.DEFAULT_PROXY)), true);
assert.equal(up.proxyAllowed(new URL(up.STAGING_PROXY)), true);
assert.equal(up.proxyAllowed(new URL('http://127.0.0.1:8787')), true);
assert.equal(up.proxyAllowed(new URL('http://evil.example.com')), false);
assert.ok(up.unsafe('https://bank.example.com/login'));
assert.equal(up.unsafe('https://zh.wikipedia.org/wiki/茶'), '');
assert.equal(up.excluded('https://sub.example.com/a', { excludedHosts: ['example.com'] }), true);
assert.equal(up.excluded('https://other.com/a', { excludedHosts: ['example.com'] }), false);

// 2. dictionary
const dict = {
  学习: [0, 0, ['xué xí', 'to learn; to study', '']],
  茶: [0, 0, ['chá', 'tea', '']],
};
const trad = { 學習: '学习' };
assert.equal(ctx.ZX_DICT.headKey('學習', dict, trad), '学习');
const entry = ctx.ZX_DICT.lookup('學習', dict, trad);
assert.equal(entry.word, '學習');
assert.equal(entry.pinyin, 'xué xí');
assert.match(entry.gloss, /learn/);
const tokens = ctx.ZX_DICT.segment('學習茶', dict, trad);
assert.deepEqual(
  Array.from(tokens, (t) => t.w),
  ['學習', '茶']
);

// 3. proxy-errors
const pe = ctx.ZX_PROXY_ERRORS;
assert.equal(pe.transientAlign({ code: 'timeout' }), true);
assert.equal(pe.transientAlign({ code: 'network' }), true);
assert.equal(pe.transientAlign({ code: 'rate_limit' }), false);
assert.equal(pe.transientAlign({ code: 'daily_cap' }), false);
const errDaily = pe.proxyError(
  { code: 'daily_cap' },
  { status: 429, headers: { get: () => '120' } }
);
assert.equal(errDaily.code, 'daily_cap');
assert.equal(errDaily.retryAfter, 120);
assert.ok(errDaily.message.length > 0);
assert.equal(pe.alignAllFailed({ chunks: { total: 2, failed: 2 }, links: [] }), true);
assert.equal(pe.alignAllFailed({ chunks: { total: 2, failed: 1 }, links: [] }), false);

// 4. gloss-repair
const gr = ctx.ZX_GLOSS_REPAIR;
assert.equal(gr.lightStem('teahouses'), 'teahous');
assert.ok(gr.glossAnchors({ gloss: 'teahouse; tea shop' }).includes('teahouse'));
assert.equal(
  gr.wordAlignNote({ status: 'ok', alignmentReady: true, partial: true, links: [] }, '0'),
  'Partially translated'
);
assert.equal(
  gr.wordAlignNote(
    { status: 'ok', alignmentReady: true, partial: false, links: [{ t: '0', e: 'tea', span: [0, 3] }] },
    '0'
  ),
  ''
);

console.log('PASS background-modules-test: url-policy, dictionary, proxy-errors, gloss-repair');
