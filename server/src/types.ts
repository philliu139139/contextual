import type { D1Migration } from '@cloudflare/vitest-pool-workers/config';

export interface Env {
  DB: D1Database;
  DEV_MODE?: string;
  EMAIL_CODE_PEPPER?: string;
  RETENTION_DAYS?: string;
  SESSION_TTL_DAYS?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_JWKS_URL?: string;
  ALLOWED_ORIGINS?: string;
  JWKS_FETCHER?: JwksFetcher;
  TEST_MIGRATIONS?: D1Migration[];
}

export interface WordRecord {
  id: string;
  simplified: string;
  traditional: string;
  pinyin: string;
  definitions: string[];
  note: string;
  sourceUrl: string;
  sourceTitle: string;
  contextSentence: string;
  hskLevel: number | null;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
  rev: number;
  deviceId: string;
  reviewStage: number;
  nextReviewAt: number | null;
  paused: boolean;
  mastered: boolean;
  lapses: number;
  lastReviewedAt: number | null;
}

export interface ReviewLogRecord {
  id: string;
  wordId: string;
  grade: string;
  fromStage: number;
  toStage: number;
  reviewedAt: number;
  deviceId: string;
}

export interface AuthUser {
  id: string;
  email: string;
  createdAt: number;
}

export interface SessionContext {
  sessionId: string;
  user: AuthUser;
}

export interface Jwk {
  kid: string;
  kty: string;
  n: string;
  e: string;
  alg?: string;
  use?: string;
}

export interface Jwks {
  keys: Jwk[];
}

export type JwksFetcher = (url: string) => Promise<Jwks>;

export interface MailSender {
  send(to: string, subject: string, body: string): Promise<void>;
}

export interface GoogleClaims {
  iss: string;
  aud: string;
  exp: number;
  email: string;
  email_verified: boolean | string;
  sub: string;
}
