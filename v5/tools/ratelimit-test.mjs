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
 const chrome={runtime:{getURL:p=>'chrome-extension://test/'+p,onMessage:event('message'),onInstalled:event('installed'),sendMessage:async()=>{},getPlatformInfo:async()=>({})},storage:{local:{get:async defaults=>typeof defaults==='string'?{installId:'test'}:{...defaults,proxyUrl,consents:{[origin]:{allow:true,disclosureVersion:'a22-v1',proxyUrl}}}},session:{get:async k=>({[k]:session[k]}),set:async v=>{Object.assign(session,structuredClone(v));snapshots.push(structuredClone(v['doc:7']))}}},action:{onClicked:event('action')},sidePanel:{},tabs:{onRemoved:event('removed'),onUpdated:event('updated')}};
 const fetch=async url=>{if(String(url).includes('zh-dict.json'))return {json:async()=>({})};starts.push(Date.now());calls++;if(mode==='partial'&&(calls<3||calls>3))return new Response(JSON.stringify({translation:'Tea is a traditional drink.',links:[],groups:[],partial:calls<3}),{status:200});if(mode==='rate_limit'&&calls>2)return new Response(JSON.stringify({translation:'Tea is a traditional drink.',links:[],groups:[]}),{status:200});const error={code,...(code==='daily_cap'?{message:'今日公共免费额度已用完，北京时间 08:00（UTC 0 点）重置；可在设置里改用自己的服务。'}:{}),...(code==='quota_exhausted'?{quota:{remaining:0,resetAt:'2026-10-27T00:00:00Z'}}:{})};return new Response(JSON.stringify(nested?{error}:error),{status:429,headers:{'Retry-After':code==='daily_cap'?'3600':'1'}})};
 const ctx=vm.createContext({chrome,fetch,importScripts(){},crypto:webcrypto,URL,Intl,console:{warn(){}},setTimeout,setInterval,clearInterval,AbortSignal});vm.runInContext(source('background.js'),ctx);
 const send=msg=>new Promise(r=>listeners.message(msg,{tab:{id:7},frameId:0,url:origin+'/article'},r));
 const page=await browser.newPage();await page.setRequestInterception(true);page.on('request',r=>r.respond({status:200,contentType:'text/html; charset=utf-8',body:'<main><p>茶是中国传统饮料，这一段用于测试代理限流后自动恢复翻译。</p></main>'}));await page.goto(origin);
 await page.exposeFunction('sendToBackground',send);await page.evaluate(()=>{window.chrome={runtime:{sendMessage:m=>sendToBackground(m),onMessage:{addListener:f=>{window.stopContent=()=>f({type:'STOP'})},removeListener(){}}},storage:{onChanged:{addListener(){},removeListener(){}}}}});await page.addScriptTag({content:source('content.js')});
 const notes=()=>page.evaluate(()=>[...document.querySelectorAll('[data-zhext-owned]')].map(h=>h.shadowRoot?.querySelector('.status')?.textContent||'').join(' '));
 const panel=await browser.newPage();await panel.setContent('<div id="page-status"></div><div id="overview-hint">初始提示</div><div id="overview-metrics"></div><div id="coverage-line"></div><div id="coverage-note"></div>');
 await page.bringToFront();
 const panelStatus=async doc=>{await panel.evaluate(({source,doc})=>{window.chrome={runtime:{sendMessage:async()=>({ok:true,doc,states:{}})},storage:{}};const code=source.slice(0,source.indexOf("$('#overview-toggle').addEventListener"));window.refreshPanel=new Function(code+';return refresh')();}, {source:source('side_panel.js'),doc});await panel.evaluate(()=>refreshPanel());return panel.evaluate(()=>({status:document.querySelector('#page-status').textContent,hint:document.querySelector('#overview-hint').textContent}))};
 try{
  if(mode==='partial'){await page.waitForFunction(()=>[...document.querySelectorAll('[data-zhext-owned]')].some(h=>h.shadowRoot?.querySelector('.retry')),{timeout:7000});await page.evaluate(()=>[...document.querySelectorAll('[data-zhext-owned]')].map(h=>h.shadowRoot?.querySelector('.retry')).find(Boolean).click());}
  await page.waitForFunction(()=>[...document.querySelectorAll('[data-zhext-owned]')].some(h=>/请求较多|08:00|今日.*额度/.test(h.shadowRoot?.textContent||'')),{timeout:3000});
  const first=await notes();assert.ok(!first.includes('rate_limit'));const doc=structuredClone(session['doc:7']);const p=Object.values(doc.paragraphs)[0];assert.equal(p.error.code,code);assert.equal(p.error.retryAfter,code==='daily_cap'?3600:1);
  const firstPanel=await panelStatus(doc);assert.ok(!firstPanel.hint.includes('rate_limit'));
  if(mode==='partial'){assert.equal(await page.evaluate(()=>[...document.querySelectorAll('[data-zhext-owned]')].map(h=>h.shadowRoot?.querySelector('.retry')).find(Boolean)?.disabled),true);await page.evaluate(()=>{const b=[...document.querySelectorAll('[data-zhext-owned]')].map(h=>h.shadowRoot?.querySelector('.retry')).find(Boolean);for(let i=0;i<3;i++)b.dispatchEvent(new MouseEvent('click'));});await page.waitForFunction(()=>![...document.querySelectorAll('[data-zhext-owned]')].some(h=>h.shadowRoot?.querySelector('.partial')),{timeout:7000});assert.equal(calls,4);console.log('PASS partial manual retry rate_limit: button stays disabled, no duplicate retry loops, requests=4');
  }else if(mode==='stop'){await page.evaluate(()=>stopContent());await new Promise(r=>setTimeout(r,2300));assert.equal(calls,1);assert.equal(await page.evaluate(()=>document.querySelectorAll('[data-zhext-owned]').length),0);console.log('PASS stop while queued: timer cancelled, requests=1');
  }else if(mode==='persistent'){
   await page.waitForFunction(()=>!!document.querySelector('#zhext-proxy-issue'),{timeout:45000});assert.equal(calls,6);assert.match(await notes(),/自动重试次数已达上限/);assert.equal(await page.evaluate(()=>document.querySelector('#zhext-proxy-issue').shadowRoot.querySelector('[data-a=retry]').textContent),'重试');await new Promise(r=>setTimeout(r,2300));assert.equal(calls,6);assert.ok(snapshots.some(d=>Object.values(d.paragraphs).some(p=>/约 16 秒/.test(p.error?.message))));const lastPanel=await panelStatus(session['doc:7']);assert.match(lastPanel.hint,/自动重试次数已达上限/);console.log('PASS persistent rate_limit: exponential backoff, requests=6 (5 retries), Chinese error + retry button');
  }else if(code==='rate_limit'){
   assert.match(first,/排队中.*约 1 秒后自动重试/);assert.match(firstPanel.hint,/排队中.*自动重试/);assert.match(firstPanel.status,/排队/);
   await page.waitForFunction(()=>[...document.querySelectorAll('[data-zhext-owned]')].some(h=>h.shadowRoot?.querySelector('.translation')?.textContent==='Tea is a traditional drink.'),{timeout:12000});assert.equal(calls,3);assert.ok(starts[1]-starts[0]>=2100);assert.ok(starts[2]-starts[1]>=2100);assert.equal(new Set(snapshots.flatMap(d=>Object.keys(d.paragraphs))).size,1);assert.ok(snapshots.some(d=>Object.values(d.paragraphs).some(p=>/约 2 秒/.test(p.error?.message))));
   const lastPanel=await panelStatus(session['doc:7']);assert.ok(!lastPanel.hint.includes('自动重试'));assert.equal(await page.evaluate(()=>!!document.querySelector('#zhext-proxy-issue')),false);
   console.log(`PASS ${nested?'nested':'flat'} rate_limit: Chinese page/panel queue -> translation, requests=3, spacing>=2100ms, stable paragraph ID`);
  }else{assert.match(first,/北京时间 08:00/);assert.match(firstPanel.hint,/北京时间 08:00/);await new Promise(r=>setTimeout(r,2300));assert.equal(calls,1);console.log(`PASS ${code}: page/panel 北京时间 08:00, requests=1, no automatic retry`)}
 }catch(e){console.log('diagnostic',code,{calls,notes:await notes(),snapshot:session['doc:7']});throw e;}finally{await page.close();await panel.close()}
}
const cases=process.argv.includes('--partial-only')?[['partial',false]]:[['rate_limit',false],['rate_limit',true],['daily_cap',false],['quota_exhausted',false],['persistent',false],['stop',false],['partial',false]];
try{for(const [code,nested]of cases){try{await scenario(code,nested)}catch(e){failures++;console.log('FAIL',code,nested,e.message)}}}finally{await browser.close();process.exitCode=failures?1:0}
