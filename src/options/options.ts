import { resolveUiLanguage, t } from '../core/i18n';
import {
  getSettings,
  normalizeHostname,
  onSettingsChanged,
  saveSettings,
  type UserSettings
} from '../core/settings';
import { toCsv, parseCsv, fromCsvRows } from '../core/wordbook/csv';
import { toAnkiTsv } from '../core/wordbook/anki';
import { WordbookRepository } from '../core/wordbook/repository';
import type { WordEntry } from '../core/wordbook/schema';
import { DEV_TOOLS_ENABLED, TTS_ALLOW_DEV_ONLY } from '../config/flags';
import { syncStatusText } from '../core/sync/status';
import type { SyncStatus } from '../core/sync/sync';

let settings: UserSettings;
const repository = new WordbookRepository();

interface SyncUiStatus {
  backendAvailable: boolean;
  backendUrl: string | null;
  googleConfigured: boolean;
  session: { email: string; deviceId: string } | null;
  status: SyncStatus;
}

function sendRuntimeMessage<T>(message: Record<string, unknown>): Promise<T> {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(message, (response) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      if (response?.error) {
        const error = new Error(response.error.message || 'Sync request failed');
        (error as Error & { code?: string }).code = response.error.code;
        reject(error);
        return;
      }
      resolve(response as T);
    });
  });
}

function formatMessage(key: string, replacements: Record<string, string | number>): string {
  return Object.entries(replacements).reduce(
    (message, [name, value]) => message.replaceAll(`{${name}}`, String(value)),
    t(key, resolveUiLanguage(settings.uiLang))
  );
}

