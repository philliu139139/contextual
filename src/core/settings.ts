export interface UserSettings {
  enabled: boolean;
  triggerMode: 'hover' | 'click';
  hoverDelay: number; // ms
  displayMode: 'simplified' | 'traditional';
  phoneticType: 'pinyin' | 'zhuyin' | 'off';
  toneColors: boolean;
  uiLang: string;
  disabledSites: string[];
}

export const DEFAULT_SETTINGS: UserSettings = {
  enabled: true,
  triggerMode: 'hover',
  hoverDelay: 300,
  displayMode: 'simplified',
  phoneticType: 'pinyin',
  toneColors: true,
  uiLang: 'en',
  disabledSites: []
};

export const SUPPORTED_UI_LANGS = ['en', 'ja', 'ko', 'es', 'fr', 'de', 'vi', 'th'] as const;

export async function getSettings(): Promise<UserSettings> {
  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.sync) {
    return new Promise((resolve) => {
      chrome.storage.sync.get(DEFAULT_SETTINGS, (items) => {
        resolve({ ...DEFAULT_SETTINGS, ...items });
      });
    });
  }
  return { ...DEFAULT_SETTINGS };
}

export async function saveSettings(settings: Partial<UserSettings>): Promise<void> {
  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.sync) {
    return new Promise((resolve) => {
      chrome.storage.sync.set(settings, () => resolve());
    });
  }
}

export function isSiteEnabled(url: string, settings: UserSettings): boolean {
  if (!settings.enabled) return false;
  try {
    const { hostname } = new URL(url);
    for (const site of settings.disabledSites) {
      if (hostname === site || hostname.endsWith('.' + site)) {
        return false;
      }
    }
  } catch {
    // invalid url
  }
  return true;
}
