import { describe, test, expect } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';

describe('i18n Locales Consistency', () => {
  const langs = ['en', 'zh_CN', 'ja', 'ko', 'es', 'fr', 'de', 'vi', 'th'];
  const baseLang = 'en';
  const baseKeys = Object.keys(JSON.parse(fs.readFileSync(path.join('_locales', baseLang, 'messages.json'), 'utf-8')));

  for (const lang of langs) {
    test(`locale ${lang} has identical keys to ${baseLang}`, () => {
      const content = fs.readFileSync(path.join('_locales', lang, 'messages.json'), 'utf-8');
      const keys = Object.keys(JSON.parse(content));
      expect(keys.sort()).toEqual(baseKeys.sort());
    });
  }
});
