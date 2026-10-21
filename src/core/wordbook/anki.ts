/**
 * Anki export module generating Anki text import TSV format.
 * Includes #separator:tab, #html:true, #tags column:<n>, #columns:Front\tBack\tTags instructions.
 */
import { pinyinToToneMarks } from '../phonetic';
import { WordEntry } from './schema';

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

export interface AnkiExportOptions {
  useTraditional?: boolean; // false for simplified, true for traditional
}

export function toAnkiTsv(entries: WordEntry[], options: AnkiExportOptions = {}): string {
  const lines: string[] = [
    '#separator:tab',
    '#html:true',
    '#tags column:3',
    '#columns:Front\tBack\tTags'
  ];

  for (const entry of entries) {
    const frontChar = options.useTraditional && entry.traditional ? entry.traditional : (entry.simplified || '');
    const frontHtml = escapeHtml(frontChar);

    const tonePinyin = pinyinToToneMarks(entry.pinyin || '');
    const defsText = (entry.definitions || []).join(', ');
    const noteText = entry.note ? `Note: ${entry.note}` : '';
    const contextText = entry.contextSentence ? `Context: ${entry.contextSentence}` : '';

    const backParts: string[] = [];
    if (tonePinyin) {
      backParts.push(`<b>${escapeHtml(tonePinyin)}</b>`);
    }
    if (defsText) {
      backParts.push(escapeHtml(defsText));
    }
    if (noteText) {
      backParts.push(`<i>${escapeHtml(noteText)}</i>`);
    }
    if (contextText) {
      backParts.push(`<span style="color: #666;">${escapeHtml(contextText)}</span>`);
    }

    const backHtml = backParts.join('<br>');

    const tagsList: string[] = ['zh-ext'];
    if (entry.hskLevel !== null && entry.hskLevel !== undefined) {
      tagsList.push(`hsk${entry.hskLevel}`);
    }
    const tagsStr = tagsList.join(' ');

    // Ensure no literal tabs or newlines break TSV columns
    const sanitizeField = (s: string) => s.replace(/[\t\r\n]+/g, ' ');

    const cleanFront = sanitizeField(frontHtml);
    const cleanBack = sanitizeField(backHtml);
    const cleanTags = sanitizeField(tagsStr);

    lines.push(`${cleanFront}\t${cleanBack}\t${cleanTags}`);
  }

  return lines.join('\n');
}
