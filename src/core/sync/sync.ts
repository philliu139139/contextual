import type { ReviewLog, WordEntry } from '../wordbook/schema';
import {
  compareWordVersion,
  type WordbookRepository
} from '../wordbook/repository';
import { createSyncApi, SyncApiError, type PullResponse, type SyncApi } from './api';
import {
  clearStoredSession,
  getStoredSession,
  resolveBackendUrl,
  type LocalStorageLike,
  type StoredSession
} from './session';

export type SyncState =
  | 'unavailable'
  | 'signed_out'
  | 'idle'
  | 'syncing'
  | 'offline'
  | 'error'
  | 'reauth_required';

export interface SyncStatus {
  state: SyncState;
  lastSyncedAt: number | null;
  lastError: string | null;
}

export interface SyncContext {
  api: SyncApi;
  repository: WordbookRepository;
  session: StoredSession;
  sourceUrlEnabled: boolean;
  storage: LocalStorageLike;
}

export interface SyncResult {
  pushed: number;
  pulled: number;
  /** True only when every pending record was accepted and marked clean. */
  pushComplete: boolean;
  status: SyncStatus;
}

const STATUS_KEY = 'syncStatus';
const CURSOR_KEY = 'syncCursor';
const FIRST_LOGIN_KEY = 'syncFirstLoginDone';
const PAGE_LIMIT = 500;
const WORD_BATCH_LIMIT = 500;
const LOG_BATCH_LIMIT = 2000;

export function toRemoteWord(entry: WordEntry, sourceUrlEnabled: boolean): WordEntry {
  const { _localDirty: _ignored, ...remote } = entry;
  return { ...remote, sourceUrl: sourceUrlEnabled ? entry.sourceUrl : '' };
}

export function toRemoteReviewLog(log: ReviewLog): ReviewLog {
  const { _localDirty: _ignored, ...remote } = log;
  return remote;
}

export function shouldAcceptRemoteWord(remote: WordEntry, local: WordEntry | null): boolean {
  return !local || compareWordVersion(remote, local) > 0;
}

async function pushPending(
  context: SyncContext,
  fullUpload: boolean
): Promise<{ words: WordEntry[]; logs: ReviewLog[]; cursor: string | null }> {
  const localWords = fullUpload
    ? await context.repository.list({ includeDeleted: true })
    : await context.repository.listPendingWords();
  const localLogs = fullUpload
    ? await context.repository.listReviewLog()
    : await context.repository.listPendingReviewLogs();
  const words = localWords.map((word) => toRemoteWord(word, context.sourceUrlEnabled));
  const logs = localLogs.map(toRemoteReviewLog);
  const acceptedWords: WordEntry[] = [];
  const acceptedLogs: ReviewLog[] = [];
  let cursor: string | null = null;

  for (let wordOffset = 0, logOffset = 0, sent = false; !sent || wordOffset < words.length || logOffset < logs.length; sent = true) {
    const wordBatch = words.slice(wordOffset, wordOffset + WORD_BATCH_LIMIT);
    const logBatch = logs.slice(logOffset, logOffset + LOG_BATCH_LIMIT);
    const result = await context.api.push(context.session.token, {
      deviceId: context.session.deviceId,
      words: wordBatch,
      reviewLogs: logBatch
    });
    const rejected = new Set(result.rejected.map((item) => item.id));
    acceptedWords.push(...wordBatch.filter((word) => !rejected.has(word.id)));
    acceptedLogs.push(...logBatch);
    // Do not persist the push cursor: it is the server head and would make the next pull skip
    // other devices' changes. Only pullAll advances the stored cursor.
    cursor = result.cursor;
    wordOffset += wordBatch.length;
    logOffset += logBatch.length;
  }

  await context.repository.markWordsSynced(acceptedWords);
  await context.repository.markReviewLogsSynced(acceptedLogs.map((log) => log.id));
  return { words: acceptedWords, logs: acceptedLogs, cursor };
}

