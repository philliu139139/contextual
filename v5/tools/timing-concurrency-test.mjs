import vm from 'node:vm';
import fs from 'node:fs';
import assert from 'node:assert/strict';
let now=100000,changed,mode='ok';const logs=[],timers=[];
const event={addListener(){}};
const chrome={runtime:{onMessage:event,onInstalled:event},storage:{onChanged:{addListener:f=>changed=f},local:{get:async()=>({debugTiming:false,installId:'test'})}},action:{onClicked:event},tabs:{onRemoved:event,onUpdated:event}};
const ctx=vm.createContext({chrome,importScripts(){},URL,Date:class extends Date{static now(){return now}},crypto:{randomUUID:()=>''},AbortSignal,console:{log:(...a)=>logs.push(a)},setTimeout:(f,ms)=>timers.push({f,at:now+ms}),fetch:async()=>{now+=12000;if(mode==='network')throw new TypeError('mock offline');return {ok:mode==='ok',status:mode==='ok'?200:429,headers:{get:()=>null},json:async()=>mode==='ok'?{}:{code:'rate_limit'}}}});
vm.runInContext(fs.readFileSync(new URL('../background.js',import.meta.url),'utf8'),ctx);
await Promise.resolve();
const call=()=>vm.runInContext("proxy('/v1/align',{}, {proxyUrl:'http://127.0.0.1:8787'},{tabId:7,acquireMs:300})",ctx);
await call();assert.equal(logs.length,0);
changed({debugTiming:{newValue:true}},'local');await call();
mode='rate_limit';await assert.rejects(call(),{code:'rate_limit'});
mode='network';await assert.rejects(call(),{name:'TypeError'});
assert.equal(logs.length,3);
for(const [i,[prefix,json]]of logs.entries()){const row=JSON.parse(json);assert.equal(prefix,'[zhext-timing]');assert.equal(row.tabId,7);assert.equal(row.queueWaitMs,300);assert.equal(row.requestMs,12000);assert.equal(row.status,[200,429,0][i]);assert.equal(row.errorCode,['','rate_limit','TypeError'][i]);assert.ok(row.alignLast60s>=1);assert.equal(row.activeRequests,0);assert.ok(!json.includes('paragraph'));}
changed({debugTiming:{newValue:false}},'local');mode='ok';await call();assert.equal(logs.length,3);
// Real acquire: a forty-fifth job in one tab must wait, and other tabs can use the remaining four global slots.
const releases=await Promise.all(Array.from({length:44},()=>vm.runInContext('acquire(7)',ctx)));
let tabReady=false,globalReady=false;const blockedTab=vm.runInContext('acquire(7)',ctx).then(r=>{tabReady=true;return r});
for(let i=0;i<4;i++)releases.push(await vm.runInContext('acquire(8)',ctx));
const blockedGlobal=vm.runInContext('acquire(9)',ctx).then(r=>{globalReady=true;return r});await Promise.resolve();assert.equal(tabReady,false);assert.equal(globalReady,false);assert.equal(vm.runInContext('activeRequests',ctx),48);
releases.shift()();now+=40;for(const t of timers.splice(0))t.f();for(let i=0;i<10;i++)await Promise.resolve();assert.equal(tabReady,true);assert.equal(globalReady,false);releases.push(await blockedTab);
releases.shift()();now+=40;for(const t of timers.splice(0))t.f();releases.push(await blockedGlobal);for(const release of releases)release();assert.equal(vm.runInContext('activeRequests',ctx),0);
console.log('PASS timing: default off, live toggle, 200/429/network error, acquire wait, latency, no paragraph; concurrency: tab=44 global=48, release drains waiters');
