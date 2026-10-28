// Local-only /v1/translate latency on 18788. Does not touch 8787. Never prints secrets.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFile, writeFile } from "node:fs/promises";

const source = "/workspace/zh-ext-wt/p0-tfirst/proxy/src";
const parasPath = "/workspace/p0-dev/logs/bench-1028/paras18.json";
const output = "/workspace/p0-dev/logs/bench-1028/tfirst-proxy-latency";
const paragraphs = JSON.parse(await readFile(parasPath, "utf8"));
assert.equal(paragraphs.length, 18);
assert.ok(paragraphs.every((p) => typeof p === "string" && p.length <= 1200));
const fixture = "/workspace/p0-step0-fixtures/local-proxy/server.mjs";
const report = {
  timestamp: new Date().toISOString(),
  paragraphs: parasPath,
  port: 18788,
  source,
  provider: "openai via Magpie local gateway (LOCAL_DEV=1)",
  cache: "fresh in-memory KV per phase",
  phases: {}
};

async function start() {
  const child = spawn(process.execPath, ["--env-file=/workspace/p0-step0-fixtures/local-proxy/local.env", fixture, "18788"], {
    env: { ...process.env, PROXY_SRC: source, LOCAL_DEV: "1" },
    stdio: ["ignore", "pipe", "pipe"]
  });
  const closed = once(child, "exit");
  const stop = async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
    await closed.catch(() => {});
  };
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("startup timeout")), 8000);
      child.stdout.on("data", (chunk) => {
        if (String(chunk).includes("on http://127.0.0.1:18788")) { clearTimeout(timer); setTimeout(resolve, 300); }
      });
      child.stderr.on("data", () => {});
      child.once("error", (e) => { clearTimeout(timer); reject(e); });
      child.once("exit", (code) => { clearTimeout(timer); reject(new Error(`exited ${code}`)); });
    });
    return stop;
  } catch (err) { await stop(); throw err; }
}

async function runParagraph(paragraph, index, installId, faultStallMs) {
  const t0 = performance.now();
  const response = await fetch("http://127.0.0.1:18788/v1/translate", {
    method: "POST",
    headers: {
      Origin: "http://localhost:18788",
      "Content-Type": "application/json",
      "X-Install-Id": installId,
      "X-Request-Id": crypto.randomUUID()
    },
    body: JSON.stringify({ lang: "zh", target: "en", paragraph, ...(faultStallMs ? { faultStallMs } : {}) }),
    signal: AbortSignal.timeout(45000)
  });
  const body = await response.json();
  return {
    index, chars: paragraph.length, ms: Math.round(performance.now() - t0),
    status: response.status, translation: body.translation, mode: body.mode,
    provider: body.provider, cached: body.cached
  };
}

function stats(rows) {
  const sorted = rows.map((r) => r.ms).sort((a, b) => a - b);
  const mid = sorted.length / 2;
  const medianMs = sorted.length % 2 ? sorted[Math.floor(mid)] : (sorted[mid - 1] + sorted[mid]) / 2;
  return {
    n: rows.length,
    medianMs,
    maxMs: sorted.at(-1),
    success: rows.filter((r) => r.status === 200 && r.mode === "live" && r.translation && r.translation !== "待确认" && r.cached === false).length
  };
}

try {
  for (const [phase, concurrency] of [["serial", 1], ["c6", 6]]) {
    const stop = await start();
    try {
      const rows = [];
      const installId = crypto.randomUUID();
      const t0 = performance.now();
      for (let i = 0; i < paragraphs.length; i += concurrency) {
        rows.push(...await Promise.all(paragraphs.slice(i, i + concurrency).map((p, j) => runParagraph(p, i + j, installId))));
      }
      report.phases[phase] = { concurrency, ...stats(rows), wallMs: Math.round(performance.now() - t0), rows };
      console.log(`${phase}: median=${report.phases[phase].medianMs}ms max=${report.phases[phase].maxMs}ms success=${report.phases[phase].success}/18`);
    } finally { await stop(); }
  }
  const stop = await start();
  try {
    const row = await runParagraph(paragraphs[0], 0, crypto.randomUUID(), 15000);
    report.phases.stalled = {
      faultStallMs: 15000, ...row,
      under10s: row.ms < 10000,
      passed: row.status === 200 && row.mode === "live" && row.translation !== "待确认" && row.ms >= 5900 && row.ms < 10000
    };
    console.log(`stalled: ${row.ms}ms under10s=${report.phases.stalled.under10s} passed=${report.phases.stalled.passed}`);
  } finally { await stop(); }
} finally {
  await writeFile(`${output}.json`, JSON.stringify(report, null, 2) + "\n");
  const a = report.phases.serial, b = report.phases.c6, c = report.phases.stalled;
  await writeFile(`${output}.md`, `# Translate-first local latency

${report.timestamp} (Asia/Shanghai box clock)

18 paragraphs from paras18.json; fresh KV/server per phase; port 18788; PROXY_SRC=${source}; LOCAL_DEV=1.

| Phase | Success | Median | Max |
|---|---|---|---|
| Serial | ${a?.success ?? "?"}/18 | ${a?.medianMs} ms | ${a?.maxMs} ms |
| c6 | ${b?.success ?? "?"}/18 | ${b?.medianMs} ms | ${b?.maxMs} ms |

Stalled first-call 15000ms (hedge at 6s): ${c?.ms} ms; under 10s: ${c?.under10s}; passed: ${c?.passed}.

Gateway = Magpie workbuddy-ai/deepseek-v4.1-flash (not live Workers AI). No deploy/push. 8787 untouched.
`);
}
assert.equal(report.phases.serial?.success, 18);
assert.equal(report.phases.c6?.success, 18);
assert.equal(report.phases.stalled?.passed, true);
console.log(`Wrote ${output}.json and .md`);
