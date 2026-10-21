import puppeteer from 'puppeteer-core';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const chromePath = process.env.CHROME_PATH || '/usr/bin/google-chrome';
const distDir = path.resolve('dist');
const fixturePath = path.resolve('tests/e2e/fixture.html');
const videoFixturePath = path.resolve('tests/e2e/fixture-video.html');
const STEP_TIMEOUT_MS = 20000;
const GLOBAL_TIMEOUT_MS = 150000;

const globalTimeout = setTimeout(() => {
  console.error(`FAIL: e2e script exceeded ${GLOBAL_TIMEOUT_MS / 1000} seconds`);
  process.exit(1);
}, GLOBAL_TIMEOUT_MS);

if (!fs.existsSync(path.join(distDir, 'manifest.json'))) {
  console.error('FAIL: dist/manifest.json not found. Please run "npm run build" first.');
  process.exit(1);
}

const server = http.createServer((req, res) => {
  const body = req.url === '/video' ? fs.readFileSync(videoFixturePath) : fs.readFileSync(fixturePath);
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(body);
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

async function withStepTimeout(step, fn) {
  let timer;
  try {
    return await Promise.race([
      fn(),
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`STEP ${step} exceeded ${STEP_TIMEOUT_MS / 1000} seconds`));
        }, STEP_TIMEOUT_MS);
      })
    ]);
  } finally {
    clearTimeout(timer);
  }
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

  await sidepanelPage.click('#wordbookTab');
  await new Promise((resolve) => setTimeout(resolve, 300));
  const listText = await sidepanelPage.evaluate(() => document.getElementById('wordList')?.innerText ?? '');
  if (listText.includes('学习')) {
    console.log(`Sidepanel word list includes 学习`);
    pass(5);
  } else {
    fail(5, `expected 学习 in sidepanel list`, listText.slice(0, 200));
  }

  // Search by pinyin
  await sidepanelPage.click('#wordbookTab');
  await new Promise((resolve) => setTimeout(resolve, 300));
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

  await withStepTimeout(7, async () => {
  console.log('\nSTEP 7: Add 天气 to wordbook, set nextReviewAt in past, refresh badge, assert badge count');
  const optionsForPinyin = await browser.newPage();
  await optionsForPinyin.goto(`chrome-extension://${extensionId}/options/options.html`, { waitUntil: 'networkidle0' });
  await optionsForPinyin.evaluate(async () => { await chrome.storage.sync.set({ phoneticType: 'pinyin' }); });
  await optionsForPinyin.close();
  await new Promise((resolve) => setTimeout(resolve, 300));

  await page.bringToFront();
  await page.reload({ waitUntil: 'networkidle0' });
  await page.waitForSelector('#zh-ext-host', { timeout: 10000 });

  const getTianQiBox = async (p) => {
    return p.evaluate(() => {
      const textNode = document.getElementById('t')?.firstChild;
      if (!textNode) throw new Error('Fixture text node not found');
      const range = document.createRange();
      range.setStart(textNode, 10);
      range.setEnd(textNode, 11);
      const rect = range.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    });
  };

  const tqBox = await getTianQiBox(page);
  await page.mouse.move(600, 600);
  await new Promise((resolve) => setTimeout(resolve, 100));
  await page.mouse.move(tqBox.x, tqBox.y);

  if (!(await waitForPopup(page, 5000))) {
    fail(7, 'popup did not appear for 天气', await getPopupText(page));
  } else {
    const clickedAdd = await page.evaluate(() => {
      const host = document.querySelector('#zh-ext-host');
      const popup = host?.shadowRoot?.querySelector('#zh-ext-popup');
      const btn = popup?.querySelector('#wordbookBtn');
      if (btn) { btn.click(); return true; }
      return false;
    });
    if (!clickedAdd) {
      fail(7, 'wordbookBtn not found in popup for 天气');
    } else {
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
      if (!savedText || !savedText.includes('★')) {
        fail(7, 'wordbook button did not change to saved state for 天气', savedText ?? '(empty)');
      } else {
        const optionsForBadge = await browser.newPage();
        await optionsForBadge.goto(`chrome-extension://${extensionId}/options/options.html`, { waitUntil: 'networkidle0' });

        const badgeInfo = await optionsForBadge.evaluate(async () => {
          const wordsData = await new Promise((resolve, reject) => {
            const request = indexedDB.open('zh-ext');
            request.onerror = () => reject(request.error);
            request.onsuccess = () => {
              const db = request.result;
              const tx = db.transaction('words', 'readwrite');
              const store = tx.objectStore('words');
              const getAllReq = store.getAll();
              getAllReq.onsuccess = () => {
                const words = getAllReq.result;
                for (const w of words) {
                  if (w.simplified === '天气') {
                    w.nextReviewAt = Date.now() - 1000;
                    store.put(w);
                  }
                }
                tx.oncomplete = () => resolve(words.map(w => ({
                  simplified: w.simplified,
                  nextReviewAt: w.nextReviewAt,
                  deletedAt: w.deletedAt
                })));
              };
              getAllReq.onerror = () => reject(getAllReq.error);
            };
          });

          const now = Date.now();
          const expectedDue = wordsData.filter((w) =>
            (w.deletedAt === null || w.deletedAt === undefined) &&
            !w.paused &&
            typeof w.nextReviewAt === 'number' &&
            w.nextReviewAt <= now
          ).length;

          await new Promise((resolve) => {
            chrome.runtime.sendMessage({ type: 'REVIEW_REFRESH_BADGE' }, resolve);
          });
          const badgeText = await chrome.action.getBadgeText({});
          return { badgeText, words: wordsData, expectedDue };
        });
        await optionsForBadge.close();

        console.log(`Badge text after refresh: ${JSON.stringify(badgeInfo.badgeText)} (expected due: ${badgeInfo.expectedDue})`);
        const badgeNum = parseInt(badgeInfo.badgeText || '0', 10);
        if (badgeNum === badgeInfo.expectedDue && badgeNum >= 1) {
          pass(7);
        } else {
          fail(7, `expected badge text to equal due count ${badgeInfo.expectedDue} and be >= 1, got ${JSON.stringify(badgeInfo.badgeText)}`, JSON.stringify(badgeInfo.words));
        }
      }
    }
  }
  });

  await withStepTimeout(8, async () => {
  console.log('\nSTEP 8: Review 天气 and verify scheduling/badge');
  const sidepanelReviewPage = await browser.newPage();
  await sidepanelReviewPage.goto(`chrome-extension://${extensionId}/sidepanel/sidepanel.html`, { waitUntil: 'networkidle0' });
  await new Promise((resolve) => setTimeout(resolve, 800));

  await sidepanelReviewPage.click('#reviewTab');
  await new Promise((resolve) => setTimeout(resolve, 500));

  try {
    await sidepanelReviewPage.waitForFunction(() => {
      const el = document.getElementById('reviewDueCount');
      const val = parseInt(el?.textContent ?? '0', 10);
      return val >= 1;
    }, { timeout: 10000 });
  } catch {
    const dueText = await sidepanelReviewPage.evaluate(() => document.getElementById('reviewDueCount')?.innerText);
    fail(8, `reviewDueCount did not reach >= 1 (got ${dueText})`);
  }

  await sidepanelReviewPage.click('#reviewStart');
  await new Promise((resolve) => setTimeout(resolve, 500));

  const frontText = await sidepanelReviewPage.evaluate(() => document.getElementById('reviewFrontText')?.innerText ?? '');
  if (!frontText.includes('天气')) {
    fail(8, `expected review front text to include 天气, got ${JSON.stringify(frontText)}`);
  }

  await sidepanelReviewPage.click('#reviewShowAnswer');
  await new Promise((resolve) => setTimeout(resolve, 500));

  const phoneticText = await sidepanelReviewPage.evaluate(() => document.getElementById('reviewPhonetic')?.innerText ?? '');
  if (!/tiān|tian/i.test(phoneticText)) {
    fail(8, `expected reviewPhonetic to contain tiān qì, got ${JSON.stringify(phoneticText)}`);
  }

  await sidepanelReviewPage.click('[data-grade="remembered"]');
  await new Promise((resolve) => setTimeout(resolve, 800));

  try {
    await sidepanelReviewPage.waitForFunction(() => {
      const el = document.getElementById('reviewComplete');
      return el && !el.hidden && window.getComputedStyle(el).display !== 'none';
    }, { timeout: 10000 });
  } catch {
    fail(8, 'reviewComplete did not become visible after grading');
  }

  await sidepanelReviewPage.close();

  const verifyPage = await browser.newPage();
  await verifyPage.goto(`chrome-extension://${extensionId}/options/options.html`, { waitUntil: 'networkidle0' });

  const reviewResult = await verifyPage.evaluate(async () => {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open('zh-ext');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction('words', 'readonly');
        const store = tx.objectStore('words');
        const getAllReq = store.getAll();
        getAllReq.onsuccess = () => {
          const words = getAllReq.result;
          const word = words.find(w => w.simplified === '天气');
          resolve({
            found: !!word,
            reviewStage: word?.reviewStage,
            nextReviewAt: word?.nextReviewAt,
            now: Date.now()
          });
        };
        getAllReq.onerror = () => reject(getAllReq.error);
      };
    });
  });

  const badgeTextAfterReview = await verifyPage.evaluate(async () => {
    return await chrome.action.getBadgeText({});
  });
  await verifyPage.close();

  if (!reviewResult.found) {
    fail(8, 'Word 天气 not found in IndexedDB after review');
  } else if (reviewResult.reviewStage !== 1) {
    fail(8, `expected reviewStage === 1, got ${reviewResult.reviewStage}`);
  } else {
    const expectedTime = reviewResult.now + 30 * 60 * 1000;
    const diff = Math.abs((reviewResult.nextReviewAt ?? 0) - expectedTime);
    const toleranceMs = 2 * 60 * 1000;
    if (diff > toleranceMs) {
      fail(8, `nextReviewAt ${reviewResult.nextReviewAt} is outside ±2 min of expected 30m (${expectedTime}, diff=${diff}ms)`);
    } else if (badgeTextAfterReview !== '') {
      fail(8, `expected badge text to be "", got ${JSON.stringify(badgeTextAfterReview)}`);
    } else {
      pass(8);
    }
  }
  });

  await withStepTimeout(9, async () => {
  console.log('\nSTEP 9: Sidepanel "This page" tab, responsive viewports (320px & 600px), tab switching & keyboard accessibility');
  const sidepanelSmokePage = await browser.newPage();
  await sidepanelSmokePage.goto(`chrome-extension://${extensionId}/sidepanel/sidepanel.html`, { waitUntil: 'networkidle0' });
  await new Promise((resolve) => setTimeout(resolve, 800));

  for (const width of [320, 600]) {
    await sidepanelSmokePage.setViewport({ width, height: 700 });
    await new Promise((resolve) => setTimeout(resolve, 200));
    const overflows = await sidepanelSmokePage.evaluate(() => {
      return document.documentElement.scrollWidth > document.documentElement.clientWidth;
    });
    if (overflows) {
      fail(9, `sidepanel overflowed horizontal scroll at width ${width}`);
    }
  }

  // Check 3 tabs can be clicked & switched
  for (const tabId of ['pageTab', 'wordbookTab', 'reviewTab']) {
    await sidepanelSmokePage.click(`#${tabId}`);
    await new Promise((resolve) => setTimeout(resolve, 200));
    const selected = await sidepanelSmokePage.evaluate((id) => {
      return document.getElementById(id)?.getAttribute('aria-selected');
    }, tabId);
    if (selected !== 'true') {
      fail(9, `tab ${tabId} did not become selected on click`);
    }
  }

  // Check keyboard accessibility with ArrowLeft / ArrowRight
  await sidepanelSmokePage.focus('#pageTab');
  await sidepanelSmokePage.keyboard.press('ArrowRight');
  await new Promise((resolve) => setTimeout(resolve, 200));
  const wordbookSelected = await sidepanelSmokePage.evaluate(() => {
    return document.getElementById('wordbookTab')?.getAttribute('aria-selected');
  });
  if (wordbookSelected !== 'true') {
    fail(9, 'ArrowRight keyboard navigation did not select wordbookTab');
  }
  pass(9);
  await sidepanelSmokePage.close();
  });

  await withStepTimeout(10, async () => {
  console.log('\nSTEP 10: Commands present in dist/manifest.json');
  const manifestRaw = fs.readFileSync(path.join(distDir, 'manifest.json'), 'utf8');
  const manifestJson = JSON.parse(manifestRaw);
  if (manifestJson?.commands?.['open-side-panel']?.suggested_key) {
    pass(10);
  } else {
    fail(10, 'open-side-panel command with suggested_key missing from dist/manifest.json');
  }
  });

  await withStepTimeout(11, async () => {
    console.log('\nSTEP 11: YouTube-style subtitle lookup pauses and resumes video');
    const videoPage = await browser.newPage();
    await videoPage.setViewport({ width: 1280, height: 800 });
    await videoPage.goto(`${fixtureUrl}video`, { waitUntil: 'networkidle0' });
    await videoPage.waitForSelector('#zh-ext-host', { timeout: 10000 });
    await videoPage.waitForFunction(() => {
      const video = document.getElementById('video');
      return video && !video.paused;
    }, { timeout: 5000 }).catch(() => {});

    const captionBox = await videoPage.evaluate(() => {
      const node = document.getElementById('captionText')?.firstChild;
      if (!node) throw new Error('caption text not found');
      const range = document.createRange();
      range.setStart(node, 4);
      range.setEnd(node, 5);
      const rect = range.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    });
    await videoPage.mouse.move(20, 20);
    await videoPage.mouse.move(captionBox.x, captionBox.y);
    if (!(await waitForPopup(videoPage, 5000))) {
      fail(11, 'popup did not appear for YouTube-style subtitle', await getPopupText(videoPage));
    } else {
      const popupText = await getPopupText(videoPage);
      const paused = await videoPage.evaluate(() => {
        return { pauses: window.__videoPauses, paused: document.getElementById('video').paused };
      });
      if (!/xué\s*xí/i.test(popupText)) {
        fail(11, `expected xué xí, got ${JSON.stringify(popupText)}`);
      } else if (paused.pauses < 1 || !paused.paused) {
        fail(11, `video was not paused: ${JSON.stringify(paused)}`, popupText);
      } else {
        await videoPage.mouse.move(20, 20);
        await new Promise((resolve) => setTimeout(resolve, 400));
        const resumed = await videoPage.evaluate(() => {
          return { plays: window.__videoPlays, paused: document.getElementById('video').paused };
        });
        if (resumed.plays < 1 || resumed.paused) {
          fail(11, `video did not resume: ${JSON.stringify(resumed)}`, popupText);
        } else {
          pass(11);
        }
      }
    }
    await videoPage.close();
  });

  await withStepTimeout(12, async () => {
    console.log('\nSTEP 12: Netflix-style subtitle lookup');
    const netflixPage = await browser.newPage();
    await netflixPage.setViewport({ width: 1280, height: 800 });
    await netflixPage.goto(`${fixtureUrl}video`, { waitUntil: 'networkidle0' });
    await netflixPage.waitForSelector('#zh-ext-host', { timeout: 10000 });
    await netflixPage.evaluate(() => {
      const windowContainer = document.querySelector('.ytp-caption-window-container');
      windowContainer.className = 'player-timedtext';
      const text = document.getElementById('captionText');
      text.className = 'player-timedtext-text-container';
    });
    const captionBox = await netflixPage.evaluate(() => {
      const node = document.getElementById('captionText')?.firstChild;
      if (!node) throw new Error('caption text not found');
      const range = document.createRange();
      range.setStart(node, 4);
      range.setEnd(node, 5);
      const rect = range.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    });
    await netflixPage.mouse.move(20, 20);
    await netflixPage.mouse.move(captionBox.x, captionBox.y);
    if (!(await waitForPopup(netflixPage, 5000))) {
      fail(12, 'popup did not appear for Netflix-style subtitle', await getPopupText(netflixPage));
    } else {
      const popupText = await getPopupText(netflixPage);
      if (/xué\s*xí/i.test(popupText)) {
        pass(12);
      } else {
        fail(12, `expected xué xí, got ${JSON.stringify(popupText)}`);
      }
    }
    await netflixPage.close();
  });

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

clearTimeout(globalTimeout);
if (failed) process.exit(1);
console.log('\nALL E2E SMOKE TESTS PASSED');
process.exit(0);
