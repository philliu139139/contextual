// Focused mock: ALIGNED (status=ok, alignmentReady) lands during refetchNow's
// await requestParagraph; sync return is status=translated.
// Pre-fix content (ffbd5d2) Object.assign-downgrades → stuck "还没好".
// dd15a0a keeps the ALIGNED state → no "还没好".
// Usage: node aligned-no-downgrade-test.mjs [path-to-content.js]
import fs from 'node:fs';
import assert from 'node:assert/strict';
import * as m from '/home/box/.npm/_npx/15c61037b1978c83/node_modules/chrome-devtools-mcp/build/src/third_party/index.js';

const contentPath = process.argv[2] || new URL('../content.js', import.meta.url).pathname;
const contentSrc = fs.readFileSync(contentPath, 'utf8');
const hasGuard = contentSrc.includes("(data.status==='ok'&&data.alignmentReady)");
const label = hasGuard ? 'NEW' : 'OLD';

const browser = await m.puppeteer.launch({executablePath:'/usr/bin/google-chrome',headless:true,args:['--no-sandbox']});
const page = await browser.newPage();
await page.setRequestInterception(true);
page.on('request', r => r.respond({status:200, contentType:'text/html; charset=utf-8',
  body:'<main><p>茶是中国传统饮料，这一段用于测试对齐完成不被同步返回降级。</p></main>'}));
await page.goto('https://fixture.test');

await page.evaluate(() => {
  window.__paraCalls = 0;
  window.__hold = null;
  window.__listeners = [];
  window.__lastReq = null;
  window.chrome = {
    runtime: {
      sendMessage: (msg) => {
        if (msg?.type === 'WORD_CLICK') {
          window.__clicks = (window.__clicks || 0) + 1;
          return Promise.resolve({ok:true});
        }
        if (msg?.type !== 'PARAGRAPH_REQUEST') return Promise.resolve({ok:true});
        window.__paraCalls++;
        window.__lastReq = msg;
        const base = {
          paragraphId: msg.paragraphId, hash: msg.hash,
          translation: 'Tea is a traditional drink.',
          tokens: [{i:0,w:'茶',s:0,e:1}], lexicon: {}, links: [], groups: [], missing: [],
          error: null, segMode: 'fallback', warnings: [],
        };
        if (window.__paraCalls === 1) {
          // Translate-first sync shape (not partial) so content does not auto-retry before wrap.
          return Promise.resolve({ok:true, data:{...base, status:'translated', partial:false, alignmentReady:false}});
        }
        // Refetch: hold sync return so test can deliver ALIGNED first.
        return new Promise(resolve => { window.__hold = {resolve, msg, base}; });
      },
      onMessage: {
        addListener(f){ window.__listeners.push(f); },
        removeListener(f){ const i=window.__listeners.indexOf(f); if(i>=0) window.__listeners.splice(i,1); },
      },
    },
    storage: { onChanged:{addListener(){}, removeListener(){}}, local:{get:async()=>({})} },
  };
});

await page.addScriptTag({content: contentSrc});

// Wait for first translate-only wrap: page status is empty, card-side copy is not involved here.
await page.waitForFunction(() =>
  [...document.querySelectorAll('[data-zhext-owned]')].some(h => {
    const sr=h.shadowRoot;
    return sr?.querySelector('.translation')?.textContent==='Tea is a traditional drink.'
      && sr?.querySelector('.status')?.textContent==='';
  }),
  {timeout: 8000});

// The word click owns the align request; then deliver ALIGNED with partial:true → shows 重试.
await page.click('.zhext-v5-token');
await page.waitForFunction(() => window.__clicks === 1, {timeout: 2000});
await page.evaluate(() => {
  const msg = window.__lastReq;
  const aligned = {
    type: 'PARAGRAPH_ALIGNED',
    docId: msg.docId,
    paragraphId: msg.paragraphId,
    hash: msg.hash,
    translation: 'Tea is a traditional drink.',
    tokens: [], lexicon: {}, links: [], groups: [], missing: [],
    status: 'ok', partial: true, alignmentReady: true, error: null, segMode: 'fallback', warnings: [],
  };
  for (const f of window.__listeners) try { f(aligned); } catch {}
});

