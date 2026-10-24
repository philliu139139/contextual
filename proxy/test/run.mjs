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

function request(path, { method = "POST", body, headers = {}, install = installId } = {}) {
  const allHeaders = new Headers({ Origin: origin, ...headers });
  if (method === "POST") {
    allHeaders.set("Content-Type", "application/json");
    allHeaders.set("X-Install-Id", install);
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

{
  // stalled chunk: first attempt times out, retry succeeds → complete + cached
  const seen = new Map();
  const ai = { async run(_m, args) {
    const text = JSON.parse(args.messages[1].content).text;
    const n = (seen.get(text) || 0) + 1; seen.set(text, n);
    if (text.startsWith("第二") && n === 1) return new Promise(() => {}); // stall
    const en = text.startsWith("第二") ? "Second sentence." : "First sentence.";
    return { response: JSON.stringify({ translation: en, pairs: [[text.slice(0, 2), en.split(" ")[0]]], groups: [] }), usage: { neurons: 1 } };
  } };
  const tokens = [...Array.from({ length: 20 }, (_, i) => ({ id: `a${i}`, t: "第一" })), { id: "ap", t: "。" }, ...Array.from({ length: 20 }, (_, i) => ({ id: `b${i}`, t: "第二" })), { id: "bp", t: "。" }];
  const body = { paragraph: "第一".repeat(20) + "。" + "第二".repeat(20) + "。", tokens, lang: "zh", target: "en" };
  const env = { ...baseEnv, CACHE: new MemoryKV(), AI: ai, ALIGN_FIRST_TIMEOUT_MS: "50", ALIGN_RETRY_TIMEOUT_MS: "200" };
  // force one chunk per sentence
  const r = await call(env, "/v1/align", { body });
  assert.equal(r.response.status, 200);
  assert.equal(r.body.partial, false);
  assert.match(r.body.translation, /Second sentence/);
  console.log("ok stalled chunk retried:", JSON.stringify(r.body.chunks.diag.map((d) => d.attempts)));

  // permanently failing chunk → partial, missing range, never cached at paragraph level
  const ai2 = { async run(_m, args) {
    const text = JSON.parse(args.messages[1].content).text;
    if (text.startsWith("第二")) return new Promise(() => {});
    return { response: JSON.stringify({ translation: "First sentence.", pairs: [["第一", "First"]], groups: [] }), usage: { neurons: 1 } };
  } };
  const kv = new MemoryKV();
  const env2 = { ...baseEnv, CACHE: kv, AI: ai2, ALIGN_FIRST_TIMEOUT_MS: "30", ALIGN_RETRY_TIMEOUT_MS: "30" };
  const p = await call(env2, "/v1/align", { body });
  if (p.body.chunks.total > 1) {
    assert.equal(p.body.partial, true);
    assert.deepEqual(p.body.missing, [[41, 82]]);
    assert.equal([...kv.values.keys()].filter((k) => k.startsWith("align:")).length, 0);
    assert.equal([...kv.values.keys()].filter((k) => k.startsWith("chunk:")).length, 1);
  } else {
    assert.equal(p.body.partial, true);
    assert.equal([...kv.values.keys()].filter((k) => k.startsWith("align:")).length, 0);
  }
  console.log("ok partial result: missing ranges reported, paragraph not cached, good chunks kept for retry", p.body.chunks.total);
}

{
  const { chunkParagraph, alignChunked } = await import("../src/align.js");
  // 36 word tokens + "。" then a trailing letter-less sentence ("」", "\n") that used to become its own chunk.
  const words = Array.from({ length: 36 }, (_, i) => `字${i}`);
  const toks = [...words, "。", "」", "。"].map((t, i) => ({ id: String(i), t }));
  const para = toks.map((t) => t.t).join("");
  const chunks = chunkParagraph(para, toks, 36);
  assert.equal(chunks.length, 1, "letterless tail must be glued to the previous sentence");
  let calls = 0;
  const onlyPunct = [{ id: "0", t: "。" }, { id: "1", t: "」" }];
  const r = await alignChunked({ paragraph: "。」", tokens: onlyPunct, callChunk: async () => { calls++; return { norm: null, reason: "unusable" }; } });
  assert.equal(calls, 0);
  assert.equal(r.partial, false);
  console.log("ok letterless chunks never sent to the model, never partial");
}

{
  // A real KV JSON round trip must preserve Map entries on partial-result recovery.
  const kv = new MemoryKV();
  let recover = false, alphaCalls = 0;
  const env = { ...baseEnv, CACHE: kv, AI: { async run(_model, args) {
    const input = JSON.parse(args.messages[1].content);
    const alpha = input.text.includes('甲');
    if (alpha) alphaCalls++;
    if (!alpha && !recover) return { response: 'not-json' };
    return { response: JSON.stringify({ translation: alpha ? 'Alpha.' : 'Beta.', pairs: [[alpha ? '甲' : '乙', alpha ? 'Alpha' : 'Beta']], groups: [] }) };
  } } };
  const paragraph = '甲'.repeat(40) + '。' + '乙'.repeat(40) + '。';
  const input = { paragraph, tokens: Array.from(paragraph, (t, i) => ({ id: String(i), t })), lang: 'zh', target: 'en' };
  const first = await call(env, '/v1/align', { body: input });
  assert.equal(first.body.partial, true);
  recover = true;
  const second = await call(env, '/v1/align', { body: input });
  assert.equal(second.response.status, 200);
  assert.equal(second.body.partial, false);
  assert.equal(second.body.translation, 'Alpha. Beta.');
  assert.equal(second.body.chunks.diag[0].cached, true);
  assert.equal(second.body.links[0].e, 'Alpha');
  assert.deepEqual(second.body.links[0].span, [0, 5]);
  assert.equal(alphaCalls, 1, 'successful cached chunk is reused without regenerating it');
  // Old deployed entries serialized Map as {}; ignore them rather than crash.
  for (const [key, value] of kv.values) {
    if (key.startsWith('align:')) kv.values.delete(key);
    if (key.startsWith('chunk:')) { const stale = JSON.parse(value); stale.links = {}; kv.values.set(key, JSON.stringify(stale)); }
  }
  const legacy = await call(env, '/v1/align', { body: input });
  assert.equal(legacy.body.partial, false);
  assert.equal(legacy.body.translation, 'Alpha. Beta.');
  assert.equal(alphaCalls, 2, 'legacy invalid Map entry is regenerated safely');
  console.log('ok partial recovery restores Map after KV JSON round trip and ignores legacy invalid entries');
}

{
  const { normalizePairs } = await import('../src/align.js');
  const source = '作为一名长期扎根基层的党员干部，“七一勋章”获得者买买提江·吾买尔对习近平总书记重要讲话中提到的“坚持发展为了人民、发展依靠人民、发展成果由人民共享，促进全体人民共同富裕”感触颇深。';
  const tokens = [{ id: '0', t: '作为' }];
  const raw = translation => JSON.stringify({ translation, pairs: [], groups: [] });
  for (const ending of [',', ':', ';', '-', '—', ',"']) {
    assert.equal(normalizePairs(raw('As a party member rooted at the grassroots level'+ending), source, tokens), null, 'sentence fragments must be retried');
  }
  assert.ok(normalizePairs(raw('Chapter One:'), '第一章：', [{id:'0',t:'第一章'}]), 'headings may end in a colon');
  assert.ok(normalizePairs(raw('A complete translation without final punctuation'), '一个完整句子。', [{id:'0',t:'一个'}]));
  let calls = 0;
  const env = { ...baseEnv, CACHE: new MemoryKV(), AI: { async run() { calls++; return { response: raw(calls===1?'As a party member rooted at the grassroots level,':'A party member deeply appreciated the remarks on shared prosperity.') }; } } };
  const result = await call(env, '/v1/align', { body: { paragraph: source, tokens:Array.from(source,(t,i)=>({id:String(i),t})), lang:'zh', target:'en' } });
  assert.equal(result.body.partial, false);
  assert.equal(result.body.chunks.diag[0].attempts, 2);
  assert.equal(calls, 2);
  console.log('ok unfinished sentence translations are retried, source headings remain valid');
}

{
  // quota exhausted before the model; invalid live answers still charge the shared budget
  resetBudgetTripForTests();
  const aiInput = { preset: "explain", word: "朋友", pinyin: "péngyou", sentenceZh: "朋友很友善。", sentenceEn: "Friends are kind.", group: null, pageTitle: "", lang: "en" };
  const day = new Date().toISOString().slice(0, 10);
  const install = "123e4567-e89b-42d3-a456-426614174111";
  let calls = 0;
  const blocked = new MemoryKV();
  blocked.values.set(`quota:${day}:${install}`, "10");
  const blockedEnv = { ...baseEnv, CACHE: blocked, AI: { async run() { calls++; return { response: "朋友在本句中指友善的人。", usage: { neurons: 4 } }; } } };
  const denied = await call(blockedEnv, "/v1/ai", { body: aiInput, install });
  assert.equal(denied.response.status, 429);
  assert.equal(denied.body.code, "quota_exhausted");
  assert.equal(denied.body.quota.remaining, 0);
  assert.equal(calls, 0);
  assert.equal(blocked.values.has(`global:${day}`), false);

  calls = 0;
  const invalidKv = new MemoryKV();
  const invalidEnv = { ...baseEnv, CACHE: invalidKv, AI: { async run() { calls++; return { response: "{\"error\":\"no\"}", usage: { neurons: 6.5 } }; } } };
  const invalid = await call(invalidEnv, "/v1/ai", { body: aiInput, install });
  assert.equal(invalid.response.status, 502);
  assert.equal(calls, 1);
  assert.deepEqual(JSON.parse(invalidKv.values.get(`global:${day}`)), { neurons: 6.5, requests: 1 });
  assert.equal(invalidKv.values.get(`quota:${day}:${install}`), undefined);

  calls = 0;
  const retryKv = new MemoryKV();
  const retryEnv = { ...baseEnv, CACHE: retryKv, AI: { async run() {
    calls++;
    if (calls === 1) return { response: "abcdabcdabcdabcd", usage: { neurons: 2 } };
    return { response: "{\"error\":\"no\"}", usage: { neurons: 1.5 } };
  } } };
  const retried = await call(retryEnv, "/v1/ai", { body: aiInput, install });
  assert.equal(retried.response.status, 502);
  assert.equal(calls, 2);
  assert.deepEqual(JSON.parse(retryKv.values.get(`global:${day}`)), { neurons: 3.5, requests: 1 });
  assert.equal(retryKv.values.get(`quota:${day}:${install}`), undefined);
  console.log("ok exhausted quota skips the model; invalid answers still charge the shared budget");
}

{
  // explain/grammar refusals mirror examples: 502, user quota untouched, shared budget charged for neurons spent
  resetBudgetTripForTests();
  const day = new Date().toISOString().slice(0, 10);
  const install = "123e4567-e89b-42d3-a456-426614174222";
  const ai = (preset) => ({ preset, word: "朋友", pinyin: "péngyou", sentenceZh: "朋友很友善。", sentenceEn: "Friends are kind.", group: null, pageTitle: "", lang: "en" });
  const explainKv = new MemoryKV();
  const explain = await call({ ...baseEnv, CACHE: explainKv, AI: { async run() { return { response: "待确认：无法定位这个词在本句中的用法。", usage: { neurons: 3.25 } }; } } }, "/v1/ai", { body: ai("explain"), install });
  assert.equal(explain.response.status, 502);
  assert.equal(explain.body.error.code, "network");
  assert.equal(explain.body.error.message, "回答暂不可用");
  assert.equal(explainKv.values.get(`quota:${day}:${install}`), undefined);
  assert.deepEqual(JSON.parse(explainKv.values.get(`global:${day}`)), { neurons: 3.25, requests: 1 });
  const grammarKv = new MemoryKV();
  const grammar = await call({ ...baseEnv, CACHE: grammarKv, AI: { async run() { return { response: "待确认：本句材料不足，无法可靠说明这个词的语法作用。", usage: { neurons: 2 } }; } } }, "/v1/ai", { body: ai("grammar"), install });
  assert.equal(grammar.response.status, 502);
  assert.equal(grammarKv.values.get(`quota:${day}:${install}`), undefined);
  assert.deepEqual(JSON.parse(grammarKv.values.get(`global:${day}`)), { neurons: 2, requests: 1 });
  const partialKv = new MemoryKV();
  const partial = await call({ ...baseEnv, CACHE: partialKv, AI: { async run() { return { response: "朋友在本句中指人，词性待确认。", usage: { neurons: 1.5 } }; } } }, "/v1/ai", { body: ai("explain"), install });
  assert.equal(partial.response.status, 200);
  assert.equal(partial.body.text, "朋友在本句中指人，词性待确认。");
  assert.equal(partialKv.values.get(`quota:${day}:${install}`), "1");
  assert.deepEqual(JSON.parse(partialKv.values.get(`global:${day}`)), { neurons: 1.5, requests: 1 });
  console.log("ok explain/grammar refusal is 502 and does not spend user quota");
}

{
  // align: explicit 0 is 0, omitted usage estimates 40, a pure chunk-cache serve charges nothing
  resetBudgetTripForTests();
  const day = new Date().toISOString().slice(0, 10);
  const install = "123e4567-e89b-42d3-a456-426614174333";
  const aligned = { translation: "Friends are kind.", pairs: [["朋友", "Friends"]], groups: [] };
  const zeroKv = new MemoryKV();
  const zero = await call({ ...baseEnv, CACHE: zeroKv, AI: { async run() { return { response: JSON.stringify(aligned), usage: { neurons: 0 } }; } } }, "/v1/align", { body: alignInput, install });
  assert.equal(zero.response.status, 200);
  assert.equal(zero.body.usage.neurons, 0);
  assert.deepEqual(JSON.parse(zeroKv.values.get(`global:${day}`)), { neurons: 0, requests: 1 });
  const noneKv = new MemoryKV();
  const none = await call({ ...baseEnv, CACHE: noneKv, AI: { async run() { return { response: JSON.stringify(aligned) }; } } }, "/v1/align", { body: alignInput, install });
  assert.equal(none.body.usage.neurons, null);
  assert.deepEqual(JSON.parse(noneKv.values.get(`global:${day}`)), { neurons: 40, requests: 1 });
  const exactKv = new MemoryKV();
  const exact = await call({ ...baseEnv, CACHE: exactKv, AI: { async run() { return { response: JSON.stringify(aligned), usage: { neurons: 2.5 } }; } } }, "/v1/align", { body: alignInput, install });
  assert.equal(exact.body.usage.neurons, 2.5);
  assert.deepEqual(JSON.parse(exactKv.values.get(`global:${day}`)), { neurons: 2.5, requests: 1 });

  const tokens = [...Array.from({ length: 20 }, (_, i) => ({ id: `a${i}`, t: "第一" })), { id: "ap", t: "。" }, ...Array.from({ length: 20 }, (_, i) => ({ id: `b${i}`, t: "第二" })), { id: "bp", t: "。" }];
  const paragraph = "第一".repeat(20) + "。" + "第二".repeat(20) + "。";
  const body = { paragraph, tokens, lang: "zh", target: "en" };
  const digest = async (value) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)))].map((n) => n.toString(16).padStart(2, "0")).join("");
  const chunkKey = async (text, words) => `chunk:${await digest(JSON.stringify([baseEnv.MODEL_VERSION, baseEnv.PROMPT_VERSION, text, words]))}`;
  const norm = { translation: "First sentence.", links: [[0, { e: "First", span: [0, 5], status: "ok" }]], groups: [] };
  const firstWords = [...Array(20).fill("第一"), "。"];
  const secondWords = [...Array(20).fill("第二"), "。"];
  let calls = 0;
  const cacheKv = new MemoryKV();
  cacheKv.values.set(await chunkKey("第一".repeat(20) + "。", firstWords), JSON.stringify(norm));
  cacheKv.values.set(await chunkKey("第二".repeat(20) + "。", secondWords), JSON.stringify(norm));
  const cached = await call({ ...baseEnv, CACHE: cacheKv, AI: { async run() { calls++; return { response: "not-json" }; } } }, "/v1/align", { body, install });
  assert.equal(calls, 0);
  assert.equal(cached.body.usage.neurons, 0);
  assert.deepEqual(cached.body.chunks.diag.map((d) => d.cached), [true, true]);
  assert.equal(cacheKv.values.get(`global:${day}`), undefined);

  calls = 0;
  const mixedKv = new MemoryKV();
  mixedKv.values.set(await chunkKey("第一".repeat(20) + "。", firstWords), JSON.stringify(norm));
  const mixed = await call({ ...baseEnv, CACHE: mixedKv, AI: { async run() { calls++; return { response: JSON.stringify({ translation: "Second sentence.", pairs: [["第二", "Second"]], groups: [] }) }; } } }, "/v1/align", { body, install });
  assert.equal(calls, 1);
  assert.equal(mixed.body.chunks.diag[0].cached, true);
  assert.equal(mixed.body.usage.neurons, null);
  assert.deepEqual(JSON.parse(mixedKv.values.get(`global:${day}`)), { neurons: 40, requests: 1 });
  console.log("ok align bills 0 as 0, estimates only when the model reported nothing, and cache-only is free");
}

