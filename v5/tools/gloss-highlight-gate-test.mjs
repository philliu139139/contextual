// No wrong highlight: gloss-overlap gate + partial note when focus missing from incomplete align.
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

assert.match(bg, /partial:Boolean\(aligned\.partial\),/);
assert.doesNotMatch(bg, /partial:Boolean\(aligned\.partial\)&&!mergedLinks\.some/);

const gateStart = bg.indexOf('const FUNC_ZH_GATE');
const gateEnd = bg.indexOf('function glossOverlapHighlight');
assert.ok(gateStart >= 0 && gateEnd > gateStart, 'FUNC_ZH_GATE must precede glossOverlapHighlight');
const gateConsts = bg.slice(gateStart, gateEnd);

const names = [
  'enSentenceBounds', 'highlightUseful', 'lightStem', 'glossContentSenses', 'glossAnchors',
  'locateGlossSpan', 'collectGlossHits', 'trimEnHighlight', 'glossOverlapHighlight', 'locateGlossHighlight',
  'hasLongerCompoundNeighbor', 'locateUniqueShortGloss',
  'sanitizeFocusLink', 'wordHighlight', 'wordAlignNote', 'repairLinksWithGloss',
];
const ctx = {};
vm.runInNewContext(
  gateConsts + names.map(extract).join('\n')
  + ';Object.assign(this,{' + names.join(',') + '});',
  ctx
);

let failures = 0;
function test(name, fn) {
  try { fn(); console.log('PASS ' + name); }
  catch (e) { failures++; console.error('FAIL ' + name + ': ' + (e.stack || e.message)); }
}

const badCases = [
  { zh: '英國', e: 'the', gloss: 'United Kingdom (UK); Britain' },
  { zh: '茶', e: 'plants', gloss: 'tea; tea plant' },
  { zh: '在', e: 'cold', gloss: 'to exist; to be alive; (of sb or sth) to be (located) at; (used before a verb to indicate an action in progress)' },
];
const goodCases = [
  { zh: '貢茶', e: 'Tribute Tea', gloss: 'tribute tea；fine quality tea' },
  { zh: '茶館', e: 'Tea houses', gloss: 'teahouse' },
  { zh: '根據', e: 'According', gloss: 'according to; based on; basis' },
  { zh: '宋代', e: 'Song Dynasty', gloss: 'Song dynasty (960-1279)' },
  { zh: '乾隆', e: 'Qianlong', gloss: 'the Qianlong era；Qianlong Emperor (1711–1799), sixth Qing emperor' },
  { zh: '茶', e: 'tea', gloss: 'tea; tea plant' },
];

test('glossOverlap rejects the three live wrong highlights', () => {
  for (const c of badCases) {
    assert.equal(ctx.glossOverlapHighlight(c.e, { gloss: c.gloss }, c.zh), false, `${c.zh}→${c.e}`);
  }
});

test('glossOverlap accepts the six good highlights', () => {
  for (const c of goodCases) {
    assert.equal(ctx.glossOverlapHighlight(c.e, { gloss: c.gloss }, c.zh), true, `${c.zh}→${c.e}`);
  }
});

test('function-word allowlist: 在→at ok, 在→to/cold fail', () => {
  const gloss = 'to exist; to be alive; (of sb or sth) to be (located) at';
  assert.equal(ctx.glossOverlapHighlight('at', { gloss }, '在'), true);
  assert.equal(ctx.glossOverlapHighlight('in', { gloss }, '在'), true);
  assert.equal(ctx.glossOverlapHighlight('to', { gloss }, '在'), false, 'gloss stopword to must never count for 在');
  assert.equal(ctx.glossOverlapHighlight('cold', { gloss }, '在'), false);
});

test('substring holes closed: 茶→instead/steam rejected; join teahouse still ok', () => {
  const gloss = 'tea; tea plant';
  assert.equal(ctx.glossOverlapHighlight('instead', { gloss }, '茶'), false);
  assert.equal(ctx.glossOverlapHighlight('steam', { gloss }, '茶'), false);
  assert.equal(ctx.glossOverlapHighlight('tea', { gloss }, '茶'), true);
  // teahouse ↔ "Tea houses" via joined tokens, not substring
  assert.equal(ctx.glossOverlapHighlight('Tea houses', { gloss: 'teahouse' }, '茶館'), true);
});

