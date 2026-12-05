import { selfCheck as measureSelfCheck } from "./measure-streaming.mjs";
import assert from "node:assert/strict";
import { fetchHandler, resetBudgetTripForTests, chargeBudget, DEFAULTS } from "../src/index.js";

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
      return { response: "Friends are nice." };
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
  const response = await fetchHandler(request(path, options), env, options?.ctx);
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
    PROVIDER: "workers-ai", PROMPT_VERSION: "t", MODEL_VERSION: "@cf/zai-org/glm-4.7-flash",
    CACHE: { async get(k, t) { const v = store.get(k); return v == null ? null : t === "json" ? JSON.parse(v) : v; }, async put(k, v) { store.set(k, v); } },
    AI: { async run() { return { choices: [{ message: { content: '{"translation":"A few foreign friends and I took a walk.","pairs":[["和","oreig"],["几位","A few"],["外国","foreign"],["朋友","friends"],["散步","took a walk"]],"groups":[["外国朋友","foreign friends"]]}' } }], usage: { neurons: 2.5 } }; } }
  };
  const tokens = [["几位","p0"],["外国","p1"],["朋友","p2"],["和","p3"],["散步","p4"]].map(([t, id]) => ({ id, t }));
  const req = new Request("http://127.0.0.1:8787/v1/align", { method: "POST", headers: { Origin: "http://localhost:8787", "Content-Type": "application/json", "X-Install-Id": crypto.randomUUID(), "X-Request-Id": crypto.randomUUID() }, body: JSON.stringify({ paragraph: "我和几位外国朋友散步", tokens, lang: "en", target: "HSK4" }) });
  const body = await (await fh(req, env)).json();
  assert.equal(body.mode, "live");
  assert.ok(body.usage.neurons === 2.5 || body.usage.neurons === 5, "neurons from one call or 1+1 retry");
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
  assert.equal(after.response.status, 503);
  assert.equal(after.body.code, "budget_store_error");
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
  // Whole-paragraph align: first call times out → one retry succeeds → complete + cached
  {
    let n = 0;
    const ai = { async run() {
      n++;
      if (n === 1) return new Promise(() => {}); // stall first call
      return { response: JSON.stringify({ pairs: [[0, "First"], [1, "sentence"]], groups: [] }), usage: { neurons: 1 } };
    } };
    const tokens = [{ id: "0", t: "第一" }, { id: "1", t: "句" }, { id: "2", t: "。" }];
    const body = { paragraph: "第一句。", tokens, lang: "zh", target: "en", translation: "First sentence." };
    const env = { ...baseEnv, CACHE: new MemoryKV(), AI: ai, ALIGN_FIRST_TIMEOUT_MS: "50", ALIGN_RETRY_TIMEOUT_MS: "200" };
    const r = await call(env, "/v1/align", { body });
    assert.equal(r.response.status, 200);
    assert.equal(r.body.partial, false);
    assert.equal(r.body.translation, "First sentence.");
    assert.ok(n <= 2, "≤1+1 model calls");
    console.log("ok stalled whole-paragraph retried once:", JSON.stringify(r.body.chunks.diag));
  }

  // Permanently failing align → partial, not cached at paragraph level, no chunk: keys
  {
    const ai2 = { async run() { return new Promise(() => {}); } };
    const kv = new MemoryKV();
    const tokens = [{ id: "0", t: "第一" }, { id: "1", t: "句" }, { id: "2", t: "。" }];
    const body = { paragraph: "第一句。", tokens, lang: "zh", target: "en", translation: "First sentence." };
    const env2 = { ...baseEnv, CACHE: kv, AI: ai2, ALIGN_FIRST_TIMEOUT_MS: "30", ALIGN_RETRY_TIMEOUT_MS: "30" };
    const p = await call(env2, "/v1/align", { body });
    assert.equal(p.body.partial, true);
    assert.equal([...kv.values.keys()].filter((k) => k.startsWith("align:")).length, 0);
    assert.equal([...kv.values.keys()].filter((k) => k.startsWith("chunk:")).length, 0, "no per-chunk KV");
    console.log("ok partial whole-paragraph: not cached, no chunk keys");
  }

  // ≥300 char paragraph: truncated first output salvaged + one missing-range retry → complete, ≤2 calls
  {
    const letters = { 甲: "Alpha", 乙: "Beta", 丙: "Gamma" };
    const paragraph = ["甲", "乙", "丙"].map((ch) => ch.repeat(100) + "。").join("");
    const tokens = Array.from(paragraph, (t, i) => ({ id: String(i), t }));
    const authority = "Alpha. Beta. Gamma.";
    let calls = 0;
    const ai = { async run(_model, args) {
      calls++;
      const input = JSON.parse(args.messages[1].content);
      if (calls === 1) return { response: '{"pairs":[[0,"Alpha"]' }; // truncated
      const words = String(input.words || "").split(" | ");
      const pairs = [];
      for (let i = 0; i < words.length; i++) {
        const w = words[i];
        if (!/[\p{L}\p{N}]/u.test(w)) continue;
        pairs.push([i, letters[w] || "X"]);
      }
      return { response: JSON.stringify({ pairs, groups: [] }), usage: { neurons: 1 } };
    } };
    const env = { ...baseEnv, CACHE: new MemoryKV(), AI: ai };
    const r = await call(env, "/v1/align", { body: { paragraph, tokens, lang: "zh", target: "en", translation: authority } });
    assert.ok(paragraph.length >= 300);
    assert.equal(r.response.status, 200);
    assert.equal(r.body.partial, false);
    assert.equal(r.body.chunks.total, 1);
    assert.ok(calls <= 2, "≤1+1 model calls, got " + calls);
    assert.equal(r.body.translation, authority);
    assert.equal([...env.CACHE.values.keys()].filter((k) => k.startsWith("chunk:")).length, 0);
    console.log("ok long paragraph truncation recovery: ≤2 model calls, 1 logical unit");
  }

  {
    const { alignParagraph } = await import("../src/align.js");
    let calls = 0;
    const onlyPunct = [{ id: "0", t: "。" }, { id: "1", t: "」" }];
    const r = await alignParagraph({ paragraph: "。」", tokens: onlyPunct, callOnce: async () => { calls++; return { norm: null, reason: "unusable" }; } });
    assert.equal(calls, 0);
    assert.equal(r.partial, false);
    console.log("ok letterless paragraph never sent to the model, never partial");
  }

  {
    const { normalizePairs } = await import("../src/align.js");
    const chunkText = "關於茶字語音與";
    const chunkTokens = Array.from(chunkText, (t, i) => ({ id: String(i), t }));
    const authority = "Regarding tea, the character pronunciation and";
    const truncated = '{"pairs":[["關於","Regarding"],["茶","tea"],["字","character"],["語音","pronunciation"],["與","and"]';
    const salvaged = normalizePairs(truncated, chunkText, chunkTokens, authority);
    assert.ok(salvaged, "complete pairs in a truncated pairs-only response must be salvageable under authority");
    assert.equal(salvaged.translation, authority);
    assert.ok(salvaged.links.size >= 1);
    assert.equal(salvaged.links.get(2)?.e, "tea");
    assert.equal(salvaged.links.get(4)?.e, "pronunciation");
    assert.equal(normalizePairs(truncated, chunkText, chunkTokens), null, "legacy alignment still requires a translation");
    assert.equal(normalizePairs('{"pairs":[["未知","missing"]', chunkText, chunkTokens, authority), null, "salvage with no located links must retry");
    // Index-pair compact form
    const idx = normalizePairs('{"pairs":[[0,"Regarding"],[2,"tea"],[4,"pronunciation"]]}', chunkText, chunkTokens, authority);
    assert.ok(idx);
    assert.equal(idx.links.get(2)?.e, "tea");
    console.log("ok truncated pairs-only salvage + index-pair form");
  }

  {
    // Long paragraph with authority: first call returns enough pairs → 1 call, no retry
    const words = Array.from({ length: 80 }, (_, i) => ({ id: `e${i}`, t: `词${i}` }));
    const tokens = [];
    for (let i = 0; i < words.length; i++) {
      tokens.push(words[i]);
      if (i % 5 === 4 && i !== words.length - 1) tokens.push({ id: `ep${i}`, t: "，" });
    }
    const paragraph = tokens.map((tok) => tok.t).join("") + "。";
    tokens.push({ id: "end", t: "。" });
    const authority = words.map((_, i) => `w${i}`).join(" ") + ".";
    let calls = 0;
    const env = {
      ...baseEnv,
      CACHE: new MemoryKV(),
      AI: { async run(_model, args) {
        calls++;
        const input = JSON.parse(args.messages[1].content);
        assert.equal(input.translation, authority);
        const wlist = String(input.words || "").split(" | ");
        const pairs = [];
        for (let i = 0; i < wlist.length; i++) {
          const match = /^词(\d+)$/u.exec(wlist[i]);
          if (match) pairs.push([i, `w${match[1]}`]);
        }
        return { response: JSON.stringify({ pairs, groups: [] }) };
      } }
    };
    const r = await call(env, "/v1/align", { body: { paragraph, tokens, lang: "zh", target: "en", translation: authority } });
    assert.equal(r.response.status, 200);
    assert.ok(paragraph.length >= 100);
    assert.equal(r.body.partial, false);
    assert.equal(r.body.chunks.total, 1);
    assert.equal(r.body.translation, authority);
    assert.equal(calls, 1, "complete first call needs no retry");
    assert.equal([...env.CACHE.values.keys()].filter((k) => k.startsWith("align:")).length, 1);
    console.log("ok /v1/align whole-paragraph index-pair in one call");
  }

  // Complete align caches once under align:; partial never writes chunk: keys.
  {
    const kv = new MemoryKV();
    let calls = 0;
    const env = { ...baseEnv, CACHE: kv, AI: { async run(_model, args) {
      calls++;
      const input = JSON.parse(args.messages[1].content);
      const words = String(input.words || '').split(' | ');
      const pairs = words.map((w, i) => /\p{L}/u.test(w) ? [i, w === '甲' ? 'Alpha' : 'Beta'] : null).filter(Boolean);
      return { response: JSON.stringify({ pairs, groups: [] }), usage: { neurons: 1 } };
    } } };
    const paragraph = '甲甲。乙乙。';
    const input = { paragraph, tokens: Array.from(paragraph, (t, i) => ({ id: String(i), t })), lang: 'zh', target: 'en', translation: 'Alpha. Beta.' };
    const first = await call(env, '/v1/align', { body: input });
    assert.equal(first.response.status, 200);
    assert.equal(first.body.partial, false);
    assert.equal(first.body.translation, 'Alpha. Beta.');
    assert.equal([...kv.values.keys()].filter((k) => k.startsWith('align:')).length, 1);
    assert.equal([...kv.values.keys()].filter((k) => k.startsWith('chunk:')).length, 0);
    const cached = await call(env, '/v1/align', { body: input });
    assert.equal(cached.body.cached, true);
    assert.equal(calls, 1, 'cache hit adds no model call');
    console.log('ok complete align caches once; no chunk KV');
  }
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
  // Live path: dangling first draft is rejected; complete retry with index pairs covering every letter token.
  let calls = 0;
  const sourceTokens = Array.from({ length: Math.ceil(source.length / 3) }, (_, i) => ({ id: `s${i}`, t: source.slice(i * 3, i * 3 + 3) }));
  const letterIdx = sourceTokens.map((t, i) => /\p{L}/u.test(t.t) ? i : -1).filter((i) => i >= 0);
  const completePairs = letterIdx.map((i) => [i, 'word']);
  const completeEn = 'A party member deeply appreciated the remarks on shared prosperity. ' + letterIdx.map(() => 'word').join(' ') + '.';
  const env = { ...baseEnv, CACHE: new MemoryKV(), AI: { async run() {
    calls++;
    if (calls === 1) return { response: raw('As a party member rooted at the grassroots level,') };
    return { response: JSON.stringify({ translation: completeEn, pairs: completePairs, groups: [] }) };
  } } };
  const result = await call(env, '/v1/align', { body: { paragraph: source, tokens: sourceTokens, lang: 'zh', target: 'en' } });
  assert.equal(result.body.partial, false);
  assert.ok(result.body.chunks.diag[0].attempts >= 1);
  assert.ok(calls <= 2);
  console.log('ok unfinished sentence translations are retried, source headings remain valid');
}

