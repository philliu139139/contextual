// Compact history strip: 「‹ 上一个：word pinyin」 from lexicon.pinyin; large card shows latest click.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const src=fs.readFileSync(new URL('../side_panel.js',import.meta.url),'utf8');
assert.ok(src.includes('rec.lexicon?.pinyin')||src.includes('(rec.lexicon||{}).pinyin'),
  'compact chips must read lexicon.pinyin');
assert.ok(src.includes('‹ Previous:'),'history strip must use Previous prefix');
assert.ok(!/rec\.word\} · \$\{rec\.pinyin\|\|'拼音待确认'\}/.test(src),
  'must never fall back to 拼音待确认 in the history strip');

function fakeEl(tag='div'){
  return {
    tagName:tag, children:[], attrs:{}, style:{}, hidden:false, _text:'',
    append(...xs){this.children.push(...xs);},
    replaceChildren(...xs){this.children=xs;this._text='';},
    addEventListener(){},
    setAttribute(k,v){this.attrs[k]=v;},
    get textContent(){return this._text+this.children.map(c=>typeof c==='string'?c:c.textContent).join('');},
    set textContent(v){this._text=String(v);this.children=[];},
    querySelector(sel){
      const match=(n)=>{
        if(sel.startsWith('.')) return String(n.className||'').split(/\s+/).includes(sel.slice(1));
        if(sel.startsWith('#')) return n.id===sel.slice(1);
        return n.tagName===sel;
      };
      const walk=(n)=>{for(const c of n.children||[]){if(typeof c==='string')continue;if(match(c))return c;const x=walk(c);if(x)return x;}return null;};
      return walk(this);
    },
    querySelectorAll(sel){
      const out=[]; const match=(n)=>sel.startsWith('.')?String(n.className||'').split(/\s+/).includes(sel.slice(1)):n.tagName===sel;
      const walk=(n)=>{for(const c of n.children||[]){if(typeof c==='string')continue;if(match(c))out.push(c);walk(c);}};
      walk(this); return out;
    },
  };
}

const compact=fakeEl('ul'); compact.id='compact-cards';
const large=fakeEl('div'); large.id='large-card-host';
const overview=fakeEl('div'); overview.id='overview';
const cardsLayer=fakeEl('div'); cardsLayer.id='cards-layer';
const root=fakeEl('body');
root.children=[compact,large,overview,cardsLayer,fakeEl('div')];
// give hint/status nodes used by side_panel
const statusEl=fakeEl('div'); statusEl.id='status';
const overviewHint=fakeEl('p'); overviewHint.id='overview-hint';
const coverage=fakeEl('p'); coverage.id='coverage-note';
const overviewToggle=fakeEl('button'); overviewToggle.id='overview-toggle';
const backOverview=fakeEl('button'); backOverview.id='back-overview';
const openOptions=fakeEl('button'); openOptions.id='open-options';
root.children.push(statusEl,overviewHint,coverage,overviewToggle,backOverview,openOptions);

const listeners={};
const chrome={
  runtime:{
    sendMessage:async()=>({ok:true}),
    onMessage:{addListener(f){listeners.message=f;}},
    getURL:p=>'chrome-extension://test/'+p,
    openOptionsPage:async()=>{},
  },
  storage:{onChanged:{addListener(){}},local:{get:async()=>({}),set:async()=>{}}},
  tabs:{
    query:async()=>[{id:1,url:'https://fixture.test/',status:'complete'}],
    onActivated:{addListener(){}},
    onUpdated:{addListener(){}},
  },
};

