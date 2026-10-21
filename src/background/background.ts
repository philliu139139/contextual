import { Dictionary } from '../core/segment';
import { pinyinToToneMarks, pinyinToZhuyin } from '../core/phonetic';
import { handleWordbookMessage, type WordbookMessage } from '../core/wordbook/messages';
import { WordbookRepository } from '../core/wordbook/repository';
import type { Grade } from '../core/review/schedule';
import { formatBadge, shouldNotify } from '../core/review/reminders';
import { getSettings, saveSettings } from '../core/settings';
import { resolveUiLanguage, t } from '../core/i18n';
import { SyncService } from './sync-service';

let dictInstance: Dictionary | null = null;
let dictLoading: Promise<Dictionary> | null = null;
const wordbookRepository = new WordbookRepository();
const syncService = new SyncService({ repository: wordbookRepository });
const REVIEW_CHECK_ALARM = 'zh-ext-review-check';
const REVIEW_NEXT_ALARM = 'zh-ext-review-next';
const REVIEW_NOTIFICATION_ID = 'zh-ext-review-due';
const LAST_NOTIFIED_KEY = 'reviewLastNotifiedAt';
const BADGE_COLOR = '#B4533C';
const BADGE_CHECK_PERIOD_MINUTES = 5;
const WORDBOOK_MESSAGE_TYPES = new Set([
  'WORDBOOK_ADD',
  'WORDBOOK_HAS',
  'WORDBOOK_LIST',
  'WORDBOOK_GET',
  'WORDBOOK_UPDATE',
  'WORDBOOK_DELETE',
  'WORDBOOK_RESTORE',
  'WORDBOOK_COUNT'
]);
const WORDBOOK_MUTATIONS = new Set([
  'WORDBOOK_ADD',
  'WORDBOOK_UPDATE',
  'WORDBOOK_DELETE',
  'WORDBOOK_RESTORE'
]);

function hasNotificationPermission(): Promise<boolean> {
  return new Promise((resolve) => {
    if (!chrome.permissions?.contains) {
      resolve(false);
      return;
    }
    chrome.permissions.contains({ permissions: ['notifications'] }, (granted) => {
      void chrome.runtime.lastError;
      resolve(Boolean(granted));
    });
  });
}

function updateBadge(due: number): void {
  chrome.action.setBadgeBackgroundColor({ color: BADGE_COLOR }, () => {
    void chrome.runtime.lastError;
  });
  chrome.action.setBadgeText({ text: formatBadge(due) }, () => {
    void chrome.runtime.lastError;
  });
}

function ensurePeriodicAlarm(): void {
  chrome.alarms.get(REVIEW_CHECK_ALARM, (alarm) => {
    void chrome.runtime.lastError;
    if (!alarm) {
      chrome.alarms.create(REVIEW_CHECK_ALARM, {
        periodInMinutes: BADGE_CHECK_PERIOD_MINUTES
      });
    }
  });
}

function scheduleNextReviewAlarm(nextDueAt: number | null): void {
  if (nextDueAt === null) {
    chrome.alarms.clear(REVIEW_NEXT_ALARM, () => {
      void chrome.runtime.lastError;
    });
    return;
  }
  chrome.alarms.create(REVIEW_NEXT_ALARM, { when: Math.max(nextDueAt, Date.now() + 1000) });
}

function getLastNotifiedAt(): Promise<number | null> {
  return new Promise((resolve) => {
    chrome.storage.local.get([LAST_NOTIFIED_KEY], (items) => {
      void chrome.runtime.lastError;
      const value = items[LAST_NOTIFIED_KEY];
      resolve(typeof value === 'number' ? value : null);
    });
  });
}

