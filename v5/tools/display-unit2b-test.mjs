// NOTE: Simulated message/VM integration test across content.js + background.js + side_panel.js.
// This is NOT a real Chrome browser acceptance run.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {harness} from './streaming-integ-harness.mjs';

globalThis.fetch=async()=>{throw new Error('Network guard: no unstubbed fetch allowed');};
const LOCAL='http://127.0.0.1:8787';
const json=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:{'content-type':'application/json'}});
const plain=value=>JSON.parse(JSON.stringify(value));

const DICT={
  茶:[3,900,['cha2','tea / tea plant','杯']],
  传统:[4,1200,['chuan2 tong3','tradition / conventional','']],
  文化:[3,600,['wen2 hua4','culture / civilization','']],
  咖啡:[2,1800,['ka1 fei1','coffee','杯']],
  日常:[0,2100,['ri4 chang2','daily / everyday','']],
  无音:[2,1500,['','','']],
  罕词:[0,42000,['han3 ci2','rare fixture term','']],
  缺频:[0,0,['','','']]
};

const NodeConst={DOCUMENT_POSITION_FOLLOWING:4,DOCUMENT_POSITION_PRECEDING:2,ELEMENT_NODE:1,TEXT_NODE:3};
const NodeFilterConst={SHOW_TEXT:4,FILTER_ACCEPT:1,FILTER_REJECT:2,FILTER_SKIP:3};

