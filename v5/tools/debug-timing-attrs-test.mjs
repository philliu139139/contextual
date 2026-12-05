// data-* timing attrs from stampTiming must be gated by debugTiming (default OFF).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

import { extractBalanced } from './slice-helper.mjs';
const source = fs.readFileSync(new URL('../content.js', import.meta.url), 'utf8');
assert.match(source, /let debugTiming\s*=\s*false/, 'debugTiming defaults false');
assert.match(source, /if\s*\(\s*!debugTiming\s*\|\|\s*!host\s*\|\|\s*!m\s*\)\s*return/, 'stampTiming gated by debugTiming');
const stampFn = extractBalanced(source, /^[ \t]*const stampTiming\s*=/m);

const TIMING_KEYS = ['translatedAt', 'alignQueuedAt', 'alignStartedAt', 'alignedAt', 'alignQueueIndex'];

function runStamp(debugOn) {
  const host = { dataset: {} };
  const ctx = vm.createContext({ debugTiming: debugOn, host, m: {
    translatedAt: 1001,
    alignQueuedAt: 1002,
    alignStartedAt: 1003,
    alignedAt: 1004,
    alignQueueIndex: 7,
  }});
  vm.runInContext(stampFn + '\nstampTiming(host,m);', ctx);
  return { ...ctx.host.dataset };
}

const off = runStamp(false);
for (const k of TIMING_KEYS) {
  assert.equal(off[k], undefined, `flag OFF must not set dataset.${k}`);
}
assert.equal(Object.keys(off).length, 0, 'flag OFF: no timing keys on host.dataset');

const on = runStamp(true);
assert.equal(on.translatedAt, '1001');
assert.equal(on.alignQueuedAt, '1002');
assert.equal(on.alignStartedAt, '1003');
assert.equal(on.alignedAt, '1004');
assert.equal(on.alignQueueIndex, '7');

// Storage toggle updates the flag used by stampTiming in a content-like scope
const host2 = { dataset: {} };
let debugTiming = false;
const ctx2 = vm.createContext({
  debugTiming,
  chrome: {
    storage: {
      local: { get: async () => ({ debugTiming: false }) },
      onChanged: { addListener() {} },
    },
  },
  host: host2,
});
vm.runInContext(
  'let debugTiming=false;' + stampFn +
    ';stampTiming(host,{translatedAt:9});' +
    'const before=Object.keys(host.dataset).length;' +
    'debugTiming=true;' +
    'stampTiming(host,{translatedAt:9,alignedAt:10});' +
    'globalThis.__out={before,keys:Object.keys(host.dataset),translatedAt:host.dataset.translatedAt};',
  ctx2
);
assert.equal(ctx2.__out.before, 0);
assert.ok(ctx2.__out.keys.includes('translatedAt'));
assert.equal(ctx2.__out.translatedAt, '9');

console.log('PASS debug-timing-attrs: OFF writes nothing; ON writes translatedAt/align* attrs');
