import { describe, it, expect } from 'vitest';
import { toAnkiTsv } from '../src/core/wordbook/anki';
import { WordEntry } from '../src/core/wordbook/schema';

describe('Wordbook Anki TSV export', () => {
  it('should generate correct Anki TSV headers and fields with HTML and tags', () => {
    const entries: WordEntry[] = [
      {
        id: '1',
        simplified: '中国',
        traditional: '中國',
        pinyin: 'zhong1 guo2',
        definitions: ['China', 'middle kingdom'],
        note: 'Important country',
        sourceUrl: 'https://example.com',
        sourceTitle: 'Example',
        contextSentence: '我爱中国',
        hskLevel: 3,
        createdAt: 1710000000000,
        updatedAt: 1710000000000,
        deletedAt: null,
        rev: 1,
        deviceId: 'test',
        reviewStage: 0,
        nextReviewAt: null
      }
    ];

    const tsv = toAnkiTsv(entries);
    const lines = tsv.split('\n');

    expect(lines[0]).toBe('#separator:tab');
    expect(lines[1]).toBe('#html:true');
    expect(lines[2]).toBe('#tags column:3');
    expect(lines[3]).toBe('#columns:Front\tBack\tTags');

    const dataLine = lines[4];
    const parts = dataLine.split('\t');
    expect(parts.length).toBe(3);
    expect(parts[0]).toBe('中国');
    expect(parts[1]).toContain('<b>zhōng guó</b>');
    expect(parts[1]).toContain('China, middle kingdom');
    expect(parts[1]).toContain('Note: Important country');
    expect(parts[1]).toContain('Context: 我爱中国');
    expect(parts[2]).toBe('zh-ext hsk3');
  });

  it('should respect useTraditional option', () => {
    const entries: WordEntry[] = [
      {
        id: '2',
        simplified: '汉字',
        traditional: '漢字',
        pinyin: 'han4 zi4',
        definitions: ['Chinese character'],
        note: '',
        sourceUrl: '',
        sourceTitle: '',
        contextSentence: '',
        hskLevel: null,
        createdAt: 1710000000000,
        updatedAt: 1710000000000,
        deletedAt: null,
        rev: 1,
        deviceId: 'test',
        reviewStage: 0,
        nextReviewAt: null
      }
    ];

    const tsvTrad = toAnkiTsv(entries, { useTraditional: true });
    const tradLine = tsvTrad.split('\n')[4];
    expect(tradLine.split('\t')[0]).toBe('漢字');
  });
});
