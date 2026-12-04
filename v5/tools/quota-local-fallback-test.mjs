import assert from 'node:assert/strict';
import {harness} from './streaming-integ-harness.mjs';

globalThis.fetch=async()=>{throw new Error('Network guard: no unstubbed fetch allowed');};
console.log('Network guard: global fetch denied; VM fetch permits exact stub URLs only.');
const PRIMARY='https://contextual-proxy.adark7.workers.dev';
const LOCAL='http://127.0.0.1:8787';
const json=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:{'content-type':'application/json'}});
const failure=(code,status=429)=>json({code,message:code+' fixture'},status);
const success=(stream=false)=>stream
  ?new Response('data: {"text":"Local "}\n\ndata: {"translation":"Local complete","provider":"fixture-provider","model":"fixture-model"}\n\n',{headers:{'content-type':'text/event-stream'}})
  :json({translation:'Local complete',provider:'fixture-provider',model:'fixture-model'});
let failures=0,passes=0;
async function test(name,fn){try{await fn();passes++;console.log('PASS',name);}catch(error){failures++;console.log('FAIL',name,error.stack);}}
function fixture({primary=()=>failure('daily_cap'),health=()=>json({ok:true,mode:'live'}),local=(_url,init)=>success(JSON.parse(init.body).stream)}={}){
  const h=harness(),calls=[];
  h.chrome.storage.local.get=async defaults=>({...defaults,installId:'test',proxyUrl:PRIMARY,qaTraceEnabled:true});
  const stubs=new Map([[PRIMARY+'/v1/translate',primary],[PRIMARY+'/v1/align',primary],[LOCAL+'/v1/health',health],[LOCAL+'/v1/translate',local]]);
  h.context.fetch=async(url,init={})=>{
    const stub=stubs.get(String(url));
    if(!stub)throw new Error('Network guard: unstubbed URL');
    calls.push({url:String(url),init});
    return stub(url,init);
  };
  h.context.routeSettings={proxyUrl:PRIMARY};
  h.context.payload={paragraph:'fixture',lang:'zh',target:'en'};
  h.context.deltas=[];
  h.context.signal=null;
  const translate=(stream=false)=>h.run(`proxy('/v1/translate',payload,routeSettings,{paragraphId:'p'},'test',signal,${stream},text=>deltas.push(text))`);
  return {...h,calls,translate,stubs};
}
for(const code of ['daily_cap','budget_store_error'])for(const stream of [false,true]){
  await test(`${code}: ${stream?'SSE':'JSON'} fallback, response source and trace`,async()=>{
    const h=fixture({primary:()=>failure(code,code==='daily_cap'?429:503)});
    const result=await h.translate(stream);
    assert.equal(result.translation,'Local complete');
    assert.equal(result.route,'local');
    assert.equal(result.provider,'fixture-provider');
    assert.equal(result.model,'fixture-model');
    assert.deepEqual(h.calls.map(call=>call.url),[PRIMARY+'/v1/translate',LOCAL+'/v1/health',LOCAL+'/v1/translate']);
    assert.equal(h.calls[1].init.method,'GET');
    if(stream){assert.equal(h.calls[2].init.headers.Accept,'text/event-stream');assert.equal(JSON.parse(h.calls[2].init.body).stream,true);assert.deepEqual([...h.context.deltas],['Local ']);}
    const trace=h.run('__qaTrace.getEvents()');
    assert.ok(trace.some(event=>event.event==='done'&&event.route==='local'&&event.provider==='fixture-provider'&&event.model==='fixture-model'));
    assert.ok(trace.some(event=>event.primaryCode===code));
  });
}
await test('same UTC day skips capped primary, health cached, next UTC day tries primary',async()=>{
  const h=fixture();await h.translate();
  await h.translate();
  assert.equal(h.calls.filter(call=>call.url===PRIMARY+'/v1/translate').length,1);
  assert.equal(h.calls.filter(call=>call.url===LOCAL+'/v1/health').length,1);
  await h.advance(86400000);
  h.stubs.set(PRIMARY+'/v1/translate',()=>json({translation:'Primary complete',provider:'cloud',model:'cloud-model'}));
  const result=await h.translate();
  assert.equal(result.route,'primary');assert.equal(result.model,'cloud-model');
  assert.equal(h.calls.filter(call=>call.url===PRIMARY+'/v1/translate').length,2);
});
await test('session routing survives background restart',async()=>{
  const first=fixture();await first.translate();await first.flush();
  const next=fixture();Object.assign(next.session,structuredClone(first.session));
  assert.equal((await next.translate()).route,'local');
  assert.deepEqual(next.calls.map(call=>call.url),[LOCAL+'/v1/translate']);
});
for(const code of ['rate_limit','upstream_error','invalid_request','cancelled','quota_exhausted']){
  await test(code+' does not switch',async()=>{
    const h=fixture({primary:()=>failure(code,code==='upstream_error'?503:429)});
    await assert.rejects(h.translate(),error=>error.code===code);
    assert.equal(h.calls.length,1);
  });
}
await test('AbortError does not switch',async()=>{
  const h=fixture({primary:()=>{throw new DOMException('aborted','AbortError');}});
  await assert.rejects(h.translate(),error=>error.code==='timeout');
  assert.equal(h.calls.length,1);
});
for(const health of [()=>json({ok:true,mode:'mock'}),()=>json({ok:false,mode:'live'}),()=>json({ok:true,mode:'live'},503),()=>{throw new TypeError('offline');}]){
  await test('unhealthy local route is terminal and health result is cached',async()=>{
    const h=fixture({health});
    for(let n=0;n<2;n++)await assert.rejects(h.translate(),error=>error.code==='daily_cap'&&error.primaryCode==='daily_cap'&&Boolean(error.fallbackCode));
    assert.equal(h.calls.filter(call=>call.url===LOCAL+'/v1/translate').length,0);
    assert.equal(h.calls.filter(call=>call.url===LOCAL+'/v1/health').length,1);
  });
}
await test('local route absent from safeHosts never probed',async()=>{
  const h=fixture();h.run("safeHosts.splice(safeHosts.indexOf('127.0.0.1:8787'),1)");
  await assert.rejects(h.translate(),error=>error.code==='daily_cap'&&error.primaryCode==='daily_cap'&&error.fallbackCode==='local_not_allowed');
  assert.equal(h.calls.length,1);
});
for(const fallbackCode of ['daily_cap','upstream_error','rate_limit','invalid_request']){
  await test('fallback '+fallbackCode+' retains both reasons without scheduler retries',async()=>{
    const h=fixture({primary:()=>failure('budget_store_error',503),local:()=>failure(fallbackCode,503)});
    const work=h.request();await h.flush();await h.advance(10000);
    const result=(await work).data;
    assert.equal(result.status,'error');assert.equal(result.error.code,'budget_store_error');
    assert.equal(result.error.primaryCode,'budget_store_error');assert.equal(result.error.fallbackCode,fallbackCode);
    assert.equal(result.error.primaryMessage.includes('额度用完'),false);
    assert.ok(result.error.message.startsWith(result.error.primaryMessage));
    assert.equal(h.calls.length,3);
    assert.ok(h.run('__qaTrace.getEvents()').some(event=>event.primaryCode==='budget_store_error'&&event.fallbackCode===fallbackCode));
  });
}
await test('cancel while health is pending settles immediately and sends no local translation',async()=>{
  let release;
  const h=fixture({health:()=>new Promise(resolve=>release=resolve)});
  const work=h.request();await h.flush();assert.equal(h.calls.length,2);
  await h.send({type:'STOP',docId:'old'});await h.flush();
  let settled=false;work.then(()=>settled=true);await h.flush();assert.equal(settled,true);
  assert.equal((await work).data.status,'cancelled');
  release(json({ok:true,mode:'live'}));await h.flush();
  assert.equal(h.calls.length,2);assert.equal(h.session['doc:1'],undefined);
});
await test('cancel during fallback stream preserves cancellation, no terminal quota or saved text',async()=>{
  let streamSignal;
  const h=fixture({local:(_url,init)=>{
    streamSignal=init.signal;
    return new Response(new ReadableStream({start(controller){
      controller.enqueue(new TextEncoder().encode('data: {"text":"Partial"}\n\n'));
      init.signal.addEventListener('abort',()=>controller.error(init.signal.reason),{once:true});
    }}),{headers:{'content-type':'text/event-stream'}});
  }});
  const work=h.request();await h.flush();assert.equal(h.calls.length,3);
  await h.send({type:'STOP',docId:'old'});await h.flush();
  assert.equal(streamSignal.aborted,true);assert.equal((await work).data.status,'cancelled');
  assert.equal(h.session['doc:1'],undefined);assert.equal(h.calls.length,3);
});
await test('batched paragraphs and stored/reused results retain response source without retranslating',async()=>{
  const h=fixture({local:(_url,init)=>{
    const body=JSON.parse(init.body);
    return json({translations:body.paragraphs.map((_,i)=>'Complete '+i),provider:'batch-provider',model:'batch-model'});
  }});
  const a=h.request('old',1,'a','background'),b=h.request('old',1,'b','background');
  await h.advance(200);
  for(const result of [(await a).data,(await b).data]){
    assert.equal(result.route,'local');assert.equal(result.provider,'batch-provider');assert.equal(result.model,'batch-model');
  }
  assert.equal(h.session['doc:1'].paragraphs.a.route,'local');
  assert.equal(h.session['doc:1'].paragraphs.a.model,'batch-model');
  const count=h.calls.length;
  const reused=(await h.request('old',1,'a')).data;
  assert.equal(reused.route,'local');assert.equal(h.calls.length,count);
});
await test('explicit local primary and align requests never switch',async()=>{
  const h=fixture({local:()=>failure('daily_cap')});
  h.context.routeSettings={proxyUrl:LOCAL};
  await assert.rejects(h.translate(),error=>error.code==='daily_cap');
  h.context.routeSettings={proxyUrl:PRIMARY};
  await assert.rejects(h.run("proxy('/v1/align',payload,routeSettings,null,'test')"),error=>error.code==='daily_cap');
  assert.deepEqual(h.calls.map(call=>call.url),[LOCAL+'/v1/translate',PRIMARY+'/v1/align']);
});
await test('default primary success exposes source; missing model stays null rather than inferred',async()=>{
  const h=fixture({primary:()=>json({translation:'Cloud complete',provider:'actual-cloud'})});
  h.context.routeSettings={};
  const result=await h.translate();
  assert.equal(result.route,'primary');assert.equal(result.provider,'actual-cloud');assert.equal(result.model,null);
  assert.equal(h.calls.length,1);
});
await test('SSE quota envelope switches once and concurrent later requests share health probe',async()=>{
  let release;
  const h=fixture({
    primary:()=>new Response('data: {"error":{"code":"daily_cap","message":"upstream quota fixture"}}\n\n',{headers:{'content-type':'text/event-stream'}}),
    health:()=>new Promise(resolve=>release=resolve)
  });
  const first=h.translate(true);await h.flush();
  const second=h.translate(true);await h.flush();
  assert.deepEqual(h.calls.map(call=>call.url),[PRIMARY+'/v1/translate',LOCAL+'/v1/health']);
  release(json({ok:true,mode:'live'}));
  for(const result of await Promise.all([first,second]))assert.equal(result.route,'local');
  assert.equal(h.calls.filter(call=>call.url===LOCAL+'/v1/translate').length,2);
});
console.log(`SUMMARY ${passes} passed, ${failures} failed`);
process.exitCode=failures?1:0;
