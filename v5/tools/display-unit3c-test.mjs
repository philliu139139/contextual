// Unit 3c: In-place wide card rich content + async update isolation test
// 1. Expanded card contains full English sentence, highlight hit mark, and scrollHighlightIntoView.
// 2. Switching/closing cards discards stale async results (offline examples, tags, AI responses, PANEL_WORD alignment updates).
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
  const listeners = {};
  const defaultFetch = async (url) => {
    const s = String(url);
    if (s.includes('zh-tags')) return { ok: true, json: async () => ({ '茶': ['drink', 'tea'], '躺平': ['slang', 'internet'] }) };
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

// Test 1: Expanded card contains full English sentence, hit mark, and scrollIntoView
await runTest('1. 展开卡包含英文整句、高亮与 scrollHighlightIntoView', async () => {
  calls.length = 0;
  const { ctx, elements, listeners } = setupEnv();
  await tick(50);

  listeners.message({
    type: 'PANEL_WORD',
    tabId: 1,
    item: {
      word: '文献',
      tokenId: '3',
      paragraphId: 'p1',
      sentenceZh: '在先秦两汉文献中，「茶」尚未作为独立字广泛使用。',
      sentenceEn: 'In pre-Qin and Han dynasty texts, the character "茶" (tea) had not yet been widely used.',
      highlightEn: 'texts',
      highlightSpan: [27, 32],
      lexicon: { pinyin: 'wén xiàn', gloss: 'literature / documents' },
    },
  });
  await tick(20);

  const card = elements.get('#display-word-list')?.querySelector('.card-expanded-area');
  assert.ok(card, '展开区存在');
  assert.equal(card.querySelector('.word-name')?.textContent, '文献');
  assert.equal(card.querySelector('.word-pinyin')?.textContent, 'wén xiàn');
  assert.equal(card.querySelector('.word-gloss')?.textContent, 'literature / documents');

  const sent = card.querySelector('.sentence-en');
  assert.ok(sent, '英文整句元素存在');
  assert.match(textOf(sent), /In pre-Qin and Han dynasty texts/);

  const mark = sent.querySelector('.sentence-en-hit');
  assert.ok(mark, '高亮 hit 节点存在');
  assert.equal(mark.textContent, 'texts');

  assert.ok(calls.length >= 1, 'scrollHighlightIntoView 触发');
  const markCall = calls.find((c) => c.tag === 'mark') || calls[0];
  assert.equal(markCall.opts?.block, 'nearest');
  assert.equal(markCall.opts?.inline, 'nearest');
});

// Test 2: First paint keeps 还没好, updates to full English after align
await runTest('2. 待对齐状态展示 还没好，对齐完成后展示整句并清除 还没好', async () => {
  const { elements, listeners } = setupEnv();
  await tick(50);

  listeners.message({
    type: 'PANEL_WORD',
    tabId: 1,
    item: {
      word: '茶',
      tokenId: '0',
      paragraphId: 'p1',
      sentenceZh: '茶是传统饮料。',
      sentenceEn: 'Not ready yet',
      lexicon: { pinyin: 'chá', gloss: 'tea' },
    },
  });
  await tick(20);

  let card = elements.get('#display-word-list')?.querySelector('.card-expanded-area');
  assert.ok(card.children.some((c) => textOf(c) === 'Not ready yet'), '首屏保持 还没好');
  assert.ok(card.children.some((c) => textOf(c) === 'tea'), '本地释义立刻就绪');

  // Align finishes
  listeners.message({
    type: 'PANEL_WORD',
    tabId: 1,
    item: {
      word: '茶',
      tokenId: '0',
      paragraphId: 'p1',
      sentenceZh: '茶是传统饮料。',
      sentenceEn: 'Tea is a traditional beverage.',
      highlightEn: 'Tea',
      highlightSpan: [0, 3],
      lexicon: { pinyin: 'chá', gloss: 'tea' },
    },
  });
  await tick(20);

  card = elements.get('#display-word-list')?.querySelector('.card-expanded-area');
  assert.ok(!card.children.some((c) => textOf(c) === 'Not ready yet'), '对齐后 还没好 被清除');
  const sent = card.querySelector('.sentence-en');
  assert.ok(sent, '英文整句渲染');
  assert.equal(sent.querySelector('.sentence-en-hit')?.textContent, 'Tea');
});

// Test 3: Switching cards discards old in-flight async examples & tags
await runTest('3. 切换卡后旧异步例句与标签不写入新卡', async () => {
  let resolveTagsA, resolveExamplesA;
  const fetchImpl = async (url) => {
    const s = String(url);
    if (s.includes('zh-tags')) {
      return {
        ok: true,
        json: () => new Promise((resolve) => {
          resolveTagsA = () => resolve({ '茶': ['old_tag_A'] });
        }),
      };
    }
    if (s.includes('offline-examples')) {
      return {
        ok: true,
        json: () => new Promise((resolve) => {
          resolveExamplesA = () => resolve({ '茶': [{ id: 999, text: '旧卡例句', en: 'Old card example', by: 'authorA' }] });
        }),
      };
    }
    return { ok: true, json: async () => ({}) };
  };

  const { elements, listeners } = setupEnv(fetchImpl);
  await tick(50);

  // Expand Card A (茶)
  listeners.message({
    type: 'PANEL_WORD',
    tabId: 1,
    item: {
      word: '茶', tokenId: '0', paragraphId: 'p1',
      sentenceZh: '茶是饮料。', sentenceEn: 'Tea is drink.',
      lexicon: { pinyin: 'chá', gloss: 'tea' },
    },
  });
  await tick(20);

  // Switch to Card B (文化) before Card A async promises resolve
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

  // Now resolve Card A's async fetch promises
  if (resolveTagsA) resolveTagsA();
  if (resolveExamplesA) resolveExamplesA();
  await tick(50);

  // Card B must NOT contain Card A's tag or example
  const blobB = textOf(cardB);
  assert.ok(!blobB.includes('old_tag_A'), '新卡文化绝不出现旧卡茶的标签');
  assert.ok(!blobB.includes('旧卡例句'), '新卡文化绝不出现旧卡茶的例句');
  assert.equal(cardB.querySelector('.word-name')?.textContent, '文化');
});

// Test 4: Switching cards discards in-flight AI response
await runTest('4. 切换卡后旧卡 AI 响应不覆写新卡', async () => {
  let resolveAiA;
  const sendImpl = async (m) => {
    if (m.type === 'AI_REQUEST' && m.payload?.word === '茶') {
      return new Promise((resolve) => {
        resolveAiA = () => resolve({ ok: true, data: { text: '茶的AI详细解释' } });
      });
    }
    return { ok: true, data: { text: 'Default' } };
  };

  const { elements, listeners } = setupEnv(null, sendImpl);
  await tick(50);

  // Open Card A (茶)
  listeners.message({
    type: 'PANEL_WORD',
    tabId: 1,
    item: {
      word: '茶', tokenId: '0', paragraphId: 'p1',
      sentenceZh: '茶是饮料。', sentenceEn: 'Tea is drink.',
      lexicon: { pinyin: 'chá', gloss: 'tea' },
    },
  });
  await tick(20);

  let cardA = elements.get('#display-word-list')?.querySelector('.card-expanded-area');
  const aiBox = cardA.querySelector('.ai-box');
  const explainBtn = aiBox.querySelectorAll('button').find((b) => b.textContent === 'Explain');
  assert.ok(explainBtn, '解释按钮存在');

  // Trigger AI request on Card A
  void explainBtn.handlers.click();
  await tick(10);
  assert.equal(cardA.querySelector('.ai-status')?.textContent, 'Asking AI…');

  // User switches to Card B (文化)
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

  // Now resolve Card A's AI response
  if (resolveAiA) resolveAiA();
  await tick(50);

  // Card B must remain displayed and not have Card A's AI answer
  cardB = elements.get('#display-word-list')?.querySelector('.card-expanded-area');
  assert.equal(cardB.querySelector('.word-name')?.textContent, '文化');
  assert.ok(!textOf(cardB).includes('茶的AI详细解释'), '新卡文化绝不出现旧卡茶的AI回答');
});

// Test 5: Switching/closing cards discards stale async PANEL_WORD alignment update
await runTest('5. 切换卡或收起后，旧卡异步对齐更新不覆写新卡，也不重新弹起已关闭卡', async () => {
  const { elements, listeners } = setupEnv();
  await tick(50);

  // 5a: Switch card before alignment completes
  listeners.message({
    type: 'PANEL_WORD',
    tabId: 1,
    item: {
      word: '茶', tokenId: '0', paragraphId: 'p1',
      sentenceZh: '茶是饮料。', sentenceEn: 'Not ready yet',
      lexicon: { pinyin: 'chá', gloss: 'tea' },
    },
  });
  await tick(20);

  // Switch to 文化
  listeners.message({
    type: 'PANEL_WORD',
    tabId: 1,
    item: {
      word: '文化', tokenId: '1', paragraphId: 'p1',
      sentenceZh: '文化悠久。', sentenceEn: 'Culture is old.',
      lexicon: { pinyin: 'wén huà', gloss: 'culture' },
    },
  });
  await tick(20);

  // Stale async alignment for 茶 arrives
  listeners.message({
    type: 'PANEL_WORD',
    tabId: 1,
    item: {
      word: '茶', tokenId: '0', paragraphId: 'p1',
      sentenceZh: '茶是饮料。', sentenceEn: 'Tea is aligned.',
      lexicon: { pinyin: 'chá', gloss: 'tea' },
    },
  });
  await tick(20);

  let curCard = elements.get('#display-word-list')?.querySelector('.card-expanded-area');
  assert.equal(curCard.querySelector('.word-name')?.textContent, '文化', '保持当前文化卡片展开，未被茶覆写');
  assert.ok(!textOf(curCard).includes('Tea is aligned'), '未将旧卡对齐文案写入新卡');

  // 5b: Close card before alignment completes -> stale alignment does NOT reopen
  listeners.message({
    type: 'PANEL_WORD',
    tabId: 1,
    item: {
      word: '咖啡', tokenId: '2', paragraphId: 'p2',
      sentenceZh: '咖啡很苦。', sentenceEn: 'Not ready yet',
      lexicon: { pinyin: 'kā fēi', gloss: 'coffee' },
    },
  });
  await tick(20);

  let coffeeCard = elements.get('#display-word-list')?.querySelector('.card-expanded-area');
  assert.equal(coffeeCard.querySelector('.word-name')?.textContent, '咖啡');

  // Click collapse button
  const collapseBtn = coffeeCard.querySelector('.expanded-collapse-btn');
  assert.ok(collapseBtn, '收起按钮存在');
  collapseBtn.handlers.click();
  await tick(20);

  assert.equal(elements.get('#display-word-list')?.querySelector('.card-expanded-area'), null, '卡片已收起');

  // Stale async alignment for 咖啡 arrives
  listeners.message({
    type: 'PANEL_WORD',
    tabId: 1,
    item: {
      word: '咖啡', tokenId: '2', paragraphId: 'p2',
      sentenceZh: '咖啡很苦。', sentenceEn: 'Coffee is bitter.',
      lexicon: { pinyin: 'kā fēi', gloss: 'coffee' },
    },
  });
  await tick(20);

  assert.equal(elements.get('#display-word-list')?.querySelector('.card-expanded-area'), null, '已收起的卡片绝不因异步对齐到达而重新展开');
});

if (failed > 0) {
  console.error(`Unit 3c tests failed: ${failed}`);
  process.exit(1);
} else {
  console.log('ALL Unit 3c tests passed!');
  process.exit(0);
}
