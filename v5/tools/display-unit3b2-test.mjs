// NOTE: Simulated VM integration test for Unit 3b Step 2:
// Auto-collapse wide card when its paragraph is completely offscreen in viewport snapshot,
// and merge latest cached snapshot.
// When paragraph is still partially visible, keep expanded.
// Mismatched docId or stale snapshotId never triggers collapse.
// Focus fallback moves to next valid trigger button when focused card is removed/collapsed,
// and falls back to heading when no cards remain; never steals outside focus.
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
      nodeType:NodeConst.ELEMENT_NODE,
      tagName:tag.toUpperCase(),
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
        const s=makeEl('shadow-root');
        s.host=this;
        this.shadowRoot=s;
        return s;
      },
      setAttribute(k,v){this.attributes[k]=String(v);if(k==='role')this.role=String(v);if(k.startsWith('data-')){const camel=k.slice(5).replace(/-([a-z])/g,(_,c)=>c.toUpperCase());this.dataset[camel]=String(v);}},
      getAttribute(k){return this.attributes[k]??null;},
      hasAttribute(k){return k in this.attributes;},
      removeAttribute(k){delete this.attributes[k];},
      addEventListener(type,fn){(this.handlers[type]||=[]).push(fn);},
      removeEventListener(type,fn){this.handlers[type]=(this.handlers[type]||[]).filter(h=>h!==fn);},
      dispatchEvent(evt){
        const type=typeof evt==='string'?evt:evt?.type;
        for(const h of this.handlers[type]||[])h(evt);
        return true;
      },
      click(){
        this.focus();
        this.dispatchEvent({type:'click',target:this,stopPropagation(){}});
      },
      append(...items){
        for(const item of items){
          if(item==null)continue;
          const child=typeof item==='string'?makeText(item):item;
          child.parentElement=this;
          child.isConnected=this.isConnected;
          this.children.push(child);
        }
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
      querySelector(sel){
        const list=walkOrder(this);
        for(const n of list){if(n!==this&&matchesAny(n,sel))return n;}
        return null;
      },
      querySelectorAll(sel){
        const list=walkOrder(this),out=[];
        for(const n of list){if(n!==this&&matchesAny(n,sel))out.push(n);}
        return out;
      },
      closest(sel){
        let cur=this;
        while(cur&&cur.nodeType===1){
          if(matchesAny(cur,sel))return cur;
          cur=cur.parentElement;
        }
        return null;
      },
      compareDocumentPosition(other){
        if(this===other)return 0;
        const list=walkOrder(rootDoc);
        const i=list.indexOf(this),j=list.indexOf(other);
        if(i===-1||j===-1)return 0;
        return i<j?NodeConst.DOCUMENT_POSITION_FOLLOWING:NodeConst.DOCUMENT_POSITION_PRECEDING;
      },
      get textContent(){
        if(this._text)return this._text;
        return this.children.map(c=>c.textContent).join('');
      },
      set textContent(v){
        this.children=[];this._text=String(v);
      },
      classList:{
        _el:null,
        add(...tokens){
          const set=new Set(String(this._el.className||'').split(/\s+/).filter(Boolean));
          for(const t of tokens)if(t)set.add(t);
          this._el.className=[...set].join(' ');
        },
        remove(...tokens){
          const removeSet=new Set(tokens);
          const set=new Set(String(this._el.className||'').split(/\s+/).filter(Boolean));
          for(const t of removeSet)set.delete(t);
          this._el.className=[...set].join(' ');
        },
        contains(token){
          return String(this._el.className||'').split(/\s+/).includes(token);
        },
        toggle(token,force){
          if(force===true){this.add(token);return true;}
          if(force===false){this.remove(token);return false;}
          if(this.contains(token)){this.remove(token);return false;}
          this.add(token);return true;
        }
      }
    };
    el.classList._el=el;
    return el;
  }
  function makeText(txt=''){
    return {
      nodeType:NodeConst.TEXT_NODE,
      nodeValue:String(txt),
      parentElement:null,
      isConnected:true,
      get textContent(){return this.nodeValue;},
      set textContent(v){this.nodeValue=String(v);},
      compareDocumentPosition(other){
        const list=walkOrder(rootDoc);
        const i=list.indexOf(this),j=list.indexOf(other);
        if(i===-1||j===-1)return 0;
        return i<j?NodeConst.DOCUMENT_POSITION_FOLLOWING:NodeConst.DOCUMENT_POSITION_PRECEDING;
      }
    };
  }
  function createTreeWalker(root,whatToShow=NodeFilterConst.SHOW_TEXT,filter=null){
    const nodes=walkOrder(root).filter(n=>{
      if(whatToShow===NodeFilterConst.SHOW_TEXT&&n.nodeType!==NodeConst.TEXT_NODE)return false;
      if(filter&&typeof filter.acceptNode==='function')return filter.acceptNode(n)===NodeFilterConst.FILTER_ACCEPT;
      return true;
    });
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
    ['p2',2,'日常生活在第三段出现。'],
    ['p3',3,'传统在第四段出现。']
  ]){
    const r=worker.sendFromTab({type:'PARAGRAPH_REQUEST',docId:'doc-u3b2',paragraphId:id,docOrder:ord,hash:'h'+id,paragraph:text,priority:'visible'});
    await worker.advance(220);await r;
  }
  // Initially expose p0 and p2 only in viewport snapshot
  await worker.sendFromTab({type:'VIEWPORT_SNAPSHOT',docId:'doc-u3b2',snapshotId:1,visible:['p0','p2'],docOrders:{p0:0,p2:2},total:2});
  const panel=mountSidePanel(worker);
  await panel.flushPanel();
  return {worker,panel};
}

