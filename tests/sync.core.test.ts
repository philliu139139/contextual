import { beforeEach, describe, expect, it, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { compareWordVersion, WordbookRepository } from '../src/core/wordbook/repository';
import type { ReviewLog, WordEntry } from '../src/core/wordbook/schema';
import { createMemoryStorage } from '../src/core/sync/session';
import {
  runConfiguredSync,
  runSync,
  shouldAcceptRemoteWord,
  toRemoteWord,
  type SyncContext
} from '../src/core/sync/sync';
import type { PullResponse, PushResponse, SyncApi } from '../src/core/sync/api';
import { SyncApiError } from '../src/core/sync/api';

function word(overrides: Partial<WordEntry> = {}): WordEntry {
  return {
    id: 'word-1',
    simplified: '学习',
    traditional: '學習',
    pinyin: 'xue2 xi2',
    definitions: ['study'],
    note: '',
    sourceUrl: 'https://example.com/article',
    sourceTitle: 'Example',
    contextSentence: '我学习中文。',
    hskLevel: null,
    createdAt: 1000,
    updatedAt: 1000,
    deletedAt: null,
    rev: 1,
    deviceId: 'device-a',
    reviewStage: 0,
    nextReviewAt: 2000,
    paused: false,
    mastered: false,
    lapses: 0,
    lastReviewedAt: null,
    ...overrides
  };
}

function reviewLog(overrides: Partial<ReviewLog> = {}): ReviewLog {
  return {
    id: 'log-1',
    wordId: 'word-1',
    grade: 'remembered',
    fromStage: 0,
    toStage: 1,
    reviewedAt: 1500,
    deviceId: 'device-a',
    ...overrides
  };
}

async function freshRepository(): Promise<WordbookRepository> {
  const databases = await indexedDB.databases();
  for (const db of databases) {
    if (db.name) indexedDB.deleteDatabase(db.name);
  }
  return new WordbookRepository(() => 5000, () => 'device-a');
}

function fakeApi(overrides: Partial<SyncApi> = {}): SyncApi {
  const push = vi.fn(async (_token: string, input: { words: WordEntry[]; reviewLogs: ReviewLog[] }) => ({
    accepted: input.words.length + input.reviewLogs.length,
    rejected: [],
    cursor: 'cursor-after-push'
  }));
  const pull = vi.fn(async (): Promise<PullResponse> => ({
    words: [],
    reviewLogs: [],
    cursor: 'cursor-after-pull',
    hasMore: false
  }));
  return {
    startEmail: vi.fn(),
    verifyEmail: vi.fn(),
    verifyGoogle: vi.fn(),
    me: vi.fn(),
    logout: vi.fn(),
    push,
    pull,
    deleteAccount: vi.fn(),
    ...overrides
  } as SyncApi;
}

function context(
  api: SyncApi,
  repository: WordbookRepository,
  storage = createMemoryStorage(),
  sourceUrlEnabled = false
): SyncContext {
  return {
    api,
    repository,
    storage,
    sourceUrlEnabled,
    session: {
      token: 'token-1',
      expiresAt: 999999,
      user: { id: 'user-1', email: 'user@example.com' },
      deviceId: 'device-a',
      deviceName: 'Test'
    }
  };
}

describe('sync LWW and merge', () => {
  let repo: WordbookRepository;
  beforeEach(async () => {
    repo = await freshRepository();
  });

  it('uses updatedAt, then rev, then lexicographic deviceId', () => {
    expect(compareWordVersion(word({ updatedAt: 2 }), word({ updatedAt: 1 }))).toBeGreaterThan(0);
    expect(compareWordVersion(word({ updatedAt: 1, rev: 2 }), word({ updatedAt: 1, rev: 1 }))).toBeGreaterThan(0);
    expect(compareWordVersion(word({ deviceId: 'b' }), word({ deviceId: 'a' }))).toBeGreaterThan(0);
    expect(compareWordVersion(word({ deviceId: 'a' }), word({ deviceId: 'a' }))).toBe(0);
  });

  it('accepts only newer remote records and keeps remote writes clean', async () => {
    await repo.applyRemoteWords([word({ id: 'new', updatedAt: 10 })]);
    expect(shouldAcceptRemoteWord(word({ id: 'new', updatedAt: 11 }), word({ id: 'new', updatedAt: 10 }))).toBe(true);
    expect(shouldAcceptRemoteWord(word({ id: 'new', updatedAt: 9 }), word({ id: 'new', updatedAt: 10 }))).toBe(false);
    const stored = await repo.get('new');
    expect(stored?._localDirty).toBe(false);
    expect(await repo.listPendingWords()).toEqual([]);
  });

  it('does not overwrite a newer local edit with an older remote tombstone', async () => {
    await repo.add({ id: 'local', simplified: '本地', pinyin: 'ben3 di4', deviceId: 'device-a' });
    const local = await repo.update('local', { note: 'newer' });
    expect(local).not.toBeNull();
    await repo.applyRemoteWords([
      word({ id: 'local', deletedAt: 4000, updatedAt: 4000, rev: 9, deviceId: 'device-a' })
    ]);
    const stored = await repo.get('local');
    expect(stored?.note).toBe('newer');
    expect(stored?.deletedAt).toBeNull();
  });

  it('does not mark remote records as locally modified', async () => {
    const api = fakeApi();
    const storage = createMemoryStorage({ syncFirstLoginDone: true, syncCursor: 'old' });
    const ctx = context(api, repo, storage);
    await repo.applyRemoteWords([word({ id: 'remote', updatedAt: 20 })]);
    expect(await repo.listPendingWords()).toEqual([]);
    const result = await runSync(ctx, storage);
    expect(result.status.state).toBe('idle');
    expect(api.push).toHaveBeenCalledWith('token-1', { deviceId: 'device-a', words: [], reviewLogs: [] });
  });
});

describe('sync push/pull behavior', () => {
  let repo: WordbookRepository;
  beforeEach(async () => {
    repo = await freshRepository();
  });

  it('uploads the entire local wordbook on first login, including tombstones', async () => {
    await repo.add({ simplified: '一', pinyin: 'yi1', deviceId: 'device-a' });
    const deleted = await repo.add({ simplified: '二', pinyin: 'er4', deviceId: 'device-a' });
    await repo.softDelete(deleted.id);
    const api = fakeApi();
    const storage = createMemoryStorage({ syncFirstLoginDone: false });
    const result = await runSync(context(api, repo, storage), storage);
    const push = vi.mocked(api.push).mock.calls[0][1];
    expect(result.pushed).toBe(2);
    expect(push.words).toHaveLength(2);
    expect(push.words.some((entry) => entry.deletedAt !== null)).toBe(true);
    expect(storage.get(['syncFirstLoginDone'])).resolves.toMatchObject({ syncFirstLoginDone: true });
  });

  it('does not echo pushed records back into the local pending queue', async () => {
    await repo.add({ simplified: '三', pinyin: 'san1', deviceId: 'device-a' });
    const api = fakeApi({
      pull: vi.fn(async () => ({
        words: [word({ id: 'other-device', updatedAt: 3000 })],
        reviewLogs: [],
        cursor: 'c2',
        hasMore: false
      }))
    });
    const storage = createMemoryStorage({ syncFirstLoginDone: false });
    await runSync(context(api, repo, storage), storage);
    expect(await repo.listPendingWords()).toEqual([]);
    expect((await repo.get('other-device'))?._localDirty).toBe(false);
  });

  it('loops pull pages until hasMore is false', async () => {
    const pull = vi
      .fn()
      .mockResolvedValueOnce({ words: [word({ id: 'p1' })], reviewLogs: [], cursor: 'c1', hasMore: true })
      .mockResolvedValueOnce({ words: [word({ id: 'p2' })], reviewLogs: [reviewLog({ id: 'l1' })], cursor: 'c2', hasMore: false });
    const storage = createMemoryStorage({ syncFirstLoginDone: true, syncCursor: 'start' });
    const result = await runSync(context(fakeApi({ pull }), repo, storage), storage);
    expect(pull).toHaveBeenCalledTimes(2);
    expect(pull.mock.calls[1][1]).toBe('c1');
    expect(result.pulled).toBe(3);
    expect(storage.get(['syncCursor'])).resolves.toEqual({ syncCursor: 'c2' });
  });

  it('keeps rejected words pending for a later retry', async () => {
    await repo.add({ id: 'retry', simplified: '重试', pinyin: 'chong2 shi4', deviceId: 'device-a' });
    const api = fakeApi({
      push: vi.fn(async () => ({
        accepted: 0,
        rejected: [{ id: 'retry', reason: 'invalid' }],
        cursor: 'c-rejected'
      }))
    });
    const storage = createMemoryStorage({ syncFirstLoginDone: true });
    await runSync(context(api, repo, storage), storage);
    expect((await repo.get('retry'))?._localDirty).toBe(true);
  });

  it('re-uploads only changed records after a successful sync', async () => {
    const entry = await repo.add({ id: 'changed', simplified: '改', pinyin: 'gai3', deviceId: 'device-a' });
    const api = fakeApi();
    const storage = createMemoryStorage({ syncFirstLoginDone: false });
    await runSync(context(api, repo, storage), storage);
    await repo.update(entry.id, { note: 'edited' });
    await runSync(context(api, repo, storage), storage);
    const secondPush = vi.mocked(api.push).mock.calls.at(-1)?.[1];
    expect(secondPush?.words.map((word) => word.id)).toEqual(['changed']);
    expect(secondPush?.reviewLogs).toEqual([]);
  });

  it('clears the session on 401', async () => {
    const storage = createMemoryStorage({
      syncSession: { token: 'bad', user: { id: 'u', email: 'a@b.c' }, deviceId: 'd', expiresAt: 1 },
      syncFirstLoginDone: true
    });
    await repo.add({ simplified: '触发', pinyin: 'chu4 fa1', deviceId: 'device-a' });
    const api = fakeApi({
      push: vi.fn(async () => {
        throw new SyncApiError(401, 'unauthorized', 'expired');
      })
    });
    const result = await runSync(context(api, repo, storage), storage);
    expect(result.status.state).toBe('reauth_required');
    expect(await storage.get(['syncSession'])).toEqual({});
  });

  it('does not make network requests when the backend is not configured', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const storage = createMemoryStorage();
    const result = await runConfiguredSync({
      repository: repo,
      storage,
      sourceUrlEnabled: false,
      apiFactory: () => {
        throw new Error('should not create API');
      }
    });
    expect(result).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});

describe('privacy controls', () => {
  it('strips sourceUrl when the setting is off and keeps it when on', () => {
    expect(toRemoteWord(word(), false).sourceUrl).toBe('');
    expect(toRemoteWord(word(), true).sourceUrl).toBe('https://example.com/article');
    expect(toRemoteWord(word(), false)._localDirty).toBeUndefined();
  });

  it('keeps local records after cloud deletion', async () => {
    const repo = await freshRepository();
    await repo.add({ simplified: '保留', pinyin: 'bao3 liu2', deviceId: 'device-a' });
    const api = fakeApi({ deleteAccount: vi.fn(async () => undefined) });
    const storage = createMemoryStorage({
      syncSession: { token: 'token', user: { id: 'u', email: 'a@b.c' }, deviceId: 'd', expiresAt: 1 }
    });
    await api.deleteAccount('token');
    await storage.remove(['syncSession']);
    expect(await repo.count()).toBe(1);
  });
});

describe('API errors', () => {
  it('maps HTTP error payload codes', async () => {
    const fetchImpl = vi.fn(async () =>
      new Response(JSON.stringify({ error: { code: 'rate_limited', message: 'slow down' } }), {
        status: 429,
        headers: { 'Content-Type': 'application/json' }
      })
    ) as unknown as typeof fetch;
    const { createSyncApi } = await import('../src/core/sync/api');
    const api = createSyncApi('http://localhost:8787', { fetchImpl });
    await expect(api.startEmail('a@b.c')).rejects.toMatchObject({ status: 429, code: 'rate_limited' });
  });
});

describe('pull cursor (regression: never start pull from the push response cursor)', () => {
  let repo: WordbookRepository;
  beforeEach(async () => {
    repo = await freshRepository();
  });

  it('first login on an empty device pulls from the beginning, not from the push head cursor', async () => {
    const pull = vi.fn(async (): Promise<PullResponse> => ({
      words: [word({ id: 'history-1', deviceId: 'device-b' })],
      reviewLogs: [],
      cursor: 'c-head',
      hasMore: false
    }));
    const storage = createMemoryStorage({ syncFirstLoginDone: false });
    const result = await runSync(context(fakeApi({ pull }), repo, storage), storage);
    expect(pull.mock.calls[0][1]).toBe('');
    expect(result.pulled).toBe(1);
    expect(await repo.get('history-1')).toBeTruthy();
  });

  it('later syncs pull from the stored cursor so other devices\' changes are not skipped', async () => {
    await repo.add({ simplified: '四', pinyin: 'si4', deviceId: 'device-a' });
    const pull = vi.fn(async (): Promise<PullResponse> => ({ words: [], reviewLogs: [], cursor: 'c9', hasMore: false }));
    const storage = createMemoryStorage({ syncFirstLoginDone: true, syncCursor: 'c5' });
    await runSync(context(fakeApi({ pull }), repo, storage), storage);
    expect(pull.mock.calls[0][1]).toBe('c5');
  });
});
