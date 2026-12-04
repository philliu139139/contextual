import assert from 'node:assert/strict';
import {harness} from './streaming-integ-harness.mjs';
import {contentHarness} from './streaming-content-harness.mjs';

const PRIMARY='https://contextual-proxy.adark7.workers.dev';
const LOCAL='http://127.0.0.1:8787';
const json=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json'}});
const failure=(code,status=503)=>json({code,message:code+' fixture'},status);
function success(provider,model,init){
  const body=JSON.parse(init.body);
  const data={provider,model,...(body.paragraphs?{translations:body.paragraphs.map(()=>provider+' complete')}:{translation:provider+' complete'})};
  return body.stream?new Response('data: '+JSON.stringify(data)+'\n\n',{headers:{'content-type':'text/event-stream'}}):json(data);
}
function fixture({primary=(_url,init)=>success('cloud','cloud-model',init),local=(_url,init)=>success('local','local-model',init),health=()=>json({ok:true,mode:'live'})}={}){
  const h=harness(),calls=[];
  h.chrome.storage.local.get=async defaults=>({...defaults,installId:'test',proxyUrl:PRIMARY,qaTraceEnabled:true});
  const stubs=new Map([[PRIMARY+'/v1/translate',primary],[LOCAL+'/v1/translate',local],[LOCAL+'/v1/health',health]]);
  // Entirely in-memory responses/streams: no native fetch reference or forwarding.
  h.context.fetch=async(url,init={})=>{
    const key=String(url),stub=stubs.get(key);
    if(!stub)throw new Error('Network guard: unstubbed VM URL denied');
    calls.push({url:key,init,body:init.body?JSON.parse(init.body):null});
    return stub(url,init);
  };
  const count=url=>calls.filter(call=>call.url===url).length;
  const request=async(id,extra={})=>{
    const work=h.send({type:'PARAGRAPH_REQUEST',docId:'old',paragraphId:id,hash:'a'.repeat(64),paragraph:'fixture '+id,priority:'visible',...extra});
    await h.advance(200);
    return work;
  };
  return {...h,calls,stubs,count,paragraph:request};
}
const source=data=>({route:data.route,provider:data.provider,model:data.model,primaryCode:data.primaryCode,fallbackCode:data.fallbackCode});
const expected=(route,primaryCode,fallbackCode)=>({route,provider:route==='primary'?'cloud':'local',model:route==='primary'?'cloud-model':'local-model',primaryCode,fallbackCode});
let passes=0,failures=0;
async function test(name,fn){try{await fn();passes++;console.log('PASS',name);}catch(error){failures++;console.log('FAIL',name,error.stack);}}

