import { beforeAll, describe, expect, it } from "vitest";
import { generateTestKey, signGoogleIdToken, type TestKey } from "./google-tokens";
import { request } from "./helpers";

describe("google authentication", () => {
  let key: TestKey;
  let otherKey: TestKey;

  beforeAll(async () => {
    key = await generateTestKey("g-key-1");
    otherKey = await generateTestKey("g-key-2");
  });

  function mockEnv() {
    return {
      GOOGLE_CLIENT_ID: "client-abc",
      JWKS_FETCHER: async () => ({ keys: [key.jwk] })
    };
  }

  it("returns 501 when GOOGLE_CLIENT_ID is unconfigured or placeholder", async () => {
    const res = await request(
      "/v1/auth/google/verify",
      {
        method: "POST",
        body: JSON.stringify({ idToken: "dummy", deviceId: "d1" })
      },
      { GOOGLE_CLIENT_ID: "PLACEHOLDER_GOOGLE_CLIENT_ID" }
    );
    expect(res.status).toBe(501);
    const data = (await res.json()) as { error: { code: string } };
    expect(data.error.code).toBe("google_not_configured");
  });

  it("verifies a valid token and merges with existing email account", async () => {
    const email = "shared@example.com";
    await request("/v1/auth/email/start", {
      method: "POST",
      body: JSON.stringify({ email })
    });
    const outboxRes = await request(`/dev/outbox?to=${encodeURIComponent(email)}`);
    const outbox = (await outboxRes.json()) as { messages: Array<{ body: string }> };
    const code = /code is (\d{6})/.exec(outbox.messages[0].body)![1];
    const emailVerify = await request("/v1/auth/email/verify", {
      method: "POST",
      body: JSON.stringify({ email, code, deviceId: "dev-email" })
    });
    const emailUser = (await emailVerify.json()) as { user: { id: string } };

    const nowSec = Math.floor(Date.now() / 1000);
    const validToken = await signGoogleIdToken(key, {
      iss: "https://accounts.google.com",
      aud: "client-abc",
      exp: nowSec + 3600,
      email,
      email_verified: true,
      sub: "google-sub-1"
    });

    const res = await request(
      "/v1/auth/google/verify",
      {
        method: "POST",
        body: JSON.stringify({ idToken: validToken, deviceId: "dev-google" })
      },
      mockEnv()
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { user: { id: string; email: string } };
    expect(body.user.id).toBe(emailUser.user.id);
    expect(body.user.email).toBe(email);
  });

  it("rejects invalid aud, wrong iss, expired, unverified email, and unknown kid", async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const baseClaims = {
      iss: "https://accounts.google.com",
      aud: "client-abc",
      exp: nowSec + 3600,
      email: "bad@example.com",
      email_verified: true,
      sub: "sub-x"
    };

    const wrongAud = await signGoogleIdToken(key, { ...baseClaims, aud: "wrong-aud" });
    const resAud = await request(
      "/v1/auth/google/verify",
      { method: "POST", body: JSON.stringify({ idToken: wrongAud, deviceId: "d" }) },
      mockEnv()
    );
    expect(resAud.status).toBe(401);

    const wrongIss = await signGoogleIdToken(key, { ...baseClaims, iss: "https://attacker.test" });
    const resIss = await request(
      "/v1/auth/google/verify",
      { method: "POST", body: JSON.stringify({ idToken: wrongIss, deviceId: "d" }) },
      mockEnv()
    );
    expect(resIss.status).toBe(401);

    const expired = await signGoogleIdToken(key, { ...baseClaims, exp: nowSec - 10 });
    const resExp = await request(
      "/v1/auth/google/verify",
      { method: "POST", body: JSON.stringify({ idToken: expired, deviceId: "d" }) },
      mockEnv()
    );
    expect(resExp.status).toBe(401);

    const unverified = await signGoogleIdToken(key, { ...baseClaims, email_verified: false });
    const resUnver = await request(
      "/v1/auth/google/verify",
      { method: "POST", body: JSON.stringify({ idToken: unverified, deviceId: "d" }) },
      mockEnv()
    );
    expect(resUnver.status).toBe(401);

    const wrongKidToken = await signGoogleIdToken(otherKey, baseClaims);
    const resKid = await request(
      "/v1/auth/google/verify",
      { method: "POST", body: JSON.stringify({ idToken: wrongKidToken, deviceId: "d" }) },
      mockEnv()
    );
    expect(resKid.status).toBe(401);
  });

  it("accepts both documented issuers", async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    for (const [index, iss] of ["accounts.google.com", "https://accounts.google.com"].entries()) {
      const token = await signGoogleIdToken(key, {
        iss,
        aud: "client-abc",
        exp: nowSec + 3600,
        email: `issuer-${index}@example.com`,
        email_verified: true,
        sub: `issuer-sub-${index}`
      });
      const res = await request(
        "/v1/auth/google/verify",
        { method: "POST", body: JSON.stringify({ idToken: token, deviceId: "issuer-device" }) },
        mockEnv()
      );
      expect(res.status).toBe(200);
    }
  });
});
