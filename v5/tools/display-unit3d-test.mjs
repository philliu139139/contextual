// Unit 3d: Equivalence & race condition deterministic tests
// 1. Direct narrow card first expand vs PANEL_WORD equivalence
// 2. Async examples suspended assertion before card switch
// 3. Same-key A->B->A delayed response does not overwrite outside cards & does not duplicate
// 4. Stale docId/generation PANEL_WORD does not overwrite current card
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
    textContent: '', className: '', hidden: false, attrs: {}, parentElement: null,
    append(...items) {
      for (const it of items) {
        if (it == null) continue;
        if (typeof it === 'string' || typeof it === 'number') {
          this.children.push({ tag: '#text', textContent: String(it), children: [], parentElement: this });
        } else {
          it.parentElement = this;
          this.children.push(it);
        }
      }
    },
    replaceChildren(...items) {
      this.children = [];
      this.textContent = '';
      this.append(...items);
    },
    setAttribute(k, v) { this.attrs[k] = v; },
    getAttribute(k) { return this.attrs[k] ?? null; },
    addEventListener(type, fn) {
      this.handlers[type] = fn;
      (this.handlers['_' + type] ||= []).push(fn);
    },
    click() {
      const ev = { stopPropagation() {}, preventDefault() {}, target: this };
      if (Array.isArray(this.handlers._click) && this.handlers._click.length) {
        for (const fn of this.handlers._click) fn(ev);
      } else if (typeof this.handlers.click === 'function') {
        this.handlers.click(ev);
      }
    },
    remove() {
      if (this.parentElement && Array.isArray(this.parentElement.children)) {
        const idx = this.parentElement.children.indexOf(this);
        if (idx >= 0) this.parentElement.children.splice(idx, 1);
      }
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
  const listeners = {};
  const defaultFetch = async (url) => {
    const s = String(url);
    if (s.includes('zh-tags')) return { ok: true, json: async () => ({ '茶': ['drink', 'tea'], '文化': ['culture'], '文献': ['history'] }) };
    if (s.includes('offline-examples')) return { ok: true, json: async () => ({ '茶': [{ id: 101, text: '茶是好饮料。', en: 'Tea is a great beverage.', by: 'alice' }] }) };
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
        sendMessage: async (m) => sendImpl ? sendImpl(m) : { ok: true, data: { text: 'AI answer' } },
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
  const source = fs.readFileSync(new URL('../side_panel.js', import.meta.url), 'utf8');
  vm.runInContext(fs.readFileSync(new URL('../lib/panel-helpers.js', import.meta.url), 'utf8'), ctx); vm.runInContext(source, ctx);
  return { ctx, elements, listeners };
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

// Test 1: Step 1 repro & equivalence test
await runTest('1. 直接点侧栏窄卡首次展开 vs 正文点词走 PANEL_WORD 等价性', async () => {
  const paragraphData = {
    paragraphId: 'p1',
    paragraph: '在先秦两汉文献中，「茶」尚未作为独立字广泛使用。',
    translation: 'In pre-Qin and Han dynasty texts, the character "茶" (tea) had not yet been widely used.',
    status: 'ok',
    alignmentReady: true,
    local: true,
    partial: true,
    localAlignLabel: 'Local alignment (reference)',
    links: [
      { t: '3', e: 'texts', span: [27, 32], status: 'ok' },
    ],
    tokens: [
      { w: '在', i: 0 }, { w: '先秦', i: 1 }, { w: '两汉', i: 2 }, { w: '文献', i: 3 },
      { w: '尚未', i: 9 },
    ],
    lexicon: {
      '文献': { pinyin: 'wén xiàn', gloss: 'literature / documents' },
      '尚未': { pinyin: 'shàng wèi', gloss: 'not yet' },
    },
  };

  const cardGroup = {
    paragraphId: 'p1',
    docOrder: 0,
    status: 'ready',
    words: [
      {
        word: '文献',
        firstIndex: 3,
        pinyin: 'wén xiàn',
        gloss: 'literature / documents',
        level: 'common',
      },
      {
        word: '尚未',
        firstIndex: 9,
        pinyin: 'shàng wèi',
        gloss: 'not yet',
        level: 'common',
      },
    ],
  };

  const doc = {
    docId: 'doc-u3d',
    paragraphs: { p1: paragraphData },
    cards: { paragraphs: [cardGroup] },
  };

  // Branch A: Directly click narrow card first expand
  const sendImplA = async (m) => {
    if (m.type === 'GET_PANEL_STATE') {
      return { ok: true, doc: JSON.parse(JSON.stringify(doc)) };
    }
    return { ok: true };
  };
  const envA = setupEnv(null, sendImplA);
  await tick(50);

  const listA = envA.elements.get('#display-word-list');
  const triggerA = listA?.querySelector('.narrow-card-trigger');
  assert.ok(triggerA, '侧栏窄卡 trigger 必须存在');

  triggerA.click();
  await tick(30);

  const cardA = listA?.querySelector('.card-expanded-area');
  assert.ok(cardA, '点击窄卡后展开区必须存在 (A)');

  // Branch B: User clicks word in webpage -> triggers PANEL_WORD
  const sendImplB = async (m) => {
    if (m.type === 'GET_PANEL_STATE') {
      return { ok: true, doc: JSON.parse(JSON.stringify(doc)) };
    }
    return { ok: true };
  };
  const envB = setupEnv(null, sendImplB);
  await tick(50);

  envB.listeners.message({
    type: 'PANEL_WORD',
    tabId: 1,
    docId: 'doc-u3d',
    item: {
      word: '文献',
      tokenId: '3',
      paragraphId: 'p1',
      sentenceZh: paragraphData.paragraph,
      sentenceEn: paragraphData.translation,
      highlightEn: 'texts',
      highlightSpan: [27, 32],
      localAlignLabel: 'Local alignment (reference)',
      alignNote: '',
      local: true,
      lexicon: { pinyin: 'wén xiàn', gloss: 'literature / documents' },
    },
  });
  await tick(30);

  const listB = envB.elements.get('#display-word-list');
  const cardB = listB?.querySelector('.card-expanded-area');
  assert.ok(cardB, 'PANEL_WORD 后展开区必须存在 (B)');

  // Assert equivalence between A and B
  const sentA = cardA.querySelector('.sentence-en');
  const sentB = cardB.querySelector('.sentence-en');
  assert.ok(sentA, 'A 必须有英文整句');
  assert.ok(sentB, 'B 必须有英文整句');
  assert.equal(textOf(sentA), textOf(sentB), '英文整句必须等价');

  const hitA = cardA.querySelector('.sentence-en-hit');
  const hitB = cardB.querySelector('.sentence-en-hit');
  assert.ok(hitB, 'B 必须有 .sentence-en-hit 高亮');
  assert.ok(hitA, 'A 必须有 .sentence-en-hit 高亮');
  assert.equal(hitA?.textContent, hitB?.textContent, '.sentence-en-hit 高亮内容必须等价');

  const localLabelA = cardA.querySelector('.local-align-label');
  const localLabelB = cardB.querySelector('.local-align-label');
  assert.ok(localLabelB, 'B 必须有本地对齐标签');
  assert.ok(localLabelA, 'A 必须有本地对齐标签');
  assert.equal(localLabelA?.textContent, localLabelB?.textContent, '本地对齐标签必须等价');

  const noteA = cardA.querySelector('.align-note');
  const noteB = cardB.querySelector('.align-note');
  assert.equal(noteA ? textOf(noteA) : null, noteB ? textOf(noteB) : null, 'alignNote 必须等价');

  // Case 1b: Unlinked word (尚未) in partial paragraph: equivalence for alignNote ('Partially translated') and no fake highlight
  const triggerUnlinkedA = listA?.querySelectorAll('.narrow-card-trigger')?.find(t => t.dataset?.cardKey === 'p1::尚未');
  assert.ok(triggerUnlinkedA, '未对齐词尚未 trigger 存在');
  triggerUnlinkedA.click();
  await tick(30);
  const cardUnlinkedA = listA?.querySelector('.card-expanded-area');
  assert.ok(cardUnlinkedA, '未对齐词展开区存在 (A)');

  envB.listeners.message({
    type: 'PANEL_WORD',
    tabId: 1,
    docId: 'doc-u3d',
    item: {
      word: '尚未',
      tokenId: '9',
      paragraphId: 'p1',
      sentenceZh: paragraphData.paragraph,
      sentenceEn: paragraphData.translation,
      highlightEn: '',
      highlightSpan: null,
      localAlignLabel: '',
      alignNote: 'Partially translated',
      partial: true,
      lexicon: { pinyin: 'shàng wèi', gloss: 'not yet' },
    },
  });
  await tick(30);
  const cardUnlinkedB = listB?.querySelector('.card-expanded-area');
  assert.ok(cardUnlinkedB, '未对齐词展开区存在 (B)');

  assert.equal(textOf(cardUnlinkedA.querySelector('.sentence-en')), textOf(cardUnlinkedB.querySelector('.sentence-en')), '未对齐词英文整句等价');
  assert.equal(cardUnlinkedA.querySelector('.sentence-en-hit'), null, '未对齐词不得无中生有高亮 (A)');
  assert.equal(cardUnlinkedB.querySelector('.sentence-en-hit'), null, '未对齐词不得无中生有高亮 (B)');
  assert.equal(cardUnlinkedA.querySelector('.local-align-label'), null, '未对齐词无本地对齐标签 (A)');
  assert.equal(cardUnlinkedB.querySelector('.local-align-label'), null, '未对齐词无本地对齐标签 (B)');
  assert.equal(textOf(cardUnlinkedA.querySelector('.align-note')), 'Partially translated', '未对齐词 alignNote 等价于 部分未译 (A)');
  assert.equal(textOf(cardUnlinkedB.querySelector('.align-note')), 'Partially translated', '未对齐词 alignNote 等价于 部分未译 (B)');
});

// Test 2: (a) 异步 examples 请求先 assert 已挂起再换卡，释放后不写入新卡
await runTest('2. (a) 异步 examples 请求先 assert 已挂起再换卡，释放后不写入新卡', async () => {
  let examplesSuspended = false;
  let resolveExamplesA = null;

  const fetchImpl = async (url) => {
    const s = String(url);
    if (s.includes('zh-tags')) {
      return {
        ok: true,
        json: async () => ({ '茶': ['drink', 'tea'], '文化': ['heritage'] }),
      };
    }
    if (s.includes('offline-examples')) {
      return {
        ok: true,
        json: () => new Promise((resolve) => {
          if (!resolveExamplesA) {
            examplesSuspended = true;
            resolveExamplesA = resolve;
          } else {
            resolve({ '文化': [{ id: 201, text: '文化很悠久。', en: 'Culture is ancient.', by: 'bob' }] });
          }
        }),
      };
    }
    return { ok: true, json: async () => ({}) };
  };

  const { elements, listeners } = setupEnv(fetchImpl);
  await tick(50);

  listeners.message({
    type: 'PANEL_WORD',
    tabId: 1,
    item: {
      word: '茶', tokenId: '0', paragraphId: 'p1',
      sentenceZh: '茶是好饮料。', sentenceEn: 'Tea is a great beverage.',
      lexicon: { pinyin: 'chá', gloss: 'tea' },
    },
  });
  await tick(20);

  assert.equal(examplesSuspended, true, 'offline-examples 请求必须已处于挂起状态');
  assert.ok(resolveExamplesA, 'resolveExamplesA 句柄必须已捕获');

  listeners.message({
    type: 'PANEL_WORD',
    tabId: 1,
    item: {
      word: '文化', tokenId: '1', paragraphId: 'p1',
      sentenceZh: '文化很悠久。', sentenceEn: 'Culture is ancient.',
      lexicon: { pinyin: 'wén huà', gloss: 'culture' },
    },
  });
  await tick(20);

  let cardB = elements.get('#display-word-list')?.querySelector('.card-expanded-area');
  assert.equal(cardB.querySelector('.word-name')?.textContent, '文化');

  resolveExamplesA({
    '茶': [{ id: 999, text: '旧卡茶例句。', en: 'Old card tea example.', by: 'authorA' }],
  });
  await tick(50);

  cardB = elements.get('#display-word-list')?.querySelector('.card-expanded-area');
  assert.equal(cardB.querySelector('.word-name')?.textContent, '文化');
  const blobB = textOf(cardB);
  assert.ok(!blobB.includes('旧卡茶例句'), '新卡文化绝不出现旧卡茶的例句 (ZH)');
  assert.ok(!blobB.includes('Old card tea example'), '新卡文化绝不出现旧卡茶的例句 (EN)');
});

// Test 3: (b) 同 key A→B→A，第一次 A 的迟到结果不覆盖第二次 A 之外的卡且不重复
await runTest('3. (b) 同 key A→B→A，第一次 A 的迟到结果不覆盖第二次 A 之外的卡且不重复', async () => {
  let resolveAiA1 = null;
  const sendImpl = async (m) => {
    if (m.type === 'AI_REQUEST' && m.payload?.word === '茶' && !resolveAiA1) {
      return new Promise((resolve) => {
        resolveAiA1 = resolve;
      });
    }
    if (m.type === 'AI_REQUEST') {
      return { ok: true, data: { text: `${m.payload?.word}的新AI回答` } };
    }
    return { ok: true };
  };

  const { elements, listeners } = setupEnv(null, sendImpl);
  await tick(50);

  listeners.message({
    type: 'PANEL_WORD',
    tabId: 1,
    item: {
      word: '茶', tokenId: '0', paragraphId: 'p1',
      sentenceZh: '茶是好饮料。', sentenceEn: 'Tea is drink.',
      lexicon: { pinyin: 'chá', gloss: 'tea' },
    },
  });
  await tick(20);

  let cardA = elements.get('#display-word-list')?.querySelector('.card-expanded-area');
  const explainBtn = cardA.querySelector('.ai-box')?.querySelectorAll('button')?.find((b) => b.textContent === 'Explain');
  assert.ok(explainBtn, 'Card A 解释按钮存在');
  explainBtn.click();
  await tick(10);
  assert.ok(resolveAiA1, 'A1 AI 请求已发送并挂起');

  listeners.message({
    type: 'PANEL_WORD',
    tabId: 1,
    item: {
      word: '文化', tokenId: '1', paragraphId: 'p1',
      sentenceZh: '文化很悠久。', sentenceEn: 'Culture is ancient.',
      lexicon: { pinyin: 'wén huà', gloss: 'culture' },
    },
  });
  await tick(20);

  let cardB = elements.get('#display-word-list')?.querySelector('.card-expanded-area');
  assert.equal(cardB.querySelector('.word-name')?.textContent, '文化');

  listeners.message({
    type: 'PANEL_WORD',
    tabId: 1,
    item: {
      word: '茶', tokenId: '0', paragraphId: 'p1',
      sentenceZh: '茶是好饮料。', sentenceEn: 'Tea is drink.',
      lexicon: { pinyin: 'chá', gloss: 'tea' },
    },
  });
  await tick(20);

  resolveAiA1({ ok: true, data: { text: '第一代茶的AI回答' } });
  await tick(50);

  cardA = elements.get('#display-word-list')?.querySelector('.card-expanded-area');
  assert.equal(cardA.querySelector('.word-name')?.textContent, '茶');

  const aiBoxes = cardA.querySelectorAll('.ai-box');
  assert.equal(aiBoxes.length, 1, 'AI 区域无重复');

  const explainButtons = cardA.querySelector('.ai-box').querySelectorAll('button').filter((b) => b.textContent === 'Explain');
  assert.equal(explainButtons.length, 1, '解释按钮数量无重复');

  const statusTexts = cardA.querySelector('.ai-box').querySelectorAll('.ai-status');
  assert.equal(statusTexts.length, 1, '状态文案节点无重复');
});

// Test 4: (c) 旧 docId/generation 的迟到 PANEL_WORD 不覆盖当前卡
await runTest('4. (c) 旧 docId/generation 的迟到 PANEL_WORD 不覆盖当前卡', async () => {
  const currentDoc = {
    docId: 'doc-current',
    paragraphs: {
      p2: {
        paragraphId: 'p2',
        paragraph: '咖啡很苦。',
        translation: 'Coffee is bitter.',
        status: 'ok',
        alignmentReady: true,
        links: [{ t: '0', e: 'Coffee', span: [0, 6], status: 'ok' }],
        lexicon: { '咖啡': { pinyin: 'kā fēi', gloss: 'coffee' } },
      },
    },
    cards: {
      paragraphs: [
        {
          paragraphId: 'p2',
          docOrder: 0,
          status: 'ready',
          words: [{ word: '咖啡', firstIndex: 0, pinyin: 'kā fēi', gloss: 'coffee', level: 'common' }],
        },
      ],
    },
  };

  const sendImpl = async (m) => {
    if (m.type === 'GET_PANEL_STATE') {
      return { ok: true, doc: JSON.parse(JSON.stringify(currentDoc)) };
    }
    return { ok: true };
  };

  const { elements, listeners, ctx } = setupEnv(null, sendImpl);
  await tick(50);

  listeners.message({
    type: 'PANEL_WORD',
    tabId: 1,
    docId: 'doc-current',
    item: {
      word: '咖啡',
      tokenId: '0',
      paragraphId: 'p2',
      sentenceZh: '咖啡很苦。',
      sentenceEn: 'Coffee is bitter.',
      docId: 'doc-current',
      lexicon: { pinyin: 'kā fēi', gloss: 'coffee' },
    },
  });
  await tick(20);

  let curCard = elements.get('#display-word-list')?.querySelector('.card-expanded-area');
  assert.equal(curCard?.querySelector('.word-name')?.textContent, '咖啡', '当前卡片咖啡展开');

  // Case c1: Stale PANEL_WORD from old docId: 'doc-old'
  listeners.message({
    type: 'PANEL_WORD',
    tabId: 1,
    docId: 'doc-old',
    item: {
      word: '茶',
      tokenId: '0',
      paragraphId: 'p1',
      sentenceZh: '旧文档茶。',
      sentenceEn: 'Old doc tea.',
      docId: 'doc-old',
      lexicon: { pinyin: 'chá', gloss: 'tea' },
    },
  });
  await tick(20);

  curCard = elements.get('#display-word-list')?.querySelector('.card-expanded-area');
  assert.equal(curCard?.querySelector('.word-name')?.textContent, '咖啡', '旧 docId 的迟到 PANEL_WORD 绝不覆盖当前卡');
  assert.ok(!textOf(curCard).includes('Old doc tea'), '旧文档文案不得写入当前卡');

  // Case c2: Stale PANEL_WORD with older generation
  const currentGen = vm.runInContext('generation', ctx);
  listeners.message({
    type: 'PANEL_WORD',
    tabId: 1,
    generation: currentGen - 1,
    item: {
      word: '茶',
      tokenId: '0',
      paragraphId: 'p1',
      sentenceZh: '旧代次茶。',
      sentenceEn: 'Old gen tea.',
      generation: currentGen - 1,
      lexicon: { pinyin: 'chá', gloss: 'tea' },
    },
  });
  await tick(20);

  curCard = elements.get('#display-word-list')?.querySelector('.card-expanded-area');
  assert.equal(curCard?.querySelector('.word-name')?.textContent, '咖啡', '旧 generation 的迟到 PANEL_WORD 绝不覆盖当前卡');
  assert.ok(!textOf(curCard).includes('Old gen tea'), '旧代次文案不得写入当前卡');
});

if (failed > 0) {
  console.error(`Unit 3d tests failed: ${failed}`);
  process.exit(1);
} else {
  console.log('ALL Unit 3d tests passed!');
  process.exit(0);
}