function makeDomEnv(){
  let activeElement=null;
  function walkOrder(root,list=[]){
    if(!root)return list;
    list.push(root);
    for(const c of root.children||[])if(c&&typeof c==='object')walkOrder(c,list);
    return list;
  }
  function matchesSimple(el,sel){
    const s=sel.trim();
    if(!s||!el||el.nodeType!==1)return false;
    if(s==='[data-zhext-owned]')return el.dataset?.zhextOwned!==undefined;
    const m=/^([a-z0-9_-]+)?(?:\.([a-z0-9_-]+))?(?:\[data-([a-z0-9-]+)="([^"]*)"\])?(?:\[data-([a-z0-9-]+)="([^"]*)"\])?$/i.exec(s);
    if(m&&(m[1]||m[2]||m[3])){
      if(m[1]&&el.tagName!==m[1].toUpperCase())return false;
      if(m[2]&&!String(el.className||'').split(/\s+/).includes(m[2]))return false;
      const toCamel=k=>k.replace(/-([a-z])/g,(_,c)=>c.toUpperCase());
      if(m[3]&&String(el.dataset?.[toCamel(m[3])]??'')!==m[4])return false;
      if(m[5]&&String(el.dataset?.[toCamel(m[5])]??'')!==m[6])return false;
      return true;
    }
    if(s.startsWith('#'))return el.id===s.slice(1);
    if(s.startsWith('.'))return String(el.className||'').split(/\s+/).includes(s.slice(1));
    return el.tagName===s.toUpperCase();
  }
  function matchesAny(el,selector){
    return String(selector).split(',').some(part=>matchesSimple(el,part));
  }
  let rootDoc=null;
  function makeEl(tag='div'){
    const el={
      nodeType:1,
      tagName:String(tag).toUpperCase(),
      id:'',
      className:'',
      dataset:{},
      attributes:{},
      style:{cssText:'',setProperty(){}},
      hidden:false,
      disabled:false,
      children:[],
      handlers:{},
      parentElement:null,
      isConnected:true,
      _text:'',
      _rect:{top:10,bottom:60,left:0,right:300,width:300,height:50},
      getBoundingClientRect(){return this._rect;},
      focus(){activeElement=this;},
      set innerHTML(html){
        this.children=[];this._text='';
        if(String(html).includes('class="status"')){
          const st=makeEl('span');st.className='status';this.append(st);
        }
        if(String(html).includes('<h3>离线例句</h3>')){
          const h3=makeEl('h3');h3.textContent='离线例句';this.append(h3);
        }
      },
      attachShadow(){
        const sh=makeEl('shadow');sh.parentElement=this;this.shadowRoot=sh;return sh;
      },
      append(...items){
        for(const item of items){
          const node=typeof item==='string'?makeText(item):item;
          if(!node)continue;
          if(node.parentElement&&node.parentElement!==this){
            const idx=node.parentElement.children.indexOf(node);
            if(idx>=0)node.parentElement.children.splice(idx,1);
          }
          node.parentElement=this;node.isConnected=this.isConnected;
          this.children.push(node);
        }
      },
      insertBefore(item,before){
        if(item&&typeof item==='object')item.parentElement=this;
        const idx=this.children.indexOf(before);
        if(idx>=0)this.children.splice(idx,0,item);else this.children.push(item);
      },
      replaceChildren(...items){
        for(const old of this.children)if(old&&typeof old==='object')old.parentElement=null;
        this._text='';this.children=[];
        this.append(...items);
      },
      remove(){
        this.isConnected=false;
        if(this.parentElement){
          const idx=this.parentElement.children.indexOf(this);
          if(idx>=0)this.parentElement.children.splice(idx,1);
          this.parentElement=null;
        }
      },
      replaceWith(other){
        if(!this.parentElement)return;
        const idx=this.parentElement.children.indexOf(this);
        if(idx>=0){other.parentElement=this.parentElement;this.parentElement.children[idx]=other;}
        this.parentElement=null;this.isConnected=false;
      },
      contains(other){
        if(other===this)return true;
        for(const c of this.children)if(c===other||(c?.contains&&c.contains(other)))return true;
        return false;
      },
      matches(sel){return matchesAny(this,sel);},
      closest(sel){
        let cur=this;
        while(cur){if(matchesAny(cur,sel))return cur;cur=cur.parentElement;}
        return null;
      },
      compareDocumentPosition(other){
        if(this===other)return 0;
        const order=walkOrder(rootDoc);
        const a=order.indexOf(this),b=order.indexOf(other);
        if(a<0||b<0)return 0;
        return a<b?NodeConst.DOCUMENT_POSITION_FOLLOWING:NodeConst.DOCUMENT_POSITION_PRECEDING;
      },
      setAttribute(k,v){this.attributes[k]=String(v);if(k==='id')this.id=String(v);},
      getAttribute(k){return this.attributes[k]??null;},
      removeAttribute(k){delete this.attributes[k];},
      addEventListener(type,fn){(this.handlers[type]||=[]).push(fn);},
      async click(){for(const fn of this.handlers.click||[])await fn({target:this,preventDefault(){}});},
      querySelector(sel){
        for(const c of this.children){
          if(!c||c.nodeType!==1)continue;
          if(matchesAny(c,sel))return c;
          const hit=c.querySelector(sel);
          if(hit)return hit;
        }
        return null;
      },
      querySelectorAll(sel){
        const out=[];
        for(const c of this.children){
          if(!c||c.nodeType!==1)continue;
          if(matchesAny(c,sel))out.push(c);
          out.push(...c.querySelectorAll(sel));
        }
        return out;
      },
      get textContent(){
        return this._text+this.children.map(c=>typeof c==='string'?c:(c?.textContent||'')).join('');
      },
      set textContent(v){
        this._text=String(v);
        for(const old of this.children)if(old&&typeof old==='object')old.parentElement=null;
        this.children=[];
      }
    };
    el.classList={
      add(...cls){const set=new Set(String(el.className||'').split(/\s+/).filter(Boolean));cls.forEach(c=>set.add(c));el.className=[...set].join(' ');},
      remove(...cls){const set=new Set(String(el.className||'').split(/\s+/).filter(Boolean));cls.forEach(c=>set.delete(c));el.className=[...set].join(' ');},
      contains:c=>String(el.className||'').split(/\s+/).includes(c)
    };
    return el;
  }
  function makeText(text){
    return {nodeType:3,nodeValue:String(text),parentElement:null,isConnected:true,get textContent(){return this.nodeValue;},set textContent(v){this.nodeValue=String(v);}};
  }
  function createTreeWalker(root,_what,filter){
    const nodes=[];
    (function collect(n){
      if(!n)return;
      if(n.nodeType===3){
        if(!filter?.acceptNode||filter.acceptNode(n)===NodeFilterConst.FILTER_ACCEPT)nodes.push(n);
        return;
      }
      for(const c of n.children||[])collect(c);
    })(root);
    let idx=0;
    return {nextNode:()=>nodes[idx++]||null};
  }
  rootDoc=makeEl('html');
  const body=makeEl('body');
  rootDoc.append(body);
  const docListeners={},winListeners={};
  const document={
    documentElement:rootDoc,
    body,
    visibilityState:'visible',
    get activeElement(){return activeElement;},
    set activeElement(el){activeElement=el;},
    createElement:makeEl,
    createTextNode:makeText,
    createTreeWalker,
    createRange:()=>({setStart(){},setEnd(){},collapsed:false,toString:()=>'',surroundContents(){}}),
    querySelector:sel=>sel==='html'?rootDoc:sel==='body'?body:rootDoc.querySelector(sel),
    querySelectorAll:sel=>rootDoc.querySelectorAll(sel),
    addEventListener:(type,fn)=>(docListeners[type]||=[]).push(fn),
    removeEventListener:()=>{}
  };
  return {rootDoc,body,document,makeEl,makeText,docListeners,winListeners};
}

