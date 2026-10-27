// Exercise the actual proxy with a fake clock; bypass ordinary pacing to test the independent window guard.
import vm from 'node:vm';
import fs from 'node:fs';
import assert from 'node:assert/strict';
let now=100000;const timers=[],starts=[],logs=[];
const event={addListener(){}};
const chrome={runtime:{getURL:p=>p,onMessage:event,onInstalled:event},storage:{local:{get:async()=>({installId:'test'}),set:async()=>{}},session:{get:async()=>({}),set:async()=>{}}},action:{onClicked:event},tabs:{onRemoved:event,onUpdated:event}};
const ctx=vm.createContext({chrome,importScripts(){},URL,Date:class extends Date{static now(){return now}},crypto:{randomUUID:()=>''},AbortSignal,console:{log:(...args)=>logs.push(args)},setTimeout:(f,ms)=>timers.push({at:now+ms,f}),fetch:async()=>{starts.push(now);vm.runInContext('nextParagraphAt=0',ctx);return {ok:true,status:200,json:async()=>({})}}});
vm.runInContext(fs.readFileSync(new URL('../background.js',import.meta.url),'utf8'),ctx);
// 429/partial/manual retries all call this same proxy entry point, across tabs.
const jobs=Array.from({length:65},(_,tabId)=>vm.runInContext(`proxy('/v1/align',{}, {proxyUrl:'http://127.0.0.1:8787'}, {tabId:${tabId},acquireMs:0})`,ctx));
let done=false;Promise.all(jobs).then(()=>done=true);
for(let tick=0;!done&&tick<2000;tick++){
 for(let i=0;i<20;i++)await Promise.resolve();
 // Simulate pacing state being reset: the sliding window must still protect every start.
 vm.runInContext('nextParagraphAt=0',ctx);
 if(timers.length){now=Math.min(...timers.map(t=>t.at));const due=timers.filter(t=>t.at<=now);for(const t of due)timers.splice(timers.indexOf(t),1);for(const t of due)t.f();}
}
assert.equal(done,true,'all requests eventually drain');assert.equal(starts.length,65);
const max60=Math.max(...starts.map(t=>starts.filter(u=>u>=t&&u<t+60000).length));assert.ok(max60<=28,`window exceeded: ${max60}`);assert.equal(logs.length,0,'disabled timing produces no logs');
console.log(`PASS independent sliding window: starts=${starts.length}, max60s=${max60}, timing logs=${logs.length}`);