// Test 1: 整段离屏→收起且缓存合并出现
await test('1. 整段离屏→收起且缓存合并出现：宽卡所属段整段离屏时自动收起，并合并新视口快照渲染',async()=>{
  const {worker,panel}=await setupFixture();

  let items=panel.listItems();
  assert.equal(items.length,3);
  assert.deepEqual(items.map(x=>x.word),['茶','文化','日常']);

  // Expand 茶 in p0
  items[0].trigger.click();
  await panel.flushPanel();

  items=panel.listItems();
  assert.equal(items[0].word,'茶');
  assert.equal(items[0].trigger.getAttribute('aria-expanded'),'true');
  assert.equal(items[0].card.dataset.view,'expanded');
  assert.ok(items[0].expandedArea,'茶卡片处于展开状态');

  // Push Snapshot 2 where p0 is offscreen: visible=['p1','p2','p3']
  await worker.sendFromTab({
    type:'VIEWPORT_SNAPSHOT',
    docId:'doc-u3b2',
    snapshotId:2,
    visible:['p1','p2','p3'],
    docOrders:{p1:1,p2:2,p3:3},
    total:3
  });
  await panel.flushPanel();

  // p0 is completely offscreen -> wide card auto-collapses and Snapshot 2 is merged and rendered
  items=panel.listItems();
  assert.equal(items.length,3,'p0 离屏收起后，显示 p1, p2, p3 的卡片');
  assert.deepEqual(items.map(x=>[x.docOrder,x.word]),[
    [1,'咖啡'],[2,'日常'],[3,'传统']
  ],'合并后按 docOrder 严格排序');
  assert.ok(items.every(x=>x.trigger.getAttribute('aria-expanded')==='false'),'宽卡已自动收起，所有卡片均处于收起状态');
  assert.equal(panel.byId['display-word-list'].querySelectorAll('.card-expanded-area').length,0);
});

// Test 2: 部分可见→不收起
await test('2. 部分可见→不收起：宽卡所属段仍在可见集合内时保持展开且列表冻结',async()=>{
  const {worker,panel}=await setupFixture();

  let items=panel.listItems();
  // Expand 茶 in p0 (p0 has 茶 and 文化)
  items[0].trigger.click();
  await panel.flushPanel();

  items=panel.listItems();
  assert.equal(items[0].word,'茶');
  assert.equal(items[0].trigger.getAttribute('aria-expanded'),'true');
  const countBefore=items.length;
  const keysBefore=items.map(x=>x.wordKey);

  // Push Snapshot 2 where p0 is still visible (visible=['p0','p1','p2'])
  await worker.sendFromTab({
    type:'VIEWPORT_SNAPSHOT',
    docId:'doc-u3b2',
    snapshotId:2,
    visible:['p0','p1','p2'],
    docOrders:{p0:0,p1:1,p2:2},
    total:3
  });
  await panel.flushPanel();

  // Paragraph p0 is still in visible set -> wide card does NOT collapse, list remains frozen
  items=panel.listItems();
  assert.equal(items.length,countBefore,'部分可见不收起：卡数不变');
  assert.deepEqual(items.map(x=>x.wordKey),keysBefore,'列表保持冻结');
  assert.equal(items[0].word,'茶');
  assert.equal(items[0].trigger.getAttribute('aria-expanded'),'true','茶仍保持展开');
  assert.equal(items[0].card.dataset.view,'expanded');

  // Manual collapse afterwards merges Snapshot 2
  items[0].trigger.click();
  await panel.flushPanel();
  items=panel.listItems();
  assert.equal(items.length,4,'手动收起后合并 Snapshot 2 (4 张卡)');
  assert.deepEqual(items.map(x=>[x.docOrder,x.word]),[
    [0,'茶'],[0,'文化'],[1,'咖啡'],[2,'日常']
  ]);
});

