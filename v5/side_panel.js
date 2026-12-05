const q = new URLSearchParams(location.search),
  tabId0 = Number(q.get('tabId'));
let tabId = tabId0,
  tabUrl = '',
  loading = false,
  generation = 0,
  followVersion = 0,
  latest = null,
  latestSnapshotId = null,
  dismissedLastWord = false,
  queue = [],
  active = null,
  expandedCardKey = null,
  pendingAlignments = new Set(),
  pendingPanelCards = null,
  states = {},
  onOverview = false,
  renderedCardKeys = [],
  panelBilingualOn = true,
  panelBilingualSynced = false;
const aiStates = new Map(),
  browseCardCache = new Map(),
  insertedCards = new Map(),
  panelAlignClicks = new Map();
const aiKey = (item) =>
  JSON.stringify([
    latest?.docId,
    item.paragraphId,
    item.word,
    item.lexicon?.pinyin,
    item.sentenceZh,
    item.sentenceEn,
  ]);
void chrome.storage.local
  .get({ 'v5.bilingualOn': true })
  .then((s) => {
    if (!panelBilingualSynced) {
      panelBilingualOn = s['v5.bilingualOn'] !== false;
      renderCards();
    }
  })
  .catch(() => {});
function removePanelAlignClick(cardKey, entry) {
  const list = panelAlignClicks.get(cardKey);
  if (!list) return;
  const idx = list.indexOf(entry);
  if (idx >= 0) list.splice(idx, 1);
  if (!list.length) panelAlignClicks.delete(cardKey);
}
function clearPanelAlignClicks() {
  for (const list of panelAlignClicks.values())
    for (const entry of list) if (entry?.timer) clearTimeout(entry.timer);
  panelAlignClicks.clear();
}
function toggleCardExpansion(cardKey) {
  if (expandedCardKey === cardKey) {
    expandedCardKey = null;
    active = null;
    send({ type: 'PANEL_HOVER', tabId, paragraphId: null, tokenIds: [] });
  } else {
    expandedCardKey = cardKey;
    const meta = browseCardCache.get(cardKey)?.meta;
    if (meta) {
      const pid = meta.group.paragraphId,
        tokId = String(meta.w.firstIndex);
      send({ type: 'PANEL_HOVER', tabId, paragraphId: pid, tokenIds: [tokId] });
      const p = latest?.paragraphs?.[pid];
      const hasAnyLink = Array.isArray(p?.links) && p.links.some((l) => l && l.e);
      const hasTokLink =
        Array.isArray(p?.links) && p.links.some((l) => l && String(l.t) === tokId && l.e);
      const needsAlign =
        !latest?.dailyCap &&
        p &&
        p.status !== 'align_failed' &&
        p.status !== 'error' &&
        p.status !== 'offline' &&
        (((p.status === 'translated' || p.status === 'fallback' || p.alignmentReady === false) &&
          p.status !== 'ok') ||
          (p.status === 'ok' && hasAnyLink && !hasTokLink));
      if (needsAlign) {
        const lex = p?.lexicon?.[meta.w.word] || {
          pinyin: meta.pinyin,
          gloss: meta.gloss,
          hsk: meta.w.hsk,
        };
        const entry = { timer: null };
        let clicks = panelAlignClicks.get(cardKey);
        if (!clicks) panelAlignClicks.set(cardKey, (clicks = []));
        clicks.push(entry);
        send({
          type: 'WORD_CLICK',
          tabId,
          docId: latest?.docId,
          paragraphId: pid,
          token: { w: meta.w.word, i: Number(tokId), firstIndex: Number(tokId) },
          lexicon: lex,
        })
          .then((res) => {
            if (!res?.ok) {
              removePanelAlignClick(cardKey, entry);
              return;
            }
            if (panelAlignClicks.get(cardKey)?.includes(entry) && !entry.timer) {
              entry.timer = setTimeout(() => {
                entry.timer = null;
                removePanelAlignClick(cardKey, entry);
              }, 1000);
              entry.timer?.unref?.();
            }
          })
          .catch(() => removePanelAlignClick(cardKey, entry));
      }
    }
  }
  if (pendingPanelCards) {
    const pending = pendingPanelCards;
    pendingPanelCards = null;
    applyPanelCards(pending);
  }
  renderCards();
}
const panelHelpersApi =
  typeof ZX_PANEL_HELPERS !== 'undefined'
    ? ZX_PANEL_HELPERS
    : typeof globalThis !== 'undefined' && globalThis.ZX_PANEL_HELPERS
      ? globalThis.ZX_PANEL_HELPERS
      : typeof window !== 'undefined' && window.ZX_PANEL_HELPERS
        ? window.ZX_PANEL_HELPERS
        : null;
const QUOTA_MSG = panelHelpersApi.QUOTA_MSG;
function stripEnMarkers(s, zh) {
  return panelHelpersApi.stripEnMarkers(s, zh);
}
function oneSentenceFallback(zhFull, enFull, word, tokId, tokens) {
  return panelHelpersApi.oneSentenceFallback(zhFull, enFull, word, tokId, tokens);
}
function getContainingSentencePair(zhFull, enFull, word, tokId, tokens, hit, span) {
  return panelHelpersApi.getContainingSentencePair(zhFull, enFull, word, tokId, tokens, hit, span);
}
let offlineExamplesPromise = null,
  zhTagsPromise = null;
function loadOfflineExamples() {
  if (!offlineExamplesPromise)
    offlineExamplesPromise = fetch(chrome.runtime.getURL('data/offline-examples.json'))
      .then((r) => r.json())
      .catch(() => {
        offlineExamplesPromise = null;
        return {};
      });
  return offlineExamplesPromise;
}
function loadZhTags() {
  if (!zhTagsPromise)
    zhTagsPromise = fetch(chrome.runtime.getURL('data/zh-tags.json'))
      .then((r) => r.json())
      .catch(() => {
        zhTagsPromise = null;
        return {};
      });
  return zhTagsPromise;
}
function tatoebaAttr(s) {
  return panelHelpersApi.tatoebaAttr(s);
}
const $ = (s) => document.querySelector(s);
const keyFor = (x) => `${x.word}|${x.pinyin || ''}`;
const send = (message) => chrome.runtime.sendMessage(message).catch(() => {});
/** Scroll the EN highlight into view inside #card-scroll (design-v5: mark + card-scroll overflow). */
function scrollHighlightIntoView(mark) {
  if (!mark || typeof mark.scrollIntoView !== 'function') return;
  mark.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}
globalThis.scrollHighlightIntoView = scrollHighlightIntoView;