function createReviewNotification(due: number, uiLang: string): Promise<boolean> {
  return new Promise((resolve) => {
    chrome.notifications.create(
      REVIEW_NOTIFICATION_ID,
      {
        type: 'basic',
        iconUrl: chrome.runtime.getURL('assets/icon128.png'),
        title: t('reviewNotificationTitle', resolveUiLanguage(uiLang)),
        message: t('reviewNotificationBody', resolveUiLanguage(uiLang)).replaceAll(
          '{count}',
          String(due)
        )
      },
      () => {
        const failed = Boolean(chrome.runtime.lastError);
        resolve(!failed);
      }
    );
  });
}

async function maybeNotify(
  now: Date,
  due: number,
  notificationsAllowed: boolean,
  settings: Awaited<ReturnType<typeof getSettings>>
): Promise<void> {
  if (!notificationsAllowed || !settings.reviewNotificationsEnabled) return;
  const lastNotifiedAt = await getLastNotifiedAt();
  if (!shouldNotify(now, lastNotifiedAt, due, settings)) return;

  const created = await createReviewNotification(due, settings.uiLang);
  if (created) {
    await new Promise<void>((resolve) => {
      chrome.storage.local.set({ [LAST_NOTIFIED_KEY]: now.getTime() }, () => resolve());
    });
  }
}

async function refreshReviewState(notify = false): Promise<{ due: number; nextDueAt: number | null }> {
  const now = new Date();
  const [due, nextDueAt] = await Promise.all([
    wordbookRepository.countDue(now.getTime()),
    wordbookRepository.nextDueAt(now.getTime())
  ]);
  updateBadge(due);
  scheduleNextReviewAlarm(nextDueAt);

  if (notify) {
    const settings = await getSettings();
    const notificationsAllowed = settings.reviewNotificationsEnabled
      ? await hasNotificationPermission()
      : false;
    await maybeNotify(now, due, notificationsAllowed, settings);
  }

  return { due, nextDueAt };
}

async function handleReviewAlarm(): Promise<void> {
  ensurePeriodicAlarm();
  await refreshReviewState(true);
}

async function disableRevokedNotificationSetting(): Promise<void> {
  const settings = await getSettings();
  if (!settings.reviewNotificationsEnabled) return;
  if (await hasNotificationPermission()) return;
  await saveSettings({ reviewNotificationsEnabled: false });
}

async function initializeReviewState(): Promise<void> {
  ensurePeriodicAlarm();
  await disableRevokedNotificationSetting();
  await refreshReviewState(false);
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === REVIEW_CHECK_ALARM || alarm.name === REVIEW_NEXT_ALARM) {
    void handleReviewAlarm();
    return;
  }
  void syncService.handleAlarm(alarm.name);
});

chrome.runtime.onInstalled.addListener(() => {
  void initializeReviewState();
  void syncService.ensureAlarms();
});

chrome.runtime.onStartup.addListener(() => {
  void initializeReviewState();
  void syncService.ensureAlarms();
});

function handleNotificationClick(notificationId: string): void {
  if (notificationId !== REVIEW_NOTIFICATION_ID) return;
  // sidePanel.open() requires a user gesture; a notification click does not grant one.
  // Focus the browser window instead and leave the due-count badge visible.
  chrome.windows.getLastFocused({ windowTypes: ['normal'] }, (window) => {
    void chrome.runtime.lastError;
    if (window?.id !== undefined) {
      chrome.windows.update(window.id, { focused: true }, () => {
        void chrome.runtime.lastError;
      });
    }
  });
}

// `notifications` is an optional permission: chrome.notifications is undefined until the user grants it.
// Touching it unguarded at top level would throw and abort the whole service worker.
let notificationClickRegistered = false;
function registerNotificationClickHandler(): void {
  if (notificationClickRegistered || !chrome.notifications?.onClicked) return;
  chrome.notifications.onClicked.addListener(handleNotificationClick);
  notificationClickRegistered = true;
}
registerNotificationClickHandler();
chrome.permissions.onAdded.addListener(() => registerNotificationClickHandler());

