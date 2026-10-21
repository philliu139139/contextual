export const SUPPORTED_UI_LANGS = ['en', 'ja', 'ko', 'es', 'fr', 'de', 'vi', 'th'] as const;

export type UiLanguage = (typeof SUPPORTED_UI_LANGS)[number];

export interface UserSettings {
  enabled: boolean;
  triggerMode: 'hover' | 'click';
  hoverDelay: number; // ms
  displayMode: 'simplified' | 'traditional';
  phoneticType: 'pinyin' | 'zhuyin' | 'off';
  toneColors: boolean;
  uiLang: UiLanguage;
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

function mergeWithDefaults(items: Partial<UserSettings> = {}): UserSettings {
  return {
    ...DEFAULT_SETTINGS,
    ...items,
    disabledSites: Array.isArray(items.disabledSites)
      ? [...items.disabledSites]
      : [...DEFAULT_SETTINGS.disabledSites]
  };
}

let currentSettings: UserSettings = mergeWithDefaults();

export async function getSettings(): Promise<UserSettings> {
  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.sync) {
    return new Promise((resolve) => {
      chrome.storage.sync.get(null, (items) => {
        if (chrome.runtime?.lastError) {
          currentSettings = mergeWithDefaults();
          resolve({ ...currentSettings, disabledSites: [...currentSettings.disabledSites] });
          return;
        }
        currentSettings = mergeWithDefaults(items);
        resolve({ ...currentSettings, disabledSites: [...currentSettings.disabledSites] });
      });
    });
  }
  currentSettings = mergeWithDefaults();
  return { ...currentSettings, disabledSites: [...currentSettings.disabledSites] };
}

export async function saveSettings(settings: Partial<UserSettings>): Promise<void> {
  currentSettings = mergeWithDefaults({ ...currentSettings, ...settings });
  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.sync) {
    return new Promise((resolve) => {
      chrome.storage.sync.set(settings, () => resolve());
    });
  }
}

export function onSettingsChanged(listener: (settings: UserSettings) => void): () => void {
  if (typeof chrome === 'undefined' || !chrome.storage?.onChanged) {
    return () => {};
  }

  const handleChange = (changes: Record<string, chrome.storage.StorageChange>, areaName: string) => {
    if (areaName !== 'sync') return;
    const patch: Partial<UserSettings> = {};
    for (const key of Object.keys(DEFAULT_SETTINGS) as Array<keyof UserSettings>) {
      if (!(key in changes)) continue;
      const nextValue = changes[key].newValue;
      if (nextValue !== undefined) {
        (patch as Record<string, unknown>)[key] = nextValue;
      }
    }
    currentSettings = mergeWithDefaults({ ...currentSettings, ...patch });
    listener({ ...currentSettings, disabledSites: [...currentSettings.disabledSites] });
  };

  chrome.storage.onChanged.addListener(handleChange);
  return () => chrome.storage.onChanged.removeListener(handleChange);
}

export function normalizeHostname(hostname: string): string {
  return hostname.trim().toLowerCase().replace(/^\.+/, '').replace(/\.+$/, '');
}

export function hostnameMatchesSite(hostname: string, site: string): boolean {
  const normalizedHostname = normalizeHostname(hostname);
  const normalizedSite = normalizeHostname(site);
  if (!normalizedHostname || !normalizedSite) return false;
  return normalizedHostname === normalizedSite || normalizedHostname.endsWith(`.${normalizedSite}`);
}

export function isSiteEnabled(settings: UserSettings, hostname: string): boolean {
  if (!settings.enabled) return false;
  return !settings.disabledSites.some((site) => hostnameMatchesSite(hostname, site));
}
