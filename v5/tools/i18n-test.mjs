// Unit tests for extensible i18n runtime (English-native MVP default + zh-CN parity + AI prompts).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { aiSystem, normalizeAiLang } from '../../proxy/src/prompts.js';

const root = new URL('../', import.meta.url);
const enJson = JSON.parse(fs.readFileSync(new URL('locales/en.json', root), 'utf8'));
const zhJson = JSON.parse(fs.readFileSync(new URL('locales/zh-CN.json', root), 'utf8'));

// 1. Exact key parity between en.json and zh-CN.json
const enKeys = Object.keys(enJson).sort();
const zhKeys = Object.keys(zhJson).sort();
assert.deepEqual(zhKeys, enKeys, 'zh-CN.json must have exact same keys as en.json');
assert.ok(enKeys.length >= 100, 'locale catalog should cover full UI');

// 2. Load v5/lib/i18n.js in a clean VM context
const ctx = vm.createContext({});
vm.runInContext(fs.readFileSync(new URL('lib/i18n.js', root), 'utf8'), ctx);
const i18n = ctx.ZX_I18N;
assert.ok(i18n, 'ZX_I18N must attach globally');

// Embedded English fallback must stay 100% synced with locales/en.json
assert.deepEqual(
  Object.keys(i18n.EN_CATALOG).sort(),
  enKeys,
  'EN_CATALOG keys must match locales/en.json'
);
for (const k of enKeys) {
  assert.equal(i18n.EN_CATALOG[k], enJson[k], `EN_CATALOG mismatch for key: ${k}`);
}

// 3. English-native MVP default
assert.equal(i18n.DEFAULT_LOCALE, 'en');
assert.equal(i18n.getLocale(), 'en');
assert.equal(i18n.getAiLang(), 'en');
assert.equal(i18n.t('brand.name'), 'Contextual');
assert.equal(i18n.t('status.translating'), 'Translating…');
assert.equal(i18n.t('browse.foundCount', { found: 7 }), '7 words found');

// 4. Locale normalization & future extensibility
assert.equal(i18n.normalizeLocale('en-US'), 'en');
assert.equal(i18n.normalizeLocale('zh'), 'zh-CN');
assert.equal(i18n.normalizeLocale('zh-cn'), 'zh-CN');
assert.equal(i18n.normalizeLocale('unknown-XX'), 'en');

// 5. Live switching to zh-CN and back to en
i18n.setLocale('zh-CN', zhJson);
assert.equal(i18n.getLocale(), 'zh-CN');
assert.equal(i18n.getAiLang(), 'zh-CN');
assert.equal(i18n.t('status.translating'), '翻译中…');
assert.equal(i18n.t('browse.foundCount', { found: 7 }), '已发现 7 个词');

i18n.setLocale('en');
assert.equal(i18n.getLocale(), 'en');
assert.equal(i18n.getAiLang(), 'en');
assert.equal(i18n.t('status.translating'), 'Translating…');

// 6. Proxy AI prompts default to English and support zh-CN
assert.equal(normalizeAiLang(''), 'en');
assert.equal(normalizeAiLang('en-GB'), 'en');
assert.equal(normalizeAiLang('zh'), 'zh-CN');
assert.match(aiSystem('explain'), /English-native Chinese learners/);
assert.match(aiSystem('explain', 'en'), /concise English paragraph/);
assert.match(aiSystem('explain', 'zh-CN'), /简体中文/);
assert.match(aiSystem('grammar', 'en'), /grammatical role/);
assert.match(aiSystem('examples', 'en'), /JSON array of exactly 2 objects/);

console.log('PASS i18n-test: en default, zh-CN parity, interpolation, locale switching, AI prompts');
