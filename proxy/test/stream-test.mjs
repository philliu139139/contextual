import assert from "node:assert/strict";
import { setImmediate as nextTurn } from "node:timers/promises";
import { DEFAULTS, fetchHandler, translationLooksTruncated } from "../src/index.js";

class MemoryKV {
  values = new Map();
  puts = [];
  async get(key, type) {
    const value = this.values.get(key);
    return value === undefined ? null : type === "json" ? JSON.parse(value) : value;
  }
  async put(key, value) { this.puts.push(key); this.values.set(key, String(value)); }
  async delete(key) { this.values.delete(key); }
  get translationPuts() { return this.puts.filter(key => key.startsWith("translate:")); }
}

class FakeClock {
  now = 0;
  timers = new Map();
  originalSet = globalThis.setTimeout;
  originalClear = globalThis.clearTimeout;
  install() {
    globalThis.setTimeout = (callback, delay = 0) => {
      const handle = {};
      this.timers.set(handle, { at: this.now + delay, callback });
      return handle;
    };
    globalThis.clearTimeout = handle => this.timers.delete(handle);
  }
  async tick(ms) {
    this.now += ms;
    for (const [handle, timer] of this.timers) {
      if (timer.at <= this.now) {
        this.timers.delete(handle);
        timer.callback();
      }
    }
    await nextTurn();
  }
  restore() {
    globalThis.setTimeout = this.originalSet;
    globalThis.clearTimeout = this.originalClear;
  }
}

const encoder = new TextEncoder();
const delta = text => ({ choices: [{ delta: { content: text } }] });
const finish = reason => ({ choices: [{ finish_reason: reason }], usage: { completion_tokens: 4 } });

function fixture({ holdBinding = false } = {}) {
  const upstreams = [];
  let calls = 0;
  const env = {
    PROVIDER: "workers-ai", MODEL_VERSION: "@cf/zai-org/glm-4.7-flash", PROMPT_VERSION: "test-v1",
    EXTENSION_ID: "abcdefghijklmnopabcdefghijklmnop", CACHE: new MemoryKV(),
    AI: {
      async run(_model, args) {
        calls++;
        env.lastSystem = args.messages?.[0]?.content || "";
        assert.equal(args.stream, true);
        const upstream = { cancelled: false };
        upstreams.push(upstream);
        const stream = new ReadableStream({
          start(controller) { upstream.controller = controller; },
          cancel() { upstream.cancelled = true; }
        });
        if (holdBinding) await new Promise(resolve => { upstream.releaseBinding = resolve; });
        return stream;
      }
    }
  };
  async function start(paragraph = "流式测试。") {
    const client = new AbortController();
    const tasks = [];
    const request = new Request("http://localhost:8787/v1/translate", {
      method: "POST", signal: client.signal,
      headers: { Origin: "http://localhost:8787", "Content-Type": "application/json", Accept: "text/event-stream",
        "X-Install-Id": "123e4567-e89b-42d3-a456-426614174000", "X-Request-Id": crypto.randomUUID() },
      body: JSON.stringify({ paragraph, lang: "zh", target: "en", stream: true })
    });
    const response = await fetchHandler(request, env, { waitUntil: task => tasks.push(task) });
    assert.equal(response.status, 200);
    const body = response.text();
    await nextTurn();
    return {
      response, client, upstream: upstreams.at(-1),
      async result() { const text = await body; await Promise.all(tasks); return text; }
    };
  }
  return { env, start, get calls() { return calls; } };
}

function send(run, payload) {
  run.upstream.controller.enqueue(encoder.encode(`data: ${typeof payload === "string" ? payload : JSON.stringify(payload)}\n\n`));
}
function complete(run, reason = "stop", text = "Streaming works.") {
  send(run, delta(text));
  send(run, finish(reason));
  send(run, "[DONE]");
  run.upstream.controller.close();
}
function failure(text, env) {
  assert.match(text, /event: error/);
  assert.doesNotMatch(text, /event: done/);
  assert.equal(env.CACHE.translationPuts.length, 0);
}

{
  const test = fixture();
  const run = await test.start();
  send(run, delta("Streaming "));
  send(run, delta("works."));
  send(run, finish("stop"));
  send(run, "[DONE]");
  run.upstream.controller.close();
  assert.match(await run.result(), /event: done\ndata: .*"translation":"Streaming works\."/);
  assert.equal(test.env.CACHE.translationPuts.length, 1);
  const cached = await test.start();
  assert.match(cached.response.headers.get("content-type"), /application\/json/);
  assert.deepEqual(JSON.parse(await cached.result()), {
    translation: "Streaming works.", mode: "live", provider: "workers-ai", cached: true
  });
  assert.equal(test.calls, 1);
  assert.equal(test.env.CACHE.translationPuts.length, 1);
  console.log("ok stream success writes once; retry returns cached JSON without AI call");
}

