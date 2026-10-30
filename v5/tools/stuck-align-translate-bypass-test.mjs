// Promoted/clicked align must not be starved indefinitely by an in-flight translate.
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {harness} from './scheduler-test.mjs';

function setup(){
  const h=harness({latency:1}),events=[];
  Object.assign(h.ctx,{events});
  vm.runInContext(`
    settings=async()=>({proxyUrl:'http://127.0.0.1:8787',excludedHosts:[]});
    dictionary=async()=>({});persistDoc=async()=>{};docFor=async t=>docs.get(t);
    chrome.runtime.sendMessage=async()=>{};chrome.tabs.sendMessage=async()=>{};
    chrome.sidePanel={setOptions:async()=>{},open:async()=>{}};
    console.warn=()=>{};
    fetch=async(url,init)=>{
      const body=JSON.parse(init.body);events.push({url,body,at:Date.now()});
      if(url.endsWith('/translate'))return {ok:true,json:async()=>({translation:'Early English.'})};
      return {ok:true,json:async()=>({translation:'Early English.',links:[{t:'0',e:'Early',span:[0,5]}],groups:[]})};
    };
  `,h.ctx);
  const sender={tab:{id:1},frameId:0,url:'https://fixture.test/article'};
  return {h,events,sender,
    aligns:()=>events.filter(e=>String(e.url).endsWith('/align')),
    request:(id,priority='visible',paragraph='中文测试段落内容足够长')=>
      h.send({type:'PARAGRAPH_REQUEST',docId:'doc',paragraphId:id,hash:'h-'+id,paragraph,priority},sender)};
}

const {h,events,sender,aligns,request}=setup();
const [bg]=await h.drain([request('bg','background')]);
assert.equal(bg.data.status,'translated');
assert.equal(aligns().length,0,'background stays deferred until click');

vm.runInContext(`
  const saved=fetch;
  fetch=async(url,init)=>{
    const body=JSON.parse(init.body);
    if(url.endsWith('/translate')){
      events.push({url,body,at:Date.now()});
      return new Promise((resolve,reject)=>{
        globalThis.releaseT=()=>resolve({ok:true,json:async()=>({translation:'Blocker.'})});
        init.signal?.addEventListener('abort',()=>reject(init.signal.reason),{once:true});
      });
    }
    return saved(url,init);
  };
`,h.ctx);

const blocker=request('block','visible','挡住对齐的可见翻译段落');
await h.advance(30);
assert.ok(vm.runInContext('translatePending()',h.ctx),'translate must be in flight');

await h.send({type:'PRIORITY_PROMOTE',docId:'doc',paragraphId:'bg',hash:'h-bg'},sender);
await h.advance(1000);
assert.equal(aligns().length,0,'promote alone cannot bypass translate by starting align');
await h.send({type:'WORD_CLICK',docId:'doc',paragraphId:'bg',token:{w:'中',i:0}},sender);
// Bound: promoted align must start within a few seconds even while translatePending.
await h.advance(3000);
assert.equal(aligns().length,1,'clicked align starts exactly once within ~3s despite in-flight translate');

h.ctx.releaseT();
await h.drain([blocker]);
await h.advance(200);
console.log('PASS stuck-align-translate-bypass: aligns=%d while translate was pending',aligns().length);
