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
  assert.equal(waiting.alignNote,'还没好','pending align shows 还没好 as alignNote, not replacing EN');
  assert.equal(waiting.highlightEn||'','','no highlight while waiting');
  assert.equal(vm.runInContext('deferredParagraphs.size',h.ctx),1,'snapshot click rebuilds deferred pending');
  await h.advance(100);
  assert.equal(h.aligns().length,1,'snapshot click starts align');
  const after=h.panelsOf().at(-1);
  assert.equal(after.sentenceEn,EN,'after incomplete align sentence EN stays');
  assert.equal(after.alignNote,'部分未译');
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
  assert.equal(waiting.alignNote,'还没好');
  await h.advance(100);
  const done=h.panelsOf().at(-1);
  assert.equal(done.alignNote,'部分未译');
  assert.equal(done.highlightEn||'','');
  console.log('PASS click-snapshot-waiting-en: normal translated click → EN+还没好 then 部分未译');
}

{
  // Early click while translate in-flight (paragraph pending / missing in docs) + content early token wrap:
  // emits WORD_CLICK immediately -> PANEL_WORD has waitingAlign:true & alignNote:'还没好' -> translate+align completion clears waiting.
  const fsMod = await import('node:fs');
  const contentSrc = fsMod.readFileSync(new URL('../content.js', import.meta.url), 'utf8');
  const processCode = contentSrc.slice(contentSrc.indexOf(' async function process('), contentSrc.indexOf(' async function digest('));
  const emitCode = contentSrc.slice(contentSrc.indexOf(' const emitClick='), contentSrc.indexOf(" document.addEventListener('click'"));
  const clickCode = contentSrc.slice(contentSrc.indexOf(" document.addEventListener('click'"), contentSrc.indexOf(' const mo='));

  const h = setup();
  vm.runInContext(`
    fetch=async(url,init)=>{
      const body=JSON.parse(init.body);events.push({url,body});
      if(String(url).endsWith('/translate')){
        await new Promise(r=>{globalThis.__relTrans=r;});
        return {ok:true,status:200,json:async()=>({translation:${JSON.stringify(EN)}})};
      }
      return {ok:true,status:200,json:async()=>({
        translation:${JSON.stringify(EN)},
        links:[{t:String((body.tokens||[]).find(tok=>tok.t.includes('英'))?.id||'5'),e:'Britain',span:[44,51],status:'ok'}],
        groups:[],
        partial:false,
        missing:[],
      })};
    };
  `, h.ctx);

  const wrappedSpans = [];
  let clickListener;
  const fakeEl = { isConnected: true, append() {} };
  const fakeShadow = { children: [], append(...c) { this.children.push(...c); }, replaceChildren(...c) { this.children = c; }, querySelector() { return { textContent: '' }; } };
  const fakeHost = { shadowRoot: fakeShadow };
  const contentSent = [];
  const contentCtx = vm.createContext({
    Intl,
    wordStates: {},
    applyWordStates() {},
    window: {},
    docId: 'doc',
    stopped: false,
    partialRequests: new Map(),
    pendingPromotions: new Map(),
    paragraphs: new Map(),
    pendingHosts: new Map([[fakeEl, fakeHost]]),
    queued: new Set(),
    processed: new Set(),
    initialRetry: new Map(),
    pendingRetry: new Set(),
    crypto: { randomUUID: () => 'uk-early' },
    digest: async () => 'h-early',
    inView: () => true,
    eligible: () => true,
    statusHost: () => fakeHost,
    stampTiming() {},
    clearRecovery() {},
    scheduleRecovery() {},
    proxyIssue() {},
    partStatus() {},
    queueRetry: async () => 'ok',
    cleanText: () => ({ text: ZH, nodes: [] }),
    owned: () => null,
    document: {
      querySelector: () => null,
      createElement: () => ({ dataset: {}, style: {}, children: [], append() {}, replaceChildren() {}, addEventListener() {} }),
      createTextNode: (t) => t,
      addEventListener: (type, fn) => { if (type === 'click') clickListener = fn; },
    },
    eventController: { signal: undefined },
    locate: () => ({ surroundContents(span) { wrappedSpans.push(span); } }),
    requestParagraph: (req) => h.send(req, h.sender),
    recovered() {},
    active() {},
    stop() {},
    chrome: { runtime: { sendMessage: async (m) => { contentSent.push(m); return h.send(m, h.sender); } } },
    el: fakeEl,
  });

  vm.runInContext(processCode + emitCode + clickCode, contentCtx);
  const paraWork = vm.runInContext('process(el)', contentCtx);
  for (let i = 0; i < 10; i++) await Promise.resolve();

  assert.ok(wrappedSpans.length > 0, 'early tokens wrapped before /v1/translate settles');
  const ukSpan = wrappedSpans.find((s) => s.dataset.word?.includes('英國') || s.dataset.word?.includes('英'));
  assert.ok(ukSpan, 'early token span for 英國 exists while translating');

  // Click while /v1/translate is still in-flight
  clickListener({ target: { closest: (sel) => (sel === '.zhext-v5-token' ? ukSpan : null) }, preventDefault() {} });
  for (let i = 0; i < 15; i++) await Promise.resolve();

  assert.equal(contentSent.filter((m) => m.type === 'WORD_CLICK').length, 1, 'early click emits WORD_CLICK immediately');
  const firstPanel = h.panelsOf()[0];
  assert.ok(firstPanel, 'PANEL_WORD emitted on pending paragraph click');
  assert.equal(firstPanel.waitingAlign, true, 'pending click sets waitingAlign:true');
  assert.equal(firstPanel.alignNote, '还没好', 'pending click sets alignNote 还没好');
  assert.equal(firstPanel.sentenceEn, '还没好', 'pending click without EN sets sentenceEn 还没好');

  // Now let /v1/translate finish, which should automatically trigger completeAlignment and clear waitingAlign
  vm.runInContext('globalThis.__relTrans()', h.ctx);
  await h.drain([paraWork]);
  await h.advance(150);

  const finalPanel = h.panelsOf().at(-1);
  assert.equal(finalPanel.waitingAlign, false, 'alignment completion clears waitingAlign');
  assert.equal(finalPanel.sentenceEn, EN, 'alignment completion fills English sentence');
  assert.equal(finalPanel.highlightEn, 'Britain', 'alignment completion fills word highlight');
  assert.equal(finalPanel.alignNote, '', 'alignment completion clears 还没好');
  console.log('PASS click-snapshot-waiting-en: early click while translate in-flight → waitingAlign:true → ready clears waiting');
}