function createWorker({translate=(_u,init)=>json({translation:'EN:'+JSON.parse(init.body).paragraph}),align=()=>json({links:[],groups:[],status:'ok'}),initialSession=null,forbidDict=false}={}){
  const bg=harness();
  if(initialSession)Object.assign(bg.session,structuredClone(initialSession));
  bg.chrome.storage.local.get=async defaults=>({...defaults,installId:'test',proxyUrl:LOCAL,qaTraceEnabled:false});
  bg.context.dictFixture=DICT;
  bg.run(forbidDict?'dictionary=async()=>{throw new Error("dictionary reload forbidden on session restore");};':'dictionary=async()=>JSON.parse(JSON.stringify(dictFixture));');
  const calls=[];
  bg.context.fetch=async(url,init={})=>{
    const u=String(url);calls.push({url:u,body:init.body?JSON.parse(init.body):null});
    if(u===LOCAL+'/v1/translate')return translate(url,init);
    if(u===LOCAL+'/v1/align')return align(url,init);
    throw new Error('Network guard: unstubbed URL '+u);
  };
  const panelListeners=new Set();
  const origSend=bg.chrome.runtime.sendMessage;
  bg.chrome.runtime.sendMessage=async msg=>{
    const res=await origSend(msg);
    for(const fn of panelListeners)fn(plain(msg));
    return res;
  };
  const sendFromTab=(msg,tabId=1,url='https://fixture.test/article')=>bg.send(msg,tabId,0,url);
  const sendFromPanel=msg=>new Promise(resolve=>bg.listeners.message(msg,{url:'chrome-extension://test/side_panel.html?tabId=1'},resolve));
  return {...bg,calls,panelListeners,sendFromTab,sendFromPanel,cardEvents:()=>plain(bg.messages.filter(m=>m.type==='PANEL_CARDS'))};
}

function mountSidePanel(worker,{tabId=1,tabUrl='https://fixture.test/article'}={}){
  const dom=makeDomEnv();
  const ids=[
    ['button','overview-toggle'],['span','page-status'],['button','open-options'],
    ['nav','entry-views'],['section','entry-wordbook'],['p','wordbook-empty'],['ul','wordbook-list'],
    ['section','entry-ai-empty'],['section','entry-settings'],['button','restore-ball'],
    ['p','ball-settings-status'],['ul','ball-hidden-sites'],['p','ball-hidden-empty'],
    ['section','browse-layer'],['h2','browse-heading'],['div','display-loading'],['ol','display-word-list'],
    ['section','overview'],['div','overview-metrics'],['strong','coverage-line'],['p','coverage-note'],['p','overview-hint'],
    ['section','cards-layer'],['button','back-overview'],['div','card-scroll'],['ol','compact-cards'],['div','large-card-host']
  ];
  const byId={};
  for(const [tag,id] of ids){
    const el=dom.makeEl(tag);el.id=id;
    if(['entry-wordbook','entry-ai-empty','entry-settings','overview','cards-layer'].includes(id))el.hidden=true;
    dom.body.append(el);byId[id]=el;
  }
  for(const view of ['wordbook','ai','settings']){
    const b=dom.makeEl('button');b.dataset.panelView=view;byId['entry-views'].append(b);
  }
  const storageListeners=[];
  let localStates={};
  const chrome={
    runtime:{
      getURL:p=>'chrome-extension://test/'+p,
      openOptionsPage:async()=>{},
      sendMessage:async msg=>{
        if(msg.type==='WORD_STATE_SET'){
          const r=await worker.sendFromPanel(msg);
          localStates={...localStates,[msg.key]:{state:msg.state}};
          for(const fn of storageListeners)fn({'v5.wordStates':{newValue:localStates}},'local');
          return r;
        }
        return plain(await worker.sendFromPanel(msg));
      },
      onMessage:{addListener:fn=>worker.panelListeners.add(fn)}
    },
    storage:{
      local:{get:async d=>({...d,'v5.wordStates':localStates}),set:async()=>{}},
      onChanged:{addListener:fn=>storageListeners.push(fn)}
    },
    tabs:{
      query:async()=>[{id:tabId,url:tabUrl,status:'complete'}],
      onActivated:{addListener(){}},
      onUpdated:{addListener(){}}
    }
  };
  const ctx=vm.createContext({
    console,URLSearchParams,CSS:{escape:s=>String(s)},
    location:{search:`?tabId=${tabId}`},
    document:dom.document,
    chrome,
    fetch:async()=>({ok:true,json:async()=>({})}),
    setTimeout,clearTimeout
  });
  ctx.globalThis=ctx;
  vm.runInContext(fs.readFileSync(new URL('../lib/paragraph-cards.js',import.meta.url),'utf8'),ctx);
  vm.runInContext(fs.readFileSync(new URL('../lib/panel-helpers.js', import.meta.url), 'utf8'), ctx); vm.runInContext(fs.readFileSync(new URL('../side_panel.js',import.meta.url),'utf8'),ctx);
  const flushPanel=async()=>{for(let i=0;i<20;i++)await new Promise(r=>setImmediate(r));};
  return {
    dom,byId,ctx,flushPanel,
    loadingText:()=>byId['display-loading'].textContent,
    listItems:()=>byId['display-word-list'].children.map(li=>({
      status:li.dataset.status||'card',
      paragraphId:li.dataset.paragraphId,
      docOrder:Number(li.dataset.docOrder),
      firstIndex:li.dataset.firstIndex!==undefined?Number(li.dataset.firstIndex):null,
      word:li.dataset.word||null,
      wordKey:li.dataset.wordKey||null,
      text:li.textContent,
      pinyin:li.querySelector('.word-pinyin')?.textContent??null,
      gloss:li.querySelector('.word-gloss')?.textContent??null,
      level:li.querySelector('.word-level')?.textContent??null,
      trigger:li.querySelector('.narrow-card-trigger'),
      li
    }))
  };
}

