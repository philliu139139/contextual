import assert from "node:assert/strict";
import { fetchHandler, resetBudgetTripForTests } from "../src/index.js";

class MemoryKV {
  values = new Map();
  async get(key, type) {
    const value = this.values.get(key);
    if (value === undefined) return null;
    return type === "json" ? JSON.parse(value) : value;
  }
  async put(key, value) { this.values.set(key, String(value)); }
  async delete(key) { this.values.delete(key); }
}

const extensionId = "abcdefghijklmnopabcdefghijklmnop";
const origin = "http://localhost:8787";
const installId = "123e4567-e89b-42d3-a456-426614174000";
const baseEnv = {
  PROVIDER: "workers-ai",
  MODEL_VERSION: "@cf/zai-org/glm-4.7-flash",
  PROMPT_VERSION: "test-v1",
  EXTENSION_ID: extensionId,
  CACHE: new MemoryKV(),
  AI: {
    async run(_model, args) {
      if (args.messages[0].content.includes("\"translation\"")) {
        return { response: `<think>aligning</think>\n\n\`\`\`json\n{"translation":"Friends are kind.","pairs":[["朋友","Friends"],["友善","iends"]],"groups":[]}\n\`\`\`` };
      }
      return { response: "朋友在本句中指友善的人。" };
    }
  }
};

function request(path, { method = "POST", body, headers = {} } = {}) {
  const allHeaders = new Headers({ Origin: origin, ...headers });
  if (method === "POST") {
    allHeaders.set("Content-Type", "application/json");
    allHeaders.set("X-Install-Id", installId);
    allHeaders.set("X-Request-Id", crypto.randomUUID());
  }
  return new Request(`http://localhost:8787${path}`, {
    method,
    headers: allHeaders,
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body)
  });
}

async function call(env, path, options) {
  const response = await fetchHandler(request(path, options), env);
  return { response, body: response.status === 204 ? null : await response.json() };
}

const alignInput = {
  paragraph: "朋友很友善。",
  tokens: [{ id: "tok-1", t: "朋友" }],
  lang: "zh",
  target: "en"
};

{
  const env = { ...baseEnv, CACHE: new MemoryKV() };
  const { response, body } = await call(env, "/v1/align", { body: alignInput });
  assert.equal(response.status, 200);
  assert.equal(body.translation, "Friends are kind.");
  assert.deepEqual(body.links[0], { t: "tok-1", e: "Friends", span: [0, 7], status: "ok" });
  if (body.links[1]) assert.equal(body.links[1].status, "待确认", "word fragments must be rejected");
  assert.equal(body.provider, "workers-ai");
  assert.equal(body.mode, "live");
  console.log("ok align success and GLM output cleanup");
}

{
  const env = {
    ...baseEnv,
    CACHE: new MemoryKV(),
    AI: { async run() { return { response: "not-json" }; } }
  };
  const { response, body } = await call(env, "/v1/align", { body: alignInput });
  assert.equal(response.status, 200);
  assert.equal(body.translation, "待确认");
  assert.deepEqual(body.links, [{ t: "tok-1", e: "", span: null, status: "待确认" }]);
  console.log("ok invalid model JSON falls back to pending token links");
}

{
  const env = { ...baseEnv, CACHE: new MemoryKV() };
  await call(env, "/v1/align", { body: alignInput });
  const { body } = await call(env, "/v1/align", { body: alignInput });
  assert.equal(body.cached, true);
  console.log("ok align cache hit");
}

{
  const env = { ...baseEnv, CACHE: new MemoryKV() };
  const aiInput = { preset: "explain", word: "朋友", pinyin: "péngyou", sentenceZh: "朋友很友善。", sentenceEn: "Friends are kind.", group: null, pageTitle: "", lang: "en" };
  const date = new Date().toISOString().slice(0, 10);
  env.CACHE.values.set(`quota:${date}:${installId}`, "10");
  const last = await fetchHandler(request("/v1/ai", { body: aiInput }), env);
  const body = await last.json();
  assert.equal(last.status, 429);
  assert.equal(body.code, "quota_exhausted");
  assert.equal(body.quota.remaining, 0);
  console.log("ok AI daily quota returns 429 with code");
}

{
  const denied = await fetchHandler(new Request("http://localhost:8787/v1/health", { headers: { Origin: "https://example.com" } }), baseEnv);
  assert.equal(denied.status, 403);
  const allowed = await fetchHandler(new Request("http://localhost:8787/v1/health", { headers: { Origin: `chrome-extension://${extensionId}` } }), baseEnv);
  assert.equal(allowed.status, 200);
  console.log("ok CORS rejects web origins and accepts configured extension origin");
}


