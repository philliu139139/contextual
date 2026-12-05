import { base64UrlToBytes, sha256Hex } from './crypto';
import { ApiError } from './http';
import type { Env, GoogleClaims, Jwk, Jwks, JwksFetcher, SessionContext } from './types';

const GOOGLE_ISSUERS = new Set(['accounts.google.com', 'https://accounts.google.com']);

let cachedJwks: { url: string; expiresAt: number; keys: Jwk[] } | null = null;

const defaultJwksFetcher: JwksFetcher = async (url) => {
  const response = await fetch(url, {
    headers: { Accept: 'application/json' },
  });
  if (!response.ok) throw new Error(`JWKS fetch failed: ${response.status}`);
  return (await response.json()) as Jwks;
};

function decodeSegment<T>(segment: string): T {
  try {
    const text = new TextDecoder().decode(base64UrlToBytes(segment));
    return JSON.parse(text) as T;
  } catch {
    throw new ApiError(401, 'invalid_google_token', 'Malformed Google ID token');
  }
}

async function getJwks(env: Env, forceRefresh = false): Promise<Jwk[]> {
  const url = env.GOOGLE_JWKS_URL || 'https://www.googleapis.com/oauth2/v3/certs';
  const now = Date.now();
  if (!forceRefresh && cachedJwks && cachedJwks.url === url && cachedJwks.expiresAt > now) {
    return cachedJwks.keys;
  }
  const fetcher = env.JWKS_FETCHER ?? defaultJwksFetcher;
  const result = await fetcher(url);
  cachedJwks = { url, expiresAt: now + 60 * 60 * 1000, keys: result.keys };
  return result.keys;
}

async function importRsaKey(jwk: Jwk): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'jwk',
    { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: 'RS256', ext: true },
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify']
  );
}

export async function verifyGoogleIdToken(idToken: string, env: Env): Promise<GoogleClaims> {
  const clientId = env.GOOGLE_CLIENT_ID;
  if (!clientId || clientId === 'PLACEHOLDER_GOOGLE_CLIENT_ID') {
    throw new ApiError(501, 'google_not_configured', 'Google sign-in is not configured');
  }
  const parts = idToken.split('.');
  if (parts.length !== 3) {
    throw new ApiError(401, 'invalid_google_token', 'Malformed Google ID token');
  }
  const header = decodeSegment<{ alg?: string; kid?: string }>(parts[0]);
  const claims = decodeSegment<GoogleClaims>(parts[1]);
  if (header.alg !== 'RS256' || !header.kid) {
    throw new ApiError(401, 'invalid_google_token', 'Unsupported Google token');
  }

  let keys: Jwk[];
  try {
    keys = await getJwks(env);
  } catch (error) {
    console.error('JWKS fetch failed', error);
    throw new ApiError(500, 'jwks_unavailable', 'Unable to verify Google token');
  }
  let jwk = keys.find((key) => key.kid === header.kid);
  if (!jwk) {
    // Key may have rotated within the 1h cache TTL; refresh JWKS once before rejecting.
    try {
      keys = await getJwks(env, true);
      jwk = keys.find((key) => key.kid === header.kid);
    } catch (error) {
      console.error('JWKS refresh failed', error);
      throw new ApiError(500, 'jwks_unavailable', 'Unable to verify Google token');
    }
  }
  if (!jwk) {
    throw new ApiError(401, 'invalid_google_token', 'Signing key not found');
  }

  const nowSec = Math.floor(Date.now() / 1000);
  let valid = false;
  try {
    const key = await importRsaKey(jwk);
    valid = await crypto.subtle.verify(
      { name: 'RSASSA-PKCS1-v1_5' },
      key,
      base64UrlToBytes(parts[2]),
      new TextEncoder().encode(`${parts[0]}.${parts[1]}`)
    );
  } catch {
    valid = false;
  }
  if (!valid) {
    throw new ApiError(401, 'invalid_google_token', 'Invalid Google token signature');
  }
  if (!GOOGLE_ISSUERS.has(claims.iss)) {
    throw new ApiError(401, 'invalid_google_token', 'Invalid Google token issuer');
  }
  if (claims.aud !== clientId) {
    throw new ApiError(401, 'invalid_google_token', 'Invalid Google token audience');
  }
  if (!Number.isFinite(claims.exp) || claims.exp <= nowSec) {
    throw new ApiError(401, 'invalid_google_token', 'Google token has expired');
  }
  if (claims.email_verified !== true && claims.email_verified !== 'true') {
    throw new ApiError(401, 'invalid_google_token', 'Google email is not verified');
  }
  if (typeof claims.email !== 'string' || !claims.email) {
    throw new ApiError(401, 'invalid_google_token', 'Google token has no email');
  }
  return claims;
}

export function parseBearer(request: Request): string {
  const value = request.headers.get('Authorization') ?? '';
  const match = /^Bearer\s+(.+)$/i.exec(value);
  if (!match) {
    throw new ApiError(401, 'unauthorized', 'Missing or invalid bearer token');
  }
  return match[1];
}

export async function authenticate(request: Request, env: Env): Promise<SessionContext> {
  const token = parseBearer(request);
  const hash = await sha256Hex(token);
  const row = await env.DB.prepare(
    `SELECT s.id AS session_id, s.expires_at, u.id, u.email, u.created_at
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ?`
  )
    .bind(hash)
    .first<{
      session_id: string;
      expires_at: number;
      id: string;
      email: string;
      created_at: number;
    }>();
  if (!row) {
    throw new ApiError(401, 'unauthorized', 'Session not found');
  }
  if (row.expires_at <= Date.now()) {
    await env.DB.prepare('DELETE FROM sessions WHERE id = ?').bind(row.session_id).run();
    throw new ApiError(401, 'unauthorized', 'Session expired');
  }
  return {
    sessionId: row.session_id,
    user: { id: row.id, email: row.email, createdAt: row.created_at },
  };
}
