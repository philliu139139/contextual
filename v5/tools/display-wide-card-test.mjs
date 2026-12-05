// Unit 3 (wide-card):
// 1. Non-duplication of header/HSK/gloss when expanded in-place, preserving all controls.
// 2. Multi-sentence paragraph scopes .sentence-en to the containing sentence with .sentence-en-hit mark.
// 3. Narrow card expand/collapse emits PANEL_HOVER to highlight word on the page.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const calls = [];
function makeClassList(node) {
  return {
    add(...cls) {
      const set = new Set(String(node.className || '').split(/\s+/).filter(Boolean));
      cls.forEach((c) => set.add(c));
      node.className = [...set].join(' ');
    },
    remove(...cls) {
      const set = new Set(String(node.className || '').split(/\s+/).filter(Boolean));
      cls.forEach((c) => set.delete(c));
      node.className = [...set].join(' ');
    },
    contains(c) {
      return String(node.className || '').split(/\s+/).filter(Boolean).includes(c);
    },
    toggle(c, force) {
      const set = new Set(String(node.className || '').split(/\s+/).filter(Boolean));
      const has = set.has(c);
      const shouldHave = force !== undefined ? Boolean(force) : !has;
      if (shouldHave) set.add(c); else set.delete(c);
      node.className = [...set].join(' ');
      return shouldHave;
    },
  };
}

function node(tag = 'div') {
  const n = {
    tag, tagName: String(tag).toUpperCase(), children: [], dataset: {}, handlers: {},
    textContent: '', className: '', hidden: false, attrs: {},
    append(...items) {
      for (const it of items) {
        if (it == null) continue;
        if (typeof it === 'string' || typeof it === 'number') {
          this.children.push({ tag: '#text', textContent: String(it), children: [] });
        } else {
          this.children.push(it);
        }
      }
    },
    replaceChildren(...items) { this.children = [...items]; this.textContent = ''; },
    setAttribute(k, v) { this.attrs[k] = v; },
    getAttribute(k) { return this.attrs[k] ?? null; },
    addEventListener(type, fn) {
      this.handlers[type] = fn;
      (this.handlers['_' + type] ||= []).push(fn);
    },
    querySelector(sel) {
      const match = (x) => {
        for (const c of x.children || []) {
          if (sel.startsWith('.')) {
            const cls = sel.slice(1);
            if (String(c.className || '').split(/\s+/).includes(cls)) return c;
          } else if (sel.startsWith('#')) {
            if (c.id === sel.slice(1)) return c;
          } else if (c.tag === sel || c.tagName === sel.toUpperCase()) {
            return c;
          }
          const nested = match(c);
          if (nested) return nested;
        }
        return null;
      };
      return match(this);
    },
    querySelectorAll(sel) {
      const out = [];
      const walk = (x) => {
        for (const c of x.children || []) {
          if (sel.startsWith('.')) {
            if (String(c.className || '').split(/\s+/).includes(sel.slice(1))) out.push(c);
          } else if (sel.startsWith('#')) {
            if (c.id === sel.slice(1)) out.push(c);
          } else if (c.tag === sel || c.tagName === sel.toUpperCase()) {
            out.push(c);
          }
          walk(c);
        }
      };
      walk(this);
      return out;
    },
    scrollIntoView(opts) { calls.push({ tag: this.tag, className: this.className, opts }); },
  };
  n.classList = makeClassList(n);
  return n;
}

function textOf(n) {
  if (!n) return '';
  if (n.children && n.children.length) return n.children.map(textOf).join('');
  return n.textContent || '';
}

