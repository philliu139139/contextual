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
  // A 300+ character paragraph retries only the truncated chunk, once, and keeps successful chunks.
  const letters = { 甲: "Alpha", 乙: "Beta", 丙: "Gamma" };
  const paragraph = ["甲", "乙", "丙"].map((ch) => ch.repeat(100) + "。").join("");
  const tokens = Array.from(paragraph, (t, i) => ({ id: String(i), t }));
  const calls = new Map();
  const ai = { async run(_model, args) {
    const text = JSON.parse(args.messages[1].content).text;
    const key = text[0];
    const n = (calls.get(key) || 0) + 1;
    calls.set(key, n);
    if (key === "乙" && n === 1) return { response: '{"translation":"Beta sentence,"' };
    return { response: JSON.stringify({ translation: `${letters[key]} sentence.`, pairs: [[key, `${letters[key]} sentence.`]], groups: [] }), usage: { neurons: 1 } };
  } };
  const env = { ...baseEnv, CACHE: new MemoryKV(), AI: ai };
  const r = await call(env, "/v1/align", { body: { paragraph, tokens, lang: "zh", target: "en" } });
  assert.ok(paragraph.length >= 300);
  assert.equal(r.response.status, 200);
  assert.equal(r.body.partial, false);
  assert.equal(r.body.chunks.total, 9);
  assert.ok(r.body.chunks.diag.every((d) => d.ok));
  assert.equal(r.body.chunks.diag.filter((d) => d.attempts === 2).length, 1, "only the truncated chunk is retried once");
  assert.deepEqual(Object.fromEntries(calls), { 甲: 3, 乙: 4, 丙: 3 });
  assert.match(r.body.translation, /Alpha sentence\..*Beta sentence\..*Gamma sentence\./);
  console.log("ok long paragraph truncation recovery: 300+ chars, only failed chunk retried once");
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
  const { chunkParagraph } = await import("../src/align.js");
  const clauseTokens = [];
  for (let i = 0; i < 120; i++) {
    clauseTokens.push({ id: `c${i}`, t: `词${i}` });
    if (i % 5 === 4 && i !== 119) clauseTokens.push({ id: `p${i}`, t: "，" });
  }
  const clauseParagraph = clauseTokens.map((tok) => tok.t).join("");
  const clauseChunks = chunkParagraph(clauseParagraph, clauseTokens, 36);
  assert.ok(clauseChunks.length > 1, "a long comma-delimited sentence must split into multiple chunks");
  assert.ok(clauseChunks.every((chunk) => chunk.idx.length <= 36), "clause chunks must stay within maxTokens");

  const hardTokens = Array.from({ length: 80 }, (_, i) => ({ id: `h${i}`, t: "字" }));
  const hardChunks = chunkParagraph("字".repeat(80), hardTokens, 36);
  assert.ok(hardChunks.length > 1, "a long clause without punctuation must hard-split");
  assert.ok(hardChunks.every((chunk) => chunk.idx.length <= 36), "hard-split chunks must stay within maxTokens");
  assert.ok(hardChunks.some((chunk) => chunk.idx.length === 36), "hard split must use the full token budget");
  console.log("ok long single sentence splits at clauses and hard token boundaries within 36");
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
  console.log("ok truncated pairs-only salvage uses authoritative translation");
}

{
  const words = Array.from({ length: 150 }, (_, i) => ({ id: `e${i}`, t: `词${i}` }));
  const tokens = [];
  for (let i = 0; i < words.length; i++) {
    tokens.push(words[i]);
    if (i % 5 === 4 && i !== words.length - 1) tokens.push({ id: `ep${i}`, t: "，" });
  }
  const paragraph = tokens.map((tok) => tok.t).join("");
  const authority = words.map((_, i) => `w${i}`).join(" ");
  let calls = 0;
  let truncatedOnce = false;
  const env = {
    ...baseEnv,
    CACHE: new MemoryKV(),
    AI: { async run(_model, args) {
      calls++;
      const input = JSON.parse(args.messages[1].content);
      assert.equal(input.translation, authority);
      const pairs = input.words.split(" | ").flatMap((word) => {
        const match = /^词(\d+)$/u.exec(word);
        return match ? [[word, `w${match[1]}`]] : [];
      });
      const serialized = pairs.map((pair) => JSON.stringify(pair)).join(",");
      if (!truncatedOnce) {
        truncatedOnce = true;
        const kept = pairs.slice(0, Math.max(1, Math.floor(pairs.length / 2))).map((pair) => JSON.stringify(pair)).join(",");
        return { response: `{"pairs":[${kept}` };
      }
      return { response: `{"pairs":[${serialized}]}` };
    } }
  };
  const r = await call(env, "/v1/align", { body: { paragraph, tokens, lang: "zh", target: "en", translation: authority } });
  assert.equal(r.response.status, 200);
  assert.ok(paragraph.length >= 300);
  assert.ok(r.body.chunks.total >= 2);
  assert.equal(r.body.partial, false);
  assert.ok(r.body.chunks.diag.every((diag) => diag.ok));
  assert.equal(r.body.chunks.diag[0].attempts, 1, "truncated pairs-only salvage must avoid a retry");
  assert.equal(r.body.translation, authority);
  assert.ok(r.body.links.filter((link) => link.status === "ok").length >= 1);
  assert.equal(calls, r.body.chunks.total);
  console.log("ok /v1/align chunks a long sentence and salvages truncated pairs-only output");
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
  assert.equal(second.body.translation, 'Alpha. Alpha. Beta. Beta.');
  assert.equal(second.body.chunks.total, 4);
  assert.deepEqual(second.body.chunks.diag.map((d) => d.cached), [true, true, false, false]);
  assert.equal(second.body.links[0].e, 'Alpha');
  assert.deepEqual(second.body.links[0].span, [0, 5]);
  assert.equal(alphaCalls, 2, 'successful cached chunks are reused without regenerating them');
  // Old deployed entries serialized Map as {}; ignore them rather than crash.
  for (const [key, value] of kv.values) {
    if (key.startsWith('align:')) kv.values.delete(key);
    if (key.startsWith('chunk:')) { const stale = JSON.parse(value); stale.links = {}; kv.values.set(key, JSON.stringify(stale)); }
  }
  const legacy = await call(env, '/v1/align', { body: input });
  assert.equal(legacy.body.partial, false);
  assert.equal(legacy.body.translation, 'Alpha. Alpha. Beta. Beta.');
  assert.equal(alphaCalls, 4, 'legacy invalid Map entries are regenerated safely');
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
  const sourceTokens = Array.from({ length: Math.ceil(source.length / 3) }, (_, i) => ({ id: `s${i}`, t: source.slice(i * 3, i * 3 + 3) }));
  const result = await call(env, '/v1/align', { body: { paragraph: source, tokens:sourceTokens, lang:'zh', target:'en' } });
  assert.equal(result.body.partial, false);
  assert.equal(result.body.chunks.diag[0].attempts, 2);
  assert.equal(calls, 2);
  console.log('ok unfinished sentence translations are retried, source headings remain valid');
}