function downloadText(content: string, filename: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

export async function exportWordbookCsv(): Promise<string> {
  const entries = await repository.exportAll();
  const csv = toCsv(entries);
  downloadText(csv, 'zh-ext-wordbook.csv', 'text/csv;charset=utf-8');
  return csv;
}

async function exportWordbookAnki(): Promise<void> {
  const entries = await repository.list();
  downloadText(
    toAnkiTsv(entries, { useTraditional: settings.displayMode === 'traditional' }),
    'zh-ext-anki.txt',
    'text/plain;charset=utf-8'
  );
}

function showImportResult(imported: number, skipped: number, errors: Array<{ line: number; reason: string }>): void {
  const result = document.getElementById('importResult') as HTMLElement;
  const errorList = document.getElementById('importErrors') as HTMLElement;
  result.textContent = formatMessage('importResult', { imported, skipped });
  errorList.replaceChildren();
  if (errors.length === 0) {
    const item = document.createElement('li');
    item.textContent = t('importNoErrors', resolveUiLanguage(settings.uiLang));
    errorList.appendChild(item);
    return;
  }
  for (const error of errors) {
    const item = document.createElement('li');
    item.textContent = `${error.line}: ${error.reason}`;
    errorList.appendChild(item);
  }
}

async function importWordbookCsv(file: File): Promise<void> {
  const parsed = fromCsvRows(parseCsv(await file.text()));
  const result = await repository.importMany(parsed.entries, { mode: 'skip-duplicates' });
  showImportResult(result.imported, result.skipped, parsed.errors);
  chrome.runtime.sendMessage({ type: 'WORDBOOK_CHANGED' }, () => {
    void chrome.runtime.lastError;
  });
}

function renderText() {
  const lang = resolveUiLanguage(settings.uiLang);
  document.documentElement.lang = lang;
  document.querySelectorAll<HTMLElement>('[data-i18n]').forEach((element) => {
    const key = element.dataset.i18n;
    if (key) element.textContent = t(key, lang);
  });
  document.title = t('settingsTitle', lang);
}

function requestNotificationPermission(): Promise<boolean> {
  return new Promise((resolve) => {
    chrome.permissions.request({ permissions: ['notifications'] }, (granted) => {
      void chrome.runtime.lastError;
      resolve(Boolean(granted));
    });
  });
}

function removeNotificationPermission(): Promise<boolean> {
  return new Promise((resolve) => {
    chrome.permissions.remove({ permissions: ['notifications'] }, (removed) => {
      void chrome.runtime.lastError;
      resolve(Boolean(removed));
    });
  });
}

function renderDisabledSites(sites: string[], removeLabel: string) {
  const disabledSitesList = document.getElementById('disabledSitesList') as HTMLElement;
  disabledSitesList.innerHTML = '';
  sites.forEach((site) => {
    const div = document.createElement('div');
    div.style.display = 'flex';
    div.style.justifyContent = 'space-between';
    div.style.marginBottom = '4px';
    const siteName = document.createElement('span');
    siteName.textContent = site;
    const removeButton = document.createElement('button');
    removeButton.textContent = removeLabel;
    removeButton.addEventListener('click', async () => {
      const updated = sites.filter((item) => item !== site);
      settings = { ...settings, disabledSites: updated };
      await saveSettings({ disabledSites: updated });
    });
    div.append(siteName, removeButton);
    disabledSitesList.appendChild(div);
  });
}

async function init() {
  settings = await getSettings();

  const uiLang = document.getElementById('uiLang') as HTMLSelectElement;
  const triggerMode = document.getElementById('triggerMode') as HTMLSelectElement;
  const hoverDelay = document.getElementById('hoverDelay') as HTMLInputElement;
  const displayMode = document.getElementById('displayMode') as HTMLSelectElement;
  const phoneticType = document.getElementById('phoneticType') as HTMLSelectElement;
  const toneColors = document.getElementById('toneColors') as HTMLInputElement;
  const subtitleLookupEnabled = document.getElementById(
    'subtitleLookupEnabled'
  ) as HTMLInputElement;
  const subtitlePauseOnHover = document.getElementById('subtitlePauseOnHover') as HTMLInputElement;
  const reviewNotificationsEnabled = document.getElementById(
    'reviewNotificationsEnabled'
  ) as HTMLInputElement;
  const quietHoursStart = document.getElementById('quietHoursStart') as HTMLInputElement;
  const quietHoursEnd = document.getElementById('quietHoursEnd') as HTMLInputElement;
  const reviewFrontMode = document.getElementById('reviewFrontMode') as HTMLSelectElement;
  const reviewPermissionStatus = document.getElementById(
    'reviewPermissionStatus'
  ) as HTMLElement;
  const disabledSitesList = document.getElementById('disabledSitesList') as HTMLElement;
  const newDisabledSite = document.getElementById('newDisabledSite') as HTMLInputElement;
  const addSiteBtn = document.getElementById('addSite');
  const exportCsvBtn = document.getElementById('exportCsv');
  const exportAnkiBtn = document.getElementById('exportAnki');
  const importCsvInput = document.getElementById('importCsv') as HTMLInputElement;
  const syncUnavailable = document.getElementById('syncUnavailable') as HTMLElement;
  const syncSignedOut = document.getElementById('syncSignedOut') as HTMLElement;
  const syncSignedIn = document.getElementById('syncSignedIn') as HTMLElement;
  const syncEmail = document.getElementById('syncEmail') as HTMLInputElement;
  const syncSendCode = document.getElementById('syncSendCode') as HTMLButtonElement;
  const syncCodeStep = document.getElementById('syncCodeStep') as HTMLElement;
  const syncCode = document.getElementById('syncCode') as HTMLInputElement;
  const syncVerifyCode = document.getElementById('syncVerifyCode') as HTMLButtonElement;
  const syncEmailStatus = document.getElementById('syncEmailStatus') as HTMLElement;
  const syncGoogle = document.getElementById('syncGoogle') as HTMLButtonElement;
  const syncGoogleStatus = document.getElementById('syncGoogleStatus') as HTMLElement;
  const syncAccountEmail = document.getElementById('syncAccountEmail') as HTMLElement;
  const syncLastSync = document.getElementById('syncLastSync') as HTMLElement;
  const syncAutoEnabled = document.getElementById('syncAutoEnabled') as HTMLInputElement;
  const syncSourceUrl = document.getElementById('syncSourceUrl') as HTMLInputElement;
  const syncNowButton = document.getElementById('syncNow') as HTMLButtonElement;
  const syncLogoutButton = document.getElementById('syncLogout') as HTMLButtonElement;
  const syncDeleteCloud = document.getElementById('syncDeleteCloud') as HTMLButtonElement;
  const syncStatus = document.getElementById('syncStatus') as HTMLElement;
  const devToolsSection = document.getElementById('devToolsSection') as HTMLElement;
  const devBackendUrl = document.getElementById('devBackendUrl') as HTMLInputElement;
  const devBackendSave = document.getElementById('devBackendSave') as HTMLButtonElement;
  const devBackendStatus = document.getElementById('devBackendStatus') as HTMLElement;
  let currentSync: SyncUiStatus | null = null;

  (window as unknown as { exportWordbookCsv?: () => Promise<string> }).exportWordbookCsv = exportWordbookCsv;

  uiLang.value = settings.uiLang;
  triggerMode.value = settings.triggerMode;
  hoverDelay.value = String(settings.hoverDelay);
  displayMode.value = settings.displayMode;
  phoneticType.value = settings.phoneticType;
  toneColors.checked = settings.toneColors;
  subtitleLookupEnabled.checked = settings.subtitleLookupEnabled;
  subtitlePauseOnHover.checked = settings.subtitlePauseOnHover;
  reviewNotificationsEnabled.checked = settings.reviewNotificationsEnabled;
  quietHoursStart.value = settings.quietHoursStart;
  quietHoursEnd.value = settings.quietHoursEnd;
  reviewFrontMode.value = settings.reviewFrontMode;
  syncAutoEnabled.checked = settings.syncAutoEnabled;
  syncSourceUrl.checked = settings.syncSourceUrl;
  devToolsSection.hidden = !(TTS_ALLOW_DEV_ONLY || DEV_TOOLS_ENABLED);

  renderText();
  renderDisabledSites(settings.disabledSites, t('removeSite', resolveUiLanguage(settings.uiLang)));
  onSettingsChanged((nextSettings) => {
    settings = nextSettings;
    uiLang.value = settings.uiLang;
    renderText();
    renderDisabledSites(settings.disabledSites, t('removeSite', resolveUiLanguage(settings.uiLang)));
  });

  const lang = () => resolveUiLanguage(settings.uiLang);
  const showSyncError = (error: unknown, target = syncEmailStatus) => {
    const code = (error as Error & { code?: string })?.code;
    const key =
      code === 'google_not_configured'
        ? 'syncGoogleNotConfigured'
        : code === 'rate_limited'
          ? 'syncRateLimited'
          : code === 'invalid_code'
            ? 'syncInvalidCode'
            : code === 'code_expired'
              ? 'syncCodeExpired'
              : code === 'too_many_attempts'
                ? 'syncTooManyAttempts'
                : code === 'backend_unavailable'
                  ? 'syncUnavailable'
                  : 'syncRequestFailed';
    target.textContent = t(key, lang());
  };
  const renderSync = (state: SyncUiStatus) => {
    currentSync = state;
    const signedIn = Boolean(state.session);
    syncUnavailable.hidden = state.backendAvailable;
    syncSignedOut.hidden = !state.backendAvailable || signedIn;
    syncSignedIn.hidden = !signedIn;
    if (state.session) syncAccountEmail.textContent = state.session.email;
    syncGoogle.disabled = !state.googleConfigured;
    syncGoogleStatus.hidden = state.googleConfigured;
    const statusText = syncStatusText(state.status, lang());
    syncStatus.textContent = statusText;
    syncLastSync.textContent = state.status.lastSyncedAt
      ? t('syncLastSynced', lang()).replace(
          '{time}',
          new Date(state.status.lastSyncedAt).toLocaleString()
        )
      : '';
  };
  const refreshSync = async () => {
    try {
      renderSync(await sendRuntimeMessage<SyncUiStatus>({ type: 'SYNC_STATUS' }));
    } catch {
      syncUnavailable.hidden = false;
      syncSignedOut.hidden = true;
      syncSignedIn.hidden = true;
    }
  };

  syncSendCode.addEventListener('click', async () => {
    const email = syncEmail.value.trim();
    if (!email) {
      syncEmailStatus.textContent = t('syncEmailRequired', lang());
      return;
    }
    const backendUrl = currentSync?.backendUrl;
    if (backendUrl) {
      const granted = await new Promise<boolean>((resolve) => {
        chrome.permissions.request({ origins: [`${new URL(backendUrl).origin}/*`] }, (granted) => {
          void chrome.runtime.lastError;
          resolve(Boolean(granted));
        });
      });
      if (!granted) {
        syncEmailStatus.textContent = t('syncPermissionDenied', lang());
        return;
      }
    }
    syncSendCode.disabled = true;
    syncEmailStatus.textContent = t('syncSendingCode', lang());
    try {
      await sendRuntimeMessage({ type: 'SYNC_START_EMAIL', email });
      syncCodeStep.hidden = false;
      syncEmailStatus.textContent = t('syncCodeSent', lang());
      syncCode.focus();
    } catch (error) {
      showSyncError(error);
    } finally {
      syncSendCode.disabled = false;
    }
  });
  syncVerifyCode.addEventListener('click', async () => {
    const email = syncEmail.value.trim();
    const code = syncCode.value.trim();
    if (!/^\d{6}$/.test(code)) {
      syncEmailStatus.textContent = t('syncCodeRequired', lang());
      return;
    }
    syncVerifyCode.disabled = true;
    try {
      await sendRuntimeMessage({ type: 'SYNC_VERIFY_EMAIL', email, code });
      syncCode.value = '';
      await refreshSync();
    } catch (error) {
      showSyncError(error);
    } finally {
      syncVerifyCode.disabled = false;
    }
  });
  syncGoogle.addEventListener('click', async () => {
    if (!currentSync?.googleConfigured) return;
    const backendUrl = currentSync?.backendUrl;
    if (backendUrl) {
      const granted = await new Promise<boolean>((resolve) => {
        chrome.permissions.request(
          {
            origins: [`${new URL(backendUrl).origin}/*`],
            permissions: ['identity']
          },
          (granted) => {
            void chrome.runtime.lastError;
            resolve(Boolean(granted));
          }
        );
      });
      if (!granted) {
        syncEmailStatus.textContent = t('syncPermissionDenied', lang());
        return;
      }
    }
    syncGoogle.disabled = true;
    try {
      await sendRuntimeMessage({ type: 'SYNC_VERIFY_GOOGLE' });
      await refreshSync();
    } catch (error) {
      showSyncError(error, syncEmailStatus);
    } finally {
      syncGoogle.disabled = !currentSync?.googleConfigured;
    }
  });
  syncNowButton.addEventListener('click', async () => {
    syncNowButton.disabled = true;
    syncStatus.textContent = t('syncInProgress', lang());
    try {
      const result = await sendRuntimeMessage<{ status?: SyncStatus } | null>({ type: 'SYNC_NOW' });
      if (result?.status && currentSync) {
        renderSync({ ...currentSync, status: result.status });
      }
      await refreshSync();
    } catch (error) {
      showSyncError(error, syncStatus);
    } finally {
      syncNowButton.disabled = false;
    }
  });
  syncLogoutButton.addEventListener('click', async () => {
    try {
      await sendRuntimeMessage({ type: 'SYNC_LOGOUT' });
      await refreshSync();
    } catch (error) {
      showSyncError(error, syncStatus);
    }
  });
  syncDeleteCloud.addEventListener('click', async () => {
    if (!window.confirm(t('syncDeleteCloudConfirm', lang()))) return;
    try {
      await sendRuntimeMessage({ type: 'SYNC_DELETE_ACCOUNT' });
      await refreshSync();
      syncStatus.textContent = t('syncDeleteCloudDone', lang());
    } catch (error) {
      showSyncError(error, syncStatus);
    }
  });
  devBackendSave.addEventListener('click', async () => {
    try {
      await sendRuntimeMessage({ type: 'SYNC_SET_DEV_BACKEND', url: devBackendUrl.value });
      devBackendStatus.textContent = t('devBackendSaved', lang());
      await refreshSync();
    } catch (error) {
      showSyncError(error, devBackendStatus);
    }
  });

  const update = async () => {
    settings = {
      ...settings,
      uiLang: uiLang.value as UserSettings['uiLang'],
      triggerMode: triggerMode.value as UserSettings['triggerMode'],
      hoverDelay: Number(hoverDelay.value),
      displayMode: displayMode.value as UserSettings['displayMode'],
      phoneticType: phoneticType.value as UserSettings['phoneticType'],
      toneColors: toneColors.checked
    };
    await saveSettings({
      uiLang: settings.uiLang,
      triggerMode: settings.triggerMode,
      hoverDelay: settings.hoverDelay,
      displayMode: settings.displayMode,
      phoneticType: settings.phoneticType,
      toneColors: toneColors.checked
    });
    renderText();
  };

  const updateSyncSettings = async () => {
    settings = {
      ...settings,
      syncEnabled: true,
      syncAutoEnabled: syncAutoEnabled.checked,
      syncSourceUrl: syncSourceUrl.checked
    };
    await saveSettings({
      syncEnabled: true,
      syncAutoEnabled: settings.syncAutoEnabled,
      syncSourceUrl: settings.syncSourceUrl
    });
    await sendRuntimeMessage({ type: 'SYNC_REFRESH_ALARMS' });
  };
  syncAutoEnabled.addEventListener('change', () => void updateSyncSettings());
  syncSourceUrl.addEventListener('change', () => void updateSyncSettings());

  uiLang.addEventListener('change', update);
  triggerMode.addEventListener('change', update);
  hoverDelay.addEventListener('change', update);
  displayMode.addEventListener('change', update);
  phoneticType.addEventListener('change', update);
  toneColors.addEventListener('change', update);
  const updateSubtitleSettings = () => {
    settings = {
      ...settings,
      subtitleLookupEnabled: subtitleLookupEnabled.checked,
      subtitlePauseOnHover: subtitlePauseOnHover.checked
    };
    void saveSettings({
      subtitleLookupEnabled: subtitleLookupEnabled.checked,
      subtitlePauseOnHover: subtitlePauseOnHover.checked
    });
  };
  subtitleLookupEnabled.addEventListener('change', updateSubtitleSettings);
  subtitlePauseOnHover.addEventListener('change', updateSubtitleSettings);
  reviewNotificationsEnabled.addEventListener('change', () => {
    // Permission requests must happen directly in the user gesture callback.
    if (reviewNotificationsEnabled.checked) {
      chrome.permissions.request({ permissions: ['notifications'] }, (granted) => {
        void chrome.runtime.lastError;
        if (!granted) {
          reviewNotificationsEnabled.checked = false;
          settings = { ...settings, reviewNotificationsEnabled: false };
          void saveSettings({ reviewNotificationsEnabled: false });
          reviewPermissionStatus.textContent = t(
            'notificationPermissionDenied',
            resolveUiLanguage(settings.uiLang)
          );
          return;
        }
        reviewPermissionStatus.textContent = '';
        settings = { ...settings, reviewNotificationsEnabled: true };
        void saveSettings({ reviewNotificationsEnabled: true });
      });
      return;
    }

    reviewPermissionStatus.textContent = '';
    settings = { ...settings, reviewNotificationsEnabled: false };
    void saveSettings({ reviewNotificationsEnabled: false }).then(() => {
      chrome.permissions.remove({ permissions: ['notifications'] }, () => {
        void chrome.runtime.lastError;
      });
    });
  });
  const updateReminderSettings = () => {
    const nextStart = quietHoursStart.value || '22:00';
    const nextEnd = quietHoursEnd.value || '08:00';
    settings = {
      ...settings,
      quietHoursStart: nextStart,
      quietHoursEnd: nextEnd,
      reviewFrontMode: reviewFrontMode.value as UserSettings['reviewFrontMode']
    };
    void saveSettings({
      quietHoursStart: nextStart,
      quietHoursEnd: nextEnd,
      reviewFrontMode: settings.reviewFrontMode
    });
  };
  quietHoursStart.addEventListener('change', updateReminderSettings);
  quietHoursEnd.addEventListener('change', updateReminderSettings);
  reviewFrontMode.addEventListener('change', updateReminderSettings);
  exportCsvBtn?.addEventListener('click', () => void exportWordbookCsv());
  exportAnkiBtn?.addEventListener('click', () => void exportWordbookAnki());
  importCsvInput?.addEventListener('change', () => {
    const file = importCsvInput.files?.[0];
    if (file) void importWordbookCsv(file);
  });

  addSiteBtn?.addEventListener('click', async () => {
    const val = normalizeHostname(newDisabledSite.value);
    if (val && !settings.disabledSites.includes(val)) {
      const updated = [...settings.disabledSites, val];
      settings = { ...settings, disabledSites: updated };
      await saveSettings({ disabledSites: updated });
      newDisabledSite.value = '';
    }
  });
  void refreshSync();
}

init();

chrome.runtime.onMessage.addListener((message) => {
  if (message?.type === 'SYNC_REAUTH_REQUIRED') {
    void initSyncStatusRefresh();
  }
});

async function initSyncStatusRefresh(): Promise<void> {
  try {
    const state = await sendRuntimeMessage<SyncUiStatus>({ type: 'SYNC_STATUS' });
    const signedIn = document.getElementById('syncSignedIn') as HTMLElement;
    const status = document.getElementById('syncStatus') as HTMLElement;
    if (signedIn && status) {
      status.textContent = syncStatusText(state.status, resolveUiLanguage(settings.uiLang));
    }
  } catch {
    // The options page can be closed while a background sync finishes.
  }
}