function setupEnv(fetchImpl = null, sendImpl = null) {
  const elements = new Map();
  const sentMessages = [];
  const listeners = {};
  const defaultFetch = async (url) => {
    const s = String(url);
    if (s.includes('zh-tags')) return { ok: true, json: async () => ({ '世界': ['world', 'earth'], '茶': ['drink'] }) };
    if (s.includes('offline-examples')) return { ok: true, json: async () => ({ '世界': [{ id: 201, text: '世界很大。', en: 'The world is vast.', by: 'bob' }] }) };
    return { ok: true, json: async () => ({}) };
  };
  const ctx = vm.createContext({
    location: { search: '?tabId=1' },
    URLSearchParams,
    document: {
      querySelector(selector) {
        if (!elements.has(selector)) elements.set(selector, node());
        return elements.get(selector);
      },
      querySelectorAll() { return []; },
      createElement: node,
      createTextNode(t) { return { tag: '#text', textContent: String(t), children: [] }; },
    },
    chrome: {
      runtime: {
        getURL: (p) => 'chrome-extension://test/' + p,
        sendMessage: async (m) => {
          sentMessages.push(m);
          return sendImpl ? sendImpl(m) : { ok: true, data: { text: 'AI answer' } };
        },
        onMessage: { addListener(fn) { listeners.message = fn; } },
      },
      tabs: {
        query: async () => [{ id: 1, url: 'https://zh.wikipedia.org/wiki/茶', status: 'complete' }],
        onActivated: { addListener() {} },
        onUpdated: { addListener() {} },
      },
      storage: { local: { get: async () => ({}) }, onChanged: { addListener() {} } },
    },
    fetch: fetchImpl || defaultFetch,
    CSS: { escape: (s) => String(s) },
    console, setTimeout, clearTimeout, setImmediate,
  });
  ctx._listeners = listeners;
  // Load sentence-pairs.js first so global ZX_SENTENCE_PAIRS exists
  const sentencePairsSource = fs.readFileSync(new URL('../lib/sentence-pairs.js', import.meta.url), 'utf8');
  vm.runInContext(sentencePairsSource, ctx);
  const sidePanelSource = fs.readFileSync(new URL('../side_panel.js', import.meta.url), 'utf8');
  vm.runInContext(fs.readFileSync(new URL('../lib/panel-helpers.js', import.meta.url), 'utf8'), ctx); vm.runInContext(sidePanelSource, ctx);
  return { ctx, elements, listeners, sentMessages };
}

async function tick(ms = 10) {
  await new Promise((r) => setTimeout(r, ms));
}

let failed = 0;
async function runTest(name, fn) {
  try {
    await fn();
    console.log(`PASS ${name}`);
  } catch (e) {
    console.error(`FAIL ${name}`, e);
    failed++;
  }
}

const sampleMultiZh = '茶是世界上最广泛饮用的饮品之一，普遍被认为仅次于水[7]，也是全球三大无酒精饮料之一[注 1][8]。由于茶叶所含的咖啡因、茶氨酸、茶多酚及多种挥发性芳香化合物，茶具有独特的香气、滋味及提神作用[9]。不同的制作工艺会影响茶叶内部的酵素反应及氧化程度，形成色泽、香气和滋味各异的产品[10]。';
const sampleMultiEn = 'Tea is one of the most widely consumed beverages in the world, widely considered to be second only to water [7] and one of the three major non-alcoholic beverages globally [note 1][8]. Due to the caffeine, theanine, tea polyphenols, and various volatile aromatic compounds contained in tea leaves, tea possesses a unique aroma, taste, and stimulating effect [9]. Different production processes affect the enzyme reactions and oxidation levels inside the tea leaves, resulting in products with varying colors, aromas, and flavors [10].';