// Translate-first contracts: these fail if the route, independent bucket, hedge,
// authoritative translation or model output limits regress.
const translateInput = { lang: "zh", target: "en", paragraph: "朋友很友善。" };
const translateEnv = (extra = {}) => ({ ...baseEnv, CACHE: new MemoryKV(), AI: { async run() { return { response: "Friends are kind.", usage: { neurons: 3 } }; } }, ...extra });
{
  let calls = 0;
  const env = translateEnv({ AI: { async run(_m, args) {
    calls++;
    assert.equal(args.max_tokens, 512);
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
  console.log("ok translate plain text, 512 tokens, no thinking, 24h cache, CORS and single budget charge");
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
  assert.equal(DEFAULTS.alignFirstTimeoutMs, 12000);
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
  assert.deepEqual(JSON.parse(env.CACHE.values.get(`global:${day}`)), { neurons: 2, requests: 1 }, "only adopted result is charged");
  await new Promise((resolve) => setTimeout(resolve, 850));
  assert.deepEqual(JSON.parse(env.CACHE.values.get(`global:${day}`)), { neurons: 2, requests: 1 }, "late loser must not charge");
  assert.equal((await call(env, "/v1/translate", { body: translateInput })).body.translation, "Replica wins.", "late loser must not replace cache");
  assert.equal(calls, 2);
  console.log(`ok translate hedge uses exactly one replica at 4s, winner-only charge (${Math.round(ms)}ms)`);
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
    assert.equal(args.max_tokens, 1024);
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
    assert.ok(timers.includes(12000), "align attempt0 must use 12s timeout");
    assert.equal(calls, 1);
    assert.equal((await call(env, "/v1/align", { body: { ...alignInput, translation: authority } })).body.cached, true);
  } finally { globalThis.setTimeout = originalTimer; }
  for (const translation of [null, 123, "x".repeat(12001)]) assert.equal((await call(env, "/v1/align", { body: { ...alignInput, translation } })).response.status, 400);
  env.AI = baseEnv.AI;
  assert.equal((await call(env, "/v1/align", { body: alignInput })).body.translation, "Friends are kind.", "authority and legacy caches must differ");
  console.log("ok align authority echoed verbatim, pairs-only model output, 1024 tokens, 12s default and separate cache");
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
    const text = JSON.parse(args.messages[1].content).text;
    return { response: JSON.stringify({ translation: "Model must not replace this!", pairs: [[text.slice(0, 2), text.startsWith("第一") ? "First" : "Second"]], groups: [] }) };
  } } };
  const r = await call(env, "/v1/align", { body: input });
  assert.equal(r.body.chunks.total, 2); assert.equal(r.body.translation, authority);
  assert.deepEqual(r.body.links.find((link) => link.t === "b0").span, [18, 24]);
  env.CACHE = new MemoryKV(); env.AI = { async run() { return { response: "invalid" }; } };
  const failed = await call(env, "/v1/align", { body: input });
  assert.equal(failed.body.translation, authority); assert.equal(failed.body.partial, true);
  assert.equal([...env.CACHE.values.keys()].some((k) => k.startsWith("align:")), false);
  console.log("ok multi-chunk align ignores model rewrite, anchors to authority, echoes even when all chunks fail");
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
    assert.equal(body.max_tokens, 512);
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
    return { response: JSON.stringify(texts.map((t, i) => `T${i}:${t.slice(0, 8)}`)), usage: { neurons: 9 } };
  } } });
  const paragraphs = ["第一段内容。", "第二段内容。", "第三段内容。"];
  const r = await call(env, "/v1/translate", { body: { lang: "zh", target: "en", paragraphs } });
  assert.equal(r.response.status, 200);
  assert.equal(r.body.translations.length, 3);
  assert.equal(r.body.cached, false);
  assert.deepEqual(r.body.cachedFlags, [false, false, false]);
  assert.equal(calls, 1);
  assert.ok(seenMax[0] >= 1024 && seenMax[0] <= 2048, `scaled max_tokens ${seenMax[0]}`);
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
