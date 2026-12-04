/**
 * TDD failing-first test for v5/background.js /v1/translate stampZh wiring.
 */
import assert from 'node:assert/strict';
import {harness} from './streaming-integ-harness.mjs';

globalThis.fetch=async()=>{throw new Error('Network guard: no unstubbed fetch allowed');};
const LOCAL='http://127.0.0.1:8787';
const json=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:{'content-type':'application/json'}});
const plain=value=>JSON.parse(JSON.stringify(value));

const DICT={
  茶:[3,900,['cha2','tea / tea plant','杯']],
  中国:[1,200,['zhong1 guo2','China','']]
};

function fixture({translate=(_u,init)=>{
  const body=JSON.parse(init.body);
  if(Array.isArray(body.paragraphs))return json({translations:body.paragraphs.map(p=>'EN:'+p)});
  return json({translation:'EN:'+body.paragraph});
},align=()=>json({links:[],groups:[],status:'ok'})}={}){
  const h=harness(),calls=[];
  h.chrome.storage.local.get=async defaults=>({...defaults,installId:'test',proxyUrl:LOCAL,qaTraceEnabled:false});
  h.context.dictFixture=DICT;
  h.run('dictionary=async()=>JSON.parse(JSON.stringify(dictFixture));');
  h.context.fetch=async(url,init={})=>{
    const u=String(url);
    const body=init.body?JSON.parse(init.body):null;
    calls.push({url:u,body,signal:init.signal});
    if(u===LOCAL+'/v1/translate')return translate(url,init);
    if(u===LOCAL+'/v1/align')return align(url,init);
    throw new Error('Network guard: unstubbed URL '+u);
  };
  const sendMsg=(msg,tabId=1)=>h.send(msg,tabId);
  const cardEvents=()=>plain(h.messages.filter(m=>m.type==='PANEL_CARDS'));
  return {...h,calls,sendMsg,cardEvents};
}

let passes=0,failures=0;
async function test(name,fn){try{await fn();passes++;console.log('PASS',name);}catch(err){failures++;console.log('FAIL',name,err.stack);}}

await test('PARAGRAPH_REQUEST stamps /v1/translate payload once without mutating msg.paragraph or docs paragraph',async()=>{
  const h=fixture();
  const raw='茶叶最早起源于中国。这是第二句。';
  const msg={type:'PARAGRAPH_REQUEST',docId:'doc-1',paragraphId:'p1',hash:'h-p1',paragraph:raw,priority:'visible'};
  const work=h.sendMsg(msg,1);
  await h.advance(300);
  const res=(await work).data;
  assert.equal(res.status,'translated');

  const tCalls=h.calls.filter(c=>c.url.endsWith('/v1/translate'));
  const aCalls=h.calls.filter(c=>c.url.endsWith('/v1/align'));
  assert.equal(tCalls.length,1,'must send exactly one /v1/translate request');
  assert.equal(aCalls.length,0,'must not send /v1/align without click');

  const body=tCalls[0].body;
  const sent=typeof body.paragraph==='string'?body.paragraph:body.paragraphs?.[0];
  assert.equal(typeof sent,'string');
  assert.ok(sent.startsWith('【1】'),'sent payload must start with 【1】');
  assert.ok(sent.includes('【2】'),'sent payload must include 【2】');
  assert.ok(sent.includes('茶叶最早起源于中国。'),'sent payload must retain sentence 1');
  assert.ok(sent.includes('这是第二句。'),'sent payload must retain sentence 2');
  assert.equal(sent,'【1】茶叶最早起源于中国。【2】这是第二句。');

  assert.equal(msg.paragraph,raw,'caller msg.paragraph must remain unstamped');
  const stored=h.run('docs.get(1).paragraphs.p1');
  assert.equal(stored.paragraph,raw,'docs paragraph must remain unstamped');
  assert.equal(stored.hash,'h-p1');

  const pushes=h.cardEvents();
  assert.equal(pushes.length,1);
  assert.deepEqual(pushes[0].paragraph.words.map(w=>w.word),['茶','中国']);
});

