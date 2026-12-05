// Regression suite for UI/UX polish:
// - Clean side panel chrome (no duplicate headings, no quiet Connected/progress noise)
// - Auto-expand clicked lastWord when side panel opens fresh
// - English gloss semicolon normalization, Measure word formatting, no raw '待确认' leak
// - Smooth on-page word hover/click reveal animation CSS
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const panelHtml = fs.readFileSync(new URL('../side_panel.html', import.meta.url), 'utf8');
const panelCss = fs.readFileSync(new URL('../side_panel.css', import.meta.url), 'utf8');
const optionsCss = fs.readFileSync(new URL('../options.css', import.meta.url), 'utf8');
const contentSrc = fs.readFileSync(new URL('../content.js', import.meta.url), 'utf8');

// 1. HTML & CSS structural chrome invariants
assert.match(panelHtml, /id="browse-heading"[^>]*sr-only|class="[^"]*sr-only[^"]*"[^>]*id="browse-heading"/, 'duplicate browse heading must be sr-only');
assert.match(panelHtml, /data-panel-view="ai"[^>]*hidden/, 'AI tab hidden from primary header bar');
assert.match(panelHtml, /data-panel-view="settings"[^>]*hidden/, 'duplicate Settings text tab hidden from primary header bar');
assert.match(panelHtml, /id="open-options"[\s\S]*?<svg/, 'Settings gear button uses crisp SVG icon');
assert.match(panelCss, /\.status-pill\[data-quiet='true'\][\s\S]*?display:\s*none/, 'quiet status-pill (Connected) must be hidden');
assert.match(panelCss, /\.display-loading\[data-quiet='true'\][\s\S]*?display:\s*none/, 'quiet display-loading (done count) must be hidden');
assert.match(optionsCss, /select\s*\{[\s\S]*?display:\s*block/, 'options select must sit cleanly below its label');
assert.match(optionsCss, /@media\s*\(max-width:\s*480px\)/, 'options.css must support narrow side panel iframe');

// 2. Content script smooth word transition & click reveal animation
assert.match(contentSrc, /\.zhext-v5-token\{[^}]*transition:[^}]*background-color/, 'token hover/click transition defined');
assert.match(contentSrc, /@keyframes zhext-word-reveal/, 'click bloom reveal animation defined');
assert.match(contentSrc, /@media \(prefers-reduced-motion:reduce\)\{\.zhext-v5-token/, 'reduced-motion disables token animation');
assert.match(contentSrc, /const hasRealTranslation = Boolean\(data\.translation && data\.translation !== '待确认'\)/, 'raw 待确认 must not render as translation text');

// 3. Side panel runtime checks (quiet states, auto-expand lastWord, English formatting, fallback status)
function makeEl(tag) {
  const listeners = {};
  const attrs = {};
  const classes = new Set();
  const el = {
    tagName: String(tag || 'div').toUpperCase(),
    children: [],
    dataset: {},
    style: {},
    hidden: false,
    _text: '',
    scrolled: false,
    get className() { return [...classes].join(' '); },
    set className(v) { classes.clear(); String(v || '').split(/\s+/).filter(Boolean).forEach((c) => classes.add(c)); },
    classList: {
      add: (...xs) => xs.forEach((c) => classes.add(c)),
      remove: (...xs) => xs.forEach((c) => classes.delete(c)),
      contains: (c) => classes.has(c),
    },
    setAttribute(k, v) { attrs[k] = String(v); },
    getAttribute(k) { return attrs[k] ?? null; },
    removeAttribute(k) { delete attrs[k]; },
    addEventListener(type, fn) { (listeners[type] ||= []).push(fn); },
    append(...xs) {
      for (const x of xs) {
        if (x && typeof x === 'object') x.parentElement = el;
        el.children.push(x);
      }
    },
    replaceChildren(...xs) { el.children = []; el._text = ''; el.append(...xs); },
    scrollIntoView() { el.scrolled = true; },
    querySelector(sel) {
      const match = (n) => {
        if (!n || typeof n !== 'object') return false;
        if (sel.startsWith('.')) return n.classList?.contains(sel.slice(1));
        if (sel.startsWith('#')) return n.id === sel.slice(1);
        return n.tagName === sel.toUpperCase();
      };
      const walk = (n) => {
        for (const c of n.children || []) {
          if (match(c)) return c;
          const hit = walk(c);
          if (hit) return hit;
        }
        return null;
      };
      return walk(el);
    },
    querySelectorAll(sel) {
      const out = [];
      const match = (n) => {
        if (!n || typeof n !== 'object') return false;
        if (sel.startsWith('.')) return n.classList?.contains(sel.slice(1));
        return n.tagName === sel.toUpperCase();
      };
      const walk = (n) => {
        for (const c of n.children || []) {
          if (match(c)) out.push(c);
          walk(c);
        }
      };
      walk(el);
      return out;
    },
    get textContent() {
      return el._text + el.children.map((c) => (typeof c === 'string' ? c : c.textContent)).join('');
    },
    set textContent(v) { el._text = String(v ?? ''); el.children = []; },
  };
  return el;
}

const ids = [
  'overview-toggle', 'page-status', 'open-options', 'entry-views',
  'entry-wordbook', 'wordbook-empty', 'wordbook-list', 'entry-ai-empty',
  'entry-settings', 'restore-ball', 'ball-settings-status', 'ball-hidden-sites',
  'ball-hidden-empty', 'browse-layer', 'browse-heading', 'display-loading',
  'display-word-list', 'overview', 'overview-metrics', 'coverage-line',
  'coverage-note', 'overview-hint', 'cards-layer', 'back-overview',
  'card-scroll', 'compact-cards', 'large-card-host',
];
const byId = Object.fromEntries(ids.map((id) => { const e = makeEl('div'); e.id = id; return [id, e]; }));
for (const view of ['wordbook', 'ai', 'settings']) {
  const b = makeEl('button');
  b.dataset.panelView = view;
  byId['entry-views'].append(b);
}
const document = {
  documentElement: makeEl('html'),
  activeElement: null,
  createElement: makeEl,
  createTextNode: (t) => String(t),
  querySelector: (sel) => (sel.startsWith('#') ? byId[sel.slice(1)] || null : byId['display-word-list'].querySelector(sel)),
  querySelectorAll: (sel) => byId['display-word-list'].querySelectorAll(sel),
};

let panelDoc = {
  docId: 'doc-1',
  paragraphs: {
    p1: {
      paragraphId: 'p1',
      docOrder: 0,
      status: 'translated',
      paragraph: '茶是全球饮料。',
      translation: 'Tea is a global beverage.',
      tokens: [{ i: 0, w: '茶', s: 0, e: 1 }],
      lexicon: { 茶: { pinyin: 'chá', gloss: 'tea；  tea plant', measure: '量词：杯、壶', hsk: 1 } },
    },
  },
  cards: {
    paragraphs: [
      {
        paragraphId: 'p1',
        docOrder: 0,
        status: 'ready',
        words: [{ word: '茶', firstIndex: 0, pinyin: 'chá', gloss: 'tea；  tea plant', level: 'hsk', hsk: 1 }],
      },
    ],
    processed: 1,
    total: 1,
    found: 1,
  },
  lastWord: {
    word: '茶',
    tokenId: '0',
    paragraphId: 'p1',
    lexicon: { pinyin: 'chá', gloss: 'tea；  tea plant', measure: '量词：杯、壶', hsk: 1 },
    sentenceZh: '茶是全球饮料。',
    sentenceEn: 'Tea is a global beverage.',
    alignNote: '待确认',
  },
};

const chrome = {
  runtime: {
    getURL: (p) => `chrome-extension://test/${p}`,
    openOptionsPage: async () => {},
    onMessage: { addListener() {} },
    sendMessage: async (m) => {
      if (m.type === 'GET_PANEL_STATE') return { ok: true, doc: panelDoc, states: {}, bilingualOn: true };
      return { ok: true };
    },
  },
  storage: {
    local: { get: async (d) => d || {}, set: async () => {} },
    onChanged: { addListener() {} },
  },
  tabs: {
    query: async () => [{ id: 7, url: 'https://zh.wikipedia.org/wiki/茶', status: 'complete' }],
    onActivated: { addListener() {} },
    onUpdated: { addListener() {} },
  },
};

const ctx = vm.createContext({
  chrome, document, window: {}, location: { search: '?tabId=7' },
  URLSearchParams, CSS: { escape: (s) => s }, fetch: async () => ({ ok: true, json: async () => ({}) }),
  setTimeout, clearTimeout, console,
});
ctx.window = ctx;
for (const file of ['lib/i18n.js', 'lib/sentence-pairs.js', 'lib/en-markers.js', 'lib/paragraph-cards.js', 'lib/panel-helpers.js', 'side_panel.js']) {
  vm.runInContext(fs.readFileSync(new URL('../' + file, import.meta.url), 'utf8'), ctx);
}
for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r));

