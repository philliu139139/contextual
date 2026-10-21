import { describe, it, expect, beforeEach } from 'vitest';
import 'fake-indexeddb/auto';
import { WordbookRepository } from '../src/core/wordbook/repository';

describe('WordbookRepository', () => {
  let repo: WordbookRepository;

  beforeEach(async () => {
    // Delete database between tests to ensure clean state with fake-indexeddb
    const dbs = await indexedDB.databases();
    for (const db of dbs) {
      if (db.name) {
        indexedDB.deleteDatabase(db.name);
      }
    }
    repo = new WordbookRepository();
  });

  it('should add and get word entries with deduplication', async () => {
    const entry1 = await repo.add({
      simplified: '你好',
      traditional: '妳好',
      pinyin: 'ni3 hao3',
      definitions: ['hello']
    });

    expect(entry1.id).toBeDefined();
    expect(entry1.rev).toBe(1);
    expect(entry1.createdAt).toBeDefined();

    const entry2 = await repo.add({
      simplified: '你好',
      traditional: '妳好',
      pinyin: 'ni3 hao3',
      definitions: ['hello duplicate']
    });

    expect(entry2.id).toBe(entry1.id);
    expect(await repo.count()).toBe(1);

    const fetched = await repo.get(entry1.id);
    expect(fetched).not.toBeNull();
    expect(fetched?.definitions).toEqual(['hello']);
  });

  it('should list and search entries including pinyin ignoring tone numbers and spaces', async () => {
    await repo.add({
      simplified: '中国',
      traditional: '中國',
      pinyin: 'zhong1 guo2',
      definitions: ['China']
    });
    await repo.add({
      simplified: '学习',
      traditional: '學習',
      pinyin: 'xue2 xi2',
      definitions: ['study', 'learn']
    });

    const all = await repo.list();
    expect(all.length).toBe(2);

    const searchSimp = await repo.list({ query: '中国' });
    expect(searchSimp.length).toBe(1);
    expect(searchSimp[0].simplified).toBe('中国');

    const searchPin = await repo.list({ query: 'zhongguo' });
    expect(searchPin.length).toBe(1);
    expect(searchPin[0].simplified).toBe('中国');

    const searchDef = await repo.list({ query: 'learn' });
    expect(searchDef.length).toBe(1);
    expect(searchDef[0].simplified).toBe('学习');
  });

  it('should soft delete, restore, and purge deleted entries', async () => {
    const entry = await repo.add({
      simplified: '测试',
      pinyin: 'ce4 shi4',
      definitions: ['test']
    });

    expect(await repo.count()).toBe(1);
    expect((await repo.list()).length).toBe(1);

    const deletedOk = await repo.softDelete(entry.id);
    expect(deletedOk).toBe(true);
    expect((await repo.list()).length).toBe(0);
    expect((await repo.list({ includeDeleted: true })).length).toBe(1);

    const restoredOk = await repo.restore(entry.id);
    expect(restoredOk).toBe(true);
    expect((await repo.list()).length).toBe(1);

    await repo.softDelete(entry.id);
    expect((await repo.list()).length).toBe(0);

    const purgedCount = await repo.purgeDeleted(0);
    expect(purgedCount).toBe(1);
    expect((await repo.list({ includeDeleted: true })).length).toBe(0);
  });

  it('should increment rev and update updatedAt on update', async () => {
    const entry = await repo.add({
      simplified: '苹果',
      pinyin: 'ping2 guo3',
      definitions: ['apple']
    });

    expect(entry.rev).toBe(1);
    const oldUpdatedAt = entry.updatedAt;

    await new Promise((r) => setTimeout(r, 10));

    const updated = await repo.update(entry.id, { note: 'my favorite fruit' });
    expect(updated).not.toBeNull();
    expect(updated?.rev).toBe(2);
    expect(updated?.note).toBe('my favorite fruit');
    expect(updated?.updatedAt).toBeGreaterThan(oldUpdatedAt);
  });

  it('should import many entries with skip-duplicates mode', async () => {
    await repo.add({
      simplified: '猫',
      pinyin: 'mao1',
      definitions: ['cat']
    });

    const result = await repo.importMany(
      [
        { simplified: '猫', pinyin: 'mao1', definitions: ['cat dup'] },
        { simplified: '狗', pinyin: 'gou3', definitions: ['dog'] }
      ],
      { mode: 'skip-duplicates' }
    );

    expect(result.imported).toBe(1);
    expect(result.skipped).toBe(1);
    expect(await repo.count()).toBe(2);
  });
});
