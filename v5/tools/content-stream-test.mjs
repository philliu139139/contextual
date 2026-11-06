import * as m from '/home/box/.npm/_npx/15c61037b1978c83/node_modules/chrome-devtools-mcp/build/src/third_party/index.js';
import fs from 'node:fs';
import assert from 'node:assert/strict';

const browser = await m.puppeteer.launch({
  executablePath: '/usr/bin/google-chrome',
  headless: true,
  args: ['--no-sandbox']
});

let failures = 0;

try {
  // Test 1: Incremental updates without host destroy; aria-busy, lang, aria-live once on completion
  const page = await browser.newPage();
  await page.setRequestInterception(true);
  page.on('request', r => r.respond({ status: 200, contentType: 'text/html; charset=utf-8', body: '<!doctype html><body><main><p id="p1">中国传统文化历史悠久，茶叶是一种常见的饮料。</p></main></body>' }));
  await page.goto('https://fixture.test');

  await page.evaluate(() => {
    window.sent = [];
    window.pendingRequests = [];
    window.messageListeners = [];
    window.storageListeners = [];

    window.chrome = {
      storage: {
        onChanged: {
          addListener(fn) { window.storageListeners.push(fn); },
          removeListener(fn) { window.storageListeners = window.storageListeners.filter(f => f !== fn); }
        },
        local: { get: async () => ({ 'v5.bilingualOn': true }) }
      },
      runtime: {
        onMessage: {
          addListener(fn) { window.messageListeners.push(fn); },
          removeListener(fn) { window.messageListeners = window.messageListeners.filter(f => f !== fn); }
        },
        sendMessage: async msg => {
          if (msg.type !== 'PARAGRAPH_REQUEST') return { ok: true };
          window.sent.push(msg);
          return new Promise(resolve => {
            window.pendingRequests.push({ msg, resolve });
          });
        }
      }
    };
  });

  const contentSrc = fs.readFileSync(new URL('../content.js', import.meta.url), 'utf8');
  await page.addScriptTag({ content: contentSrc });
  await page.waitForFunction(() => window.pendingRequests.length === 1);

  // Grab the pending request details
  const reqInfo = await page.evaluate(() => {
    const req = window.pendingRequests[0].msg;
    return { docId: req.docId, paragraphId: req.paragraphId, hash: req.hash };
  });

  // Delta 1 arrives
  await page.evaluate(info => {
    const msg = {
      type: 'PARAGRAPH_PARTIAL',
      docId: info.docId,
      paragraphId: info.paragraphId,
      hash: info.hash,
      translation: 'Chinese traditional culture'
    };
    for (const fn of window.messageListeners) fn(msg);
  }, reqInfo);

  // Inspect state during streaming Delta 1
  const d1 = await page.evaluate(() => {
    const host = document.querySelector('[data-zhext-owned]');
    const line = host?.shadowRoot?.querySelector('.translation');
    window.__hostRef = host;
    window.__lineRef = line;
    return {
      hasHost: Boolean(host),
      text: line?.textContent,
      lang: line?.getAttribute('lang'),
      ariaBusyLine: line?.getAttribute('aria-busy'),
      ariaBusyHost: host?.getAttribute('aria-busy'),
      ariaLive: line?.getAttribute('aria-live')
    };
  });

  assert.equal(d1.hasHost, true, 'host created on first delta');
  assert.equal(d1.text, 'Chinese traditional culture');
  assert.equal(d1.lang, 'en', 'lang="en" set on .translation');
  assert.equal(d1.ariaBusyLine, 'true', 'aria-busy="true" on line during streaming');
  assert.equal(d1.ariaBusyHost, 'true', 'aria-busy="true" on host during streaming');
  assert.notEqual(d1.ariaLive, 'polite', 'no aria-live="polite" per delta (avoids screen reader spam)');

  // Delta 2 arrives with growing translation
  await page.evaluate(info => {
    const msg = {
      type: 'PARAGRAPH_PARTIAL',
      docId: info.docId,
      paragraphId: info.paragraphId,
      hash: info.hash,
      translation: 'Chinese traditional culture has a long history'
    };
    for (const fn of window.messageListeners) fn(msg);
  }, reqInfo);

  // Verify incremental paint into existing .translation WITHOUT host or line destroy
  const d2 = await page.evaluate(() => {
    const host = document.querySelector('[data-zhext-owned]');
    const line = host?.shadowRoot?.querySelector('.translation');
    return {
      sameHost: host === window.__hostRef,
      sameLine: line === window.__lineRef,
      text: line?.textContent,
      ariaBusyLine: line?.getAttribute('aria-busy'),
      ariaLive: line?.getAttribute('aria-live')
    };
  });

  assert.equal(d2.sameHost, true, 'host preserved across stream deltas without destroy');
  assert.equal(d2.sameLine, true, '.translation element preserved without innerHTML/shadow destroy');
  assert.equal(d2.text, 'Chinese traditional culture has a long history');
  assert.equal(d2.ariaBusyLine, 'true', 'aria-busy remains true during stream');
  assert.notEqual(d2.ariaLive, 'polite', 'aria-live not active per delta');

  // Delta 3 arrives with final translation
  await page.evaluate(info => {
    const msg = {
      type: "PARAGRAPH_PARTIAL",
      docId: info.docId,
      paragraphId: info.paragraphId,
      hash: info.hash,
      translation: "Chinese traditional culture has a long history, and tea is a common beverage."
    };
    for (const fn of window.messageListeners) fn(msg);
  }, reqInfo);

  // Request completes
  await page.evaluate(info => {
    const req = window.pendingRequests[0];
    req.resolve({
      ok: true,
      data: {
        status: 'translated',
        translation: 'Chinese traditional culture has a long history, and tea is a common beverage.',
        tokens: [{ i: 0, w: '中国', s: 0, e: 2 }],
        lexicon: { '中国': { pinyin: 'zhong1 guo2', gloss: 'China' } },
        links: [],
        groups: []
      }
    });
  }, reqInfo);

  await new Promise(r => setTimeout(r, 200));

  // Inspect completion state
  const completed = await page.evaluate(() => {
    const host = document.querySelector('[data-zhext-owned]');
    const line = host?.shadowRoot?.querySelector('.translation');
    return {
      text: line?.textContent,
      lang: line?.getAttribute('lang'),
      ariaBusyLine: line?.getAttribute('aria-busy'),
      ariaBusyHost: host?.getAttribute('aria-busy'),
      ariaLive: line?.getAttribute('aria-live')
    };
  });

  assert.equal(completed.text, 'Chinese traditional culture has a long history, and tea is a common beverage.');
  assert.equal(completed.lang, 'en');
  assert.ok(!completed.ariaBusyLine || completed.ariaBusyLine === 'false', 'aria-busy cleared on line upon completion');
  assert.ok(!completed.ariaBusyHost || completed.ariaBusyHost === 'false', 'aria-busy cleared on host upon completion');
  assert.equal(completed.ariaLive, 'polite', 'aria-live="polite" announced once on completion');

  console.log('PASS incremental paint without host destroy; aria-busy/lang/aria-live once on complete');
  await page.close();

  // Test 2: Failure / timeout mid-stream -> clear partial text, show 「翻译失败」 + 「重试」 button, and retry
  const failPage = await browser.newPage();
  await failPage.setRequestInterception(true);
  failPage.on('request', r => r.respond({ status: 200, contentType: 'text/html; charset=utf-8', body: '<!doctype html><body><main><p id="p2">今天我们学习中文，也一起了解世界各地的生活。</p></main></body>' }));
  await failPage.goto('https://fixture.test');

  await failPage.evaluate(() => {
    window.sent = [];
    window.pendingRequests = [];
    window.messageListeners = [];
    window.storageListeners = [];

    window.chrome = {
      storage: {
        onChanged: {
          addListener(fn) { window.storageListeners.push(fn); },
          removeListener(fn) { window.storageListeners = window.storageListeners.filter(f => f !== fn); }
        },
        local: { get: async () => ({ 'v5.bilingualOn': true }) }
      },
      runtime: {
        onMessage: {
          addListener(fn) { window.messageListeners.push(fn); },
          removeListener(fn) { window.messageListeners = window.messageListeners.filter(f => f !== fn); }
        },
        sendMessage: async msg => {
          if (msg.type !== 'PARAGRAPH_REQUEST') return { ok: true };
          window.sent.push(msg);
          return new Promise(resolve => {
            window.pendingRequests.push({ msg, resolve });
          });
        }
      }
    };
  });

  await failPage.addScriptTag({ content: contentSrc });
  await failPage.waitForFunction(() => window.pendingRequests.length === 1);

  const failReqInfo = await failPage.evaluate(() => {
    const req = window.pendingRequests[0].msg;
    return { docId: req.docId, paragraphId: req.paragraphId, hash: req.hash };
  });

  // Stream partial delta
  await failPage.evaluate(info => {
    const msg = {
      type: 'PARAGRAPH_PARTIAL',
      docId: info.docId,
      paragraphId: info.paragraphId,
      hash: info.hash,
      translation: 'Today we learn Chinese and also'
    };
    for (const fn of window.messageListeners) fn(msg);
  }, failReqInfo);

  assert.equal(
    await failPage.evaluate(() => document.querySelector('[data-zhext-owned]')?.shadowRoot?.querySelector('.translation')?.textContent),
    'Today we learn Chinese and also'
  );

  // Now abort / timeout mid-stream
  await failPage.evaluate(() => {
    const req = window.pendingRequests[0];
    req.resolve({
      ok: false,
      error: { code: 'timeout', message: '翻译请求超时' }
    });
  });

  await new Promise(r => setTimeout(r, 200));

  const failState = await failPage.evaluate(() => {
    const host = document.querySelector('[data-zhext-owned]');
    const line = host?.shadowRoot?.querySelector('.translation');
    const status = host?.shadowRoot?.querySelector('.status');
    const retryBtn = host?.shadowRoot?.querySelector('button.retry');
    return {
      lineText: line?.textContent,
      ariaBusyLine: line?.getAttribute('aria-busy'),
      ariaBusyHost: host?.getAttribute('aria-busy'),
      statusText: status?.textContent,
      hasRetryBtn: Boolean(retryBtn),
      retryBtnText: retryBtn?.textContent?.trim()
    };
  });

  assert.equal(failState.lineText, '', 'partial text cleared on mid-stream failure');
  assert.ok(!failState.ariaBusyLine || failState.ariaBusyLine === 'false', 'aria-busy cleared on fail');
  assert.ok(!failState.ariaBusyHost || failState.ariaBusyHost === 'false', 'aria-busy cleared on host on fail');
  assert.ok(failState.statusText.includes('翻译失败'), 'shows 「翻译失败」 error text');
  assert.equal(failState.hasRetryBtn, true, 'shows 「重试」 button');
  assert.equal(failState.retryBtnText, '重试');

  // Click retry button to re-request
  await failPage.evaluate(() => {
    const btn = document.querySelector('[data-zhext-owned]')?.shadowRoot?.querySelector('button.retry');
    btn?.click();
  });

  await failPage.waitForFunction(() => window.pendingRequests.length === 2);
  assert.equal(await failPage.evaluate(() => window.sent.length), 2, 'retry button triggered new request');

  const retryReqInfo = await failPage.evaluate(() => {
    const req = window.pendingRequests[1].msg;
    return { docId: req.docId, paragraphId: req.paragraphId, hash: req.hash };
  });

  // Successful retry stream & completion
  await failPage.evaluate(info => {
    const msg1 = {
      type: 'PARAGRAPH_PARTIAL',
      docId: info.docId,
      paragraphId: info.paragraphId,
      hash: info.hash,
      translation: 'Today we learn Chinese'
    };
    for (const fn of window.messageListeners) fn(msg1);

    const msg2 = {
      type: 'PARAGRAPH_PARTIAL',
      docId: info.docId,
      paragraphId: info.paragraphId,
      hash: info.hash,
      translation: 'Today we learn Chinese and also understand life around the world.'
    };
    for (const fn of window.messageListeners) fn(msg2);
  }, retryReqInfo);

  await failPage.evaluate(() => {
    window.pendingRequests[1].resolve({
      ok: true,
      data: {
        status: 'translated',
        translation: 'Today we learn Chinese and also understand life around the world.'
      }
    });
  });

  await new Promise(r => setTimeout(r, 200));

  const recoveredText = await failPage.evaluate(() => {
    return document.querySelector('[data-zhext-owned]')?.shadowRoot?.querySelector('.translation')?.textContent;
  });
  assert.equal(recoveredText, 'Today we learn Chinese and also understand life around the world.', 'recovered after mid-stream retry');

  console.log('PASS mid-stream fail clears partial text, shows 「翻译失败」 + 「重试」 button, and successfully retries');
  await failPage.close();

  // Test 3: STOP and bilingual off do not leave stuck 「翻译中…」
  const lifecyclePage = await browser.newPage();
  await lifecyclePage.setRequestInterception(true);
  lifecyclePage.on('request', r => r.respond({ status: 200, contentType: 'text/html; charset=utf-8', body: '<!doctype html><body><main><p id="p3">中文段落生命周期测试内容，排队和翻译状态清理。</p></main></body>' }));
  await lifecyclePage.goto('https://fixture.test');

  await lifecyclePage.evaluate(() => {
    window.sent = [];
    window.pendingRequests = [];
    window.messageListeners = [];
    window.storageListeners = [];

    window.chrome = {
      storage: {
        onChanged: {
          addListener(fn) { window.storageListeners.push(fn); },
          removeListener(fn) { window.storageListeners = window.storageListeners.filter(f => f !== fn); }
        },
        local: { get: async () => ({ 'v5.bilingualOn': true }) }
      },
      runtime: {
        onMessage: {
          addListener(fn) { window.messageListeners.push(fn); },
          removeListener(fn) { window.messageListeners = window.messageListeners.filter(f => f !== fn); }
        },
        sendMessage: async msg => {
          if (msg.type !== 'PARAGRAPH_REQUEST') return { ok: true };
          window.sent.push(msg);
          // Never resolve to keep in '翻译中…' state
          return new Promise(() => {});
        }
      }
    };
  });

  await lifecyclePage.addScriptTag({ content: contentSrc });
  await lifecyclePage.waitForFunction(() => window.sent.length === 1);

  // Verify status is currently '翻译中…'
  const inFlightStatus = await lifecyclePage.evaluate(() => {
    return document.querySelector('[data-zhext-owned]')?.shadowRoot?.querySelector('.status')?.textContent;
  });
  assert.equal(inFlightStatus, '翻译中…');

  // Toggle bilingual off
  await lifecyclePage.evaluate(() => {
    for (const fn of window.storageListeners) {
      fn({ 'v5.bilingualOn': { newValue: false } }, 'local');
    }
  });

  // Verify stuck 「翻译中…」 is cleared
  const statusAfterBilingualOff = await lifecyclePage.evaluate(() => {
    const st = document.querySelector('[data-zhext-owned]')?.shadowRoot?.querySelector('.status');
    return st ? st.textContent : '';
  });
  assert.notEqual(statusAfterBilingualOff, '翻译中…', 'bilingual off clears stuck 「翻译中…」');

  // Now trigger STOP
  await lifecyclePage.evaluate(() => {
    for (const fn of window.messageListeners) {
      fn({ type: 'STOP' });
    }
  });

  const hostsRemaining = await lifecyclePage.evaluate(() => document.querySelectorAll('[data-zhext-owned]').length);
  assert.equal(hostsRemaining, 0, 'STOP removes all owned hosts, leaving no stuck status elements');

  console.log('PASS STOP / bilingual off does not leave stuck 「翻译中…」');
  await lifecyclePage.close();

} catch (err) {
  failures++;
  console.error('FAIL content-stream-test:', err);
} finally {
  await browser.close();
}

if (failures > 0) {
  process.exit(1);
}
console.log('PASS all content streaming assertions');
