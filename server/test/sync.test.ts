import { describe, expect, it } from "vitest";
import { request } from "./helpers";
import type { WordRecord } from "../src/types";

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
    body: JSON.stringify({ email, code, deviceId: "device-test" })
  });
  const data = (await verify.json()) as { token: string };
  return data.token;
}

function makeWord(id: string, overrides: Partial<WordRecord> = {}): WordRecord {
  return {
    id,
    simplified: "你好",
    traditional: "你好",
    pinyin: "ni3 hao3",
    definitions: ["hello"],
    note: "",
    sourceUrl: "",
    sourceTitle: "",
    contextSentence: "",
    hskLevel: 1,
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
    deletedAt: null,
    rev: 1,
    deviceId: "dev-a",
    reviewStage: 0,
    nextReviewAt: 1_700_000_300_000,
    paused: false,
    mastered: false,
    lapses: 0,
    lastReviewedAt: null,
    ...overrides
  };
}

describe("sync push and pull", () => {
  it("accepts records whose deviceId (last writer) differs from the pushing device", async () => {
    const token = await createUser("carol@example.com");
    const res = await request("/v1/sync/push", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        deviceId: "pushing-device",
        words: [makeWord("from-other", { deviceId: "local" })],
        reviewLogs: [
          { id: "log-other", wordId: "from-other", grade: "remembered", fromStage: 0, toStage: 1, reviewedAt: 1_700_000_010_000, deviceId: "other-device" }
        ]
      })
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { accepted: number; rejected: unknown[] };
    expect(body.rejected).toEqual([]);
    expect(body.accepted).toBe(2);
  });

  it("pushes and pulls records with server_seq pagination and isolation", async () => {
    const tokenA = await createUser("alice@example.com");
    const tokenB = await createUser("bob@example.com");

    const w1 = makeWord("w1", { deviceId: "dev-a" });
    const pushA = await request("/v1/sync/push", {
      method: "POST",
      headers: { Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({
        deviceId: "dev-a",
        words: [w1],
        reviewLogs: [
          {
            id: "log1",
            wordId: "w1",
            grade: "remembered",
            fromStage: 0,
            toStage: 1,
            reviewedAt: 1_700_000_010_000,
            deviceId: "dev-a"
          }
        ]
      })
    });
    expect(pushA.status).toBe(200);
    const pushARes = (await pushA.json()) as { accepted: number; cursor: string };
    expect(pushARes.accepted).toBe(2);

    const pullA = await request("/v1/sync/pull", {
      headers: { Authorization: `Bearer ${tokenA}` }
    });
    expect(pullA.status).toBe(200);
    const pullABody = (await pullA.json()) as {
      words: WordRecord[];
      reviewLogs: Array<{ id: string }>;
      hasMore: boolean;
    };
    expect(pullABody.words.length).toBe(1);
    expect(pullABody.words[0].id).toBe("w1");
    expect(pullABody.reviewLogs.length).toBe(1);
    expect(pullABody.hasMore).toBe(false);

    const pullB = await request("/v1/sync/pull", {
      headers: { Authorization: `Bearer ${tokenB}` }
    });
    const pullBBody = (await pullB.json()) as { words: WordRecord[] };
    expect(pullBBody.words.length).toBe(0);
  });

  it("paginates with hasMore and an opaque cursor", async () => {
    const token = await createUser("paging@example.com");
    const words = Array.from({ length: 3 }, (_, i) =>
      makeWord(`page-${i}`, { deviceId: "dev-a", updatedAt: 1000 + i })
    );
    await request("/v1/sync/push", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({ deviceId: "dev-a", words, reviewLogs: [] })
    });

    const first = await request("/v1/sync/pull?limit=2", {
      headers: { Authorization: `Bearer ${token}` }
    });
    const firstBody = (await first.json()) as {
      words: WordRecord[];
      cursor: string;
      hasMore: boolean;
    };
    expect(firstBody.words.length).toBe(2);
    expect(firstBody.hasMore).toBe(true);

    const second = await request(
      `/v1/sync/pull?limit=2&cursor=${encodeURIComponent(firstBody.cursor)}`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    const secondBody = (await second.json()) as {
      words: WordRecord[];
      hasMore: boolean;
    };
    expect(secondBody.words.length).toBe(1);
    expect(secondBody.hasMore).toBe(false);
    expect(secondBody.words[0].id).toBe("page-2");
  });

  it("paginates correctly when word and review-log server_seq values interleave", async () => {
    const token = await createUser("interleave@example.com");
    const word = makeWord("interleave-word", { deviceId: "dev-a" });
    const log = {
      id: "interleave-log",
      wordId: "interleave-word",
      grade: "remembered",
      fromStage: 0,
      toStage: 1,
      reviewedAt: 1000,
      deviceId: "dev-a"
    };
    await request("/v1/sync/push", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({ deviceId: "dev-a", words: [word], reviewLogs: [log] })
    });
    await request("/v1/sync/push", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({ deviceId: "dev-a", words: [], reviewLogs: [{ ...log, id: "interleave-log-2" }] })
    });

    const first = await request("/v1/sync/pull?limit=1", {
      headers: { Authorization: `Bearer ${token}` }
    });
    const firstBody = (await first.json()) as {
      words: WordRecord[];
      reviewLogs: Array<{ id: string }>;
      cursor: string;
      hasMore: boolean;
    };
    expect(firstBody.words.length + firstBody.reviewLogs.length).toBe(1);
    expect(firstBody.hasMore).toBe(true);

    const second = await request(
      `/v1/sync/pull?limit=1&cursor=${encodeURIComponent(firstBody.cursor)}`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    const secondBody = (await second.json()) as {
      words: WordRecord[];
      reviewLogs: Array<{ id: string }>;
      cursor: string;
      hasMore: boolean;
    };
    expect(secondBody.words.length + secondBody.reviewLogs.length).toBe(1);
    expect(secondBody.hasMore).toBe(true);

    const third = await request(
      `/v1/sync/pull?limit=1&cursor=${encodeURIComponent(secondBody.cursor)}`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    const thirdBody = (await third.json()) as {
      words: WordRecord[];
      reviewLogs: Array<{ id: string }>;
      hasMore: boolean;
    };
    expect(thirdBody.words.length + thirdBody.reviewLogs.length).toBe(1);
    expect(thirdBody.hasMore).toBe(false);
  });

  it("resolves conflicts by LWW: updatedAt > rev > deviceId", async () => {
    const token = await createUser("lww@example.com");

    await request("/v1/sync/push", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        deviceId: "dev-1",
        words: [makeWord("cw", { updatedAt: 1000, rev: 1, deviceId: "dev-1", note: "v1" })],
        reviewLogs: []
      })
    });

    const older = await request("/v1/sync/push", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        deviceId: "dev-2",
        words: [makeWord("cw", { updatedAt: 900, rev: 2, deviceId: "dev-2", note: "stale" })],
        reviewLogs: []
      })
    });
    const olderBody = (await older.json()) as { rejected: Array<{ id: string; reason: string }> };
    expect(olderBody.rejected).toEqual([{ id: "cw", reason: "stale" }]);

    const tieUpdated = await request("/v1/sync/push", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        deviceId: "dev-1",
        words: [makeWord("cw", { updatedAt: 1000, rev: 2, deviceId: "dev-1", note: "rev wins" })],
        reviewLogs: []
      })
    });
    const tieBody = (await tieUpdated.json()) as { accepted: number };
    expect(tieBody.accepted).toBe(1);

    const tieRevDeviceLoses = await request("/v1/sync/push", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        deviceId: "dev-0",
        words: [makeWord("cw", { updatedAt: 1000, rev: 2, deviceId: "dev-0", note: "loses" })],
        reviewLogs: []
      })
    });
    const tieDevBody = (await tieRevDeviceLoses.json()) as {
      rejected: Array<{ id: string; reason: string }>;
    };
    expect(tieDevBody.rejected).toEqual([{ id: "cw", reason: "stale" }]);

    const tieDevWins = await request("/v1/sync/push", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        deviceId: "dev-9",
        words: [makeWord("cw", { updatedAt: 1000, rev: 2, deviceId: "dev-9", note: "wins" })],
        reviewLogs: []
      })
    });
    expect(((await tieDevWins.json()) as { accepted: number }).accepted).toBe(1);
  });

  it("supports tombstones, reviewLog idempotency, and batch size guard", async () => {
    const token = await createUser("edge@example.com");

    const tombstone = makeWord("tomb", { deletedAt: 1_700_000_100_000, deviceId: "dev-1" });
    const res = await request("/v1/sync/push", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        deviceId: "dev-1",
        words: [tombstone],
        reviewLogs: [
          {
            id: "idem-log",
            wordId: "tomb",
            grade: "fuzzy",
            fromStage: 0,
            toStage: 0,
            reviewedAt: 1000,
            deviceId: "dev-1"
          }
        ]
      })
    });
    expect(res.status).toBe(200);

    const dupLog = await request("/v1/sync/push", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        deviceId: "dev-1",
        words: [],
        reviewLogs: [
          {
            id: "idem-log",
            wordId: "tomb",
            grade: "fuzzy",
            fromStage: 0,
            toStage: 0,
            reviewedAt: 1000,
            deviceId: "dev-1"
          }
        ]
      })
    });
    expect(dupLog.status).toBe(200);
    expect(((await dupLog.json()) as { accepted: number }).accepted).toBe(0);

    const hugeWords = Array.from({ length: 501 }, (_, i) => makeWord(`w_${i}`));
    const tooLarge = await request("/v1/sync/push", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({ deviceId: "dev-1", words: hugeWords, reviewLogs: [] })
    });
    expect(tooLarge.status).toBe(413);
  });
});