test('proper-noun stopword: 乾隆→The rejected; Qianlong ok even sentence-initial', () => {
  const gloss = 'the Qianlong era；Qianlong Emperor (1711–1799), sixth Qing emperor';
  assert.equal(ctx.glossOverlapHighlight('The', { gloss }, '乾隆'), false);
  assert.equal(ctx.glossOverlapHighlight('Qianlong', { gloss }, '乾隆'), true);
  // sentence-initial The for an arbitrary content word must not pass via gloss "the …"
  assert.equal(ctx.glossOverlapHighlight('The', { gloss: 'the Song dynasty (960-1279)' }, '宋代'), false);
});

// Live-shaped sentences (茶 article): wrong AI span must not survive on the card / in-page focus link.
const liveEnUk = 'Tea drinking later spread to the United Kingdom and beyond.';
const liveEnTea = 'Tea plants are grown across southern China.';
const liveEnZai = 'Tea thrives in cold highlands as well as warm plains.';
const liveEnGood = 'Tribute Tea was served in Tea houses. According to Song Dynasty records, Qianlong drank it.';

test('wordHighlight+sanitize: 英國/茶/在 wrong spans → no wrong card highlight', () => {
  const rows = [
    { zh: '英國', gloss: 'United Kingdom (UK); Britain', en: liveEnUk, bad: 'the', okSub: 'United Kingdom' },
    { zh: '茶', gloss: 'tea; tea plant', en: liveEnTea, bad: 'plants', okSub: 'Tea' },
    { zh: '在', gloss: 'to exist; to be alive; (of sb or sth) to be (located) at', en: liveEnZai, bad: 'cold', okSub: null },
  ];
  for (const row of rows) {
    const at = row.en.toLowerCase().indexOf(row.bad);
    const p = {
      status: 'ok', alignmentReady: true, partial: true, translation: row.en,
      links: [{ t: '1', e: row.bad, span: [at, at + row.bad.length], status: 'ok' }],
    };
    const entry = { gloss: row.gloss, word: row.zh };
    const hl = ctx.wordHighlight(p, '1', entry, row.zh);
    assert.notEqual(String(hl.highlightEn).toLowerCase(), row.bad, `${row.zh} must not keep ${row.bad}`);
    if (row.okSub) {
      assert.match(String(hl.highlightEn), new RegExp(row.okSub, 'i'), `${row.zh} should locate ${row.okSub}`);
    } else {
      assert.equal(hl.highlightEn, '', `${row.zh} with no glossable span stays empty`);
    }
    ctx.sanitizeFocusLink(p, '1', entry, row.zh);
    const link = p.links.find((l) => l.t === '1');
    assert.notEqual(String(link.e).toLowerCase(), row.bad, `in-page link for ${row.zh} must not keep ${row.bad}`);
    if (!row.okSub) {
      assert.equal(link.e, '');
      assert.equal(ctx.wordAlignNote(p, '1'), '部分未译');
    }
  }
});

test('wordHighlight keeps good live highlights', () => {
  for (const c of [
    { zh: '貢茶', e: 'Tribute Tea', gloss: 'tribute tea；fine quality tea' },
    { zh: '茶館', e: 'Tea houses', gloss: 'teahouse' },
    { zh: '根據', e: 'According', gloss: 'according to; based on; basis' },
    { zh: '宋代', e: 'Song Dynasty', gloss: 'Song dynasty (960-1279)' },
    { zh: '乾隆', e: 'Qianlong', gloss: 'the Qianlong era；Qianlong Emperor' },
  ]) {
    const at = liveEnGood.toLowerCase().indexOf(c.e.toLowerCase());
    assert.ok(at >= 0, c.e);
    const p = {
      status: 'ok', partial: false, translation: liveEnGood,
      links: [{ t: '1', e: c.e, span: [at, at + c.e.length], status: 'ok' }],
    };
    const hl = ctx.wordHighlight(p, '1', { gloss: c.gloss }, c.zh);
    assert.equal(hl.highlightEn, c.e, c.zh);
  }
});