function broadcastWordbookChanged(): void {
  chrome.runtime.sendMessage({ type: 'WORDBOOK_CHANGED' }, () => {
    void chrome.runtime.lastError;
  });
  chrome.tabs.query({}, (tabs) => {
    for (const tab of tabs) {
      if (tab.id !== undefined) {
        chrome.tabs.sendMessage(tab.id, { type: 'WORDBOOK_CHANGED' }, () => {
          void chrome.runtime.lastError;
        });
      }
    }
  });
}

function requestSyncPermission(origin: string): Promise<boolean> {
  return new Promise((resolve) => {
    chrome.permissions.request({ origins: [`${origin}/*`] }, (granted) => {
      void chrome.runtime.lastError;
      resolve(Boolean(granted));
    });
  });
}

function requestIdentityPermission(): Promise<boolean> {
  return new Promise((resolve) => {
    chrome.permissions.request({ permissions: ['identity'] }, (granted) => {
      void chrome.runtime.lastError;
      resolve(Boolean(granted));
    });
  });
}

async function handleSyncMessage(message: any): Promise<any> {
  switch (message.type) {
    case 'SYNC_STATUS':
      {
        const session = await syncService.session();
        const backendUrl = await syncService.backendUrl();
        return {
          backendAvailable: Boolean(backendUrl),
          backendUrl,
          googleConfigured: syncService.googleConfigured(),
          session: session ? { email: session.user.email, deviceId: session.deviceId } : null,
          status: await syncService.status()
        };
      }
    case 'SYNC_REQUEST_PERMISSION': {
      const backend = await syncService.backendUrl();
      if (!backend) return { ok: false, error: 'backend_unavailable' };
      const origin = new URL(backend).origin;
      const hostGranted = await new Promise<boolean>((resolve) => {
        if (!chrome.permissions?.contains) {
          resolve(false);
          return;
        }
        chrome.permissions.contains({ origins: [`${origin}/*`] }, (granted) => {
          void chrome.runtime.lastError;
          resolve(Boolean(granted));
        });
      });
      const identityGranted = await new Promise<boolean>((resolve) => {
        if (!chrome.permissions?.contains) {
          resolve(false);
          return;
        }
        chrome.permissions.contains({ permissions: ['identity'] }, (granted) => {
          void chrome.runtime.lastError;
          resolve(Boolean(granted));
        });
      });
      return { ok: hostGranted, hostGranted, identityGranted };
    }
    case 'SYNC_START_EMAIL':
      return syncService.startEmail(String(message.email ?? ''));
    case 'SYNC_VERIFY_EMAIL':
      return syncService.verifyEmail(String(message.email ?? ''), String(message.code ?? ''));
    case 'SYNC_VERIFY_GOOGLE':
      return syncService.verifyGoogle();
    case 'SYNC_NOW':
      return syncService.syncNow();
    case 'SYNC_LOGOUT':
      await syncService.logout();
      return { ok: true };
    case 'SYNC_DELETE_ACCOUNT':
      await syncService.deleteCloudData();
      return { ok: true };
    case 'SYNC_SET_DEV_BACKEND':
      await syncService.saveDevBackendUrl(String(message.url ?? ''));
      return { ok: true };
    case 'SYNC_REFRESH_ALARMS':
      await syncService.ensureAlarms();
      return { ok: true };
    default:
      return undefined;
  }
}