function mountContent(worker,{paragraphs=[],docId='doc-u2b',innerHeight=600}={}){
  const dom=makeDomEnv();
  dom.rootDoc.dataset.zhextBilingual='on';
  const main=dom.makeEl('main');
  dom.body.append(main);
  const pNodes=paragraphs.map(spec=>{
    const p=dom.makeEl('p');
    p.id=spec.domId;
    p._rect={top:spec.top,bottom:spec.bottom,left:0,right:300,width:300,height:spec.bottom-spec.top};
    p.append(dom.makeText(spec.text));
    main.append(p);
    return p;
  });
  let ioCb=null,seq=0;
  const timers=new Map(),sent=[];
  const ctx=vm.createContext({
    console,Node:NodeConst,NodeFilter:NodeFilterConst,HTMLElement:class{},AbortController,TextEncoder,Uint8Array,CSS:{escape:s=>String(s)},
    window:{__zhextContent:false,addEventListener:(t,fn)=>(dom.winListeners[t]||=[]).push(fn)},
    location:{href:'https://fixture.test/article',origin:'https://fixture.test',pathname:'/article'},
    document:dom.document,
    innerHeight,
    scrollY:0,
    Date:{now:()=>worker.context.Date.now()},
    crypto:{
      randomUUID:()=>seq++===0?docId:`${docId}-seg-${seq-1}`,
      subtle:{digest:async(_a,bytes)=>crypto.subtle.digest('SHA-256',bytes)}
    },
    setTimeout:(fn,ms)=>{const id=++seq;timers.set(id,{fn,ms});return id;},
    clearTimeout:id=>timers.delete(id),
    requestAnimationFrame:fn=>fn(),
    IntersectionObserver:class{
      constructor(cb,opts){if(opts?.rootMargin)ioCb=cb;}
      observe(){}unobserve(){}disconnect(){}
    },
    MutationObserver:class{observe(){}disconnect(){}},
    chrome:{
      storage:{local:{get:async()=>({'v5.bilingualOn':true,'v5.wordStates':{}})},onChanged:{addListener(){},removeListener(){}}},
      runtime:{
        onMessage:{addListener(){},removeListener(){}},
        sendMessage:async msg=>{
          sent.push(plain(msg));
          return worker.sendFromTab(plain(msg),1);
        }
      }
    }
  });
  vm.runInContext(fs.readFileSync(new URL('../lib/dom-extract.js', import.meta.url), 'utf8'), ctx); vm.runInContext(fs.readFileSync(new URL('../content.js',import.meta.url),'utf8'),ctx);
  return {
    dom,ctx,pNodes,sent,timers,
    triggerIO:(els)=>ioCb(els.map(target=>({target,isIntersecting:true,intersectionRect:{width:300,height:40}}))),
    runTimers:()=>{for(const [id,t] of [...timers]){timers.delete(id);t.fn();}},
    scroll:(newY,rectUpdates)=>{
      ctx.scrollY=newY;
      for(const [idx,rect] of Object.entries(rectUpdates||{}))pNodes[idx]._rect=rect;
      for(const fn of dom.docListeners.scroll||[])fn();
    },
    resize:(newHeight,rectUpdates)=>{
      ctx.innerHeight=newHeight;
      for(const [idx,rect] of Object.entries(rectUpdates||{}))pNodes[idx]._rect=rect;
      for(const fn of dom.winListeners.resize||[])fn();
    }
  };
}

let passes=0,failures=0;
async function test(name,fn){try{await fn();passes++;console.log('PASS',name);}catch(err){failures++;console.log('FAIL',name,err.stack);}}

