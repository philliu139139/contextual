import { getSettings, saveSettings } from '../core/settings';
import { SyncApiError, createSyncApi, type AuthResponse, type SyncApi } from '../core/sync/api';
import { getGoogleIdToken, isGoogleConfigured } from '../core/sync/googleAuth';
import {
  chromeLocalStorage,
  clearStoredSession,
  getDeviceName,
  getOrCreateDeviceId,
  getStoredSession,
  resolveBackendUrl,
  saveDevBackendUrl,
  saveStoredSession,
  type LocalStorageLike,
  type StoredSession
} from '../core/sync/session';
import { readSyncStatus, runSync, writeSyncStatus, type SyncResult } from '../core/sync/sync';
import { WordbookRepository } from '../core/wordbook/repository';

const AUTO_SYNC_ALARM = 'zh-ext-sync-auto';
const DEBOUNCE_ALARM = 'zh-ext-sync-debounce';
const SYNC_INTERVAL_MINUTES = 15;
const SYNC_DEBOUNCE_MINUTES = 30 / 60;

export interface SyncServiceDeps {
  storage?: LocalStorageLike;
  repository?: WordbookRepository;
  apiFactory?: (baseUrl: string) => SyncApi;
  googleToken?: () => Promise<string>;
}

export class SyncService {
  private readonly storage: LocalStorageLike | null;
  private readonly repository: WordbookRepository;
  private readonly apiFactory: (baseUrl: string) => SyncApi;
  private readonly googleToken: () => Promise<string>;
  private running: Promise<SyncResult | null> | null = null;

  constructor(deps: SyncServiceDeps = {}) {
    this.storage = deps.storage ?? chromeLocalStorage();
    this.repository = deps.repository ?? new WordbookRepository();
    this.apiFactory = deps.apiFactory ?? ((baseUrl) => createSyncApi(baseUrl));
    this.googleToken = deps.googleToken ?? (() => getGoogleIdToken());
  }

  private requireStorage(): LocalStorageLike {
    if (!this.storage) throw new Error('storage_unavailable');
    return this.storage;
  }

  async backendUrl(): Promise<string | null> {
    return resolveBackendUrl(this.storage);
  }

  async status() {
    if (!this.storage) {
      return { state: 'unavailable' as const, lastSyncedAt: null, lastError: null };
    }
    const baseUrl = await resolveBackendUrl(this.storage);
    if (!baseUrl) {
      return { state: 'unavailable' as const, lastSyncedAt: null, lastError: null };
    }
    const session = await getStoredSession(this.storage);
    if (!session) {
      const stored = await readSyncStatus(this.storage);
      if (stored.state === 'reauth_required') return stored;
      return { state: 'signed_out' as const, lastSyncedAt: null, lastError: null };
    }
    return readSyncStatus(this.storage);
  }

  async session(): Promise<StoredSession | null> {
    return getStoredSession(this.storage);
  }

  async startEmail(email: string) {
    const baseUrl = await this.backendUrl();
    if (!baseUrl) throw new SyncApiError(0, 'backend_unavailable', 'Sync backend is not configured.');
    return this.apiFactory(baseUrl).startEmail(email);
  }

  async verifyEmail(email: string, code: string) {
    return this.authenticate((api, deviceId) =>
      api.verifyEmail({ email, code, deviceId, deviceName: getDeviceName() })
    );
  }

  async verifyGoogle() {
    return this.authenticate(async (api, deviceId) =>
      api.verifyGoogle({
        idToken: await this.googleToken(),
        deviceId,
        deviceName: getDeviceName()
      })
    );
  }

  private async authenticate(
    call: (api: SyncApi, deviceId: string) => Promise<AuthResponse>
  ) {
    const storage = this.requireStorage();
    const baseUrl = await this.backendUrl();
    if (!baseUrl) throw new SyncApiError(0, 'backend_unavailable', 'Sync backend is not configured.');
    const deviceId = await getOrCreateDeviceId(storage);
    const response = await call(this.apiFactory(baseUrl), deviceId);
    const session: StoredSession = {
      ...response,
      deviceId,
      deviceName: getDeviceName()
    };
    await saveStoredSession(session, storage);
    await storage.set({ syncFirstLoginDone: false });
    await saveSettings({ syncEnabled: true });
    await writeSyncStatus(storage, { state: 'idle', lastSyncedAt: null, lastError: null });
    await this.ensureAlarms();
    await this.syncNow();
    return session;
  }

