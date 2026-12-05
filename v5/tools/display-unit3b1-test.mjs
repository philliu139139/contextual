// NOTE: Simulated VM integration test for Unit 3b Step 1:
// Freeze list order during wide card expansion — receiving new PANEL_CARDS/viewport snapshot
// only caches without reordering or appending.
// When wide card collapses (manually or clicking another card), merge latest cached snapshot and re-render.
// When no card is expanded, snapshot takes effect immediately.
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
    ['p2',2,'日常生活在第三段出现。'],
    ['p3',3,'传统在第四段出现。']
  ]){
    const r=worker.sendFromTab({type:'PARAGRAPH_REQUEST',docId:'doc-u3b1',paragraphId:id,docOrder:ord,hash:'h'+id,paragraph:text,priority:'visible'});
    await worker.advance(220);await r;
  }
  // Initially expose p0 and p2 only in viewport snapshot
  await worker.sendFromTab({type:'VIEWPORT_SNAPSHOT',docId:'doc-u3b1',snapshotId:1,visible:['p0','p2'],docOrders:{p0:0,p2:2},total:2});
  const panel=mountSidePanel(worker);
  await panel.flushPanel();
  return {worker,panel};
}

// Test 1: 无展开时快照立即生效
await test('1. 无展开时快照立即生效：新快照推送后 DOM 即刻反映新卡且按 docOrder 排序',async()=>{
  const {worker,panel}=await setupFixture();

  let items=panel.listItems();
  assert.equal(items.length,3,'初始列表：p0(茶,文化)+p2(日常)');
  assert.deepEqual(items.map(x=>[x.docOrder,x.word]),[
    [0,'茶'],[0,'文化'],[2,'日常']
  ]);
  assert.ok(items.every(x=>x.trigger.getAttribute('aria-expanded')==='false'));

  // Push Snapshot 2 with p0, p1, p2 (adding p1 between p0 and p2)
  await worker.sendFromTab({
    type:'VIEWPORT_SNAPSHOT',
    docId:'doc-u3b1',
    snapshotId:2,
    visible:['p0','p1','p2'],
    docOrders:{p0:0,p1:1,p2:2},
    total:3
  });
  await panel.flushPanel();

  items=panel.listItems();
  assert.equal(items.length,4,'无展开时快照立即生效，列表扩充为 4 张卡');
  assert.deepEqual(items.map(x=>[x.docOrder,x.word]),[
    [0,'茶'],[0,'文化'],[1,'咖啡'],[2,'日常']
  ],'即刻生效并按 docOrder 排序');
  assert.match(panel.loadingText(),/3\/3 paragraphs/);
});

// Test 2: 展开时推新快照→DOM 顺序与卡数不变；手动收起后→出现新快照内容且按 docOrder 排序
await test('2. 展开时推新快照→DOM 顺序与卡数不变；手动收起后→出现新快照内容且按 docOrder 排序',async()=>{
  const {worker,panel}=await setupFixture();

  let items=panel.listItems();
  assert.equal(items.length,3);
  assert.deepEqual(items.map(x=>x.word),['茶','文化','日常']);

  // Expand 文化 in p0
  const wenHuaItem=items.find(x=>x.word==='文化');
  wenHuaItem.trigger.click();
  await panel.flushPanel();

  items=panel.listItems();
  assert.equal(items[1].word,'文化');
  assert.equal(items[1].trigger.getAttribute('aria-expanded'),'true');
  assert.equal(items[1].card.dataset.view,'expanded');
  assert.ok(items[1].expandedArea,'文化卡片处于展开状态');

  const keysBefore=items.map(x=>x.wordKey);
  const countBefore=items.length;

  // Push Snapshot 2 (adds p1 and p3) while card is expanded
  await worker.sendFromTab({
    type:'VIEWPORT_SNAPSHOT',
    docId:'doc-u3b1',
    snapshotId:2,
    visible:['p0','p1','p2','p3'],
    docOrders:{p0:0,p1:1,p2:2,p3:3},
    total:4
  });
  await panel.flushPanel();

  // Verify list is frozen: DOM order and card count remain unchanged
  items=panel.listItems();
  assert.equal(items.length,countBefore,'有宽卡展开期间冻结：卡数不变');
  assert.deepEqual(items.map(x=>x.wordKey),keysBefore,'有宽卡展开期间冻结：DOM 顺序不变');
  assert.deepEqual(items.map(x=>x.word),['茶','文化','日常']);
  assert.equal(items[1].trigger.getAttribute('aria-expanded'),'true','文化卡片仍保持展开');

  // Manual collapse: click collapse button in expanded area
  const collapseBtn=items[1].expandedArea.querySelector('.expanded-collapse-btn');
  assert.ok(collapseBtn,'收起按钮存在');
  collapseBtn.click();
  await panel.flushPanel();

  // After collapse: merged latest cached snapshot, all cards rendered in docOrder
  items=panel.listItems();
  assert.equal(items.length,5,'收起后合并最新快照：5 张卡');
  assert.deepEqual(items.map(x=>[x.docOrder,x.word]),[
    [0,'茶'],[0,'文化'],[1,'咖啡'],[2,'日常'],[3,'传统']
  ],'收起后按 docOrder 严格排序');
  assert.ok(items.every(x=>x.trigger.getAttribute('aria-expanded')==='false'),'所有卡片均已收起');
  assert.equal(panel.byId['display-word-list'].querySelectorAll('.card-expanded-area').length,0);
  assert.match(panel.loadingText(),/4\/4 paragraphs/);
});

