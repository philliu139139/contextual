import { authenticate } from '../auth';
import { ApiError, json, parseNonNegativeInt, readJson, requireString } from '../http';
import {
  REVIEW_LOG_LIMIT,
  WORD_LIMIT,
  compareVersion,
  isRecord,
  nextServerSeq,
  parseReviewLog,
  parseWord,
  reviewLogFromRow,
  wordFromRow,
} from '../sync';
import type { Env, ReviewLogRecord, WordRecord } from '../types';

interface ExistingWordRow {
  id: string;
  updated_at: number;
  rev: number;
  device_id: string;
}

function wordParams(userId: string, word: WordRecord, serverSeq: number): unknown[] {
  return [
    userId,
    word.id,
    word.simplified,
    word.traditional,
    word.pinyin,
    JSON.stringify(word.definitions),
    word.note,
    word.sourceUrl,
    word.sourceTitle,
    word.contextSentence,
    word.hskLevel,
    word.createdAt,
    word.updatedAt,
    word.deletedAt,
    word.rev,
    word.deviceId,
    word.reviewStage,
    word.nextReviewAt,
    word.paused ? 1 : 0,
    word.mastered ? 1 : 0,
    word.lapses,
    word.lastReviewedAt,
    serverSeq,
  ];
}

const UPSERT_WORD = `INSERT INTO words(
  user_id, id, simplified, traditional, pinyin, definitions, note, source_url,
  source_title, context_sentence, hsk_level, created_at, updated_at, deleted_at,
  rev, device_id, review_stage, next_review_at, paused, mastered, lapses,
  last_reviewed_at, server_seq
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(user_id, id) DO UPDATE SET
  simplified = excluded.simplified,
  traditional = excluded.traditional,
  pinyin = excluded.pinyin,
  definitions = excluded.definitions,
  note = excluded.note,
  source_url = excluded.source_url,
  source_title = excluded.source_title,
  context_sentence = excluded.context_sentence,
  hsk_level = excluded.hsk_level,
  created_at = excluded.created_at,
  updated_at = excluded.updated_at,
  deleted_at = excluded.deleted_at,
  rev = excluded.rev,
  device_id = excluded.device_id,
  review_stage = excluded.review_stage,
  next_review_at = excluded.next_review_at,
  paused = excluded.paused,
  mastered = excluded.mastered,
  lapses = excluded.lapses,
  last_reviewed_at = excluded.last_reviewed_at,
  server_seq = excluded.server_seq`;

export async function pushSync(request: Request, env: Env): Promise<Response> {
  const { user } = await authenticate(request, env);
  const body = await readJson(request);
  const deviceId = requireString(body.deviceId, 'deviceId', { max: 512 });
  if (!Array.isArray(body.words) || !Array.isArray(body.reviewLogs)) {
    throw new ApiError(400, 'invalid_request', 'words and reviewLogs must be arrays');
  }
  if (body.words.length > WORD_LIMIT || body.reviewLogs.length > REVIEW_LOG_LIMIT) {
    throw new ApiError(413, 'batch_too_large', 'Sync batch exceeds the allowed size');
  }

  const rejected: Array<{ id: string; reason: string }> = [];
  let accepted = 0;
  let maxSeq = await currentMaxSeq(env, user.id);

  const seenWordIds = new Set<string>();
  for (const raw of body.words) {
    let word: WordRecord;
    try {
      word = parseWord(raw);
      // word.deviceId is the record's last-writer id (LWW tiebreak), not necessarily the pushing device:
      // records pulled from other devices, imported, or created before sign-in keep their own deviceId.
      if (seenWordIds.has(word.id)) {
        throw new ApiError(400, 'invalid_record', 'Duplicate word id in batch');
      }
      seenWordIds.add(word.id);
    } catch {
      const id = isRecord(raw) && typeof raw.id === 'string' ? raw.id : 'unknown';
      rejected.push({ id, reason: 'invalid_record' });
      continue;
    }
    const existing = await env.DB.prepare(
      'SELECT id, updated_at, rev, device_id FROM words WHERE user_id = ? AND id = ?'
    )
      .bind(user.id, word.id)
      .first<ExistingWordRow>();
    if (
      existing &&
      compareVersion(word, {
        ...word,
        updatedAt: existing.updated_at,
        rev: existing.rev,
        deviceId: existing.device_id,
      }) <= 0
    ) {
      rejected.push({ id: word.id, reason: 'stale' });
      continue;
    }
    const seq = await nextServerSeq(env.DB);
    await env.DB.prepare(UPSERT_WORD)
      .bind(...wordParams(user.id, word, seq))
      .run();
    accepted++;
    maxSeq = Math.max(maxSeq, seq);
  }

  const seenLogIds = new Set<string>();
  for (const raw of body.reviewLogs) {
    let log: ReviewLogRecord;
    try {
      log = parseReviewLog(raw);
      // reviewLog.deviceId is the device that recorded the review; first-login uploads include logs from others.
      if (seenLogIds.has(log.id)) continue;
      seenLogIds.add(log.id);
    } catch {
      const id = isRecord(raw) && typeof raw.id === 'string' ? raw.id : 'unknown';
      rejected.push({ id, reason: 'invalid_record' });
      continue;
    }
    const seq = await nextServerSeq(env.DB);
    const result = await env.DB.prepare(
      `INSERT INTO review_logs(
         user_id, id, word_id, grade, from_stage, to_stage, reviewed_at, device_id, server_seq
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id, id) DO NOTHING`
    )
      .bind(
        user.id,
        log.id,
        log.wordId,
        log.grade,
        log.fromStage,
        log.toStage,
        log.reviewedAt,
        log.deviceId,
        seq
      )
      .run();
    if (result.meta.changes > 0) {
      accepted++;
      maxSeq = Math.max(maxSeq, seq);
    }
  }

  await env.DB.prepare(
    `INSERT INTO devices(user_id, device_id, device_name, last_seen_at)
     VALUES (?, ?, '', ?)
     ON CONFLICT(user_id, device_id) DO UPDATE SET last_seen_at = excluded.last_seen_at`
  )
    .bind(user.id, deviceId, Date.now())
    .run();

  return json({ accepted, rejected, cursor: String(maxSeq) });
}