async function getDictionary(): Promise<Dictionary> {
  if (dictInstance) return dictInstance;
  if (dictLoading) return dictLoading;

  dictLoading = (async () => {
    const url = chrome.runtime.getURL('dict/cedict.json');
    const resp = await fetch(url);
    const entries = await resp.json();
    const d = new Dictionary();
    d.loadEntries(entries);
    dictInstance = d;
    return d;
  })();

  return dictLoading;
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (typeof message?.type === 'string' && message.type.startsWith('SYNC_')) {
    handleSyncMessage(message)
      .then((result) => sendResponse(result))
      .catch((err) => {
        sendResponse({
          error: {
            code: err?.code ?? 'sync_error',
            message: err instanceof Error ? err.message : String(err)
          }
        });
      });
    return true;
  }

  if (message?.type === 'OPEN_SIDE_PANEL') {
    const tabId = sender.tab?.id;
    if (tabId === undefined) {
      sendResponse({ ok: false, error: 'No sender tab' });
      return false;
    }
    if (typeof message.focusWord === 'string') {
      void chrome.storage.session.set({ sidepanelFocusWord: message.focusWord });
    }
    chrome.sidePanel
      .open({ tabId })
      .then(() => sendResponse({ ok: true }))
      .catch((err) => {
        sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) });
      });
    return true;
  }

  if (message?.type === 'FOCUS_WORD') {
    chrome.storage.session
      .set({ sidepanelFocusWord: message.word })
      .then(() => sendResponse({ ok: true }))
      .catch((err) => {
        sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) });
      });
    return true;
  }

  if (message?.type === 'WORDBOOK_CHANGED') {
    broadcastWordbookChanged();
    void refreshReviewState(false);
    void syncService.scheduleDebouncedSync();
    sendResponse({ ok: true });
    return false;
  }

  if (message?.type === 'REVIEW_REFRESH_BADGE') {
    refreshReviewState(false)
      .then((result) => sendResponse({ ok: true, ...result }))
      .catch((err) => {
        sendResponse({ error: err instanceof Error ? err.message : String(err) });
      });
    return true;
  }

  if (message?.type === 'REVIEW_GRADE') {
    const { id, grade } = message as { id?: string; grade?: Grade };
    if (!id || !grade || !['forgot', 'fuzzy', 'remembered'].includes(grade)) {
      sendResponse({ error: 'Invalid review grade message' });
      return false;
    }
    wordbookRepository
      .grade(id, grade)
      .then(async (entry) => {
        broadcastWordbookChanged();
        await refreshReviewState(false);
        sendResponse(entry);
      })
      .catch((err) => {
        sendResponse({ error: err instanceof Error ? err.message : String(err) });
      });
    return true;
  }

  if (message?.type && WORDBOOK_MESSAGE_TYPES.has(message.type)) {
    handleWordbookMessage(message as WordbookMessage, wordbookRepository)
      .then(async (result) => {
        if (WORDBOOK_MUTATIONS.has(message.type)) {
          broadcastWordbookChanged();
          await refreshReviewState(false);
        }
        sendResponse(result);
      })
      .catch((err) => {
        sendResponse({ error: err instanceof Error ? err.message : String(err) });
      });
    return true;
  }

  if (message.type === 'LOOKUP_WORD') {
    getDictionary()
      .then((d) => {
        const results = d.lookup(message.word);
        sendResponse({ results });
      })
      .catch((err) => {
        sendResponse({ error: err.message });
      });
    return true; // asynchronous response
  }

  if (message.type === 'MATCH_TEXT') {
    getDictionary()
      .then((d) => {
        const match = d.matchAt(message.text, message.index ?? 0);
        if (match) {
          const entries = d.lookup(match.word);
          sendResponse({ match, entries });
        } else {
          sendResponse({ match: null, entries: [] });
        }
      })
      .catch((err) => {
        sendResponse({ error: err.message });
      });
    return true;
  }
});

// Guarded: chrome.commands is undefined if the manifest has no "commands" key; an unguarded call would kill the SW.
chrome.commands?.onCommand.addListener((command, tab) => {
  if (command !== 'open-side-panel') return;
  const windowId = tab?.windowId;
  if (windowId === undefined) {
    chrome.windows.getLastFocused({ windowTypes: ['normal'] }, (window) => {
      void chrome.runtime.lastError;
      if (window?.id !== undefined) {
        chrome.sidePanel.open({ windowId: window.id }).catch(() => {
          // The shortcut can fail if Chrome does not grant the user gesture.
        });
      }
    });
    return;
  }
  chrome.sidePanel.open({ windowId }).catch(() => {
    // Shortcut opening is best-effort and must not break the service worker.
  });
});

void initializeReviewState();