  async logout(): Promise<void> {
    const storage = this.requireStorage();
    const session = await getStoredSession(storage);
    const baseUrl = await resolveBackendUrl(storage);
    if (session && baseUrl) {
      try {
        await this.apiFactory(baseUrl).logout(session.token);
      } catch {
        // Local logout must work offline.
      }
    }
    await clearStoredSession(storage);
    await storage.remove(['syncFirstLoginDone', 'syncCursor']);
    await writeSyncStatus(storage, { state: 'signed_out', lastSyncedAt: null, lastError: null });
  }

  async deleteCloudData(): Promise<void> {
    const storage = this.requireStorage();
    const session = await getStoredSession(storage);
    const baseUrl = await resolveBackendUrl(storage);
    if (!session || !baseUrl) {
      throw new SyncApiError(0, 'not_signed_in', 'Sign in before deleting cloud data.');
    }
    await this.apiFactory(baseUrl).deleteAccount(session.token);
    await clearStoredSession(storage);
    await storage.remove(['syncFirstLoginDone', 'syncCursor']);
    await writeSyncStatus(storage, { state: 'signed_out', lastSyncedAt: null, lastError: null });
  }

  async syncNow(): Promise<SyncResult | null> {
    if (this.running) return this.running;
    const storage = this.requireStorage();
    const settings = await getSettings();
    const baseUrl = await resolveBackendUrl(storage);
    if (!baseUrl) {
      await writeSyncStatus(storage, {
        state: 'unavailable',
        lastSyncedAt: null,
        lastError: null
      });
      return null;
    }
    const session = await getStoredSession(storage);
    if (!session) {
      await writeSyncStatus(storage, {
        state: 'signed_out',
        lastSyncedAt: null,
        lastError: null
      });
      return null;
    }
    if (!settings.syncEnabled) return null;

    const api = this.apiFactory(baseUrl);
    const previous = await readSyncStatus(storage);
    await writeSyncStatus(storage, { ...previous, state: 'syncing', lastError: null });
    this.running = runSync(
      {
        api,
        repository: this.repository,
        session,
        sourceUrlEnabled: settings.syncSourceUrl,
        storage
      },
      storage
    ).then(async (result) => {
      if (!result.pushComplete) {
        await this.scheduleDebouncedSync();
      }
      return result;
    }).finally(() => {
      this.running = null;
    });
    return this.running;
  }

  async ensureAlarms(): Promise<void> {
    const storage = this.requireStorage();
    const session = await getStoredSession(storage);
    const settings = await getSettings();
    if (!session || !settings.syncEnabled || !settings.syncAutoEnabled) {
      await new Promise<void>((resolve) => {
        chrome.alarms.clear(AUTO_SYNC_ALARM, () => {
          chrome.alarms.clear(DEBOUNCE_ALARM, () => resolve());
        });
      });
      return;
    }
    await new Promise<void>((resolve) => {
      chrome.alarms.create(AUTO_SYNC_ALARM, { periodInMinutes: SYNC_INTERVAL_MINUTES });
      resolve();
    });
  }

  async scheduleDebouncedSync(): Promise<void> {
    const storage = this.requireStorage();
    const session = await getStoredSession(storage);
    const settings = await getSettings();
    if (!session || !settings.syncEnabled) return;
    await new Promise<void>((resolve) => {
      chrome.alarms.create(DEBOUNCE_ALARM, { delayInMinutes: SYNC_DEBOUNCE_MINUTES });
      resolve();
    });
  }

  async handleAlarm(name: string): Promise<void> {
    if (name === AUTO_SYNC_ALARM || name === DEBOUNCE_ALARM) {
      const result = await this.syncNow();
      if (result?.status.state === 'reauth_required') {
        chrome.runtime.sendMessage({ type: 'SYNC_REAUTH_REQUIRED' }, () => {
          void chrome.runtime.lastError;
        });
      }
    }
  }

  async saveDevBackendUrl(value: string): Promise<void> {
    await saveDevBackendUrl(value, this.storage);
  }

  googleConfigured(): boolean {
    return isGoogleConfigured();
  }
}
