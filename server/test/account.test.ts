import { describe, expect, it } from "vitest";
import { request } from "./helpers";

async function createUser(email: string): Promise<string> {
  await request("/v1/auth/email/start", {
    method: "POST",
    body: JSON.stringify({ email })
  });
  const outboxRes = await request(`/dev/outbox?to=${encodeURIComponent(email)}`);
  const outbox = (await outboxRes.json()) as { messages: Array<{ body: string }> };
  const code = /code is (\d{6})/.exec(outbox.messages[0].body)![1];
  const verify = await request("/v1/auth/email/verify", {
    method: "POST",
    body: JSON.stringify({ email, code, deviceId: "account-device" })
  });
  return ((await verify.json()) as { token: string }).token;
}

describe("account lifecycle", () => {
  it("logs out the current session", async () => {
    const token = await createUser("logout@example.com");
    const logout = await request("/v1/auth/logout", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` }
    });
    expect(logout.status).toBe(204);
    const me = await request("/v1/me", {
      headers: { Authorization: `Bearer ${token}` }
    });
    expect(me.status).toBe(401);
  });

  it("physically deletes all user data", async () => {
    const token = await createUser("delete@example.com");
    await request("/v1/sync/push", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        deviceId: "account-device",
        words: [
          {
            id: "delete-word",
            simplified: "删",
            traditional: "刪",
            pinyin: "shan1",
            definitions: ["delete"],
            note: "",
            sourceUrl: "",
            sourceTitle: "",
            contextSentence: "",
            hskLevel: 2,
            createdAt: 1,
            updatedAt: 2,
            deletedAt: null,
            rev: 1,
            deviceId: "account-device",
            reviewStage: 0,
            nextReviewAt: null,
            paused: false,
            mastered: false,
            lapses: 0,
            lastReviewedAt: null
          }
        ],
        reviewLogs: [
          {
            id: "delete-log",
            wordId: "delete-word",
            grade: "forgot",
            fromStage: 0,
            toStage: 0,
            reviewedAt: 2,
            deviceId: "account-device"
          }
        ]
      })
    });
    const deletion = await request("/v1/account", {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` }
    });
    expect(deletion.status).toBe(204);
    const me = await request("/v1/me", {
      headers: { Authorization: `Bearer ${token}` }
    });
    expect(me.status).toBe(401);
  });
});