// Test 1: Expanded wide card eliminates header duplication, hides narrow trigger, retains all controls
await runTest('1. 宽卡展开后窄卡行隐藏且标题/HSK/释义不重复，保留发音/收起/例句/AI/状态等功能', async () => {
  const { elements, listeners, sentMessages } = setupEnv(null, async (m) => {
    if (m.type === 'GET_PANEL_STATE') {
      return {
        ok: true,
        doc: {
          docId: 'doc-w1',
          paragraphs: {
            p1: {
              paragraphId: 'p1',
              paragraph: sampleMultiZh,
              translation: sampleMultiEn,
              status: 'ok',
              alignmentReady: true,
              links: [
                { t: '2', e: 'world', span: [sampleMultiEn.indexOf('world'), sampleMultiEn.indexOf('world') + 5], status: 'ok' },
              ],
              tokens: [
                { w: '茶', i: 0, s: 0, e: 1 }, { w: '是', i: 1, s: 1, e: 2 },
                { w: '世界', i: 2, s: 2, e: 4 },
              ],
              lexicon: {
                '世界': { pinyin: 'shì jiè', gloss: 'world', hsk: 3 },
              },
            },
          },
          cards: {
            paragraphs: [
              {
                paragraphId: 'p1',
                docOrder: 0,
                status: 'ready',
                words: [
                  { word: '世界', firstIndex: 2, pinyin: 'shì jiè', gloss: 'world', level: 'hsk', hsk: 3 },
                ],
              },
            ],
          },
        },
      };
    }
    return { ok: true };
  });

  await tick(50);
  const list = elements.get('#display-word-list');
  const card = list.querySelector('.word-card');
  assert.ok(card, 'word-card exists');

  const trigger = card.querySelector('.narrow-card-trigger');
  assert.ok(trigger, 'narrow-card-trigger exists');
  const actions = card.querySelector('.narrow-card-actions');
  assert.ok(actions, 'narrow-card-actions exists');

  // Click trigger to expand
  trigger.handlers.click();
  await tick(30);

  assert.equal(card.dataset.view, 'expanded');
  assert.equal(card.classList.contains('is-expanded'), true);

  // Narrow row must be hidden when expanded so it does not visually duplicate above the wide card
  assert.equal(trigger.hidden, true, 'narrow-card-trigger must be hidden when expanded');
  assert.equal(actions.hidden, true, 'narrow-card-actions must be hidden when expanded');

  const expArea = card.querySelector('.card-expanded-area');
  assert.ok(expArea, 'card-expanded-area exists');

  // Header inside expanded area
  const head = expArea.querySelector('.expanded-head');
  assert.ok(head, 'expanded-head exists');
  assert.equal(head.querySelector('.word-name')?.textContent, '世界');
  assert.equal(head.querySelector('.word-pinyin')?.textContent, 'shì jiè');
  assert.match(head.querySelector('.word-level')?.textContent, /HSK 3/);

  // Must not have a separate redundant <p class="word-hsk"> inside expanded area duplicating the badge
  const separateHskP = expArea.children.find((c) => c.className === 'word-hsk' && c.tag === 'p');
  assert.equal(separateHskP, undefined, 'no duplicate <p class="word-hsk"> in expanded area');

  // Gloss appears once
  const glosses = expArea.querySelectorAll('.word-gloss');
  assert.equal(glosses.length, 1, 'word-gloss appears once in expanded card');
  assert.equal(glosses[0].textContent, 'world');

  // Buttons & features preserved
  const collapseBtn = expArea.querySelector('.expanded-collapse-btn');
  assert.ok(collapseBtn, '收起 button preserved in expanded card');
  const speakBtn = expArea.querySelector('.expanded-speak-btn') || expArea.querySelector('.speak-button');
  assert.ok(speakBtn, '发音 button preserved in expanded card');
  assert.ok(expArea.querySelector('.offline-examples'), 'offline-examples section preserved');
  assert.ok(expArea.querySelector('.word-state-controls'), 'word-state-controls preserved');
  assert.ok(expArea.querySelector('.ai-box'), 'ai-box preserved');
});