test('incomplete align + missing focus → no highlight + 部分未译 note', () => {
  const p = {
    status: 'ok',
    alignmentReady: true,
    partial: true,
    translation: liveEnGood,
    links: [
      { t: '0', e: 'Tribute Tea', span: [0, 11], status: 'ok' },
      // focus token 7 absent / empty
      { t: '7', e: '', span: null, status: '待确认' },
    ],
  };
  assert.equal(ctx.wordHighlight(p, '7', { gloss: 'teahouse' }, '茶館').highlightEn, '');
  assert.equal(ctx.wordAlignNote(p, '7'), '部分未译');
});

test('incomplete align + wrong focus link cleared → 部分未译 when locate also fails', () => {
  const en = 'Nothing matching here at all.';
  const p = {
    status: 'ok', alignmentReady: true, partial: true, translation: en,
    links: [{ t: '3', e: 'the', span: [0, 3], status: 'ok' }],
  };
  const entry = { gloss: 'United Kingdom (UK); Britain' };
  ctx.sanitizeFocusLink(p, '3', entry, '英國');
  assert.equal(p.links[0].e, '');
  assert.equal(ctx.wordHighlight(p, '3', entry, '英國').highlightEn, '');
  assert.equal(ctx.wordAlignNote(p, '3'), '部分未译');
});


test('repairLinksWithGloss focus-only clears unrepairable bad link', () => {
  const en = 'Nothing matching here at all.';
  const aligned = { links: [{ t: '1', e: 'the', span: [0, 3], status: 'ok' }] };
  const fixed = ctx.repairLinksWithGloss(
    aligned,
    [{ id: '1', t: '英國' }],
    { '英國': { gloss: 'United Kingdom (UK); Britain' } },
    en,
    '1'
  );
  assert.equal(fixed.links.find((l) => l.t === '1').e, '');
});



test('tea appears twice in sentence → gloss re-locate yields no highlight', () => {
  // AI pointed at wrong span; gloss "tea" occurs twice → must not guess.
  const en = 'I prefer tea, but green tea is fine too.';
  const bad = 'prefer';
  const at = en.toLowerCase().indexOf(bad);
  const p = {
    status: 'ok', alignmentReady: true, partial: true, translation: en,
    links: [{ t: '1', e: bad, span: [at, at + bad.length], status: 'ok' }],
  };
  const entry = { gloss: 'tea; tea plant', word: '茶' };
  assert.equal(ctx.glossOverlapHighlight(bad, entry, '茶'), false);
  const hits = ctx.collectGlossHits(en, 'tea', ctx.enSentenceBounds(en, at));
  assert.equal(hits.length, 2, 'fixture must have tea twice');
  const hl = ctx.wordHighlight(p, '1', entry, '茶');
  assert.equal(hl.highlightEn, '', 'ambiguous tea must not re-locate');
  ctx.sanitizeFocusLink(p, '1', entry, '茶');
  assert.equal(p.links[0].e, '');
  assert.equal(ctx.wordAlignNote(p, '1'), '部分未译');
});


