import assert from 'node:assert/strict';
import {harness} from './streaming-integ-harness.mjs';
import {contentHarness} from './streaming-content-harness.mjs';
let failures=0;
async function test(name,fn){try{await fn();console.log('PASS',name);}catch(error){failures++;console.log('FAIL',name,error.stack);}}
const clickEvents=content=>content.events.flatMap(message=>message.events||[]).filter(event=>event.event==='retry_click');
for(const initial of [true,false])await test((initial?'initial message failure':'render failure')+' after SSE interruption, real button retry, complete-only extension storage',async()=>{
 const background=harness();let requests=0;
 const content=contentHarness({request:async request=>{
  requests++;
  const reply=await background.send({...request,retryAttempt:1});
  if(initial&&reply.data?.status==='error')return {ok:false,error:reply.data.error};
  return reply;
 }});
 background.chrome.tabs.sendMessage=async(tabId,message)=>{content.context.partial=message;content.run('onRuntimeMessage(partial)');};
 const work=content.start();await background.flush();
 background.calls[0].delta('Half');await background.flush();background.calls[0].delta(' translation');await background.flush();
 assert.equal(content.shadow.querySelector('.translation').textContent,'Half translation');
 for(let attempt=0;attempt<3;attempt++){background.calls[attempt].eof();await background.flush();if(attempt<2)await background.advance(attempt===0?1000:4000);}
 await work;assert.equal(content.shadow.querySelector('.translation').textContent,'Half translation');
 assert.ok(content.shadow.querySelector('.status').textContent.includes('Translation failed. Please retry later.'));
 assert.ok(background.writes.filter(write=>write['doc:1']).every(write=>Object.values(write['doc:1'].paragraphs).every(paragraph=>!paragraph.translation)));
 assert.equal(clickEvents(content).length,0);
 const button=content.shadow.querySelector('.retry');assert.ok(button);
 const retry=content.click(button);await background.advance(150);assert.equal(requests,2);
 assert.equal(clickEvents(content).length,1);
 for(const event of clickEvents(content)){assert.ok(event.hash.length<=8);for(const field of ['text','paragraph','translation','tokens','lexicon','url','installId'])assert.equal(field in event,false);}
 if(initial){await content.click(button);assert.equal(requests,2);assert.equal(clickEvents(content).length,1);}
 background.calls.at(-1).done('Complete translation.');await background.flush();await retry;
 assert.equal(content.shadow.querySelector('.translation').textContent,'Complete translation.');
 assert.equal(background.session['doc:1'].paragraphs.p.translation,'Complete translation.');
 assert.ok(background.writes.filter(write=>write['doc:1']).every(write=>Object.values(write['doc:1'].paragraphs).every(paragraph=>!paragraph.translation||paragraph.translation==='Complete translation.')));
});
await test('automatic recovery invokes retry without retry_click',async()=>{
 let finish,calls=0;
 const content=contentHarness({request:()=>{calls++;return new Promise(resolve=>finish=resolve);}});
 const work=content.start();await content.flush();content.partial('Half');content.partial('Half text');finish({ok:false,error:{code:'network'}});await work;
 const timer=[...content.timers.values()].find(timer=>timer.ms===15000);assert.ok(timer);timer.fn();await content.flush();assert.equal(calls,2);assert.equal(clickEvents(content).length,0);
 finish({ok:false,error:{code:'daily_cap'}});await content.flush();
});
for(const code of ['daily_cap','quota_exhausted'])await test(code+' is terminal without a manual button or automatic recovery',async()=>{
 let finish;const content=contentHarness({request:()=>new Promise(resolve=>finish=resolve)}),work=content.start();await content.flush();content.partial('Half');content.partial('Half text');finish({ok:false,error:{code}});await work;
 assert.equal(content.shadow.querySelector('.retry'),null);assert.equal(content.shadow.querySelector('.translation').textContent,'Half text');assert.equal(content.timers.size,0);assert.equal(clickEvents(content).length,0);
});
process.exitCode=failures?1:0;
