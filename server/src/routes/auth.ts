import { randomCode, randomId, randomToken, sha256Hex } from '../crypto';
import { ApiError, json, normalizeEmail, readJson, requireString } from '../http';
import { createMailSender } from '../mail';
import { verifyGoogleIdToken } from '../auth';
import type { Env } from '../types';

const CODE_TTL_MS = 10 * 60 * 1000;
const CODE_RATE_MS = 60 * 1000;
const CODE_HOURLY_LIMIT = 5;
const MAX_CODE_ATTEMPTS = 5;

interface UserRow {
  id: string;
  email: string;
  created_at: number;
}

function pepper(env: Env): string {
  if (env.EMAIL_CODE_PEPPER) return env.EMAIL_CODE_PEPPER;
  if (env.DEV_MODE === 'true') return 'dev-only-pepper';
  throw new ApiError(500, 'server_misconfigured', 'EMAIL_CODE_PEPPER is not configured');
}

function sessionTtlMs(env: Env): number {
  const days = Number(env.SESSION_TTL_DAYS ?? '30');
  return (Number.isFinite(days) && days > 0 ? days : 30) * 24 * 60 * 60 * 1000;
}

async function ensureUser(env: Env, email: string): Promise<UserRow> {
  const existing = await env.DB.prepare('SELECT id, email, created_at FROM users WHERE email = ?')
    .bind(email)
    .first<UserRow>();
  if (existing) return existing;
  const row: UserRow = {
    id: randomId('usr'),
    email,
    created_at: Date.now(),
  };
  await env.DB.prepare('INSERT INTO users(id, email, created_at) VALUES (?, ?, ?)')
    .bind(row.id, row.email, row.created_at)
    .run();
  return row;
}