await test('1. scrambled request dispatch order and scrambled response return order still render strictly by DOM docOrder -> firstIndex without click (status=translated, alignmentReady=false)',async()=>{
  const gates=new Map();
  const worker=createWorker({
    translate:(_u,init)=>{
      const p=JSON.parse(init.body).paragraph;
      return new Promise(resolve=>gates.set(p,()=>resolve(json({translation:'EN:'+p}))));
    }
  });
  const content=mountContent(worker,{
    docId:'doc-order',
    paragraphs:[
      {domId:'dom-0',top:10,bottom:70,text:'茶与日常文化在首段出现，茶很香。'},
      {domId:'dom-1',top:90,bottom:150,text:'咖啡是第二段里的重要饮品。'},
      {domId:'dom-2',top:170,bottom:230,text:'传统文化在第三段结尾出现。'}
    ]
  });
  await worker.advance(20);
  const panel=mountSidePanel(worker);
  await panel.flushPanel();

  // Before any translation finishes, loading box is non-empty and browse layer is visible without clicking.
  assert.equal(panel.byId['browse-layer'].hidden,false);
  assert.equal(panel.byId['cards-layer'].hidden,true);
  assert.ok(panel.loadingText().length>0);

  // Intentionally dispatch IO in scrambled order [dom-2, dom-0, dom-1] (2 -> 0 -> 1 != DOM 0,1,2).
  content.triggerIO([content.pNodes[2]]);
  await new Promise(r=>setTimeout(r,15));
  content.triggerIO([content.pNodes[0]]);
  await new Promise(r=>setTimeout(r,15));
  content.triggerIO([content.pNodes[1]]);
  await new Promise(r=>setTimeout(r,15));
  await worker.advance(400);
  content.runTimers();
  await worker.advance(50);
  await panel.flushPanel();

  const sentReqs=content.sent.filter(m=>m.type==='PARAGRAPH_REQUEST');
  assert.equal(sentReqs.length,3);
  assert.deepEqual(sentReqs.map(r=>r.docOrder),[2,0,1],'requests sent in scrambled order, yet carry stable DOM docOrder');

  // Resolve in a DIFFERENT scrambled order: dom-1 first, then dom-2, then dom-0 (1 -> 2 -> 0).
  gates.get('【1】咖啡是第二段里的重要饮品。')();
  await worker.advance(50);
  await panel.flushPanel();

  assert.equal(worker.calls.filter(c=>c.url.endsWith('/v1/align')).length,0,'no /v1/align called without word click');
  const midItems=panel.listItems();
  assert.deepEqual(midItems.map(x=>[x.docOrder,x.status,x.word]),[
    [0,'loading',null],
    [1,'card','咖啡'],
    [2,'loading',null]
  ],'progressive: dom-1 card appears immediately at slot 1 while dom-0 and dom-2 show 本段处理中');
  assert.equal(midItems[0].text,'Processing paragraph');
  assert.equal(midItems[2].text,'Processing paragraph');
  assert.match(panel.loadingText(),/1\/3/);
  assert.match(panel.loadingText(),/1 words found/);

  gates.get('【1】传统文化在第三段结尾出现。')();
  await worker.advance(50);
  gates.get('【1】茶与日常文化在首段出现，茶很香。')();
  await worker.advance(50);
  await panel.flushPanel();

  // Verify all paragraphs stayed status=translated & alignmentReady=false (ready narrow cards without alignment).
  const storedParas=plain(worker.run('Object.values(docs.get(1).paragraphs)'));
  assert.equal(storedParas.length,3);
  for(const p of storedParas){
    assert.equal(p.status,'translated');
    assert.equal(p.alignmentReady,false);
  }
  assert.equal(worker.run('docs.get(1).cards.docOrderSource'),'content');
  assert.equal(worker.run("'docOrderNote' in docs.get(1).cards"),false);

  const finalItems=panel.listItems();
  assert.deepEqual(finalItems.map(x=>[x.docOrder,x.word]),[
    [0,'茶'],[0,'日常'],[0,'文化'],
    [1,'咖啡'],
    [2,'传统'],[2,'文化']
  ],'final narrow cards strictly follow DOM docOrder then within-paragraph firstIndex');
  assert.equal(finalItems[0].pinyin,'cha2');
  assert.match(finalItems[0].gloss,/tea/);
  assert.equal(finalItems[0].level,'HSK 3');
  assert.equal(finalItems[1].level,'Common');
  assert.match(panel.loadingText(),/3\/3 paragraphs/);
  assert.match(panel.loadingText(),/6 words found/);

  // End-to-end content scroll + resize emit throttled VIEWPORT_SNAPSHOT and replace panel list:
  await worker.advance(200);
  content.scroll(180,{0:{top:-120,bottom:-20,left:0,right:300,width:300,height:100}});
  content.runTimers();
  await worker.advance(50);
  await panel.flushPanel();
  assert.deepEqual(panel.listItems().map(x=>[x.docOrder,x.word]),[
    [1,'咖啡'],
    [2,'传统'],[2,'文化']
  ],'content scroll updates viewport snapshot and drops scrolled-out dom-0');
  assert.match(panel.loadingText(),/2\/2 paragraphs/);

  await worker.advance(200);
  content.resize(160,{});
  content.runTimers();
  await worker.advance(50);
  await panel.flushPanel();
  assert.deepEqual(panel.listItems().map(x=>[x.docOrder,x.word]),[
    [1,'咖啡']
  ],'content resize updates viewport snapshot and drops below-fold dom-2');
  assert.match(panel.loadingText(),/1\/1 paragraphs/);
});

