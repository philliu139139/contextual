(function (root) {
  // Finalized frequency threshold for common non-HSK words (COMMON_FREQ_MAX = 5000).
  const COMMON_FREQ_MAX = 5000;
  const HAN_RE = /\p{Script=Han}/u;

  // Embedded fallback copy of v5/data/function-word-stoplist.json for non-Node environments
  // (e.g. Chrome Extension importScripts / VM without require). Node reads the JSON directly.
  const DEFAULT_FUNCTION_WORD_LIST = [
    '是',
    '的',
    '了',
    '在',
    '和',
    '以',
    '及',
    '也',
    '都',
    '就',
    '而',
    '与',
    '或',
    '之',
    '其',
    '为',
    '被',
    '把',
    '对',
    '从',
    '得',
    '地',
    '于',
    '则',
    '给',
    '等',
    '與',
    '為',
    '爲',
    '從',
    '對',
    '於',
    '則',
    '給',
  ];

  function extractStoplistWords(source) {
    if (!source) return null;
    if (source instanceof Set) return Array.from(source).filter((w) => typeof w === 'string' && w);
    if (Array.isArray(source)) return source.filter((w) => typeof w === 'string' && w);
    if (typeof source === 'object' && Array.isArray(source.words)) {
      return source.words.filter((w) => typeof w === 'string' && w);
    }
    return null;
  }

  function loadDefaultStoplistWords() {
    if (typeof require === 'function') {
      try {
        const loaded = extractStoplistWords(require('../data/function-word-stoplist.json'));
        if (loaded && loaded.length > 0) return loaded;
      } catch {
        // Fall back to global/embedded list when JSON is unavailable in bundled contexts.
      }
    }
    const fromGlobal = extractStoplistWords(root.ZX_FUNCTION_WORD_STOPLIST);
    if (fromGlobal && fromGlobal.length > 0) return fromGlobal;
    return DEFAULT_FUNCTION_WORD_LIST.slice();
  }

  const FUNCTION_WORD_STOPLIST = Object.freeze(loadDefaultStoplistWords());
  let defaultStoplistSet = new Set(FUNCTION_WORD_STOPLIST);

  if (
    typeof require !== 'function' &&
    typeof fetch === 'function' &&
    typeof chrome !== 'undefined' &&
    chrome.runtime &&
    typeof chrome.runtime.getURL === 'function'
  ) {
    try {
      Promise.resolve(fetch(chrome.runtime.getURL('data/function-word-stoplist.json')))
        .then((res) => (res && res.ok ? res.json() : null))
        .then((json) => {
          const loaded = extractStoplistWords(json);
          if (loaded && loaded.length > 0) {
            defaultStoplistSet = new Set(loaded);
          }
        })
        .catch(() => {});
    } catch {
      // Ignore runtime fetch errors in offline/mocked contexts.
    }
  }

  function toStoplistSet(stoplist) {
    if (!stoplist) return defaultStoplistSet;
    if (stoplist instanceof Set) return stoplist;
    const words = extractStoplistWords(stoplist);
    return words ? new Set(words) : defaultStoplistSet;
  }

  function isFunctionWord(word, stoplist) {
    if (typeof word !== 'string' || !word) return false;
    return toStoplistSet(stoplist).has(word);
  }

  function toPositiveInt(value) {
    const n = Number(value);
    return Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0;
  }

  function classifyWord(hsk, freqRank, commonFreqMax = COMMON_FREQ_MAX, wordOrOptions) {
    let word = '';
    let rawHsk = hsk;
    let rawFreq = freqRank;
    let rawMax = commonFreqMax;
    let stoplist = null;

    if (hsk && typeof hsk === 'object') {
      word = typeof hsk.word === 'string' ? hsk.word : typeof hsk.w === 'string' ? hsk.w : '';
      rawHsk = hsk.hsk;
      rawFreq = hsk.freqRank ?? hsk.freq;
      rawMax = hsk.commonFreqMax ?? COMMON_FREQ_MAX;
      stoplist = hsk.stoplist ?? hsk.functionWordStoplist ?? null;
    } else if (typeof hsk === 'string' && !/^\s*\d+\s*$/.test(hsk)) {
      word = hsk;
      rawHsk = freqRank;
      rawFreq = commonFreqMax;
      if (wordOrOptions && typeof wordOrOptions === 'object') {
        rawMax = wordOrOptions.commonFreqMax ?? COMMON_FREQ_MAX;
        stoplist = wordOrOptions.stoplist ?? wordOrOptions.functionWordStoplist ?? null;
      } else {
        rawMax = wordOrOptions ?? COMMON_FREQ_MAX;
      }
    } else if (typeof wordOrOptions === 'string') {
      word = wordOrOptions;
    } else if (wordOrOptions && typeof wordOrOptions === 'object') {
      word =
        typeof wordOrOptions.word === 'string'
          ? wordOrOptions.word
          : typeof wordOrOptions.w === 'string'
            ? wordOrOptions.w
            : '';
      stoplist = wordOrOptions.stoplist ?? wordOrOptions.functionWordStoplist ?? null;
    }

    if (word && isFunctionWord(word, stoplist)) return null;

    const h = toPositiveInt(rawHsk);
    const f = toPositiveInt(rawFreq);
    const maxFreq =
      Number.isFinite(Number(rawMax)) && Number(rawMax) > 0
        ? Math.trunc(Number(rawMax))
        : COMMON_FREQ_MAX;
    if (h > 0) return 'hsk';
    if (f > 0 && f <= maxFreq) return 'common';
    return null;
  }

  function mapParagraphStatus(source) {
    if (typeof source === 'string') return mapParagraphStatus({ status: source });
    if (!source || typeof source !== 'object') return 'loading';
    const s = source.status;
    if (s === 'loading' || s === 'pending' || s === 'waiting' || s === 'cancelled') {
      return 'loading';
    }
    if (
      s === 'ready' ||
      s === 'ok' ||
      s === 'translated' ||
      s === 'fallback' ||
      s === 'align_failed'
    ) {
      return 'ready';
    }
    if (s === 'error' || s === 'offline') return 'error';
    if (source.error) return 'error';
    return 'loading';
  }

  function resolveTokenWord(tok) {
    if (typeof tok === 'string') return tok;
    if (!tok || typeof tok !== 'object') return '';
    const raw = tok.word ?? tok.w ?? tok.t ?? '';
    return typeof raw === 'string' ? raw : '';
  }

  function resolveTokenIndex(tok, fallbackIndex) {
    if (tok && typeof tok === 'object') {
      if (Number.isInteger(tok.firstIndex) && tok.firstIndex >= 0) return tok.firstIndex;
      if (Number.isInteger(tok.i) && tok.i >= 0) return tok.i;
      if (Number.isInteger(tok.index) && tok.index >= 0) return tok.index;
      if (Number.isInteger(tok.id) && tok.id >= 0) return tok.id;
      if (typeof tok.id === 'string' && /^\d+$/.test(tok.id)) return Number(tok.id);
    }
    return fallbackIndex;
  }

  function resolveWordMeta(word, tok, opts) {
    let hsk = 0;
    let freqRank = 0;
    if (tok && typeof tok === 'object') {
      if (Array.isArray(tok.dict)) {
        hsk = toPositiveInt(tok.dict[0]);
        freqRank = toPositiveInt(tok.dict[1]);
      } else if (
        tok.hsk !== undefined ||
        tok.freqRank !== undefined ||
        tok.hskLevel !== undefined ||
        tok.freq !== undefined
      ) {
        hsk = toPositiveInt(tok.hsk ?? tok.hskLevel);
        freqRank = toPositiveInt(tok.freqRank ?? tok.freq);
      } else if (tok.lexicon && typeof tok.lexicon === 'object') {
        hsk = toPositiveInt(tok.lexicon.hsk);
        freqRank = toPositiveInt(tok.lexicon.freqRank);
      }
    }
    const lexEntry = opts?.lexicon?.[word];
    if (lexEntry) {
      if (!hsk) hsk = toPositiveInt(Array.isArray(lexEntry) ? lexEntry[0] : lexEntry.hsk);
      if (!freqRank) {
        freqRank = toPositiveInt(Array.isArray(lexEntry) ? lexEntry[1] : lexEntry.freqRank);
      }
    }
    const dictEntry = opts?.dict?.[word];
    if (dictEntry) {
      if (!hsk) hsk = toPositiveInt(Array.isArray(dictEntry) ? dictEntry[0] : dictEntry.hsk);
      if (!freqRank) {
        freqRank = toPositiveInt(Array.isArray(dictEntry) ? dictEntry[1] : dictEntry.freqRank);
      }
    }
    return { hsk, freqRank };
  }

  function buildParagraphCards(tokens, docOrder, paragraphId, options) {
    const opts =
      typeof options === 'string'
        ? { status: options }
        : options && typeof options === 'object'
          ? options
          : null;
    const status =
      opts && ('status' in opts || opts.error)
        ? mapParagraphStatus(opts)
        : Array.isArray(tokens)
          ? 'ready'
          : 'loading';
    const order = Number.isFinite(Number(docOrder)) ? Number(docOrder) : 0;
    const id = String(paragraphId ?? '');

    if (status !== 'ready' || !Array.isArray(tokens)) {
      return { paragraphId: id, docOrder: order, status, words: [] };
    }

    const commonFreqMax = opts?.commonFreqMax ?? COMMON_FREQ_MAX;
    const stoplist = opts?.stoplist ?? opts?.functionWordStoplist ?? null;
    const byWord = new Map();
    for (let idx = 0; idx < tokens.length; idx++) {
      const tok = tokens[idx];
      const word = resolveTokenWord(tok);
      if (!word || !HAN_RE.test(word)) continue;
      if (isFunctionWord(word, stoplist)) continue;
      const { hsk, freqRank } = resolveWordMeta(word, tok, opts);
      const level = classifyWord(hsk, freqRank, commonFreqMax, { word, stoplist });
      if (!level) continue;
      const firstIndex = resolveTokenIndex(tok, idx);
      const prev = byWord.get(word);
      if (!prev) {
        byWord.set(word, { word, level, hsk, freqRank, firstIndex });
      } else if (firstIndex < prev.firstIndex) {
        prev.firstIndex = firstIndex;
      }
    }

    const words = Array.from(byWord.values()).sort((a, b) => a.firstIndex - b.firstIndex);
    return { paragraphId: id, docOrder: order, status: 'ready', words };
  }

  function normalizeParagraph(para) {
    const status =
      para.status === 'loading' || para.status === 'ready' || para.status === 'error'
        ? para.status
        : mapParagraphStatus(para);
    const words =
      status === 'ready' && Array.isArray(para.words)
        ? para.words.map((w) => ({
            word: String(w.word),
            level: w.level,
            hsk: toPositiveInt(w.hsk),
            freqRank: toPositiveInt(w.freqRank),
            firstIndex: Number.isInteger(w.firstIndex) && w.firstIndex >= 0 ? w.firstIndex : 0,
          }))
        : [];
    return {
      paragraphId: String(para.paragraphId ?? ''),
      docOrder: Number.isFinite(Number(para.docOrder)) ? Number(para.docOrder) : 0,
      status,
      words,
    };
  }

  function resolveSnapshotTotal(rawTotal, paragraphCount, processedCount) {
    if (!Number.isInteger(rawTotal) || rawTotal <= 0) return null;
    if (rawTotal < paragraphCount || rawTotal < processedCount) return null;
    return rawTotal;
  }

  function mergeSnapshot(prev, para, options) {
    const list = Array.isArray(prev?.paragraphs) ? prev.paragraphs.map(normalizeParagraph) : [];
    if (para && typeof para === 'object') {
      const next = normalizeParagraph(para);
      const existingIdx = list.findIndex((p) => p.paragraphId === next.paragraphId);
      if (existingIdx >= 0) list[existingIdx] = next;
      else list.push(next);
    }
    list.sort(
      (a, b) =>
        a.docOrder - b.docOrder ||
        (a.paragraphId < b.paragraphId ? -1 : a.paragraphId > b.paragraphId ? 1 : 0)
    );

    const processed = list.reduce((sum, p) => sum + (p.status === 'ready' ? 1 : 0), 0);
    const found = list.reduce((sum, p) => sum + (p.status === 'ready' ? p.words.length : 0), 0);

    let rawTotal;
    if (typeof options === 'number') {
      rawTotal = options;
    } else if (options && typeof options === 'object' && 'total' in options) {
      rawTotal = options.total;
    } else {
      rawTotal = prev?.total ?? null;
    }
    const total = resolveSnapshotTotal(rawTotal, list.length, processed);

    return { paragraphs: list, processed, total, found };
  }

  function progress(snapshot) {
    const paragraphs = Array.isArray(snapshot?.paragraphs) ? snapshot.paragraphs : [];
    const processed = Number.isInteger(snapshot?.processed)
      ? snapshot.processed
      : paragraphs.reduce((sum, p) => sum + (p.status === 'ready' ? 1 : 0), 0);
    const found = Number.isInteger(snapshot?.found)
      ? snapshot.found
      : paragraphs.reduce((sum, p) => sum + (p.status === 'ready' ? p.words?.length || 0 : 0), 0);
    const hskFound = paragraphs.reduce(
      (sum, p) =>
        sum +
        (p.status === 'ready' && Array.isArray(p.words)
          ? p.words.filter((w) => w.level === 'hsk').length
          : 0),
      0
    );
    const total = resolveSnapshotTotal(snapshot?.total, paragraphs.length, processed);
    return {
      processed,
      total,
      ratio: total === null ? null : `${processed}/${total}`,
      found,
      hskFound,
    };
  }

  const api = {
    COMMON_FREQ_MAX,
    FUNCTION_WORD_STOPLIST,
    isFunctionWord,
    classifyWord,
    mapParagraphStatus,
    buildParagraphCards,
    mergeSnapshot,
    progress,
  };

  root.ZX_PARAGRAPH_CARDS = api;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : typeof self !== 'undefined' ? self : window);