function status(text, offline = false) {
  $('#page-status').textContent = text;
  $('#page-status').dataset.state = offline ? 'offline' : '';
}
function cardsProgress(cards) {
  return panelHelpersApi.cardsProgress(cards);
}
function paragraphErrorText(paragraphId) {
  return panelHelpersApi.paragraphErrorText(paragraphId, latest);
}
function browseLoadingSummary(paragraphs, prog) {
  return panelHelpersApi.browseLoadingSummary(paragraphs, prog, {
    tabUrl,
    panelBilingualOn,
    loading,
    latest,
  });
}
function openLegacyLargeCardFromNarrow(group, w, pinyin, gloss) {
  const p = latest?.paragraphs?.[group.paragraphId] || {},
    lex = {
      ...(p.lexicon?.[w.word] || {}),
      ...(w.hsk > 0 ? { hsk: w.hsk } : {}),
      ...(pinyin ? { pinyin } : {}),
      ...(gloss ? { gloss } : {}),
    };
  const keepEn = String(p.translation || '').trim(),
    ready =
      (p.status === 'ok' || p.alignmentReady === true) &&
      p.status !== 'translated' &&
      p.status !== 'fallback';
  const sentenceEn = latest?.dailyCap
    ? QUOTA_MSG
    : keepEn && keepEn !== '待确认'
      ? keepEn
      : !ready
        ? '还没好'
        : '';
  const item = {
    word: w.word,
    tokenId: String(w.firstIndex),
    lexicon: lex,
    paragraphId: group.paragraphId,
    sentenceZh: p.paragraph || '',
    sentenceEn,
    dailyCap: Boolean(latest?.dailyCap),
  };
  dismissedLastWord = false;
  onOverview = false;
  active = item;
  queue = [...queue.filter((x) => x.word !== item.word), item];
  renderCards();
}
function upsertNarrowCardRow(group, w) {
  const cardKey = `${group.paragraphId}::${w.word}`;
  const lex = latest?.paragraphs?.[group.paragraphId]?.lexicon?.[w.word] || {};
  const pinyin =
    typeof w.pinyin === 'string' && w.pinyin
      ? w.pinyin
      : typeof lex.pinyin === 'string'
        ? lex.pinyin
        : '';
  const rawGloss =
    typeof w.gloss === 'string' && w.gloss
      ? w.gloss
      : typeof lex.gloss === 'string'
        ? lex.gloss
        : '';
  const gloss = rawGloss && rawGloss !== '释义待确认' ? rawGloss : '';
  const stateKey = keyFor({ word: w.word, pinyin }),
    wordState = states[stateKey]?.state || '';
  let rec = browseCardCache.get(cardKey);
  if (!rec) {
    const li = document.createElement('li');
    li.className = 'display-list-item narrow-card-item';
    const card = document.createElement('article');
    card.className = 'word-card narrow-card';
    card.dataset.view = 'narrow';
    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'narrow-card-trigger';
    trigger.dataset.cardKey = cardKey;
    trigger.setAttribute('aria-expanded', 'false');
    const top = document.createElement('span');
    top.className = 'narrow-card-top';
    const name = document.createElement('span');
    name.className = 'word-name';
    const level = document.createElement('span');
    level.className = 'word-level';
    top.append(name, level);
    trigger.append(top);
    const actions = document.createElement('div');
    actions.className = 'narrow-card-actions';
    const speakBtn = document.createElement('button');
    speakBtn.type = 'button';
    speakBtn.className = 'narrow-action speak-button';
    speakBtn.textContent = '发音';
    const learnBtn = document.createElement('button');
    learnBtn.type = 'button';
    learnBtn.className = 'narrow-action word-state-button';
    learnBtn.dataset.state = 'learning';
    learnBtn.textContent = '在学';
    actions.append(speakBtn, learnBtn);
    card.append(trigger, actions);
    li.append(card);
    rec = {
      li,
      card,
      trigger,
      actions,
      top,
      name,
      level,
      pyEl: null,
      glossEl: null,
      speakBtn,
      learnBtn,
      expandedEl: null,
      expName: null,
      expLevel: null,
      expPy: null,
      expGloss: null,
      collapseBtn: null,
      meta: { group, w, pinyin, gloss },
    };
    trigger.addEventListener('click', (e) => {
      e?.stopPropagation?.();
      toggleCardExpansion(cardKey);
    });
    card.addEventListener('click', (e) => {
      if (e?.target?.closest?.('.narrow-action')) return;
      if (e?.target?.closest?.('.narrow-card-trigger')) return;
      if (e?.target?.closest?.('.card-expanded-area') && !e?.target?.closest?.('.expanded-head'))
        return;
      toggleCardExpansion(cardKey);
    });
    li.addEventListener('click', (e) => {
      if (e?.target === li) toggleCardExpansion(cardKey);
    });
    speakBtn.addEventListener('click', () => {
      try {
        if (
          typeof speechSynthesis !== 'undefined' &&
          typeof SpeechSynthesisUtterance === 'function'
        ) {
          const u = new SpeechSynthesisUtterance(rec.meta.w.word);
          u.lang = 'zh-CN';
          speechSynthesis.speak(u);
        }
      } catch {}
    });
    learnBtn.addEventListener('click', async () => {
      const k = keyFor({ word: rec.meta.w.word, pinyin: rec.meta.pinyin });
      const cur = states[k]?.state;
      await send({
        type: 'WORD_STATE_SET',
        key: k,
        state: cur === 'learning' ? 'new' : 'learning',
      });
    });
    const hoverPageWord = () => {
      const meta = rec.meta;
      if (!meta) return;
      send({
        type: 'PANEL_HOVER',
        tabId,
        paragraphId: meta.group.paragraphId,
        tokenIds: [String(meta.w.firstIndex)],
      });
    };
    card.addEventListener('pointerenter', hoverPageWord);
    card.addEventListener('pointerleave', () => {
      if (expandedCardKey === cardKey) return;
      send({ type: 'PANEL_HOVER', tabId, paragraphId: null, tokenIds: [] });
    });
    browseCardCache.set(cardKey, rec);
  }
  rec.meta = { group, w, pinyin, gloss };
  rec.li.dataset.paragraphId = group.paragraphId;
  rec.li.dataset.wordKey = cardKey;
  rec.li.dataset.docOrder = String(group.docOrder);
  rec.li.dataset.firstIndex = String(w.firstIndex);
  rec.li.dataset.word = w.word;
  rec.card.dataset.paragraphId = group.paragraphId;
  rec.card.dataset.tokenId = String(w.firstIndex);
  rec.card.dataset.key = stateKey;
  rec.card.dataset.levelKind = w.level === 'hsk' ? 'hsk' : 'common';
  rec.card.dataset.wordState = wordState;
  rec.name.textContent = w.word;
  rec.level.dataset.hsk = String(w.level === 'hsk');
  rec.level.textContent = w.level === 'hsk' && w.hsk > 0 ? `HSK ${w.hsk}` : '常用';
  if (pinyin) {
    if (!rec.pyEl) {
      rec.pyEl = document.createElement('span');
      rec.pyEl.className = 'word-pinyin';
      rec.top.append(rec.pyEl);
    }
    rec.pyEl.textContent = pinyin;
  } else if (rec.pyEl) {
    rec.pyEl.remove?.();
    if (Array.isArray(rec.top.children)) {
      const idx = rec.top.children.indexOf(rec.pyEl);
      if (idx >= 0) rec.top.children.splice(idx, 1);
    }
    rec.pyEl = null;
  }
  if (gloss) {
    if (!rec.glossEl) {
      rec.glossEl = document.createElement('span');
      rec.glossEl.className = 'word-gloss';
      rec.trigger.append(rec.glossEl);
    }
    rec.glossEl.textContent = gloss;
  } else if (rec.glossEl) {
    rec.glossEl.remove?.();
    if (Array.isArray(rec.trigger.children)) {
      const idx = rec.trigger.children.indexOf(rec.glossEl);
      if (idx >= 0) rec.trigger.children.splice(idx, 1);
    }
    rec.glossEl = null;
  }
  rec.speakBtn.setAttribute('aria-label', `发音 ${w.word}`);
  rec.learnBtn.setAttribute('aria-pressed', String(wordState === 'learning'));
  const isExpanded = expandedCardKey === cardKey;
  rec.trigger.setAttribute('aria-expanded', String(isExpanded));
  rec.trigger.hidden = isExpanded;
  if (rec.actions) rec.actions.hidden = isExpanded;
  rec.card.dataset.view = isExpanded ? 'expanded' : 'narrow';
  if (isExpanded) {
    rec.card.classList.add('is-expanded');
    rec.card.classList.add('expanded-card');
  } else {
    rec.card.classList.remove('is-expanded');
    rec.card.classList.remove('expanded-card');
  }
  if (isExpanded) {
    if (!rec.expandedEl) {
      const exp = document.createElement('div');
      exp.className = 'card-expanded-area expanded-area wide-body';
      exp.dataset.expandedArea = 'true';
      rec.card.append(exp);
      rec.expandedEl = exp;
    }
    rec.expandedEl.hidden = false;
  } else if (rec.expandedEl) {
    rec.expandedEl.remove?.();
    if (Array.isArray(rec.card.children)) {
      const idx = rec.card.children.indexOf(rec.expandedEl);
      if (idx >= 0) rec.card.children.splice(idx, 1);
    }
    rec.expandedEl = null;
    rec.expName = null;
    rec.expLevel = null;
    rec.expPy = null;
    rec.expGloss = null;
    rec.collapseBtn = null;
  }
  return { cardKey, li: rec.li, trigger: rec.trigger };
}
function updateBrowseLoadingBox() {
  const loadingBox = $('#display-loading');
  if (!loadingBox) return;
  const rawGroups = Array.isArray(latest?.cards?.paragraphs) ? latest.cards.paragraphs : [];
  const paragraphs = [...rawGroups].sort(
    (a, b) => (Number(a.docOrder) || 0) - (Number(b.docOrder) || 0)
  );
  const prog = cardsProgress(latest?.cards);
  const summary = browseLoadingSummary(paragraphs, prog);
  loadingBox.textContent = summary.text;
  if (loadingBox.dataset) {
    loadingBox.dataset.state = summary.error ? 'error' : '';
    loadingBox.dataset.paused = !panelBilingualOn ? 'true' : 'false';
  }
}
function renderBrowseCards() {
  const loadingBox = $('#display-loading'),
    list = $('#display-word-list');
  const rawGroups = Array.isArray(latest?.cards?.paragraphs) ? latest.cards.paragraphs : [];
  const paragraphs = [...rawGroups].sort(
    (a, b) => (Number(a.docOrder) || 0) - (Number(b.docOrder) || 0)
  );
  if (loadingBox) {
    updateBrowseLoadingBox();
  }
  if (!list || typeof document.createElement !== 'function') return;
  const activeEl = document.activeElement;
  let focusedCardKey = null,
    focusInsideList = false;
  if (activeEl) {
    if (activeEl.dataset?.cardKey) {
      focusedCardKey = activeEl.dataset.cardKey;
      focusInsideList = true;
    } else {
      let cur = activeEl.parentElement;
      while (cur) {
        if (cur === list) {
          focusInsideList = true;
          break;
        }
        if (cur.dataset?.wordKey && !focusedCardKey) focusedCardKey = cur.dataset.wordKey;
        cur = cur.parentElement;
      }
      if (focusInsideList && !focusedCardKey && activeEl.dataset?.wordKey)
        focusedCardKey = activeEl.dataset.wordKey;
    }
  }
  const prevKeys = [...renderedCardKeys],
    newKeys = [],
    triggers = new Map(),
    rows = [];
  for (const group of paragraphs) {
    if (group.status === 'loading') {
      const li = document.createElement('li');
      li.className = panelBilingualOn
        ? 'display-list-item paragraph-status-item paragraph-pending'
        : 'display-list-item paragraph-status-item paragraph-paused';
      li.dataset.paragraphId = group.paragraphId;
      li.dataset.docOrder = String(group.docOrder);
      li.dataset.status = panelBilingualOn ? 'loading' : 'paused';
      li.textContent = panelBilingualOn ? '本段处理中' : '已暂停翻译 · 点词查词可用';
      rows.push(li);
      continue;
    }
    if (group.status === 'error') {
      const li = document.createElement('li');
      li.className = 'display-list-item paragraph-status-item paragraph-error';
      li.dataset.paragraphId = group.paragraphId;
      li.dataset.docOrder = String(group.docOrder);
      li.dataset.status = 'error';
      li.textContent = paragraphErrorText(group.paragraphId);
      rows.push(li);
      continue;
    }
    const words = Array.isArray(group.words)
      ? [...group.words].sort((a, b) => (Number(a.firstIndex) || 0) - (Number(b.firstIndex) || 0))
      : [];
    if (!words.length) {
      const li = document.createElement('li');
      li.className = 'display-list-item paragraph-status-item paragraph-empty';
      li.dataset.paragraphId = group.paragraphId;
      li.dataset.docOrder = String(group.docOrder);
      li.dataset.status = 'ready-empty';
      li.textContent = '本段无可学词';
      rows.push(li);
      continue;
    }
    for (const w of words) {
      const { cardKey, li, trigger } = upsertNarrowCardRow(group, w);
      newKeys.push(cardKey);
      triggers.set(cardKey, trigger);
      rows.push(li);
    }
  }
  for (const cachedKey of [...browseCardCache.keys()])
    if (!newKeys.includes(cachedKey)) browseCardCache.delete(cachedKey);
  if (expandedCardKey && !newKeys.includes(expandedCardKey)) expandedCardKey = null;
  renderedCardKeys = newKeys;
  list.replaceChildren(...rows);
  if (focusInsideList && focusedCardKey) {
    if (!newKeys.includes(focusedCardKey)) {
      const oldIdx = prevKeys.indexOf(focusedCardKey);
      let nextKey = null;
      if (oldIdx >= 0) {
        for (let i = oldIdx + 1; i < prevKeys.length; i++)
          if (newKeys.includes(prevKeys[i])) {
            nextKey = prevKeys[i];
            break;
          }
      }
      if (!nextKey && newKeys.length)
        nextKey = newKeys[Math.min(Math.max(0, oldIdx), newKeys.length - 1)];
      if (nextKey) triggers.get(nextKey)?.focus?.();
      else $('#browse-heading')?.focus?.();
    } else if (document.activeElement !== activeEl && typeof activeEl?.focus === 'function') {
      activeEl.focus();
    }
  }
}
function renderOverview() {
  const rows = latest?.paragraphs || {};
  const ps = Object.values(rows),
    tokens = ps.flatMap((p) => p.tokens || []).filter((t) => /\p{Script=Han}/u.test(t.w));
  const unique = new Set(tokens.map((t) => t.w));
  $('#overview-metrics').textContent =
    `已处理 ${ps.length} 段 · ${tokens.length} 个词次 · ${unique.size} 个去重词`;
  const lexiconByWord = new Map();
  for (const p of ps) {
    if (!p?.lexicon) continue;
    for (const [w, entry] of Object.entries(p.lexicon)) {
      if (!lexiconByWord.has(w)) lexiconByWord.set(w, entry);
    }
  }
  const covered = tokens.filter((t) => {
    const entry = lexiconByWord.get(t.w);
    return entry?.hsk > 0 && entry.hsk <= 4;
  }).length;
  $('#coverage-line').textContent =
    `HSK 4 词汇覆盖估算约 ${tokens.length ? Math.round((covered / tokens.length) * 100) : 0}%`;
  $('#coverage-note').textContent =
    `基于当前页 ${tokens.length} 个已处理词次（不含标点），${covered} 个词条标为 HSK 1–4；只统计可见且处理完成的段落。`;
}
function renderWordCardInto(host, item, cardKey) {
  const entry = item.lexicon || {};
  const rec = cardKey ? browseCardCache.get(cardKey) : null;
  const meta = rec?.meta;
  const wWord = item.word;
  const pinyin = entry.pinyin || meta?.pinyin || item.pinyin || '';
  const rawGloss =
    typeof meta?.w?.gloss === 'string'
      ? meta.w.gloss
      : typeof entry.gloss === 'string'
        ? entry.gloss
        : '';
  const glossVal =
    (entry.gloss && entry.gloss !== '释义待确认'
      ? entry.gloss
      : meta?.gloss || rawGloss || item.gloss || '') || '释义待确认';
  const hskNum = Number(entry.hsk || meta?.w?.hsk || item.hsk || 0);
  const isHsk = entry.hsk > 0 || meta?.w?.level === 'hsk' || item.level === 'hsk' || hskNum > 0;

  host.dataset.key = keyFor({ word: wWord, pinyin });
  host.dataset.wordState = states[host.dataset.key]?.state || '';

  const head = document.createElement('header');
  head.className = 'large-card-header expanded-head wide-head';
  const headLeft = document.createElement('div');
  headLeft.className = 'expanded-head-main';
  const title = document.createElement('h2');
  title.className = 'word-name expanded-word';
  title.textContent = wWord;
  const level = document.createElement('span');
  level.className = 'word-level expanded-level word-hsk';
  level.dataset.hsk = String(isHsk);
  level.textContent = isHsk && hskNum > 0 ? `HSK ${hskNum}` : '常用';
  headLeft.append(title, level);
  const py = document.createElement('span');
  py.className = 'word-pinyin expanded-pinyin py';
  py.textContent = pinyin || '';
  py.hidden = !pinyin;
  headLeft.append(py);
  const headActions = document.createElement('div');
  headActions.className = 'expanded-head-actions';
  const expSpeakBtn = document.createElement('button');
  expSpeakBtn.type = 'button';
  expSpeakBtn.className = 'narrow-action speak-button expanded-speak-btn';
  expSpeakBtn.textContent = '发音';
  expSpeakBtn.setAttribute('aria-label', `发音 ${wWord}`);
  expSpeakBtn.addEventListener('click', (e) => {
    e?.stopPropagation?.();
    try {
      if (
        typeof speechSynthesis !== 'undefined' &&
        typeof SpeechSynthesisUtterance === 'function'
      ) {
        const u = new SpeechSynthesisUtterance(wWord);
        u.lang = 'zh-CN';
        speechSynthesis.speak(u);
      }
    } catch {}
  });
  const collapseBtn = document.createElement('button');
  collapseBtn.type = 'button';
  collapseBtn.className = 'expanded-collapse-btn text-button';
  collapseBtn.textContent = '收起';
  collapseBtn.setAttribute('aria-expanded', 'true');
  collapseBtn.setAttribute('aria-label', `收起 ${wWord}`);
  collapseBtn.addEventListener('click', (e) => {
    e?.stopPropagation?.();
    toggleCardExpansion(cardKey);
  });
  headActions.append(expSpeakBtn, collapseBtn);
  head.append(headLeft, headActions);
  host.append(head);

  if (host.classList?.contains('large-card')) {
    const hsk = document.createElement('p');
    hsk.className = 'word-hsk';
    hsk.textContent = hskNum > 0 ? `HSK ${hskNum}` : 'HSK 未收录';
    host.append(hsk);
  }

  const glossSec = document.createElement('p');
  glossSec.className = 'word-gloss expanded-gloss gloss';
  glossSec.textContent = glossVal;
  host.append(glossSec);

  if (entry.measure) {
    const measure = document.createElement('p');
    measure.textContent = entry.measure;
    host.append(measure);
  }

  const tagHost = document.createElement('div');
  tagHost.className = 'word-tags';
  host.append(tagHost);

  if (item.localAlignLabel) {
    const localNote = document.createElement('p');
    localNote.className = 'local-align-label';
    localNote.textContent = item.localAlignLabel;
    host.append(localNote);
  }

  const quotaMsg = '今天的 AI 额度用完了，明早 8 点恢复';
  const itemQuota = Boolean(item.dailyCap || item.sentenceEn === quotaMsg || latest?.dailyCap);
  const pendingSpecial =
    item.sentenceEn === '还没好' || item.sentenceEn === '对齐失败' || item.sentenceEn === quotaMsg;
  if (pendingSpecial || (itemQuota && !item.sentenceEn)) {
    const pending = document.createElement('p');
    pending.textContent =
      itemQuota && item.sentenceEn !== '还没好' && item.sentenceEn !== '对齐失败'
        ? quotaMsg
        : item.sentenceEn || quotaMsg;
    host.append(pending);
  } else if (item.sentenceEn) {
    const pTokens = latest?.paragraphs?.[item.paragraphId]?.tokens;
    const pairInfo = getContainingSentencePair(
      item.sentenceZh,
      item.sentenceEn,
      item.word,
      item.tokenId,
      pTokens,
      item.highlightEn,
      item.highlightSpan
    );
    const sent = document.createElement('p');
    sent.className = 'sentence-en';
    const en = pairInfo
      ? String(pairInfo.sentenceEn)
      : stripEnMarkers(item.sentenceEn, item.sentenceZh);
    const hit = String(pairInfo?.highlightEn || item.highlightEn || '');
    const span = pairInfo ? pairInfo.highlightSpan : item.highlightSpan;
    let a = -1,
      b = -1;
    if (
      Array.isArray(span) &&
      span.length === 2 &&
      en.slice(span[0], span[1]).toLowerCase() === hit.toLowerCase()
    ) {
      a = span[0];
      b = span[1];
    } else if (hit) {
      const at = en.toLowerCase().indexOf(hit.toLowerCase());
      if (at >= 0) {
        a = at;
        b = at + hit.length;
      }
    }
    if (a >= 0) {
      sent.append(document.createTextNode(en.slice(0, a)));
      const mark = document.createElement('mark');
      mark.className = 'sentence-en-hit';
      mark.textContent = en.slice(a, b);
      sent.append(mark);
      sent.append(document.createTextNode(en.slice(b)));
    } else sent.textContent = en;
    host.append(sent);
  }

  if (item.alignNote) {
    const note = document.createElement('p');
    note.className = 'align-note';
    note.textContent = item.alignNote;
    host.append(note);
  }

  const exHost = document.createElement('section');
  exHost.className = 'offline-examples';
  exHost.innerHTML = '<h3>离线例句</h3>';
  host.append(exHost);

  const currentKey = cardKey,
    currentWord = wWord,
    currentPid = item.paragraphId;
  void (async () => {
    const tags = (await loadZhTags())[wWord] || (await loadZhTags())[entry.word || wWord];
    const simpWord = wWord;
    const tagList = tags || (await loadZhTags())[simpWord] || [];
    if (expandedCardKey !== currentKey) return;
    if (!active || active.word !== currentWord) return;
    if (currentPid && active.paragraphId && String(active.paragraphId) !== String(currentPid))
      return;
    if (tagList.length) {
      tagHost.replaceChildren();
      for (const t of tagList) {
        const b = document.createElement('span');
        b.className = 'tag-badge tag-ref';
        b.textContent = `${t} · 参考`;
        b.title = '来自开放词典标签，未经人工核对';
        tagHost.append(b);
      }
    }
    const pack = await loadOfflineExamples();
    const sents = pack[simpWord] || [];
    if (expandedCardKey !== currentKey) return;
    if (!active || active.word !== currentWord) return;
    if (currentPid && active.paragraphId && String(active.paragraphId) !== String(currentPid))
      return;
    exHost.replaceChildren();
    const h = document.createElement('h3');
    h.textContent = '离线例句';
    exHost.append(h);
    if (!sents.length) {
      const p = document.createElement('p');
      p.className = 'offline-examples-empty';
      p.textContent = '暂无离线例句';
      exHost.append(p);
    } else
      for (const s of sents) {
        const block = document.createElement('figure');
        block.className = 'offline-example';
        const zh = document.createElement('p');
        zh.className = 'example-zh';
        zh.textContent = s.text;
        const en = document.createElement('p');
        en.className = 'example-en';
        en.textContent = s.en || '';
        block.append(zh, en);
        const { label, url } = tatoebaAttr(s);
        const a = document.createElement('a');
        a.className = 'tatoeba-attr';
        a.href = url;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.textContent = label;
        block.append(a);
        exHost.append(block);
      }
  })();

  const controls = document.createElement('div');
  controls.className = 'word-state-controls';
  for (const [state, label] of [
    ['known', '认识'],
    ['learning', '在学'],
    ['ignored', '忽略'],
  ]) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'word-state-button';
    b.dataset.state = state;
    b.setAttribute(
      'aria-pressed',
      String(states[keyFor({ word: wWord, pinyin })]?.state === state)
    );
    b.textContent = label;
    b.addEventListener('click', async () => {
      const k = keyFor({ word: wWord, pinyin });
      const current = states[k]?.state;
      await send({ type: 'WORD_STATE_SET', key: k, state: current === state ? 'new' : state });
    });
    controls.append(b);
  }
  host.append(controls);

  const ai = document.createElement('section');
  ai.className = 'ai-box';
  const h = document.createElement('h3');
  h.textContent = '本句 AI';
  ai.append(h);
  const text = document.createElement('p');
  text.className = 'ai-status';
  const requestKey = aiKey(item),
    aiState = aiStates.get(requestKey);
  text.setAttribute('aria-live', 'polite');
  text.textContent = itemQuota
    ? quotaMsg
    : aiState?.text || '选择一个问题，回答会标为“AI 生成·待审”。';
  ai.append(text);
  for (const [preset, label] of [
    ['explain', '解释'],
    ['examples', '例句'],
    ['grammar', '语法'],
  ]) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.disabled = itemQuota || Boolean(aiState?.pending);
    b.title = itemQuota ? quotaMsg : '';
    b.addEventListener('click', async () => {
      if (itemQuota || aiStates.get(requestKey)?.pending) return;
      const result = { pending: true, text: '正在请求…' };
      aiStates.set(requestKey, result);
      renderCards();
      try {
        const pTokens = latest?.paragraphs?.[item.paragraphId]?.tokens;
        const pairInfo = getContainingSentencePair(
          item.sentenceZh,
          item.sentenceEn,
          item.word,
          item.tokenId,
          pTokens,
          item.highlightEn,
          item.highlightSpan
        );
        const reqZh = pairInfo?.sentenceZh || item.sentenceZh || '';
        const rawEn =
          pairInfo?.sentenceEn || stripEnMarkers(item.sentenceEn || '', item.sentenceZh || '');
        const reqEn = rawEn === '还没好' ? '' : rawEn;
        const response = await send({
          type: 'AI_REQUEST',
          payload: {
            preset,
            word: wWord,
            pinyin: pinyin || '',
            sentenceZh: reqZh,
            sentenceEn: reqEn,
            group: item.group || null,
            pageTitle: (item.pageTitle || '').slice(0, 200),
            lang: 'en',
          },
        });
        result.text =
          response?.ok && response.data?.text
            ? `${response.data.text} · AI 生成·待审`
            : response?.error?.message || 'AI 请求失败，请稍后重试';
      } catch {
        result.text = '连接失败，请稍后重试';
      } finally {
        result.pending = false;
        if (
          expandedCardKey === currentKey &&
          active &&
          active.word === currentWord &&
          (!currentPid ||
            !active.paragraphId ||
            String(active.paragraphId) === String(currentPid)) &&
          aiKey(active) === requestKey
        ) {
          renderCards();
        }
      }
    });
    ai.append(b);
  }
  host.append(ai);

  if (rec) {
    rec.expName = title;
    rec.expLevel = level;
    rec.expPy = py;
    rec.expGloss = glossSec;
    rec.collapseBtn = collapseBtn;
  }

  const hitMark =
    typeof host.querySelector === 'function' ? host.querySelector('.sentence-en-hit') : null;
  if (hitMark) scrollHighlightIntoView(hitMark);
}
function renderWordCards() {
  if (onOverview) return;
  const compact = $('#compact-cards'),
    large = $('#large-card-host');
  if (compact) compact.replaceChildren();
  if (large) large.replaceChildren();
  queue
    .filter((rec) => rec !== active)
    .forEach((rec) => {
      const li = document.createElement('li');
      li.className = 'word-token';
      li.dataset.tokenId = rec.tokenId;
      li.dataset.paragraphId = rec.paragraphId;
      const prevPy = rec.lexicon?.pinyin || rec.pinyin || '';
      li.textContent = prevPy ? `‹ 上一个：${rec.word} ${prevPy}` : `‹ 上一个：${rec.word}`;
      li.addEventListener('click', () => {
        active = rec;
        if (rec.paragraphId && rec.word) expandedCardKey = `${rec.paragraphId}::${rec.word}`;
        renderCards();
      });
      compact?.append(li);
    });
  if ($('#cards-layer')) $('#cards-layer').hidden = true;

  let host = null;
  if (expandedCardKey) {
    host =
      browseCardCache.get(expandedCardKey)?.expandedEl ||
      $('#display-word-list')?.querySelector?.('.card-expanded-area') ||
      $('.card-expanded-area');
  }
  if (!host && panelView === 'ai' && active) {
    if ($('#cards-layer')) $('#cards-layer').hidden = false;
    const card = document.createElement('article');
    card.className = 'large-card word-card';
    renderWordCardInto(card, active, `${active.paragraphId}::${active.word}`);
    large?.append(card);
    return;
  }
  if (!host) return;

  let item = active;
  if (
    (!item || (expandedCardKey && `${item.paragraphId}::${item.word}` !== expandedCardKey)) &&
    expandedCardKey
  ) {
    item = queue.find((x) => `${x.paragraphId}::${x.word}` === expandedCardKey);
    if (!item) {
      const meta = browseCardCache.get(expandedCardKey)?.meta;
      if (meta) {
        const p = latest?.paragraphs?.[meta.group.paragraphId] || {},
          lex = {
            ...(p.lexicon?.[meta.w.word] || {}),
            ...(meta.w.hsk > 0 ? { hsk: meta.w.hsk } : {}),
            ...(meta.pinyin ? { pinyin: meta.pinyin } : {}),
            ...(meta.gloss ? { gloss: meta.gloss } : {}),
          };
        const keepEn = String(p.translation || '').trim(),
          ready =
            (p.status === 'ok' || p.alignmentReady === true) &&
            p.status !== 'translated' &&
            p.status !== 'fallback';
        const sentenceEn = latest?.dailyCap
          ? QUOTA_MSG
          : keepEn && keepEn !== '待确认'
            ? keepEn
            : !ready
              ? '还没好'
              : '';
        const tokId = String(meta.w.firstIndex);
        const link = Array.isArray(p.links) ? p.links.find((l) => String(l.t) === tokId) : null;
        const highlightEn = meta.w.highlightEn || (link && link.e ? link.e : p.highlightEn || '');
        const highlightSpan =
          meta.w.highlightSpan ||
          (link && Array.isArray(link.span)
            ? link.span
            : Array.isArray(p.highlightSpan)
              ? p.highlightSpan
              : null);
        const localAlignLabel =
          meta.w.localAlignLabel ||
          (link?.e || highlightEn
            ? p.localAlignLabel || ''
            : p.localAlignLabel && !Array.isArray(p.links)
              ? p.localAlignLabel
              : '');
        const alignNote =
          meta.w.alignNote !== undefined
            ? meta.w.alignNote
            : link && link.e
              ? ''
              : p.alignNote !== undefined
                ? p.alignNote
                : p.partial
                  ? '部分未译'
                  : link?.status === '待确认'
                    ? '待确认'
                    : !ready
                      ? '还没好'
                      : '';
        item = {
          word: meta.w.word,
          tokenId: tokId,
          lexicon: lex,
          paragraphId: meta.group.paragraphId,
          sentenceZh: p.paragraph || '',
          sentenceEn,
          dailyCap: Boolean(latest?.dailyCap),
          highlightEn,
          highlightSpan,
          localAlignLabel,
          alignNote,
          local: Boolean(p.local || meta.w.local),
          partial: Boolean(p.partial || meta.w.partial),
        };
      }
    }
    if (item) {
      active = item;
      queue = [...queue.filter((x) => x.word !== item.word), item];
    }
  }
  if (!item) return;

  host.replaceChildren();
  renderWordCardInto(host, item, expandedCardKey);
}
let panelView = ['wordbook', 'ai', 'settings'].includes(q.get('view')) ? q.get('view') : 'cards';
function renderCards() {
  renderBrowseCards();
  renderWordCards();
  syncPanelView();
}
function syncPanelView() {
  const views = $('#entry-views');
  const browse = $('#browse-layer');
  if (!views?.querySelectorAll) return;
  for (const button of views.querySelectorAll('button'))
    button.setAttribute('aria-pressed', String(button.dataset.panelView === panelView));
  $('#entry-wordbook').hidden = panelView !== 'wordbook';
  $('#entry-settings').hidden = panelView !== 'settings';
  $('#entry-ai-empty').hidden = panelView !== 'ai' || Boolean(active);
  if (panelView === 'wordbook' || panelView === 'settings' || (panelView === 'ai' && !active)) {
    $('#overview').hidden = true;
    $('#cards-layer').hidden = true;
    if (browse) browse.hidden = true;
  }
  if (panelView === 'ai' && active) {
    $('#overview').hidden = true;
    $('#cards-layer').hidden = false;
    if (browse) browse.hidden = true;
    const ai = $('.ai-box');
    ai?.scrollIntoView?.({ block: 'nearest' });
  }
  if (panelView === 'cards') {
    $('#overview').hidden = true;
    $('#cards-layer').hidden = true;
    if (browse) browse.hidden = false;
  }
  if (panelView === 'wordbook') {
    const list = $('#wordbook-list');
    list.replaceChildren();
    const labels = { known: '认识', learning: '在学', ignored: '忽略' };
    for (const [key, value] of Object.entries(states)) {
      if (!labels[value.state]) continue;
      const row = document.createElement('li');
      const [word, pinyin] = key.split('|');
      row.textContent = `${word} ${pinyin || ''} · ${labels[value.state]}`;
      list.append(row);
    }
    $('#wordbook-empty').hidden = list.children.length > 0;
  }
}
async function renderBallSettings() {
  if (!$('#entry-settings')) return;
  try {
    const saved = await chrome.storage.local.get({
      'v5.ballDisabled': false,
      'v5.ballHiddenSites': [],
    });
    const list = $('#ball-hidden-sites');
    list.replaceChildren();
    $('#ball-hidden-empty').hidden = saved['v5.ballHiddenSites'].length > 0;
    $('#ball-settings-status').textContent = saved['v5.ballDisabled']
      ? '悬浮球已永久隐藏，可点击上方按钮恢复。'
      : '';
    for (const host of saved['v5.ballHiddenSites']) {
      const row = document.createElement('li'),
        label = document.createElement('span'),
        button = document.createElement('button');
      row.style.cssText =
        'display:flex;align-items:center;justify-content:space-between;gap:12px;border-bottom:1px solid var(--line);padding:6px 0';
      label.textContent = host;
      button.type = 'button';
      button.className = 'text-button';
      button.textContent = '删除';
      button.setAttribute('aria-label', '删除 ' + host);
      button.addEventListener('click', async () => {
        try {
          const current = await chrome.storage.local.get({ 'v5.ballHiddenSites': [] });
          await chrome.storage.local.set({
            'v5.ballHiddenSites': current['v5.ballHiddenSites'].filter((site) => site !== host),
          });
        } catch {
          $('#ball-settings-status').textContent = '删除失败，请重试';
        }
      });
      row.append(label, button);
      list.append(row);
    }
  } catch {
    $('#ball-settings-status').textContent = '设置读取失败，请重试';
  }
}
$('#entry-views')?.addEventListener('click', (event) => {
  const view = event.target.dataset.panelView;
  if (!view) return;
  panelView = view;
  onOverview = false;
  renderCards();
  if (view === 'settings') void renderBallSettings();
});
$('#restore-ball')?.addEventListener('click', async () => {
  const reply = await send({ type: 'RESTORE_BALL', tabId });
  $('#ball-settings-status').textContent = reply?.ok
    ? '本页悬浮球已恢复'
    : '恢复失败，请在网页右键菜单中重试';
});
void renderBallSettings();
function resetPage(text) {
  generation++;
  latest = null;
  latestSnapshotId = null;
  dismissedLastWord = false;
  active = null;
  expandedCardKey = null;
  send({ type: 'PANEL_HOVER', tabId, paragraphId: null, tokenIds: [] });
  pendingAlignments.clear();
  clearPanelAlignClicks();
  pendingPanelCards = null;
  queue = [];
  aiStates.clear();
  browseCardCache.clear();
  insertedCards.clear();
  $('#overview').hidden = true;
  if ($('#browse-layer')) $('#browse-layer').hidden = false;
  $('#overview-hint').textContent =
    text === '此页暂不可用' ? '请打开一个中文网页。' : '打开一个中文网页即可开始';
  status(text);
  renderOverview();
  renderCards();
}
const available = () => /^https?:\/\//i.test(tabUrl);
async function followActive() {
  generation++;
  const version = ++followVersion;
  const [t] = await chrome.tabs.query({ active: true, currentWindow: true }).catch(() => []);
  if (version !== followVersion) return;
  tabId = t?.id || 0;
  tabUrl = t?.url || '';
  loading = t?.status === 'loading';
  resetPage(available() ? '正在寻找本页中文段落…' : '此页暂不可用');
  void refresh();
}
async function refresh() {
  if (!available() || loading) return;
  const id = tabId,
    version = ++generation;
  let r;
  try {
    r = await send({ type: 'GET_PANEL_STATE', tabId: id });
  } catch {
    if (version === generation && id === tabId) status('等待本页');
    return;
  }
  if (version !== generation || id !== tabId) return;
  if (!r?.ok) {
    status('等待本页');
    return;
  }
  if (typeof r.bilingualOn === 'boolean') {
    panelBilingualOn = r.bilingualOn;
    panelBilingualSynced = true;
  }
  if (latest?.docId !== r.doc?.docId) {
    latestSnapshotId = null;
    dismissedLastWord = false;
    active = null;
    pendingAlignments.clear();
    clearPanelAlignClicks();
    pendingPanelCards = null;
    queue = [];
    aiStates.clear();
    browseCardCache.clear();
    renderCards();
  }
  const prevCards = latest?.docId === r.doc?.docId ? latest : null;
  latest = r.doc;
  states = r.states || {};
  if (!latest) {
    resetPage('打开一个中文网页即可开始');
    return;
  }
  const incomingSnap = r.doc?.viewport?.snapshotId;
  if (
    prevCards &&
    Number.isInteger(latestSnapshotId) &&
    (!Number.isInteger(incomingSnap) || incomingSnap < latestSnapshotId)
  ) {
    latest.cards = prevCards.cards;
    latest.viewport = prevCards.viewport;
    latest.progress = prevCards.progress;
    latest.paragraphErrors = prevCards.paragraphErrors;
  } else if (Number.isInteger(incomingSnap)) {
    latestSnapshotId = incomingSnap;
  }
  const rows = latest.paragraphs || {};
  const p = Object.values(rows);
  const isQuota = (x) => ['daily_cap', 'quota_exhausted'].includes(x?.error?.code);
  const isAlignFail = (x) => x?.status === 'align_failed' || x?.error?.code === 'align_failed';
  const bad =
    p.find(isQuota) ||
    p.find((x) => x.status === 'offline' || x.status === 'error' || x.status === 'align_failed') ||
    p.find((x) => x.status === 'waiting');
  const error = bad?.error;
  const quota = Boolean(latest.dailyCap) || isQuota(bad);
  const alignFailed = !quota && isAlignFail(bad);
  const waiting =
    !quota && bad?.status === 'waiting'
      ? `请求较多，排队中，约 ${error?.retryDelay || error?.retryAfter || 60} 秒后自动重试`
      : '';
  const issue = quota
    ? QUOTA_MSG
    : waiting ||
      (bad?.status === 'offline' ? '翻译代理无法连接' : alignFailed ? '对齐失败' : '翻译暂不可用');
  const showBad = quota || Boolean(bad);
  status(
    latest.noParagraphs
      ? '未找到中文段落'
      : showBad
        ? `${issue} · 查词可用`
        : p.length || latest.cards?.paragraphs?.length
          ? '已连接本页'
          : '正在寻找本页中文段落…',
    showBad
  );
  $('#overview-hint').textContent = latest.noParagraphs
    ? '滚动或页面加载更多内容后会自动继续检测。'
    : !showBad
      ? '点击正文词语即可查词。'
      : quota || waiting
        ? `${quota ? QUOTA_MSG : waiting} · 查词可用`
        : bad.status === 'offline'
          ? `无法连接 ${error?.host || '翻译代理'}。中国大陆网络可能无法访问 workers.dev；可在设置里更换代理。点击正文词语仍可查词。`
          : alignFailed
            ? '对齐失败 · 查词可用'
            : error?.message || '翻译暂不可用。点击正文词语仍可查词。';
  renderOverview();
  if (latest.lastWord && !dismissedLastWord) {
    active = latest.lastWord;
    queue = [...queue.filter((x) => x.word !== active.word), active];
  }
  renderCards();
}
function showOverview() {
  panelView = 'cards';
  onOverview = false;
  dismissedLastWord = true;
  active = null;
  expandedCardKey = null;
  send({ type: 'PANEL_HOVER', tabId, paragraphId: null, tokenIds: [] });
  if (pendingPanelCards) {
    const pending = pendingPanelCards;
    pendingPanelCards = null;
    applyPanelCards(pending);
  }
  $('#cards-layer').hidden = true;
  $('#overview').hidden = true;
  if ($('#browse-layer')) $('#browse-layer').hidden = false;
  renderCards();
}
$('#overview-toggle').addEventListener('click', showOverview);
$('#back-overview').addEventListener('click', showOverview);
$('#open-options').addEventListener('click', () => chrome.runtime.openOptionsPage());
function applyPanelCards(m) {
  if (!m) return;
  if (latest?.docId && m.docId && m.docId !== latest.docId) return;
  if (
    latest?.docId === m.docId &&
    Number.isInteger(latestSnapshotId) &&
    Number.isInteger(m.snapshotId) &&
    m.snapshotId < latestSnapshotId
  )
    return;
  if (typeof m.bilingualOn === 'boolean') {
    panelBilingualOn = m.bilingualOn;
    panelBilingualSynced = true;
  }
  if (Number.isInteger(m.snapshotId)) latestSnapshotId = m.snapshotId;
  if (!latest)
    latest = {
      docId: m.docId,
      paragraphs: {},
      cards: m.cards,
      progress: m.progress,
      paragraphErrors: m.paragraphErrors || {},
    };
  else {
    latest.cards = m.cards;
    latest.progress = m.progress;
    latest.paragraphErrors = m.paragraphErrors || {};
    if (m.cards?.paragraphs?.length) latest.noParagraphs = false;
    if (insertedCards.size > 0 && Array.isArray(latest.cards?.paragraphs)) {
      for (const ins of insertedCards.values()) {
        let g = latest.cards.paragraphs.find((p) => p.paragraphId === ins.pid);
        if (g) {
          if (!Array.isArray(g.words)) g.words = [];
          if (!g.words.some((w) => w.word === ins.wordObj.word)) {
            g.words.push(ins.wordObj);
            g.words.sort((a, b) => (Number(a.firstIndex) || 0) - (Number(b.firstIndex) || 0));
          }
        } else {
          latest.cards.paragraphs.push({
            paragraphId: ins.pid,
            docOrder: ins.docOrder,
            status: 'ready',
            words: [ins.wordObj],
          });
          latest.cards.paragraphs.sort(
            (a, b) => (Number(a.docOrder) || 0) - (Number(b.docOrder) || 0)
          );
        }
      }
    }
  }
  if (m.cards?.paragraphs?.length && $('#page-status').textContent === '正在寻找本页中文段落…')
    status('已连接本页');
}
chrome.runtime.onMessage.addListener((m) => {
  if (m.type === 'BILINGUAL_STATE' && typeof m.bilingualOn === 'boolean') {
    panelBilingualOn = m.bilingualOn;
    panelBilingualSynced = true;
    if (expandedCardKey) updateBrowseLoadingBox();
    else renderCards();
    return;
  }
  if (m.tabId !== tabId) return;
  if (m.type === 'PANEL_CARDS') {
    if (latest?.docId && m.docId && m.docId !== latest.docId) return;
    if (
      latest?.docId === m.docId &&
      Number.isInteger(latestSnapshotId) &&
      Number.isInteger(m.snapshotId) &&
      m.snapshotId < latestSnapshotId
    )
      return;
    if (expandedCardKey) {
      const expPid =
        browseCardCache.get(expandedCardKey)?.meta?.group?.paragraphId ||
        expandedCardKey.split('::')[0];
      const visList = Array.isArray(m.visible)
        ? m.visible
        : Array.isArray(m.viewport?.visible)
          ? m.viewport.visible
          : Array.isArray(m.cards?.paragraphs)
            ? m.cards.paragraphs.map((g) => g?.paragraphId).filter(Boolean)
            : null;
      const inVisible = visList ? visList.includes(expPid) : true;
      if (inVisible) {
        if (Number.isInteger(m.snapshotId)) latestSnapshotId = m.snapshotId;
        pendingPanelCards = m;
        if (typeof m.bilingualOn === 'boolean' && m.bilingualOn !== panelBilingualOn) {
          panelBilingualOn = m.bilingualOn;
          panelBilingualSynced = true;
          updateBrowseLoadingBox();
        }
        return;
      }
      expandedCardKey = null;
      pendingPanelCards = null;
      applyPanelCards(m);
      renderCards();
      return;
    }
    applyPanelCards(m);
    renderCards();
    return;
  }
  function handlePanelWord(item, m) {
    if (!latest)
      latest = {
        docId: m?.docId || 'doc',
        paragraphs: {},
        cards: { paragraphs: [] },
        progress: null,
        paragraphErrors: {},
      };
    if (!latest.cards) latest.cards = { paragraphs: [] };
    if (!Array.isArray(latest.cards.paragraphs)) latest.cards.paragraphs = [];
    const word = item.word;
    let targetGroup = null,
      targetWord = null;
    if (item.paragraphId) {
      const g = latest.cards.paragraphs.find((p) => p.paragraphId === item.paragraphId);
      if (g && Array.isArray(g.words)) {
        const w = g.words.find((w) => w.word === word);
        if (w) {
          targetGroup = g;
          targetWord = w;
        }
      }
    }
    if (!targetWord) {
      for (const g of latest.cards.paragraphs) {
        if (Array.isArray(g.words)) {
          const w = g.words.find((w) => w.word === word);
          if (w) {
            targetGroup = g;
            targetWord = w;
            break;
          }
        }
      }
    }
    if (targetWord && targetGroup) {
      expandedCardKey = `${targetGroup.paragraphId}::${targetWord.word}`;
    } else {
      let pid = item.paragraphId;
      let docOrder = null;
      if (Number.isFinite(item.docOrder)) docOrder = Number(item.docOrder);
      else if (Number.isFinite(m?.docOrder)) docOrder = Number(m.docOrder);
      else if (pid && latest.cards?.paragraphs) {
        const eg = latest.cards.paragraphs.find((g) => g.paragraphId === pid);
        if (eg && Number.isFinite(eg.docOrder)) docOrder = Number(eg.docOrder);
      }
      if (
        docOrder === null &&
        pid &&
        latest.paragraphs?.[pid] &&
        Number.isFinite(latest.paragraphs[pid].docOrder)
      ) {
        docOrder = Number(latest.paragraphs[pid].docOrder);
      }
      if (
        docOrder === null &&
        pid &&
        latest.cardOrder?.order?.[pid] !== undefined &&
        Number.isFinite(Number(latest.cardOrder.order[pid]))
      ) {
        docOrder = Number(latest.cardOrder.order[pid]);
      }
      if (
        docOrder === null &&
        pid &&
        latest.cardOrder?.contentOrders?.[pid] !== undefined &&
        Number.isFinite(Number(latest.cardOrder.contentOrders[pid]))
      ) {
        docOrder = Number(latest.cardOrder.contentOrders[pid]);
      }
      if (docOrder === null && typeof pid === 'string') {
        const match = /^p(\d+)$/i.exec(pid);
        if (match) docOrder = Number(match[1]);
      }
      if (docOrder === null) docOrder = 0;
      if (!pid) pid = `p_${docOrder}`;
      let firstIndex = 0;
      if (Number.isFinite(item.firstIndex)) firstIndex = Number(item.firstIndex);
      else if (Number.isFinite(Number(item.tokenId))) firstIndex = Number(item.tokenId);
      else if (Number.isFinite(item.token?.i)) firstIndex = Number(item.token.i);
      else if (Number.isFinite(item.token?.firstIndex)) firstIndex = Number(item.token.firstIndex);
      const lex = item.lexicon || latest.paragraphs?.[pid]?.lexicon?.[word] || {};
      const pinyin =
        typeof item.pinyin === 'string' && item.pinyin
          ? item.pinyin
          : typeof lex.pinyin === 'string'
            ? lex.pinyin
            : '';
      const rawGloss =
        typeof item.gloss === 'string' && item.gloss
          ? item.gloss
          : typeof lex.gloss === 'string'
            ? lex.gloss
            : '';
      const gloss = rawGloss && rawGloss !== '释义待确认' ? rawGloss : '';
      const hsk = Number(item.hsk || lex.hsk || 0);
      const freqRank = Number(item.freqRank || lex.freqRank || 0);
      const level =
        item.level || (hsk > 0 ? 'hsk' : freqRank > 0 && freqRank <= 5000 ? 'common' : 'common');
      const wordObj = { word, firstIndex, pinyin, gloss, level, hsk, freqRank };
      let group = latest.cards.paragraphs.find((g) => g.paragraphId === pid);
      if (group) {
        if (!Array.isArray(group.words)) group.words = [];
        const idx = group.words.findIndex((w) => w.word === word);
        if (idx >= 0) {
          group.words[idx] = { ...group.words[idx], ...wordObj };
        } else {
          group.words.push(wordObj);
          group.words.sort((a, b) => (Number(a.firstIndex) || 0) - (Number(b.firstIndex) || 0));
        }
        if (group.status !== 'ready') group.status = 'ready';
      } else {
        group = { paragraphId: pid, docOrder, status: 'ready', words: [wordObj] };
        latest.cards.paragraphs.push(group);
      }
      latest.cards.paragraphs.sort((a, b) => (Number(a.docOrder) || 0) - (Number(b.docOrder) || 0));
      if (!latest.paragraphs) latest.paragraphs = {};
      if (!latest.paragraphs[pid])
        latest.paragraphs[pid] = { paragraphId: pid, docOrder, lexicon: {} };
      if (!latest.paragraphs[pid].lexicon) latest.paragraphs[pid].lexicon = {};
      latest.paragraphs[pid].lexicon[word] = {
        ...(latest.paragraphs[pid].lexicon[word] || {}),
        ...lex,
        pinyin,
        gloss,
        hsk,
        freqRank,
      };
      insertedCards.set(`${pid}::${word}`, { pid, docOrder, wordObj });
      expandedCardKey = `${pid}::${word}`;
    }
  }
  if (m.type === 'PANEL_WORD') {
    if (latest?.docId && (m.docId || m.item?.docId) && (m.docId || m.item?.docId) !== latest.docId)
      return;
    if (Number.isInteger(m.generation) && m.generation < generation) return;
    if (Number.isInteger(m.item?.generation) && m.item.generation < generation) return;
    if (panelView !== 'ai') panelView = 'cards';
    const item = m.item;
    if (!item) return;
    const incomingKey = item.paragraphId ? `${item.paragraphId}::${item.word}` : null;
    const queuedClicks = incomingKey ? panelAlignClicks.get(incomingKey) : null;
    let isPanelClick = false;
    if (queuedClicks?.length) {
      const entry = queuedClicks.shift();
      if (entry?.timer) clearTimeout(entry.timer);
      if (!queuedClicks.length) panelAlignClicks.delete(incomingKey);
      isPanelClick = true;
    }
    const isPendingUpdate = Boolean(
      incomingKey &&
        pendingAlignments.has(incomingKey) &&
        item.sentenceEn !== '还没好' &&
        item.alignNote !== '还没好'
    );
    const isExplicitUpdate = Boolean(m.isUpdate || m.update || item.isUpdate);
    if (isPendingUpdate || isExplicitUpdate || isPanelClick) {
      if (isPendingUpdate) pendingAlignments.delete(incomingKey);
      else if (item.sentenceEn === '还没好' || item.alignNote === '还没好') {
        if (incomingKey) pendingAlignments.add(incomingKey);
      }
      if (expandedCardKey !== incomingKey) {
        return;
      }
    } else if (item.sentenceEn === '还没好' || item.alignNote === '还没好') {
      if (incomingKey) pendingAlignments.add(incomingKey);
    }
    dismissedLastWord = false;
    onOverview = false;
    active = item;
    queue = [...queue.filter((x) => x.word !== item.word), item];
    $('#overview').hidden = true;
    if (item.dailyCap || item.sentenceEn === QUOTA_MSG || latest?.dailyCap) {
      if (latest) latest.dailyCap = true;
      status(`${QUOTA_MSG} · 查词可用`, true);
    }
    if (pendingPanelCards) {
      const pending = pendingPanelCards;
      pendingPanelCards = null;
      applyPanelCards(pending);
    }
    handlePanelWord(item, m);
    renderCards();
  }
  if (m.type === 'PAGE_UPDATED') void refresh();
  if (m.type === 'PAGE_ERROR') resetPage(m.message || '此页暂不可用');
  if (m.type === 'PANEL_HOVER') {
    document
      .querySelectorAll('.word-token.is-active,.narrow-card.is-active')
      .forEach((x) => x.classList.remove('is-active'));
    for (const id of m.tokenIds || [])
      document
        .querySelectorAll(
          `.word-token[data-paragraph-id="${CSS.escape(m.paragraphId)}"][data-token-id="${CSS.escape(String(id))}"],.narrow-card[data-paragraph-id="${CSS.escape(m.paragraphId)}"][data-token-id="${CSS.escape(String(id))}"]`
        )
        .forEach((x) => x.classList.add('is-active'));
  }
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && (changes['v5.ballDisabled'] || changes['v5.ballHiddenSites']))
    void renderBallSettings();
  if (area === 'local' && changes['v5.bilingualOn']) {
    panelBilingualOn = changes['v5.bilingualOn'].newValue !== false;
    panelBilingualSynced = true;
    if (expandedCardKey) updateBrowseLoadingBox();
    else renderCards();
  }
  if (area === 'local' && changes['v5.wordStates']) {
    states = changes['v5.wordStates'].newValue || {};
    renderCards();
  }
});
chrome.tabs.onActivated.addListener(() => {
  void followActive();
});
chrome.tabs.onUpdated.addListener((id, change, t) => {
  if (id !== tabId) return;
  if (change.status === 'loading') {
    tabUrl = t?.url || change.url || tabUrl;
    loading = true;
    resetPage(available() ? '正在寻找本页中文段落…' : '此页暂不可用');
  }
  if (change.status === 'complete') {
    tabUrl = t?.url || change.url || tabUrl;
    loading = false;
    if (available()) void refresh();
    else resetPage('此页暂不可用');
  }
});
void followActive();
