import fs from 'node:fs';
import vm from 'node:vm';

export function contentHarness({source=fs.readFileSync(new URL('../content.js',import.meta.url),'utf8'),request,send=async()=>{},withLifecycle=false}={}) {
 const timers=new Map(),events=[],windowEvents={},storageListeners=[],runtimeListeners=[];
 let sequence=0;
 function node(){return {dataset:{},style:{setProperty(){}},children:[],handlers:{},attributes:{},_text:'',className:'',isConnected:true,append(...items){this.children.push(...items);},insertBefore(item,before){this.children.splice(this.children.indexOf(before),0,item);},replaceChildren(...items){this._text='';this.children=items;},addEventListener(type,fn){(this.handlers[type]||=[]).push(fn);},setAttribute(key,value){this.attributes[key]=value;},removeAttribute(key){delete this.attributes[key];},remove(){this.isConnected=false;},querySelector(selector){for(const child of this.children){if(typeof child==='string')continue;if(child.className===selector.slice(1))return child;const found=child.querySelector?.(selector);if(found)return found;}return null;},querySelectorAll(){return [];},get textContent(){return this._text+this.children.map(child=>typeof child==='string'?child:child.textContent).join('');},set textContent(value){this._text=value;this.children=[];}};}
 const shadow=node(),status=node();status.className='status';shadow.append(status);const host=node();host.shadowRoot=shadow;
 const el=node(),root=node();root.dataset.zhextBilingual='on';
 // scheduleViewportSnapshot stub matches observe/ensureNearViewportQueued/drain for onStorageChange resume.
 const context=vm.createContext({docId:'old',sitePath:'https://fixture.test/article',location:{origin:'https://fixture.test',pathname:'/article'},stopped:false,bilingualGeneration:0,activeParagraphRequests:new Set(),partialRequests:new Map(),pendingPromotions:new Map(),pendingAligns:new Map(),paragraphs:new Map(),pendingHosts:new Map([[el,host]]),queued:new Set(),processed:new Set(),initialRetry:new Map(),pendingRetry:new Set(),retryWaits:new Map(),recoveryStates:new WeakMap(),recoveryTimers:new Set(),issueHost:null,crypto:{randomUUID:()=> 'p'},digest:async()=> 'a'.repeat(64),inView:()=>true,eligible:()=>true,statusHost:(_,text)=>{if(text!==undefined)status.textContent=text;return host;},stampTiming(){},proxyIssue(){},partStatus(){},cleanText:()=>({text:'中文测试段落',nodes:[]}),document:{visibilityState:'visible',documentElement:root,querySelector:()=>null,querySelectorAll:selector=>selector==='[data-zhext-owned]'?[host]:[],createElement:node,createTextNode:text=>text,addEventListener(){}},eventController:new AbortController(),locate:()=>null,active(){},applyWordStates(){},wordStates:{},waiting:[],scanTimer:null,promotionTimer:null,ioRef:null,viewportRef:{disconnect(){}},observe(){},ensureNearViewportQueued(){},scheduleViewportSnapshot(){},drain(){},MutationObserver:class{observe(){}disconnect(){}},window:{addEventListener:(name,fn)=>windowEvents[name]=fn},setTimeout:(fn,ms)=>{const id=++sequence;timers.set(id,{fn,ms});return id;},clearTimeout:id=>timers.delete(id),requestAnimationFrame:fn=>fn(),chrome:{storage:{onChanged:{addListener:fn=>storageListeners.push(fn),removeListener(){}}},runtime:{onMessage:{addListener:fn=>runtimeListeners.push(fn),removeListener(){}},sendMessage:async message=>{events.push(message);return send(message);}}},el,debugTiming:false});
 const sliceBetween=(src,startRe,endRe)=>{const sm=src.match(startRe);const em=src.match(endRe);if(!sm||!em||em.index<=sm.index)throw new Error(`slice failed: ${startRe} .. ${endRe}`);return src.slice(sm.index,em.index);};
 const processCode=sliceBetween(source,/^[ \t]*async function process\(/m,/^[ \t]*async function digest\(/m);
 const traceCode=sliceBetween(source,/^[ \t]*function recordTraceEvent\(/m,/^[ \t]*let debugTiming\s*=\s*false;/m);
 const recoveryCode=sliceBetween(source,/^[ \t]*const recoveryState\s*=/m,/^[ \t]*\/\/ Never fail silently:/m);
 const listenerCode=sliceBetween(source,/^[ \t]*function onRuntimeMessage\(/m,/^[ \t]*chrome\.storage\.onChanged\.addListener\(onStorageChange\)/m);
 vm.runInContext(fs.readFileSync(new URL('../lib/dom-extract.js',import.meta.url),'utf8'),context);
 Object.assign(context,{requestParagraph:request,queueRetry:async(element,part,run)=>run('visible'),transientFailure:context.ZX_DOM_EXTRACT.transientFailure});
 vm.runInContext(traceCode+'\n'+recoveryCode+'\n'+processCode+'\n'+(withLifecycle?'':listenerCode),context);
 if(withLifecycle){
  const mStart=source.match(/^[ \t]*const mo\s*=/m);
  const mEnd=source.match(/chrome\.runtime\.onMessage\.addListener\(onRuntimeMessage\);/);
  if(!mStart||!mEnd)throw new Error('lifecycle slice failed');
  vm.runInContext(source.slice(mStart.index,mEnd.index+mEnd[0].length),context);
 }
 const run=code=>vm.runInContext(code,context);
 const partial=text=>{context.partial={type:'PARAGRAPH_PARTIAL',docId:'old',paragraphId:'p',hash:'a'.repeat(64),translation:text};run('onRuntimeMessage(partial)');};
 const flush=async()=>{for(let turn=0;turn<100;turn++)await Promise.resolve();};
 return {context,host,shadow,status,el,root,events,timers,windowEvents,storageListeners,runtimeListeners,run,partial,flush,start:()=>run('process(el)'),click:button=>Promise.all(button.handlers.click.map(fn=>fn()))};
}