await test('2. content docOrder replaces provisional first_seen order; scroll/resize updates viewport, and stale snapshot / mismatched docId / old offscreen paragraph never resurrect',async()=>{
  const gates=new Map();
  const worker=createWorker({
    translate:(_u,init)=>{
      const p=JSON.parse(init.body).paragraph;
      if(p.includes('慢首段'))return new Promise(resolve=>gates.set('slow',()=>resolve(json({translation:'Slow first.'}))));
      return json({translation:'EN:'+p});
    }
  });
  // Provisional first_seen before content docOrder arrives:
  const pre=worker.sendFromTab({type:'PARAGRAPH_REQUEST',docId:'doc-scroll',paragraphId:'p2',hash:'hp2',paragraph:'传统文化在第三段出现。',priority:'visible'});
  await worker.advance(250);await pre;
  assert.equal(worker.run('docs.get(1).cards.docOrderSource'),'first_seen');

  // Content docOrder arrives and replaces first_seen:
  const slowP0=worker.sendFromTab({type:'PARAGRAPH_REQUEST',docId:'doc-scroll',paragraphId:'p0',docOrder:0,hash:'hp0',paragraph:'慢首段里有茶与文化。',priority:'visible'});
  const fastP1=worker.sendFromTab({type:'PARAGRAPH_REQUEST',docId:'doc-scroll',paragraphId:'p1',docOrder:1,hash:'hp1',paragraph:'第二段里有咖啡。',priority:'visible'});
  await worker.sendFromTab({type:'VIEWPORT_SNAPSHOT',docId:'doc-scroll',snapshotId:1,visible:['p0','p1'],docOrders:{p0:0,p1:1,p2:2},total:2});
  await worker.advance(300);await fastP1;
  assert.equal(worker.run('docs.get(1).cards.docOrderSource'),'content');
  assert.equal(worker.run("'docOrderNote' in docs.get(1).cards"),false);

  const panel=mountSidePanel(worker);
  await panel.flushPanel();
  assert.deepEqual(panel.listItems().map(x=>[x.paragraphId,x.status,x.word]),[
    ['p0','loading',null],
    ['p1','card','咖啡']
  ]);

  // Prepare p3 and scroll viewport to [p2, p3] (snapshotId: 2):
  const fastP3=worker.sendFromTab({type:'PARAGRAPH_REQUEST',docId:'doc-scroll',paragraphId:'p3',docOrder:3,hash:'hp3',paragraph:'第四段里有日常与茶。',priority:'visible'});
  await worker.advance(250);await fastP3;
  const snap2=await worker.sendFromTab({type:'VIEWPORT_SNAPSHOT',docId:'doc-scroll',snapshotId:2,visible:['p2','p3'],docOrders:{p2:2,p3:3},total:2});
  assert.equal(snap2.ok,true);
  await panel.flushPanel();
  assert.deepEqual(panel.listItems().map(x=>[x.paragraphId,x.word]),[
    ['p2','传统'],['p2','文化'],['p3','日常'],['p3','茶']
  ],'scroll new snapshot replaces list with current viewport paragraphs');

  // Stale snapshotId (snapshotId: 1 <= 2) is discarded and does not resurrect p0/p1:
  const stale=await worker.sendFromTab({type:'VIEWPORT_SNAPSHOT',docId:'doc-scroll',snapshotId:1,visible:['p0','p1'],total:2});
  assert.equal(stale.ok,false);
  assert.equal(stale.ignored,'stale_snapshot');

  // Mismatched docId is discarded by both background and side_panel:
  const wrongSnap=await worker.sendFromTab({type:'VIEWPORT_SNAPSHOT',docId:'wrong-doc',snapshotId:99,visible:['p0'],total:1});
  assert.equal(wrongSnap.ok,false);
  assert.equal(wrongSnap.ignored,'doc_mismatch');
  const wrongPara=await worker.sendFromTab({type:'PARAGRAPH_REQUEST',docId:'wrong-doc',paragraphId:'wx',docOrder:0,hash:'hwx',paragraph:'咖啡与茶在错误文档。',priority:'visible'});
  assert.equal(wrongPara.data.status,'cancelled');

  // Late completion of scrolled-out p0 must NOT emit PANEL_CARDS or revive p0 in cards list:
  const beforeEvents=worker.cardEvents().length;
  gates.get('slow')();
  await worker.advance(100);
  await slowP0;
  await panel.flushPanel();
  assert.equal(worker.cardEvents().length,beforeEvents,'off-screen paragraph completion emits no PANEL_CARDS');
  assert.deepEqual(panel.listItems().map(x=>[x.paragraphId,x.word]),[
    ['p2','传统'],['p2','文化'],['p3','日常'],['p3','茶']
  ],'late completion of old paragraph p0 never revives into current viewport list');
});

