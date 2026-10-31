// Stable d3b repro with mock-like latency (3s/request) on the real content drain.
// Does not touch :8787. Writes evidence JSON proving stuck waiting[] state on 00f55b4.
import fs from 'node:fs';
import vm from 'node:vm';
const source = fs.readFileSync(new URL('../content.js', import.meta.url), 'utf8');
const drainSrc = source.slice(source.indexOf(' function drain()'), source.indexOf(' const queuePart='));
const inViewSrc = source.match(/ const inView=el=>.*?;\};/)[0];
const N=145, VIEW=600, PARA_H=45, LATENCY=3500, STEP=Math.floor(VIEW*0.9);
let now=0, seq=0, running=0, runningBackground=0;
const requested=[], timers=new Map(), waiting=[], queued=new Set(), processed=new Set(), evidence=[];
const els=Array.from({length:N},(_,i)=>({id:i,isConnected:true,top:i*PARA_H,_status:null,getBoundingClientRect(){return{width:500,height:PARA_H,top:this.top,bottom:this.top+PARA_H}}}));
const ctx=vm.createContext({waiting,queued,processed,document:{visibilityState:'visible'},innerHeight:VIEW,stopped:false,
  get running(){return running},set running(v){running=v},get runningBackground(){return runningBackground},set runningBackground(v){runningBackground=v},
  excludedBlock:()=>false,statusHost(el,s){el._status=s;return el},partStatus(){},workEl:j=>j.el||j,setTimeout:(f,ms)=>{const id=++seq;timers.set(id,{at:now+ms,f});return id},clearTimeout:id=>timers.delete(id),
  process(el,_p,priority){requested.push({id:el.id,priority,at:now});el._status='翻译中…';return new Promise(r=>{const id=++seq;timers.set(id,{at:now+(priority==='visible'?LATENCY*3:LATENCY),f:()=>{el._status='done';processed.add(el);queued.delete(el);r('ok')}})})}});
vm.runInContext(inViewSrc+' const workEl=job=>job?.el||job;'+drainSrc,ctx);
const enqueue=el=>{if(queued.has(el)||processed.has(el))return;queued.add(el);el._status='排队中…';waiting.push(el)};
const setScroll=y=>{for(const el of els)el.top=el.id*PARA_H-y};
const admit=()=>{for(const el of els){const r=el.getBoundingClientRect();if(r.bottom>0&&r.top<VIEW*2)enqueue(el)}};
const flush=async()=>{for(let i=0;i<40;i++)await Promise.resolve()};
const tick=async()=>{await flush();if(!timers.size)return;now=Math.min(...[...timers.values()].map(t=>t.at));for(const[id,t]of[...timers])if(t.at<=now){timers.delete(id);t.f()}await flush()};
const advance=async ms=>{const end=now+ms;await flush();while([...timers.values()].some(t=>t.at<=end))await tick();now=end;await flush()};
const drain=()=>vm.runInContext('drain()',ctx);
const state=el=>{ctx._el=el;const visible=vm.runInContext('inView(_el)',ctx);const r=el.getBoundingClientRect();const rank=visible?0:r.top>=VIEW?1:2;return{id:el.id,status:el._status,queued:queued.has(el),processed:processed.has(el),inWaiting:waiting.some(j=>(j.el||j)===el),top:Math.round(r.top),visible,rank,selectable:!!(visible||(rank===1&&r.top<VIEW*2)||!el.isConnected)}};
const snap=label=>{const stuck=els.filter(e=>e._status==='排队中…').map(state);const s={label,now,requested:requested.length,running,waiting:waiting.length,stuck:stuck.length,neverRequested:els.filter(e=>!requested.some(r=>r.id===e.id)).length,sample:stuck.filter(x=>!x.selectable).slice(0,8)};evidence.push(s);return s};
let y=0;setScroll(y);admit();drain();
while(y<N*PARA_H-VIEW){y=Math.min(y+STEP,N*PARA_H-VIEW);setScroll(y);admit();drain();await advance(2500);drain()}
snap('bottom');await advance(60000);drain();snap('bottom60');
while(y>0){y=Math.max(y-STEP,0);setScroll(y);admit();drain();await advance(2500);drain()}
snap('top');await advance(30000);drain();for(let i=0;i<3000&&timers.size;i++)await tick();drain();
const final=snap('final');
const never=els.filter(e=>!requested.some(r=>r.id===e.id));
const out={head:'00f55b4',latencyMs:{visible:LATENCY*3,background:LATENCY},rhythm:'PageDown/Up every 2.5s, 60s bottom, 30s top',final,neverIds:never.map(e=>e.id),stuckTrace:never.slice(0,5).map(e=>state(e)),evidence,
  rootCause:{structure:'waiting[] + queued WeakSet/Set',status:'排队中…',flags:'queued=true processed=false inWaiting=true',
    block:'drain ranked.find requires visible || (rank===1 && top<innerHeight*2) || !isConnected; above(rank=2) and far-below fail',
    missingWake:'no setTimeout when find returns undefined; scroll/viewportRef only help while selectable'}};
const path='/workspace/p0-dev/logs/scroll-completeness-mock-repro.json';
fs.mkdirSync('/workspace/p0-dev/logs',{recursive:true});
fs.writeFileSync(path,JSON.stringify(out,null,2));
console.log(JSON.stringify({pass:never.length===0,requested:requested.length,never:never.length,path},null,2));
if(never.length) process.exitCode=1;
