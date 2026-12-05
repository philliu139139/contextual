// NOTE: Simulated VM integration test for Unit 3a2:
// Content word click (PANEL_WORD path) expands card inline in narrow card list,
// inserts off-list word by docOrder -> firstIndex, single-card expansion across entire list,
// no popup large card layer.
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
      async click(){for(const fn of this.handlers.click||[])await fn({target:this,preventDefault(){},stopPropagation(){}});},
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
      card:li.querySelector('.word-card'),
      expandedArea:li.querySelector('.card-expanded-area')||li.querySelector('.expanded-area'),
      li
    }))
  };
}

let passes=0,failures=0;
async function test(name,fn){
  try{
    await fn();
    passes++;
    console.log('PASS',name);
  }catch(err){
    failures++;
    console.log('FAIL',name,err.stack);
  }
}

async function setupFixture(){
  const worker=createWorker();
  for(const [id,ord,text] of [
    ['p0',0,'茶与文化在第一段出现。'],
    ['p1',1,'咖啡在第二段出现。'],
    ['p2',2,'日常生活在第三段出现。']
  ]){
    const r=worker.sendFromTab({type:'PARAGRAPH_REQUEST',docId:'doc-u3a2',paragraphId:id,docOrder:ord,hash:'h'+id,paragraph:text,priority:'visible'});
    await worker.advance(220);await r;
  }
  // Initially expose p0 and p2 only in viewport snapshot; p1 is off-list initially
  await worker.sendFromTab({type:'VIEWPORT_SNAPSHOT',docId:'doc-u3a2',snapshotId:1,visible:['p0','p2'],docOrders:{p0:0,p2:2},total:2});
  const panel=mountSidePanel(worker);
  await panel.flushPanel();
  return {worker,panel};
}

// Test 1: 点已在列表的词 -> 展开该卡且仅一张，不再弹旧独立大卡层
await test('1. 点已在列表的词：展开那张卡且全列表仅一张展开，不再弹旧独立大卡层',async()=>{
  const {worker,panel}=await setupFixture();

  let items=panel.listItems();
  assert.equal(items.length,3,'初始列表含 p0 的 茶、文化 和 p2 的 日常');
  assert.equal(items[0].word,'茶');
  assert.equal(items[1].word,'文化');
  assert.equal(items[2].word,'日常');

  // Verify all collapsed initially
  for(const item of items){
    assert.equal(item.trigger.getAttribute('aria-expanded'),'false');
    assert.equal(item.card.dataset.view,'narrow');
    assert.equal(item.expandedArea,null);
  }
  assert.equal(panel.byId['cards-layer'].hidden,true);
  assert.equal(panel.byId['browse-layer'].hidden,false);

  // Click "文化" in content (already in p0 of narrow card list)
  const clickPromise=worker.sendFromTab({
    type:'WORD_CLICK',
    docId:'doc-u3a2',
    paragraphId:'p0',
    hash:'hp0',
    paragraph:'茶与文化在第一段出现。',
    token:{w:'文化',i:2,s:2,e:4}
  });
  await worker.advance(100);
  await clickPromise;
  await panel.flushPanel();

  // Cards layer must NOT be popped; browse layer stays visible
  assert.equal(panel.byId['cards-layer'].hidden,true,'不再弹旧独立大卡层');
  assert.equal(panel.byId['browse-layer'].hidden,false,'浏览层保持可见');

  items=panel.listItems();
  assert.equal(items.length,3);

  // Card 0 (茶) collapsed
  assert.equal(items[0].word,'茶');
  assert.equal(items[0].trigger.getAttribute('aria-expanded'),'false');
  assert.equal(items[0].card.dataset.view,'narrow');
  assert.equal(items[0].expandedArea,null);

  // Card 1 (文化) expanded
  assert.equal(items[1].word,'文化');
  assert.equal(items[1].trigger.getAttribute('aria-expanded'),'true');
  assert.equal(items[1].card.dataset.view,'expanded');
  assert.equal(items[1].card.classList.contains('is-expanded'),true);
  assert.ok(items[1].expandedArea,'展开区存在于文化卡片内');
  assert.equal(items[1].expandedArea.querySelector('.word-name')?.textContent,'文化');
  assert.equal(items[1].expandedArea.querySelector('.word-pinyin')?.textContent,'wen2 hua4');
  assert.equal(items[1].expandedArea.querySelector('.word-gloss')?.textContent,'culture / civilization');

  // Card 2 (日常) collapsed
  assert.equal(items[2].word,'日常');
  assert.equal(items[2].trigger.getAttribute('aria-expanded'),'false');
  assert.equal(items[2].card.dataset.view,'narrow');
  assert.equal(items[2].expandedArea,null);

  // Exactly 1 expanded card across entire list
  const expandedCount=panel.byId['display-word-list'].querySelectorAll('.card-expanded-area').length;
  assert.equal(expandedCount,1,'全列表仅一张展开');
});

