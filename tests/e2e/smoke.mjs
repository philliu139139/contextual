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

async function hoverUntilPopupContains(page, predicate, _timeoutMs) {
  // settings.onChanged now applies newValue directly from changes — no extra storage.get round-trip.
  // A 300ms settle is sufficient; a single hover should see the new settings immediately.
  await new Promise((resolve) => setTimeout(resolve, 300));
  await hoverLearning(page);
  await new Promise((resolve) => setTimeout(resolve, 800));
  const text = await getPopupText(page);
  return predicate(text) ? text : null;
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
  // onSettingsChanged now uses changes.newValue directly; single hover within 300ms should suffice.
  const zhuyinText = await hoverUntilPopupContains(
    page,
    (text) => text.includes('ㄒㄩㄝˊ'),
    1500
  );
  if (zhuyinText) {
    console.log(`Popup innerText: ${JSON.stringify(zhuyinText)}`);
    pass(2);
  } else {
    const popupText = await getPopupText(page);
    fail(2, 'expected Zhuyin "ㄒㄩㄝˊ" after storage update (7s timeout)', popupText);
  }

  console.log('\nSTEP 3: Disabled site (127.0.0.1) -> no popup');

  console.log('\nSTEP 4: Hover 学习 -> click Add to wordbook -> popup shows saved');
  await page.bringToFront();
  await page.reload({ waitUntil: 'networkidle0' });
  await page.waitForSelector('#zh-ext-host', { timeout: 10000 });
  // Reset phoneticType back to pinyin so step 4 popup is readable
  const optionsForReset = await browser.newPage();
  await optionsForReset.goto(`chrome-extension://${extensionId}/options/options.html`, { waitUntil: 'networkidle0' });
  await optionsForReset.evaluate(async () => { await chrome.storage.sync.set({ phoneticType: 'pinyin' }); });
  await optionsForReset.close();
  await new Promise((resolve) => setTimeout(resolve, 300));

  await page.bringToFront();
  await hoverLearning(page);
  if (!(await waitForPopup(page, 5000))) {
    fail(4, 'popup did not appear for step 4', await getPopupText(page));
  } else {
    // Click the wordbook add button inside the shadow DOM
    const clickedAdd = await page.evaluate(() => {
      const host = document.querySelector('#zh-ext-host');
      const popup = host?.shadowRoot?.querySelector('#zh-ext-popup');
      const btn = popup?.querySelector('#wordbookBtn');
      if (btn) { btn.click(); return true; }
      return false;
    });
    if (!clickedAdd) {
      fail(4, 'wordbookBtn not found in popup');
    } else {
      // Wait for "saved" state (button text changes to ★ Saved/已收藏/etc.)
      let savedText = null;
      for (let i = 0; i < 20; i++) {
        await new Promise((r) => setTimeout(r, 150));
        savedText = await page.evaluate(() => {
          const host = document.querySelector('#zh-ext-host');
          const popup = host?.shadowRoot?.querySelector('#zh-ext-popup');
          const btn = popup?.querySelector('#wordbookBtn');
          return btn?.textContent ?? '';
        });
        if (savedText && savedText.includes('★')) break;
        savedText = null;
      }
      if (savedText && savedText.includes('★')) {
        console.log(`Wordbook button text: ${JSON.stringify(savedText)}`);
        pass(4);
      } else {
        fail(4, 'wordbook button did not change to saved state', savedText ?? '(empty)');
      }
    }
  }

  console.log('\nSTEP 5: Open sidepanel, list shows 学习, search xuexi finds it, delete removes it');
  const sidepanelPage = await browser.newPage();
  await sidepanelPage.goto(`chrome-extension://${extensionId}/sidepanel/sidepanel.html`, { waitUntil: 'networkidle0' });
  await new Promise((resolve) => setTimeout(resolve, 800));

  const listText = await sidepanelPage.evaluate(() => document.getElementById('wordList')?.innerText ?? '');
  if (listText.includes('学习')) {
    console.log(`Sidepanel word list includes 学习`);
    pass(5);
  } else {
    fail(5, `expected 学习 in sidepanel list`, listText.slice(0, 200));
  }

  // Search by pinyin
  await sidepanelPage.focus('#search');
  await sidepanelPage.type('#search', 'xuexi');
  await new Promise((resolve) => setTimeout(resolve, 500));
  const searchResultText = await sidepanelPage.evaluate(() => document.getElementById('wordList')?.innerText ?? '');
  if (searchResultText.includes('学习')) {
    console.log('Search xuexi still shows 学习');
  } else {
    fail(5, 'search xuexi did not show 学习', searchResultText.slice(0, 200));
  }

  // Delete and verify disappear
  await sidepanelPage.evaluate(() => {
    const deleteBtn = document.querySelector('#wordList .delete');
    if (deleteBtn) deleteBtn.click();
  });
  await new Promise((resolve) => setTimeout(resolve, 500));
  const afterDeleteText = await sidepanelPage.evaluate(() => document.getElementById('wordList')?.innerText ?? '');
  if (!afterDeleteText.includes('学习')) {
    console.log('Word gone from list after delete');
  } else {
    fail(5, '学习 still shown after delete', afterDeleteText.slice(0, 200));
  }
  await sidepanelPage.close();

  console.log('\nSTEP 6: Export CSV via options page, content includes 学习');
  const optionsForExport = await browser.newPage();
  await optionsForExport.goto(`chrome-extension://${extensionId}/options/options.html`, { waitUntil: 'networkidle0' });
  // We need to restore the word first (it was soft deleted; exportAll includes deleted entries)
  // Re-add it via background message to ensure it's there for export
  const addResult = await optionsForExport.evaluate(async () => {
    return new Promise((resolve) => {
      chrome.runtime.sendMessage({
        type: 'WORDBOOK_ADD',
        payload: { simplified: '学习', traditional: '學習', pinyin: 'xue2 xi2', definitions: ['study', 'learn'] }
      }, resolve);
    });
  });
  console.log('Re-added 学习:', JSON.stringify(addResult));

  // Call the exported function that was attached to window
  const csvContent = await optionsForExport.evaluate(async () => {
    const fn = (window).exportWordbookCsv;
    if (!fn) return '';
    const result = await fn();
    return result;
  });
  await optionsForExport.close();

  if (typeof csvContent === 'string' && csvContent.includes('学习')) {
    console.log('CSV export contains 学习');
    pass(6);
  } else {
    fail(6, 'exported CSV does not contain 学习', (csvContent ?? '').slice(0, 300));
  }

  console.log('\nSTEP 3 (last): Disabled site (127.0.0.1) -> no popup (now re-ordering after new steps)');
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
