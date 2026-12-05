#!/usr/bin/env node
/**
 * Unified pure-Node test runner for v5/tools/*-test.mjs.
 * Runs all self-contained Node VM / unit tests in parallel batches,
 * skipping scripts that require a live Chrome/Puppeteer browser or external port.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const toolsDir = path.join(rootDir, 'v5', 'tools');

const BROWSER_MARKERS = ['puppeteer', '8797', 'google-chrome', 'chromium', 'CHROME_BIN'];

// Superseded test kept in-tree for historical reference:
// - display-unit4b-test.mjs asserts the replaced `.has-pairs` sentence-duplication layout
//   (superseded by immersive single-block layout tested in display-immersive-layout-test.mjs).
const SUPERSEDED_SKIP = new Set(['display-unit4b-test.mjs']);

const allTests = fs
  .readdirSync(toolsDir)
  .filter((name) => name.endsWith('-test.mjs'))
  .sort();

const pureTests = [];
const skippedBrowser = [];
const skippedSuperseded = [];

for (const name of allTests) {
  if (SUPERSEDED_SKIP.has(name)) {
    skippedSuperseded.push(name);
    continue;
  }
  const source = fs.readFileSync(path.join(toolsDir, name), 'utf8');
  if (BROWSER_MARKERS.some((marker) => source.includes(marker))) {
    skippedBrowser.push(name);
    continue;
  }
  pureTests.push(name);
}

const CONCURRENCY = Math.max(1, Number(process.env.V5_TEST_CONCURRENCY) || 4);
const TIMEOUT_MS = Math.max(5000, Number(process.env.V5_TEST_TIMEOUT_MS) || 30000);

function runOne(name) {
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn(process.execPath, [path.join('v5', 'tools', name)], {
      cwd: rootDir,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: process.env,
    });
    let stdout = '';
    let stderr = '';
    let timedOut = false;

    child.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, TIMEOUT_MS);

    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({
        name,
        ok: !timedOut && code === 0,
        code,
        timedOut,
        ms: Date.now() - started,
        output: (stderr || stdout).trim(),
      });
    });
  });
}

const results = [];
let cursor = 0;

async function worker() {
  while (cursor < pureTests.length) {
    const name = pureTests[cursor++];
    const result = await runOne(name);
    results.push(result);
    if (!result.ok) {
      const tail = result.output.split('\n').slice(-20).join('\n  ');
      console.error(
        `FAIL ${result.name} (${result.timedOut ? 'TIMEOUT' : `exit ${result.code}`}, ${result.ms}ms)\n  ${tail}`
      );
    }
  }
}

const startedAll = Date.now();
await Promise.all(Array.from({ length: Math.min(CONCURRENCY, pureTests.length) }, () => worker()));

const passed = results.filter((r) => r.ok).length;
const failed = results.filter((r) => !r.ok);
const elapsed = ((Date.now() - startedAll) / 1000).toFixed(1);

console.log(
  `v5 pure-Node tests: ${passed}/${pureTests.length} passed, ${failed.length} failed ` +
    `(skipped ${skippedBrowser.length} browser tests, ${skippedSuperseded.length} superseded) in ${elapsed}s`
);

if (failed.length > 0) {
  process.exit(1);
}
