/* global ZX_WORDMAP */
/**
 * Local word alignment via npm wordmap (bundled as ZX_WORDMAP).
 * High-confidence predictions (default >= 1.4) become links; others stay unlinked.
 * Function words (的, 了, …) are never linked — audit found 15/74 high-conf hits were 的→of.
 */
(function (root) {
  const DEFAULT_THRESHOLD = 1.4;
  // Shared base function-word stoplist (mirrors v5/data/function-word-stoplist.json)
  // plus local-align aspect/sentence particles that must never surface as wordMAP links.
  const SHARED_BASE_STOPLIST = [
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
  const LOCAL_ALIGN_EXTRA_PARTICLES = ['着', '过', '過', '吗', '嗎', '呢', '吧', '啊'];
  function loadBaseStoplist() {
    if (typeof require === 'function') {
      try {
        const data = require('../data/function-word-stoplist.json');
        if (Array.isArray(data?.words) && data.words.length > 0) return data.words;
      } catch {
        // Fall back to embedded copy in non-Node / VM contexts.
      }
    }
    if (Array.isArray(root.ZX_PARAGRAPH_CARDS?.FUNCTION_WORD_STOPLIST)) {
      return root.ZX_PARAGRAPH_CARDS.FUNCTION_WORD_STOPLIST;
    }
    return SHARED_BASE_STOPLIST;
  }
  const FUNCTION_WORD_STOPLIST = new Set([...loadBaseStoplist(), ...LOCAL_ALIGN_EXTRA_PARTICLES]);
  const hasHan = (s) => /[\u4e00-\u9fff]/.test(String(s || ''));
  const isFunctionWord = (w) => FUNCTION_WORD_STOPLIST.has(String(w || ''));

  function firstGloss(entry) {
    if (!entry) return '';
    const gloss = entry.gloss || (Array.isArray(entry.entries) && entry.entries[0]?.gloss) || '';
    return String(gloss)
      .replace(/\([^)]*\)/g, ' ')
      .replace(/\[[^\]]*\]/g, ' ')
      .split(/[,;；]/)[0]
      .trim();
  }

  function locateSpan(translation, phrase) {
    if (!translation || !phrase) return null;
    const exact = translation.indexOf(phrase);
    if (exact >= 0) return [exact, exact + phrase.length];
    const lower = translation.toLowerCase();
    const needle = phrase.toLowerCase();
    const at = lower.indexOf(needle);
    if (at >= 0) return [at, at + phrase.length];
    return null;
  }

  /**
   * @param {{tokens:Array<{id:string,t:string}>, translation:string, lexicon?:object, threshold?:number}} input
   */
  function tr(key, fallback) {
    return typeof root.ZX_I18N?.t === 'function' ? root.ZX_I18N.t(key) : fallback;
  }

  function align(input) {
    const WordMAP = root.ZX_WORDMAP;
    if (typeof WordMAP !== 'function') {
      return {
        translation: input.translation || '',
        links: [],
        groups: [],
        status: 'align_failed',
        alignmentReady: true,
        partial: true,
        missing: [],
        local: true,
        error: {
          code: 'align_failed',
          message: tr('status.localAlignUnavailable', 'Local alignment unavailable'),
        },
        localAlignLabel: tr('status.localAlignLabel', 'Local alignment (reference)'),
      };
    }
    const threshold = Number.isFinite(input.threshold) ? input.threshold : DEFAULT_THRESHOLD;
    const tokens = Array.isArray(input.tokens) ? input.tokens : [];
    const translation = String(input.translation || '');
    const lexicon = input.lexicon || {};
    const map = new WordMAP({ sourceNgramLength: 2, targetNgramLength: 3, nGramWarnings: false });
    const content = [];
    const seen = new Set();
    for (const tok of tokens) {
      const w = tok?.t || tok?.w || '';
      if (!hasHan(w)) continue;
      content.push({ id: String(tok.id != null ? tok.id : tok.i), w });
      // Still feed memory for function words (helps neighbors) but never emit links for them.
      const gloss = firstGloss(lexicon[w]);
      if (!gloss || !/[a-zA-Z]/.test(gloss)) continue;
      const key = w + '||' + gloss;
      if (seen.has(key)) continue;
      seen.add(key);
      try {
        map.appendAlignmentMemoryString(w, gloss);
      } catch {
        /* ignore */
      }
    }
    const sourceStr = content.map((t) => t.w).join(' ');
    let preds = [];
    try {
      const suggestions = map.predict(sourceStr, translation, 1);
      preds = suggestions[0] ? suggestions[0].getPredictions() : [];
    } catch {
      preds = [];
    }
    const usedIds = new Set();
    const links = [];
    for (const p of preds) {
      const conf = Number(p.confidence) || 0;
      if (conf < threshold) continue;
      const src = p.source
        .getTokens()
        .map((t) => t.text)
        .join('');
      const tgt = p.target
        .getTokens()
        .map((t) => t.text)
        .join(' ');
      if (!src || !tgt) continue;
      if (isFunctionWord(src)) continue; // stoplist: never surface 的/了/…
      const match = content.find((t) => t.w === src && !usedIds.has(t.id));
      if (!match) continue;
      const span = locateSpan(translation, tgt);
      if (!span) continue;
      usedIds.add(match.id);
      links.push({
        t: match.id,
        e: translation.slice(span[0], span[1]),
        span,
        status: 'ok',
        confidence: conf,
        local: true,
      });
    }
    const missing = content.filter((t) => !usedIds.has(t.id)).map((t) => t.id);
    return {
      translation,
      links,
      groups: [],
      status: 'ok',
      alignmentReady: true,
      partial: missing.length > 0,
      missing,
      local: true,
      localAlignLabel: tr('status.localAlignLabel', 'Local alignment (reference)'),
    };
  }

  root.ZX_LOCAL_ALIGN = {
    align,
    DEFAULT_THRESHOLD,
    FUNCTION_WORD_STOPLIST,
    isFunctionWord,
  };
})(typeof self !== 'undefined' ? self : globalThis);
