import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const chromePath = process.env.CHROME_PATH || '/usr/bin/google-chrome';
const distDir = path.resolve('dist');
const fixturePath = path.resolve('tests/e2e/fixture.pdf');
const scannedFixturePath = path.resolve('tests/e2e/scanned-fixture.pdf');
const STEP_TIMEOUT_MS = 20000;
const GLOBAL_TIMEOUT_MS = 90000;

const globalTimeout = setTimeout(() => {
  console.error(`FAIL: PDF e2e exceeded ${GLOBAL_TIMEOUT_MS / 1000} seconds`);
  process.exit(1);
}, GLOBAL_TIMEOUT_MS);

for (const required of [
  path.join(distDir, 'manifest.json'),
  path.join(distDir, 'pdf', 'viewer.html'),
  fixturePath,
  scannedFixturePath
]) {
  if (!fs.existsSync(required)) {
    console.error(`FAIL: required file not found: ${required}`);
    process.exit(1);
  }
}

let browser;
let userDataDir;
const serviceWorkerLogs = [];
let failed = false;

function pass(step) {
  console.log(`STEP ${step}: PASS`);
}

function fail(step, message, detail) {
  failed = true;
  console.error(`STEP ${step}: FAIL - ${message}`);
  if (detail !== undefined) console.error(`Detail: ${JSON.stringify(detail)}`);
  if (serviceWorkerLogs.length > 0) {
    console.error('Service worker console:');
    for (const line of serviceWorkerLogs) console.error(`  ${line}`);
  }
}

async function withStepTimeout(step, fn) {
  let timer;
  try {
    return await Promise.race([
      fn(),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`STEP ${step} exceeded 20 seconds`)), STEP_TIMEOUT_MS);
      })
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function getPopupText(page) {
  return page.evaluate(() => {
    const host = document.querySelector('#zh-ext-host');
    const popup = host?.shadowRoot?.querySelector('#zh-ext-popup');
    return popup && popup.style.display !== 'none' ? popup.innerText : '';
  });
}

async function waitForTextLayer(page) {
  await page.waitForFunction(() => {
    const spans = [...document.querySelectorAll('.textLayer span')];
    return spans.some((span) => (span.textContent ?? '').includes('学习'));
  }, { timeout: 15000 });
}

async function hoverText(page, needle) {
  const point = await page.evaluate((text) => {
    const span = [...document.querySelectorAll('.textLayer span')]
      .find((item) => (item.textContent ?? '').includes(text));
    if (!span) throw new Error(`text span containing ${text} not found`);
    const range = document.createRange();
    const node = span.firstChild;
    if (!node) throw new Error('span has no text node');
    const index = (node.nodeValue ?? '').indexOf(text);
    range.setStart(node, Math.max(0, index));
    range.setEnd(node, Math.max(0, index) + text.length);
    const rect = range.getBoundingClientRect();
    return { x: rect.left + Math.max(1, rect.width * 0.25), y: rect.top + rect.height / 2 };
  }, needle);
  await page.mouse.move(5, 5);
  await new Promise((resolve) => setTimeout(resolve, 100));
  await page.mouse.move(point.x, point.y);
}

try {
  userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zh-ext-pdf-e2e-'));
  browser = await puppeteer.launch({
    executablePath: chromePath,
    headless: true,
    pipe: true,
    enableExtensions: true,
    args: ['--no-sandbox', '--no-first-run'],
    userDataDir
  });
  const extensionId = await browser.installExtension(distDir);
  console.log(`SETUP: Extension installed with ID ${extensionId}`);

  const workerTarget = await browser.waitForTarget(
    (target) => target.type() === 'service_worker' && target.url().includes(extensionId),
    { timeout: 10000 }
  );
  const worker = await workerTarget.worker();
  worker?.on('console', (message) => serviceWorkerLogs.push(`[${message.type()}] ${message.text()}`));

  const viewer = await browser.newPage();
  viewer.on('console', (message) => console.log(`VIEWER [${message.type()}] ${message.text()}`));
  viewer.on('pageerror', (error) => console.error(`VIEWER ERROR: ${error.message}`));
  await viewer.goto(`chrome-extension://${extensionId}/pdf/viewer.html`, { waitUntil: 'networkidle0' });
  await viewer.waitForSelector('#fileInput', { timeout: 10000 });

  await withStepTimeout(13, async () => {
    console.log('\nSTEP 13: Local PDF renders text layer and hover lookup works');
    const input = await viewer.$('#fileInput');
    if (!input) {
      fail(13, 'file input not found');
      return;
    }
    await input.uploadFile(fixturePath);
    await waitForTextLayer(viewer);
    await hoverText(viewer, '学习');
    await new Promise((resolve) => setTimeout(resolve, 1200));
    const popupText = await getPopupText(viewer);
    if (/xué\s*xí/i.test(popupText)) {
      pass(13);
    } else {
      fail(13, 'popup did not contain xué xí', popupText);
    }
  });

  await withStepTimeout(14, async () => {
    console.log('\nSTEP 14: Scanned PDF shows no-selectable-text notice');
    const input = await viewer.$('#fileInput');
    if (!input) {
      fail(14, 'file input not found');
      return;
    }
    await input.uploadFile(scannedFixturePath);
    await viewer.waitForFunction(() => {
      const note = document.querySelector('.scan-note');
      return Boolean(note && note.textContent?.includes('no selectable text'));
    }, { timeout: 15000 });
    pass(14);
  });
} catch (error) {
  failed = true;
  console.error(`PDF E2E ERROR: ${error instanceof Error ? error.stack : String(error)}`);
} finally {
  if (browser) await browser.close();
  if (userDataDir) fs.rmSync(userDataDir, { recursive: true, force: true });
}

clearTimeout(globalTimeout);
if (failed) process.exit(1);
console.log('\nPDF E2E TESTS PASSED');
process.exit(0);
