// DEV-ONLY: owns the local 8787 mock; requires the HTTPS fixture server.
// rate_limit/offline bootstrap with normal so a real translated word can be clicked.
import * as m from '/home/box/.npm/_npx/15c61037b1978c83/node_modules/chrome-devtools-mcp/build/src/third_party/index.js';
import assert from 'node:assert/strict';
import {spawn,execFileSync} from 'node:child_process';
const mode=process.argv[2]||'normal';
assert.ok(['normal','ai_quota','rate_limit','offline'].includes(mode));
let server,browser;
let restoreNormal=false;try{await fetch('http://127.0.0.1:8787/v1/health',{signal:AbortSignal.timeout(1000)});restoreNormal=true}catch{}
async function startMock(kind){
 server=spawn(process.execPath,['/workspace/p0-step0-fixtures/mock-proxy/server.mjs','8787',kind],{env:{...process.env,PROXY_SRC:new URL('../../proxy/src',import.meta.url).pathname,AI_DELAY_MS:'3000'},stdio:['ignore','pipe','pipe']});
 await new Promise((resolve,reject)=>{server.stdout.on('data',data=>{if(String(data).includes('on http://127.0.0.1:8787'))resolve();});server.stderr.on('data',data=>reject(new Error(String(data))));server.on('exit',code=>reject(new Error(`mock exited ${code}`)));});
}
async function stopMock(){if(server){const child=server;server=null;if(child.exitCode!==null)return;await new Promise(resolve=>{child.once('exit',resolve);child.kill();});}}
try{
 try{execFileSync('pkill',['-f','server.mjs 8787']);}catch(e){if(e.status!==1)throw e;}
 await startMock(['rate_limit','offline'].includes(mode)?'normal':mode);
 browser=await m.puppeteer.launch({executablePath:'/usr/bin/google-chrome',headless:true,pipe:true,enableExtensions:true,args:['--no-sandbox','--host-resolver-rules=MAP p0fixture.test 127.0.0.1','--ignore-certificate-errors']});
 const id=await browser.installExtension(new URL('..',import.meta.url).pathname);
 const target=await browser.waitForTarget(t=>t.type()==='service_worker'&&t.url().startsWith(`chrome-extension://${id}/`));
 const worker=await target.worker();
 await worker.evaluate(async()=>{const proxyUrl='http://127.0.0.1:8787';await chrome.storage.local.set({proxyUrl,consents:{'https://p0fixture.test:8443':{allow:true,updatedAt:Date.now(),disclosureVersion:'a22-v1',proxyUrl}}});});
 const page=await browser.newPage();
 await page.setRequestInterception(true);
 page.on('request',r=>new URL(r.url()).hostname==='contextual-proxy.adark7.workers.dev'?r.abort():r.continue());
 await page.goto('https://p0fixture.test:8443/baike-kz.html',{waitUntil:'domcontentloaded'});
 await page.waitForSelector('.zhext-v5-token[data-word="首都"]',{timeout:60000});
 await page.click('.zhext-v5-token[data-word="首都"]');
 const tabId=await worker.evaluate(async()=>{const tabs=await chrome.tabs.query({url:'https://p0fixture.test:8443/*'});return tabs[0].id;});
 const panel=await browser.newPage();await panel.goto(`chrome-extension://${id}/side_panel.html?tabId=${tabId}`);await worker.evaluate(id=>chrome.tabs.update(id,{active:true}),tabId);
 await panel.waitForFunction(()=>document.querySelector('.word-name')?.textContent==='首都',{polling:100});
 assert.match(await panel.$eval('.word-hsk',el=>el.textContent),/HSK 3/);
 await panel.evaluate(()=>{window.updates=0;window.loadingSeen=false;chrome.runtime.onMessage.addListener(m=>{if(m.type==='PAGE_UPDATED')window.updates++;});new MutationObserver(()=>{if(document.querySelector('.ai-status')?.textContent.includes('正在请求'))window.loadingSeen=true;}).observe(document.querySelector('#large-card-host'),{subtree:true,childList:true,characterData:true});});
 if(['rate_limit','offline'].includes(mode)){await stopMock();if(mode==='rate_limit')await startMock(mode);}
 const expected={normal:'（mock AI）',ai_quota:'今日 AI 额度已用完，北京时间 08:00 重置',rate_limit:'AI 请求太频繁，请稍后再试',offline:'连接失败'}[mode];
 async function ask(label,expectedText=expected){
  // Keep the article active: a standalone panel tab would otherwise become the followed tab.
  await panel.evaluate(()=>{window.loadingSeen=false;});
  await panel.evaluate(label=>[...document.querySelectorAll('.ai-box button')].find(b=>b.textContent===label).click(),label);
  await panel.waitForFunction(()=>window.loadingSeen,{timeout:5000,polling:100});
  if(mode==='normal'){
   // Deterministically reproduce a refresh during the pending request as well.
   await worker.evaluate(async tabId=>{await chrome.runtime.sendMessage({type:'PAGE_UPDATED',tabId});},tabId);
   assert.match(await panel.$eval('.ai-status',el=>el.textContent),/正在请求/,'loading survives card rebuild');
  }
  try{await panel.waitForFunction(expected=>document.querySelector('.ai-status')?.textContent.includes(expected),{timeout:15000,polling:100},expectedText);}catch(e){throw new Error(`${mode}/${label}: ${await panel.$eval('.ai-status',el=>el.textContent)}`,{cause:e});}
  return panel.$eval('.ai-status',el=>el.textContent);
 }
 const final=await ask('解释');
 const before=await panel.evaluate(()=>window.updates);
 await worker.evaluate(id=>chrome.tabs.update(id,{active:true}),tabId);
 for(let i=0;i<10;i++){
  await page.evaluate(()=>window.scrollBy(0,500));
  await new Promise(resolve=>setTimeout(resolve,1000));
  assert.equal(await panel.$eval('.ai-status',el=>el.textContent),final,'AI output survives subsequent page updates');
 }
 const updates=await panel.evaluate(()=>window.updates)-before;
 if(mode==='normal'){
  assert.ok(updates>0,'must observe real PAGE_UPDATED during the 10-second retention check');
  assert.match(await ask('语法'),/mock AI/);
  // The supplied fake model returns prose, but the proxy requires a JSON pair for examples.
  assert.match(await ask('例句','AI 请求失败'),/AI 请求失败/);
  console.log('PASS examples: incompatible mock prose produces a visible Chinese error');
 }
 console.log(`PASS ${mode}: HSK 3; loading visible; retained 10s; real PAGE_UPDATED=${updates}; final=${final}`);
}finally{if(browser)await browser.close();await stopMock();if(restoreNormal){const restored=spawn(process.execPath,['/workspace/p0-step0-fixtures/mock-proxy/server.mjs','8787','normal'],{env:{...process.env,PROXY_SRC:new URL('../../proxy/src',import.meta.url).pathname},detached:true,stdio:'ignore'});restored.unref();}}
