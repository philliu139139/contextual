// DEV-ONLY: normal mock on 127.0.0.1:8787 and local HTTPS fixtures.
import * as m from '/home/box/.npm/_npx/15c61037b1978c83/node_modules/chrome-devtools-mcp/build/src/third_party/index.js';
import assert from 'node:assert/strict';
const browser=await m.puppeteer.launch({executablePath:'/usr/bin/google-chrome',headless:true,pipe:true,enableExtensions:true,args:['--no-sandbox','--host-resolver-rules=MAP p0fixture.test 127.0.0.1','--ignore-certificate-errors']});
try{
 const id=await browser.installExtension(new URL('..',import.meta.url).pathname);
 const worker=await (await browser.waitForTarget(t=>t.type()==='service_worker'&&t.url().startsWith(`chrome-extension://${id}/`))).worker();
 await worker.evaluate(()=>chrome.storage.local.set({proxyUrl:'http://127.0.0.1:8787'}));
 async function open(file='p0-c3.html',extraNav=false){const page=await browser.newPage();await page.setRequestInterception(true);page.on('request',async r=>{if(new URL(r.url()).hostname==='contextual-proxy.adark7.workers.dev')return r.abort();if(extraNav&&r.isNavigationRequest())return r.respond({status:200,contentType:'text/html; charset=utf-8',body:`<nav>${'中文导航按钮'.repeat(20)}</nav><main><button>搜索</button></main>`});return r.continue();});await page.goto(`https://p0fixture.test:8443/${file}`,{waitUntil:'load'});const tabId=await worker.evaluate(async url=>(await chrome.tabs.query({url}))[0].id,page.url());return {page,tabId};}
 async function manual(tabId){await worker.evaluate(async tabId=>{await chrome.scripting.executeScript({target:{tabId},func:()=>{window.__zhextManual=true;}});await chrome.scripting.executeScript({target:{tabId},files:['bootstrap.js']});},tabId);}
 async function panelFor(tabId){const panel=await browser.newPage();await panel.goto(`chrome-extension://${id}/side_panel.html?tabId=${tabId}`);// keep the fixture tab active: the panel follows the active tab since a3ea090
await worker.evaluate(async tabId=>{const t=await chrome.tabs.update(tabId,{active:true});await chrome.windows.update(t.windowId,{focused:true});},tabId);return panel;}
 async function empty(page,panel){await page.waitForFunction(()=>document.body.innerText.includes('未找到中文段落')||document.querySelector('#zhext-no-paragraph')?.textContent.includes('未找到中文段落'),{timeout:3000,polling:100});await panel.waitForFunction(()=>document.querySelector('#page-status').textContent.includes('未找到中文段落'),{timeout:3000,polling:100});}
 const fresh=await open('wiki-tea.html');await fresh.page.bringToFront();
 await fresh.page.evaluate(()=>[...document.querySelectorAll('#mw-content-text p')].find(p=>(p.innerText.match(/\p{Script=Han}/gu)||[]).length>=8)?.scrollIntoView());
 await fresh.page.waitForFunction(()=>[...document.querySelectorAll('[data-zhext-owned]')].some(h=>h.shadowRoot?.querySelector('.translation')?.textContent.trim()),{timeout:15000});
 assert.equal(await fresh.page.$('#zhext-consent'),null);assert.equal(await worker.evaluate(async()=>('consents' in await chrome.storage.local.get(null))),false);
 console.log('PASS fresh install: no consents seeded, no consent bar, automatic wiki translation');await fresh.page.close();
 {
  const {page,tabId}=await open();const panel=await panelFor(tabId);const start=Date.now();await manual(tabId);
  await empty(page,panel);console.log(`PASS manual low-Han: page + panel, ${Date.now()-start}ms`);
  await panel.close();await worker.evaluate(()=>docs.clear());const reopened=await panelFor(tabId);await empty(page,reopened);
  await page.bringToFront();await page.evaluate(()=>{const p=document.createElement('p');p.textContent='中国传统文化历史悠久，茶叶是一种常见的饮料。';document.querySelector('main').append(p);});
  await page.waitForFunction(()=>!document.querySelector('#zhext-no-paragraph'),{timeout:3000,polling:100});await reopened.waitForFunction(()=>!document.querySelector('#page-status').textContent.includes('未找到中文段落'),{timeout:3000,polling:100});console.log('PASS panel reopen + dynamic paragraph recovery');await reopened.close();await page.close();
 }
 const silent=await open();await new Promise(r=>setTimeout(r,3000));assert.equal(await silent.page.$('#zhext-consent, #zhext-no-paragraph'),null);console.log('PASS automatic low-Han silence');await silent.page.close();
 const auto=await open('p0-c3.html',true);const autoPanel=await panelFor(auto.tabId);await empty(auto.page,autoPanel);console.log('PASS automatic scan without paragraphs');await autoPanel.close();await auto.page.close();
 const wiki=await open('wiki-tea.html');const wikiPanel=await panelFor(wiki.tabId);await manual(wiki.tabId);await wiki.page.bringToFront();await wiki.page.evaluate(()=>[...document.querySelectorAll('#mw-content-text p')].find(p=>(p.innerText.match(/\p{Script=Han}/gu)||[]).length>=8)?.scrollIntoView());await wiki.page.waitForSelector('.zhext-v5-token',{timeout:15000});assert.equal(await wiki.page.$('#zhext-no-paragraph'),null);assert.ok(!(await wikiPanel.$eval('#page-status',e=>e.textContent)).includes('未找到中文段落'));console.log('PASS wiki-tea: processed paragraphs, no empty notice');
}finally{await browser.close();}
