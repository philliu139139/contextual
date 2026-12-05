import vm from 'node:vm';
import fs from 'node:fs';
import assert from 'node:assert/strict';
const starts=[],kinds=[],listeners={};const event=n=>({addListener:f=>listeners[n]=f});
const chrome={runtime:{getURL:p=>'chrome-extension://test/'+p,onMessage:event('message'),onInstalled:event('installed'),sendMessage:async()=>{},getPlatformInfo:async()=>{}},storage:{local:{get:async()=>({proxyUrl:'http://127.0.0.1:8787',installId:'test',excludedHosts:[]}),set:async()=>{}},session:{get:async()=>({}),set:async()=>{}}},action:{onClicked:event('action')},tabs:{onRemoved:event('removed'),onUpdated:event('updated')}};
// Track align inflight: increment on align fetch start, decrement when json resolves.
let alignInflight=0,alignInflightMax=0;
const alignStartTs=[],translateStartTs=[];
const maxInWindow=(ts,windowMs=60000)=>{
  if(!ts.length)return 0;
  let max=0,j=0;
  for(let i=0;i<ts.length;i++){
    while(ts[i]-ts[j]>windowMs)j++;
    max=Math.max(max,i-j+1);
  }
  return max;
};
const ctx=vm.createContext({chrome,importScripts(...paths){for(const p of paths)vm.runInContext(fs.readFileSync(new URL('../'+p,import.meta.url),'utf8'),ctx);},crypto:{randomUUID:()=>String(Math.random())},URL,Intl,Date,console,setTimeout,clearTimeout,setInterval,clearInterval,AbortSignal,AbortController,fetch:async url=>{assert.ok(!String(url).includes('/v1/health'),'no per-paragraph health requests');if(String(url).startsWith('chrome-extension://')){if(String(url).includes('zh-dict'))await new Promise(r=>setTimeout(r,2200));return {ok:true,json:async()=>({})}}
  const path=new URL(url).pathname;const now=Date.now();starts.push(now);kinds.push(path);
  if(path==='/v1/translate')translateStartTs.push(now);
  if(path==='/v1/align'){alignStartTs.push(now);alignInflight++;alignInflightMax=Math.max(alignInflightMax,alignInflight);}
  // Tiny async gap so overlapping aligns can be observed if scheduler ever exceeds max.
  await new Promise(r=>setTimeout(r,5));
  if(path==='/v1/align')alignInflight--;
  return {ok:true,json:async()=>({translation:'Complete.',links:[],groups:[]})}}});
vm.runInContext(fs.readFileSync(new URL('../background.js',import.meta.url),'utf8'),ctx);
await Promise.all(Array.from({length:4},(_,i)=>new Promise(resolve=>listeners.message({type:'PARAGRAPH_REQUEST',docId:'d',paragraphId:String(i),hash:String(i),paragraph:'这是一段用于验证请求间隔的中文。'},{tab:{id:i+1},frameId:0,url:'https://fixture.test'},r=>{assert.equal(r.ok,true);resolve()}))));
assert.equal(alignStartTs.length,0,'reading translates without auto-align');
chrome.sidePanel={setOptions:async()=>{},open:async()=>{}};
await Promise.all(Array.from({length:4},(_,i)=>new Promise(resolve=>listeners.message({type:'WORD_CLICK',docId:'d',paragraphId:String(i),token:{w:'这',i:0}},{tab:{id:i+1},frameId:0,url:'https://fixture.test'},resolve))));
// Explicit clicks still obey independent lane spacing and concurrency caps.
const deadline=Date.now()+5000;
while(starts.length<8 && Date.now()<deadline){
  await new Promise(r=>setTimeout(r,20));
  await new Promise(r=>setImmediate(r));
}
// Translate and align use independent 150ms clocks (r11); cross-kind starts may overlap.
assert.equal(starts.length,8);assert.equal(kinds.filter(k=>k==='/v1/translate').length,4);assert.equal(kinds.filter(k=>k==='/v1/align').length,4);
const byKind=path=>starts.filter((_,i)=>kinds[i]===path);
const gaps=ts=>ts.slice(1).map((t,i)=>t-ts[i]);
const tGaps=gaps(byKind('/v1/translate')),aGaps=gaps(byKind('/v1/align'));
assert.ok(tGaps.every(n=>n>=140),'translate lane honors 150ms gap');assert.ok(aGaps.every(n=>n>=140),'align lane honors 150ms gap');
// Client limits (background.js): TRANSLATE_WINDOW=56 / 60s, align ≤27 / 60s (alignmentTight), ALIGN_MAX_INFLIGHT=2.
const translateMax60=maxInWindow(translateStartTs,60000);
const alignMax60=maxInWindow(alignStartTs,60000);
assert.ok(translateMax60<=56,'translate ≤56 per rolling 60s, got '+translateMax60);
assert.ok(alignMax60<=27,'align ≤27 per rolling 60s, got '+alignMax60);
assert.ok(alignInflightMax<=2,'ALIGN_MAX_INFLIGHT≤2, got '+alignInflightMax);
console.log('PASS per-lane 150ms gaps after slow dictionary load:',JSON.stringify({requests:starts.length,translateGaps:tGaps,alignGaps:aGaps,healthRequests:0,translateMax60,alignMax60,alignInflightMax}));
