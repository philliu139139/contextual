import type { ReviewLog, WordEntry } from '../wordbook/schema';

export interface ApiErrorPayload {
  error?: { code?: string; message?: string };
}

export class SyncApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string
  ) {
    super(message);
    this.name = 'SyncApiError';
  }
}

export interface SessionUser {
  id: string;
  email: string;
}

export interface AuthResponse {
  token: string;
  expiresAt: string | number;
  user: SessionUser;
}

export interface PushResponse {
  accepted: number;
  rejected: Array<{ id: string; reason: string }>;
  cursor: string;
}

export interface PullResponse {
  words: WordEntry[];
  reviewLogs: ReviewLog[];
  cursor: string;
  hasMore: boolean;
}

export interface SyncApi {
  startEmail(email: string): Promise<{ ok: true; expiresInSec: number }>;
  verifyEmail(input: {
    email: string;
    code: string;
    deviceId: string;
    deviceName?: string;
  }): Promise<AuthResponse>;
  verifyGoogle(input: {
    idToken: string;
    deviceId: string;
    deviceName?: string;
  }): Promise<AuthResponse>;
  me(token: string): Promise<{
    user: { id: string; email: string; createdAt: number };
    devices: Array<{ deviceId: string; deviceName: string; lastSeenAt: number }>;
  }>;
  logout(token: string): Promise<void>;
  push(
    token: string,
    input: { deviceId: string; words: WordEntry[]; reviewLogs: ReviewLog[] }
  ): Promise<PushResponse>;
  pull(token: string, cursor: string, limit?: number): Promise<PullResponse>;
  deleteAccount(token: string): Promise<void>;
}

export interface ApiClientOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

const STATUS_CODES: Record<number, string> = {
  400: 'bad_request',
  401: 'unauthorized',
  403: 'forbidden',
  404: 'not_found',
  409: 'conflict',
  413: 'batch_too_large',
  429: 'rate_limited',
  500: 'server_error',
  501: 'google_not_configured'
};

export function normalizeBaseUrl(value: string): string {
  return value.trim().replace(/\/+$/, '');
}

async function request<T>(
  baseUrl: string,
  path: string,
  options: ApiClientOptions & {
    method?: string;
    token?: string;
    body?: unknown;
  }
): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? 15000);
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  if (options.token) headers.Authorization = `Bearer ${options.token}`;

  let response: Response;
  try {
    response = await (options.fetchImpl ?? fetch)(`${normalizeBaseUrl(baseUrl)}${path}`, {
      method: options.method ?? 'GET',
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: controller.signal
    });
  } catch (error) {
    if (controller.signal.aborted) {
      throw new SyncApiError(408, 'request_timeout', 'The sync request timed out.');
    }
    throw new SyncApiError(
      0,
      'network_error',
      error instanceof Error ? error.message : 'Network request failed.'
    );
  } finally {
    clearTimeout(timeout);
  }

  const text = await response.text();
  let payload: unknown = undefined;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = undefined;
    }
  }
  if (!response.ok) {
    const errorPayload = payload as ApiErrorPayload | undefined;
    const code =
      errorPayload?.error?.code ?? STATUS_CODES[response.status] ?? `http_${response.status}`;
    const message = errorPayload?.error?.message ?? response.statusText;
    throw new SyncApiError(response.status, code, message);
  }
  return payload as T;
}

export function createSyncApi(baseUrl: string, options: ApiClientOptions = {}): SyncApi {
  return {
    startEmail: (email) =>
      request(baseUrl, '/v1/auth/email/start', {
        ...options,
        method: 'POST',
        body: { email }
      }),
    verifyEmail: (input) =>
      request(baseUrl, '/v1/auth/email/verify', { ...options, method: 'POST', body: input }),
    verifyGoogle: (input) =>
      request(baseUrl, '/v1/auth/google/verify', { ...options, method: 'POST', body: input }),
    me: (token) => request(baseUrl, '/v1/me', { ...options, token }),
    logout: (token) =>
      request<void>(baseUrl, '/v1/auth/logout', { ...options, method: 'POST', token }),
    push: (token, input) =>
      request(baseUrl, '/v1/sync/push', { ...options, method: 'POST', token, body: input }),
    pull: (token, cursor, limit = 500) => {
      const params = new URLSearchParams({ limit: String(Math.min(limit, 500)) });
      if (cursor) params.set('cursor', cursor);
      return request(baseUrl, `/v1/sync/pull?${params}`, { ...options, token });
    },
    deleteAccount: (token) =>
      request<void>(baseUrl, '/v1/account', { ...options, method: 'DELETE', token })
  };
}
