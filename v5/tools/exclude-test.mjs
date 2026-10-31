// DEV-ONLY: owned normal mock on 127.0.0.1:8787; local HTTPS fixtures only.
import * as m from '/home/box/.npm/_npx/15c61037b1978c83/node_modules/chrome-devtools-mcp/build/src/third_party/index.js';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
const mock=spawn(process.execPath,['/workspace/p0-step0-fixtures/mock-proxy/server.mjs','8787','normal'],{env:{...process.env,PROXY_SRC:new URL('../../proxy/src',import.meta.url).pathname},stdio:['ignore','pipe','pipe']});
let log='',browser;
try{
 await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('本地 mock 启动超时')),5000);mock.stdout.on('data',data=>{log+=data;if(log.includes('mock normal on')){clearTimeout(timer);resolve();}});mock.stderr.on('data',data=>{clearTimeout(timer);reject(new Error(String(data)));});mock.on('error',reject);});
 browser=await m.puppeteer.launch({executablePath:'/usr/bin/google-chrome',headless:true,pipe:true,enableExtensions:true,args:['--no-sandbox','--host-resolver-rules=MAP p0fixture.test 127.0.0.1','--ignore-certificate-errors']});
 const id=await browser.installExtension(new URL('..',import.meta.url).pathname);
 const worker=await (await browser.waitForTarget(t=>t.type()==='service_worker'&&t.url().startsWith(`chrome-extension://${id}/`))).worker();
 await worker.evaluate(()=>chrome.storage.local.set({proxyUrl:'http://127.0.0.1:8787'}));
 const options=await browser.newPage();await options.goto(`chrome-extension://${id}/options.html`);
 await options.waitForSelector('#excluded-host',{timeout:2000});
 const hosts=()=>worker.evaluate(async()=>(await chrome.storage.local.get({excludedHosts:[]})).excludedHosts);
 async function add(value,message){await options.$eval('#excluded-host',e=>e.value='');await options.type('#excluded-host',value);await options.click('#add-excluded');await options.waitForFunction(text=>document.querySelector('#excluded-status').textContent.includes(text),{timeout:2000},message);}
 await add('','请输入');assert.deepEqual(await hosts(),[]);
 for(const value of ['https://','bad host','-bad.example','bad..example','https://user:pass@example.org','ftp://example.org','https://example.org:bad']){await add(value,'无效');assert.deepEqual(await hosts(),[]);}
 await add(' HTTPS://WWW.ZH.WIKIPEDIA.ORG:8443/wiki/茶 ','已添加');assert.deepEqual(await hosts(),['zh.wikipedia.org']);
 await add('zh.wikipedia.org','已存在');assert.deepEqual(await hosts(),['zh.wikipedia.org']);
 await options.reload();await options.waitForSelector('#excluded-list button');assert.equal(await options.$eval('#excluded-list',e=>e.textContent),'zh.wikipedia.org删除');
 await options.click('#excluded-list button');await options.waitForFunction(()=>document.querySelectorAll('#excluded-list button').length===0);assert.deepEqual(await hosts(),[]);
 console.log('PASS validation: empty + 7 invalid inputs rejected; URL normalized; duplicate rejected; reload persisted; delete persisted');
 await add('p0fixture.test','已添加');assert.deepEqual(await hosts(),['p0fixture.test']);
 const alignCount=()=>(log.match(/POST \/v1\/align /g)||[]).length;
 async function open(){const page=await browser.newPage();await page.setRequestInterception(true);page.on('request',r=>new URL(r.url()).hostname==='contextual-proxy.adark7.workers.dev'?r.abort():r.continue());await page.goto('https://p0fixture.test:8443/wiki-tea.html',{waitUntil:'load'});await page.bringToFront();return page;}
 const excluded=await open();for(const y of [0,700,1400,2100]){await excluded.evaluate(y=>scrollTo(0,y),y);await new Promise(r=>setTimeout(r,150));}await new Promise(r=>setTimeout(r,1200));
 const filled=page=>page.evaluate(()=>[...document.querySelectorAll('[data-zhext-owned]')].filter(h=>h.shadowRoot?.querySelector('.translation')?.textContent.trim()).length);
 assert.equal(await filled(excluded),0);assert.equal(alignCount(),0);await excluded.close();console.log('PASS excluded: translations=0, mock align requests=0');
 await options.bringToFront();await options.click('#excluded-list button');await options.waitForFunction(()=>document.querySelectorAll('#excluded-list button').length===0);assert.deepEqual(await hosts(),[]);
 const restored=await open();await restored.evaluate(()=>[...document.querySelectorAll('#mw-content-text p')].find(p=>(p.innerText.match(/\p{Script=Han}/gu)||[]).length>=8)?.scrollIntoView());
 await restored.waitForFunction(()=>[...document.querySelectorAll('[data-zhext-owned]')].some(h=>h.shadowRoot?.querySelector('.translation')?.textContent.trim()),{timeout:20000});
 assert.ok(alignCount()>0);console.log(`PASS deleted + reopened: translations=${await filled(restored)}, mock align requests=${alignCount()}`);await restored.close();
 await options.bringToFront();await add('example.org','已添加');await options.click('#clear');await options.waitForFunction(()=>document.querySelectorAll('#excluded-list button').length===0);assert.deepEqual(await hosts(),[]);console.log('PASS clear local state refreshes exclusion list');
}finally{if(browser)await browser.close();mock.kill();}
