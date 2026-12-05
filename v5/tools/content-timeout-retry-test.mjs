// Pure Node: execute the real process/refetch, recovery, toast, drain and stop code.
// Only DOM/Chrome boundaries are fake; page scheduling and lifecycle are production code.
import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { sliceBetween } from './slice-helper.mjs';
const source = fs.readFileSync(new URL('../content.js', import.meta.url), 'utf8');
const domExtractSrc = fs.readFileSync(new URL('../lib/dom-extract.js', import.meta.url), 'utf8');
function fixture({envelope=false,persistent=false,code='timeout',errorStatus,failureStatus='error',cancelOnce=false}={}){
 let now=100000,seq=0;const timers=new Map(),roots=[],sent=[];
 class Element{
  constructor(tag='span'){this.tag=tag;this.dataset={};this.children=[];this.style={};this.events={};this.isConnected=true;this.textContent='';}
  attachShadow(){return this.shadowRoot=new Element('shadow');}
  append(...items){this.children.push(...items);}
  after(host){if(!roots.includes(host))roots.push(host);}
  replaceChildren(...items){this.children=[...items];this.textContent='';}
  addEventListener(name,f){this.events[name]=f;}
  remove(){this.isConnected=false;const i=roots.indexOf(this);if(i>=0)roots.splice(i,1);}
  getBoundingClientRect(){return {width:100,height:40,top:10,bottom:50};}
  querySelector(selector){return this.children.find(c=>selector.startsWith('.')?c.className===selector.slice(1):selector==='[data-a=retry]'?c.dataset?.a==='retry':false)||null;}
  querySelectorAll(){return [];}
  set innerHTML(text){this.children=[];for(const cls of ['status','m'])if(text.includes('class="'+cls+'"')){const el=new Element();el.className=cls;this.append(el);}if(text.includes('data-a="retry"')){const b=new Element('button');b.dataset.a='retry';this.append(b);}}
 }
 const document={visibilityState:'visible',createElement:tag=>new Element(tag),createTextNode:text=>text,querySelector:sel=>sel==='#zhext-proxy-issue'?roots.find(e=>e.id===sel.slice(1))||null:null,querySelectorAll:sel=>sel==='[data-zhext-owned]'?[...roots]:[],documentElement:{append:e=>roots.push(e)}};
 // requestParagraph tracks activeParagraphRequests; function drain() starts at column 0 and ends before elOrders (VIEWPORT_SNAPSHOT block).
 const ctx=vm.createContext({document,window:{},console,innerHeight:600,stopped:false,docId:'d',eventController:{abort(){}},activeParagraphRequests:new Set(),partialRequests:new Map(),pendingPromotions:new Map(),pendingAligns:new Map(),promotionTimer:null,scanTimer:0,ioRef:null,viewportRef:{disconnect(){}},chrome:{runtime:{sendMessage:async msg=>{sent.push({...msg,at:now});const failed=msg.paragraph==='first'&&(ctx.persistent||sent.filter(m=>m.paragraph==='first').length===1),error={code,status:errorStatus,message:'翻译请求超时，正在自动重试'};if(cancelOnce&&msg.paragraph==='first'&&sent.filter(m=>m.paragraph==='first').length===2)return {ok:true,data:{paragraphId:msg.paragraphId,status:'cancelled'}};if(failed&&envelope)return {ok:false,error};return {ok:true,data:{translation:failed?'':'Recovered',status:failed?failureStatus:'ok',error:failed?error:null,tokens:[],lexicon:{},links:[],groups:[]}};},onMessage:{removeListener(){}}},storage:{onChanged:{removeListener(){}}}},mo:{disconnect(){}},onStorageChange(){},onRuntimeMessage(){},promotePending(){},crypto:{randomUUID:()=>String(++seq)},digest:async()=> 'hash',pendingHosts:new WeakMap(),processed:new WeakSet(),queued:new Set(),paragraphs:new Map(),waiting:[],running:0,runningBackground:0,workEl:job=>job.el||job,excludedBlock:()=>false,eligible:()=>true,inView:()=>true,cleanText:el=>({text:el.text,nodes:[]}),partStatus(){},applyWordStates(){},wordStates:{},stampTiming(){},statusHost:(el,text)=>{if(!el.host){el.host=new Element();el.host.attachShadow().innerHTML='<span class="status"></span>';el.after(el.host);}el.host.shadowRoot.querySelector('.status').textContent=text;return el.host;},setTimeout:(f,ms)=>{const id=++seq;timers.set(id,{at:now+ms,f});return id},clearTimeout:id=>timers.delete(id),persistent});
 vm.runInContext(domExtractSrc, ctx);
 ctx.transientFailure = ctx.ZX_DOM_EXTRACT.transientFailure;
 vm.runInContext(
  sliceBetween(source, /^[ \t]*const retryWaits\s*=/m, /^[ \t]*let wikiCuts\s*=/m) + '\n' +
  sliceBetween(source, /^[ \t]*function drain\(\)/m, /^[ \t]*const elOrders\s*=/m) + '\n' +
  sliceBetween(source, /^[ \t]*async function requestParagraph\(/m, /^[ \t]*async function digest\(/m) + '\n' +
  sliceBetween(source, /^[ \t]*function stop\(\)/m, /^[ \t]*mo\.observe\(document\.documentElement/m),
  ctx
 );
 const first=new Element(),later=new Element();first.text='first';later.text='later';ctx.first=first;ctx.later=later;
 const flush=async()=>{for(let i=0;i<100;i++)await Promise.resolve()};
 const advance=async ms=>{const end=now+ms;await flush();while([...timers.values()].some(t=>t.at<=end)){now=Math.min(...[...timers.values()].filter(t=>t.at<=end).map(t=>t.at));for(const [id,t]of [...timers])if(t.at<=now){timers.delete(id);t.f();}await flush();}now=end;await flush();};
 return {ctx,sent,first,later,flush,advance,start:async()=>{vm.runInContext('waiting.push(first,later);drain()',ctx);await flush();},state:()=>({pending:vm.runInContext('pendingRetry.size',ctx),timers:vm.runInContext('recoveryTimers.size',ctx),toast:document.querySelector('#zhext-proxy-issue'),statuses:vm.runInContext('[...paragraphs.values()].map(p=>p.data.status)',ctx)}),manual:async()=>{const shadow=document.querySelector('#zhext-proxy-issue').shadowRoot;await shadow.events.click({target:shadow.querySelector('[data-a=retry]')});await flush();}};
}
for(const envelope of [false,true]){
 const h=fixture({envelope});await h.start();assert.equal(h.sent.length,2);assert.ok(h.state().statuses.includes('ok'),'later paragraph translates during earlier error');assert.equal(h.state().pending,1);assert.ok(h.state().toast);
 await h.advance(14999);assert.equal(h.sent.length,2);await h.advance(1);assert.equal(h.sent.length,3);assert.equal(h.sent[0].paragraphId,h.sent[2].paragraphId);assert.equal(h.state().pending,0);assert.equal(h.state().toast,null);assert.equal(h.state().timers,0);assert.ok(h.state().statuses.every(s=>s==='ok'));
}
{
 const h=fixture({persistent:true});await h.start();for(const ms of [15000,45000,45000])await h.advance(ms);assert.equal(h.sent.length,5);await h.advance(1000000);assert.equal(h.sent.length,5);await h.manual();assert.equal(h.sent.length,6);assert.equal(h.state().timers,1);h.ctx.persistent=false;await h.advance(15000);assert.equal(h.sent.length,7);assert.equal(h.state().pending,0);
}
{
 // stop() now sends a STOP lifecycle message; verify no further PARAGRAPH_REQUEST retries fire afterward.
 const h=fixture();await h.start();vm.runInContext('stop()',h.ctx);const afterStop=h.sent.length;assert.equal(h.state().timers,0);await h.advance(100000);assert.equal(h.sent.length,afterStop);assert.equal(h.sent.filter(m=>m.type==='PARAGRAPH_REQUEST').length,2);assert.equal(h.state().toast,null);
}
{
 const h=fixture({cancelOnce:true});await h.start();await h.advance(15000);assert.equal(h.sent.length,4,'cancelled refetch rejoins page queue');assert.equal(h.sent[0].paragraphId,h.sent[3].paragraphId);assert.equal(h.state().pending,0);assert.equal(h.state().toast,null);assert.ok(h.state().statuses.every(s=>s==='ok'));
}
// Hidden pages retain automatic/manual retries in the normal queue; no direct Chrome call.
{
 const h=fixture();await h.start();h.ctx.document.visibilityState='hidden';await h.advance(15000);assert.equal(h.sent.length,2);await h.manual();assert.equal(h.sent.length,2);h.ctx.document.visibilityState='visible';vm.runInContext('drain()',h.ctx);await h.flush();assert.equal(h.sent.length,3,'automatic and manual retries share one queued request');assert.equal(h.state().pending,0);
}
for(const options of [{code:'proxy_unreachable',failureStatus:'offline'},{code:'network'},{code:'proxy_error',errorStatus:503}]){
 const h=fixture(options);await h.start();await h.advance(15000);assert.equal(h.sent.length,3);assert.equal(h.state().pending,0);
}
{
 const h=fixture({code:'proxy_error',errorStatus:400});await h.start();assert.equal(h.state().timers,0,'generic proxy error with HTTP 4xx must not retry');
}
for(const code of ['daily_cap','quota_exhausted','rate_limit','upstream_error','sensitive','excluded','400']){const h=fixture({code});await h.start();assert.equal(h.state().timers,0,code);}
console.log('PASS content recovery (data/envelope), later progress, stable ID, toast/pending cleanup, 15s/45s/45s cap, manual reset, stop cancellation, nontransient exclusions');
