/**
 * IndexedDB repository for Wordbook entries and Review logs.
 * DB Name: 'zh-ext', Object Stores: 'words', 'reviewLog'.
 */
import { WordEntry, ReviewLog, migrate } from './schema';
import { scheduleOnAdd, applyGrade, isDue, Grade } from '../review/schedule';

const DB_NAME = 'zh-ext';
const STORE_WORDS = 'words';
const STORE_LOG = 'reviewLog';
const DB_VERSION = 2;

export interface ListOptions {
  query?: string;
  includeDeleted?: boolean;
}

export interface ImportOptions {
  mode?: 'skip-duplicates' | 'overwrite';
}

export interface DueOptions {
  now?: number;
  limit?: number;
}

export class WordbookRepository {
  constructor(
    private clock: () => number = Date.now,
    private deviceIdProvider: () => string = () => 'local'
  ) {}

  private openDb(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') {
        reject(new Error('IndexedDB is not available in this environment.'));
        return;
      }

      const request = indexedDB.open(DB_NAME, DB_VERSION);

      request.onerror = () => {
        reject(request.error || new Error('Failed to open IndexedDB'));
      };

      request.onsuccess = () => {
        resolve(request.result);
      };

      request.onupgradeneeded = (event) => {
        const db = (event.target as IDBOpenDBRequest).result;
        const transaction = (event.target as IDBOpenDBRequest).transaction;

        let wordsStore: IDBObjectStore;
        if (!db.objectStoreNames.contains(STORE_WORDS)) {
          wordsStore = db.createObjectStore(STORE_WORDS, { keyPath: 'id' });
          wordsStore.createIndex('by_simplified', 'simplified', { unique: false });
          wordsStore.createIndex('by_updatedAt', 'updatedAt', { unique: false });
          wordsStore.createIndex('by_deletedAt', 'deletedAt', { unique: false });
          wordsStore.createIndex('by_nextReviewAt', 'nextReviewAt', { unique: false });
        } else if (transaction) {
          wordsStore = transaction.objectStore(STORE_WORDS);
          if (!wordsStore.indexNames.contains('by_nextReviewAt')) {
            wordsStore.createIndex('by_nextReviewAt', 'nextReviewAt', { unique: false });
          }
        }

        if (!db.objectStoreNames.contains(STORE_LOG)) {
          const logStore = db.createObjectStore(STORE_LOG, { keyPath: 'id' });
          logStore.createIndex('by_wordId', 'wordId', { unique: false });
          logStore.createIndex('by_reviewedAt', 'reviewedAt', { unique: false });
        }
      };
    });
  }

  async add(input: Partial<WordEntry>): Promise<WordEntry> {
    const db = await this.openDb();
    const now = this.clock();
    const scheduled = scheduleOnAdd(now);

    const mergedInput: Partial<WordEntry> = {
      ...scheduled,
      createdAt: now,
      updatedAt: now,
      ...input,
      _localDirty: true,
    };

    const entry = migrate({ ...mergedInput, deviceId: input.deviceId || this.deviceIdProvider() }, 2);

    const existing = await this.findBySimplifiedAndPinyin(db, entry.simplified, entry.pinyin);
    if (existing && existing.deletedAt === null) {
      db.close();
      return existing;
    }

    return new Promise((resolve, reject) => {
      const transaction = db.transaction(STORE_WORDS, 'readwrite');
      const store = transaction.objectStore(STORE_WORDS);
      const request = store.add(entry);

      request.onsuccess = () => {
        db.close();
        resolve(entry);
      };
      request.onerror = () => {
        db.close();
        reject(request.error || new Error('Failed to add word entry'));
      };
    });
  }

  async get(id: string): Promise<WordEntry | null> {
    const db = await this.openDb();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(STORE_WORDS, 'readonly');
      const store = transaction.objectStore(STORE_WORDS);
      const request = store.get(id);

      request.onsuccess = () => {
        db.close();
        const result = request.result;
        resolve(result ? migrate(result, 2) : null);
      };
      request.onerror = () => {
        db.close();
        reject(request.error || new Error('Failed to get word entry'));
      };
    });
  }

  async list(options: ListOptions = {}): Promise<WordEntry[]> {
    const db = await this.openDb();
    const { query, includeDeleted = false } = options;

    return new Promise((resolve, reject) => {
      const transaction = db.transaction(STORE_WORDS, 'readonly');
      const store = transaction.objectStore(STORE_WORDS);
      const request = store.getAll();

      request.onsuccess = () => {
        db.close();
        const rawResults = request.result || [];
        let entries = rawResults.map((r) => migrate(r, 2));

        if (!includeDeleted) {
          entries = entries.filter((e) => e.deletedAt === null);
        }

        if (query && query.trim() !== '') {
          const q = query.trim().toLowerCase();
          const qNormPinyin = q.replace(/[\s0-5]/g, '');

          entries = entries.filter((e) => {
            const simp = (e.simplified || '').toLowerCase();
            const trad = (e.traditional || '').toLowerCase();
            const pin = (e.pinyin || '').toLowerCase();
            const pinNorm = pin.replace(/[\s0-5]/g, '');
            const defs = (e.definitions || []).join(' ').toLowerCase();

            return (
              simp.includes(q) ||
              trad.includes(q) ||
              pin.includes(q) ||
              pinNorm.includes(qNormPinyin) ||
              defs.includes(q)
            );
          });
        }

        entries.sort((a, b) => b.createdAt - a.createdAt);
        resolve(entries);
      };

      request.onerror = () => {
        db.close();
        reject(request.error || new Error('Failed to list word entries'));
      };
    });
  }

  async update(id: string, patch: Partial<WordEntry>): Promise<WordEntry | null> {
    const existing = await this.get(id);
    if (!existing) return null;

    const updated: WordEntry = {
      ...existing,
      ...patch,
      id: existing.id,
      rev: existing.rev + 1,
      updatedAt: this.clock(),
      _localDirty: true
    };

    const db = await this.openDb();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(STORE_WORDS, 'readwrite');
      const store = transaction.objectStore(STORE_WORDS);
      const request = store.put(updated);

      request.onsuccess = () => {
        db.close();
        resolve(updated);
      };
      request.onerror = () => {
        db.close();
        reject(request.error || new Error('Failed to update word entry'));
      };
    });
  }

  async softDelete(id: string): Promise<boolean> {
    const updated = await this.update(id, { deletedAt: this.clock() });
    return updated !== null;
  }

  async restore(id: string): Promise<boolean> {
    const updated = await this.update(id, { deletedAt: null });
    return updated !== null;
  }

  async purgeDeleted(olderThanMs: number): Promise<number> {
    const entries = await this.list({ includeDeleted: true });
    const threshold = this.clock() - olderThanMs;
    const toPurge = entries.filter((e) => e.deletedAt !== null && e.deletedAt <= threshold);

    if (toPurge.length === 0) return 0;

    const db = await this.openDb();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(STORE_WORDS, 'readwrite');
      const store = transaction.objectStore(STORE_WORDS);
      let count = 0;

      transaction.oncomplete = () => {
        db.close();
        resolve(count);
      };
      transaction.onerror = () => {
        db.close();
        reject(transaction.error || new Error('Failed to purge deleted entries'));
      };

      for (const entry of toPurge) {
        store.delete(entry.id);
        count++;
      }
    });
  }

  async count(): Promise<number> {
    const db = await this.openDb();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(STORE_WORDS, 'readonly');
      const store = transaction.objectStore(STORE_WORDS);
      const request = store.count();

      request.onsuccess = () => {
        db.close();
        resolve(request.result);
      };
      request.onerror = () => {
        db.close();
        reject(request.error || new Error('Failed to count entries'));
      };
    });
  }

  async exportAll(): Promise<WordEntry[]> {
    return this.list({ includeDeleted: true });
  }

  async importMany(entries: Partial<WordEntry>[], options: ImportOptions = { mode: 'skip-duplicates' }): Promise<{ imported: number; skipped: number }> {
    let imported = 0;
    let skipped = 0;

    for (const input of entries) {
      const entry = migrate(input, 2);
      const existing = await this.findBySimplifiedAndPinyin(null, entry.simplified, entry.pinyin);

      if (existing) {
        if (options.mode === 'overwrite') {
          await this.update(existing.id, {
            ...entry,
            id: existing.id,
            createdAt: existing.createdAt
          });
          imported++;
        } else {
          skipped++;
        }
      } else {
        await this.add(entry);
        imported++;
      }
    }

    return { imported, skipped };
  }

  // --- Review Methods (M3) ---

  async listDue(options: DueOptions = {}): Promise<WordEntry[]> {
    const now = options.now ?? this.clock();
    const limit = options.limit;
    const entries = await this.list({ includeDeleted: false });
    const due = entries
      .filter((e) => isDue(e, now))
      .sort((a, b) => (a.nextReviewAt || 0) - (b.nextReviewAt || 0));

    return limit ? due.slice(0, limit) : due;
  }

  async countDue(now: number = this.clock()): Promise<number> {
    const entries = await this.list({ includeDeleted: false });
    return entries.filter((e) => isDue(e, now)).length;
  }

  async countUpcoming(now: number = this.clock(), withinMs: number): Promise<number> {
    const entries = await this.list({ includeDeleted: false });
    const threshold = now + withinMs;
    return entries.filter((e) => {
      if (e.deletedAt !== null || e.paused) return false;
      if (e.nextReviewAt === null) return false;
      return e.nextReviewAt > now && e.nextReviewAt <= threshold;
    }).length;
  }

  async nextDueAt(now: number = this.clock()): Promise<number | null> {
    const entries = await this.list({ includeDeleted: false });
    const future = entries
      .filter((e) => e.deletedAt === null && !e.paused && e.nextReviewAt !== null && e.nextReviewAt > now)
      .map((e) => e.nextReviewAt as number);

    if (future.length === 0) return null;
    return Math.min(...future);
  }

  async grade(id: string, grade: Grade): Promise<WordEntry | null> {
    const existing = await this.get(id);
    if (!existing) return null;

    const now = this.clock();
    const fromStage = existing.reviewStage;
    const gradingResult = applyGrade(existing, grade, now);

    const log: ReviewLog = {
      id: crypto.randomUUID(),
      wordId: id,
      grade,
      fromStage,
      toStage: gradingResult.reviewStage,
      reviewedAt: now,
      deviceId: existing.deviceId || this.deviceIdProvider(),
      _localDirty: true,
    };

    const updated: WordEntry = {
      ...existing,
      ...gradingResult,
      lastReviewedAt: now,
      updatedAt: now,
      rev: existing.rev + 1,
      _localDirty: true,
    };

    const db = await this.openDb();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction([STORE_WORDS, STORE_LOG], 'readwrite');
      const wordsStore = transaction.objectStore(STORE_WORDS);
      const logStore = transaction.objectStore(STORE_LOG);

      wordsStore.put(updated);
      logStore.add(log);

      transaction.oncomplete = () => {
        db.close();
        resolve(updated);
      };
      transaction.onerror = () => {
        db.close();
        reject(transaction.error || new Error('Failed to grade word entry'));
      };
    });
  }

  async setPaused(id: string, paused: boolean): Promise<WordEntry | null> {
    return await this.update(id, { paused });
  }

  async listReviewLog(wordId?: string): Promise<ReviewLog[]> {
    const db = await this.openDb();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(STORE_LOG, 'readonly');
      const store = transaction.objectStore(STORE_LOG);
      const request = store.getAll();

      request.onsuccess = () => {
        db.close();
        let logs: ReviewLog[] = request.result || [];
        if (wordId) {
          logs = logs.filter((l) => l.wordId === wordId);
        }
        logs.sort((a, b) => b.reviewedAt - a.reviewedAt);
        resolve(logs);
      };
      request.onerror = () => {
        db.close();
        reject(request.error || new Error('Failed to list review logs'));
      };
    });
  }

  /** Returns local records that need to be uploaded, including tombstones. */
  async listPendingWords(): Promise<WordEntry[]> {
    const entries = await this.list({ includeDeleted: true });
    return entries.filter((entry) => entry._localDirty !== false);
  }

  async listPendingReviewLogs(): Promise<ReviewLog[]> {
    const logs = await this.listReviewLog();
    return logs.filter((log) => log._localDirty !== false);
  }

  /** Marks a record clean only when it has not changed since the push snapshot. */
  async markWordsSynced(snapshot: WordEntry[]): Promise<void> {
    const db = await this.openDb();
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(STORE_WORDS, 'readwrite');
      const store = transaction.objectStore(STORE_WORDS);
      for (const sent of snapshot) {
        const getRequest = store.get(sent.id);
        getRequest.onsuccess = () => {
          const current = getRequest.result as WordEntry | undefined;
          if (
            current &&
            current.updatedAt === sent.updatedAt &&
            current.rev === sent.rev &&
            current.deviceId === sent.deviceId
          ) {
            store.put({ ...current, _localDirty: false });
          }
        };
      }
      transaction.oncomplete = () => {
        db.close();
        resolve();
      };
      transaction.onerror = () => {
        db.close();
        reject(transaction.error || new Error('Failed to mark words synced'));
      };
    });
  }

  async markReviewLogsSynced(ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    const db = await this.openDb();
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(STORE_LOG, 'readwrite');
      const store = transaction.objectStore(STORE_LOG);
      for (const id of ids) {
        const getRequest = store.get(id);
        getRequest.onsuccess = () => {
          const current = getRequest.result as ReviewLog | undefined;
          if (current) store.put({ ...current, _localDirty: false });
        };
      }
      transaction.oncomplete = () => {
        db.close();
        resolve();
      };
      transaction.onerror = () => {
        db.close();
        reject(transaction.error || new Error('Failed to mark review logs synced'));
      };
    });
  }

  /** Merge remote words using the server's LWW tuple. Remote writes stay clean. */
  async applyRemoteWords(remoteWords: WordEntry[]): Promise<number> {
    const db = await this.openDb();
    let applied = 0;
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(STORE_WORDS, 'readwrite');
      const store = transaction.objectStore(STORE_WORDS);
      for (const remote of remoteWords) {
        const getRequest = store.get(remote.id);
        getRequest.onsuccess = () => {
          const local = getRequest.result as WordEntry | undefined;
          if (!local || compareWordVersion(remote, local) > 0) {
            store.put({ ...remote, _localDirty: false });
            applied++;
          }
        };
      }
      transaction.oncomplete = () => {
        db.close();
        resolve();
      };
      transaction.onerror = () => {
        db.close();
        reject(transaction.error || new Error('Failed to merge remote words'));
      };
    });
    return applied;
  }

  /** Review logs are immutable and idempotent by id. */
  async applyRemoteReviewLogs(remoteLogs: ReviewLog[]): Promise<number> {
    const db = await this.openDb();
    let applied = 0;
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(STORE_LOG, 'readwrite');
      const store = transaction.objectStore(STORE_LOG);
      for (const remote of remoteLogs) {
        const getRequest = store.get(remote.id);
        getRequest.onsuccess = () => {
          if (!getRequest.result) {
            store.put({ ...remote, _localDirty: false });
            applied++;
          }
        };
      }
      transaction.oncomplete = () => {
        db.close();
        resolve();
      };
      transaction.onerror = () => {
        db.close();
        reject(transaction.error || new Error('Failed to merge remote review logs'));
      };
    });
    return applied;
  }

  private async findBySimplifiedAndPinyin(providedDb: IDBDatabase | null, simplified: string, pinyin: string): Promise<WordEntry | null> {
    const entries = await this.list({ includeDeleted: true });
    const found = entries.find((e) => e.simplified === simplified && e.pinyin === pinyin);
    return found || null;
  }
}

export function compareWordVersion(a: WordEntry, b: WordEntry): number {
  if (a.updatedAt !== b.updatedAt) return a.updatedAt - b.updatedAt;
  if (a.rev !== b.rev) return a.rev - b.rev;
  if (a.deviceId === b.deviceId) return 0;
  return a.deviceId < b.deviceId ? -1 : 1;
}