async function ensureIdentity(
  env: Env,
  provider: string,
  subject: string,
  userId: string
): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO auth_identities(provider, subject, user_id, created_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(provider, subject) DO UPDATE SET user_id = excluded.user_id`
  )
    .bind(provider, subject, userId, Date.now())
    .run();
}

async function createSession(
  env: Env,
  user: UserRow,
  deviceId: string,
  deviceName: string
): Promise<{ token: string; expiresAt: string; user: { id: string; email: string } }> {
  const token = randomToken();
  const tokenHash = await sha256Hex(token);
  const now = Date.now();
  const expiresAt = now + sessionTtlMs(env);
  const sessionId = randomId('ses');
  await env.DB.batch([
    env.DB.prepare(
      'INSERT INTO sessions(id, user_id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?)'
    ).bind(sessionId, user.id, tokenHash, expiresAt, now),
    env.DB.prepare(
      `INSERT INTO devices(user_id, device_id, device_name, last_seen_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(user_id, device_id) DO UPDATE SET
         device_name = excluded.device_name,
         last_seen_at = excluded.last_seen_at`
    ).bind(user.id, deviceId, deviceName, now),
  ]);
  return {
    token,
    expiresAt: new Date(expiresAt).toISOString(),
    user: { id: user.id, email: user.email },
  };
}

function deviceFields(body: Record<string, unknown>): {
  deviceId: string;
  deviceName: string;
} {
  const deviceId = requireString(body.deviceId, 'deviceId', { max: 512 });
  const deviceName =
    body.deviceName === undefined || body.deviceName === null
      ? ''
      : requireString(body.deviceName, 'deviceName', { max: 512, trim: false });
  return { deviceId, deviceName };
}

export async function startEmailAuth(request: Request, env: Env): Promise<Response> {
  const body = await readJson(request);
  const email = normalizeEmail(body.email);
  const now = Date.now();
  const recent = await env.DB.prepare(
    'SELECT created_at FROM email_codes WHERE email = ? ORDER BY created_at DESC LIMIT 1'
  )
    .bind(email)
    .first<{ created_at: number }>();
  if (recent && now >= recent.created_at && now - recent.created_at < CODE_RATE_MS) {
    throw new ApiError(429, 'rate_limited', 'Please wait before requesting another code');
  }
  const hourly = await env.DB.prepare(
    'SELECT COUNT(*) AS count FROM email_codes WHERE email = ? AND created_at > ?'
  )
    .bind(email, now - 60 * 60 * 1000)
    .first<{ count: number }>();
  if (Number(hourly?.count ?? 0) >= CODE_HOURLY_LIMIT) {
    throw new ApiError(429, 'rate_limited', 'Too many verification requests');
  }

  const code = randomCode();
  const codeHash = await sha256Hex(code + pepper(env));
  const sender = createMailSender(env);
  if (env.DEV_MODE !== 'true' && 'configured' in sender && sender.configured === false) {
    throw new ApiError(503, 'mail_not_configured', 'Email delivery is not configured');
  }
  await env.DB.prepare(
    `INSERT INTO email_codes(email, code_hash, expires_at, attempts, created_at)
     VALUES (?, ?, ?, 0, ?)`
  )
    .bind(email, codeHash, now + CODE_TTL_MS, now)
    .run();
  try {
    await sender.send(
      email,
      'Your verification code',
      `Your verification code is ${code}. It expires in 10 minutes.`
    );
  } catch (error) {
    await env.DB.prepare('DELETE FROM email_codes WHERE email = ? AND code_hash = ?')
      .bind(email, codeHash)
      .run();
    if (error instanceof Error && error.message === 'mail_not_configured') {
      throw new ApiError(503, 'mail_not_configured', 'Email delivery is not configured');
    }
    throw error;
  }
  return json({ ok: true, expiresInSec: 600 });
}

export async function verifyEmailCode(request: Request, env: Env): Promise<Response> {
  const body = await readJson(request);
  const email = normalizeEmail(body.email);
  const code = requireString(body.code, 'code', { max: 6 });
  if (!/^\d{6}$/.test(code)) {
    throw new ApiError(400, 'invalid_code', 'Verification code is invalid');
  }
  const { deviceId, deviceName } = deviceFields(body);
  const now = Date.now();
  const row = await env.DB.prepare(
    `SELECT id, code_hash, expires_at, attempts
       FROM email_codes
      WHERE email = ? AND consumed_at IS NULL
      ORDER BY created_at DESC LIMIT 1`
  )
    .bind(email)
    .first<{ id: number; code_hash: string; expires_at: number; attempts: number }>();
  if (!row) throw new ApiError(400, 'invalid_code', 'Verification code is invalid');
  if (row.attempts >= MAX_CODE_ATTEMPTS) {
    throw new ApiError(400, 'too_many_attempts', 'Too many verification attempts');
  }
  if (row.expires_at <= now) {
    await env.DB.prepare('UPDATE email_codes SET consumed_at = ? WHERE id = ?')
      .bind(now, row.id)
      .run();
    throw new ApiError(400, 'code_expired', 'Verification code has expired');
  }
  const expected = await sha256Hex(code + pepper(env));
  if (expected !== row.code_hash) {
    const attempts = row.attempts + 1;
    await env.DB.prepare('UPDATE email_codes SET attempts = ? WHERE id = ?')
      .bind(attempts, row.id)
      .run();
    if (attempts >= MAX_CODE_ATTEMPTS) {
      await env.DB.prepare('UPDATE email_codes SET consumed_at = ? WHERE id = ?')
        .bind(now, row.id)
        .run();
      throw new ApiError(400, 'too_many_attempts', 'Too many verification attempts');
    }
    throw new ApiError(400, 'invalid_code', 'Verification code is invalid');
  }
  const consumed = await env.DB.prepare(
    'UPDATE email_codes SET consumed_at = ? WHERE id = ? AND consumed_at IS NULL'
  )
    .bind(now, row.id)
    .run();
  if ((consumed.meta?.changes ?? 0) !== 1) {
    throw new ApiError(400, 'invalid_code', 'Verification code is invalid');
  }
  const user = await ensureUser(env, email);
  await ensureIdentity(env, 'email', email, user.id);
  return json(await createSession(env, user, deviceId, deviceName));
}

export async function verifyGoogle(request: Request, env: Env): Promise<Response> {
  const body = await readJson(request);
  const idToken = requireString(body.idToken, 'idToken', { max: 16_384, trim: false });
  const { deviceId, deviceName } = deviceFields(body);
  const claims = await verifyGoogleIdToken(idToken, env);
  const email = normalizeEmail(claims.email);
  const user = await ensureUser(env, email);
  await ensureIdentity(env, 'google', claims.sub, user.id);
  return json(await createSession(env, user, deviceId, deviceName));
}
