import { GOOGLE_OAUTH_CLIENT_ID } from '../../config/flags';

const GOOGLE_AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';

export interface GoogleAuthOptions {
  clientId?: string;
  launchWebAuthFlow?: typeof chrome.identity.launchWebAuthFlow;
  getRedirectURL?: typeof chrome.identity.getRedirectURL;
  randomBytes?: (size: number) => Uint8Array;
}

export function isGoogleConfigured(clientId = GOOGLE_OAUTH_CLIENT_ID): boolean {
  return Boolean(clientId) && clientId !== 'PLACEHOLDER_GOOGLE_CLIENT_ID';
}

export function buildGoogleAuthUrl(clientId: string, nonce: string, redirectUri: string): string {
  const params = new URLSearchParams({
    client_id: clientId,
    response_type: 'id_token',
    response_mode: 'fragment',
    scope: 'openid email profile',
    redirect_uri: redirectUri,
    nonce
  });
  return `${GOOGLE_AUTH_ENDPOINT}?${params.toString()}`;
}

export function parseIdToken(redirectUrl: string): string | null {
  try {
    const parsed = new URL(redirectUrl);
    const params = new URLSearchParams(parsed.hash.replace(/^#/, ''));
    return params.get('id_token');
  } catch {
    return null;
  }
}

function randomNonce(size = 24): string {
  const bytes = crypto.getRandomValues(new Uint8Array(size));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function getGoogleIdToken(options: GoogleAuthOptions = {}): Promise<string> {
  const clientId = options.clientId ?? GOOGLE_OAUTH_CLIENT_ID;
  if (!isGoogleConfigured(clientId)) {
    throw new Error('google_not_configured');
  }
  const launch = options.launchWebAuthFlow ?? chrome.identity?.launchWebAuthFlow;
  const redirectUri = options.getRedirectURL?.() ?? chrome.identity.getRedirectURL();
  if (!redirectUri) throw new Error('google_identity_unavailable');
  if (!launch) throw new Error('google_identity_unavailable');

  const nonce = randomNonce();
  const interactive = true;
  const responseUrl = await launch({
    url: buildGoogleAuthUrl(clientId, nonce, redirectUri),
    interactive
  });
  if (!responseUrl) throw new Error('google_auth_cancelled');
  const idToken = parseIdToken(responseUrl);
  if (!idToken) throw new Error('google_auth_cancelled');
  return idToken;
}
