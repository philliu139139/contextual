/**
 * Contextual / zh-ext v5
 * DOM text extraction, paragraph segmentation, citation filtering, caret hit-testing,
 * and transient-failure classification for content.js.
 */
(function (root) {
  const SKIP_SEL =
    '.side-box,.sistersitebox,.mbox-small,.mbox-text,.tmbox,.ombox,.cmbox,.thumb,.thumbcaption,figure,figcaption,.gallery,.mw-heading,[role="note"],nav,header,footer,aside,button,form,h1,h2,h3,h4,h5,h6,[role="navigation"],[aria-hidden="true"],[inert],.reflist,.references,ol.references,.mw-references-wrap,cite,.navbox,.navbox-inner,.vertical-navbox,.infobox,.metadata,.ambox,.hatnote,.noprint,.mw-editsection,.catlinks,#toc,.toc,[class*="referenceList"],[class*="reference_"],[class*="Reference_"],[class*="lemmaReference"]';
  const WIKI_SKIP_SEL =
    'table,caption,.refbegin,.mw-cite-backlink,.reference-text,.portalbox,.navbar';
  const BLOCK_SEL = 'p,li,blockquote,dd,dt,td,th,div,section,article,figcaption,h1,h2,h3,h4,h5,h6';

  const paragraphBlock = (n) =>
    n.parentElement?.closest('[class*="mainContent_"]')
      ? n.parentElement.closest('[class*="para_"]') || n.parentElement.closest(BLOCK_SEL)
      : n.parentElement?.closest(BLOCK_SEL);

  const citationAncestor = (node) => {
    let el = node?.parentElement;
    while (el) {
      const cls = String(el.className || '');
      const id = String(el.id || '');
      const role = el.getAttribute?.('role') || '';
      if (role === 'doc-noteref' || /\bmw-reflink\b/.test(cls) || /\bcite-bracket\b/.test(cls)) {
        return true;
      }
      if (
        String(el.tagName || '').toUpperCase() === 'SUP' &&
        (/\breference\b/.test(cls) || /\bmw-ref\b/.test(cls) || id.startsWith('cite_ref'))
      ) {
        return true;
      }
      el = el.parentElement;
    }
    return false;
  };

  const cleanText = (el) => {
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
      acceptNode: (n) =>
        paragraphBlock(n) !== el ||
        citationAncestor(n) ||
        n.parentElement?.closest(
          'script,style,noscript,rt,button,input,textarea,select,code,pre,[contenteditable="true"],[data-zhext-owned]'
        )
          ? NodeFilter.FILTER_REJECT
          : NodeFilter.FILTER_ACCEPT,
    });
    let out = '';
    const nodes = [];
    let n;
    while ((n = w.nextNode())) {
      const start = out.length;
      out += n.nodeValue;
      nodes.push({ node: n, start, end: out.length });
    }
    return { text: out, nodes };
  };

  // Baike's explicit para owns nested text; other sites use the innermost block ancestor.
  // Each candidate owns only the text whose closest block is that candidate.
  // Parent prose and child prose are disjoint, so neither needs to be discarded.
  const findBlocks = (container) => {
    const out = new Set();
    const visited = new Set();
    const walk = (root) => {
      if (!root || visited.has(root)) return;
      visited.add(root);
      const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
        acceptNode: (n) =>
          /\p{Script=Han}/u.test(n.nodeValue) &&
          !n.parentElement?.closest('script,style,noscript,textarea,code,pre,[data-zhext-owned]') &&
          !n.parentElement?.closest(SKIP_SEL)
            ? NodeFilter.FILTER_ACCEPT
            : NodeFilter.FILTER_REJECT,
      });
      let n;
      while ((n = w.nextNode())) {
        const b = paragraphBlock(n);
        if (b && b !== document.body) out.add(b);
      }
      if (typeof root.querySelectorAll === 'function') {
        for (const el of root.querySelectorAll('*')) {
          if (el.dataset?.zhextOwned !== undefined) continue;
          if (el.shadowRoot && !el.closest?.(SKIP_SEL)) walk(el.shadowRoot);
        }
      }
    };
    walk(container);
    return [...out];
  };

  function splitParagraph(text) {
    const out = [];
    let at = 0;
    while (text.length - at > 1200) {
      const end = at + 1200;
      let cut = 0;
      for (let i = end - 1; i >= at; i--) {
        if ('。！？；'.includes(text[i])) {
          cut = i + 1;
          break;
        }
      }
      if (!cut) {
        for (let i = end - 1; i >= at; i--) {
          if (text[i] === '，') {
            cut = i + 1;
            break;
          }
        }
      }
      if (!cut) {
        cut = end;
        if (/[\uD800-\uDBFF]/.test(text[cut - 1]) && /[\uDC00-\uDFFF]/.test(text[cut])) cut--;
      }
      out.push(text.slice(at, cut));
      at = cut;
    }
    if (at < text.length) out.push(text.slice(at));
    return out;
  }

  function locate(nodes, start, end) {
    const a = nodes.find((x) => start >= x.start && start < x.end);
    const b = nodes.find((x) => end > x.start && end <= x.end);
    if (!a || !b) return null;
    const r = document.createRange();
    r.setStart(a.node, start - a.start);
    r.setEnd(b.node, end - b.start);
    try {
      if (r.collapsed || r.toString().length !== end - start) return null;
    } catch {
      return null;
    }
    return r;
  }

  const offsetInClean = (el, clientX, clientY) => {
    const { text, nodes } = cleanText(el);
    if (!nodes.length) return null;
    let node = null;
    let offset = 0;
    if (document.caretPositionFromPoint) {
      const pos = document.caretPositionFromPoint(clientX, clientY);
      if (pos?.offsetNode) {
        node = pos.offsetNode;
        offset = pos.offset;
      }
    } else if (document.caretRangeFromPoint) {
      const rg = document.caretRangeFromPoint(clientX, clientY);
      if (rg) {
        node = rg.startContainer;
        offset = rg.startOffset;
      }
    }
    if (!node) return null;
    if (node.nodeType !== 3) {
      const walk = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
      node = walk.nextNode();
      offset = 0;
      if (!node) return null;
    }
    const hit = nodes.find((n) => n.node === node);
    if (!hit) return null;
    const at = hit.start + Math.min(Math.max(0, offset), hit.end - hit.start);
    return { at, text, nodes };
  };

  const tokenAt = (p, at) => {
    const tokens = p?.data?.tokens || [];
    const hit = tokens.find((t) => at >= t.s && at < t.e);
    if (hit) return hit;
    if (at < 0 || at >= (p.text || '').length) return null;
    const ch = Array.from(p.text.slice(at))[0];
    if (!ch || !/\p{Script=Han}/u.test(ch)) return null;
    const near =
      tokens.find((t) => t.s <= at && at < t.e) ||
      tokens.find((t) => Math.abs((t.s + t.e) / 2 - at) < 8 && /\p{Script=Han}/u.test(t.w));
    if (near) return near;
    return { w: ch, s: at, e: at + ch.length, i: -1 - at };
  };

  const transientFailure = (data) => {
    const err = data.error || {};
    const code = String(err.code || '');
    if (
      !['error', 'offline'].includes(data.status) ||
      [
        'daily_cap',
        'quota_exhausted',
        'sensitive',
        'excluded',
        'rate_limit',
        'upstream_error',
        'align_failed',
        'cancelled',
      ].includes(code) ||
      (err.status >= 400 && err.status < 500)
    ) {
      return false;
    }
    return (
      ['timeout', 'network', 'proxy_error', 'proxy_unreachable'].includes(code) ||
      err.status >= 500 ||
      /^5\d\d$/.test(code) ||
      /^upstream(?:_|$)/.test(code)
    );
  };

  const api = {
    SKIP_SEL,
    WIKI_SKIP_SEL,
    BLOCK_SEL,
    paragraphBlock,
    citationAncestor,
    cleanText,
    findBlocks,
    splitParagraph,
    locate,
    offsetInClean,
    tokenAt,
    transientFailure,
  };
  root.ZX_DOM_EXTRACT = api;
  if (typeof globalThis !== 'undefined') globalThis.ZX_DOM_EXTRACT = api;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