await test('already-stamped paragraph starting with 【1】 is not double-stamped',async()=>{
  const h=fixture();
  const already='【1】茶叶最早起源于中国。【2】这是第二句。';
  const msg={type:'PARAGRAPH_REQUEST',docId:'doc-1',paragraphId:'p-pre',hash:'h-pre',paragraph:already,priority:'visible'};
  const work=h.sendMsg(msg,1);
  await h.advance(300);
  await work;

  const tCalls=h.calls.filter(c=>c.url.endsWith('/v1/translate'));
  assert.equal(tCalls.length,1);
  const body=tCalls[0].body;
  const sent=typeof body.paragraph==='string'?body.paragraph:body.paragraphs?.[0];
  assert.equal(sent,already);
  assert.equal(sent.startsWith('【1】【1】'),false);
  assert.equal(msg.paragraph,already);
  assert.equal(h.run('docs.get(1).paragraphs["p-pre"].paragraph'),already);
});

await test('isHeading and isListItem options keep multi-sentence text as a single 【1】 sentence and batch payloads stamp each element',async()=>{
  const h=fixture();
  const m1={type:'PARAGRAPH_REQUEST',docId:'doc-1',paragraphId:'h1',hash:'h-h1',paragraph:'第一句标题。第二句标题。',isHeading:true,priority:'visible'};
  const m2={type:'PARAGRAPH_REQUEST',docId:'doc-1',paragraphId:'l1',hash:'h-l1',paragraph:'列表第一句。列表第二句。',isListItem:true,priority:'visible'};
  const w1=h.sendMsg(m1,1);
  await h.flush();
  const w2=h.sendMsg(m2,1);
  await h.advance(400);
  await Promise.all([w1,w2]);

  const tCalls=h.calls.filter(c=>c.url.endsWith('/v1/translate'));
  const sentItems=tCalls.flatMap(c=>Array.isArray(c.body.paragraphs)?c.body.paragraphs:[c.body.paragraph]);
  assert.deepEqual(sentItems,[
    '【1】第一句标题。第二句标题。',
    '【1】列表第一句。列表第二句。'
  ]);
  assert.equal(m1.paragraph,'第一句标题。第二句标题。');
  assert.equal(m2.paragraph,'列表第一句。列表第二句。');
});

await test('background batching stamps each item in body.paragraphs without mutating msg.paragraph or docs',async()=>{
  const h=fixture();
  const raw1='第一段第一句。第一段第二句。';
  const raw2='第二段标题。第二段第二句。';
  const m1={type:'PARAGRAPH_REQUEST',docId:'doc-1',paragraphId:'b1',hash:'h-b1',paragraph:raw1,priority:'background'};
  const m2={type:'PARAGRAPH_REQUEST',docId:'doc-1',paragraphId:'b2',hash:'h-b2',paragraph:raw2,isHeading:true,priority:'background'};
  const w1=h.sendMsg(m1,1);
  await h.flush();
  const w2=h.sendMsg(m2,1);
  await h.advance(300);
  await Promise.all([w1,w2]);

  const tCalls=h.calls.filter(c=>c.url.endsWith('/v1/translate'));
  assert.equal(tCalls.length,1,'background paragraphs should pack into a single /v1/translate batch');
  assert.deepEqual(tCalls[0].body.paragraphs,[
    '【1】第一段第一句。【2】第一段第二句。',
    '【1】第二段标题。第二段第二句。'
  ]);
  assert.equal(m1.paragraph,raw1);
  assert.equal(m2.paragraph,raw2);
  assert.equal(h.run('docs.get(1).paragraphs.b1.paragraph'),raw1);
  assert.equal(h.run('docs.get(1).paragraphs.b2.paragraph'),raw2);
});

await test('WORD_CLICK /v1/align keeps unstamped paragraph and docs paragraph remains raw',async()=>{
  const h=fixture();
  const raw='茶叶最早起源于中国。这是第二句。';
  const msg={type:'PARAGRAPH_REQUEST',docId:'doc-1',paragraphId:'p-align',hash:'h-align',paragraph:raw,priority:'visible'};
  const work=h.sendMsg(msg,1);
  await h.advance(300);
  await work;

  await h.sendMsg({type:'WORD_CLICK',docId:'doc-1',paragraphId:'p-align',hash:'h-align',paragraph:raw,token:{w:'茶',i:0,s:0,e:1}},1);
  await h.advance(500);

  const aCalls=h.calls.filter(c=>c.url.endsWith('/v1/align'));
  assert.equal(aCalls.length,1);
  assert.equal(aCalls[0].body.paragraph,raw,'/v1/align must not receive stamped markers');
  assert.equal(h.run('docs.get(1).paragraphs["p-align"].paragraph'),raw);
});

console.log('Summary:',passes,'passed,',failures,'failed');
if(failures>0)process.exit(1);
