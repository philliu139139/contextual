import { describe, test, expect } from 'vitest';
import { pinyinToToneMarks, pinyinToZhuyin } from '../src/core/phonetic';

describe('Phonetic Utilities - Pinyin Tone Marks', () => {
  test('converts basic numbered pinyin to tone marks', () => {
    expect(pinyinToToneMarks('ni3 hao3')).toBe('nǐ hǎo');
    expect(pinyinToToneMarks('xian1 sheng5')).toBe('xiān sheng');
    expect(pinyinToToneMarks('zhong1 guo2')).toBe('zhōng guó');
  });

  test('handles u: and v tone marks', () => {
    expect(pinyinToToneMarks('lu:e4')).toBe('lüè');
    expect(pinyinToToneMarks('nv3')).toBe('nǚ');
    expect(pinyinToToneMarks('ju1')).toBe('jū');
  });

  test('handles neutral tone 5 and 0', () => {
    expect(pinyinToToneMarks('de5')).toBe('de');
    expect(pinyinToToneMarks('ma0')).toBe('ma');
  });

  test('handles multiple vowels and ou rule', () => {
    expect(pinyinToToneMarks('gou3')).toBe('gǒu');
    expect(pinyinToToneMarks('lii4')).toBe('liì'); // fallback
    expect(pinyinToToneMarks('gui4')).toBe('guì');
    expect(pinyinToToneMarks('liu2')).toBe('liú');
  });

  test('handles non-alphanumeric and mixed input', () => {
    expect(pinyinToToneMarks('11 Qu1')).toBe('11 Qū');
    expect(pinyinToToneMarks('r5')).toBe('r');
  });
});

describe('Phonetic Utilities - Zhuyin Conversion', () => {
  test('converts simple syllables to zhuyin', () => {
    expect(pinyinToZhuyin('ni3')).toBe('ㄋㄧˇ');
    expect(pinyinToZhuyin('hao3')).toBe('ㄏㄠˇ');
    expect(pinyinToZhuyin('ma1')).toBe('ㄇㄚ');
  });

  test('converts standalone initials zhi, chi, shi, ri, zi, ci, si', () => {
    expect(pinyinToZhuyin('zhi1')).toBe('ㄓ');
    expect(pinyinToZhuyin('chi2')).toBe('ㄔˊ');
    expect(pinyinToZhuyin('si4')).toBe('ㄙˋ');
  });

  test('converts y- and w- syllables', () => {
    expect(pinyinToZhuyin('yi1')).toBe('ㄧ');
    expect(pinyinToZhuyin('wu3')).toBe('ㄨˇ');
    expect(pinyinToZhuyin('yu3')).toBe('ㄩˇ');
  });

  test('handles j/q/x + u (ü) syllables', () => {
    expect(pinyinToZhuyin('ju1')).toBe('ㄐㄩ');
    expect(pinyinToZhuyin('xue3')).toBe('ㄒㄩㄝˇ');
  });

  test('handles tone 5 (neutral tone in zhuyin)', () => {
    expect(pinyinToZhuyin('de5')).toBe('˙ㄉㄜ');
  });
});
