import vm from 'node:vm';
import fs from 'node:fs';
import assert from 'node:assert/strict';
const starts=[],kinds=[],listeners={};const event=n=>({addListener:f=>listeners[n]=f});
const chrome={runtime:{getURL:p=>'chrome-extension://test/'+p,onMessage:event('message'),onInstalled:event('installed'),sendMessage:async()=>{},getPlatformInfo:async()=>{}},storage:{local:{get:async()=>({proxyUrl:'http://127.0.0.1:8787',installId:'test',excludedHosts:[]}),set:async()=>{}},session:{get:async()=>({}),set:async()=>{}}},action:{onClicked:event('action')},tabs:{onRemoved:event('removed'),onUpdated:event('updated')}};
const ctx=vm.createContext({chrome,importScripts(){},crypto:{randomUUID:()=>String(Math.random())},URL,Intl,Date,console,setTimeout,clearTimeout,setInterval,clearInterval,AbortSignal,AbortController,fetch:async url=>{assert.ok(!String(url).includes('/v1/health'),'no per-paragraph health requests');if(String(url).includes('zh-dict')){await new Promise(r=>setTimeout(r,2200));return {json:async()=>({})}}starts.push(Date.now());kinds.push(new URL(url).pathname);return {ok:true,json:async()=>({translation:'Complete.',links:[],groups:[]})}}});
vm.runInContext(fs.readFileSync(new URL('../background.js',import.meta.url),'utf8'),ctx);
await Promise.all(Array.from({length:4},(_,i)=>new Promise(resolve=>listeners.message({type:'PARAGRAPH_REQUEST',docId:'d',paragraphId:String(i),hash:String(i),paragraph:'这是一段用于验证请求间隔的中文。'},{tab:{id:i+1},frameId:0,url:'https://fixture.test'},r=>{assert.equal(r.ok,true);resolve()}))));
// r13 voids completeAlignment: reply returns after translate; aligns continue async.
// Still require the same 4 translate + 4 align fetches and per-lane 150ms gaps — wait for aligns to finish.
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
console.log('PASS per-lane 150ms gaps after slow dictionary load:',JSON.stringify({requests:starts.length,translateGaps:tGaps,alignGaps:aGaps,healthRequests:0}));
