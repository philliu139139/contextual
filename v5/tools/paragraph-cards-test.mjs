import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import paragraphCards from '../lib/paragraph-cards.js';

const {
  COMMON_FREQ_MAX,
  classifyWord,
  mapParagraphStatus,
  buildParagraphCards,
  mergeSnapshot,
  progress,
} = paragraphCards;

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

await test('same-paragraph dedup and firstIndex ascending order', () => {
  const tokens = [
    { w: '，', i: 0, dict: [0, 0] },
    { w: '街巷', i: 4, dict: [0, 2800] },
    { w: '传统', i: 1, dict: [5, 1200] },
    { w: '经济', i: 3, dict: [4, 200] },
    { w: '传统', i: 6, dict: [5, 1200] },
    { w: '街巷', i: 2, dict: [0, 2800] },
  ];
  const para = buildParagraphCards(tokens, 0, 'p-0');
  assert.equal(para.status, 'ready');
  assert.equal(para.paragraphId, 'p-0');
  assert.equal(para.docOrder, 0);
  assert.deepEqual(para.words, [
    { word: '传统', level: 'hsk', hsk: 5, freqRank: 1200, firstIndex: 1 },
    { word: '街巷', level: 'common', hsk: 0, freqRank: 2800, firstIndex: 2 },
    { word: '经济', level: 'hsk', hsk: 4, freqRank: 200, firstIndex: 3 },
  ]);
});

await test('cross-paragraph retention keeps same word in each paragraph', () => {
  const p0 = buildParagraphCards(
    [
      { word: '传统', dict: [5, 1200] },
      { word: '街巷', dict: [0, 2800] },
    ],
    0,
    'p-0'
  );
  const p1 = buildParagraphCards(
    [
      { word: '传统', dict: [5, 1200] },
      { word: '老城', dict: [0, 3500] },
    ],
    1,
    'p-1'
  );
  let snap = mergeSnapshot(null, p0, { total: 2 });
  snap = mergeSnapshot(snap, p1);
  assert.equal(snap.paragraphs.length, 2);
  assert.deepEqual(
    snap.paragraphs.map((p) => p.words.map((w) => w.word)),
    [
      ['传统', '街巷'],
      ['传统', '老城'],
    ]
  );
  assert.equal(snap.found, 4);
  assert.equal(snap.processed, 2);
});

await test('out-of-order paragraph arrival sorts strictly by docOrder and updates in place', () => {
  const prevSnap = mergeSnapshot(
    null,
    buildParagraphCards(null, 2, 'p-2', { status: 'loading' })
  );
  const withP0 = mergeSnapshot(
    prevSnap,
    buildParagraphCards([{ word: '阳光', dict: [3, 900] }], 0, 'p-0')
  );
  const withP1 = mergeSnapshot(
    withP0,
    buildParagraphCards([{ word: '散步', dict: [4, 1500] }], 1, 'p-1')
  );
  assert.deepEqual(
    withP1.paragraphs.map((p) => [p.paragraphId, p.docOrder, p.status]),
    [
      ['p-0', 0, 'ready'],
      ['p-1', 1, 'ready'],
      ['p-2', 2, 'loading'],
    ]
  );
  // Mutating previous snapshot check: prevSnap remains untouched
  assert.equal(prevSnap.paragraphs.length, 1);

  const completed = mergeSnapshot(
    withP1,
    buildParagraphCards([{ word: '茶馆', dict: [0, 4100] }], 2, 'p-2')
  );
  assert.deepEqual(
    completed.paragraphs.map((p) => [p.paragraphId, p.status, p.words.map((w) => w.word)]),
    [
      ['p-0', 'ready', ['阳光']],
      ['p-1', 'ready', ['散步']],
      ['p-2', 'ready', ['茶馆']],
    ]
  );
  assert.equal(completed.processed, 3);
  assert.equal(completed.found, 3);
});

