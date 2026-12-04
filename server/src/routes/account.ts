import { authenticate } from '../auth';
import { empty, json } from '../http';
import type { Env } from '../types';

export async function getMe(request: Request, env: Env): Promise<Response> {
  const { user } = await authenticate(request, env);
  const devices = await env.DB.prepare(
    `SELECT device_id, device_name, last_seen_at
       FROM devices WHERE user_id = ? ORDER BY last_seen_at DESC`
  )
    .bind(user.id)
    .all<{ device_id: string; device_name: string; last_seen_at: number }>();
  return json({
    user: {
      id: user.id,
      email: user.email,
      createdAt: new Date(user.createdAt).toISOString(),
    },
    devices: devices.results.map((row) => ({
      deviceId: row.device_id,
      deviceName: row.device_name,
      lastSeenAt: new Date(row.last_seen_at).toISOString(),
    })),
  });
}

export async function logout(request: Request, env: Env): Promise<Response> {
  const { sessionId } = await authenticate(request, env);
  await env.DB.prepare('DELETE FROM sessions WHERE id = ?').bind(sessionId).run();
  return empty();
}

export async function deleteAccount(request: Request, env: Env): Promise<Response> {
  const { user } = await authenticate(request, env);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM review_logs WHERE user_id = ?').bind(user.id),
    env.DB.prepare('DELETE FROM words WHERE user_id = ?').bind(user.id),
    env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(user.id),
    env.DB.prepare('DELETE FROM devices WHERE user_id = ?').bind(user.id),
    env.DB.prepare('DELETE FROM auth_identities WHERE user_id = ?').bind(user.id),
    env.DB.prepare('DELETE FROM users WHERE id = ?').bind(user.id),
  ]);
  return empty();
}
