import { describe, it, expect } from 'vitest';
import { toCsv, parseCsv, fromCsvRows } from '../src/core/wordbook/csv';
import { WordEntry } from '../src/core/wordbook/schema';

describe('Wordbook CSV roundtrip & parsing', () => {
  it('should roundtrip CSV correctly with commas, quotes, newlines, and BOM', () => {
    const entries: WordEntry[] = [
      {
        id: '1',
        simplified: '你好',
        traditional: '妳好',
        pinyin: 'ni3 hao3',
        definitions: ['hello', 'hi'],
        note: 'Note with, comma and "quotes"',
        sourceUrl: 'https://example.com/page?q=1,2',
        sourceTitle: 'Title\nWith Newline',
        contextSentence: '你好世界！',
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

    const csvText = toCsv(entries);
    expect(csvText.charCodeAt(0)).toBe(0xfeff); // BOM check

    const parsedRows = parseCsv(csvText);
    const { entries: importedEntries, errors } = fromCsvRows(parsedRows);

    expect(errors.length).toBe(0);
    expect(importedEntries.length).toBe(1);

    const imported = importedEntries[0];
    expect(imported.simplified).toBe('你好');
    expect(imported.traditional).toBe('妳好');
    expect(imported.pinyin).toBe('ni3 hao3');
    expect(imported.definitions).toEqual(['hello', 'hi']);
    expect(imported.note).toBe('Note with, comma and "quotes"');
    expect(imported.contextSentence).toBe('你好世界！');
    expect(imported.sourceUrl).toBe('https://example.com/page?q=1,2');
    expect(imported.sourceTitle).toBe('Title\nWith Newline');
  });

  it('should report error rows when simplified is missing', () => {
    const csvData = `simplified,traditional,pinyin,pinyin_marks,definitions,note,context_sentence,source_url,source_title,created_at
,,ni3 hao3,nǐ hǎo,hello,,,,,2024-03-09T00:00:00.000Z
猫,貓,mao1,māo,cat,,,,,2024-03-09T00:00:00.000Z`;

    const rows = parseCsv(csvData);
    const { entries, errors } = fromCsvRows(rows);

    expect(entries.length).toBe(1);
    expect(entries[0].simplified).toBe('猫');
    expect(errors.length).toBe(1);
    expect(errors[0].line).toBe(2);
    expect(errors[0].reason).toContain('Missing required field');
  });
});
