// Wrong-clause AI spans must be repaired when lexicon gloss English appears elsewhere.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const bg = fs.readFileSync(path.join(root, 'background.js'), 'utf8');
function extract(name) {
  const m = bg.match(new RegExp(`function ${name}\\([^{]*\\)\\{`));
  assert.ok(m, name);
  let i = m.index + m[0].length - 1, d = 0;
  for (; i < bg.length; i++) {
    if (bg[i] === '{') d++;
    else if (bg[i] === '}') { d--; if (!d) return bg.slice(m.index, i + 1); }
  }
  throw new Error('unclosed ' + name);
}
const ctx = {};
vm.runInNewContext(
  ['enSentenceBounds', 'highlightUseful', 'glossAnchors', 'locateGlossSpan', 'repairLinksWithGloss'].map(extract).join('\n')
  + ';Object.assign(this,{enSentenceBounds,highlightUseful,glossAnchors,locateGlossSpan,repairLinksWithGloss});',
  ctx
);

const en = 'By the Qing dynasty, teahouses received patrons from all strata. The Qianlong Emperor held the Three Purities banquet.';
const aligned = {
  links: [
    { t: '10', e: 'By the Qing dynasty', span: [0, 19], status: 'ok' },
    { t: '67', e: 'teahouses received patrons from all strata', span: [21, 63], status: 'ok' },
  ],
};
const fixed = ctx.repairLinksWithGloss(
  aligned,
  [{ id: '10', t: '茶館' }, { id: '67', t: '乾隆' }],
  { '茶館': { gloss: 'teahouse' }, '乾隆': { gloss: 'the Qianlong era；Qianlong Emperor' } },
  en
);
assert.match(fixed.links.find((l) => l.t === '10').e, /teahouse/i);
assert.match(fixed.links.find((l) => l.t === '67').e, /Qianlong/i);
assert.ok(!/teahouses received/i.test(fixed.links.find((l) => l.t === '67').e));
console.log('PASS align-gloss-repair: 茶館/乾隆 wrong-clause repaired via gloss');

const en2 = 'Tea shops, tea houses, and tea pavilions also became part of Song urban life.';
const aligned2 = { links: [{ t: '1', e: 'The', span: [0, 3], status: 'ok' }] };
const fixed2 = ctx.repairLinksWithGloss(aligned2, [{ id: '1', t: '茶館' }], { '茶館': { gloss: 'teahouse' } }, en2);
assert.match(fixed2.links.find((l) => l.t === '1').e, /tea houses/i);
console.log('PASS align-gloss-repair: teahouse gloss matches "tea houses"');

const en3 = 'The production of tribute tea flourished during the Song Dynasty.';
const aligned3 = { links: [{ t: '1', e: 'tea flourished during', span: [26, 47], status: 'ok' }] };
const fixed3 = ctx.repairLinksWithGloss(aligned3, [{ id: '1', t: '貢茶' }], { '貢茶': { gloss: 'tribute tea；fine quality tea' } }, en3);
assert.match(fixed3.links.find((l) => l.t === '1').e, /tribute/i);
assert.ok(!/flourished/i.test(fixed3.links.find((l) => l.t === '1').e));
console.log('PASS align-gloss-repair: 貢茶 prefers tribute over weak tea span');
