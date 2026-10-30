// Audit lead 2: after alignmentTight defers an align, click + window expiry must send exactly one /v1/align.
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {harness} from './scheduler-test.mjs';

function setup(){
  const h=harness({latency:1}),events=[],partials=[];
  Object.assign(h.ctx,{events,partials});
  vm.runInContext(`
    settings=async()=>({proxyUrl:'http://127.0.0.1:8787',excludedHosts:[]});
    dictionary=async()=>({});persistDoc=async()=>{};docFor=async t=>docs.get(t);
    chrome.runtime.sendMessage=async()=>{};
    chrome.tabs.sendMessage=async(t,m)=>partials.push(m);
    chrome.sidePanel={setOptions:async()=>{},open:async()=>{}};
    console.warn=()=>{};
    fetch=async(url,init)=>{
      const body=JSON.parse(init.body);events.push({url,body});
      if(String(url).endsWith('/translate'))return {ok:true,json:async()=>({translation:'Window English.'})};
      return {ok:true,json:async()=>({translation:'Window English.',links:[{t:'0',e:'Window',span:[0,6]}],groups:[],partial:false})};
    };
  `,h.ctx);
  const sender={tab:{id:1},frameId:0,url:'https://fixture.test/article'};
  return {h,events,partials,sender,
    aligns:()=>events.filter(e=>String(e.url).endsWith('/align')),
    request:()=>h.send({type:'PARAGRAPH_REQUEST',docId:'doc',paragraphId:'vis',hash:'h-vis',paragraph:'中文测试段落内容足够长',priority:'visible'},sender)};
}

const {h,partials,sender,aligns,request}=setup();

// Use alignPausedUntil so alignmentTight() is true without relying on 27 starts
// (drain() would otherwise compress the 60s retry timer into the initial request).
vm.runInContext('alignPausedUntil=Date.now()+60000',h.ctx);
assert.ok(vm.runInContext('alignmentTight()',h.ctx),'window must be tight');

let reply;
const work=request().then(r=>{reply=r;});
// Controlled advances only — do not drain(), which jumps to the 60s tight-retry timer.
for(let i=0;i<100&&reply===undefined;i++)await h.advance(20);
await work;
assert.equal(reply.data.status,'translated');
assert.equal(aligns().length,0,'no /v1/align while alignmentTight');
assert.ok(vm.runInContext('[...deferredParagraphs.values()].some(p=>p.msg.paragraphId==="vis"&&!p.timer)',h.ctx),
  'translation alone stores deferred without starting an align timer');

await h.send({type:'WORD_CLICK',docId:'doc',paragraphId:'vis',token:{w:'中',i:0},lexicon:{pinyin:'zhōng'}},sender);
await h.advance(100);
assert.equal(aligns().length,0,'still deferred until pause/window passes');
assert.ok(vm.runInContext('[...deferredParagraphs.values()].some(p=>p.msg.paragraphId==="vis"&&p.timer)',h.ctx),
  'clicked align holds a retry timer while the window is tight');

// Expire alignPausedUntil (and any alignStarts window).
await h.advance(61000);
assert.equal(aligns().length,1,'exactly one /v1/align after window passes');
await h.advance(50);
const para=vm.runInContext('docs.get(1).paragraphs.vis',h.ctx);
assert.ok(para.status==='ok'||para.alignmentReady===true,'paragraph must reach aligned, not stuck 还没好');
assert.notEqual(para.status,'translated');
assert.ok(partials.some(m=>m.type==='PARAGRAPH_ALIGNED'&&(m.status==='ok'||m.status==='align_failed')));
assert.equal(aligns().length,1,'no duplicate align');
console.log('PASS stuck-align-window-deferred: one align after window, status=%s',para.status);
