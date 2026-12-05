// Direct unit tests for modularized content & side_panel helpers (dom-extract, panel-helpers).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const root = new URL('../', import.meta.url);
const ctx = vm.createContext({});
for (const file of ['lib/sentence-pairs.js', 'lib/en-markers.js', 'lib/dom-extract.js', 'lib/panel-helpers.js']) {
  vm.runInContext(fs.readFileSync(new URL(file, root), 'utf8'), ctx);
}

// 1. dom-extract
const de = ctx.ZX_DOM_EXTRACT;
assert.equal(de.transientFailure({ status: 'error', error: { code: 'timeout' } }), true);
assert.equal(de.transientFailure({ status: 'offline', error: { code: 'proxy_unreachable' } }), true);
assert.equal(de.transientFailure({ status: 'error', error: { code: 'daily_cap' } }), false);
assert.equal(de.transientFailure({ status: 'error', error: { code: 'rate_limit' } }), false);

const chunks = de.splitParagraph('甲'.repeat(1100) + '。' + '乙'.repeat(300));
assert.equal(chunks.length, 2);
assert.equal(chunks.join(''), '甲'.repeat(1100) + '。' + '乙'.repeat(300));

const tok = de.tokenAt(
  {
    text: '学习中文',
    data: { tokens: [{ i: 0, w: '学习', s: 0, e: 2 }, { i: 1, w: '中文', s: 2, e: 4 }] },
  },
  3
);
assert.equal(tok.w, '中文');

// 2. panel-helpers
const ph = ctx.ZX_PANEL_HELPERS;
assert.equal(ph.stripEnMarkers('【1】Hello world. 【2】Second sentence.', '你好。第二句。'), 'Hello world. Second sentence.');
assert.deepEqual({ ...ph.tatoebaAttr({ id: 42, by: 'alice' }) }, {
  label: 'Tatoeba #42 · @alice',
  url: 'https://tatoeba.org/sentences/show/42',
});

const prog = ph.cardsProgress({
  total: 3,
  paragraphs: [
    { status: 'ready', words: [{ word: '茶', level: 'hsk' }, { word: '叶', level: 'other' }] },
    { status: 'loading', words: [] },
  ],
});
assert.equal(prog.processed, 1);
assert.equal(prog.total, 3);
assert.equal(prog.found, 2);
assert.equal(prog.hskFound, 1);

const errTxt = ph.paragraphErrorText('p1', { dailyCap: true, paragraphs: {} });
assert.match(errTxt, /Translation failed/);

const summary = ph.browseLoadingSummary(
  [{ status: 'ready', words: [{ word: '茶' }] }],
  { processed: 1, total: 2, found: 1 },
  { tabUrl: 'https://zh.wikipedia.org/wiki/茶', panelBilingualOn: true, loading: false, latest: { paragraphs: {} } }
);
assert.match(summary.text, /1\/2/);

console.log('PASS content-panel-modules-test: dom-extract + panel-helpers');
