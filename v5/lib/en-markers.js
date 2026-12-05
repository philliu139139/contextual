/**
 * Contextual / zh-ext v5
 * Shared English sentence-marker cleaner & offset mapper.
 *
 * Single source of truth used by both v5/content.js and v5/side_panel.js so
 * inline translations and side-panel wide cards strip model sentence markers
 * identically (【n】, [Sn], sentence-boundary [n], and list-style "n." / "(n)"
 * within 1..expectedCount) while preserving Wikipedia citations such as [23]
 * and source-owned list numbering.
 */
(function (root) {
  function splitZhSentences(zhText, pairOpts) {
    if (typeof zhText !== 'string' || !zhText) return [];
    const api =
      root.ZX_SENTENCE_PAIRS ||
      (typeof globalThis !== 'undefined' ? globalThis.ZX_SENTENCE_PAIRS : null);
    if (typeof api?.splitZh !== 'function') return [];
    try {
      const result = api.splitZh(zhText, pairOpts);
      return Array.isArray(result) ? result : [];
    } catch {
      return [];
    }
  }

  function resolveExpectedCount(zhText, pairOpts, expectedCount) {
    const explicit = Number(expectedCount);
    if (Number.isFinite(explicit) && explicit > 0) return explicit;
    const sentences = splitZhSentences(zhText, pairOpts);
    return sentences.length > 0 ? sentences.length : null;
  }

  function makeSourceOwnsChecker(zhText, pairOpts) {
    let cached = null;
    return function sourceOwns(n) {
      if (cached === null) cached = splitZhSentences(zhText, pairOpts);
      const zh = String(cached[n - 1] || '')
        .replace(/^【\s*\d+\s*】/, '')
        .trim();
      if (!zh) return false;
      return new RegExp('^(?:' + n + '\\s*[.、．]|[（(]\\s*' + n + '\\s*[）)])').test(zh);
    };
  }

  /**
   * Strip model sentence markers from `rawStr` and return both the cleaned
   * string and an offset mapper from original indices to cleaned indices.
   *
   * @param {string} rawStr
   * @param {object} [options]
   * @param {string} [options.zhText]
   * @param {object} [options.pairOpts]
   * @param {number|null} [options.expectedCount]
   * @param {boolean} [options.keepTrailing]
   * @returns {{ text: string, mapOffset: (idx: number) => number }}
   */
  function cleanEnWithMap(rawStr, options = {}) {
    const raw = String(rawStr || '');
    const zhText = typeof options.zhText === 'string' ? options.zhText : '';
    const pairOpts = options.pairOpts;
    const keepTrailing = Boolean(options.keepTrailing);
    const expNum = resolveExpectedCount(zhText, pairOpts, options.expectedCount);
    const sourceOwns = makeSourceOwnsChecker(zhText, pairOpts);

    const markers = [];
    const primaryNums = new Set();
    let m;

    const primaryRe = /【\s*(\d+)\s*】|\[\s*[Ss]\s*(\d+)\s*\]/g;
    while ((m = primaryRe.exec(raw)) !== null) {
      primaryNums.add(Number(m[1] ?? m[2]));
      markers.push({ start: m.index, end: m.index + m[0].length });
    }

    if (expNum !== null) {
      const secRe = /\[\s*(\d+)\s*\]/g;
      while ((m = secRe.exec(raw)) !== null) {
        const n = Number(m[1]);
        if (n >= 1 && n <= expNum && !primaryNums.has(n) && !sourceOwns(n)) {
          const before = raw.slice(0, m.index);
          const after = raw.slice(m.index + m[0].length);
          if (
            (!/\S/.test(before) || /(?:\r?\n|[.!?…:;"'”’)\]]\s*)$/.test(before)) &&
            !/^[ \t]*[.!?,;:]/.test(after)
          ) {
            markers.push({ start: m.index, end: m.index + m[0].length });
          }
        }
      }

      const ordRe = /(^|[\r\n]|[.!?…]["'”’)\]]*\s+)(?:\((\d{1,3})\)|（(\d{1,3})）|(\d{1,3})\.)\s+/g;
      while ((m = ordRe.exec(raw)) !== null) {
        const n = Number(m[2] || m[3] || m[4]);
        if (n >= 1 && n <= expNum && !primaryNums.has(n) && !sourceOwns(n)) {
          markers.push({ start: m.index + (m[1] || '').length, end: m.index + m[0].length });
        }
      }
    }

    if (!markers.length) {
      return {
        text: raw,
        mapOffset: (idx) => Math.max(0, Math.min(raw.length, idx)),
      };
    }

    markers.sort((a, b) => a.start - b.start);
    const edits = [];
    for (const mk of markers) {
      let ls = mk.start;
      while (ls > 0 && (raw[ls - 1] === ' ' || raw[ls - 1] === '\t')) ls--;
      let rs = mk.end;
      while (rs < raw.length && (raw[rs] === ' ' || raw[rs] === '\t')) rs++;
      if (edits.length && ls <= edits[edits.length - 1].end) {
        edits[edits.length - 1].end = Math.max(edits[edits.length - 1].end, rs);
      } else {
        edits.push({ start: ls, end: rs });
      }
    }

    const origToOut = new Int32Array(raw.length + 1);
    let out = '';
    let pos = 0;
    let editIdx = 0;
    while (pos < raw.length) {
      if (editIdx < edits.length && pos === edits[editIdx].start) {
        const ed = edits[editIdx++];
        const atLineStart = out.length === 0 || out[out.length - 1] === '\n';
        const atEndOrNewline =
          ed.end === raw.length || raw[ed.end] === '\n' || raw[ed.end] === '\r';
        const needSpace = !atLineStart && (!atEndOrNewline || keepTrailing);
        for (let i = ed.start; i < ed.end; i++) origToOut[i] = out.length;
        if (needSpace) out += ' ';
        pos = ed.end;
      } else {
        const ch = raw[pos];
        if (
          (ch === ' ' || ch === '\t') &&
          (out.length === 0 || out[out.length - 1] === ' ' || out[out.length - 1] === '\n')
        ) {
          origToOut[pos] = out.length;
        } else {
          origToOut[pos] = out.length;
          out += ch;
        }
        pos++;
      }
    }
    origToOut[raw.length] = out.length;

    if (!keepTrailing) {
      out = out.replace(/[ \t]+$/gm, '').replace(/[\r\n]+$/, '');
    }
    for (let i = 0; i <= raw.length; i++) {
      if (origToOut[i] > out.length) origToOut[i] = out.length;
    }
    return {
      text: out,
      mapOffset: (idx) => origToOut[Math.max(0, Math.min(raw.length, idx))],
    };
  }

  function stripEnMarkers(rawStr, options = {}) {
    return cleanEnWithMap(rawStr, options).text;
  }

  const api = { cleanEnWithMap, stripEnMarkers };
  root.ZX_EN_MARKERS = api;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof self !== 'undefined' ? self : globalThis);
