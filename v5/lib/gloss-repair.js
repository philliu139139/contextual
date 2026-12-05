/**
 * Contextual / zh-ext v5
 * Gloss-based English alignment verification, click-sentence windowing,
 * highlight trimming, and wrong-clause link repair.
 */
(function (root) {
  function lightStem(w) {
    const s = String(w || '').toLowerCase();
    if (s.length <= 3) return s;
    if (s.endsWith('ies') && s.length > 4) return s.slice(0, -3) + 'y';
    if (s.endsWith('ing') && s.length > 5) return s.slice(0, -3);
    if (s.endsWith('ed') && s.length > 4) return s.slice(0, -2);
    if (s.endsWith('es') && s.length > 4) return s.slice(0, -2);
    if (s.endsWith('s') && !s.endsWith('ss') && s.length > 3) return s.slice(0, -1);
    return s;
  }

  const GLOSS_STOPWORDS = new Set([
    'the',
    'and',
    'for',
    'with',
    'from',
    'that',
    'this',
    'are',
    'was',
    'were',
    'has',
    'have',
    'had',
    'not',
    'but',
    'its',
    'his',
    'her',
    'who',
    'whom',
    'which',
    'into',
    'onto',
    'over',
    'under',
    'than',
    'then',
    'also',
    'only',
    'just',
    'like',
    'such',
    'other',
    'their',
    'them',
    'they',
    'you',
    'your',
    'our',
    'out',
    'any',
    'all',
    'can',
    'may',
    'more',
    'most',
    'some',
    'very',
    'era',
    'title',
    'name',
    'personal',
    'princely',
    'reigned',
    'sixth',
    'bound',
    'form',
    'used',
    'before',
    'after',
    'verb',
    'indicate',
    'action',
    'progress',
    'sb',
    'sth',
    'located',
    'abbr',
    'to',
    'be',
    'a',
    'an',
    'of',
    'is',
    'or',
    'on',
    'in',
    'at',
    'by',
    'as',
    'it',
    'if',
    'so',
    'up',
    'do',
    'did',
    'does',
    'been',
    'being',
    'will',
    'would',
    'could',
    'should',
    'shall',
    'upon',
    'about',
  ]);

  const ANCHOR_STOPWORDS = new Set([
    'the',
    'and',
    'for',
    'with',
    'from',
    'that',
    'this',
    'are',
    'was',
    'were',
    'has',
    'have',
    'had',
    'not',
    'but',
    'its',
    'his',
    'her',
    'who',
    'whom',
    'which',
    'into',
    'onto',
    'over',
    'under',
    'than',
    'then',
    'also',
    'only',
    'just',
    'like',
    'such',
    'other',
    'their',
    'them',
    'they',
    'you',
    'your',
    'our',
    'out',
    'any',
    'all',
    'can',
    'may',
    'more',
    'most',
    'some',
    'very',
    'era',
    'title',
    'name',
    'personal',
    'princely',
    'reigned',
    'sixth',
    'to',
    'be',
    'a',
    'an',
    'of',
    'is',
    'or',
    'on',
    'in',
    'at',
    'by',
    'as',
    'it',
    'if',
    'so',
    'up',
    'do',
    'did',
    'does',
    'been',
    'being',
    'will',
    'would',
    'could',
    'should',
    'shall',
    'upon',
    'about',
  ]);

  function isPendingGloss(gloss) {
    if (!gloss) return true;
    const g = String(gloss).trim();
    if (!g || g === '释义待确认' || g === 'Definition pending') return true;
    return typeof root.ZX_I18N?.t === 'function' && g === root.ZX_I18N.t('card.definitionPending');
  }

  function glossContentSenses(entry) {
    const gloss = String(entry?.gloss || (entry?.entries && entry.entries[0]?.gloss) || '');
    if (isPendingGloss(gloss)) return [];
    const senses = [];
    for (const part of gloss.split(/[;；]/)) {
      const cleaned = part
        .replace(/\([^)]*\)/g, ' ')
        .replace(/\[[^\]]*\]/g, ' ')
        .replace(/[^\p{L}\p{N}\s'-]/gu, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (!cleaned) continue;
      const toks = (cleaned.match(/[A-Za-z][A-Za-z'-]{1,}/g) || [])
        .map((t) => t.toLowerCase())
        .filter((w) => !GLOSS_STOPWORDS.has(w) && w.length > 1);
      if (toks.length) senses.push(toks);
    }
    return senses;
  }

  // Function-word ZH whose gloss EN is rarely literal; allow only a small EN allowlist.
  const FUNC_ZH_GATE = new Set([
    '在',
    '的',
    '了',
    '中',
    '上',
    '下',
    '与',
    '與',
    '和',
    '及',
    '或',
    '把',
    '被',
    '从',
    '從',
    '向',
    '对',
    '對',
    '给',
    '給',
    '跟',
    '比',
    '也',
    '都',
    '就',
    '还',
    '還',
    '又',
    '而',
    '并',
    '並',
    '或是',
    '以及',
  ]);
  const FUNC_EN_GATE = new Set([
    'at',
    'in',
    'on',
    'of',
    'for',
    'from',
    'by',
    'as',
    'with',
    'into',
    'onto',
    'upon',
    'about',
    'and',
    'or',
    'also',
    'too',
    'then',
    'than',
  ]);
  const FUNC_EN_FOR_ZH = {
    在: new Set(['at', 'in', 'on']),
    从: new Set(['from']),
    從: new Set(['from']),
    对: new Set(['to', 'for', 'toward', 'towards']),
    對: new Set(['to', 'for', 'toward', 'towards']),
    给: new Set(['to', 'for']),
    給: new Set(['to', 'for']),
    向: new Set(['to', 'toward', 'towards']),
    和: new Set(['and', 'with']),
    与: new Set(['and', 'with']),
    與: new Set(['and', 'with']),
    及: new Set(['and']),
    或: new Set(['or']),
    把: new Set(['ba']),
    被: new Set(['by']),
    的: new Set(['of', 's']),
    了: new Set([]),
    中: new Set(['in', 'among', 'during']),
    上: new Set(['on', 'above', 'up']),
    下: new Set(['under', 'below', 'down']),
    比: new Set(['than']),
    也: new Set(['also', 'too']),
    都: new Set(['all', 'both']),
    就: new Set(['then', 'just']),
    还: new Set(['still', 'also']),
    還: new Set(['still', 'also']),
    又: new Set(['again', 'also']),
    而: new Set(['and', 'but']),
    并: new Set(['and']),
    並: new Set(['and']),
    或是: new Set(['or']),
    以及: new Set(['and']),
    跟: new Set(['with', 'and']),
  };

  function glossCapStopword(w) {
    return /^(?:the|a|an|and|or|of|to|in|on|for|with|from|by|as|at|into|onto|upon|that|this|its|his|her|their|them|they|you|your|our|out|any|all|can|may|had|has|have|not|but|than|then|also|only|just|was|were|is|are|be|been|being)$/i.test(
      String(w || '')
    );
  }

  function glossContentWords(entry) {
    const gloss = String(entry?.gloss || (entry?.entries && entry.entries[0]?.gloss) || '');
    if (isPendingGloss(gloss)) return [];
    const words = [];
    const seen = new Set();
    for (const part of gloss.split(/[;；]/)) {
      const cleaned = part
        .replace(/\([^)]*\)/g, ' ')
        .replace(/\[[^\]]*\]/g, ' ')
        .replace(/[^\p{L}\p{N}\s'-]/gu, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (!cleaned) continue;
      for (const w of cleaned.match(/[A-Za-z][A-Za-z'-]{1,}/g) || []) {
        const low = w.toLowerCase();
        if (glossCapStopword(low) || low.length < 2 || seen.has(low)) continue;
        seen.add(low);
        words.push(low);
      }
    }
    return words;
  }

  function properNounGlossOverlap(cur, entry) {
    const glossWords = glossContentWords(entry);
    if (!glossWords.length) return false;
    const glossSet = new Set(glossWords);
    const glossStems = new Set(glossWords.map(lightStem));
    const re = /[A-Z][A-Za-z'-]{2,}/g;
    let m;
    while ((m = re.exec(cur))) {
      const low = m[0].toLowerCase();
      if (glossCapStopword(low)) continue;
      if (glossSet.has(low) || glossStems.has(lightStem(low))) return true;
    }
    return false;
  }

  function glossPhraseInHighlight(curToks, phraseToks) {
    if (!phraseToks.length || curToks.length < phraseToks.length) return false;
    for (let i = 0; i <= curToks.length - phraseToks.length; i++) {
      if (
        phraseToks.every(
          (t, j) => curToks[i + j] === t || lightStem(curToks[i + j]) === lightStem(t)
        )
      ) {
        return true;
      }
    }
    return false;
  }

  function highlightUseful(e) {
    const t = String(e || '').trim();
    if (t.length < 2) return false;
    if (/^(the|a|an|of|to|in|on|and|or|for)$/i.test(t)) return false;
    return true;
  }

  function glossOverlapHighlight(e, entry, zhWord) {
    const cur = String(e || '').trim();
    if (!cur) return false;
    const curToks = (cur.match(/[A-Za-z][A-Za-z'-]{1,}/g) || []).map((t) => t.toLowerCase());
    const curStems = new Set(curToks.map(lightStem));
    if (zhWord && FUNC_ZH_GATE.has(String(zhWord))) {
      const allow = FUNC_EN_FOR_ZH[String(zhWord)] || FUNC_EN_GATE;
      if (curToks.length === 1 && curToks.some((t) => allow.has(t) || allow.has(lightStem(t)))) {
        return true;
      }
    }
    const senses = glossContentSenses(entry);
    if (!senses.length) {
      if (properNounGlossOverlap(cur, entry)) return true;
      return highlightUseful(cur);
    }
    for (const toks of senses) {
      if (toks.length === 1) {
        const t = toks[0];
        const st = lightStem(t);
        if (curToks.length === 1 && curStems.has(st)) return true;
        const joined = curToks.join('');
        if (
          joined === t ||
          joined === t + 's' ||
          joined === t + 'es' ||
          t === joined + 's' ||
          t === joined + 'es'
        ) {
          return true;
        }
        if (lightStem(joined) === st || lightStem(joined) === t) return true;
        continue;
      }
      const head = toks[0];
      const headStem = lightStem(head);
      if (glossPhraseInHighlight(curToks, toks.slice(0, 3))) return true;
      if (curToks.length === 1 && curStems.has(headStem)) return true;
    }
    if (properNounGlossOverlap(cur, entry)) return true;
    return false;
  }

  function zhSentenceBounds(text, at) {
    let a = Math.max(0, at | 0);
    let b = a;
    while (a > 0 && !/[。！？；\n]/.test(text[a - 1])) a--;
    while (b < text.length && !/[。！？；\n]/.test(text[b])) b++;
    if (b < text.length) b++;
    return [a, b];
  }

  function enSentenceBounds(text, hint) {
    if (!text) return [0, 0];
    const marks = [];
    for (let i = 0; i < text.length; i++) {
      if (/[.!?]/.test(text[i]) && (i + 1 >= text.length || /\s/.test(text[i + 1]))) {
        marks.push(i + 1);
      }
    }
    const ends = [0, ...marks.filter((x) => x > 0 && x < text.length), text.length];
    let best = [0, text.length];
    let bestD = Infinity;
    const h = hint == null ? 0 : Number(hint) || 0;
    for (let i = 0; i < ends.length - 1; i++) {
      const a = ends[i];
      const b = ends[i + 1];
      const d = h < a ? a - h : h >= b ? h - b + 1 : 0;
      if (d < bestD) {
        bestD = d;
        best = [a, b];
      }
    }
    let [a, b] = best;
    while (a < b && /\s/.test(text[a])) a++;
    while (b > a && /\s/.test(text[b - 1])) b--;
    return [a, b];
  }

  function glossAnchors(entry) {
    const gloss = String(entry?.gloss || (entry?.entries && entry.entries[0]?.gloss) || '');
    if (isPendingGloss(gloss)) return [];
    const phrases = [];
    const words = [];
    const seen = new Set();
    for (const part of gloss.split(/[;；]/)) {
      const cleaned = part
        .replace(/\([^)]*\)/g, ' ')
        .replace(/\[[^\]]*\]/g, ' ')
        .replace(/[^\p{L}\p{N}\s'-]/gu, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (!cleaned) continue;
      const toks = (cleaned.match(/[A-Za-z][A-Za-z'-]{1,}/g) || []).filter(
        (w) => !ANCHOR_STOPWORDS.has(w.toLowerCase())
      );
      if (toks.length >= 2) {
        const phrase = toks.slice(0, 3).join(' ');
        const pk = phrase.toLowerCase();
        if (!seen.has(pk)) {
          seen.add(pk);
          phrases.push(phrase);
        }
      }
      for (const w of toks) {
        const key = w.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        words.push(w);
      }
    }
    return [...phrases, ...words].slice(0, 6);
  }

  function trimEnHighlight(translation, span) {
    if (!translation || !Array.isArray(span) || span.length !== 2) return span;
    let a = span[0] | 0;
    let b = span[1] | 0;
    if (a < 0 || b <= a || b > translation.length) return span;
    const func =
      /^(?:the|a|an|of|to|in|on|and|or|for|was|were|is|are|be|been|being|by|with|from|as|at|into|that|this|its|his|her|their|them|they|you|your|our|out|any|all|can|may|had|has|have|not|but|than|then|also|only|just)$/i;
    const slice = () => translation.slice(a, b);
    for (let guard = 0; guard < 8; guard++) {
      const s = slice().trimEnd();
      const m = s.match(/^(.*?)(\s+)(\S+)$/);
      if (!m || !func.test(m[3])) break;
      b = a + m[1].length;
      while (b > a && /\s/.test(translation[b - 1])) b--;
    }
    for (let guard = 0; guard < 8; guard++) {
      const s = slice().trimStart();
      const m = s.match(/^(\S+)(\s+)(.*)$/);
      if (!m || !func.test(m[1])) break;
      const lead = slice().match(/^\s*/)?.[0].length || 0;
      const firstLen = m[1].length;
      a = a + lead + firstLen;
      while (a < b && /\s/.test(translation[a])) a++;
    }
    while (a < b && /\s/.test(translation[a])) a++;
    while (b > a && /\s/.test(translation[b - 1])) b--;
    return a < b ? [a, b] : span;
  }

  function collectGlossHits(translation, anchor, clamp) {
    if (!translation || !anchor) return [];
    const lower = translation.toLowerCase();
    const base = String(anchor).toLowerCase();
    const needles = [base];
    if (!base.includes(' ') && base.length >= 6) {
      for (let i = 3; i <= base.length - 3; i++) {
        needles.push(base.slice(0, i) + ' ' + base.slice(i));
      }
    }
    const lo = clamp ? clamp[0] : 0;
    const hi = clamp ? clamp[1] : translation.length;
    const hits = [];
    const seen = new Set();
    for (const needle of needles) {
      let from = lo;
      while (from <= hi) {
        const at = lower.indexOf(needle, from);
        if (at < 0 || at >= hi) break;
        if (at + needle.length > hi) {
          from = at + 1;
          continue;
        }
        const before = at === 0 ? '' : translation[at - 1];
        let end = at + needle.length;
        while (end < translation.length && end < hi && /[A-Za-z]/.test(translation[end])) end++;
        const after = translation[end] || '';
        const boundary = (ch) => !ch || /[^A-Za-z0-9]/.test(ch);
        if (boundary(before) && boundary(after)) {
          const key = at + ':' + end;
          if (!seen.has(key)) {
            seen.add(key);
            hits.push([at, end]);
          }
        }
        from = at + 1;
      }
    }
    return hits;
  }

  function locateGlossHighlight(translation, entry, hintSpan) {
    const anchors = glossAnchors(entry);
    if (!translation || !anchors.length) return null;
    const hint = Array.isArray(hintSpan) ? hintSpan[0] : null;
    const clamp = enSentenceBounds(translation, hint ?? 0);
    const phrases = anchors.filter((a) => /\s/.test(a));
    const pool = [...phrases, ...anchors.filter((a) => !/\s/.test(a))];
    for (const a of pool) {
      const hits = collectGlossHits(translation, a, clamp);
      if (hits.length !== 1) continue;
      const trimmed = trimEnHighlight(translation, hits[0]);
      return { e: translation.slice(trimmed[0], trimmed[1]), span: trimmed };
    }
    return null;
  }

  function hasLongerCompoundNeighbor(p, zhWord) {
    const w = String(zhWord || '');
    if (!w || !p) return false;
    return (p.tokens || []).some(
      (t) => typeof t?.w === 'string' && t.w.length > w.length && t.w.startsWith(w)
    );
  }

  function locateUniqueShortGloss(translation, entry, hintSpan) {
    const anchors = (glossAnchors(entry) || []).filter((a) => a && !/\s/.test(a));
    if (!translation || !anchors.length) return null;
    const hint = Array.isArray(hintSpan) ? hintSpan[0] : null;
    const clamp = enSentenceBounds(translation, hint ?? 0);
    for (const a of anchors) {
      const hits = collectGlossHits(translation, a, clamp);
      if (hits.length !== 1) continue;
      const trimmed = trimEnHighlight(translation, hits[0]);
      return { e: translation.slice(trimmed[0], trimmed[1]), span: trimmed };
    }
    return null;
  }

  function sanitizeFocusLink(result, tokenId, entry, zhWord) {
    if (!result || !Array.isArray(result.links) || tokenId == null) return;
    const id = String(tokenId);
    const idx = result.links.findIndex((l) => String(l.t) === id);
    if (idx < 0) return;
    const link = result.links[idx];
    if (!link?.e) return;
    if (result.partial && link.status === '待确认') return;
    const word = zhWord || entry?.word || '';
    const multi = /\s/.test(String(link.e).trim());
    if (multi && hasLongerCompoundNeighbor(result, word)) {
      const short = locateUniqueShortGloss(result.translation || '', entry, link.span);
      if (short && glossOverlapHighlight(short.e, entry, word)) {
        result.links[idx] = { ...link, e: short.e, span: short.span, status: 'ok' };
        return;
      }
      result.links[idx] = {
        ...link,
        e: '',
        span: null,
        status: link.status === 'ok' ? '待确认' : link.status || '待确认',
      };
      return;
    }
    if (glossOverlapHighlight(link.e, entry, word)) return;
    const found = locateGlossHighlight(result.translation || '', entry, link.span);
    if (found && glossOverlapHighlight(found.e, entry, word)) {
      result.links[idx] = { ...link, e: found.e, span: found.span, status: 'ok' };
      return;
    }
    result.links[idx] = {
      ...link,
      e: '',
      span: null,
      status: link.status === 'ok' ? '待确认' : link.status || '待确认',
    };
  }

  function wordHighlight(p, tokenId, entry, zhWord) {
    const raw = (p?.links || []).find((l) => String(l.t) === String(tokenId ?? ''));
    if (p?.partial && raw && (raw.status === '待确认' || !raw.e)) {
      return { highlightEn: '', highlightSpan: null };
    }
    const link = raw && raw.e ? raw : null;
    if (!link) return { highlightEn: '', highlightSpan: null };
    const word = zhWord || entry?.word || '';
    const multi = /\s/.test(String(link.e).trim());
    if (multi && hasLongerCompoundNeighbor(p, word)) {
      const short = locateUniqueShortGloss(p?.translation || '', entry, link.span);
      if (short && (!entry || glossOverlapHighlight(short.e, entry, word))) {
        return { highlightEn: short.e, highlightSpan: short.span };
      }
      return { highlightEn: '', highlightSpan: null };
    }
    if (!entry || glossOverlapHighlight(link.e, entry, word)) {
      return { highlightEn: link.e, highlightSpan: Array.isArray(link.span) ? link.span : null };
    }
    const found = locateGlossHighlight(p?.translation || '', entry, link.span);
    if (found && glossOverlapHighlight(found.e, entry, word)) {
      return { highlightEn: found.e, highlightSpan: found.span };
    }
    return { highlightEn: '', highlightSpan: null };
  }

  function alignWindowForClick(paragraph, fullTokens, translation, focusTokenId) {
    const tokens = Array.isArray(fullTokens) ? fullTokens : [];
    if (!paragraph || !tokens.length) return null;
    const focus = tokens.find((t) => String(t.i ?? t.id) === String(focusTokenId));
    if (!focus || focus.s == null) return null;
    let [zs, ze] = zhSentenceBounds(paragraph, focus.s);
    let win = tokens.filter((t) => t.s != null && t.s < ze && t.e > zs);
    if (win.length > 36 || ze - zs > 90) {
      let a = focus.s;
      let b = focus.e ?? focus.s;
      while (a > zs && !/[，；]/.test(paragraph[a - 1])) a--;
      while (b < ze && !/[，；。！？]/.test(paragraph[b])) b++;
      if (b < ze && /[，；。！？]/.test(paragraph[b])) b++;
      const clause = tokens.filter((t) => t.s != null && t.s < b && t.e > a);
      if (clause.length >= 1) {
        zs = a;
        ze = b;
        win = clause;
      }
    }
    if (!win.length) return null;
    if (zs === 0 && ze >= paragraph.length) return null;
    const zh = paragraph.slice(zs, ze);
    const tr = translation || '';
    const hintEn =
      zs === 0 && focus.s <= 4
        ? 0
        : Math.round(
            ((zs + ze + focus.s + (focus.e ?? focus.s)) / 4 / Math.max(1, paragraph.length)) *
              tr.length
          );
    let [es, ee] = enSentenceBounds(tr, hintEn);
    if (zs > 0 && hintEn + 16 >= (es + ee) / 2 && ee + 2 < tr.length) {
      const [, ee2] = enSentenceBounds(tr, ee + 2);
      if (ee2 > ee && tr.slice(es, ee2).trim() !== tr.trim()) ee = ee2;
    }
    const enSlice = tr.slice(es, ee);
    if (enSlice.trim() === tr.trim()) return null;
    const en = enSlice.trim() || tr;
    const payload = win.map((t) => ({ id: String(t.i), t: t.w || t.t }));
    return {
      paragraph: zh,
      tokens: payload,
      translation: en,
      enOffset: es,
      globalIds: win.map((t) => String(t.i)),
      focusLocal: win.findIndex((t) => String(t.i) === String(focusTokenId)),
    };
  }

  function mergeAlignLinks(prev, incoming, enOffset = 0) {
    const byId = new Map((prev || []).filter((l) => l && l.e).map((l) => [String(l.t), { ...l }]));
    for (const l of incoming || []) {
      if (!l || !l.e) continue;
      const span = Array.isArray(l.span)
        ? [l.span[0] + (enOffset || 0), l.span[1] + (enOffset || 0)]
        : l.span;
      byId.set(String(l.t), { ...l, span, e: l.e });
    }
    return [...byId.values()];
  }

  function locateGlossSpan(translation, anchor, hintStart, clamp) {
    if (!translation || !anchor) return null;
    const lower = translation.toLowerCase();
    const base = String(anchor).toLowerCase();
    const needles = [base];
    if (!base.includes(' ') && base.length >= 6) {
      for (let i = 3; i <= base.length - 3; i++) {
        needles.push(base.slice(0, i) + ' ' + base.slice(i));
      }
    }
    const lo = clamp ? clamp[0] : 0;
    const hi = clamp ? clamp[1] : translation.length;
    const hits = [];
    for (const needle of needles) {
      let from = lo;
      while (from <= hi) {
        const at = lower.indexOf(needle, from);
        if (at < 0 || at >= hi) break;
        if (at + needle.length > hi) {
          from = at + 1;
          continue;
        }
        const before = at === 0 ? '' : translation[at - 1];
        let end = at + needle.length;
        while (end < translation.length && end < hi && /[A-Za-z]/.test(translation[end])) end++;
        const after = translation[end] || '';
        const boundary = (ch) => !ch || /[^A-Za-z0-9]/.test(ch);
        if (boundary(before) && boundary(after)) hits.push([at, end]);
        from = at + 1;
      }
    }
    if (!hits.length) return null;
    if (hintStart == null || !Number.isFinite(hintStart)) return hits[0];
    let best = hits[0];
    let bestD = Math.abs(hits[0][0] - hintStart);
    for (const h of hits) {
      const d = Math.abs(h[0] - hintStart);
      if (d < bestD) {
        best = h;
        bestD = d;
      }
    }
    return best;
  }

  function highlightNeedsGlossRepair(e, entry) {
    const phrases = glossAnchors(entry).filter((a) => /\s/.test(a));
    if (!phrases.length) return false;
    const cur = String(e || '')
      .toLowerCase()
      .trim();
    const best = String(phrases[0]).toLowerCase();
    if (!cur) return true;
    if (cur === best) return false;
    const words = best.split(/\s+/).filter(Boolean);
    return words.includes(cur) && cur !== best;
  }

  function lexiconForRepair(lexicon, words, dict, lookupFn) {
    const out = { ...(lexicon || {}) };
    for (const w of words || []) {
      if (!w) continue;
      const cur = out[w];
      if (
        cur &&
        cur.gloss &&
        cur.gloss !== '释义待确认' &&
        cur.gloss !== 'Definition pending' &&
        cur.gloss !==
          (typeof root.ZX_I18N?.t === 'function' ? root.ZX_I18N.t('card.definitionPending') : '')
      )
        continue;
      out[w] = lookupFn(w, dict);
    }
    return out;
  }

  function repairLinksWithGloss(aligned, tokens, lexicon, translation, focusTokenId) {
    if (!aligned || !Array.isArray(aligned.links) || !translation) return aligned;
    const byId = new Map(aligned.links.map((l) => [String(l.t), { ...l }]));
    let changed = false;
    const focusOnly = focusTokenId != null;
    const weak = new Set([
      'tea',
      'fine',
      'quality',
      'house',
      'houses',
      'shop',
      'shops',
      'good',
      'great',
      'high',
      'low',
      'new',
      'old',
      'big',
      'small',
    ]);
    const matchAnchor = (curE, a) => {
      const al = String(a).toLowerCase();
      if (curE === al) return true;
      const nw = curE.split(/\s+/).length;
      if (curE.includes(al) && al.includes(' ')) return nw <= al.split(/\s+/).length + 1;
      if (curE.includes(al) && !al.includes(' ') && al.length >= 6 && nw <= 2) return true;
      if (!al.includes(' ') && al.length >= 6 && nw <= 2) {
        for (let i = 3; i <= al.length - 3; i++) {
          if (curE.includes(al.slice(0, i) + ' ' + al.slice(i))) return true;
        }
      }
      return false;
    };
    const trailingFunc = (e) =>
      /\b(?:was|were|is|are|be|been|being|the|a|an|of|to|in|on|and|or|for|by|with|from|as|at)\s*$/i.test(
        String(e || '').trim()
      );
    for (const tok of tokens || []) {
      const w = tok.t || tok.w;
      const id = String(tok.id != null ? tok.id : tok.i);
      if (focusOnly && id !== String(focusTokenId)) continue;
      const anchors = glossAnchors(lexicon?.[w]);
      if (!anchors.length) continue;
      const cur = byId.get(id);
      if (aligned.partial && (!cur?.e || cur.status === '待确认')) continue;
      const hint = cur?.span?.[0];
      const clamp = enSentenceBounds(translation, hint ?? 0);
      const phrases = anchors.filter((a) => /\s/.test(a));
      const strong = anchors.filter(
        (a) => !/\s/.test(a) && !weak.has(String(a).toLowerCase()) && String(a).length >= 5
      );
      const pool = [...phrases, ...(strong.length ? strong : anchors.filter((a) => !/\s/.test(a)))];
      let hit = null;
      for (const a of pool) {
        hit = locateGlossSpan(translation, a, hint, clamp);
        if (hit) break;
      }
      if (!hit) {
        for (const a of pool) {
          hit = locateGlossSpan(translation, a, hint, null);
          if (hit) break;
        }
      }
      if (!hit) {
        for (const a of anchors) {
          hit = locateGlossSpan(translation, a, hint, null);
          if (hit) break;
        }
      }
      if (!hit) {
        if (focusOnly && cur && cur.e && !glossOverlapHighlight(cur.e, lexicon?.[w], w)) {
          byId.set(id, { t: id, e: '', span: null, status: '待确认' });
          changed = true;
        }
        continue;
      }
      hit = trimEnHighlight(translation, hit);
      const has = Boolean(cur && cur.e);
      const curE = String(cur?.e || '')
        .toLowerCase()
        .trim();
      const bestPhrase = phrases[0] ? String(phrases[0]).toLowerCase() : '';
      const exactPhrase = bestPhrase && curE === bestPhrase;
      const anchorOk =
        exactPhrase ||
        (!bestPhrase && pool.some((a) => matchAnchor(curE, a) && !trailingFunc(curE)));
      const spanLen = cur?.span ? cur.span[1] - cur.span[0] : 0;
      const huge = spanLen > 64;
      const partialVsPhrase =
        Boolean(bestPhrase) &&
        !exactPhrase &&
        (matchAnchor(curE, bestPhrase.split(/\s+/)[0]) ||
          curE.includes(bestPhrase.split(/\s+/)[0]));
      const bad =
        !has ||
        !anchorOk ||
        huge ||
        !highlightUseful(cur?.e) ||
        trailingFunc(cur?.e) ||
        partialVsPhrase;
      if (!bad) continue;
      const trimmed = trimEnHighlight(translation, hit);
      const phrase = translation.slice(trimmed[0], trimmed[1]);
      byId.set(id, { t: id, e: phrase, span: trimmed, status: 'ok' });
      changed = true;
    }
    if (!changed) return aligned;
    const links = aligned.links.map((l) => byId.get(String(l.t)) || l);
    for (const [id, l] of byId) {
      if (!links.some((x) => String(x.t) === id)) links.push(l);
    }
    return { ...aligned, links };
  }

  function wordAlignNote(p, tokenId) {
    const tr = (key, fallback) =>
      typeof root.ZX_I18N?.t === 'function' ? root.ZX_I18N.t(key) : fallback;
    if (!p) return '';
    const id = String(tokenId ?? '');
    const linked = (p?.links || []).some((l) => String(l.t) === id && l.e);
    if (linked) return '';
    const waiting =
      (p.alignmentReady === false || p.status === 'translated' || p.status === 'fallback') &&
      p.status !== 'ok' &&
      p.status !== 'align_failed';
    if (waiting) return tr('status.notReady', 'Not ready yet');
    if (p.status === 'ok' || p.alignmentReady) {
      if (p.partial) return tr('status.partialUntranslated', 'Partially translated');
      const raw = (p?.links || []).find((l) => String(l.t) === id);
      if (raw && (raw.status === '待确认' || !raw.e)) {
        return raw.status === '待确认' ? '待确认' : '';
      }
    }
    return '';
  }

  const api = {
    lightStem,
    glossContentSenses,
    FUNC_ZH_GATE,
    FUNC_EN_GATE,
    FUNC_EN_FOR_ZH,
    glossCapStopword,
    glossContentWords,
    properNounGlossOverlap,
    glossPhraseInHighlight,
    glossOverlapHighlight,
    collectGlossHits,
    locateGlossHighlight,
    hasLongerCompoundNeighbor,
    locateUniqueShortGloss,
    sanitizeFocusLink,
    wordHighlight,
    zhSentenceBounds,
    enSentenceBounds,
    alignWindowForClick,
    mergeAlignLinks,
    highlightUseful,
    glossAnchors,
    locateGlossSpan,
    trimEnHighlight,
    highlightNeedsGlossRepair,
    lexiconForRepair,
    repairLinksWithGloss,
    wordAlignNote,
  };
  root.ZX_GLOSS_REPAIR = api;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof self !== 'undefined' ? self : globalThis);
