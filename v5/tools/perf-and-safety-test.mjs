import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';

// 1. Verify background.js uses a single ref-counted keep-alive interval across concurrent requests
let intervalStarts = 0;
let intervalClears = 0;
let nextId = 1;
const activeIntervals = new Set();

const bgEvent = () => ({ addListener() {} });
const bgChrome = {
  runtime: {
    getURL: (p) => 'chrome-extension://test/' + p,
    getPlatformInfo: async () => ({ os: 'mac' }),
    onMessage: bgEvent(),
    onInstalled: bgEvent(),
    sendMessage: async () => {},
    openOptionsPage: async () => {},
  },
  storage: {
    session: { get: async () => ({}), set: async () => {}, remove: async () => {} },
    local: { get: async (d) => (typeof d === 'object' ? d : {}), set: async () => {} },
    onChanged: bgEvent(),
  },
  action: { onClicked: bgEvent() },
  sidePanel: { setOptions: async () => {}, open: async () => {} },
  tabs: { onRemoved: bgEvent(), onUpdated: bgEvent(), onActivated: bgEvent(), query: async () => [], create: async () => {} },
  scripting: { executeScript: async () => {} },
};

const bgCtx = vm.createContext({
  chrome: bgChrome,
  importScripts: (...paths) => {
    for (const p of paths) {
      vm.runInContext(fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8'), bgCtx);
    }
  },
  crypto: webcrypto,
  URL,
  Intl,
  TextDecoder,
  console,
  setTimeout,
  clearTimeout,
  setInterval: () => {
    intervalStarts++;
    const id = nextId++;
    activeIntervals.add(id);
    return id;
  },
  clearInterval: (id) => {
    if (activeIntervals.delete(id)) intervalClears++;
  },
  AbortSignal,
  AbortController,
  fetch: async () => ({ ok: true, json: async () => ({}) }),
});

vm.runInContext(fs.readFileSync(new URL('../background.js', import.meta.url), 'utf8'), bgCtx);
const acquireKeepAlive = vm.runInContext('acquireKeepAlive', bgCtx);
assert.equal(typeof acquireKeepAlive, 'function');

const releases = Array.from({ length: 10 }, () => acquireKeepAlive());
assert.equal(intervalStarts, 1, '10 concurrent requests must share 1 keep-alive interval');
assert.equal(activeIntervals.size, 1);

for (let i = 0; i < 9; i++) releases[i]();
assert.equal(activeIntervals.size, 1, 'interval stays alive while 1 request remains');
releases[9]();
assert.equal(activeIntervals.size, 0, 'interval clears once all requests finish');
assert.equal(intervalClears, 1);

// 2. Verify welcome.html onboarding matches explicit side-panel entry (floating ball / toolbar)
const welcome = fs.readFileSync(new URL('../welcome.html', import.meta.url), 'utf8');
assert.ok(!welcome.includes('右侧会打开词卡面板'), 'welcome.html must not claim word click auto-opens side panel');
assert.ok(
  welcome.includes('floating button') && welcome.includes('toolbar icon'),
  'welcome.html must mention floating button and toolbar icon'
);

console.log('PASS perf-and-safety-test: singleton keep-alive and welcome onboarding verified');
