// Real content queue/process + background message pipeline; only DOM and transport are faked.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {harness} from './scheduler-test.mjs';
const source=fs.readFileSync(new URL('../content.js',import.meta.url),'utf8');
function node(){return {dataset:{},style:{},children:[],className:'',_text:'',append(...items){this.children.push(...items)},replaceChildren(...items){this._text='';this.children=items},addEventListener(){},querySelector(s){return this.children.find(n=>n.className===s.slice(1))||null},get textContent(){return this._text+this.children.map(n=>typeof n==='string'?n:n.textContent).join('')},set textContent(t){this._text=t;this.children=[]}};}
function setup(){
 const h=harness({latency:1000}),requests=[],events=[],listeners={},observers=[],host={shadowRoot:node()},status=node();status.className='status';host.shadowRoot.append(status);
 const el={isConnected:true,top:700,append(){},getBoundingClientRect(){return {top:this.top,bottom:this.top+60,width:500,height:60}}};
 Object.assign(h.ctx,{events});vm.runInContext(`settings=async()=>({proxyUrl:'http://127.0.0.1:8787',excludedHosts:[]});dictionary=async()=>({});persistDoc=async()=>{};docFor=async t=>docs.get(t);chrome.runtime.sendMessage=async()=>{};const fakeFetch=fetch;fetch=async(url,init)=>{events.push({path:new URL(url).pathname,body:JSON.parse(init.body)});const r=await fakeFetch(url,init);return {ok:true,json:async()=>({...await r.json(),translation:"Complete translation."})};};`,h.ctx);
 const sender={tab:{id:1},frameId:0,url:'https://fixture.test/article'},ctx=vm.createContext({el,IntersectionObserver:class{constructor(callback,options){this.callback=callback;this.options=options;this.targets=new Set();observers.push(this)}observe(el){this.targets.add(el)}unobserve(el){this.targets.delete(el)}},docId:'doc',stopped:false,innerHeight:600,scrollY:0,Date:class extends Date{static now(){return h.now}},waiting:[],queued:new Set(),running:0,runningBackground:0,processed:new Set(),paragraphs:new Map(),partialRequests:new Map(),pendingHosts:new Map([[el,host]]),initialRetry:new Map(),pendingRetry:new Set(),retryWaits:new Map(),eventController:{signal:undefined},crypto:{randomUUID:()=> 'p'},digest:async()=> 'h',eligible:e=>!ctx.processed.has(e),ensureNearViewportQueued(){},stampTiming(){},cleanText:()=>({text:'这是需要翻译的中文正文段落。',nodes:[]}),excludedBlock:()=>false,statusHost:(_,s)=>{host.shadowRoot.querySelector('.status').textContent=s;return host},recovered(){},locate:()=>null,document:{visibilityState:'visible',querySelector:()=>null,createElement:node,createTextNode:t=>t,addEventListener:(type,f)=>listeners[type]=f},chrome:{runtime:{sendMessage:m=>{if(m.type==='PARAGRAPH_REQUEST')requests.push({...m});return h.send({...m},sender)}}},setTimeout:h.ctx.setTimeout,clearTimeout:h.ctx.clearTimeout});
ctx.watched=new WeakSet();ctx.watchedList=[];ctx.watchedCount=0;ctx.owned=n=>Boolean(n?.closest?.('[data-zhext-owned]'));ctx.activeParagraphRequests=new Set();
 vm.runInContext(source.slice(source.indexOf(' const viewportRef='),source.indexOf(' // Waiting keeps')),ctx);ctx.ioRef=null;ctx.ioRef=vm.runInContext(source.slice(source.indexOf('new IntersectionObserver'),source.indexOf(';for(const el of candidates)',source.indexOf('new IntersectionObserver'))),ctx);
 h.ctx.chrome.tabs.sendMessage=async(_,m)=>{ctx.partialRequests.get(m.paragraphId)?.receive(m)};
 vm.runInContext(source.slice(source.indexOf(' const workEl='),source.search(/ ?const statusHost=/))+source.match(/ const inView=el=>.*?;\};/)[0]+source.slice(source.indexOf(' const pendingPromotions='),source.indexOf(' const watched='))+source.slice(source.indexOf(' async function requestParagraph('),source.indexOf(' async function digest(')),ctx);
 const enter=()=>{for(const observer of observers)if(observer.targets.has(el))observer.callback([{target:el,isIntersecting:true,intersectionRect:{width:500,height:60}}])};
 return {...h,observers,enter,bgCtx:h.ctx,ctx,el,host,requests,events,start:()=>vm.runInContext('waiting.push(el);queued.add(el);drain()',ctx),visible:()=>{el.top=100;listeners.scroll()},note:()=>host.shadowRoot.querySelector('.status').textContent,translation:()=>host.shadowRoot.querySelector('.translation')?.textContent};
}
let failures=0;
async function test(name,fn){try{await fn();console.log('PASS '+name)}catch(e){failures++;console.error('FAIL '+name+': '+e.stack)}}
await test('A cancel-then-visible: aborted prefetch reenters real drain and fills',async()=>{
 const h=setup();h.start();await h.advance(50);assert.equal(h.events.length,1);h.el.top=-100;
 await h.send({type:'PREFETCH_CANCEL',docId:'doc'});await h.flush();assert.equal(h.calls[0].aborted,true);assert.equal(h.note(),'排队中…');
 h.visible();await h.advance(4000);assert.ok(h.requests.length>=2,'cancelled task must be requested again');assert.equal(h.requests.at(-1).paragraphId,h.requests[0].paragraphId);assert.equal(h.translation(),'Complete translation.');assert.notEqual(h.note(),'排队中…');assert.ok(h.events.filter(e=>e.path==='/v1/translate').length>=2);assert.equal(h.events.filter(e=>e.path==='/v1/align').length,0,'visible recovery is translate-only');
});
for(const cancel of [false,true])await test('B window-blocked prefetch'+(cancel?' dropped on jump':' promoted')+': visible paragraph requests and fills',async()=>{
 // Shared 56 window: fill translateStarts so background cannot start; visible promote still waits on same window unless we clear room.
 // Instead max out bg inflight with long-latency decoys, then ensure visible path still works after cancel/promote.
 const h=setup();
 vm.runInContext('translateStarts.push(...Array(56).fill(Date.now()))',h.bgCtx);
 h.start();await h.advance(50);assert.equal(h.events.length,0,'full translate window prevents prefetch start');
 if(cancel){h.el.top=-100;await h.send({type:'PREFETCH_CANCEL'});await h.flush();assert.equal(h.note(),'排队中…')}
 // Free the window so visible work can start.
 vm.runInContext('translateStarts.length=0;pump()',h.bgCtx);
 h.visible();await h.advance(5000);assert.ok(h.requests.length>=(cancel?2:1));assert.equal(h.translation(),'Complete translation.');assert.notEqual(h.note(),'排队中…');assert.ok(h.events.every(e=>e.path==='/v1/translate'),'viewport recovery never starts align');
});
// A retained queue entry must be woken on actual viewport entry, including reflow without scroll.
for(const blocked of [false,true])await test('viewport reentry wakes '+(blocked?'window-blocked zero-request':'aborted')+' paragraph without a scroll event',async()=>{
 const h=setup();if(blocked)vm.runInContext('translateStarts.push(...Array(56).fill(Date.now()))',h.bgCtx);
 for(const observer of h.observers)observer.observe(h.el);h.enter();await h.advance(50);assert.equal(h.events.length,blocked?0:1);
 h.el.top=-100;await h.send({type:'PREFETCH_CANCEL'});await h.flush();assert.equal(h.note(),'排队中…');
 if(blocked)vm.runInContext('translateStarts.length=0;pump()',h.bgCtx);
 h.el.top=100;h.enter();h.enter();await h.advance(5000);assert.equal(h.translation(),'Complete translation.','eligible queued paragraph must fill when it becomes visible');assert.equal(h.requests.length,2);assert.ok(h.events.every(e=>e.path==='/v1/translate'),'viewport reentry only recovers translate');
});

