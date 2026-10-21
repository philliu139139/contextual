import { describe, it, expect, beforeEach } from 'vitest';
import 'fake-indexeddb/auto';
import { WordbookRepository } from '../src/core/wordbook/repository';
import { handleWordbookMessage, WordbookMessage } from '../src/core/wordbook/messages';

describe('Wordbook Messages handler', () => {
  let repo: WordbookRepository;

  beforeEach(async () => {
    const dbs = await indexedDB.databases();
    for (const db of dbs) {
      if (db.name) {
        indexedDB.deleteDatabase(db.name);
      }
    }
    repo = new WordbookRepository();
  });

  it('should handle WORDBOOK_ADD, WORDBOOK_HAS, and WORDBOOK_LIST messages', async () => {
    const addMsg: WordbookMessage = {
      type: 'WORDBOOK_ADD',
      payload: {
        simplified: '书',
        traditional: '書',
        pinyin: 'shu1',
        definitions: ['book']
      }
    };

    const added = await handleWordbookMessage(addMsg, repo);
    expect(added.id).toBeDefined();
    expect(added.simplified).toBe('书');

    const hasMsg: WordbookMessage = {
      type: 'WORDBOOK_HAS',
      payload: { simplified: '书', pinyin: 'shu1' }
    };
    const hasRes = await handleWordbookMessage(hasMsg, repo);
    expect(hasRes).toEqual({ exists: true });

    const hasNotMsg: WordbookMessage = {
      type: 'WORDBOOK_HAS',
      payload: { simplified: '书', pinyin: 'shu2' }
    };
    const hasNotRes = await handleWordbookMessage(hasNotMsg, repo);
    expect(hasNotRes).toEqual({ exists: false });

    const listMsg: WordbookMessage = {
      type: 'WORDBOOK_LIST'
    };
    const listRes = await handleWordbookMessage(listMsg, repo);
    expect(listRes.length).toBe(1);
  });
});