async function currentMaxSeq(env: Env, userId: string): Promise<number> {
  const word = await env.DB.prepare(
    'SELECT COALESCE(MAX(server_seq), 0) AS seq FROM words WHERE user_id = ?'
  )
    .bind(userId)
    .first<{ seq: number }>();
  const log = await env.DB.prepare(
    'SELECT COALESCE(MAX(server_seq), 0) AS seq FROM review_logs WHERE user_id = ?'
  )
    .bind(userId)
    .first<{ seq: number }>();
  return Math.max(Number(word?.seq ?? 0), Number(log?.seq ?? 0));
}

function parseCursor(value: string | null): number {
  if (!value) return 0;
  if (!/^\d+$/.test(value)) {
    throw new ApiError(400, 'invalid_cursor', 'cursor is invalid');
  }
  const cursor = Number(value);
  if (!Number.isSafeInteger(cursor)) {
    throw new ApiError(400, 'invalid_cursor', 'cursor is invalid');
  }
  return cursor;
}

export async function pullSync(request: Request, env: Env): Promise<Response> {
  const { user } = await authenticate(request, env);
  const url = new URL(request.url);
  const cursor = parseCursor(url.searchParams.get('cursor'));
  const limit = parseNonNegativeInt(url.searchParams.get('limit'), 100);
  if (!Number.isInteger(limit) || limit < 1 || limit > 500) {
    throw new ApiError(400, 'invalid_limit', 'limit must be between 1 and 500');
  }

  const wordRows = await env.DB.prepare(
    `SELECT * FROM words
      WHERE user_id = ? AND server_seq > ?
      ORDER BY server_seq ASC LIMIT ?`
  )
    .bind(user.id, cursor, limit)
    .all<Record<string, unknown>>();
  const logRows = await env.DB.prepare(
    `SELECT * FROM review_logs
      WHERE user_id = ? AND server_seq > ?
      ORDER BY server_seq ASC LIMIT ?`
  )
    .bind(user.id, cursor, limit)
    .all<Record<string, unknown>>();

  const all = [
    ...wordRows.results.map((row) => ({ seq: Number(row.server_seq), kind: 'word' as const, row })),
    ...logRows.results.map((row) => ({ seq: Number(row.server_seq), kind: 'log' as const, row })),
  ]
    .sort((a, b) => a.seq - b.seq)
    .slice(0, limit);
  const hasMoreWithinFetched = wordRows.results.length + logRows.results.length > all.length;

  const words = all.filter((item) => item.kind === 'word').map((item) => wordFromRow(item.row));
  const reviewLogs = all
    .filter((item) => item.kind === 'log')
    .map((item) => reviewLogFromRow(item.row));
  const nextCursor = all.length ? String(all[all.length - 1].seq) : String(cursor);

  let hasMore = hasMoreWithinFetched;
  if (all.length && !hasMore) {
    const wordMore = await env.DB.prepare(
      'SELECT 1 AS found FROM words WHERE user_id = ? AND server_seq > ? LIMIT 1'
    )
      .bind(user.id, Number(nextCursor))
      .first();
    const logMore = await env.DB.prepare(
      'SELECT 1 AS found FROM review_logs WHERE user_id = ? AND server_seq > ? LIMIT 1'
    )
      .bind(user.id, Number(nextCursor))
      .first();
    hasMore = !!(wordMore || logMore);
  }
  return json({ words, reviewLogs, cursor: nextCursor, hasMore });
}
