// Real background + content + side-panel code; only Chrome messaging/storage and fetch are mocked.
// PM contract (r16b): 429 rate_limit → one auto-retry (60s floor), then failure UI + 「重试」;
// daily_cap → 「今天的 AI 额度用完了，明早 8 点恢复」, no auto-retry, never 待确认.
import vm from 'node:vm';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';
import * as m from '/home/box/.npm/_npx/15c61037b1978c83/node_modules/chrome-devtools-mcp/build/src/third_party/index.js';
const source=name=>fs.readFileSync(new URL(`../${name}`,import.meta.url),'utf8');
const browser=await m.puppeteer.launch({executablePath:'/usr/bin/google-chrome',headless:true,args:['--no-sandbox']});
let failures=0;
async function scenario(mode,nested=false){
 const code=['persistent','stop','partial'].includes(mode)?'rate_limit':mode;
 const listeners={},snapshots=[],starts=[],session={};let calls=0;
 const event=name=>({addListener:f=>{listeners[name]=f}}),origin='https://fixture.test',proxyUrl='http://127.0.0.1:8787';
 const pageMsgListeners=[];
 const chrome={runtime:{getURL:p=>'chrome-extension://test/'+p,onMessage:event('message'),onInstalled:event('installed'),sendMessage:async()=>{},getPlatformInfo:async()=>({})},storage:{local:{get:async defaults=>typeof defaults==='string'?{installId:'test'}:{...defaults,proxyUrl,consents:{[origin]:{allow:true,disclosureVersion:'a22-v1',proxyUrl}}}},session:{get:async k=>({[k]:session[k]}),set:async v=>{Object.assign(session,structuredClone(v));snapshots.push(structuredClone(v['doc:7']))}}},action:{onClicked:event('action')},sidePanel:{setOptions:async()=>{},open:async()=>{}},tabs:{onRemoved:event('removed'),onUpdated:event('updated'),
  sendMessage:async(tabId,msg)=>{for(const f of pageMsgListeners)try{f(msg)}catch{};return true;}}};
 let translateCalls=0,alignCalls=0;const fetch=async url=>{if(String(url).includes('zh-dict.json')||String(url).includes('zh-extra.json')||String(url).includes('zh-trad-index.json'))return {json:async()=>({})};const translate=String(url).endsWith('/v1/translate');starts.push(Date.now());calls++;
  const errorBody=(c)=>({code:c,...(c==='daily_cap'?{message:'今日公共免费额度已用完，北京时间 08:00（UTC 0 点）重置；可在设置里改用自己的服务。'}:{}),...(c==='quota_exhausted'?{quota:{remaining:0,resetAt:'2026-10-27T00:00:00Z'}}:{})});
  const deny=(c,retry)=>new Response(JSON.stringify(nested?{error:errorBody(c)}:errorBody(c)),{status:429,headers:{'Retry-After':String(retry)}});
  if(translate){
   translateCalls++;
   if(mode==='daily_cap'||mode==='quota_exhausted')return deny(code,code==='daily_cap'?3600:1);
   if(mode==='persistent'||mode==='stop')return deny('rate_limit',1);
   // rate_limit: fail once, succeed on the single auto-retry.
   if(mode==='rate_limit'){if(translateCalls>=2)return new Response(JSON.stringify({translation:'Tea is a traditional drink.'}),{status:200});return deny('rate_limit',1);}
   if(mode==='partial')return new Response(JSON.stringify({translation:'Tea is a traditional drink.'}),{status:200});
   return new Response(JSON.stringify({translation:'Tea is a traditional drink.'}),{status:200});
  }
  alignCalls++;
  if(mode==='partial'){if(alignCalls<=1)return new Response(JSON.stringify({translation:'Tea is a traditional drink.',links:[],groups:[],partial:true}),{status:200});return new Response(JSON.stringify({translation:'Tea is a traditional drink.',links:[],groups:[],partial:false}),{status:200});}
  return new Response(JSON.stringify({translation:'Tea is a traditional drink.',links:[{t:'0',e:'Tea',span:[0,3]}],groups:[]}),{status:200});};
 const ctx=vm.createContext({chrome,fetch,importScripts(...paths){for(const p of paths)vm.runInContext(source(p),ctx);},crypto:webcrypto,URL,Intl,console:{warn(){}},setTimeout,clearTimeout,setInterval,clearInterval,AbortSignal,AbortController});vm.runInContext(source('background.js'),ctx);
 const send=msg=>new Promise(r=>listeners.message(msg,{tab:{id:7},frameId:0,url:origin+'/article'},r));
 const page=await browser.newPage();await page.setRequestInterception(true);page.on('request',r=>r.respond({status:200,contentType:'text/html; charset=utf-8',body:'<main><p>茶是中国传统饮料，这一段用于测试代理限流后自动恢复翻译。</p></main>'}));await page.goto(origin);
 // Compress content's waiting-loop timers (≥50s → 80ms) so the 60s floor does not wall-clock the suite.
 await page.evaluate(()=>{const real=window.setTimeout.bind(window);window.setTimeout=(fn,ms=0,...a)=>real(fn,Number(ms)>=50000?80:ms,...a);});
 await page.exposeFunction('sendToBackground',send);
 await page.evaluate(()=>{
   const listeners=[];
   window.__zhextPageMsgListeners=listeners;
   window.chrome={runtime:{
     sendMessage:m=>sendToBackground(m),
     onMessage:{addListener:f=>{listeners.push(f);window.stopContent=()=>f({type:'STOP'});},removeListener(f){const i=listeners.indexOf(f);if(i>=0)listeners.splice(i,1);}},
   },storage:{onChanged:{addListener(){},removeListener(){}}}};
 });
 chrome.tabs.sendMessage=async(_tabId,msg)=>{
   await page.evaluate(m=>{for(const f of (window.__zhextPageMsgListeners||[]))try{f(m);}catch{}},msg);
   return true;
 };
 await page.addScriptTag({content:source('content.js')});
 const notes=()=>page.evaluate(()=>[...document.querySelectorAll('[data-zhext-owned]')].map(h=>h.shadowRoot?.querySelector('.status')?.textContent||'').join(' '));
 const hasRetry=()=>page.evaluate(()=>[...document.querySelectorAll('[data-zhext-owned]')].some(h=>h.shadowRoot?.querySelector('button.retry')));
 const panel=await browser.newPage();await panel.setContent('<div id="compact-cards"></div><div id="large-card-host"></div><div id="cards-layer"></div><div id="page-status"></div><div id="overview-hint">初始提示</div><div id="overview-metrics"></div><div id="coverage-line"></div><div id="coverage-note"></div>');
 await page.bringToFront();
 const panelStatus=async doc=>{await panel.evaluate(({source,doc})=>{window.chrome={runtime:{sendMessage:async()=>({ok:true,doc,states:{}})},storage:{}};const code=source.slice(0,source.indexOf("$('#overview-toggle').addEventListener"));window.refreshPanel=new Function(code+';tabId=7;tabUrl="https://fixture.test";return refresh')();}, {source:source('side_panel.js'),doc});await panel.evaluate(()=>refreshPanel());return panel.evaluate(()=>({status:document.querySelector('#page-status').textContent,hint:document.querySelector('#overview-hint').textContent}))};
 try{
  if(mode==='partial'){
   await page.waitForFunction(()=>document.querySelector('.zhext-v5-token'),{timeout:7000});
   assert.equal(alignCalls,0,'translation alone never aligns');
   const firstParagraph=Object.keys(session['doc:7'].paragraphs)[0];
   await send({type:'WORD_CLICK',docId:session['doc:7'].docId,paragraphId:firstParagraph,token:{w:'茶',i:0}});
   await page.waitForFunction(()=>[...document.querySelectorAll('[data-zhext-owned]')].some(h=>h.shadowRoot?.querySelector('.retry')),{timeout:7000});
   const disabledOnClick=await page.evaluate(()=>{const b=[...document.querySelectorAll('[data-zhext-owned]')].map(h=>h.shadowRoot?.querySelector('.retry')).find(Boolean);b.click();return b.disabled;});
   assert.equal(disabledOnClick,true);
   await page.evaluate(()=>{const b=[...document.querySelectorAll('[data-zhext-owned]')].map(h=>h.shadowRoot?.querySelector('.retry')).find(Boolean);if(b)for(let i=0;i<3;i++)b.dispatchEvent(new MouseEvent('click'));});
   // A translation refetch must not silently create another align.
   assert.equal(alignCalls,1,'manual translation retry is not an align trigger');
   assert.equal(calls,2,'one translate plus the clicked align');
   await new Promise(resolve=>setTimeout(resolve,200));
   const partialState=await page.evaluate(()=>[...document.querySelectorAll('[data-zhext-owned]')].map(h=>({translation:h.shadowRoot?.querySelector('.translation')?.textContent,partial:!!h.shadowRoot?.querySelector('.partial')})).find(h=>h.translation));
   assert.equal(partialState.translation,'Tea is a traditional drink.');
   assert.equal(partialState.partial,true,'ready partial alignment is retained by translation refetch');
   assert.equal(alignCalls,1,'ready alignment cannot be silently restarted by manual translation retry');
   console.log('PASS partial manual retry: ready result reused, no duplicate alignment, requests='+calls);
  }else{
  await page.waitForFunction(()=>[...document.querySelectorAll('[data-zhext-owned]')].some(h=>/请求较多|今天的 AI 额度用完了|08:00|今日.*额度/.test(h.shadowRoot?.textContent||'')),{timeout:5000});
  const first=await notes();assert.ok(!first.includes('rate_limit'));assert.ok(!first.includes('待确认'),'never show 待确认 on cap/limit');
  const doc=structuredClone(session['doc:7']);const p=Object.values(doc.paragraphs)[0];
  assert.equal(p.error.code,code==='quota_exhausted'?'daily_cap':code);
  const firstPanel=await panelStatus(doc);assert.ok(!firstPanel.hint.includes('rate_limit'));
  if(mode==='stop'){
   await page.evaluate(()=>stopContent());await new Promise(r=>setTimeout(r,400));
   assert.equal(calls,1);assert.equal(await page.evaluate(()=>document.querySelectorAll('[data-zhext-owned]').length),0);
   console.log('PASS stop while queued: timer cancelled, requests=1');
  }else if(mode==='persistent'){
   assert.match(first,/请求较多，约 60 秒后自动重试一次/);
   await page.waitForFunction(()=>[...document.querySelectorAll('[data-zhext-owned]')].some(h=>{
     const t=h.shadowRoot?.querySelector('.status')?.textContent||'';
     return /请求较多，请稍后重试/.test(t)&&!!h.shadowRoot?.querySelector('button.retry');
   }),{timeout:15000});
   assert.equal(calls,2,'persistent 429: exactly one auto-retry then stop (2 translate calls)');
   assert.equal(translateCalls,2);
   const after=await notes();
   assert.match(after,/请求较多，请稍后重试/);
   assert.ok(await hasRetry(),'failure UI includes 「重试」');
   assert.ok(!after.includes('待确认'));
   // No further automatic proxy calls beyond the single retry.
   await new Promise(r=>setTimeout(r,500));
   assert.equal(calls,2);
   console.log('PASS persistent rate_limit: one auto-retry (60s floor) then failure+重试, calls=2');
  }else if(code==='rate_limit'){
   assert.match(first,/请求较多，约 60 秒后自动重试一次/);
   await page.waitForFunction(()=>[...document.querySelectorAll('[data-zhext-owned]')].some(h=>h.shadowRoot?.querySelector('.translation')?.textContent==='Tea is a traditional drink.'),{timeout:15000});
   assert.equal(translateCalls,2,'one deny + one auto-retry success');
   assert.equal(calls,2,'translate retry success stays translate-only');assert.equal(alignCalls,0,'rate-limit recovery must not auto-align');
   assert.ok(!await hasRetry(),'success path has no failure 重试');
   const lastPanel=await panelStatus(session['doc:7']);
   assert.ok(!/自动重试/.test(lastPanel.hint||''));
   console.log(`PASS ${nested?'nested':'flat'} rate_limit: waiting → one auto-retry → translation, translateCalls=2`);
  }else{
   // daily_cap / quota_exhausted
   assert.match(first,/今天的 AI 额度用完了，明早 8 点恢复/);
   assert.ok(!first.includes('待确认'));
   // daily_cap: no enabled 重试 (button absent or disabled), no auto-retry
   const retryState=await page.evaluate(()=>{
     const b=[...document.querySelectorAll('[data-zhext-owned]')].map(h=>h.shadowRoot?.querySelector('button.retry')).find(Boolean);
     return b?{present:true,disabled:b.disabled,text:b.textContent}: {present:false};
   });
   assert.ok(!retryState.present||retryState.disabled,'daily_cap must not offer an enabled 重试');
   await new Promise(r=>setTimeout(r,800));
   assert.equal(calls,1,'daily_cap: no auto-retry');
   assert.equal(translateCalls,1);
   console.log(`PASS ${code}: 今天的 AI 额度用完了，明早 8 点恢复; calls=1; never 待确认`);
  }
 }
 }catch(e){console.log('diagnostic',code,{calls,translateCalls,notes:await notes(),snapshot:session['doc:7']});throw e;}finally{await page.close();await panel.close()}
}
const cases=process.argv.includes('--partial-only')?[['partial',false]]:[['rate_limit',false],['rate_limit',true],['daily_cap',false],['quota_exhausted',false],['persistent',false],['stop',false],['partial',false]];
try{for(const [code,nested]of cases){try{await scenario(code,nested)}catch(e){failures++;console.log('FAIL',code,nested,e.message)}}}finally{await browser.close();process.exitCode=failures?1:0}