await test('non-hsk and non-common words are excluded (including unranked, rare, non-Han)', () => {
  assert.ok(Number.isInteger(COMMON_FREQ_MAX) && COMMON_FREQ_MAX > 0);
  assert.equal(classifyWord(1, 0), 'hsk');
  assert.equal(classifyWord(7, 29902), 'hsk');
  assert.equal(classifyWord(0, COMMON_FREQ_MAX), 'common');
  assert.equal(classifyWord(0, COMMON_FREQ_MAX + 1), null);
  assert.equal(classifyWord(0, 0), null);

  const tokens = [
    { w: '2026', i: 0, dict: [1, 10] },
    { w: 'AI', i: 1, dict: [1, 10] },
    { w: '。', i: 2, dict: [0, 1] },
    { w: '罔', i: 3, dict: [0, COMMON_FREQ_MAX + 500] },
    { w: '生僻未分级', i: 4, dict: [0, 0] },
    { w: '参', i: 5, dict: [0, COMMON_FREQ_MAX] },
    { w: '帆', i: 6, dict: [7, 29902] },
  ];
  const para = buildParagraphCards(tokens, 0, 'p-filter');
  assert.deepEqual(para.words, [
    { word: '参', level: 'common', hsk: 0, freqRank: COMMON_FREQ_MAX, firstIndex: 5 },
    { word: '帆', level: 'hsk', hsk: 7, freqRank: 29902, firstIndex: 6 },
  ]);

  // Also supports background lexicon + dict fallback
  const viaLex = buildParagraphCards(
    [
      { w: '岛', i: 0 },
      { w: '参', i: 1 },
      { w: '寇', i: 2 },
    ],
    1,
    'p-lex',
    {
      lexicon: { 岛: { hsk: 6 }, 参: { hsk: 0 }, 寇: { hsk: 0 } },
      dict: { 岛: [6, 1798], 参: [0, 2880], 寇: [0, COMMON_FREQ_MAX + 1000] },
    }
  );
  assert.deepEqual(
    viaLex.words.map((w) => [w.word, w.level, w.hsk, w.freqRank]),
    [
      ['岛', 'hsk', 6, 1798],
      ['参', 'common', 0, 2880],
    ]
  );
});

await test('total is null when unknown or inconsistent, N/M only when total is known', () => {
  const p0 = buildParagraphCards([{ word: '传统', dict: [5, 1200] }], 0, 'p-0');
  const p1 = buildParagraphCards([], 1, 'p-1', { status: 'loading' });

  const unknownSnap = mergeSnapshot(mergeSnapshot(null, p0), p1);
  assert.equal(unknownSnap.total, null);
  assert.deepEqual(progress(unknownSnap), {
    processed: 1,
    total: null,
    ratio: null,
    found: 1,
    hskFound: 1,
  });

  const knownSnap = mergeSnapshot(unknownSnap, null, { total: 4 });
  assert.equal(knownSnap.total, 4);
  assert.deepEqual(progress(knownSnap), {
    processed: 1,
    total: 4,
    ratio: '1/4',
    found: 1,
    hskFound: 1,
  });

  // Stale total smaller than arrived paragraph count becomes null (never fake 2/1)
  const inconsistentSnap = mergeSnapshot(unknownSnap, null, { total: 1 });
  assert.equal(inconsistentSnap.total, null);
  assert.equal(progress(inconsistentSnap).total, null);
  assert.equal(progress(inconsistentSnap).ratio, null);
});

await test('distinguishes error, empty ready, and loading + background status mapping', () => {
  assert.equal(mapParagraphStatus(null), 'loading');
  assert.equal(mapParagraphStatus({ translation: 'partial sse' }), 'loading');
  assert.equal(mapParagraphStatus({ status: 'waiting', error: { retryDelay: 60 } }), 'loading');
  assert.equal(mapParagraphStatus({ status: 'translated', alignmentReady: false }), 'ready');
  assert.equal(mapParagraphStatus({ status: 'fallback', translation: '待确认' }), 'ready');
  assert.equal(mapParagraphStatus({ status: 'ok', alignmentReady: true, partial: true }), 'ready');
  assert.equal(
    mapParagraphStatus({ status: 'align_failed', error: { code: 'align_failed' } }),
    'ready'
  );
  assert.equal(mapParagraphStatus({ status: 'error', error: { code: 'daily_cap' } }), 'error');
  assert.equal(
    mapParagraphStatus({ status: 'offline', error: { code: 'proxy_unreachable' } }),
    'error'
  );

  const loadingPara = buildParagraphCards(
    [{ word: '传统', dict: [5, 1200] }],
    0,
    'p-loading',
    { status: 'waiting' }
  );
  const emptyReadyPara = buildParagraphCards(
    [{ word: '罔', dict: [0, COMMON_FREQ_MAX + 999] }],
    1,
    'p-empty-ready',
    { status: 'translated' }
  );
  const errorPara = buildParagraphCards(
    [{ word: '传统', dict: [5, 1200] }],
    2,
    'p-error',
    { status: 'offline', error: { code: 'proxy_unreachable' } }
  );

  assert.deepEqual(loadingPara, {
    paragraphId: 'p-loading',
    docOrder: 0,
    status: 'loading',
    words: [],
  });
  assert.deepEqual(emptyReadyPara, {
    paragraphId: 'p-empty-ready',
    docOrder: 1,
    status: 'ready',
    words: [],
  });
  assert.deepEqual(errorPara, {
    paragraphId: 'p-error',
    docOrder: 2,
    status: 'error',
    words: [],
  });

  let snap = mergeSnapshot(null, loadingPara, { total: 3 });
  snap = mergeSnapshot(snap, emptyReadyPara);
  snap = mergeSnapshot(snap, errorPara);

  // Only emptyReadyPara is ready -> processed === 1, errorPara stays 'error', loadingPara stays 'loading'
  assert.equal(snap.processed, 1);
  assert.equal(snap.found, 0);
  assert.equal(snap.total, 3);
  assert.deepEqual(
    snap.paragraphs.map((p) => [p.paragraphId, p.status, p.words.length]),
    [
      ['p-loading', 'loading', 0],
      ['p-empty-ready', 'ready', 0],
      ['p-error', 'error', 0],
    ]
  );
});