// Test 3: 旧 doc/旧快照→不收起
await test('3. 旧 doc/旧快照→不收起：docId 不符或 snapshotId 更旧的快照被忽略，不触发收起',async()=>{
  const {worker,panel}=await setupFixture();

  let items=panel.listItems();
  // Expand 茶 in p0
  items[0].trigger.click();
  await panel.flushPanel();

  assert.equal(panel.listItems()[0].trigger.getAttribute('aria-expanded'),'true');

  // Send Snapshot 2 with p0, p1, p2 (stays expanded and caches Snapshot 2, latestSnapshotId becomes 2)
  await worker.sendFromTab({
    type:'VIEWPORT_SNAPSHOT',
    docId:'doc-u3b2',
    snapshotId:2,
    visible:['p0','p1','p2'],
    docOrders:{p0:0,p1:1,p2:2},
    total:3
  });
  await panel.flushPanel();
  assert.equal(panel.listItems()[0].trigger.getAttribute('aria-expanded'),'true');

  // 1) Mismatched docId: snapshot for wrong doc where p0 is absent
  await worker.sendFromTab({
    type:'VIEWPORT_SNAPSHOT',
    docId:'wrong-doc',
    snapshotId:99,
    visible:['p1','p2'],
    docOrders:{p1:1,p2:2},
    total:2
  });
  await panel.flushPanel();
  assert.equal(panel.listItems()[0].trigger.getAttribute('aria-expanded'),'true','docId 不符不触发收起');

  // Also test direct PANEL_CARDS dispatch with wrong docId
  for(const fn of worker.panelListeners){
    fn({
      type:'PANEL_CARDS',
      tabId:1,
      docId:'another-wrong-doc',
      snapshotId:100,
      cards:{paragraphs:[{paragraphId:'p1',docOrder:1,status:'ready',words:[]}]}
    });
  }
  await panel.flushPanel();
  assert.equal(panel.listItems()[0].trigger.getAttribute('aria-expanded'),'true','PANEL_CARDS docId 不符不触发收起');

  // 2) Stale snapshotId: snapshotId 1 < latestSnapshotId (2), where p0 is absent
  await worker.sendFromTab({
    type:'VIEWPORT_SNAPSHOT',
    docId:'doc-u3b2',
    snapshotId:1,
    visible:['p1','p2'],
    docOrders:{p1:1,p2:2},
    total:2
  });
  await panel.flushPanel();
  assert.equal(panel.listItems()[0].trigger.getAttribute('aria-expanded'),'true','旧 snapshotId 不触发收起');

  // Also test direct PANEL_CARDS dispatch with stale snapshotId
  for(const fn of worker.panelListeners){
    fn({
      type:'PANEL_CARDS',
      tabId:1,
      docId:'doc-u3b2',
      snapshotId:1,
      cards:{paragraphs:[{paragraphId:'p1',docOrder:1,status:'ready',words:[]}]}
    });
  }
  await panel.flushPanel();
  assert.equal(panel.listItems()[0].trigger.getAttribute('aria-expanded'),'true','旧 PANEL_CARDS 快照不触发收起');
});