// Test 2: 点列表外词 -> 插入位置在前后段之间正确、展开
await test('2. 点列表外词：按 docOrder->firstIndex 插入到正确位置并展开，全列表仅一张展开',async()=>{
  const {worker,panel}=await setupFixture();

  // Part A: Word in paragraph p1 (docOrder 1), which is between p0 (docOrder 0) and p2 (docOrder 2)
  const clickP1=worker.sendFromTab({
    type:'WORD_CLICK',
    docId:'doc-u3a2',
    paragraphId:'p1',
    hash:'hp1',
    paragraph:'咖啡在第二段出现。',
    token:{w:'咖啡',i:0,s:0,e:2}
  });
  await worker.advance(100);
  await clickP1;
  await panel.flushPanel();

  assert.equal(panel.byId['cards-layer'].hidden,true,'不再弹旧独立大卡层');
  assert.equal(panel.byId['browse-layer'].hidden,false);

  let items=panel.listItems();
  assert.equal(items.length,4,'列表扩充为 4 张卡');

  // Verify exact ordering: p0 (茶, 文化) -> p1 (咖啡) -> p2 (日常)
  assert.equal(items[0].word,'茶');
  assert.equal(items[0].paragraphId,'p0');
  assert.equal(items[0].docOrder,0);

  assert.equal(items[1].word,'文化');
  assert.equal(items[1].paragraphId,'p0');
  assert.equal(items[1].docOrder,0);

  assert.equal(items[2].word,'咖啡');
  assert.equal(items[2].paragraphId,'p1');
  assert.equal(items[2].docOrder,1);
  assert.equal(items[2].trigger.getAttribute('aria-expanded'),'true');
  assert.equal(items[2].card.dataset.view,'expanded');
  assert.ok(items[2].expandedArea,'咖啡展开区存在');
  assert.equal(items[2].expandedArea.querySelector('.word-name')?.textContent,'咖啡');
  assert.equal(items[2].expandedArea.querySelector('.word-pinyin')?.textContent,'ka1 fei1');

  assert.equal(items[3].word,'日常');
  assert.equal(items[3].paragraphId,'p2');
  assert.equal(items[3].docOrder,2);

  // Exactly 1 expanded card
  assert.equal(panel.byId['display-word-list'].querySelectorAll('.card-expanded-area').length,1);

  // Part B: Word in paragraph p0 but not originally in narrow card list: 传统 (firstIndex 1)
  // It should be inserted inside p0 between 茶 (firstIndex 0) and 文化 (firstIndex 2)
  const clickP0Mid=worker.sendFromTab({
    type:'WORD_CLICK',
    docId:'doc-u3a2',
    paragraphId:'p0',
    hash:'hp0',
    paragraph:'茶与文化在第一段出现。',
    token:{w:'传统',i:1,s:1,e:3}
  });
  await worker.advance(100);
  await clickP0Mid;
  await panel.flushPanel();

  items=panel.listItems();
  assert.equal(items.length,5,'列表扩充为 5 张卡');

  // Verify order in p0: 茶 (0) -> 传统 (1) -> 文化 (2) -> 咖啡 (p1) -> 日常 (p2)
  assert.equal(items[0].word,'茶');
  assert.equal(items[0].firstIndex,0);
  assert.equal(items[0].expandedArea,null);

  assert.equal(items[1].word,'传统');
  assert.equal(items[1].firstIndex,1);
  assert.equal(items[1].trigger.getAttribute('aria-expanded'),'true');
  assert.equal(items[1].card.dataset.view,'expanded');
  assert.ok(items[1].expandedArea,'传统展开区存在');
  assert.equal(items[1].expandedArea.querySelector('.word-name')?.textContent,'传统');
  assert.equal(items[1].expandedArea.querySelector('.word-pinyin')?.textContent,'chuan2 tong3');

  assert.equal(items[2].word,'文化');
  assert.equal(items[2].firstIndex,2);
  assert.equal(items[2].expandedArea,null);

  assert.equal(items[3].word,'咖啡');
  assert.equal(items[3].expandedArea,null,'咖啡已收起');

  assert.equal(items[4].word,'日常');
  assert.equal(items[4].expandedArea,null);

  assert.equal(panel.byId['display-word-list'].querySelectorAll('.card-expanded-area').length,1);
});

