import fs from 'node:fs';
import assert from 'node:assert/strict';
import {contentHarness} from './streaming-content-harness.mjs';
const source=process.argv[2]?fs.readFileSync(process.argv[2],'utf8'):undefined;
let failures=0;
async function test(name,fn){try{await fn();console.log('PASS',name);}catch(error){failures++;console.log('FAIL',name,error.message);}}
for(const event of ['pagehide','beforeunload'])await test(event+' sends document STOP exactly once',async()=>{
 const h=contentHarness({source,withLifecycle:true});h.windowEvents[event]();h.windowEvents[event]();await h.flush();
 assert.deepEqual(h.events.filter(message=>message.type==='STOP').map(message=>message.docId),['old']);
});
await test('stale STOP is ignored by content',async()=>{
 const h=contentHarness({source,withLifecycle:true});h.run("onRuntimeMessage({type:'STOP',docId:'older'})");assert.equal(h.context.stopped,false);
});
await test('storage off clears two partials and cancels retries; on resumes queued work',async()=>{
 let finish;const h=contentHarness({source,withLifecycle:true,request:()=>new Promise(resolve=>finish=resolve)}),work=h.start();await h.flush();
 h.partial('Half');h.partial('Half text');assert.equal(h.shadow.querySelector('.translation').textContent,'Half text');
 let resumed=0;h.context.ensureNearViewportQueued=()=>resumed++;
 h.storageListeners[0]({'v5.bilingualOn':{newValue:false}},'local');
 assert.equal(h.shadow.querySelector('.translation').textContent,'');assert.equal(h.context.partialRequests.size,0);
 finish({ok:true,data:{status:'cancelled'}});await work;assert.equal(h.context.waiting.length,1);
 h.storageListeners[0]({'v5.bilingualOn':{newValue:true}},'local');assert.equal(resumed,1);assert.equal(h.root.dataset.zhextBilingual,'on');
});
process.exitCode=failures?1:0;
await test('storage off resolves waiting timer without another request',async()=>{
 const currentSource=source||fs.readFileSync(new URL('../content.js',import.meta.url),'utf8');
 let calls=0;const h=contentHarness({source,withLifecycle:true,send:async message=>{if(message.type==='PARAGRAPH_REQUEST'){calls++;return {ok:true,data:{status:'waiting',error:{retryDelay:60}}};}}});
 h.context.promotePending=()=>{};
 h.run(currentSource.slice(currentSource.indexOf(' async function requestParagraph('),currentSource.indexOf(' async function process(')));
 const work=h.run("requestParagraph({type:'PARAGRAPH_REQUEST',priority:'visible'},()=>{},el)");await h.flush();assert.equal(calls,1);
 h.storageListeners[0]({'v5.bilingualOn':{newValue:false}},'local');const result=await work;
 assert.equal(result.data.status,'cancelled');assert.equal(calls,1);
 // function drain() sits at column 0 in content.js; assert slice is non-empty so real drain() runs.
 const drainStart=currentSource.indexOf('function drain(');assert.ok(drainStart>=0);h.run(currentSource.slice(drainStart,currentSource.indexOf('\n',drainStart)));h.run('drain()');
});
process.exitCode=failures?1:0;
