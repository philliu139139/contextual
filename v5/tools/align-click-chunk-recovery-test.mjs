// Real background -> Worker handler -> chunk retries, with no listening socket or external model.
import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';
import vm from 'node:vm';
import {fetchHandler} from '../../proxy/src/index.js';
import {ALIGN_PROMPT_V4} from '../../proxy/src/align.js';
import {harness} from './scheduler-test.mjs';

for(const phrase of ['不要代码围栏','不要缩进','不要换行'])assert.ok(ALIGN_PROMPT_V4.includes(phrase));
const h=harness({latency:1}),http=[],models=new Map(),cache=new Map();
const paragraph=['甲','乙','丙'].map(ch=>ch.repeat(100)+'。').join('');
const authority='Alpha. Beta. Gamma.';
const env={
  PROVIDER:'workers-ai',LOCAL_DEV:'1',GLOBAL_NEURON_CAP:'8000',
  CACHE:{
    async get(key,type){const value=cache.get(key);return value==null?null:type==='json'?JSON.parse(value):value},
    async put(key,value){cache.set(key,value)},
  },
  AI:{async run(_model,args){
    const input=JSON.parse(args.messages[1].content),ch=input.text[0],n=(models.get(ch)||0)+1;
    models.set(ch,n);
    if(ch==='乙'&&n===1)return {response:'{"pairs":[["乙",'};
    const english={甲:'Alpha',乙:'Beta',丙:'Gamma'}[ch];
    return {response:JSON.stringify({pairs:[[ch,english]],groups:[]}),usage:{neurons:1}};
  }},
};
Object.assign(h.ctx,{crypto:webcrypto});
vm.runInContext(`
 settings=async()=>({proxyUrl:'http://127.0.0.1:8787',excludedHosts:[]});
 dictionary=async()=>({});persistDoc=async()=>{};docFor=async t=>docs.get(t);
 chrome.runtime.sendMessage=async()=>{};chrome.tabs.sendMessage=async()=>{};
 chrome.sidePanel={setOptions:async()=>{},open:async()=>{}};
`,h.ctx);
h.ctx.fetch=async(url,init)=>{
  const body=JSON.parse(init.body);http.push({url,body});
  if(url.endsWith('/translate'))return new Response(JSON.stringify({translation:authority}));
  return fetchHandler(new Request(url,{
    ...init,headers:{'Content-Type':'application/json',Origin:'http://localhost:8787',
      'X-Install-Id':webcrypto.randomUUID(),'X-Request-Id':webcrypto.randomUUID()},
  }),env);
};
const sender={tab:{id:1},frameId:0,url:'https://fixture.test/article'};
const reply=await h.send({type:'PARAGRAPH_REQUEST',docId:'doc',paragraphId:'long',hash:'long',
  paragraph,priority:'visible'},sender);
assert.equal(reply.data.status,'translated');
assert.equal(http.filter(e=>e.url.endsWith('/align')).length,0);
const click=()=>h.send({type:'WORD_CLICK',docId:'doc',paragraphId:'long',token:{w:'甲',i:0}},sender);
await click();
// Worker crypto/model promises settle on the host event loop rather than the scheduler's fake clock.
for(let i=0;i<200&&!vm.runInContext('docs.get(1).paragraphs.long.alignmentReady',h.ctx);i++){
  await new Promise(resolve=>setImmediate(resolve));await h.flush();
}
assert.ok(paragraph.length>=300);
assert.equal(http.filter(e=>e.url.endsWith('/align')).length,1,'Worker retries do not cause a second client HTTP request');
// Each 100-char sentence hard-splits into 3 chunks at maxTokens=36 → 9 total.
// Mock truncates only the first 乙 call; the other two 乙 chunks succeed once, then one retry.
assert.deepEqual(Object.fromEntries(models),{甲:3,乙:4,丙:3},'9 chunks; only the truncated 乙 chunk is resent within one extra round');
assert.equal([...models.values()].reduce((a,b)=>a+b,0),10,'total model calls = 3+4+3');
const aligned=vm.runInContext('docs.get(1).paragraphs.long',h.ctx);
assert.equal(aligned.status,'ok');
assert.equal(aligned.partial,false);
assert.equal(aligned.translation,authority);
await click();
await h.advance(1000);
assert.equal(http.filter(e=>e.url.endsWith('/align')).length,1,'ready paragraph reuses its result');
console.log('PASS align-click-chunk-recovery: 303 chars→9 chunks, click=1 HTTP, model calls=3/4/3, ready click=0 new');
