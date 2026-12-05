/**
 * Contextual / zh-ext v5
 * Local dictionary lookup, traditional->simplified headword resolution,
 * and DP frequency-weighted Chinese word segmentation.
 */
(function (root) {
  function headKey(word, dict, tradIndex = null) {
    if (!dict) return null;
    if (dict[word]) return word;
    const via = tradIndex && tradIndex[word];
    if (via && dict[via]) return via;
    let simp = word;
    try {
      if (root.ZX_SIMPLIFY?.toSimplified) simp = root.ZX_SIMPLIFY.toSimplified(word);
    } catch {}
    if (dict[simp]) return simp;
    return null;
  }

  function segment(text, dict, tradIndex = null) {
    const pieces = [];
    const wordSegmenter = new Intl.Segmenter('zh', { granularity: 'word' });
    const cache = new Map();
    const keyFor = (word) => {
      if (!cache.has(word)) cache.set(word, headKey(word, dict, tradIndex));
      return cache.get(word);
    };

    const hanRun = (str, base) => {
      const points = Array.from(str);
      const offsets = [0];
      for (const point of points) offsets.push(offsets[offsets.length - 1] + point.length);
      const costs = new Array(points.length + 1).fill(Infinity);
      const next = [];
      costs[points.length] = 0;
      for (let at = points.length - 1; at >= 0; at--) {
        costs[at] = 15 + costs[at + 1];
        next[at] = at + 1;
        for (let end = at + 1; end <= Math.min(points.length, at + 8); end++) {
          const word = str.slice(offsets[at], offsets[end]);
          const key = keyFor(word);
          if (!key) continue;
          const rank = dict[key][1] || 50000;
          const cost = Math.log(rank) + 3 + costs[end];
          if (cost < costs[at]) {
            costs[at] = cost;
            next[at] = end;
          }
        }
      }
      for (let at = 0; at < points.length; at = next[at]) {
        pieces.push({
          w: str.slice(offsets[at], offsets[next[at]]),
          s: base + offsets[at],
          e: base + offsets[next[at]],
        });
      }
    };

    const plain = (str, base) => {
      for (const match of str.matchAll(/[\p{Script=Han}]+|[^\p{Script=Han}]+/gu)) {
        if (/^\p{Script=Han}/u.test(match[0])) {
          hanRun(match[0], base + match.index);
        } else {
          for (const part of wordSegmenter.segment(match[0])) {
            pieces.push({
              w: part.segment,
              s: base + match.index + part.index,
              e: base + match.index + part.index + part.segment.length,
            });
          }
        }
      }
    };

    const protectedRun =
      /(?:[A-Za-zＡ-Ｚａ-ｚ0-9０-９]*[A-Za-zＡ-Ｚａ-ｚ][A-Za-zＡ-Ｚａ-ｚ0-9０-９]*)|(?:第[0-9０-９一二三四五六七八九十百千万萬亿億零〇○两兩]+)|(?:[0-9０-９]+(?:[.．][0-9０-９]+)?(?:[万亿萬億])?(?:[%％年月日号號])?)|(?:[一二三四五六七八九十百千万萬零〇○两兩]{2,}[年月日])|(?:—+|…+)/gu;

    let cursor = 0;
    for (const match of text.matchAll(protectedRun)) {
      plain(text.slice(cursor, match.index), cursor);
      pieces.push({ w: match[0], s: match.index, e: match.index + match[0].length });
      cursor = match.index + match[0].length;
    }
    plain(text.slice(cursor), cursor);
    return pieces.map((piece, index) => ({ ...piece, i: index }));
  }

  function pendingGloss() {
    return typeof root.ZX_I18N?.t === 'function'
      ? root.ZX_I18N.t('card.definitionPending')
      : 'Definition pending';
  }

  function lookup(word, dict, tradIndex = null) {
    const key = headKey(word, dict, tradIndex);
    const row = key ? dict[key] : null;
    if (!row) return { word, pinyin: '', gloss: pendingGloss(), hsk: 0, measure: '' };
    const clean =
      typeof root.ZX_CEDICT !== 'undefined' && root.ZX_CEDICT.cleanGloss
        ? (g) => root.ZX_CEDICT.cleanGloss(g).join('；')
        : (g) => String(g || '');
    const entries = row
      .slice(2, 5)
      .map((x) => ({ pinyin: x[0] || '', gloss: clean(x[1] || ''), measure: x[2] || '' }));
    return {
      word,
      hsk: row[0] || 0,
      freqRank: row[1] || 0,
      ...(entries[0] || { pinyin: '', gloss: pendingGloss(), measure: '' }),
      entries,
    };
  }

  const api = { headKey, segment, lookup };
  root.ZX_DICT = api;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof self !== 'undefined' ? self : globalThis);