{
  // A (background): /v1/align terminal failure writes docs.paragraphs align_failed and emits PANEL_WORD with 翻译失败 (not stuck on 还没好)
  const h=setup();
  await h.drain([h.request()]);
  vm.runInContext(`
    fetch=async(url,init)=>{
      const body=JSON.parse(init.body);events.push({url,body});
      return {ok:false,status:500,json:async()=>({error:{code:'upstream_500',message:'fail'}})};
    };
  `,h.ctx);
  await h.send({type:'WORD_CLICK',docId:'doc',paragraphId:'uk',token:{w:'英國',i:5},lexicon:{pinyin:'Yīngguó',gloss:'Britain'}},h.sender);
  const waiting=h.panelsOf()[0];
  assert.equal(waiting.alignNote,'还没好');
  await h.advance(5000);
  const failed=h.panelsOf().at(-1);
  assert.equal(failed.waitingAlign,false,'terminal align fail clears waitingAlign');
  assert.equal(failed.alignNote,'翻译失败','terminal align fail sets alignNote 翻译失败');
  assert.ok(['error','align_failed'].includes(vm.runInContext('docs.get(1).paragraphs.uk.status',h.ctx)));
  console.log('PASS click-snapshot-waiting-en: terminal /v1/align fail writes align_failed and emits PANEL_WORD 翻译失败');
}
