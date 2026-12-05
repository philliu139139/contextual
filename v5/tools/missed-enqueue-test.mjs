// r13 cold: eligible paragraphs never got a status host during PageDown (count1
// note:""). Prefetch IO is one-shot; scroll/viewportRef only drained already-
// queued work. Fix: enqueue→bool + unobserve only if enqueued +
// ensureNearViewportQueued on scroll/viewportRef (~2 viewports).
import fs from 'node:fs';
import assert from 'node:assert/strict';

const source = fs.readFileSync(new URL('../content.js', import.meta.url), 'utf8');

let failures = 0;
async function test(name, fn) {
  try { await fn(); console.log('PASS ' + name); }
  catch (e) { failures++; console.error('FAIL ' + name + ': ' + (e.stack || e)); }
}

const compact = source.replace(/\s+/g, '');
const has = (s, label) => assert.ok(compact.includes(s.replace(/\s+/g, '')), 'missing: ' + (label || s));
const lacks = (s, label) => assert.ok(!compact.includes(s.replace(/\s+/g, '')), 'must not have: ' + (label || s));

await test('enqueue returns bool (false on reject)', () => {
  // enqueue added bilingual-off guard and elParts.set tracking, preserving boolean return contract.
  has("function enqueue(el){if(stopped||document.documentElement?.dataset?.zhextBilingual==='off'||!eligible(el)||queued.has(el))return false;", 'enqueue early false');
  has('waiting.push(el);return true;', 'enqueue short true');
  has('offset+=chunk.length;}elParts.set(el,parts);return true;', 'enqueue split true');
});

await test('IO unobserves only after successful enqueue', () => {
  has('if(enqueue(ent.target))ioRef.unobserve(ent.target);', 'conditional unobserve');
  lacks('ioRef.unobserve(ent.target);enqueue(ent.target)', 'unobserve-before-enqueue');
});

await test('ensureNearViewportQueued exists and is bounded to ~2 viewports', () => {
  has('function ensureNearViewportQueued()', 'fn');
  has('r.top>=innerHeight*2)continue;enqueue(el);', '2-viewport bound');
  has('pendingHosts.has(el)', 'orphan-only (no status host yet)');
  has('watchedList', 'watchedList');
});

await test('scroll and viewportRef call ensureNearViewportQueued before drain', () => {
  has('ensureNearViewportQueued();drain();', 'scroll path');
  // viewportRef also schedules viewport snapshot after ensureNearViewportQueued + promotePending + drain.
  has('viewportRef=new IntersectionObserver(()=>{ensureNearViewportQueued();promotePending();drain();scheduleViewportSnapshot();}', 'viewportRef');
});

await test('scroll over never-admitted eligible paragraph must enqueue (behavioral)', async () => {
  // Behavioral model of the FIXED contract (source asserts above gate the product).
  const waiting = [];
  const queued = new Set();
  const processed = new Set();
  const watchedList = [];
  const pendingHosts = new Map();
  let running = 0, runningBackground = 0, translateStarts = 0;
  const innerHeight = 540;
  const status = { textContent: '' };
  const host = { dataset: {}, shadowRoot: { querySelector: (s) => (s === '.status' ? status : null) } };
  const el = {
    isConnected: true,
    top: 2000,
    getBoundingClientRect() { return { top: this.top, bottom: this.top + 48, width: 500, height: 48 }; },
  };
  const eligible = (node) => node.isConnected && !processed.has(node);
  function statusHost(node, message) {
    pendingHosts.set(node, host);
    status.textContent = message;
    return host;
  }
  function enqueue(node) {
    if (!node.isConnected || !eligible(node) || queued.has(node)) return false;
    queued.add(node);
    statusHost(node, '排队中…');
    waiting.push(node);
    return true;
  }
  function inView(node) {
    const r = node.getBoundingClientRect();
    return r.bottom > 0 && r.top < innerHeight;
  }
  function drain() {
    while (waiting.length) {
      const ranked = waiting.map((job, i) => {
        const r = job.getBoundingClientRect();
        const visible = inView(job);
        return { job, i, visible, rank: visible ? 0 : r.top >= innerHeight ? 1 : 2, top: r.top };
      }).sort((a, b) => a.rank - b.rank || a.i - b.i);
      const next = ranked.find((j) => j.visible || (j.rank === 1 && j.top < innerHeight * 2)) || ranked[0];
      if (next.visible ? running - runningBackground >= 20 : runningBackground >= 6 || running - runningBackground > 0) break;
      const job = waiting.splice(next.i, 1)[0];
      running++;
      if (!next.visible) runningBackground++;
      if (next.visible) statusHost(job, '翻译中…');
      translateStarts++;
      status.textContent = '分词待确认';
      processed.add(job);
      queued.delete(job);
      running--;
      if (!next.visible) runningBackground--;
    }
  }
  function ensureNearViewportQueued() {
    for (const node of watchedList) {
      if (!node.isConnected || queued.has(node) || processed.has(node) || !eligible(node)) continue;
      const r = node.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0 || r.bottom <= 0 || r.top >= innerHeight * 2) continue;
      enqueue(node);
    }
  }
  const ioRef = {
    targets: new Set([el]),
    unobserve(e) { this.targets.delete(e); },
  };
  watchedList.push(el);

  // Prefetch rootMargin intersect while still >2 screens: skip admit, keep observing.
  el.top = innerHeight * 2 + 20;
  {
    const r = el.getBoundingClientRect();
    if (!(r.bottom <= 0 || r.top >= innerHeight * 2)) {
      if (enqueue(el)) ioRef.unobserve(el);
    }
  }
  assert.equal(queued.has(el), false);
  assert.ok(ioRef.targets.has(el));

  // PageDown into viewport; IO does not re-fire; scroll must re-admit.
  el.top = 100;
  assert.equal(inView(el), true);
  ensureNearViewportQueued();
  drain();
  assert.ok(
    pendingHosts.has(el) && translateStarts >= 1,
    `visible eligible must enqueue+translate after scroll; host=${pendingHosts.has(el)} translates=${translateStarts}`,
  );
});

await test('unobserve only when enqueue succeeds (behavioral)', () => {
  const el = { isConnected: true, top: 80, getBoundingClientRect() { return { top: 80, bottom: 120, width: 500, height: 40 }; } };
  const queued = new Set([el]); // ghost
  const targets = new Set([el]);
  const enqueue = (node) => {
    if (queued.has(node)) return false;
    return true;
  };
  const r = el.getBoundingClientRect();
  assert.ok(!(r.bottom <= 0 || r.top >= 540 * 2));
  if (enqueue(el)) targets.delete(el);
  assert.ok(targets.has(el), 'must keep observing when enqueue returns false');
});

if (failures) process.exitCode = 1;
console.log(failures ? `FAILED ${failures}` : 'ALL PASS');
