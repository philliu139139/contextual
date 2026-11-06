import assert from "node:assert/strict";
import { fetchHandler } from "../src/index.js";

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
    async run(_model, args) { console.log("AI.run args:", args);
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

async function runTest() {
  const env = { ...baseEnv, CACHE: new MemoryKV() };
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
  console.log("ok standalone translation streaming SSE protocol test passed");
}

await runTest();
