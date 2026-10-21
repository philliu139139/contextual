import puppeteer from 'puppeteer-core';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const chromePath = process.env.CHROME_PATH || '/usr/bin/google-chrome';
const distDir = path.resolve('dist');
const fixturePath = path.resolve('tests/e2e/fixture.html');

if (!fs.existsSync(path.join(distDir, 'manifest.json'))) {
  console.error('FAIL: dist/manifest.json not found. Please run "npm run build" first.');
  process.exit(1);
}

const server = http.createServer((_req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(fs.readFileSync(fixturePath));
});

await new Promise((resolve, reject) => {
  server.once('error', reject);
  server.listen(0, '127.0.0.1', resolve);
});
const port = server.address().port;
const fixtureUrl = `http://127.0.0.1:${port}/`;

let browser;
let userDataDir;
const serviceWorkerLogs = [];
let failed = false;

function pass(step) {
  console.log(`STEP ${step}: PASS`);
}

function fail(step, message, popupText) {
  failed = true;
  console.error(`STEP ${step}: FAIL - ${message}`);
  if (popupText !== undefined) {
    console.error(`Popup innerText: ${JSON.stringify(popupText)}`);
  }
  if (serviceWorkerLogs.length > 0) {
    console.error('Service worker console:');
    for (const line of serviceWorkerLogs) console.error(`  ${line}`);
  } else {
    console.error('Service worker console: (no output)');
  }
}

async function getPopupText(page) {
  return page.evaluate(() => {
    const host = document.querySelector('#zh-ext-host');
    const popup = host?.shadowRoot?.querySelector('#zh-ext-popup');
    return popup ? popup.innerText : '';
  });
}

async function waitForPopup(page, timeout) {
  try {
    await page.waitForFunction(() => {
      const host = document.querySelector('#zh-ext-host');
      const popup = host?.shadowRoot?.querySelector('#zh-ext-popup');
      return Boolean(popup && popup.style.display !== 'none');
    }, { timeout });
    return true;
  } catch {
    return false;
  }
}

async function getHoverBox(page) {
  return page.evaluate(() => {
    const textNode = document.getElementById('t')?.firstChild;
    if (!textNode) throw new Error('Fixture text node not found');
    const range = document.createRange();
    range.setStart(textNode, 3);
    range.setEnd(textNode, 4);
    const rect = range.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  });
}

async function hoverLearning(page) {
  const box = await getHoverBox(page);
  await page.mouse.move(600, 600);
  await new Promise((resolve) => setTimeout(resolve, 100));
  await page.mouse.move(box.x, box.y);
  return box;
}

// After changing storage, content script's onSettingsChanged fires asynchronously (~1-2s).
// Retry hover until popup shows expected content or timeout.
async function hoverUntilPopupContains(page, predicate, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await hoverLearning(page);
    await new Promise((resolve) => setTimeout(resolve, 600));
    const text = await getPopupText(page);
    if (predicate(text)) return text;
  }
  return null;
}

try {
  userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zh-ext-e2e-'));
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
  worker?.on('console', (message) => {
    serviceWorkerLogs.push(`[${message.type()}] ${message.text()}`);
  });

  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 800 });
  await page.goto(fixtureUrl, { waitUntil: 'networkidle0' });
  await page.waitForSelector('#zh-ext-host', { timeout: 10000 });

  console.log('\nSTEP 1: Pinyin lookup (xue2 xi2 -> xue xí, "learn/study")');
  await hoverLearning(page);
  if (await waitForPopup(page, 5000)) {
    const popupText = await getPopupText(page);
    console.log(`Popup innerText: ${JSON.stringify(popupText)}`);
    if (/xué\s*xí/i.test(popupText) && /learn|study/i.test(popupText)) {
      pass(1);
    } else {
      fail(1, 'expected pinyin "xué xí" and learn/study', popupText);
    }
  } else {
    fail(1, 'popup did not appear within 5 seconds', await getPopupText(page));
  }

  console.log('\nSTEP 2: Switch to Zhuyin (ㄒㄩㄝˊ)');
  const optionsPage = await browser.newPage();
  await optionsPage.goto(`chrome-extension://${extensionId}/options/options.html`, {
    waitUntil: 'networkidle0'
  });
  await optionsPage.evaluate(async () => {
    await chrome.storage.sync.set({ phoneticType: 'zhuyin' });
  });
  await optionsPage.close();

  await page.bringToFront();
  // storage.onChanged propagates asynchronously; retry hover until zhuyin appears (up to 7s)
  const zhuyinText = await hoverUntilPopupContains(
    page,
    (text) => text.includes('ㄒㄩㄝˊ'),
    7000
  );
  if (zhuyinText) {
    console.log(`Popup innerText: ${JSON.stringify(zhuyinText)}`);
    pass(2);
  } else {
    const popupText = await getPopupText(page);
    fail(2, 'expected Zhuyin "ㄒㄩㄝˊ" after storage update (7s timeout)', popupText);
  }

  console.log('\nSTEP 3: Disabled site (127.0.0.1) -> no popup');
  const optionsPageForSites = await browser.newPage();
  await optionsPageForSites.goto(`chrome-extension://${extensionId}/options/options.html`, {
    waitUntil: 'networkidle0'
  });
  await optionsPageForSites.evaluate(async () => {
    await chrome.storage.sync.set({ disabledSites: ['127.0.0.1'] });
  });
  await optionsPageForSites.close();

  await page.bringToFront();
  await page.reload({ waitUntil: 'networkidle0' });
  await page.waitForSelector('#zh-ext-host', { timeout: 10000 });
  await hoverLearning(page);

  if (await waitForPopup(page, 2000)) {
    fail(3, 'popup appeared on disabled site', await getPopupText(page));
  } else {
    const popupText = await getPopupText(page);
    if (popupText) {
      fail(3, 'popup text exists on disabled site', popupText);
    } else {
      pass(3);
    }
  }
} catch (error) {
  failed = true;
  console.error(`E2E ERROR: ${error instanceof Error ? error.stack : String(error)}`);
  if (serviceWorkerLogs.length > 0) {
    console.error('Service worker console:');
    for (const line of serviceWorkerLogs) console.error(`  ${line}`);
  }
} finally {
  if (browser) await browser.close();
  await new Promise((resolve) => server.close(resolve));
  if (userDataDir) fs.rmSync(userDataDir, { recursive: true, force: true });
}

if (failed) process.exit(1);
console.log('\nALL E2E SMOKE TESTS PASSED');
