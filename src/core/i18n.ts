import deMessages from '../../_locales/de/messages.json';
import enMessages from '../../_locales/en/messages.json';
import esMessages from '../../_locales/es/messages.json';
import frMessages from '../../_locales/fr/messages.json';
import jaMessages from '../../_locales/ja/messages.json';
import koMessages from '../../_locales/ko/messages.json';
import thMessages from '../../_locales/th/messages.json';
import viMessages from '../../_locales/vi/messages.json';
import zhCNMessages from '../../_locales/zh_CN/messages.json';
import { SUPPORTED_UI_LANGS, type UiLanguage } from './settings';
export type { UiLanguage };

export interface LocaleMessageEntry {
  message: string;
  description?: string;
}

export type MessageCatalog = Record<string, LocaleMessageEntry>;

export const MESSAGE_CATALOGS: Record<UiLanguage, MessageCatalog> = {
  en: enMessages as MessageCatalog,
  zh_CN: zhCNMessages as MessageCatalog,
  ja: jaMessages as MessageCatalog,
  ko: koMessages as MessageCatalog,
  es: esMessages as MessageCatalog,
  fr: frMessages as MessageCatalog,
  de: deMessages as MessageCatalog,
  vi: viMessages as MessageCatalog,
  th: thMessages as MessageCatalog
};

export function resolveUiLanguage(preferred?: string | null): UiLanguage {
  if (preferred && (SUPPORTED_UI_LANGS as readonly string[]).includes(preferred)) {
    return preferred as UiLanguage;
  }
  if (typeof chrome !== 'undefined' && chrome.i18n?.getUILanguage) {
    const ui = chrome.i18n.getUILanguage().toLowerCase();
    const match = SUPPORTED_UI_LANGS.find((lang) => ui === lang || ui.startsWith(`${lang}-`));
    if (match) return match;
  }
  if (typeof navigator !== 'undefined' && navigator.language) {
    const nav = navigator.language.toLowerCase();
    const match = SUPPORTED_UI_LANGS.find((lang) => nav === lang || nav.startsWith(`${lang}-`));
    if (match) return match;
  }
  return 'en';
}

export function t(key: string, lang: UiLanguage = 'en', fallback?: string): string {
  const catalog = MESSAGE_CATALOGS[lang] ?? MESSAGE_CATALOGS.en;
  if (catalog[key]?.message !== undefined) {
    return catalog[key].message;
  }
  if (MESSAGE_CATALOGS.en[key]?.message !== undefined) {
    return MESSAGE_CATALOGS.en[key].message;
  }
  if (typeof chrome !== 'undefined' && chrome.i18n?.getMessage) {
    const nativeMsg = chrome.i18n.getMessage(key);
    if (nativeMsg) return nativeMsg;
  }
  return fallback ?? key;
}
