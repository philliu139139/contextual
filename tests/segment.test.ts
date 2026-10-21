import { describe, test, expect } from 'vitest';
import { Dictionary } from '../src/core/segment';

describe('Dictionary and Forward Maximum Matching', () => {
  const dict = new Dictionary();
  dict.loadEntries([
    { t: '中國', s: '中国', p: 'zhong1 guo2', d: ['China'] },
    { t: '人', s: '人', p: 'ren2', d: ['person', 'people'] },
    { t: '中國人', s: '中国人', p: 'zhong1 guo2 ren2', d: ['Chinese person'] },
    { t: '學習', s: '学习', p: 'xue2 xi2', d: ['to learn'] }
  ]);

  test('loads and looks up entries', () => {
    expect(dict.hasWord('中国')).toBe(true);
    expect(dict.hasWord('美国')).toBe(false);
    expect(dict.lookup('中国')[0].p).toBe('zhong1 guo2');
  });

  test('forward maximum matching finds longest word (up to 8 chars)', () => {
    const text = '我是中国人，喜欢学习中文';
    const match = dict.matchAt(text, 2); // starts at '中国...'
    expect(match).not.toBeNull();
    expect(match?.word).toBe('中国人');
    expect(match?.length).toBe(3);
  });

  test('segments text using dictionary and fallback', () => {
    const segs = dict.segment('中国人学习中文');
    expect(segs).toContain('中国人');
    expect(segs).toContain('学习');
  });
});