// Test 3: 展开时推新快照→DOM 顺序与卡数不变；点另一卡收起后→合并最新快照并渲染，新卡展开且顺序按 docOrder
await test('3. 展开时推新快照→DOM 顺序与卡数不变；点另一卡收起后→合并最新快照并渲染，新卡展开且顺序按 docOrder',async()=>{
  const {worker,panel}=await setupFixture();

  let items=panel.listItems();
  // Expand 茶 in p0
  items[0].trigger.click();
  await panel.flushPanel();

  items=panel.listItems();
  assert.equal(items[0].word,'茶');
  assert.equal(items[0].trigger.getAttribute('aria-expanded'),'true');

  const keysBefore=items.map(x=>x.wordKey);

  // Push Snapshot 2 while 茶 is expanded (adds p1: 咖啡)
  await worker.sendFromTab({
    type:'VIEWPORT_SNAPSHOT',
    docId:'doc-u3b1',
    snapshotId:2,
    visible:['p0','p1','p2'],
    docOrders:{p0:0,p1:1,p2:2},
    total:3
  });
  await panel.flushPanel();

  // Frozen during expansion
  items=panel.listItems();
  assert.equal(items.length,3,'冻结：仍为 3 张卡');
  assert.deepEqual(items.map(x=>x.wordKey),keysBefore,'冻结：顺序不变');

  // Click another card: 日常 in p2
  const riChangItem=items.find(x=>x.word==='日常');
  riChangItem.trigger.click();
  await panel.flushPanel();

  // Previous card collapsed, new card expanded, snapshot merged and sorted by docOrder
  items=panel.listItems();
  assert.equal(items.length,4,'合并快照后包含 p0, p1, p2 共 4 张卡');
  assert.deepEqual(items.map(x=>[x.docOrder,x.word]),[
    [0,'茶'],[0,'文化'],[1,'咖啡'],[2,'日常']
  ],'合并后按 docOrder 严格排序');

  // 茶 is collapsed
  assert.equal(items[0].word,'茶');
  assert.equal(items[0].trigger.getAttribute('aria-expanded'),'false');
  assert.equal(items[0].card.dataset.view,'narrow');

  // 日常 is expanded
  assert.equal(items[3].word,'日常');
  assert.equal(items[3].trigger.getAttribute('aria-expanded'),'true');
  assert.equal(items[3].card.dataset.view,'expanded');
  assert.ok(items[3].expandedArea,'日常卡片展开');

  // Exactly 1 expanded card
  assert.equal(panel.byId['display-word-list'].querySelectorAll('.card-expanded-area').length,1);
});