{
  // Traditional characters inside a leading <think> block are not part of the answer.
  resetBudgetTripForTests();
  let calls = 0;
  const raw = "<think>這個詞要先想清楚</think>\n朋友在本句中指友善的人。";
  const env = { ...baseEnv, CACHE: new MemoryKV(), AI: { async run() { calls++; return { response: raw, usage: { neurons: 1 } }; } } };
  const aiInput = { preset: "explain", word: "朋友", pinyin: "péngyou", sentenceZh: "朋友很友善。", sentenceEn: "Friends are kind.", group: null, pageTitle: "", lang: "en" };
  const r = await call(env, "/v1/ai", { body: aiInput });
  assert.equal(r.response.status, 200);
  assert.equal(calls, 1);
  assert.equal(r.body.text, "朋友在本句中指友善的人。");
  console.log("ok think-block traditional characters do not force a second call");
}

{
  // A degenerate live answer spends neurons; a thrown retry must not drop that charge.
  resetBudgetTripForTests();
  const day = new Date().toISOString().slice(0, 10);
  const install = "123e4567-e89b-42d3-a456-426614174444";
  const aiInput = { preset: "explain", word: "朋友", pinyin: "péngyou", sentenceZh: "朋友很友善。", sentenceEn: "Friends are kind.", group: null, pageTitle: "", lang: "en" };
  let calls = 0;
  const kv = new MemoryKV();
  const env = { ...baseEnv, CACHE: kv, AI: { async run() {
    calls++;
    if (calls === 1) return { response: "abcdabcdabcdabcd", usage: { neurons: 7 } };
    throw new Error("retry down");
  } } };
  const r = await call(env, "/v1/ai", { body: aiInput, install });
  assert.equal(calls, 2);
  assert.equal(r.response.status, 200);
  assert.equal(r.body.provider, "mock");
  assert.equal(r.body.mode, "mock");
  assert.deepEqual(JSON.parse(kv.values.get(`global:${day}`)), { neurons: 7, requests: 1 });
  assert.equal(kv.values.get(`quota:${day}:${install}`), undefined);
  console.log("ok thrown AI retry still charges the first call's neurons");
}

