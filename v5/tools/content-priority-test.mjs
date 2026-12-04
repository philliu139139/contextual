// Pure Node: execute the real page drain with only geometry/status boundaries mocked.
import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
// function drain() sits at line start in content.js (no leading space); keep exact bounds.
const source=fs.readFileSync(new URL('../content.js',import.meta.url),'utf8'),drain=source.slice(source.indexOf('function drain()'),source.indexOf(' const queuePart=')),inView=source.match(/ const inView=el=>.*?;\};/)[0];
assert.ok(!source.includes('pendingAligns'),'content must not promote translated paragraphs for alignment');
function setup(){const calls=[],done=[],waiting=[],document={visibilityState:'visible'},ctx=vm.createContext({waiting,document,innerHeight:600,stopped:false,running:0,runningBackground:0,queued:new Set(),excludedBlock:()=>false,statusHost(){},partStatus(){},workEl:job=>job.el||job,setTimeout:(f,ms)=>0,clearTimeout(){}});vm.runInContext(inView+drain,ctx);const job=(id,top,height=40)=>{const el={isConnected:true,getBoundingClientRect:()=>({width:100,height,top:el.top,bottom:el.top+height}),top};const j={el,run:priority=>{calls.push({id,priority});return new Promise(r=>done.push(r));}};waiting.push(j);return j;};return {calls,done,waiting,ctx,document,job,drain:()=>vm.runInContext('drain()',ctx)};}
let h=setup();h.job('above',-100);h.job('belowFar',1100);h.job('visibleLow',200);h.job('belowNear',700);h.job('visibleTop',-10);h.drain();assert.deepEqual(h.calls.map(c=>c.id),['visibleTop','visibleLow']);assert.deepEqual(h.calls.map(c=>c.priority),['visible','visible']);
h=setup();for(let i=0;i<30;i++)h.job(i,100);h.drain();assert.equal(h.calls.length,20);const promoted=h.job('promoted',850);promoted.el.top=0;h.done.shift()();for(let i=0;i<10;i++)await Promise.resolve();assert.deepEqual(h.calls.at(-1),{id:'promoted',priority:'visible'});
h=setup();for(let i=0;i<12;i++)h.job(i,700+i);h.drain();assert.equal(h.calls.length,6);assert.ok(h.calls.every(c=>c.priority==='background'));h.job('visible reserve',100);h.drain();assert.equal(h.calls.at(-1).priority,'visible');
h=setup();h.document.visibilityState='hidden';h.job('hidden',100);h.drain();assert.equal(h.calls.length,0);h.document.visibilityState='visible';h.drain();assert.equal(h.calls.length,1);vm.runInContext('stopped=true',h.ctx);h.job('stopped',0);h.drain();assert.equal(h.calls.length,1);
console.log('PASS page drain: geometry order, partial overlap, 20/6 limits, dispatch-time promotion, hidden/STOP pause');

