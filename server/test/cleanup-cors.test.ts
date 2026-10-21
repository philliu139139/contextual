import { describe, expect, it } from "vitest";
import { env } from "cloudflare:test";
import { runCleanup } from "../src/cleanup";
import { request } from "./helpers";

describe("cleanup and CORS", () => {
  it("removes only tombstones older than RETENTION_DAYS", async () => {
    const now = 2_000_000_000_000;
    const day = 24 * 60 * 60 * 1000;
    await env.DB.prepare("INSERT INTO users(id, email, created_at) VALUES (?, ?, ?)")
      .bind("cleanup-user", "cleanup@example.com", now)
      .run();
    const insert = (id: string, deletedAt: number | null) =>
      env.DB.prepare(
        `INSERT INTO words(
          user_id, id, simplified, traditional, pinyin, definitions, note,
          source_url, source_title, context_sentence, hsk_level, created_at,
          updated_at, deleted_at, rev, device_id, review_stage, next_review_at,
          paused, mastered, lapses, last_reviewed_at, server_seq
        ) VALUES (?, ?, 'x', 'x', 'x', '[]', '', '', '', '', NULL, ?, ?, ?, 1,
          'd', 0, NULL, 0, 0, 0, NULL, ?)`
      )
        .bind("cleanup-user", id, now, now, deletedAt, deletedAt === null ? 1 : 2);
    await env.DB.batch([
      insert("old-tombstone", now - 31 * day),
      insert("new-tombstone", now - 29 * day),
      insert("active", null)
    ]);
    await env.DB.prepare(
      "INSERT INTO email_codes(email, code_hash, expires_at, attempts, created_at) VALUES (?, ?, ?, 0, ?)"
    )
      .bind("expired@example.com", "hash", now - 1, now - 1000)
      .run();
    await env.DB.prepare(
      "INSERT INTO sessions(id, user_id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?)"
    )
      .bind("expired-session", "cleanup-user", "expired-hash", now - 1, now - 1000)
      .run();

    await runCleanup({ ...env, RETENTION_DAYS: "30" }, now);
    const words = await env.DB.prepare(
      "SELECT id FROM words WHERE user_id = ? ORDER BY id"
    )
      .bind("cleanup-user")
      .all<{ id: string }>();
    expect(words.results.map((row) => row.id)).toEqual(["active", "new-tombstone"]);
    const codes = await env.DB.prepare("SELECT id FROM email_codes WHERE email = ?")
      .bind("expired@example.com")
      .all();
    expect(codes.results.length).toBe(0);
    const sessions = await env.DB.prepare("SELECT id FROM sessions WHERE id = ?")
      .bind("expired-session")
      .all();
    expect(sessions.results.length).toBe(0);
  });

  it("returns 404 for dev outbox when DEV_MODE is false", async () => {
    const res = await request(
      "/dev/outbox?to=someone@example.com",
      {},
      { DEV_MODE: "false" }
    );
    expect(res.status).toBe(404);
  });

  it("handles CORS preflight for extension and configured origins", async () => {
    const extension = await request("/v1/health", {
      method: "OPTIONS",
      headers: { Origin: "chrome-extension://abcdefghijklmnop" }
    });
    expect(extension.status).toBe(204);
    expect(extension.headers.get("Access-Control-Allow-Origin")).toBe(
      "chrome-extension://abcdefghijklmnop"
    );

    const configured = await request(
      "/v1/health",
      {
        method: "OPTIONS",
        headers: { Origin: "https://app.example.com" }
      },
      { ALLOWED_ORIGINS: "https://app.example.com" }
    );
    expect(configured.status).toBe(204);
    expect(configured.headers.get("Access-Control-Allow-Origin")).toBe(
      "https://app.example.com"
    );
  });
});
