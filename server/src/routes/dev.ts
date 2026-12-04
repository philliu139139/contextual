import { ApiError, json } from '../http';
import type { Env } from '../types';

export async function getOutbox(request: Request, env: Env): Promise<Response> {
  if (env.DEV_MODE !== 'true') {
    throw new ApiError(404, 'not_found', 'Not found');
  }
  const to = new URL(request.url).searchParams.get('to');
  if (!to) {
    throw new ApiError(400, 'invalid_request', 'to is required');
  }
  const rows = await env.DB.prepare(
    `SELECT id, to_email, subject, body, created_at
       FROM dev_outbox WHERE to_email = ?
      ORDER BY created_at DESC, id DESC LIMIT 20`
  )
    .bind(to.trim().toLowerCase())
    .all<{
      id: number;
      to_email: string;
      subject: string;
      body: string;
      created_at: number;
    }>();
  return json({
    messages: rows.results.map((row) => ({
      id: row.id,
      toEmail: row.to_email,
      subject: row.subject,
      body: row.body,
      createdAt: new Date(row.created_at).toISOString(),
    })),
  });
}