// Test 3: 点另一个词 -> 前一张收起
await test('3. 点另一个词：前一张收起，全列表同时仅一张展开',async()=>{
  const {worker,panel}=await setupFixture();

  // Expand 文化 in p0
  await worker.sendFromTab({
    type:'WORD_CLICK',
    docId:'doc-u3a2',
    paragraphId:'p0',
    hash:'hp0',
    paragraph:'茶与文化在第一段出现。',
    token:{w:'文化',i:2,s:2,e:4}
  });
  await worker.advance(100);
  await panel.flushPanel();

  let items=panel.listItems();
  assert.ok(items.find(x=>x.word==='文化').expandedArea);
  assert.equal(panel.byId['display-word-list'].querySelectorAll('.card-expanded-area').length,1);

  // Now click 日常 in p2
  await worker.sendFromTab({
    type:'WORD_CLICK',
    docId:'doc-u3a2',
    paragraphId:'p2',
    hash:'hp2',
    paragraph:'日常生活在第三段出现。',
    token:{w:'日常',i:0,s:0,e:2}
  });
  await worker.advance(100);
  await panel.flushPanel();

  items=panel.listItems();
  // 文化 must be collapsed
  const cardWenHua=items.find(x=>x.word==='文化');
  assert.equal(cardWenHua.trigger.getAttribute('aria-expanded'),'false');
  assert.equal(cardWenHua.card.dataset.view,'narrow');
  assert.equal(cardWenHua.expandedArea,null,'前一张文化必须收起');

  // 日常 must be expanded
  const cardRiChang=items.find(x=>x.word==='日常');
  assert.equal(cardRiChang.trigger.getAttribute('aria-expanded'),'true');
  assert.equal(cardRiChang.card.dataset.view,'expanded');
  assert.ok(cardRiChang.expandedArea,'日常展开');

  // Entire list has exactly 1 expanded card
  assert.equal(panel.byId['display-word-list'].querySelectorAll('.card-expanded-area').length,1);

  // Now click 茶 in p0
  await worker.sendFromTab({
    type:'WORD_CLICK',
    docId:'doc-u3a2',
    paragraphId:'p0',
    hash:'hp0',
    paragraph:'茶与文化在第一段出现。',
    token:{w:'茶',i:0,s:0,e:1}
  });
  await worker.advance(100);
  await panel.flushPanel();

  items=panel.listItems();
  // 日常 collapsed
  assert.equal(items.find(x=>x.word==='日常').expandedArea,null,'日常收起');

  // 茶 expanded
  const cardCha=items.find(x=>x.word==='茶');
  assert.equal(cardCha.trigger.getAttribute('aria-expanded'),'true');
  assert.ok(cardCha.expandedArea,'茶展开');

  assert.equal(panel.byId['display-word-list'].querySelectorAll('.card-expanded-area').length,1);

  // Cards layer stays hidden the entire time
  assert.equal(panel.byId['cards-layer'].hidden,true);
  assert.equal(panel.byId['browse-layer'].hidden,false);
});


// Test 4: 直接发 PANEL_WORD 消息插入新词与展开，再点卡片内收起按钮收起
await test('4. 直接发 PANEL_WORD 消息：正确插入展开，且卡片内收起按钮可收起',async()=>{
  const {worker,panel}=await setupFixture();

  // Directly send PANEL_WORD for an off-list word with explicit docOrder and firstIndex
  const directMsg={
    type:'PANEL_WORD',
    tabId:1,
    item:{
      word:'罕词',
      paragraphId:'p3',
      docOrder:3,
      tokenId:'0',
      lexicon:{
        word:'罕词',
        pinyin:'han3 ci2',
        gloss:'rare fixture term',
        hsk:0
      }
    }
  };
  for(const fn of worker.panelListeners)fn(directMsg);
  await panel.flushPanel();

  assert.equal(panel.byId['cards-layer'].hidden,true);
  assert.equal(panel.byId['browse-layer'].hidden,false);

  let items=panel.listItems();
  assert.equal(items.length,4);
  const lastItem=items[3];
  assert.equal(lastItem.word,'罕词');
  assert.equal(lastItem.docOrder,3);
  assert.equal(lastItem.trigger.getAttribute('aria-expanded'),'true');
  assert.equal(lastItem.card.dataset.view,'expanded');
  assert.ok(lastItem.expandedArea);
  assert.equal(lastItem.expandedArea.querySelector('.word-name')?.textContent,'罕词');
  assert.equal(lastItem.expandedArea.querySelector('.word-pinyin')?.textContent,'han3 ci2');
  assert.equal(lastItem.expandedArea.querySelector('.word-gloss')?.textContent,'rare fixture term');

  // Click collapse button in expanded area
  const collapseBtn=lastItem.expandedArea.querySelector('.expanded-collapse-btn');
  assert.ok(collapseBtn);
  await collapseBtn.click();
  await panel.flushPanel();

  items=panel.listItems();
  assert.equal(items[3].trigger.getAttribute('aria-expanded'),'false');
  assert.equal(items[3].card.dataset.view,'narrow');
  assert.equal(items[3].expandedArea,null);
  assert.equal(panel.byId['display-word-list'].querySelectorAll('.card-expanded-area').length,0);
});
console.log(`SUMMARY ${passes} passed, ${failures} failed`);
if(failures>0)process.exit(1);
