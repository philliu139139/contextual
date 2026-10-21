export interface WordEntry {
  id: string;
  simplified: string;
  traditional: string;
  pinyin: string; // original pinyin with tone numbers, e.g. "ni3 hao3"
  definitions: string[];
  note: string;
  sourceUrl: string;
  sourceTitle: string;
  contextSentence: string;
  hskLevel: number | null; // M2 always null
  createdAt: number; // millisecond timestamp
  updatedAt: number; // millisecond timestamp
  deletedAt: number | null; // soft delete tombstone timestamp
  rev: number; // incremented on each update
  deviceId: string;
  reviewStage: number; // M3 placeholder
  nextReviewAt: number | null; // M3 placeholder
}

export const SCHEMA_VERSION = 1;

export function migrate(entry: Record<string, any>, fromVersion: number): WordEntry {
  let migrated = { ...entry };
  if (fromVersion < 1) {
    // Migrate to v1 defaults if needed
  }
  return {
    id: migrated.id || crypto.randomUUID(),
    simplified: migrated.simplified || '',
    traditional: migrated.traditional || '',
    pinyin: migrated.pinyin || '',
    definitions: Array.isArray(migrated.definitions) ? migrated.definitions : [],
    note: migrated.note || '',
    sourceUrl: migrated.sourceUrl || '',
    sourceTitle: migrated.sourceTitle || '',
    contextSentence: migrated.contextSentence || '',
    hskLevel: typeof migrated.hskLevel === 'number' ? migrated.hskLevel : null,
    createdAt: typeof migrated.createdAt === 'number' ? migrated.createdAt : Date.now(),
    updatedAt: typeof migrated.updatedAt === 'number' ? migrated.updatedAt : Date.now(),
    deletedAt: typeof migrated.deletedAt === 'number' ? migrated.deletedAt : null,
    rev: typeof migrated.rev === 'number' ? migrated.rev : 1,
    deviceId: migrated.deviceId || 'local',
    reviewStage: typeof migrated.reviewStage === 'number' ? migrated.reviewStage : 0,
    nextReviewAt: typeof migrated.nextReviewAt === 'number' ? migrated.nextReviewAt : null,
  };
}
