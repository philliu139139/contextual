import { ApiError } from './http';
import type { ReviewLogRecord, WordRecord } from './types';

export const WORD_LIMIT = 500;
export const REVIEW_LOG_LIMIT = 2000;

export function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function stringField(value: unknown, name: string, max = 100_000): string {
  if (typeof value !== 'string' || value.length > max) {
    throw new ApiError(400, 'invalid_record', `${name} must be a string`);
  }
  return value;
}

function numberField(value: unknown, name: string, nullable = false): number | null {
  if (nullable && value === null) return null;
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new ApiError(400, 'invalid_record', `${name} must be a number`);
  }
  return value;
}

function integerField(value: unknown, name: string): number {
  const result = numberField(value, name);
  if (result === null || !Number.isInteger(result)) {
    throw new ApiError(400, 'invalid_record', `${name} must be an integer`);
  }
  return result;
}

export function parseWord(value: unknown): WordRecord {
  if (!isRecord(value)) {
    throw new ApiError(400, 'invalid_record', 'word must be an object');
  }
  if (
    !Array.isArray(value.definitions) ||
    !value.definitions.every((item) => typeof item === 'string')
  ) {
    throw new ApiError(400, 'invalid_record', 'definitions must be a string array');
  }
  return {
    id: stringField(value.id, 'id', 256),
    simplified: stringField(value.simplified, 'simplified'),
    traditional: stringField(value.traditional, 'traditional'),
    pinyin: stringField(value.pinyin, 'pinyin'),
    definitions: value.definitions as string[],
    note: stringField(value.note, 'note'),
    sourceUrl: stringField(value.sourceUrl, 'sourceUrl'),
    sourceTitle: stringField(value.sourceTitle, 'sourceTitle'),
    contextSentence: stringField(value.contextSentence, 'contextSentence'),
    hskLevel: numberField(value.hskLevel, 'hskLevel', true),
    createdAt: numberField(value.createdAt, 'createdAt') as number,
    updatedAt: numberField(value.updatedAt, 'updatedAt') as number,
    deletedAt: numberField(value.deletedAt, 'deletedAt', true),
    rev: integerField(value.rev, 'rev'),
    deviceId: stringField(value.deviceId, 'deviceId', 512),
    reviewStage: integerField(value.reviewStage, 'reviewStage'),
    nextReviewAt: numberField(value.nextReviewAt, 'nextReviewAt', true),
    paused: typeof value.paused === 'boolean' ? value.paused : false,
    mastered: typeof value.mastered === 'boolean' ? value.mastered : false,
    lapses: typeof value.lapses === 'number' ? value.lapses : 0,
    lastReviewedAt: numberField(value.lastReviewedAt, 'lastReviewedAt', true),
  };
}

export function parseReviewLog(value: unknown): ReviewLogRecord {
  if (!isRecord(value)) {
    throw new ApiError(400, 'invalid_record', 'reviewLog must be an object');
  }
  return {
    id: stringField(value.id, 'id', 256),
    wordId: stringField(value.wordId, 'wordId', 256),
    grade: stringField(value.grade, 'grade', 64),
    fromStage: integerField(value.fromStage, 'fromStage'),
    toStage: integerField(value.toStage, 'toStage'),
    reviewedAt: numberField(value.reviewedAt, 'reviewedAt') as number,
    deviceId: stringField(value.deviceId, 'deviceId', 512),
  };
}

export function compareVersion(a: WordRecord, b: WordRecord): number {
  if (a.updatedAt !== b.updatedAt) return a.updatedAt - b.updatedAt;
  if (a.rev !== b.rev) return a.rev - b.rev;
  return a.deviceId.localeCompare(b.deviceId);
}

export function wordFromRow(row: Record<string, unknown>): WordRecord {
  let definitions: string[] = [];
  try {
    const parsed: unknown = JSON.parse(String(row.definitions));
    if (Array.isArray(parsed)) definitions = parsed.filter((v) => typeof v === 'string');
  } catch {
    definitions = [];
  }
  return {
    id: String(row.id),
    simplified: String(row.simplified),
    traditional: String(row.traditional),
    pinyin: String(row.pinyin),
    definitions,
    note: String(row.note),
    sourceUrl: String(row.source_url),
    sourceTitle: String(row.source_title),
    contextSentence: String(row.context_sentence),
    hskLevel: row.hsk_level === null ? null : Number(row.hsk_level),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
    deletedAt: row.deleted_at === null ? null : Number(row.deleted_at),
    rev: Number(row.rev),
    deviceId: String(row.device_id),
    reviewStage: Number(row.review_stage),
    nextReviewAt: row.next_review_at === null ? null : Number(row.next_review_at),
    paused: Number(row.paused) === 1,
    mastered: Number(row.mastered) === 1,
    lapses: Number(row.lapses),
    lastReviewedAt: row.last_reviewed_at === null ? null : Number(row.last_reviewed_at),
  };
}

export function reviewLogFromRow(row: Record<string, unknown>): ReviewLogRecord {
  return {
    id: String(row.id),
    wordId: String(row.word_id),
    grade: String(row.grade),
    fromStage: Number(row.from_stage),
    toStage: Number(row.to_stage),
    reviewedAt: Number(row.reviewed_at),
    deviceId: String(row.device_id),
  };
}

export async function nextServerSeq(db: D1Database): Promise<number> {
  const row = await db
    .prepare(
      `UPDATE counters SET value = value + 1
        WHERE name = 'sync_seq'
        RETURNING value`
    )
    .first<{ value: number }>();
  if (!row) throw new Error('sync counter missing');
  return row.value;
}