// Test 4: 展开期间连续收到多个快照（包含旧快照）保持冻结，收起后应用最新快照
await test('4. 展开期间连续收到多个快照保持冻结，收起后应用最新快照且旧快照被丢弃',async()=>{
  const {worker,panel}=await setupFixture();

  // Snapshot 1 had p0, p2. Expand 茶.
  panel.listItems()[0].trigger.click();
  await panel.flushPanel();
  assert.equal(panel.listItems()[0].trigger.getAttribute('aria-expanded'),'true');

  // Send Snapshot 2 (adds p1)
  await worker.sendFromTab({
    type:'VIEWPORT_SNAPSHOT',
    docId:'doc-u3b1',
    snapshotId:2,
    visible:['p0','p1'],
    docOrders:{p0:0,p1:1},
    total:2
  });
  // Send stale Snapshot 1 (snapshotId 1 < 2)
  await worker.sendFromTab({
    type:'VIEWPORT_SNAPSHOT',
    docId:'doc-u3b1',
    snapshotId:1,
    visible:['p0'],
    docOrders:{p0:0},
    total:1
  });
  // Send Snapshot 3 (p0, p1, p2, p3)
  await worker.sendFromTab({
    type:'VIEWPORT_SNAPSHOT',
    docId:'doc-u3b1',
    snapshotId:3,
    visible:['p0','p1','p2','p3'],
    docOrders:{p0:0,p1:1,p2:2,p3:3},
    total:4
  });
  await panel.flushPanel();

  // Still frozen at initial snapshot 1
  let items=panel.listItems();
  assert.equal(items.length,3);
  assert.deepEqual(items.map(x=>x.word),['茶','文化','日常']);

  // Toggle/collapse 茶 by clicking its trigger again
  items[0].trigger.click();
  await panel.flushPanel();

  // Snapshot 3 applied
  items=panel.listItems();
  assert.equal(items.length,5,'应用最新快照 3：共 5 张卡');
  assert.deepEqual(items.map(x=>[x.docOrder,x.word]),[
    [0,'茶'],[0,'文化'],[1,'咖啡'],[2,'日常'],[3,'传统']
  ]);
  assert.ok(items.every(x=>x.trigger.getAttribute('aria-expanded')==='false'));
});

// Test 5: 展开期间网页点词（WORD_CLICK 点另一词）合并最新快照并展开新词
await test('5. 展开期间收到正文 WORD_CLICK 点另一词：合并最新快照，前卡收起，新词原位展开并按 docOrder 排序',async()=>{
  const {worker,panel}=await setupFixture();

  // Expand 茶 in p0
  panel.listItems()[0].trigger.click();
  await panel.flushPanel();
  assert.equal(panel.listItems()[0].trigger.getAttribute('aria-expanded'),'true');

  // Snapshot 2 arrives with p0, p1, p2
  await worker.sendFromTab({
    type:'VIEWPORT_SNAPSHOT',
    docId:'doc-u3b1',
    snapshotId:2,
    visible:['p0','p1','p2'],
    docOrders:{p0:0,p1:1,p2:2},
    total:3
  });
  await panel.flushPanel();

  // Frozen during expansion
  assert.equal(panel.listItems().length,3);

  // Content sends WORD_CLICK for 咖啡 in p1
  const clickPromise=worker.sendFromTab({
    type:'WORD_CLICK',
    docId:'doc-u3b1',
    paragraphId:'p1',
    hash:'hp1',
    paragraph:'咖啡在第二段出现。',
    token:{w:'咖啡',i:0,s:0,e:2}
  });
  await worker.advance(100);
  await clickPromise;
  await panel.flushPanel();

  // Latest snapshot merged: 4 cards (茶, 文化, 咖啡, 日常) in docOrder
  const items=panel.listItems();
  assert.equal(items.length,4);
  assert.deepEqual(items.map(x=>[x.docOrder,x.word]),[
    [0,'茶'],[0,'文化'],[1,'咖啡'],[2,'日常']
  ]);

  // 茶 is collapsed
  assert.equal(items[0].word,'茶');
  assert.equal(items[0].trigger.getAttribute('aria-expanded'),'false');

  // 咖啡 is expanded
  assert.equal(items[2].word,'咖啡');
  assert.equal(items[2].trigger.getAttribute('aria-expanded'),'true');
  assert.equal(items[2].card.dataset.view,'expanded');
  assert.ok(items[2].expandedArea);
  assert.equal(items[2].expandedArea.querySelector('.word-name')?.textContent,'咖啡');
});

console.log(`SUMMARY ${passes} passed, ${failures} failed`);
if(failures>0)process.exit(1);