// Test 2: Scoping to containing sentence with .sentence-en-hit mark (not full multi-sentence paragraph)
await runTest('2. 宽卡展示所在句并高亮词语，而非整段多句英文', async () => {
  const { elements, listeners } = setupEnv(null, async (m) => {
    if (m.type === 'GET_PANEL_STATE') {
      return {
        ok: true,
        doc: {
          docId: 'doc-w2',
          paragraphs: {
            p1: {
              paragraphId: 'p1',
              paragraph: sampleMultiZh,
              translation: sampleMultiEn,
              status: 'ok',
              alignmentReady: true,
              links: [
                { t: '2', e: 'world', span: [sampleMultiEn.indexOf('world'), sampleMultiEn.indexOf('world') + 5], status: 'ok' },
              ],
              tokens: [
                { w: '茶', i: 0, s: 0, e: 1 }, { w: '是', i: 1, s: 1, e: 2 },
                { w: '世界', i: 2, s: 2, e: 4 },
              ],
              lexicon: {
                '世界': { pinyin: 'shì jiè', gloss: 'world', hsk: 3 },
              },
            },
          },
          cards: {
            paragraphs: [
              {
                paragraphId: 'p1',
                docOrder: 0,
                status: 'ready',
                words: [
                  { word: '世界', firstIndex: 2, pinyin: 'shì jiè', gloss: 'world', level: 'hsk', hsk: 3 },
                ],
              },
            ],
          },
        },
      };
    }
    return { ok: true };
  });

  await tick(50);
  const list = elements.get('#display-word-list');
  const trigger = list.querySelector('.narrow-card-trigger');
  trigger.handlers.click();
  await tick(30);

  const expArea = list.querySelector('.card-expanded-area');
  assert.ok(expArea);

  const sent = expArea.querySelector('.sentence-en');
  assert.ok(sent, 'sentence-en exists');
  const sentText = textOf(sent);

  // Must contain sentence 1, must NOT contain sentence 2 or sentence 3
  assert.match(sentText, /Tea is one of the most widely consumed beverages in the world/);
  assert.equal(sentText.includes('Due to the caffeine'), false, 'must not dump sentence 2 into single-word card');
  assert.equal(sentText.includes('Different production processes'), false, 'must not dump sentence 3 into single-word card');

  // Must highlight 'world'
  const hit = sent.querySelector('.sentence-en-hit');
  assert.ok(hit, 'sentence-en-hit mark exists');
  assert.equal(hit.textContent, 'world');
});

// Test 3: Narrow card expand/collapse emits PANEL_HOVER to highlight word on the page
await runTest('3. 点击侧栏卡片展开下发 PANEL_HOVER 高亮正文词，收起清除高亮', async () => {
  const { elements, listeners, sentMessages } = setupEnv(null, async (m) => {
    if (m.type === 'GET_PANEL_STATE') {
      return {
        ok: true,
        doc: {
          docId: 'doc-w3',
          paragraphs: {
            p1: {
              paragraphId: 'p1',
              paragraph: sampleMultiZh,
              translation: sampleMultiEn,
              status: 'ok',
              alignmentReady: true,
              tokens: [{ w: '世界', i: 2, s: 2, e: 4 }],
              lexicon: { '世界': { pinyin: 'shì jiè', gloss: 'world', hsk: 3 } },
            },
          },
          cards: {
            paragraphs: [
              {
                paragraphId: 'p1',
                docOrder: 0,
                status: 'ready',
                words: [{ word: '世界', firstIndex: 2, pinyin: 'shì jiè', gloss: 'world', level: 'hsk', hsk: 3 }],
              },
            ],
          },
        },
      };
    }
    return { ok: true };
  });

  await tick(50);
  const list = elements.get('#display-word-list');
  const trigger = list.querySelector('.narrow-card-trigger');

  sentMessages.length = 0;
  trigger.handlers.click();
  await tick(30);

  const hoverExpand = sentMessages.find((m) => m.type === 'PANEL_HOVER' && m.paragraphId === 'p1');
  assert.ok(hoverExpand, 'must emit PANEL_HOVER with paragraphId when expanded');
  assert.deepEqual([...hoverExpand.tokenIds], ['2'], 'PANEL_HOVER must specify tokenIds for page highlight');

  // Click collapse button
  const expArea = list.querySelector('.card-expanded-area');
  const collapseBtn = expArea.querySelector('.expanded-collapse-btn');
  sentMessages.length = 0;
  collapseBtn.handlers.click();
  await tick(30);

  const hoverCollapse = sentMessages.find((m) => m.type === 'PANEL_HOVER' && m.tokenIds?.length === 0);
  assert.ok(hoverCollapse, 'must emit PANEL_HOVER with empty tokenIds when collapsed');
});