{
  // A chunk that times out still consumed attempts; its sibling's real total must not erase them.
  resetBudgetTripForTests();
  const day = new Date().toISOString().slice(0, 10);
  const install = "123e4567-e89b-42d3-a456-426614174555";
  const tokens = [...Array.from({ length: 20 }, (_, i) => ({ id: `a${i}`, t: "第一" })), { id: "ap", t: "。" }, ...Array.from({ length: 20 }, (_, i) => ({ id: `b${i}`, t: "第二" })), { id: "bp", t: "。" }];
  const body = { paragraph: "第一".repeat(20) + "。" + "第二".repeat(20) + "。", tokens, lang: "zh", target: "en" };
  let calls = 0;
  const kv = new MemoryKV();
  const env = { ...baseEnv, CACHE: kv, ALIGN_FIRST_TIMEOUT_MS: "40", ALIGN_RETRY_TIMEOUT_MS: "40", AI: { async run(_m, args) {
    calls++;
    const text = JSON.parse(args.messages[1].content).text;
    if (text.startsWith("第二")) return new Promise(() => {});
    return { response: JSON.stringify({ translation: "First sentence.", pairs: [["第一", "First"]], groups: [] }), usage: { neurons: 2 } };
  } } };
  const r = await call(env, "/v1/align", { body, install });
  assert.equal(r.response.status, 200);
  assert.equal(r.body.partial, true);
  assert.equal(calls, 4);
  assert.equal(r.body.usage.neurons, 2 + 40 * 3);
  assert.deepEqual(JSON.parse(kv.values.get(`global:${day}`)), { neurons: 2 + 40 * 3, requests: 1 });
  let solo = 0;
  const soloKv = new MemoryKV();
  const hung = await call({ ...baseEnv, CACHE: soloKv, ALIGN_FIRST_TIMEOUT_MS: "40", ALIGN_RETRY_TIMEOUT_MS: "40", AI: { async run() { solo++; return new Promise(() => {}); } } }, "/v1/align", { body: alignInput, install });
  assert.equal(solo, 3);
  assert.equal(hung.body.usage.neurons, 40 * 3);
  assert.deepEqual(JSON.parse(soloKv.values.get(`global:${day}`)), { neurons: 40 * 3, requests: 1 });
  console.log("ok timed-out align attempts bill the align estimate");
}