await test('layout-only viewport entry keeps translated prefetch translate-only',async()=>{
 const h=setup();for(const observer of h.observers)observer.observe(h.el);h.enter();await h.advance(2000);
 assert.equal(h.translation(),'Complete translation.');assert.equal(h.note(),'');assert.deepEqual(h.events.map(e=>e.path),['/v1/translate']);
 h.el.top=100;h.enter();h.enter();await h.advance(2000);h.enter();await h.flush();
 assert.deepEqual(h.events.map(e=>e.path),['/v1/translate']);assert.equal(h.requests.length,1);assert.equal(h.note(),'');
});

// Real browser IO: changing layout can reenter the viewport without any scroll event.
for(const boundary of [false,true])await test('browser viewport reentry after cancellation'+(boundary?' via zero-area boundary':'')+' wakes queued paragraph',async()=>{
 const m=await import('/home/box/.npm/_npx/15c61037b1978c83/node_modules/chrome-devtools-mcp/build/src/third_party/index.js');
 const browser=await m.puppeteer.launch({executablePath:'/usr/bin/google-chrome',headless:true,args:['--no-sandbox']});
 try{
  const page=await browser.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));await page.setViewport({width:1000,height:600});await page.setRequestInterception(true);
  page.on('request',r=>r.respond({status:200,contentType:'text/html; charset=utf-8',body:'<main><p id="target" style="position:absolute;top:700px;height:60px;margin:0">这是需要翻译的中文正文段落。</p></main>'}));await page.goto('https://fixture.test/requeue');
  await page.evaluate(()=>{window.sent=[];window.chrome={storage:{onChanged:{addListener(){},removeListener(){}}},runtime:{onMessage:{addListener(){},removeListener(){}},sendMessage:m=>{if(m.type!=='PARAGRAPH_REQUEST')return Promise.resolve({ok:true});sent.push(m);if(sent.length===1)return new Promise(resolve=>window.cancel=()=>resolve({ok:true,data:{status:'cancelled'}}));return Promise.resolve({ok:true,data:{status:'ok',tokens:[],lexicon:{},translation:'Complete translation.'}})}}};});
  await page.addScriptTag({content:source});await page.waitForFunction(()=>sent.length===1);
  const frame=()=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  await page.evaluate(()=>document.querySelector('#target').style.top='-200px');await frame();await page.evaluate(()=>window.cancel());await frame();
  assert.ok(await page.evaluate(()=>sent.length)>=1,'cancelled work remains tracked');
  if(boundary){await page.evaluate(()=>document.querySelector('#target').style.top='-60px');await frame();}
  await page.evaluate(()=>document.querySelector('#target').style.top='100px');await frame();await frame();
  const result=await page.evaluate(()=>({sent:sent.length,priority:sent[1]?.priority,text:document.querySelector('#target [data-zhext-owned]').shadowRoot.querySelector('.translation')?.textContent}));
  assert.equal(result.sent,2);assert.equal(result.text,'Complete translation.');assert.ok(['visible','background'].includes(result.priority));assert.deepEqual(errors,[]);
 }finally{await browser.close()}
});

if(failures)process.exitCode=1;
