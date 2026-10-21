/**
 * CSV import/export module adhering to RFC 4180.
 * Supports UTF-8 BOM, custom definitions formatting, and robust quote/newline handling.
 */
import { pinyinToToneMarks } from '../phonetic';
import { WordEntry } from './schema';

export interface CsvErrorLine {
  line: number;
  reason: string;
}

export interface ParseCsvResult {
  entries: Partial<WordEntry>[];
  errors: CsvErrorLine[];
}

export function toCsv(entries: WordEntry[]): string {
  const headers = [
    'simplified',
    'traditional',
    'pinyin',
    'pinyin_marks',
    'definitions',
    'note',
    'context_sentence',
    'source_url',
    'source_title',
    'created_at'
  ];

  const rows: string[] = [headers.join(',')];

  for (const entry of entries) {
    const pinyinMarks = pinyinToToneMarks(entry.pinyin || '');
    const definitionsStr = (entry.definitions || []).join(' / ');
    const createdAtIso = entry.createdAt ? new Date(entry.createdAt).toISOString() : new Date().toISOString();

    const fields = [
      entry.simplified || '',
      entry.traditional || '',
      entry.pinyin || '',
      pinyinMarks,
      definitionsStr,
      entry.note || '',
      entry.contextSentence || '',
      entry.sourceUrl || '',
      entry.sourceTitle || '',
      createdAtIso
    ];

    const escapedFields = fields.map((field) => {
      const str = String(field ?? '');
      if (str.includes(',') || str.includes('"') || str.includes('\n') || str.includes('\r')) {
        return `"${str.replace(/"/g, '""')}"`;
      }
      return str;
    });

    rows.push(escapedFields.join(','));
  }

  // UTF-8 BOM + CRLF or LF (RFC 4180 / Excel friendliness)
  return '\uFEFF' + rows.join('\r\n');
}

export function parseCsv(text: string): string[][] {
  // Strip UTF-8 BOM if present
  let cleanText = text;
  if (cleanText.charCodeAt(0) === 0xfeff) {
    cleanText = cleanText.slice(1);
  }

  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = '';
  let inQuotes = false;
  let i = 0;

  while (i < cleanText.length) {
    const c = cleanText[i];

    if (inQuotes) {
      if (c === '"') {
        if (i + 1 < cleanText.length && cleanText[i + 1] === '"') {
          currentField += '"';
          i += 2;
        } else {
          inQuotes = false;
          i += 1;
        }
      } else {
        currentField += c;
        i += 1;
      }
    } else {
      if (c === '"') {
        inQuotes = true;
        i += 1;
      } else if (c === ',') {
        currentRow.push(currentField);
        currentField = '';
        i += 1;
      } else if (c === '\r') {
        if (i + 1 < cleanText.length && cleanText[i + 1] === '\n') {
          i += 1;
        }
        currentRow.push(currentField);
        rows.push(currentRow);
        currentRow = [];
        currentField = '';
        i += 1;
      } else if (c === '\n') {
        currentRow.push(currentField);
        rows.push(currentRow);
        currentRow = [];
        currentField = '';
        i += 1;
      } else {
        currentField += c;
        i += 1;
      }
    }
  }

  // Push last field/row if any data was processed
  if (currentField !== '' || currentRow.length > 0 || cleanText === '') {
    currentRow.push(currentField);
    rows.push(currentRow);
  }

  // Filter out completely empty trailing row if caused by trailing newline
  if (rows.length > 0) {
    const last = rows[rows.length - 1];
    if (last.length === 1 && last[0] === '') {
      rows.pop();
    }
  }

  return rows;
}

export function fromCsvRows(rows: string[][]): ParseCsvResult {
  const entries: Partial<WordEntry>[] = [];
  const errors: CsvErrorLine[] = [];

  if (rows.length === 0) {
    return { entries, errors };
  }

  // Check if first row is header
  let startIdx = 0;
  const firstRow = rows[0].map((h) => h.trim().toLowerCase());
  const hasHeader = firstRow.includes('simplified') || firstRow.includes('definitions') || firstRow.includes('pinyin');

  if (hasHeader) {
    startIdx = 1;
  }

  // Map header index if headers exist
  let colMap: Record<string, number> = {};
  if (hasHeader) {
    rows[0].forEach((colName, idx) => {
      colMap[colName.trim().toLowerCase()] = idx;
    });
  }

  for (let r = startIdx; r < rows.length; r++) {
    const row = rows[r];
    const lineNum = r + 1;

    // Skip blank rows
    if (row.length === 1 && row[0].trim() === '') {
      continue;
    }

    let simplified = '';
    let traditional = '';
    let pinyin = '';
    let definitionsStr = '';
    let note = '';
    let contextSentence = '';
    let sourceUrl = '';
    let sourceTitle = '';
    let createdAt = Date.now();

    if (hasHeader) {
      simplified = (row[colMap['simplified'] ?? 0] ?? '').trim();
      traditional = (row[colMap['traditional'] ?? 1] ?? '').trim();
      pinyin = (row[colMap['pinyin'] ?? 2] ?? '').trim();
      definitionsStr = (row[colMap['definitions'] ?? 4] ?? row[colMap['definition'] ?? 4] ?? '').trim();
      note = (row[colMap['note'] ?? 5] ?? '').trim();
      contextSentence = (row[colMap['context_sentence'] ?? 6] ?? row[colMap['contextsentence'] ?? 6] ?? '').trim();
      sourceUrl = (row[colMap['source_url'] ?? 7] ?? row[colMap['sourceurl'] ?? 7] ?? '').trim();
      sourceTitle = (row[colMap['source_title'] ?? 8] ?? row[colMap['sourcetitle'] ?? 8] ?? '').trim();
      const createdAtRaw = (row[colMap['created_at'] ?? 9] ?? row[colMap['createdat'] ?? 9] ?? '').trim();
      if (createdAtRaw) {
        const parsedTime = Date.parse(createdAtRaw);
        if (!isNaN(parsedTime)) createdAt = parsedTime;
      }
    } else {
      simplified = (row[0] ?? '').trim();
      traditional = (row[1] ?? '').trim();
      pinyin = (row[2] ?? '').trim();
      definitionsStr = (row[4] ?? '').trim();
      note = (row[5] ?? '').trim();
      contextSentence = (row[6] ?? '').trim();
      sourceUrl = (row[7] ?? '').trim();
      sourceTitle = (row[8] ?? '').trim();
    }

    if (!simplified) {
      errors.push({ line: lineNum, reason: 'Missing required field: simplified' });
      continue;
    }

    // Split definitions by " / " or ";"
    let definitions: string[] = [];
    if (definitionsStr) {
      if (definitionsStr.includes(' / ')) {
        definitions = definitionsStr.split(' / ').map((d) => d.trim()).filter(Boolean);
      } else if (definitionsStr.includes(';')) {
        definitions = definitionsStr.split(';').map((d) => d.trim()).filter(Boolean);
      } else {
        definitions = [definitionsStr];
      }
    }

    entries.push({
      simplified,
      traditional: traditional || simplified,
      pinyin,
      definitions,
      note,
      contextSentence,
      sourceUrl,
      sourceTitle,
      createdAt
    });
  }

  return { entries, errors };
}
