/**
 * IndexedDB repository for Wordbook entries.
 * DB Name: 'zh-ext', Object Store: 'words', Indexes: by_simplified, by_updatedAt, by_deletedAt.
 * 
 * NOTE FOR CONTENT SCRIPTS:
 * Content scripts must communicate via chrome.runtime messages to background script
 * where IndexedDB is supported, as content script IndexedDB runs in page origin.
 */
import { WordEntry, migrate } from './schema';

const DB_NAME = 'zh-ext';
const STORE_NAME = 'words';
const DB_VERSION = 1;

export interface ListOptions {
  query?: string;
  includeDeleted?: boolean;
}

export interface ImportOptions {
  mode?: 'skip-duplicates' | 'overwrite';
}

export class WordbookRepository {
  constructor() {}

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
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
          store.createIndex('by_simplified', 'simplified', { unique: false });
          store.createIndex('by_updatedAt', 'updatedAt', { unique: false });
          store.createIndex('by_deletedAt', 'deletedAt', { unique: false });
        }
      };
    });
  }

  async add(input: Partial<WordEntry>): Promise<WordEntry> {
    const db = await this.openDb();
    const entry = migrate(input, 0);

    const existing = await this.findBySimplifiedAndPinyin(db, entry.simplified, entry.pinyin);
    if (existing && existing.deletedAt === null) {
      db.close();
      return existing;
    }

    return new Promise((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, 'readwrite');
      const store = transaction.objectStore(STORE_NAME);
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
      const transaction = db.transaction(STORE_NAME, 'readonly');
      const store = transaction.objectStore(STORE_NAME);
      const request = store.get(id);

      request.onsuccess = () => {
        db.close();
        const result = request.result;
        resolve(result ? migrate(result, 1) : null);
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
      const transaction = db.transaction(STORE_NAME, 'readonly');
      const store = transaction.objectStore(STORE_NAME);
      const request = store.getAll();

      request.onsuccess = () => {
        db.close();
        const rawResults = request.result || [];
        let entries = rawResults.map((r) => migrate(r, 1));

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
      updatedAt: Date.now()
    };

    const db = await this.openDb();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, 'readwrite');
      const store = transaction.objectStore(STORE_NAME);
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
    const updated = await this.update(id, { deletedAt: Date.now() });
    return updated !== null;
  }

  async restore(id: string): Promise<boolean> {
    const updated = await this.update(id, { deletedAt: null });
    return updated !== null;
  }

  async purgeDeleted(olderThanMs: number): Promise<number> {
    const entries = await this.list({ includeDeleted: true });
    const threshold = Date.now() - olderThanMs;
    // Note: ensure deletedAt is <= threshold (or < threshold + small buffer)
    const toPurge = entries.filter((e) => e.deletedAt !== null && e.deletedAt <= threshold);

    if (toPurge.length === 0) return 0;

    const db = await this.openDb();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, 'readwrite');
      const store = transaction.objectStore(STORE_NAME);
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
      const transaction = db.transaction(STORE_NAME, 'readonly');
      const store = transaction.objectStore(STORE_NAME);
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
      const entry = migrate(input, 0);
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

  private async findBySimplifiedAndPinyin(providedDb: IDBDatabase | null, simplified: string, pinyin: string): Promise<WordEntry | null> {
    const entries = await this.list({ includeDeleted: true });
    const found = entries.find((e) => e.simplified === simplified && e.pinyin === pinyin);
    return found || null;
  }
}
