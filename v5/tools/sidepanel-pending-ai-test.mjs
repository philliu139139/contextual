// Keep the card's pending copy while omitting it from the AI's English context.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

function makeClassList(node) {
  return {
    add(...cls) {
      const set = new Set(String(node.className || '').split(/\s+/).filter(Boolean));
      cls.forEach((c) => set.add(c));
      node.className = [...set].join(' ');
    },
    remove(...cls) {
      const set = new Set(String(node.className || '').split(/\s+/).filter(Boolean));
      cls.forEach((c) => set.delete(c));
      node.className = [...set].join(' ');
    },
    contains(c) {
      return String(node.className || '').split(/\s+/).filter(Boolean).includes(c);
    },
    toggle(c, force) {
      const set = new Set(String(node.className || '').split(/\s+/).filter(Boolean));
      const has = set.has(c);
      const shouldHave = force !== undefined ? Boolean(force) : !has;
      if (shouldHave) set.add(c); else set.delete(c);
      node.className = [...set].join(' ');
      return shouldHave;
    },
  };
}

function node(tag='div'){
  const n = {
    tag, tagName: String(tag).toUpperCase(), children:[], dataset:{}, handlers:{}, textContent:'', className:'',
    append(...items){ for(const it of items){ if(it==null) continue; if(typeof it==='string'||typeof it==='number') this.children.push({tag:'#text', textContent:String(it), children:[]}); else this.children.push(it); } },
    replaceChildren(...items){ this.children=[...items]; this.textContent=''; },
    setAttribute(){},
    addEventListener(type,fn){ this.handlers[type]=fn; (this.handlers['_'+type]||=[]).push(fn); },
    querySelector(sel){
      if (sel === '.card-expanded-area' || sel === '.expanded-area') {
        const walk = (x) => {
          for (const c of x.children || []) {
            if (String(c.className || '').split(/\s+/).includes('card-expanded-area') || String(c.className || '').split(/\s+/).includes('expanded-area')) return c;
            const h = walk(c);
            if (h) return h;
          }
          return null;
        };
        return walk(this);
      }
      return null;
    },
    querySelectorAll(){ return []; }
  };
  n.classList = makeClassList(n);
  return n;
}
const elements=new Map(),requests=[],listeners={};
const ctx=vm.createContext({
  location:{search:'?tabId=1'},URLSearchParams,
  document:{querySelector(selector){if(!elements.has(selector))elements.set(selector,node());return elements.get(selector)},querySelectorAll:()=>[],createElement:node,createTextNode:(t)=>({tag:'#text',textContent:String(t),children:[]})},
  chrome:{
    runtime:{
      getURL:(path)=>'chrome-extension://test/'+path,
      sendMessage:async message=>{requests.push(message);return {ok:true,data:{text:'Answer'}}},
      onMessage:{ addListener(fn){ listeners.message = fn; } }
    },
    tabs:{ query:async()=>[{id:1,url:'https://zh.wikipedia.org/wiki/茶',status:'complete'}], onActivated:{addListener(){}}, onUpdated:{addListener(){}} },
    storage:{ local:{get:async()=>({})}, onChanged:{addListener(){}} }
  },
  fetch:async()=>({ok:true,json:async()=>({})}),
  CSS:{ escape:s=>String(s) }, console, setTimeout, clearTimeout, setImmediate
});
const source=fs.readFileSync(new URL('../side_panel.js',import.meta.url),'utf8');
vm.runInContext(fs.readFileSync(new URL('../lib/panel-helpers.js', import.meta.url), 'utf8'), ctx); vm.runInContext(source,ctx);
await new Promise(r => setTimeout(r, 50));
requests.length=0;
listeners.message({
  type: 'PANEL_WORD',
  tabId: 1,
  item: {
    word: '茶', paragraphId: 'p', sentenceZh: '茶是传统饮料。', sentenceEn: '还没好', lexicon: { pinyin: 'chá', gloss: 'tea' }
  }
});
const card=elements.get('#display-word-list')?.querySelector?.('.card-expanded-area') || elements.get('.card-expanded-area') || null;
assert.ok(card.children.some(child=>child.textContent==='还没好'),'card retains its pending copy');
assert.ok(card.children.some(child=>child.textContent==='tea'),'local gloss is immediately available');
const ai=card.children.find(child=>child.className==='ai-box');
const button=ai.children.find(child=>child.tag==='button');
await button.handlers.click();
assert.equal(requests.length,1);
assert.equal(requests[0].type,'AI_REQUEST');
assert.equal(requests[0].payload.sentenceEn,'');
assert.equal(requests[0].payload.sentenceZh,'茶是传统饮料。');
console.log('PASS sidepanel-pending-ai: local gloss and 还没好 stay on card; AI English context is empty');
