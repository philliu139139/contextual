import { base64Url } from "./helpers";

export interface TestKey {
  kid: string;
  privateKey: CryptoKey;
  jwk: {
    kid: string;
    kty: string;
    n: string;
    e: string;
    alg: string;
    use: string;
  };
}

export async function generateTestKey(kid = "test-kid-1"): Promise<TestKey> {
  const pair = (await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256"
    },
    true,
    ["sign", "verify"]
  )) as CryptoKeyPair;
  const publicJwk = (await crypto.subtle.exportKey("jwk", pair.publicKey)) as JsonWebKey;
  return {
    kid,
    privateKey: pair.privateKey,
    jwk: {
      kid,
      kty: publicJwk.kty ?? "RSA",
      n: publicJwk.n ?? "",
      e: publicJwk.e ?? "",
      alg: "RS256",
      use: "sig"
    }
  };
}

export async function signGoogleIdToken(
  key: TestKey,
  claims: Record<string, unknown>,
  headerOverride: Record<string, unknown> = {}
): Promise<string> {
  const header = {
    alg: "RS256",
    kid: key.kid,
    typ: "JWT",
    ...headerOverride
  };
  const enc = new TextEncoder();
  const headerPart = base64Url(enc.encode(JSON.stringify(header)));
  const claimsPart = base64Url(enc.encode(JSON.stringify(claims)));
  const payload = `${headerPart}.${claimsPart}`;
  const sig = await crypto.subtle.sign(
    { name: "RSASSA-PKCS1-v1_5" },
    key.privateKey,
    enc.encode(payload)
  );
  return `${payload}.${base64Url(new Uint8Array(sig))}`;
}