await test('UMD global attaches ZX_PARAGRAPH_CARDS when evaluated via importScripts/VM', () => {
  const code = fs.readFileSync(new URL('../lib/paragraph-cards.js', import.meta.url), 'utf8');
  const ctx = {};
  ctx.self = ctx;
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(code, ctx);
  assert.equal(typeof ctx.ZX_PARAGRAPH_CARDS?.buildParagraphCards, 'function');
  assert.equal(typeof ctx.ZX_PARAGRAPH_CARDS?.mergeSnapshot, 'function');
  assert.equal(typeof ctx.ZX_PARAGRAPH_CARDS?.progress, 'function');
  assert.equal(ctx.ZX_PARAGRAPH_CARDS.COMMON_FREQ_MAX, COMMON_FREQ_MAX);
});

await test('A2: function-word stoplist excludes 是/的/以/及 and trad variants even with HSK 1, keeps 茶 and multi-char words', () => {
  const stoplistPath = new URL('../data/function-word-stoplist.json', import.meta.url);
  const raw = JSON.parse(fs.readFileSync(stoplistPath, 'utf8'));
  const words = Array.isArray(raw) ? raw : raw.words;
  assert.ok(Array.isArray(words), 'stoplist JSON must contain words array');

  const required = [
    '是', '的', '了', '在', '和', '以', '及', '也', '都', '就', '而',
    '与', '或', '之', '其', '为', '被', '把', '对', '从', '得', '地',
    '于', '则', '给', '等',
    '與', '為', '從', '對', '於', '則', '給',
  ];
  for (const w of required) {
    assert.ok(words.includes(w), `stoplist must contain ${w}`);
  }
  assert.ok(words.includes('爲'), 'stoplist should also include variant 爲');
  assert.ok(words.length <= 40, 'stoplist must stay compact (not a large word list)');
  const embedded = fs.readFileSync(new URL('../lib/paragraph-cards.js', import.meta.url), 'utf8');
  for (const w of ['于', '则', '给', '等', '於', '則', '給']) {
    assert.ok(embedded.includes(`'${w}'`), `embedded fallback stoplist must include ${w}`);
  }

  assert.equal(COMMON_FREQ_MAX, 5000);
  assert.equal(classifyWord(1, 1, 5000, '是'), null);
  assert.equal(classifyWord(1, 2, 5000, '的'), null);
  assert.equal(classifyWord(2, 20, 5000, '以'), null);
  assert.equal(classifyWord(2, 30, 5000, '及'), null);
  assert.equal(classifyWord(1, 10, 5000, '與'), null);
  assert.equal(classifyWord(1, 10, 5000, '為'), null);
  assert.equal(classifyWord(1, 10, 5000, '爲'), null);
  assert.equal(classifyWord(1, 10, 5000, '從'), null);
  assert.equal(classifyWord(1, 10, 5000, '對'), null);
  assert.equal(classifyWord(1, 10, 5000, '于'), null);
  assert.equal(classifyWord(1, 10, 5000, '则'), null);
  assert.equal(classifyWord(1, 10, 5000, '给'), null);
  assert.equal(classifyWord(1, 10, 5000, '等'), null);
  assert.equal(classifyWord(1, 10, 5000, '於'), null);
  assert.equal(classifyWord(1, 10, 5000, '則'), null);
  assert.equal(classifyWord(1, 10, 5000, '給'), null);
  assert.equal(classifyWord(2, 400, 5000, '于是'), 'hsk');
  assert.equal(classifyWord(3, 800, 5000, '给予'), 'hsk');
  assert.equal(classifyWord(2, 900, 5000, '等于'), 'hsk');
  assert.equal(classifyWord(1, 800, 5000, '茶'), 'hsk');
  assert.equal(classifyWord(0, 5000, 5000, '茶'), 'common');
  assert.equal(classifyWord(0, 5001, 5000, '茶'), null);
  assert.equal(classifyWord('的', 1, 2), null);
  assert.equal(classifyWord('茶', 1, 800), 'hsk');
  assert.equal(classifyWord({ word: '是', hsk: 1, freqRank: 2 }), null);
  assert.equal(classifyWord({ word: '茶', hsk: 0, freqRank: 5000 }), 'common');

  const tokens = [
    { w: '是', i: 0, dict: [1, 2] },
    { w: '的', i: 1, dict: [1, 1] },
    { w: '以', i: 2, dict: [3, 45] },
    { w: '及', i: 3, dict: [3, 60] },
    { w: '與', i: 4, dict: [1, 25] },
    { w: '為', i: 5, dict: [1, 15] },
    { w: '從', i: 6, dict: [2, 50] },
    { w: '對', i: 7, dict: [2, 55] },
    { w: '茶', i: 8, dict: [1, 800] },
    { w: '了解', i: 9, dict: [3, 400] },
    { w: '茶', i: 10, dict: [1, 800] },
    { w: '叶', i: 11, dict: [0, 5000] },
    { w: '荈', i: 12, dict: [0, 5001] },
    { w: '于', i: 13, dict: [1, 10] },
    { w: '则', i: 14, dict: [1, 10] },
    { w: '给', i: 15, dict: [1, 10] },
    { w: '等', i: 16, dict: [1, 10] },
    { w: '於', i: 17, dict: [1, 10] },
    { w: '則', i: 18, dict: [1, 10] },
    { w: '給', i: 19, dict: [1, 10] },
    { w: '于是', i: 20, dict: [2, 400] },
    { w: '给予', i: 21, dict: [3, 800] },
    { w: '等于', i: 22, dict: [2, 900] },
  ];
  const p0 = buildParagraphCards(tokens, 0, 'p-0');
  assert.deepEqual(
    p0.words.map((w) => [w.word, w.level, w.firstIndex]),
    [
      ['茶', 'hsk', 8],
      ['了解', 'hsk', 9],
      ['叶', 'common', 11],
      ['于是', 'hsk', 20],
      ['给予', 'hsk', 21],
      ['等于', 'hsk', 22],
    ]
  );

  // Cross-paragraph still generates one card per paragraph for non-stoplist words
  const p1 = buildParagraphCards(
    [
      { w: '的', i: 0, dict: [1, 1] },
      { w: '茶', i: 1, dict: [1, 800] },
    ],
    1,
    'p-1'
  );
  let snap = mergeSnapshot(null, p0, { total: 2 });
  snap = mergeSnapshot(snap, p1);
  assert.deepEqual(
    snap.paragraphs.map((p) => p.words.map((w) => w.word)),
    [['茶', '了解', '叶', '于是', '给予', '等于'], ['茶']]
  );
});

await test('A2: UMD/VM mode also applies function-word stoplist without Node require', () => {
  const code = fs.readFileSync(new URL('../lib/paragraph-cards.js', import.meta.url), 'utf8');
  const ctx = {};
  ctx.self = ctx;
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(code, ctx);
  const res = ctx.ZX_PARAGRAPH_CARDS.buildParagraphCards(
    [
      { w: '是', i: 0, dict: [1, 1] },
      { w: '的', i: 1, dict: [1, 1] },
      { w: '茶', i: 2, dict: [1, 800] },
    ],
    0,
    'p-vm'
  );
  assert.deepEqual(Array.from(res.words, (w) => w.word), ['茶']);
});

console.log(`SUMMARY passes=${passes} failures=${failures}`);
if (failures > 0) process.exit(1);
