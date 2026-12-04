import type { Env } from './types';

export async function runCleanup(env: Env, now = Date.now()): Promise<void> {
  const days = Number(env.RETENTION_DAYS ?? '30');
  const retentionDays = Number.isFinite(days) && days >= 0 ? days : 30;
  const cutoff = now - retentionDays * 24 * 60 * 60 * 1000;
  await env.DB.batch([
    env.DB.prepare('DELETE FROM words WHERE deleted_at IS NOT NULL AND deleted_at < ?').bind(
      cutoff
    ),
    env.DB.prepare('DELETE FROM email_codes WHERE expires_at <= ?').bind(now),
    env.DB.prepare('DELETE FROM sessions WHERE expires_at <= ?').bind(now),
  ]);
}