{
  const { normalizePairs } = await import('../src/align.js');
  const chunkText = "朋友很友善。";
  const tokens = [{ id: "p0", t: "朋友" }, { id: "p1", t: "很" }, { id: "p2", t: "友善" }, { id: "p3", t: "。" }];
  const raw = JSON.stringify({ translation: "Friendly friends are very kind.", pairs: [["友", "Friendly"]], groups: [["友很", "Friendly friends"]] });
  const result = normalizePairs(raw, chunkText, tokens);
  assert.deepEqual(
    { links: [...result.links.keys()], groups: result.groups.map((g) => g.idx) },
    { links: [], groups: [] },
    "Chinese spans must start and end on token boundaries"
  );
  console.log("ok partial Chinese spans are rejected");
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
  assert.equal(explain.body.error.message, "AI response unavailable");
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
  // align: explicit 0 is 0; omitted usage estimates 40 (chunk-cache path retired on master — skipped)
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
  console.log("ok align bills 0 as 0 and estimates only when the model reported nothing");
}


// Translate-first contracts: these fail if the route, independent bucket, hedge,
// authoritative translation or model output limits regress.
const translateInput = { lang: "zh", target: "en", paragraph: "朋友很友善。" };
const translateEnv = (extra = {}) => ({ ...baseEnv, CACHE: new MemoryKV(), AI: { async run() { return { response: "Friends are kind.", usage: { neurons: 3 } }; } }, ...extra });
{
  let calls = 0;
  const env = translateEnv({ AI: { async run(_m, args) {
    calls++;
    assert.equal(args.max_tokens, 1024);
    assert.equal(args.chat_template_kwargs.enable_thinking, false);
    return { response: "Friends are kind.", usage: { neurons: 3 } };
  } } });
  const ttls = [];
  const put = env.CACHE.put.bind(env.CACHE);
  env.CACHE.put = async (key, value, opts) => { if (key.startsWith("translate:")) ttls.push(opts.expirationTtl); await put(key, value); };
  const a = await call(env, "/v1/translate", { body: translateInput });
  assert.equal(a.response.status, 200);
  assert.deepEqual(a.body, { translation: "Friends are kind.", mode: "live", provider: "workers-ai", cached: false });
  assert.equal(a.response.headers.get("Access-Control-Allow-Origin"), origin);
  assert.equal((await call(env, "/v1/translate", { body: { ...translateInput, tokens: alignInput.tokens } })).body.cached, true);
  assert.equal(calls, 1);
  assert.deepEqual(ttls, [86400]);
  const day = new Date().toISOString().slice(0, 10);
  assert.deepEqual(JSON.parse(env.CACHE.values.get(`global:${day}`)), { neurons: 3, requests: 1 });
  console.log("ok translate plain text, 1024 tokens, no thinking, 24h cache, CORS and single budget charge");
}
{
  for (const bad of [null, [], {}, { ...translateInput, paragraph: "" }, { ...translateInput, paragraph: "字".repeat(1201) }, { ...translateInput, lang: 2 }, { ...translateInput, target: "x".repeat(25) }, { ...translateInput, tokens: [] }, { ...translateInput, tokens: [{ id: "a", t: "不存在" }] }, { ...translateInput, tokens: [{ id: "a", t: "朋友" }, { id: "a", t: "朋友" }] }]) {
    assert.equal((await call(translateEnv(), "/v1/translate", { body: bad })).response.status, 400);
  }
  for (const paragraph of ["字", "字".repeat(1200)]) assert.equal((await call(translateEnv(), "/v1/translate", { body: { ...translateInput, paragraph } })).response.status, 200);
  assert.equal((await call(translateEnv(), "/v1/translate", { body: "{" })).response.status, 400);
  assert.equal((await call(translateEnv(), "/v1/translate", { body: "x".repeat(33000) })).response.status, 413);
  const badClient = request("/v1/translate", { body: translateInput }); badClient.headers.set("X-Install-Id", "bad");
  assert.equal((await fetchHandler(badClient, translateEnv())).status, 400);
  assert.equal((await call(translateEnv(), "/v1/translate", { body: translateInput, headers: { Origin: "https://example.com" } })).response.status, 403);
  const preflight = await call(translateEnv(), "/v1/translate", { method: "OPTIONS", headers: { "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "Content-Type, X-Install-Id, X-Request-Id" } });
  assert.equal(preflight.response.status, 204);
  const env = translateEnv({ DAILY_REQUEST_CAP: "1" });
  await call(env, "/v1/translate", { body: translateInput });
  const capped = await call(env, "/v1/translate", { body: { ...translateInput, paragraph: "你好" } });
  assert.equal(capped.response.status, 429); assert.equal(capped.body.code, "daily_cap");
  assert.equal((await call(env, "/v1/translate", { body: translateInput })).body.cached, true);
  console.log("ok translate validation, client IDs, CORS preflight, budget cap and cached reads at cap");
}
{
  for (const response of ["待确认", "", '{"translation":"Friends"}']) {
    let calls = 0;
    const env = translateEnv({ AI: { async run() { calls++; return { response }; } } });
    const a = await call(env, "/v1/translate", { body: translateInput });
    assert.equal(a.body.translation, "待确认");
    await call(env, "/v1/translate", { body: translateInput });
    assert.equal(calls, 2);
    assert.equal([...env.CACHE.values.keys()].some((k) => k.startsWith("translate:")), false);
  }
  const env = translateEnv({ AI: { async run() { throw new Error("unavailable"); } } });
  const failed = await call(env, "/v1/translate", { body: translateInput });
  assert.equal(failed.response.status, 502);
  assert.equal(failed.body.code, "upstream_error");
  assert.equal([...env.CACHE.values.keys()].some((k) => k.startsWith("translate:")), false);
  // Explicit mock provider still soft-fails to 待确认 (no provider configured).
  const mockEnv = translateEnv({ PROVIDER: "mock" });
  assert.equal((await call(mockEnv, "/v1/translate", { body: translateInput })).body.translation, "待确认");
  console.log("ok translate failures/pending/JSON never cached; upstream throw is explicit error");
}
{
  const env = translateEnv();
  for (let i = 0; i < 60; i++) assert.equal((await call(env, "/v1/translate", { body: translateInput })).response.status, 200);
  assert.equal((await call(env, "/v1/translate", { body: translateInput })).response.status, 429);
  env.AI = baseEnv.AI;
  assert.equal((await call(env, "/v1/align", { body: alignInput })).response.status, 200);
  assert.ok([...env.CACHE.values.keys()].some((k) => k.startsWith("rate:translate:")));
  assert.ok([...env.CACHE.values.keys()].some((k) => k.startsWith("rate:align:")));
  console.log("ok translate 60/min bucket does not consume align bucket");
}
{
  const { DEFAULTS } = await import("../src/index.js");
  assert.equal(DEFAULTS.alignFirstTimeoutMs, 20000);
  assert.equal(DEFAULTS.translateHedgeMs, 4000);
  let calls = 0;
  const env = translateEnv({ AI: { async run(_m, args) {
    const n = ++calls;
    if (n === 1) await new Promise((resolve) => setTimeout(resolve, 4800));
    return { response: n === 1 ? "Original." : "Replica wins.", usage: { neurons: n === 1 ? 99 : 2 } };
  } } });
  const started = performance.now();
  const r = await call(env, "/v1/translate", { body: translateInput });
  const ms = performance.now() - started;
  assert.equal(r.body.translation, "Replica wins.");
  assert.equal(calls, 2, "at most one replica");
  assert.ok(ms >= 3900 && ms < 6000, `hedge elapsed ${ms}ms`);
  const day = new Date().toISOString().slice(0, 10);
  assert.deepEqual(JSON.parse(env.CACHE.values.get(`global:${day}`)), { neurons: 2, requests: 1 }, "adopted result charged immediately");
  await new Promise((resolve) => setTimeout(resolve, 850));
  assert.deepEqual(JSON.parse(env.CACHE.values.get(`global:${day}`)), { neurons: 101, requests: 1 }, "late loser neurons charged after settlement");
  assert.equal((await call(env, "/v1/translate", { body: translateInput })).body.translation, "Replica wins.", "late loser must not replace cache");
  assert.equal(calls, 2);
  console.log(`ok translate hedge uses exactly one replica at 4s, calibrated loser charge (${Math.round(ms)}ms)`);
}
{
  for (const flag of [undefined, "0", "1", "true"]) {
    const seen = [];
    const env = translateEnv({ LOCAL_DEV: flag, AI: { async run() { seen.push(performance.now()); return { response: "Friends are kind." }; } } });
    const t0 = performance.now();
    await call(env, "/v1/translate", { body: { ...translateInput, faultStallMs: 90 } });
    const ms = seen[0] - t0;
    assert.ok(["1", "true"].includes(flag) ? ms >= 75 : ms < 75, `fault flag=${flag}, ms=${ms}`);
  }
  const env = translateEnv({ LOCAL_DEV: "1" });
  const t0 = performance.now();
  const r = await call(env, "/v1/translate", { body: { ...translateInput, faultStallMs: 12000 } });
  assert.equal(r.body.translation, "Friends are kind.");
  assert.ok(performance.now() - t0 < 10000, "replica must not inherit first-call fault stall");
  console.log("ok fault stall gated on LOCAL_DEV=1/true and applies only to initial translate call");
}
{
  for (const flag of [undefined, "1"]) {
    const seen = [];
    const para = `茶葉貿易${flag ?? "x"}很重要。`;
    const env = translateEnv({ LOCAL_DEV: flag, FAULT_STALL_MATCH: "茶葉貿易", FAULT_STALL_MS: "90", AI: { async run() { seen.push(performance.now()); return { response: "Tea trade." }; } } });
    const t0 = performance.now();
    await call(env, "/v1/translate", { body: { ...translateInput, paragraph: para } });
    const ms = seen[0] - t0;
    assert.ok(flag ? ms >= 75 : ms < 75, `env stall flag=${flag}, ms=${ms}`);
    if (flag) {
      env.CACHE = new MemoryKV(); seen.length = 0;
      const t1 = performance.now();
      await call(env, "/v1/translate", { body: { ...translateInput, paragraph: para } });
      assert.ok(seen[0] - t1 < 75, "env stall fires once per distinct paragraph");
      seen.length = 0;
      const t2 = performance.now();
      await call(env, "/v1/translate", { body: { ...translateInput, paragraph: "朋友很友善。" } });
      assert.ok(seen[0] - t2 < 75, "non-matching paragraph not stalled");
    }
  }
  const env = translateEnv({ LOCAL_DEV: "1", FAULT_STALL_MATCH: "茶葉", FAULT_STALL_MS: "12000" });
  const t0 = performance.now();
  const r = await call(env, "/v1/translate", { body: { ...translateInput, paragraph: "茶葉要救。" } });
  assert.equal(r.body.translation, "Friends are kind.");
  assert.ok(performance.now() - t0 < 10000, "hedge rescues env-stalled paragraph");
  console.log("ok env FAULT_STALL_MATCH/MS gated on LOCAL_DEV, once per paragraph, hedge rescues");
}
{
  let calls = 0;
  const timers = [];
  const originalTimer = globalThis.setTimeout;
  const authority = "  My friends are nice.  ";
  const env = { ...baseEnv, CACHE: new MemoryKV(), AI: { async run(_m, args) {
    calls++;
    assert.equal(args.max_tokens, DEFAULTS.alignMaxTokens);
    assert.equal(args.chat_template_kwargs.enable_thinking, false);
    assert.equal(JSON.parse(args.messages[1].content).translation, authority);
    return { response: JSON.stringify({ pairs: [["朋友", "friends"]], groups: [] }) };
  } } };
  globalThis.setTimeout = (fn, ms, ...args) => { timers.push(ms); return originalTimer(fn, ms, ...args); };
  try {
    const r = await call(env, "/v1/align", { body: { ...alignInput, translation: authority } });
    assert.equal(r.body.translation, authority);
    assert.equal(r.body.links[0].e, "friends");
    assert.equal(authority.slice(...r.body.links[0].span), "friends");
    assert.ok(timers.includes(20000), "align attempt0 must use 20s timeout");
    assert.equal(calls, 1);
    assert.equal((await call(env, "/v1/align", { body: { ...alignInput, translation: authority } })).body.cached, true);
  } finally { globalThis.setTimeout = originalTimer; }
  for (const translation of [null, 123, "x".repeat(12001)]) assert.equal((await call(env, "/v1/align", { body: { ...alignInput, translation } })).response.status, 400);
  env.AI = baseEnv.AI;
  assert.equal((await call(env, "/v1/align", { body: alignInput })).body.translation, "Friends are kind.", "authority and legacy caches must differ");
  console.log("ok align authority echoed verbatim, pairs-only model output, default alignMaxTokens, 20s default and separate cache");
}
{
  let calls = 0;
  const env = { ...baseEnv, CACHE: new MemoryKV(), AI: { async run() {
    calls++; await new Promise((r) => setTimeout(r, 6200));
    return { response: '{"translation":"Friends are kind.","pairs":[["朋友","Friends"]],"groups":[]}' };
  } } };
  const r = await call(env, "/v1/align", { body: alignInput });
  assert.equal(r.body.translation, "Friends are kind."); assert.equal(calls, 1, "align must never hedge after 4s");
  console.log("ok align takes >4s without hedge");
}

{
  // Accelerate only the hedge clock for the additional race orderings. The
  // main hedge test above uses the real four-second clock.
  const originalTimer = globalThis.setTimeout;
  globalThis.setTimeout = (fn, ms, ...args) => originalTimer(fn, ms === 4000 ? 20 : ms, ...args);
  try {
    for (const replica of ["failure", "pending", "both-fail", "original-wins"]) {
      let calls = 0;
      const env = translateEnv({ AI: { async run() {
        const n = ++calls;
        if (n === 1) { await new Promise((r) => setTimeout(r, 45)); if (replica === "both-fail") throw new Error("original failure"); return { response: "Original survives.", usage: { neurons: 4 } }; }
        if (replica === "failure" || replica === "both-fail") throw new Error("replica failure");
        if (replica === "original-wins") await new Promise((r) => setTimeout(r, 70));
        return { response: replica === "pending" ? "待确认" : "Replica late." };
      } } });
      const r = await call(env, "/v1/translate", { body: translateInput });
      assert.equal(calls, 2);
      if (replica === "both-fail") {
        assert.equal(r.response.status, 502);
        assert.equal(r.body.code, "upstream_error");
        assert.equal([...env.CACHE.values.keys()].some((k) => k.startsWith("translate:")), false);
      } else {
        assert.equal(r.body.translation, "Original survives.");
      }
    }
  } finally { globalThis.setTimeout = originalTimer; }
  console.log("ok hedge waits for usable success across error/pending/late-replica races; never a third call");
}
{
  const tokens = [...Array.from({ length: 20 }, (_, i) => ({ id: `a${i}`, t: "第一" })), { id: "ap", t: "。" }, ...Array.from({ length: 20 }, (_, i) => ({ id: `b${i}`, t: "第二" })), { id: "bp", t: "。" }];
  const authority = "  First sentence. Second sentence.  ";
  const input = { paragraph: "第一".repeat(20) + "。" + "第二".repeat(20) + "。", tokens, lang: "zh", target: "en", translation: authority };
  const env = { ...baseEnv, CACHE: new MemoryKV(), AI: { async run(_m, args) {
    const words = String(JSON.parse(args.messages[1].content).words || "").split(" | ");
    const pairs = words.map((w, i) => {
      if (w === "第一") return [i, "First"];
      if (w === "第二") return [i, "Second"];
      return null;
    }).filter(Boolean);
    return { response: JSON.stringify({ translation: "Model must not replace this!", pairs, groups: [] }) };
  } } };
  const r = await call(env, "/v1/align", { body: input });
  assert.equal(r.body.chunks.total, 1); assert.equal(r.body.translation, authority);
  assert.equal(r.body.partial, false);
  assert.deepEqual(r.body.links.find((link) => link.t === "b0").span, [18, 24]);
  env.CACHE = new MemoryKV(); env.AI = { async run() { return { response: "invalid" }; } };
  const failed = await call(env, "/v1/align", { body: input });
  assert.equal(failed.body.translation, authority); assert.equal(failed.body.partial, true);
  assert.equal([...env.CACHE.values.keys()].some((k) => k.startsWith("align:")), false);
  console.log("ok whole-paragraph align ignores model rewrite, anchors to authority, echoes even when align fails");
}
{
  // Shared links must not drift to the next occurrence of a repeated phrase.
  const tokens = ["外国", "朋友", "和", "另一位", "外国", "朋友", "。"].map((t, i) => ({ id: `r${i}`, t }));
  const translation = "foreign friends and other foreign friends.";
  const env = { ...baseEnv, CACHE: new MemoryKV(), AI: { async run() { return { response: JSON.stringify({ pairs: [["外国朋友", "foreign friends"], ["和", "and"], ["另一位", "other"], ["外国朋友", "foreign friends"]], groups: [["外国朋友", "foreign friends"]] }) }; } } };
  const r = await call(env, "/v1/align", { body: { lang: "zh", target: "en", paragraph: tokens.map((t) => t.t).join(""), tokens, translation } });
  assert.equal(r.body.translation, translation);
  assert.deepEqual(r.body.links[0].span, [0, 15]);
  assert.deepEqual(r.body.links[1].span, [0, 15]);
  assert.deepEqual(r.body.links[4].span, [26, 41]);
  assert.deepEqual(r.body.links[5].span, [26, 41]);
  assert.deepEqual(r.body.groups[0].span, [0, 15]);
  console.log("ok authoritative shared phrase links retain identical spans across repeated phrases");
}
{
  const nativeFetch = globalThis.fetch, originalTimer = globalThis.setTimeout;
  let calls = 0, loserAborted = false;
  globalThis.setTimeout = (fn, ms, ...args) => originalTimer(fn, ms === 4000 ? 20 : ms, ...args);
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    assert.equal(body.max_tokens, 1024);
    assert.equal(body.response_format, undefined, "translate must request plain text");
    assert.equal(body.chat_template_kwargs.enable_thinking, false);
    const n = ++calls;
    if (n === 1) return new Promise((_, reject) => { init.signal.addEventListener("abort", () => { loserAborted = true; reject(init.signal.reason); }, { once: true }); });
    return new Response(JSON.stringify({ choices: [{ message: { content: "HTTP replica wins." } }] }), { status: 200 });
  };
  try {
    const env = { PROVIDER: "deepseek", DEEPSEEK_API_KEY: "synthetic-test-value", CACHE: new MemoryKV() };
    const r = await call(env, "/v1/translate", { body: translateInput });
    assert.equal(r.body.translation, "HTTP replica wins."); assert.equal(calls, 2); assert.equal(loserAborted, true);
  } finally { globalThis.fetch = nativeFetch; globalThis.setTimeout = originalTimer; }
  console.log("ok HTTP translate sends plain-text/512/no-thinking and aborts losing fetch");
}


{
  // Batch translate: up to 3 paragraphs / 1200 chars; per-paragraph cache; one chargeBudget; parse fallback.
  let calls = 0, seenMax = [];
  const env = translateEnv({ AI: { async run(_m, args) {
    calls++;
    seenMax.push(args.max_tokens);
    const texts = JSON.parse(args.messages[1].content).texts;
    assert.ok(Array.isArray(texts) && texts.length >= 2);
    return { response: JSON.stringify(texts.map((t, i) => `T${i}:${t.slice(0, 8)}.`)), usage: { neurons: 9 } };
  } } });
  const paragraphs = ["第一段内容。", "第二段内容。", "第三段内容。"];
  const r = await call(env, "/v1/translate", { body: { lang: "zh", target: "en", paragraphs } });
  assert.equal(r.response.status, 200);
  assert.equal(r.body.translations.length, 3);
  assert.equal(r.body.cached, false);
  assert.deepEqual(r.body.cachedFlags, [false, false, false]);
  assert.equal(calls, 1);
  assert.ok(seenMax[0] >= 1024 && seenMax[0] <= 4096, `scaled max_tokens ${seenMax[0]}`);
  const day = new Date().toISOString().slice(0, 10);
  assert.deepEqual(JSON.parse(env.CACHE.values.get(`global:${day}`)), { neurons: 9, requests: 1 }, "one charge per HTTP");
  // Per-paragraph cache hits skip the model.
  calls = 0;
  const again = await call(env, "/v1/translate", { body: { lang: "zh", target: "en", paragraphs } });
  assert.equal(again.body.cached, true);
  assert.deepEqual(again.body.cachedFlags, [true, true, true]);
  assert.equal(calls, 0);
  // Mixed: one new paragraph forces one model call only for the miss.
  calls = 0;
  env.AI = { async run(_m, args) {
    calls++;
    const texts = JSON.parse(args.messages[1].content).texts;
    assert.equal(texts.length, 1);
    return { response: JSON.stringify(["Only new."]), usage: { neurons: 2 } };
  } };
  const mixed = await call(env, "/v1/translate", { body: { lang: "zh", target: "en", paragraphs: ["第一段内容。", "全新段落。"] } });
  assert.equal(mixed.body.translations[0], r.body.translations[0]);
  assert.equal(mixed.body.translations[1], "Only new.");
  assert.deepEqual(mixed.body.cachedFlags, [true, false]);
  assert.equal(calls, 1);
  // Validation
  for (const bad of [
    { lang: "zh", target: "en", paragraphs: [] },
    { lang: "zh", target: "en", paragraphs: ["a", "b", "c", "d"] },
    { lang: "zh", target: "en", paragraphs: ["字".repeat(500), "字".repeat(500), "字".repeat(201)] },
    { lang: "zh", target: "en", paragraph: "x", paragraphs: ["a", "b"] },
  ]) assert.equal((await call(translateEnv(), "/v1/translate", { body: bad })).response.status, 400);
  // Unparseable batch output falls back to per-paragraph requests (no lost paragraphs).
  let fallbackCalls = 0;
  const env2 = translateEnv({ AI: { async run(_m, args) {
    fallbackCalls++;
    const content = args.messages[1].content;
    if (content.includes('"texts"')) return { response: "not-json-array", usage: { neurons: 1 } };
    return { response: "Solo ok.", usage: { neurons: 1 } };
  } } });
  const fb = await call(env2, "/v1/translate", { body: { lang: "zh", target: "en", paragraphs: ["甲。", "乙。"] } });
  assert.equal(fb.response.status, 200);
  assert.deepEqual(fb.body.translations, ["Solo ok.", "Solo ok."]);
  assert.ok(fallbackCalls >= 3, `batch attempt + 2 singles, got ${fallbackCalls}`);
  console.log("ok translate batch 3/1200, per-paragraph cache, one budget charge, parse fallback");
}

// LOCAL_DEV logs actual model usage without network or repository artifacts.
{
 const {mkdtemp,readFile,rm}=await import('node:fs/promises');const {tmpdir}=await import('node:os');const {join}=await import('node:path');const {summarizeUsage}=await import('./summarize-usage.mjs');
 const dir=await mkdtemp(join(tmpdir(),'tfirst-usage-')),path=join(dir,'usage.jsonl'),originalFetch=globalThis.fetch;
 try{
  globalThis.fetch=async()=>({ok:true,json:async()=>({choices:[{message:{content:'Friends are kind.'}}],usage:{prompt_tokens:13,completion_tokens:7}})});
  const env=translateEnv({PROVIDER:'openai',OPENAI_BASE_URL:'https://mock.invalid',OPENAI_MODEL:'mock',LOCAL_DEV:'true',USAGE_LOG:path});
  await fetchHandler(request('/v1/translate',{body:translateInput}),env);
  const rows=(await readFile(path,'utf8')).trim().split('\n').map(JSON.parse);assert.equal(rows.length,1);assert.equal(rows[0].endpoint,'translate');assert.equal(rows[0].hedge,false);assert.equal(rows[0].paragraphs,1);assert.equal(rows[0].prompt_tokens,13);assert.equal(rows[0].completion_tokens,7);
  const jsonl=await readFile(path,'utf8');assert.equal(summarizeUsage(jsonl).translate.requests,1);assert.equal(summarizeUsage(jsonl).translate.prompt_tokens,13);assert.equal(summarizeUsage(jsonl,{since:'2999-01-01T00:00:00Z'}).translate.requests,0);
  await fetchHandler(request('/v1/translate',{body:translateInput}),translateEnv({...env,CACHE:new MemoryKV(),LOCAL_DEV:'false'}));assert.equal(await readFile(path,'utf8'),jsonl,'production must never write local usage');
  // Record align calls, including Workers AI responses without token usage.
  await fetchHandler(request('/v1/align',{body:{...alignInput,translation:'Friends are kind.'}}),translateEnv({LOCAL_DEV:'1',USAGE_LOG:path,AI:{async run(){return {response:JSON.stringify({pairs:[['朋友','Friends']],groups:[]})};}}}));
  let all=(await readFile(path,'utf8')).trim().split('\n').map(JSON.parse);assert.equal(all.at(-1).endpoint,'align');assert.equal(all.at(-1).prompt_tokens,null);assert.equal(summarizeUsage(all.map(JSON.stringify).join('\n')).align.requests,1);
  const originalTimer=globalThis.setTimeout;let count=0;
  globalThis.setTimeout=(fn,ms,...args)=>originalTimer(fn,ms===6000?5:ms,...args);
  globalThis.fetch=async(_url,init)=>{if(++count===1)return new Promise((resolve,reject)=>init.signal.addEventListener('abort',()=>reject(init.signal.reason),{once:true}));return {ok:true,json:async()=>({choices:[{message:{content:'Hedged translation.'}}],usage:{prompt_tokens:17,completion_tokens:9}})};};
  try{await fetchHandler(request('/v1/translate',{body:translateInput}),{...env,CACHE:new MemoryKV()});}finally{globalThis.setTimeout=originalTimer;}
  // Loser logging finishes asynchronously after its abort.
  for(let i=0;i<40;i++){all=(await readFile(path,'utf8')).trim().split('\n').map(JSON.parse);if(all.length===4)break;await new Promise(r=>originalTimer(r,2));}
  assert.equal(all.length,4);const summary=summarizeUsage(all.map(JSON.stringify).join('\n'));assert.equal(summary.translate.requests,3);assert.equal(summary.translate.hedge,1);assert.equal(summary.translate.prompt_tokens,30);assert.equal(summary.translate.completion_tokens,16);assert.equal(count,2);
  console.log('ok LOCAL_DEV usage JSONL, align null usage, hedge/aborted replica accounting and filtered summary; production does not write');
 }finally{globalThis.fetch=originalFetch;await rm(dir,{recursive:true,force:true});}
}

{
  // traditional characters that appear only inside a leading <think> block are not a leak
  resetBudgetTripForTests();
  let n = 0;
  const env = { ...baseEnv, CACHE: new MemoryKV(), AI: { async run() {
    n++;
    return { response: n === 1 ? "<think>這裡是繁體</think>\n朋友在本句中指友善的人。" : "第二次不該出現。", usage: { neurons: 1 } };
  } } };
  const r = await call(env, "/v1/ai", { body: { preset: "explain", word: "朋友", pinyin: "péngyou", sentenceZh: "朋友很友善。", sentenceEn: "Friends are kind.", pageTitle: "t", lang: "en", group: null } });
  assert.equal(r.response.status, 200);
  assert.equal(n, 1);
  assert.equal(r.body.text, "朋友在本句中指友善的人。");
  console.log("ok think-block traditional chars do not force a second model call");
}

{
  // degenerate answer, then the retry throws: bill the neurons the first call actually spent
  resetBudgetTripForTests();
  const day = new Date().toISOString().slice(0, 10);
  const install = "123e4567-e89b-42d3-a456-426614174444";
  let calls = 0;
  const kv = new MemoryKV();
  const env = { ...baseEnv, CACHE: kv, AI: { async run() {
    calls++;
    if (calls === 1) return { response: "abcdabcdabcdabcd", usage: { neurons: 5 } };
    throw new Error("upstream down");
  } } };
  const r = await call(env, "/v1/ai", { body: { preset: "explain", word: "朋友", pinyin: "péngyou", sentenceZh: "朋友很友善。", sentenceEn: "Friends are kind.", group: null, pageTitle: "", lang: "en" }, install });
  assert.equal(calls, 2);
  assert.equal(r.response.status, 502);
  assert.equal(r.body.code, "upstream_error");
  assert.deepEqual(JSON.parse(kv.values.get(`global:${day}`)), { neurons: 5, requests: 1 });
  assert.equal(kv.values.get(`quota:${day}:${install}`), undefined);
  console.log("ok failed retry still bills the first call's neurons");
}

{
  // a Workers AI attempt that ends in "AI timeout" is mode mock, but it still spent the align estimate
  resetBudgetTripForTests();
  const day = new Date().toISOString().slice(0, 10);
  let calls = 0;
  const kv = new MemoryKV();
  const env = { ...baseEnv, CACHE: kv, ALIGN_FIRST_TIMEOUT_MS: "20", ALIGN_RETRY_TIMEOUT_MS: "20", AI: { async run() { calls++; return new Promise(() => {}); } } };
  const r = await call(env, "/v1/align", { body: alignInput });
  assert.equal(r.response.status, 200);
  assert.ok(calls >= 1 && calls <= 2, `expected 1–2 attempts on whole-paragraph align, got ${calls}`);
  assert.match(String(r.body.chunks.diag[0].reason || ""), /AI timeout/i);
  assert.equal(r.body.usage.neurons, 40 * calls);
  assert.deepEqual(JSON.parse(kv.values.get(`global:${day}`)), { neurons: 40 * calls, requests: 1 });
  console.log("ok timed-out align attempts bill the align neuron estimate");
}

{
  // DeepSeek json_object is only valid for align; explain/grammar are prose and examples is an array
  const seen = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (_url, init) => {
    const payload = JSON.parse(init.body);
    seen.push(payload.response_format?.type ?? null);
    const input = JSON.parse(payload.messages[1].content);
    let content;
    if (input.text) content = JSON.stringify({ translation: "Friends are kind.", pairs: [["朋友", "Friends"]], groups: [] });
    else if (input.preset === "examples") content = JSON.stringify([{ zh: "他是我的朋友。", en: "He is my friend." }, { zh: "朋友来了。", en: "A friend arrived." }]);
    else content = "朋友在本句中指友善的人。";
    return new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  try {
    const env = { ...baseEnv, PROVIDER: "deepseek", DEEPSEEK_API_KEY: "test-key", CACHE: new MemoryKV() };
    const ai = (preset) => ({ preset, word: "朋友", pinyin: "péngyou", sentenceZh: "朋友很友善。", sentenceEn: "Friends are kind.", group: null, pageTitle: "", lang: "en" });
    const align = await call(env, "/v1/align", { body: alignInput });
    const explain = await call(env, "/v1/ai", { body: ai("explain") });
    const grammar = await call(env, "/v1/ai", { body: ai("grammar") });
    const examples = await call(env, "/v1/ai", { body: ai("examples") });
    assert.equal(align.response.status, 200);
    assert.equal(explain.response.status, 200);
    assert.equal(grammar.response.status, 200);
    assert.equal(examples.response.status, 200);
    assert.deepEqual(seen, ["json_object", null, null, null]);
  } finally {
    globalThis.fetch = originalFetch;
  }
  console.log("ok DeepSeek json_object is sent only for align");
}

{
  // Calibrated neuron accounting: translate truncation retry charges both attempts even if retry is not adopted
  resetBudgetTripForTests();
  const day = new Date().toISOString().slice(0, 10);
  let calls = 0;
  const kv = new MemoryKV();
  const env = translateEnv({
    CACHE: kv,
    AI: {
      async run() {
        calls++;
        if (calls === 1) {
          // Truncated: source ends with "。" but English ends with no terminal punctuation
          return { response: "Friends are", usage: { neurons: 3.5 } };
        }
        // Retry returns a shorter candidate that is not preferred, but still spent neurons
        return { response: "Friends", usage: { neurons: 4.25 } };
      }
    }
  });
  const r = await call(env, "/v1/translate", { body: translateInput });
  assert.equal(r.response.status, 200);
  assert.equal(calls, 2);
  // Source kept earlier longer candidate
  assert.equal(r.body.translation, "Friends are");
  // Both calls charged to budget: 3.5 + 4.25 = 7.75
  assert.deepEqual(JSON.parse(kv.values.get(`global:${day}`)), { neurons: 7.75, requests: 1 });
  console.log("ok truncation retry charges both calls even when retry is not adopted");
}

{
  // Calibrated neuron accounting: translate truncation retry failure still bills first call neurons
  resetBudgetTripForTests();
  const day = new Date().toISOString().slice(0, 10);
  let calls = 0;
  const kv = new MemoryKV();
  const env = translateEnv({
    CACHE: kv,
    AI: {
      async run() {
        calls++;
        if (calls === 1) {
          return { response: "Friends are", usage: { neurons: 3.5 } };
        }
        throw new Error("upstream exploded on retry");
      }
    }
  });
  const r = await call(env, "/v1/translate", { body: translateInput });
  assert.equal(calls, 2);
  assert.equal(r.response.status, 502);
  assert.equal(r.body.code, "upstream_error");
  // First call 3.5 neurons charged to budget
  assert.deepEqual(JSON.parse(kv.values.get(`global:${day}`)), { neurons: 3.5, requests: 1 });
  console.log("ok translate truncation retry failure still bills first call neurons");
}

{
  // Calibrated neuron accounting: align failure on retry still charges attempt 0 neurons
  resetBudgetTripForTests();
  const day = new Date().toISOString().slice(0, 10);
  let calls = 0;
  const kv = new MemoryKV();
  const env = {
    ...baseEnv,
    CACHE: kv,
    AI: {
      async run() {
        calls++;
        if (calls === 1) {
          // Partial/unusable align response that spent neurons
          return { response: "{\"error\":\"unusable\"}", usage: { neurons: 6.25 } };
        }
        throw new Error("upstream exploded on retry");
      }
    }
  };
  const r = await call(env, "/v1/align", { body: alignInput });
  assert.equal(calls, 2);
  assert.equal(r.response.status, 502);
  assert.equal(r.body.code, "upstream_error");
  assert.deepEqual(JSON.parse(kv.values.get(`global:${day}`)), { neurons: 6.25, requests: 1 });
  console.log("ok align retry fatal error still bills attempt 0 neurons");
}

{
  // Simulated waitUntil: verify hedge replica loser is charged in background via ctx.waitUntil
  resetBudgetTripForTests();
  const day = new Date().toISOString().slice(0, 10);
  let calls = 0;
  const kv = new MemoryKV();
  const waitUntilPromises = [];
  const mockCtx = {
    waitUntil(promise) {
      waitUntilPromises.push(Promise.resolve(promise));
    }
  };
  const env = translateEnv({
    CACHE: kv,
    AI: {
      async run() {
        const n = ++calls;
        if (n === 1) {
          // Late loser: takes longer than the hedge delay (4000ms)
          await new Promise((resolve) => setTimeout(resolve, 4600));
          return { response: "Late original.", usage: { neurons: 88 } };
        }
        // Replica finishes quickly
        return { response: "Fast replica wins.", usage: { neurons: 3 } };
      }
    }
  });

  const r = await call(env, "/v1/translate", { body: translateInput, ctx: mockCtx });
  assert.equal(r.response.status, 200);
  assert.equal(r.body.translation, "Fast replica wins.");
  assert.equal(calls, 2);
  assert.ok(waitUntilPromises.length > 0, "ctx.waitUntil must capture the late loser background promise");

  // Before awaiting waitUntil promises: only the winner (3 neurons, 1 request) is charged
  assert.deepEqual(JSON.parse(kv.values.get(`global:${day}`)), { neurons: 3, requests: 1 });

  // Now simulate the Cloudflare Worker runtime awaiting all background waitUntil tasks
  await Promise.all(waitUntilPromises);

  // Late loser's 88 neurons must be charged with requests=0 (total 91 neurons, 1 request)
  assert.deepEqual(JSON.parse(kv.values.get(`global:${day}`)), { neurons: 91, requests: 1 });
  console.log("ok simulated waitUntil proves late loser is charged with requests=0 after HTTP response");
}

{
  // Simulated waitUntil: verify late loser that rejects/fails still charges estimate
  resetBudgetTripForTests();
  const day = new Date().toISOString().slice(0, 10);
  let calls = 0;
  const kv = new MemoryKV();
  const waitUntilPromises = [];
  const mockCtx = {
    waitUntil(promise) {
      waitUntilPromises.push(Promise.resolve(promise));
    }
  };
  const env = translateEnv({
    CACHE: kv,
    AI: {
      async run() {
        const n = ++calls;
        if (n === 1) {
          await new Promise((resolve) => setTimeout(resolve, 4500));
          throw new Error("Late upstream crash in worker AI");
        }
        return { response: "Fast replica wins.", usage: { neurons: 4 } };
      }
    }
  });

  const r = await call(env, "/v1/translate", { body: translateInput, ctx: mockCtx });
  assert.equal(r.response.status, 200);
  assert.equal(r.body.translation, "Fast replica wins.");
  assert.equal(calls, 2);
  assert.ok(waitUntilPromises.length > 0, "ctx.waitUntil must capture the late loser background promise");

  // Before waitUntil: only winner charged
  assert.deepEqual(JSON.parse(kv.values.get(`global:${day}`)), { neurons: 4, requests: 1 });

  // Await waitUntil promises
  await Promise.all(waitUntilPromises);

  // Failed late loser must NOT be swallowed without estimate:
  // ESTIMATE_NEURONS.translate is 12, so 4 + 12 = 16 neurons, 1 request
  assert.deepEqual(JSON.parse(kv.values.get(`global:${day}`)), { neurons: 16, requests: 1 });
  console.log("ok simulated waitUntil proves late loser failure charges estimate without swallow");
}

{
  // Concurrent chargeBudget in same isolate does not lose charges
  resetBudgetTripForTests();
  const day = new Date().toISOString().slice(0, 10);
  const kv = new MemoryKV();
  const env = { CACHE: kv };
  const now = Date.now();
  await Promise.all([
    chargeBudget(env, now, 10, 1),
    chargeBudget(env, now, 5, 0)
  ]);
  assert.deepEqual(JSON.parse(kv.values.get(`global:${day}`)), { neurons: 15, requests: 1 });
  console.log("ok concurrent chargeBudget calls serialize safely without lost charges");
}

{
  // P1-C: compact a preserves 5-token phrase spans and intra-sentence inversions while rejecting mega-blocks;
  // reanchorTranslation completeness checks content tokens so skipped function words do not trigger reanchor_sparse.
  const { normalizePairs } = await import("../src/align.js");
  const gongchaZh = "宋代貢茶製作蓬勃發展，尤其以福建北苑所產的龍鳳團茶最為著名。";
  const gongchaTokens = ["宋代","貢茶","製作","蓬勃","發展","，","尤其","以","福建","北苑","所","產","的","龍鳳","團","茶","最為","著名","。"].map((t, i) => ({ id: "p1c-" + i, t }));
  const gongchaEn = "The production of tribute tea flourished during the Song Dynasty, with the dragon and phoenix cake teas from Beiyuan in Fujian being the most renowned.";
  const norm = normalizePairs(
    JSON.stringify({ a: "0-4=0-6;8-11=13-17;13-17=19-24" }),
    gongchaZh,
    gongchaTokens,
    gongchaEn
  );
  assert.ok(norm, "5-token phrase spans in compact a must normalize cleanly");
  assert.ok(norm.links.has(1) && norm.links.has(13) && norm.links.has(17), "phrase span tokens must retain links");

  const invText = "在西漢已有茶的記載。";
  const invTokens = ["在", "西漢", "已有", "茶", "的", "記載", "。"].map((t, i) => ({ id: "inv-" + i, t }));
  const invEn = "Records of tea existed in the Western Han.";
  const invNorm = normalizePairs(
    JSON.stringify({ a: "1=5-6;2=3;3=2;5=0" }),
    invText,
    invTokens,
    invEn
  );
  assert.ok(invNorm && invNorm.links.has(3) && invNorm.links.has(5), "intra-sentence Chinese-to-English syntactic inversion must not be dropped");

  const megaTokens = Array.from({ length: 50 }, (_, i) => ({ id: "m-" + i, t: "茶" }));
  const megaNorm = normalizePairs(JSON.stringify({ a: "0-49=0-5" }), "茶".repeat(50), megaTokens, "Tea is grown across many provinces.");
  assert.equal(megaNorm.links.size, 0, "coarse 50-token mega-blocks must still be rejected");

  // /v1/align with skipped function words (在/和/的/之/與) must stay partial: false after reanchorTranslation
  const funcTokens = ["在", "唐代", "和", "宋代", "的", "茶館", "與", "飲茶", "之", "風", "盛行", "。"].map((t, i) => ({ id: "f-" + i, t }));
  const funcPara = funcTokens.map((t) => t.t).join("");
  const funcEn = "Teahouses and tea-drinking customs flourished in the Tang and Song dynasties.";
  const funcEnv = {
    ...baseEnv,
    CACHE: new MemoryKV(),
    AI: {
      async run() {
        return { response: JSON.stringify({ a: "1=6;3=8-9;5=0;7=2;9=3;10=4" }) };
      }
    }
  };
  const okRes = await call(funcEnv, "/v1/align", {
    body: { paragraph: funcPara, tokens: funcTokens, lang: "zh", target: "en", translation: funcEn }
  });
  assert.equal(okRes.body.partial, false, "skipped function words must not flip complete align to reanchor_sparse");

  // Genuine unanchored content words must still flip to partial: true (reanchor_sparse) and avoid caching
  const badEnv = {
    ...baseEnv,
    CACHE: new MemoryKV(),
    AI: {
      async run() {
        return {
          response: JSON.stringify({
            translation: "Different words entirely: alpha beta gamma delta epsilon zeta.",
            pairs: [[1, "alpha"], [3, "beta"], [5, "gamma"], [7, "delta"], [9, "epsilon"], [10, "zeta"]],
            groups: []
          })
        };
      }
    }
  };
  const badRes = await call(badEnv, "/v1/align", {
    body: { paragraph: funcPara, tokens: funcTokens, lang: "zh", target: "en", translation: funcEn }
  });
  assert.equal(badRes.body.partial, true, "unanchored content links must still mark partial: true");
  assert.equal(badRes.body.chunks.diag[0].reason, "incomplete");
  assert.equal([...badEnv.CACHE.values.keys()].filter((k) => k.startsWith("align:")).length, 0);
  console.log("ok P1-C phrase spans, intra-sentence inversion, and content-word reanchor completeness");
}

{
  const env = {
    ...baseEnv,
    CACHE: new MemoryKV(),
    AI: {
      async run(_model, args) {
        if (args.stream) {
          const encoder = new TextEncoder();
          return new ReadableStream({
            async start(controller) {
              controller.enqueue(encoder.encode("data: " + JSON.stringify({ choices: [{ delta: { content: "Streaming " } }] }) + "\n\n"));
              await new Promise(r => setTimeout(r, 10));
              controller.enqueue(encoder.encode("data: " + JSON.stringify({ choices: [{ delta: { content: "works." } }] }) + "\n\n"));
              controller.enqueue(encoder.encode("data: [DONE]\n\n"));
              controller.close();
            }
          });
        }
        return { response: "Streaming works." };
      }
    }
  };
  const tasks = [];
  const req = request("/v1/translate", { body: { paragraph: "流式测试。", lang: "zh", target: "en", stream: true }, headers: { Accept: "text/event-stream" } });
  const res = await fetchHandler(req, env, { waitUntil: (p) => tasks.push(p) });
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type"), /text/);
  const text = await res.text();
  await Promise.all(tasks);
  assert.match(text, /event: delta/);
  assert.match(text, /event: done/);
  assert.match(text, /Streaming works/);
  console.log("ok translation streaming SSE protocol (delta + done)");
}

{
  const env = { ...baseEnv, CACHE: new MemoryKV() };
  const firstRes = await call(env, "/v1/translate", { body: { paragraph: "缓存测试。", lang: "zh", target: "en" } });
  assert.equal(firstRes.response.status, 200);

  const streamReq = request("/v1/translate", { body: { paragraph: "缓存测试。", lang: "zh", target: "en", stream: true }, headers: { Accept: "text/event-stream" } });
  const streamRes = await fetchHandler(streamReq, env);
  assert.equal(streamRes.headers.get("content-type"), "application/json; charset=utf-8");
  const jsonBody = await streamRes.json();
  assert.equal(jsonBody.cached, true);
  console.log("ok cache hit ignores stream request and returns application/json at once");
}

{
  measureSelfCheck();
  console.log("ok measure-streaming percentile nearest-rank self-check");
}

{
  const prompts = [];
  const env = {
    ...baseEnv,
    CACHE: new MemoryKV(),
    AI: {
      async run(_model, payload) {
        prompts.push(payload.messages?.[0]?.content || "");
        return { response: 'In this sentence, "朋友" means "friends" and acts as the subject.' };
      },
    },
  };
  const enRes = await call(env, "/v1/ai", {
    body: { preset: "explain", word: "朋友", pinyin: "péngyou", sentenceZh: "朋友很友善。", sentenceEn: "Friends are kind.", pageTitle: "", lang: "en", group: null },
  });
  assert.equal(enRes.response.status, 200);
  assert.match(prompts[0], /English-native Chinese learners/);
  assert.match(enRes.body.text, /friends/i);

  const zhRes = await call(env, "/v1/ai", {
    body: { preset: "explain", word: "朋友", pinyin: "péngyou", sentenceZh: "朋友很友善。", sentenceEn: "Friends are kind.", pageTitle: "", lang: "zh-CN", group: null },
  });
  assert.equal(zhRes.response.status, 200);
  assert.match(prompts[1], /简体中文/);

  // English refusal string must be rejected as 502 without charging user quota
  const refEnv = {
    ...baseEnv,
    CACHE: new MemoryKV(),
    AI: { async run() { return { response: "Unable to determine how this word is used in this sentence." }; } },
  };
  const refRes = await call(refEnv, "/v1/ai", {
    body: { preset: "explain", word: "朋友", pinyin: "péngyou", sentenceZh: "今天下雨。", sentenceEn: "It rains.", pageTitle: "", lang: "en", group: null },
  });
  assert.equal(refRes.response.status, 502);

  // Mock response defaults to English for lang=en and Chinese for lang=zh-CN
  const mockEnv = { ...baseEnv, PROVIDER: "mock", AI: undefined, CACHE: new MemoryKV() };
  const enMock = await call(mockEnv, "/v1/ai", {
    body: { preset: "explain", word: "朋友", pinyin: "péngyou", sentenceZh: "朋友很友善。", sentenceEn: "Friends are kind.", pageTitle: "", lang: "en", group: null },
  });
  assert.match(enMock.body.text, /Local preview mode/);
  const zhMock = await call(mockEnv, "/v1/ai", {
    body: { preset: "explain", word: "朋友", pinyin: "péngyou", sentenceZh: "朋友很友善。", sentenceEn: "Friends are kind.", pageTitle: "", lang: "zh-CN", group: null },
  });
  assert.match(zhMock.body.text, /本地演示/);
  console.log("ok AI prompts honor input.lang (en default + zh-CN) and English/Chinese refusals");
}

await import("./stream-test.mjs");
