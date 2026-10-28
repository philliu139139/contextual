// Real background + content + side-panel code; only Chrome messaging/storage and fetch are mocked.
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
 const pageMsgListeners=[]; // filled once page chrome.runtime.onMessage is installed
 const chrome={runtime:{getURL:p=>'chrome-extension://test/'+p,onMessage:event('message'),onInstalled:event('installed'),sendMessage:async()=>{},getPlatformInfo:async()=>({})},storage:{local:{get:async defaults=>typeof defaults==='string'?{installId:'test'}:{...defaults,proxyUrl,consents:{[origin]:{allow:true,disclosureVersion:'a22-v1',proxyUrl}}}},session:{get:async k=>({[k]:session[k]}),set:async v=>{Object.assign(session,structuredClone(v));snapshots.push(structuredClone(v['doc:7']))}}},action:{onClicked:event('action')},sidePanel:{},tabs:{onRemoved:event('removed'),onUpdated:event('updated'),
  // r13 voids completeAlignment: PARAGRAPH_PARTIAL / PARAGRAPH_ALIGNED arrive via tabs.sendMessage.
  sendMessage:async(tabId,msg)=>{for(const f of pageMsgListeners)try{f(msg)}catch{};return true;}}};
 let translateCalls=0,alignCalls=0;const fetch=async url=>{if(String(url).includes('zh-dict.json'))return {json:async()=>({})};const translate=String(url).endsWith('/v1/translate');starts.push(Date.now());calls++;
  const errorBody=(c)=>({code:c,...(c==='daily_cap'?{message:'今日公共免费额度已用完，北京时间 08:00（UTC 0 点）重置；可在设置里改用自己的服务。'}:{}),...(c==='quota_exhausted'?{quota:{remaining:0,resetAt:'2026-10-27T00:00:00Z'}}:{})});
  const deny=(c,retry)=>new Response(JSON.stringify(nested?{error:errorBody(c)}:errorBody(c)),{status:429,headers:{'Retry-After':String(retry)}});
  if(translate){
   translateCalls++;
   if(mode==='daily_cap'||mode==='quota_exhausted')return deny(code,code==='daily_cap'?3600:1);
   if(mode==='persistent'||mode==='stop')return deny('rate_limit',1);
   if(mode==='rate_limit'){if(translateCalls>2)return new Response(JSON.stringify({translation:'Tea is a traditional drink.'}),{status:200});return deny('rate_limit',1);}
   if(mode==='partial')return new Response(JSON.stringify({translation:'Tea is a traditional drink.'}),{status:200});
   return new Response(JSON.stringify({translation:'Tea is a traditional drink.'}),{status:200});
  }
  alignCalls++;
  if(mode==='partial'){if(alignCalls<=1)return new Response(JSON.stringify({translation:'Tea is a traditional drink.',links:[],groups:[],partial:true}),{status:200});return new Response(JSON.stringify({translation:'Tea is a traditional drink.',links:[],groups:[],partial:false}),{status:200});}
  // After translate recovers, align succeeds immediately for rate_limit recovery cases.
  return new Response(JSON.stringify({translation:'Tea is a traditional drink.',links:[{t:'0',e:'Tea',span:[0,3]}],groups:[]}),{status:200});};
 const ctx=vm.createContext({chrome,fetch,importScripts(){},crypto:webcrypto,URL,Intl,console:{warn(){}},setTimeout,clearTimeout,setInterval,clearInterval,AbortSignal,AbortController});vm.runInContext(source('background.js'),ctx);
 const send=msg=>new Promise(r=>listeners.message(msg,{tab:{id:7},frameId:0,url:origin+'/article'},r));
 const page=await browser.newPage();await page.setRequestInterception(true);page.on('request',r=>r.respond({status:200,contentType:'text/html; charset=utf-8',body:'<main><p>茶是中国传统饮料，这一段用于测试代理限流后自动恢复翻译。</p></main>'}));await page.goto(origin);
 await page.exposeFunction('sendToBackground',send);
 // r13 voids completeAlignment: PARAGRAPH_PARTIAL/ALIGNED are delivered via chrome.tabs.sendMessage.
 // Bridge them into the page's chrome.runtime.onMessage listeners (same realm as content.js).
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
 const panel=await browser.newPage();await panel.setContent('<div id="compact-cards"></div><div id="large-card-host"></div><div id="cards-layer"></div><div id="page-status"></div><div id="overview-hint">初始提示</div><div id="overview-metrics"></div><div id="coverage-line"></div><div id="coverage-note"></div>');
 await page.bringToFront();
 const panelStatus=async doc=>{await panel.evaluate(({source,doc})=>{window.chrome={runtime:{sendMessage:async()=>({ok:true,doc,states:{}})},storage:{}};const code=source.slice(0,source.indexOf("$('#overview-toggle').addEventListener"));window.refreshPanel=new Function(code+';tabId=7;tabUrl="https://fixture.test";return refresh')();}, {source:source('side_panel.js'),doc});await panel.evaluate(()=>refreshPanel());return panel.evaluate(()=>({status:document.querySelector('#page-status').textContent,hint:document.querySelector('#overview-hint').textContent}))};
 try{
  if(mode==='partial'){
   // translate-first + void align: first ALIGNED is partial (no sync-partial auto-retry); manual retry ALIGNED is full.
   await page.waitForFunction(()=>[...document.querySelectorAll('[data-zhext-owned]')].some(h=>h.shadowRoot?.querySelector('.retry')),{timeout:7000});
   const disabledOnClick=await page.evaluate(()=>{const b=[...document.querySelectorAll('[data-zhext-owned]')].map(h=>h.shadowRoot?.querySelector('.retry')).find(Boolean);b.click();return b.disabled;});
   assert.equal(disabledOnClick,true);
   await page.evaluate(()=>{const b=[...document.querySelectorAll('[data-zhext-owned]')].map(h=>h.shadowRoot?.querySelector('.retry')).find(Boolean);if(b)for(let i=0;i<3;i++)b.dispatchEvent(new MouseEvent('click'));});
   await page.waitForFunction(()=>[...document.querySelectorAll('[data-zhext-owned]')].some(h=>{const sr=h.shadowRoot;return sr?.querySelector('.translation')?.textContent==='Tea is a traditional drink.'&&!sr.querySelector('.partial')&&!/翻译中|排队中|还没好/.test(sr.querySelector('.status')?.textContent||'');}),{timeout:7000});
   assert.ok(calls>=3);console.log('PASS partial manual retry: translate-first align partial → retry clears, no duplicate loops, requests='+calls);
  }else{
  await page.waitForFunction(()=>[...document.querySelectorAll('[data-zhext-owned]')].some(h=>/请求较多|08:00|今日.*额度/.test(h.shadowRoot?.textContent||'')),{timeout:3000});
  const first=await notes();assert.ok(!first.includes('rate_limit'));const doc=structuredClone(session['doc:7']);const p=Object.values(doc.paragraphs)[0];assert.equal(p.error.code,code);assert.equal(p.error.retryAfter,code==='daily_cap'?3600:1);
  const firstPanel=await panelStatus(doc);assert.ok(!firstPanel.hint.includes('rate_limit'));
  if(mode==='stop'){await page.evaluate(()=>stopContent());await new Promise(r=>setTimeout(r,2300));assert.equal(calls,1);assert.equal(await page.evaluate(()=>document.querySelectorAll('[data-zhext-owned]').length),0);console.log('PASS stop while queued: timer cancelled, requests=1');
  }else if(mode==='persistent'){
   await page.waitForFunction(()=>!!document.querySelector('#zhext-proxy-issue'),{timeout:45000});assert.equal(calls,6);assert.match(await notes(),/自动重试次数已达上限/);assert.equal(await page.evaluate(()=>document.querySelector('#zhext-proxy-issue').shadowRoot.querySelector('[data-a=retry]').textContent),'重试');await new Promise(r=>setTimeout(r,2300));assert.equal(calls,6);assert.ok(snapshots.some(d=>Object.values(d.paragraphs).some(p=>/约 16 秒/.test(p.error?.message))));const lastPanel=await panelStatus(session['doc:7']);assert.match(lastPanel.hint,/自动重试次数已达上限/);console.log('PASS persistent rate_limit: exponential backoff, requests=6 (5 retries), Chinese error + retry button');
  }else if(code==='rate_limit'){
   assert.match(first,/排队中.*约 1 秒后自动重试/);assert.match(firstPanel.hint,/排队中.*自动重试/);assert.match(firstPanel.status,/排队/);
   await page.waitForFunction(()=>[...document.querySelectorAll('[data-zhext-owned]')].some(h=>h.shadowRoot?.querySelector('.translation')?.textContent==='Tea is a traditional drink.'),{timeout:12000});assert.equal(calls,4);assert.ok(starts[1]-starts[0]>=900);assert.ok(starts[2]-starts[1]>=1900);assert.equal(new Set(snapshots.flatMap(d=>Object.keys(d.paragraphs))).size,1);assert.ok(snapshots.some(d=>Object.values(d.paragraphs).some(p=>/约 2 秒/.test(p.error?.message))));
   const lastPanel=await panelStatus(session['doc:7']);assert.ok(!lastPanel.hint.includes('自动重试'));assert.equal(await page.evaluate(()=>!!document.querySelector('#zhext-proxy-issue')),false);
   console.log(`PASS ${nested?'nested':'flat'} rate_limit: Chinese page/panel queue -> translation, requests=4 (3 translate + align), retry delays 1s then 2s honoured, stable paragraph ID`);
  }else{assert.match(first,/北京时间 08:00/);assert.match(firstPanel.hint,/北京时间 08:00/);await new Promise(r=>setTimeout(r,2300));assert.equal(calls,1);console.log(`PASS ${code}: page/panel 北京时间 08:00, requests=1, no automatic retry`)}
 }
 }catch(e){console.log('diagnostic',code,{calls,notes:await notes(),snapshot:session['doc:7']});throw e;}finally{await page.close();await panel.close()}
}
const cases=process.argv.includes('--partial-only')?[['partial',false]]:[['rate_limit',false],['rate_limit',true],['daily_cap',false],['quota_exhausted',false],['persistent',false],['stop',false],['partial',false]];
try{for(const [code,nested]of cases){try{await scenario(code,nested)}catch(e){failures++;console.log('FAIL',code,nested,e.message)}}}finally{await browser.close();process.exitCode=failures?1:0}
