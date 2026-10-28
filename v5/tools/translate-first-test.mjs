import assert from 'node:assert/strict';
import vm from 'node:vm';
import {harness} from './scheduler-test.mjs';
function setup(){
 const h=harness({latency:1}),events=[],partials=[];Object.assign(h.ctx,{events,partials});
 vm.runInContext(`settings=async()=>({proxyUrl:'http://127.0.0.1:8787',excludedHosts:[]});dictionary=async()=>({});persistDoc=async()=>{};docFor=async t=>docs.get(t);chrome.runtime.sendMessage=async()=>{};chrome.tabs.sendMessage=async(t,m)=>partials.push(m);chrome.sidePanel={setOptions:async()=>{},open:async()=>{}};
 fetch=async(url,init)=>{const body=JSON.parse(init.body);events.push({url,body,at:Date.now()});if(url.endsWith('/translate'))return {ok:true,json:async()=>({translation:'  Early English.  '})};if(globalThis.limited)return {ok:false,status:429,headers:{get:()=> '60'},json:async()=>({code:'rate_limit'})};return {ok:true,json:async()=>({translation:'WRONG',links:[{t:'0',e:'Early',span:[2,7]}],groups:[]})};};`,h.ctx);
 const sender={tab:{id:1},frameId:0,url:'https://fixture.test/article'};
 const request=(paragraphId,priority='visible')=>h.send({type:'PARAGRAPH_REQUEST',docId:'doc',paragraphId,hash:'h',paragraph:'中文测试段落',priority},sender);
 return {...h,events,partials,request,sender};
}
let h=setup();let [r]=await h.drain([h.request('v')]);assert.deepEqual(h.events.map(x=>new URL(x.url).pathname),['/v1/translate','/v1/align']);assert.equal(h.events[1].body.translation,'  Early English.  ');assert.equal(h.partials[0].translation,r.data.translation);assert.equal(r.data.translation,'  Early English.  ');assert.equal(r.data.links.length,1);
h=setup();[r]=await h.drain([h.request('bg','background')]);assert.equal(h.events.length,1);assert.equal(r.data.status,'translated');await h.send({type:'PRIORITY_PROMOTE',docId:'doc',paragraphId:'bg',hash:'wrong'},h.sender);await h.flush();assert.equal(h.events.length,1);await h.send({type:'WORD_CLICK',docId:'doc',paragraphId:'bg',token:{w:'中',i:0}},h.sender);assert.equal(vm.runInContext('docs.get(1).lastWord.sentenceEn',h.ctx),'还没好');await h.send({type:'PRIORITY_PROMOTE',docId:'doc',paragraphId:'bg',hash:'h'},h.sender);await h.advance(1000);assert.equal(h.events.length,2);assert.ok(h.events[1].url.endsWith('/align'));assert.equal(vm.runInContext("docs.get(1).paragraphs.bg.translation",h.ctx),'  Early English.  ');
for(const limited of ['budget','429']){h=setup();vm.runInContext(limited==='budget'?'alignStarts.push(...Array(28).fill(Date.now()))':'globalThis.limited=true',h.ctx);const work=h.request('defer');for(let i=0;i<10;i++)await h.flush();[r]=limited==='budget'?[await work]:await h.drain([work]);assert.equal(r.data.status,'translated');assert.equal(r.data.translation,'  Early English.  ');assert.equal(r.data.links.length,0);assert.equal(h.events.filter(x=>x.url.endsWith('/translate')).length,1);const aligns=h.events.filter(x=>x.url.endsWith('/align')).length;if(limited==='budget')assert.equal(aligns,0);else assert.ok(aligns>=1,'align attempted under 429');}
// While any translate is still pending (even window-blocked), align must not start.
h=setup();vm.runInContext('translateStarts.push(...Array(56).fill(Date.now()));const normalPump=pump;pump=()=>{};',h.ctx);
h.ctx.jobInput={msg:{paragraph:'中文',docId:'mix',paragraphId:'a'},tokens:[{id:'0',t:'中文'}],settings:{proxyUrl:'http://127.0.0.1:8787'},sender:h.sender,priority:'visible',kind:'align',translation:'Early'};
const alignJob=vm.runInContext('alignViaScheduler(jobInput)',h.ctx);h.ctx.jobInput={...h.ctx.jobInput,kind:'translate',translation:undefined};const translateJob=vm.runInContext('alignViaScheduler(jobInput)',h.ctx);await h.flush();vm.runInContext('pump=normalPump;pump()',h.ctx);await h.flush();assert.equal(h.events.length,0,'align stays blocked while translate is pending');assert.ok(vm.runInContext('translatePending()',h.ctx));vm.runInContext('translateStarts.length=0;pump()',h.ctx);await h.flush();assert.ok(h.events[0]?.url.endsWith('/translate'),'translate drains before align');await h.drain([alignJob,translateJob]);assert.ok(h.events.some(e=>e.url.endsWith('/align')));
// Align exhaustion retains the shown text and exposes the existing page recovery contract.
h=setup();vm.runInContext(`const successfulFetch=fetch;fetch=async(url,init)=>{if(url.endsWith('/translate'))return successfulFetch(url,init);events.push({url,body:JSON.parse(init.body)});throw new TypeError('offline');};`,h.ctx);[r]=await h.drain([h.request('align-failure')]);assert.equal(r.data.translation,'  Early English.  ');assert.equal(r.data.status,'offline');assert.equal(r.data.error.code,'proxy_unreachable');assert.equal(h.events.filter(x=>x.url.endsWith('/align')).length,3);
// Promotion and jump cancellation while translation itself is still in flight.
for(const action of ['promote','cancel']){
 h=setup();vm.runInContext(`const savedFetch=fetch;fetch=async(url,init)=>{if(!url.endsWith('/translate'))return savedFetch(url,init);events.push({url,body:JSON.parse(init.body),at:Date.now()});return new Promise((resolve,reject)=>{globalThis.releaseTranslate=()=>resolve({ok:true,json:async()=>({translation:'Early'})});init.signal.addEventListener('abort',()=>reject(init.signal.reason),{once:true});});};`,h.ctx);
 const work=h.request('flight','background');await h.advance(50);
 if(action==='promote'){await h.send({type:'PRIORITY_PROMOTE',docId:'doc',paragraphId:'flight',hash:'h'},h.sender);h.ctx.releaseTranslate();[r]=await h.drain([work]);assert.equal(r.data.status,'ok');assert.equal(h.events.length,2);}
 else{await h.send({type:'PREFETCH_CANCEL'},h.sender);[r]=await h.drain([work]);assert.equal(r.data.status,'cancelled');assert.equal(h.events.length,1);assert.equal(vm.runInContext('docs.size+deferredParagraphs.size+translateBgInflight',h.ctx),0);}
}
console.log('PASS translate-first: authoritative text, order, background translate only, align blocked while translate pending, scoped promotion, pre-align click, independent budget and 429 defer');