await test('3. session recovery restores viewport narrow cards, content docOrder, and N/M progress without dictionary reload',async()=>{
  const first=createWorker();
  const r1=first.sendFromTab({type:'PARAGRAPH_REQUEST',docId:'doc-sess',paragraphId:'s1',docOrder:10,hash:'hs1',paragraph:'咖啡与无音词在段一。',priority:'visible'});
  const r0=first.sendFromTab({type:'PARAGRAPH_REQUEST',docId:'doc-sess',paragraphId:'s0',docOrder:2,hash:'hs0',paragraph:'茶与文化在更前段。',priority:'visible'});
  await first.advance(350);await Promise.all([r0,r1]);
  await first.sendFromTab({type:'VIEWPORT_SNAPSHOT',docId:'doc-sess',snapshotId:4,visible:['s0','s1'],docOrders:{s0:2,s1:10},total:2});

  const restarted=createWorker({initialSession:first.session,forbidDict:true});
  const panel=mountSidePanel(restarted);
  await panel.flushPanel();

  assert.equal(panel.byId['browse-layer'].hidden,false);
  assert.match(panel.loadingText(),/2\/2 paragraphs/);
  assert.match(panel.loadingText(),/4 words found/);
  const items=panel.listItems();
  assert.deepEqual(items.map(x=>[x.paragraphId,x.docOrder,x.word,x.pinyin,x.gloss]),[
    ['s0',2,'茶','cha2','tea / tea plant'],
    ['s0',2,'文化','wen2 hua4','culture / civilization'],
    ['s1',10,'咖啡','ka1 fei1','coffee'],
    ['s1',10,'无音',null,null]
  ],'missing dictionary pinyin/gloss stays absent and is never fabricated');
  assert.equal(items[3].text.includes('待确认'),false);
});

await test('4. unknown total never fabricates N/M (shows cumulative 已发现 K 个), while same-snapshot total shows N/M; three states all have non-empty real text; legacy WORD_CLICK large card still works',async()=>{
  const gates=new Map();
  const worker=createWorker({
    translate:(_u,init)=>{
      const p=JSON.parse(init.body).paragraph;
      if(p.includes('加载段'))return new Promise(resolve=>gates.set('load',()=>resolve(json({translation:'Loaded.'}))));
      if(p.includes('失败段'))return json({code:'daily_cap',message:'cap'},429);
      return json({translation:'EN:'+p});
    }
  });
  // Before any VIEWPORT_SNAPSHOT, total is unknown (null):
  const wKnown=worker.sendFromTab({type:'PARAGRAPH_REQUEST',docId:'doc-states',paragraphId:'k1',docOrder:0,hash:'hk1',paragraph:'茶与咖啡都在本段。',priority:'visible'});
  await worker.advance(250);await wKnown;
  const panel=mountSidePanel(worker);
  await panel.flushPanel();
  assert.equal(panel.loadingText().includes('/'),false,'unknown total must never display N/M');
  assert.match(panel.loadingText(),/2 words found/);

  // Inconsistent total (total !== visible.length) also stays null (no fake N/M):
  await worker.sendFromTab({type:'VIEWPORT_SNAPSHOT',docId:'doc-states',snapshotId:1,visible:['k1'],total:9});
  await panel.flushPanel();
  assert.equal(panel.loadingText().includes('/'),false,'mismatched total must not display N/M');
  assert.match(panel.loadingText(),/2 words found/);

  // Three paragraph states in same consistent snapshot: loading, ready-empty, error
  const wLoad=worker.sendFromTab({type:'PARAGRAPH_REQUEST',docId:'doc-states',paragraphId:'p-load',docOrder:1,hash:'hl',paragraph:'加载段里有文化。',priority:'visible'});
  const wEmpty=worker.sendFromTab({type:'PARAGRAPH_REQUEST',docId:'doc-states',paragraphId:'p-empty',docOrder:2,hash:'he',paragraph:'罕词与缺频没有可学词。',priority:'visible'});
  const wErr=worker.sendFromTab({type:'PARAGRAPH_REQUEST',docId:'doc-states',paragraphId:'p-err',docOrder:3,hash:'herr',paragraph:'失败段里有传统与茶。',priority:'visible'});
  await worker.advance(350);await Promise.all([wEmpty,wErr]);
  await worker.sendFromTab({type:'VIEWPORT_SNAPSHOT',docId:'doc-states',snapshotId:2,visible:['p-load','p-empty','p-err'],docOrders:{'p-load':1,'p-empty':2,'p-err':3},total:3});
  await panel.flushPanel();

  assert.match(panel.loadingText(),/1\/3/,'ready-empty counts as 1/3 processed in same snapshot');
  const rows=panel.listItems();
  assert.equal(rows.length,3);
  assert.equal(rows[0].status,'loading');
  assert.equal(rows[0].text,'Processing paragraph');
  assert.equal(rows[1].status,'ready-empty');
  assert.equal(rows[1].text,'No study words in this paragraph');
  assert.equal(rows[2].status,'error');
  assert.match(rows[2].text,/Translation failed/);
  assert.ok(rows.every(r=>r.text.trim().length>0),'all three states render non-empty Chinese copy');

  // Legacy WORD_CLICK -> PANEL_WORD large-card path remains functional:
  await worker.sendFromTab({type:'WORD_CLICK',docId:'doc-states',paragraphId:'k1',hash:'hk1',paragraph:'茶与咖啡都在本段。',token:{w:'茶',i:0,s:0,e:1}});
  await worker.advance(100);
  await panel.flushPanel();
  assert.equal(panel.byId['cards-layer'].hidden,true);
  assert.equal(panel.byId['browse-layer'].hidden,false);
  const expCard=panel.byId['display-word-list'].querySelector('.card-expanded-area');
  assert.ok(expCard,'点词在列表内原位展开');
  assert.equal(expCard.querySelector('.word-name')?.textContent,'茶');
  await panel.byId['back-overview'].click();
  assert.equal(panel.byId['cards-layer'].hidden,true);
  assert.equal(panel.byId['browse-layer'].hidden,false);
  assert.equal(panel.byId['display-word-list'].querySelector('.card-expanded-area'),null);

  gates.get('load')();
  await worker.advance(100);await wLoad;
});