// A20b: OpenAI-shaped Workers AI output, phrase-text links, fragment rejection, group location.
{
  const { fetchHandler: fh } = await import("../src/index.js");
  const store = new Map();
  const env = {
    PROVIDER: "workers-ai", PROMPT_VERSION: "t", MODEL_VERSION: "m",
    CACHE: { async get(k, t) { const v = store.get(k); return v == null ? null : t === "json" ? JSON.parse(v) : v; }, async put(k, v) { store.set(k, v); } },
    AI: { async run() { return { choices: [{ message: { content: '{"translation":"A few foreign friends and I took a walk.","pairs":[["和","oreig"],["几位","A few"],["外国","foreign"],["朋友","friends"],["散步","took a walk"]],"groups":[["外国朋友","foreign friends"]]}' } }], usage: { neurons: 2.5 } }; } }
  };
  const tokens = [["几位","p0"],["外国","p1"],["朋友","p2"],["和","p3"],["散步","p4"]].map(([t, id]) => ({ id, t }));
  const req = new Request("http://127.0.0.1:8787/v1/align", { method: "POST", headers: { Origin: "http://localhost:8787", "Content-Type": "application/json", "X-Install-Id": crypto.randomUUID(), "X-Request-Id": crypto.randomUUID() }, body: JSON.stringify({ paragraph: "我和几位外国朋友散步", tokens, lang: "en", target: "HSK4" }) });
  const body = await (await fh(req, env)).json();
  assert.equal(body.mode, "live");
  assert.equal(body.usage.neurons, 2.5);
  assert.equal(body.links.find((l) => l.t === "p1").e, "foreign");
  assert.equal(body.links.find((l) => l.t === "p3").status, "待确认");
  assert.equal(body.links.find((l) => l.t === "p4").e, "took a walk");
  assert.deepEqual(body.groups.map((g) => g.e), ["foreign friends"]);
  console.log("ok OpenAI-shaped output, phrase links, fragment rejected, group located, neurons surfaced");
}

{
  const aiBody = { preset: "explain", word: "朋友", pinyin: "péng you", sentenceZh: "朋友很友善。", sentenceEn: "Friends are kind.", pageTitle: "t", lang: "en", group: null };
  // global daily cap
  const env = { ...baseEnv, CACHE: new MemoryKV(), DAILY_NEURON_CAP: "10" };
  const day = new Date().toISOString().slice(0, 10);
  await env.CACHE.put(`global:${day}`, JSON.stringify({ neurons: 10, requests: 3 }));
  const capped = await call(env, "/v1/ai", { body: aiBody });
  assert.equal(capped.response.status, 429);
  assert.equal(capped.body.code, "daily_cap");
  assert.match(capped.body.resetAt, /T00:00:00/);
  const cappedAlign = await call(env, "/v1/align", { body: alignInput });
  assert.equal(cappedAlign.body.code, "daily_cap");
  // charging
  const env2 = { ...baseEnv, CACHE: new MemoryKV() };
  const ok = await call(env2, "/v1/ai", { body: aiBody });
  assert.equal(ok.response.status, 200);
  const g = JSON.parse(env2.CACHE.values.get(`global:${day}`));
  assert.equal(g.requests, 1);
  assert.ok(g.neurons > 0);
  // KV write failure trips the isolate budget instead of running unmetered
  const brokenKv = new MemoryKV(); brokenKv.put = async () => { throw new Error("KV put() limit exceeded"); };
  const env3 = { ...baseEnv, CACHE: brokenKv, DAILY_NEURON_CAP: "8000" };
  await call(env3, "/v1/ai", { body: aiBody });
  const after = await call(env3, "/v1/ai", { body: aiBody });
  assert.equal(after.body.code, "daily_cap");
  resetBudgetTripForTests();
  console.log("ok global daily cap: blocks at cap, charges per call, trips on KV write failure");
}

{
  // any chrome-extension origin when unpinned; web origins still rejected
  const { EXTENSION_ID, ...unpinned } = baseEnv;
  const env = { ...unpinned, CACHE: new MemoryKV() };
  const ext = await fetchHandler(new Request("http://x/v1/health", { headers: { Origin: "chrome-extension://bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb" } }), env);
  assert.equal(ext.status, 200);
  const web = await fetchHandler(new Request("http://x/v1/health", { headers: { Origin: "https://evil.example" } }), env);
  assert.equal(web.status, 403);
  const post = await fetchHandler(new Request("http://x/v1/ai", { method: "POST", headers: { "Content-Type": "application/json", "X-Install-Id": installId, "X-Request-Id": crypto.randomUUID() }, body: "{}" }), env);
  assert.equal(post.status, 403);
  console.log("ok CORS: unpinned chrome-extension allowed, web and Origin-less POST rejected");
}

{
  // traditional leak → retry, then convert; source quotes keep their form
  let n = 0;
  const env = { ...baseEnv, CACHE: new MemoryKV(), AI: { async run() { n++; return { response: "「趨向」在這個句子中為動詞。" }; } } };
  const r = await call(env, "/v1/ai", { body: { preset: "explain", word: "趨向", pinyin: "qū xiàng", sentenceZh: "颱風趨向日本。", sentenceEn: "The typhoon heads to Japan.", pageTitle: "t", lang: "en", group: null } });
  assert.equal(r.response.status, 200);
  assert.equal(n, 2);
  assert.equal(r.body.text, "「趨向」在这个句子中为动词。");
  console.log("ok simplified enforcement: retry then convert, source quote kept");
}