// Execute the real content process/listener with a minimal DOM, holding alignment open.
for(const finishStatus of ['ok','translated']){
 const fs=await import('node:fs');const source=fs.readFileSync(new URL('../content.js',import.meta.url),'utf8');
 const processCode=source.slice(source.indexOf(' async function process('),source.indexOf(' async function digest('));
 const listenerCode=source.slice(source.indexOf('function onRuntimeMessage('),source.indexOf('chrome.storage.onChanged.addListener(onStorageChange)'));
 const clickCode=source.slice(source.indexOf(" document.addEventListener('click'"),source.indexOf(' const mo='));
 function node(){return {dataset:{},style:{},children:[],_text:'',className:'',append(...items){this.children.push(...items);},replaceChildren(...items){this._text='';this.children=items;},addEventListener(){},querySelector(sel){return this.children.find(n=>n.className===sel.slice(1))||null;},get textContent(){return this._text+this.children.map(c=>typeof c==='string'?c:c.textContent).join('');},set textContent(t){this._text=t;this.children=[];}};}
 const shadow=node(),status=node();status.className='status';shadow.append(status);const host={shadowRoot:shadow},el={isConnected:true,append(){}},sent=[];let finish,click,wrappedToken;
 const context=vm.createContext({docId:'doc',stopped:false,partialRequests:new Map(),pendingPromotions:new Map(),paragraphs:new Map(),pendingHosts:new Map([[el,host]]),queued:new Set(),processed:new Set(),initialRetry:new Map(),pendingRetry:new Set(),crypto:{randomUUID:()=> 'p'},digest:async()=> 'h',inView:()=>true,eligible:()=>true,statusHost:()=>host,cleanText:()=>({text:'中文正文',nodes:[]}),document:{querySelector:()=>null,createElement:node,createTextNode:t=>t,addEventListener:(type,fn)=>{if(type==='click')click=fn;}},eventController:{signal:undefined},locate:()=>({surroundContents(span){wrappedToken=span;}}),requestParagraph:()=>new Promise(r=>finish=r),recovered(){},active(){},stop(){},chrome:{runtime:{sendMessage:async m=>sent.push(m)}},el});
 vm.runInContext(processCode+listenerCode+clickCode,context);const work=vm.runInContext('process(el)',context);for(let i=0;i<10;i++)await Promise.resolve();
 context.partial={type:'PARAGRAPH_PARTIAL',docId:'doc',paragraphId:'p',hash:'h',translation:'  Early English.  ',tokens:[{i:0,w:'中文',s:0,e:2}],lexicon:{中文:{gloss:'Chinese'}},status:'translated',links:[],groups:[]};
 vm.runInContext('onRuntimeMessage(partial)',context);assert.equal(shadow.querySelector('.translation').textContent,'  Early English.  ');assert.equal(status.textContent,'还没好');assert.ok(wrappedToken,'Chinese tokens clickable before align');
 click({target:{closest:()=>wrappedToken},preventDefault(){}});assert.equal(sent.at(-1).type,'WORD_CLICK');
 finish({ok:true,data:{...context.partial,translation:'MALICIOUS REWRITE',status:finishStatus,links:finishStatus==='ok'?[{t:'0',e:'Early',span:[2,7]}]:[]}});await work;
 if(finishStatus==='translated'){assert.equal(shadow.querySelector('.status').textContent,'还没好');vm.runInContext('onRuntimeMessage({...partial,type:"PARAGRAPH_ALIGNED",status:"ok",translation:"DEFERRED REWRITE",links:[{t:"0",e:"Early",span:[2,7]}]})',context);}
 const final=shadow.querySelector('.translation');assert.equal(final.textContent,'  Early English.  ');assert.ok(final.children.some(n=>n.className==='translation-token'));
 vm.runInContext('onRuntimeMessage({...partial,translation:"LATE REWRITE"})',context);assert.equal(final.textContent,'  Early English.  ');
 console.log('PASS content partial renders immediately, tokens clickable, final adds highlights without changing text, ignores late partial');
}
