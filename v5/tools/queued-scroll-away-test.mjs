// 4a gap: paragraph still queued for align (translate done, align not sent) when scrolled away.
// Back into view stays translate-only; a word click then starts exactly one align.
// Never returns (jump-cancel) → no align / deferred cleared / no stuck leak.
import assert from 'node:assert/strict';
import { sliceBetween, extractBalanced } from './slice-helper.mjs';
import fs from 'node:fs';
import vm from 'node:vm';
import { harness } from './scheduler-test.mjs';

const source = fs.readFileSync(new URL('../content.js', import.meta.url), 'utf8');

function node() {
  return {
    dataset: {}, style: {}, children: [], className: '', _text: '',
    append(...items) { this.children.push(...items); },
    replaceChildren(...items) { this._text = ''; this.children = items; },
    addEventListener() {},
    querySelector(s) { return this.children.find((n) => n.className === s.slice(1)) || null; },
    get textContent() {
      return this._text + this.children.map((n) => (typeof n === 'string' ? n : n.textContent)).join('');
    },
    set textContent(t) { this._text = t; this.children = []; },
  };
}

function setup() {
  const h = harness({ latency: 1000 });
  const requests = [], events = [], listeners = {}, observers = [];
  const host = { shadowRoot: node() };
  const status = node();
  status.className = 'status';
  host.shadowRoot.append(status);
  const el = {
    isConnected: true,
    top: 700,
    append() {},
    getBoundingClientRect() {
      return { top: this.top, bottom: this.top + 60, width: 500, height: 60 };
    },
  };
  Object.assign(h.ctx, { events });
  vm.runInContext(
    `settings=async()=>({proxyUrl:'http://127.0.0.1:8787',excludedHosts:[]});
     dictionary=async()=>({});persistDoc=async()=>{};docFor=async t=>docs.get(t);
     chrome.runtime.sendMessage=async()=>{};chrome.sidePanel={setOptions:async()=>{},open:async()=>{}};
     fetch=async(url,init)=>{
       const body=JSON.parse(init.body);
       events.push({path:new URL(url).pathname,body});
       if(String(url).endsWith('/translate'))return {ok:true,json:async()=>({translation:'Complete translation.'})};
       return {ok:true,json:async()=>({translation:'Complete translation.',links:[{t:'0',e:'Complete',span:[0,8]}],groups:[],partial:false})};
     };`,
    h.ctx
  );
  const sender = { tab: { id: 1 }, frameId: 0, url: 'https://fixture.test/article' };
  const ctx = vm.createContext({
    el,
    IntersectionObserver: class {
      constructor(callback, options) {
        this.callback = callback; this.options = options; this.targets = new Set(); observers.push(this);
      }
      observe(node) { this.targets.add(node); }
      unobserve(node) { this.targets.delete(node); }
    },
    docId: 'doc', stopped: false, innerHeight: 600, scrollY: 0,
    Date: class extends Date { static now() { return h.now; } },
    waiting: [], queued: new Set(), running: 0, runningBackground: 0,
    processed: new Set(), paragraphs: new Map(), partialRequests: new Map(),
    pendingHosts: new Map([[el, host]]), initialRetry: new Map(), pendingRetry: new Set(),
    retryWaits: new Map(), eventController: { signal: undefined },
   activeParagraphRequests: new Set(),
    crypto: { randomUUID: () => 'p' }, digest: async () => 'h',
    watched: new WeakSet(), watchedList: [], watchedCount: 0, owned: (n) => Boolean(n?.closest?.('[data-zhext-owned]')),
    eligible: (e) => !ctx.processed.has(e), ensureNearViewportQueued() {}, stampTiming() {},
    cleanText: () => ({ text: '这是需要翻译的中文正文段落。', nodes: [] }),
    excludedBlock: () => false,
    statusHost: (_, s) => { host.shadowRoot.querySelector('.status').textContent = s; return host; },
    recovered() {}, locate: () => null,
    document: {
      visibilityState: 'visible', querySelector: () => null,
      createElement: node, createTextNode: (t) => t,
      addEventListener: (type, f) => { listeners[type] = f; },
    },
    chrome: {
      runtime: {
        sendMessage: (m) => {
          if (m.type === 'PARAGRAPH_REQUEST') requests.push({ ...m });
          return h.send({ ...m }, sender);
        },
      },
    },
    setTimeout: h.ctx.setTimeout, clearTimeout: h.ctx.clearTimeout,
  });
  vm.runInContext(sliceBetween(source, /^[ \t]*const viewportRef\s*=/m, /^[ \t]*\/\/ Waiting keeps/m), ctx);
  ctx.ioRef = null;
  const ioStart = source.indexOf('new IntersectionObserver');
  const ioEnd = source.indexOf('for (const el of candidates)', ioStart);
  const ioExpr = source.slice(ioStart, ioEnd).replace(/;\s*$/, '').replace(/\}\s*$/, '');
  ctx.ioRef = vm.runInContext(ioExpr, ctx);
  h.ctx.chrome.tabs.sendMessage = async (_, m) => { ctx.partialRequests.get(m.paragraphId)?.receive(m); };
  vm.runInContext(
    sliceBetween(source, /^[ \t]*const workEl\s*=/m, /^[ \t]*const statusHost\s*=/m) + '\n' +
      extractBalanced(source, /^[ \t]*const inView\s*=/m) + '\n' +
      sliceBetween(source, /^[ \t]*const pendingPromotions\s*=/m, /^[ \t]*const watched\s*=/m) + '\n' +
      sliceBetween(source, /^[ \t]*async function requestParagraph\(/m, /^[ \t]*async function digest\(/m),
    ctx
  );
  const enter = () => {
    for (const observer of observers) {
      if (observer.targets.has(el)) {
        observer.callback([{ target: el, isIntersecting: true, intersectionRect: { width: 500, height: 60 } }]);
      }
    }
  };
  return {
    ...h, content: ctx, el, host, requests, events, listeners, observers, enter,
    note: () => host.shadowRoot.querySelector('.status').textContent,
    translation: () => host.shadowRoot.querySelector('.translation')?.textContent,
    aligns: () => events.filter((e) => e.path === '/v1/align'),
    translates: () => events.filter((e) => e.path === '/v1/translate'),
    start: () => {
      for (const observer of observers) observer.observe(el);
      vm.runInContext('waiting.push(el);queued.add(el);drain()', ctx);
    },
  };
}

let failures = 0;
async function test(name, fn) {
  try { await fn(); console.log('PASS ' + name); }
  catch (e) { failures++; console.error('FAIL ' + name + ': ' + (e.stack || e)); }
}

await test('translated paragraph scroll away/back stays unaligned until click', async () => {
  const h = setup();
  h.start();
  await h.advance(2000);
  assert.ok(h.translates().length >= 1, 'translate started');
  assert.equal(h.aligns().length, 0, 'align not yet sent');
  assert.equal(h.translation(), 'Complete translation.');
  assert.equal(h.note(), '');
  assert.equal(vm.runInContext('partialRequests.size', h.content), 1, 'aligned listener remains available after translate');
  assert.equal(vm.runInContext('deferredParagraphs.size', h.ctx), 1);

  // Scroll away while still queued for align
  h.el.top = -200;
  h.listeners.scroll?.();
  await h.advance(300);
  assert.equal(h.aligns().length, 0);

  // Return and viewport promotion stay translate-only until the user clicks.
  h.el.top = 100;
  h.enter();
  h.enter();
  vm.runInContext('promotePending();drain()', h.content);
  await h.advance(2000);
  h.enter();
  await h.flush();

  assert.equal(h.aligns().length, 0, 'return/promote must not start align');
  await h.send({type:'WORD_CLICK',docId:'doc',paragraphId:'p',token:{w:'这',i:0}},{tab:{id:1},frameId:0,url:'https://fixture.test/article'});
  await h.advance(2000);
  assert.equal(h.aligns().length, 1, 'exactly one /v1/align after click');
  assert.notEqual(h.note(), '还没好');
  await h.advance(2000);
  assert.equal(h.aligns().length, 1, 'no duplicate align');
});

await test('queued for align, scroll away + cancel, never returns → no align / no deferred leak', async () => {
  const h = setup();
  h.start();
  await h.advance(2000);
  assert.equal(h.note(), '');
  assert.equal(h.aligns().length, 0);
  h.el.top = -400;
  h.listeners.scroll?.();
  await h.send({ type: 'PREFETCH_CANCEL', docId: 'doc' });
  await h.flush();
  await h.advance(5000);
  assert.equal(h.aligns().length, 0, 'never-return must not dispatch align');
  assert.equal(vm.runInContext('deferredParagraphs.size', h.ctx), 0, 'deferred cleared on cancel');
});

if (failures) process.exitCode = 1;
else console.log('PASS queued-scroll-away: return→zero align until click; never-return→no leak');
