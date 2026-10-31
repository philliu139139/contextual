// Local-only integration check; replaces the native side panel container with an extension tab.
import * as m from '/home/box/.npm/_npx/15c61037b1978c83/node_modules/chrome-devtools-mcp/build/src/third_party/index.js';
import assert from 'node:assert/strict';
import {spawn,execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('..',import.meta.url)),fixture='https://p0fixture.test:8443/';
// regress.sh supplies a normal mock; restore it after owning 8787 for the three scenarios.
let restoreNormal=false;try{await fetch('http://127.0.0.1:8787/v1/health',{signal:AbortSignal.timeout(1000)});restoreNormal=true}catch{}
let server,browser;
async function stopMock(){if(!server)return;const child=server;server=null;if(child.exitCode!==null)return;const done=new Promise(r=>child.once('exit',r));child.kill();await done;}
async function startMock(mode){await stopMock();try{execFileSync('pkill',['-f','server.mjs 8787']);}catch(e){if(e.status!==1)throw e;}server=spawn(process.execPath,['/workspace/p0-step0-fixtures/mock-proxy/server.mjs','8787',mode],{env:{...process.env,PROXY_SRC:fileURLToPath(new URL('../../proxy/src',import.meta.url)),RETRY_AFTER:'30',DELAY_MS:'1500'},stdio:['ignore','pipe','pipe']});await new Promise((resolve,reject)=>{server.stdout.on('data',chunk=>{if(String(chunk).includes('on http://127.0.0.1:8787'))resolve()});server.stderr.on('data',chunk=>reject(new Error(String(chunk))));server.once('exit',code=>reject(new Error('mock exited '+code)));});}
async function wait(check,label){const end=Date.now()+45000;while(Date.now()<end){if(await check())return;await new Promise(r=>setTimeout(r,100));}throw new Error('Timed out: '+label);}
async function launch(){browser=await m.puppeteer.launch({executablePath:'/usr/bin/google-chrome',headless:true,pipe:true,enableExtensions:true,args:['--no-sandbox','--host-resolver-rules=MAP p0fixture.test 127.0.0.1','--ignore-certificate-errors']});const id=await browser.installExtension(root),target=await browser.waitForTarget(t=>t.type()==='service_worker'&&t.url().startsWith(`chrome-extension://${id}/`)),worker=await target.worker();await worker.evaluate(()=>chrome.storage.local.set({proxyUrl:'http://127.0.0.1:8787'}));for(const p of await browser.pages())if(p.url().includes('welcome.html'))await p.close();return {id,worker};}
async function tabId(worker,page){return worker.evaluate(async url=>(await chrome.tabs.query({})).find(t=>t.url===url)?.id,page.url());}
async function activate(worker,id){await worker.evaluate(id=>chrome.tabs.update(id,{active:true}),id);}
async function panelText(panel,selector='#page-status'){return panel.$eval(selector,e=>e.textContent);}
async function expectStatus(panel,text){try{await wait(async()=>(await panelText(panel)).includes(text),text)}catch(e){console.log('Panel diagnostics',await panelText(panel),await panelText(panel,'#overview-hint'));throw e;}return panelText(panel);}
try{
 for(const mode of ['normal','rate_limit','daily_cap']){
  console.log('RUN local mock',mode);await startMock(mode);const {id,worker}=await launch(),a=await browser.newPage();console.log('RUN fixture',mode);await a.goto(fixture+'wiki-tea.html',{waitUntil:'domcontentloaded',timeout:30000});await a.evaluate(()=>[...document.querySelectorAll('#mw-content-text p')].find(p=>(p.textContent.match(/\p{Script=Han}/gu)||[]).length>30)?.scrollIntoView());const aid=await tabId(worker,a);
  assert.ok(aid,'A tab ID');await activate(worker,aid);
  try{await wait(()=>worker.evaluate(async id=>Object.keys((await docFor(id))?.paragraphs||{}).length>0,aid),'A has paragraph state')}catch(e){console.log('A diagnostics',await a.evaluate(()=>({visible:document.visibilityState,scrollY,content:window.__zhextContent,bootstrap:window.__zhextBootstrap,paragraphs:document.querySelectorAll('#mw-content-text p').length,owned:document.querySelectorAll('[data-zhext-owned]').length})),await worker.evaluate(async id=>({doc:await docFor(id),proxy:(await chrome.storage.local.get('proxyUrl')).proxyUrl}),aid));throw e;}
  const panel=await browser.newPage();await panel.goto(`chrome-extension://${id}/side_panel.html`);await activate(worker,aid);
  if(mode==='normal'){
   const connected=await expectStatus(panel,'已连接本页');const b=await browser.newPage();await b.goto(fixture+'p0-c3.html',{waitUntil:'domcontentloaded'});const bid=await tabId(worker,b);await activate(worker,bid);
   // This navigation-only fixture is below the automatic 80-Han threshold; use the toolbar bootstrap path.
   await worker.evaluate(async tabId=>{await chrome.scripting.executeScript({target:{tabId},func:()=>{window.__zhextManual=true}});await chrome.scripting.executeScript({target:{tabId},files:['bootstrap.js']})},bid);
   const empty=await expectStatus(panel,'未找到中文段落');assert.match(await panelText(panel,'#overview-metrics'),/已处理 0 段/);
   await activate(worker,aid);await expectStatus(panel,'已连接本页');
   // A stale URL parameter must lose to the active tab even during initial startup.
   await panel.goto(`chrome-extension://${id}/side_panel.html?tabId=${bid}`);await expectStatus(panel,'已连接本页');
   await worker.evaluate(tabId=>chrome.runtime.sendMessage({type:'PANEL_WORD',tabId,item:{word:'茶',lexicon:{pinyin:'chá',gloss:'tea'}}}),aid);
   await wait(()=>panel.$eval('#cards-layer',e=>!e.hidden),'A word card');await activate(worker,bid);await expectStatus(panel,'未找到中文段落');assert.equal(await panel.$eval('#cards-layer',e=>e.hidden),true);
   await activate(worker,aid);const restored=await expectStatus(panel,'已连接本页');assert.equal(await panel.$eval('#cards-layer',e=>e.hidden),true);
   await b.goto('chrome://version');await activate(worker,bid);const unavailable=await expectStatus(panel,'此页暂不可用');
   console.log('PASS follow A -> B -> A, stale URL, cleared cards, unsupported page',JSON.stringify({connected,empty,restored,unavailable}));
  }else{
   console.log('RUN error state',await worker.evaluate(async id=>Object.values((await docFor(id))?.paragraphs||{}).map(p=>({status:p.status,error:p.error})),aid));
   const expected=mode==='rate_limit'?'约 30 秒后自动重试':'08:00',status=await expectStatus(panel,expected),hint=await panelText(panel,'#overview-hint');assert.ok(hint.includes(expected));assert.match(status,/查词可用/);assert.match(hint,/查词/);
   // Recover through the actual compact session snapshot, bypassing the worker's memory cache.
   const error=await worker.evaluate(async id=>{docs.delete(id);return Object.values((await docFor(id)).paragraphs)[0].error},aid);assert.equal(error.code,mode);if(mode==='rate_limit')assert.equal(error.retryDelay,30);else assert.match(error.message,/08:00（UTC 0 点）/);
   await worker.evaluate(tabId=>chrome.runtime.sendMessage({type:'PAGE_UPDATED',tabId}),aid);await expectStatus(panel,expected);
   console.log('PASS '+mode+' status, hint and session snapshot',JSON.stringify({status,hint,code:error.code,retryDelay:error.retryDelay||0}));
  }
  await browser.close();browser=null;
 }
}finally{if(browser)await browser.close();await stopMock();if(restoreNormal){const restored=spawn(process.execPath,['/workspace/p0-step0-fixtures/mock-proxy/server.mjs','8787','normal'],{env:{...process.env,PROXY_SRC:fileURLToPath(new URL('../../proxy/src',import.meta.url))},detached:true,stdio:'ignore'});restored.unref();}}