for(const code of ['daily_cap','budget_store_error']){
  await test(code+': result, persisted paragraph, reused result and per-paragraph trace retain source/reason',async()=>{
    const h=fixture({primary:()=>failure(code)});
    const data=(await h.paragraph('p')).data;
    assert.deepEqual(source(data),expected('local',code));
    assert.deepEqual(source(h.session['doc:1'].paragraphs.p),expected('local',code));
    const reused=(await h.paragraph('p',{retryAttempt:1})).data;
    assert.deepEqual(source(reused),expected('local',code));
    assert.equal(h.calls.length,3);
    assert.ok(h.run('__qaTrace.getEvents()').some(event=>event.paragraphId==='p'&&event.event==='done'&&event.primaryCode===code&&event.provider==='local'&&event.model==='local-model'));
  });
  await test(code+': UTC midnight new segment tries primary once, still capped switches once; completed segments never retranslate',async()=>{
    const h=fixture();
    assert.deepEqual(source((await h.paragraph('finished')).data),expected('primary'));
    h.stubs.set(PRIMARY+'/v1/translate',()=>failure(code));
    assert.equal((await h.paragraph('capped')).data.route,'local');
    assert.equal((await h.paragraph('later')).data.route,'local');
    await h.paragraph('finished',{retryAttempt:1});
    assert.equal(h.count(PRIMARY+'/v1/translate'),2);
    assert.equal(h.count(LOCAL+'/v1/translate'),2);
    await h.advance(86400000-h.run('Date.now()')%86400000-1);
    assert.equal(h.count(PRIMARY+'/v1/translate'),2);
    await h.advance(1);
    const oldReason=structuredClone(h.session.quotaLocalRouting.routes[PRIMARY+'/']);
    await h.paragraph('finished',{retryAttempt:2});
    await h.paragraph('capped',{retryAttempt:2});
    assert.equal(h.count(PRIMARY+'/v1/translate'),2);
    assert.deepEqual(h.session.quotaLocalRouting.routes[PRIMARY+'/'],oldReason);
    assert.equal((await h.paragraph('new-day')).data.route,'local');
    assert.equal(h.count(PRIMARY+'/v1/translate'),3);
    assert.equal(h.count(LOCAL+'/v1/translate'),3);
    assert.equal(h.count(LOCAL+'/v1/health'),1);
    assert.equal(h.calls.filter(call=>call.body?.paragraph==='【1】fixture finished').length,1);
    h.stubs.set(PRIMARY+'/v1/translate',(_url,init)=>success('cloud','cloud-model',init));
    await h.advance(86400000);
    assert.deepEqual(source((await h.paragraph('primary-next-day')).data),expected('primary'));
    assert.equal(h.count(PRIMARY+'/v1/translate'),4);
    assert.equal(h.count(LOCAL+'/v1/translate'),3);
  });
}
await test('batch JSON records source/reason for each segment, including trace and session reuse',async()=>{
  const h=fixture({primary:()=>failure('budget_store_error')});
  const a=h.request('old',1,'a','background'),b=h.request('old',1,'b','background');
  await h.advance(200);
  for(const [id,reply]of [['a',await a],['b',await b]]){
    assert.deepEqual(source(reply.data),expected('local','budget_store_error'));
    assert.deepEqual(source(h.session['doc:1'].paragraphs[id]),expected('local','budget_store_error'));
    assert.ok(h.run('__qaTrace.getEvents()').some(event=>event.paragraphId===id&&event.route==='local'&&event.primaryCode==='budget_store_error'&&event.model==='local-model'));
  }
  assert.equal(h.calls.length,3);
});
await test('completed session snapshot survives worker restart without translating again',async()=>{
  const first=fixture({primary:()=>failure('daily_cap')});
  await first.paragraph('p');
  const next=fixture();
  Object.assign(next.session,structuredClone(first.session));
  assert.deepEqual(source((await next.paragraph('p',{retryAttempt:1})).data),expected('local','daily_cap'));
  assert.equal(next.calls.length,0);
});
for(const code of ['rate_limit','upstream_error','invalid_request','cancelled']){
  await test(code+': primary failure never probes or switches to local',async()=>{
    const h=fixture({primary:()=>failure(code,code==='upstream_error'?503:429)});
    h.context.settingsValue={proxyUrl:PRIMARY};
    await assert.rejects(h.run("proxy('/v1/translate',{paragraph:'fixture'},settingsValue,null,'test')"),error=>error.code===code);
    assert.equal(h.calls.length,1);
    assert.equal(h.count(LOCAL+'/v1/health'),0);
    assert.equal(h.count(LOCAL+'/v1/translate'),0);
  });
}
for(const code of ['daily_cap','budget_store_error'])for(const fallbackCode of ['daily_cap','budget_store_error','upstream_error','rate_limit','invalid_request']){
  await test(code+' + '+fallbackCode+': keep both causes without automatic third translation',async()=>{
    const h=fixture({primary:()=>failure(code),local:()=>failure(fallbackCode)});
    const data=(await h.paragraph('p')).data;
    assert.equal(data.status,'error');
    assert.equal(data.error.code,code);
    assert.equal(data.error.primaryCode,code);
    assert.equal(data.error.fallbackCode,fallbackCode);
    assert.equal(data.error.primaryStatus,503);
    assert.equal(data.error.fallbackStatus,503);
    assert.equal(data.route,'local');
    assert.equal(data.provider,null);
    assert.equal(data.model,null);
    assert.equal(data.primaryCode,code);
    assert.equal(data.fallbackCode,fallbackCode);
    if(code==='budget_store_error'){
      assert.doesNotMatch(data.error.primaryMessage,/额度.*(?:用完|耗尽|恢复)/);
      assert.equal(h.session['doc:1'].dailyCap,false);
    }
    assert.ok(data.error.fallbackMessage);
    assert.ok(h.run('__qaTrace.getEvents()').some(event=>event.paragraphId==='p'&&event.primaryCode===code&&event.fallbackCode===fallbackCode&&event.route==='local'));
    await h.advance(65000);
    assert.equal(h.count(PRIMARY+'/v1/translate'),1);
    assert.equal(h.count(LOCAL+'/v1/translate'),1);
  });
}
for(const [name,options]of [
  ['primary daily_cap + local upstream_error',{primary:()=>failure('daily_cap'),local:()=>failure('upstream_error')}],
  ['primary budget_store_error + local health failure',{primary:()=>failure('budget_store_error'),health:()=>json({ok:false,mode:'live'})}],
  ['health ok + local translation failure',{primary:()=>failure('budget_store_error'),local:()=>failure('invalid_request')}]
]){
  await test(name+': repeated scheduling keeps failure without requests; next UTC day starts at primary',async()=>{
    const h=fixture(options);
    const first=(await h.paragraph('p')).data;
    assert.equal(first.status,'error');
    assert.equal(first.translation,'');
    assert.ok(first.error.primaryCode);
    assert.ok(first.error.fallbackCode);
    const plain=value=>JSON.parse(JSON.stringify(value));
    const callsAfterFirst=h.calls.length,firstError=plain(first.error);
    for(const delay of [0,65000]){
      await h.advance(delay);
      const repeated=(await h.paragraph('p')).data;
      assert.equal(repeated.status,'error');
      assert.equal(repeated.translation,'');
      assert.notEqual(repeated.alignmentReady,true);
      assert.deepEqual(plain(repeated.error),firstError);
      assert.deepEqual(plain(h.session['doc:1'].paragraphs.p.error),firstError);
      assert.equal(h.calls.length,callsAfterFirst);
    }
    const primaryBefore=h.count(PRIMARY+'/v1/translate'),localBefore=h.count(LOCAL+'/v1/translate'),healthBefore=h.count(LOCAL+'/v1/health');
    h.stubs.set(PRIMARY+'/v1/translate',(_url,init)=>success('cloud','cloud-model',init));
    await h.advance(86400000-h.run('Date.now()')%86400000);
    const recovered=(await h.paragraph('p')).data;
    assert.deepEqual(source(recovered),expected('primary'));
    assert.equal(recovered.status,'translated');
    assert.equal(recovered.translation,'cloud complete');
    assert.equal(h.count(PRIMARY+'/v1/translate'),primaryBefore+1);
    assert.equal(h.count(LOCAL+'/v1/translate'),localBefore);
    assert.equal(h.count(LOCAL+'/v1/health'),healthBefore);
    await h.paragraph('p');
    assert.equal(h.count(PRIMARY+'/v1/translate'),primaryBefore+1);
  });
}
await test('explicit manual retry of compound failure uses same-day local route once',async()=>{
  const h=fixture({primary:()=>failure('daily_cap'),local:()=>failure('upstream_error')});
  assert.equal((await h.paragraph('p')).data.status,'error');
  h.stubs.set(LOCAL+'/v1/translate',(_url,init)=>success('local','local-model',init));
  const retry=(await h.paragraph('p',{manualRetry:true})).data;
  assert.equal(retry.status,'translated');
  assert.deepEqual(source(retry),expected('local','daily_cap'));
  assert.equal(h.count(PRIMARY+'/v1/translate'),1);
  assert.equal(h.count(LOCAL+'/v1/translate'),2);
});
await test('cancel during local request aborts it; manual retry uses fresh signal and no second switch',async()=>{
  let localSignal;
  const h=fixture({primary:()=>failure('daily_cap'),local:(_url,init)=>{
    localSignal=init.signal;
    return new Promise((resolve,reject)=>init.signal.addEventListener('abort',()=>reject(init.signal.reason),{once:true}));
  }});
  const work=h.paragraph('p');await h.flush();
  assert.equal(h.count(LOCAL+'/v1/translate'),1);
  await h.send({type:'STOP',docId:'old'});
  assert.equal((await work).data.status,'cancelled');
  assert.equal(localSignal.aborted,true);
  await h.advance(65000);
  assert.equal(h.calls.length,3);
  h.stubs.set(LOCAL+'/v1/translate',(_url,init)=>{assert.equal(init.signal.aborted,false);return success('local','local-model',init);});
  const retry=(await h.paragraph('p',{retryAttempt:1})).data;
  assert.equal(retry.status,'translated');
  assert.equal(h.count(PRIMARY+'/v1/translate'),1);
  assert.equal(h.count(LOCAL+'/v1/translate'),2);
  await h.paragraph('p',{retryAttempt:2});
  assert.equal(h.calls.length,4);
});
await test('existing manual retry button retries budget-store fallback failure only on local route',async()=>{
  const h=fixture({primary:()=>failure('budget_store_error'),local:()=>failure('upstream_error')});
  const content=contentHarness({request:message=>h.send(message)});
  const work=content.start();await h.advance(200);await work;
  const button=content.shadow.querySelector('.retry');
  assert.ok(button);
  for(const [id,timer]of [...content.timers])if([15000,45000].includes(timer.ms)){
    content.timers.delete(id);timer.fn();
  }
  await h.advance(200);await content.flush();
  await h.advance(65000);
  assert.equal(h.calls.length,3);
  h.stubs.set(LOCAL+'/v1/translate',(_url,init)=>success('local','local-model',init));
  const retry=content.click(button);await h.advance(200);await retry;
  assert.equal(content.shadow.querySelector('.translation').textContent,'local complete');
  assert.equal(h.count(PRIMARY+'/v1/translate'),1);
  assert.equal(h.count(LOCAL+'/v1/translate'),2);
});
await test('failed health is shared/cached for 60000 ms, survives restart, then one shared probe may recover',async()=>{
  const h=fixture({primary:()=>failure('budget_store_error'),health:()=>json({ok:false,mode:'live'})});
  await h.paragraph('p');
  const firstProbeTime=h.run('Date.now()');
  const next=fixture({primary:()=>failure('budget_store_error')});
  Object.assign(next.session,structuredClone(h.session));
  assert.equal((await next.paragraph('restart')).data.status,'error');
  assert.equal(next.calls.length,0);
  await h.paragraph('q');
  await h.advance(59000-(h.run('Date.now()')-firstProbeTime));
  await h.paragraph('r');
  assert.equal(h.count(LOCAL+'/v1/health'),1);
  await h.advance(1000);
  let release;
  h.stubs.set(LOCAL+'/v1/health',()=>new Promise(resolve=>release=resolve));
  const a=h.paragraph('s');await h.flush();
  const b=h.paragraph('t');await h.flush();
  assert.equal(h.count(LOCAL+'/v1/health'),2);
  release(json({ok:true,mode:'live'}));
  await h.advance(200);
  assert.equal((await a).data.route,'local');
  assert.equal((await b).data.route,'local');
  assert.equal(h.count(PRIMARY+'/v1/translate'),1);
  assert.equal(h.count(LOCAL+'/v1/translate'),2);
  await h.paragraph('u');
  assert.equal(h.count(LOCAL+'/v1/health'),2);
});
console.log(`SUMMARY ${passes} passed, ${failures} failed`);
process.exitCode=failures?1:0;