h=setup();h.job('prefetch',700);h.job('bottom 60%',540,100);h.job('tall top',300,900);h.job('bottom sliver',599,100);h.drain();assert.deepEqual(h.calls.map(c=>c.id),['tall top','bottom 60%','bottom sliver']);assert.ok(h.calls.slice(0,3).every(c=>c.priority==='visible'));
// Run the real request lifecycle and promotion checks with unresolved worker replies.
// requestParagraph now tracks activeParagraphRequests; scroll/IO callbacks also call scheduleViewportSnapshot.
const messages=[],replies=[],timers=[],listeners={};let pageNow=1000;
const page=vm.createContext({stopped:false,Date:class extends Date{static now(){return pageNow}},scrollY:0,docId:'d',innerHeight:600,document:{visibilityState:'visible',addEventListener:(name,f)=>listeners[name]=f},eventController:{signal:{}},drain(){},ensureNearViewportQueued(){},scheduleViewportSnapshot(){},activeParagraphRequests:new Set(),chrome:{runtime:{sendMessage:m=>{messages.push({...m});return m.type==='PARAGRAPH_REQUEST'?new Promise(r=>replies.push(r)):Promise.resolve({ok:true});}}},setTimeout:f=>{timers.push(f);return timers.length;},clearTimeout(){},retryWaits:new Map()});
vm.runInContext(inView+source.slice(source.indexOf(' const pendingPromotions='),source.indexOf('function drain()'))+source.slice(source.indexOf(' async function requestParagraph('),source.indexOf(' async function process(')),page);
vm.runInContext(source.slice(source.indexOf(" document.addEventListener('scroll'"),source.indexOf(" document.addEventListener('scroll'")+source.slice(source.indexOf(" document.addEventListener('scroll'")).indexOf('\n')),page);
vm.runInContext(source.slice(source.indexOf(' let lastY='),source.indexOf(" document.addEventListener('scroll'")),page);
page.el={isConnected:true,top:800,getBoundingClientRect(){return {width:100,height:100,top:this.top,bottom:this.top+100};}};
const pending=vm.runInContext("requestParagraph({type:'PARAGRAPH_REQUEST',priority:'background',docId:'d',paragraphId:'p',hash:'h'},null,el)",page);
assert.equal(messages.length,1);page.el.top=550;listeners.scroll();listeners.scroll();assert.equal(timers.length,1,'scroll checks are throttled');timers.shift()();listeners.scroll();timers.shift()();
assert.equal(messages.filter(m=>m.type==='PRIORITY_PROMOTE').length,1,'pending background promoted once');assert.deepEqual(messages[1],{type:'PRIORITY_PROMOTE',docId:'d',paragraphId:'p',hash:'h'});
replies.shift()({ok:true,data:{status:'ok'}});await pending;assert.equal(vm.runInContext('pendingPromotions.size',page),0,'answered requests removed');
page.el.top=800;const answered=vm.runInContext("requestParagraph({type:'PARAGRAPH_REQUEST',priority:'background',docId:'d',paragraphId:'answered'},null,el)",page);replies.shift()({ok:true});await answered;page.el.top=500;vm.runInContext('promotePending()',page);assert.equal(messages.filter(m=>m.type==='PRIORITY_PROMOTE').length,1,'answered job never promoted');
console.log('PASS bottom 60%, tall top, sliver visibility; pending promotion once, throttling, answer cleanup');

// Execute the real IO callback, including a pending paragraph it no longer observes.
page.ioRef={unobserve(){}};page.enqueue=()=>{};
const ioStart=source.indexOf('entries=>{',source.indexOf('new IntersectionObserver'));
const ioCallback=vm.runInContext('('+source.slice(ioStart,source.indexOf(',{root:null',ioStart))+')',page);
page.el.top=800;const ioPending=vm.runInContext("requestParagraph({type:'PARAGRAPH_REQUEST',priority:'background',docId:'d',paragraphId:'io'},null,el)",page);page.el.top=599;ioCallback([]);ioCallback([]);assert.equal(messages.filter(m=>m.type==='PRIORITY_PROMOTE'&&m.paragraphId==='io').length,1,'IO callback promotes pending work once');replies.shift()({ok:true});await ioPending;

page.el.top=800;const disconnected=vm.runInContext("requestParagraph({type:'PARAGRAPH_REQUEST',priority:'background',docId:'d',paragraphId:'detached'},null,el)",page);page.el.isConnected=false;page.el.top=500;vm.runInContext('promotePending()',page);assert.equal(messages.filter(m=>m.type==='PRIORITY_PROMOTE').length,2,'detached job is not promoted');replies.shift()({ok:true});await disconnected;

