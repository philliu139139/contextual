import * as chromeTools from '/home/box/.npm/_npx/15c61037b1978c83/node_modules/chrome-devtools-mcp/build/src/third_party/index.js';
import fs from 'node:fs';
import assert from 'node:assert/strict';

const fixtures = [
  ['plain', '躺平主義'],
  ['bold', '<b>躺平主義</b>'],
  ['strong', '<strong>躺平主義</strong>'],
  ['styled', '<span style="font-weight:700">躺平主義</span>'],
  ['link-bold', '<a href="/next"><b>躺平主義</b></a>'],
  ['bold-link', '<b><a href="/next">躺平主義</a></b>'],
  ['link-strong', '<a href="/next"><strong>躺平主義</strong></a>'],
  ['cross-inline', '<b>躺平</b>主義'],
];
const browser = await chromeTools.puppeteer.launch({
  executablePath: '/usr/bin/google-chrome',
  headless: true,
  args: ['--no-sandbox'],
});
try {
  const page = await browser.newPage();
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.setRequestInterception(true);
  page.on('request', request => request.respond({status: 200, contentType: 'text/html', body: '<!doctype html><body></body>'}));
  await page.goto('https://fixture.test');
  await page.setContent(fixtures.map(([id, markup]) => `<p id="${id}">${markup}是这段中文正文中用于测试点击查词的完整词组。</p>`).join(''));
  await page.evaluate(() => {
    window.sent = [];
    window.chrome = {
      storage: {onChanged: {addListener() {}, removeListener() {}}},
      runtime: {
        onMessage: {addListener() {}, removeListener() {}},
        sendMessage: async message => {
          window.sent.push(message);
          if (message.type !== 'PARAGRAPH_REQUEST') return {ok: true};
          return {ok: true, data: {
            tokens: [{i: 0, w: '躺平主義', s: 0, e: 4}],
            lexicon: {躺平主義: {pinyin: 'tang3 ping2 zhu3 yi4', gloss: 'lying-flat philosophy'}},
            translation: 'Lying-flat philosophy is the phrase in this paragraph.',
            status: 'ok', alignmentReady: true, links: [], groups: [],
          }};
        },
      },
    };
  });
  await page.addScriptTag({content: fs.readFileSync(new URL('../content.js', import.meta.url), 'utf8')});
  await page.waitForFunction(count => document.querySelectorAll('.zhext-v5-token').length === count, {}, fixtures.length - 1);
  await page.evaluate(() => {
    document.addEventListener('click', event => {
      window.lookupPreventedDefault = event.defaultPrevented;
      event.preventDefault();
    });
  });
  let failures = 0;
  for (const [id] of fixtures) {
    const selector = `#${id} ${id === 'cross-inline' ? 'b' : '.zhext-v5-token'}`;
    await page.evaluate(() => { window.sent = []; });
    await page.hover(selector);
    await page.click(selector);
    const result = await page.evaluate(() => ({sent: window.sent, prevented: window.lookupPreventedDefault}));
    try {
      if (id !== 'cross-inline') assert.equal(result.sent.some(message => message.type === 'PANEL_HOVER'), true, `${id}: hover reaches token`);
      const clicks = result.sent.filter(message => message.type === 'WORD_CLICK');
      assert.equal(clicks.length, 1, `${id}: click must emit exactly one WORD_CLICK`);
      assert.equal(clicks[0].token.w, '躺平主義');
      assert.equal(clicks[0].token.i, 0);
      assert.equal(clicks[0].lexicon.pinyin, 'tang3 ping2 zhu3 yi4');
      assert.ok(clicks[0].docId && clicks[0].paragraphId);
      assert.equal(result.prevented, true, `${id}: lookup prevents navigation`);
      console.log('PASS', id, 'WORD_CLICK + preventDefault');
    } catch (error) {
      failures++;
      console.error('FAIL', error.message);
    }
  }
  for (const modifier of ['metaKey', 'ctrlKey', 'shiftKey', 'altKey']) {
    const result = await page.evaluate(key => {
      window.sent = [];
      document.querySelector('#link-bold .zhext-v5-token').dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true, [key]: true}));
      return {sent: window.sent, prevented: window.lookupPreventedDefault};
    }, modifier);
    assert.equal(result.sent.some(message => message.type === 'WORD_CLICK'), false, `${modifier}: preserve modified link click`);
    assert.equal(result.prevented, false, `${modifier}: extension must not prevent navigation`);
    console.log('PASS', modifier, 'preserves link behavior');
  }
  assert.deepEqual(pageErrors, []);
  assert.equal(failures, 0, 'all bold/link/caret click cases pass');
} finally {
  await browser.close();
}