await test('5. focus management follows pm-steer-1301: never steals outside focus, falls back to next expand button when focused card is removed, and falls back to heading when no cards remain',async()=>{
  const worker=createWorker();
  for(const [id,ord,text] of [['f0',0,'茶在第一段里出现。'],['f1',1,'咖啡在第二段里出现。'],['f2',2,'传统文化在第三段出现。']]){
    const r=worker.sendFromTab({type:'PARAGRAPH_REQUEST',docId:'doc-focus',paragraphId:id,docOrder:ord,hash:'h'+id,paragraph:text,priority:'visible'});
    await worker.advance(220);await r;
  }
  await worker.sendFromTab({type:'VIEWPORT_SNAPSHOT',docId:'doc-focus',snapshotId:1,visible:['f0','f1','f2'],docOrders:{f0:0,f1:1,f2:2},total:3});
  const panel=mountSidePanel(worker);
  await panel.flushPanel();

  // Outside focus (#open-options) is never stolen on snapshot update:
  panel.byId['open-options'].focus();
  await worker.sendFromTab({type:'VIEWPORT_SNAPSHOT',docId:'doc-focus',snapshotId:2,visible:['f0','f1','f2'],docOrders:{f0:0,f1:1,f2:2},total:3});
  await panel.flushPanel();
  assert.equal(panel.dom.document.activeElement,panel.byId['open-options']);

  // Focus card f1::咖啡; keep f1 in snapshot -> focus stays on f1::咖啡 trigger:
  const f1Trigger=panel.listItems().find(x=>x.wordKey==='f1::咖啡').trigger;
  f1Trigger.focus();
  await worker.sendFromTab({type:'VIEWPORT_SNAPSHOT',docId:'doc-focus',snapshotId:3,visible:['f0','f1'],docOrders:{f0:0,f1:1},total:2});
  await panel.flushPanel();
  assert.equal(panel.dom.document.activeElement.dataset.cardKey,'f1::咖啡');

  // Restore [f0, f1, f2], focus f1::咖啡, then remove f1 -> focus falls back to next expand button (f2::传统):
  await worker.sendFromTab({type:'VIEWPORT_SNAPSHOT',docId:'doc-focus',snapshotId:4,visible:['f0','f1','f2'],docOrders:{f0:0,f1:1,f2:2},total:3});
  await panel.flushPanel();
  panel.listItems().find(x=>x.wordKey==='f1::咖啡').trigger.focus();
  await worker.sendFromTab({type:'VIEWPORT_SNAPSHOT',docId:'doc-focus',snapshotId:5,visible:['f0','f2'],docOrders:{f0:0,f2:2},total:2});
  await panel.flushPanel();
  assert.equal(panel.dom.document.activeElement.dataset.cardKey,'f2::传统');

  // Remove all remaining cards -> focus falls back to #browse-heading:
  await worker.sendFromTab({type:'VIEWPORT_SNAPSHOT',docId:'doc-focus',snapshotId:6,visible:[],docOrders:{},total:0});
  await panel.flushPanel();
  assert.equal(panel.dom.document.activeElement,panel.byId['browse-heading']);
});

console.log(`SUMMARY ${passes} passed, ${failures} failed (simulated message test, not real Chrome)`);
process.exitCode=failures?1:0;
