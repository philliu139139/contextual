import assert from 'node:assert/strict';
import {harness} from './streaming-integ-harness.mjs';

globalThis.fetch=async()=>{throw new Error('Network guard: no unstubbed fetch allowed');};
const LOCAL='http://127.0.0.1:8787';
const json=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:{'content-type':'application/json'}});
const plain=value=>JSON.parse(JSON.stringify(value));

// Synthetic dictionary modeled on zh-dict.json row format: [hsk, freqRank, [pinyin, cedictGloss, measure]]
const DICT={
  茶:[3,900,['cha2','tea / tea plant','杯']],
  传统:[4,1200,['chuan2 tong3','tradition / conventional','']],
  文化:[3,600,['wen2 hua4','culture / civilization','']],
  咖啡:[2,1800,['ka1 fei1','coffee','杯']],
  日常:[0,2100,['ri4 chang2','daily / everyday','']],
  罕词:[0,42000,['han3 ci2','rare fixture term','']],
  缺频:[0,0,['','', '']]
};

function fixture({translate=(_u,init)=>json({translation:'EN:'+JSON.parse(init.body).paragraph}),align=()=>json({links:[],groups:[],status:'ok'})}={}){
  const h=harness(),calls=[];
  h.chrome.storage.local.get=async defaults=>({...defaults,installId:'test',proxyUrl:LOCAL,qaTraceEnabled:false});
  h.context.dictFixture=DICT;
  h.run('dictionary=async()=>JSON.parse(JSON.stringify(dictFixture));');
  h.context.fetch=async(url,init={})=>{
    const u=String(url);calls.push({url:u,body:init.body?JSON.parse(init.body):null,signal:init.signal});
    if(u===LOCAL+'/v1/translate')return translate(url,init);
    if(u===LOCAL+'/v1/align')return align(url,init);
    throw new Error('Network guard: unstubbed URL '+u);
  };
  const para=(id,paragraph,extra={})=>h.send({type:'PARAGRAPH_REQUEST',docId:'doc-1',paragraphId:id,hash:'h-'+id,paragraph,priority:'visible',...extra},1);
  const panelState=async()=>plain(await new Promise(resolve=>h.listeners.message({type:'GET_PANEL_STATE',tabId:1},{url:'chrome-extension://test/side_panel.html?tabId=1'},resolve)));
  const cardEvents=()=>plain(h.messages.filter(m=>m.type==='PANEL_CARDS'));
  return {...h,calls,para,panelState,cardEvents};
}

let passes=0,failures=0;
async function test(name,fn){try{await fn();passes++;console.log('PASS',name);}catch(err){failures++;console.log('FAIL',name,err.stack);}}

await test('paragraph ready without WORD_CLICK pushes PANEL_CARDS while alignmentReady is false',async()=>{
  const h=fixture();
  const work=h.para('p1','茶与传统文化是日常话题，茶很香。');
  await h.advance(300);
  const res=(await work).data;
  assert.equal(res.status,'translated');
  assert.equal(res.alignmentReady,false);
  assert.equal(h.calls.filter(c=>c.url.endsWith('/v1/align')).length,0,'no /v1/align without click');
  const pushes=h.cardEvents();
  assert.equal(pushes.length,1);
  assert.equal(pushes[0].tabId,1);
  assert.equal(pushes[0].docId,'doc-1');
  assert.equal(pushes[0].paragraphId,'p1');
  assert.equal(pushes[0].paragraph.status,'ready');
  assert.deepEqual(pushes[0].paragraph.words.map(w=>[w.word,w.level,w.hsk,w.freqRank]),[
    ['茶','hsk',3,900],['传统','hsk',4,1200],['文化','hsk',3,600],['日常','common',0,2100]
  ]);
  assert.equal(pushes[0].paragraph.words[0].pinyin,'cha2');
  assert.match(pushes[0].paragraph.words[0].gloss,/tea/);
  assert.deepEqual(pushes[0].progress,{processed:1,total:null,ratio:null,found:4,hskFound:3});
  assert.equal(pushes[0].cards.docOrderSource,'first_seen');
  assert.equal(pushes[0].cards.docOrderNote,'暂用，content 下一步补真实 docOrder');
  const state=await h.panelState();
  assert.equal(state.ok,true);
  assert.deepEqual(state.doc.cards.paragraphs.map(p=>p.paragraphId),['p1']);
});

