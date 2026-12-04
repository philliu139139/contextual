(function (root) {
  const V = { a: 'āáǎàa', e: 'ēéěèe', i: 'īíǐìi', o: 'ōóǒòo', u: 'ūúǔùu', ü: 'ǖǘǚǜü' };
  function syl(s) {
    let m = /^([a-zü:]+?)([0-5])$/i.exec(s);
    if (!m) return s.replace(/u:/g, 'ü');
    let w = m[1].replace(/u:/gi, 'ü').replace(/v/g, 'ü'),
      t = +m[2];
    if (t === 5 || t === 0) return w;
    const low = w.toLowerCase();
    let idx = low.search(/[ae]/);
    if (idx < 0) idx = low.indexOf('ou');
    if (idx < 0) {
      for (let k = low.length - 1; k >= 0; k--)
        if ('iouü'.includes(low[k])) {
          idx = k;
          break;
        }
    }
    if (idx < 0) return w;
    const ch = low[idx],
      rep = V[ch][t - 1];
    const out = w.slice(0, idx) + (w[idx] === ch ? rep : rep.toUpperCase()) + w.slice(idx + 1);
    return out;
  }
  function pinyin(num) {
    return String(num || '')
      .trim()
      .split(/\s+/)
      .map(syl)
      .join(' ')
      .replace(/ ([,，·])/g, '$1');
  }
  // 「繁|简[pin1 yin1]」或「简[pin1]」→ 简（pīnyīn）
  function ref(r) {
    const m = /^([^\[\]|]+?)(?:\|([^\[\]]+?))?(?:\[([^\]]+)\])?$/.exec(r.trim());
    if (!m) return r.trim() + '（待确认）';
    const w = (m[2] || m[1]).trim();
    return m[3] ? `${w}（${pinyin(m[3])}）` : w;
  }
  function refsOnly(list, withPinyin = false) {
    return list
      .split(/,\s*/)
      .map((x) => {
        const m = /^([^\[\]|]+?)(?:\|([^\[\]]+?))?(?:\[([^\]]+)\])?$/.exec(x.trim());
        if (!m) return x.trim() + '（待确认）';
        const w = (m[2] || m[1]).trim();
        return withPinyin && m[3] ? `${w}（${pinyin(m[3])}）` : w;
      })
      .filter(Boolean);
  }
  function inline(s) {
    let out = s.replace(
      /([^\s,;()\[\]|/]+\|[^\s,;()\[\]|/]+(?:\[[^\]]+\])?|[\u3400-\u9fff]+\[[^\]]+\])/g,
      (m) => ref(m)
    );
    out = out.replace(
      /\[([a-zA-ZüÜvV:]+[1-5](?:\s+[a-zA-ZüÜvV:]+[1-5])*)\]/g,
      (m, p) => `（${pinyin(p)}）`
    );
    return out.replace(/\[([^\]]*)\]/g, (m, p) =>
      /[a-zA-ZüÜvV:]/.test(p) ? `[${p}（待确认）]` : m
    );
  }
  function sense(s) {
    s = s.trim();
    if (!s) return null;
    let m;
    if ((m = /^CL:(.+)$/i.exec(s)))
      return { kind: 'measure', text: '量词：' + refsOnly(m[1]).join('、') };
    if ((m = /^(?:old |archaic |erhua )?variant of (.+)$/i.exec(s)))
      return {
        kind: 'xref',
        text: '异体字：' + refsOnly(m[1].replace(/\s*\(.*\)$/, ''), true).join('、'),
      };
    if ((m = /^(?:see also|see) (.+)$/i.exec(s)))
      return { kind: 'xref', text: '另见：' + refsOnly(m[1], true).join('、') };
    if ((m = /^abbr\. for (.+)$/i.exec(s)))
      return { kind: 'xref', text: '缩略自：' + refsOnly(m[1], true).join('、') };
    if (/^surname /i.test(s)) return { kind: 'surname', text: inline(s) };
    return { kind: 'sense', text: inline(s) };
  }
  function cleanGloss(raw) {
    const source = String(raw || '').trim(),
      parts =
        source.startsWith('/') && source.endsWith('/')
          ? source.slice(1, -1).split('/')
          : source.split(/[;；]/);
    return parts
      .map(sense)
      .filter(Boolean)
      .map((x) =>
        x.text
          .replace(/;\s*$/, '')
          .replace(/\[([^\]]+)\]/g, (m, p) => (/[a-zA-Z]/.test(p) ? `${m}（待确认）` : m))
          .trim()
      )
      .filter(Boolean)
      .filter((x, i, a) => a.indexOf(x) === i)
      .slice(0, 4);
  }
  const api = { cleanGloss };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ZX_CEDICT = api;
})(typeof window !== 'undefined' ? window : globalThis);
