// Option A scroll/read gate: many visible and prefetched translations produce zero /v1/align calls.
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {harness} from './scheduler-test.mjs';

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
    if(String(url).endsWith('/translate'))return {ok:true,status:200,json:async()=>({translation:'Translated paragraph.'})};
    return {ok:true,status:200,json:async()=>({translation:'Translated paragraph.',links:[],groups:[],partial:false})};
  };
`,h.ctx);

const sender={tab:{id:1},frameId:0,url:'https://fixture.test/article'};
const requests=[];
for(let i=0;i<8;i++)requests.push(h.send({
  type:'PARAGRAPH_REQUEST',docId:'doc',paragraphId:'v'+i,hash:'hv'+i,paragraph:'可见中文段落'+i,priority:'visible',
},sender));
for(let i=0;i<12;i++)requests.push(h.send({
  type:'PARAGRAPH_REQUEST',docId:'doc',paragraphId:'b'+i,hash:'hb'+i,paragraph:'预取中文段落'+i,priority:'background',
},sender));
const replies=await h.drain(requests);
assert.ok(replies.every(r=>r.data.status==='translated'));
assert.ok(events.some(e=>String(e.url).endsWith('/translate')));
assert.equal(events.filter(e=>String(e.url).endsWith('/align')).length,0,'translation queue never starts align');

for(let i=0;i<20;i++){
  await h.send({type:'PRIORITY_PROMOTE',docId:'doc',paragraphId:(i<8?'v':'b')+(i%8),hash:(i<8?'hv':'hb')+(i%8)},sender);
}
await h.advance(10000);
assert.equal(events.filter(e=>String(e.url).endsWith('/align')).length,0,'scroll/promote of visible and background paragraphs stays translate-only');

await h.send({type:'WORD_CLICK',docId:'doc',paragraphId:'v0',token:{w:'可',i:0}},sender);
await h.advance(100);
assert.equal(events.filter(e=>String(e.url).endsWith('/align')).length,1,'only the click crosses the align boundary');
console.log('PASS align-scroll-zero: 20 translated paragraphs + promotion = 0 align; click = 1');
