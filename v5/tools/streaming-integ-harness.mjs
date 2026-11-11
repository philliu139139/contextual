import vm from 'node:vm';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';

export function harness() {
  let now=100000, sequence=0;
  const timers=new Map(), intervals=new Set(), listeners={}, session={}, writes=[], messages=[], calls=[];
  const event=name=>({addListener:fn=>{listeners[name]=fn;}});
  const chrome={
    runtime:{onMessage:event('message'),onInstalled:event('installed'),getURL:path=>'chrome-extension://test/'+path,sendMessage:async message=>messages.push(message),getPlatformInfo:async()=>({})},
    storage:{onChanged:event('storage'),local:{get:async defaults=>({...defaults,installId:'test',proxyUrl:'http://localhost:8787',qaTraceEnabled:true})},session:{get:async key=>typeof key==='string'?{[key]:session[key]}:{},set:async values=>{writes.push(structuredClone(values));Object.assign(session,structuredClone(values));},remove:async key=>{delete session[key];}}},
    action:{onClicked:event('action')},tabs:{onRemoved:event('removed'),onUpdated:event('updated'),sendMessage:async(tabId,message)=>messages.push({tabId,...message})}
  };
  const context=vm.createContext({chrome,URL,Intl,crypto:webcrypto,TextDecoder,Response,ReadableStream,AbortController,AbortSignal,DOMException,console,Date:class extends Date{static now(){return now;}},setTimeout:(fn,ms)=>{const id=++sequence;timers.set(id,{fn,at:now+ms});return id;},clearTimeout:id=>timers.delete(id),setInterval:(fn,ms)=>{const id=++sequence;intervals.add(id);return id;},clearInterval:id=>intervals.delete(id),importScripts(...paths){for(const path of paths)vm.runInContext(fs.readFileSync(new URL('../'+path,import.meta.url),'utf8'),context);},fetch:async(url,init)=>{
    assert.ok(init?.body,'Unexpected fetch: only mocked translation is allowed');
    let controller;
    const body=new ReadableStream({start(value){controller=value;}});
    const call={signal:init.signal,payload:JSON.parse(init.body),delta:text=>controller.enqueue(new TextEncoder().encode('data: '+JSON.stringify({text})+'\n\n')),done:translation=>{controller.enqueue(new TextEncoder().encode('data: '+JSON.stringify({translation,cached:false})+'\n\n'));controller.close();},rawDone:text=>{controller.enqueue(new TextEncoder().encode(text));controller.close();},eof:()=>controller.close(),error:error=>controller.error(error)};
    calls.push(call);
    if(init.signal.aborted)controller.error(init.signal.reason);
    else init.signal.addEventListener('abort',()=>controller.error(init.signal.reason),{once:true});
    return new Response(body,{headers:{'content-type':'text/event-stream'}});
  }});
  vm.runInContext(fs.readFileSync(new URL('../background.js',import.meta.url),'utf8'),context);
  vm.runInContext('dictionary=async()=>({});',context);
  const flush=async()=>{for(let turn=0;turn<100;turn++)await Promise.resolve();};
  const advance=async duration=>{await flush();const end=now+duration;let turns=0;while([...timers.values()].some(timer=>timer.at<=end)){assert.ok(++turns<10000,'bounded timers');now=Math.min(...[...timers.values()].map(timer=>timer.at));for(const [id,timer]of [...timers])if(timer.at<=now){timers.delete(id);timer.fn();}await flush();}now=end;await flush();};
  const sender=(tabId=1)=>({tab:{id:tabId},frameId:0,url:'https://fixture.test/article'});
  const send=(message,tabId=1)=>new Promise(resolve=>listeners.message(message,sender(tabId),resolve));
  const request=(docId='old',tabId=1,paragraphId='p',priority='visible')=>send({type:'PARAGRAPH_REQUEST',docId,paragraphId,hash:'a'.repeat(64),paragraph:'中文测试段落',priority},tabId);
  return {context,chrome,listeners,session,writes,messages,calls,timers,intervals,flush,advance,send,request,sender,run:code=>vm.runInContext(code,context)};
}