await test('fallback, ok and align_failed all map to ready narrow cards',async()=>{
  let failAlign=false;
  const h=fixture({
    translate:(_u,init)=>{const p=JSON.parse(init.body).paragraph;return json({translation:p.includes('回退')?'待确认':'Tea culture is daily.'});},
    align:()=>failAlign
      ?json({links:[],groups:[],partial:true,chunks:{total:1,failed:1}})
      :json({links:[{t:['0'],e:'Tea',span:[0,3]}],groups:[],status:'ok'})
  });
  const fb=h.para('fb','回退段落里的咖啡');
  await h.advance(300);
  assert.equal((await fb).data.status,'fallback');
  assert.equal(h.cardEvents().at(-1).paragraph.status,'ready');
  assert.deepEqual(h.cardEvents().at(-1).paragraph.words.map(w=>w.word),['咖啡']);

  const okPara=h.para('okp','茶与文化段落');
  await h.advance(300);
  await okPara;
  await h.send({type:'WORD_CLICK',docId:'doc-1',paragraphId:'okp',hash:'h-okp',paragraph:'茶与文化段落',token:{w:'茶',i:0,s:0,e:1}},1);
  await h.advance(500);
  const okEvent=h.cardEvents().filter(e=>e.paragraphId==='okp').at(-1);
  assert.equal(h.run('docs.get(1).paragraphs.okp.status'),'ok');
  assert.equal(h.run('docs.get(1).paragraphs.okp.alignmentReady'),true);
  assert.equal(okEvent.paragraph.status,'ready');
  assert.deepEqual(okEvent.paragraph.words.map(w=>w.word),['茶','文化']);

  failAlign=true;
  const af=h.para('af','文化段落点词触发对齐失败');
  await h.advance(300);
  await af;
  await h.send({type:'WORD_CLICK',docId:'doc-1',paragraphId:'af',hash:'h-af',paragraph:'文化段落点词触发对齐失败',token:{w:'文化',i:0,s:0,e:2}},1);
  await h.advance(500);
  const last=h.cardEvents().filter(e=>e.paragraphId==='af').at(-1);
  assert.equal(h.run("docs.get(1).paragraphs.af.status"),'align_failed');
  assert.equal(last.paragraph.status,'ready');
  assert.deepEqual(last.paragraph.words.map(w=>w.word),['文化']);
});

await test('out-of-order completion sorts snapshot by docOrder (explicit msg.docOrder and provisional first-seen)',async()=>{
  const gates=new Map();
  const h=fixture({translate:(_u,init)=>{
    const p=JSON.parse(init.body).paragraph;
    return new Promise(resolve=>gates.set(p,()=>resolve(json({translation:'EN:'+p}))));
  }});
  const p0=h.para('first','茶在第一段');
  await h.flush();
  const p1=h.para('second','咖啡在第二段');
  await h.advance(400);
  assert.equal(gates.size,2);
  gates.get('【1】咖啡在第二段')();
  await h.advance(50);
  await p1;
  assert.deepEqual(h.cardEvents().at(-1).cards.paragraphs.map(g=>[g.paragraphId,g.docOrder]),[['second',1]]);
  gates.get('【1】茶在第一段')();
  await h.advance(50);
  await p0;
  const snap=h.cardEvents().at(-1).cards;
  assert.deepEqual(snap.paragraphs.map(g=>[g.paragraphId,g.docOrder,g.words[0]?.word]),[
    ['first',0,'茶'],['second',1,'咖啡']
  ]);

  // Explicit docOrder on PARAGRAPH_REQUEST overrides arrival order and clears provisional note.
  const h2=fixture();
  const late=h2.send({type:'PARAGRAPH_REQUEST',docId:'doc-2',paragraphId:'b',docOrder:2,hash:'hb',paragraph:'咖啡段落',priority:'visible'},1);
  await h2.advance(300);await late;
  const early=h2.send({type:'PARAGRAPH_REQUEST',docId:'doc-2',paragraphId:'a',docOrder:0,hash:'ha',paragraph:'茶段落',priority:'visible'},1);
  await h2.advance(300);await early;
  const snap2=h2.cardEvents().at(-1).cards;
  assert.deepEqual(snap2.paragraphs.map(g=>[g.paragraphId,g.docOrder]),[['a',0],['b',2]]);
  assert.equal(snap2.docOrderSource,'content');
  assert.equal('docOrderNote' in snap2,false);
});