test('partial + 英國 unconfirmed + United Kingdom once → no highlight + 部分未译', () => {
  // Live forced-incomplete: FAULT leaves 英國 as 待确认/e:'' while gloss "United Kingdom"
  // appears exactly once. Must NOT invent a highlight via gloss re-locate (PM: incomplete
  // + unconfirmed → no page/panel highlight; frontend carries 部分未译).
  const en = 'According to ITC statistics, Turkey, Ireland, and the United Kingdom are among the higher-consumption markets.';
  const entry = { gloss: 'United Kingdom (UK); Britain', word: '英國' };
  const found = ctx.locateGlossHighlight(en, entry, null);
  assert.ok(found && /United Kingdom/i.test(found.e), 'fixture: gloss unique-once would find United Kingdom');
  const p = {
    status: 'ok',
    alignmentReady: true,
    partial: true,
    translation: en,
    links: [
      { t: '1', e: 'Ireland', span: [en.indexOf('Ireland'), en.indexOf('Ireland') + 7], status: 'ok' },
      { t: '2', e: '', span: null, status: '待确认' },
    ],
  };
  const hl = ctx.wordHighlight(p, '2', entry, '英國');
  assert.equal(hl.highlightEn, '', 'unconfirmed focus must not highlight even when gloss appears once');
  assert.equal(hl.highlightSpan, null);
  assert.equal(ctx.wordAlignNote(p, '2'), '部分未译');
  // sanitize must not promote empty/待确认 on partial
  ctx.sanitizeFocusLink(p, '2', entry, '英國');
  assert.equal(p.links.find((l) => l.t === '2').e, '');
  assert.equal(ctx.wordAlignNote(p, '2'), '部分未译');
});

test('在→to rejected even when align linked to', () => {
  const gloss = 'to exist; to be alive; (of sb or sth) to be (located) at; (used before a verb to indicate an action in progress)';
  assert.equal(ctx.glossOverlapHighlight('to', { gloss }, '在'), false);
  const en = 'Tea had yet to become a daily drink in the pre-Qin and Han literature.';
  const at = en.indexOf(' to ');
  const p = {
    status: 'ok', alignmentReady: true, partial: false, translation: en,
    tokens: [{ w: '在', i: 0 }, { w: '先秦', i: 1 }],
    links: [{ t: '0', e: 'to', span: [at + 1, at + 3], status: 'ok' }],
  };
  const hl = ctx.wordHighlight(p, '0', { gloss, word: '在' }, '在');
  assert.equal(hl.highlightEn, '', '在 must not keep align "to"');
  ctx.sanitizeFocusLink(p, '0', { gloss, word: '在' }, '在');
  assert.equal(p.links[0].e, '');
});

test('茶 first-char must not take 茶樹 tea-plant span', () => {
  const gloss = 'tea; tea plant; tea tree';
  const en = 'Tea is made from the tender leaves of the tea plant.';
  const plantAt = en.toLowerCase().indexOf('tea plant');
  const teaAt = en.indexOf('Tea');
  const p = {
    status: 'ok', alignmentReady: true, partial: false, translation: en,
    tokens: [
      { w: '茶', i: 0, s: 0, e: 1 },
      { w: '是', i: 1 },
      { w: '茶樹', i: 2, s: 3, e: 5 },
    ],
    links: [
      { t: '0', e: 'tea plant', span: [plantAt, plantAt + 9], status: 'ok' },
      { t: '2', e: 'tea plant', span: [plantAt, plantAt + 9], status: 'ok' },
    ],
  };
  assert.equal(ctx.hasLongerCompoundNeighbor(p, '茶'), true);
  // Multi-word "tea plant" is a valid gloss phrase for 茶 alone, but a longer neighbor 茶樹 blocks it.
  assert.equal(ctx.glossOverlapHighlight('tea plant', { gloss }, '茶'), true, 'gloss phrase itself still overlaps');
  const hl = ctx.wordHighlight(p, '0', { gloss, word: '茶' }, '茶');
  assert.notEqual(String(hl.highlightEn).toLowerCase(), 'tea plant', 'first 茶 must not keep 茶樹 span');
  // Prefer unique short "Tea" at sentence start when "tea" also appears inside tea plant → ambiguous → empty OR Tea if unique after bounds
  // "Tea" and "tea" in "tea plant" → two hits for anchor tea → short relocate fails → empty
  assert.equal(hl.highlightEn, '', 'ambiguous Tea/tea → no invent; never tea plant');
  ctx.sanitizeFocusLink(p, '0', { gloss, word: '茶' }, '茶');
  assert.notEqual(String(p.links[0].e).toLowerCase(), 'tea plant');
  assert.equal(p.links[0].e, '');
});

if (failures) process.exit(1);
console.log('PASS gloss-highlight-gate-test');
