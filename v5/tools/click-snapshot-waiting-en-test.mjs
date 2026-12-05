// Click with content snapshot: keep sentence EN while align pending; incomplete → 部分未译, no highlight.
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {harness} from './scheduler-test.mjs';

const EN='According to historical records, tea arrived in Britain and other countries.';
const ZH='根据史料记载，茶传入及英國等國。';
const INCOMPLETE={
  translation:EN,
  links:[
    {t:'0',e:'According to',status:'ok'},
    {t:'5',e:'',status:'待确认'}, // 英國 unconfirmed under incomplete fault
  ],
  groups:[],
  partial:true,
  missing:['5'],
};

function setup(){
  const h=harness({latency:1}),events=[],panels=[];
  Object.assign(h.ctx,{events,panels});
  vm.runInContext(`
    settings=async()=>({proxyUrl:'http://127.0.0.1:8787',excludedHosts:[]});
    dictionary=async()=>({});persistDoc=async()=>{};docFor=async t=>docs.get(t);
    chrome.runtime.sendMessage=async m=>{panels.push(JSON.parse(JSON.stringify(m)));};
    chrome.tabs.sendMessage=async()=>{};
    chrome.sidePanel={setOptions:async()=>{},open:async()=>{}};
    console.warn=()=>{};
    const ALIGN_BODY=${JSON.stringify(INCOMPLETE)};
    fetch=async(url,init)=>{
      const body=JSON.parse(init.body);events.push({url,body});
      if(String(url).endsWith('/translate'))return {ok:true,status:200,json:async()=>({translation:ALIGN_BODY.translation})};
      return {ok:true,status:200,json:async()=>({...ALIGN_BODY})};
    };
  `,h.ctx);
  const sender={tab:{id:1},frameId:0,url:'https://fixture.test/article'};
  return {
    ...h,events,panels,sender,
    aligns:()=>events.filter(e=>String(e.url).endsWith('/align')),
    panelsOf:()=>panels.filter(m=>m.type==='PANEL_WORD').map(m=>m.item),
    request:()=>h.send({type:'PARAGRAPH_REQUEST',docId:'doc',paragraphId:'uk',hash:'h-uk',paragraph:ZH,priority:'visible'},sender),
    clickSnap:(extra={})=>h.send({
      type:'WORD_CLICK',docId:'doc',paragraphId:'uk',
      token:{w:'英國',i:5},lexicon:{pinyin:'Yīngguó',gloss:'United Kingdom (UK)；Britain'},
      hash:'h-uk',paragraph:ZH,translation:EN,status:'translated',
      alignmentReady:false,partial:false,links:[],
      ...extra,
    },sender),
  };
}

{
  // Evicted / missing docs entry: content snapshot must still paint EN + 还没好 and start align.
  const h=setup();
  await h.drain([h.request()]);
  vm.runInContext(`delete docs.get(1).paragraphs.uk; clearDeferred(1);`,h.ctx);
  assert.equal(vm.runInContext('docs.get(1).paragraphs.uk',h.ctx),undefined);
  await h.clickSnap();
  const waiting=h.panelsOf()[0];
  assert.ok(waiting,'PANEL_WORD on snapshot click');
  assert.equal(waiting.sentenceEn,EN,'snapshot click keeps sentence EN (never blank)');
  assert.equal(waiting.alignNote,'Not ready yet','pending align shows 还没好 as alignNote, not replacing EN');
  assert.equal(waiting.highlightEn||'','','no highlight while waiting');
  assert.equal(vm.runInContext('deferredParagraphs.size',h.ctx),1,'snapshot click rebuilds deferred pending');
  await h.advance(100);
  assert.equal(h.aligns().length,1,'snapshot click starts align');
  const after=h.panelsOf().at(-1);
  assert.equal(after.sentenceEn,EN,'after incomplete align sentence EN stays');
  assert.equal(after.alignNote,'Partially translated');
  assert.equal(after.highlightEn||'','','incomplete+待确认 must not invent highlight');
  assert.equal(after.partial,true);
  assert.equal(vm.runInContext('docs.get(1).paragraphs.uk.partial',h.ctx),true);
  assert.equal(vm.runInContext('docs.get(1).paragraphs.uk.status',h.ctx),'ok');
  console.log('PASS click-snapshot-waiting-en: missing docs → EN+还没好 → incomplete 部分未译 no highlight');
}

{
  // Normal path (docs has translated para): same panel contract.
  const h=setup();
  await h.drain([h.request()]);
  await h.send({type:'WORD_CLICK',docId:'doc',paragraphId:'uk',token:{w:'英國',i:5},lexicon:{pinyin:'Yīngguó',gloss:'Britain'}},h.sender);
  const waiting=h.panelsOf()[0];
  assert.equal(waiting.sentenceEn,EN);
  assert.equal(waiting.alignNote,'Not ready yet');
  await h.advance(100);
  const done=h.panelsOf().at(-1);
  assert.equal(done.alignNote,'Partially translated');
  assert.equal(done.highlightEn||'','');
  console.log('PASS click-snapshot-waiting-en: normal translated click → EN+还没好 then 部分未译');
}