{
  // explain is capped at 90 code points and grammar at 110, the same way examples enforces 35/160.
  resetBudgetTripForTests();
  const day = new Date().toISOString().slice(0, 10);
  const install = "123e4567-e89b-42d3-a456-426614174666";
  const ai = (preset) => ({ preset, word: "朋友", pinyin: "péngyou", sentenceZh: "朋友很友善。", sentenceEn: "Friends are kind.", group: null, pageTitle: "", lang: "en" });
  const text = (n) => Array.from({ length: n }, (_, i) => String.fromCodePoint(0x4e00 + (i % 40))).join("");
  const run = (preset, n, cache = new MemoryKV()) => call({ ...baseEnv, CACHE: cache, AI: { async run() { return { response: text(n), usage: { neurons: 4 } }; } } }, "/v1/ai", { body: ai(preset), install });
  assert.equal((await run("explain", 91)).response.status, 502);
  const explainOk = await run("explain", 90);
  assert.equal(explainOk.response.status, 200);
  assert.equal([...explainOk.body.text].length, 90);
  assert.equal((await run("grammar", 111)).response.status, 502);
  const grammarMid = await run("grammar", 100);
  assert.equal(grammarMid.response.status, 200);
  assert.equal([...grammarMid.body.text].length, 100);
  const grammarOk = await run("grammar", 110);
  assert.equal(grammarOk.response.status, 200);
  assert.equal([...grammarOk.body.text].length, 110);
  const kv = new MemoryKV();
  assert.equal((await run("explain", 91, kv)).response.status, 502);
  assert.deepEqual(JSON.parse(kv.values.get(`global:${day}`)), { neurons: 4, requests: 1 });
  assert.equal(kv.values.get(`quota:${day}:${install}`), undefined);
  console.log("ok explain/grammar reject answers above their preset caps");
}

