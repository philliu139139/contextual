// Slow requests must respect the new eight-request ceiling and eventually drain.
import assert from 'node:assert/strict';
import {harness} from './scheduler-test.mjs';
const h=harness({latency:99000});await h.drain(Array.from({length:120},()=>h.enqueue()));
assert.equal(h.calls.length,120);assert.equal(h.maxFlight,8);for(const c of h.calls)assert.ok(h.calls.filter(d=>d.at>=c.at&&d.at<c.at+60000).length<=28);
console.log('PASS 99s latency: 120 requests drain, inflight=8, sliding window<=28');
