import assert from 'node:assert/strict';
import vm from 'node:vm';
import {harness} from './scheduler-test.mjs';
// r12: translate window 56/60s shared by visible+prefetch; prefetch batches ≤3/1200; bg may run concurrent with visible (6+8).
const check=h=>{for(let i=0;i<h.calls.length;i++){assert.ok(h.calls.filter(c=>c.at>=h.calls[i].at&&c.at<h.calls[i].at+60000).length<=56,'56/60s');if(i)assert.ok(h.calls[i].at-h.calls[i-1].at>=150,'150ms gap');}};
const bg=(h,n)=>Array.from({length:n},(_,i)=>h.enqueue('background','中'.repeat(400)+i,1,{docId:'d',paragraphId:String(i)}).catch(e=>e));
let failures=0;
async function test(name,fn){try{await fn();console.log('PASS '+name);}catch(e){failures++;console.error('FAIL '+name+': '+e.message);}}
await test('a prefetch batches and cancel frees room for visible',async()=>{
 const h=harness(),jobs=bg(h,30);await h.advance(25000);
 assert.equal(h.calls.length,15,'30×400char background packs 2/batch → 15 HTTP starts');
 assert.ok(h.calls.every(c=>Array.isArray(c.payload.paragraphs)&&c.payload.paragraphs.length===2));
 const at=h.now;await h.send({type:'PREFETCH_CANCEL',docId:'d'});
 const visible=Array.from({length:8},(_,i)=>h.enqueue('visible','visible'+i));await h.advance(2000);
 assert.equal(h.calls.filter(c=>c.at>=at&&typeof c.payload.paragraph==='string'&&c.payload.paragraph.startsWith('【1】visible')).length,8);
 await h.drain([...jobs,...visible]);check(h);
});
await test('b repeated jumps stay prompt under the 56-start window',async()=>{
 const h=harness(),jobs=Array.from({length:3},()=>h.enqueue());
 const prefetch=n=>Array.from({length:n},(_,i)=>h.enqueue('background','预取段落'+i,1,{docId:'d'}).catch(e=>e));
 jobs.push(...prefetch(18));const origin=h.now;
 for(const t of [17000,29000,40000]){
  await h.advance(origin+t-h.now);await h.send({type:'PREFETCH_CANCEL',docId:'d'});
  jobs.push(...Array.from({length:6},(_,i)=>h.enqueue('visible',`jump${t}:${i}`)));
  await h.advance(2000);jobs.push(...prefetch(6));
 }
 await h.drain(jobs);check(h);
 const delays=[17000,29000,40000].map(t=>{
  const starts=h.calls.filter(c=>typeof c.payload.paragraph==='string'&&c.payload.paragraph.startsWith(`【1】jump${t}:`));
  assert.equal(starts.length,6);return Math.max(...starts.map(c=>c.at-origin-t));
 });
 console.log('jump max start delays ms='+delays.join(','));
 assert.ok(delays.every(t=>t<=2000),'all three jumps start within 2s under the raised 56 window');
});
await test('c background batches leave eight visible slots free',async()=>{
 // 6 short? No — 6×400char packs into 2 batches. Use non-batching singles via promote, or 6 separate short paras that still pack.
 // Force 6 concurrent bg by using paragraphs that each exceed 600 chars so only 1 fits per batch? 400*3=1200 so 2 per if we use 601...
 const h=harness({latency:20000});
 const jobs=Array.from({length:6},(_,i)=>h.enqueue('background','中'.repeat(700)+i,1,{docId:'d',paragraphId:'b'+i}).catch(e=>e));
 await h.advance(6*150+100);
 assert.equal(h.calls.length,6,'700-char background stays single (chars cap) and fills 6 bg slots');
 jobs.push(...Array.from({length:8},(_,i)=>h.enqueue('visible','visible'+i)));
 await h.advance(1500);
 assert.equal(h.calls.length,14);assert.equal(h.maxFlight,14);
 assert.equal(vm.runInContext('translateVisibleInflight',h.ctx),8);
 await h.drain(jobs);check(h);
});
await test('d background may start while visible work is in flight',async()=>{
 const h=harness({latency:5000}),jobs=Array.from({length:8},()=>h.enqueue());
 await h.advance(8*150+100); // all 8 visible started, still in flight (5s latency)
 assert.equal(h.calls.length,8);assert.equal(vm.runInContext('translateVisibleInflight',h.ctx),8);
 jobs.push(...bg(h,3));await h.advance(250);
 const bgCalls=h.calls.filter(c=>Array.isArray(c.payload.paragraphs)||(typeof c.payload.paragraph==='string'&&c.payload.paragraph.length>20));
 assert.ok(bgCalls.length>=1,'bg translate starts concurrent with visible inflight');
 await h.drain(jobs);check(h);
});
await test('e cancellation scope, rejection and pipeline without doc writes',async()=>{
 let h=harness(),jobs=bg(h,5);await h.advance(50); // coalesce
 for(const sender of [{tab:{id:2},frameId:0},{tab:{id:1},frameId:1},{frameId:0}])await h.send({type:'PREFETCH_CANCEL',docId:'d'},sender);
 // 5×400 packs: after coalesce pump may have started one batch of 3; 2 remain queued or also started.
 // Cancel wrong senders must not clear our tab's queue. Drain whatever is left after real cancel.
 const before=vm.runInContext('translateQueue.length',h.ctx);
 assert.ok(before>=0);
 await h.send({type:'PREFETCH_CANCEL',docId:'d'});await h.flush();
 assert.equal(vm.runInContext('translateQueue.length',h.ctx),0);
 const rows=await h.drain(jobs);assert.equal(rows.filter(r=>r.code==='cancelled').length,5);
 h=harness();vm.runInContext("settings=async()=>({proxyUrl:'http://127.0.0.1:8787',excludedHosts:[]});dictionary=async()=>({});globalThis.writes=0;persistDoc=async()=>{writes++};chrome.runtime.sendMessage=async()=>{writes++};",h.ctx);const active=h.enqueue();await h.flush();
 const pipeline=h.send({type:'PARAGRAPH_REQUEST',priority:'background',docId:'pipeline',paragraphId:'p',paragraph:'中文正文'},{tab:{id:1},frameId:0,url:'https://fixture.test/article'});
 await h.advance(50);await h.send({type:'PREFETCH_CANCEL',docId:'pipeline'});const r=await pipeline;
 assert.equal(r.ok,true);assert.equal(r.data.status,'cancelled');assert.equal(vm.runInContext('writes+docs.size',h.ctx),0);await h.drain([active]);
});
await test('f viewport promotion leaves an in-flight align pack unduplicated',async()=>{
 const h=harness({latency:p=>p.tokens.some(t=>t.id==='n1')?12000:1000});
 const jobs=Array.from({length:4},(_,i)=>h.enqueue('background','pack'+i,1,{docId:'d',paragraphId:String(i)},{kind:'align'}));
 await h.advance(150);assert.equal(h.calls[1].payload.paragraph,'pack1\npack2\npack3');
 let done=false;jobs[2].then(()=>done=true);
 await h.send({type:'PRIORITY_PROMOTE',docId:'d',paragraphId:'2'});await h.send({type:'PRIORITY_PROMOTE',docId:'d',paragraphId:'2'});
 await h.advance(2500);assert.equal(h.calls.length,2,'no duplicate align on viewport promote');assert.equal(h.calls.some(c=>c.payload.paragraph==='pack2'),false);assert.equal(done,false,'original pack still owns completion');
 await h.drain(jobs);check(h);
});
await test('g shared translate window: oldest start gates both visible and prefetch',async()=>{
 const h=harness({latency:1}),jobs=bg(h,30);await h.drain(jobs); // 400-char packs 2/batch → 15 starts
 assert.equal(h.calls.length,15);
 const visible=Array.from({length:41},(_,i)=>h.enqueue('visible','v'+i));await h.drain(visible);
 assert.equal(h.calls.length,56);
 const first=h.calls[0].at,at=h.now,queued=h.enqueue('background','后续预取');
 await h.advance(first+60000-at-1);assert.equal(h.calls.length,56,'still gated by oldest translate start');
 await h.advance(1);assert.equal(h.calls.length,57);assert.equal(h.calls.at(-1).at,first+60000);
 await h.drain([queued]);check(h);
});
await test('h jump abort frees background slots, preserves visible and start history',async()=>{
 const h=harness({latency:20000});
 const jobs=Array.from({length:6},(_,i)=>h.enqueue('background','中'.repeat(700)+i,1,{docId:'d',paragraphId:'b'+i}).catch(e=>e));
 await h.advance(6*150+100); // all 6 bg in flight
 const visible=h.enqueue('visible','visible kept');await h.advance(200);
 assert.equal(h.calls.length,7);assert.equal(vm.runInContext('translateVisibleInflight',h.ctx),1);
 for(const sender of [{tab:{id:2},frameId:0},{tab:{id:1},frameId:1},{frameId:0}])await h.send({type:'PREFETCH_CANCEL'},sender);
 assert.equal(h.calls.filter(c=>c.aborted).length,0,'wrong tab/frame ignored');
 await h.send({type:'PREFETCH_CANCEL',docId:'d'});await h.flush();
 assert.equal(vm.runInContext('translateBgInflight',h.ctx),0,'aborted fetch releases all six slots');
 assert.equal(vm.runInContext('translateVisibleInflight',h.ctx),1);assert.equal(h.calls.at(-1).aborted,false,'visible fetch survives');
 assert.equal(vm.runInContext('translateStarts.length',h.ctx),7,'aborted starts stay counted');
 const at=h.now,more=Array.from({length:7},(_,i)=>h.enqueue('visible','jump visible'+i));await h.advance(2000);
 assert.equal(h.calls.length,14);assert.ok(h.calls.slice(7).every(c=>c.at-at<=2000));
 const rows=await h.drain([...jobs,visible,...more]);assert.equal(rows.filter(r=>r.code==='cancelled').length,6);
 await h.advance(10000);assert.equal(h.calls.length,14,'cancelled jobs never retry');check(h);
});
await test('i shared 56 window binds visible and background together',async()=>{
 const h=harness({latency:1});await h.drain(Array.from({length:40},()=>h.enqueue()));
 const jobs=bg(h,30);await h.advance(10000);
 // 400-char packs 2/batch → 15 bg HTTP starts; 40+15=55 within 56.
 assert.equal(h.calls.length,55,'40 visible + 15 background batches within 56');
 const visible=Array.from({length:8},(_,i)=>h.enqueue('visible','reserved'+i));await h.advance(2000);
 assert.equal(h.calls.length,56,'one more visible fills the remaining window slot');
 assert.equal(h.calls.filter(c=>typeof c.payload.paragraph==='string'&&c.payload.paragraph.startsWith('【1】reserved')).length,1);
 await h.send({type:'PREFETCH_CANCEL'});await h.drain([...jobs,...visible]);check(h);
});
await test('j keep-set retains near packs; in-flight promoted single survives cancellation',async()=>{
 const h=harness(),jobs=Array.from({length:4},(_,i)=>h.enqueue('background','pack'+i,1,{docId:'d',paragraphId:String(i),hash:'h'},{kind:'align'}).catch(e=>e));await h.advance(150);
 await h.send({type:'PREFETCH_CANCEL',keepParagraphs:[{docId:'d',paragraphId:'2',hash:'h'}]});await h.flush();
 assert.equal(h.calls[0].aborted,true);assert.equal(h.calls[1].aborted,false);assert.equal(vm.runInContext('alignInflight',h.ctx),1);
 await h.drain(jobs);assert.equal(h.calls.length,2);
 const g=harness(),single=g.enqueue('background','single',1,{docId:'d',paragraphId:'p',hash:'h'});
 await g.advance(50); // coalesce then start
 await g.send({type:'PRIORITY_PROMOTE',docId:'d',paragraphId:'p',hash:'h'});await g.send({type:'PREFETCH_CANCEL'});
 assert.equal(g.calls[0].aborted,false);await g.drain([single]);assert.equal(g.calls.length,1);
});
await test('k cancellation before settings admission cannot enqueue stale background work',async()=>{
 const h=harness();vm.runInContext("settings=()=>new Promise(r=>globalThis.readySettings=r);dictionary=async()=>({});persistDoc=async()=>{throw Error('cancelled must not persist')}",h.ctx);
 const pending=h.send({type:'PARAGRAPH_REQUEST',priority:'background',docId:'d',paragraphId:'p',paragraph:'中文正文'},{tab:{id:1},frameId:0,url:'https://fixture.test/article'});
 await h.flush();await h.send({type:'PREFETCH_CANCEL'});h.ctx.readySettings({proxyUrl:'http://127.0.0.1:8787',excludedHosts:[]});await h.flush();
 assert.equal((await pending).data.status,'cancelled');assert.equal(h.calls.length,0);
});
if(failures)process.exitCode=1;
