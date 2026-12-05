import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';
import { test } from 'node:test';

const source = fs.readFileSync(new URL('../content/ball.js', import.meta.url), 'utf8');
const background = fs.readFileSync(new URL('../background.js', import.meta.url), 'utf8');
const flush = async () => { for (let count = 0; count < 30; count++) await Promise.resolve(); };
function storage(initial = {}) {
  const values = { ...initial };
  return { values, get: async keys => typeof keys === 'string' ? { [keys]: values[keys] } : { ...keys, ...values }, set: async updates => Object.assign(values, updates), remove: async keys => { for (const key of [keys].flat()) delete values[key]; } };
}
function worker(local = storage(), session = storage()) {
  const listeners = {}, opens = [], options = [], injections = [], messages = [], menus = [];
  const event = name => ({ addListener: callback => { listeners[name] = callback; } });
  const chrome = {
    runtime: { getURL: path => `chrome-extension://test/${path}`, onMessage: event('message'), onInstalled: event('install'), sendMessage: async message => messages.push(message) },
    storage: { local, session }, action: { onClicked: event('action') },
    sidePanel: { setOptions: async spec => options.push(spec), open: async spec => opens.push(spec) },
    contextMenus: { create: spec => menus.push(spec), update: async (id, spec) => menus.push({ id, ...spec }), onClicked: event('menu') },
    tabs: { query: async () => [{ id: 7, url: 'https://fixture.test/article' }], sendMessage: async (tabId, message) => messages.push({ tabId, ...message }), onRemoved: event('removed'), onUpdated: event('updated'), onActivated: event('activated') },
    scripting: { executeScript: async spec => { injections.push(spec); return []; } }
  };
  const context = vm.createContext({ chrome, importScripts(...paths) { for (const p of paths) vm.runInContext(fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8'), context); }, crypto: webcrypto, URL, Intl, console, setTimeout() {}, clearTimeout() {}, setInterval() {}, clearInterval() {}, AbortController, AbortSignal, fetch: async () => ({ json: async () => ({}) }) });
  vm.runInContext(background, context);
  const sender = { tab: { id: 7 }, frameId: 0, url: 'https://fixture.test/article' };
  const send = (message, from = sender) => new Promise(resolve => listeners.message(message, from, resolve));
  return { chrome, listeners, opens, options, injections, messages, menus, local, session, send, sender };
}

class Element {
  constructor(tag = 'div') {
    this.tagName = tag.toUpperCase(); this.children = []; this.attributes = {}; this.dataset = {}; this.listeners = {};
    this.style = { setProperty(name, value) { this[name] = value; }, removeProperty(name) { delete this[name]; } };
    this.classList = { contains: name => this.className?.split(' ').includes(name) || false, add: (...names) => { this.className = [...new Set([...(this.className || '').split(' ').filter(Boolean), ...names])].join(' '); }, remove: (...names) => { this.className = (this.className || '').split(' ').filter(name => !names.includes(name)).join(' '); }, toggle: (name, force) => { const enabled = force ?? !this.classList.contains(name); this.classList[enabled ? 'add' : 'remove'](name); return enabled; } };
  }
  append(...nodes) { for (const node of nodes) { node.parentElement = this; this.children.push(node); } }
  appendChild(node) { this.append(node); return node; }
  replaceChildren(...nodes) { this.children = []; this.append(...nodes); }
  attachShadow() { this.shadowRoot = new Element('shadow'); this.shadowRoot.host = this; return this.shadowRoot; }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  getAttribute(name) { return this.attributes[name] ?? null; }
  removeAttribute(name) { delete this.attributes[name]; }
  addEventListener(name, callback) { (this.listeners[name] ||= []).push(callback); }
  removeEventListener(name, callback) { this.listeners[name] = (this.listeners[name] || []).filter(listener => listener !== callback); }
  dispatch(name, data = {}) { const event = { target: this, type: name, preventDefault() {}, stopPropagation() {}, composedPath: () => [this], ...data }; for (const callback of this.listeners[name] || []) callback(event); return event; }
  click() { this.dispatch('click', { detail: 0 }); }
  focus() { let root = this; while (root.parentElement) root = root.parentElement; root.activeElement = this; this.dispatch('focus'); }
  contains(node) { return node === this || this.children.some(child => child.contains(node)); }
  matches(selector) { if (selector.startsWith('#')) return this.id === selector.slice(1); if (selector.startsWith('.')) return this.classList.contains(selector.slice(1)); const attr = selector.match(/^\[([^=\]]+)(?:="?([^"\]]+)"?)?\]$/); if (attr) return attr[2] ? this.attributes[attr[1]] === attr[2] : attr[1] in this.attributes; return this.tagName.toLowerCase() === selector; }
  closest(selector) { return this.matches(selector) ? this : this.parentElement?.closest(selector); }
  querySelectorAll(selector) { return this.children.flatMap(child => [...(child.matches(selector) ? [child] : []), ...child.querySelectorAll(selector)]); }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  remove() { if (this.parentElement) this.parentElement.children = this.parentElement.children.filter(child => child !== this); this.parentElement = null; }
  get isConnected() { return Boolean(this.parentElement); }
  getBoundingClientRect() { return { left: 300, top: 300, right: 500, bottom: 500, width: 200, height: 200 }; }
  setPointerCapture() {}
  releasePointerCapture() {}
  animate() { return { cancel() {} }; }
}
async function page(initial = {}) {
  const document = new Element('document'); document.documentElement = new Element('html'); document.append(document.documentElement);
  document.createElement = tag => new Element(tag); document.createElementNS = (namespace, tag) => new Element(tag);
  const window = new Element('window'); window.top = window; window.innerHeight = 800; window.innerWidth = 1200;
  const sent = [], changes = [], runtime = []; let now = 0, sequence = 0;
  const timers = new Map(); const local = storage(initial);
  const chrome = { storage: { local, onChanged: { addListener: listener => changes.push(listener), removeListener() {} } }, runtime: { onMessage: { addListener: listener => runtime.push(listener), removeListener() {} }, sendMessage(message) { sent.push(message); if (message.type === 'BALL_STATE') return Promise.resolve({ ok: true, hidden: false, ...initial }); return Promise.resolve({ ok: true, hidden: message.hidden ?? false }); } } };
  const context = vm.createContext({ window, document, chrome, location: { hostname: 'fixture.test', href: 'https://fixture.test/article' }, innerHeight: 800, innerWidth: 1200, console, matchMedia: () => ({ matches: true, addEventListener() {} }), navigator: {}, performance: { now: () => now }, getComputedStyle: node => ({ transform: node.style.transform || 'none', opacity: node.style.opacity || '0' }), setTimeout: (callback, delay = 0) => { timers.set(++sequence, { at: now + delay, callback }); return sequence; }, clearTimeout: id => timers.delete(id), requestAnimationFrame: callback => { timers.set(++sequence, { at: now + 16, callback: () => callback(now) }); return sequence; }, cancelAnimationFrame: id => timers.delete(id), AbortController });
  await vm.runInContext(source, context); await flush();
  const advance = async delay => { const end = now + delay; while (true) { const next = [...timers].sort((left, right) => left[1].at - right[1].at).find(([, timer]) => timer.at <= end); if (!next) break; now = next[1].at; timers.delete(next[0]); next[1].callback(); await flush(); } now = end; };
  return { window, document, chrome, sent, changes, runtime, local, advance, shadow: document.querySelector('#zhext-ball-root')?.shadowRoot };
}

test('webpage WORD_CLICK opens side panel synchronously and persists lastWord; panel WORD_CLICK does not reopen', async () => {
  const state = worker(storage(), storage({ 'doc:7': { docId: 'doc', paragraphs: { paragraph: { paragraph: '茶', translation: 'Tea', tokens: [], lexicon: {} } } } }));
  const pending = state.send({ type: 'WORD_CLICK', docId: 'doc', paragraphId: 'paragraph', token: { w: '茶', i: 0 } });
  assert.equal(state.opens.length, 1); assert.equal(state.options.length, 1);
  assert.equal((await pending).ok, true);
  assert.equal(state.session.values['doc:7'].lastWord.word, '茶');
  // Click originating from side panel (no sender.tab) must not re-open/re-path side panel
  assert.equal((await state.send({ type: 'WORD_CLICK', tabId: 7, docId: 'doc', paragraphId: 'paragraph', token: { w: '茶', i: 0 } }, { url: 'chrome-extension://test/side_panel.html?tabId=7' })).ok, true);
  assert.equal(state.opens.length, 1); assert.equal(state.options.length, 1);
});
test('explicit panel request opens synchronously; START_CONTENT only injects', async () => {
  const state = worker();
  for (const view of ['wordbook', 'ai', 'settings']) {
    const reply = state.send({ type: 'OPEN_SIDE_PANEL', view });
    assert.equal(state.opens.length, state.options.length);
    assert.match(state.options.at(-1).path, new RegExp(`view=${view}`));
    assert.equal((await reply).ok, true);
  }
  const before = state.opens.length; await state.send({ type: 'START_CONTENT' });
  assert.equal(state.opens.length, before);
  assert.ok(state.injections.some(spec => spec.files.includes('content/ball.js')));
  assert.ok(state.injections.some(spec => spec.files.includes('content.js')));
  assert.equal((await state.send({ type: 'OPEN_SIDE_PANEL', view: 'bad' })).ok, false);
  assert.equal((await state.send({ type: 'OPEN_SIDE_PANEL', view: 'ai' }, { ...state.sender, frameId: 1 })).ok, false);
});
test('hidden scopes are independent of translation exclusions and persist across worker restart', async () => {
  const state = worker(storage({ excludedHosts: ['private.test'] }));
  await state.send({ type: 'BALL_VISIBILITY', scope: 'session', hidden: true });
  assert.equal((await state.send({ type: 'BALL_STATE' })).hidden, true);
  assert.equal((await state.send({ type: 'BALL_STATE' }, { ...state.sender, tab: { id: 8 } })).hidden, false);
  const restarted = worker(state.local, state.session);
  assert.equal((await restarted.send({ type: 'BALL_STATE' })).hidden, true);
  await state.send({ type: 'BALL_VISIBILITY', scope: 'site', hidden: true });
  assert.deepEqual(state.local.values.excludedHosts, ['private.test']);
  assert.equal((await state.send({ type: 'BALL_STATE' }, { ...state.sender, tab: { id: 8 } })).hidden, true);
  await state.send({ type: 'BALL_VISIBILITY', scope: 'global', hidden: true });
  state.listeners.menu({ menuItemId: 'zhext-show-ball' }, { id: 7, url: state.sender.url }); await flush();
  assert.equal((await state.send({ type: 'BALL_STATE' })).hidden, false);
  assert.ok(state.messages.some(message => message.type === 'SHOW_BALL'));
});
test('ball native click cancels pending hover, updates bilingual state, and never opens a panel', async () => {
  const state = await page(); const ball = state.shadow.querySelector('#ball');
  ball.dispatch('pointerenter', { pointerType: 'mouse' }); await state.advance(299); ball.click(); await state.advance(500);
  assert.equal(ball.getAttribute('aria-pressed'), 'false'); assert.equal(ball.getAttribute('aria-expanded'), 'false');
  assert.equal(state.document.documentElement.dataset.zhextBilingual, 'off');
  assert.equal(state.sent.filter(message => message.type === 'OPEN_SIDE_PANEL').length, 0);
  ball.dispatch('pointerleave', { pointerType: 'mouse' }); ball.dispatch('pointerenter', { pointerType: 'mouse' }); await state.advance(300);
  assert.equal(ball.getAttribute('aria-expanded'), 'true'); ball.click(); assert.equal(ball.getAttribute('aria-expanded'), 'true');
});
test('keyboard selects submenu actions synchronously and hide has an eight-second undo toast', async () => {
  const state = await page(); const ball = state.shadow.querySelector('#ball');
  ball.dispatch('keydown', { key: 'F10', shiftKey: true });
  assert.equal(state.shadow.activeElement.dataset.view, 'wordbook');
  const wordbook = state.shadow.activeElement; wordbook.click();
  assert.equal(state.sent.at(-1).view, 'wordbook');
  state.shadow.querySelector('#hide').click();
  assert.equal(state.shadow.querySelectorAll('.menu-item').filter(item => !item.hidden).length >= 3, true);
  state.shadow.querySelector('#submenu').querySelector('button').click(); await flush();
  assert.equal(state.shadow.querySelector('#controls').hidden, true);
  assert.equal(state.shadow.querySelector('#toast').hidden, false); await state.advance(7999);
  assert.equal(state.shadow.querySelector('#toast').hidden, false);
  state.shadow.querySelector('#undo').click(); await flush();
  assert.equal(state.shadow.querySelector('#controls').hidden, false);
});
test('touch long press, drag threshold, pointer cancellation and reinjection are safe', async () => {
  const state = await page(); const ball = state.shadow.querySelector('#ball');
  const pointer = { pointerId: 1, pointerType: 'touch', button: 0, clientX: 1170, clientY: 400 };
  ball.dispatch('pointerdown', pointer); await state.advance(500); ball.dispatch('pointerup', pointer); ball.dispatch('click', { detail: 1 });
  assert.equal(ball.getAttribute('aria-expanded'), 'true'); assert.equal(ball.getAttribute('aria-pressed'), 'true');
  ball.dispatch('pointerdown', pointer); ball.dispatch('pointermove', { ...pointer, clientY: 406 }); ball.dispatch('pointerup', { ...pointer, clientY: 406 }); ball.dispatch('click', { detail: 1 });
  assert.equal(ball.getAttribute('aria-expanded'), 'false'); assert.equal(ball.getAttribute('aria-pressed'), 'true');
  ball.dispatch('pointerdown', pointer); ball.dispatch('pointercancel', pointer); await state.advance(600);
  assert.equal(ball.getAttribute('aria-expanded'), 'false');
  state.window.__zhextBall.close(); assert.equal(state.document.querySelectorAll('#zhext-ball-root').length, 1);
});