// Verify quiet header & loading bar when normal and ready
assert.equal(byId['page-status'].textContent, 'Connected');
assert.equal(byId['page-status'].dataset.quiet, 'true', 'Connected status must be quiet (hidden)');
assert.equal(byId['display-loading'].dataset.quiet, 'true', 'done count loading box must be quiet (hidden)');
assert.equal(byId['overview-toggle'].getAttribute('aria-pressed'), 'true', 'Words tab active by default');

// Verify auto-expand on initial mount from lastWord + clean English formatting + no '待确认' leak
const expanded = byId['display-word-list'].querySelector('.card-expanded-area');
assert.ok(expanded, 'lastWord must auto-expand when side panel mounts fresh after word click');
assert.equal(expanded.querySelector('.expanded-gloss')?.textContent, 'tea; tea plant', 'English gloss normalizes full-width semicolon');
assert.equal(expanded.querySelector('.word-measure')?.textContent, 'Measure word: 杯、壶', 'measure word label localized to English');
assert.equal(expanded.querySelector('.align-note'), null, 'raw 待确认 alignNote must not be rendered');

// Verify fallback-only document surfaces actionable warning (not quiet Connected)
panelDoc = {
  ...panelDoc,
  docId: 'doc-fallback',
  lastWord: null,
  paragraphs: { p1: { paragraphId: 'p1', status: 'fallback', translation: '待确认', tokens: [], lexicon: {} } },
  cards: { paragraphs: [{ paragraphId: 'p1', docOrder: 0, status: 'ready', words: [] }], processed: 1, total: 1, found: 0 },
};
await vm.runInContext('refresh()', ctx);
assert.equal(byId['page-status'].dataset.quiet, 'false', 'all-fallback failure must surface visibly');
assert.match(byId['page-status'].textContent, /Translation temporarily unavailable/);

console.log('PASS ui-ux-polish: clean chrome, quiet status/progress, auto-expand lastWord, smooth reveal CSS, no Chinese leaks');