await page.waitForFunction(() =>
  [...document.querySelectorAll('[data-zhext-owned]')].some(h => h.shadowRoot?.querySelector('.retry')),
  {timeout: 5000});

// Click 重试 → refetchNow → 2nd PARAGRAPH_REQUEST held.
await page.evaluate(() => {
  const b = [...document.querySelectorAll('[data-zhext-owned]')].map(h => h.shadowRoot?.querySelector('.retry')).find(Boolean);
  b.click();
});
await page.waitForFunction(() => window.__hold && window.__paraCalls >= 2, {timeout: 5000});

// Deliver final ALIGNED (ok, not partial) WHILE sync return is still pending.
await page.evaluate(() => {
  const {msg, base} = window.__hold;
  const aligned = {
    type: 'PARAGRAPH_ALIGNED',
    docId: msg.docId,
    paragraphId: msg.paragraphId,
    hash: msg.hash,
    ...base,
    links: [{t:'0', e:'Tea', span:[0,3]}],
    status: 'ok',
    partial: false,
    alignmentReady: true,
  };
  for (const f of window.__listeners) try { f(aligned); } catch {}
});

await new Promise(r => setTimeout(r, 50));
const mid = await page.evaluate(() => {
  const sr = document.querySelector('[data-zhext-owned]')?.shadowRoot;
  return {
    status: sr?.querySelector('.status')?.textContent || '',
    hasPartial: !!sr?.querySelector('.partial'),
    translation: sr?.querySelector('.translation')?.textContent || '',
    alignedTokens: [...(sr?.querySelectorAll('.translation-token') || [])].map(token => token.dataset.tokenId),
  };
});
assert.equal(mid.translation, 'Tea is a traditional drink.');
assert.equal(mid.hasPartial, false, 'ALIGNED mid-request should clear partial before sync returns');
assert.deepEqual(mid.alignedTokens, ['0'], 'ALIGNED mid-request should render the aligned word');
assert.ok(!/还没好/.test(mid.status), 'mid state must not show 还没好');

// Release sync return as translate-first shape (status=translated) — the downgrade vector.
await page.evaluate(() => {
  const {resolve, msg, base} = window.__hold;
  window.__hold = null;
  resolve({ok:true, data:{...base, paragraphId:msg.paragraphId, hash:msg.hash, status:'translated', partial:false, alignmentReady:false}});
});
await new Promise(r => setTimeout(r, 80));

const final = await page.evaluate(() => {
  const sr = document.querySelector('[data-zhext-owned]')?.shadowRoot;
  return {
    status: sr?.querySelector('.status')?.textContent || '',
    hasPartial: !!sr?.querySelector('.partial'),
    translation: sr?.querySelector('.translation')?.textContent || '',
    alignedTokens: [...(sr?.querySelectorAll('.translation-token') || [])].map(token => token.dataset.tokenId),
  };
});

await browser.close();

const downgraded = /还没好/.test(final.status);
console.log(JSON.stringify({label, contentPath, hasGuard, mid, final, downgraded}, null, 2));
assert.equal(final.translation, 'Tea is a traditional drink.');
assert.equal(downgraded, false, 'ALIGNED mid-request must not be overwritten by sync status=translated');
assert.equal(final.status, mid.status, 'ALIGNED state must keep its rendered status after the sync return');
assert.deepEqual(final.alignedTokens, ['0'], 'sync translated return must not discard ALIGNED highlights');
assert.equal(final.hasPartial, false, 'sync translated return must not restore partial state');
console.log('PASS aligned-no-downgrade: mid-request ALIGNED kept after sync translated return ('+label+')');
