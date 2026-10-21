import { describe, it, expect, beforeEach } from 'vitest';
import 'fake-indexeddb/auto';
import { WordbookRepository } from '../src/core/wordbook/repository';
import { REVIEW_INTERVALS_MS } from '../src/core/review/schedule';

describe('WordbookRepository Review Extensions (M3)', () => {
  let currentTime = 1700000000000;
  let repo: WordbookRepository;

  beforeEach(async () => {
    const dbs = await indexedDB.databases();
    for (const db of dbs) {
      if (db.name) {
        indexedDB.deleteDatabase(db.name);
      }
    }
    currentTime = 1700000000000;
    repo = new WordbookRepository(() => currentTime);
  });

  it('should automatically schedule new words 5 minutes later', async () => {
    const entry = await repo.add({
      simplified: '测试',
      pinyin: 'ce4 shi4',
      definitions: ['test']
    });

    expect(entry.reviewStage).toBe(0);
    expect(entry.nextReviewAt).toBe(currentTime + REVIEW_INTERVALS_MS[0]);
    expect(entry.paused).toBe(false);
    expect(entry.mastered).toBe(false);
    expect(entry.lapses).toBe(0);

    // Not due yet at current time
    expect(await repo.countDue(currentTime)).toBe(0);
    expect(await repo.listDue({ now: currentTime })).toEqual([]);

    // Due 5 minutes later
    const futureTime = currentTime + REVIEW_INTERVALS_MS[0];
    expect(await repo.countDue(futureTime)).toBe(1);
    const dueList = await repo.listDue({ now: futureTime });
    expect(dueList.length).toBe(1);
    expect(dueList[0].id).toBe(entry.id);
  });

  it('should handle countUpcoming and nextDueAt correctly', async () => {
    const entry = await repo.add({
      simplified: '明天',
      pinyin: 'ming2 tian1',
      definitions: ['tomorrow']
    });

    // nextReviewAt is currentTime + 5 min (300,000 ms)
    const thirtyMins = 30 * 60 * 1000;
    expect(await repo.countUpcoming(currentTime, thirtyMins)).toBe(1);
    expect(await repo.nextDueAt(currentTime)).toBe(currentTime + REVIEW_INTERVALS_MS[0]);
  });

  it('should grade entries, update stages, and write review logs', async () => {
    const entry = await repo.add({
      simplified: '苹果',
      pinyin: 'ping2 guo3',
      definitions: ['apple']
    });

    const dueTime = currentTime + REVIEW_INTERVALS_MS[0];
    currentTime = dueTime;

    const graded = await repo.grade(entry.id, 'remembered');
    expect(graded).not.toBeNull();
    expect(graded?.reviewStage).toBe(1);
    expect(graded?.nextReviewAt).toBe(dueTime + REVIEW_INTERVALS_MS[1]);
    expect(graded?.lastReviewedAt).toBe(dueTime);

    const logs = await repo.listReviewLog(entry.id);
    expect(logs.length).toBe(1);
    expect(logs[0].wordId).toBe(entry.id);
    expect(logs[0].grade).toBe('remembered');
    expect(logs[0].fromStage).toBe(0);
    expect(logs[0].toStage).toBe(1);
  });

  it('should exclude paused words from due queue', async () => {
    const entry = await repo.add({
      simplified: '暂停',
      pinyin: 'zan4 ting2',
      definitions: ['pause']
    });

    const dueTime = currentTime + REVIEW_INTERVALS_MS[0];
    await repo.setPaused(entry.id, true);

    expect(await repo.countDue(dueTime)).toBe(0);
    expect(await repo.listDue({ now: dueTime })).toEqual([]);

    await repo.setPaused(entry.id, false);
    expect(await repo.countDue(dueTime)).toBe(1);
  });

  it('should migrate v1 database entries successfully without losing data', async () => {
    // Open v1 DB and insert a v1 record manually
    const dbName = 'zh-ext';
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.open(dbName, 1);
      req.onupgradeneeded = (e) => {
        const db = (e.target as IDBOpenDBRequest).result;
        if (!db.objectStoreNames.contains('words')) {
          db.createObjectStore('words', { keyPath: 'id' });
        }
      };
      req.onsuccess = (e) => {
        const db = (e.target as IDBOpenDBRequest).result;
        const tx = db.transaction('words', 'readwrite');
        const store = tx.objectStore('words');
        store.put({
          id: 'v1-word',
          simplified: '旧词',
          traditional: '舊詞',
          pinyin: 'jiu4 ci2',
          definitions: ['old word'],
          createdAt: 1600000000000,
          updatedAt: 1600000000000,
          deletedAt: null,
          rev: 1,
          deviceId: 'test'
        });
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
      };
      req.onerror = () => reject(req.error);
    });

    // Now open with WordbookRepository (v2)
    const repoV2 = new WordbookRepository(() => currentTime);
    const fetched = await repoV2.get('v1-word');
    expect(fetched).not.toBeNull();
    expect(fetched?.simplified).toBe('旧词');
    expect(fetched?.reviewStage).toBe(0);
    expect(fetched?.nextReviewAt).toBe(1600000000000 + REVIEW_INTERVALS_MS[0]);
    expect(fetched?.paused).toBe(false);
    expect(fetched?.mastered).toBe(false);
  });
});
