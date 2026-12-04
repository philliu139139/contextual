import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const root = new URL('../', import.meta.url);
const source = fs.readFileSync(new URL('background.js', root), 'utf8');
const functions = ['dictionary', 'headKey', 'segment', 'lookup'].map(name => source.split('\n').find(line => line.startsWith(`function ${name}(`) || line.startsWith(`async function ${name}(`))).join('\n');
const context = vm.createContext({
  Intl,
  fetch: async file => ({ json: async () => JSON.parse(fs.readFileSync(file, 'utf8')) }),
  chrome: { runtime: { getURL: path => new URL(path, root) } },
});
vm.runInContext(fs.readFileSync(new URL('lib/zh-simplify.js', root), 'utf8'), context);
vm.runInContext(`let dictPromise,tradIndexCache=null;${functions}\nthis.run=async text=>segment(text,await dictionary());`, context);
const fixture = JSON.parse(fs.readFileSync(new URL('fixtures/seg-web-ambiguity.json', import.meta.url), 'utf8'));
let failed = 0;
for (const gold of fixture.sentences) {
  const text = gold.join('');
  const tokens = await context.run(text);
  try {
    assert.deepEqual(Array.from(tokens, token => token.w), gold);
    let offset = 0;
    tokens.forEach((token, index) => {
      assert.equal(token.i, index);
      assert.equal(token.s, offset);
      assert.equal(token.e, offset + token.w.length);
      assert.equal(text.slice(token.s, token.e), token.w);
      offset = token.e;
    });
    assert.equal(offset, text.length);
  } catch (error) { failed++; console.error(text, error.message); }
}
for (const text of ['', ' \t\n', 'ＡＩ１２３，１２.５０元', 'e\u0301😀𠀀臺灣\nOpenAI 123', '中国人民学习中文。'.repeat(500)]) {
  const tokens = await context.run(text);
  assert.equal(tokens.map(token => token.w).join(''), text);
  let offset = 0;
  tokens.forEach((token, index) => {
    assert.equal(token.i, index);
    assert.equal(token.s, offset);
    assert.equal(text.slice(token.s, token.e), token.w);
    assert.ok(!/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/.test(token.w));
    offset = token.e;
  });
  assert.equal(offset, text.length);
}
const traditional = await vm.runInContext(`(async()=>lookup('學習',await dictionary()))()`, context);
assert.equal(traditional.word, '學習');
assert.ok(traditional.pinyin);
assert.notEqual(traditional.gloss, '释义待确认');
console.log(`${fixture.sentences.length - failed}/${fixture.sentences.length} frozen sentences; surface/UTF-16/index/lookup contracts passed`);
process.exitCode = failed ? 1 : 0;
for (const [text, gold] of [
  ['3D打印和5G网络', ['3D', '打印', '和', '5G', '网络']],
  ['2B青年使用Chrome123', ['2B', '青年', '使用', 'Chrome123']],
  ['12个苹果', ['12', '个', '苹果']],
  ['１２.５０元', ['１２.５０', '元']],
]) {
  assert.deepEqual(Array.from(await context.run(text), token => token.w), gold);
}
console.log('Mixed alphanumerics and count/classifier boundaries passed');
