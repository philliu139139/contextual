/**
 * Contextual / zh-ext v5
 * Sentence Splitting & Pairing (SPEC v7 sentence)
 *
 * SPEC 未定 / 实现说明:
 * - §3.1 无标点普通长段（非标题/列表）：整段视为一句；SPEC 指出「长度上限若需要由工程定，不另开设置」，本纯函数不做硬性长度截断。
 * - §3.1 / §7.3 / §9.1 英文分句与映射启发式：SPEC 规定整段翻译一次后在客户端按句投影，拆不准或句数不匹配时静默退回整段译文（已定④：不加提示）。
 *   英文分句按标准句末标点（. ! ? ... / … 及闭合引号括号后接空白或结尾）并排除常见缩写（如 Mr. / Dr. / vs. / etc.）；若分句后中英文句数不相等，一律静默回退整段 { ok: false, pairs: [{ zh, en }] }。
 * - 不加网络请求、不加设置项、不发明 SPEC 外参数。
 */

(function (root) {
  const EN_ABBRS = new Set([
    'mr',
    'mrs',
    'ms',
    'dr',
    'prof',
    'sr',
    'jr',
    'vs',
    'etc',
    'eg',
    'ie',
    'us',
    'uk',
    'var',
    'sp',
    'ssp',
    'subsp',
    'fig',
    'no',
    'vol',
    'pp',
    'ca',
    'approx',
    'al',
    'st',
    'ed',
    'eds',
    'trans',
    'rev',
  ]);

  function isHeadingOrList(target, options) {
    if (
      options &&
      (options.isHeading ||
        options.isListItem ||
        options.heading ||
        options.listItem ||
        options.isTitle)
    ) {
      return true;
    }
    if (target && typeof target === 'object') {
      if (
        target.isHeading ||
        target.isListItem ||
        target.heading ||
        target.listItem ||
        target.isTitle
      ) {
        return true;
      }
      const tag = String(target.tag || target.tagName || target.type || '').toLowerCase();
      if (/^h[1-6]$/.test(tag) || tag === 'li') {
        return true;
      }
    }
    return false;
  }

  function extractText(input, defaultKey = 'text') {
    if (input == null) return '';
    if (typeof input === 'string') return input;
    if (typeof input === 'object') {
      return String(
        input[defaultKey] ??
          input.text ??
          input.paragraph ??
          input.translation ??
          input.raw ??
          input.en ??
          input.zh ??
          ''
      );
    }
    return String(input);
  }

  /**
   * Split Chinese paragraph into sentences according to SPEC §3.1:
   * - Sentence-ending punctuation: 。 ！？ ! ? … / ……
   * - Immediately followed by closing quotes or brackets: 」 』 ” ’ " ' ） ) 】 〕 ］ ] ｝ } 〉 》
   * - Commas (， ,), semicolons (； ;), and dunhao (、) do NOT split sentences.
   * - Headings and list items are treated as a single sentence.
   * - Unpunctuated prose paragraphs are treated as a single sentence.
   * - Empty / whitespace-only string returns [].
   *
   * @param {string|object} paragraph
   * @param {object} [options]
   * @returns {string[]}
   */
  function splitZh(paragraph, options) {
    const raw = extractText(paragraph, 'text');
    const text = raw.trim();
    if (!text) return [];

    if (isHeadingOrList(paragraph, options)) {
      return [text];
    }

    const punctRegex = /[。！？!?…]+(?:[」』”’"'\)）】〕］\]｝\}〉》]|\[\d+\])*/g;
    const sentences = [];
    let lastIndex = 0;
    let match;

    while ((match = punctRegex.exec(text)) !== null) {
      const end = match.index + match[0].length;
      const sent = text.slice(lastIndex, end).trim();
      if (sent) {
        sentences.push(sent);
      }
      lastIndex = end;
    }

    const remainder = text.slice(lastIndex).trim();
    if (remainder) {
      sentences.push(remainder);
    }

    return sentences;
  }

  /**
   * Split English text into sentences.
   *
   * @param {string|object} text
   * @param {object} [options]
   * @returns {string[]}
   */
  function splitEn(text, options) {
    const raw = extractText(text, 'translation');
    const trimmed = raw.trim();
    if (!trimmed) return [];

    if (isHeadingOrList(text, options)) {
      return [trimmed];
    }

    const candidateSplit = /(?<=[.!?…](?:["'”’\)\]\}]|\[\d+\])*)\s+/g;
    const sentences = [];
    let lastIndex = 0;
    let match;

    while ((match = candidateSplit.exec(trimmed)) !== null) {
      const candidate = trimmed.slice(lastIndex, match.index).trim();
      const lastWordMatch = candidate.match(/(?:^|[\s(\["'“‘])([A-Za-z]+(?:\.[A-Za-z]+)*)\.$/);
      const abbrKey = lastWordMatch ? lastWordMatch[1].replace(/\./g, '').toLowerCase() : '';
      if (abbrKey && EN_ABBRS.has(abbrKey)) {
        continue;
      }
      if (candidate) {
        sentences.push(candidate);
      }
      lastIndex = match.index + match[0].length;
    }

    const remaining = trimmed.slice(lastIndex).trim();
    if (remaining) {
      sentences.push(remaining);
    }

    return sentences;
  }

  /**
   * Prefix each splitZh sentence with fullwidth marker 【n】 (1-indexed),
   * preserving sentence text verbatim. Headings/list items follow splitZh.
   *
   * @param {string|object} paragraph
   * @param {object} [options]
   * @returns {string}
   */
  function stampZh(paragraph, options) {
    const sentences = splitZh(paragraph, options);
    if (sentences.length === 0) return '';
    return sentences.map((sent, idx) => `【${idx + 1}】${sent}`).join('');
  }

  function isLikelyTrailingFootnote(str, matchStart, matchEnd, nextMarkerStart) {
    const before = str.slice(0, matchStart);
    if (!before.trim()) return false;
    const afterSlice = str.slice(matchEnd, nextMarkerStart);
    // Trailing citation like "tea [1]." has only punctuation/whitespace before next marker or end.
    return afterSlice.replace(/[\s.!?…"')\]”’\-,;:]+/g, '') === '';
  }

  function isAtSentenceBoundary(str, matchStart) {
    const before = str.slice(0, matchStart);
    if (!before.trim()) return true;
    return /(?:\r?\n|[.!?…:;"'”’)\]]\s*)$/.test(before);
  }

  function buildOrderedSentences(trimmed, markers, expectedCount) {
    if (!markers || markers.length === 0) return null;
    if (expectedCount != null && markers.length !== expectedCount) return null;
    const sentences = [];
    for (let i = 0; i < markers.length; i++) {
      if (markers[i].num !== i + 1) return null;
      const start = markers[i].end;
      const end = i + 1 < markers.length ? markers[i + 1].index : trimmed.length;
      const seg = trimmed.slice(start, end).trim();
      if (!seg) return null;
      sentences.push(seg);
    }
    return sentences;
  }

  // "1." / "(1)" at a sentence start, only when the model turned 【n】 into list numbering.
  function collectOrdinalMarkers(trimmed, targetCount) {
    if (!targetCount) return [];
    const found = [];
    const re = /(^|[\r\n]|[.!?…]["'”’)\]]*\s+)(?:\((\d{1,3})\)|（(\d{1,3})）|(\d{1,3})\.)\s+/g;
    let m;
    while ((m = re.exec(trimmed)) !== null) {
      const num = Number(m[2] || m[3] || m[4]);
      if (num < 1 || num > targetCount) continue;
      const boundary = m[1] || '';
      found.push({
        index: m.index + boundary.length,
        end: m.index + m[0].length,
        num,
        kind: 'ordinal',
      });
    }
    return found;
  }

  function sourceOwnsOrdinal(zhSentences, num) {
    if (!Array.isArray(zhSentences)) return false;
    const zh = String(zhSentences[num - 1] || '')
      .replace(/^【\s*\d+\s*】/, '')
      .trim();
    return new RegExp('^(?:' + num + '\\s*[.、．]|[（(]\\s*' + num + '\\s*[）)])').test(zh);
  }

  function analyzeEnMarkers(enTranslation, expectedCount, zhSentences) {
    const enRaw = extractText(enTranslation, 'translation');
    const trimmed = enRaw.trim();
    if (!trimmed) {
      return { ok: false, reason: 'empty', sentences: null, foundCount: 0 };
    }

    const hasExpected = expectedCount !== undefined && expectedCount !== null;
    const targetCount = hasExpected ? Number(expectedCount) : null;
    if (hasExpected && (!Number.isInteger(targetCount) || targetCount <= 0)) {
      return { ok: false, reason: 'invalid_expected_count', sentences: null, foundCount: 0 };
    }

    const primary = [];
    const primaryRe = /【\s*(\d+)\s*】|\[\s*[Ss]\s*(\d+)\s*\]/g;
    let m;
    let hasOutOfRangePrimary = false;
    while ((m = primaryRe.exec(trimmed)) !== null) {
      const num = Number(m[1] ?? m[2]);
      if (num >= 1 && (targetCount === null || num <= targetCount)) {
        primary.push({
          index: m.index,
          end: m.index + m[0].length,
          num,
          kind: 'primary',
        });
      } else if (targetCount !== null && num > targetCount) {
        hasOutOfRangePrimary = true;
      }
    }

    if (hasOutOfRangePrimary) {
      return {
        ok: false,
        reason: 'markers_out_of_order',
        sentences: null,
        foundCount: primary.length + 1,
      };
    }

    const primarySentences = buildOrderedSentences(trimmed, primary, targetCount);
    if (primarySentences) {
      return {
        ok: true,
        reason: null,
        sentences: primarySentences,
        foundCount: primary.length,
      };
    }

    const primaryNums = new Set(primary.map((item) => item.num));
    const rawSecondary = [];
    const secondaryRe = /\[\s*(\d+)\s*\]/g;
    while ((m = secondaryRe.exec(trimmed)) !== null) {
      const num = Number(m[1]);
      if (num >= 1 && (targetCount === null || num <= targetCount)) {
        if (primaryNums.has(num)) continue;
        rawSecondary.push({
          index: m.index,
          end: m.index + m[0].length,
          num,
          kind: 'secondary',
        });
      }
    }

    const combinedRaw = primary
      .concat(rawSecondary)
      .sort((a, b) => a.index - b.index);

    let hasLeadingContext = primary.length > 0;
    const combined = [];
    for (let idx = 0; idx < combinedRaw.length; idx++) {
      const item = combinedRaw[idx];
      if (item.kind === 'primary') {
        combined.push(item);
        continue;
      }
      const nextStart = idx + 1 < combinedRaw.length ? combinedRaw[idx + 1].index : trimmed.length;
      if (isLikelyTrailingFootnote(trimmed, item.index, item.end, nextStart)) {
        continue;
      }
      if (!hasLeadingContext && !isAtSentenceBoundary(trimmed, item.index)) {
        continue;
      }
      if (item.num === 1 && !trimmed.slice(0, item.index).trim()) {
        hasLeadingContext = true;
      }
      combined.push(item);
    }

    const combinedSentences = buildOrderedSentences(trimmed, combined, targetCount);
    if (combinedSentences) {
      return {
        ok: true,
        reason: null,
        sentences: combinedSentences,
        foundCount: combined.length,
      };
    }

    const ordinals = collectOrdinalMarkers(trimmed, targetCount).filter(
      (item) => !sourceOwnsOrdinal(zhSentences, item.num)
    );
    const ordinalSentences = buildOrderedSentences(trimmed, ordinals, targetCount);
    if (ordinalSentences) {
      return {
        ok: true,
        reason: null,
        sentences: ordinalSentences,
        foundCount: ordinals.length,
      };
    }

    if (combined.length === 0 && ordinals.length === 0) {
      return { ok: false, reason: 'markers_missing', sentences: null, foundCount: 0 };
    }

    return {
      ok: false,
      reason: 'markers_out_of_order',
      sentences: null,
      foundCount: Math.max(combined.length, ordinals.length),
    };
  }

  /**
   * Parse marked English translation into sentences ordered 1..expectedCount.
   * Tolerates 【n】, 【 n 】, [Sn], and [n] (only when 1 <= n <= expectedCount).
   * Returns null if markers are missing, duplicated, gapped, or out of order.
   *
   * @param {string|object} en
   * @param {number} [expectedCount]
   * @returns {string[]|null}
   */
  function parseEnByMarkers(en, expectedCount, zhSentences) {
    const analysis = analyzeEnMarkers(en, expectedCount, zhSentences);
    return analysis.ok ? analysis.sentences : null;
  }

  /**
   * Pair Chinese sentences with English sentences 1:1.
   * If sentence counts do not match or splitting fails:
   * Returns { ok: false, pairs: [{ zh: zhParagraph, en: enTranslation }] } (silent fallback).
   *
   * @param {string|object} zhParagraph
   * @param {string|object} enTranslation
   * @param {object} [options]
   * @returns {{ ok: boolean, pairs: Array<{ zh: string, en: string }> }}
   */
  function pairSentencesCore(zhParagraph, enTranslation, options) {
    const zhRaw = extractText(zhParagraph, 'text');
    const enRaw = extractText(enTranslation, 'translation');
    const fallbackPair = [{ zh: zhRaw, en: enRaw }];

    try {
      if (!zhRaw.trim() || !enRaw.trim()) {
        return { ok: false, pairs: fallbackPair };
      }

      const zhSentences = splitZh(zhParagraph, options);
      const enSentences = splitEn(enTranslation, options);

      if (
        zhSentences.length > 0 &&
        zhSentences.length === enSentences.length
      ) {
        return {
          ok: true,
          pairs: zhSentences.map((zh, i) => ({
            zh,
            en: enSentences[i],
          })),
        };
      }

      return { ok: false, pairs: fallbackPair };
    } catch {
      return { ok: false, pairs: fallbackPair };
    }
  }

  function resolveZhSentences(zhParagraph, zhRaw, options) {
    const zhSentences = splitZh(zhParagraph, options);
    const isStamped =
      zhSentences.length > 0 &&
      zhSentences.every((sent, idx) => sent.startsWith(`【${idx + 1}】`));
    if (!isStamped) {
      return { zhSentences, cleanZhRaw: zhRaw };
    }
    const cleanSentences = zhSentences.map((sent, idx) =>
      sent.slice(`【${idx + 1}】`.length)
    );
    let cleanZhRaw = zhRaw;
    for (let idx = 0; idx < zhSentences.length; idx++) {
      cleanZhRaw = cleanZhRaw.replace(`【${idx + 1}】`, '');
    }
    return { zhSentences: cleanSentences, cleanZhRaw };
  }

  function pairByMarkers(zhParagraph, enTranslation, options) {
    const zhRaw = extractText(zhParagraph, 'text');
    const enRaw = extractText(enTranslation, 'translation');

    try {
      const { zhSentences, cleanZhRaw } = resolveZhSentences(zhParagraph, zhRaw, options);
      const fallbackPair = [{ zh: cleanZhRaw, en: enRaw }];

      if (!cleanZhRaw.trim() || !enRaw.trim()) {
        return { ok: false, pairOk: false, fallbackReason: 'empty', pairs: fallbackPair };
      }

      const analysis = analyzeEnMarkers(enRaw, zhSentences.length, zhSentences);
      if (analysis.ok) {
        return {
          ok: true,
          pairOk: true,
          fallbackReason: null,
          pairs: zhSentences.map((zh, i) => ({
            zh,
            en: analysis.sentences[i],
          })),
        };
      }

      if (analysis.foundCount > 0) {
        return {
          ok: false,
          pairOk: false,
          fallbackReason: 'markers_out_of_order',
          pairs: fallbackPair,
        };
      }

      if (options && options.requireMarkers) {
        return {
          ok: false,
          pairOk: false,
          fallbackReason: 'markers_missing',
          pairs: fallbackPair,
        };
      }

      const zhArg =
        cleanZhRaw === zhRaw
          ? zhParagraph
          : typeof zhParagraph === 'string'
            ? cleanZhRaw
            : { ...zhParagraph, text: cleanZhRaw };
      const base = pairSentencesCore(zhArg, enTranslation, options);
      return {
        ok: base.ok,
        pairOk: base.ok,
        fallbackReason: base.ok ? null : 'count_mismatch',
        pairs: base.pairs,
      };
    } catch {
      return {
        ok: false,
        pairOk: false,
        fallbackReason: 'split_error',
        pairs: [{ zh: zhRaw, en: enRaw }],
      };
    }
  }

  function pairSentences(zhParagraph, enTranslation, options) {
    const enRaw = extractText(enTranslation, 'translation');
    if (options && options.requireMarkers) {
      return pairByMarkers(zhParagraph, enTranslation, options);
    }
    const zhSentences = splitZh(zhParagraph, options);
    if (zhSentences.length > 0 && enRaw.trim()) {
      const analysis = analyzeEnMarkers(enRaw, zhSentences.length, zhSentences);
      if (analysis.foundCount > 0) {
        return pairByMarkers(zhParagraph, enTranslation, options);
      }
    }
    return pairSentencesCore(zhParagraph, enTranslation, options);
  }

  const api = {
    splitZh,
    splitEn,
    pairSentences,
    stampZh,
    parseEnByMarkers,
    pairByMarkers,
  };

  root.ZX_SENTENCE_PAIRS = api;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : typeof self !== 'undefined' ? self : window);