// Test 4: R5 wide card uses marker-paired containing sentence without 【n】 leaks.
// A broken marker sequence falls back to the one sentence that contains the word.
await runTest('4. R5 夹具 A/B 带【n】时宽卡仅展示所在句英文且无标记；标记失败时只留所在句', async () => {
  const repro = JSON.parse(
    fs.readFileSync(new URL('./fixtures/r4-wiki-tea-repro.json', import.meta.url), 'utf8')
  );
  const zhA = repro.paragraphA.zh;
  const markedEnA = [
    '【1】In pre-Qin and Han dynasty literature, tea had not yet become a standalone term, and its name was mostly expressed using the loanword 荼 ().',
    '【2】The *Erya: Shi Mu* records: "槚 (), Kǔ Tú."',
    '【3】Guo Pu comments: "The tree is small like a gardenia, its leaves appear in winter and can be boiled into a soup to drink.',
    '【4】Those harvested early are called Tú, those harvested late are called Míng, and one of its names is Chǔn (). The people of Shu call it Kǔ Tú." [11]',
    '【5】Here, 荼 is clearly pointing to the leaf of a woody plant that is "bitter in taste and can be boiled for drinking," matching the characteristics of herbal tea in later generations.',
  ].join(' ');
  const zhB = repro.paragraphB.zh;
  const markedEnB = `【1】${repro.paragraphB.en}`;

  const chunIdxZh = zhA.indexOf('荈');
  const chunIdxEn = markedEnA.indexOf('Chǔn');
  const worldIdxZh = zhB.indexOf('世界');
  const worldIdxEn = markedEnB.indexOf('worldwide');

  const brokenEnA = [
    '【1】In pre-Qin and Han dynasty literature, tea had not yet become a standalone term.',
    '【3】Those harvested early are called Tú, and one of its names is Chǔn ().',
  ].join(' ');

  const { elements } = setupEnv(null, async (m) => {
    if (m.type === 'GET_PANEL_STATE') {
      return {
        ok: true,
        doc: {
          docId: 'doc-w4',
          paragraphs: {
            pA: {
              paragraphId: 'pA',
              paragraph: zhA,
              translation: markedEnA,
              status: 'ok',
              alignmentReady: true,
              links: [{ t: '4', e: 'Chǔn', span: [chunIdxEn, chunIdxEn + 4], status: 'ok' }],
              tokens: [{ w: '荈', i: 4, s: chunIdxZh, e: chunIdxZh + 1 }],
              lexicon: { '荈': { pinyin: 'chuǎn', gloss: 'late-picked tea leaves', hsk: 0 } },
            },
            pB: {
              paragraphId: 'pB',
              paragraph: zhB,
              translation: markedEnB,
              status: 'ok',
              alignmentReady: true,
              links: [{ t: '1', e: 'worldwide', span: [worldIdxEn, worldIdxEn + 9], status: 'ok' }],
              tokens: [{ w: '世界', i: 1, s: worldIdxZh, e: worldIdxZh + 2 }],
              lexicon: { '世界': { pinyin: 'shì jiè', gloss: 'world', hsk: 1 } },
            },
            pBroken: {
              paragraphId: 'pBroken',
              paragraph: zhA,
              translation: brokenEnA,
              status: 'ok',
              alignmentReady: true,
              links: [{ t: '9', e: 'Chǔn', span: [brokenEnA.indexOf('Chǔn'), brokenEnA.indexOf('Chǔn') + 4], status: 'ok' }],
              tokens: [{ w: '荈', i: 9, s: chunIdxZh, e: chunIdxZh + 1 }],
              lexicon: { '荈': { pinyin: 'chuǎn', gloss: 'late-picked tea leaves', hsk: 0 } },
            },
          },
          cards: {
            paragraphs: [
              {
                paragraphId: 'pA',
                docOrder: 0,
                status: 'ready',
                words: [{ word: '荈', firstIndex: 4, pinyin: 'chuǎn', gloss: 'late-picked tea leaves', level: 'common', freqRank: 1200 }],
              },
              {
                paragraphId: 'pB',
                docOrder: 1,
                status: 'ready',
                words: [{ word: '世界', firstIndex: 1, pinyin: 'shì jiè', gloss: 'world', level: 'hsk', hsk: 1 }],
              },
              {
                paragraphId: 'pBroken',
                docOrder: 2,
                status: 'ready',
                words: [{ word: '荈', firstIndex: 9, pinyin: 'chuǎn', gloss: 'late-picked tea leaves', level: 'common', freqRank: 1200 }],
              },
            ],
          },
        },
      };
    }
    return { ok: true };
  });

  await tick(50);
  const list = elements.get('#display-word-list');
  const triggers = list.querySelectorAll('.narrow-card-trigger');
  assert.equal(triggers.length, 3);

  // 4a. Paragraph A: 荈 -> only sentence 4, no 【4】, highlights Chǔn
  triggers[0].handlers.click();
  await tick(30);
  let expArea = list.querySelectorAll('.card-expanded-area')[0];
  let sent = expArea.querySelector('.sentence-en');
  let sentText = textOf(sent);
  assert.equal(/【\s*\d+\s*】/.test(sentText), false, 'Paragraph A wide card must not leak 【n】');
  assert.ok(sentText.includes('Those harvested early are called Tú'), 'Must show containing sentence 4');
  assert.ok(sentText.includes('The people of Shu call it Kǔ Tú." [11]'), 'Must keep full sentence 4 across ().');
  assert.equal(sentText.includes('In pre-Qin'), false, 'Must NOT dump sentence 1');
  assert.equal(sentText.includes('Here, 荼 is clearly'), false, 'Must NOT dump sentence 5');
  assert.equal(sent.querySelector('.sentence-en-hit')?.textContent, 'Chǔn');

  // 4b. Paragraph B: 世界 -> single sentence without 【1】, highlights worldwide
  const triggersAfterA = list.querySelectorAll('.narrow-card-trigger');
  triggersAfterA[1].handlers.click();
  await tick(30);
  expArea = list.querySelector('.card-expanded-area');
  sent = expArea.querySelector('.sentence-en');
  sentText = textOf(sent);
  assert.equal(/【\s*\d+\s*】/.test(sentText), false, 'Paragraph B wide card must strip 【1】');
  assert.ok(sentText.startsWith('As a global beverage'), 'Paragraph B wide card must start directly with sentence text');
  assert.equal(sent.querySelector('.sentence-en-hit')?.textContent, 'worldwide');

  // 4c. Broken markers fall back to the one sentence containing 荈, never the whole paragraph.
  const triggersAfterB = list.querySelectorAll('.narrow-card-trigger');
  triggersAfterB[2].handlers.click();
  await tick(30);
  expArea = list.querySelector('.card-expanded-area');
  sent = expArea.querySelector('.sentence-en');
  sentText = textOf(sent);
  assert.equal(/【\s*\d+\s*】/.test(sentText), false, 'Fallback wide card must strip 【n】 markers');
  assert.ok(sentText.includes('Chǔn'), 'Fallback keeps the sentence that contains the word');
  assert.equal(sentText.includes('In pre-Qin'), false, 'Fallback must not show the rest of the paragraph');
  assert.equal(sent.querySelector('.sentence-en-hit')?.textContent, 'Chǔn');
});

if (failed > 0) {
  process.exit(1);
}
