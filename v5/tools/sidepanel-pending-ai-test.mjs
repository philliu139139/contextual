// Keep the card's pending copy while omitting it from the AI's English context.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

function node(tag='div'){
  return {tag,children:[],dataset:{},handlers:{},textContent:'',append(...items){this.children.push(...items)},
    replaceChildren(){this.children=[]},setAttribute(){},addEventListener(type,fn){this.handlers[type]=fn}};
}
const elements=new Map(),requests=[];
const ctx=vm.createContext({
  location:{search:'?tabId=1'},URLSearchParams,
  document:{querySelector(selector){if(!elements.has(selector))elements.set(selector,node());return elements.get(selector)},createElement:node},
  chrome:{runtime:{getURL:(path)=>'chrome-extension://test/'+path,sendMessage:async message=>{requests.push(message);return {ok:true,data:{text:'Answer'}}}}},
  fetch:async()=>({ok:true,json:async()=>({})}),
});
const source=fs.readFileSync(new URL('../side_panel.js',import.meta.url),'utf8');
vm.runInContext(source.slice(0,source.indexOf('function resetPage(')),ctx);
vm.runInContext("active={word:'茶',paragraphId:'p',sentenceZh:'茶是传统饮料。',sentenceEn:'还没好',lexicon:{pinyin:'chá',gloss:'tea'}};queue=[active];renderCards()",ctx);
const card=elements.get('#large-card-host').children[0];
const descendants=node=>[node,...(node.children||[]).flatMap(descendants)];
assert.ok(descendants(card).some(child=>child.textContent==='语境翻译加载中…'),'card retains its pending copy');
assert.ok(descendants(card).some(child=>child.textContent==='tea'),'local gloss is immediately available');
const ai=card.children.find(child=>child.className==='ai-box');
const button=ai.children.find(child=>child.tag==='button');
await button.handlers.click();
assert.equal(requests.length,1);
assert.equal(requests[0].type,'AI_REQUEST');
assert.equal(requests[0].payload.sentenceEn,'');
assert.equal(requests[0].payload.sentenceZh,'茶是传统饮料。');
console.log('PASS sidepanel-pending-ai: local gloss and loading state stay on card; AI English context is empty');
