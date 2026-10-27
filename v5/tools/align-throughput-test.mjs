// Capacity must sustain ~25 align starts/minute even near the existing 100s timeout.
import vm from 'node:vm';
import fs from 'node:fs';
import assert from 'node:assert/strict';
let now=100000;const epoch=now,timers=[],starts=[];
const event={addListener(){}};
const chrome={runtime:{onMessage:event,onInstalled:event},storage:{local:{get:async()=>({installId:'test'})}},action:{onClicked:event},tabs:{onRemoved:event,onUpdated:event}};
const ctx=vm.createContext({chrome,importScripts(){},URL,Date:class extends Date{static now(){return now}},crypto:{randomUUID:()=>''},AbortSignal,console,setTimeout:(f,ms)=>timers.push({at:now+ms,f}),fetch:()=>{starts.push(now-epoch);return new Promise(resolve=>timers.push({at:now+99000,f:()=>resolve({ok:true,status:200,json:async()=>({})})}))}});
vm.runInContext(fs.readFileSync(new URL('../background.js',import.meta.url),'utf8'),ctx);
const jobs=Array.from({length:120},()=>vm.runInContext("(async()=>{const release=await acquire(7);try{await proxy('/v1/align',{}, {proxyUrl:'http://127.0.0.1:8787'})}finally{release()}})()",ctx));
let done=false;Promise.all(jobs).then(()=>done=true);
for(let tick=0;!done&&tick<20000;tick++){
 for(let i=0;i<16;i++)await Promise.resolve();
 if(timers.length){now=Math.min(...timers.map(t=>t.at));const due=timers.filter(t=>t.at<=now);for(const t of due)timers.splice(timers.indexOf(t),1);for(const t of due)t.f();}
}
assert.equal(done,true);assert.equal(starts.length,120);
const stable=starts.filter(t=>t>=60000&&t<240000).length/3;
const max60=Math.max(...starts.map(t=>starts.filter(u=>u>=t&&u<t+60000).length));
assert.ok(stable>=24.5,`insufficient capacity: ${stable} starts/min`);assert.ok(max60<=28);assert.equal(vm.runInContext('activeRequests',ctx),0);
console.log(`PASS 99s latency: starts=${starts.length}, stable_rpm=${stable.toFixed(2)}, max60s=${max60}, all slots released`);
