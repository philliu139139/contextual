(function () {
  const validId = (id) => typeof id === 'string' && /^[\w:-]{1,64}$/.test(id);
  function packParagraphs(items) {
    if (!Array.isArray(items) || !items.length) return null;
    const paragraphs = [],
      tokens = [];
    for (let k = 0; k < items.length; k++) {
      const item = items[k];
      if (typeof item.paragraph !== 'string' || !Array.isArray(item.tokens)) return null;
      if (k) tokens.push({ id: 'n' + k, t: '\n' });
      paragraphs.push(item.paragraph);
      const seen = new Set();
      for (const token of item.tokens) {
        const id = k + '-' + token.id;
        if (!validId(token.id) || !validId(id) || typeof token.t !== 'string' || seen.has(id))
          return null;
        seen.add(id);
        tokens.push({ id, t: token.t });
      }
    }
    const paragraph = paragraphs.join('\n');
    return paragraph.length <= 1200 && tokens.length <= 1200 ? { paragraph, tokens } : null;
  }
  function unpackAligned(items, aligned) {
    if (
      !packParagraphs(items) ||
      typeof aligned?.translation !== 'string' ||
      !Array.isArray(aligned.links)
    )
      return null;
    const rows = items.map(() => ({ links: [], groups: [] })),
      translation = aligned.translation;
    const owner = (id) => {
      if (typeof id !== 'string') return null;
      const m = /^(\d+)-(.*)$/.exec(id);
      if (!m) return null;
      const k = Number(m[1]);
      return rows[k] && items[k].tokens.some((t) => t.id === m[2]) ? { k, id: m[2] } : null;
    };
    for (const link of aligned.links) {
      if (/^n\d+$/.test(link.t)) continue;
      const o = owner(link.t);
      if (!o) return null;
      rows[o.k].links.push({ ...link, t: o.id });
    }
    for (const group of aligned.groups || []) {
      const ids = (group.t || []).filter((id) => !/^n\d+$/.test(id)).map(owner);
      if (!ids.length) continue;
      if (ids.some((o) => !o || o.k !== ids[0].k)) return null;
      rows[ids[0].k].groups.push({ ...group, t: ids.map((o) => o.id) });
    }
    const validSpan = (s) =>
      Array.isArray(s) &&
      s.length === 2 &&
      Number.isInteger(s[0]) &&
      Number.isInteger(s[1]) &&
      s[0] >= 0 &&
      s[1] > s[0] &&
      s[1] <= translation.length;
    let cut = 0,
      previousEnd = 0;
    for (let k = 0; k < rows.length; k++) {
      const row = rows[k],
        spans = row.links.filter((l) => l.span != null).map((l) => l.span);
      if (!spans.length || spans.some((s) => !validSpan(s))) return null;
      const min = Math.min(...spans.map((s) => s[0])),
        max = Math.max(...spans.map((s) => s[1]));
      if (min < previousEnd) return null;
      previousEnd = max;
      const end = k === rows.length - 1 ? translation.length : max,
        raw = translation.slice(cut, end),
        start = cut + (raw.length - raw.trimStart().length);
      row.translation = raw.trim();
      const trimmedEnd = start + row.translation.length;
      for (const entry of [...row.links, ...row.groups])
        if (entry.span != null) {
          if (!validSpan(entry.span) || entry.span[0] < start || entry.span[1] > trimmedEnd)
            return null;
          entry.span = [entry.span[0] - start, entry.span[1] - start];
        }
      row.missing = [];
      let offset = 0,
        unmapped = false;
      for (const token of items[k].tokens) {
        const at = items[k].paragraph.indexOf(token.t, offset),
          link = row.links.find((l) => l.t === token.id),
          missing = !link || link.status === '待确认' || link.span == null;
        if (at < 0) {
          if (missing) unmapped = true;
          continue;
        }
        offset = at + token.t.length;
        if (missing && offset > at) {
          const last = row.missing.at(-1);
          if (last && last[1] === at) last[1] = offset;
          else row.missing.push([at, offset]);
        }
      }
      row.partial = Boolean(aligned.partial && (row.missing.length || unmapped));
      cut = end;
    }
    return rows;
  }
  const api = { packParagraphs, unpackAligned };
  globalThis.ZX_PACK = api;
  if (typeof module !== 'undefined') module.exports = api;
})();
