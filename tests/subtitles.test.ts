import { describe, expect, test } from 'vitest';
import { findCharacterAtPoint } from '../src/content/subtitles/hit-test';

function rect(left: number, top: number, width: number, height: number): DOMRect {
  return {
    x: left,
    y: top,
    left,
    top,
    right: left + width,
    bottom: top + height,
    width,
    height,
    toJSON: () => ({})
  } as DOMRect;
}

describe('subtitle hit testing', () => {
  const groups = [
    { offset: 2, rects: [rect(100, 50, 20, 20)] },
    { offset: 3, rects: [rect(120, 50, 20, 20)] }
  ];

  test('finds the character under the point', () => {
    expect(findCharacterAtPoint(groups, 125, 60)).toBe(3);
    expect(findCharacterAtPoint(groups, 105, 55)).toBe(2);
  });

  test('returns null outside caption glyphs', () => {
    expect(findCharacterAtPoint(groups, 300, 300)).toBeNull();
    expect(findCharacterAtPoint([], 100, 50)).toBeNull();
  });

  test('uses only visible glyph rects', () => {
    expect(findCharacterAtPoint([{ offset: 1, rects: [rect(10, 10, 0, 20)] }], 10, 10)).toBeNull();
  });
});
