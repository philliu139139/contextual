/**
 * Contextual / zh-ext v5
 * Pure formatting, sentence-pair matching, progress, and status summary helpers
 * shared by side_panel.js and its unit tests.
 */
(function (root) {
  const tr = (key, fallback, vars) => {
    const i18n = root.ZX_I18N || globalThis.ZX_I18N;
    if (typeof i18n?.t === 'function') return i18n.t(key, vars);
    if (!vars) return fallback;
    return String(fallback).replace(/\{(\w+)\}/g, (m, k) =>
      Object.prototype.hasOwnProperty.call(vars, k) && vars[k] != null ? String(vars[k]) : m
    );
  };
  const getQuotaMsg = () =>
    tr('status.quotaDaily', "Today's free AI quota is used up. Resets at 00:00 UTC.");
  const QUOTA_MSG = getQuotaMsg();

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
    const notReady = tr('status.notReady', 'Not ready yet');
    const alignFailed = tr('status.alignFailed', 'Alignment failed');
    const quotaMsg = getQuotaMsg();
    if (
      !zhFull ||
      !enFull ||
      enFull === notReady ||
      enFull === alignFailed ||
      enFull === quotaMsg ||
      enFull === '还没好' ||
      enFull === '对齐失败'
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
    const failed = tr('status.translationFailed', 'Translation failed');
    if (latest?.dailyCap || code === 'daily_cap' || code === 'quota_exhausted') {
      return `${failed} · ${getQuotaMsg()}`;
    }
    if (meta?.status === 'offline' || code === 'proxy_unreachable') {
      return `${failed} · ${tr('status.proxyUnreachable', 'Cannot reach translation proxy')}`;
    }
    if (code === 'rate_limit') {
      return `${failed} · ${tr('status.rateLimit', 'Too many requests. Please try again shortly.')}`;
    }
    if (code === 'upstream_error') {
      return `${failed} · ${tr('status.upstreamUnavailable', 'Upstream model temporarily unavailable')}`;
    }
    if (meta?.error?.message) {
      return meta.error.message.includes(failed)
        ? meta.error.message
        : `${failed} · ${meta.error.message}`;
    }
    return failed;
  }

  function browseLoadingSummary(paragraphs, prog, { tabUrl, panelBilingualOn, loading, latest }) {
    if (!/^https?:\/\//i.test(tabUrl) && tabUrl) {
      return {
        text: tr(
          'status.pageUnavailableSummary',
          'Unavailable on this page · Open a Chinese web page.'
        ),
        error: false,
      };
    }
    if (!panelBilingualOn) {
      if (prog.total !== null && prog.processed > 0) {
        return {
          text: tr(
            'browse.pausedProgress',
            'Page translation paused · {processed}/{total} paragraphs · {found} words found',
            { processed: prog.processed, total: prog.total, found: prog.found }
          ),
          error: false,
        };
      }
      if (prog.found > 0) {
        return {
          text: tr(
            'browse.pausedFound',
            'Page translation paused · {found} words found · Word lookup available',
            { found: prog.found }
          ),
          error: false,
        };
      }
      return {
        text: tr(
          'browse.pausedHint',
          'Page translation paused · Click the floating button to resume · Word lookup available'
        ),
        error: false,
      };
    }
    if (loading || !latest) {
      return {
        text: tr('status.processingParagraph', 'Processing current paragraph…'),
        error: false,
      };
    }
    if (latest.noParagraphs) {
      return {
        text: tr(
          'status.noParagraphsSummary',
          'No Chinese paragraphs found · Scroll or wait for more content to load.'
        ),
        error: false,
      };
    }
    const hasLoading = paragraphs.some((g) => g.status === 'loading');
    const hasError = paragraphs.some((g) => g.status === 'error');
    const hasReady = paragraphs.some((g) => g.status === 'ready');
    if (prog.total !== null) {
      if (hasLoading) {
        return {
          text: tr(
            'browse.loadingProgress',
            'Processing current paragraph · {processed}/{total} paragraphs · {found} words found',
            { processed: prog.processed, total: prog.total, found: prog.found }
          ),
          error: false,
        };
      }
      if (hasError && !hasReady) {
        return {
          text: tr(
            'browse.failedProgress',
            'Translation failed · {processed}/{total} paragraphs · {found} words found',
            { processed: prog.processed, total: prog.total, found: prog.found }
          ),
          error: true,
        };
      }
      if (prog.found === 0) {
        return {
          text: tr(
            'browse.doneNoWordsProgress',
            '{processed}/{total} paragraphs · 0 words · No study words in this paragraph',
            { processed: prog.processed, total: prog.total }
          ),
          error: hasError,
        };
      }
      return {
        text: tr('browse.doneProgress', '{processed}/{total} paragraphs · {found} words found', {
          processed: prog.processed,
          total: prog.total,
          found: prog.found,
        }),
        error: hasError,
      };
    }
    if (!paragraphs.length) {
      return {
        text: tr('status.processingParagraph', 'Processing current paragraph…'),
        error: false,
      };
    }
    if (hasLoading) {
      return {
        text: tr('browse.loadingFound', 'Processing current paragraph · {found} words found', {
          found: prog.found,
        }),
        error: false,
      };
    }
    if (hasError && !hasReady) {
      return {
        text: tr('browse.failedFound', 'Translation failed · {found} words found', {
          found: prog.found,
        }),
        error: true,
      };
    }
    if (hasReady && prog.found === 0) {
      return {
        text: tr('browse.noStudyWordsFound', '0 words found · No study words in this paragraph'),
        error: hasError,
      };
    }
    return {
      text: tr('browse.foundCount', '{found} words found', { found: prog.found }),
      error: hasError,
    };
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