// Test 4: 焦点在展开卡内被收起→落到有效触发
await test('4. 焦点在展开卡内被收起→落到有效触发：焦点在展开卡内（触发按钮或收起按钮）因离屏收起时，移到下一张有效卡触发按钮；无卡时落到标题',async()=>{
  const {worker,panel}=await setupFixture();

  // Expose [p0, p1, p2] initially so p1 is the next card following p0
  await worker.sendFromTab({
    type:'VIEWPORT_SNAPSHOT',
    docId:'doc-u3b2',
    snapshotId:2,
    visible:['p0','p1','p2'],
    docOrders:{p0:0,p1:1,p2:2},
    total:3
  });
  await panel.flushPanel();

  let items=panel.listItems();
  // Expand 茶 in p0
  items[0].trigger.click();
  await panel.flushPanel();

  items=panel.listItems();
  assert.equal(items[0].trigger.getAttribute('aria-expanded'),'true');

  // Subtest 4a: Focus inside expanded card (on the collapse button in expandedArea)
  const collapseBtn=items[0].expandedArea.querySelector('.expanded-collapse-btn');
  assert.ok(collapseBtn,'展开区内收起按钮存在');
  collapseBtn.focus();
  assert.equal(panel.dom.document.activeElement,collapseBtn,'焦点置于展开卡收起按钮');

  // Send Snapshot 2 where p0 is offscreen: visible=['p1','p2']
  await worker.sendFromTab({
    type:'VIEWPORT_SNAPSHOT',
    docId:'doc-u3b2',
    snapshotId:3,
    visible:['p1','p2'],
    docOrders:{p1:1,p2:2},
    total:2
  });
  await panel.flushPanel();

  // p0 collapsed & removed -> focus falls back to next valid card trigger (p1::咖啡)
  assert.equal(panel.dom.document.activeElement.dataset.cardKey,'p1::咖啡','焦点落到下一张有效卡触发按钮');

  // Subtest 4b: Focus on trigger of expanded card, then remove all remaining cards
  // Expand p1::咖啡
  items=panel.listItems();
  items[0].trigger.click();
  await panel.flushPanel();
  assert.equal(panel.listItems()[0].trigger.getAttribute('aria-expanded'),'true');
  panel.listItems()[0].trigger.focus();
  assert.equal(panel.dom.document.activeElement.dataset.cardKey,'p1::咖啡');

  // Send Snapshot 4 removing all remaining cards: visible=[]
  await worker.sendFromTab({
    type:'VIEWPORT_SNAPSHOT',
    docId:'doc-u3b2',
    snapshotId:4,
    visible:[],
    docOrders:{},
    total:0
  });
  await panel.flushPanel();

  // When no cards remain, focus falls back to #browse-heading
  assert.equal(panel.dom.document.activeElement,panel.byId['browse-heading'],'没有卡时焦点落到标题');
});

// Test 5: 焦点在外部元素→不变
await test('5. 焦点在外部元素→不变：焦点在面板外其他元素或正文时，离屏收起更新绝不抢夺焦点',async()=>{
  const {worker,panel}=await setupFixture();

  // Expand 茶 in p0
  panel.listItems()[0].trigger.click();
  await panel.flushPanel();
  assert.equal(panel.listItems()[0].trigger.getAttribute('aria-expanded'),'true');

  // Subtest 5a: Focus on outside element in side panel (#open-options)
  panel.byId['open-options'].focus();
  assert.equal(panel.dom.document.activeElement,panel.byId['open-options']);

  // Send Snapshot 2 removing p0: visible=['p1','p2']
  await worker.sendFromTab({
    type:'VIEWPORT_SNAPSHOT',
    docId:'doc-u3b2',
    snapshotId:2,
    visible:['p1','p2'],
    docOrders:{p1:1,p2:2},
    total:2
  });
  await panel.flushPanel();

  // Card was auto-collapsed, but outside focus is preserved
  assert.equal(panel.dom.document.activeElement,panel.byId['open-options'],'焦点在外部元素时不动');
  let items=panel.listItems();
  assert.deepEqual(items.map(x=>x.word),['咖啡','日常']);

  // Subtest 5b: Focus in webpage / body / outside panel (activeElement is body or null)
  // Expand 咖啡 in p1
  items[0].trigger.click();
  await panel.flushPanel();
  assert.equal(panel.listItems()[0].trigger.getAttribute('aria-expanded'),'true');

  panel.dom.document.activeElement=panel.dom.body;

  // Send Snapshot 3 removing p1: visible=['p2','p3']
  await worker.sendFromTab({
    type:'VIEWPORT_SNAPSHOT',
    docId:'doc-u3b2',
    snapshotId:3,
    visible:['p2','p3'],
    docOrders:{p2:2,p3:3},
    total:2
  });
  await panel.flushPanel();

  // Focus remains on body (not stolen by list cards or heading)
  assert.equal(panel.dom.document.activeElement,panel.dom.body,'焦点在正文/body时不动');
});

console.log(`SUMMARY ${passes} passed, ${failures} failed`);
if(failures>0)process.exit(1);
