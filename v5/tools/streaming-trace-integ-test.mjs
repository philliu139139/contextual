import assert from 'node:assert/strict';
import {harness} from './streaming-integ-harness.mjs';
let failures=0;
async function test(name,fn){try{await fn();console.log('PASS',name);}catch(error){failures++;console.log('FAIL',name,error.message);}}
for(const scenario of ['buffered-done','missing-done','error','cancel'])await test(scenario+' trace equivalence and exactly one terminal event',async()=>{
 const results=[];
 for(const active of [true,false]){
  const h=harness();await h.flush();h.context.__qaTrace.setActive(active);
  const controller=new AbortController(),partials=[];
  const work=h.context.proxy('/v1/translate',{paragraph:'SENTINEL_INPUT'},{proxyUrl:'http://localhost:8787'},{docId:'doc',paragraphId:'p',hash:'a'.repeat(64)},'test',controller.signal,true,text=>partials.push(text)).then(value=>({value:JSON.parse(JSON.stringify(value)),partials}),error=>({error:error.code,partials}));
  await h.flush();h.calls[0].delta('SENTINEL_PARTIAL');await h.flush();
  if(scenario==='buffered-done')h.calls[0].rawDone('data: {broken\n\ndata: {"translation":"SENTINEL_COMPLETE","cached":false}');
  if(scenario==='missing-done')h.calls[0].eof();
  if(scenario==='error')h.calls[0].rawDone('data: {"error":{"code":"upstream_error","message":"mock failure"}}\n\n');
  if(scenario==='cancel')controller.abort(Object.assign(new Error('cancelled'),{code:'cancelled'}));
  await h.flush();results.push(await work);
  const events=h.context.__qaTrace.getEvents();
  if(!active){assert.equal(events.length,0);continue;}
  assert.equal(events.filter(event=>['done','error','abort'].includes(event.event)).length,1);
  assert.equal(events.filter(event=>event.event==='req_start').length,1);
  assert.ok(events.every(event=>event.docId==='doc'&&event.paragraphId==='p'&&event.hash==='aaaaaaaa'));
  assert.ok(!JSON.stringify(events).includes('SENTINEL_'));
 }
 assert.deepEqual(results[0],results[1]);
});
process.exitCode=failures?1:0;