{
  // Sentence markers echoed as [n] are plain text. A leading "[" must not be treated as a JSON
  // envelope, and a trailing marker must not look like a truncated sentence.
  const source = "【1】茶叶最早起源于中国。【2】后来传到世界各地。";
  assert.equal(translationLooksTruncated(source, "[1] Tea originated in China. [2] It later spread around the world."), false);
  assert.equal(translationLooksTruncated("流式测试。", "Streaming works. [3]"), false);
  assert.equal(translationLooksTruncated("流式测试。", "Streaming wor"), true);
  const marked = fixture();
  const run = await marked.start(source);
  complete(run, "stop", "[1] Tea originated in China. [2] It later spread around the world.");
  const text = await run.result();
  assert.match(text, /event: done/);
  assert.doesNotMatch(text, /event: error/);
  assert.match(text, /"translation":"\[1\] Tea originated in China\. \[2\] It later spread around the world\."/);
  assert.equal(marked.env.CACHE.translationPuts.length, 1);
  const trailed = fixture();
  const trailedRun = await trailed.start("流式测试。");
  complete(trailedRun, "stop", "Streaming works. [1]");
  const trailedText = await trailedRun.result();
  assert.match(trailedText, /event: done/);
  assert.doesNotMatch(trailedText, /event: error/);
  const jsonArray = fixture();
  const jsonRun = await jsonArray.start("流式测试。");
  complete(jsonRun, "stop", "[\"not plain\"]");
  failure(await jsonRun.result(), jsonArray.env);
  const numbered = fixture();
  const numberedRun = await numbered.start(source);
  complete(numberedRun, "stop", "1. Tea originated in China. 2. It later spread around the world.");
  const numberedText = await numberedRun.result();
  assert.match(numberedText, /event: done/);
  assert.doesNotMatch(numberedText, /event: error/);
  assert.match(numbered.env.lastSystem, /echo each marker verbatim/);
  assert.match(numbered.env.lastSystem, /Do not rewrite markers as "1\."/);
  console.log("ok stream sentence markers are plain text; JSON arrays stay rejected");
}

for (const scenario of ["premature", "throw", "length", "max_tokens", "content_filter", "heuristic", "refusal", "empty", "error-event"]) {
  const test = fixture();
  const run = await test.start();
  if (scenario === "throw") {
    send(run, delta("Streaming "));
    await nextTurn();
    run.upstream.controller.error(new Error("scripted upstream failure"));
  } else if (scenario === "premature") {
    send(run, delta("Streaming works."));
    run.upstream.controller.close();
  } else if (scenario === "error-event") {
    send(run, { error: { message: "scripted error" } });
    run.upstream.controller.close();
  } else if (scenario === "refusal") {
    send(run, { choices: [{ delta: { refusal: "Refused" } }] });
    complete(run);
  } else {
    complete(run, ["heuristic", "empty"].includes(scenario) ? "stop" : scenario,
      scenario === "heuristic" ? "Streaming stops mid" : scenario === "empty" ? "" : "Streaming works.");
  }
  failure(await run.result(), test.env);
  assert.equal(test.calls, 1);
  if (scenario === "premature") {
    const retry = await test.start();
    assert.match(retry.response.headers.get("content-type"), /text\/event-stream/);
    assert.equal(test.calls, 2);
    complete(retry);
    assert.match(await retry.result(), /event: done/);
    assert.equal(test.env.CACHE.translationPuts.length, 1);
  }
  console.log(`ok stream ${scenario}: error, no done/cache, single call`);
}

{
  const test = fixture();
  const run = await test.start();
  send(run, delta("Streaming "));
  await nextTurn();
  run.client.abort(new Error("client closed"));
  failure(await run.result(), test.env);
  assert.equal(run.upstream.cancelled, true);
  assert.equal(test.calls, 1);
  console.log("ok client abort cancels upstream reader without cache");
}

for (const firstTokenMs of [1000, 5000, null]) {
  const clock = new FakeClock();
  clock.install();
  try {
    const test = fixture();
    const run = await test.start();
    if (firstTokenMs === null) {
      await clock.tick(DEFAULTS.translateTimeoutMs - 1);
      assert.equal(run.upstream.cancelled, false);
      assert.equal(test.calls, 1);
      await clock.tick(1);
      const text = await run.result();
      failure(text, test.env);
      assert.match(text, /No first translation token before timeout/);
      assert.equal(run.upstream.cancelled, true);
    } else {
      await clock.tick(firstTokenMs);
      send(run, delta("Streaming "));
      await nextTurn();
      await clock.tick(DEFAULTS.translateTimeoutMs);
      assert.equal(run.upstream.cancelled, false);
      complete(run, "stop", "works.");
      assert.match(await run.result(), /event: done/);
      assert.equal(test.env.CACHE.translationPuts.length, 1);
    }
    assert.equal(test.calls, 1);
    assert.equal(clock.timers.size, 0);
    console.log(`ok first token ${firstTokenMs ?? "never"}ms: bounded no-token timeout, no hedge replica`);
  } finally {
    clock.restore();
  }
}

{
  const test = fixture();
  const run = await test.start();
  const originalPut = test.env.CACHE.put.bind(test.env.CACHE);
  let finishPut;
  test.env.CACHE.put = async (key, value) => {
    if (key.startsWith("translate:")) await new Promise(resolve => { finishPut = resolve; });
    await originalPut(key, value);
  };
  complete(run);
  await nextTurn();
  assert.equal(typeof finishPut, "function");
  run.client.abort(new Error("client aborted during cache write"));
  finishPut();
  const text = await run.result();
  assert.match(text, /event: error/);
  assert.doesNotMatch(text, /event: done/);
  assert.equal(test.calls, 1);
  console.log("ok abort during an already-started cache write cannot emit success");
}

{
  const clock = new FakeClock();
  clock.install();
  try {
    const test = fixture({ holdBinding: true });
    const run = await test.start();
    await clock.tick(DEFAULTS.translateTimeoutMs);
    failure(await run.result(), test.env);
    assert.equal(run.upstream.cancelled, false);
    run.upstream.releaseBinding();
    await nextTurn();
    assert.equal(run.upstream.cancelled, true);
    assert.equal(test.calls, 1);
    assert.equal(clock.timers.size, 0);
    console.log("ok binding stream arriving after timeout is cancelled without a replica");
  } finally {
    clock.restore();
  }
}
