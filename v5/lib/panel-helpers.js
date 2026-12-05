/**
 * Contextual / zh-ext v5
 * Pure formatting, sentence-pair matching, progress, and status summary helpers
 * shared by side_panel.js and its unit tests.
 */
(function (root) {
  const QUOTA_MSG = '今天的 AI 额度用完了，明早 8 点恢复';

  function stripEnMarkers(s, zh) {
    const api = root.ZX_EN_MARKERS || globalThis.ZX_EN_MARKERS;
    if (typeof api?.stripEnMarkers === 'function') {
      return api.stripEnMarkers(s, { zhText: typeof zh === 'string' ? zh : '' });
    }
    const pairsApi = root.ZX_SENTENCE_PAIRS || globalThis.ZX_SENTENCE_PAIRS;
    let expected = null;
    try {
      const z = pairsApi?.splitZh?.(typeof zh === 'string' ? zh : '');
      if (Array.isArray(z) && z.length) expected = z.length;
    } catch {}
    const sourceOwns = (n) => {
      try {
        const z = pairsApi?.splitZh?.(typeof zh === 'string' ? zh : '') || [];
        const one = String(z[n - 1] || '')
          .replace(/^【\s*\d+\s*】/, '')
          .trim();
        return new RegExp('^(?:' + n + '\\s*[.、．]|[（(]\\s*' + n + '\\s*[）)])').test(one);
      } catch {
        return false;
      }
    };
    return String(s || '')
      .replace(/[ \t]*(?:【\s*\d+\s*】|\[\s*[Ss]\s*\d+\s*\])[ \t]*/g, ' ')
      .replace(/\[\s*(\d+)\s*\]/g, (m, n, offset, str) => {
        const num = Number(n);
        if (!expected || num < 1 || num > expected || sourceOwns(num)) return m;
        const before = str.slice(0, offset);
        const after = str.slice(offset + m.length);
        if (
          (!/\S/.test(before) || /(?:\r?\n|[.!?…:;"'”’)\]]\s*)$/.test(before)) &&
          !/^[ \t]*[.!?,;:]/.test(after)
        ) {
          return ' ';
        }
        return m;
      })
      .replace(
        /(^|[\r\n]|[.!?…]["'”’)\]]*\s+)(?:\((\d{1,3})\)|（(\d{1,3})）|(\d{1,3})\.)\s+/g,
        (m, boundary, a, b, c) => {
          const num = Number(a || b || c);
          if (!expected || num < 1 || num > expected || sourceOwns(num)) return m;
          return boundary || '';
        }
      )
      .replace(/^[ \t]+|[ \t]+$/gm, '')
      .replace(/[ \t]{2,}/g, ' ')
      .trim();
  }

  function oneSentenceFallback(zhFull, enFull, word, tokId, tokens) {
    const api = root.ZX_SENTENCE_PAIRS || globalThis.ZX_SENTENCE_PAIRS;
    const zh = api?.splitZh?.(zhFull) || [];
    if (zh.length < 2) return null;
    let idx = -1;
    if (Array.isArray(tokens) && tokId != null) {
      const tok = tokens.find(
        (t) => String(t.i) === String(tokId) || String(t.firstIndex) === String(tokId)
      );
      const zhPos = Number.isFinite(Number(tok?.s)) ? Number(tok.s) : -1;
      if (zhPos >= 0) {
        let off = 0;
        for (let i = 0; i < zh.length; i++) {
          const at = String(zhFull).indexOf(zh[i], off);
          const start = at >= 0 ? at : off;
          const end = start + zh[i].length;
          off = end;
          if (zhPos >= start && zhPos < end) {
            idx = i;
            break;
          }
        }
      }
    }
    if (idx < 0 && word) idx = zh.findIndex((s) => s.includes(word));
    if (idx < 0) idx = 0;
    const parsed = api?.parseEnByMarkers?.(enFull, zh.length, zh);
    let en = '';
    if (Array.isArray(parsed) && parsed[idx]) en = parsed[idx];
    else {
      const ens = api?.splitEn?.(stripEnMarkers(enFull, zhFull)) || [];
      if (ens.length) en = ens[Math.min(idx, ens.length - 1)];
    }
    en = String(en || '').trim();
    if (!en || (zh.length > 1 && en === String(enFull).trim())) {
      return { sentenceZh: zh[idx], sentenceEn: '', highlightEn: '', highlightSpan: null };
    }
    return { sentenceZh: zh[idx], sentenceEn: en, highlightEn: '', highlightSpan: null };
  }

  function getContainingSentencePair(zhFull, enFull, word, tokId, tokens, hit, span) {
    const api = root.ZX_SENTENCE_PAIRS || globalThis.ZX_SENTENCE_PAIRS;
    const pairFn = api?.pairByMarkers || api?.pairSentences;
    if (!pairFn) return null;
    if (
      !zhFull ||
      !enFull ||
      enFull === '还没好' ||
      enFull === '对齐失败' ||
      enFull === QUOTA_MSG
    ) {
      return null;
    }
    const paired = pairFn(zhFull, enFull);
    const zhCount = api?.splitZh?.(zhFull)?.length || 0;
    const whole =
      zhCount > 1 &&
      (!paired?.ok ||
        paired.pairOk === false ||
        (Array.isArray(paired.pairs) &&
          paired.pairs.length === 1 &&
          String(paired.pairs[0]?.en || '').trim() === String(enFull).trim()));
    if (whole || !paired?.ok || !Array.isArray(paired.pairs) || paired.pairs.length < 1) {
      return zhCount > 1 ? oneSentenceFallback(zhFull, enFull, word, tokId, tokens) : null;
    }
    let matchedIndex = -1;
    if (paired.pairs.length === 1) {
      matchedIndex = 0;
    } else {
      if (Array.isArray(span) && span.length === 2 && Number.isFinite(span[0])) {
        let enOffset = 0;
        for (let i = 0; i < paired.pairs.length; i++) {
          const p = paired.pairs[i];
          const at = enFull.indexOf(p.en, enOffset);
          const start = at >= 0 ? at : enOffset;
          const end = start + p.en.length;
          enOffset = end;
          if (span[0] >= start && span[0] < end) {
            matchedIndex = i;
            break;
          }
        }
      }
      if (matchedIndex < 0 && Array.isArray(tokens) && tokId != null) {
        const tok = tokens.find(
          (t) => String(t.i) === String(tokId) || String(t.firstIndex) === String(tokId)
        );
        const zhPos = tok?.s != null ? tok.s : -1;
        if (zhPos >= 0) {
          let zhOffset = 0;
          for (let i = 0; i < paired.pairs.length; i++) {
            const p = paired.pairs[i];
            const at = zhFull.indexOf(p.zh, zhOffset);
            const start = at >= 0 ? at : zhOffset;
            const end = start + p.zh.length;
            zhOffset = end;
            if (zhPos >= start && zhPos < end) {
              matchedIndex = i;
              break;
            }
          }
        }
      }
      if (matchedIndex < 0 && word) {
        const candidateIndices = [];
        for (let i = 0; i < paired.pairs.length; i++) {
          if (paired.pairs[i].zh.includes(word)) candidateIndices.push(i);
        }
        if (candidateIndices.length === 1) matchedIndex = candidateIndices[0];
        else if (candidateIndices.length > 1) {
          if (hit) {
            const hitMatches = candidateIndices.filter((i) =>
              paired.pairs[i].en.toLowerCase().includes(hit.toLowerCase())
            );
            if (hitMatches.length === 1) matchedIndex = hitMatches[0];
          }
          if (matchedIndex < 0) matchedIndex = candidateIndices[0];
        }
      }
    }
    if (matchedIndex < 0) return null;
    const targetPair = paired.pairs[matchedIndex];
    let adjustedSpan = null;
    let adjustedHit = hit;
    if (Array.isArray(span) && span.length === 2) {
      let enOffset = 0;
      for (let i = 0; i < matchedIndex; i++) {
        const at = enFull.indexOf(paired.pairs[i].en, enOffset);
        const start = at >= 0 ? at : enOffset;
        enOffset = start + paired.pairs[i].en.length;
      }
      const targetStart = enFull.indexOf(targetPair.en, enOffset);
      const base = targetStart >= 0 ? targetStart : enOffset;
      if (span[0] >= base && span[1] <= base + targetPair.en.length) {
        adjustedSpan = [span[0] - base, span[1] - base];
      }
    }
    if (!adjustedSpan && hit) {
      const at = targetPair.en.toLowerCase().indexOf(hit.toLowerCase());
      if (at >= 0) {
        adjustedSpan = [at, at + hit.length];
        adjustedHit = targetPair.en.slice(at, at + hit.length);
      }
    }
    return {
      sentenceZh: targetPair.zh,
      sentenceEn: targetPair.en,
      highlightEn: adjustedHit,
      highlightSpan: adjustedSpan,
    };
  }

  function tatoebaAttr(s) {
    const id = s?.id;
    const by = s?.by || 'unknown';
    const label = `Tatoeba #${id} · @${by}`;
    const url = id ? `https://tatoeba.org/sentences/show/${id}` : 'https://tatoeba.org/';
    return { label, url };
  }

  function cardsProgress(cards) {
    const pcApi = root.ZX_PARAGRAPH_CARDS || globalThis.ZX_PARAGRAPH_CARDS;
    if (pcApi?.progress) return pcApi.progress(cards);
    const ps = Array.isArray(cards?.paragraphs) ? cards.paragraphs : [];
    const processed = ps.reduce((n, p) => n + (p.status === 'ready' ? 1 : 0), 0);
    const found = ps.reduce((n, p) => n + (p.status === 'ready' ? p.words?.length || 0 : 0), 0);
    const hskFound = ps.reduce(
      (n, p) =>
        n +
        (p.status === 'ready' && Array.isArray(p.words)
          ? p.words.filter((w) => w.level === 'hsk').length
          : 0),
      0
    );
    const raw = cards?.total;
    const total =
      Number.isInteger(raw) && raw > 0 && raw >= ps.length && raw >= processed ? raw : null;
    return {
      processed,
      total,
      ratio: total === null ? null : `${processed}/${total}`,
      found,
      hskFound,
    };
  }

  function paragraphErrorText(paragraphId, latest) {
    const meta =
      latest?.paragraphErrors?.[paragraphId] || latest?.paragraphs?.[paragraphId] || null;
    const code = meta?.error?.code || '';
    if (latest?.dailyCap || code === 'daily_cap' || code === 'quota_exhausted') {
      return `翻译失败 · ${QUOTA_MSG}`;
    }
    if (meta?.status === 'offline' || code === 'proxy_unreachable') {
      return '翻译失败 · 翻译代理无法连接';
    }
    if (code === 'rate_limit') return '翻译失败 · 请求较多，请稍后重试';
    if (code === 'upstream_error') return '翻译失败 · 上游模型暂不可用';
    if (meta?.error?.message) {
      return meta.error.message.includes('翻译失败')
        ? meta.error.message
        : `翻译失败 · ${meta.error.message}`;
    }
    return '翻译失败';
  }

  function browseLoadingSummary(paragraphs, prog, { tabUrl, panelBilingualOn, loading, latest }) {
    if (!/^https?:\/\//i.test(tabUrl) && tabUrl) {
      return { text: '此页暂不可用 · 请打开一个中文网页。', error: false };
    }
    if (!panelBilingualOn) {
      if (prog.total !== null && prog.processed > 0) {
        return {
          text: `整页翻译已暂停 · 已处理 ${prog.processed}/${prog.total} 段 · 已发现 ${prog.found} 个词`,
          error: false,
        };
      }
      if (prog.found > 0) {
        return {
          text: `整页翻译已暂停 · 已发现 ${prog.found} 个词 · 点词查词仍可用`,
          error: false,
        };
      }
      return { text: '整页翻译已暂停 · 点击悬浮球可开启 · 点词查词仍可用', error: false };
    }
    if (loading || !latest) return { text: '正在处理当前段落…', error: false };
    if (latest.noParagraphs) {
      return { text: '未找到中文段落 · 滚动或页面加载更多内容后会自动继续检测。', error: false };
    }
    const hasLoading = paragraphs.some((g) => g.status === 'loading');
    const hasError = paragraphs.some((g) => g.status === 'error');
    const hasReady = paragraphs.some((g) => g.status === 'ready');
    if (prog.total !== null) {
      if (hasLoading) {
        return {
          text: `正在处理当前段落 · 已处理 ${prog.processed}/${prog.total} 段 · 已发现 ${prog.found} 个词`,
          error: false,
        };
      }
      if (hasError && !hasReady) {
        return {
          text: `翻译失败 · 已处理 ${prog.processed}/${prog.total} 段 · 已发现 ${prog.found} 个词`,
          error: true,
        };
      }
      if (prog.found === 0) {
        return {
          text: `已处理 ${prog.processed}/${prog.total} 段 · 已发现 0 个词 · 本段无可学词`,
          error: hasError,
        };
      }
      return {
        text: `已处理 ${prog.processed}/${prog.total} 段 · 已发现 ${prog.found} 个词`,
        error: hasError,
      };
    }
    if (!paragraphs.length) return { text: '正在处理当前段落…', error: false };
    if (hasLoading) return { text: `正在处理当前段落 · 已发现 ${prog.found} 个词`, error: false };
    if (hasError && !hasReady) return { text: `翻译失败 · 已发现 ${prog.found} 个词`, error: true };
    if (hasReady && prog.found === 0) {
      return { text: `已发现 0 个词 · 本段无可学词`, error: hasError };
    }
    return { text: `已发现 ${prog.found} 个词`, error: hasError };
  }

  const api = {
    QUOTA_MSG,
    stripEnMarkers,
    oneSentenceFallback,
    getContainingSentencePair,
    tatoebaAttr,
    cardsProgress,
    paragraphErrorText,
    browseLoadingSummary,
  };
  root.ZX_PANEL_HELPERS = api;
  if (typeof globalThis !== 'undefined') globalThis.ZX_PANEL_HELPERS = api;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
