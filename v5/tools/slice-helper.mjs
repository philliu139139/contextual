// Resilient source-slice helpers for pure-Node VM tests (whitespace/Prettier agnostic).
export function sliceBetween(src, startRe, endRe) {
  const sm = src.match(startRe);
  if (!sm) throw new Error(`sliceBetween: start pattern not found: ${startRe}`);
  const rest = src.slice(sm.index);
  const em = rest.match(endRe);
  if (!em) throw new Error(`sliceBetween: end pattern not found: ${endRe}`);
  return rest.slice(0, em.index);
}

export function extractBalanced(src, startRe) {
  const sm = src.match(startRe);
  if (!sm) throw new Error(`extractBalanced: start pattern not found: ${startRe}`);
  let i = sm.index;
  let openIdx = -1;
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;
  let escaped = false;
  for (; i < src.length; i++) {
    const ch = src[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if ((inSingle || inDouble || inTemplate) && ch === '\\') {
      escaped = true;
      continue;
    }
    if (!inDouble && !inTemplate && ch === "'") {
      inSingle = !inSingle;
      continue;
    }
    if (!inSingle && !inTemplate && ch === '"') {
      inDouble = !inDouble;
      continue;
    }
    if (!inSingle && !inDouble && ch === '`') {
      inTemplate = !inTemplate;
      continue;
    }
    if (inSingle || inDouble || inTemplate) continue;
    if (ch === '{') {
      if (openIdx < 0) openIdx = i;
      depth++;
    } else if (ch === '}') {
      depth--;
      if (openIdx >= 0 && depth === 0) {
        let end = i + 1;
        if (src[end] === ';') end++;
        return src.slice(sm.index, end);
      }
    }
  }
  throw new Error(`extractBalanced: unclosed block for ${startRe}`);
}
