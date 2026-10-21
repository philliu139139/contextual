import { describe, expect, it } from "vitest";
import { env } from "cloudflare:test";
import { request } from "./helpers";

describe("email authentication flow", () => {
  it("runs the full lifecycle: start -> read outbox -> verify -> /me", async () => {
    const email = "learner@example.com";
    const startRes = await request("/v1/auth/email/start", {
      method: "POST",
      body: JSON.stringify({ email })
    });
    expect(startRes.status).toBe(200);
    const startBody = (await startRes.json()) as { ok: boolean; expiresInSec: number };
    expect(startBody.ok).toBe(true);
    expect(startBody.expiresInSec).toBe(600);

    const outboxRes = await request(`/dev/outbox?to=${encodeURIComponent(email)}`);
    expect(outboxRes.status).toBe(200);
    const outbox = (await outboxRes.json()) as {
      messages: Array<{ body: string; toEmail: string }>;
    };
    expect(outbox.messages.length).toBeGreaterThan(0);
    const match = /code is (\d{6})/.exec(outbox.messages[0].body);
    expect(match).not.toBeNull();
    const code = match![1];

    const verifyRes = await request("/v1/auth/email/verify", {
      method: "POST",
      body: JSON.stringify({
        email,
        code,
        deviceId: "dev-1",
        deviceName: "MacBook Air"
      })
    });
    expect(verifyRes.status).toBe(200);
    const session = (await verifyRes.json()) as {
      token: string;
      expiresAt: string;
      user: { id: string; email: string };
    };
    expect(session.token).toBeTruthy();
    expect(session.user.email).toBe(email);

    const meRes = await request("/v1/me", {
      headers: { Authorization: `Bearer ${session.token}` }
    });
    expect(meRes.status).toBe(200);
    const me = (await meRes.json()) as {
      user: { id: string; email: string };
      devices: Array<{ deviceId: string; deviceName: string }>;
    };
    expect(me.user.id).toBe(session.user.id);
    expect(me.devices).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ deviceId: "dev-1", deviceName: "MacBook Air" })
      ])
    );
  });

  it("rate limits start within 60s and rolls up hourly", async () => {
    const email = "fast@example.com";
    const first = await request("/v1/auth/email/start", {
      method: "POST",
      body: JSON.stringify({ email })
    });
    expect(first.status).toBe(200);

    const second = await request("/v1/auth/email/start", {
      method: "POST",
      body: JSON.stringify({ email })
    });
    expect(second.status).toBe(429);
    const err = (await second.json()) as { error: { code: string } };
    expect(err.error.code).toBe("rate_limited");

    await env.DB.prepare("UPDATE email_codes SET created_at = created_at - 61000 WHERE email = ?")
      .bind(email)
      .run();
    for (let i = 0; i < 4; i++) {
      const res = await request("/v1/auth/email/start", {
        method: "POST",
        body: JSON.stringify({ email })
      });
      expect(res.status).toBe(200);
      await env.DB.prepare(
        "UPDATE email_codes SET created_at = created_at - 61000 WHERE email = ?"
      )
        .bind(email)
        .run();
    }
    const hourly = await request("/v1/auth/email/start", {
      method: "POST",
      body: JSON.stringify({ email })
    });
    expect(hourly.status).toBe(429);
    expect(((await hourly.json()) as { error: { code: string } }).error.code).toBe(
      "rate_limited"
    );
  });

  it("locks out after 5 wrong attempts and detects expiration", async () => {
    const email = "lockout@example.com";
    await request("/v1/auth/email/start", {
      method: "POST",
      body: JSON.stringify({ email })
    });

    for (let i = 0; i < 4; i++) {
      const res = await request("/v1/auth/email/verify", {
        method: "POST",
        body: JSON.stringify({ email, code: "000000", deviceId: "d1" })
      });
      expect(res.status).toBe(400);
      const data = (await res.json()) as { error: { code: string } };
      expect(data.error.code).toBe("invalid_code");
    }

    const fifth = await request("/v1/auth/email/verify", {
      method: "POST",
      body: JSON.stringify({ email, code: "000000", deviceId: "d1" })
    });
    expect(fifth.status).toBe(400);
    const fifthData = (await fifth.json()) as { error: { code: string } };
    expect(fifthData.error.code).toBe("too_many_attempts");

    const expiredEmail = "expired@example.com";
    await request("/v1/auth/email/start", {
      method: "POST",
      body: JSON.stringify({ email: expiredEmail })
    });
    await env.DB.prepare("UPDATE email_codes SET expires_at = 1 WHERE email = ?")
      .bind(expiredEmail)
      .run();
    const expired = await request("/v1/auth/email/verify", {
      method: "POST",
      body: JSON.stringify({ email: expiredEmail, code: "000000", deviceId: "d1" })
    });
    expect(expired.status).toBe(400);
    expect(((await expired.json()) as { error: { code: string } }).error.code).toBe(
      "code_expired"
    );
  });

  it("returns mail_not_configured outside DEV_MODE and server_misconfigured without a pepper", async () => {
    const mail = await request(
      "/v1/auth/email/start",
      {
        method: "POST",
        body: JSON.stringify({ email: "prod-mail@example.com" })
      },
      { DEV_MODE: "false", EMAIL_CODE_PEPPER: "prod-pepper" }
    );
    expect(mail.status).toBe(503);
    expect(((await mail.json()) as { error: { code: string } }).error.code).toBe(
      "mail_not_configured"
    );

    const pepper = await request(
      "/v1/auth/email/start",
      {
        method: "POST",
        body: JSON.stringify({ email: "prod-pepper@example.com" })
      },
      { DEV_MODE: "false", EMAIL_CODE_PEPPER: "" }
    );
    expect(pepper.status).toBe(500);
    expect(((await pepper.json()) as { error: { code: string } }).error.code).toBe(
      "server_misconfigured"
    );
  });
});