await test('error paragraph and ready-empty paragraph are distinct in snapshot and progress',async()=>{
  const h=fixture({translate:(_u,init)=>{
    const p=JSON.parse(init.body).paragraph;
    if(p.includes('失败'))return json({code:'daily_cap',message:'cap'},429);
    return json({translation:'Translated.'});
  }});
  const emptyWork=h.para('empty','罕词与缺频以及未知字');
  await h.advance(300);
  assert.equal((await emptyWork).data.status,'translated');
  const errWork=h.para('boom','失败段落里有茶与文化');
  await h.advance(300);
  assert.equal((await errWork).data.status,'error');

  const last=h.cardEvents().at(-1);
  const byId=Object.fromEntries(last.cards.paragraphs.map(g=>[g.paragraphId,g]));
  assert.deepEqual(byId.empty,{paragraphId:'empty',docOrder:0,status:'ready',words:[]});
  assert.deepEqual(byId.boom,{paragraphId:'boom',docOrder:1,status:'error',words:[]});
  assert.equal(last.cards.processed,1,'ready-empty counts as processed; error does not');
  assert.equal(last.cards.found,0);
  assert.deepEqual(last.progress,{processed:1,total:null,ratio:null,found:0,hskFound:0});
});

await test('persistDoc keeps freqRank/pinyin/gloss without fabricating missing fields and restores full cards on worker restart',async()=>{
  const first=fixture();
  const w0=first.para('p0','茶与日常还有罕词缺频未知');
  await first.advance(300);await w0;
  const w1=first.para('p1','茶与传统文化');
  await first.advance(300);await w1;

  const savedLex=plain(first.session['doc:1'].paragraphs.p0.lexicon);
  assert.equal(savedLex.茶.hsk,3);
  assert.equal(savedLex.茶.freqRank,900);
  assert.equal(savedLex.茶.pinyin,'cha2');
  assert.match(savedLex.茶.gloss,/tea/);
  assert.equal(savedLex.日常.freqRank,2100);
  assert.deepEqual(savedLex.缺频,{hsk:0},'missing dictionary metadata is not fabricated');
  assert.deepEqual(savedLex.未,{hsk:0},'unknown word has no fabricated pinyin/gloss/freqRank');

  // Simulate MV3 service worker restart with only chrome.storage.session surviving (no dictionary call needed).
  const restarted=fixture();
  restarted.run('dictionary=async()=>{throw new Error("restore must not require dictionary reload");};');
  Object.assign(restarted.session,structuredClone(first.session));
  const state=await restarted.panelState();
  assert.equal(state.ok,true);
  assert.deepEqual(state.doc.cards.paragraphs.map(g=>[g.paragraphId,g.docOrder,g.status]),[
    ['p0',0,'ready'],['p1',1,'ready']
  ]);
  const p0Words=state.doc.cards.paragraphs[0].words;
  assert.deepEqual(p0Words.map(w=>({word:w.word,level:w.level,hsk:w.hsk,freqRank:w.freqRank,pinyin:w.pinyin})),[
    {word:'茶',level:'hsk',hsk:3,freqRank:900,pinyin:'cha2'},
    {word:'日常',level:'common',hsk:0,freqRank:2100,pinyin:'ri4 chang2'}
  ]);
  assert.ok(p0Words.every(w=>typeof w.gloss==='string'&&w.gloss.length>0));
  const p1Words=state.doc.cards.paragraphs[1].words;
  assert.deepEqual(p1Words.map(w=>({word:w.word,pinyin:w.pinyin,freqRank:w.freqRank})),[
    {word:'茶',pinyin:'cha2',freqRank:900},
    {word:'传统',pinyin:'chuan2 tong3',freqRank:1200},
    {word:'文化',pinyin:'wen2 hua4',freqRank:600}
  ]);
  assert.ok(p1Words.every(w=>typeof w.gloss==='string'&&w.gloss.length>0));
  assert.equal(state.doc.cards.found,5);
});

console.log(`SUMMARY ${passes} passed, ${failures} failed`);
process.exitCode=failures?1:0;
