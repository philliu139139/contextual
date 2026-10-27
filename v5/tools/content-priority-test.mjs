// Pure Node: execute the real page drain with only geometry/status boundaries mocked.
import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
const source=fs.readFileSync(new URL('../content.js',import.meta.url),'utf8'),drain=source.slice(source.indexOf(' function drain()'),source.indexOf(' const queuePart=')),inView=source.match(/ const inView=el=>.*?;\};/)[0];
function setup(){const calls=[],done=[],waiting=[],document={visibilityState:'visible'},ctx=vm.createContext({waiting,document,innerHeight:600,stopped:false,running:0,runningBackground:0,queued:new Set(),excludedBlock:()=>false,statusHost(){},partStatus(){},workEl:job=>job.el||job});vm.runInContext(inView+drain,ctx);const job=(id,top,height=40)=>{const el={isConnected:true,getBoundingClientRect:()=>({width:100,height,top:el.top,bottom:el.top+height}),top};const j={el,run:priority=>{calls.push({id,priority});return new Promise(r=>done.push(r));}};waiting.push(j);return j;};return {calls,done,waiting,ctx,document,job,drain:()=>vm.runInContext('drain()',ctx)};}
let h=setup();h.job('above',-100);h.job('belowFar',1100);h.job('visibleLow',200);h.job('belowNear',700);h.job('visibleTop',-10);h.drain();assert.deepEqual(h.calls.map(c=>c.id),['visibleTop','visibleLow','belowNear','belowFar','above']);assert.deepEqual(h.calls.map(c=>c.priority),['visible','visible','background','background','background']);
h=setup();for(let i=0;i<30;i++)h.job(i,100);h.drain();assert.equal(h.calls.length,20);const promoted=h.job('promoted',850);promoted.el.top=0;h.done.shift()();for(let i=0;i<10;i++)await Promise.resolve();assert.deepEqual(h.calls.at(-1),{id:'promoted',priority:'visible'});
h=setup();for(let i=0;i<12;i++)h.job(i,700+i);h.drain();assert.equal(h.calls.length,6);assert.ok(h.calls.every(c=>c.priority==='background'));h.job('visible reserve',100);h.drain();assert.equal(h.calls.at(-1).priority,'visible');
h=setup();h.document.visibilityState='hidden';h.job('hidden',100);h.drain();assert.equal(h.calls.length,0);h.document.visibilityState='visible';h.drain();assert.equal(h.calls.length,1);vm.runInContext('stopped=true',h.ctx);h.job('stopped',0);h.drain();assert.equal(h.calls.length,1);
console.log('PASS page drain: geometry order, partial overlap, 20/6 limits, dispatch-time promotion, hidden/STOP pause');

h=setup();h.job('prefetch',700);h.job('bottom 60%',540,100);h.job('tall top',300,900);h.job('bottom sliver',599,100);h.drain();assert.deepEqual(h.calls.map(c=>c.id),['tall top','bottom 60%','bottom sliver','prefetch']);assert.ok(h.calls.slice(0,3).every(c=>c.priority==='visible'));
// Run the real request lifecycle and promotion checks with unresolved worker replies.
const messages=[],replies=[],timers=[],listeners={};
const page=vm.createContext({stopped:false,innerHeight:600,document:{visibilityState:'visible',addEventListener:(name,f)=>listeners[name]=f},eventController:{signal:{}},drain(){},chrome:{runtime:{sendMessage:m=>{messages.push({...m});return m.type==='PARAGRAPH_REQUEST'?new Promise(r=>replies.push(r)):Promise.resolve({ok:true});}}},setTimeout:f=>{timers.push(f);return timers.length;},clearTimeout(){},retryWaits:new Map()});
vm.runInContext(inView+source.slice(source.indexOf(' const pendingPromotions='),source.indexOf(' function drain()'))+source.slice(source.indexOf(' async function requestParagraph('),source.indexOf(' async function process(')),page);
vm.runInContext(source.slice(source.indexOf(" document.addEventListener('scroll'"),source.indexOf(" document.addEventListener('scroll'")+source.slice(source.indexOf(" document.addEventListener('scroll'")).indexOf('\n')),page);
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
