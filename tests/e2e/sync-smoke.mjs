import puppeteer from 'puppeteer-core';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execSync } from 'node:child_process';

const chromePath = process.env.CHROME_PATH || '/usr/bin/google-chrome';
const distDir = path.resolve('dist');
const serverDir = path.resolve('server');
const GLOBAL_TIMEOUT_MS = 300000;
const STEP_TIMEOUT_MS = 30000;

const globalTimeout = setTimeout(() => {
  console.error(`FAIL: e2e sync script exceeded ${GLOBAL_TIMEOUT_MS / 1000} seconds`);
  process.exit(1);
}, GLOBAL_TIMEOUT_MS);

if (!fs.existsSync(path.join(distDir, 'manifest.json'))) {
  console.error('FAIL: dist/manifest.json not found. Please run "npm run build" first.');
  process.exit(1);
}

function pass(step, name) {
  console.log(`STEP ${step} (${name}): PASS`);
}

function fail(step, name, message) {
  console.error(`STEP ${step} (${name}): FAIL - ${message}`);
  process.exit(1);
}

async function withTimeout(fn, ms, stepName) {
  let timer;
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Step "${stepName}" timed out after ${ms}ms`)), ms);
  });
  try {
    return await Promise.race([fn(), timeoutPromise]);
  } finally {
    clearTimeout(timer);
  }
}

const d1Dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zh-ext-d1-'));
const configDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zh-ext-config-'));
const devVarsExample = path.join(serverDir, '.dev.vars.example');
const devVars = path.join(serverDir, '.dev.vars');
if (fs.existsSync(devVarsExample) && !fs.existsSync(devVars)) {
  fs.copyFileSync(devVarsExample, devVars);
}

let wranglerProc;
let instA, instB;

// process.exit() skips `finally`, so also kill the wrangler process group on any exit path.
process.on('exit', () => {
  if (wranglerProc?.pid) {
    try { process.kill(-wranglerProc.pid, 'SIGKILL'); } catch {}
  }
  for (const inst of [instA, instB]) {
    try { inst?.browser?.process()?.kill('SIGKILL'); } catch {}
  }
});

try {
  // Step 1: D1 migrations
  await withTimeout(async () => {
    console.log('Applying D1 migrations locally...');
    const migrateProc = spawn('npx', ['wrangler', 'd1', 'migrations', 'apply', 'DB', '--local', '--persist-to', d1Dir], {
      cwd: serverDir,
      env: { ...process.env, XDG_CONFIG_HOME: configDir, WRANGLER_SEND_METRICS: 'false', CI: '1' },
      stdio: 'inherit'
    });
    await new Promise((resolve, reject) => {
      migrateProc.on('exit', (code) => {
        if (code === 0) resolve();
        else reject(new Error(`Migration failed with code ${code}`));
      });
    });
    pass(1, 'D1 Migrations');
  }, STEP_TIMEOUT_MS, 'D1 Migrations');

  // Step 2: Start wrangler dev on port 8787
  const backendUrl = 'http://localhost:8787';

  await withTimeout(async () => {
    console.log('Starting wrangler dev server on port 8787...');
    wranglerProc = spawn('npx', ['wrangler', 'dev', '--local', '--port', '8787', '--persist-to', d1Dir], {
      cwd: serverDir,
      env: { ...process.env, XDG_CONFIG_HOME: configDir, WRANGLER_SEND_METRICS: 'false', CI: '1' },
      stdio: 'pipe',
      detached: true // own process group so cleanup can kill npx -> wrangler -> workerd together
    });

    wranglerProc.stdout.on('data', (d) => process.stdout.write(`[wrangler] ${d}`));
    wranglerProc.stderr.on('data', (d) => process.stderr.write(`[wrangler err] ${d}`));

    let healthy = false;
    for (let i = 0; i < 30; i++) {
      try {
        const res = await fetch(`${backendUrl}/v1/health`);
        if (res.ok) {
          healthy = true;
          break;
        }
      } catch {}
      await new Promise((r) => setTimeout(r, 1000));
    }
    if (!healthy) {
      throw new Error(`Wrangler dev server failed to start /v1/health at ${backendUrl}`);
    }
    pass(2, 'Wrangler Server Start');
  }, STEP_TIMEOUT_MS * 2, 'Wrangler Server Start');

  async function setupInstance() {
    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zh-ext-e2e-'));
    const browser = await puppeteer.launch({
      executablePath: chromePath,
      headless: true,
      pipe: true,
      enableExtensions: true,
      args: ['--no-sandbox', '--no-first-run'],
      userDataDir
    });

    const extId = await browser.installExtension(distDir);
    console.log(`Extension installed with ID: ${extId}`);

    const workerTarget = await browser.waitForTarget(
      (t) => t.type() === 'service_worker' && t.url().includes(extId),
      { timeout: 10000 }
    );
    const worker = await workerTarget.worker();
    await worker.evaluate(() => {
      if (chrome.permissions) {
        chrome.permissions.request = (options, cb) => {
          if (cb) cb(true);
          return Promise.resolve(true);
        };
        chrome.permissions.contains = (options, cb) => {
          if (cb) cb(true);
          return Promise.resolve(true);
        };
      }
    });

    const page = await browser.newPage();
    await page.goto(`chrome-extension://${extId}/options/options.html`, { waitUntil: 'networkidle0' });

    await page.evaluate(async (url) => {
      await chrome.storage.local.set({ devBackendUrl: url });
    }, backendUrl);

    return { browser, page, userDataDir, extId };
  }

  // Step 3: Launch Instance A & Configure
  await withTimeout(async () => {
    instA = await setupInstance();
    pass(3, 'Instance A Setup & Backend Config');
  }, STEP_TIMEOUT_MS * 2, 'Instance A Setup');

  // Step 4: Email Login (Start & Verify via outbox)
  const testEmail = 'test-sync@example.com';
  await withTimeout(async () => {
    const loginRes = await instA.page.evaluate(async (email) => {
      return new Promise((resolve) => {
        chrome.runtime.sendMessage({ type: 'SYNC_START_EMAIL', email }, (res) => resolve(res));
      });
    }, testEmail);
    console.log('Start email login response:', loginRes);

    let code = null;
    for (let i = 0; i < 15; i++) {
      const outboxRes = await fetch(`${backendUrl}/dev/outbox?to=${encodeURIComponent(testEmail)}`);
      const outboxJson = await outboxRes.json();
      if (outboxJson.messages && outboxJson.messages.length > 0) {
        const body = outboxJson.messages[0].body;
        const match = body.match(/\b\d{6}\b/);
        if (match) {
          code = match[0];
          break;
        }
      }
      await new Promise((r) => setTimeout(r, 500));
    }
    if (!code) throw new Error('Verification code not found in outbox');
    console.log(`Retrieved verification code: ${code}`);

    const verifyRes = await instA.page.evaluate(async (email, c) => {
      return new Promise((resolve) => {
        chrome.runtime.sendMessage({ type: 'SYNC_VERIFY_EMAIL', email, code: c }, (res) => resolve(res));
      });
    }, testEmail, code);
    console.log('Verify email response:', verifyRes);
    if (verifyRes && verifyRes.error) {
      throw new Error(`Verify failed: ${JSON.stringify(verifyRes.error)}`);
    }
    pass(4, 'Email Login on A');
  }, STEP_TIMEOUT_MS, 'Email Login on A');

  // Step 5: Add 2 words in A and Sync Now
  await withTimeout(async () => {
    await instA.page.evaluate(async () => {
      await new Promise((resolve) => {
        chrome.runtime.sendMessage({
          type: 'WORDBOOK_ADD',
          payload: {
            id: 'word-apple',
            simplified: '苹果',
            traditional: '蘋果',
            pinyin: 'ping2 guo3',
            definitions: ['apple'],
            note: '',
            sourceUrl: '',
            sourceTitle: '',
            contextSentence: '',
            hskLevel: null,
            createdAt: Date.now(),
            updatedAt: Date.now(),
            deletedAt: null,
            rev: 1,
            deviceId: 'devA',
            reviewStage: 0,
            nextReviewAt: Date.now() + 100000,
            paused: false,
            mastered: false,
            lapses: 0,
            lastReviewedAt: null
          }
        }, (res) => { (globalThis.__addRes ||= []).push(res); resolve(); });
      });
      await new Promise((resolve) => {
        chrome.runtime.sendMessage({
          type: 'WORDBOOK_ADD',
          payload: {
            id: 'word-banana',
            simplified: '香蕉',
            traditional: '香蕉',
            pinyin: 'xiang1 jiao1',
            definitions: ['banana'],
            note: '',
            sourceUrl: '',
            sourceTitle: '',
            contextSentence: '',
            hskLevel: null,
            createdAt: Date.now(),
            updatedAt: Date.now(),
            deletedAt: null,
            rev: 1,
            deviceId: 'devA',
            reviewStage: 0,
            nextReviewAt: Date.now() + 100000,
            paused: false,
            mastered: false,
            lapses: 0,
            lastReviewedAt: null
          }
        }, (res) => { (globalThis.__addRes ||= []).push(res); resolve(); });
      });
    });

    const addRes = await instA.page.evaluate(() => globalThis.__addRes);
    console.log('ADD responses:', JSON.stringify(addRes).slice(0, 400));
    const listA = await instA.page.evaluate(() => new Promise((resolve) => chrome.runtime.sendMessage({ type: 'WORDBOOK_LIST', payload: {} }, resolve)));
    console.log('A list before sync:', JSON.stringify(listA).slice(0, 300));
    const syncRes = await instA.page.evaluate(async () => {
      return new Promise((resolve) => {
        chrome.runtime.sendMessage({ type: 'SYNC_NOW' }, (res) => resolve(res));
      });
    });
    console.log('Sync A result:', JSON.stringify(syncRes));
    pass(5, 'Add Words & Sync on A');
  }, STEP_TIMEOUT_MS, 'Add Words & Sync on A');

  // Step 6: Launch Instance B, Login with same email, Sync, and assert B has 2 words
  await withTimeout(async () => {
    console.log("Waiting 62 seconds to bypass email code rate limit (60s)...");
    await new Promise((r) => setTimeout(r, 62000));

    instB = await setupInstance();

    await instB.page.evaluate(async (email) => {
      return new Promise((resolve) => {
        chrome.runtime.sendMessage({ type: 'SYNC_START_EMAIL', email }, (res) => resolve(res));
      });
    }, testEmail);

    let codeB = null;
    for (let i = 0; i < 15; i++) {
      const outboxRes = await fetch(`${backendUrl}/dev/outbox?to=${encodeURIComponent(testEmail)}`);
      const outboxJson = await outboxRes.json();
      if (outboxJson.messages && outboxJson.messages.length > 0) {
        const body = outboxJson.messages[0].body;
        const match = body.match(/\b\d{6}\b/);
        if (match) {
          codeB = match[0];
          break;
        }
      }
      await new Promise((r) => setTimeout(r, 500));
    }

    const verifyB = await instB.page.evaluate(async (email, c) => {
      return new Promise((resolve) => {
        chrome.runtime.sendMessage({ type: 'SYNC_VERIFY_EMAIL', email, code: c }, (res) => resolve(res));
      });
    }, testEmail, codeB);
    console.log('Verify B result:', JSON.stringify(verifyB));

    const syncB = await instB.page.evaluate(async () => {
      return new Promise((resolve) => {
        chrome.runtime.sendMessage({ type: 'SYNC_NOW' }, (res) => resolve(res));
      });
    });

    console.log('Sync B result:', JSON.stringify(syncB));
    const wordsB = await instB.page.evaluate(async () => {
      return new Promise((resolve) => {
        chrome.runtime.sendMessage({ type: 'WORDBOOK_LIST', payload: { includeDeleted: false } }, (res) => resolve(res));
      });
    });
    console.log('Words in B:', wordsB);
    if (!Array.isArray(wordsB) || wordsB.length < 2) {
      throw new Error(`Expected at least 2 words in B, got ${JSON.stringify(wordsB)}`);
    }
    pass(6, 'Instance B Login, Sync & Word Assertion');
  }, STEP_TIMEOUT_MS * 3, 'Instance B Sync');

  // Step 7: Delete 1 word in B and sync, A syncs, assert A deleted (tombstone)
  await withTimeout(async () => {
    const wordsB = await instB.page.evaluate(async () => {
      return new Promise((resolve) => {
        chrome.runtime.sendMessage({ type: 'WORDBOOK_LIST', payload: { includeDeleted: false } }, (res) => resolve(res));
      });
    });
    const appleWord = wordsB.find(w => w.id === 'word-apple');
    if (!appleWord) throw new Error('word-apple not found in B');

    await instB.page.evaluate(async (id) => {
      return new Promise((resolve) => {
        chrome.runtime.sendMessage({ type: 'WORDBOOK_DELETE', payload: { id } }, (res) => resolve(res));
      });
    }, appleWord.id);

    await instB.page.evaluate(async () => {
      return new Promise((resolve) => {
        chrome.runtime.sendMessage({ type: 'SYNC_NOW' }, (res) => resolve(res));
      });
    });

    await instA.page.evaluate(async () => {
      return new Promise((resolve) => {
        chrome.runtime.sendMessage({ type: 'SYNC_NOW' }, (res) => resolve(res));
      });
    });

    const wordsA = await instA.page.evaluate(async () => {
      return new Promise((resolve) => {
        chrome.runtime.sendMessage({ type: 'WORDBOOK_LIST', payload: { includeDeleted: false } }, (res) => resolve(res));
      });
    });
    console.log('Words in A after tombstone sync:', wordsA);
    const foundAppleInA = wordsA.some(w => w.id === 'word-apple');
    if (foundAppleInA) {
      throw new Error('word-apple should have been deleted in A via tombstone sync');
    }
    pass(7, 'Tombstone Deletion Sync across A and B');
  }, STEP_TIMEOUT_MS, 'Tombstone Sync');

  // Step 8: Delete Cloud Data, assert server pull empty while A local words remain
  await withTimeout(async () => {
    const oldToken = await instA.page.evaluate(async (k) => (await chrome.storage.local.get(k))[k]?.token, 'syncSession');
    if (!oldToken) throw new Error('No session token in A before delete');
    await instA.page.evaluate(async () => {
      return new Promise((resolve) => {
        chrome.runtime.sendMessage({ type: 'SYNC_DELETE_ACCOUNT' }, (res) => resolve(res));
      });
    });

    const wordsAAfterDeleteCloud = await instA.page.evaluate(async () => {
      return new Promise((resolve) => {
        chrome.runtime.sendMessage({ type: 'WORDBOOK_LIST', payload: { includeDeleted: false } }, (res) => resolve(res));
      });
    });
    console.log('Words in A after delete cloud:', wordsAAfterDeleteCloud);
    if (!Array.isArray(wordsAAfterDeleteCloud) || wordsAAfterDeleteCloud.length === 0) {
      throw new Error('A local words should remain after deleting cloud data');
    }
    const meAfter = await fetch(`${backendUrl}/v1/me`, { headers: { Authorization: `Bearer ${oldToken}` } });
    console.log('GET /v1/me with old token after delete:', meAfter.status);
    if (meAfter.status !== 401) throw new Error(`Expected 401 after account deletion, got ${meAfter.status}`);
    pass(8, 'Delete Cloud Data & Local Retention');
  }, STEP_TIMEOUT_MS, 'Delete Cloud Data');

  console.log('ALL E2E SYNC TESTS PASSED SUCCESSFULLY');
  process.exit(0);

} catch (err) {
  console.error('FAIL: E2E sync test failed:', err);
  process.exit(1);
} finally {
  if (instA?.browser) await instA.browser.close().catch(() => {});
  if (instB?.browser) await instB.browser.close().catch(() => {});
  if (instA?.userDataDir) { try { fs.rmSync(instA.userDataDir, { recursive: true, force: true }); } catch {} }
  if (instB?.userDataDir) { try { fs.rmSync(instB.userDataDir, { recursive: true, force: true }); } catch {} }
  if (wranglerProc) {
    try { process.kill(-wranglerProc.pid, 'SIGKILL'); } catch { wranglerProc.kill('SIGKILL'); }
  }
  try { fs.rmSync(d1Dir, { recursive: true, force: true }); } catch {}
  try { fs.rmSync(configDir, { recursive: true, force: true }); } catch {}
  clearTimeout(globalTimeout);
}