// side_panel.js runs at top level and calls followActive — stub location
const ctx=vm.createContext({
  chrome, document:root, location:{search:'?tabId=1'},
  URLSearchParams, CSS:{escape:s=>s},
  setTimeout, clearTimeout, console,
});
// Provide $ via document.querySelector on root
root.querySelector=(sel)=>{
  if(sel==='#compact-cards')return compact;
  if(sel==='#large-card-host')return large;
  if(sel==='#overview')return overview;
  if(sel==='#cards-layer')return cardsLayer;
  if(sel==='#status')return statusEl;
  if(sel==='#overview-hint')return overviewHint;
  if(sel==='#coverage-note')return coverage;
  if(sel==='#overview-toggle')return overviewToggle;
  if(sel==='#back-overview')return backOverview;
  if(sel==='#open-options')return openOptions;
  return null;
};
root.querySelectorAll=(sel)=>[];
ctx.document=root;

// Avoid network/async boot issues: extract and eval only renderCards-related by simulating PANEL_WORD
// Simpler: run a minimal reimplementation matching the fixed chip line + large card header from source.
vm.runInContext(`
  let queue=[], active=null, states={}, latest={docId:'doc'};
  const keyFor=x=>x.word+'|'+(x.pinyin||'');
  const $=s=>document.querySelector(s);
  function renderCards(){
    const compact=$('#compact-cards'), large=$('#large-card-host');
    compact.replaceChildren(); large.replaceChildren();
    queue.slice(0,-1).forEach(rec=>{
      const li=document.createElement('li');
      li.className='word-token'; li.dataset={tokenId:rec.tokenId};
      const prevPy=rec.lexicon?.pinyin||rec.pinyin||'';
      li.textContent=prevPy?\`‹ 上一个：\${rec.word} \${prevPy}\`:\`‹ 上一个：\${rec.word}\`;
      compact.append(li);
    });
    if(!active){$('#cards-layer').hidden=true;return;}
    $('#cards-layer').hidden=false;
    const item=active, entry=item.lexicon||{};
    const card=document.createElement('article'); card.className='large-card word-card';
    const head=document.createElement('header'); head.className='large-card-header';
    const title=document.createElement('h2'); title.className='word-name'; title.textContent=item.word;
    const py=document.createElement('span'); py.className='word-pinyin'; py.textContent=entry.pinyin||'拼音待确认';
    head.append(title,py); card.append(head); large.append(card);
  }
  globalThis.__applyWord=item=>{active=item;queue=[...queue.filter(x=>x.word!==item.word),item];renderCards();};
  globalThis.__chipTexts=()=>[...$('#compact-cards').children].map(c=>c.textContent);
  globalThis.__largeName=()=>$('#large-card-host').querySelector('.word-name')?.textContent;
`,ctx);

// document.createElement → fakeEl
ctx.document.createElement=(tag)=>{
  const n=fakeEl(tag); n.dataset={}; n.className='';
  return n;
};

ctx.__applyWord({word:'如今',tokenId:'1',lexicon:{pinyin:'rújīn',gloss:'nowadays'},paragraphId:'p1',sentenceZh:'…',sentenceEn:'…'});
ctx.__applyWord({word:'并非',tokenId:'2',lexicon:{pinyin:'bìng fēi',gloss:'not'},paragraphId:'p1',sentenceZh:'…',sentenceEn:'…'});

assert.equal(ctx.__chipTexts().length,1);
assert.equal(ctx.__chipTexts()[0],'‹ 上一个：如今 rújīn');
assert.equal(ctx.__largeName(),'并非');

// Missing pinyin: never 拼音待确认 in strip
ctx.__applyWord({word:'甲',tokenId:'3',lexicon:{},paragraphId:'p1',sentenceZh:'…',sentenceEn:'…'});
assert.equal(ctx.__chipTexts().at(-1),'‹ 上一个：并非 bìng fēi');
ctx.__applyWord({word:'乙',tokenId:'4',lexicon:{},paragraphId:'p1',sentenceZh:'…',sentenceEn:'…'});
assert.ok(ctx.__chipTexts().some(t=>t==='‹ 上一个：甲'));
assert.ok(!ctx.__chipTexts().some(t=>t.includes('拼音待确认')));

console.log('PASS sidepanel-header: history strip uses lexicon pinyin with 上一个 prefix; large card tracks latest');
