import { BACKEND_URL, DEV_TOOLS_ENABLED, TTS_ALLOW_DEV_ONLY } from '../../config/flags';
import { normalizeBaseUrl } from './api';

export interface LocalStorageLike {
  get(keys: string[]): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(keys: string[]): Promise<void>;
}

export interface StoredSession {
  token: string;
  expiresAt: string | number;
  user: { id: string; email: string };
  deviceId: string;
  deviceName: string;
}

const SESSION_KEY = 'syncSession';
const DEVICE_ID_KEY = 'syncDeviceId';
const DEV_BACKEND_KEY = 'devBackendUrl';

export function chromeLocalStorage(): LocalStorageLike | null {
  if (typeof chrome === 'undefined' || !chrome.storage?.local) return null;
  return {
    get: (keys) =>
      new Promise((resolve) => {
        chrome.storage.local.get(keys, (items) => {
          void chrome.runtime.lastError;
          resolve(items);
        });
      }),
    set: (items) =>
      new Promise((resolve) => {
        chrome.storage.local.set(items, () => resolve());
      }),
    remove: (keys) =>
      new Promise((resolve) => {
        chrome.storage.local.remove(keys, () => resolve());
      })
  };
}

export function createMemoryStorage(initial: Record<string, unknown> = {}): LocalStorageLike {
  const values = new Map(Object.entries(initial));
  return {
    async get(keys) {
      return Object.fromEntries(keys.filter((key) => values.has(key)).map((key) => [key, values.get(key)]));
    },
    async set(items) {
      for (const [key, value] of Object.entries(items)) values.set(key, value);
    },
    async remove(keys) {
      for (const key of keys) values.delete(key);
    }
  };
}

export async function getStoredSession(
  storage: LocalStorageLike | null = chromeLocalStorage()
): Promise<StoredSession | null> {
  if (!storage) return null;
  const values = await storage.get([SESSION_KEY]);
  const session = values[SESSION_KEY] as StoredSession | undefined;
  return session?.token && session.user?.email ? session : null;
}

export async function saveStoredSession(
  session: StoredSession,
  storage: LocalStorageLike | null = chromeLocalStorage()
): Promise<void> {
  if (!storage) return;
  await storage.set({ [SESSION_KEY]: session });
}

export async function clearStoredSession(
  storage: LocalStorageLike | null = chromeLocalStorage()
): Promise<void> {
  if (!storage) return;
  await storage.remove([SESSION_KEY]);
}

export async function getOrCreateDeviceId(
  storage: LocalStorageLike | null = chromeLocalStorage()
): Promise<string> {
  if (storage) {
    const values = await storage.get([DEVICE_ID_KEY]);
    const existing = values[DEVICE_ID_KEY];
    if (typeof existing === 'string' && existing) return existing;
  }
  const deviceId = crypto.randomUUID();
  if (storage) await storage.set({ [DEVICE_ID_KEY]: deviceId });
  return deviceId;
}

export function getDeviceName(): string {
  if (typeof navigator !== 'undefined' && navigator.userAgent) {
    return navigator.userAgent.includes('Mac') ? 'Chrome on macOS' : 'Chrome extension';
  }
  return 'Chrome extension';
}

export async function resolveBackendUrl(
  storage: LocalStorageLike | null = chromeLocalStorage()
): Promise<string | null> {
  const devToolsEnabled = TTS_ALLOW_DEV_ONLY || DEV_TOOLS_ENABLED;
  if (storage && devToolsEnabled) {
    const values = await storage.get([DEV_BACKEND_KEY]);
    const devUrl = values[DEV_BACKEND_KEY];
    if (typeof devUrl === 'string' && /^https?:\/\//i.test(devUrl.trim())) {
      return normalizeBaseUrl(devUrl);
    }
  }
  return BACKEND_URL ? normalizeBaseUrl(BACKEND_URL) : null;
}

export async function saveDevBackendUrl(
  value: string,
  storage: LocalStorageLike | null = chromeLocalStorage()
): Promise<void> {
  if (!storage) return;
  await storage.set({ [DEV_BACKEND_KEY]: value.trim() });
}

export async function getDevBackendUrl(
  storage: LocalStorageLike | null = chromeLocalStorage()
): Promise<string> {
  if (!storage) return '';
  const values = await storage.get([DEV_BACKEND_KEY]);
  return typeof values[DEV_BACKEND_KEY] === 'string' ? (values[DEV_BACKEND_KEY] as string) : '';
}