{
  const bodies = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    bodies.push(body);
    const user = JSON.parse(body.messages[1].content);
    let content = "朋友在本句中指友善的人。";
    if (user.preset === "grammar") content = "朋友在本句中作主语。";
    if (user.preset === "examples") content = JSON.stringify([{ zh: "朋友来了。", en: "A friend came." }, { zh: "她是我的朋友。", en: "She is my friend." }]);
    if (user.text) content = JSON.stringify({ translation: "Friends are kind.", pairs: [["朋友", "Friends"]], groups: [] });
    return new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  try {
    const env = { ...baseEnv, PROVIDER: "deepseek", DEEPSEEK_API_KEY: "test-key", CACHE: new MemoryKV() };
    const ai = (preset) => ({ preset, word: "朋友", pinyin: "péngyou", sentenceZh: "朋友很友善。", sentenceEn: "Friends are kind.", group: null, pageTitle: "", lang: "en" });
    assert.equal((await call(env, "/v1/ai", { body: ai("explain") })).response.status, 200);
    assert.equal((await call(env, "/v1/ai", { body: ai("grammar") })).response.status, 200);
    assert.equal((await call(env, "/v1/ai", { body: ai("examples") })).response.status, 200);
    const align = await call(env, "/v1/align", { body: alignInput });
    assert.equal(align.response.status, 200);
    assert.equal(align.body.translation, "Friends are kind.");
    const formatOf = (preset) => bodies.find((b) => JSON.parse(b.messages[1].content).preset === preset).response_format;
    assert.equal(formatOf("explain"), undefined);
    assert.equal(formatOf("grammar"), undefined);
    assert.equal(formatOf("examples"), undefined);
    const alignBody = bodies.find((b) => JSON.parse(b.messages[1].content).text);
    assert.deepEqual(alignBody.response_format, { type: "json_object" });
  } finally {
    globalThis.fetch = original;
  }
  console.log("ok deepseek json_object is sent only for align");
}
