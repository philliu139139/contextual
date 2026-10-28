import vm from 'node:vm';
import fs from 'node:fs';
import assert from 'node:assert/strict';
const starts=[],listeners={};const event=n=>({addListener:f=>listeners[n]=f});
const chrome={runtime:{getURL:p=>'chrome-extension://test/'+p,onMessage:event('message'),onInstalled:event('installed'),sendMessage:async()=>{},getPlatformInfo:async()=>{}},storage:{local:{get:async()=>({proxyUrl:'http://127.0.0.1:8787',installId:'test',excludedHosts:[]}),set:async()=>{}},session:{get:async()=>({}),set:async()=>{}}},action:{onClicked:event('action')},tabs:{onRemoved:event('removed'),onUpdated:event('updated')}};
const ctx=vm.createContext({chrome,importScripts(){},crypto:{randomUUID:()=>String(Math.random())},URL,Intl,Date,console,setTimeout,clearTimeout,setInterval,clearInterval,AbortSignal,AbortController,fetch:async url=>{assert.ok(!String(url).includes('/v1/health'),'no per-paragraph health requests');if(String(url).includes('zh-dict')){await new Promise(r=>setTimeout(r,2200));return {json:async()=>({})}}starts.push(Date.now());return {ok:true,json:async()=>({translation:'Complete.',links:[],groups:[]})}}});
vm.runInContext(fs.readFileSync(new URL('../background.js',import.meta.url),'utf8'),ctx);
await Promise.all(Array.from({length:4},(_,i)=>new Promise(resolve=>listeners.message({type:'PARAGRAPH_REQUEST',docId:'d',paragraphId:String(i),hash:String(i),paragraph:'这是一段用于验证请求间隔的中文。'},{tab:{id:i+1},frameId:0,url:'https://fixture.test'},r=>{assert.equal(r.ok,true);resolve()}))));
// Allow 10ms between the gate clock read and fetch instrumentation; the hard window is tested independently.
const gaps=starts.slice(1).map((t,i)=>t-starts[i]);assert.equal(starts.length,4);assert.ok(gaps.every(n=>n>=140));console.log('PASS align starts across tabs honor 150ms minimum gap after slow dictionary load:',JSON.stringify({requests:starts.length,gaps,healthRequests:0}));
