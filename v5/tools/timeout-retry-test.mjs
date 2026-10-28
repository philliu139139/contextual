// Scheduler and document recovery with a deterministic clock; no network or Chrome.
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {harness} from './scheduler-test.mjs';
const checkGates=h=>{for(let i=0;i<h.calls.length;i++){if(i)assert.ok(h.calls[i].at-h.calls[i-1].at>=150,'all starts honour gap');assert.ok(h.calls.filter(c=>c.at>=h.calls[i].at&&c.at<h.calls[i].at+60000).length<=56,'retries count toward sliding window');}};
for(const mode of ['timeout','abort','network','upstream']){
 const h=harness({latency:1,mode:(_,n)=>n===1?mode:'ok'});
 const [result]=await h.drain([h.enqueue()]);assert.ok(result.translation);assert.equal(h.calls.length,2,mode);assert.ok(h.calls[1].at-h.calls[0].at>=1000);checkGates(h);
}
{
 const h=harness({latency:1,mode:p=>p.tokens.some(t=>t.id==='n1')?'timeout':'ok'});
 const result=await h.drain(Array.from({length:4},(_,i)=>h.enqueue('background','段落'+i,1,{},{kind:'align'})));
 assert.equal(h.calls.length,5,'one warmup, one packed timeout, three retry singles');assert.ok(result.every(r=>r.translation));assert.ok(h.calls.slice(2).every(c=>c.payload.tokens.length===1));checkGates(h);
}
{
 const h=harness({latency:1,mode:'timeout'});const [err]=await h.drain([h.enqueue().catch(e=>e)]);
 assert.equal(err.code,'timeout');assert.equal(err.message,'翻译请求超时，正在自动重试');assert.equal(h.calls.length,3);assert.ok(h.calls[2].at-h.calls[1].at>=4000);
}
for(const mode of ['rate_limit','daily_cap','quota_exhausted']){
 const h=harness({latency:1,mode});await h.drain(Array.from({length:4},()=>h.enqueue('background','中文段落',1,{},{kind:'align'}).catch(e=>e)));assert.equal(h.calls.length,2,mode+' must not retry');
}
{
 const h=harness({latency:1,mode:(_,n)=>n<=56?'timeout':'ok'});
 await h.drain(Array.from({length:70},()=>h.enqueue().catch(e=>e)));assert.ok(h.calls.length>70);checkGates(h);
}
{
 const h=harness({latency:1,mode:(_,n)=>n===1?'timeout':'ok'}),visible=h.enqueue();await h.advance(2);
 const background=h.enqueue('background','后台');const [v,b]=await h.drain([visible,background]);assert.ok(v.translation);assert.ok(b.translation);assert.equal(h.calls[0].payload.paragraph,'中文段落');checkGates(h);
}
{
 const h=harness({latency:1,mode:'timeout'}),job=h.enqueue('background','取消').catch(e=>e);await h.advance(50);await h.send({type:'PREFETCH_CANCEL'});assert.equal((await job).code,'cancelled');await h.advance(10000);assert.equal(h.calls.length,1);
}
{
 const h=harness({latency:1,mode:(_,n)=>n===1?'timeout':'ok'}),job=h.enqueue('background','提升',1,{docId:'d',paragraphId:'p',hash:'h'});await h.advance(50);
 await h.send({type:'PRIORITY_PROMOTE',docId:'d',paragraphId:'p',hash:'h'});await h.send({type:'PREFETCH_CANCEL'});assert.ok((await h.drain([job]))[0].translation);assert.equal(h.calls.length,2);
}
{
 const h=harness({latency:1});const timeouts=[];h.ctx.AbortSignal={any:AbortSignal.any,timeout:ms=>{timeouts.push(ms);return AbortSignal.timeout(ms)}};
 await h.drain([h.enqueue()]);assert.deepEqual(timeouts,[20000],'translate timeout');timeouts.length=0;await h.drain([h.enqueue('visible','中文段落',1,{},{kind:'align'})]);assert.deepEqual(timeouts,[35000],'align timeout');await vm.runInContext("proxy('/v1/ai',{}, {proxyUrl:'http://127.0.0.1:8787'},null,'test')",Object.assign(h.ctx,{fetch:async()=>({ok:true,json:async()=>({})})}));assert.deepEqual(timeouts,[35000,100000]);
}
{
 const h=harness({latency:1,mode:'timeout'});
 vm.runInContext("settings=async()=>({proxyUrl:'http://127.0.0.1:8787',excludedHosts:[]});dictionary=async()=>({});docFor=async tab=>docs.get(tab);persistDoc=async()=>{};chrome.runtime.sendMessage=async()=>{};console.warn=()=>{}",h.ctx);
 const msg={type:'PARAGRAPH_REQUEST',docId:'d',paragraphId:'stable',hash:'hash',paragraph:'中文段落'},sender={tab:{id:1},frameId:0,url:'https://fixture.test/article'};
 const [failed]=await h.drain([h.send(msg,sender)]);assert.equal(failed.data.error.code,'timeout');assert.equal(failed.data.status,'error');
 h.ctx.fetch=async()=>({ok:true,json:async()=>({translation:'Recovered',links:[],groups:[]})});
 const [ok]=await h.drain([h.send(msg,sender)]);assert.equal(ok.data.status,'translated');await h.advance(50);assert.equal(vm.runInContext("docs.get(1).paragraphs.stable.status",h.ctx),'ok');assert.equal(vm.runInContext("Object.values(docs.get(1).paragraphs).some(p=>['error','offline','waiting'].includes(p.status))",h.ctx),false);assert.equal(vm.runInContext('Object.keys(docs.get(1).paragraphs).length',h.ctx),1);
}
// Other visible work continues while one job waits in timeout backoff.
{
 const h=harness({latency:1,mode:(_,n)=>n===1?'timeout':'ok'}),first=h.enqueue();await h.advance(2);const later=h.enqueue('visible','后来段落');await h.drain([first,later]);assert.equal(h.calls[1].payload.paragraph,'后来段落');assert.equal(h.calls[2].payload.paragraph,'中文段落');
}
// A promoted in-flight pack member already has its own single; do not retry its old copy.
{
 const h=harness({latency:p=>p.tokens.some(t=>t.id==='n1')?1000:1,mode:p=>p.tokens.some(t=>t.id==='n1')?'timeout':'ok'});
 const jobs=Array.from({length:4},(_,i)=>h.enqueue('background','段落'+i,1,{docId:'d',paragraphId:String(i),hash:'h'},{kind:'align'}));await h.advance(151);await h.send({type:'PRIORITY_PROMOTE',docId:'d',paragraphId:'2',hash:'h'});await h.drain(jobs);assert.equal(h.calls.length,5);assert.equal(h.calls.filter(c=>c.payload.paragraph==='段落2').length,1);
}
// The promoted single owns its own retry budget even if the old packed copy fails.
{
 const h=harness({latency:p=>p.tokens.some(t=>t.id==='n1')?1000:1,mode:(p,n)=>p.tokens.some(t=>t.id==='n1')||n===3?'timeout':'ok'});
 const jobs=Array.from({length:4},(_,i)=>h.enqueue('background','段落'+i,1,{docId:'d',paragraphId:String(i),hash:'h'},{kind:'align'}));await h.advance(151);await h.send({type:'PRIORITY_PROMOTE',docId:'d',paragraphId:'2',hash:'h'});await h.drain(jobs);assert.equal(h.calls.filter(c=>c.payload.paragraph==='段落2').length,2);
}
// The deadline covers response-body consumption as well as waiting for headers.
for(const name of ['TimeoutError','AbortError','TypeError']){
 const h=harness({latency:1}),original=h.ctx.fetch;let first=true;h.ctx.fetch=async(...args)=>{const response=await original(...args);if(!first)return response;first=false;return {...response,json:async()=>{if(name==='TypeError')throw new TypeError('body disconnected');throw new DOMException('body aborted',name);}};};
 const [result]=await h.drain([h.enqueue('visible','中文段落',1,{},{kind:'align'})]);assert.ok(result.translation,'body failure must recover through retry');assert.equal(h.calls.length,2);
}
for(const status of [400,429]){
 const h=harness({latency:1}),original=h.ctx.fetch;h.ctx.fetch=async(...args)=>{await original(...args);return {ok:false,status,json:async()=>{throw new DOMException('body aborted','AbortError')}};};
 const [error]=await h.drain([h.enqueue('visible','中文段落',1,{},{kind:'align'}).catch(e=>e)]);assert.equal(h.calls.length,1,'known HTTP 4xx does not retry even if its body fails');assert.equal(error.status,status);
}
// Network exhaustion retains the page's established offline/proxy_unreachable contract.
{
 const h=harness({latency:1,mode:'network'});vm.runInContext("settings=async()=>({proxyUrl:'http://127.0.0.1:8787',excludedHosts:[]});dictionary=async()=>({});docFor=async()=>null;persistDoc=async()=>{};chrome.runtime.sendMessage=async()=>{};console.warn=()=>{}",h.ctx);
 const [reply]=await h.drain([h.send({type:'PARAGRAPH_REQUEST',docId:'d',paragraphId:'p',paragraph:'中文正文'}, {tab:{id:1},frameId:0,url:'https://fixture.test/article'})]);assert.equal(reply.data.status,'offline');assert.equal(reply.data.error.code,'proxy_unreachable');assert.equal(h.calls.length,3);
}
// Real combined signal behavior under a fake clock: timeout retries, jump cancellation does not.
{
 const h=harness({latency:40000});h.ctx.AbortSignal={any:AbortSignal.any,timeout:ms=>{const controller=new AbortController();h.ctx.setTimeout(()=>controller.abort(new DOMException('deadline','TimeoutError')),ms);return controller.signal;}};
 const [error]=await h.drain([h.enqueue().catch(e=>e)]);assert.equal(error.code,'timeout');assert.equal(h.calls.length,3);assert.ok(h.calls.every(c=>c.aborted));assert.equal(vm.runInContext('translateVisibleInflight',h.ctx),0);checkGates(h);
}
// Cancellation during response-body consumption must not be swallowed as an empty success.
{
 const h=harness({latency:1}),original=h.ctx.fetch;h.ctx.fetch=async(...args)=>{const response=await original(...args);return {...response,json:()=>new Promise((resolve,reject)=>args[1].signal.addEventListener('abort',()=>reject(args[1].signal.reason),{once:true}))};};
 const job=h.enqueue('background','body pending').catch(e=>e);await h.advance(50);await h.send({type:'PREFETCH_CANCEL'});await h.flush();assert.equal((await job).code,'cancelled');assert.equal(vm.runInContext('translateBgInflight',h.ctx),0);await h.advance(10000);assert.equal(h.calls.length,1);
}
console.log('PASS timeout/network/upstream retry, packed singles, bounded exhaustion, quotas, gates, priority, cancellation/promotion, 35s align/100s AI, stable document recovery');