// Completion and independent page concurrency.
h=setup();h.job('bg',700);h.job('v1',0);h.job('v2',100);h.drain();assert.equal(h.calls.length,2);h.done.shift()();for(let i=0;i<20;i++)await Promise.resolve();assert.equal(h.calls.length,2);h.done.shift()();for(let i=0;i<20;i++)await Promise.resolve();assert.equal(h.calls.at(-1).priority,'background');
h=setup();for(let i=0;i<6;i++)h.job('bg'+i,700);h.drain();for(let i=0;i<20;i++)h.job('v'+i,10);h.drain();assert.equal(h.calls.length,26,'6 prefetches leave 20 visible slots');
page.scrollY=100;listeners.scroll();assert.equal(messages.filter(m=>m.type==='PREFETCH_CANCEL').length,0);page.scrollY=700;listeners.scroll();listeners.scroll();assert.equal(messages.filter(m=>m.type==='PREFETCH_CANCEL').length,1,'one cancellation per jump');pageNow+=301;page.scrollY=800;listeners.scroll();pageNow+=100;page.scrollY=1000;listeners.scroll();assert.equal(messages.filter(m=>m.type==='PREFETCH_CANCEL').length,1);pageNow+=100;page.scrollY=1300;listeners.scroll();assert.equal(messages.filter(m=>m.type==='PREFETCH_CANCEL').length,2,'cumulative displacement, reset after 300ms');
// Execute the actual process up to its cancellation return for both elements and parts.
for(const isPart of [false,true]){const waiting=[],queued=new Set(),status=[],errors=[];const el={isConnected:true},part=isPart?{el,text:'中文正文',host:{shadowRoot:{querySelector:()=>({set textContent(v){status.push(v)}})}}}:null;
 let sequence=0;const ctx=vm.createContext({el,part,waiting,queued,stopped:false,eligible:()=>true,inView:()=>false,cleanText:()=>({text:'中文正文',nodes:[]}),crypto:{randomUUID:()=> 'p'+(++sequence)},digest:async()=> 'hash',docId:'d',document:{querySelector:()=>null},partialRequests:new Map(),pendingHosts:new Map(),requestParagraph:async req=>{ctx.requests??=[];ctx.requests.push(req);return {ok:true,data:{status:'cancelled'}}},statusHost:(_,s)=>status.push(s),partStatus:(_,s)=>status.push(s),proxyIssue:e=>errors.push(e),drain(){}});
 vm.runInContext(source.slice(source.indexOf(' async function process('),source.indexOf(' async function digest(')),ctx);assert.equal(await vm.runInContext("process(el,part,'background')",ctx),'cancelled');assert.equal(waiting[0].el,el);assert.equal(waiting[0].part,part);assert.equal(typeof waiting[0].run,'function');assert.equal(queued.has(el),true);assert.equal(status.at(-1),'排队中…');assert.equal(errors.length,0);const firstId=ctx.requests[0].paragraphId;await waiting.shift().run('visible');assert.equal(ctx.requests[1].paragraphId,firstId);
}
console.log('PASS visible completion gate, 20 visible + 6 background, jump cancellation, cancelled element/part requeue');

// Observer admission and dispatch both limit prefetch to one screen below the viewport.
for(const height of [400,900]){let options;const ctx=vm.createContext({innerHeight:height,IntersectionObserver:class{constructor(callback,opts){options=opts;}}});const start=source.indexOf('new IntersectionObserver'),end=source.indexOf(';for(const el of candidates)',start);vm.runInContext(source.slice(start,end),ctx);assert.equal(options.rootMargin,`0px 0px ${height}px 0px`,'prefetch margin follows viewport height');}
h=setup();h.job('far below',1200);h.job('above',-100);h.job('next screen',1199);h.drain();
assert.equal(h.calls[0].id,'next screen','near next-screen stays ahead of above/far');
assert.deepEqual(h.calls.map(c=>c.id),['next screen','far below','above'],'admitted offscreen jobs still drain once nearer work is started');
console.log('PASS next-screen prefetch: viewport-derived IO margin; admitted offscreen jobs remain drainable');

// The jump payload protects visible and next-screen pending identities, never remote work.
const geom=top=>({isConnected:true,getBoundingClientRect:()=>({width:100,height:40,top,bottom:top+40})});page.near=geom(900);page.far=geom(1300);page.visible=geom(100);page.above=geom(-100);
vm.runInContext("for(const name of ['near','far','visible','above'])pendingPromotions.set({docId:'d',paragraphId:name,hash:'h',priority:'background'},globalThis[name])",page);
pageNow+=400;page.scrollY+=700;listeners.scroll();const keep=messages.filter(m=>m.type==='PREFETCH_CANCEL').at(-1).keepParagraphs;assert.deepEqual(Array.from(keep,p=>p.paragraphId).sort(),['near','visible']);assert.ok(keep.every(p=>p.docId==='d'&&p.hash==='h'));
let enqueued=0;page.enqueue=()=>enqueued++;page.el.isConnected=true;page.el.top=1200;ioCallback([{target:page.el,isIntersecting:true,intersectionRect:{width:100,height:40}}]);assert.equal(enqueued,0,'IO delivery after layout/resize cannot admit a far paragraph');page.el.top=1199;ioCallback([{target:page.el,isIntersecting:true,intersectionRect:{width:100,height:40}}]);assert.equal(enqueued,1);
console.log('PASS jump keep identities and IO next-screen boundary');
