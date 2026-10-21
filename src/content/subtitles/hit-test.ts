export interface SubtitleHit {
  node: Text;
  offset: number;
}

export interface CharacterRects {
  offset: number;
  rects: readonly DOMRect[];
}

export function findCharacterAtPoint(
  groups: readonly CharacterRects[],
  x: number,
  y: number,
  tolerance = 1
): number | null {
  let nearest: { offset: number; distance: number } | null = null;
  for (const group of groups) {
    for (const rect of group.rects) {
      if (rect.width <= 0 || rect.height <= 0) continue;
      const clampedX = Math.min(rect.right, Math.max(rect.left, x));
      const clampedY = Math.min(rect.bottom, Math.max(rect.top, y));
      const distance = Math.hypot(x - clampedX, y - clampedY);
      if (
        distance <= tolerance &&
        (!nearest || distance < nearest.distance)
      ) {
        nearest = { offset: group.offset, distance };
      }
    }
  }
  return nearest?.offset ?? null;
}

export function hitTestCaptionRoots(
  roots: Element[],
  x: number,
  y: number
): SubtitleHit | null {
  for (const root of roots) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let current = walker.nextNode();
    while (current) {
      const node = current as Text;
      const text = node.nodeValue ?? '';
      if (text.trim()) {
        const range = document.createRange();
        const groups: CharacterRects[] = [];
        for (let offset = 0; offset < text.length; offset += 1) {
          if (!/[\u3400-\u9fff]/.test(text[offset])) continue;
          range.setStart(node, offset);
          range.setEnd(node, offset + 1);
          groups.push({ offset, rects: Array.from(range.getClientRects()) });
        }
        const offset = findCharacterAtPoint(groups, x, y);
        if (offset !== null) return { node, offset };
      }
      current = walker.nextNode();
    }
  }
  return null;
}
