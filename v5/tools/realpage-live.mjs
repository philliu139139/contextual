// Real-page test: triggers the toolbar action via CDP Extensions.triggerAction (no human gesture needed),
// clicks the consent button, waits for bilingual paragraphs from the local proxy, then marks a word and checks recolouring.
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
const root = process.argv[2] || new URL('..', import.meta.url).pathname;
const out = '/workspace/zh-ext-design/design-v5/shots';
const pages = (process.argv[3] || 'https://www.bbc.com/zhongwen/simp').split(',');
const report = { root, pages: [] };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: true, pipe: true, enableExtensions: true, args: ['--no-sandbox', '--enable-unsafe-extension-debugging', '--window-size=1280,900'] });
try {
  const id = await browser.installExtension(root);
  report.extensionId = id;
  console.log('ext', id);
  const cdp = await browser.target().createCDPSession();
  for (const [n, url] of pages.entries()) {
    const item = { url };
    report.pages.push(item);
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 900 });
    const res = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 }).catch((e) => ({ status: () => String(e.message).slice(0, 80) }));
    item.status = res?.status?.();
    item.title = await page.title().catch(() => '');
    await sleep(2500);
    const pageTargetId = page.target()._targetId;
    const { targetInfos } = await cdp.send('Target.getTargets', { filter: [{ type: 'tab' }] });
    const tabInfo = targetInfos.find((t) => t.targetId === pageTargetId) || targetInfos.find((t) => t.url === page.url()) || targetInfos.find((t) => t.title === item.title);
    const targetId = tabInfo?.targetId || pageTargetId;
    item.tabTargets = targetInfos.length;
    try { await cdp.send('Extensions.triggerAction', { id, targetId }); item.trigger = 'ok'; } catch (e) { item.trigger = String(e.message).slice(0, 160); }
    await sleep(2500);
    item.consentShown = await page.evaluate(() => !!document.querySelector('#zhext-consent')?.shadowRoot?.querySelector('[data-action="allow"]'));
    await page.screenshot({ path: `${out}/a22-live-${n + 1}-consent.png` });
    if (item.consentShown) {
      await page.evaluate(() => document.querySelector('#zhext-consent').shadowRoot.querySelector('[data-action="allow"]').click());
      const t0 = Date.now();
      let stats = {};
      while (Date.now() - t0 < 90000) {
        await sleep(3000);
        stats = await page.evaluate(() => {
          const q = (s) => document.querySelectorAll(s).length;
          const tr = [...document.querySelectorAll('[data-zhext-owned]')].map((h) => h.shadowRoot?.querySelector('.translation')).filter(Boolean);
          return { tokens: q('.zhext-v5-token'), partialNotes: [...document.querySelectorAll('[data-zhext-owned]')].filter((h) => h.shadowRoot?.querySelector('.partial')).length, translations: tr.length, filled: tr.filter((e) => e.dataset.offline !== 'true' && e.textContent.trim() && !/待确认/.test(e.textContent)).length, sample: tr.map((e) => e.textContent.trim()).filter(Boolean).slice(0, 2) };
        });
        if (stats.filled >= 2) break;
      }
      item.stats = stats;
      item.secondsToFirstTranslations = Math.round((Date.now() - t0) / 1000);
      // Screenshot hygiene only: hide third-party fixed overlays (cookie walls) without clicking them.
      await page.evaluate(() => { for (const el of document.querySelectorAll('body *')) { if (el.closest('[data-zhext-owned]') || el.id?.startsWith('zhext')) continue; const cs = getComputedStyle(el); if (cs.position === 'fixed' && (parseInt(cs.zIndex) || 0) > 100) el.style.setProperty('display', 'none', 'important'); } document.documentElement.style.overflow = 'auto'; document.body.style.overflow = 'auto'; });
      // Pick a 2+ character Chinese token inside a translated paragraph.
      const pick = await page.evaluateHandle(() => { const hosts = [...document.querySelectorAll('[data-zhext-owned]')].filter((h) => h.shadowRoot?.querySelector('.translation[data-offline="false"]')); for (const h of hosts) { const para = h.previousElementSibling && h.previousElementSibling.querySelector ? h.previousElementSibling : h.parentElement; const toks = [...(para?.querySelectorAll('.zhext-v5-token') || []), ...document.querySelectorAll('.zhext-v5-token')]; const ok = (x) => /^[\u4e00-\u9fff]{2,4}$/.test(x.textContent); const t = toks.find((x) => ok(x) && !x.closest('a')) || toks.find(ok); if (t) return t; } return [...document.querySelectorAll('.zhext-v5-token')].find((x) => /^[\u4e00-\u9fff]{2,4}$/.test(x.textContent)) || null; });
      const tok = pick.asElement();
      item.word = tok ? await tok.evaluate((e) => e.textContent) : null;
      if (tok) { await tok.evaluate((e) => e.scrollIntoView({ block: 'center' })); await sleep(400); await tok.hover(); await sleep(700);
        item.hitTest = await tok.evaluate((e) => { const r = e.getBoundingClientRect(); const h = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return { rect: [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)], hit: h === e ? 'self' : (h?.tagName + '.' + String(h?.className).slice(0, 40)) }; }); }
      item.hoverActive = await page.evaluate(() => document.querySelectorAll('.zhext-v5-token.is-active').length + [...document.querySelectorAll('[data-zhext-owned]')].reduce((n, h) => n + (h.shadowRoot?.querySelectorAll('.is-active').length || 0), 0));
      await page.screenshot({ path: `${out}/a22-live-${n + 1}-bilingual.png` });
      // Side panel page bound to this real tab (substitute for the native container, which headless cannot capture).
      const sw = await browser.waitForTarget((t) => t.type() === 'service_worker' && t.url().includes(id));
      const worker = await sw.worker();
      const tabs = await worker.evaluate(() => chrome.tabs.query({}).then((ts) => ts.map((t) => ({ id: t.id, url: t.url }))));
      const tabId = tabs.find((t) => t.url === page.url())?.id;
      item.tabId = tabId;
      const panel = await browser.newPage();
      item.panelLogs = [];
      panel.on('console', (msg) => item.panelLogs.push(msg.text().slice(0, 160)));
      panel.on('pageerror', (err) => item.panelLogs.push('ERR ' + String(err).slice(0, 160)));
      await panel.setViewport({ width: 400, height: 900 });
      await panel.goto(`chrome-extension://${id}/side_panel.html?tabId=${tabId}`, { waitUntil: 'domcontentloaded' });
      await sleep(1500);
      await page.bringToFront();
      if (tok) { await tok.click(); await sleep(2500); }
      await panel.bringToFront();
      await sleep(1000);
      item.panelCard = await panel.evaluate(() => !!document.querySelector('.word-state-button'));
      if (item.panelCard) {
        await panel.evaluate(() => [...document.querySelectorAll('.word-state-button')].find((b) => b.dataset.state === 'learning')?.click());
        await sleep(1500);
        item.learningOnPage = await page.evaluate((w) => [...document.querySelectorAll('.zhext-v5-token')].filter((t) => t.textContent === w && t.dataset.wordState === 'learning').length, item.word);
        item.sameWordOnPage = await page.evaluate((w) => [...document.querySelectorAll('.zhext-v5-token')].filter((t) => t.textContent === w).length, item.word);
        await page.bringToFront(); await sleep(300);
        await page.screenshot({ path: `${out}/a22-live-${n + 1}-state-learning.png` });
        await panel.bringToFront();
        // Real GLM AI preset from the panel.
        const aiBtn = await panel.evaluateHandle(() => [...document.querySelectorAll('button')].find((b) => b.textContent === '解释'));
        if (aiBtn.asElement()) {
          await aiBtn.asElement().click();
          const t1 = Date.now();
          while (Date.now() - t1 < 60000) { await sleep(1000); const txt = await panel.evaluate(() => document.body.innerText); if (/AI 生成·待审/.test(txt) && !/正在请求/.test(txt)) break; }
          item.aiText = await panel.evaluate(() => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent === '解释'); return b?.parentElement?.innerText?.slice(0, 300) || ''; });
        }
        await panel.screenshot({ path: `${out}/a22-live-${n + 1}-panel.png`, fullPage: true });
        await panel.evaluate(() => [...document.querySelectorAll('.word-state-button')].find((b) => b.dataset.state === 'known')?.click());
        await sleep(1500);
        item.knownOnPage = await page.evaluate((w) => [...document.querySelectorAll('.zhext-v5-token')].filter((t) => t.textContent === w && t.dataset.wordState === 'known').length, item.word);
        // Clean up the state so later pages start unmarked.
        await panel.evaluate(() => [...document.querySelectorAll('.word-state-button')].find((b) => b.dataset.state === 'known')?.click());
      }
      await panel.close();
    }
    await page.close();
  }
} catch (e) { report.error = String(e.stack).slice(0, 600); } finally {
  const failed = Boolean(report.error) || report.pages.length === 0 || report.pages.some((item) => item.trigger !== 'ok' || !item.consentShown || (item.stats?.filled ?? 0) < 2 || !item.word || !item.panelCard || !(item.learningOnPage > 0) || !(item.knownOnPage > 0));
  if (failed) process.exitCode = 1;
  fs.writeFileSync('/workspace/zh-ext-design/design-v5/realpage-live-results.json', JSON.stringify(report, null, 1));
  console.log(JSON.stringify(report, null, 1));
  await browser.close();
}
