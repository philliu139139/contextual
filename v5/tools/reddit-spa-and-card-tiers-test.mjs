// Regression tests for:
// 1. Reddit / SPA navigation (tabs.onUpdated change.url), hidden password modals,
//    lowered 24-Han threshold, and open Shadow DOM traversal in bootstrap.js & dom-extract.js.
// 2. Design Ledger 3-tier card UI (1-line scannable narrow cards, Hover Lift, Kinematic Morph,
//    Tier-3 Examples / AI Tutor drill-in tabs).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const bootstrapSrc = fs.readFileSync(new URL('../bootstrap.js', import.meta.url), 'utf8');
const backgroundSrc = fs.readFileSync(new URL('../background.js', import.meta.url), 'utf8');
const domExtractSrc = fs.readFileSync(new URL('../lib/dom-extract.js', import.meta.url), 'utf8');
const contentSrc = fs.readFileSync(new URL('../content.js', import.meta.url), 'utf8');
const panelCss = fs.readFileSync(new URL('../side_panel.css', import.meta.url), 'utf8');
const panelJs = fs.readFileSync(new URL('../side_panel.js', import.meta.url), 'utf8');

// 1. Background SPA URL-change startup check
assert.match(
  backgroundSrc,
  /change\.status === 'complete' \|\| change\.frozen === false \|\| typeof change\.url === 'string'/,
  'background tabs.onUpdated must trigger startup check on SPA change.url'
);

// 2. Bootstrap: visible-only password check, Shadow DOM Han count, 24-Han threshold
assert.match(bootstrapSrc, /hasVisiblePassword/, 'bootstrap must ignore hidden password inputs');
assert.match(bootstrapSrc, /countHanInRoot/, 'bootstrap must count Han inside open shadow roots');
assert.match(bootstrapSrc, /hanCount\(\) < 24/, 'bootstrap auto-start threshold lowered to 24 Han');

// Simulate bootstrap.js on a Reddit-like page:
// - Hidden login modal <input type="password" hidden>
// - Chinese post inside open shadowRoot (28 Han chars)
{
  const messages = [];
  const hiddenPwd = {
    closest: (sel) => (sel.includes('[hidden]') ? {} : null),
    getBoundingClientRect: () => ({ width: 0, height: 0 }),
  };
  const shadowHost = {
    dataset: {},
    shadowRoot: {
      textContent: '今天在红迪上看到一篇关于中文学习的讨论，大家聊得非常热闹。',
      querySelectorAll: () => [],
    },
  };
  const doc = {
    body: {
      innerText: 'Reddit Home Popular Search',
      querySelectorAll: () => [shadowHost],
    },
    documentElement: { append() {} },
    querySelectorAll: (sel) => (sel === 'input[type="password"]' ? [hiddenPwd] : []),
  };
  const win = {};
  win.top = win;
  const ctx = vm.createContext({
    window: win,
    document: doc,
    getComputedStyle: () => ({ display: 'none', visibility: 'hidden', opacity: '1' }),
    setTimeout: (fn) => { fn(); return 1; },
    chrome: {
      runtime: {
        sendMessage: async (m) => {
          messages.push(m);
          if (m.type === 'BOOTSTRAP_STATE') return { ok: true, state: 'allowed' };
          if (m.type === 'START_CONTENT') return { ok: true };
          return { ok: true };
        },
      },
    },
  });
  await vm.runInContext(bootstrapSrc, ctx);
  const boot = messages.find((m) => m.type === 'BOOTSTRAP_STATE');
  assert.ok(boot, 'bootstrap must reach BOOTSTRAP_STATE for shadow-DOM Chinese content');
  assert.equal(boot.password, false, 'hidden password input must NOT set password=true');
  assert.ok(messages.some((m) => m.type === 'START_CONTENT'), 'bootstrap must trigger START_CONTENT');
}

// 3. dom-extract.js & content.js Shadow DOM support
assert.match(domExtractSrc, /el\.shadowRoot && !el\.closest\?\.\(SKIP_SEL\)/, 'findBlocks traverses open shadow roots');
assert.match(contentSrc, /e\.composedPath\?\.\(\)\[0\] \|\| e\.target/, 'content.js uses composedPath for Shadow DOM token clicks/hovers');
assert.match(contentSrc, /if \(!candidates\.length && outer\.length && !preferred\.length && document\.body\)/, 'content.js falls back to document.body when empty article/main yields 0 candidates');

// 4. Design Ledger 3-tier card CSS & Tier-3 drill-in JS
assert.match(panelCss, /-webkit-line-clamp:\s*1/, 'Tier-1 narrow cards clamp gloss to 1 clean line');
assert.match(panelCss, /transform:\s*translateY\(-1px\)/, 'Tier-1 narrow cards include subtle Hover Lift');
assert.match(panelCss, /@keyframes card-morph-in/, 'Tier-2 expanded cards define Kinematic Morph entrance');
assert.match(panelCss, /\.card-drill-tabs\s*\{/, 'Tier-3 drill-in tab bar styled');
assert.match(panelCss, /\.offline-examples\[data-tab-inactive='true'\],\s*\.ai-box\[data-tab-inactive='true'\]\s*\{\s*display:\s*none/, 'inactive Tier-3 pane hidden cleanly');
assert.match(panelJs, /card-drill-tabs/, 'side_panel.js renders Tier-3 drill-in tabs');

console.log('PASS reddit-spa-and-card-tiers: SPA URL nav, Shadow DOM, hidden password, and 3-tier Kinematic card UI verified');
