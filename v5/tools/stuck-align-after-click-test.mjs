// After cancel demote, WORD_CLICK must re-dispatch exactly one /v1/align (no duplicate).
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
      const body=JSON.parse(init.body);events.push({url,body});
      if(url.endsWith('/translate'))return {ok:true,json:async()=>({translation:'Early English.'})};
      return new Promise((resolve,reject)=>{
        globalThis.releaseAlign=()=>resolve({ok:true,json:async()=>({translation:'Early English.',links:[],groups:[]})});
        init.signal?.addEventListener('abort',()=>reject(init.signal.reason),{once:true});
      });
    };
  `,h.ctx);
  const sender={tab:{id:1},frameId:0,url:'https://fixture.test/article'};
  return {...h,events,sender,
    aligns:()=>events.filter(e=>String(e.url).endsWith('/align')),
    request:()=>h.send({type:'PARAGRAPH_REQUEST',docId:'doc',paragraphId:'vis',hash:'h-vis',paragraph:'中文测试段落内容足够长',priority:'visible'},sender)};
}

const h=setup();
let reply;const work=h.request().then(r=>{reply=r;});
for(let i=0;i<200&&reply===undefined;i++)await h.advance(10);
await work;
assert.equal(reply.data.status,'translated');
await h.advance(30);
assert.ok(h.aligns().length>=1,'initial visible align must start');
await h.send({type:'PREFETCH_CANCEL',docId:'doc',keepParagraphs:[]},h.sender);
vm.runInContext(`for(const b of [...inflightBatches])if(b.kind==='align')b.controller.abort(Object.assign(new Error('cancelled'),{code:'cancelled'}));`,h.ctx);
await h.advance(50);
const n=h.aligns().length;
await h.send({type:'WORD_CLICK',docId:'doc',paragraphId:'vis',token:{w:'中',i:0},lexicon:{pinyin:'zhōng'}},h.sender);
await h.advance(200);
assert.equal(h.aligns().length,n+1,'WORD_CLICK must dispatch exactly one fresh /v1/align after cancel demote');
h.ctx.releaseAlign();
await h.advance(50);
assert.equal(h.aligns().length,n+1,'no duplicate align after release');
console.log('PASS stuck-align-after-click: align before=%d after=%d (exactly +1)',n,h.aligns().length);
