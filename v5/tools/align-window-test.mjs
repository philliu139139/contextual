// Actual scheduler with a fake clock: all retries share the same sliding-window guard.
import assert from 'node:assert/strict';
import {harness} from './scheduler-test.mjs';
const h=harness({latency:1});await h.drain(Array.from({length:65},(_,i)=>h.enqueue('visible','中文段落',i)));
const starts=h.calls.map(c=>c.at),max60=Math.max(...starts.map(t=>starts.filter(u=>u>=t&&u<t+60000).length));assert.equal(starts.length,65);assert.ok(max60<=28);assert.equal(h.logs.length,0);
console.log(`PASS sliding window: starts=${starts.length}, max60s=${max60}, timing logs=${h.logs.length}`);