async function pullAll(
  context: SyncContext,
  storage: LocalStorageLike,
  startingCursor: string
): Promise<{ pulled: number; cursor: string }> {
  let cursor = startingCursor;
  let pulled = 0;
  for (;;) {
    const page: PullResponse = await context.api.pull(context.session.token, cursor, PAGE_LIMIT);
    const words = page.words ?? [];
    const logs = page.reviewLogs ?? [];
    await context.repository.applyRemoteWords(words);
    await context.repository.applyRemoteReviewLogs(logs);
    pulled += words.length + logs.length;
    cursor = page.cursor;
    await storage.set({ [CURSOR_KEY]: cursor });
    if (!page.hasMore) break;
  }
  return { pulled, cursor };
}

export async function readSyncStatus(storage: LocalStorageLike): Promise<SyncStatus> {
  const values = await storage.get([STATUS_KEY]);
  const stored = values[STATUS_KEY] as Partial<SyncStatus> | undefined;
  return {
    state: stored?.state ?? 'signed_out',
    lastSyncedAt: typeof stored?.lastSyncedAt === 'number' ? stored.lastSyncedAt : null,
    lastError: typeof stored?.lastError === 'string' ? stored.lastError : null
  };
}

export async function writeSyncStatus(
  storage: LocalStorageLike,
  status: SyncStatus
): Promise<void> {
  await storage.set({ [STATUS_KEY]: status });
}

export async function runSync(
  context: SyncContext,
  storage: LocalStorageLike
): Promise<SyncResult> {
  const previous = await readSyncStatus(storage);
  await writeSyncStatus(storage, { ...previous, state: 'syncing', lastError: null });

  try {
    const values = await storage.get([CURSOR_KEY, FIRST_LOGIN_KEY]);
    const firstLogin = values[FIRST_LOGIN_KEY] !== true;
    const cursor = typeof values[CURSOR_KEY] === 'string' ? (values[CURSOR_KEY] as string) : '';
    const pushed = await pushPending(context, firstLogin);
    // Always pull from our own stored cursor, never from the push response cursor: the push cursor is the
    // server head, so starting there would skip other devices' changes (and all history on first login).
    // Our own echoed records merge as LWW no-ops and are not re-marked as locally modified.
    const pull = await pullAll(context, storage, firstLogin ? '' : cursor);
    if (firstLogin) await storage.set({ [FIRST_LOGIN_KEY]: true });
    const status: SyncStatus = {
      state: 'idle',
      lastSyncedAt: Date.now(),
      lastError: null
    };
    await writeSyncStatus(storage, status);
    return {
      pushed: pushed.words.length + pushed.logs.length,
      pulled: pull.pulled,
      pushComplete: true,
      status
    };
  } catch (error) {
    if (error instanceof SyncApiError && error.status === 401) {
      await clearStoredSession(storage);
      const status: SyncStatus = {
        state: 'reauth_required',
        lastSyncedAt: null,
        lastError: 'unauthorized'
      };
      await writeSyncStatus(storage, status);
      return { pushed: 0, pulled: 0, pushComplete: false, status };
    }
    const offline = error instanceof SyncApiError && error.status === 0;
    const status: SyncStatus = {
      state: offline ? 'offline' : 'error',
      lastSyncedAt: previous.lastSyncedAt,
      lastError: error instanceof Error ? error.message : String(error)
    };
    await writeSyncStatus(storage, status);
    return { pushed: 0, pulled: 0, pushComplete: false, status };
  }
}

export async function runConfiguredSync(options: {
  repository: WordbookRepository;
  storage: LocalStorageLike;
  sourceUrlEnabled: boolean;
  apiFactory?: (baseUrl: string) => SyncApi;
}): Promise<SyncResult | null> {
  const baseUrl = await resolveBackendUrl(options.storage);
  if (!baseUrl) {
    await writeSyncStatus(options.storage, {
      state: 'unavailable',
      lastSyncedAt: null,
      lastError: null
    });
    return null;
  }
  const session = await getStoredSession(options.storage);
  if (!session) {
    await writeSyncStatus(options.storage, {
      state: 'signed_out',
      lastSyncedAt: null,
      lastError: null
    });
    return null;
  }
  const api = (options.apiFactory ?? ((url) => createSyncApi(url)))(baseUrl);
  return runSync(
    {
      api,
      repository: options.repository,
      session,
      sourceUrlEnabled: options.sourceUrlEnabled,
      storage: options.storage
    },
    options.storage
  );
}
