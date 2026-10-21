/**
 * Content <-> Background messaging types and handleWordbookMessage for wordbook.
 */
import { WordEntry } from './schema';
import { WordbookRepository } from './repository';

export type WordbookMessage =
  | { type: 'WORDBOOK_ADD'; payload: Partial<WordEntry> }
  | { type: 'WORDBOOK_HAS'; payload: { simplified: string; pinyin: string } }
  | { type: 'WORDBOOK_LIST'; payload?: { query?: string; includeDeleted?: boolean } }
  | { type: 'WORDBOOK_GET'; payload: { id: string } }
  | { type: 'WORDBOOK_UPDATE'; payload: { id: string; patch: Partial<WordEntry> } }
  | { type: 'WORDBOOK_DELETE'; payload: { id: string } }
  | { type: 'WORDBOOK_RESTORE'; payload: { id: string } }
  | { type: 'WORDBOOK_COUNT' };

export async function handleWordbookMessage(msg: WordbookMessage, repo: WordbookRepository): Promise<any> {
  switch (msg.type) {
    case 'WORDBOOK_ADD':
      return await repo.add(msg.payload);

    case 'WORDBOOK_HAS': {
      const { simplified, pinyin } = msg.payload;
      const entries = await repo.list({ includeDeleted: false });
      const found = entries.some((e) => e.simplified === simplified && e.pinyin === pinyin);
      return { exists: found };
    }

    case 'WORDBOOK_LIST':
      return await repo.list(msg.payload);

    case 'WORDBOOK_GET':
      return await repo.get(msg.payload.id);

    case 'WORDBOOK_UPDATE':
      return await repo.update(msg.payload.id, msg.payload.patch);

    case 'WORDBOOK_DELETE':
      return await repo.softDelete(msg.payload.id);

    case 'WORDBOOK_RESTORE':
      return await repo.restore(msg.payload.id);

    case 'WORDBOOK_COUNT':
      return await repo.count();

    default:
      throw new Error(`Unknown wordbook message type: ${(msg as any).type}`);
  }
}
