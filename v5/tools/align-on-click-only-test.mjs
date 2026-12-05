// Option A: translation never starts alignment; a word click owns the one align attempt.
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {harness} from './scheduler-test.mjs';

function setup(){
  const h=harness({latency:1}),events=[],partials=[],panels=[];
  Object.assign(h.ctx,{events,partials,panels});
  vm.runInContext(`
    settings=async()=>({proxyUrl:'http://127.0.0.1:8787',excludedHosts:[]});
    dictionary=async()=>({});persistDoc=async()=>{};docFor=async t=>docs.get(t);
    chrome.runtime.sendMessage=async m=>{panels.push(m);};
    chrome.tabs.sendMessage=async(t,m)=>partials.push(m);
    chrome.sidePanel={setOptions:async()=>{},open:async()=>{}};
    console.warn=()=>{};
    globalThis.alignMode='hold';
    fetch=async(url,init)=>{
      const body=JSON.parse(init.body);events.push({url,body});
      if(String(url).endsWith('/translate'))return {ok:true,status:200,json:async()=>({translation:'Tea is a traditional drink.'})};
      if(alignMode==='network_fail')throw new TypeError('offline');
      if(alignMode==='mixed'){
        if(events.filter(e=>e.url.endsWith('/align')).length===1)throw new TypeError('offline');
        return {ok:false,status:429,headers:{get:()=> '1'},json:async()=>({code:'rate_limit'})};
      }
      if(alignMode==='hold')return new Promise(resolve=>{
        globalThis.releaseAlign=()=>resolve({ok:true,status:200,json:async()=>({translation:'Tea is a traditional drink.',links:[],groups:[],partial:false})});
      });
      return {ok:true,status:200,json:async()=>({translation:'Tea is a traditional drink.',links:[],groups:[],partial:false})};
    };
  `,h.ctx);
  const sender={tab:{id:1},frameId:0,url:'https://fixture.test/article'};
  const request=(paragraphId='p',paragraph='茶是中国的传统饮料。')=>h.send({
    type:'PARAGRAPH_REQUEST',docId:'doc',paragraphId,hash:'h-'+paragraphId,paragraph,priority:'visible',
  },sender);
  return {
    ...h,events,partials,panels,sender,request,
    aligns:()=>events.filter(e=>String(e.url).endsWith('/align')),
    click:(paragraphId='p')=>h.send({type:'WORD_CLICK',docId:'doc',paragraphId,token:{w:'茶',i:0},lexicon:{pinyin:'chá'}},sender),
  };
}

{
  const h=setup();
  const [reply]=await h.drain([h.request()]);
  assert.equal(reply.data.status,'translated');
  assert.equal(h.aligns().length,0,'visible translate must not auto-align');

  await h.send({type:'PRIORITY_PROMOTE',docId:'doc',paragraphId:'p',hash:'h-p'},h.sender);
  await h.advance(3000);
  assert.equal(h.aligns().length,0,'promotion alone must not start align');

  await h.click();
  await h.advance(100);
  assert.equal(h.aligns().length,1,'one word click starts exactly one align');
  const waitItem=h.panels.find(m=>m.type==='PANEL_WORD')?.item;assert.equal(waitItem?.sentenceEn,'Tea is a traditional drink.','waiting card keeps sentence EN');assert.equal(waitItem?.alignNote,'Not ready yet','waiting card shows 还没好 as alignNote');

  await h.click();
  await h.advance(100);
  assert.equal(h.aligns().length,1,'same-paragraph click while in flight reuses the running align');

  vm.runInContext('releaseAlign()',h.ctx);
  await h.advance(100);
  assert.equal(h.aligns().length,1);
  assert.equal(vm.runInContext('docs.get(1).paragraphs.p.alignmentReady',h.ctx),true);
  assert.ok(h.partials.some(m=>m.type==='PARAGRAPH_ALIGNED'&&m.status==='ok'));

  await h.click();
  await h.advance(100);
  assert.equal(h.aligns().length,1,'click after alignment-ready is a cache/memory reuse');
  console.log('PASS align-on-click-only: visible/promote=0, first click=1, concurrent/ready clicks=0 new');
}

{
  const h=setup();
  h.ctx.alignMode='ok';
  await h.drain([h.request('rebuilt')]);
  vm.runInContext('clearDeferred(1)',h.ctx);
  assert.equal(vm.runInContext('deferredParagraphs.size',h.ctx),0,'deferred pending is gone before click');
  await Promise.all([h.click('rebuilt'),h.click('rebuilt')]);
  await h.advance(100);
  assert.equal(h.aligns().length,1,'click rebuilds a cleared deferred pending from docs and aligns once');
  assert.equal(vm.runInContext('docs.get(1).paragraphs.rebuilt.alignmentReady',h.ctx),true);
  console.log('PASS align-on-click-only: cleared deferred is rebuilt from the document snapshot');
}

{
  const h=setup();
  await h.drain([h.request('paused')]);
  vm.runInContext('alignPausedUntil=Date.now()+60000',h.ctx);
  await h.click('paused');
  await h.click('paused');
  await h.advance(1000);
  assert.equal(h.aligns().length,0,'repeated clicks reuse the deferred timer while the align window is paused');
  await h.advance(60000);
  assert.equal(h.aligns().length,1,'one deferred timer starts one align after pause expiry');
  h.ctx.releaseAlign();
  await h.advance(100);
  console.log('PASS align-on-click-only: repeated clicks reuse a window-deferred attempt');
}

{
  const h=setup();
  h.ctx.alignMode='network_fail';
  const long='茶'.repeat(320);
  await h.drain([h.request('long',long)]);
  await h.click('long');
  await h.advance(7000);
  const aligns=h.aligns();
  assert.equal(aligns.length,2,'one click permits at most the initial align request plus one retry');
  assert.equal(aligns[0].body.paragraph.length,320,'long paragraph is sent as one authoritative align request');
  assert.equal(vm.runInContext('docs.get(1).paragraphs.long.status',h.ctx),'offline');
  console.log('PASS align-on-click-only: long-paragraph client retry budget is 1+1 HTTP requests');
}

{
  const h=setup();
  h.ctx.alignMode='mixed';
  await h.drain([h.request('mixed')]);
  await h.click('mixed');
  await h.advance(10000);
  assert.equal(h.aligns().length,2,'network retry and rate-limit redrive share one extra round');
  assert.equal(vm.runInContext('docs.get(1).paragraphs.mixed.status',h.ctx),'error');
  console.log('PASS align-on-click-only: mixed failures cannot multiply retry layers');
}

{
  const h=setup();
  await h.drain([h.request('refetch')]);
  await h.click('refetch');
  await h.drain([h.request('refetch')]);
  await h.click('refetch');
  await h.advance(200);
  assert.equal(h.aligns().length,1,'a translation refetch cannot replace the running pending and create a duplicate');
  h.ctx.releaseAlign();
  await h.advance(100);
  assert.equal(vm.runInContext('docs.get(1).paragraphs.refetch.alignmentReady',h.ctx),true);
  await h.drain([h.request('refetch')]);
  await h.click('refetch');
  await h.advance(200);
  assert.equal(h.aligns().length,1,'a ready paragraph stays aligned through a translation refetch');
  console.log('PASS align-on-click-only: refetch preserves running and ready paragraph alignment');
}
