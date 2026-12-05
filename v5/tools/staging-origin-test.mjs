import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';

const stagingOrigin = 'https://contextual-proxy-p1e-cal.adark7.workers.dev';
const prodOrigin = 'https://contextual-proxy.adark7.workers.dev';
const httpStaging = 'http://contextual-proxy-p1e-cal.adark7.workers.dev';
const otherWorkerOrigin = 'https://other-fake.adark7.workers.dev';
const dev127 = 'http://127.0.0.1:8787';
const devLocal = 'http://localhost:8787';

// 1. Verify manifest.json CSP
const manifestRaw = fs.readFileSync(new URL('../manifest.json', import.meta.url), 'utf8');
const manifest = JSON.parse(manifestRaw);
const csp = manifest.content_security_policy?.extension_pages || '';
const connectSrcMatch = csp.match(/connect-src\s+([^;]+)/);
assert.ok(connectSrcMatch, 'manifest CSP must have a connect-src directive');
const connectSrcTokens = connectSrcMatch[1].trim().split(/\s+/);
assert.ok(
  connectSrcTokens.includes(stagingOrigin),
  `manifest CSP connect-src must contain staging origin ${stagingOrigin}`
);
assert.ok(
  connectSrcTokens.includes(prodOrigin),
  `manifest CSP connect-src must contain prod origin ${prodOrigin}`
);
assert.ok(
  connectSrcTokens.includes(dev127),
  `manifest CSP connect-src must contain 127.0.0.1:8787`
);
assert.ok(
  connectSrcTokens.includes(devLocal),
  `manifest CSP connect-src must contain localhost:8787`
);
assert.ok(
  !connectSrcTokens.some(t => t.includes('*') && t.includes('workers.dev')),
  'manifest CSP connect-src must not use wildcard for workers.dev'
);

// 2. Verify v5/background.js proxyAllowed
const bgListeners = {}, bgSession = {};
const bgEvent = n => ({ addListener: f => { bgListeners[n] = f; } });
const bgChrome = {
  runtime: { getURL: p => 'chrome-extension://test/' + p, onMessage: bgEvent('message'), onInstalled: bgEvent('installed'), sendMessage: async () => {}, openOptionsPage: async () => {} },
  storage: { session: { get: async k => ({ [k]: bgSession[k] }), set: async v => Object.assign(bgSession, structuredClone(v)), remove: async k => delete bgSession[k] }, local: { get: async defaults => typeof defaults === 'object' ? defaults : {}, set: async () => {} } },
  action: { onClicked: bgEvent('action') },
  sidePanel: { setOptions: async () => {}, open: async () => {} },
  tabs: { onRemoved: bgEvent('removed'), onUpdated: bgEvent('updated'), query: async () => [], create: async () => {} },
  scripting: { executeScript: async () => {} }
};
const bgCtx = vm.createContext({
  chrome: bgChrome,
  importScripts: (...paths) => {
    for (const p of paths) vm.runInContext(fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8'), bgCtx);
  },
  crypto: webcrypto,
  URL,
  Intl,
  TextDecoder,
  console,
  setTimeout,
  clearTimeout,
  setInterval,
  clearInterval,
  AbortSignal,
  AbortController,
  fetch: async () => ({ ok: true, json: async () => ({}) })
});
vm.runInContext(fs.readFileSync(new URL('../background.js', import.meta.url), 'utf8'), bgCtx);
const proxyAllowed = vm.runInContext('proxyAllowed', bgCtx);
assert.equal(typeof proxyAllowed, 'function', 'proxyAllowed must be a function in background.js');

// background.js checks
assert.equal(proxyAllowed(new URL(stagingOrigin)), true, 'staging https origin accepted by background.js');
assert.equal(proxyAllowed(new URL(httpStaging)), false, 'http staging origin rejected by background.js');
assert.equal(proxyAllowed(new URL(otherWorkerOrigin)), false, 'other *.adark7.workers.dev host rejected by background.js');
assert.equal(proxyAllowed(new URL(prodOrigin)), true, 'prod origin accepted by background.js');
assert.equal(proxyAllowed(new URL(dev127)), true, 'http 127.0.0.1:8787 accepted by background.js');
assert.equal(proxyAllowed(new URL(devLocal)), true, 'http localhost:8787 accepted by background.js');

// 3. Verify v5/options.js valid()
const dummyEl = {
  addEventListener() {},
  setAttribute() {},
  removeAttribute() {},
  replaceChildren() {},
  append() {},
  focus() {},
  value: '',
  textContent: '',
  hidden: false,
  checked: false,
  disabled: false
};
const optDocument = {
  querySelector: () => dummyEl,
  createElement: () => dummyEl
};
const optChrome = {
  storage: {
    local: { get: async defs => defs, set: async () => {}, remove: async () => {} },
    session: { clear: async () => {} },
    onChanged: { addListener() {} }
  }
};
const optCtx = vm.createContext({ document: optDocument, chrome: optChrome, URL, console });
vm.runInContext(fs.readFileSync(new URL('../options.js', import.meta.url), 'utf8'), optCtx);
const valid = vm.runInContext('valid', optCtx);
assert.equal(typeof valid, 'function', 'valid must be a function in options.js');

// options.js checks
assert.equal(valid(stagingOrigin), true, 'staging https origin accepted by options.js');
assert.equal(valid(httpStaging), false, 'http staging origin rejected by options.js');
assert.equal(valid(otherWorkerOrigin), false, 'other *.adark7.workers.dev host rejected by options.js');
assert.equal(valid(prodOrigin), true, 'prod origin accepted by options.js');
assert.equal(valid(dev127), true, 'http 127.0.0.1:8787 accepted by options.js');
assert.equal(valid(devLocal), true, 'http localhost:8787 accepted by options.js');

// 4. Verify v5/background.js unsafe() fixture origin exemption
const acceptFixtureOrigin = vm.runInContext('ACCEPT_FIXTURE_ORIGIN', bgCtx);
assert.equal(acceptFixtureOrigin, 'https://localhost:8443', 'ACCEPT_FIXTURE_ORIGIN must be https://localhost:8443');
const unsafe = vm.runInContext('unsafe', bgCtx);
assert.equal(typeof unsafe, 'function', 'unsafe must be a function in background.js');

// https://localhost:8443/index.html -> allowed
assert.equal(unsafe('https://localhost:8443/index.html', false), '', 'https://localhost:8443/index.html allowed');
// https://localhost:8444/ -> still rejected
assert.equal(unsafe('https://localhost:8444/', false), 'Unavailable on this page', 'https://localhost:8444/ rejected');
// http://localhost:8443/ -> still rejected
assert.equal(unsafe('http://localhost:8443/', false), 'Unavailable on this page', 'http://localhost:8443/ rejected');
// https://127.0.0.1:8443/ -> still rejected
assert.equal(unsafe('https://127.0.0.1:8443/', false), 'Unavailable on this page', 'https://127.0.0.1:8443/ rejected');
// https://foo.local/ -> still rejected
assert.equal(unsafe('https://foo.local/', false), 'Unavailable on this page', 'https://foo.local/ rejected');
// normal https public page -> allowed
assert.equal(unsafe('https://zh.wikipedia.org/wiki/Test', false), '', 'normal https public page allowed');
assert.equal(unsafe('https://example.com/test.html', false), '', 'normal public domain allowed');

console.log('PASS staging-origin-test: all staging, prod, dev, fixture, and rejected origin assertions passed');
