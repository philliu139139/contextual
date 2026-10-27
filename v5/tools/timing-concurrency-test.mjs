import vm from 'node:vm';
import assert from 'node:assert/strict';
import {harness} from './scheduler-test.mjs';
const h=harness({latency:12000});await h.drain([h.enqueue()]);assert.equal(h.logs.length,0);h.changed(true);await h.drain([h.enqueue()]);
const [prefix,json]=h.logs[0],row=JSON.parse(json);assert.equal(prefix,'[zhext-timing]');assert.equal(row.tabId,1);assert.equal(row.queueWaitMs,0);assert.equal(row.requestMs,12000);assert.equal(row.batchSize,1);assert.equal(row.status,200);assert.equal(row.errorCode,'');assert.equal(row.activeRequests,0);assert.ok(row.alignLast60s>=1);assert.ok(!json.includes('paragraph'));
for(const mode of ['rate_limit','network']){const e=harness({latency:12000,mode,debug:true});await e.flush();await e.drain(Array.from({length:4},()=>e.enqueue('background').catch(error=>error)));const r=JSON.parse(e.logs.at(-1)[1]);assert.equal(r.requestMs,12000);assert.equal(r.errorCode,mode==='network'?'TypeError':'rate_limit');assert.equal(r.status,mode==='network'?0:429);assert.equal(r.batchSize,3);assert.equal(r.queueWaitMs,150);}
h.changed(false);await h.drain([h.enqueue()]);assert.equal(h.logs.length,1);
const releases=await Promise.all(Array.from({length:44},()=>vm.runInContext('acquire(7)',h.ctx)));let tabReady=false,globalReady=false;
const blockedTab=vm.runInContext('acquire(7)',h.ctx).then(r=>{tabReady=true;return r;});for(let i=0;i<4;i++)releases.push(await vm.runInContext('acquire(8)',h.ctx));const blockedGlobal=vm.runInContext('acquire(9)',h.ctx).then(r=>{globalReady=true;return r;});await h.flush();assert.equal(tabReady,false);assert.equal(globalReady,false);assert.equal(vm.runInContext('activeRequests',h.ctx),48);
releases.shift()();await h.tick();assert.equal(tabReady,true);assert.equal(globalReady,false);releases.push(await blockedTab);releases.shift()();await h.tick();releases.push(await blockedGlobal);for(const release of releases)release();assert.equal(vm.runInContext('activeRequests',h.ctx),0);
console.log('PASS timing: default off/live toggle, 200/429/network, scheduler wait, batchSize; admission caps: tab=44 global=48');
